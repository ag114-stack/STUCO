import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHECK_METHOD_LETTERS,
  ONLINE_CHECK_METHODS,
  checkMethodForLetter,
  checkMethodLetter,
  isOnlineCheckMethod,
} from "../../src/domain/check-method.ts";
import { CHECK_METHOD_VALUES } from "../../src/domain/enums.ts";
import {
  DEVICE_PLATFORM_VALUES,
  GEO_RESULT_VALUES,
  PRIVACY_COMPLAINT_STATUS_VALUES,
  SCAN_TOKEN_TYPE_VALUES,
} from "../../src/domain/checks.ts";
import { MIGRATIONS_DIR, quotedLiterals, readMigration } from "./sql.ts";

describe("check-method letters (docs/product/glossary.md)", () => {
  it("maps A/B/C to swipe/offer_scan/till_code", () => {
    expect(CHECK_METHOD_LETTERS).toEqual({ A: "swipe", B: "offer_scan", C: "till_code" });
    expect(checkMethodForLetter("B")).toBe("offer_scan");
    expect(checkMethodLetter("till_code")).toBe("C");
    expect(checkMethodLetter("online_link")).toBeNull();
    expect(checkMethodLetter("unique_code")).toBeNull();
  });

  it("matches the glossary wording", () => {
    const glossary = readFileSync(resolve(MIGRATIONS_DIR, "../../docs/product/glossary.md"), "utf8");
    expect(glossary).toMatch(/\*\*A\*\* swipe/);
    expect(glossary).toMatch(/\*\*B\*\* scan with the STUCO Business app/);
    expect(glossary).toMatch(/\*\*C\*\* type the business's own till code/);
  });

  it("every letter maps to a real check_method", () => {
    for (const method of Object.values(CHECK_METHOD_LETTERS)) expect(CHECK_METHOD_VALUES).toContain(method);
  });

  it("online methods match the offers.is_online generated column (0005)", () => {
    const line = readMigration("0005_offers.sql")
      .split("\n")
      .find((l) => l.includes("is_online") && l.includes("generated"));
    expect(quotedLiterals(line ?? "")).toEqual([...ONLINE_CHECK_METHODS]);
    expect(isOnlineCheckMethod("online_code")).toBe(true);
    expect(isOnlineCheckMethod("swipe")).toBe(false);
  });
});

describe("CHECK-constrained value sets", () => {
  const checkValues = (file: string, column: string): string[] => {
    const line = readMigration(file)
      .split("\n")
      .find((l) => l.includes(column) && l.includes("check"));
    const inList = /in\s*\(([^)]*)\)/.exec(line ?? "")?.[1] ?? "";
    return quotedLiterals(inList);
  };

  it("geo_result (0006)", () => {
    // The CHECK is on the line after the column declaration.
    const sql = readMigration("0006_loyalty_redemptions.sql");
    const at = sql.indexOf("geo_result       text");
    const inList = /in\s*\(([^)]*)\)/.exec(sql.slice(at, at + 200))?.[1] ?? "";
    expect(quotedLiterals(inList)).toEqual([...GEO_RESULT_VALUES]);
  });

  it("student_devices.platform (0003)", () => {
    expect(checkValues("0003_people.sql", "platform")).toEqual([...DEVICE_PLATFORM_VALUES]);
  });

  it("scan_sessions.token_type (0006)", () => {
    expect(checkValues("0006_loyalty_redemptions.sql", "token_type")).toEqual([...SCAN_TOKEN_TYPE_VALUES]);
  });

  it("privacy_complaints.status (0009)", () => {
    const sql = readMigration("0009_messaging_audit.sql");
    const at = sql.indexOf("create table public.privacy_complaints");
    const block = sql.slice(at, sql.indexOf(");", sql.indexOf("status", at)) + 2);
    const inList = /status[\s\S]*?in\s*\(([^)]*)\)/.exec(block)?.[1] ?? "";
    expect(quotedLiterals(inList)).toEqual([...PRIVACY_COMPLAINT_STATUS_VALUES]);
  });
});
