// `student-device-revoke` (API Part 1 §4.8; Appendix A4; Part 3 §14.2, §16.1). PRQ: STU-82
// (device list in Settings), STU-09 · founder decisions 2026-12-08 §4 ("student device
// revoke") · OQ-GAP-37. Stage G (0022). Second-AI-review item: device revocation.
//
// POST, a signed-in student, own devices only. Request `StudentDeviceRevokeReq` { device_id };
// response `StudentDeviceRevokeRes` { device_id, revoked_at }. Revoking the current device
// signs it out too.
//
// Server steps, in order:
//   1. requireUser (401 `unauthenticated`). No flag (IN). Any other caller (a staff device, a
//      business user) simply gets `not_found`: SQL only finds the caller's own devices.
//   2. withIdempotency (§1.6; key required): a retry returns the stored result with
//      meta.replayed and never reaches SQL or Realtime again.
//   3. Only after a replay miss: rate limit `student-device-revoke`, 20 per hour per user
//      (Appendix A4; integration ruling R13) → 429.
//   4. Validate the body (422). Only `device_id` is read: a user id in the body is stripped.
//   5. `svc_revoke_student_device(p_user = caller, p_device)` with the service client (0022):
//      takes the same per-account lock as device registration, refuses another user's or an
//      unknown device with 404 `not_found`, sets `revoked_at`, deletes the device's QR secret
//      (its ID QR is then `qr_invalid` in `scan`; `redeem-swipe` / `reveal-code` answer
//      `device_revoked`) and writes the audit row (ids only). A device already revoked is an
//      SQL-level replay with the ORIGINAL `revoked_at` (Appendix A4: success, not an error).
//   6. `_broadcasts` is taken off the RPC result before anything else reads it (D75; ruling R4).
//   7. The result is checked against `StudentDeviceRevokeRes` (500 on a shape mismatch).
//   8. Only when SQL revoked the device now (`replayed: false`): `device:{id}` `revoked`
//      `{ reason: "signed_out" }` is sent after the commit, so the phone wipes its secret and
//      signs out. Best effort.
//   9. 200 with the result.
//
// Logging: the entity id is the device id; no installation id, label or platform is read.

import { z } from "zod";
import { StudentDeviceRevokeReq, StudentDeviceRevokeRes } from "@stuco/core/schemas/auth.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "student-device-revoke",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `svc_revoke_student_device` (0022), `_broadcasts` already removed. */
const SqlRevoke = z.object({ replayed: z.boolean() });

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "student-device-revoke", user.id);
    const body = await parseBody(ctx, StudentDeviceRevokeReq);
    ctx.log.entityId = body.device_id;

    const raw = await rpc(serviceClient(ctx), "svc_revoke_student_device", {
      p_user: user.id,
      p_device: body.device_id,
    });
    // Committed. Strip the broadcasts before anything is parsed, returned or stored.
    const { data, messages } = takeBroadcasts(raw);
    const sql = SqlRevoke.safeParse(data);
    const result = StudentDeviceRevokeRes.safeParse(data);
    if (!sql.success || !result.success) {
      throw new ApiError("internal_error", { cause: "svc_revoke_student_device shape" });
    }
    if (!sql.data.replayed) await sendBroadcasts(ctx, messages);
    return ok(result.data);
  });
};
