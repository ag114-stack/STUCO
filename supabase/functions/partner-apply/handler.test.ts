// Unit tests for `partner-apply` (API Part 3 §12.1). svc_partner_apply and Turnstile are stubbed.

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { ipHash } from "../_shared/crypto.ts";
import { TURNSTILE_VERIFY_URL } from "../_shared/turnstile.ts";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  type TestHarness,
  turnstileResponse,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const PARTNER = "2a1f7d1d-6c00-4b4e-9f0d-2e2e3a9d1f12";
const CITY = "3b2a8e2e-7d11-4c5f-8a1e-3f3f4b0e2a13";
const UNI = "4c3b9f3f-8e22-4d6a-9b2f-4a4a5c1f3b14";
const EMAIL = "society.lead@example.org";
const IP = "203.0.113.99";
const WEB = "web/2027.09.1";

const application = {
  name: "Bath Hiking Society",
  type: "society",
  university_id: UNI,
  city_id: CITY,
  requested_code: "HIKEBATH",
  contact_email: EMAIL,
  social_links: { instagram: "https://instagram.com/bathhiking" },
  expected_reach: "About 400 members",
  terms_version: "partner-terms-1.0",
  age_18_confirmed: true,
  captcha_token: "XXXX.DUMMY.TOKEN.XXXX",
};

/** A harness whose reference tables hold the application's city and university. */
function harness(): TestHarness {
  const t = createTestHarness();
  t.db.setTable("cities", [{ id: CITY }]);
  t.db.setTable("universities", [{ id: UNI }]);
  return t;
}

function stubApply(t: TestHarness) {
  t.db.onRpc("svc_partner_apply", () => ({ partner_id: PARTNER, code: "HIKEBATH" }));
}

function stubTurnstile(t: TestHarness, response: () => Response = () => turnstileResponse(true)) {
  t.net.on("POST", TURNSTILE_VERIFY_URL, () => response());
}

Deno.test("partner-apply: a signed-in applicant is passed to SQL as the verified user", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  stubTurnstile(t);
  const key = crypto.randomUUID();
  const res = await t.invoke(options, handler, {
    body: { ...application, partner_id: crypto.randomUUID(), status: "active" },
    user: me,
    ip: IP,
    client: WEB,
    idempotencyKey: key,
  });
  assertEquals(res.status, 201);
  assertEquals(res.data, { partner_id: PARTNER, status: "applied" });
  assertEquals(res.logLine?.["entity_id"], PARTNER);
  const call = t.db.rpcCalls("svc_partner_apply")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, {
    p_user: me.id,
    p_name: "Bath Hiking Society",
    p_type: "society",
    p_university: UNI,
    p_city: CITY,
    p_code: "HIKEBATH",
    p_email: EMAIL,
    p_social: { instagram: "https://instagram.com/bathhiking" },
    p_reach: "About 400 members",
    p_terms_version: "partner-terms-1.0",
    p_age_18_confirmed: true,
  });
  const verify = t.net.callsTo("challenges.cloudflare.com");
  assertEquals(verify.length, 1);
  const form = new URLSearchParams(verify[0]?.bodyText);
  // Neither the Idempotency-Key (the token stays single-use) nor the caller's IP is sent.
  assertEquals(form.has("idempotency_key"), false);
  assert(!verify[0]?.bodyText.includes(key));
  assertEquals(form.has("remoteip"), false);
  for (const c of t.db.calls.filter((c) => c.kind === "select")) assertEquals(c.role, "service");
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("partner-apply", hash)), 1);
  t.logs.assertNotContains(EMAIL, "Bath Hiking", "instagram", IP, me.jwt);
});

Deno.test("partner-apply: optional fields become null; no requested code lets SQL generate one", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  stubTurnstile(t);
  const { university_id: _u, requested_code: _c, social_links: _s, ...minimal } = application;
  const res = await t.invoke(options, handler, { body: minimal, user: me, ip: IP, client: WEB });
  assertEquals(res.status, 201);
  const args = t.db.rpcCalls("svc_partner_apply")[0]?.args;
  assertEquals(args?.["p_university"], null);
  assertEquals(args?.["p_code"], null);
  assertEquals(args?.["p_social"], {});
});

Deno.test("partner-apply: age not confirmed reaches SQL and gets age_confirmation_required", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubTurnstile(t);
  t.db.onRpc("svc_partner_apply", (args) => {
    if (args["p_age_18_confirmed"] !== true) throw sqlError("age_confirmation_required", { min_age: 18 });
    return { partner_id: PARTNER, code: "X" };
  });
  const res = await t.invoke(options, handler, {
    body: { ...application, age_18_confirmed: false },
    user: me,
    ip: IP,
    client: WEB,
  });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "age_confirmation_required");
  assertEquals(res.error?.details, { min_age: 18 });
  assertEquals(t.db.rpcCalls("svc_partner_apply")[0]?.args["p_age_18_confirmed"], false);
});

Deno.test("partner-apply: a taken code maps code_taken → partner_code_taken", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubTurnstile(t);
  t.db.onRpc("svc_partner_apply", () => {
    throw sqlError("code_taken");
  });
  const res = await t.invoke(options, handler, { body: application, user: me, ip: IP, client: WEB });
  assertEquals(res.error?.code, "partner_code_taken");
});

Deno.test("partner-apply: signed out → 401; anonymous session → 403; nothing counted", async () => {
  using t = harness();
  stubApply(t);
  stubTurnstile(t);
  const out = await t.invoke(options, handler, { body: application, ip: IP, client: WEB });
  assertEquals(out.status, 401);
  assertEquals(out.error?.code, "unauthenticated");
  const device = t.db.addUser({ isAnonymous: true });
  const anon = await t.invoke(options, handler, { body: application, user: device, ip: IP, client: WEB });
  assertEquals(anon.status, 403);
  assertEquals(anon.error?.code, "forbidden");
  assertEquals(t.db.rpcNames(), []);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
});

