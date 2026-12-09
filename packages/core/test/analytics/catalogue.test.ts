import { describe, expect, expectTypeOf, it } from "vitest";

import {
  ANALYTICS_EVENTS,
  ANALYTICS_EVENT_COUNTS,
  DISTANCE_BANDS,
  EVENT_NAMES,
  type EventName,
  type EventProps,
  POSTHOG_BUILT_IN_EVENTS,
  REDEMPTION_FAILURE_REASONS,
  SAFE_KEY_EXCEPTIONS,
  formatEventCountSentence,
  forbiddenKeyReason,
  getEventSpec,
  isEventName,
} from "../../src/analytics/index.ts";
import type { EventSpec } from "../../src/analytics/spec.ts";
import { isErrorCode } from "../../src/constants/index.ts";
import { GEO_RESULT_VALUES } from "../../src/domain/checks.ts";
import { PUBLIC_ENUMS, type PublicEnumName } from "../../src/domain/enums.ts";

const specs = Object.entries(ANALYTICS_EVENTS) as [EventName, EventSpec][];

describe("analytics catalogue: counts", () => {
  // The §3.1–3.16 tables hold 182 names: 2 PostHog built-ins ($screen, $pageview) and 180 custom
  // events, of which 9 are marked *new*. §3.17 adds 10 dormant P2 names. The dictionary header is
  // generated from ANALYTICS_EVENT_COUNTS (D69 P7).
  it("computes the counts the dictionary header is generated from", () => {
    expect(ANALYTICS_EVENT_COUNTS).toEqual({ custom: 180, builtIn: 2, dormant: 10 });
    expect(formatEventCountSentence(ANALYTICS_EVENT_COUNTS)).toBe(
      "**180 custom events in §3.1–3.16 plus 2 PostHog built-ins, and 10 dormant P2 events in §3.17**",
    );
  });

  it("has 180 custom §3.1–3.16 events, 9 of them new", () => {
    const live = specs.filter(([, s]) => s.dormant !== true);
    expect(live).toHaveLength(180);
    expect(live.filter(([, s]) => s.isNew === true)).toHaveLength(9);
  });

  it("has 10 dormant §3.17 P2 events, 190 entries in total", () => {
    const dormant = specs.filter(([, s]) => s.dormant === true);
    expect(dormant).toHaveLength(10);
    expect(dormant.every(([, s]) => s.section === "3.17")).toBe(true);
    expect(EVENT_NAMES).toHaveLength(190);
  });

  it("does not claim the dictionary header's 148", () => {
    expect(EVENT_NAMES.length).not.toBe(148);
  });

  it("has a per-section breakdown that sums to 180", () => {
    const bySection: Record<string, number> = {};
    for (const [, s] of specs) if (s.dormant !== true) bySection[s.section] = (bySection[s.section] ?? 0) + 1;
    expect(bySection).toEqual({
      "3.1": 22,
      "3.2": 10,
      "3.3": 19,
      "3.4": 10,
      "3.5": 3,
      "3.6": 7,
      "3.7": 9,
      "3.8": 14,
      "3.9": 4,
      "3.10": 3,
      "3.11": 27,
      "3.12": 16,
      "3.13": 10,
      "3.14": 18,
      "3.15": 5,
      "3.16": 3,
    });
  });
});

describe("analytics catalogue: uniqueness and built-ins", () => {
  it("has no duplicate names, including against the built-ins", () => {
    const all = [...EVENT_NAMES, ...Object.keys(POSTHOG_BUILT_IN_EVENTS)];
    expect(new Set(all).size).toBe(all.length);
  });

  it("keeps PostHog built-ins out of the custom catalogue", () => {
    expect(Object.keys(POSTHOG_BUILT_IN_EVENTS)).toEqual(["$screen", "$pageview"]);
    expect(isEventName("$screen")).toBe(false);
    expect(isEventName("$pageview")).toBe(false);
    expect(EVENT_NAMES.some((n) => n.startsWith("$"))).toBe(false);
  });

  it("looks events up safely", () => {
    expect(getEventSpec("redemption_confirmed")?.src).toBe("S");
    expect(getEventSpec("toString")).toBeUndefined();
    expect(getEventSpec("not_an_event")).toBeUndefined();
  });
});

