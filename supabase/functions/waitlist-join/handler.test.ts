// Unit tests for `waitlist-join` (API Appendix A §A11; Flow 27). The svc_* RPCs, Cloudflare
// Turnstile and PostHog are stubbed; nothing leaves the process.

import { assert, assertEquals, assertMatch } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { POSTHOG_CAPTURE_URL } from "../_shared/analytics.ts";
import { ipHash } from "../_shared/crypto.ts";
import { TURNSTILE_VERIFY_URL } from "../_shared/turnstile.ts";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  type TestHarness,
  type TestUser,
  turnstileResponse,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const WAITLIST = "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a";
const CITY = "5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
const ANALYTICS_ID = "9e8d7c6b-5a49-4382-9176-0a1b2c3d4e5f";
const EMAIL = "Sam.Taylor@Example.org";
const CITY_NAME = "Exeter Riverside";
const BUSINESS_NAME = "Riverside Roasters";
const REASON = "Best flat white I have ever had";
const TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
const IP = "203.0.113.42";
const INSTALL_A = "inst-aaaa-1111-2222";
const INSTALL_B = "inst-bbbb-3333-4444";
const WEB = "web/2027.09.1";
const PHC = `phc_${"0".repeat(24)}`;

const guestJoin = { action: "join", city_name: CITY_NAME, email: EMAIL, captcha_token: TOKEN };

interface JoinResult {
  created?: boolean;
  launch_alert?: boolean;
  city_slug?: string | null;
  city_name?: string;
}

function stubJoin(t: TestHarness, r: JoinResult = {}) {
  t.db.onRpc("svc_waitlist_join", () => ({
    waitlist_id: WAITLIST,
    created: r.created ?? true,
    city_id: null,
    city_name: r.city_name ?? CITY_NAME,
    city_slug: r.city_slug ?? null,
    consent_recorded: false,
    launch_alert: r.launch_alert ?? false,
  }));
}

function stubTurnstile(t: TestHarness, response: () => Response = () => turnstileResponse(true)) {
  t.net.on("POST", TURNSTILE_VERIFY_URL, () => response());
}

/** A signed-in student with a profile row. */
function student(t: TestHarness, status = "active"): TestUser {
  const user = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.setTable("profiles", [...t.db.table("profiles"), { id: user.id, status }]);
  return user;
}

function fields(res: { error: { details?: Record<string, unknown> } | null }): string[] {
  return Object.keys((res.error?.details?.["fields"] as object | undefined) ?? {}).sort();
}

// ---------- Guests ----------

Deno.test(
  "waitlist-join: guest join → CAPTCHA verified, service RPC with the lower-cased email",
  async () => {
    using t = createTestHarness();
    stubJoin(t);
    stubTurnstile(t);
    const key = crypto.randomUUID();
    const res = await t.invoke(options, handler, {
      body: guestJoin,
      ip: IP,
      client: WEB,
      idempotencyKey: key,
      headers: { "X-Stuco-Installation": INSTALL_A },
    });
    assertEquals(res.status, 201);
    assertEquals(res.data, {
      action: "join",
      already_joined: false,
      city_name: CITY_NAME,
      city_slug: null,
      launch_alert: false,
    });
    const call = t.db.rpcCalls("svc_waitlist_join")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, {
      p_user: null,
      p_email: EMAIL.toLowerCase(),
      p_city_id: null,
      p_city_name: CITY_NAME,
      p_alert_opt_in: false,
      p_consent_version: null,
      p_source: "web",
      p_general_updates_opt_in: false,
    });
    // Turnstile: one call, the token only (no IP, no Idempotency-Key).
    const verify = t.net.callsTo("challenges.cloudflare.com");
    assertEquals(verify.length, 1);
    const form = new URLSearchParams(verify[0]?.bodyText);
    assertEquals(form.get("response"), TOKEN);
    assertEquals(form.has("remoteip"), false);
    assertEquals(form.has("idempotency_key"), false);
    assert(!verify[0]?.bodyText.includes(key));
    // Guests are never logged with an entity id.
    assertEquals(res.logLine?.["entity_id"], null);
    assertEquals(res.logLine?.["user_type"], "anon");
    t.logs.assertNotContains(EMAIL, EMAIL.toLowerCase(), CITY_NAME, TOKEN, IP, INSTALL_A);
  },
);

