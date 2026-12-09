// Unit tests for `undo` (API Part 2 §7.5; BA-14). No database or network: `svc_undo` and the
// Realtime broadcast endpoint are served by the harness fake (supabase/functions/README.md).

import { assert, assertEquals } from "@std/assert";
import { rateLimitKey } from "@stuco/core/constants/index.ts";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const ACTION = "5a0d3c2b-1e4f-4a6b-8c7d-9e0f1a2b3c4d";
const REDEMPTION = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const STUDENT = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";
const OFFER = "7d1c6a64-3a59-4f0e-9a43-3c1b8a3f2e10";
const TEMPLATE = "4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b";
const CARD = "8f9e0d1c-2b3a-4c4d-8e5f-6a7b8c9d0e1f";
const OTHER_DEVICE = "c0ffee00-1111-4222-8333-444455556666";

function stampResult(replayed = false): Record<string, unknown> {
  return {
    replayed,
    type: "stamps",
    cards: [{ card_id: CARD, status: "active", stamps: 2, required: 8, reward: "Free coffee" }],
    ...(replayed
      ? {}
      : {
          _broadcasts: [
            {
              topic: `wallet:user:${STUDENT}`,
              event: "stamp_added",
              private: true,
              payload: { template_id: TEMPLATE, cards: [{ card_id: CARD, status: "active", stamps: 2 }] },
            },
          ],
        }),
  };
}

function redemptionResult(replayed = false): Record<string, unknown> {
  return {
    replayed,
    type: "redemption",
    redemption_id: REDEMPTION,
    ...(replayed
      ? {}
      : {
          _broadcasts: [
            {
              topic: `stock:offer:${OFFER}`,
              event: "stock",
              private: true,
              payload: { branch_id: null, left_shared: 4, left_branch: null },
            },
            {
              topic: `wallet:user:${STUDENT}`,
              event: "redemption_reversed",
              private: true,
              payload: { redemption_id: REDEMPTION, offer_id: OFFER },
            },
          ],
        }),
  };
}

function setUp(t: TestHarness, result: unknown = stampResult()): TestUser {
  // A staff device: its own anonymous session (the claim is for logging only).
  const scanner = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  t.db.onRpc("svc_undo", () => result);
  return scanner;
}

function req(user: TestUser | null, body: unknown = { action_id: ACTION }, key?: string | null) {
  return {
    body,
    ...(user === null ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: "business-ios/1.0.0",
  };
}

Deno.test("undo: a stamp action is undone through svc_undo with the caller as actor", async () => {
  using t = createTestHarness();
  const scanner = setUp(t);

  const res = await t.invoke(options, handler, req(scanner, { action_id: ACTION, device_id: OTHER_DEVICE }));

  assertEquals(res.status, 200);
  assertEquals(res.data, {
    type: "stamps",
    cards: [{ card_id: CARD, status: "active", stamps: 2 }],
    replayed: false,
  });
  const call = t.db.rpcCalls("svc_undo")[0];
  assertEquals(call?.role, "service");
  // The device sent by the client is ignored: SQL derives the device from the caller.
  assertEquals(call?.args, { p_actor: scanner.id, p_action_id: ACTION });
  assertEquals(t.db.broadcasts, [
    {
      topic: `wallet:user:${STUDENT}`,
      event: "stamp_added",
      private: true,
      payload: { template_id: TEMPLATE, cards: [{ card_id: CARD, status: "active", stamps: 2 }] },
    },
  ]);
  assertEquals(t.db.broadcastRequests, [{ role: "service", count: 1 }]);
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("undo", scanner.id)), 1);
  assertEquals(res.logLine?.["entity_id"], ACTION);
  assertEquals(t.db.unhandledRpcs, []);
  // Neither the response nor the stored record carries the broadcasts or the student id.
  assert(!JSON.stringify(res.body).includes(STUDENT));
  const stored = [...t.db.idempotency.values()][0];
  assert(stored !== undefined && !JSON.stringify(stored.response).includes("_broadcasts"));
  assert(!JSON.stringify(stored.response).includes(STUDENT));
  t.logs.assertNotContains(STUDENT, scanner.jwt);
});

Deno.test("undo: a redemption undo sends stock and redemption_reversed once", async () => {
  using t = createTestHarness();
  const owner = setUp(t, redemptionResult());

  const res = await t.invoke(options, handler, req(owner));

  assertEquals(res.status, 200);
  assertEquals(res.data, { type: "redemption", redemption_id: REDEMPTION, replayed: false });
  assertEquals(
    t.db.broadcasts.map((b) => [b.topic, b.event, b.private]),
    [
      [`stock:offer:${OFFER}`, "stock", true],
      [`wallet:user:${STUDENT}`, "redemption_reversed", true],
    ],
  );
  assertEquals(t.db.broadcastRequests.length, 1);
  t.logs.assertNotContains(STUDENT);
});

