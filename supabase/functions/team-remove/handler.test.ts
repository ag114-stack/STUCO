// Tests for `team-remove` (API Appendix A3). SQL and Realtime are served by the harness fake.

import { assert, assertEquals } from "@std/assert";
import { rateLimitKey } from "@stuco/core/constants/rate-limits.ts";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const MEMBER = "44444444-4444-4444-8444-444444444444";
const MANAGER_USER = "55555555-5555-4555-8555-555555555555";
const OWNER_MEMBER = "66666666-6666-4666-8666-666666666666";
const ACCEPTED = "2026-12-01T00:00:00Z";
const REASON = "Left the café in October, private note";

function setup(t: TestHarness) {
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.setTable("team_members", [
    {
      id: MEMBER,
      business_id: BIZ,
      user_id: MANAGER_USER,
      role: "manager",
      removed_at: null,
      accepted_at: ACCEPTED,
    },
    {
      id: OWNER_MEMBER,
      business_id: BIZ,
      user_id: owner.id,
      role: "owner",
      removed_at: null,
      accepted_at: ACCEPTED,
    },
  ]);
  t.db.onRpc("svc_remove_team_member", {
    removed: true,
    content_kept: 3,
    replayed: false,
    business_id: BIZ,
    user_id: MANAGER_USER,
    role: "manager",
  });
  return owner;
}

Deno.test("team-remove: owner removes a manager; RPC args, 200 body and one biz broadcast", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  const res = await t.invoke(options, handler, {
    body: { team_member_id: MEMBER, reason: REASON },
    user: owner,
  });
  assertEquals(res.status, 200);
  assertEquals(res.data, { removed: true, content_kept: 3 });
  const call = t.db.rpcCalls("svc_remove_team_member")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_actor: owner.id, p_team_member: MEMBER, p_reason: REASON });
  assertEquals(t.db.broadcasts, [
    {
      topic: `biz:${BIZ}`,
      event: "team_changed",
      payload: { team_member_id: MEMBER, removed: true },
      private: true,
    },
  ]);
  assertEquals(res.logLine?.["entity_id"], BIZ);
  // The reason never reaches a log line.
  t.logs.assertNotContains(REASON);
});

Deno.test("team-remove: unknown member → 404 before the rate limit and the RPC", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  t.db.setTable("team_members", []);
  const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user: owner });
  assertEquals(res.status, 404);
  assertEquals(res.error?.code, "not_found");
  assertEquals(t.db.rpcCalls("svc_remove_team_member").length, 0);
  assertEquals(t.db.rateLimitHits.size, 0);
});

Deno.test(
  "team-remove: a manager (own member id), a removed owner or a stranger → 403 before the rate limit",
  async () => {
    using t = createTestHarness();
    const owner = setup(t);
    const manager = t.db.addUser({ id: MANAGER_USER, claim: { roles: ["business_user"] } });
    const removedOwner = t.db.addUser({ claim: { roles: ["business_user"] } });
    const stranger = t.db.addUser();
    t.db.setTable("team_members", [
      ...t.db.table("team_members"),
      {
        id: "77777777-7777-4777-8777-777777777777",
        business_id: BIZ,
        user_id: removedOwner.id,
        role: "owner",
        removed_at: ACCEPTED,
        accepted_at: ACCEPTED,
      },
    ]);
    // Fresh keys each time: 35 refusals (over the 30/h quota) must cost the owners nothing.
    for (const user of [manager, removedOwner, stranger]) {
      for (let i = 0; i < 35; i += 1) {
        const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user });
        assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
      }
    }
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("team-remove", BIZ)), undefined);
    assertEquals(t.db.rpcCalls("svc_remove_team_member").length, 0);
    const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user: owner });
    assertEquals(res.status, 200);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("team-remove", BIZ)), 1);
  },
);

Deno.test(
  "team-remove: SQL refusals pass through (last_owner 422, not_allowed 403, not_found 404)",
  async () => {
    for (const [code, status] of [
      ["last_owner", 422],
      ["not_allowed", 403],
      ["not_found", 404],
      ["validation_failed", 422],
    ] as const) {
      using t = createTestHarness();
      const owner = setup(t);
      t.db.onRpc("svc_remove_team_member", () => {
        throw sqlError(code);
      });
      const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user: owner });
      assertEquals(res.status, status, code);
      assertEquals(res.error?.code, code);
      assertEquals(t.db.broadcasts, []);
    }
  },
);

Deno.test("team-remove: anonymous (staff device) → 403 forbidden; no session → 401", async () => {
  using t = createTestHarness();
  setup(t);
  const device = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user: device });
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "forbidden");
  const anon = await t.invoke(options, handler, { body: { team_member_id: MEMBER } });
  assertEquals(anon.status, 401);
  assertEquals(t.db.rpcCalls("svc_remove_team_member").length, 0);
});

Deno.test("team-remove: validation 422, missing key 400, oversized body 413", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  const bad = await t.invoke(options, handler, { body: { team_member_id: "nope" }, user: owner });
  assertEquals(bad.status, 422);
  assertEquals(bad.error?.code, "validation_failed");
  const long = await t.invoke(options, handler, {
    body: { team_member_id: MEMBER, reason: "x".repeat(201) },
    user: owner,
  });
  assertEquals(long.status, 422);
  const noKey = await t.invoke(options, handler, {
    body: { team_member_id: MEMBER },
    user: owner,
    idempotencyKey: null,
  });
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");
  const big = await t.invoke(options, handler, {
    body: { team_member_id: MEMBER, pad: "x".repeat(70 * 1024) },
    user: owner,
  });
  assertEquals(big.status, 413);
  assertEquals(t.db.rpcCalls("svc_remove_team_member").length, 0);
});

Deno.test(
  "team-remove: same-key replay → stored 200 with meta.replayed, one RPC, one broadcast",
  async () => {
    using t = createTestHarness();
    const owner = setup(t);
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, {
      body: { team_member_id: MEMBER },
      user: owner,
      idempotencyKey: key,
    });
    const second = await t.invoke(options, handler, {
      body: { team_member_id: MEMBER },
      user: owner,
      idempotencyKey: key,
    });
    assertEquals(first.status, 200);
    assertEquals(second.status, 200);
    assertEquals(second.data, first.data);
    assertEquals(second.meta?.replayed, true);
    assertEquals(t.db.rpcCalls("svc_remove_team_member").length, 1);
    assertEquals(t.db.broadcasts.length, 1);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("team-remove", BIZ)), 1);
  },
);

Deno.test("team-remove: an SQL replay (already removed) sends no broadcast", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  t.db.onRpc("svc_remove_team_member", {
    removed: true,
    content_kept: 0,
    replayed: true,
    business_id: BIZ,
    user_id: MANAGER_USER,
    role: "manager",
  });
  const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user: owner });
  assertEquals(res.status, 200);
  assertEquals(res.data, { removed: true, content_kept: 0 });
  assertEquals(t.db.broadcastRequests, []);
});

Deno.test("team-remove: the 31st call in an hour for one business → 429", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  t.db.rateLimitHits.set(rateLimitKey("team-remove", BIZ), 30);
  const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user: owner });
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(Number(res.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("svc_remove_team_member").length, 0);
});

Deno.test("team-remove: Realtime failing never fails the removal", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  t.db.setBroadcastFailure(503);
  const res = await t.invoke(options, handler, { body: { team_member_id: MEMBER }, user: owner });
  assertEquals(res.status, 200);
  assertEquals(res.logLine?.["outcome"], "ok");
});
