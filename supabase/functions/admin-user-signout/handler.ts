// `admin-user-signout` (API Part 3 §11.4; Appendix A6 "admin-user-signout"; Part 3 §11.0).
// PRQ: ADM-24 (student accounts: sign a person out of every device on a support request) and
// the launch workaround for ADM-76 (revoke sessions).
//
//   POST /functions/v1/admin-user-signout   (Idempotency-Key required)
//   AdminUserSignoutReq { user_id, reason } → 200 AdminUserSignoutRes { devices_revoked, sessions_revoked }
//
// In order:
//   1. requireAdmin(ctx, ["super_admin", "support"]): verified session (401), active `admin_users`
//      row (403 `forbidden`), `aal2` (403 `mfa_required`), role (403 `forbidden`), shared admin
//      rate limit 120/min.
//   2. Body: AdminUserSignoutReq (422), before the idempotency layer.
//   3. withIdempotency (required): a retry never signs the person out twice.
//   4. `svc_admin_user_signout(p_actor, p_user, p_reason)` (0023) with the service client: checks
//      the actor against `admin_users` again, revokes every student device and its secret,
//      deletes every Auth session and refresh token, audits `user.signout` with the reason, and
//      returns `{ devices_revoked, sessions_revoked, _broadcasts }`. SQL: `not_allowed`,
//      `reason_required`, `not_found`, `validation_failed`.
//   5. Any `_broadcasts` (`device:{id}` `revoked`, one per device) are stripped and sent after the
//      RPC has committed (ADR-020 §4).
//   6. 200 `{ devices_revoked, sessions_revoked: true }`.
//
// The reason is free text: never logged (the log line carries the user id only).

import { z } from "zod";
import { AdminUserSignoutReq, type AdminUserSignoutRes } from "@stuco/core/schemas/admin.ts";
import { requireAdmin } from "../_shared/admin.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "admin-user-signout",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Part 3 §11.4 role matrix "Students". */
export const ADMIN_USER_SIGNOUT_ROLES = ["super_admin", "support"] as const;

/** `svc_admin_user_signout` result (0023 §5). */
export const SignoutResult = z.object({
  devices_revoked: z.number().int().min(0),
  sessions_revoked: z.number().int().min(0),
});

export const handler: Handler = async (ctx) => {
  const admin = await requireAdmin(ctx, ADMIN_USER_SIGNOUT_ROLES);
  const body = await parseBody(ctx, AdminUserSignoutReq);
  ctx.log.entityId = body.user_id;

  return withIdempotency(ctx, { userId: admin.id }, async () => {
    const raw = await rpc(serviceClient(ctx), "svc_admin_user_signout", {
      p_actor: admin.id,
      p_user: body.user_id,
      p_reason: body.reason,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = SignoutResult.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_admin_user_signout shape" });
    await sendBroadcasts(ctx, messages);
    const result: AdminUserSignoutRes = {
      devices_revoked: parsed.data.devices_revoked,
      sessions_revoked: true,
    };
    return ok(result);
  });
};
