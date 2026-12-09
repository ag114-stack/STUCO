import { describe, expect, it } from "vitest";

import {
  AnalyticsEventError,
  type CaptureContext,
  type EventName,
  type EventProps,
  SYSTEM_DISTINCT_ID,
  analyticsIdFromColumn,
  buildEvent,
  SYSTEM_EVENT_GLOBALS,
  pickSystemGlobals,
  shouldCapture,
  validateEventProps,
} from "../../src/analytics/index.ts";

const AID = analyticsIdFromColumn("5f1c2b9e-3d4a-4c6b-9e8f-0a1b2c3d4e5f");
const OFFER = "0b6f6c1e-8a43-4d2b-9f3e-2c1d0e9f8a7b";
const BUSINESS = "6a9e1f3c-2b4d-4e5f-8a7b-9c0d1e2f3a4b";

const client: CaptureContext = { runtime: "client", subject: "student", analyticsOptIn: true, dev: true };
const server: CaptureContext = {
  runtime: "server",
  subject: "student",
  analyticsOptIn: true,
  distinctId: AID,
  dev: true,
};

const redemption: EventProps<"redemption_confirmed"> = {
  offer_id: OFFER,
  business_id: BUSINESS,
  branch_id: null,
  method: "online_click",
  geo_result: "not_applicable",
  distance_band: "5km_plus",
  audience: "students_only",
  frequency: "weekly",
  is_first_visit: false,
  is_first_ever: true,
  is_limited: false,
  latency_ms: 640,
};

/** Bypass the compile-time types to exercise runtime validation. */
function loose(props: Record<string, unknown>): never {
  return props as never;
}

describe("consent gate (A8, D57, D59)", () => {
  it("is strict opt-in: only an explicit true captures", () => {
    expect(shouldCapture({ analyticsOptIn: true })).toBe(true);
    expect(shouldCapture({ analyticsOptIn: false })).toBe(false);
    expect(shouldCapture({ analyticsOptIn: null })).toBe(false);
    expect(shouldCapture({})).toBe(false);
    expect(shouldCapture(undefined)).toBe(false);
    expect(shouldCapture(null)).toBe(false);
  });

  it("returns null for client and server events without opt-in, even in dev", () => {
    const props = { method: "apple", has_ref_link: true } as const;
    expect(buildEvent("signup_started", props, { ...client, analyticsOptIn: false })).toBeNull();
    expect(
      buildEvent("signup_started", props, { runtime: "client", subject: "student", dev: true }),
    ).toBeNull();
    expect(
      buildEvent("redemption_confirmed", redemption, { ...server, analyticsOptIn: undefined }),
    ).toBeNull();
  });

  it("gates business and partner S events on their own opt-in (0022 columns)", () => {
    const business: CaptureContext = { ...server, subject: "business_user" };
    expect(
      buildEvent("branch_added", { branch_count: 2, plan: "free" }, { ...business, analyticsOptIn: false }),
    ).toBeNull();
    expect(buildEvent("branch_added", { branch_count: 2, plan: "free" }, business)).toEqual({
      event: "branch_added",
      distinctId: AID,
      properties: { branch_count: 2, plan: "free" },
    });
    expect(
      buildEvent(
        "partner_approved",
        { partner_type: "society", days_to_approve: 2 },
        { ...server, subject: "partner_user", analyticsOptIn: false },
      ),
    ).toBeNull();
  });

  it("sends personless S∅ events as system, without a person profile", () => {
    const payload = buildEvent(
      "offer_sold_out",
      loose({ offer_id: OFFER, scope: "shared", quantity: 50, minutes_to_sell_out: 38 }),
      { runtime: "server", subject: "system", analyticsOptIn: false, dev: true },
    );
    // offer_id is not in the catalogue any more (D69 P8): it is stripped, never sent.
    expect(payload).toEqual({
      event: "offer_sold_out",
      distinctId: SYSTEM_DISTINCT_ID,
      properties: {
        scope: "shared",
        quantity: 50,
        minutes_to_sell_out: 38,
        $process_person_profile: false,
      },
    });
  });
});

