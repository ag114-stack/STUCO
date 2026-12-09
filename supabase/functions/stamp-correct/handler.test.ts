// Unit tests for `stamp-correct` (API Part 2 §8.3; BP-95, BA-29). No database or network:
// `svc_correct_stamps` and the Realtime broadcast endpoint are served by the harness fake.

import { assert, assertEquals } from "@std/assert";
import { rateLimitKey } from "@stuco/core/constants/index.ts";
import {
  createTestHarness,
  sentryEnvelopes,
  sqlError,
  stubSentry,
  TEST_SENTRY_DSN,
  type TestHarness,
  type TestUser,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const TEMPLATE = "4e5f6a7b-8c9d-4e0f-9a1b-2c3d4e5f6a7b";
const BRANCH = "3f5b2a10-8c4d-4e6f-9a1b-2c3d4e5f6a7b";
const SESSION = "6b7c8d9e-0f1a-4b2c-8d3e-4f5a6b7c8d9e";
const CARD = "8f9e0d1c-2b3a-4c4d-8e5f-6a7b8c9d0e1f";
const STUDENT = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";
const MEMBER_CODE = "K7P4Q";
const REASON = "Till was busy, two coffees missed";

function sqlResult(actionId: string, replayed = false): Record<string, unknown> {
  const cards = [{ card_id: CARD, status: "active", stamps: 3, required: 8, reward: "Free coffee" }];
  return {
    replayed,
    action_id: actionId,
    cards,
    ...(replayed
      ? {}
      : {
          _broadcasts: [
            {
              topic: `wallet:user:${STUDENT}`,
              event: "stamp_added",
              private: true,
              payload: { template_id: TEMPLATE, cards },
            },
          ],
        }),
  };
}

function setUp(t: TestHarness): TestUser {
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.onRpc("svc_correct_stamps", (args) => sqlResult(String(args["p_action_id"]).toLowerCase()));
  return owner;
}

function body(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    template_id: TEMPLATE,
    branch_id: BRANCH,
    student: { by: "scan_session", session_id: SESSION },
    delta: 2,
    reason: REASON,
    ...overrides,
  };
}

function req(user: TestUser | null, b: unknown = body(), key?: string | null) {
  return {
    body: b,
    ...(user === null ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: "business-ios/1.0.0",
  };
}

Deno.test(
  "stamp-correct: a scan-session correction calls svc_correct_stamps with the key as action id",
  async () => {
    using t = createTestHarness();
    const owner = setUp(t);
    const key = crypto.randomUUID();

    const res = await t.invoke(options, handler, req(owner, body(), key));

    assertEquals(res.status, 200);
    assertEquals(res.data, { action_id: key, cards: [{ card_id: CARD, status: "active", stamps: 3 }] });
    const call = t.db.rpcCalls("svc_correct_stamps")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, {
      p_actor: owner.id,
      p_template: TEMPLATE,
      p_branch: BRANCH,
      p_session: SESSION,
      p_member_code: null,
      p_delta: 2,
      p_reason: REASON,
      p_action_id: key,
    });
    assertEquals(t.db.broadcasts.length, 1);
    assertEquals(t.db.broadcasts[0]?.topic, `wallet:user:${STUDENT}`);
    assertEquals(t.db.broadcasts[0]?.event, "stamp_added");
    assertEquals(t.db.broadcasts[0]?.private, true);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("stamp-correct", owner.id)), 1);
    assertEquals(res.logLine?.["entity_id"], TEMPLATE);
    assertEquals(t.db.unhandledRpcs, []);
    const stored = [...t.db.idempotency.values()][0];
    assertEquals(stored?.response, { data: res.data });
    t.logs.assertNotContains(REASON, STUDENT, SESSION, owner.jwt);
  },
);

Deno.test("stamp-correct: a lower-case member code is upper-cased; branch defaults to null", async () => {
  using t = createTestHarness();
  const owner = setUp(t);
  const b = body({ student: { by: "member_code", member_code: " k7p4q " }, delta: -1 });
  delete b["branch_id"];

  const res = await t.invoke(options, handler, req(owner, b));

  assertEquals(res.status, 200);
  const args = t.db.rpcCalls("svc_correct_stamps")[0]?.args;
  assertEquals(args?.["p_member_code"], MEMBER_CODE);
  assertEquals(args?.["p_session"], null);
  assertEquals(args?.["p_branch"], null);
  assertEquals(args?.["p_delta"], -1);
  t.logs.assertNotContains(MEMBER_CODE, "k7p4q", REASON);
});

Deno.test("stamp-correct: a non-UUID Idempotency-Key is 422 and SQL is never called", async () => {
  using t = createTestHarness();
  const owner = setUp(t);
  const res = await t.invoke(options, handler, req(owner, body(), "not-a-uuid-but-long-enough"));
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  assertEquals(res.error?.details, {
    fields: { "headers.Idempotency-Key": "Must be a UUID for stamp corrections." },
  });
  assertEquals(t.db.rpcCalls("svc_correct_stamps").length, 0);
});

Deno.test(
  "stamp-correct: body validation (delta, reason, member code, student) is 422 before SQL",
  async () => {
    using t = createTestHarness();
    const owner = setUp(t);
    for (const b of [
      body({ delta: 0 }),
      body({ delta: 21 }),
      body({ delta: -21 }),
      body({ delta: 1.5 }),
      body({ reason: "ab" }),
      body({ reason: "   ab   " }),
      body({ reason: "x".repeat(301) }),
      body({ student: { by: "member_code", member_code: "K7P4" } }),
      body({ student: { by: "member_code", member_code: "K7P4I" } }),
      body({ student: { by: "search", name: "Sam" } }),
      body({ template_id: "nope" }),
      {},
    ]) {
      const res = await t.invoke(options, handler, req(owner, b));
      assertEquals(res.status, 422, JSON.stringify(b));
      assertEquals(res.error?.code, "validation_failed");
    }
    const huge = await t.invoke(options, handler, req(owner, body({ reason: "x".repeat(70_000) })));
    assertEquals(huge.status, 413);
    assertEquals(huge.error?.code, "payload_too_large");
    assertEquals(t.db.rpcCalls("svc_correct_stamps").length, 0);
    t.logs.assertNotContains(REASON);
  },
);