Deno.test(
  "waitlist-join: guest stored key is g1. + 64 hex and never the raw key or installation id",
  async () => {
    using t = createTestHarness();
    stubJoin(t);
    stubTurnstile(t);
    const key = crypto.randomUUID();
    await t.invoke(options, handler, {
      body: guestJoin,
      ip: IP,
      idempotencyKey: key,
      headers: { "X-Stuco-Installation": INSTALL_A },
    });
    const stored = [...t.db.idempotency.keys()];
    assertEquals(stored.length, 1);
    const storedKey = stored[0]?.split("|")[1] ?? "";
    assertMatch(storedKey, /^g1\.[0-9a-f]{64}$/);
    assert(!storedKey.includes(key) && !storedKey.includes(INSTALL_A));
    assertEquals(t.db.idempotency.get(stored[0] ?? "")?.user, null);
  },
);

Deno.test("waitlist-join: guest without email or CAPTCHA token → 422 on both, nothing spent", async () => {
  using t = createTestHarness();
  stubJoin(t);
  stubTurnstile(t);
  const res = await t.invoke(options, handler, { body: { action: "join", city_name: CITY_NAME }, ip: IP });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  assertEquals(fields(res), ["captcha_token", "email"]);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 0);
});

Deno.test("waitlist-join: failed CAPTCHA → 422; Turnstile down → 503 and the key is released", async () => {
  {
    using t = createTestHarness();
    stubJoin(t);
    stubTurnstile(t, () => turnstileResponse(false, ["invalid-input-response"]));
    const res = await t.invoke(options, handler, { body: guestJoin, ip: IP });
    assertEquals(res.status, 422);
    assertEquals(fields(res), ["captcha_token"]);
    assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 0);
  }
  {
    using t = createTestHarness();
    stubJoin(t);
    let down = true;
    stubTurnstile(t, () => (down ? jsonResponse(502, {}) : turnstileResponse(true)));
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, { body: guestJoin, ip: IP, idempotencyKey: key });
    assertEquals(first.status, 503);
    assertEquals(first.error?.code, "dependency_unavailable");
    assertEquals(t.db.idempotency.size, 0); // released: a retry runs again
    down = false;
    const retry = await t.invoke(options, handler, { body: guestJoin, ip: IP, idempotencyKey: key });
    assertEquals(retry.status, 201);
    assertEquals(retry.meta?.replayed, undefined);
    assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 1);
  }
});

Deno.test("waitlist-join: a guest never learns whether the email was already on the list", async () => {
  using t = createTestHarness();
  stubJoin(t, { created: false, launch_alert: true });
  stubTurnstile(t);
  const res = await t.invoke(options, handler, { body: guestJoin, ip: IP });
  assertEquals(res.status, 201);
  assertEquals(res.data, {
    action: "join",
    already_joined: false,
    city_name: CITY_NAME,
    city_slug: null,
    launch_alert: false,
  });
});

Deno.test(
  "waitlist-join: the general-updates box is passed to SQL and needs no consent_version (OQ-GAP-115)",
  async () => {
    using t = createTestHarness();
    stubJoin(t);
    stubTurnstile(t);
    const res = await t.invoke(options, handler, {
      body: { ...guestJoin, general_updates_opt_in: true },
      ip: IP,
    });
    assertEquals(res.status, 201);
    const args = t.db.rpcCalls("svc_waitlist_join")[0]?.args;
    assertEquals(args?.["p_general_updates_opt_in"], true);
    assertEquals(args?.["p_alert_opt_in"], false);
    assertEquals(args?.["p_consent_version"], null);
  },
);

