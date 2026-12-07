import { describe, expect, it } from "vitest";
import {
  LocalTime,
  QuickCreateReq,
  QuickCreateRes,
  ReportCreateReq,
  ReportCreateRes,
  TillCode,
  ValidSlot,
} from "../../src/schemas/business.ts";
import { NOW_Z, OFFER_CARD, U1, U2, U3 } from "./fixtures.ts";

const QUICK = {
  p_business_id: U1,
  p_template_key: "percent_off",
  p_fields: { amount: 20, item: "hot drinks" },
  p_audience: "students_only",
  p_image_url: "https://res.cloudinary.com/stuco/offer.jpg",
  p_branch_ids: null,
};

const withOptions = (p_options: Record<string, unknown>) => QuickCreateReq.safeParse({ ...QUICK, p_options });

describe("QuickCreateReq (Part 2 §9.11)", () => {
  it("defaults p_options to {} and p_submit to true", () => {
    const parsed = QuickCreateReq.parse(QUICK);
    expect(parsed.p_options).toEqual({});
    expect(parsed.p_submit).toBe(true);
  });

  it("p_fields strings ≤ 60", () => {
    expect(QuickCreateReq.safeParse({ ...QUICK, p_fields: { item: "x".repeat(60) } }).success).toBe(true);
    expect(QuickCreateReq.safeParse({ ...QUICK, p_fields: { item: "x".repeat(61) } }).success).toBe(false);
    expect(QuickCreateReq.safeParse({ ...QUICK, p_fields: { item: true } }).success).toBe(false);
  });

  it("p_branch_ids ≤ 200", () => {
    expect(QuickCreateReq.safeParse({ ...QUICK, p_branch_ids: Array(200).fill(U2) }).success).toBe(true);
    expect(QuickCreateReq.safeParse({ ...QUICK, p_branch_ids: Array(201).fill(U2) }).success).toBe(false);
  });

  it("p_image_url must be http(s) or null", () => {
    expect(QuickCreateReq.safeParse({ ...QUICK, p_image_url: null }).success).toBe(true);
    expect(QuickCreateReq.safeParse({ ...QUICK, p_image_url: "javascript:alert(1)" }).success).toBe(false);
  });

  it("cooldown_minutes ≥ 5 (offers CHECK, D18)", () => {
    expect(withOptions({ cooldown_minutes: 5 }).success).toBe(true);
    expect(withOptions({ cooldown_minutes: 4 }).success).toBe(false);
  });

  it("total_quantity ≥ 1 and daily_limit > 0", () => {
    expect(withOptions({ total_quantity: 1, daily_limit: 1 }).success).toBe(true);
    expect(withOptions({ total_quantity: 0 }).success).toBe(false);
    expect(withOptions({ daily_limit: 0 }).success).toBe(false);
    expect(withOptions({ branch_quantities: { [U2]: 1 } }).success).toBe(true);
    expect(withOptions({ branch_quantities: { [U2]: 0 } }).success).toBe(false);
    expect(withOptions({ branch_quantities: { "not-a-uuid": 3 } }).success).toBe(false);
  });

  it("till_code 3–30 chars (offers CHECK)", () => {
    expect(TillCode.safeParse("abc").success).toBe(true);
    expect(TillCode.safeParse("x".repeat(30)).success).toBe(true);
    expect(TillCode.safeParse("ab").success).toBe(false);
    expect(TillCode.safeParse("x".repeat(31)).success).toBe(false);
  });

  it("ends_at must be after starts_at (offers ends_after_start)", () => {
    expect(withOptions({ starts_at: NOW_Z, ends_at: "2027-09-21T11:00:00Z" }).success).toBe(true);
    const bad = withOptions({ starts_at: NOW_Z, ends_at: NOW_Z });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues[0]?.path).toEqual(["p_options", "ends_at"]);
      // No undocumented English copy: the zod default message only.
      expect(bad.error.issues[0]?.message).toBe("Invalid input");
    }
    expect(withOptions({ ends_at: NOW_Z }).success).toBe(true);
  });

  it("enum options come from 0001", () => {
    expect(
      withOptions({ check_method: "till_code", frequency: "first_visit", quantity_mode: "per_branch" })
        .success,
    ).toBe(true);
    expect(withOptions({ check_method: "nfc" }).success).toBe(false);
    expect(withOptions({ frequency: "monthly" }).success).toBe(false);
  });

  it("client_ref follows the Idempotency-Key length (16–128)", () => {
    expect(withOptions({ client_ref: "x".repeat(16) }).success).toBe(true);
    expect(withOptions({ client_ref: "x".repeat(15) }).success).toBe(false);
    expect(withOptions({ client_ref: "x".repeat(129) }).success).toBe(false);
  });

  it("response", () => {
    expect(
      QuickCreateRes.safeParse({
        offer_id: U1,
        status: "pending_review",
        title: "20% off",
        terms: "T&Cs",
        preview_card: OFFER_CARD,
      }).success,
    ).toBe(true);
  });
});

