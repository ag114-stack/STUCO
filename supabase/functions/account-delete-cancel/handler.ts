// `account-delete-cancel` (API Appendix A4; Part 1 §4.9; F21 · STU-22 · D05; Stage F security
// correction 3.3). POST, the student, signed in again during the grace period.
//
// Request `{}`. Response `{ status: "active" | "suspended" }`.
//
// Order:
//   1. requireUser (401).
//   2. withIdempotency (A4 "Required").
//   3. Rate limit: 5 per hour per user (`account-delete-cancel`, Appendix A4), counted after a
//      replay miss, so a retry of a stored result never costs quota.
//   4. Body: `{}` (unknown fields stripped, §1.9).
//   5. `svc_cancel_account_deletion` (0021_api_support.sql §16, service role) decides: nothing
//      pending → `not_found`; past `account.deletion_grace_days` → `deletion_window_passed`.
//      It restores the status held before the request (a suspension is never lifted this way),
//      clears `deletion_requested_at`, writes the audit entry and queues the `account.deletion`
//      email with stage `cancelled`.
//
// The log line carries the user id only.

import { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "account-delete-cancel",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const AccountDeleteCancelReq = z.object({});
export const AccountDeleteCancelRes = z.object({ status: z.enum(["active", "suspended"]) });

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  ctx.log.entityId = user.id;

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "account-delete-cancel", user.id);
    await parseBody(ctx, AccountDeleteCancelReq);
    const raw = await rpc(serviceClient(ctx), "svc_cancel_account_deletion", { p_user: user.id });
    const result = AccountDeleteCancelRes.safeParse(raw);
    if (!result.success) throw new ApiError("internal_error", { cause: "svc_cancel_account_deletion shape" });
    return ok(result.data);
  });
};