describe("analytics catalogue: naming rules (§1)", () => {
  const SNAKE_OBJECT_ACTION = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
  const IRREGULAR_PAST = new Set([
    "shown",
    "sent",
    "set",
    "chosen",
    "taken",
    "given",
    "made",
    "hit",
    "undone",
    "went",
    "sold",
    "held",
  ]);
  const isPast = (segment: string): boolean => segment.endsWith("ed") || IRREGULAR_PAST.has(segment);

  it("uses snake_case object_action for every event", () => {
    expect(EVENT_NAMES.filter((n) => !SNAKE_OBJECT_ACTION.test(n))).toEqual([]);
  });

  it("ends in a past-tense action, with phrasal exceptions and no violations (D69 P5)", () => {
    const phrasal: string[] = [];
    const violations: string[] = [];
    for (const name of EVENT_NAMES) {
      const segments = name.split("_");
      if (isPast(segments.at(-1) ?? "")) continue;
      // A past-tense verb followed by a particle or complement ("sold_out", "went_live").
      if (segments.slice(1, -1).some(isPast)) phrasal.push(name);
      else violations.push(name);
    }
    expect(phrasal.sort()).toEqual([
      "business_went_live",
      "device_signed_out",
      "notification_held_back",
      "offer_copied_to_branches",
      "offer_edited_by_stuco",
      "offer_sold_out",
      "search_returned_empty",
      "subscription_downgraded_to_free",
    ]);
    expect(violations).toEqual([]);
  });

  it("uses snake_case property names and enum values", () => {
    const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;
    const ENUM = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;
    for (const [name, spec] of specs) {
      for (const [key, prop] of Object.entries(spec.props)) {
        expect(SNAKE.test(key), `${name}.${key}`).toBe(true);
        for (const v of prop.values ?? []) expect(ENUM.test(v), `${name}.${key}=${v}`).toBe(true);
      }
    }
  });
});

