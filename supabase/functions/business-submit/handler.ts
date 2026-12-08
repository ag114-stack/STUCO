// `business-submit` (API Part 2 §9.4; wizard step 8, §9.1). PRQ: BP-05, BP-14.
//
// POST `{ business_id }`, signed-in owner (or acting owner: both hold `role = owner`).
// Everything is decided in one transaction by `public.svc_business_submit`
// (0021_api_support.sql §business-submit):
//   - owner check from `team_members` (403 `not_allowed`), 404 `not_found`, 403
//     `business_inactive` (rejected or suspended);
//   - requirements: confirmed email, business terms consent, logo, at least one branch. Only the
//     logo missing → 422 `image_required`; otherwise 422 `validation_failed` with
//     `details.missing[]` (`email_confirmed`, `business_terms`, `logo`, `branch`);
//   - held drafts from step 6 go to the review queue one by one; a draft that fails its own
//     checks stays a draft and is returned in `offers_skipped [{ offer_id, reason }]`;
//   - `submitted_at`, audit row and admin queue broadcast.
// A second submit is a no-op in SQL (`replayed: true`), and the request is idempotent at the Edge
// layer too (§1.6). No rate limit is specified for this endpoint (rate-limits.ts header).
// Response: `{ status, submitted_at, offers_submitted, offers_skipped }` — the spec's
// `{ status: "pending" }` plus what the wizard needs to show skipped drafts. `status` is the
// business status, normally `pending`.

import { z } from "zod";
import { BUSINESS_STATUS_VALUES } from "@stuco/core/domain/enums.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "business-submit",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const BusinessSubmitReq = z.object({ business_id: z.uuid() });

const SkippedOffer = z.object({ offer_id: z.uuid(), reason: z.string() });

export const BusinessSubmitRes = z.object({
  status: z.enum(BUSINESS_STATUS_VALUES),
  submitted_at: z.string(),
  offers_submitted: z.number().int().min(0),
  offers_skipped: z.array(SkippedOffer),
});
export type BusinessSubmitRes = z.output<typeof BusinessSubmitRes>;

/** `svc_business_submit` result (0021). */
const SvcSubmitResult = BusinessSubmitRes.extend({ replayed: z.boolean() });

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("not_allowed");
  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, BusinessSubmitReq);
    ctx.log.entityId = body.business_id;
    const raw = await rpc(serviceClient(ctx), "svc_business_submit", {
      p_actor: user.id,
      p_business: body.business_id,
    });
    const parsed = SvcSubmitResult.safeParse(raw);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_business_submit shape" });
    const { replayed: _replayed, ...result } = parsed.data;
    return ok(result satisfies BusinessSubmitRes);
  });
};
