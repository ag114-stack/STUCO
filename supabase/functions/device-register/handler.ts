// `device-register` (API Part 1 §4.7; F05, F31 · STU-47, 82 · INF-02, 06 · D07, D10). POST,
// signed-in student. Called after login, after verification and every 90 days.
//
// Order:
//   1. requireUser (401).
//   2. Rate limit (§1.10): 10 per hour per user (`device-register`).
//   3. `X-Stuco-Installation` (§1.3): the installation id from secure storage, required. It is
//      an opaque random id (never a hardware id); 8–128 characters of [A-Za-z0-9._:-].
//      Missing or malformed → 422 `validation_failed` on the header.
//   4. Body: DeviceRegisterReq (`platform`, optional `label`, `app_version`).
//   5. `svc_register_device` (0021_api_support.sql §5, service role) decides everything: the
//      account must be active (`account_inactive`), the device limit (Verified Student 2,
//      Member soft cap 5: `devices.verified_max` / `devices.member_max`, D07) revokes the
//      oldest devices and broadcasts `revoked` to them, and a fresh 32-byte secret replaces
//      the old one (encrypted with the Vault key). It returns `key_version` and `member_code`
//      too (OQ-GAP-24).
//   6. The response adds `qr: { window_s, tolerance }` from @stuco/core/qr (D10; the phones
//      build tokens with these fixed constants, OQ-GAP-23) and is validated with
//      DeviceRegisterRes.
//
// IDEMPOTENCY EXCEPTION (documented in §4.7): "Not idempotent by design: every call rotates
// the secret. The app must not retry blindly. On timeout it calls again and uses the newest
// secret." So this function does NOT use withIdempotency, and it must not: the idempotency
// store keeps responses for 48 h, and this response carries the raw device secret, which must
// exist only in this one TLS response and the phone's secure storage (§4.7 Security). A
// repeated call is safe: it re-activates the same (user, installation) row and rotates the
// secret again, which the SQL serialises with an advisory lock per user.
//
// The secret, label and installation id are never logged; the log line carries the device id.

import { HEADERS } from "@stuco/core/constants/index.ts";
import { QR_WINDOW_SECONDS, QR_WINDOW_TOLERANCE } from "@stuco/core/qr/constants.ts";
import { DeviceRegisterReq, DeviceRegisterRes } from "@stuco/core/schemas/auth.ts";
import type { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "device-register",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const INSTALLATION_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/** `svc_register_device` result (0021_api_support.sql §5). */
const RegisterResult = DeviceRegisterRes.omit({ qr: true });

const QR = { window_s: QR_WINDOW_SECONDS, tolerance: QR_WINDOW_TOLERANCE } as const;

/** Compile-time check that the core constants still match the §4.7 literals. */
const _qrMatchesSpec: z.input<typeof DeviceRegisterRes>["qr"] = QR;

function installationId(req: Request): string {
  const value = req.headers.get(HEADERS.installation)?.trim();
  if (value === undefined || !INSTALLATION_ID.test(value)) {
    throw new ApiError("validation_failed", {
      details: { fields: { [`headers.${HEADERS.installation}`]: "A valid installation id is required." } },
    });
  }
  return value;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  await enforceRateLimit(ctx, "device-register", user.id);
  const installation = installationId(ctx.req);
  const body = await parseBody(ctx, DeviceRegisterReq);

  const raw = await rpc(serviceClient(ctx), "svc_register_device", {
    p_user: user.id,
    p_installation_id: installation,
    p_platform: body.platform,
    p_label: body.label ?? null,
    p_app_version: body.app_version,
  });
  const result = RegisterResult.safeParse(raw);
  if (!result.success) throw new ApiError("internal_error", { cause: "svc_register_device shape" });

  ctx.log.entityId = result.data.device_id;
  return ok(DeviceRegisterRes.parse({ ...result.data, qr: _qrMatchesSpec }));
};
