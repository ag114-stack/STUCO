import { describe, expect, it } from "vitest";

import { RATE_LIMITS, type RateLimitRule, rateLimitKey } from "../../src/constants/index.ts";
import { readRepoFile } from "./sources.ts";

const rules = Object.entries(RATE_LIMITS) as [keyof typeof RATE_LIMITS, RateLimitRule][];

describe("rate limits (API Part 1 §1.10)", () => {
  it("has positive integer limits and windows, each with a source", () => {
    for (const [id, rule] of rules) {
      expect(Number.isInteger(rule.max) && rule.max > 0, id).toBe(true);
      expect(Number.isInteger(rule.windowS) && rule.windowS > 0, id).toBe(true);
      expect(rule.source, id).toMatch(/§1\.10/);
    }
  });

  it("names only functions that appear in the §1.10 table", () => {
    const md = readRepoFile("docs/api/edge-functions-part-1.md");
    const table = md.slice(md.indexOf("### 1.10 Rate limits"), md.indexOf("### 1.11"));
    for (const [id, rule] of rules) {
      if (rule.fn === "admin-*") expect(table, id).toContain("Admin functions");
      else expect(table, id).toContain(rule.fn === "scan" ? "`scan`" : `\`${rule.fn}\``);
    }
  });

  it("spot-checks values", () => {
    expect(RATE_LIMITS["redeem-swipe"]).toMatchObject({ max: 10, windowS: 60, basis: "user" });
    expect(RATE_LIMITS["verify-uni-start.ip"]).toMatchObject({ max: 20, windowS: 3600 });
    expect(RATE_LIMITS["profile-bootstrap"]).toMatchObject({
      max: 2,
      windowS: 30 * 86400,
      enforcedIn: "sql",
    });
    expect(RATE_LIMITS["partner-apply"]).toMatchObject({ max: 3, windowS: 86400, basis: "ip" });
    expect(RATE_LIMITS.admin).toMatchObject({ max: 120, windowS: 60 });
  });

  it("builds limiter keys like the documented redeem example", () => {
    expect(rateLimitKey("redeem-swipe", "u1")).toBe("redeem:user:u1");
    expect(rateLimitKey("scan.backup", "d1")).toBe("scan:staff_device:d1");
  });
});
