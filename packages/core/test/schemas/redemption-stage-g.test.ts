// Stage G (0022) redemption schemas: training mode (BA-18), undo (Part 2 §7.5), stamp-correct
// (Part 2 §8.3), get_device_today (Part 2 §9.8) and student-device-revoke (Part 1 §4.8).
import { describe, expect, it } from "vitest";
import { StudentDeviceRevokeReq, StudentDeviceRevokeRes } from "../../src/schemas/auth.ts";
import {
  DeviceTodayRes,
  ScanActionReq,
  ScanActionRes,
  ScanRes,
  StampCorrectReq,
  StampCorrectRes,
  UndoReq,
  UndoRes,
} from "../../src/schemas/redemption.ts";
import { NOW_PG, REDEMPTION_RESULT, U1, U2, U3 } from "./fixtures.ts";

const SCAN = {
  session_id: U1,
  expires_at: NOW_PG,
  token_type: "I",
  student: { first_name: "Sam", tier: "verified_student", university: "STUCO training" },
  options: { offers: [], cards: [] },
  preselected_offer_id: null,
  max_stamps_per_scan: 3,
};

describe("training mode (BA-18)", () => {
  it("ScanRes and ScanActionReq default training to false", () => {
    expect(ScanRes.parse(SCAN).training).toBe(false);
    expect(ScanRes.parse({ ...SCAN, training: true }).training).toBe(true);
    const req = { session_id: U1, action: { type: "redeem", offer_id: U2 } };
    expect(ScanActionReq.parse(req).training).toBe(false);
    expect(ScanActionReq.parse({ ...req, training: true }).training).toBe(true);
  });

  it("ScanActionRes accepts training: true on every variant, never training: false", () => {
    const redeem = { type: "redeem", redemption: REDEMPTION_RESULT, undo_until: null, training: true };
    expect(ScanActionRes.parse(redeem)).toHaveProperty("training", true);
    const stamp = { type: "stamp", action_id: U1, cards: [], reward_ready: false, undo_until: null };
    expect(ScanActionRes.parse({ ...stamp, training: true })).toHaveProperty("training", true);
    expect(ScanActionRes.parse(stamp)).not.toHaveProperty("training");
    const reward = { type: "redeem_reward", card_id: U1, new_card: null, training: true };
    expect(ScanActionRes.safeParse(reward).success).toBe(true);
    expect(ScanActionRes.safeParse({ ...reward, training: false }).success).toBe(false);
  });
});

describe("UndoReq / UndoRes (Part 2 §7.5)", () => {
  it("takes only an action id; a client-sent device id is stripped", () => {
    expect(UndoReq.parse({ action_id: U1, device_id: U2 })).toEqual({ action_id: U1 });
    expect(UndoReq.safeParse({ action_id: "nope" }).success).toBe(false);
  });

  it("stamps and redemption results, each with replayed", () => {
    expect(
      UndoRes.parse({
        type: "stamps",
        cards: [{ card_id: U1, status: "active", stamps: 2 }],
        replayed: false,
      }),
    ).toEqual({ type: "stamps", cards: [{ card_id: U1, status: "active", stamps: 2 }], replayed: false });
    expect(UndoRes.safeParse({ type: "redemption", redemption_id: U1, replayed: true }).success).toBe(true);
    expect(UndoRes.safeParse({ type: "redemption", redemption_id: U1 }).success).toBe(false);
    expect(
      UndoRes.safeParse({
        type: "stamps",
        cards: [{ card_id: U1, status: "lost", stamps: 1 }],
        replayed: false,
      }).success,
    ).toBe(false);
  });
});

describe("StampCorrectReq / Res (Part 2 §8.3)", () => {
  const base = {
    template_id: U1,
    student: { by: "scan_session", session_id: U2 },
    delta: 2,
    reason: "Till busy",
  };

  it("branch_id defaults to null; the member code is trimmed and upper-cased", () => {
    expect(StampCorrectReq.parse(base).branch_id).toBeNull();
    const parsed = StampCorrectReq.parse({
      ...base,
      branch_id: U3,
      student: { by: "member_code", member_code: " k7p4q " },
    });
    expect(parsed.student).toEqual({ by: "member_code", member_code: "K7P4Q" });
    expect(parsed.branch_id).toBe(U3);
  });

  it("refuses a malformed member code (Crockford base32, 5 characters)", () => {
    for (const member_code of ["K7P4", "K7P4QQ", "K7P4I", "K7-4Q"])
      expect(
        StampCorrectReq.safeParse({ ...base, student: { by: "member_code", member_code } }).success,
      ).toBe(false);
  });

  it("delta is a non-zero integer within ±20; reason 3–300 after trimming", () => {
    for (const delta of [-20, -1, 1, 20])
      expect(StampCorrectReq.safeParse({ ...base, delta }).success).toBe(true);
    for (const delta of [0, 21, -21, 1.5])
      expect(StampCorrectReq.safeParse({ ...base, delta }).success).toBe(false);
    expect(StampCorrectReq.safeParse({ ...base, reason: "  ab  " }).success).toBe(false);
    expect(StampCorrectReq.safeParse({ ...base, reason: "x".repeat(301) }).success).toBe(false);
    expect(StampCorrectReq.parse({ ...base, reason: "  Till busy  " }).reason).toBe("Till busy");
  });

  it("needs exactly one way to identify the student", () => {
    expect(StampCorrectReq.safeParse({ ...base, student: { by: "search", name: "Sam" } }).success).toBe(
      false,
    );
    expect(StampCorrectReq.safeParse({ ...base, student: undefined }).success).toBe(false);
  });

  it("response", () => {
    expect(
      StampCorrectRes.safeParse({
        action_id: U1,
        cards: [{ card_id: U2, status: "reward_ready", stamps: 8 }],
      }).success,
    ).toBe(true);
  });
});

describe("DeviceTodayRes (Part 2 §9.8)", () => {
  it("parses the get_device_today shape", () => {
    const res = {
      branch_id: U1,
      local_date: "2027-09-20",
      server_time: NOW_PG,
      items: [
        {
          id: U2,
          kind: "redemption",
          at: NOW_PG,
          title: "20% off hot drinks",
          method: "id_scan",
          stamps: null,
          first_name: "Sam",
          reversed: false,
          undo_until: NOW_PG,
        },
        {
          id: U3,
          kind: "stamps",
          at: NOW_PG,
          title: "Coffee card",
          method: null,
          stamps: 2,
          first_name: null,
          reversed: true,
          undo_until: null,
        },
      ],
      totals: { redemptions: 1, stamps: 0, rewards: 0 },
    };
    expect(DeviceTodayRes.safeParse(res).success).toBe(true);
    expect(DeviceTodayRes.safeParse({ ...res, items: [{ ...res.items[0], kind: "refund" }] }).success).toBe(
      false,
    );
  });
});

describe("StudentDeviceRevokeReq / Res (Part 1 §4.8; Appendix A4)", () => {
  it("takes the device id only; a user id in the body is stripped", () => {
    expect(StudentDeviceRevokeReq.parse({ device_id: U1, user_id: U2 })).toEqual({ device_id: U1 });
    expect(StudentDeviceRevokeReq.safeParse({}).success).toBe(false);
  });

  it("response carries revoked_at", () => {
    expect(StudentDeviceRevokeRes.safeParse({ device_id: U1, revoked_at: NOW_PG }).success).toBe(true);
    expect(StudentDeviceRevokeRes.safeParse({ device_id: U1, revoked: true }).success).toBe(false);
  });
});
