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
//   6. Sign out all devices: Supabase Auth `logout?scope=global` with the caller's token
//      revokes every session (and refresh token) of the user. GoTrue first loads the session
//      named in that token and answers 403 `session_not_found` (or 401/404) WITHOUT revoking anything when that one
//      session has already gone (auth-security-3), so such an answer is NOT taken as success:
//      the global logout is repeated with `reauth_token`, a live session of the same user that
//      step 3 has just verified. If that is refused too, or Auth is unreachable or 5xx, the
//      result is 503 `dependency_unavailable`; nothing is stored, and a retry with the same key
//      finds the profile already `pending_deletion` (the RPC answers `not_found`), confirms that
//      from the profile row and signs out again. So the account can never be scheduled for
//      deletion with devices still signed in. (A revocation keyed by user id rather than by one
//      session, in SQL over `auth.sessions` / `auth.refresh_tokens`, would remove this
//      dependency; it has been reported as a DB follow-up.)
//
// Retrying after success (auth-spec-01). Step 6 revokes the very sessions a retry would
// authenticate with, so a retry after a dropped 200 can NEVER reach the stored response: it is
// refused at step 1 with 401 `unauthenticated` (not stored, by design of the idempotency
// layer). For this endpoint a 401 after a sent request is the signal that the deletion was done
// (or that the session ended some other way): the app signs in again and reads the profile
// status, which shows `pending_deletion` and the grace period; or it sends the request again
// with a NEW key and fresh re-authentication, which re-confirms from the profile row (step 5's
// `not_found` path), signs out again and answers 200 `pending_deletion` without requesting a
// second deletion. Either way no deletion is lost or doubled. The stored response still serves
// the cases where the session survives (a 4xx business refusal such as `last_owner`).
// API Part 1 §4.9 / §1.6 must record this exception; reported for the docs owner.
//
// `reason` is free text (D50): it is validated and dropped. svc_request_account_deletion has no
// parameter for it, and it is never logged or stored by this function.
// Neither token is ever logged; the log line carries the user id.

import { isAuthSessionMissingError } from "@supabase/supabase-js";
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

type LogoutResult = "signed_out" | "session_gone";

/** One global logout with `jwt`. Throws 503 when Auth is unreachable or fails. */
async function globalLogout(ctx: RequestContext, jwt: string): Promise<LogoutResult> {
  let error: unknown;
  try {
    ({ error } = await serviceClient(ctx).auth.admin.signOut(jwt, "global"));
  } catch (thrown) {
    error = thrown;
  }
  if (error === null || error === undefined) return "signed_out";
  // GoTrue refuses this token's own session without revoking the others. auth-js turns its
  // 403 `session_not_found` into AuthSessionMissingError (status 400); 401/403/404 cover a
  // rejected or unknown token.
  if (isAuthSessionMissingError(error)) return "session_gone";
  const status = (error as { status?: unknown }).status;
  if (status === 401 || status === 403 || status === 404) return "session_gone";
  throw new ApiError("dependency_unavailable", { cause: "auth logout" });
}

/**
 * Step 6: revokes every session of the user. Tries the caller's token, then the verified
 * re-authentication token; fails closed (503, not stored) when neither session is usable.
 */
async function signOutEverywhere(ctx: RequestContext, tokens: readonly string[]): Promise<void> {
  for (const jwt of new Set(tokens)) {
    if ((await globalLogout(ctx, jwt)) === "signed_out") return;
  }
  throw new ApiError("dependency_unavailable", { cause: "auth logout: no live session to sign out with" });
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
    await signOutEverywhere(ctx, [user.jwt, body.reauth_token]);
    return ok(AccountDeleteRes.parse({ status: "pending_deletion" }));
  });
};
