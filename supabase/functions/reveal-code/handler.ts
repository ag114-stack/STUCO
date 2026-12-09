// `reveal-code` (API Part 2 §7.3, method C till codes and online codes; Part 1 §1.3, §1.6,
// §1.10; STU-50, BP-41, BP-99, INT-02; D11; Stage F decision F).
//
// POST, student session. Request `RevealCodeReq` { offer_id, branch_id | null, location? };
// response `RevealCodeRes` { code, counted, redemption_id, branch_name, valid_times, copy_hint }.
// Each counted reveal is a redemption; re-showing inside the same frequency window does not
// count again (`counted: false`). Reveals cannot be undone (`cannot_undo_reveal`, in `undo`).
//
// Server steps, in order:
//   1. requireUser (401 `unauthenticated`).
//   2. Kill switch `kill_code_reveal` on (enabled = true) → 403 `feature_disabled`.
//   3. Idempotency (§1.6); the key is also reveal_code's / redeem_offer's per-student key.
//   4. Rate limit 10 per minute per user (429 `rate_limited`), counted only after a replay miss.
//   5. Validate the body (422 `validation_failed`).
//   6. `X-Stuco-Installation` → an active device of this user, else 403 `device_revoked`.
//   7. The offer's `check_method` and `reveal_only_at_branch` are read from the database (never
//      from the client). For a branch-only till code: no `branch_id` → 422 `branch_required`;
//      no `location` → 422 `validation_failed` (`location`); then the method A rules: stale fix
//      → `location_stale`, `svc_geofence_result`, and the raw sample recorded BEFORE the reveal
//      (D50; 0021 §6). For any other offer a sent location is ignored and never stored.
//   8. `reveal_code(p_user, offer, branch, key, geo, distance, accuracy)`. SQL decides
//      `method_not_supported`, `branch_required`, `tier_locked` (students-only codes never go to
//      unverified users), every §2.5 refusal, `too_far` / `location_unconfirmed` for branch-only
//      codes (redeem_offer's rule: `confirmed` passes, `unconfirmed` only when the business allows
//      it), quantity and limits. Since 0021 fn_integ #3 the re-show path (`counted: false`)
//      applies the same account (`account_inactive`), tier, business (`not_live`), branch
//      (`not_at_branch`) and branch-only geofence rules, so a student 2 km away, suspended, or
//      whose verification lapsed never sees the code again (review finding redeem-spec-2). The
//      Edge copy of the geofence rule that used to run before reveal_code is gone.
//   9. `_broadcasts` is taken off the result before it is parsed, returned or stored (D75;
//      ruling R4). Only a counted reveal of a limited offer carries one (`stock:offer:{id}`).
//  10. `svc_attach_location_sample` links a counted reveal, or records the refusal code.
//  11. The broadcasts are sent after the commit, from here and never from SQL; best effort, and
//      never on a replay or a re-show (`counted: false`).
// Since 0022 `reveal_code` → `redeem_offer` also checks `offers.redemption_mode = 'code'`
// (OQ-GAP-82); any other mode is `method_not_allowed`.
// Refusals `too_far` / `location_unconfirmed` carry `details.fallback = "offer_qr"`.
//
// A re-show's `branch_name` comes from SQL: the branch stored on the earlier reveal, never the
// client's `branch_id` (review finding redeem-security-2, 0021 fn_integ #3).
//
// The code is returned to the student only; it is never logged (logger allow-list). It is
// stored with the idempotent response for 48 h, like the confirmation payload of method A.

import { z } from "zod";
import { RevealCodeReq, RevealCodeRes } from "@stuco/core/schemas/redemption.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest, toApiError } from "../_shared/errors.ts";
import { requireNotKilled } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { parseBody } from "../_shared/validate.ts";
import {
  attachSample,
  checkLocation,
  type LocationCheck,
  requireActiveDevice,
  withLocationFallback,
} from "../_shared/location.ts";
import { formatValidTimes } from "./valid-times.ts";

