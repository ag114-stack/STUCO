import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  BACKUP_WINDOW_SECONDS,
  BACKUP_WINDOW_TOLERANCE,
  CROCKFORD_ALPHABET,
  buildBackupCode,
  canonicalBackupCode,
  isMemberCode,
  parseBackupCode,
  verifyBackupSuffix,
} from "../../src/qr/index.ts";
import { OTHER_SECRET, SECRET } from "./helpers.ts";

const MEMBER = "K7P4Q";
const BW = 29_500_000; // a 60 s backup window
const startMs = (w: number): number => w * 60_000;
const NOW = startMs(BW);

/** Reference suffix computed independently with node:crypto. */
function referenceSuffix(secret: Uint8Array, window: number): string {
  const mac = createHmac("sha256", secret).update(`B1|${window}`).digest();
  const bits = ((mac[0]! << 8) | mac[1]!) >> 1;
  return [10, 5, 0].map((shift) => CROCKFORD_ALPHABET[(bits >> shift) & 31]).join("");
}

describe("buildBackupCode", () => {
  it("produces the known-answer vector", () => {
    expect(buildBackupCode(MEMBER, SECRET, 1_770_000_000_000)).toBe("K7P4Q-SCV");
  });

  it("formats member code + hyphen + 3 Crockford characters", () => {
    expect(BACKUP_WINDOW_SECONDS).toBe(60);
    const code = buildBackupCode(MEMBER, SECRET, NOW);
    expect(code).toMatch(/^K7P4Q-[0-9A-HJKMNP-TV-Z]{3}$/);
    expect(code).toBe(`${MEMBER}-${referenceSuffix(SECRET, BW)}`);
  });

  it("matches the reference across many windows and secrets", () => {
    for (let w = BW; w < BW + 200; w++) {
      expect(buildBackupCode(MEMBER, SECRET, startMs(w) + 59_999)).toBe(
        `${MEMBER}-${referenceSuffix(SECRET, w)}`,
      );
      expect(buildBackupCode(MEMBER, OTHER_SECRET, startMs(w))).toBe(
        `${MEMBER}-${referenceSuffix(OTHER_SECRET, w)}`,
      );
    }
  });

  it("rejects a non-canonical member code", () => {
    for (const bad of ["k7p4q", "K7P4", "K7P4QQ", "K7P4U", "K7P4I", "K7P4L", "K7P4O", "K7P4-"]) {
      expect(() => buildBackupCode(bad, SECRET, NOW), bad).toThrow(/member code/);
    }
  });

  it("rejects a bad secret or clock", () => {
    expect(() => buildBackupCode(MEMBER, new Uint8Array(31), NOW)).toThrow(/32 bytes/);
    expect(() => buildBackupCode(MEMBER, SECRET, -5)).toThrow(RangeError);
  });
});

describe("isMemberCode", () => {
  it("accepts every Crockford character and nothing else", () => {
    expect(isMemberCode("01234")).toBe(true);
    expect(isMemberCode("VWXYZ")).toBe(true);
    expect(isMemberCode("ABCDE")).toBe(true);
    expect(isMemberCode("ABCDU")).toBe(false);
    expect(isMemberCode("abcde")).toBe(false);
  });
});

describe("parseBackupCode", () => {
  const expected = { memberCode: "K7P4Q", suffix: "42X" };

  it.each([
    ["canonical", "K7P4Q-42X"],
    ["lower case", "k7p4q-42x"],
    ["no hyphen", "K7P4Q42X"],
    ["surrounding and inner spaces", "  K7P4Q - 42X  "],
    ["spaced groups", "K7P 4Q4 2X"],
    ["tabs and newlines", "\tK7P4Q-42X\n"],
  ])("normalises %s", (_name, input) => {
    expect(parseBackupCode(input)).toEqual(expected);
  });

  it("maps the Crockford aliases I/L → 1 and O → 0", () => {
    expect(parseBackupCode("I7L4O-oil")).toEqual({ memberCode: "17140", suffix: "011" });
  });

  it.each<[string, unknown]>([
    ["U in the member code", "K7P4U-42X"],
    ["U in the suffix", "K7P4Q-42U"],
    ["punctuation", "K7P4Q-42!"],
    ["two hyphens", "K7P4Q--42X"],
    ["hyphen in the wrong place", "K7P4-Q42X"],
    ["trailing hyphen", "K7P4Q42X-"],
    ["too short", "K7P4Q-42"],
    ["too long", "K7P4Q-42XY"],
    ["empty", ""],
    ["not a string", 12345678],
    ["absurdly long", `K7P4Q-42X${" ".repeat(40)}`],
  ])("rejects %s", (_name, input) => {
    expect(parseBackupCode(input)).toBeNull();
  });
});