Deno.test("waitlist-join: ticked box without consent_version → 422 on that field", async () => {
  using t = createTestHarness();
  stubJoin(t);
  stubTurnstile(t);
  const res = await t.invoke(options, handler, {
    body: { ...guestJoin, launch_alert_opt_in: true },
    ip: IP,
  });
  assertEquals(res.status, 422);
  assertEquals(fields(res), ["consent_version"]);
  const okRes = await t.invoke(options, handler, {
    body: { ...guestJoin, launch_alert_opt_in: true, consent_version: "waitlist-1.0" },
    ip: IP,
  });
  assertEquals(okRes.status, 201);
  assertEquals((okRes.data as { launch_alert: boolean }).launch_alert, true);
  const args = t.db.rpcCalls("svc_waitlist_join")[0]?.args;
  assertEquals(args?.["p_alert_opt_in"], true);
  assertEquals(args?.["p_consent_version"], "waitlist-1.0");
});

Deno.test(
  "waitlist-join: join without a city → 422; a known city id is passed without the name",
  async () => {
    using t = createTestHarness();
    const me = student(t);
    stubJoin(t);
    const missing = await t.invoke(options, handler, { body: { action: "join" }, user: me });
    assertEquals(missing.status, 422);
    assertEquals(fields(missing), ["city_name"]);
    await t.invoke(options, handler, {
      body: { action: "join", city_id: CITY, city_name: "ignored" },
      user: me,
    });
    const args = t.db.rpcCalls("svc_waitlist_join")[0]?.args;
    assertEquals(args?.["p_city_id"], CITY);
    assertEquals(args?.["p_city_name"], null);
  },
);

Deno.test(
  "waitlist-join: guest idempotency is isolated per installation, and per IP without one",
  async () => {
    using t = createTestHarness();
    stubJoin(t);
    stubTurnstile(t);
    const key = crypto.randomUUID();
    const send = (headers: Record<string, string>, ip = IP) =>
      t.invoke(options, handler, { body: guestJoin, ip, idempotencyKey: key, headers });

    const a = await send({ "X-Stuco-Installation": INSTALL_A });
    const b = await send({ "X-Stuco-Installation": INSTALL_B });
    assertEquals([a.status, b.status], [201, 201]);
    assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 2);

    const replay = await send({ "X-Stuco-Installation": INSTALL_A });
    assertEquals(replay.status, 201);
    assertEquals(replay.meta?.replayed, true);
    assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 2);
    // The replay re-verified nothing.
    assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 2);

    // No installation header: the salted IP hash scopes the key.
    await send({}, "198.51.100.7");
    await send({}, "198.51.100.8");
    assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 4);
  },
);

Deno.test("waitlist-join: guest rate limits are the IP hash and the hashed installation id", async () => {
  using t = createTestHarness();
  stubJoin(t);
  stubTurnstile(t);
  const key = crypto.randomUUID();
  const send = () =>
    t.invoke(options, handler, {
      body: guestJoin,
      ip: IP,
      idempotencyKey: key,
      headers: { "X-Stuco-Installation": INSTALL_A },
    });
  await send();
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("waitlist-join.ip", hash)), 1);
  const installKeys = [...t.db.rateLimitHits.keys()].filter((k) =>
    k.startsWith("waitlist-join:installation_hash:"),
  );
  assertEquals(installKeys.length, 1);
  assertMatch(installKeys[0] ?? "", /^waitlist-join:installation_hash:[0-9a-f]{64}$/);
  for (const k of t.db.rateLimitHits.keys()) assert(!k.includes(IP) && !k.includes(INSTALL_A));

  // A replay is not counted.
  const replay = await send();
  assertEquals(replay.meta?.replayed, true);
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("waitlist-join.ip", hash)), 1);

  // Over the installation limit → 429 with Retry-After, not stored.
  t.db.rateLimitHits.set(installKeys[0] ?? "", RATE_LIMITS["waitlist-join.installation"].max);
  const limited = await t.invoke(options, handler, {
    body: guestJoin,
    ip: IP,
    headers: { "X-Stuco-Installation": INSTALL_A },
  });
  assertEquals(limited.status, 429);
  assertEquals(limited.error?.code, "rate_limited");
  assert(Number(limited.headers.get("Retry-After")) > 0);
  assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 1);
});

