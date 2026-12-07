import { describe, expect, it } from "vitest";
import {
  BackupCode,
  RedeemSwipeReq,
  RedeemSwipeRes,
  RevealCodeReq,
  RevealCodeRes,
  ScanActionReq,
  ScanActionRes,
  ScanReq,
  ScanRes,
} from "../../src/schemas/redemption.ts";
import { canonicalBackupCode } from "../../src/qr/index.ts";
import { LOCATION, NOW_PG, REDEMPTION_RESULT, U1, U2, U3 } from "./fixtures.ts";

describe("RedeemSwipeReq (Part 2 §7.1)", () => {
  it("defaults source to deal_page", () => {
    expect(RedeemSwipeReq.parse({ offer_id: U1, branch_id: U2, location: LOCATION }).source).toBe(
      "deal_page",
    );
  });

  it("requires a branch and a location", () => {
    expect(RedeemSwipeReq.safeParse({ offer_id: U1, location: LOCATION }).success).toBe(false);
    expect(RedeemSwipeReq.safeParse({ offer_id: U1, branch_id: U2 }).success).toBe(false);
    expect(
      RedeemSwipeReq.safeParse({ offer_id: U1, branch_id: U2, location: LOCATION, source: "push" }).success,
    ).toBe(false);
  });

  it("strips client-sent rule values (the server decides)", () => {
    const parsed = RedeemSwipeReq.parse({
      offer_id: U1,
      branch_id: U2,
      location: LOCATION,
      geo_result: "confirmed",
      radius_m: 5000,
    });
    expect(parsed).not.toHaveProperty("geo_result");
    expect(parsed).not.toHaveProperty("radius_m");
  });

  it("response is RedemptionResult", () => {
    expect(RedeemSwipeRes.safeParse(REDEMPTION_RESULT).success).toBe(true);
  });
});

describe("ScanReq (Part 1 §6.3)", () => {
  it("accepts a QR token up to 200 chars", () => {
    expect(
      ScanReq.safeParse({ branch_id: U1, input: { kind: "qr", token: "S1.".padEnd(200, "x") } }).success,
    ).toBe(true);
    expect(
      ScanReq.safeParse({ branch_id: U1, input: { kind: "qr", token: "S1.".padEnd(201, "x") } }).success,
    ).toBe(false);
  });

  it("backup codes: Crockford base32, optional dash, case-insensitive", () => {
    for (const code of ["K7P4Q-42X", "K7P4Q42X", "k7p4q-42x"])
      expect(BackupCode.safeParse(code).success).toBe(true);
    for (const code of ["K7P4I-42X", "K7P4Q-42", "K7P4Q--42X", "K7P4QU42X"]) {
      expect(BackupCode.safeParse(code).success).toBe(false);
    }
    expect(ScanReq.safeParse({ branch_id: U1, input: { kind: "backup", code: "K7P4Q-42X" } }).success).toBe(
      true,
    );
    expect(ScanReq.safeParse({ branch_id: U1, input: { kind: "nfc", code: "K7P4Q-42X" } }).success).toBe(
      false,
    );
  });

  it("aliased or spaced input fails raw but passes once the app canonicalises it (ADR-016)", () => {
    // Staff typed O for 0, l for 1 and added spaces; the strict §6.3 regex rejects it.
    const typed = " k7p4o 4l x ";
    const scan = (code: unknown) => ScanReq.safeParse({ branch_id: U1, input: { kind: "backup", code } });
    expect(scan(typed).success).toBe(false);
    const canonical = canonicalBackupCode(typed);
    expect(canonical).toBe("K7P40-41X");
    expect(scan(canonical).success).toBe(true);
  });
});

