// `device-link-claim` (API Part 2 §9.8; D10; ADR-007). PRQ: BA-02 · F11. Bath Lite Flow 15.
//
// POST `{ nonce }` → `{ staff_device_id, business_id, branch_id, branch_name, business_name }`.
// The caller is the NEW phone's anonymous Supabase session (created with CAPTCHA by Supabase
// Auth). After success the phone calls `auth.refreshSession()` so the `stuco.staff` claim
// appears and the app opens staff mode.
//
// Order:
//   1. requireUser (401). The session MUST be anonymous → otherwise 403 `forbidden`. This is a
//      safety rule, not a nicety: `device-revoke` deletes the linked auth user, so a real
//      account (an owner's login) must never become a staff device.
//   2. Validation (422): the nonce is the 64 hex characters `private.random_token(32)` makes
//      (0017_service_rpcs.sql:31); `qr_payload` parsing (`stuco-link:1:{nonce}`) is the app's job.
//   3. withIdempotency (§1.6) → `public.svc_claim_device_link(p_device_auth, p_nonce)`
//      (0017:606), which locks the token and decides: 422 `link_expired` (unknown, used or
//      expired; §9.8 splits this into `invite_expired` / `invite_invalid`, not aliased,
//      ADR-017 / OQ-GAP-35), 403 `not_allowed` (the creator lost the devices permission),
//      422 `already_linked` (this session already is a staff device), 422 `plan_limit_devices`
//      (Free plan: 1 staff device, D27). It inserts `staff_devices` and marks the token used.
//   4. Branch and business display names are read with the service client for the success
//      screen (the anonymous session cannot read them yet: its claim is not refreshed).
// No rate limit is specified (rate-limits.ts header: anonymous session created with CAPTCHA;
// nonces carry 256 bits and live 60 s). No kill switch applies.

import { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "device-link-claim",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const DeviceLinkClaimReq = z.object({
  nonce: z.string().regex(/^[0-9a-f]{64}$/, "This code isn't valid. Scan it again."),
});

export const DeviceLinkClaimRes = z.object({
  staff_device_id: z.uuid(),
  business_id: z.uuid(),
  branch_id: z.uuid(),
  branch_name: z.string(),
  business_name: z.string(),
});
export type DeviceLinkClaimRes = z.output<typeof DeviceLinkClaimRes>;

/** `svc_claim_device_link` result (0017:630). */
const SvcClaimResult = z.object({ device_id: z.uuid(), business_id: z.uuid(), branch_id: z.uuid() });

const NameRows = z.array(z.object({ name: z.string() }));
const DisplayNameRows = z.array(z.object({ display_name: z.string() }));

async function names(
  ctx: RequestContext,
  businessId: string,
  branchId: string,
): Promise<{ branch: string; business: string }> {
  const svc = serviceClient(ctx);
  const [branch, business] = await Promise.all([
    svc.from("branches").select("name").eq("id", branchId).limit(1),
    svc.from("businesses").select("display_name").eq("id", businessId).limit(1),
  ]);
  if (branch.error) throw apiErrorFromPostgrest(branch.error);
  if (business.error) throw apiErrorFromPostgrest(business.error);
  const b = NameRows.safeParse(branch.data);
  const biz = DisplayNameRows.safeParse(business.data);
  if (!b.success || !biz.success) throw new ApiError("internal_error", { cause: "names shape" });
  return { branch: b.data[0]?.name ?? "", business: biz.data[0]?.display_name ?? "" };
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (!user.isAnonymous) throw new ApiError("forbidden");
  const body = await parseBody(ctx, DeviceLinkClaimReq);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const claimed = SvcClaimResult.safeParse(
      await rpc(serviceClient(ctx), "svc_claim_device_link", { p_device_auth: user.id, p_nonce: body.nonce }),
    );
    if (!claimed.success) throw new ApiError("internal_error", { cause: "svc_claim_device_link shape" });
    const { device_id, business_id, branch_id } = claimed.data;
    ctx.log.entityId = device_id;
    const n = await names(ctx, business_id, branch_id);
    const result: DeviceLinkClaimRes = {
      staff_device_id: device_id,
      business_id,
      branch_id,
      branch_name: n.branch,
      business_name: n.business,
    };
    return ok(result);
  });
};