describe("ValidSlot", () => {
  it("days from mon–sun, times HH:MM", () => {
    expect(ValidSlot.safeParse({ days: ["mon", "tue"], from: "14:00", to: "17:00" }).success).toBe(true);
    expect(ValidSlot.safeParse({ days: ["fri"], from: "22:00", to: "02:00" }).success).toBe(true); // wraps midnight
    expect(ValidSlot.safeParse({ days: [], from: "14:00", to: "17:00" }).success).toBe(false);
    expect(ValidSlot.safeParse({ days: ["monday"], from: "14:00", to: "17:00" }).success).toBe(false);
  });

  it("LocalTime", () => {
    for (const t of ["00:00", "23:59", "09:30:15"]) expect(LocalTime.safeParse(t).success).toBe(true);
    for (const t of ["24:00", "9:30", "12:60", "noon"]) expect(LocalTime.safeParse(t).success).toBe(false);
  });
});

describe("ReportCreateReq (Part 2 §9.14)", () => {
  it("store_refused with offer and branch", () => {
    const parsed = ReportCreateReq.parse({ reason: "store_refused", offer_id: U1, branch_id: U2 });
    expect(parsed.context).toEqual({});
  });

  it("reason comes from public.case_reason", () => {
    expect(ReportCreateReq.safeParse({ reason: "rude", offer_id: U1 }).success).toBe(false);
  });

  it("comment ≤ 500 after trimming (reports.comment varchar(500))", () => {
    expect(
      ReportCreateReq.safeParse({ reason: "other", business_id: U3, comment: "x".repeat(500) }).success,
    ).toBe(true);
    expect(
      ReportCreateReq.safeParse({ reason: "other", business_id: U3, comment: ` ${"x".repeat(500)} ` })
        .success,
    ).toBe(true);
    expect(
      ReportCreateReq.safeParse({ reason: "other", business_id: U3, comment: "x".repeat(501) }).success,
    ).toBe(false);
  });

  it("strips coordinates and unknown keys from context", () => {
    const parsed = ReportCreateReq.parse({
      reason: "wrong_info",
      offer_id: U1,
      context: { app_version: "1.0.3", screen: "deal", lat: 51.38, lng: -2.36 },
    });
    expect(parsed.context).toEqual({ app_version: "1.0.3", screen: "deal" });
  });

  it("screen ≤ 40, photo_path ≤ 200", () => {
    expect(
      ReportCreateReq.safeParse({ reason: "other", offer_id: U1, context: { screen: "x".repeat(41) } })
        .success,
    ).toBe(false);
    expect(
      ReportCreateReq.safeParse({ reason: "other", offer_id: U1, photo_path: "x".repeat(201) }).success,
    ).toBe(false);
  });

  it("does not require a target (business_required is a server error)", () => {
    expect(ReportCreateReq.safeParse({ reason: "other" }).success).toBe(true);
  });

  it("response", () => {
    expect(ReportCreateRes.safeParse({ case_id: U1, attached: false, priority: "high" }).success).toBe(true);
    expect(ReportCreateRes.safeParse({ case_id: U1, attached: false, priority: "urgent" }).success).toBe(
      false,
    );
  });
});
