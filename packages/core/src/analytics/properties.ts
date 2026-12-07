// Global (super) properties and person properties.
// Source: docs/architecture/analytics-events.md §2.

/** `app` values. Source: §2 global properties. */
export const ANALYTICS_APPS = [
  "student",
  "business",
  "web_public",
  "web_portal",
  "admin",
  "partner",
  "edge",
] as const;
export type AnalyticsApp = (typeof ANALYTICS_APPS)[number];

/** `platform` values. Source: §2. */
export const ANALYTICS_PLATFORMS = ["ios", "android", "web", "server"] as const;
export type AnalyticsPlatform = (typeof ANALYTICS_PLATFORMS)[number];

/**
 * `tier` values as the student app reports them. Source: §2. Note `guest` is an app state: the
 * database enum `public.user_tier` (0001) is member / verified_student / alumni only.
 */
export const ANALYTICS_TIERS = ["guest", "member", "verified_student", "alumni"] as const;
export type AnalyticsTier = (typeof ANALYTICS_TIERS)[number];

/** `role` values (business app and portal). Source: §2. */
export const ANALYTICS_ROLES = ["owner", "manager", "staff_device"] as const;
export type AnalyticsRole = (typeof ANALYTICS_ROLES)[number];

/** `source` values. Source: §2. */
export const ANALYTICS_SOURCES = ["client", "server"] as const;
export type AnalyticsSourceValue = (typeof ANALYTICS_SOURCES)[number];

/**
 * Super properties: registered once in the client, or added by `_shared/analytics.ts` on the
 * server (§2). `distinct_id` is not here: it is the event identity, see identity.ts.
 *
 * §2 says "every event carries these", but several are context-only by their own notes (`tier`
 * is student app only; `role`, `business_id`, `plan` are business context only; `branch_id`
 * "where relevant"; `app_version` / `ota_update_id` are native only). Those are optional here.
 *
 * `env`, `market` and `plan` are enums with no listed values in §2, so they are typed `string`
 * (examples: `production`, `GB`, `founding_partner`).
 */
export interface SuperProperties {
  readonly app: AnalyticsApp;
  readonly platform: AnalyticsPlatform;
  readonly env: string;
  readonly source: AnalyticsSourceValue;
  readonly is_internal: boolean;
  readonly app_version?: string;
  readonly ota_update_id?: string;
  readonly market?: string;
  /** Home city or chosen city. Never from GPS (§2, A5). */
  readonly city_slug?: string;
  readonly tier?: AnalyticsTier;
  readonly student_intent?: boolean;
  readonly role?: AnalyticsRole;
  readonly business_id?: string;
  readonly branch_id?: string;
  readonly plan?: string;
  readonly locale?: string;
}

/**
 * Person properties, set with `$set`. Source: §2 "Person properties (set with `$set`, limited to
 * these) … Nothing else." `signup_month` is `YYYY-MM` (example `2027-09`). `partner_type` and
 * `role_highest` are untyped in the doc; typed `string` here.
 */
export interface PersonProperties {
  readonly tier?: AnalyticsTier;
  readonly student_intent?: boolean;
  readonly home_city_slug?: string;
  readonly university_id?: string;
  readonly signup_month?: string;
  readonly is_referred?: boolean;
  readonly partner_type?: string;
  readonly is_18_plus?: boolean;
  /** Business users only. */
  readonly role_highest?: string;
  /** Business users only. */
  readonly business_count?: number;
}

/** The only keys allowed in `$set`. Source: §2. */
export const PERSON_PROPERTY_KEYS = [
  "tier",
  "student_intent",
  "home_city_slug",
  "university_id",
  "signup_month",
  "is_referred",
  "partner_type",
  "is_18_plus",
  "role_highest",
  "business_count",
] as const satisfies readonly (keyof PersonProperties)[];

const PERSON_KEY_SET: ReadonlySet<string> = new Set(PERSON_PROPERTY_KEYS);

/** Keep only allow-listed person properties ("Nothing else", §2). Unknown keys are dropped. */
export function pickPersonProperties(input: Readonly<Record<string, unknown>>): PersonProperties {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (PERSON_KEY_SET.has(key) && value !== undefined) out[key] = value;
  }
  return out as PersonProperties;
}
