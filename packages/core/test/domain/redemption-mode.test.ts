import { describe, expect, it } from "vitest";
import {
  CHECK_METHOD_LETTERS,
  CHECK_METHOD_VALUES,
  CODE_CHECK_METHODS,
  DEFAULT_REDEMPTION_MODE,
  REDEMPTION_MODE_LETTERS,
  REDEMPTION_MODE_VALUES,
  SCAN_CHECK_METHODS,
  allowSwipeForMode,
  checkMethodForMode,
  isCodeMode,
  isModeConsistentWithCheckMethod,
  modeAllowsStaffScan,
  modeAllowsSwipe,
  redemptionModeFromLegacy,
  type CheckMethod,
  type RedemptionMode,
} from "../../src/domain/index.ts";
import { SETTINGS } from "../../src/constants/index.ts";
import { allMigrations, quotedLiterals, stripLineComments } from "./sql.ts";

/** The code-method list inside 0022's `offers_redemption_mode_consistent` CHECK (ruling R8). */
function codeMethodsFromCheck(): string[] | undefined {
  for (const [, sql] of allMigrations()) {
    const match = stripLineComments(sql).match(
      /constraint offers_redemption_mode_consistent check \([\s\S]*?when 'code'\s+then check_method in \(([^)]*)\)/,
    );
    if (match) return quotedLiterals(match[1] ?? "");
  }
  return undefined;
}

describe("redemption modes (D11, ADR-019)", () => {
  it("names the modes in enum order with their product letters", () => {
    expect(REDEMPTION_MODE_VALUES).toEqual(["swipe", "staff_scan", "both", "code"]);
    expect(REDEMPTION_MODE_LETTERS).toEqual({ swipe: "A", staff_scan: "B", both: "A+B", code: "C" });
    expect(CHECK_METHOD_LETTERS).toEqual({ A: "swipe", B: "offer_scan", C: "till_code" });
  });

  it("defaults to both, as the setting seed does", () => {
    expect(DEFAULT_REDEMPTION_MODE).toBe("both");
    expect(SETTINGS["redeem.default_redemption_mode"].seed).toBe(DEFAULT_REDEMPTION_MODE);
  });

  it("allows swipes and staff scans as the server does", () => {
    const table: Record<RedemptionMode, [boolean, boolean, boolean]> = {
      swipe: [true, true, false],
      staff_scan: [false, true, false],
      both: [true, true, false],
      code: [false, false, true],
    };
    for (const mode of REDEMPTION_MODE_VALUES) {
      expect([modeAllowsSwipe(mode), modeAllowsStaffScan(mode), isCodeMode(mode)], mode).toEqual(table[mode]);
      expect(allowSwipeForMode(mode), mode).toBe(modeAllowsSwipe(mode));
    }
  });

  it("maps every legacy (check_method, allow_swipe) pair like the 0022 backfill", () => {
    const expected: Record<CheckMethod, [RedemptionMode, RedemptionMode]> = {
      swipe: ["both", "staff_scan"],
      offer_scan: ["staff_scan", "staff_scan"],
      till_code: ["code", "code"],
      online_link: ["code", "code"],
      online_code: ["code", "code"],
      unique_code: ["code", "code"],
    };
    for (const method of CHECK_METHOD_VALUES) {
      expect(redemptionModeFromLegacy(method, true), `${method}+allow`).toBe(expected[method][0]);
      expect(redemptionModeFromLegacy(method, false), method).toBe(expected[method][1]);
    }
  });

  it("gives the stored detail for non-code modes", () => {
    expect(checkMethodForMode("swipe")).toBe("swipe");
    expect(checkMethodForMode("both")).toBe("swipe");
    expect(checkMethodForMode("staff_scan")).toBe("offer_scan");
  });

  it("mirrors the full consistency CHECK", () => {
    for (const mode of REDEMPTION_MODE_VALUES) {
      for (const method of CHECK_METHOD_VALUES) {
        const fits =
          mode === "code"
            ? (CODE_CHECK_METHODS as readonly string[]).includes(method)
            : method === (mode === "staff_scan" ? "offer_scan" : "swipe");
        expect(isModeConsistentWithCheckMethod(mode, method), `${mode}/${method}`).toBe(fits);
        expect(
          isModeConsistentWithCheckMethod(mode, method, allowSwipeForMode(mode)),
          `${mode}/${method}`,
        ).toBe(fits);
        expect(
          isModeConsistentWithCheckMethod(mode, method, !allowSwipeForMode(mode)),
          `${mode}/${method}`,
        ).toBe(false);
      }
    }
    // A legacy row mapped to its mode is consistent once its detail is normalised.
    expect(isModeConsistentWithCheckMethod("staff_scan", "swipe", false)).toBe(false);
    expect(isModeConsistentWithCheckMethod("staff_scan", "offer_scan", false)).toBe(true);
  });

  it("splits every check method into code or scan methods", () => {
    expect(new Set([...CODE_CHECK_METHODS, ...SCAN_CHECK_METHODS])).toEqual(new Set(CHECK_METHOD_VALUES));
    expect(CODE_CHECK_METHODS.filter((m) => (SCAN_CHECK_METHODS as readonly string[]).includes(m))).toEqual(
      [],
    );
  });

  it("matches the code methods in 0022's offers_redemption_mode_consistent CHECK (needs 0022)", () => {
    expect(codeMethodsFromCheck()).toEqual([...CODE_CHECK_METHODS]);
  });
});
