// `account-delete` (API Part 1 §4.9; Appendix A1/A4; F21, F30 · STU-22 · INF-20 · D05, D50;
// Stage F security corrections 3.3, 3.4). POST, signed-in student.
//
// Request `{ reason?: string(≤500), reauth_token: string }`. Response `{ status: "pending_deletion" }`.
//
// Order:
//   1. requireUser (401).
//   2. Body: `reason` (optional, ≤ 500 characters) and `reauth_token`.
//   3. Re-authentication (_shared/reauth.ts; §4.9: "fresh OTP or provider login less than 5 min old"). The app
//      signs in again (email OTP, or Apple / Google) and sends the access token of that fresh
//      session as `reauth_token`. It is accepted only when ALL of these hold:
//        - Supabase Auth verifies it (`auth.getUser`: signature, expiry, live session);
//        - it belongs to the caller (`sub` = the verified user, and Auth's user id agrees);
//        - its `amr` (authentication methods, recorded by Auth when the session signed in and
//          kept unchanged by token refreshes) has a primary sign-in (`otp`, `magiclink`,
//          `oauth`) whose timestamp is at most REAUTH_MAX_AGE_S old (and not in the future
//          beyond CLOCK_SKEW_S).
//      `iat` alone is NOT used: a token refresh issues a new `iat` without anyone signing in.
//      Like auth.ts reading `aal`, the claims are read only from a token Auth has just verified
//      and only to refuse, never to grant. Refusal: 422 `validation_failed` on `reauth_token`
//      (no `reauth_*` code is catalogued yet; recorded as an open question). This runs BEFORE
//      the idempotency layer, like the other caller checks, so a refusal is not stored and the
//      app can retry the same action with a fresh token.
//   4. withIdempotency (§1.6).
//   5. `svc_request_account_deletion` (0021_api_support.sql §16, service role) decides: the
//      last owner of a live business is refused (`last_owner`); only an `active` or
//      `suspended` profile can be scheduled (`not_found` otherwise); it stores the status
//      before deletion (so cancelling never lifts a suspension), sets `pending_deletion` and
//      `deletion_requested_at`, and queues the `account.deletion` email. Final deletion is
//      `cron-dispatch` `account_delete_finalise` after the grace period (D05). The PostHog
//      person deletion happens there too, not here (decision E).
//   6. Sign out all devices: `svc_sign_out_all(p_user)` (0021 §20A, fn_integ #17, service role)
//      deletes every Auth session and refresh token of the user in SQL, keyed by user id, so it
//      no longer depends on one live session or on the Auth API being reachable (the old
//      `logout?scope=global` with the caller's token, then the re-authentication token, is
//      gone). No refresh succeeds afterwards, and `auth.getUser` refuses the access tokens of
//      those sessions at once. If the RPC fails the error is a 5xx, nothing is stored, and a
//      retry with the same key finds the profile already `pending_deletion` (the request RPC
//      answers `not_found`), confirms that from the profile row and signs out again. So the
//      account can never be scheduled for deletion with devices still signed in.
//
// Retrying after success (auth-spec-01). Step 6 revokes the very sessions a retry would
// authenticate with, so a retry after a dropped 200 can NEVER reach the stored response: it is
// refused at step 1 with 401 `unauthenticated` (not stored, by design of the idempotency
// layer). For this endpoint a 401 after a sent request is the signal that the deletion was done
// (or that the session ended some other way). Signing in again (any method but a token
// refresh) cancels the pending deletion inside the auth hook (Appendix A §A4, 0021 fn_integ
// #16), so the app tells the student their deletion was cancelled by logging in, and a student
// who still wants to leave asks again with a NEW key and fresh re-authentication, which
// schedules a new deletion. No deletion is ever doubled. The stored response still serves the
// cases where the session survives (a 4xx business refusal such as `last_owner`).
// API Part 1 §4.9 / §1.6 must record this exception; reported for the docs owner.
//
// `reason` is free text (D50): it is validated and dropped. svc_request_account_deletion has no
// parameter for it, and it is never logged or stored by this function.
// Neither token is ever logged; the log line carries the user id.

import { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ReauthToken, requireFreshReauth } from "../_shared/reauth.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export { latestSignInAt, REAUTH_MAX_AGE_S } from "../_shared/reauth.ts";

export const options = {
  name: "account-delete",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Field message for a refused re-authentication. */
const REAUTH_REFUSAL = "Log in again to confirm deleting your account.";

export const AccountDeleteReq = z.object({
  reason: z.string().trim().max(500).optional(),
  reauth_token: ReauthToken,
});

export const AccountDeleteRes = z.object({ status: z.literal("pending_deletion") });

/** True when the caller's profile is already scheduled for deletion (retry after step 6 failed). */
async function alreadyPending(ctx: RequestContext, userId: string): Promise<boolean> {
  const { data, error } = await serviceClient(ctx)
    .from("profiles")
    .select("status")
    .eq("id", userId)
    .limit(1)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  return (data as { status?: unknown } | null)?.status === "pending_deletion";
}

/** `svc_sign_out_all` result (0021 §20A). */
const SignOutAllResult = z.object({
  sessions_revoked: z.number().int().min(0),
  refresh_tokens_revoked: z.number().int().min(0),
});

/** Step 6: revokes every session and refresh token of the user, in SQL. */
async function signOutEverywhere(ctx: RequestContext, userId: string): Promise<void> {
  const parsed = SignOutAllResult.safeParse(
    await rpc(serviceClient(ctx), "svc_sign_out_all", { p_user: userId }),
  );
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_sign_out_all shape" });
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  const body = await parseBody(ctx, AccountDeleteReq);
  await requireFreshReauth(ctx, user.id, body.reauth_token, REAUTH_REFUSAL);
  ctx.log.entityId = user.id;

  return withIdempotency(ctx, { userId: user.id }, async () => {
    try {
      const raw = await rpc(serviceClient(ctx), "svc_request_account_deletion", { p_user: user.id });
      if (!AccountDeleteRes.safeParse(raw).success) {
        throw new ApiError("internal_error", { cause: "svc_request_account_deletion shape" });
      }
    } catch (thrown) {
      const isNotFound = thrown instanceof ApiError && thrown.code === "not_found";
      if (!isNotFound || !(await alreadyPending(ctx, user.id))) throw thrown;
    }
    await signOutEverywhere(ctx, user.id);
    return ok(AccountDeleteRes.parse({ status: "pending_deletion" }));
  });
};
