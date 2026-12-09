// Deno tests for the Stage G API conventions in the harness (founder decisions 2026-12-08 §3.2,
// D74–D76; integration rulings R9–R11): UTC `Z` timestamps, replayed errors with
// `meta.replayed`, guest idempotency scope, 413 `payload_too_large`, 403 `reauth_required`,
// over-limit copy, and the optional Stage G environment getters.

import { assert, assertEquals, assertFalse, assertMatch, assertThrows } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { optionalUser } from "./auth.ts";
import { ipHash } from "./crypto.ts";
import { rpc, serviceClient } from "./db.ts";
import {
  cloudinaryConfig,
  ConfigError,
  googlePlacesKey,
  posthogProjectApiKey,
  resendWebhookSecret,
  revalidateSecret,
  sentryDsn,
} from "./env.ts";
import { ApiError } from "./errors.ts";
import type { Handler, ServeOptions } from "./http.ts";
import {
  guestIdempotencyScope,
  guestStoredKey,
  IDEMPOTENCY_STALE_CLAIM_S,
  IDEMPOTENCY_WAIT,
  requestHash,
  withIdempotency,
} from "./idempotency.ts";
import { enforceRateLimit } from "./rate-limit.ts";
import { requireFreshReauth } from "./reauth.ts";
import { ok } from "./result.ts";
import { parseBody } from "./validate.ts";
import { createTestHarness, sqlError, TEST_SENTRY_DSN } from "./testing/mod.ts";
import { z } from "zod";

const Req = z.object({ n: z.number().int().optional() });

// ---------- Timestamps and replayed errors ----------

const tsOptions = { name: "ts-sample", methods: ["POST"] } as const satisfies ServeOptions;
const tsHandler: Handler = async (ctx) => {
  const user = await optionalUser(ctx);
  return withIdempotency(ctx, { userId: user?.id ?? null }, async () => {
    await parseBody(ctx, Req);
    return ok(await rpc(serviceClient(ctx), "sample_rpc", {}));
  });
};

Deno.test("timestamps: success data is sent and stored as UTC Z with microseconds kept", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("sample_rpc", {
    at: "2027-09-20T11:02:07.412345+00:00",
    local: "2027-09-20T12:02:07+01:00",
    nested: [{ when: "2027-01-01T00:30:00+01:00" }],
    date: "2027-09-20",
    text: "hello 2027-09-20T11:00:00+00:00",
  });
  const key = crypto.randomUUID();
  const first = await t.invoke(tsOptions, tsHandler, { body: {}, user, idempotencyKey: key });
  const expected = {
    at: "2027-09-20T11:02:07.412345Z",
    local: "2027-09-20T11:02:07Z",
    nested: [{ when: "2026-12-31T23:30:00Z" }],
    date: "2027-09-20",
    text: "hello 2027-09-20T11:00:00+00:00",
  };
  assertEquals(first.data, expected);
  assertMatch(first.meta?.server_time ?? "", /Z$/);
  // Stored already normalised, so the replay is identical.
  const stored = t.db.idempotency.get(`ts-sample|${key}`);
  assertEquals(stored?.response, { data: expected });
  const replay = await t.invoke(tsOptions, tsHandler, { body: {}, user, idempotencyKey: key });
  assertEquals(replay.data, expected);
  assertEquals(replay.meta?.replayed, true);
});

Deno.test("replayed errors keep their stored status and carry meta.replayed = true", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("sample_rpc", () => {
    throw sqlError("cooldown", { available_again_at: "2027-09-20T12:06:00+01:00" });
  });
  const key = crypto.randomUUID();
  const first = await t.invoke(tsOptions, tsHandler, { body: {}, user, idempotencyKey: key });
  assertEquals(first.status, 422);
  assertEquals(first.error?.code, "cooldown");
  assertEquals(first.error?.details, { available_again_at: "2027-09-20T11:06:00Z" });
  assertEquals(first.meta, null);
  assertEquals(first.logLine?.["replayed"], false);

  const again = await t.invoke(tsOptions, tsHandler, { body: {}, user, idempotencyKey: key });
  assertEquals(again.status, 422);
  assertEquals(again.error?.code, "cooldown");
  assertEquals(again.error?.details, { available_again_at: "2027-09-20T11:06:00Z" });
  assertEquals(again.error?.message, first.error?.message);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.meta?.request_id, again.headers.get("X-Request-Id"));
  assertMatch(again.meta?.server_time ?? "", /Z$/);
  assertEquals(again.logLine?.["replayed"], true);
  assertEquals(t.db.rpcCalls("sample_rpc").length, 1);
  // A replay is a 4xx: never reported to Sentry, never released.
  assertEquals(t.db.rpcCalls("svc_idempotency_release").length, 0);
});

