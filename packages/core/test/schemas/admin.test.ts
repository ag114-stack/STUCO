import { describe, expect, it } from "vitest";
import {
  AdminRestoreReq,
  AdminRestoreRes,
  CityLaunchDateReq,
  CityLaunchDateRes,
  ContentEntity,
  DataExportReq,
  DataExportRes,
  OwnerRecoveryReq,
  OwnerRecoveryRes,
  REVALIDATE_MAX_TAGS,
  RevalidateReq,
  RevalidateRes,
  RevalidateTag,
} from "../../src/schemas/admin.ts";
import * as schemas from "../../src/schemas/index.ts";
import { NOW_PG, NOW_Z, U1, U2, U3 } from "./fixtures.ts";

describe("CityLaunchDateReq / Res (ADM-31, Part 3 §11.6)", () => {
  it("accepts a city, an ISO date and a reason", () => {
    const body = CityLaunchDateReq.parse({ city_id: U1, launch_at: NOW_Z, reason: "  Council delay  " });
    expect(body.reason).toBe("Council delay");
  });

  it("refuses a non-ISO date and a short reason", () => {
    const bad = CityLaunchDateReq.safeParse({ city_id: U1, launch_at: "next September", reason: "x" });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(bad.error.issues.map((i) => i.path[0]).sort()).toEqual(["launch_at", "reason"]);
    }
  });

  it("response carries counts and nullable dates", () => {
    const res = {
      city_id: U1,
      changed: true,
      launch_at: NOW_PG,
      previous_launch_at: null,
      guarantee_deadline: NOW_Z,
      subscriptions_shifted: 2,
      schedules: { shifted: 1, failed: 0, skipped: 0, pending: 1 },
      refund_flags: { raised: 1, cleared: 0 },
      revalidated: true,
    };
    expect(CityLaunchDateRes.parse(res)).toEqual(res);
    expect(CityLaunchDateRes.safeParse({ ...res, subscriptions_shifted: -1 }).success).toBe(false);
  });
});

describe("AdminRestoreReq / Res (ADM-07, Appendix A6)", () => {
  it("accepts every content entity", () => {
    for (const entity of ContentEntity.options) {
      expect(AdminRestoreReq.safeParse({ entity, id: U1, version: 3, reason: "Spam edit" }).success).toBe(
        true,
      );
    }
  });

  it("refuses unknown entities, version 0 and an empty reason", () => {
    expect(AdminRestoreReq.safeParse({ entity: "city", id: U1, version: 1, reason: "abc" }).success).toBe(
      false,
    );
    expect(AdminRestoreReq.safeParse({ entity: "offer", id: U1, version: 0, reason: "abc" }).success).toBe(
      false,
    );
    expect(AdminRestoreReq.safeParse({ entity: "offer", id: U1, version: 1, reason: "   " }).success).toBe(
      false,
    );
  });

  it("response strips extra fields", () => {
    expect(AdminRestoreRes.parse({ version: 5, restored_from: 2, revalidate_tags: ["x"] })).toEqual({
      version: 5,
      restored_from: 2,
    });
  });
});