describe("analytics catalogue: privacy (§8)", () => {
  it("contains no forbidden property names", () => {
    const offenders: string[] = [];
    for (const [name, spec] of specs) {
      for (const key of Object.keys(spec.props)) {
        if (forbiddenKeyReason(key) !== null) offenders.push(`${name}.${key}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("uses every safe-key exception (no stale allow-list entries)", () => {
    const keys = new Set(specs.flatMap(([, s]) => Object.keys(s.props)));
    for (const key of SAFE_KEY_EXCEPTIONS.keys()) expect(keys.has(key), key).toBe(true);
  });

  it("has no coordinates: distance is always a band (A5)", () => {
    expect(ANALYTICS_EVENTS.offer_viewed.props.distance_band.values).toBe(DISTANCE_BANDS);
    expect(ANALYTICS_EVENTS.redemption_confirmed.props.distance_band.values).toBe(DISTANCE_BANDS);
  });

  it("never carries a user ID property (A1)", () => {
    const keys = specs.flatMap(([, s]) => Object.keys(s.props));
    expect(keys.filter((k) => /(^|_)user_id$|^distinct_id$/.test(k))).toEqual([]);
  });
});

describe("analytics catalogue: founder decisions 2026-12-08 (D69)", () => {
  it("gives S∅ system counters no identifiers (A9, P8)", () => {
    for (const [name, spec] of specs.filter(([, s]) => s.src === "S∅")) {
      for (const [key, prop] of Object.entries(spec.props)) {
        expect(prop.type === "uuid" || prop.type === "uuid[]", `${name}.${key}`).toBe(false);
        expect(key.endsWith("_id"), `${name}.${key}`).toBe(false);
      }
    }
  });

  it("closes enums against their DB enums (P3)", () => {
    const table: [EventName, string, PublicEnumName][] = [
      ["verification_completed", "method", "verification_method"],
      ["tier_changed", "from", "user_tier"],
      ["tier_changed", "to", "user_tier"],
      ["offer_viewed", "audience", "audience"],
      ["offer_viewed", "check_method", "check_method"],
      ["offer_viewed", "redemption_mode", "redemption_mode"],
      ["offer_viewed", "frequency", "use_frequency"],
      ["redeem_tapped", "check_method", "check_method"],
      ["redeem_tapped", "redemption_mode", "redemption_mode"],
      ["redemption_confirmed", "method", "redemption_method"],
      ["redemption_confirmed", "audience", "audience"],
      ["redemption_confirmed", "frequency", "use_frequency"],
      ["redemption_failed", "method", "redemption_method"],
      ["confirmation_screen_closed", "method", "redemption_method"],
      ["redemption_undone", "method", "redemption_method"],
      ["offer_sold_out", "scope", "quantity_mode"],
      ["stamp_corrected", "actor_role", "team_role"],
      ["report_submitted", "reason", "case_reason"],
      ["report_submitted", "priority", "case_priority"],
      ["case_business_replied", "actor_role", "team_role"],
      ["case_escalated", "case_priority", "case_priority"],
      ["case_resolved", "outcome", "case_outcome"],
      ["affiliate_link_clicked", "audience", "audience"],
      ["partner_code_applied", "partner_type", "partner_type"],
      ["partner_application_submitted", "partner_type", "partner_type"],
      ["partner_approved", "partner_type", "partner_type"],
      ["business_check_method_chosen", "redemption_mode", "redemption_mode"],
      ["business_signup_submitted", "plan_chosen", "plan_code"],
      ["branch_added", "plan", "plan_code"],
      ["business_closed", "plan", "plan_code"],
      ["offer_submitted", "audience", "audience"],
      ["offer_submitted", "check_method", "check_method"],
      ["offer_submitted", "redemption_mode", "redemption_mode"],
      ["offer_submitted", "frequency", "use_frequency"],
      ["offer_submitted", "quantity_mode", "quantity_mode"],
      ["offer_submitted", "actor_role", "team_role"],
      ["plan_limit_hit", "plan", "plan_code"],
      ["punch_card_template_submitted", "audience", "audience"],
      ["staff_device_revoked", "actor_role", "team_role"],
      ["subscription_renewed", "plan", "plan_code"],
    ];
    for (const [event, prop, dbEnum] of table) {
      const spec = (ANALYTICS_EVENTS[event] as EventSpec).props[prop];
      expect(spec?.values, `${event}.${prop}`).toEqual([...PUBLIC_ENUMS[dbEnum]]);
    }
    for (const event of [
      "redemption_confirmed",
      "redemption_failed",
      "confirmation_screen_closed",
    ] as const) {
      expect((ANALYTICS_EVENTS[event] as EventSpec).props["geo_result"]?.values).toEqual([
        ...GEO_RESULT_VALUES,
      ]);
    }
  });

  it("uses API error codes as outcome values (P1)", () => {
    const table: [EventName, string, readonly string[]][] = [
      ["signup_blocked", "reason", []],
      ["verification_failed", "reason", ["wrong_code"]],
      ["scan_performed", "result", ["ok"]],
      ["fp_checkout_blocked", "reason", []],
      ["partner_application_blocked", "reason", []],
      ["partner_code_rejected", "reason", []],
      ["redemption_failed", "reason", []],
    ];
    for (const [event, prop, outcomes] of table) {
      const values = (ANALYTICS_EVENTS[event] as EventSpec).props[prop]?.values ?? [];
      expect(values.length, `${event}.${prop}`).toBeGreaterThan(0);
      for (const value of values) {
        if (outcomes.includes(value)) continue;
        expect(isErrorCode(value), `${event}.${prop}=${value}`).toBe(true);
      }
    }
    expect(REDEMPTION_FAILURE_REASONS.every((code) => isErrorCode(code))).toBe(true);
    expect(ANALYTICS_EVENTS.redemption_failed.props.reason.values).toEqual(REDEMPTION_FAILURE_REASONS);
  });

  it("uses one name per concept (P4)", () => {
    expect(Object.keys(ANALYTICS_EVENTS.clock_skew_warning_shown.props)).toEqual(["clock_offset_band"]);
    expect(ANALYTICS_EVENTS.clock_skew_warning_shown.props.clock_offset_band.values).toEqual(
      ANALYTICS_EVENTS.digital_id_opened.props.clock_offset_band.values,
    );
    for (const event of [
      "business_approved",
      "offer_paused",
      "offer_resumed",
      "staff_device_revoked",
    ] as const) {
      expect((ANALYTICS_EVENTS[event] as EventSpec).props["actor"]?.values, event).toEqual([
        "business",
        "stuco",
        "system",
      ]);
    }
    expect(ANALYTICS_EVENTS.offer_viewed.props.branch_id.nullable).toBe(true);
  });

  it("owns each event's props after the paired rows were split (P2)", () => {
    expect(ANALYTICS_EVENTS.app_rating_prompt_shown.props).toEqual({});
    expect(ANALYTICS_EVENTS.join_brand_requested.props).toEqual({});
    expect(ANALYTICS_EVENTS.owner_invite_sent.props).toEqual({});
    expect(Object.keys(ANALYTICS_EVENTS.brand_page_viewed.props)).toEqual(["business_id", "entry"]);
  });
});

describe("analytics catalogue: compile-time types", () => {
  it("derives property types from the runtime catalogue", () => {
    expectTypeOf<EventProps<"signup_started">>().toEqualTypeOf<{
      method: "apple" | "google" | "email";
      has_ref_link: boolean;
    }>();
    expectTypeOf<EventProps<"search_performed">>().toEqualTypeOf<{
      query_length: number;
      results_count: number;
      has_location: boolean;
      matched_category_id?: string | null;
    }>();
    expectTypeOf<EventProps<"offer_viewed">["distance_band"]>().toEqualTypeOf<
      "0_15m" | "15_50m" | "50_200m" | "200m_1km" | "1_5km" | "5km_plus"
    >();
    expectTypeOf<EventProps<"login_completed">>().toEqualTypeOf<{ method: "apple" | "google" | "email" }>();
    // Open enum (no listed values) is a plain string.
    expectTypeOf<EventProps<"support_contact_submitted">["topic"]>().toEqualTypeOf<string>();
    expectTypeOf<EventProps<"interests_set">["category_ids"]>().toEqualTypeOf<readonly string[]>();
    expectTypeOf<EventProps<"data_export_requested">>().toEqualTypeOf<Record<never, never>>();
    expectTypeOf<"not_an_event">().not.toExtend<EventName>();
  });
});