Deno.test("a replayed error keeps the stored status even if the catalogue status changed", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  const key = crypto.randomUUID();
  // Stored before a catalogue move (e.g. slug_taken 422 → 409, D74): the replay keeps 422.
  t.db.idempotency.set(`ts-sample|${key}`, {
    user: user.id,
    hash: await requestHash({}),
    status: 422,
    response: { error: { code: "slug_taken", message: "Taken.", retry_after: null } },
  });
  const res = await t.invoke(tsOptions, tsHandler, { body: {}, user, idempotencyKey: key });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "slug_taken");
  assertEquals(res.meta?.replayed, true);
});

// ---------- Guest idempotency scope (R9) ----------

const guestOptions = { name: "guest-sample", methods: ["POST"] } as const satisfies ServeOptions;
let guestRuns = 0;
const guestHandler: Handler = (ctx) =>
  withIdempotency(ctx, { guest: true }, () => {
    guestRuns += 1;
    return Promise.resolve(ok({ run: guestRuns }));
  });

const INSTALL_A = "inst-aaaaaaaa-1111-4a7b-8c9d";
const INSTALL_B = "inst-bbbbbbbb-2222-4a7b-8c9d";

Deno.test("guest scope: two guests with the same key and body each run once", async () => {
  using t = createTestHarness();
  guestRuns = 0;
  const key = crypto.randomUUID();
  const a = await t.invoke(guestOptions, guestHandler, {
    body: { x: 1 },
    idempotencyKey: key,
    headers: { "X-Stuco-Installation": INSTALL_A },
  });
  const b = await t.invoke(guestOptions, guestHandler, {
    body: { x: 1 },
    idempotencyKey: key,
    headers: { "X-Stuco-Installation": INSTALL_B },
  });
  assertEquals([a.data, b.data], [{ run: 1 }, { run: 2 }]);
  assertEquals(b.meta?.replayed, undefined);
  // The same installation replays its own result.
  const again = await t.invoke(guestOptions, guestHandler, {
    body: { x: 1 },
    idempotencyKey: key,
    headers: { "X-Stuco-Installation": INSTALL_A },
  });
  assertEquals(again.data, { run: 1 });
  assertEquals(again.meta?.replayed, true);
  assertEquals(guestRuns, 2);
  // Stored as g1.<sha256>, user null; the raw key and installation ids are never sent to SQL.
  const keys = [...t.db.idempotency.keys()];
  assertEquals(keys.length, 2);
  for (const k of keys) assertMatch(k, /^guest-sample\|g1\.[0-9a-f]{64}$/);
  for (const value of t.db.idempotency.values()) assertEquals(value.user, null);
  const sent = JSON.stringify(t.db.calls);
  assertFalse(sent.includes(INSTALL_A));
  assertFalse(sent.includes(INSTALL_B));
  assertFalse(sent.includes(key));
  for (const call of t.db.rpcCalls("svc_idempotency_claim")) assertEquals(call.args["p_user"], null);
  t.logs.assertNotContains(INSTALL_A, INSTALL_B);
});

