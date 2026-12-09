import { describe, expect, it } from "vitest";

import {
  type CaptureContext,
  analyticsIdFromColumn,
  buildEvent,
  forbiddenKeyReason,
  forbiddenValueReason,
  isForbiddenPropertyKey,
  pickPersonProperties,
  scanProperties,
} from "../../src/analytics/index.ts";

const client: CaptureContext = { runtime: "client", subject: "student", analyticsOptIn: true, dev: true };

function loose(props: Record<string, unknown>): never {
  return props as never;
}

describe("forbidden keys (§8, A1, A4, A5)", () => {
  it.each([
    "email",
    "uni_email",
    "phone",
    "phone_number",
    "name",
    "first_name",
    "full_name",
    "userName",
    "dob",
    "address",
    "postcode",
    "lat",
    "lng",
    "lon",
    "latitude",
    "longitude",
    "coordinates",
    "user_lat",
    "token",
    "qr",
    "qr_payload",
    "invite_token",
    "backup_code",
    "one_time_code",
    "till_code",
    "member_code",
    "click_id",
    "query",
    "search_query",
    "searchText",
    "password",
    "secret",
    "client_secret",
    "stripe_customer_id",
    "comment",
    "message",
    "description",
    "user_id",
    "userId",
    "auth_id",
    "ip",
  ])("rejects %s", (key) => {
    expect(isForbiddenPropertyKey(key)).toBe(true);
  });

  it.each([
    "brand_name",
    "step_name",
    "$screen_name",
    "city_name_normalised",
    "latency_ms",
    "token_type",
    "query_length",
    "has_comment",
    "geo_result",
    "distance_band",
    "city_slug",
    "error_code",
    "code_source",
    "type_key",
    "has_location",
  ])("allows %s", (key) => {
    expect(forbiddenKeyReason(key)).toBeNull();
  });
});

describe("forbidden values (§8)", () => {
  it.each([
    ["sam@example.ac.uk", "email"],
    ["call 07700 900123", "phone"],
    ["+44 7700 900123", "phone"],
    ["51.3811, -2.3590", "coordinate"],
    ["S1.i.AbCd.30.0.Xy.Zz9", "QR token"],
    ["K7P4Q-42X", "backup code"],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc", "JWT"],
    ["123456", "one-time code"],
    [["sk", "live", "aB3dE5fG7hJ9kL1mN3pQ5rS7"].join("_"), "secret"], // built at run time so secret scanners do not flag a fake key,
  ])("rejects %s", (value, kind) => {
    expect(forbiddenValueReason(value)).toContain(kind === "QR token" ? "QR token" : kind);
  });

  it.each([
    "case.update",
    "example.ac.uk",
    "1.2.0",
    "first_visit",
    "Brand",
    "GBP",
    "bath",
    "how_to_redeem_with_your_digital_id",
  ])("allows %s", (value) => {
    expect(forbiddenValueReason(value)).toBeNull();
  });

  it("checks array items too", () => {
    expect(scanProperties({ filters: ["open_now", "sam@example.com"] })).toEqual([
      { key: "filters", kind: "forbidden_value", reason: "looks like an email address" },
    ]);
  });
});

describe("guard inside buildEvent", () => {
  it("rejects a forbidden extra key even though unknown keys are normally dropped", () => {
    const props = loose({
      query_length: 3,
      results_count: 0,
      has_location: false,
      query: "sam",
    });
    expect(() => buildEvent("search_performed", props, client)).toThrow(/forbidden segment "query"/);
    expect(buildEvent("search_performed", props, { ...client, dev: false })).toBeNull();
  });

  it("rejects PII in a permitted string prop", () => {
    const props = loose({ error_code: "sam@example.com" });
    expect(buildEvent("scan_error_shown", props, { ...client, dev: false })).toBeNull();
  });

  it("rejects coordinates smuggled into a string", () => {
    const props = loose({ city_slug: "51.3811,-2.3590" });
    expect(buildEvent("waitlist_shown", props, { ...client, dev: false })).toBeNull();
  });
});

describe("person properties (§2)", () => {
  it("keeps only the allow-listed $set keys", () => {
    expect(
      pickPersonProperties({
        tier: "member",
        is_referred: true,
        email: "sam@example.com",
        name: "Sam",
        x: undefined,
      }),
    ).toEqual({ tier: "member", is_referred: true });
  });
});

describe("UUIDs are not personal data", () => {
  // Regression: the phone rule let a digit run cross a UUID hyphen (`82128538-26b0-…`), so about
  // one random UUID in seven was flagged and the event silently dropped outside dev.
  it.each([
    "82128538-26b0-4c1d-9e2f-0a1b2c3d4e5f",
    "04948cef-f379-4c87-b5e6-00835251ca39",
    "12345678-1234-4234-8234-123456789012",
    "04948CEF-F379-4C87-B5E6-00835251CA39",
  ])("allows %s", (value) => {
    expect(forbiddenValueReason(value)).toBeNull();
  });

  it("allows 10,000 random UUIDs", () => {
    const flagged: string[] = [];
    for (let i = 0; i < 10_000; i++) {
      const id = crypto.randomUUID();
      if (forbiddenValueReason(id) !== null) flagged.push(id);
    }
    expect(flagged).toEqual([]);
  });

  it("still rejects personal data next to a UUID", () => {
    expect(forbiddenValueReason("82128538-26b0-4c1d-9e2f-0a1b2c3d4e5f sam@example.ac.uk")).toContain("email");
    expect(forbiddenValueReason("82128538-26b0-4c1d-9e2f-0a1b2c3d4e5f call 07700 900123")).toContain("phone");
  });

  it("never drops redemption_confirmed for its random IDs", () => {
    const ctx: CaptureContext = {
      runtime: "server",
      subject: "student",
      analyticsOptIn: true,
      distinctId: analyticsIdFromColumn(crypto.randomUUID()),
      dev: true,
    };
    for (let i = 0; i < 2_000; i++) {
      const payload = buildEvent(
        "redemption_confirmed",
        {
          offer_id: crypto.randomUUID(),
          business_id: crypto.randomUUID(),
          branch_id: crypto.randomUUID(),
          method: "online_click",
          geo_result: "not_applicable",
          distance_band: "5km_plus",
          audience: "students_only",
          frequency: "weekly",
          is_first_visit: false,
          is_first_ever: true,
          is_limited: false,
          latency_ms: 640,
        },
        ctx,
      );
      expect(payload).not.toBeNull();
    }
  });
});
