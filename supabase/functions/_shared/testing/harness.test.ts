// Tests for the Stage F harness modules (admin, flags, turnstile, stripe, posthog, ipHash, env)
// and for the test helpers themselves. They double as usage examples for function authors.

import { assert, assertEquals, assertMatch, assertNotEquals, assertRejects } from "@std/assert";
import { requireAdmin } from "../admin.ts";
import { requireUser } from "../auth.ts";
import { clientIp, ipBucket, ipHash } from "../crypto.ts";
import { rpc, serviceClient } from "../db.ts";
import { ConfigError, stripeSecretKey, webUrl } from "../env.ts";
import { ApiError } from "../errors.ts";
import { isKilled, messageFlagAllows, requireFlag, requireNotKilled } from "../flags.ts";
import type { Handler, ServeOptions } from "../http.ts";
import { withIdempotency } from "../idempotency.ts";
import { deletePosthogPerson } from "../posthog.ts";
import { enforceRateLimit } from "../rate-limit.ts";
import { ok } from "../result.ts";
import {
  stripeCall,
  stripeErrorCode,
  stripeRequestOptions,
  stripeTestSignature,
  verifyStripeWebhook,
} from "../stripe.ts";
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from "../turnstile.ts";
import { parseBody } from "../validate.ts";
import {
  createTestHarness,
  jsonResponse,
  POSTHOG_EU_API,
  deferred,
  SqlError,
  sqlError,
  STRIPE_API,
  stripeErrorResponse,
  TEST_STRIPE_WEBHOOK_SECRET,
  turnstileResponse,
  until,
} from "./mod.ts";
import { z } from "zod";

async function apiErrorCode(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error.code;
    if (error instanceof ConfigError) return "config_error";
    throw error;
  }
  throw new Error("expected a rejection");
}

// ---------- A sample handler, written the way functions should be ----------

const sampleOptions = { name: "sample-action", methods: ["POST"] } as const satisfies ServeOptions;
const SampleReq = z.object({ offer_id: z.uuid() });

const sampleHandler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  await requireNotKilled(ctx, "kill_swipe_redemption");
  return withIdempotency(ctx, { userId: user.id }, async () => {
    // Counted after a replay miss: a retry of a stored result never costs quota (README).
    await enforceRateLimit(ctx, "redeem-swipe", user.id);
    const body = await parseBody(ctx, SampleReq);
    const result = await rpc(serviceClient(ctx), "redeem_offer", { p_user: user.id, p_offer: body.offer_id });
    ctx.log.entityId = body.offer_id;
    return ok(result);
  });
};

const OFFER = "7d1c6a64-3a59-4f0e-9a43-3c1b8a3f2e10";

Deno.test("harness: a handler runs end to end with the fake database", async () => {
  using t = createTestHarness();
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.onRpc("redeem_offer", (args) => ({ redemption_id: "r1", offer_id: args["p_offer"] }));

  const key = crypto.randomUUID();
  const first = await t.invoke(sampleOptions, sampleHandler, {
    body: { offer_id: OFFER },
    user: student,
    idempotencyKey: key,
  });
  assertEquals(first.status, 200);
  assertEquals(first.data, { redemption_id: "r1", offer_id: OFFER });
  assertEquals(first.logLine?.["user_type"], "student");
  assertEquals(first.logLine?.["entity_id"], OFFER);

  // Same key and body: replayed, the RPC is not called again.
  const replay = await t.invoke(sampleOptions, sampleHandler, {
    body: { offer_id: OFFER },
    user: student,
    idempotencyKey: key,
  });
  assertEquals(replay.meta?.replayed, true);
  assertEquals(t.db.rpcCalls("redeem_offer").length, 1);
  assertEquals(t.db.rpcCalls("redeem_offer")[0]?.role, "service");
  assertEquals(t.db.unhandledRpcs, []);
  t.logs.assertNotContains(student.jwt, "@example.test");
});

