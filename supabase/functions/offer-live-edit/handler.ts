// `offer-live-edit` (API Part 2 §9.13 "Live edit rules"; §9.10 "End now"; D63, D75; integration
// ruling R14). PRQ: BP-39, BP-40, BA-20 · F10. Stage G (0022).
//
// POST `{ offer_id, expected_version, changes }` → 200 `{ status, applied, pending_review,
// version }`. Owner, or a manager whose content scope covers every branch of the offer (D63);
// staff devices never (D63: scan only). `changes.end_now: true` is BA-20's "End" (R14).
//
// Server steps, in order:
//   1. requireUser (401). An anonymous session (a staff device) → 403 `forbidden`, before SQL.
//   2. Validate the body (core LiveEditReq; 422). At least one change is required.
//   3. withIdempotency (key required): a same-key retry returns the stored result with
//      meta.replayed and never reaches SQL, Realtime or revalidate-web again.
//   4. `submit_live_edit(p_offer, p_changes, p_expected_version)` (0022) with the CALLER's
//      client (`user.client`): its checks use `auth.uid()` and the team tables. It decides:
//      `not_found` (not visible to the caller), `not_allowed` (staff device, or a branch outside
//      the manager's scope), `not_live`, `version_conflict` (409, `details.current_version`),
//      `field_not_editable`, `ends_in_past`, `ends_before_start`, `below_redeemed`,
//      `not_at_branch`, `no_changes`, `validation_failed`. Instant fields apply now; review
//      fields wait in `pending_changes` while the live version stays up (BP-39). `end_now` is
//      target-state idempotent (an ended offer answers `status_changed: false`).
//   5. After the RPC has committed (D75; never from SQL), best effort:
//      - `stock` in the result (counts or caps changed) → `stock:offer:{id}` `stock` (private,
//        receive-only topic since the Stage G review fix: clients can never send on it);
//      - `status_changed` → `biz:{business_id}` `offer_status_changed` `{ entity, id, status }`;
//      - review fields queued → `admin:queue` `queue_changed` `{ entity: "offer", id }`;
//      - instant changes applied → public pages revalidated (`svc_revalidate_tags('offer', id)`
//        → revalidate-web, Appendix A2).
//   6. 200 `{ status, applied, pending_review, version }`.
// Logging: the entity id is the offer id; no field values are logged.
// No rate limit is specified (rate-limits.ts "left out on purpose"); no flag (IN).

import { z } from "zod";
import { CONTENT_STATUS_VALUES } from "@stuco/core/domain/enums.ts";
import { LiveEditReq, LiveEditRes } from "@stuco/core/schemas/business.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { sendBroadcasts, takeBroadcasts, type BroadcastMessage } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { revalidateTags } from "../_shared/revalidate.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "offer-live-edit",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `submit_live_edit` result (0022 business-team BT8). */
const SqlLiveEdit = z.object({
  status: z.enum(CONTENT_STATUS_VALUES),
  applied: z.array(z.string()),
  pending_review: z.array(z.string()),
  version: z.number().int(),
  business_id: z.uuid(),
  branch_ids: z.array(z.uuid()),
  status_changed: z.boolean(),
  stock: z.record(z.string(), z.unknown()).nullable().optional(),
});

/** Best effort: the offer's public pages (Appendix A2 tags from `svc_revalidate_tags`). */
async function revalidateOffer(ctx: RequestContext, offerId: string): Promise<void> {
  try {
    const tags = await rpc(serviceClient(ctx), "svc_revalidate_tags", { p_entity: "offer", p_id: offerId });
    if (Array.isArray(tags)) await revalidateTags(ctx, tags);
  } catch {
    // Never fails the caller (Appendix A2); pages refresh through ISR within 5 minutes.
  }
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");
  const body = await parseBody(ctx, LiveEditReq);
  ctx.log.entityId = body.offer_id;

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const raw = await rpc(user.client, "submit_live_edit", {
      p_offer: body.offer_id,
      p_changes: body.changes,
      p_expected_version: body.expected_version,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = SqlLiveEdit.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "submit_live_edit shape" });
    const edit = parsed.data;
    const id = body.offer_id;

    const own: BroadcastMessage[] = [];
    if (edit.stock !== null && edit.stock !== undefined) {
      own.push({ topic: `stock:offer:${id}`, event: "stock", payload: edit.stock, private: true });
    }
    if (edit.status_changed) {
      own.push({
        topic: `biz:${edit.business_id}`,
        event: "offer_status_changed",
        payload: { entity: "offer", id, status: edit.status },
        private: true,
      });
    }
    if (edit.pending_review.length > 0) {
      own.push({
        topic: "admin:queue",
        event: "queue_changed",
        payload: { entity: "offer", id },
        private: true,
      });
    }
    await sendBroadcasts(ctx, [...messages, ...own]);
    if (edit.applied.length > 0) await revalidateOffer(ctx, id);

    return ok(
      LiveEditRes.parse({
        status: edit.status,
        applied: edit.applied,
        pending_review: edit.pending_review,
        version: edit.version,
      }),
    );
  });
};