Deno.test("stamp-correct: no session is 401; no key is 400", async () => {
  using t = createTestHarness();
  const owner = setUp(t);
  const anon = await t.invoke(options, handler, req(null));
  assertEquals(anon.status, 401);
  assertEquals(anon.error?.code, "unauthenticated");
  const noKey = await t.invoke(options, handler, req(owner, body(), null));
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_correct_stamps").length, 0);
});

Deno.test("stamp-correct: an SQL-level replay sends no broadcast", async () => {
  using t = createTestHarness();
  const owner = setUp(t);
  t.db.onRpc("svc_correct_stamps", (args) => sqlResult(String(args["p_action_id"]), true));
  const key = crypto.randomUUID();
  const res = await t.invoke(options, handler, req(owner, body(), key));
  assertEquals(res.status, 200);
  assertEquals(res.data, { action_id: key, cards: [{ card_id: CARD, status: "active", stamps: 3 }] });
  assertEquals(t.db.broadcastRequests, []);
});

Deno.test(
  "stamp-correct: same-key replay returns the stored result with no RPC, broadcast or quota",
  async () => {
    using t = createTestHarness();
    const owner = setUp(t);
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, req(owner, body(), key));
    const second = await t.invoke(options, handler, req(owner, body(), key));
    assertEquals(second.status, 200);
    assertEquals(second.meta?.replayed, true);
    assertEquals(second.data, first.data);
    assertEquals(t.db.rpcCalls("svc_correct_stamps").length, 1);
    assertEquals(t.db.broadcastRequests.length, 1);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("stamp-correct", owner.id)), 1);
  },
);

Deno.test("stamp-correct: the 31st correction in an hour is 429", async () => {
  using t = createTestHarness();
  const owner = setUp(t);
  t.db.rateLimitHits.set(rateLimitKey("stamp-correct", owner.id), 30);
  const res = await t.invoke(options, handler, req(owner));
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(Number(res.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("svc_correct_stamps").length, 0);
});

Deno.test("stamp-correct: SQL refusals pass through with their catalogue status", async () => {
  using t = createTestHarness();
  const owner = setUp(t);
  const cases: [string, number][] = [
    ["validation_failed", 422],
    ["not_found", 404],
    ["not_allowed", 403],
    ["not_at_branch", 422],
    ["use_id_qr", 422],
    ["session_expired", 422],
    ["session_exhausted", 422],
    ["device_not_linked", 403],
    ["reason_required", 422],
    ["invalid_delta", 422],
    ["cannot_remove", 422],
    ["not_live", 422],
    ["loyalty_off", 422],
    ["tier_locked", 422],
    ["account_inactive", 403],
    ["idempotency_conflict", 409],
  ];
  for (const [code, status] of cases) {
    t.db.onRpc("svc_correct_stamps", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, req(owner));
    assertEquals(res.status, status, code);
    assertEquals(res.error?.code, code);
  }
  assertEquals(t.db.broadcasts, []);
  t.logs.assertNotContains(REASON);
});

Deno.test("stamp-correct: a staff device is refused by SQL (staff mode is scan only)", async () => {
  using t = createTestHarness();
  const device = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  t.db.onRpc("svc_correct_stamps", () => {
    throw sqlError("not_allowed");
  });
  const res = await t.invoke(options, handler, req(device));
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "not_allowed");
  assertEquals(t.db.rpcCalls("svc_correct_stamps")[0]?.args["p_actor"], device.id);
  assertEquals(t.db.broadcasts, []);
});

Deno.test("stamp-correct: Realtime failing never fails the correction", async () => {
  for (const failure of [500, "network"] as const) {
    using t = createTestHarness();
    const owner = setUp(t);
    t.db.setBroadcastFailure(failure);
    const res = await t.invoke(options, handler, req(owner));
    assertEquals(res.status, 200);
  }
});

Deno.test("stamp-correct: an unexpected RPC shape is a 500 and is not stored", async () => {
  using t = createTestHarness();
  const owner = setUp(t);
  t.db.onRpc("svc_correct_stamps", () => ({ replayed: false }));
  const res = await t.invoke(options, handler, req(owner));
  assertEquals(res.status, 500);
  assertEquals(t.db.idempotency.size, 0);
  assertEquals(t.db.broadcasts, []);
});

Deno.test(
  "stamp-correct: a NUL in the reason is 422 validation_failed before the RPC, with no Sentry event",
  async () => {
    using t = createTestHarness({ env: { SENTRY_DSN: TEST_SENTRY_DSN } });
    stubSentry(t.net);
    setUp(t);
    // An anonymous session (as a staff device has) is enough to reach the harness.
    const device = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
    const res = await t.invoke(
      options,
      handler,
      req(device, body({ reason: "ab\u0000c" }), crypto.randomUUID()),
    );
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "validation_failed");
    assertEquals(res.error?.details, { fields: { reason: "Text must not contain control characters." } });
    assertEquals(t.db.rpcCalls("svc_correct_stamps").length, 0);
    assertEquals(t.db.idempotency.size, 0);
    assertEquals(sentryEnvelopes(t.net), []);
  },
);
