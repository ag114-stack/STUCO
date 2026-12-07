/**
 * Server-side feature flags seeded in `public.feature_flags`
 * (table: supabase/migrations/0010_growth_events.sql:160; seed: 0019_seed_reference.sql:287-303).
 *
 * The server decides (CLAUDE.md rule 1): Edge Functions and SQL read `public.feature_flags`
 * and return 403 `feature_disabled` for switched-off features (API Part 1 §1.12). The values
 * here are only the seeded defaults, for the apps to fall back to (the safe "off" state)
 * before flags have loaded. A client-side flag may hide UI; it never unlocks anything.
 *
 * Only the 14 seeded keys are listed. The kill switches and PostHog-only flags proposed in
 * docs/architecture/analytics-events.md §7 are not seeded yet (OQ-GAP-08), so they are
 * deliberately absent.
 */

export type FlagPhase = "P1b" | "P2";

export interface FeatureFlagDefinition {
  readonly key: string;
  /** `enabled` in the 0019 seed. */
  readonly seededDefault: boolean;
  /** Phase the feature belongs to, from the seed description. */
  readonly phase: FlagPhase;
  /** Seed description, verbatim. */
  readonly description: string;
}

/** In seed order. `description` is copied verbatim from 0019_seed_reference.sql:289-302. */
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
 * Flag values at the Bath launch (P1, September 2027): everything off. P1b and P2 features
 * (Events tab, notifications and marketing push (D40), Boost, ID photo verification, brand
 * console…) stay off until an explicit decision switches them on in `public.feature_flags`.
 */
export const P1_LAUNCH_DEFAULTS: Readonly<Record<FlagKey, false>> = Object.freeze(
  Object.fromEntries(FEATURE_FLAGS.map((flag) => [flag.key, false])) as Record<FlagKey, false>,
);
