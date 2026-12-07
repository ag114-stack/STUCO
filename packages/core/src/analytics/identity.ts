// Analytics identity and consent.
//
// Sources:
// - A1 / D59: PostHog's `distinct_id` is the random `analytics_id`, never the Supabase user ID.
//   docs/architecture/analytics-events.md §0 A1, §2 `distinct_id`, §8 ("identify() is never
//   called with the Supabase ID or an email"); docs/decisions/product-decisions.md D59.
// - supabase/migrations/0018_analytics_ids.sql: `analytics_id uuid` on `profiles`,
//   `business_users` and `partner_users`; staff devices use `'staff_' || staff_devices.id`.
// - A8 / D57 / D59: strict opt-in everywhere, default Off. The server reads
//   `profiles.analytics_opt_in` (0003_people.sql, default false) and never trusts a client flag.
//
// NEVER build an AnalyticsId from `auth.users.id`, `profiles.id`, `business_users.user_id` or any
// other database key. The two are both UUIDs, so this cannot be checked at runtime: the brand
// exists so that only code which has read an `analytics_id` column calls `analyticsIdFromColumn`.

declare const analyticsIdBrand: unique symbol;

/** A PostHog distinct ID: an `analytics_id` column value or a staff device ID. */
export type AnalyticsId = string & { readonly [analyticsIdBrand]: "AnalyticsId" };

/** `distinct_id` for personless `S∅` events. Source: analytics-events.md §1 "Sources". */
export const SYSTEM_DISTINCT_ID = "system";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Brand a value read from `profiles.analytics_id`, `business_users.analytics_id` or
 * `partner_users.analytics_id` (0018). Throws if it is not a UUID.
 *
 * Do not pass a user ID here. A user ID is also a UUID, so the mistake is invisible to this
 * check and would link analytics to the database key (A1, §8).
 */
export function analyticsIdFromColumn(analyticsIdColumnValue: string): AnalyticsId {
  if (!UUID_RE.test(analyticsIdColumnValue)) {
    throw new TypeError("analytics_id must be a UUID read from an analytics_id column (0018)");
  }
  return analyticsIdColumnValue.toLowerCase() as AnalyticsId;
}

/**
 * Distinct ID for a staff device: `staff_{device_id}`, the device and not the staff member.
 * Sources: 0018_analytics_ids.sql comment; analytics-events.md §8.
 */
export function staffDeviceAnalyticsId(staffDeviceId: string): AnalyticsId {
  if (!UUID_RE.test(staffDeviceId)) {
    throw new TypeError("staff device id must be a UUID (staff_devices.id)");
  }
  return `staff_${staffDeviceId.toLowerCase()}` as AnalyticsId;
}

export interface ConsentState {
  /**
   * The person's stored analytics opt-in: `profiles.analytics_opt_in` on the server, or the
   * consent the client has just recorded. Business and partner users have no stored opt-in yet,
   * so callers pass `false` for them and their `S` events are dropped (analytics-events.md §1
   * "Consent gate", §8 "Server events").
   */
  readonly analyticsOptIn?: boolean | null;
}

/** Strict opt-in (A8, D57, D59): capture only on an explicit `true`. Missing or null means no. */
export function shouldCapture(consent: ConsentState | null | undefined): boolean {
  return consent?.analyticsOptIn === true;
}
