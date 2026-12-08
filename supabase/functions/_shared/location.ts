// Device and location steps shared by `redeem-swipe` (API Part 2 §7.1, method A) and
// `reveal-code` (Part 2 §7.3, branch-only till codes, "same rules as method A").
//
//   const deviceId = await requireActiveDevice(ctx, user.id);            // step 3: device_revoked
//   const loc = await checkLocation(ctx, user.id, branchId, location);   // steps 4, 5 and 7a
//   …redeem_offer / reveal_code with loc.geo, loc.distanceM, loc.accuracyM…
//   await attachSample(ctx, loc.sampleId, user.id, { redemptionId });    // step 7b
//
// The server decides (CLAUDE.md rule 1): the freshness limit is `redeem.location_max_age_s`
// from `public.settings` (0021 §2, G8), the geofence is `svc_geofence_result` (0013:171) and the
// final refusal is `redeem_offer`'s. The client's location is evidence, never a verdict.
//
// Privacy (supabase/CLAUDE.md §6; CLAUDE.md rule 3): raw coordinates go to
// `svc_record_location_sample` and nowhere else: not to logs, errors, idempotency storage or
// responses. The sample is written as a SEPARATE call BEFORE redeem_offer (Stage F decision;
// 0021 §6), so refusals (location_stale, too_far, location_unconfirmed, sold_out, …) persist
// even though redeem_offer's transaction rolls back; svc_attach_location_sample then links the
// redemption or records redeem_offer's own refusal code (D50 fraud review).

import { z } from "zod";
import { HEADERS } from "@stuco/core/constants/index.ts";
import { GEOFENCE_RESULT_VALUES, type GeofenceResult } from "@stuco/core/domain/checks.ts";
import type { LocationFix } from "@stuco/core/schemas/shared.ts";
import type { RequestContext } from "./context.ts";
import { rpc, serviceClient } from "./db.ts";
import { ApiError, apiErrorFromPostgrest, toApiError } from "./errors.ts";
import { integerSetting } from "./settings.ts";

/** `X-Stuco-Installation`: a random id made at install (0003_people.sql:76), printable ASCII. */
const INSTALLATION_ID = /^[\x21-\x7e]{8,128}$/;

const DeviceRow = z.object({ id: z.uuid(), revoked_at: z.string().nullable() }).nullable();

/** Postgres numeric arrives as a JSON number; a numeric string is accepted as well. */
const Numeric = z.union([
  z.number(),
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/)
    .transform(Number),
]);

/** `svc_geofence_result` returns a one-row table (0013_rpc_core.sql:171-198). */
const GeofenceRows = z
  .array(z.object({ result: z.enum(GEOFENCE_RESULT_VALUES), distance_m: Numeric.nullable() }))
  .length(1);

const SampleId = z.union([z.number().int().positive(), z.string().regex(/^\d+$/).transform(Number)]);

/**
 * Step 3 (Part 2 §7.1; §7.3 "active device"): `X-Stuco-Installation` must match an active
 * `student_devices` row of this user. A missing or malformed header is a client defect (422
 * `validation_failed`); a known header with no active device is 403 `device_revoked`, and the
 * app signs out. Returns the device id.
 */
export async function requireActiveDevice(ctx: RequestContext, userId: string): Promise<string> {
  const installation = ctx.req.headers.get(HEADERS.installation)?.trim() ?? "";
  if (!INSTALLATION_ID.test(installation)) {
    throw new ApiError("validation_failed", {
      details: { fields: { [`headers.${HEADERS.installation}`]: "Required: the installation id." } },
    });
  }
  const { data, error } = await serviceClient(ctx)
    .from("student_devices")
    .select("id, revoked_at")
    .eq("user_id", userId)
    .eq("installation_id", installation)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = DeviceRow.safeParse(data);
  if (!row.success) throw new ApiError("internal_error", { cause: "student_devices shape" });
  if (row.data === null || row.data.revoked_at !== null) throw new ApiError("device_revoked");
  return row.data.id;
}

/** What `checkLocation` hands to `redeem_offer` / `reveal_code`. */
export interface LocationCheck {
  /** `private.location_samples.id`, or null when no sample could be recorded. */
  readonly sampleId: number | null;
  readonly geo: GeofenceResult;
  readonly distanceM: number | null;
  readonly accuracyM: number;
}

