import { describe, expect, it } from "vitest";
import {
  AdminBusinessCreateReq,
  AdminBusinessImportReq,
  BranchCreateReq,
  BranchCreateRes,
  BranchSetStatusReq,
  BranchSetStatusRes,
  BUSINESS_IMPORT_COLUMNS,
  ClaimInviteReq,
  DuplicateOfferReq,
  InviteAcceptReq,
  InviteAcceptRes,
  LiveEditReq,
  ManagerInviteReq,
  TeamRemoveReq,
  TeamRemoveRes,
} from "../../src/schemas/business.ts";
import { U1, U2 } from "./fixtures.ts";

const BRANCH = {
  name: "Milsom Street",
  address_line1: "12 Milsom Street",
  town: "Bath",
  postcode: "BA1 1DN",
  country_code: "gb",
  lat: 51.38,
  lng: -2.36,
};

describe("BranchCreateReq / Res (Part 2 §9.6, ADM-69)", () => {
  it("upper-cases the country, defaults opening hours, checks the slug", () => {
    const parsed = BranchCreateReq.parse({ business_id: U1, branch: BRANCH });
    expect(parsed.branch.country_code).toBe("GB");
    expect(parsed.branch.opening_hours).toEqual({});
    expect(BranchCreateReq.safeParse({ business_id: U1, branch: BRANCH, slug: "Not A Slug" }).success).toBe(
      false,
    );
    expect(BranchCreateReq.safeParse({ business_id: U1, branch: { ...BRANCH, lat: 91 } }).success).toBe(
      false,
    );
  });
  it("status is pending (owner) or active (admin)", () => {
    const base = { branch_id: U1, slug: "a", billing_pending: false };
    expect(BranchCreateRes.safeParse({ ...base, status: "active" }).success).toBe(true);
    expect(BranchCreateRes.safeParse({ ...base, status: "deactivated" }).success).toBe(false);
  });
});

describe("Invites (Part 2 §9.5, D63, D64)", () => {
  it("manager needs all_branches or at least one branch; email normalised", () => {
    const ok = ManagerInviteReq.parse({
      kind: "manager",
      business_id: U1,
      email: "A@B.uk",
      all_branches: true,
    });
    expect(ok.email).toBe("a@b.uk");
    expect(ok.branch_ids).toEqual([]);
    expect(
      ManagerInviteReq.safeParse({ kind: "manager", business_id: U1, email: "a@b.uk", all_branches: false })
        .success,
    ).toBe(false);
    expect(
      ManagerInviteReq.safeParse({
        kind: "manager",
        business_id: U1,
        email: "a@b.uk",
        all_branches: false,
        branch_ids: [U2],
      }).success,
    ).toBe(true);
  });
  it("claim: email required for the email channel, optional for WhatsApp", () => {
    expect(
      ClaimInviteReq.safeParse({ kind: "claim_business", business_id: U1, channel: "email" }).success,
    ).toBe(false);
    expect(
      ClaimInviteReq.safeParse({ kind: "claim_business", business_id: U1, channel: "whatsapp_link" }).success,
    ).toBe(true);
    expect(
      ClaimInviteReq.safeParse({ kind: "claim_business", business_id: U1, channel: "sms" }).success,
    ).toBe(false);
  });
  it("accept: 48-hex token; response carries ownership_check", () => {
    expect(InviteAcceptReq.safeParse({ token: "ab".repeat(24) }).success).toBe(true);
    expect(InviteAcceptReq.safeParse({ token: "a".repeat(43) }).success).toBe(false);
    const res = {
      kind: "claim_business",
      business_id: U1,
      role: "owner",
      branch_ids: [U2],
      ownership_check: true,
    };
    expect(InviteAcceptRes.parse(res).ownership_check).toBe(true);
    expect(InviteAcceptRes.safeParse({ ...res, ownership_check: undefined }).success).toBe(false);
  });
});

