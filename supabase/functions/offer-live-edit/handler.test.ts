// Tests for `offer-live-edit` (API Part 2 §9.13). SQL, Realtime and revalidate-web are stubbed.

import { assert, assertEquals } from "@std/assert";
import { createTestHarness, jsonResponse, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const OFFER = "77777777-7777-4777-8777-777777777777";
const BRANCH = "66666666-6666-4666-8666-666666666666";
const SECRET = "test-revalidate-secret-0123456789abcdef";
const NEXT = "https://staging.stuco.app/api/revalidate";
const STOCK = { left: 40, sold_out: false, branches: [{ branch_id: BRANCH, left: null, sold_out: false }] };

function sql(overrides: Record<string, unknown> = {}) {
  return {
    status: "live",
    applied: ["total_quantity"],
    pending_review: [],
    version: 4,
    business_id: BIZ,
    branch_ids: [BRANCH],
    status_changed: false,
    stock: STOCK,
    ...overrides,
  };
}

function setup(t: TestHarness, result: Record<string, unknown> = sql()) {
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.onRpc("submit_live_edit", result);
  t.db.onRpc("svc_revalidate_tags", [`offer:${OFFER}`, `branch:${BRANCH}`, "business:bath-beans"]);
  t.net.on("POST", NEXT, () => jsonResponse(200, { revalidated: true }));
  return owner;
}

const harness = () => createTestHarness({ env: { REVALIDATE_SECRET: SECRET } });

Deno.test(
  "offer-live-edit: instant edit → 200, user client, public stock broadcast, revalidation",
  async () => {
    using t = harness();
    const owner = setup(t);
    const res = await t.invoke(options, handler, {
      body: { offer_id: OFFER, expected_version: 3, changes: { total_quantity: 50 } },
      user: owner,
    });
    assertEquals(res.status, 200);
    assertEquals(res.data, { status: "live", applied: ["total_quantity"], pending_review: [], version: 4 });
    const call = t.db.rpcCalls("submit_live_edit")[0];
    assertEquals(call?.role, "user");
    assertEquals(call?.userId, owner.id);
    assertEquals(call?.args, { p_offer: OFFER, p_changes: { total_quantity: 50 }, p_expected_version: 3 });
    assertEquals(t.db.broadcasts, [
      { topic: `stock:offer:${OFFER}`, event: "stock", payload: STOCK, private: true },
    ]);
    assertEquals(t.db.rpcCalls("svc_revalidate_tags")[0]?.args, { p_entity: "offer", p_id: OFFER });
    const posted = t.net.callsTo(NEXT);
    assertEquals(posted.length, 1);
    assertEquals(JSON.parse(posted[0]!.bodyText), {
      tags: [`offer:${OFFER}`, `branch:${BRANCH}`, "business:bath-beans"],
    });
    assertEquals(res.logLine?.["entity_id"], OFFER);
  },
);

Deno.test("offer-live-edit: review edit → admin queue broadcast only, no revalidation", async () => {
  using t = harness();
  const owner = setup(t, sql({ applied: [], pending_review: ["title"], stock: null }));
  const res = await t.invoke(options, handler, {
    body: { offer_id: OFFER, expected_version: 3, changes: { title: "Two for one flat whites" } },
    user: owner,
  });
  assertEquals(res.status, 200);
  assertEquals(t.db.broadcasts, [
    { topic: "admin:queue", event: "queue_changed", payload: { entity: "offer", id: OFFER }, private: true },
  ]);
  assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 0);
  t.logs.assertNotContains("Two for one flat whites");
});

Deno.test(
  "offer-live-edit: end_now → biz broadcast and revalidation; an ended offer answers without them",
  async () => {
    using t = harness();
    const owner = setup(t, sql({ status: "ended", applied: ["end_now"], status_changed: true, stock: null }));
    const res = await t.invoke(options, handler, {
      body: { offer_id: OFFER, expected_version: 3, changes: { end_now: true } },
      user: owner,
    });
    assertEquals(res.status, 200);
    assertEquals((res.data as { status: string }).status, "ended");
    assertEquals(t.db.broadcasts, [
      {
        topic: `biz:${BIZ}`,
        event: "offer_status_changed",
        payload: { entity: "offer", id: OFFER, status: "ended" },
        private: true,
      },
    ]);
    assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 1);
    // SQL target-state replay (already ended): nothing applied, nothing announced.
    t.db.onRpc("submit_live_edit", sql({ status: "ended", applied: [], status_changed: false, stock: null }));
    const again = await t.invoke(options, handler, {
      body: { offer_id: OFFER, expected_version: 4, changes: { end_now: true } },
      user: owner,
    });
    assertEquals(again.status, 200);
    assertEquals(t.db.broadcastRequests.length, 1);
    assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 1);
  },
);

