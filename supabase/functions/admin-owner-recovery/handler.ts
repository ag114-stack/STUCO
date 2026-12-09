// `admin-owner-recovery` (founder decisions 2026-12-08 §2.10; D66; API Part 3 §11.5 "Owner
// recovery"; runbook incident-response-and-fraud.md §9.8; security-threat-model SG2 / §5.6).
// PRQ: ADM-76 (locked-out owner recovery: two of photo ID, callback to the listed phone,
// Companies House / proof of trading; reset login methods, revoke sessions; audit_log).
//
//   POST /functions/v1/admin-owner-recovery   (Idempotency-Key required)
//   OwnerRecoveryReq → 200 OwnerRecoveryRes
//
// In order:
//   1. requireAdmin(ctx, ["super_admin"]) (OQ-GAP-102: super_admin only at launch): verified
//      session (401), active `admin_users` row (403 `forbidden`), `aal2` (403 `mfa_required`),
//      role (403 `forbidden`), shared admin rate limit 120/min (429).
//   2. withIdempotency (required).
//   3. Body: OwnerRecoveryReq (422): two or three distinct checks, the evidence KIND for
//      `phone_callback` / `business_record`, the new login email, a reason of 10+ characters.
//      `ctx.log.entityId = business_id`.
//   4. `svc_recover_owner(p_actor, p_business, p_user, p_checks, p_evidence, p_new_email,
//      p_reason, p_request_key)` (0022 §F) with the service client. SQL re-checks the actor is
//      a super_admin, the checks and evidence kinds, the email (`invalid_email`), the business
//      (`not_found`), that the target is an active owner and not an admin or the actor
//      (`not_allowed`), and that no other account signs in with that email
//      (`login_email_in_use`, 409). It then removes every MFA factor, social identity and
//      outstanding email link, signs out every session, updates `business_users.email`, and
//      writes the `business.owner_recovered` audit row (checks and counts only: no email, no
//      document content). `p_request_key` is a hash of the Idempotency-Key and the request
//      body, so a retry of the SAME request after a failed step 5 replays the SQL step
//      (`replayed: true`) instead of resetting again.
//   5. Supabase Auth admin API `updateUserById(user_id, { email, email_confirm: true })`: the
//      login moves to the new address (the owner proves control at the first OTP sign-in).
//      Auth `email_exists` → 409 `login_email_in_use`; any other Auth failure → 503
//      `dependency_unavailable` (never stored, so a retry with the same key replays step 4 and
//      retries this step).
//   6. 200 with the counts. No broadcast. No email is sent automatically (runbook step 6, telling
//      the other owners and managers, stays manual).
//
// The email, the reason and the evidence never appear in a log line or a Sentry event (the log
// line carries the business id only).

import { z } from "zod";
import { OwnerRecoveryCheck, OwnerRecoveryReq, type OwnerRecoveryRes } from "@stuco/core/schemas/admin.ts";
import { Uuid } from "@stuco/core/schemas/shared.ts";
import { requireAdmin } from "../_shared/admin.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requestHash, requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody, readJson } from "../_shared/validate.ts";

export const options = {
  name: "admin-owner-recovery",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** OQ-GAP-102: super_admin only at launch. */
export const OWNER_RECOVERY_ROLES = ["super_admin"] as const;

const Count = z.number().int().min(0);

/** `svc_recover_owner` result (0022 §F). */
export const RecoverOwnerResult = z.object({
  business_id: Uuid,
  user_id: Uuid,
  checks: z.array(OwnerRecoveryCheck),
  mfa_factors_removed: Count,
  identities_removed: Count,
  email_links_revoked: Count,
  sessions_revoked: Count,
  replayed: z.boolean(),
});

/** Auth admin errors that mean "this email already signs in to another account". */
const EMAIL_TAKEN_CODES = new Set(["email_exists", "user_already_exists"]);

async function moveLoginEmail(
  client: ReturnType<typeof serviceClient>,
  userId: string,
  email: string,
): Promise<void> {
  let error: unknown;
  try {
    ({ error } = await client.auth.admin.updateUserById(userId, { email, email_confirm: true }));
  } catch {
    throw new ApiError("dependency_unavailable", { cause: "auth_admin_update" });
  }
  if (error === null || error === undefined) return;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && EMAIL_TAKEN_CODES.has(code)) throw new ApiError("login_email_in_use");
  throw new ApiError("dependency_unavailable", { cause: "auth_admin_update" });
}

export const handler: Handler = async (ctx) => {
  const admin = await requireAdmin(ctx, OWNER_RECOVERY_ROLES);

  return withIdempotency(ctx, { userId: admin.id }, async () => {
    const body = await parseBody(ctx, OwnerRecoveryReq);
    ctx.log.entityId = body.business_id;
    // Same key + same body → same SQL key, so only a true retry replays the SQL step.
    const requestKey = await sha256Hex(
      `owner-recovery:v1:${requireIdempotencyKey(ctx)}\n${await requestHash(await readJson(ctx))}`,
    );
    const service = serviceClient(ctx);
    const parsed = RecoverOwnerResult.safeParse(
      await rpc(service, "svc_recover_owner", {
        p_actor: admin.id,
        p_business: body.business_id,
        p_user: body.user_id,
        p_checks: body.checks,
        p_evidence: {
          ...(body.callback_source === undefined ? {} : { callback_source: body.callback_source }),
          ...(body.business_record_kind === undefined
            ? {}
            : { business_record_kind: body.business_record_kind }),
        },
        p_new_email: body.new_login_email,
        p_reason: body.reason,
        p_request_key: requestKey,
      }),
    );
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_recover_owner shape" });
    const recovered = parsed.data;

    await moveLoginEmail(service, recovered.user_id, body.new_login_email);

    const result: OwnerRecoveryRes = {
      business_id: recovered.business_id,
      user_id: recovered.user_id,
      checks: recovered.checks,
      sessions_revoked: recovered.sessions_revoked,
      identities_removed: recovered.identities_removed,
      mfa_factors_removed: recovered.mfa_factors_removed,
      email_links_revoked: recovered.email_links_revoked,
      email_updated: true,
    };
    return ok(result);
  });
};
