// `redeem-swipe` (API Part 2 §7.1, method A; Part 1 §1.3, §1.6, §1.10; STU-49, STU-51, STU-72,
// INF-07, INF-43; D11, D12, D13, D50; Stage F decisions F and the security corrections).
//
// POST, student session. Request `RedeemSwipeReq` { offer_id, branch_id, location, source };
// response `RedemptionResult` (Part 1 §3), the live confirmation screen payload.
//
// Server steps, in order:
//   1. requireUser (401 `unauthenticated`).
//   2. Kill switch `kill_swipe_redemption` on (enabled = true) → 403 `feature_disabled`.
//   3. Idempotency (§1.6): a replay returns the stored confirmation with meta.replayed, so a
//      dropped connection never loses the code. The same key is passed to redeem_offer, whose
//      own per-student key (0020/0021) is the second layer and refuses a reused key for another
//      offer with 409 `idempotency_conflict`.
//   4. Rate limit `redeem:user:{uid}`, 10 per minute (429 `rate_limited`), counted only after a
//      replay miss, so a retry of a stored result is never refused with 429 (CLAUDE.md rule 2).
//   5. Validate the body (422 `validation_failed`).
//   6. `X-Stuco-Installation` → an active `student_devices` row of this user, else 403
//      `device_revoked`.
//   7. `location.captured_at` further than `redeem.location_max_age_s` (60 s) from the server
//      clock → 422 `location_stale` (the attempt is recorded as a sample first).
//   8. `svc_geofence_result` → confirmed | unconfirmed | too_far, plus distance.
//   9. `svc_record_location_sample` with the geofence outcome, as a SEPARATE call before
//      redeem_offer, so the sample survives redeem_offer's refusals (D50; 0021 §6).
//  10. `redeem_offer(p_user, offer, branch, 'swipe', key, geo, distance, accuracy)`. SQL decides
//      everything else: audience, tier, age, status, timing, valid times, frequency, cooldown,
//      overall / per-branch / daily limits and the atomic first-N quantity (`sold_out`), and
//      refuses `too_far` and (when the business disallows it) `location_unconfirmed`. It
//      accrues partner earning #2. Since 0022 the method rule reads `offers.redemption_mode`
//      (OQ-GAP-82; D11): a `staff_scan` offer refuses with 422 `swipe_not_allowed` (passed
//      through as it is: the app shows the ID QR route), a `code` offer `method_not_allowed`.
//  11. `_broadcasts` is taken off the result before it is parsed, returned or stored (D75;
//      ruling R4), and the result is checked against `RedeemSwipeRes`.
//  12. `svc_attach_location_sample`: links the redemption, or records the refusal code.
//  13. The broadcasts (`stock:offer:{id}` `stock` when the offer or branch has a quantity) are
//      sent after the commit, from here and never from SQL. Best effort; a same-key replay never
//      re-enters the action, so it never broadcasts again.
// Refusals `too_far` / `location_unconfirmed` carry `details.fallback = "offer_qr"`.
//
// Coordinates are never logged, stored outside private.location_samples, or echoed back.

import { RedeemSwipeReq, RedeemSwipeRes } from "@stuco/core/schemas/redemption.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, toApiError } from "../_shared/errors.ts";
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
  requireActiveDevice,
  withLocationFallback,
} from "../_shared/location.ts";

export const options = {
  name: "redeem-swipe",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  await requireNotKilled(ctx, "kill_swipe_redemption");

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "redeem-swipe", user.id);
    const key = requireIdempotencyKey(ctx);
    const body = await parseBody(ctx, RedeemSwipeReq);
    ctx.log.entityId = body.offer_id;

    await requireActiveDevice(ctx, user.id);
    const loc = await checkLocation(ctx, user.id, body.branch_id, body.location);

    let raw: unknown;
    try {
      raw = await rpc(serviceClient(ctx), "redeem_offer", {
        p_user: user.id,
        p_offer: body.offer_id,
        p_branch: body.branch_id,
        p_method: "swipe",
        p_idem: key,
        p_geo_result: loc.geo,
        p_distance_m: loc.distanceM,
        p_accuracy_m: loc.accuracyM,
      });
    } catch (thrown) {
      const error = toApiError(thrown);
      await attachSample(ctx, loc.sampleId, user.id, { refusal: error.code });
      throw withLocationFallback(error);
    }

    // Committed. Strip the broadcasts before anything is parsed, returned or stored.
    const { data, messages } = takeBroadcasts(raw);
    const result = RedeemSwipeRes.safeParse(data);
    if (!result.success) throw new ApiError("internal_error", { cause: "redeem_offer shape" });
    await attachSample(ctx, loc.sampleId, user.id, { redemptionId: result.data.redemption_id });
    if (!result.data.replayed) await sendBroadcasts(ctx, messages);
    return ok(result.data);
  });
};