Deno.test("undo: an SQL-level replay (already undone) sends no broadcast", async () => {
  using t = createTestHarness();
  const scanner = setUp(t, stampResult(true));
  const res = await t.invoke(options, handler, req(scanner));
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    type: "stamps",
    cards: [{ card_id: CARD, status: "active", stamps: 2 }],
    replayed: true,
  });
  assertEquals(t.db.broadcasts, []);

  t.db.onRpc("svc_undo", () => redemptionResult(true));
  const again = await t.invoke(options, handler, req(scanner));
  assertEquals(again.data, { type: "redemption", redemption_id: REDEMPTION, replayed: true });
  assertEquals(t.db.broadcastRequests, []);
});

Deno.test("undo: same-key replay returns the stored result with no RPC, broadcast or quota", async () => {
  using t = createTestHarness();
  const scanner = setUp(t, redemptionResult());
  const key = crypto.randomUUID();

  const first = await t.invoke(options, handler, req(scanner, undefined, key));
  const second = await t.invoke(options, handler, req(scanner, undefined, key));

  assertEquals(first.status, 200);
  assertEquals(second.status, 200);
  assertEquals(second.meta?.replayed, true);
  assertEquals(second.data, first.data);
  assertEquals(t.db.rpcCalls("svc_undo").length, 1);
  assertEquals(t.db.broadcastRequests.length, 1);
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("undo", scanner.id)), 1);
});

Deno.test("undo: auth, key, validation and payload size are refused before SQL", async () => {
  using t = createTestHarness();
  const scanner = setUp(t);

  const anon = await t.invoke(options, handler, req(null));
  assertEquals(anon.status, 401);
  assertEquals(anon.error?.code, "unauthenticated");

  const noKey = await t.invoke(options, handler, req(scanner, undefined, null));
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");

  for (const body of [{}, { action_id: "nope" }, { action_id: 7 }]) {
    const bad = await t.invoke(options, handler, req(scanner, body));
    assertEquals(bad.status, 422);
    assertEquals(bad.error?.code, "validation_failed");
  }

  const huge = await t.invoke(options, handler, req(scanner, { action_id: ACTION, pad: "x".repeat(70_000) }));
  assertEquals(huge.status, 413);
  assertEquals(huge.error?.code, "payload_too_large");

  assertEquals(t.db.rpcCalls("svc_undo").length, 0);
  assertEquals(t.db.broadcasts, []);
});

Deno.test("undo: the 61st call in a minute is 429 with Retry-After", async () => {
  using t = createTestHarness();
  const scanner = setUp(t);
  t.db.rateLimitHits.set(rateLimitKey("undo", scanner.id), 60);

  const res = await t.invoke(options, handler, req(scanner));

  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(Number(res.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("svc_undo").length, 0);
});

Deno.test("undo: SQL refusals pass through with their catalogue status", async () => {
  using t = createTestHarness();
  const scanner = setUp(t);
  const cases: [string, number][] = [
    ["not_found", 404],
    ["not_allowed", 403],
    ["device_not_linked", 403],
    ["undo_window_passed", 422],
    ["cannot_undo_reveal", 422],
    ["reward_already_redeemed", 422],
    ["undo_after_newer_stamps", 422],
    ["validation_failed", 422],
  ];
  for (const [code, status] of cases) {
    t.db.onRpc("svc_undo", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, req(scanner));
    assertEquals(res.status, status, code);
    assertEquals(res.error?.code, code);
  }
  assertEquals(t.db.broadcasts, []);
});

Deno.test("undo: Realtime failing never fails the undo", async () => {
  for (const failure of [503, "network"] as const) {
    using t = createTestHarness();
    const scanner = setUp(t, redemptionResult());
    t.db.setBroadcastFailure(failure);
    const res = await t.invoke(options, handler, req(scanner));
    assertEquals(res.status, 200);
    assertEquals(res.data, { type: "redemption", redemption_id: REDEMPTION, replayed: false });
  }
});

Deno.test("undo: an unexpected RPC shape is a 500 and is not stored", async () => {
  using t = createTestHarness();
  const scanner = setUp(t, { replayed: true }); // pre-0022 replay shape (no type)
  const key = crypto.randomUUID();
  const res = await t.invoke(options, handler, req(scanner, undefined, key));
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
  assertEquals(t.db.idempotency.size, 0);
});
