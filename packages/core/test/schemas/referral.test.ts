import { describe, expect, it } from "vitest";
import { ReferralAttachReq, ReferralAttachRes } from "../../src/schemas/auth.ts";
import { NOW_Z } from "./fixtures.ts";

describe("ReferralAttachReq / ReferralAttachRes (Appendix A §A11 referral-attach, D38a)", () => {
  it("defaults the code source to typed and keeps the code as sent", () => {
    expect(ReferralAttachReq.parse({ partner_code: "bathsoc" })).toEqual({
      partner_code: "bathsoc",
      code_source: "typed",
    });
  });

  it("refuses a malformed code or an unknown source", () => {
    expect(ReferralAttachReq.safeParse({ partner_code: "ab" }).success).toBe(false);
    expect(ReferralAttachReq.safeParse({ partner_code: "BATH-SOC" }).success).toBe(false);
    expect(ReferralAttachReq.safeParse({ partner_code: "BATHSOC", code_source: "qr" }).success).toBe(false);
  });

  it("parses the response", () => {
    expect(
      ReferralAttachRes.parse({ partner_applied: true, already_attached: false, recorded_at: NOW_Z }),
    ).toEqual({
      partner_applied: true,
      already_attached: false,
      recorded_at: NOW_Z,
    });
    expect(
      ReferralAttachRes.safeParse({ partner_applied: false, already_attached: false, recorded_at: NOW_Z })
        .success,
    ).toBe(false);
  });
});
