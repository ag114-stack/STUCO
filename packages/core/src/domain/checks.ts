import type { ContentStatus } from "./enums.ts";

/**
 * Small value sets enforced by CHECK constraints or SQL function signatures rather than
 * Postgres enums. Each cites the line that defines it.
 */

/** `redemptions.geo_result` (supabase/migrations/0006_loyalty_redemptions.sql:102-103). */
export const GEO_RESULT_VALUES = ["confirmed", "unconfirmed", "not_applicable"] as const;
export type GeoResult = (typeof GEO_RESULT_VALUES)[number];

/**
 * `public.svc_geofence_result(...).result` (0013_rpc_core.sql:171-198). `too_far` is never
 * stored: `redeem_offer` refuses it.
 */
export const GEOFENCE_RESULT_VALUES = ["confirmed", "unconfirmed", "too_far"] as const;
export type GeofenceResult = (typeof GEOFENCE_RESULT_VALUES)[number];

/** `student_devices.platform` (0003_people.sql:77). */
export const DEVICE_PLATFORM_VALUES = ["ios", "android", "web"] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORM_VALUES)[number];

/** Scan token types: ID QR, Offer QR, backup code (`private.scan_sessions.token_type`, 0006_loyalty_redemptions.sql:170; Part 1 §6.3). */
export const SCAN_TOKEN_TYPE_VALUES = ["I", "O", "B"] as const;
export type ScanTokenType = (typeof SCAN_TOKEN_TYPE_VALUES)[number];

/** `privacy_complaints.status` (0009_messaging_audit.sql:162-163). */
export const PRIVACY_COMPLAINT_STATUS_VALUES = [
  "received",
  "acknowledged",
  "investigating",
  "resolved",
  "closed",
] as const;
export type PrivacyComplaintStatus = (typeof PRIVACY_COMPLAINT_STATUS_VALUES)[number];

/** Day keys used in `offers.valid_slots[].days` (`to_char(.., 'Dy')` lower-cased, 0013:139). */
export const WEEKDAY_VALUES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAY_VALUES)[number];

/**
 * Parent row kinds accepted by `private.parent_ref(p_kind, p_id)` and the composite type
 * `private.parent_ref (business_id uuid, status content_status)` (0011_helpers.sql:206-214).
 * Used by RLS on child rows (offer_branches, template_branches, event_branches).
 */
export const PARENT_KIND_VALUES = ["offer", "template", "event"] as const;
export type ParentKind = (typeof PARENT_KIND_VALUES)[number];

export interface ParentRef {
  business_id: string;
  status: ContentStatus;
}
