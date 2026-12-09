// Deno tests for _shared/realtime.ts (D75; ruling R4). Realtime is the FakeSupabase broadcast
// endpoint; nothing leaves the process.

import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  broadcast,
  BROADCAST_CHUNK_SIZE,
  type BroadcastMessage,
  sendBroadcasts,
  takeBroadcasts,
} from "./realtime.ts";
import {
  broadcastCalls,
  createTestHarness,
  REALTIME_BROADCAST_URL,
  sentryEnvelopes,
  stubSentry,
  TEST_SENTRY_DSN,
  TEST_SERVICE_ROLE_KEY,
} from "./testing/mod.ts";
import { flushSentry } from "./sentry.ts";

const BIZ = "0b6c9a6e-3f4d-4c1b-8a2e-5d7f9e1c3b5a";
const OFFER = "7d1c6a64-3a59-4f0e-9a43-3c1b8a3f2e10";
const USER = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

function message(overrides: Partial<BroadcastMessage> = {}): BroadcastMessage {
  return {
    topic: `biz:${BIZ}`,
    event: "team_changed",
    payload: { removed: true },
    private: true,
    ...overrides,
  };
}

Deno.test("takeBroadcasts strips _broadcasts and keeps only valid messages", () => {
  const raw = {
    redemption_id: "r1",
    nested: { _broadcasts: "kept: only the top level is stripped" },
    _broadcasts: [
      { topic: `stock:offer:${OFFER}`, event: "stock", payload: { left_shared: 9 }, private: false },
      {
        topic: `wallet:user:${USER}`,
        event: "redemption_confirmed",
        payload: { offer_id: OFFER },
        private: true,
      },
      { topic: "biz:not-a-uuid", event: "x", payload: {}, private: true }, // bad topic
      { topic: "admin:queue", event: "Bad Event", payload: {}, private: true }, // bad event
      { topic: "admin:queue", event: "queue_changed", payload: [], private: true }, // bad payload
      "nonsense",
    ],
  };
  const { data, messages } = takeBroadcasts(raw);
  assertEquals(data, {
    redemption_id: "r1",
    nested: { _broadcasts: "kept: only the top level is stripped" },
  });
  assertEquals(messages.length, 2);
  assertEquals(messages[0]?.topic, `stock:offer:${OFFER}`);
  assertEquals(messages[0]?.private, false);
  assert("_broadcasts" in raw, "the input is not mutated");
});

Deno.test("takeBroadcasts leaves other results alone", () => {
  assertEquals(takeBroadcasts(null), { data: null, messages: [] });
  assertEquals(takeBroadcasts([1, 2]), { data: [1, 2], messages: [] });
  assertEquals(takeBroadcasts("x"), { data: "x", messages: [] });
  assertEquals(takeBroadcasts({ a: 1 }), { data: { a: 1 }, messages: [] });
  assertEquals(takeBroadcasts({ a: 1, _broadcasts: "nope" }), { data: { a: 1 }, messages: [] });
});

Deno.test("sendBroadcasts posts to the Realtime REST API with the service key", async () => {
  using t = createTestHarness();
  const ctx = t.context("sample");
  const sent = await sendBroadcasts(ctx, [
    message(),
    message({ topic: `stock:offer:${OFFER}`, event: "stock", payload: { left_shared: 3 }, private: false }),
  ]);
  assertEquals(sent, 2);
  const calls = broadcastCalls(t.net);
  assertEquals(calls.length, 1);
  assertEquals(calls[0]?.headers.get("apikey"), TEST_SERVICE_ROLE_KEY);
  assertEquals(calls[0]?.headers.get("Authorization"), `Bearer ${TEST_SERVICE_ROLE_KEY}`);
  assertEquals(t.net.calls[0]?.url, REALTIME_BROADCAST_URL);
  assertEquals(t.db.broadcasts, [
    message(),
    { topic: `stock:offer:${OFFER}`, event: "stock", payload: { left_shared: 3 }, private: false },
  ]);
  assertEquals(t.db.broadcastRequests, [{ role: "service", count: 2 }]);
  // Payloads and topics are never logged.
  t.logs.assertNotContains(BIZ, "team_changed");
});

Deno.test("sendBroadcasts chunks at 100 and drops invalid messages", async () => {
  using t = createTestHarness();
  const many = Array.from({ length: 250 }, (_, i) => message({ payload: { i } }));
  const sent = await sendBroadcasts(t.context(), [...many, message({ topic: "elsewhere" })]);
  assertEquals(sent, 250);
  assertEquals(
    t.db.broadcastRequests.map((r) => r.count),
    [BROADCAST_CHUNK_SIZE, BROADCAST_CHUNK_SIZE, 50],
  );
  assertEquals(await sendBroadcasts(t.context(), []), 0);
  assertEquals(await sendBroadcasts(t.context(), [message({ event: "" })]), 0);
  assertEquals(t.db.broadcastRequests.length, 3);
});

Deno.test("sendBroadcasts never throws: 5xx, network failure and missing config return 0", async () => {
  {
    using t = createTestHarness({ env: { SENTRY_DSN: TEST_SENTRY_DSN } });
    stubSentry(t.net);
    t.db.setBroadcastFailure(503);
    assertEquals(await sendBroadcasts(t.context(), [message()]), 0);
    t.db.setBroadcastFailure("network");
    assertEquals(await sendBroadcasts(t.context(), [message()]), 0);
    assertEquals(t.db.broadcasts.length, 0);
    await flushSentry();
    const issues = sentryEnvelopes(t.net);
    assertEquals(issues.length, 2);
    assertEquals(issues[0]?.event["message"], { formatted: "broadcast_failed" });
    assertFalse(issues[0]?.raw.includes(BIZ) ?? true);
  }
  {
    using t = createTestHarness({ env: { SUPABASE_SERVICE_ROLE_KEY: null } });
    assertEquals(await sendBroadcasts(t.context(), [message()]), 0);
    assertEquals(t.db.broadcastRequests.length, 0);
  }
});

Deno.test("broadcast sends one message, private by default", async () => {
  using t = createTestHarness();
  assertEquals(await broadcast(t.context(), "admin:queue", "queue_changed", { entity: "offer" }), true);
  assertEquals(
    await broadcast(t.context(), `stock:offer:${OFFER}`, "stock", { left_shared: 1 }, { private: false }),
    true,
  );
  assertEquals(await broadcast(t.context(), "nowhere", "queue_changed", {}), false);
  assertEquals(t.db.broadcasts, [
    { topic: "admin:queue", event: "queue_changed", payload: { entity: "offer" }, private: true },
    { topic: `stock:offer:${OFFER}`, event: "stock", payload: { left_shared: 1 }, private: false },
  ]);
});
