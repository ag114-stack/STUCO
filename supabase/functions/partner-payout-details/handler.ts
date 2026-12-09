// `partner-payout-details` (API Part 3 §12.3; integration design §9.1.5). PRQ: PTR-02, ADM-50.
//
// The partner lead sets how the partner is paid. The details are encrypted in SQL with the
// Vault key `partner_details_key` into `private.partner_payout_details` and are never
// returned in full: the response and every later read show the method and last 4 characters.
//
//   POST /functions/v1/partner-payout-details   (Idempotency-Key required)
//   PartnerPayoutDetailsReq → 200 PartnerPayoutDetailsRes { partner_id, method, last4, updated_at }
//
// In order:
//   1. requireUser (401). Anonymous sessions → 403 `forbidden`.
//   2. withIdempotency({ userId }): a replay returns the stored result (it holds `last4` only).
//      No rate limit (lead only and audited; "left out on purpose" list in rate-limits.ts).
//   3. Validate the body with core's PartnerPayoutDetailsReq (422; unknown `details` keys are
//      refused before the RPC). Formats are re-checked and normalised in SQL.
//   4. `svc_set_partner_payout_details(p_user, p_partner, p_method, p_details)` (service role):
//      unknown partner → `not_found`; not the lead, or partner rejected → `not_allowed`;
//      `invalid_method`; field errors as `validation_failed` with `details.fields["details.*"]`.
//      SQL encrypts, stores method + last4 in clear, and writes an audit row with `{method}` only.
//   5. The result is validated with PartnerPayoutDetailsRes and returned.
// The request body is never logged (the harness logs an allow-list only); the log line carries
// the partner id.

import { PartnerPayoutDetailsReq, PartnerPayoutDetailsRes } from "@stuco/core/schemas/integrations.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "partner-payout-details",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, PartnerPayoutDetailsReq);
    ctx.log.entityId = body.partner_id;
    const raw = await rpc(serviceClient(ctx), "svc_set_partner_payout_details", {
      p_user: user.id,
      p_partner: body.partner_id,
      p_method: body.method,
      p_details: body.details,
    });
    const parsed = PartnerPayoutDetailsRes.safeParse(raw);
    if (!parsed.success)
      throw new ApiError("internal_error", { cause: "svc_set_partner_payout_details shape" });
    return ok(parsed.data);
  });
};
