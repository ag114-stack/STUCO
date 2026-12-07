import { describe, expect, it } from "vitest";
import { PARTNER_APPLY_TYPE_VALUES, PartnerApplyReq, PartnerApplyRes } from "../../src/schemas/partner.ts";
import {
  PrivacyComplaintSubmitReq,
  PrivacyComplaintSubmitRes,
  PrivacyComplaintSubmitSignedOutReq,
} from "../../src/schemas/privacy.ts";
import { PARTNER_TYPE_VALUES } from "../../src/domain/enums.ts";
import { NOW_PG, U1, U2 } from "./fixtures.ts";

const APPLY = {
  name: "Bath Ski Society",
  type: "society",
  city_id: U1,
  university_id: U2,
  requested_code: "BATHSKI",
  contact_email: "ski@example.com",
  expected_reach: "400 members",
  terms_version: "partner-terms-1.0",
  age_18_confirmed: true,
  captcha_token: "token",
};

describe("PartnerApplyReq (Part 3 §12.1)", () => {
  it("accepts an application and defaults social_links", () => {
    expect(PartnerApplyReq.parse(APPLY).social_links).toEqual({});
  });

  it("age_18_confirmed is a required boolean (D36, PTR-14)", () => {
    // `false` must reach svc_partner_apply, which refuses it with `age_confirmation_required`
    // and details.min_age (Part 3 §12.1), not be turned into `validation_failed` here.
    const unticked = PartnerApplyReq.safeParse({ ...APPLY, age_18_confirmed: false });
    expect(unticked.success).toBe(true);
    if (unticked.success) expect(unticked.data.age_18_confirmed).toBe(false);
    expect(PartnerApplyReq.safeParse({ ...APPLY, age_18_confirmed: "true" }).success).toBe(false);
    const { age_18_confirmed: _omit, ...missing } = APPLY;
    const result = PartnerApplyReq.safeParse(missing);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(["age_18_confirmed"]);
  });

  it("type is a subset of public.partner_type without brand (P2)", () => {
    for (const type of PARTNER_APPLY_TYPE_VALUES) expect(PARTNER_TYPE_VALUES).toContain(type);
    expect(PartnerApplyReq.safeParse({ ...APPLY, type: "brand" }).success).toBe(false);
  });

  it("name 2–80 after trimming", () => {
    expect(PartnerApplyReq.safeParse({ ...APPLY, name: " A " }).success).toBe(false);
    expect(PartnerApplyReq.safeParse({ ...APPLY, name: "x".repeat(80) }).success).toBe(true);
    expect(PartnerApplyReq.safeParse({ ...APPLY, name: "x".repeat(81) }).success).toBe(false);
  });

  it("requested_code follows partners.code and social links must be http(s)", () => {
    expect(PartnerApplyReq.safeParse({ ...APPLY, requested_code: "BS" }).success).toBe(false);
    expect(
      PartnerApplyReq.safeParse({ ...APPLY, social_links: { instagram: "https://instagram.com/bathski" } })
        .success,
    ).toBe(true);
    expect(PartnerApplyReq.safeParse({ ...APPLY, social_links: { instagram: "javascript:x" } }).success).toBe(
      false,
    );
  });

  it("expected_reach ≤ 200, email valid, CAPTCHA present", () => {
    expect(PartnerApplyReq.safeParse({ ...APPLY, expected_reach: "x".repeat(201) }).success).toBe(false);
    expect(PartnerApplyReq.safeParse({ ...APPLY, contact_email: "nope" }).success).toBe(false);
    expect(PartnerApplyReq.safeParse({ ...APPLY, captcha_token: "" }).success).toBe(false);
  });

  it("response", () => {
    expect(PartnerApplyRes.safeParse({ partner_id: U1, status: "applied" }).success).toBe(true);
    expect(PartnerApplyRes.safeParse({ partner_id: U1, status: "active" }).success).toBe(false);
  });
});

describe("PrivacyComplaintSubmitReq (Appendix A §A10, D58)", () => {
  const BASE = { subject: "My data", body: "Please explain how my data is used." };

  it("signed in: email optional", () => {
    expect(PrivacyComplaintSubmitReq.safeParse(BASE).success).toBe(true);
  });

  it("signed out: email required", () => {
    expect(PrivacyComplaintSubmitSignedOutReq.safeParse(BASE).success).toBe(false);
    expect(PrivacyComplaintSubmitSignedOutReq.safeParse({ ...BASE, email: "a@example.com" }).success).toBe(
      true,
    );
  });

  it("subject 3–200 and body 1–10000 after trimming (privacy_complaints CHECK)", () => {
    expect(PrivacyComplaintSubmitReq.safeParse({ ...BASE, subject: " ab " }).success).toBe(false);
    expect(PrivacyComplaintSubmitReq.safeParse({ ...BASE, subject: "x".repeat(201) }).success).toBe(false);
    expect(PrivacyComplaintSubmitReq.safeParse({ ...BASE, body: "   " }).success).toBe(false);
    expect(PrivacyComplaintSubmitReq.safeParse({ ...BASE, body: "x".repeat(10000) }).success).toBe(true);
    expect(PrivacyComplaintSubmitReq.safeParse({ ...BASE, body: "x".repeat(10001) }).success).toBe(false);
  });

  it("response", () => {
    expect(
      PrivacyComplaintSubmitRes.safeParse({ complaint_id: U1, status: "received", ack_due_at: NOW_PG })
        .success,
    ).toBe(true);
    expect(
      PrivacyComplaintSubmitRes.safeParse({ complaint_id: U1, status: "closed", ack_due_at: NOW_PG }).success,
    ).toBe(false);
  });
});
