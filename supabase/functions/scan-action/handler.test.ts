// Unit tests for `scan-action` (API Part 2 §7.2, §8.1, §8.2). No database or network.

import { assert, assertEquals } from "@std/assert";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const SESSION = "e1e1e1e1-2f2f-4a3a-8b4b-5c5c5c5c5c5c";
const OFFER = "7d1c6a64-3a59-4f0e-9a43-3c1b8a3f2e10";
const TEMPLATE = "9a8b7c6d-5e4f-4a3b-9c1d-0e1f2a3b4c5d";
const CARD = "1c1c1c1c-2d2d-4e3e-8f4f-5a5a5a5a5a5a";
const NEXT_CARD = "2d2d2d2d-3e3e-4f4f-8a5a-6b6b6b6b6b6b";
const REDEMPTION = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const REDEEMED_AT = "2027-09-20T11:02:07.401+00:00";
const BRANCH = "3f5b2a10-8c4d-4e6f-9a1b-2c3d4e5f6a7b";

function redemption(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    redemption_id: REDEMPTION,
    one_time_code: "0427",
    server_time: "2027-09-20T11:02:07.412345+00:00",
    redeemed_at: REDEEMED_AT,
    method: "offer_scan",
    geo_result: "confirmed",
    offer_id: OFFER,
    offer_title: "Two for one coffee",
    business_name: "Café Test",
    branch_name: "Branch A",
    first_name: "Samira",
    tier: "verified_student",
    left_shared: null,
    left_branch: 4,
    replayed: false,
    ...overrides,
  };
}

/** The redemption row (with embeds) a replay reads back; matches redemption() above. */
function redemptionRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: REDEMPTION,
    one_time_code: "0427",
    created_at: REDEEMED_AT,
    method: "offer_scan",
    geo_result: "confirmed",
    offer_id: OFFER,
    branch_id: BRANCH,
    offer: {
      title: "Two for one coffee",
      quantity_mode: "per_branch",
      total_quantity: null,
      redeemed_count: 6,
    },
    business: { display_name: "Café Test" },
    branch: { name: "Branch A" },
    student: { first_name: "Samira", tier: "verified_student" },
    ...overrides,
  };
}

function setUp(t: TestHarness, undoMinutes = 2): { scanner: TestUser } {
  const scanner = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  t.db.setTable("offers", [{ id: OFFER, business: { undo_window_minutes: undoMinutes } }]);
  t.db.setTable("punch_card_templates", [{ id: TEMPLATE, business: { undo_window_minutes: undoMinutes } }]);
  t.db.setTable("redemptions", [redemptionRow()]);
  t.db.setTable("offer_branches", [{ offer_id: OFFER, branch_id: BRANCH, quantity: 10, redeemed_count: 6 }]);
  t.db.onRpc("svc_scan_redeem", () => redemption());
  t.db.onRpc("svc_scan_stamp", (args) => ({
    replayed: false,
    action_id: args["p_action_id"],
    cards: [
      { card_id: CARD, status: "reward_ready", stamps: 8, required: 8, reward: "Free coffee" },
      { card_id: NEXT_CARD, status: "active", stamps: 1, required: 8, reward: "Free coffee" },
    ],
  }));
  t.db.onRpc("svc_scan_reward", () => ({
    replayed: false,
    card_id: CARD,
    cards: [{ card_id: NEXT_CARD, status: "active", stamps: 1, required: 8, reward: "Free coffee" }],
  }));
  return { scanner };
}

function req(user: TestUser | null, action: Record<string, unknown>, key?: string | null) {
  return {
    body: { session_id: SESSION, action },
    ...(user === null ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: "business-ios/1.0.0",
  };
}

const redeem = { type: "redeem", offer_id: OFFER };
const stamp = { type: "stamp", template_id: TEMPLATE, count: 2 };
const reward = { type: "redeem_reward", card_id: CARD };

Deno.test("scan-action: redeem confirms through svc_scan_redeem with the undo window", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const res = await t.invoke(options, handler, req(scanner, redeem, key));
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    type: "redeem",
    redemption: redemption(),
    undo_until: new Date(Date.parse(REDEEMED_AT) + 120_000).toISOString(),
  });
  const call = t.db.rpcCalls("svc_scan_redeem")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_session: SESSION, p_scanner: scanner.id, p_offer: OFFER, p_idem: key });
  assertEquals(res.logLine?.["entity_id"], SESSION);
  assertEquals(t.db.rateLimitHits.get(`scan-action:scanner:${scanner.id}`), 1);
  assertEquals(t.db.unhandledRpcs, []);
  t.logs.assertNotContains("Samira", "0427", scanner.jwt);
});

