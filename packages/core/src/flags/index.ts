/**
 * Server-side feature flags seeded in `public.feature_flags`
 * (table: supabase/migrations/0010_growth_events.sql:160; seed: 0019_seed_reference.sql:287-303,
 * plus the three Mirror kill switches in 0021_api_support.sql §3, Stage F decision F).
 *
 * The server decides (CLAUDE.md rule 1): Edge Functions and SQL read `public.feature_flags`
 * and return 403 `feature_disabled` for switched-off features (API Part 1 §1.12). The values
 * here are only the seeded defaults, for the apps to fall back to (the safe "off" state)
 * before flags have loaded. A client-side flag may hide UI; it never unlocks anything.
 *
 * Only the 20 seeded keys are listed (0019, 0021 and the three P1b gates of 0022, OQ-SCOPE-23,
 * OQ-SCOPE-24). The five PostHog-only flags proposed in
 * docs/architecture/analytics-events.md §7 are not Mirror flags and are deliberately absent.
 *
 * Kill switches (phase "P1") are inverted: `enabled = true` means the feature is KILLED and the
 * Edge Function returns 403 `feature_disabled`. Their seeded (and launch) value is false, so the
 * features run.
 */

export type FlagPhase = "P1" | "P1b" | "P2";

export interface FeatureFlagDefinition {
  readonly key: string;
  /** `enabled` in the seed (0019, or 0021 for the kill switches). */
  readonly seededDefault: boolean;
  /** Phase the feature belongs to, from the seed description. */
  readonly phase: FlagPhase;
  /** Seed description, verbatim. */
  readonly description: string;
}

/** In seed order. `description` is copied verbatim from 0019_seed_reference.sql:289-302, 0021 §3 and 0022. */
export const FEATURE_FLAGS = [
  {
    key: "events_tab",
    seededDefault: false,
    phase: "P1b",
    description: 'Events tab live (P1b); P1 shows "Coming soon"',
  },
  {
    key: "verify_reminders",
    seededDefault: false,
    phase: "P1b",
    description: "Yearly re-check reminders (P1b)",
  },
  {
    key: "partner_dashboard",
    seededDefault: false,
    phase: "P1b",
    description: "Partner portal dashboard (P1b)",
  },
  {
    key: "owner_approval",
    seededDefault: false,
    phase: "P1b",
    description: "Owner approval of manager content (P1b)",
  },
  {
    key: "id_photo_verification",
    seededDefault: false,
    phase: "P2", // P2 in the UK, P3 in India (D03)
    description: "Student ID photo verification (P2 UK, P3 India)",
  },
  {
    key: "ntf_push_prompt",
    seededDefault: false,
    phase: "P2",
    description: "Push permission prompt (P2)",
  },
  {
    key: "ntf_marketing",
    seededDefault: false,
    phase: "P2",
    description: "Marketing notifications (P2)",
  },
  {
    key: "ntf_business",
    seededDefault: false,
    phase: "P2",
    description: "Business messaging (P2)",
  },
  {
    key: "ntf_followed",
    seededDefault: false,
    phase: "P2",
    description: "Followed business alerts (P2)",
  },
  {
    key: "ntf_events",
    seededDefault: false,
    phase: "P2",
    description: "Event reminders (P2)",
  },
  {
    key: "ntf_weekly_email",
    seededDefault: false,
    phase: "P2",
    description: "Weekly deals email (P2)",
  },
  {
    key: "ntf_sponsored",
    seededDefault: false,
    phase: "P2",
    description: "Sponsored notifications (P2)",
  },
  { key: "boost", seededDefault: false, phase: "P2", description: "Boost (P2)" },
  { key: "brand_console", seededDefault: false, phase: "P2", description: "Brand console (P2)" },
  {
    key: "kill_swipe_redemption",
    seededDefault: false,
    phase: "P1",
    description: "Kill switch (P1): on stops swipe redemption; staff scan still works",
  },
  {
    key: "kill_code_reveal",
    seededDefault: false,
    phase: "P1",
    description: "Kill switch (P1): on stops till and online code reveals",
  },
  {
    key: "kill_affiliate",
    seededDefault: false,
    phase: "P1",
    description: "Kill switch (P1): on hides Brands & Online and stops affiliate clicks",
  },
  // 0022 P1b gates (integration §4.1): seeded off, the jobs and paths stay built but do nothing.
  {
    key: "location_billing_auto",
    seededDefault: false,
    phase: "P1b",
    description:
      "Automatic mid-term location billing from branch-create and branch-set-status, BP-106 (P1b); off = branch queued for a manual invoice",
  },
  {
    key: "partner_budget_expiry",
    seededDefault: false,
    phase: "P1b",
    description:
      "Partner budget-queue expiry job, INF-48 (P1b); while off the 04:30 job runs and changes nothing",
  },
  {
    key: "guarantee_automation",
    seededDefault: false,
    phase: "P1b",
    description:
      "Student Guarantee automation, ADM-47 (P1b); while off guarantee_check and guarantee_extend do nothing",
  },
] as const satisfies readonly FeatureFlagDefinition[];

export type FlagKey = (typeof FEATURE_FLAGS)[number]["key"];

export const FLAG_KEYS: readonly FlagKey[] = FEATURE_FLAGS.map((flag) => flag.key);

export function isFlagKey(value: unknown): value is FlagKey {
  return typeof value === "string" && (FLAG_KEYS as readonly string[]).includes(value);
}

/** Keys for a phase (e.g. every P2 flag). */
export function flagKeysForPhase(phase: FlagPhase): FlagKey[] {
  return FEATURE_FLAGS.filter((flag) => flag.phase === phase).map((flag) => flag.key);
}

/**
 * Flag values at the Bath launch (P1, September 2027): everything off (for the kill switches,
 * off means the feature runs). P1b and P2 features
 * (Events tab, notifications and marketing push (D40), Boost, ID photo verification, brand
 * console…) stay off until an explicit decision switches them on in `public.feature_flags`.
 */
export const P1_LAUNCH_DEFAULTS: Readonly<Record<FlagKey, false>> = Object.freeze(
  Object.fromEntries(FEATURE_FLAGS.map((flag) => [flag.key, false])) as Record<FlagKey, false>,
);
