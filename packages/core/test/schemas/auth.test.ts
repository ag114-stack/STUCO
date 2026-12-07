import { describe, expect, it } from "vitest";
import {
  DeviceRegisterReq,
  DeviceRegisterRes,
  MemberCode,
  PartnerCode,
  ProfileBootstrapReq,
  ProfileBootstrapRes,
  VerifyUniConfirmReq,
  VerifyUniConfirmRes,
  VerifyUniStartReq,
  VerifyUniStartRes,
} from "../../src/schemas/auth.ts";
import { NOW_PG, U1, U2 } from "./fixtures.ts";

const BOOTSTRAP = {
  first_name: "Sam",
  last_name: "Taylor",
  date_of_birth: "2008-09-01",
  student_intent: true,
  consents: { terms_version: "student-terms-1.0", privacy_version: "privacy-1.0", marketing_opt_in: false },
  installation_hash: "a".repeat(64),
};

describe("ProfileBootstrapReq (Part 1 §4.2)", () => {
  it("accepts a minimal request and trims names", () => {
    const parsed = ProfileBootstrapReq.parse({ ...BOOTSTRAP, first_name: "  Sam  " });
    expect(parsed.first_name).toBe("Sam");
  });

  it("name length 1–50 after trimming (profiles CHECK, 0003:10-11)", () => {
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, first_name: "x".repeat(50) }).success).toBe(true);
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, first_name: "x".repeat(51) }).success).toBe(false);
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, last_name: "   " }).success).toBe(false);
  });

  it("date_of_birth must be a real YYYY-MM-DD date", () => {
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, date_of_birth: "2008-02-30" }).success).toBe(false);
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, date_of_birth: "01/09/2008" }).success).toBe(false);
  });

  it("does not apply the minimum age (server setting account.min_age)", () => {
    // A ten-year-old's date of birth parses: the SERVER refuses it (CLAUDE.md rule 1).
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, date_of_birth: "2017-01-01" }).success).toBe(true);
  });

  it("partner_code matches partners.code (4–12 alphanumerics)", () => {
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, partner_code: "BATHSKI" }).success).toBe(true);
    expect(PartnerCode.safeParse("abcd").success).toBe(true);
    expect(PartnerCode.safeParse("abc").success).toBe(false);
    expect(PartnerCode.safeParse("a".repeat(13)).success).toBe(false);
    expect(PartnerCode.safeParse("BATH-SKI").success).toBe(false);
  });

  it("installation_hash is exactly 64 characters", () => {
    expect(ProfileBootstrapReq.safeParse({ ...BOOTSTRAP, installation_hash: "a".repeat(63) }).success).toBe(
      false,
    );
  });

  it("strips unknown fields, including attempts to set server-owned columns", () => {
    const parsed = ProfileBootstrapReq.parse({ ...BOOTSTRAP, tier: "verified_student", status: "active" });
    expect(parsed).not.toHaveProperty("tier");
    expect(parsed).not.toHaveProperty("status");
  });

  it("response", () => {
    const res = {
      profile: { id: U1, tier: "member", member_code: "K7P4Q", show_student_offers: true },
      partner_applied: false,
    };
    expect(ProfileBootstrapRes.safeParse(res).success).toBe(true);
    expect(MemberCode.safeParse("K7P4I").success).toBe(false); // no I, L, O, U
    expect(MemberCode.safeParse("K7P4").success).toBe(false);
  });
});

describe("VerifyUniStartReq / Res (Part 1 §4.5)", () => {
  it("trims and lower-cases the email", () => {
    expect(VerifyUniStartReq.parse({ uni_email: "  Sam@Bath.AC.uk " }).uni_email).toBe("sam@bath.ac.uk");
  });

  it("rejects invalid or over-long emails", () => {
    expect(VerifyUniStartReq.safeParse({ uni_email: "not-an-email" }).success).toBe(false);
    const long = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(60)}.uk`;
    expect(long.length).toBeGreaterThan(254);
    expect(VerifyUniStartReq.safeParse({ uni_email: long }).success).toBe(false);
  });

  it("response is a discriminated union on result", () => {
    expect(VerifyUniStartRes.safeParse({ result: "unknown_domain", domain: "example.ac.uk" }).success).toBe(
      true,
    );
    expect(
      VerifyUniStartRes.safeParse({
        result: "code_sent",
        verification_id: U1,
        university: { id: U2, name: "University of Bath" },
        expires_at: NOW_PG,
        needs_personal_email: false,
      }).success,
    ).toBe(true);
    expect(VerifyUniStartRes.safeParse({ result: "code_sent" }).success).toBe(false);
  });
});

describe("VerifyUniConfirmReq / Res (Part 1 §4.6)", () => {
  it("code is exactly six digits", () => {
    expect(VerifyUniConfirmReq.safeParse({ verification_id: U1, code: "012345" }).success).toBe(true);
    expect(VerifyUniConfirmReq.safeParse({ verification_id: U1, code: "12345" }).success).toBe(false);
    expect(VerifyUniConfirmReq.safeParse({ verification_id: U1, code: "1234567" }).success).toBe(false);
    expect(VerifyUniConfirmReq.safeParse({ verification_id: U1, code: "12a456" }).success).toBe(false);
  });

  it("wrong code is a value, not an error", () => {
    expect(VerifyUniConfirmRes.parse({ ok: false, attempts_left: 3 })).toEqual({
      ok: false,
      attempts_left: 3,
    });
    expect(
      VerifyUniConfirmRes.safeParse({
        ok: true,
        tier: "verified_student",
        expires_at: NOW_PG,
        first_visit_offers_nearby: 4,
      }).success,
    ).toBe(true);
    expect(
      VerifyUniConfirmRes.safeParse({
        ok: true,
        tier: "member",
        expires_at: NOW_PG,
        first_visit_offers_nearby: 4,
      }).success,
    ).toBe(false);
  });
});

describe("DeviceRegisterReq / Res (Part 1 §4.7)", () => {
  it("platform matches the student_devices CHECK", () => {
    for (const platform of ["ios", "android", "web"]) {
      expect(DeviceRegisterReq.safeParse({ platform, app_version: "1.0.3" }).success).toBe(true);
    }
    expect(DeviceRegisterReq.safeParse({ platform: "windows", app_version: "1.0.3" }).success).toBe(false);
  });

  it("label ≤ 60 and app_version ≤ 20", () => {
    expect(
      DeviceRegisterReq.safeParse({ platform: "ios", app_version: "1", label: "x".repeat(60) }).success,
    ).toBe(true);
    expect(
      DeviceRegisterReq.safeParse({ platform: "ios", app_version: "1", label: "x".repeat(61) }).success,
    ).toBe(false);
    expect(DeviceRegisterReq.safeParse({ platform: "ios", app_version: "x".repeat(21) }).success).toBe(false);
  });

  it("response pins the QR window (D10)", () => {
    const res = {
      device_id: U1,
      secret: "c2VjcmV0",
      key_version: 1,
      member_code: "K7P4Q",
      server_time: NOW_PG,
      revoked_device_ids: [U2],
      qr: { window_s: 30, tolerance: 1 },
    };
    expect(DeviceRegisterRes.safeParse(res).success).toBe(true);
    expect(DeviceRegisterRes.safeParse({ ...res, qr: { window_s: 60, tolerance: 1 } }).success).toBe(false);
  });
});