Deno.test("scan-action: undo_until is null when the business has undo switched off", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t, 0);
  const res = await t.invoke(options, handler, req(scanner, redeem));
  assertEquals((res.data as Record<string, unknown>)["undo_until"], null);
  const stamped = await t.invoke(options, handler, req(scanner, stamp));
  assertEquals((stamped.data as Record<string, unknown>)["undo_until"], null);
});

Deno.test("scan-action: stamp uses the Idempotency-Key as action_id", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const before = Date.now();
  const res = await t.invoke(options, handler, req(scanner, stamp, key));
  assertEquals(res.status, 200);
  const data = res.data as Record<string, unknown>;
  assertEquals(data["type"], "stamp");
  assertEquals(data["action_id"], key);
  assertEquals(data["reward_ready"], true);
  assertEquals(data["cards"], [
    { card_id: CARD, status: "reward_ready", stamps: 8, required: 8 },
    { card_id: NEXT_CARD, status: "active", stamps: 1, required: 8 },
  ]);
  const undo = Date.parse(String(data["undo_until"]));
  assert(undo >= before + 120_000 && undo <= Date.now() + 120_000);
  assertEquals(t.db.rpcCalls("svc_scan_stamp")[0]?.args, {
    p_session: SESSION,
    p_scanner: scanner.id,
    p_template: TEMPLATE,
    p_count: 2,
    p_action_id: key,
  });
});

Deno.test("scan-action: stamp needs a UUID Idempotency-Key", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const res = await t.invoke(options, handler, req(scanner, stamp, "not-a-uuid-but-long-enough"));
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  assertEquals(t.db.rpcCalls("svc_scan_stamp").length, 0);
  // A non-UUID key is fine for a redemption (16–128 characters, §1.3).
  assertEquals(
    (await t.invoke(options, handler, req(scanner, redeem, "another-non-uuid-key-123"))).status,
    200,
  );
});

Deno.test("scan-action: an SQL-level stamp replay (no action_id) still answers with the key", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  t.db.onRpc("svc_scan_stamp", {
    replayed: true,
    cards: [{ card_id: CARD, status: "active", stamps: 3, required: 8, reward: "Free coffee" }],
  });
  const key = crypto.randomUUID();
  const res = await t.invoke(options, handler, req(scanner, stamp, key));
  const data = res.data as Record<string, unknown>;
  assertEquals(data["action_id"], key);
  assertEquals(data["reward_ready"], false);
});

Deno.test("scan-action: redeem_reward returns the next active card", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const res = await t.invoke(options, handler, req(scanner, reward));
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    type: "redeem_reward",
    card_id: CARD,
    new_card: { card_id: NEXT_CARD, stamps: 1 },
  });
  assertEquals(t.db.rpcCalls("svc_scan_reward")[0]?.args, {
    p_session: SESSION,
    p_scanner: scanner.id,
    p_card: CARD,
  });

  // A double tap (card already completed) replays with no new card.
  t.db.onRpc("svc_scan_reward", { replayed: true, card_id: CARD });
  const again = await t.invoke(options, handler, req(scanner, reward));
  assertEquals(again.data, { type: "redeem_reward", card_id: CARD, new_card: null });
});

Deno.test("scan-action: a frozen full card is honoured during its grace period (SQL decides)", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  // redeem_reward accepts frozen reward_ready cards until reward_grace_until (D31, BA-13).
  t.db.onRpc("svc_scan_reward", { replayed: false, card_id: CARD, cards: [] });
  const ok = await t.invoke(options, handler, req(scanner, reward));
  assertEquals(ok.status, 200);
  assertEquals(ok.data, { type: "redeem_reward", card_id: CARD, new_card: null });

  // After the grace period, or once the business has closed, SQL refuses.
  for (const code of ["no_reward", "business_inactive", "loyalty_off"]) {
    t.db.onRpc("svc_scan_reward", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, req(scanner, reward));
    assertEquals(res.error?.code, code);
  }
});

Deno.test("scan-action: double tap with the same key replays the stored result", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, req(scanner, stamp, key));
  const second = await t.invoke(options, handler, req(scanner, stamp, key));
  assertEquals(second.meta?.replayed, true);
  assertEquals(second.data, first.data);
  assertEquals(t.db.rpcCalls("svc_scan_stamp").length, 1);
  const conflict = await t.invoke(options, handler, req(scanner, { ...stamp, count: 3 }, key));
  assertEquals(conflict.status, 409);
  assertEquals(conflict.error?.code, "idempotency_conflict");
});

