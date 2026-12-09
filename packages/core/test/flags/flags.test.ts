import { describe, expect, it } from "vitest";
import {
  FEATURE_FLAGS,
  FLAG_KEYS,
  P1_LAUNCH_DEFAULTS,
  flagKeysForPhase,
  isFlagKey,
  type FlagKey,
} from "../../src/flags/index.ts";
import { allMigrations } from "../domain/sql.ts";

/** Every `(key, enabled, description)` row inserted into public.feature_flags by any migration. */
function seededFlags(): Array<{ key: string; enabled: boolean; description: string }> {
  const rows: Array<{ key: string; enabled: boolean; description: string }> = [];
  for (const [, sql] of allMigrations()) {
    for (const block of sql.matchAll(
      /insert\s+into\s+public\.feature_flags\s*\(key,\s*enabled,\s*description\)\s*values([\s\S]*?)on\s+conflict/gi,
    )) {
      for (const row of (block[1] ?? "").matchAll(
        /\(\s*'([^']+)',\s*(true|false),\s*'((?:[^']|'')*)'\s*\)/g,
      )) {
        rows.push({
          key: row[1] ?? "",
          enabled: row[2] === "true",
          description: (row[3] ?? "").replace(/''/g, "'"),
        });
      }
    }
  }
  return rows;
}

describe("feature flags mirror the migration seeds (0019 + 0021 + 0022)", () => {
  const seed = seededFlags();

  it("finds the 20 seeded flags (17 before 0022; needs 0022_stage_g_support.sql)", () => {
    expect(seed).toHaveLength(20);
  });

  it("lists 20 flags", () => {
    expect(FEATURE_FLAGS).toHaveLength(20);
  });

  it("has exactly the seeded keys, in seed order (needs 0022)", () => {
    expect([...FLAG_KEYS]).toEqual(seed.map((row) => row.key));
  });

  it("matches each seeded default and description verbatim (needs 0022)", () => {
    expect(
      FEATURE_FLAGS.map(({ key, seededDefault, description }) => ({
        key,
        enabled: seededDefault,
        description,
      })),
    ).toEqual(seed);
  });

  it("derives each phase from the seed description", () => {
    for (const flag of FEATURE_FLAGS) expect(flag.description).toContain(`(${flag.phase}`);
  });

  it("includes the three Mirror kill switches, seeded off (decision F)", () => {
    expect(flagKeysForPhase("P1")).toEqual(["kill_swipe_redemption", "kill_code_reveal", "kill_affiliate"]);
    for (const key of flagKeysForPhase("P1")) expect(P1_LAUNCH_DEFAULTS[key]).toBe(false);
  });

  it("does not include PostHog-only flags (analytics-events.md §7)", () => {
    for (const key of ["onboarding_tips", "app_rating_prompt", "redemption_feedback", "exp_feed_row_order"]) {
      expect(isFlagKey(key)).toBe(false);
    }
  });
});

describe("P1_LAUNCH_DEFAULTS", () => {
  it("has every flag, all off", () => {
    expect(Object.keys(P1_LAUNCH_DEFAULTS)).toEqual([...FLAG_KEYS]);
    expect(Object.values(P1_LAUNCH_DEFAULTS).every((value) => value === false)).toBe(true);
  });

  it("keeps the P2 features off at launch (D40 no push or marketing; Boost; ID photo; brand console)", () => {
    const p2: FlagKey[] = [
      "id_photo_verification",
      "ntf_push_prompt",
      "ntf_marketing",
      "ntf_business",
      "ntf_followed",
      "ntf_events",
      "ntf_weekly_email",
      "ntf_sponsored",
      "boost",
      "brand_console",
    ];
    expect(flagKeysForPhase("P2")).toEqual(p2);
    for (const key of p2) expect(P1_LAUNCH_DEFAULTS[key]).toBe(false);
  });

  it("keeps the P1b features off at launch", () => {
    expect(flagKeysForPhase("P1b")).toEqual([
      "events_tab",
      "verify_reminders",
      "partner_dashboard",
      "owner_approval",
      "location_billing_auto",
      "partner_budget_expiry",
      "guarantee_automation",
    ]);
    for (const key of flagKeysForPhase("P1b")) expect(P1_LAUNCH_DEFAULTS[key]).toBe(false);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(P1_LAUNCH_DEFAULTS)).toBe(true);
  });

  it("isFlagKey", () => {
    expect(isFlagKey("boost")).toBe(true);
    expect(isFlagKey("BOOST")).toBe(false);
    expect(isFlagKey(null)).toBe(false);
  });
});