describe("buildEvent", () => {
  it("builds a server event with the analytics_id and $insert_id", () => {
    const payload = buildEvent("redemption_confirmed", redemption, { ...server, insertId: "r-1" });
    expect(payload?.distinctId).toBe(AID);
    expect(payload?.properties).toEqual({ ...redemption, $insert_id: "r-1" });
  });

  it("leaves the distinct ID to the SDK on the client", () => {
    const payload = buildEvent("signup_started", { method: "email", has_ref_link: false }, client);
    expect(payload).toEqual({
      event: "signup_started",
      properties: { method: "email", has_ref_link: false },
    });
  });

  it("never sends for a staff device, even with opt-in and in dev (D59)", () => {
    const staff: CaptureContext = { ...server, subject: "staff_device" };
    expect(buildEvent("staff_device_linked", { seconds_to_claim: 22 }, staff)).toBeNull();
    expect(
      buildEvent("scan_error_shown", { error_code: "cooldown" }, { ...client, subject: "staff_device" }),
    ).toBeNull();
  });

  it("still builds S∅ counters triggered by a staff-device action, without identity", () => {
    expect(
      buildEvent(
        "offer_sold_out",
        { scope: "per_branch", quantity: 10, minutes_to_sell_out: 5 },
        { runtime: "server", subject: "staff_device", dev: true },
      ),
    ).toEqual({
      event: "offer_sold_out",
      distinctId: SYSTEM_DISTINCT_ID,
      properties: {
        scope: "per_branch",
        quantity: 10,
        minutes_to_sell_out: 5,
        $process_person_profile: false,
      },
    });
  });

  it("refuses a person event with a system subject", () => {
    const system: CaptureContext = { ...server, subject: "system" };
    expect(() => buildEvent("redemption_confirmed", redemption, system)).toThrow(/system counters/);
    expect(buildEvent("redemption_confirmed", redemption, { ...system, dev: false })).toBeNull();
  });

  it("treats nullable props as optional", () => {
    const props = { query_length: 7, results_count: 5, has_location: true };
    expect(buildEvent("search_performed", props, client)?.properties).toEqual(props);
    expect(
      buildEvent("search_performed", { ...props, matched_category_id: null }, client)?.properties,
    ).toEqual({
      ...props,
      matched_category_id: null,
    });
  });

  it("drops unknown but harmless props", () => {
    const payload = buildEvent("signup_code_verified", loose({ attempts: 1, colour: "blue" }), client);
    expect(payload?.properties).toEqual({ attempts: 1 });
    const result = validateEventProps("signup_code_verified", { attempts: 1, colour: "blue" });
    expect(result).toEqual({ ok: true, props: { attempts: 1 }, dropped: ["colour"] });
  });

  it("throws on unknown events in dev and drops them otherwise", () => {
    const name = "test" as EventName;
    expect(() => buildEvent(name, loose({}), client)).toThrow(AnalyticsEventError);
    expect(buildEvent(name, loose({}), { ...client, dev: false })).toBeNull();
  });

  it("refuses an event from the wrong runtime (A2)", () => {
    expect(() => buildEvent("redemption_confirmed", redemption, { ...client })).toThrow(
      /sent from the server/,
    );
    expect(() => buildEvent("signup_started", { method: "apple", has_ref_link: true }, server)).toThrow(
      /sent from the client/,
    );
    expect(buildEvent("redemption_confirmed", redemption, { ...client, dev: false })).toBeNull();
  });

  it("requires an analytics_id for server S events", () => {
    const ctx = { runtime: "server", subject: "student", analyticsOptIn: true, dev: true } as const;
    expect(() => buildEvent("redemption_confirmed", redemption, ctx)).toThrow(/analytics_id/);
    expect(buildEvent("redemption_confirmed", redemption, { ...ctx, dev: false })).toBeNull();
  });

  it("keeps dormant P2 events off until the flag has been checked", () => {
    expect(buildEvent("push_opened", { type_key: "case.update" }, client)).toBeNull();
    expect(buildEvent("push_opened", { type_key: "case.update" }, { ...client, allowDormant: true })).toEqual(
      {
        event: "push_opened",
        properties: { type_key: "case.update" },
      },
    );
    expect(
      buildEvent("notification_held_back", { reason: "quiet_hours" }, { ...server, allowDormant: true }),
    ).not.toBeNull();
  });
});

describe("property validation", () => {
  const cases: [string, EventName, Record<string, unknown>][] = [
    ["missing required prop", "signup_started", { method: "apple" }],
    ["value outside a closed enum", "signup_started", { method: "facebook", has_ref_link: true }],
    ["open enum that is not a snake_case token", "login_completed", { method: "Apple ID" }],
    ["non-integer int", "signup_code_verified", { attempts: 1.5 }],
    [
      "string for a number",
      "case_business_replied",
      { hours_to_reply: "6.5", marked_fixed: true, actor_role: "owner" },
    ],
    ["infinite number", "admin_queue_viewed", { items: 1, oldest_hours: Number.POSITIVE_INFINITY }],
    ["non-uuid", "offer_locked_tapped", { offer_id: "offer-1" }],
    ["non-uuid in uuid[]", "interests_set", { count: 1, category_ids: ["food"] }],
    ["null for a non-nullable prop", "offer_locked_tapped", { offer_id: null }],
    ["over-long string", "domain_requested", { domain: "a".repeat(201) }],
    ["distance band outside the list", "offer_viewed", { distance_band: "12m" }],
    ["string[] item that is not a token", "filter_applied", { filters: ["Open Now"], category_count: 1 }],
  ];

  it.each(cases)("rejects %s", (_label, name, props) => {
    const ctx = name === "case_business_replied" || name === "domain_requested" ? server : client;
    expect(() => buildEvent(name, loose(props), ctx)).toThrow(AnalyticsEventError);
    expect(buildEvent(name, loose(props), { ...ctx, dev: false })).toBeNull();
  });

  it("reports issues without echoing values", () => {
    try {
      buildEvent("domain_requested", loose({ domain: "sam@example.ac.uk" }), server);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AnalyticsEventError);
      expect((error as Error).message).not.toContain("sam@");
      expect((error as AnalyticsEventError).issues).toEqual([
        { key: "domain", kind: "forbidden_value", reason: "looks like an email address" },
      ]);
    }
  });
});

describe("identity (A1, 0018)", () => {
  it("brands only UUID analytics_id values", () => {
    expect(analyticsIdFromColumn("5F1C2B9E-3D4A-4C6B-9E8F-0A1B2C3D4E5F")).toBe(
      "5f1c2b9e-3d4a-4c6b-9e8f-0a1b2c3d4e5f",
    );
    expect(() => analyticsIdFromColumn("sam@example.com")).toThrow(TypeError);
  });
});

describe("system counter globals (§2, A9)", () => {
  it("keeps only app, platform, env, market, source and city_slug", () => {
    expect(SYSTEM_EVENT_GLOBALS).toEqual(["app", "platform", "env", "market", "source", "city_slug"]);
    expect(
      pickSystemGlobals({
        app: "edge",
        platform: "server",
        env: "production",
        market: "GB",
        source: "server",
        is_internal: false,
        business_id: BUSINESS,
        role: "owner",
      }),
    ).toEqual({ app: "edge", platform: "server", env: "production", market: "GB", source: "server" });
  });
});