Deno.test("partner-apply: invalid body → 422 with field errors, CAPTCHA not spent", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  stubTurnstile(t);
  const res = await t.invoke(options, handler, {
    body: {
      ...application,
      type: "brand", // P2 brand console, not a self-service application
      requested_code: "no!",
      contact_email: "nope",
      social_links: { x: "javascript:alert(1)" },
      age_18_confirmed: "yes",
    },
    user: me,
    ip: IP,
    client: WEB,
  });
  assertEquals(res.status, 422);
  const fields = Object.keys(res.error?.details?.["fields"] as object).sort();
  assertEquals(fields, ["age_18_confirmed", "contact_email", "requested_code", "social_links.x", "type"]);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_partner_apply").length, 0);
});

Deno.test("partner-apply: unknown city or university → 422 on the field, CAPTCHA not spent", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  stubTurnstile(t);
  const unknownCity = await t.invoke(options, handler, {
    body: { ...application, city_id: crypto.randomUUID() },
    user: me,
    ip: IP,
    client: WEB,
  });
  assertEquals(unknownCity.status, 422);
  assertEquals(unknownCity.error?.code, "validation_failed");
  assertEquals(Object.keys(unknownCity.error?.details?.["fields"] as object), ["city_id"]);
  const unknownUni = await t.invoke(options, handler, {
    body: { ...application, university_id: crypto.randomUUID() },
    user: me,
    ip: "198.51.100.2",
    client: WEB,
  });
  assertEquals(unknownUni.status, 422);
  assertEquals(Object.keys(unknownUni.error?.details?.["fields"] as object), ["university_id"]);
  const both = await t.invoke(options, handler, {
    body: { ...application, city_id: crypto.randomUUID(), university_id: crypto.randomUUID() },
    user: me,
    ip: "198.51.100.3",
    client: WEB,
  });
  assertEquals(Object.keys(both.error?.details?.["fields"] as object).sort(), ["city_id", "university_id"]);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_partner_apply").length, 0);
});

Deno.test("partner-apply: CAPTCHA missing, failed or unavailable → refused before SQL", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  let answer = () => turnstileResponse(false, ["invalid-input-response"]);
  stubTurnstile(t, () => answer());
  const { captcha_token: _omit, ...noToken } = application;
  const missing = await t.invoke(options, handler, { body: noToken, user: me, ip: IP, client: WEB });
  assertEquals(missing.status, 422);
  assertEquals(Object.keys(missing.error?.details?.["fields"] as object), ["captcha_token"]);
  const failed = await t.invoke(options, handler, { body: application, user: me, ip: IP, client: WEB });
  assertEquals(failed.status, 422);
  assertEquals(Object.keys(failed.error?.details?.["fields"] as object), ["captcha_token"]);
  answer = () => jsonResponse(503, {});
  const down = await t.invoke(options, handler, {
    body: application,
    user: me,
    ip: "198.51.100.1",
    client: WEB,
  });
  assertEquals(down.status, 503);
  assertEquals(down.error?.code, "dependency_unavailable");
  assertEquals(t.db.rpcCalls("svc_partner_apply").length, 0);
});

Deno.test("partner-apply: 3 per day per IP hash, checked before the CAPTCHA", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  stubTurnstile(t);
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  t.db.rateLimitHits.set(rateLimitKey("partner-apply", hash), RATE_LIMITS["partner-apply"].max);
  const res = await t.invoke(options, handler, { body: application, user: me, ip: IP, client: WEB });
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(res.headers.get("Retry-After") !== null);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_partner_apply").length, 0);
  for (const k of t.db.rateLimitHits.keys()) assert(!k.includes(IP));
});

Deno.test("partner-apply: replay returns the stored application without re-verifying", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  stubTurnstile(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: application,
    user: me,
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  const again = await t.invoke(options, handler, {
    body: application,
    user: me,
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  assertEquals(again.status, 201);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_partner_apply").length, 1);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 1);
  const changed = await t.invoke(options, handler, {
    body: { ...application, name: "Another Society" },
    user: me,
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  assertEquals(changed.error?.code, "idempotency_conflict");
  const missing = await t.invoke(options, handler, {
    body: application,
    user: me,
    ip: IP,
    idempotencyKey: null,
    client: WEB,
  });
  assertEquals(missing.error?.code, "idempotency_key_required");
  // Only the first request spent one of the 3 daily attempts.
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("partner-apply", hash)), 1);
});

Deno.test("partner-apply: a replay still succeeds after the daily limit is used up", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubApply(t);
  stubTurnstile(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: application,
    user: me,
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  assertEquals(first.status, 201);
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  t.db.rateLimitHits.set(rateLimitKey("partner-apply", hash), RATE_LIMITS["partner-apply"].max);
  const again = await t.invoke(options, handler, {
    body: application,
    user: me,
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  assertEquals(again.status, 201);
  assertEquals(again.meta?.replayed, true);
  const fresh = await t.invoke(options, handler, { body: application, user: me, ip: IP, client: WEB });
  assertEquals(fresh.status, 429);
  // The 429 is not stored: the same key works once the window has passed.
  assertEquals(t.db.idempotency.size, 1);
});

Deno.test("partner-apply: an unexpected RPC shape is a 500", async () => {
  using t = harness();
  const me = t.db.addUser();
  stubTurnstile(t);
  t.db.onRpc("svc_partner_apply", { partner_id: "x" });
  const res = await t.invoke(options, handler, { body: application, user: me, ip: IP, client: WEB });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});