Deno.test("waitlist-join: guest over the IP limit → 429 (no installation header)", async () => {
  using t = createTestHarness();
  stubJoin(t);
  stubTurnstile(t);
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  t.db.rateLimitHits.set(rateLimitKey("waitlist-join.ip", hash), RATE_LIMITS["waitlist-join.ip"].max);
  const res = await t.invoke(options, handler, { body: guestJoin, ip: IP });
  assertEquals(res.status, 429);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
  assertEquals(t.db.idempotency.size, 0);
});

Deno.test("waitlist-join: anonymous sessions and users without a profile are guests", async () => {
  using t = createTestHarness();
  stubJoin(t);
  stubTurnstile(t);
  const staffDevice = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  const noProfile = t.db.addUser({ claim: { roles: ["business_user"] } });
  for (const user of [staffDevice, noProfile]) {
    const res = await t.invoke(options, handler, {
      body: { action: "join", city_name: CITY_NAME },
      user,
      ip: IP,
    });
    assertEquals(res.status, 422);
    assertEquals(fields(res), ["captcha_token", "email"]);
  }
  const res = await t.invoke(options, handler, { body: guestJoin, user: staffDevice, ip: IP });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_waitlist_join")[0]?.args["p_user"], null);
});

// ---------- Students ----------

Deno.test(
  "waitlist-join: student join → no CAPTCHA, verified id, body email ignored, already_joined",
  async () => {
    using t = createTestHarness();
    const me = student(t);
    stubJoin(t, { created: false, launch_alert: true, city_slug: "exeter" });
    const res = await t.invoke(options, handler, {
      body: { action: "join", city_name: CITY_NAME, email: EMAIL },
      user: me,
    });
    assertEquals(res.status, 200);
    assertEquals(res.data, {
      action: "join",
      already_joined: true,
      city_name: CITY_NAME,
      city_slug: "exeter",
      launch_alert: true,
    });
    const args = t.db.rpcCalls("svc_waitlist_join")[0]?.args;
    assertEquals(args?.["p_user"], me.id);
    assertEquals(args?.["p_email"], null);
    assertEquals(args?.["p_source"], "student_app");
    assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
    assertEquals(res.logLine?.["entity_id"], WAITLIST);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("waitlist-join.user", me.id)), 1);
    t.logs.assertNotContains(EMAIL, CITY_NAME, me.jwt);
  },
);

Deno.test("waitlist-join: a new student entry is 201", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubJoin(t, { created: true });
  const res = await t.invoke(options, handler, { body: { action: "join", city_name: CITY_NAME }, user: me });
  assertEquals(res.status, 201);
  assertEquals((res.data as { already_joined: boolean }).already_joined, false);
});

Deno.test("waitlist-join: student over the per-user limit → 429; a replay is never limited", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubJoin(t);
  const key = crypto.randomUUID();
  const body = { action: "join", city_name: CITY_NAME };
  await t.invoke(options, handler, { body, user: me, idempotencyKey: key });
  t.db.rateLimitHits.set(rateLimitKey("waitlist-join.user", me.id), RATE_LIMITS["waitlist-join.user"].max);
  const replay = await t.invoke(options, handler, { body, user: me, idempotencyKey: key });
  assertEquals(replay.status, 201);
  assertEquals(replay.meta?.replayed, true);
  const limited = await t.invoke(options, handler, { body, user: me });
  assertEquals(limited.status, 429);
  assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 1);
});