Deno.test("guest scope: no or malformed installation header falls back to the IP hash", async () => {
  using t = createTestHarness();
  guestRuns = 0;
  const key = crypto.randomUUID();
  const one = await t.invoke(guestOptions, guestHandler, {
    body: {},
    idempotencyKey: key,
    ip: "203.0.113.10",
  });
  const two = await t.invoke(guestOptions, guestHandler, {
    body: {},
    idempotencyKey: key,
    ip: "198.51.100.20",
  });
  assertEquals([one.data, two.data], [{ run: 1 }, { run: 2 }]);
  const same = await t.invoke(guestOptions, guestHandler, {
    body: {},
    idempotencyKey: key,
    ip: "203.0.113.10",
    headers: { "X-Stuco-Installation": "bad value with spaces!" },
  });
  assertEquals(same.data, { run: 1 });
  assertEquals(same.meta?.replayed, true);

  const ctxIp = t.context("guest-sample", { ip: "203.0.113.10" });
  const ctxBad = t.context("guest-sample", {
    ip: "203.0.113.10",
    headers: { "X-Stuco-Installation": "a b" },
  });
  const ctxInst = t.context("guest-sample", {
    ip: "203.0.113.10",
    headers: { "X-Stuco-Installation": INSTALL_A },
  });
  const scope = await guestIdempotencyScope(ctxIp);
  assertMatch(scope, /^[0-9a-f]{64}$/);
  assertEquals(await guestIdempotencyScope(ctxBad), scope);
  assert((await guestIdempotencyScope(ctxInst)) !== scope);
  assertFalse(scope.includes(await ipHash(ctxIp)));
  const stored = await guestStoredKey(scope, key);
  assertEquals(stored.length, 67);
});

Deno.test("guest scope: a missing salt fails closed (500), never an unscoped key", async () => {
  using t = createTestHarness({ env: { RATE_LIMIT_IP_SALT: null } });
  const res = await t.invoke(guestOptions, guestHandler, { body: {}, ip: "203.0.113.10" });
  assertEquals(res.status, 500);
  assertEquals(t.db.idempotency.size, 0);
});

Deno.test("idempotency constants come from @stuco/core (D75)", () => {
  assertEquals(IDEMPOTENCY_STALE_CLAIM_S, 300);
  // The harness shortens the wait for tests; outside a harness it is the 8 s constant.
  assert(IDEMPOTENCY_WAIT.stepMs > 0);
});

// ---------- 413 payload_too_large ----------

Deno.test("an oversized body is 413 payload_too_large and nothing is stored", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("sample_rpc", {});
  const big = JSON.stringify({ n: 1, pad: "x".repeat(64 * 1024) });
  const res = await t.invoke(tsOptions, tsHandler, { body: big, user });
  assertEquals(res.status, 413);
  assertEquals(res.error?.code, "payload_too_large");
  assertEquals(res.error?.message, "That's too much to send in one go. Try a smaller file or shorter text.");
  assertEquals(res.error?.details, undefined);
  assertEquals(t.db.idempotency.size, 0);
  assertEquals(t.db.rpcCalls("svc_idempotency_claim").length, 0);

  // Chunked (no Content-Length).
  const chunk = new TextEncoder().encode("x".repeat(16 * 1024));
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1;
      controller.enqueue(chunk);
      if (pulled > 20) controller.close();
    },
  });
  const req = new Request("http://127.0.0.1:54321/functions/v1/ts-sample", {
    method: "POST",
    body: stream,
    headers: {
      Authorization: `Bearer ${user.jwt}`,
      "Idempotency-Key": crypto.randomUUID(),
      "X-Stuco-Client": "student-ios/1.0.0",
    },
  });
  const chunked = await t.invoke(tsOptions, tsHandler, req);
  assertEquals(chunked.status, 413);
  assertEquals(chunked.error?.code, "payload_too_large");
  assert(pulled < 20, "stopped reading once over the limit");
  assertEquals(t.db.idempotency.size, 0);
});

// ---------- 403 reauth_required ----------

Deno.test("requireFreshReauth refuses with 403 reauth_required and the catalogue copy", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  const ctx = t.context("account-delete");
  let thrown: unknown;
  try {
    await requireFreshReauth(ctx, user.id, undefined);
  } catch (error) {
    thrown = error;
  }
  assert(thrown instanceof ApiError);
  assertEquals(thrown.code, "reauth_required");
  const reauthOptions = { name: "reauth-sample", methods: ["POST"] } as const satisfies ServeOptions;
  const res = await t.invoke(reauthOptions, () => Promise.reject(thrown), { body: {} });
  assertEquals(res.status, 403);
  assertEquals(res.error?.message, "For your security, please sign in again to continue.");
});

