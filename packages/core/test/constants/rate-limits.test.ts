import { describe, expect, it } from "vitest";

import { RATE_LIMITS, type RateLimitRule, rateLimitKey } from "../../src/constants/index.ts";
import { readRepoFile } from "./sources.ts";

const rules = Object.entries(RATE_LIMITS) as [keyof typeof RATE_LIMITS, RateLimitRule][];

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Lines of the API Part 1 §1.10 rate-limit table. */
function partOneTableLines(): string[] {
  const md = readRepoFile("docs/api/edge-functions-part-1.md");
  return md
    .slice(md.indexOf("### 1.10 Rate limits"), md.indexOf("### 1.11"))
    .split("\n")
    .filter((line) => line.startsWith("| "));
}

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
      const heading = new RegExp(`^#{3,4} (?:\\d+(?:\\.\\d+)*[a-z]? )?\`${escapeRegExp(rule.fn)}\``, "m");
      const match = heading.exec(md);
      expect(match, `${id}: heading for ${rule.fn}`).not.toBeNull();
      const start = match?.index ?? 0;
      const rest = md.slice(start + 4);
      const end = rest.search(/^#{2,3} /m);
      const section = end === -1 ? rest : rest.slice(0, end);
      expect(section, id).toMatch(/Rate limit/);
      if (rule.provisional === true) expect(section, id).toContain("To set");
      else expect(section, id).not.toMatch(/⚠️\s*To set/);
    }
  });

  it("marks provisional §1.10 rules with To set in the §1.10 table", () => {
    const lines = partOneTableLines();
    for (const [id, rule] of rules.filter(([, r]) => r.provisional === true && r.source.includes("§1.10"))) {
      const rows = lines.filter((line) => line.includes(`\`${rule.fn}\``));
      expect(
        rows.some((line) => line.includes("To set")),
        `${id}: no §1.10 row for ${rule.fn} says To set`,
      ).toBe(true);
    }
  });

  it("names the open question on every provisional rule", () => {
    for (const [id, rule] of rules.filter(([, r]) => r.provisional === true)) {
      expect(rule.note ?? "", id).toMatch(/OQ-[A-Z]+-[\w-]+/);
    }
  });

  it("sends screen copy over the privacy-complaint limits (never silently blocked, D76)", () => {
    for (const id of ["privacy-complaint-submit.user", "privacy-complaint-submit.ip"] as const) {
      const rule: RateLimitRule = RATE_LIMITS[id];
      expect(rule.overLimitMessage, id).toContain("privacy@stuco.app");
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
    expect(RATE_LIMITS["appeal-submit"]).toMatchObject({ max: 3, windowS: 86400 });
    for (const id of [
      "appeal-submit",
      "privacy-complaint-submit.user",
      "privacy-complaint-submit.ip",
      "business-signup.check.ip",
      "business-signup.check.user",
      "device-link-create.refresh",
    ] as const) {
      const rule: RateLimitRule = RATE_LIMITS[id];
      expect(rule.provisional, id).toBeUndefined();
    }
    expect(RATE_LIMITS["stamp-correct"]).toMatchObject({ max: 30, windowS: 3600, basis: "user" });
    expect(RATE_LIMITS["team-remove"]).toMatchObject({ max: 30, windowS: 3600, basis: "business" });
    expect(RATE_LIMITS["branch-set-status"]).toMatchObject({ max: 20, windowS: 3600, basis: "business" });
    expect(RATE_LIMITS["student-device-revoke"]).toMatchObject({ max: 20, windowS: 3600, basis: "user" });
    expect(RATE_LIMITS["admin-business-import"]).toMatchObject({
      max: 5,
      windowS: 86400,
      basis: "admin_user",
    });
    expect(RATE_LIMITS["data-export"]).toMatchObject({ max: 1, windowS: 86400, enforcedIn: "sql" });
    expect(RATE_LIMITS.duplicate_offer).toMatchObject({
      max: 30,
      windowS: 3600,
      enforcedIn: "sql",
    });
    expect(RATE_LIMITS["waitlist-join.user"]).toMatchObject({ max: 20, windowS: 3600 });
    expect(RATE_LIMITS["waitlist-join.ip"]).toMatchObject({ max: 30, windowS: 3600 });
    expect(RATE_LIMITS["waitlist-join.installation"]).toMatchObject({
      max: 10,
      windowS: 3600,
      basis: "installation_hash",
    });
    expect(RATE_LIMITS["referral-attach"]).toMatchObject({ max: 5, windowS: 3600 });
    expect(RATE_LIMITS["places-proxy.ip"]).toMatchObject({
      max: 120,
      windowS: 3600,
      basis: "ip",
    });
  });

  it("has no provisional rule left: the Stage G numbers are confirmed (D82, OQ-GAP-94)", () => {
    for (const [id, rule] of rules) expect((rule as RateLimitRule).provisional, id).toBeUndefined();
    for (const id of [
      "waitlist-join.user",
      "waitlist-join.ip",
      "waitlist-join.installation",
      "referral-attach",
      "places-proxy.ip",
      "duplicate_offer",
    ] as const) {
      expect(RATE_LIMITS[id].note ?? "", id).toContain("Confirmed (D82");
    }
  });

  it("builds limiter keys like the documented redeem example", () => {
    expect(rateLimitKey("redeem-swipe", "u1")).toBe("redeem:user:u1");
    expect(rateLimitKey("scan", "d1")).toBe("scan:scanner:d1");
    expect(rateLimitKey("scan.backup", "d1")).toBe("scan-backup:scanner:d1");
    expect(rateLimitKey("scan.backup.student", "u1")).toBe("scan-backup-student:user:u1");
    expect(rateLimitKey("business-signup.check.user", "u1")).toBe("business-signup-check:user:u1");
    expect(rateLimitKey("device-link-create.refresh", "h1")).toBe("device-link-create-refresh:opening:h1");
    expect(rateLimitKey("waitlist-join.installation", "h1")).toBe("waitlist-join:installation_hash:h1");
    expect(rateLimitKey("admin-business-import", "a1")).toBe("admin-business-import:admin_user:a1");
  });
});