Deno.test("scan-action: session and permission refusals from SQL", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const cases: Array<[string, Record<string, unknown>, string, number]> = [
    ["svc_scan_redeem", redeem, "session_expired", 422],
    ["svc_scan_redeem", redeem, "session_exhausted", 422],
    ["svc_scan_redeem", redeem, "offer_mismatch", 422],
    ["svc_scan_redeem", redeem, "not_allowed", 403],
    ["svc_scan_redeem", redeem, "device_not_linked", 403],
    ["svc_scan_redeem", redeem, "sold_out", 422],
    ["svc_scan_redeem", redeem, "tier_locked", 422],
    ["svc_scan_redeem", redeem, "already_used", 422],
    ["svc_scan_stamp", stamp, "use_id_qr", 422],
    ["svc_scan_stamp", stamp, "loyalty_off", 422],
    ["svc_scan_stamp", stamp, "too_many_stamps", 422],
    ["svc_scan_stamp", stamp, "stamp_cooldown", 422],
    ["svc_scan_stamp", stamp, "daily_limit", 422],
    ["svc_scan_reward", reward, "use_id_qr", 422],
    ["svc_scan_reward", reward, "not_found", 404],
    ["svc_scan_reward", reward, "reward_already_redeemed", 422],
  ];
  for (const [rpcName, action, code, status] of cases) {
    t.db.onRpc(rpcName, () => {
      throw sqlError(code, code === "too_many_stamps" ? { max: 3 } : undefined);
    });
    const res = await t.invoke(options, handler, req(scanner, action));
    assertEquals(res.error?.code, code, `${rpcName} ${code}`);
    assertEquals(res.status, status, `${rpcName} ${code}`);
    if (code === "too_many_stamps") assertEquals(res.error?.details?.["max"], 3);
  }
});

Deno.test("scan-action: auth, key, validation and the per-scanner rate limit", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  assertEquals((await t.invoke(options, handler, req(null, redeem))).status, 401);
  const noKey = await t.invoke(options, handler, req(scanner, redeem, null));
  assertEquals(noKey.status, 400);
  for (const action of [
    { type: "stamp", template_id: TEMPLATE, count: 0 },
    { type: "stamp", template_id: TEMPLATE, count: 11 },
    { type: "refund", offer_id: OFFER },
    { type: "redeem", offer_id: "nope" },
  ]) {
    const res = await t.invoke(options, handler, req(scanner, action));
    assertEquals(res.error?.code, "validation_failed");
  }
  assertEquals(t.db.rpcCalls("svc_scan_redeem").length, 0);

  t.db.rateLimitHits.clear();
  for (let i = 0; i < 60; i++) await t.invoke(options, handler, req(scanner, redeem));
  const limited = await t.invoke(options, handler, req(scanner, redeem));
  assertEquals(limited.status, 429);
  assertEquals(t.db.rpcCalls("svc_scan_redeem").length, 60);
});

Deno.test("scan-action: unexpected RPC shapes are 500", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  t.db.onRpc("svc_scan_redeem", { nope: true });
  assertEquals((await t.invoke(options, handler, req(scanner, redeem))).status, 500);
  t.db.onRpc("svc_scan_stamp", { replayed: false, cards: "nope" });
  assertEquals((await t.invoke(options, handler, req(scanner, stamp))).status, 500);
});

/** Only the stored idempotency bodies, as svc_idempotency_put received them. */
function storedBodies(t: TestHarness): unknown[] {
  return [...t.db.idempotency.values()].map((v) => v.response);
}

Deno.test("scan-action: the stored redeem record holds no student details (correction 2.5)", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const res = await t.invoke(options, handler, req(scanner, redeem, key));
  assertEquals(res.status, 200);
  const undo = new Date(Date.parse(REDEEMED_AT) + 120_000).toISOString();
  assertEquals(storedBodies(t), [{ data: { type: "redeem", redemption_id: REDEMPTION, undo_until: undo } }]);
  const text = JSON.stringify(storedBodies(t));
  for (const secret of ["Samira", "0427", "verified_student"]) assert(!text.includes(secret), secret);
});

