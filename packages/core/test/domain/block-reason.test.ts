import { describe, expect, it } from "vitest";
import {
  BLOCK_REASON_VALUES,
  FEED_BLOCK_REASON_VALUES,
  isBlockReason,
  isFeedBlockReason,
} from "../../src/domain/block-reason.ts";
import { allMigrations, readMigration } from "./sql.ts";

/** Body of the LAST definition of private.offer_block_reason across all migrations. */
function latestOfferBlockReasonSql(): string {
  let body = "";
  for (const [, sql] of allMigrations()) {
    const start = sql.lastIndexOf("create or replace function private.offer_block_reason(");
    if (start === -1) continue;
    body = sql.slice(start, sql.indexOf("end $$;", start));
  }
  return body;
}

describe("BlockReason mirrors private.offer_block_reason", () => {
  it("lists exactly the codes the function returns, in order", () => {
    const body = latestOfferBlockReasonSql();
    expect(body).not.toBe("");
    const codes = [...new Set([...body.matchAll(/return\s+'(\w+)'/g)].map((m) => m[1]))];
    expect(codes).toEqual([...BLOCK_REASON_VALUES]);
  });

  it("feed adds sign_in_required for guests (0014 you_are_here)", () => {
    expect(readMigration("0014_rpc_discovery_workflow.sql")).toContain("then 'sign_in_required'");
    expect(FEED_BLOCK_REASON_VALUES).toEqual([...BLOCK_REASON_VALUES, "sign_in_required"]);
  });

  it("guards", () => {
    expect(isBlockReason("cooldown")).toBe(true);
    expect(isBlockReason("sign_in_required")).toBe(false);
    expect(isBlockReason(undefined)).toBe(false);
    expect(isFeedBlockReason("sign_in_required")).toBe(true);
    expect(isFeedBlockReason("nope")).toBe(false);
    expect(isFeedBlockReason(3)).toBe(false);
  });
});
