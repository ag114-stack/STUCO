import { describe, expect, it } from "vitest";
import {
  ApiError,
  ApiErrorEnvelope,
  Audience,
  CheckMethod,
  ContentStatus,
  Frequency,
  GeoResult,
  HttpUrl,
  IsoDateTime,
  IsoDateTimeZ,
  LocationFix,
  Money,
  OfferCard,
  RedemptionMethod,
  RedemptionMode,
  RedemptionResult,
  StudentBadge,
  Tier,
  Uuid,
  apiSuccess,
} from "../../src/schemas/shared.ts";
import { z } from "zod";
import {
  AUDIENCE_VALUES,
  CHECK_METHOD_VALUES,
  CONTENT_STATUS_VALUES,
  REDEMPTION_METHOD_VALUES,
  REDEMPTION_MODE_VALUES,
  USE_FREQUENCY_VALUES,
  USER_TIER_VALUES,
} from "../../src/domain/enums.ts";
import { GEO_RESULT_VALUES } from "../../src/domain/checks.ts";
import { LOCATION, NOW_PG, NOW_Z, OFFER_CARD, REDEMPTION_RESULT, U1 } from "./fixtures.ts";

describe("§3 enums are derived from domain (0001)", () => {
  it.each([
    ["Tier", Tier, USER_TIER_VALUES],
    ["Audience", Audience, AUDIENCE_VALUES],
    ["CheckMethod", CheckMethod, CHECK_METHOD_VALUES],
    ["Frequency", Frequency, USE_FREQUENCY_VALUES],
    ["ContentStatus", ContentStatus, CONTENT_STATUS_VALUES],
    ["RedemptionMethod", RedemptionMethod, REDEMPTION_METHOD_VALUES],
    ["RedemptionMode", RedemptionMode, REDEMPTION_MODE_VALUES],
    ["GeoResult", GeoResult, GEO_RESULT_VALUES],
  ] as const)("%s", (_name, schema, values) => {
    expect(schema.options).toEqual([...values]);
    expect(schema.safeParse("definitely_not_a_value").success).toBe(false);
  });
});

describe("primitives", () => {
  it("Uuid", () => {
    expect(Uuid.safeParse(U1).success).toBe(true);
    expect(Uuid.safeParse("not-a-uuid").success).toBe(false);
  });

  it("IsoDateTime accepts Z and Postgres offsets, rejects junk", () => {
    expect(IsoDateTime.safeParse(NOW_Z).success).toBe(true);
    expect(IsoDateTime.safeParse(NOW_PG).success).toBe(true);
    expect(IsoDateTime.safeParse("2027-09-20").success).toBe(false);
    expect(IsoDateTime.safeParse("yesterday").success).toBe(false);
  });

  it("IsoDateTimeZ accepts only UTC Z timestamps (Edge output, D75)", () => {
    expect(IsoDateTimeZ.safeParse(NOW_Z).success).toBe(true);
    expect(IsoDateTimeZ.safeParse("2027-09-20T11:02:07.412345Z").success).toBe(true);
    expect(IsoDateTimeZ.safeParse(NOW_PG).success).toBe(false);
    expect(IsoDateTimeZ.safeParse("2027-09-20T12:02:07+01:00").success).toBe(false);
  });

  it("OfferCard.redemption_mode is optional and closed", () => {
    expect(OfferCard.safeParse({ ...OFFER_CARD, redemption_mode: "both" }).success).toBe(true);
    expect(OfferCard.safeParse({ ...OFFER_CARD, redemption_mode: "offer_scan" }).success).toBe(false);
    expect(OfferCard.safeParse(OFFER_CARD).success).toBe(true);
  });

  it("HttpUrl rejects non-http schemes", () => {
    expect(HttpUrl.safeParse("https://res.cloudinary.com/a.jpg").success).toBe(true);
    expect(HttpUrl.safeParse("javascript:alert(1)").success).toBe(false);
    expect(HttpUrl.safeParse("ftp://example.com/a").success).toBe(false);
  });

  it("Money is integer minor units with a 3-letter currency", () => {
    expect(Money.safeParse({ amount_minor: 9900, currency: "GBP" }).success).toBe(true);
    expect(Money.safeParse({ amount_minor: 99.5, currency: "GBP" }).success).toBe(false);
    expect(Money.safeParse({ amount_minor: 9900, currency: "GB" }).success).toBe(false);
  });
});

describe("LocationFix", () => {
  it("accepts a fix and defaults is_mocked to false", () => {
    const { is_mocked: _omit, ...rest } = LOCATION;
    expect(LocationFix.parse(rest).is_mocked).toBe(false);
  });

  it.each([
    ["lat", 90.0001],
    ["lat", -90.0001],
    ["lng", 180.0001],
    ["lng", -180.0001],
    ["accuracy_m", -1],
    ["accuracy_m", 5000.1],
  ])("rejects %s = %s", (key, value) => {
    expect(LocationFix.safeParse({ ...LOCATION, [key]: value }).success).toBe(false);
  });

  it.each([
    ["lat", 90],
    ["lng", -180],
    ["accuracy_m", 0],
    ["accuracy_m", 5000],
  ])("accepts boundary %s = %s", (key, value) => {
    expect(LocationFix.safeParse({ ...LOCATION, [key]: value }).success).toBe(true);
  });
});

describe("response shapes", () => {
  it("OfferCard", () => {
    expect(OfferCard.safeParse(OFFER_CARD).success).toBe(true);
    expect(OfferCard.safeParse({ ...OFFER_CARD, audience: "members" }).success).toBe(false);
    expect(OfferCard.safeParse({ ...OFFER_CARD, logo_url: "javascript:x" }).success).toBe(false);
  });

  it("StudentBadge has first name, tier and university only (D04)", () => {
    const parsed = StudentBadge.parse({
      first_name: "Sam",
      tier: "member",
      university: null,
      photo_url: "x",
    });
    expect(parsed).toEqual({ first_name: "Sam", tier: "member", university: null });
  });

  it("RedemptionResult accepts a Postgres payload and checks the one-time code length", () => {
    expect(RedemptionResult.safeParse(REDEMPTION_RESULT).success).toBe(true);
    expect(RedemptionResult.safeParse({ ...REDEMPTION_RESULT, one_time_code: null }).success).toBe(true);
    expect(RedemptionResult.safeParse({ ...REDEMPTION_RESULT, one_time_code: "123" }).success).toBe(false);
    expect(RedemptionResult.safeParse({ ...REDEMPTION_RESULT, geo_result: "too_far" }).success).toBe(false);
  });

  it("ApiError and envelopes (Part 1 §1.5)", () => {
    const error = {
      code: "cooldown",
      message: "Available again in 4 min",
      details: { available_again_at: NOW_Z },
      request_id: "8b1f",
      retry_after: null,
    };
    expect(ApiError.safeParse(error).success).toBe(true);
    expect(ApiErrorEnvelope.safeParse({ error }).success).toBe(true);
    expect(ApiError.safeParse({ ...error, retry_after: 1.5 }).success).toBe(false);
    const Success = apiSuccess(z.object({ ok: z.boolean() }));
    expect(
      Success.safeParse({ data: { ok: true }, meta: { request_id: "8b1f", server_time: NOW_Z } }).success,
    ).toBe(true);
    expect(Success.safeParse({ data: { ok: true } }).success).toBe(false);
  });
});