Deno.test("waitlist-join: alert_off is 401 for guests and withdraws for students", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_waitlist_alert_withdraw", { waitlist_id: WAITLIST, launch_alert: false, changed: true });
  const body = { action: "alert_off", waitlist_id: WAITLIST };
  const guest = await t.invoke(options, handler, { body, ip: IP });
  assertEquals(guest.status, 401);
  assertEquals(guest.error?.code, "unauthenticated");
  assertEquals(t.db.idempotency.size, 0); // never stored

  const me = student(t);
  const res = await t.invoke(options, handler, { body, user: me, client: WEB });
  assertEquals(res.status, 200);
  assertEquals(res.data, { action: "alert_off", launch_alert: false });
  const call = t.db.rpcCalls("svc_waitlist_alert_withdraw")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_user: me.id, p_waitlist: WAITLIST, p_source: "web" });
  assertEquals(res.logLine?.["entity_id"], WAITLIST);
});

// ---------- Suggest a business ----------

Deno.test(
  "waitlist-join: suggest → guests need a CAPTCHA; 201 received; free text never logged",
  async () => {
    using t = createTestHarness();
    t.db.onRpc("svc_suggest_business", { status: "received", merged: true, has_place_id: true });
    stubTurnstile(t);
    const body = {
      action: "suggest",
      business_name: BUSINESS_NAME,
      google_place_id: "ChIJ2aB3cD4eF5gH6iJ7",
      city_id: CITY,
      reason: REASON,
    };
    const noToken = await t.invoke(options, handler, { body, ip: IP });
    assertEquals(noToken.status, 422);
    assertEquals(fields(noToken), ["captcha_token"]);

    const res = await t.invoke(options, handler, { body: { ...body, captcha_token: TOKEN }, ip: IP });
    assertEquals(res.status, 201);
    assertEquals(res.data, { action: "suggest", status: "received", merged: true });
    assertEquals(t.db.rpcCalls("svc_suggest_business")[0]?.args, {
      p_user: null,
      p_business_name: BUSINESS_NAME,
      p_google_place_id: "ChIJ2aB3cD4eF5gH6iJ7",
      p_city_id: CITY,
      p_reason: REASON,
      p_source: "student_app",
    });
    assertEquals(res.logLine?.["entity_id"], null);
    t.logs.assertNotContains(BUSINESS_NAME, REASON, TOKEN);
  },
);

Deno.test("waitlist-join: a student suggestion needs no CAPTCHA", async () => {
  using t = createTestHarness();
  const me = student(t);
  t.db.onRpc("svc_suggest_business", { status: "received", merged: false, has_place_id: false });
  const res = await t.invoke(options, handler, {
    body: { action: "suggest", business_name: BUSINESS_NAME },
    user: me,
  });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_suggest_business")[0]?.args["p_user"], me.id);
  assertEquals(t.db.rpcCalls("svc_suggest_business")[0]?.args["p_google_place_id"], null);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
});

// ---------- Errors ----------

Deno.test("waitlist-join: SQL refusals are mapped and stored", async () => {
  const cases: [string, number][] = [
    ["account_inactive", 403],
    ["not_found", 404],
    ["validation_failed", 422],
  ];
  for (const [code, status] of cases) {
    using t = createTestHarness();
    const me = student(t, code === "account_inactive" ? "suspended" : "active");
    t.db.onRpc("svc_waitlist_alert_withdraw", () => {
      throw sqlError(code);
    });
    const key = crypto.randomUUID();
    const body = { action: "alert_off", waitlist_id: WAITLIST };
    const res = await t.invoke(options, handler, { body, user: me, idempotencyKey: key });
    assertEquals(res.status, status, code);
    assertEquals(res.error?.code, code);
    const replay = await t.invoke(options, handler, { body, user: me, idempotencyKey: key });
    assertEquals(replay.status, status);
    assertEquals(replay.meta?.replayed, true);
    assertEquals(t.db.rpcCalls("svc_waitlist_alert_withdraw").length, 1);
  }
});