Deno.test("harness: SQL errors, missing session, kill switch and rate limit", async () => {
  using t = createTestHarness();
  const student = t.db.addUser();
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("sold_out");
  });
  const soldOut = await t.invoke(sampleOptions, sampleHandler, { body: { offer_id: OFFER }, user: student });
  assertEquals(soldOut.status, 422);
  assertEquals(soldOut.error?.code, "sold_out");

  const anon = await t.invoke(sampleOptions, sampleHandler, { body: { offer_id: OFFER } });
  assertEquals(anon.error?.code, "unauthenticated");

  t.db.setFlag("kill_swipe_redemption", true);
  const killed = await t.invoke(sampleOptions, sampleHandler, { body: { offer_id: OFFER }, user: student });
  assertEquals(killed.status, 403);
  assertEquals(killed.error?.code, "feature_disabled");
});

Deno.test("harness: rate limit returns 429 with Retry-After", async () => {
  using t = createTestHarness();
  const student = t.db.addUser();
  t.db.onRpc("redeem_offer", { ok: true });
  let last = null;
  for (let i = 0; i < 11; i++) {
    last = await t.invoke(sampleOptions, sampleHandler, { body: { offer_id: OFFER }, user: student });
  }
  assertEquals(last?.status, 429);
  assert(Number(last?.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rateLimitHits.get(`redeem:user:${student.id}`), 11);
});

Deno.test("harness: maintenance is enforced unless the function skips it", async () => {
  using t = createTestHarness();
  t.db.setMaintenance("all", "Back soon");
  const h: Handler = () => Promise.resolve(ok({ fine: true }));
  const enforced = await t.invoke({ name: "x", methods: ["GET"] }, h);
  assertEquals(enforced.status, 503);
  assertEquals(enforced.error?.message, "Back soon");
  const skipped = await t.invoke({ name: "x", methods: ["GET"], maintenance: "skip" }, h);
  assertEquals(skipped.status, 200);
});

// ---------- admin.ts ----------

Deno.test("requireAdmin: table membership, aal2 and roles", async () => {
  using t = createTestHarness();
  const opts = { name: "appeal-decide", methods: ["POST"] } as const;
  const h: Handler = async (ctx) =>
    ok({ role: (await requireAdmin(ctx, ["super_admin", "moderator"])).adminRole });

  // A claim saying admin is not enough: no admin_users row → forbidden.
  const claimOnly = t.db.addUser({ aal: "aal2", claim: { admin_role: "super_admin" } });
  assertEquals((await t.invoke(opts, h, { body: {}, user: claimOnly })).error?.code, "forbidden");

  const aal1 = t.db.addUser({ aal: "aal1", adminRole: "moderator" });
  assertEquals((await t.invoke(opts, h, { body: {}, user: aal1 })).error?.code, "mfa_required");

  const wrongRole = t.db.addUser({ aal: "aal2", adminRole: "finance" });
  assertEquals((await t.invoke(opts, h, { body: {}, user: wrongRole })).error?.code, "forbidden");

  const inactive = t.db.addUser({ aal: "aal2" });
  t.db.addAdmin(inactive.id, "super_admin", false);
  assertEquals((await t.invoke(opts, h, { body: {}, user: inactive })).error?.code, "forbidden");

  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  const res = await t.invoke(opts, h, { body: {}, user: admin });
  assertEquals(res.status, 200);
  assertEquals(res.data, { role: "moderator" });
  assertEquals(res.logLine?.["user_type"], "admin");
  assertEquals(t.db.rateLimitHits.get(`admin-*:admin_user:${admin.id}`), 1);
});

// ---------- flags.ts ----------

Deno.test("flags: kill switches are inverted, feature flags are not, missing rows are false", async () => {
  using t = createTestHarness();
  const ctx = t.context();
  assertEquals(await isKilled(ctx, "kill_code_reveal"), false);
  assertEquals(await apiErrorCode(requireFlag(ctx, "boost")), "feature_disabled");
  assertEquals(await messageFlagAllows(ctx, null), true);
  assertEquals(await messageFlagAllows(ctx, "ntf_marketing"), false);
  assertEquals(await messageFlagAllows(ctx, "not_a_flag"), false);

  t.db.setTable("feature_flags", [
    { key: "kill_code_reveal", enabled: true },
    { key: "boost", enabled: true },
  ]);
  assertEquals(await apiErrorCode(requireNotKilled(ctx, "kill_code_reveal")), "feature_disabled");
  await requireFlag(ctx, "boost");
  // Missing kill-switch row: not killed (same as private.flag_enabled).
  assertEquals(await isKilled(ctx, "kill_affiliate"), false);
});

// ---------- turnstile.ts ----------

Deno.test("verifyTurnstile: pass, fail, missing token, provider down, missing secret", async () => {
  using t = createTestHarness();
  const ctx = t.context();
  let answer: Response | (() => never) = turnstileResponse(true);
  t.net.on("POST", TURNSTILE_VERIFY_URL, () => (typeof answer === "function" ? answer() : answer.clone()));

  const key = crypto.randomUUID();
  await verifyTurnstile(ctx, "XXXX.DUMMY.TOKEN.XXXX", { idempotencyKey: key });
  const form = new URLSearchParams(t.net.callsTo("siteverify")[0]?.bodyText);
  assertEquals(form.get("idempotency_key"), key);
  assertEquals(form.get("remoteip"), null);

  answer = turnstileResponse(false, ["invalid-input-response"]);
  assertEquals(await apiErrorCode(verifyTurnstile(ctx, "bad")), "validation_failed");
  assertEquals(await apiErrorCode(verifyTurnstile(ctx, undefined)), "validation_failed");

  answer = jsonResponse(503, {});
  assertEquals(await apiErrorCode(verifyTurnstile(ctx, "tok")), "dependency_unavailable");
  answer = () => {
    throw new TypeError("network down");
  };
  assertEquals(await apiErrorCode(verifyTurnstile(ctx, "tok")), "dependency_unavailable");
});

Deno.test("verifyTurnstile: no secret fails closed", async () => {
  using t = createTestHarness({ env: { TURNSTILE_SECRET_KEY: null } });
  assertEquals(await apiErrorCode(verifyTurnstile(t.context(), "tok")), "config_error");
  assertEquals(t.net.calls.length, 0);
});

// ---------- stripe.ts ----------

Deno.test("verifyStripeWebhook: accepts the signed raw body only", async () => {
  using _t = createTestHarness();
  const payload = JSON.stringify({
    id: "evt_1",
    object: "event",
    type: "invoice.paid",
    data: { object: {} },
  });
  const header = await stripeTestSignature(payload, TEST_STRIPE_WEBHOOK_SECRET);
  const event = await verifyStripeWebhook(payload, header);
  assertEquals(event.id, "evt_1");

  assertEquals(
    await apiErrorCode(verifyStripeWebhook(payload.replace("evt_1", "evt_2"), header)),
    "webhook_signature_invalid",
  );
  assertEquals(await apiErrorCode(verifyStripeWebhook(payload, null)), "webhook_signature_invalid");
  const stale = await stripeTestSignature(
    payload,
    TEST_STRIPE_WEBHOOK_SECRET,
    Math.floor(Date.now() / 1000) - 3600,
  );
  assertEquals(await apiErrorCode(verifyStripeWebhook(payload, stale)), "webhook_signature_invalid");
});

Deno.test("verifyStripeWebhook: missing secret fails closed", async () => {
  using _t = createTestHarness({ env: { STRIPE_WEBHOOK_SECRET: null } });
  assertEquals(await apiErrorCode(verifyStripeWebhook("{}", "t=1,v1=x")), "config_error");
});

Deno.test("stripeCall: sends the idempotency key and scrubs errors", async () => {
  using t = createTestHarness();
  t.net.on("POST", `${STRIPE_API}v1/customers`, () => jsonResponse(200, { id: "cus_1", object: "customer" }));
  const customer = await stripeCall((s) =>
    s.customers.create({ metadata: { business_id: "b1" } }, stripeRequestOptions("customer", "b1")),
  );
  assertEquals(customer.id, "cus_1");
  assertEquals(t.net.callsTo("/v1/customers")[0]?.headers.get("Idempotency-Key"), "stuco:customer:b1");

  t.net.on("POST", `${STRIPE_API}v1/refunds`, () => stripeErrorResponse(402, "card_error", "card_declined"));
  const error = await stripeCall((s) =>
    s.refunds.create({ charge: "ch_1" }, stripeRequestOptions("refund", "r1")),
  ).catch((e: unknown) => e);
  assert(error instanceof ApiError);
  assertEquals(error.code, "stripe_error");
  assertEquals(error.options.cause, "StripeCardError:card_declined");
  assertEquals(stripeErrorCode(new Error("x")), "unexpected_error");
});

Deno.test("stripe keys: live keys are refused outside production", () => {
  using _t = createTestHarness({ env: { STRIPE_SECRET_KEY: ["sk", "live", "0".repeat(24)].join("_") } });
  let thrown: unknown;
  try {
    stripeSecretKey();
  } catch (e) {
    thrown = e;
  }
  assert(thrown instanceof ConfigError);
});

// ---------- posthog.ts ----------

Deno.test("deletePosthogPerson: EU bulk delete by distinct id, failures are retryable", async () => {
  using t = createTestHarness();
  const analyticsId = crypto.randomUUID();
  let status = 202;
  t.net.on("POST", POSTHOG_EU_API, () =>
    jsonResponse(status, { persons_found: 1, persons_queued_for_deletion: 1 }),
  );
  assertEquals(await deletePosthogPerson(analyticsId), { personsFound: 1 });
  const call = t.net.calls[0];
  assertEquals(call?.url, "https://eu.posthog.com/api/projects/12345/persons/bulk_delete/");
  assertEquals(JSON.parse(call?.bodyText ?? "{}"), {
    distinct_ids: [analyticsId],
    delete_events: true,
    delete_recordings: true,
  });
  status = 500;
  assertEquals(await apiErrorCode(deletePosthogPerson(analyticsId)), "dependency_unavailable");
  status = 403;
  assertEquals(await apiErrorCode(deletePosthogPerson(analyticsId)), "internal_error");
  assertEquals(await apiErrorCode(deletePosthogPerson("not-a-uuid")), "internal_error");
});

// ---------- crypto.ts ipHash / env.ts ----------

Deno.test("ipHash: salted, opaque, IPv6 bucketed by /64", async () => {
  using t = createTestHarness();
  const a = await ipHash(t.context("x", { ip: "203.0.113.7" }));
  const b = await ipHash(t.context("x", { ip: "203.0.113.8" }));
  const v6a = await ipHash(t.context("x", { ip: "2001:db8:1:2:aaaa::1" }));
  const v6b = await ipHash(t.context("x", { ip: "2001:db8:1:2:bbbb::9" }));
  assertMatch(a, /^[0-9a-f]{64}$/);
  assertNotEquals(a, b);
  assertEquals(v6a, v6b);
  assertEquals(ipBucket("::ffff:203.0.113.7"), "v4:203.0.113.7");
  assertEquals(ipBucket("not an ip"), null);
  assertEquals(await ipHash(t.context("x", { ip: "::ffff:203.0.113.7" })), a);
});

Deno.test("clientIp: a forged X-Forwarded-For prefix cannot change the bucket", async () => {
  using t = createTestHarness();
  const real = await ipHash(t.context("x", { ip: "203.0.113.7" }));
  // The caller writes anything it likes to the left; the gateway appends what it saw.
  assertEquals(await ipHash(t.context("x", { ip: "198.51.100.1, 203.0.113.7" })), real);
  assertEquals(await ipHash(t.context("x", { ip: "garbage,, 10.9.8.7 , 203.0.113.7" })), real);
  assertEquals(
    clientIp(new Request("https://x.test", { headers: { "X-Real-IP": " 203.0.113.9 " } })),
    "203.0.113.9",
  );
  assertEquals(clientIp(new Request("https://x.test")), null);
});

Deno.test("clientIp: TRUSTED_PROXY_HOPS picks the entry that many places from the right", async () => {
  {
    using _t = createTestHarness({ env: { TRUSTED_PROXY_HOPS: "2" } });
    const req = new Request("https://x.test", {
      headers: { "X-Forwarded-For": "198.51.100.1, 203.0.113.7, 10.0.0.1" },
    });
    assertEquals(clientIp(req), "203.0.113.7");
    const short = new Request("https://x.test", { headers: { "X-Forwarded-For": "203.0.113.7" } });
    assertEquals(clientIp(short), "203.0.113.7");
  }
  {
    using t = createTestHarness({ env: { TRUSTED_PROXY_HOPS: "zero" } });
    await assertRejects(() => ipHash(t.context("x", { ip: "203.0.113.7" })), ConfigError);
  }
});

Deno.test("ipHash: a short or missing salt fails closed", async () => {
  using t = createTestHarness({ env: { RATE_LIMIT_IP_SALT: "short" } });
  await assertRejects(() => ipHash(t.context("x", { ip: "203.0.113.7" })), ConfigError);
});

Deno.test("webUrl: https origin only (http only when local)", () => {
  {
    using _t = createTestHarness({ env: { WEB_URL: "https://stuco.app/" } });
    assertEquals(webUrl(), "https://stuco.app");
  }
  {
    using _t = createTestHarness({ env: { WEB_URL: "http://localhost:3000" } });
    let thrown: unknown;
    try {
      webUrl();
    } catch (e) {
      thrown = e;
    }
    assert(thrown instanceof ConfigError);
  }
  {
    using _t = createTestHarness({ env: { WEB_URL: "http://localhost:3000", STUCO_ENV: "local" } });
    assertEquals(webUrl(), "http://localhost:3000");
  }
});

Deno.test(
  "withIdempotency: an in-flight same-key duplicate waits and replays; the action runs once",
  async () => {
    using t = createTestHarness();
    const student = t.db.addUser({ claim: { roles: ["student"] } });
    const key = crypto.randomUUID();
    const gate = deferred();
    let n = 0;
    t.db.onRpc("redeem_offer", async (args) => {
      n += 1;
      await gate.promise;
      return { redemption_id: `r${n}`, offer_id: args["p_offer"] };
    });
    const request = { body: { offer_id: OFFER }, user: student, idempotencyKey: key };
    const first = t.invoke(sampleOptions, sampleHandler, request);
    const second = t.invoke(sampleOptions, sampleHandler, request);
    await until(() => t.db.rpcCalls("svc_idempotency_claim").length >= 3);
    gate.resolve();
    const results = await Promise.all([first, second]);
    assertEquals(t.db.rpcCalls("redeem_offer").length, 1);
    for (const res of results) {
      assertEquals(res.status, 200);
      assertEquals(res.data, { redemption_id: "r1", offer_id: OFFER });
    }
    assertEquals(results.filter((r) => r.meta?.replayed === true).length, 1);
    // The rate limit is counted once: the waiting duplicate never reached the action.
    assertEquals([...t.db.rateLimitHits.values()], [1]);
  },
);

Deno.test(
  "withIdempotency: a duplicate still in flight after the wait is a retryable in_progress 409",
  async () => {
    using t = createTestHarness({ idempotencyWait: { totalMs: 10, stepMs: 2 } });
    const student = t.db.addUser({ claim: { roles: ["student"] } });
    const key = crypto.randomUUID();
    const gate = deferred();
    t.db.onRpc("redeem_offer", async () => {
      await gate.promise;
      return { redemption_id: "r1" };
    });
    const request = { body: { offer_id: OFFER }, user: student, idempotencyKey: key };
    const first = t.invoke(sampleOptions, sampleHandler, request);
    await until(() => t.db.rpcCalls("redeem_offer").length === 1);
    const busy = await t.invoke(sampleOptions, sampleHandler, request);
    assertEquals(busy.status, 409);
    assertEquals(busy.error?.code, "idempotency_conflict");
    assertEquals(busy.error?.details, { in_progress: true });
    assertEquals(busy.headers.get("Retry-After"), "2");
    gate.resolve();
    assertEquals((await first).status, 200);
    // The refusal was never stored: the same key now replays the first request's result.
    const retry = await t.invoke(sampleOptions, sampleHandler, request);
    assertEquals(retry.data, { redemption_id: "r1" });
    assertEquals(retry.meta?.replayed, true);
    assertEquals(t.db.rpcCalls("redeem_offer").length, 1);
  },
);

Deno.test(
  "withIdempotency: another body against a pending claim is idempotency_conflict at once",
  async () => {
    using t = createTestHarness();
    const student = t.db.addUser({ claim: { roles: ["student"] } });
    const key = crypto.randomUUID();
    t.db.idempotency.set(`sample-action|${key}`, {
      user: student.id,
      hash: "0".repeat(64),
      status: null,
      response: null,
    });
    const res = await t.invoke(sampleOptions, sampleHandler, {
      body: { offer_id: OFFER },
      user: student,
      idempotencyKey: key,
    });
    assertEquals(res.status, 409);
    assertEquals(res.error?.code, "idempotency_conflict");
    assertEquals(res.error?.details, undefined);
    assertEquals(t.db.rpcCalls("redeem_offer").length, 0);
  },
);

Deno.test(
  "withIdempotency: a 5xx or a 429 releases the claim, so a retry runs the action again",
  async () => {
    using t = createTestHarness();
    const student = t.db.addUser({ claim: { roles: ["student"] } });
    const key = crypto.randomUUID();
    let calls = 0;
    t.db.onRpc("redeem_offer", () => {
      calls += 1;
      if (calls === 1) throw new SqlError("XX000", "boom", null, 500);
      return { redemption_id: "r2" };
    });
    const request = { body: { offer_id: OFFER }, user: student, idempotencyKey: key };
    const failed = await t.invoke(sampleOptions, sampleHandler, request);
    assertEquals(failed.status, 500);
    assertEquals(t.db.idempotency.size, 0);
    assertEquals(t.db.rpcCalls("svc_idempotency_release").length, 1);
    const retry = await t.invoke(sampleOptions, sampleHandler, request);
    assertEquals(retry.status, 200);
    assertEquals(retry.data, { redemption_id: "r2" });
    assertEquals(t.db.idempotency.get(`sample-action|${key}`)?.status, 200);
  },
);

Deno.test("withIdempotency: a stored 4xx completes the claim and is replayed", async () => {
  using t = createTestHarness();
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  const key = crypto.randomUUID();
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("location_stale");
  });
  const request = { body: { offer_id: OFFER }, user: student, idempotencyKey: key };
  const first = await t.invoke(sampleOptions, sampleHandler, request);
  const again = await t.invoke(sampleOptions, sampleHandler, request);
  assertEquals(first.error?.code, "location_stale");
  assertEquals(again.error?.code, "location_stale");
  assertEquals(t.db.rpcCalls("redeem_offer").length, 1);
  assertEquals(t.db.rpcCalls("svc_idempotency_release").length, 0);
});