export const options = {
  name: "reveal-code",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

const OfferRow = z
  .object({
    check_method: z.string(),
    reveal_only_at_branch: z.boolean(),
    valid_slots: z.unknown(),
    deleted_at: z.string().nullable(),
  })
  .nullable();
type OfferRow = NonNullable<z.output<typeof OfferRow>>;

/**
 * `reveal_code` (0021 §7): the redeem payload plus `{ code, counted }`, or a re-show
 * `{ code, counted: false, redemption_id, branch_name }` (fn_integ #3).
 */
const RevealPayload = z.object({
  code: z.string(),
  counted: z.boolean(),
  redemption_id: z.uuid(),
  branch_name: z.string().nullable().optional(),
  replayed: z.boolean().optional(), // redeem_offer's own replay (same key): never re-announced
});

async function readOffer(ctx: RequestContext, offerId: string): Promise<OfferRow | null> {
  const { data, error } = await serviceClient(ctx)
    .from("offers")
    .select("check_method, reveal_only_at_branch, valid_slots, deleted_at")
    .eq("id", offerId)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = OfferRow.safeParse(data);
  if (!row.success) throw new ApiError("internal_error", { cause: "offers shape" });
  return row.data === null || row.data.deleted_at !== null ? null : row.data;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  await requireNotKilled(ctx, "kill_code_reveal");

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "reveal-code", user.id);
    const key = requireIdempotencyKey(ctx);
    const body = await parseBody(ctx, RevealCodeReq);
    ctx.log.entityId = body.offer_id;

    await requireActiveDevice(ctx, user.id);
    // A missing offer is left to reveal_code, which answers `not_found`.
    const offer = await readOffer(ctx, body.offer_id);

    let loc: LocationCheck | null = null;
    if (offer !== null && offer.check_method === "till_code" && offer.reveal_only_at_branch) {
      if (body.branch_id === null) throw new ApiError("branch_required");
      if (body.location === undefined) {
        throw new ApiError("validation_failed", {
          details: { fields: { location: "Required: this code can only be shown at the branch." } },
        });
      }
      loc = await checkLocation(ctx, user.id, body.branch_id, body.location);
    }

    let raw: unknown;
    try {
      raw = await rpc(serviceClient(ctx), "reveal_code", {
        p_user: user.id,
        p_offer: body.offer_id,
        p_branch: body.branch_id,
        p_idem: key,
        p_geo_result: loc?.geo ?? "not_applicable",
        p_distance_m: loc?.distanceM ?? null,
        p_accuracy_m: loc?.accuracyM ?? null,
      });
    } catch (thrown) {
      const error = toApiError(thrown);
      if (loc !== null) await attachSample(ctx, loc.sampleId, user.id, { refusal: error.code });
      throw withLocationFallback(error);
    }

    // Committed. Strip the broadcasts before anything is parsed, returned or stored.
    const { data, messages } = takeBroadcasts(raw);
    const payload = RevealPayload.safeParse(data);
    if (!payload.success) throw new ApiError("internal_error", { cause: "reveal_code shape" });
    const p = payload.data;
    if (loc !== null && p.counted) {
      await attachSample(ctx, loc.sampleId, user.id, { redemptionId: p.redemption_id });
    }

    const till = offer !== null ? offer.check_method === "till_code" : body.branch_id !== null;
    const result = RevealCodeRes.safeParse({
      code: p.code,
      counted: p.counted,
      redemption_id: p.redemption_id,
      branch_name: p.branch_name ?? null,
      valid_times: offer === null ? null : formatValidTimes(offer.valid_slots),
      copy_hint: till ? "till" : "online",
    });
    if (!result.success) throw new ApiError("internal_error", { cause: "reveal-code response shape" });
    if (p.counted && p.replayed !== true) await sendBroadcasts(ctx, messages);
    return ok(result.data);
  });
};