Deno.test("waitlist-join: unknown action, bad fields and an oversized body are refused", async () => {
  using t = createTestHarness();
  const me = student(t);
  const unknown = await t.invoke(options, handler, { body: { action: "subscribe" }, user: me });
  assertEquals(unknown.status, 422);
  const bad = await t.invoke(options, handler, {
    body: { action: "suggest", business_name: "x".repeat(121), google_place_id: "short" },
    user: me,
  });
  assertEquals(bad.status, 422);
  assertEquals(fields(bad), ["business_name", "google_place_id"]);
  const big = await t.invoke(options, handler, {
    body: { action: "suggest", business_name: "Cafe", reason: "r".repeat(70_000) },
    user: me,
  });
  assertEquals(big.status, 413);
  assertEquals(big.error?.code, "payload_too_large");
  assertEquals(t.db.calls.filter((c) => c.name.startsWith("svc_suggest")).length, 0);
});

Deno.test("waitlist-join: Idempotency-Key required; maintenance comes first", async () => {
  using t = createTestHarness();
  stubJoin(t);
  const noKey = await t.invoke(options, handler, { body: guestJoin, idempotencyKey: null });
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");
  t.db.setMaintenance("web");
  const down = await t.invoke(options, handler, { body: guestJoin, client: WEB });
  assertEquals(down.status, 503);
  assertEquals(down.error?.code, "maintenance");
  assertEquals(t.db.rpcCalls("svc_waitlist_join").length, 0);
});

Deno.test("waitlist-join: an unexpected RPC shape is a 500 and the key is released", async () => {
  using t = createTestHarness();
  const me = student(t);
  t.db.onRpc("svc_waitlist_join", { surprise: true });
  const res = await t.invoke(options, handler, { body: { action: "join", city_name: CITY_NAME }, user: me });
  assertEquals(res.status, 500);
  assertEquals(t.db.idempotency.size, 0);
});

// ---------- Analytics ----------

Deno.test(
  "waitlist-join: an opted-in student's new entry is captured by analytics_id; guests never",
  async () => {
    using t = createTestHarness({ env: { POSTHOG_PROJECT_API_KEY: PHC } });
    const me = student(t);
    stubJoin(t, { created: true, city_slug: "exeter" });
    stubTurnstile(t);
    t.db.onRpc("svc_analytics_identity", { distinct_id: ANALYTICS_ID, opt_in: true, reason: null });
    t.net.on("POST", POSTHOG_CAPTURE_URL, () => jsonResponse(200, { status: 1 }));

    const res = await t.invoke(options, handler, {
      body: { action: "join", city_name: CITY_NAME },
      user: me,
    });
    assertEquals(res.status, 201);
    const captures = t.net.callsTo(POSTHOG_CAPTURE_URL);
    assertEquals(captures.length, 1);
    const sent = JSON.parse(captures[0]?.bodyText ?? "{}") as Record<string, unknown>;
    assertEquals(sent["event"], "waitlist_joined");
    assertEquals(sent["distinct_id"], ANALYTICS_ID);
    assertEquals(sent["properties"], {
      city_slug: "exeter",
      city_name_normalised: "exeter riverside",
      $insert_id: WAITLIST,
      $ip: null,
      $geoip_disable: true,
    });
    assert(!captures[0]?.bodyText.includes(me.id));
    assertEquals(t.db.rpcCalls("svc_analytics_identity")[0]?.args, {
      p_user: me.id,
      p_surface: "student",
      p_partner: null,
    });

    await t.invoke(options, handler, { body: guestJoin, ip: IP });
    assertEquals(t.net.callsTo(POSTHOG_CAPTURE_URL).length, 1);
    assertEquals(t.db.rpcCalls("svc_analytics_identity").length, 1);
  },
);