describe("Team and branch status (Appendix A3)", () => {
  it("team-remove reason ≤ 200 and content_kept ≥ 0", () => {
    expect(TeamRemoveReq.safeParse({ team_member_id: U1, reason: "x".repeat(201) }).success).toBe(false);
    expect(TeamRemoveRes.safeParse({ removed: true, content_kept: -1 }).success).toBe(false);
  });
  it("branch-set-status statuses include pending (OQ-GAP-87)", () => {
    expect(BranchSetStatusReq.safeParse({ branch_id: U1 }).success).toBe(false);
    const res = { branch_id: U1, offers_paused: 0, devices_revoked: 0, billing_pending: false };
    expect(BranchSetStatusRes.safeParse({ ...res, status: "pending" }).success).toBe(true);
    expect(BranchSetStatusRes.safeParse({ ...res, status: "moved" }).success).toBe(false);
  });
});

describe("LiveEditReq (Part 2 §9.13)", () => {
  it("needs at least one change; typed slots and redemption mode", () => {
    expect(LiveEditReq.safeParse({ offer_id: U1, expected_version: 1, changes: {} }).success).toBe(false);
    expect(
      LiveEditReq.safeParse({ offer_id: U1, expected_version: 1, changes: { ends_at: null } }).success,
    ).toBe(true);
    expect(
      LiveEditReq.safeParse({ offer_id: U1, expected_version: 1, changes: { end_now: true } }).success,
    ).toBe(true);
    expect(
      LiveEditReq.safeParse({
        offer_id: U1,
        expected_version: 1,
        changes: { valid_slots: [{ days: ["mon"], from: "08:00", to: "11:00" }] },
      }).success,
    ).toBe(true);
    expect(
      LiveEditReq.safeParse({ offer_id: U1, expected_version: 1, changes: { valid_slots: [{}] } }).success,
    ).toBe(false);
    expect(
      LiveEditReq.safeParse({ offer_id: U1, expected_version: 1, changes: { redemption_mode: "code" } })
        .success,
    ).toBe(true);
    expect(
      LiveEditReq.safeParse({ offer_id: U1, expected_version: 1, changes: { cooldown_minutes: 4 } }).success,
    ).toBe(false);
  });
});

describe("Admin create / import (Appendix A6) and duplicate_offer", () => {
  const create = {
    business: { display_name: "Bath Beans", category_id: U1, type: "independent" },
    branches: [BRANCH],
    claim: { send: false },
  };
  it("defaults offers, channel and pre_approve; email needed for an email claim", () => {
    const parsed = AdminBusinessCreateReq.parse(create);
    expect(parsed.offers).toEqual([]);
    expect(parsed.claim.channel).toBe("email");
    expect(parsed.pre_approve).toBe(false);
    expect(AdminBusinessCreateReq.safeParse({ ...create, claim: { send: true } }).success).toBe(false);
    expect(
      AdminBusinessCreateReq.safeParse({ ...create, claim: { send: true, channel: "whatsapp_link" } })
        .success,
    ).toBe(true);
    expect(AdminBusinessCreateReq.safeParse({ ...create, branches: [] }).success).toBe(false);
  });
  it("import: inline CSV with the 12 Appendix A6 columns", () => {
    expect(BUSINESS_IMPORT_COLUMNS).toHaveLength(12);
    expect(AdminBusinessImportReq.parse({ csv: "a", dry_run: true }).send_claims).toBe(false);
    expect(AdminBusinessImportReq.safeParse({ csv: "", dry_run: true }).success).toBe(false);
  });
  it("duplicate_offer needs a client_ref (Idempotency-Key)", () => {
    expect(DuplicateOfferReq.safeParse({ p_offer_id: U1 }).success).toBe(false);
    expect(DuplicateOfferReq.parse({ p_offer_id: U1, p_client_ref: "k".repeat(16) }).p_branch_ids).toBeNull();
  });
});