describe("canonicalBackupCode", () => {
  it("returns the canonical MMMMM-SSS form", () => {
    expect(canonicalBackupCode(" k7p4q 42x ")).toBe("K7P4Q-42X");
    expect(canonicalBackupCode("I7L4O-oil")).toBe("17140-011");
  });

  it("returns null for anything parseBackupCode rejects", () => {
    expect(canonicalBackupCode("K7P4U-42X")).toBeNull();
    expect(canonicalBackupCode(undefined)).toBeNull();
  });
});

describe("verifyBackupSuffix", () => {
  const suffix = buildBackupCode(MEMBER, SECRET, NOW).slice(6); // built at the start of BW
  const at = (nowMs: number, s = suffix, secret = SECRET) => verifyBackupSuffix({ suffix: s, secret, nowMs });

  it("accepts the current window as offset 0", () => {
    expect(at(NOW)).toEqual({ ok: true, windowOffset: 0, backupWindow: BW });
    expect(at(startMs(BW + 1) - 1)).toEqual({ ok: true, windowOffset: 0, backupWindow: BW });
  });

  it("accepts ±1 window at the exact boundaries", () => {
    // Server one window ahead: the code is from the previous window.
    expect(at(startMs(BW + 1))).toEqual({ ok: true, windowOffset: -1, backupWindow: BW });
    expect(at(startMs(BW + 2) - 1)).toEqual({ ok: true, windowOffset: -1, backupWindow: BW });
    // Server one window behind (phone clock slightly fast).
    expect(at(startMs(BW - 1))).toEqual({ ok: true, windowOffset: 1, backupWindow: BW });
    expect(at(startMs(BW) - 1)).toEqual({ ok: true, windowOffset: 1, backupWindow: BW });
  });

  it("accepts exactly BACKUP_WINDOW_TOLERANCE windows either side", () => {
    expect(BACKUP_WINDOW_TOLERANCE).toBe(1);
    expect(at(startMs(BW + BACKUP_WINDOW_TOLERANCE))).toMatchObject({ ok: true, windowOffset: -1 });
    expect(at(startMs(BW - BACKUP_WINDOW_TOLERANCE))).toMatchObject({ ok: true, windowOffset: 1 });
    expect(at(startMs(BW + BACKUP_WINDOW_TOLERANCE + 1))).toEqual({ ok: false });
  });

  it("rejects ±2 windows at the exact boundaries", () => {
    expect(at(startMs(BW + 2))).toEqual({ ok: false });
    expect(at(startMs(BW - 1) - 1)).toEqual({ ok: false });
  });

  it("reports the same absolute window from every accepted server clock (replay key)", () => {
    // Whichever of the three windows the server is in, the consumed key is (device, BW,
    // "B." + suffix), so a second entry of the same code hits the replay table.
    const windows = [startMs(BW - 1), NOW, startMs(BW + 1) + 30_000].map((ms) => {
      const r = at(ms);
      return r.ok ? r.backupWindow : null;
    });
    expect(windows).toEqual([BW, BW, BW]);
  });

  it("rejects the wrong device secret", () => {
    expect(at(NOW, suffix, OTHER_SECRET)).toEqual({ ok: false });
  });

  it("rejects malformed suffixes without throwing", () => {
    for (const bad of ["", "42", "42XX", "42u", "42U", "é2X"]) {
      expect(at(NOW, bad)).toEqual({ ok: false });
    }
  });

  it("rejects a bad secret or clock", () => {
    expect(() => at(NOW, suffix, new Uint8Array(33))).toThrow(/32 bytes/);
    expect(() => at(Number.NaN)).toThrow(RangeError);
  });

  it("round-trips through parseBackupCode", () => {
    const parsed = parseBackupCode(buildBackupCode(MEMBER, SECRET, NOW).toLowerCase());
    expect(parsed?.memberCode).toBe(MEMBER);
    expect(verifyBackupSuffix({ suffix: parsed!.suffix, secret: SECRET, nowMs: NOW })).toEqual({
      ok: true,
      windowOffset: 0,
      backupWindow: BW,
    });
  });
});
