// Unit tests for `referral-attach` (API Appendix A §A11; D38a). svc_attach_referral and PostHog
// are stubbed; nothing leaves the process.

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { POSTHOG_CAPTURE_URL } from "../_shared/analytics.ts";
import { createTestHarness, jsonResponse, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const PARTNER = "2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a";
const ANALYTICS_ID = "9e8d7c6b-5a49-4382-9176-0a1b2c3d4e5f";
const CODE = "bathsoc";
const PHC = `phc_${"0".repeat(24)}`;

function stubAttach(t: TestHarness, alreadyAttached = false) {
  t.db.onRpc("svc_attach_referral", () => ({
    attached: true,
    already_attached: alreadyAttached,
    partner_id: PARTNER,
    partner_type: "society",
    recorded_at: "2027-09-21T10:15:30.123456+00:00",
  }));
}

function student(t: TestHarness) {
  return t.db.addUser({ claim: { roles: ["student"] } });
}

Deno.test("referral-attach: attaches through the service RPC and answers 200 with a UTC Z time", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubAttach(t);
  const res = await t.invoke(options, handler, { body: { partner_code: CODE }, user: me });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    partner_applied: true,
    already_attached: false,
    recorded_at: "2027-09-21T10:15:30.123456Z",
  });
  const call = t.db.rpcCalls("svc_attach_referral")[0];
  assertEquals(call?.role, "service");
  // The code goes as sent: SQL upper-cases and checks it.
  assertEquals(call?.args, { p_user: me.id, p_partner_code: CODE });
  assertEquals(res.logLine?.["entity_id"], me.id);
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("referral-attach", me.id)), 1);
  t.logs.assertNotContains(CODE, CODE.toUpperCase(), me.jwt);
});

Deno.test("referral-attach: the same code again is a success with already_attached", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubAttach(t, true);
  const res = await t.invoke(options, handler, { body: { partner_code: CODE }, user: me });
  assertEquals(res.status, 200);
  assertEquals((res.data as { already_attached: boolean }).already_attached, true);
});

Deno.test("referral-attach: no session → 401; anonymous session → 403; RPC never called", async () => {
  using t = createTestHarness();
  stubAttach(t);
  const none = await t.invoke(options, handler, { body: { partner_code: CODE } });
  assertEquals(none.status, 401);
  assertEquals(none.error?.code, "unauthenticated");
  const staffDevice = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  const anon = await t.invoke(options, handler, { body: { partner_code: CODE }, user: staffDevice });
  assertEquals(anon.status, 403);
  assertEquals(anon.error?.code, "forbidden");
  assertEquals(t.db.rpcCalls("svc_attach_referral").length, 0);
  assertEquals(t.db.idempotency.size, 0);
});

Deno.test("referral-attach: a malformed code or source is 422 on that field, before SQL", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubAttach(t);
  const res = await t.invoke(options, handler, {
    body: { partner_code: "ab", code_source: "qr" },
    user: me,
  });
  assertEquals(res.status, 422);
  assertEquals(Object.keys(res.error?.details?.["fields"] as object).sort(), ["code_source", "partner_code"]);
  const big = await t.invoke(options, handler, { body: { partner_code: "x".repeat(70_000) }, user: me });
  assertEquals(big.status, 413);
  assertEquals(t.db.rpcCalls("svc_attach_referral").length, 0);
});

Deno.test("referral-attach: SQL refusals map to the catalogue and replay with the same status", async () => {
  const cases: [string, Record<string, unknown> | undefined, string, number][] = [
    ["invalid_partner_code", undefined, "partner_code_invalid", 422],
    ["referral_already_recorded", undefined, "referral_already_recorded", 409],
    ["referral_window_closed", { days: 7 }, "referral_window_closed", 422],
    ["account_inactive", undefined, "account_inactive", 403],
    ["not_found", undefined, "not_found", 404],
    ["validation_failed", undefined, "validation_failed", 422],
  ];
  for (const [sql, details, code, status] of cases) {
    using t = createTestHarness();
    const me = student(t);
    t.db.onRpc("svc_attach_referral", () => {
      throw sqlError(sql, details);
    });
    const key = crypto.randomUUID();
    const res = await t.invoke(options, handler, {
      body: { partner_code: CODE },
      user: me,
      idempotencyKey: key,
    });
    assertEquals(res.status, status, sql);
    assertEquals(res.error?.code, code, sql);
    if (code === "referral_window_closed") {
      assertEquals(res.error?.message, "Codes can only be added within 7 days of signing up.");
      assertEquals(res.error?.details, { days: 7 });
    }
    const replay = await t.invoke(options, handler, {
      body: { partner_code: CODE },
      user: me,
      idempotencyKey: key,
    });
    assertEquals(replay.status, status, sql);
    assertEquals(replay.meta?.replayed, true);
    assertEquals(t.db.rpcCalls("svc_attach_referral").length, 1);
  }
});

