// Global (super) properties and person properties.
// Source: docs/architecture/analytics-events.md §2 (globals marked by surface, D69 P6).

import type { PlanCode } from "../domain/enums.ts";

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

/**
 * `role` values (business app and portal). Source: §2. Staff devices send no events (D59), so
 * `staff_device` is not a role here.
 */
export const ANALYTICS_ROLES = ["owner", "manager"] as const;
export type AnalyticsRole = (typeof ANALYTICS_ROLES)[number];

/** `env` values. Source: §2 (staging uses a separate PostHog project). */
export const ANALYTICS_ENVS = ["development", "staging", "production"] as const;
export type AnalyticsEnv = (typeof ANALYTICS_ENVS)[number];

/** `market` values. Source: §2 (F33). */
export const ANALYTICS_MARKETS = ["GB"] as const;
export type AnalyticsMarket = (typeof ANALYTICS_MARKETS)[number];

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
 * `env` and `market` use the §2 value lists; `plan` is `public.plan_code`.
 */
export interface SuperProperties {
  readonly app: AnalyticsApp;
  readonly platform: AnalyticsPlatform;
  readonly env: AnalyticsEnv;
  readonly source: AnalyticsSourceValue;
  readonly is_internal: boolean;
  readonly app_version?: string;
  readonly ota_update_id?: string;
  readonly market?: AnalyticsMarket;
  /** Home city or chosen city. Never from GPS (§2, A5). */
  readonly city_slug?: string;
  readonly tier?: AnalyticsTier;
  readonly student_intent?: boolean;
  readonly role?: AnalyticsRole;
  readonly business_id?: string;
  readonly branch_id?: string;
  readonly plan?: PlanCode;
  readonly locale?: string;
}

/**
 * Where each §2 global is required (the "Surface" column, D69 P6):
 * `all` every event; `native` native apps only; `all_where_known` every event when known;
 * `student` student app only; `business` business app and portal only; `client` client only.
 * `distinct_id` is the event identity, not a property (identity.ts).
 */
export const GLOBAL_PROPERTY_SURFACES = {
  app: "all",
  platform: "all",
  app_version: "native",
  ota_update_id: "native",
  env: "all",
  market: "all",
  city_slug: "all_where_known",
  tier: "student",
  student_intent: "student",
  role: "business",
  business_id: "business",
  branch_id: "business",
  plan: "business",
  locale: "client",
  source: "all",
  is_internal: "all",
} as const satisfies Record<
  keyof SuperProperties,
  "all" | "native" | "all_where_known" | "student" | "business" | "client"
>;
export type GlobalPropertySurface = (typeof GLOBAL_PROPERTY_SURFACES)[keyof typeof GLOBAL_PROPERTY_SURFACES];

/** The only globals an `S∅` system counter carries (§2; A9: no person or business identifier). */
export const SYSTEM_EVENT_GLOBALS = ["app", "platform", "env", "market", "source", "city_slug"] as const;
export type SystemSuperProperties = Pick<SuperProperties, (typeof SYSTEM_EVENT_GLOBALS)[number]>;

/** Keeps only the globals allowed on an `S∅` system counter. */
export function pickSystemGlobals(globals: Partial<SuperProperties>): Partial<SystemSuperProperties> {
  const out: Record<string, unknown> = {};
  for (const key of SYSTEM_EVENT_GLOBALS) {
    if (globals[key] !== undefined) out[key] = globals[key];
  }
  return out as Partial<SystemSuperProperties>;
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