// ---------- Over-limit copy (D76) ----------

Deno.test("rate limit: overLimitMessage replaces the catalogue copy", async () => {
  using t = createTestHarness();
  const limitOptions = {
    name: "privacy-complaint-submit",
    methods: ["POST"],
  } as const satisfies ServeOptions;
  const limited: Handler = async (ctx) => {
    await enforceRateLimit(ctx, "privacy-complaint-submit.ip", await ipHash(ctx));
    return ok({});
  };
  const hash = await ipHash(t.context("privacy-complaint-submit", { ip: "203.0.113.10" }));
  t.db.rateLimitHits.set(
    rateLimitKey("privacy-complaint-submit.ip", hash),
    RATE_LIMITS["privacy-complaint-submit.ip"].max,
  );
  const res = await t.invoke(limitOptions, limited, { body: {}, ip: "203.0.113.10" });
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(res.error?.message.includes("privacy@stuco.app"));
  assert(res.headers.get("Retry-After") !== null);

  // A rule without its own copy keeps the catalogue message.
  const plain: Handler = async (ctx) => {
    await enforceRateLimit(ctx, "redeem-swipe", "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d");
    return ok({});
  };
  t.db.rateLimitHits.set(
    rateLimitKey("redeem-swipe", "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"),
    RATE_LIMITS["redeem-swipe"].max,
  );
  const other = await t.invoke(limitOptions, plain, { body: {} });
  assertEquals(other.status, 429);
  assertFalse(other.error?.message.includes("privacy@stuco.app") ?? true);
});

// ---------- Stage G environment getters ----------

Deno.test("env: Stage G getters are optional at boot and fail closed where used", () => {
  {
    using _t = createTestHarness();
    assertEquals(sentryDsn(), null);
    assertEquals(posthogProjectApiKey(), null);
    assertEquals(googlePlacesKey(), null);
    assertEquals(cloudinaryConfig(), null);
    assertThrows(() => revalidateSecret(), ConfigError);
    assertThrows(() => resendWebhookSecret(), ConfigError);
  }
  {
    using _t = createTestHarness({
      env: {
        SENTRY_DSN: TEST_SENTRY_DSN,
        POSTHOG_PROJECT_API_KEY: `phc_${"0".repeat(20)}`,
        GOOGLE_PLACES_API_KEY: `AIza${"0".repeat(35)}`,
        CLOUDINARY_CLOUD_NAME: "stuco-test",
        CLOUDINARY_API_KEY: "123456789012345",
        CLOUDINARY_API_SECRET: "0".repeat(27),
        REVALIDATE_SECRET: "r".repeat(32),
        RESEND_WEBHOOK_SECRET: `whsec_${"A".repeat(32)}`,
      },
    });
    assertEquals(sentryDsn(), TEST_SENTRY_DSN);
    assert(posthogProjectApiKey() !== null);
    assert(googlePlacesKey() !== null);
    assertEquals(cloudinaryConfig()?.cloudName, "stuco-test");
    assertEquals(revalidateSecret().length, 32);
    assert(resendWebhookSecret().startsWith("whsec_"));
  }
  {
    using _t = createTestHarness({
      env: {
        SENTRY_DSN: "https://nope",
        POSTHOG_PROJECT_API_KEY: "phx_wrongkind000000000000",
        CLOUDINARY_CLOUD_NAME: "stuco-test",
        CLOUDINARY_API_KEY: "not-digits",
        CLOUDINARY_API_SECRET: "0".repeat(27),
        REVALIDATE_SECRET: "short",
        RESEND_WEBHOOK_SECRET: "not-a-secret",
      },
    });
    assertEquals(sentryDsn(), null);
    assertEquals(posthogProjectApiKey(), null);
    assertEquals(cloudinaryConfig(), null);
    assertThrows(() => revalidateSecret(), ConfigError);
    assertThrows(() => resendWebhookSecret(), ConfigError);
  }
});