Deno.test("referral-attach: rate limited per user; a replay is not counted", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubAttach(t);
  const key = crypto.randomUUID();
  await t.invoke(options, handler, { body: { partner_code: CODE }, user: me, idempotencyKey: key });
  t.db.rateLimitHits.set(rateLimitKey("referral-attach", me.id), RATE_LIMITS["referral-attach"].max);
  const replay = await t.invoke(options, handler, {
    body: { partner_code: CODE },
    user: me,
    idempotencyKey: key,
  });
  assertEquals(replay.status, 200);
  assertEquals(replay.meta?.replayed, true);
  const limited = await t.invoke(options, handler, { body: { partner_code: "OTHER1" }, user: me });
  assertEquals(limited.status, 429);
  assertEquals(limited.error?.code, "rate_limited");
  assert(Number(limited.headers.get("Retry-After")) > 0);
  assertEquals(t.db.rpcCalls("svc_attach_referral").length, 1);
  assertEquals(
    t.db.rateLimitHits.get(rateLimitKey("referral-attach", me.id)),
    RATE_LIMITS["referral-attach"].max + 1,
  );
});

Deno.test("referral-attach: Idempotency-Key required; an unexpected RPC shape is a 500", async () => {
  using t = createTestHarness();
  const me = student(t);
  const noKey = await t.invoke(options, handler, {
    body: { partner_code: CODE },
    user: me,
    idempotencyKey: null,
  });
  assertEquals(noKey.status, 400);
  t.db.onRpc("svc_attach_referral", { attached: true });
  const bad = await t.invoke(options, handler, { body: { partner_code: CODE }, user: me });
  assertEquals(bad.status, 500);
  assertEquals(t.db.idempotency.size, 0);
});

Deno.test("referral-attach: partner_code_applied is captured for an opted-in student only", async () => {
  using t = createTestHarness({ env: { POSTHOG_PROJECT_API_KEY: PHC } });
  const me = student(t);
  stubAttach(t);
  t.net.on("POST", POSTHOG_CAPTURE_URL, () => jsonResponse(200, {}));
  t.db.onRpc("svc_analytics_identity", { distinct_id: ANALYTICS_ID, opt_in: true, reason: null });
  const res = await t.invoke(options, handler, {
    body: { partner_code: CODE, code_source: "link" },
    user: me,
  });
  assertEquals(res.status, 200);
  const calls = t.net.callsTo(POSTHOG_CAPTURE_URL);
  assertEquals(calls.length, 1);
  const sent = JSON.parse(calls[0]?.bodyText ?? "{}") as Record<string, unknown>;
  assertEquals(sent["event"], "partner_code_applied");
  assertEquals(sent["distinct_id"], ANALYTICS_ID);
  const props = sent["properties"] as Record<string, unknown>;
  assertEquals(props["partner_id"], PARTNER);
  assertEquals(props["partner_type"], "society");
  assertEquals(props["code_source"], "link");
  assert(!("user_id" in props));
  assert(!calls[0]?.bodyText.includes(me.id) && !calls[0]?.bodyText.toLowerCase().includes(CODE));

  // Not opted in → nothing; already attached → nothing; PostHog failing → still 200.
  t.db.onRpc("svc_analytics_identity", { distinct_id: null, opt_in: false, reason: "not_opted_in" });
  await t.invoke(options, handler, { body: { partner_code: CODE }, user: me });
  stubAttach(t, true);
  t.db.onRpc("svc_analytics_identity", { distinct_id: ANALYTICS_ID, opt_in: true, reason: null });
  await t.invoke(options, handler, { body: { partner_code: CODE }, user: me });
  assertEquals(t.net.callsTo(POSTHOG_CAPTURE_URL).length, 1);
});

Deno.test("referral-attach: a PostHog outage never changes the answer", async () => {
  using t = createTestHarness({ env: { POSTHOG_PROJECT_API_KEY: PHC } });
  const me = student(t);
  stubAttach(t);
  t.net.on("POST", POSTHOG_CAPTURE_URL, () => jsonResponse(503, {}));
  t.db.onRpc("svc_analytics_identity", { distinct_id: ANALYTICS_ID, opt_in: true, reason: null });
  const res = await t.invoke(options, handler, { body: { partner_code: CODE }, user: me });
  assertEquals(res.status, 200);
});

Deno.test("referral-attach: maintenance comes first", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubAttach(t);
  t.db.setMaintenance("student");
  const res = await t.invoke(options, handler, { body: { partner_code: CODE }, user: me });
  assertEquals(res.status, 503);
  assertEquals(t.db.rpcCalls("svc_attach_referral").length, 0);
});
