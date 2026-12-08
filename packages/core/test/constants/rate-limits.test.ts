import { describe, expect, it } from "vitest";

import { RATE_LIMITS, type RateLimitRule, rateLimitKey } from "../../src/constants/index.ts";
import { readRepoFile } from "./sources.ts";

const rules = Object.entries(RATE_LIMITS) as [keyof typeof RATE_LIMITS, RateLimitRule][];

/** Spec documents a `source` may cite, by the label used in the source string. */
const SPEC_FILES: Record<string, string> = {
  "API Part 1": "docs/api/edge-functions-part-1.md",
  "API Part 2": "docs/api/edge-functions-part-2.md",
  "API Part 3": "docs/api/edge-functions-part-3.md",
  "API Appendix": "docs/api/appendix-a.md",
};

describe("rate limits (API Part 1 §1.10 and per-endpoint rows)", () => {
  it("has positive integer limits and windows, each with a spec source", () => {
    for (const [id, rule] of rules) {
      expect(Number.isInteger(rule.max) && rule.max > 0, id).toBe(true);
      expect(Number.isInteger(rule.windowS) && rule.windowS > 0, id).toBe(true);
      expect(rule.source, id).toMatch(/^API (Part [123]|Appendix A\d+) /);
    }
  });

  it("names only functions that appear in the §1.10 table, when §1.10 is cited", () => {
    const md = readRepoFile("docs/api/edge-functions-part-1.md");
    const table = md.slice(md.indexOf("### 1.10 Rate limits"), md.indexOf("### 1.11"));
    for (const [id, rule] of rules.filter(([, r]) => r.source.includes("§1.10"))) {
      if (rule.fn === "admin-*") expect(table, id).toContain("Admin functions");
      else expect(table, id).toContain(rule.fn === "scan" ? "`scan`" : `\`${rule.fn}\``);
    }
  });

  it("cites a spec that documents the function and gives it a rate limit", () => {
    for (const [id, rule] of rules.filter(([, r]) => !r.source.includes("§1.10"))) {
      const label = Object.keys(SPEC_FILES).find((l) => rule.source.startsWith(l));
      expect(label, id).toBeDefined();
      const md = readRepoFile(SPEC_FILES[label as string] as string);
      const at = md.indexOf(`### \`${rule.fn}\``);
      expect(at, `${id}: heading for ${rule.fn}`).toBeGreaterThan(-1);
      const section = md.slice(at, md.indexOf("\n### ", at + 4));
      expect(section, id).toMatch(/Rate limit/);
      if (rule.provisional === true) expect(section, id).toContain("To set");
    }
  });

  it("gives rules that share a function and basis their own key prefix", () => {
    const seen = new Map<string, string>();
    for (const [id, rule] of rules) {
      const key = `${rule.keyPrefix ?? rule.fn}:${rule.basis}`;
      expect(seen.get(key), `${id} shares a counter with ${seen.get(key)}`).toBeUndefined();
      seen.set(key, id);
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
    expect(RATE_LIMITS["scan.backup"]).toMatchObject({ max: 5, windowS: 60, basis: "scanner" });
    expect(RATE_LIMITS["scan.backup.student"]).toMatchObject({ max: 10, windowS: 60, basis: "user" });
    expect(RATE_LIMITS["scan-action"].basis).toBe("scanner");
    expect(RATE_LIMITS.undo.basis).toBe("scanner");
    expect(RATE_LIMITS["account-delete-cancel"]).toMatchObject({ max: 5, windowS: 3600 });
    expect(RATE_LIMITS["invite-send"]).toMatchObject({ max: 20, windowS: 3600, basis: "business" });
    expect(RATE_LIMITS["business-signup.check.ip"]).toMatchObject({ max: 30, windowS: 3600, basis: "ip" });
    expect(RATE_LIMITS["device-link-create.refresh"]).toMatchObject({ max: 13, windowS: 600 });
  });

  it("builds limiter keys like the documented redeem example", () => {
    expect(rateLimitKey("redeem-swipe", "u1")).toBe("redeem:user:u1");
    expect(rateLimitKey("scan", "d1")).toBe("scan:scanner:d1");
    expect(rateLimitKey("scan.backup", "d1")).toBe("scan-backup:scanner:d1");
    expect(rateLimitKey("scan.backup.student", "u1")).toBe("scan-backup-student:user:u1");
    expect(rateLimitKey("business-signup.check.user", "u1")).toBe("business-signup-check:user:u1");
    expect(rateLimitKey("device-link-create.refresh", "h1")).toBe("device-link-create-refresh:opening:h1");
  });
});