Deno.test("scan-action: a redeem replay rebuilds the payload read-only", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  await t.invoke(options, handler, req(scanner, redeem, key));
  const again = await t.invoke(options, handler, req(scanner, redeem, key));
  assertEquals(again.status, 200);
  assertEquals(again.meta?.replayed, true);
  const data = again.data as { redemption: Record<string, unknown>; undo_until: string };
  assertEquals(data.undo_until, new Date(Date.parse(REDEEMED_AT) + 120_000).toISOString());
  const { server_time: _a, ...rebuilt } = data.redemption;
  const { server_time: _b, ...expected } = redemption({ replayed: true });
  assertEquals(rebuilt, expected);
  assertEquals(t.db.rpcCalls("svc_scan_redeem").length, 1);
  const read = t.db.calls.find((c) => c.kind === "select" && c.name === "redemptions");
  assertEquals(read?.role, "service");
  assertEquals(read?.args, { id: `eq.${REDEMPTION}` });

  // After the student deletes their account (user_id set null), a replay names nobody.
  t.db.setTable("redemptions", [redemptionRow({ student: null })]);
  const gone = await t.invoke(options, handler, req(scanner, redeem, key));
  const after = (gone.data as { redemption: Record<string, unknown> }).redemption;
  assertEquals([after["first_name"], after["tier"]], [null, null]);
  t.logs.assertNotContains("Samira", "0427");
});

Deno.test("scan-action: a failure after the commit never re-runs the action on retry", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  // The first run commits, but its full payload breaks the contract (500, not stored as such).
  t.db.onRpc("svc_scan_redeem", () => redemption({ first_name: 42 }));
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, req(scanner, redeem, key));
  assertEquals(first.status, 500);
  // The retry replays the stored record: svc_scan_redeem (and its session action) is not used
  // again, so it cannot turn into a stored session_expired for a redemption that happened.
  t.db.onRpc("svc_scan_redeem", () => {
    throw sqlError("session_expired");
  });
  const retry = await t.invoke(options, handler, req(scanner, redeem, key));
  assertEquals(retry.status, 200);
  assertEquals(retry.meta?.replayed, true);
  assertEquals(
    (retry.data as { redemption: { redemption_id: string } }).redemption.redemption_id,
    REDEMPTION,
  );
  assertEquals(t.db.rpcCalls("svc_scan_redeem").length, 1);
});

Deno.test(
  "scan-action: the undo window is read before the action, and a failed read changes nothing",
  async () => {
    using t = createTestHarness();
    const { scanner } = setUp(t);
    await t.invoke(options, handler, req(scanner, redeem));
    const names = t.db.calls.map((c) => c.name);
    assert(names.indexOf("offers") < names.indexOf("svc_scan_redeem"));

    // A broken read is a 500 BEFORE svc_scan_redeem / svc_scan_stamp: nothing has happened yet.
    t.db.setTable("offers", [{ id: OFFER, business: { undo_window_minutes: "two" } }]);
    t.db.setTable("punch_card_templates", [{ id: TEMPLATE, business: null }]);
    const before = t.db.rpcCalls("svc_scan_redeem").length;
    assertEquals((await t.invoke(options, handler, req(scanner, redeem))).status, 500);
    assertEquals(t.db.rpcCalls("svc_scan_redeem").length, before);
    assertEquals((await t.invoke(options, handler, req(scanner, stamp))).status, 500);
    assertEquals(t.db.rpcCalls("svc_scan_stamp").length, 0);
  },
);

Deno.test("scan-action: an SQL-level stamp replay keeps the original undo deadline", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const first = new Date(Date.now() - 45_000).toISOString();
  t.db.setTable("stamps", [{ action_id: key, created_at: first }]);
  t.db.onRpc("svc_scan_stamp", {
    replayed: true,
    cards: [{ card_id: CARD, status: "active", stamps: 3, required: 8, reward: "Free coffee" }],
  });
  const res = await t.invoke(options, handler, req(scanner, stamp, key));
  assertEquals(res.status, 200);
  assertEquals(
    (res.data as Record<string, unknown>)["undo_until"],
    new Date(Date.parse(first) + 120_000).toISOString(),
  );
  const names = t.db.calls.map((c) => c.name);
  assert(names.indexOf("stamps") < names.indexOf("svc_scan_stamp"));
});

Deno.test("scan-action: an unknown offer is left to SQL (not_found)", async () => {
  using t = createTestHarness();
  const { scanner } = setUp(t);
  t.db.setTable("offers", []);
  t.db.onRpc("svc_scan_redeem", () => {
    throw sqlError("not_found");
  });
  const res = await t.invoke(options, handler, req(scanner, redeem));
  assertEquals(res.status, 404);
  assertEquals(res.error?.code, "not_found");
});