/** Sample outcomes accepted by `svc_record_location_sample` (0021 §6). */
type SampleOutcome = GeofenceResult | "location_stale";

/**
 * Records one raw sample with `svc_record_location_sample`. The function refuses an unknown
 * branch with `validation_failed`; then there is nothing to review and no sample is kept
 * (null), and redeem_offer gives the real refusal. Any other failure is thrown.
 */
async function recordSample(
  ctx: RequestContext,
  userId: string,
  branchId: string,
  location: LocationFix,
  outcome: SampleOutcome,
): Promise<number | null> {
  try {
    const raw = await rpc(serviceClient(ctx), "svc_record_location_sample", {
      p_user: userId,
      p_branch: branchId,
      p_lat: location.lat,
      p_lng: location.lng,
      p_accuracy_m: location.accuracy_m,
      p_is_mocked: location.is_mocked,
      p_outcome: outcome,
    });
    const id = SampleId.safeParse(raw);
    if (!id.success) throw new ApiError("internal_error", { cause: "svc_record_location_sample shape" });
    return id.data;
  } catch (thrown) {
    const error = toApiError(thrown);
    if (error.code === "validation_failed") return null;
    throw error;
  }
}

/**
 * True when the fix is older (or, from a wrong phone clock, newer) than
 * `redeem.location_max_age_s` against the SERVER clock. Two-sided, so a future `captured_at`
 * cannot keep a fix "fresh" for ever.
 */
export function isStale(capturedAt: string, maxAgeS: number, nowMs = Date.now()): boolean {
  const captured = Date.parse(capturedAt);
  return !Number.isFinite(captured) || Math.abs(nowMs - captured) > maxAgeS * 1000;
}

/**
 * Steps 4, 5 and 7a (Part 2 §7.1): freshness (`location_stale`, recorded as a sample first),
 * geofence (`svc_geofence_result`), then the raw sample with the geofence outcome.
 */
export async function checkLocation(
  ctx: RequestContext,
  userId: string,
  branchId: string,
  location: LocationFix,
): Promise<LocationCheck> {
  const maxAgeS = await integerSetting(ctx, "redeem.location_max_age_s");
  if (isStale(location.captured_at, maxAgeS)) {
    await recordSample(ctx, userId, branchId, location, "location_stale");
    throw new ApiError("location_stale");
  }
  const raw = await rpc(serviceClient(ctx), "svc_geofence_result", {
    p_branch: branchId,
    p_lat: location.lat,
    p_lng: location.lng,
    p_accuracy_m: location.accuracy_m,
    p_mocked: location.is_mocked,
  });
  const rows = GeofenceRows.safeParse(raw);
  if (!rows.success) throw new ApiError("internal_error", { cause: "svc_geofence_result shape" });
  const fence = rows.data[0]!;
  const sampleId = await recordSample(ctx, userId, branchId, location, fence.result);
  return { sampleId, geo: fence.result, distanceM: fence.distance_m, accuracyM: location.accuracy_m };
}

/**
 * Step 7b: links the sample to the redemption, or replaces its outcome with redeem_offer's
 * refusal code. Best effort: the redemption (or refusal) has already happened, so a failure
 * here never changes the response; the sample keeps its geofence outcome and is purged within
 * 24 h either way.
 */
export async function attachSample(
  ctx: RequestContext,
  sampleId: number | null,
  userId: string,
  result: { readonly redemptionId: string } | { readonly refusal: string },
): Promise<void> {
  if (sampleId === null) return;
  try {
    await rpc(serviceClient(ctx), "svc_attach_location_sample", {
      p_sample: sampleId,
      p_user: userId,
      ...("redemptionId" in result ? { p_redemption: result.redemptionId } : { p_outcome: result.refusal }),
    });
  } catch {
    // Best effort (see above).
  }
}

/** Location refusals offer method B instead (Part 2 §7.1 "Refusal UX", rule R1). */
const OFFER_QR_FALLBACK: ReadonlySet<string> = new Set(["too_far", "location_unconfirmed"]);

/** Adds `details.fallback = "offer_qr"` to `too_far` / `location_unconfirmed`. */
export function withLocationFallback(error: ApiError): ApiError {
  if (!OFFER_QR_FALLBACK.has(error.code)) return error;
  return new ApiError(error.code, {
    ...error.options,
    details: { ...(error.options.details ?? {}), fallback: "offer_qr" },
  });
}