describe("OwnerRecoveryReq / Res (ADM-76, D66)", () => {
  const base = {
    business_id: U1,
    user_id: U2,
    checks: ["photo_id", "business_record"],
    business_record_kind: "companies_house",
    new_login_email: "owner@example.com",
    reason: "Lost phone and mailbox; verified at the shop",
  };

  it("accepts two checks with their evidence kinds", () => {
    expect(OwnerRecoveryReq.safeParse(base).success).toBe(true);
    expect(
      OwnerRecoveryReq.safeParse({
        ...base,
        checks: ["photo_id", "phone_callback", "business_record"],
        callback_source: "google_listing",
      }).success,
    ).toBe(true);
  });

  it("needs two distinct checks", () => {
    expect(OwnerRecoveryReq.safeParse({ ...base, checks: ["photo_id"] }).success).toBe(false);
    expect(OwnerRecoveryReq.safeParse({ ...base, checks: ["photo_id", "photo_id"] }).success).toBe(false);
    expect(OwnerRecoveryReq.safeParse({ ...base, checks: ["photo_id", "selfie"] }).success).toBe(false);
  });

  it("needs callback_source with phone_callback and business_record_kind with business_record", () => {
    const noSource = OwnerRecoveryReq.safeParse({ ...base, checks: ["photo_id", "phone_callback"] });
    expect(noSource.success).toBe(false);
    if (!noSource.success) expect(noSource.error.issues[0]?.path).toEqual(["callback_source"]);
    const { business_record_kind: _omit, ...noKind } = base;
    const missing = OwnerRecoveryReq.safeParse(noKind);
    expect(missing.success).toBe(false);
    if (!missing.success) expect(missing.error.issues[0]?.path).toEqual(["business_record_kind"]);
  });

  it("refuses a bad email and a short reason", () => {
    expect(OwnerRecoveryReq.safeParse({ ...base, new_login_email: "not-an-email" }).success).toBe(false);
    expect(OwnerRecoveryReq.safeParse({ ...base, reason: "too short" }).success).toBe(false);
  });

  it("response says the email was updated", () => {
    const res = {
      business_id: U1,
      user_id: U2,
      checks: ["photo_id", "business_record"],
      sessions_revoked: 2,
      identities_removed: 1,
      mfa_factors_removed: 1,
      email_links_revoked: 0,
      email_updated: true,
    };
    expect(OwnerRecoveryRes.parse(res)).toEqual(res);
    expect(OwnerRecoveryRes.safeParse({ ...res, email_updated: false }).success).toBe(false);
  });
});

describe("DataExportReq / Res (INF-20, Part 1 §4.9)", () => {
  it("admin mode needs a subject user and a reason", () => {
    expect(DataExportReq.safeParse({ user_id: U3, reason: "SAR ticket" }).success).toBe(true);
    expect(DataExportReq.safeParse({}).success).toBe(false);
  });

  it("response is a signed https link with its expiry", () => {
    const res = {
      export_id: U1,
      url: "https://x.supabase.co/storage/v1/object/sign/exports/a",
      expires_at: NOW_PG,
    };
    expect(DataExportRes.parse(res)).toEqual(res);
    expect(DataExportRes.safeParse({ ...res, url: "javascript:alert(1)" }).success).toBe(false);
  });
});

describe("RevalidateReq / Res (Appendix A2)", () => {
  it("accepts only the four Appendix A2 tag kinds", () => {
    for (const tag of [`offer:${U1}`, `branch:${U2}`, "business:bath-beans", "city:bath"]) {
      expect(RevalidateTag.safeParse(tag).success).toBe(true);
    }
    for (const tag of [
      "brand:bath-beans",
      "offer:not-a-uuid",
      "city:Bath",
      "city:-bath",
      "business:",
      "city:a b",
    ]) {
      expect(RevalidateTag.safeParse(tag).success).toBe(false);
    }
  });

  it("needs 1 to 50 tags", () => {
    expect(RevalidateReq.safeParse({ tags: [] }).success).toBe(false);
    const many = Array.from({ length: REVALIDATE_MAX_TAGS + 1 }, (_, i) => `city:c${i}`);
    expect(RevalidateReq.safeParse({ tags: many }).success).toBe(false);
    expect(RevalidateReq.safeParse({ tags: many.slice(0, REVALIDATE_MAX_TAGS) }).success).toBe(true);
  });

  it("response is a flag and a count", () => {
    expect(RevalidateRes.parse({ revalidated: false, tags: 2 })).toEqual({ revalidated: false, tags: 2 });
  });
});

describe("schemas index", () => {
  it("re-exports the admin schemas", () => {
    expect(schemas.AdminRestoreReq).toBe(AdminRestoreReq);
    expect(schemas.RevalidateReq).toBe(RevalidateReq);
  });
});
