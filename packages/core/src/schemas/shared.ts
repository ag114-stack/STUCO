import { z } from "zod";
import {
  AUDIENCE_VALUES,
  CHECK_METHOD_VALUES,
  CONTENT_STATUS_VALUES,
  REDEMPTION_METHOD_VALUES,
  REDEMPTION_MODE_VALUES,
  USE_FREQUENCY_VALUES,
  USER_TIER_VALUES,
} from "../domain/enums.ts";
import { GEO_RESULT_VALUES } from "../domain/checks.ts";

/**
 * Shared schemas (API Part 1 §3), imported by the apps and by Edge Functions.
 *
 * Enum values come from ../domain/enums.ts, which a test keeps identical to
 * supabase/migrations/0001_extensions_enums.sql, so these can never drift from Postgres.
 * Deliberate differences from the §3 text (zod 3 → zod 4, and hardening) are noted inline.
 */

export const Uuid = z.uuid();

/**
 * ISO 8601 timestamp. §3 used zod 3's `z.string().datetime()` (UTC `Z` only), but Postgres
 * `jsonb_build_object` serialises `timestamptz` with an offset (`…+00:00`) and microseconds,
 * so offsets are accepted. Part 1 §1.8 still asks servers to send UTC.
 */
export const IsoDateTime = z.iso.datetime({ offset: true });

/**
 * ISO 8601 timestamp in UTC `Z` form only: what Edge Functions send after the shared
 * normalisation (`normaliseTimestamps` in @stuco/core/time; D75, Part 1 §1.8). Use it to assert
 * Edge output; direct PostgREST reads keep `IsoDateTime`.
 */
export const IsoDateTimeZ = z.iso.datetime();

/** Calendar date `YYYY-MM-DD` (Part 1 §1.8 local dates; `z.string().date()` in zod 3). */
export const IsoDate = z.iso.date();

/**
 * http(s) URL. §3 used `z.string().url()`, which in zod 4 also accepts `javascript:` and
 * other schemes; images and links shown in the apps must be http(s).
 */
export const HttpUrl = z.httpUrl();

/** `public.user_tier` (0001). */
export const Tier = z.enum(USER_TIER_VALUES);
/** `public.audience` (0001). */
export const Audience = z.enum(AUDIENCE_VALUES);
/** `public.check_method` (0001). */
export const CheckMethod = z.enum(CHECK_METHOD_VALUES);
/** `public.redemption_mode` (0022; D11, ADR-019): swipe, staff_scan, both or code. */
export const RedemptionMode = z.enum(REDEMPTION_MODE_VALUES);
/** `public.use_frequency` (0001). Named `Frequency` in §3. */
export const Frequency = z.enum(USE_FREQUENCY_VALUES);
/** `public.content_status` (0001). */
export const ContentStatus = z.enum(CONTENT_STATUS_VALUES);
/** `public.redemption_method` (0001). */
export const RedemptionMethod = z.enum(REDEMPTION_METHOD_VALUES);
/** `redemptions.geo_result` CHECK (0006_loyalty_redemptions.sql:102-103). */
export const GeoResult = z.enum(GEO_RESULT_VALUES);

/** Part 1 §1.8: money in minor units, never floats. */
export const Money = z.object({ amount_minor: z.number().int(), currency: z.string().length(3) });
export type Money = z.infer<typeof Money>;

/**
 * Part 1 §3: sent only by the endpoints that need it (feed, map, you're here, swipe,
 * branch-only reveal). Raw coordinates are never logged (CLAUDE.md §3).
 * Staleness (`captured_at` older than 60 s → `location_stale`, Part 2 G8) is checked on the
 * server against its own clock, never here.
 */
export const LocationFix = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy_m: z.number().min(0).max(5000),
  captured_at: IsoDateTime,
  is_mocked: z.boolean().default(false), // expo-location mocked flag (OQ-ARCH-03)
});
export type LocationFix = z.infer<typeof LocationFix>;

/** Part 1 §3: an offer card in the feed, search and previews. */
export const OfferCard = z.object({
  id: Uuid,
  business_id: Uuid,
  business_name: z.string(),
  business_slug: z.string(),
  logo_url: HttpUrl.nullable(),
  branch_id: Uuid.nullable(),
  title: z.string(),
  image_url: HttpUrl.nullable(),
  audience: Audience,
  check_method: CheckMethod,
  /**
   * Product redemption mode (0022). Optional until the read RPCs (`compute_feed`,
   * `get_offer_detail`, page loaders) return it; display only, the server decides.
   */
  redemption_mode: RedemptionMode.optional(),
  frequency: Frequency,
  starts_at: IsoDateTime,
  ends_at: IsoDateTime.nullable(),
  left: z.number().int().nullable(), // null = unlimited
  sold_out: z.boolean(),
  locked: z.boolean(),
  open_now: z.boolean().optional(),
  first_visit_used: z.boolean().optional(),
  distance_m: z.number().nullable(),
  editors_pick: z.boolean().optional(),
});
export type OfferCard = z.infer<typeof OfferCard>;

/** Part 1 §3: what staff may see after a scan (D04: first name, tier, university; no photo). */
export const StudentBadge = z.object({
  first_name: z.string(),
  tier: Tier,
  university: z.string().nullable(),
});
export type StudentBadge = z.infer<typeof StudentBadge>;

/**
 * Part 1 §3: the confirmation screen payload (F05). Matches `private.redemption_payload`
 * (0013_rpc_core.sql:303-330). `one_time_code` is `char(4)` (0006_loyalty_redemptions.sql:106).
 */
export const RedemptionResult = z.object({
  redemption_id: Uuid,
  one_time_code: z.string().length(4).nullable(),
  server_time: IsoDateTime,
  redeemed_at: IsoDateTime,
  method: RedemptionMethod,
  geo_result: GeoResult,
  offer_id: Uuid,
  offer_title: z.string(),
  business_name: z.string(),
  branch_name: z.string().nullable(),
  first_name: z.string().nullable(),
  tier: Tier.nullable(),
  left_shared: z.number().int().nullable(),
  left_branch: z.number().int().nullable(),
  replayed: z.boolean(),
});
export type RedemptionResult = z.infer<typeof RedemptionResult>;

/**
 * Part 1 §1.5 / §3: the error body. `code` stays a plain string: clients treat unknown codes
 * as `internal_error` with the server's message (Part 1 §1.4).
 */
export const ApiError = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
  request_id: z.string(),
  retry_after: z.number().int().nullable().optional(),
});
export type ApiError = z.infer<typeof ApiError>;

/** Part 1 §1.5: `{ "error": { … } }`. */
export const ApiErrorEnvelope = z.object({ error: ApiError });
export type ApiErrorEnvelope = z.infer<typeof ApiErrorEnvelope>;

/** Part 1 §1.5: `meta` on every Edge Function success (`replayed` on idempotent replays, §1.6). */
export const ApiMeta = z.object({
  request_id: z.string(),
  server_time: IsoDateTime,
  replayed: z.boolean().optional(),
});
export type ApiMeta = z.infer<typeof ApiMeta>;

/** Part 1 §1.5: `{ "data": …, "meta": { … } }` for Edge Function successes. */
export const apiSuccess = <T extends z.ZodType>(data: T) => z.object({ data, meta: ApiMeta });
