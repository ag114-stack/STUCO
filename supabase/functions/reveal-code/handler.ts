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
//   3. Rate limit 10 per minute per user (429 `rate_limited`).
//   4. Idempotency (§1.6); the key is also reveal_code's / redeem_offer's per-student key.
//   5. Validate the body (422 `validation_failed`).
//   6. `X-Stuco-Installation` → an active device of this user, else 403 `device_revoked`.
//   7. The offer's `check_method` and `reveal_only_at_branch` are read from the database (never
//      from the client). For a branch-only till code: no `branch_id` → 422 `branch_required`;
//      no `location` → 422 `validation_failed` (`location`); then the method A rules: stale fix
//      → `location_stale`, `svc_geofence_result`, and the raw sample recorded BEFORE the reveal
//      (D50; 0021 §6). For any other offer a sent location is ignored and never stored.
//   8. Branch-only till codes: the geofence verdict is applied HERE, before reveal_code, with
//      redeem_offer's own rule (0021 redeem_offer: `confirmed` passes; `unconfirmed` passes only
//      when the business's `allow_unconfirmed_location` is on, else `location_unconfirmed`;
//      anything else `too_far`). reveal_code's re-show path returns the earlier code before
//      redeem_offer runs, so without this a student 2 km away could re-show a branch-only code
//      (review finding redeem-spec-2). The refusal is attached to the sample first.
//   9. `reveal_code(p_user, offer, branch, key, geo, distance, accuracy)`. SQL decides
//      `method_not_supported`, `branch_required`, `tier_locked` (students-only codes never go to
//      unverified users), every §2.5 refusal, `too_far` / `location_unconfirmed` for branch-only
//      codes, quantity and limits.
//  10. `svc_attach_location_sample` links a counted reveal or records the refusal code.
// Refusals `too_far` / `location_unconfirmed` carry `details.fallback = "offer_qr"`.
//
// A re-show (`counted: false`) carries no branch name from SQL; it is read from the stored
// redemption (`redemptions.branch_id`, this student's row only), never from the client's
// `branch_id` (review finding redeem-security-2).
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
    business: z.object({ allow_unconfirmed_location: z.boolean() }),
  })
  .nullable();
type OfferRow = NonNullable<z.output<typeof OfferRow>>;

/** `reveal_code` (0021 §7): the redeem payload plus `{ code, counted }`, or a re-show. */
const RevealPayload = z.object({
  code: z.string(),
  counted: z.boolean(),
  redemption_id: z.uuid(),
  branch_name: z.string().nullable().optional(),
});

async function readOffer(ctx: RequestContext, offerId: string): Promise<OfferRow | null> {
  const { data, error } = await serviceClient(ctx)
    .from("offers")
    .select(
      "check_method, reveal_only_at_branch, valid_slots, deleted_at, business:businesses(allow_unconfirmed_location)",
    )
    .eq("id", offerId)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = OfferRow.safeParse(data);
  if (!row.success) throw new ApiError("internal_error", { cause: "offers shape" });
  return row.data === null || row.data.deleted_at !== null ? null : row.data;
}

/**
 * The branch name of a re-shown till code, read from the earlier redemption itself and only if
 * it is this student's (never from a branch id the client sent). Best effort: display only.
 */
async function reshownBranchName(
  ctx: RequestContext,
  redemptionId: string,
  userId: string,
): Promise<string | null> {
  const { data, error } = await serviceClient(ctx)
    .from("redemptions")
    .select("branch:branches(name)")
    .eq("id", redemptionId)
    .eq("user_id", userId)
    .maybeSingle();
  // Read after the reveal has happened: a failed read must not turn it into an error.
  if (error) return null;
  const row = z
    .object({ branch: z.object({ name: z.string() }).nullable() })
    .nullable()
    .safeParse(data);
  return row.success ? (row.data?.branch?.name ?? null) : null;
}

/** redeem_offer's geofence rule for branch-only reveals (0021), applied before reveal_code. */
export function geoRefusal(
  geo: LocationCheck["geo"],
  allowUnconfirmed: boolean,
): "too_far" | "location_unconfirmed" | null {
  if (geo === "confirmed") return null;
  if (geo === "unconfirmed") return allowUnconfirmed ? null : "location_unconfirmed";
  return "too_far";
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  await requireNotKilled(ctx, "kill_code_reveal");
  await enforceRateLimit(ctx, "reveal-code", user.id);

  return withIdempotency(ctx, { userId: user.id }, async () => {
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
      const refusal = geoRefusal(loc.geo, offer.business.allow_unconfirmed_location);
      if (refusal !== null) {
        await attachSample(ctx, loc.sampleId, user.id, { refusal });
        throw withLocationFallback(new ApiError(refusal));
      }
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

    const payload = RevealPayload.safeParse(raw);
    if (!payload.success) throw new ApiError("internal_error", { cause: "reveal_code shape" });
    const p = payload.data;
    if (loc !== null && p.counted) {
      await attachSample(ctx, loc.sampleId, user.id, { redemptionId: p.redemption_id });
    }

    const till = offer !== null ? offer.check_method === "till_code" : body.branch_id !== null;
    const name =
      p.branch_name ?? (till && !p.counted ? await reshownBranchName(ctx, p.redemption_id, user.id) : null);
    const result = RevealCodeRes.safeParse({
      code: p.code,
      counted: p.counted,
      redemption_id: p.redemption_id,
      branch_name: name,
      valid_times: offer === null ? null : formatValidTimes(offer.valid_slots),
      copy_hint: till ? "till" : "online",
    });
    if (!result.success) throw new ApiError("internal_error", { cause: "reveal-code response shape" });
    return ok(result.data);
  });
};