Deno.test("offer-live-edit: version_conflict → 409 with current_version", async () => {
  using t = harness();
  const owner = setup(t);
  t.db.onRpc("submit_live_edit", () => {
    throw sqlError("version_conflict", { current_version: 7 });
  });
  const res = await t.invoke(options, handler, {
    body: { offer_id: OFFER, expected_version: 3, changes: { daily_limit: 10 } },
    user: owner,
  });
  assertEquals([res.status, res.error?.code], [409, "version_conflict"]);
  assertEquals(res.error?.details?.["current_version"], 7);
  assertEquals(t.db.broadcasts, []);
});

Deno.test("offer-live-edit: other SQL refusals pass through with their catalogue status", async () => {
  for (const [code, status] of [
    ["not_found", 404],
    ["not_allowed", 403],
    ["not_live", 422],
    ["field_not_editable", 422],
    ["ends_in_past", 422],
    ["ends_before_start", 422],
    ["below_redeemed", 422],
    ["not_at_branch", 422],
    ["no_changes", 422],
    ["validation_failed", 422],
  ] as const) {
    using t = harness();
    const owner = setup(t);
    t.db.onRpc("submit_live_edit", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, {
      body: { offer_id: OFFER, expected_version: 3, changes: { cooldown_minutes: 30 } },
      user: owner,
    });
    assertEquals([res.status, res.error?.code], [status, code]);
  }
});

Deno.test("offer-live-edit: staff device → 403 with no RPC; no session → 401", async () => {
  using t = harness();
  setup(t);
  const device = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  const res = await t.invoke(options, handler, {
    body: { offer_id: OFFER, expected_version: 3, changes: { end_now: true } },
    user: device,
  });
  assertEquals([res.status, res.error?.code], [403, "forbidden"]);
  const anon = await t.invoke(options, handler, {
    body: { offer_id: OFFER, expected_version: 3, changes: { end_now: true } },
  });
  assertEquals(anon.status, 401);
  assertEquals(t.db.rpcCalls("submit_live_edit").length, 0);
});

Deno.test(
  "offer-live-edit: empty changes, bad values and oversized bodies are refused before SQL",
  async () => {
    using t = harness();
    const owner = setup(t);
    for (const changes of [
      {},
      { cooldown_minutes: 2 },
      { valid_slots: [{ days: [], from: "08:00", to: "10:00" }] },
      { image_url: "javascript:x" },
      { redemption_mode: "teleport" },
    ]) {
      const res = await t.invoke(options, handler, {
        body: { offer_id: OFFER, expected_version: 3, changes },
        user: owner,
      });
      assertEquals([res.status, res.error?.code], [422, "validation_failed"], JSON.stringify(changes));
    }
    const big = await t.invoke(options, handler, {
      body: { offer_id: OFFER, expected_version: 3, changes: { terms: "x".repeat(70 * 1024) } },
      user: owner,
    });
    assertEquals(big.status, 413);
    assertEquals(t.db.rpcCalls("submit_live_edit").length, 0);
  },
);

Deno.test("offer-live-edit: same-key replay → no second RPC and no second broadcast", async () => {
  using t = harness();
  const owner = setup(t);
  const key = crypto.randomUUID();
  const body = { offer_id: OFFER, expected_version: 3, changes: { total_quantity: 50 } };
  const first = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  const second = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  assertEquals(second.data, first.data);
  assertEquals(second.meta?.replayed, true);
  assertEquals(t.db.rpcCalls("submit_live_edit").length, 1);
  assertEquals(t.db.broadcastRequests.length, 1);
  assertEquals(t.net.callsTo(NEXT).length, 1);
});

Deno.test("offer-live-edit: Realtime and revalidate-web failing never fail the edit", async () => {
  using t = createTestHarness({ env: { REVALIDATE_SECRET: SECRET } });
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.onRpc("submit_live_edit", sql());
  t.db.onRpc("svc_revalidate_tags", () => {
    throw sqlError("internal_error");
  });
  t.db.setBroadcastFailure(500);
  const res = await t.invoke(options, handler, {
    body: { offer_id: OFFER, expected_version: 3, changes: { total_quantity: 50 } },
    user: owner,
  });
  assertEquals(res.status, 200);
  assertEquals(res.logLine?.["outcome"], "ok");
  assert(t.net.callsTo(NEXT).length === 0);
});