Deno.test("waitlist-join: a typed city that matched no row reaches analytics only as 'other'", async () => {
  // Free text a student types into the city box (a name, a street, a postcode) must never
  // reach PostHog (CLAUDE.md rule 3). The RPC echoes an unmatched name with city_slug null.
  const typed = ["Jane Doe 12 High Street BA1 1AA", "BA2 7AY", "Narnia"];
  for (const cityName of typed) {
    using t = createTestHarness({ env: { POSTHOG_PROJECT_API_KEY: PHC } });
    const me = student(t);
    stubJoin(t, { created: true, city_slug: null, city_name: cityName });
    t.db.onRpc("svc_analytics_identity", { distinct_id: ANALYTICS_ID, opt_in: true, reason: null });
    t.net.on("POST", POSTHOG_CAPTURE_URL, () => jsonResponse(200, { status: 1 }));

    const res = await t.invoke(options, handler, { body: { action: "join", city_name: cityName }, user: me });
    assertEquals(res.status, 201, cityName);
    const captures = t.net.callsTo(POSTHOG_CAPTURE_URL);
    assertEquals(captures.length, 1, cityName);
    const sent = JSON.parse(captures[0]?.bodyText ?? "{}") as { properties: Record<string, unknown> };
    assertEquals(sent.properties["city_slug"], null, cityName);
    assertEquals(sent.properties["city_name_normalised"], "other", cityName);
    const lower = (captures[0]?.bodyText ?? "").toLowerCase();
    assert(!lower.includes(cityName.toLowerCase()), cityName);
    assert(!/ba[12] /.test(lower), cityName);
  }
});

Deno.test("waitlist-join: suggestions are captured as business_suggested without the name", async () => {
  using t = createTestHarness({ env: { POSTHOG_PROJECT_API_KEY: PHC } });
  const me = student(t);
  t.db.onRpc("svc_suggest_business", { status: "received", merged: false, has_place_id: true });
  t.db.onRpc("svc_analytics_identity", { distinct_id: ANALYTICS_ID, opt_in: true, reason: null });
  t.net.on("POST", POSTHOG_CAPTURE_URL, () => jsonResponse(200, {}));
  await t.invoke(options, handler, {
    body: {
      action: "suggest",
      business_name: BUSINESS_NAME,
      reason: REASON,
      google_place_id: "ChIJ2aB3cD4eF5gH6iJ7",
    },
    user: me,
  });
  const raw = t.net.callsTo(POSTHOG_CAPTURE_URL)[0]?.bodyText ?? "";
  assertEquals((JSON.parse(raw) as { event: string }).event, "business_suggested");
  assert(!raw.includes(BUSINESS_NAME) && !raw.includes(REASON));
});

Deno.test(
  "waitlist-join: no capture when not opted in, for a repeat join, or when PostHog fails",
  async () => {
    using t = createTestHarness({ env: { POSTHOG_PROJECT_API_KEY: PHC } });
    const me = student(t);
    t.net.on("POST", POSTHOG_CAPTURE_URL, () => jsonResponse(500, {}));
    t.db.onRpc("svc_analytics_identity", { distinct_id: null, opt_in: false, reason: "not_opted_in" });
    stubJoin(t, { created: true });
    const notOptedIn = await t.invoke(options, handler, {
      body: { action: "join", city_name: CITY_NAME },
      user: me,
    });
    assertEquals(notOptedIn.status, 201);
    assertEquals(t.net.callsTo(POSTHOG_CAPTURE_URL).length, 0);

    stubJoin(t, { created: false });
    await t.invoke(options, handler, { body: { action: "join", city_name: CITY_NAME }, user: me });
    assertEquals(t.db.rpcCalls("svc_analytics_identity").length, 1);

    t.db.onRpc("svc_analytics_identity", { distinct_id: ANALYTICS_ID, opt_in: true, reason: null });
    stubJoin(t, { created: true });
    const failed = await t.invoke(options, handler, {
      body: { action: "join", city_name: CITY_NAME },
      user: me,
    });
    assertEquals(failed.status, 201);
    assertEquals(t.net.callsTo(POSTHOG_CAPTURE_URL).length, 1);
  },
);