describe("ScanRes", () => {
  const res = {
    session_id: U1,
    expires_at: NOW_PG,
    token_type: "I",
    student: { first_name: "Sam", tier: "verified_student", university: "Bath" },
    options: {
      offers: [{ offer_id: U2, title: "Free cookie", blocked_reason: "cooldown" }],
      cards: [
        {
          template_id: U3,
          title: "Coffee card",
          reward: "Free coffee",
          required: 8,
          eligible: true,
          cards: [{ card_id: U1, status: "active", stamps: 3 }],
        },
      ],
    },
    preselected_offer_id: null,
    max_stamps_per_scan: 3,
  };

  it("parses and defaults grace_rewards to []", () => {
    expect(ScanRes.parse(res).options.grace_rewards).toEqual([]);
  });

  it("parses grace rewards (D31 / BA-13)", () => {
    const withGrace = {
      ...res,
      options: {
        ...res.options,
        grace_rewards: [
          {
            card_id: U1,
            template_id: U3,
            title: "Coffee card",
            reward: "Free coffee",
            reward_grace_until: NOW_PG,
          },
        ],
      },
    };
    expect(ScanRes.parse(withGrace).options.grace_rewards).toHaveLength(1);
  });

  it("rejects unknown token types and card statuses", () => {
    expect(ScanRes.safeParse({ ...res, token_type: "X" }).success).toBe(false);
    const badCard = { ...res.options.cards[0], cards: [{ card_id: U1, status: "full", stamps: 3 }] };
    expect(ScanRes.safeParse({ ...res, options: { ...res.options, cards: [badCard] } }).success).toBe(false);
  });

  it("keeps blocked_reason open-ended for new codes (Part 1 §1.4)", () => {
    const offers = [{ offer_id: U2, title: "Free cookie", blocked_reason: "some_future_code" }];
    expect(ScanRes.safeParse({ ...res, options: { ...res.options, offers } }).success).toBe(true);
  });
});

describe("ScanActionReq / Res (Part 2 §7.2)", () => {
  it("stamp count 1–10 (stamps_per_scan_max CHECK, 0006:17)", () => {
    const stamp = (count: number) => ({ session_id: U1, action: { type: "stamp", template_id: U2, count } });
    expect(ScanActionReq.safeParse(stamp(1)).success).toBe(true);
    expect(ScanActionReq.safeParse(stamp(10)).success).toBe(true);
    expect(ScanActionReq.safeParse(stamp(0)).success).toBe(false);
    expect(ScanActionReq.safeParse(stamp(11)).success).toBe(false);
    expect(ScanActionReq.safeParse(stamp(1.5)).success).toBe(false);
  });

  it("redeem and redeem_reward", () => {
    expect(
      ScanActionReq.safeParse({ session_id: U1, action: { type: "redeem", offer_id: U2 } }).success,
    ).toBe(true);
    expect(
      ScanActionReq.safeParse({ session_id: U1, action: { type: "redeem_reward", card_id: U2 } }).success,
    ).toBe(true);
    expect(ScanActionReq.safeParse({ session_id: U1, action: { type: "redeem" } }).success).toBe(false);
    expect(ScanActionReq.safeParse({ session_id: U1, action: { type: "undo", offer_id: U2 } }).success).toBe(
      false,
    );
  });

  it("responses", () => {
    expect(
      ScanActionRes.safeParse({ type: "redeem", redemption: REDEMPTION_RESULT, undo_until: null }).success,
    ).toBe(true);
    expect(
      ScanActionRes.safeParse({
        type: "stamp",
        action_id: U1,
        cards: [{ card_id: U2, status: "reward_ready", stamps: 8, required: 8 }],
        reward_ready: true,
        undo_until: NOW_PG,
      }).success,
    ).toBe(true);
    expect(ScanActionRes.safeParse({ type: "redeem_reward", card_id: U1, new_card: null }).success).toBe(
      true,
    );
  });
});

describe("RevealCodeReq / Res (Part 2 §7.3)", () => {
  it("branch_id is nullable (online codes) but must be present", () => {
    expect(RevealCodeReq.safeParse({ offer_id: U1, branch_id: null }).success).toBe(true);
    expect(RevealCodeReq.safeParse({ offer_id: U1, branch_id: U2, location: LOCATION }).success).toBe(true);
    expect(RevealCodeReq.safeParse({ offer_id: U1 }).success).toBe(false);
  });

  it("response", () => {
    const res = {
      code: "STU10",
      counted: true,
      redemption_id: U1,
      branch_name: null,
      valid_times: null,
      copy_hint: "online",
    };
    expect(RevealCodeRes.safeParse(res).success).toBe(true);
    expect(RevealCodeRes.safeParse({ ...res, copy_hint: "web" }).success).toBe(false);
  });
});
