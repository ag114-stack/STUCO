// Tests for `cron-dispatch` job `broadcast_relay` (API Appendix A1; D75; design cron-infra §3.6).
// The Realtime REST endpoint is served by the shared Supabase fake; Sentry is stubbed.

import { assert, assertEquals } from "@std/assert";
import {
  broadcastCalls,
  createTestHarness,
  sentryEnvelopes,
  stubSentry,
  type TestHarness,
  TEST_CRON_SECRET,
  TEST_SENTRY_DSN,
  TEST_SERVICE_ROLE_KEY,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";
import { RELAY_EVENTS, RELAY_MAX_MESSAGES } from "./relay.ts";

const CRON_HEADERS = { "x-cron-secret": TEST_CRON_SECRET };
const CASE_ID = "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b";
const OFFER = "1d5e6f7a-8b9c-4d4e-8f5a-6b7c8d9e0f1a";
const BIZ = "b1b1b1b1-0000-4000-8000-0000000000b1";
const COMPLAINT = "1f0e6c0c-5bff-4a3d-8efc-1d1d2f8c0e11";

function run(t: TestHarness, body: unknown, headers: Record<string, string> = CRON_HEADERS) {
  t.db.onRpc("svc_job_heartbeat", null);
  return t.invoke(options, handler, { body, headers, client: null, idempotencyKey: null });
}

/** What the 0022 pg_cron jobs send (job_case_deadlines, job_offers_go_live, …). */
const MESSAGES = [
  { topic: "admin:queue", event: "case_escalated", payload: { case_id: CASE_ID }, private: true },
  { topic: "admin:queue", event: "case_sla_breach", payload: { case_id: CASE_ID }, private: true },
  { topic: `stock:offer:${OFFER}`, event: "status", payload: { status: "live" }, private: true },
  {
    topic: `biz:${BIZ}`,
    event: "offer_status_changed",
    payload: { id: OFFER, status: "live" },
    private: true,
  },
  {
    topic: "admin:queue",
    event: "privacy_complaint_ack_due",
    payload: { complaint_id: COMPLAINT, ack_due_at: "2027-10-30T09:00:00.25+00:00" },
    private: true,
  },
  {
    topic: "admin:queue",
    event: "fraud_flags",
    payload: { devices: 2, closed_hours: 0, sharing: 1, partners: 0 },
    private: true,
  },
];

Deno.test("broadcast_relay: every pg_cron message is sent once with the service key", async () => {
  using t = createTestHarness();
  const res = await run(t, { job: "broadcast_relay", messages: MESSAGES });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "broadcast_relay", processed: MESSAGES.length, failed: 0, skipped: 0 });
  assertEquals(t.db.broadcasts, MESSAGES);
  const calls = broadcastCalls(t.net);
  assertEquals(calls.length, 1);
  assertEquals(calls[0]?.headers.get("apikey"), TEST_SERVICE_ROLE_KEY);
  assertEquals(calls[0]?.headers.get("authorization"), `Bearer ${TEST_SERVICE_ROLE_KEY}`);
  assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args, {
    p_job: "broadcast_relay",
    p_status: "ok",
    p_details: { processed: MESSAGES.length, failed: 0, skipped: 0 },
  });
  // Payloads, topics and events are never logged.
  t.logs.assertNotContains(CASE_ID, OFFER, BIZ, COMPLAINT, "case_escalated");
  assertEquals(new Set(MESSAGES.map((m) => m.event)), new Set(RELAY_EVENTS));
});

Deno.test("broadcast_relay: a full batch of 200 goes out in Realtime chunks of 100", async () => {
  using t = createTestHarness();
  const batch = Array.from({ length: RELAY_MAX_MESSAGES }, () => MESSAGES[0]);
  const res = await run(t, { job: "broadcast_relay", messages: batch });
  assertEquals(res.data, { job: "broadcast_relay", processed: 200, failed: 0, skipped: 0 });
  assertEquals(
    t.db.broadcastRequests.map((r) => r.count),
    [100, 100],
  );
});

Deno.test("broadcast_relay: Realtime down → failed = n, error heartbeat, bare Sentry issue", async () => {
  using t = createTestHarness({ env: { SENTRY_DSN: TEST_SENTRY_DSN } });
  stubSentry(t.net);
  t.db.setBroadcastFailure(503);
  const res = await run(t, { job: "broadcast_relay", messages: MESSAGES.slice(0, 2) });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "broadcast_relay", processed: 0, failed: 2, skipped: 0 });
  assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args["p_status"], "error");
  const envelopes = sentryEnvelopes(t.net);
  assert(envelopes.length >= 1);
  for (const e of envelopes) assert(!e.raw.includes(CASE_ID), "no payload in Sentry");

  t.db.setBroadcastFailure("network");
  const net = await run(t, { job: "broadcast_relay", messages: MESSAGES.slice(0, 1) });
  assertEquals(net.data, { job: "broadcast_relay", processed: 0, failed: 1, skipped: 0 });
});

Deno.test("broadcast_relay: 422 for topics, events or payloads outside the relay contract", async () => {
  using t = createTestHarness();
  const base = MESSAGES[0] as (typeof MESSAGES)[number];
  const bad: unknown[] = [
    { job: "broadcast_relay", messages: [] },
    { job: "broadcast_relay" },
    { job: "broadcast_relay", messages: Array.from({ length: RELAY_MAX_MESSAGES + 1 }, () => base) },
    // Wallet and device topics are never relayed (they belong to Edge Functions).
    { job: "broadcast_relay", messages: [{ ...base, topic: `wallet:user:${CASE_ID}` }] },
    { job: "broadcast_relay", messages: [{ ...base, topic: `device:${CASE_ID}` }] },
    { job: "broadcast_relay", messages: [{ ...base, topic: "wallet:user:x" }] },
    { job: "broadcast_relay", messages: [{ ...base, topic: "biz:not-a-uuid" }] },
    { job: "broadcast_relay", messages: [{ ...base, event: "queue_changed" }] },
    // Free text and email addresses cannot pass.
    { job: "broadcast_relay", messages: [{ ...base, payload: { note: "someone@example.org" } }] },
    { job: "broadcast_relay", messages: [{ ...base, payload: { note: "a".repeat(65) } }] },
    { job: "broadcast_relay", messages: [{ ...base, payload: { note: "two words" } }] },
    { job: "broadcast_relay", messages: [{ ...base, payload: { nested: { a: 1 } } }] },
    { job: "broadcast_relay", messages: [{ ...base, payload: { BadKey: 1 } }] },
    {
      job: "broadcast_relay",
      messages: [
        {
          ...base,
          payload: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`k_${"a".repeat(i + 1)}`, i])),
        },
      ],
    },
    { job: "broadcast_relay", messages: [{ ...base, private: "yes" }] },
  ];
  for (const body of bad) {
    const res = await run(t, body);
    assertEquals(res.status, 422, JSON.stringify(body).slice(0, 120));
    assertEquals(res.error?.code, "validation_failed");
  }
  assertEquals(broadcastCalls(t.net).length, 0);
  assertEquals(t.db.rpcCalls("svc_job_heartbeat").length, 0);
  t.logs.assertNotContains("someone@example.org");
});

Deno.test("broadcast_relay: 401 without the cron secret; nothing is sent", async () => {
  using t = createTestHarness();
  const res = await run(t, { job: "broadcast_relay", messages: MESSAGES }, {});
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(broadcastCalls(t.net).length, 0);
});
