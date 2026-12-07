import { describe, expect, it } from "vitest";
import {
  STUCO_CLAIM_ROLE_VALUES,
  claimHasRole,
  parseStucoClaim,
  stucoClaimFromJwtPayload,
} from "../../src/domain/claims.ts";
import { readMigration } from "./sql.ts";

const DEVICE = "6f1c2c3e-8a4b-4c2d-9e1f-0a1b2c3d4e5f";
const BUSINESS = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";
const BRANCH = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const PARTNER = "0f1e2d3c-4b5a-4968-8776-655443322110";

/** The body of private.custom_access_token_hook in 0011. */
function hookSql(): string {
  const sql = readMigration("0011_helpers.sql");
  const start = sql.indexOf("create or replace function private.custom_access_token_hook");
  const end = sql.indexOf("end $$;", start);
  expect(start).toBeGreaterThan(-1);
  return sql.slice(start, end);
}

describe("StucoClaim mirrors private.custom_access_token_hook (0011_helpers.sql)", () => {
  it("knows exactly the roles the hook appends", () => {
    const roles = [...hookSql().matchAll(/array_append\(v_roles,\s*'(\w+)'\)/g)].map((m) => m[1]);
    expect(roles).toEqual([...STUCO_CLAIM_ROLE_VALUES]);
  });

  it("has the same top-level and staff keys as the hook's jsonb_build_object calls", () => {
    const sql = hookSql();
    for (const key of [
      "roles",
      "admin_role",
      "staff",
      "partner_ids",
      "device_id",
      "business_id",
      "branch_id",
    ]) {
      expect(sql).toContain(`'${key}'`);
    }
  });
});

describe("parseStucoClaim", () => {
  it("parses a full claim as the hook emits it", () => {
    expect(
      parseStucoClaim({
        roles: ["student", "business_user", "staff_device"],
        admin_role: "support",
        staff: { device_id: DEVICE, business_id: BUSINESS, branch_id: BRANCH },
        partner_ids: [PARTNER],
      }),
    ).toEqual({
      roles: ["student", "business_user", "staff_device"],
      admin_role: "support",
      staff: { device_id: DEVICE, business_id: BUSINESS, branch_id: BRANCH },
      partner_ids: [PARTNER],
    });
  });

  it("parses an empty claim (no roles yet, e.g. before profile-bootstrap)", () => {
    expect(parseStucoClaim({ roles: [], admin_role: null, staff: null, partner_ids: [] })).toEqual({
      roles: [],
      admin_role: null,
      staff: null,
      partner_ids: [],
    });
  });

  it("defaults missing keys", () => {
    expect(parseStucoClaim({})).toEqual({ roles: [], admin_role: null, staff: null, partner_ids: [] });
  });

  it("drops unknown or duplicate roles and unknown admin roles (UX only, Part 1 §1.4)", () => {
    const claim = parseStucoClaim({ roles: ["student", "wizard", "student", 7], admin_role: "owner" });
    expect(claim?.roles).toEqual(["student"]);
    expect(claim?.admin_role).toBeNull();
  });

  it("rejects structurally wrong claims", () => {
    expect(parseStucoClaim(null)).toBeNull();
    expect(parseStucoClaim("student")).toBeNull();
    expect(parseStucoClaim({ roles: "student" })).toBeNull();
    expect(
      parseStucoClaim({ staff: { device_id: "nope", business_id: BUSINESS, branch_id: BRANCH } }),
    ).toBeNull();
    expect(parseStucoClaim({ partner_ids: ["not-a-uuid"] })).toBeNull();
  });

  it("strips unknown keys", () => {
    expect(parseStucoClaim({ roles: ["student"], is_admin: true })).not.toHaveProperty("is_admin");
  });
});

describe("stucoClaimFromJwtPayload and claimHasRole", () => {
  it("reads the stuco claim from a decoded JWT payload", () => {
    const claim = stucoClaimFromJwtPayload({ sub: DEVICE, aal: "aal1", stuco: { roles: ["staff_device"] } });
    expect(claimHasRole(claim, "staff_device")).toBe(true);
    expect(claimHasRole(claim, "student")).toBe(false);
  });

  it("returns null without a stuco claim", () => {
    expect(stucoClaimFromJwtPayload({ sub: DEVICE })).toBeNull();
    expect(stucoClaimFromJwtPayload(null)).toBeNull();
    expect(stucoClaimFromJwtPayload("token")).toBeNull();
    expect(claimHasRole(null, "student")).toBe(false);
  });
});
