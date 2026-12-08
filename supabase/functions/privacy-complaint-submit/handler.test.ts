// Unit tests for `privacy-complaint-submit` (API Appendix A §A10). svc_submit_privacy_complaint
// and Cloudflare Turnstile are stubbed; nothing leaves the process.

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

const COMPLAINT = "1f0e6c0c-5bff-4a3d-8efc-1d1d2f8c0e11";
const SUBJECT = "Marketing emails after I opted out";
const BODY = "I asked for my data to be deleted on 3 May and still receive emails.";
const EMAIL = "complainant@example.org";
const IP = "203.0.113.42";
const WEB = "web/2027.09.1";

const signedIn = { subject: SUBJECT, body: BODY };
const signedOut = { subject: SUBJECT, body: BODY, email: EMAIL, captcha_token: "XXXX.DUMMY.TOKEN.XXXX" };

function stubSubmit(t: TestHarness) {
  t.db.onRpc("svc_submit_privacy_complaint", () => ({
    complaint_id: COMPLAINT,
    status: "received",
    ack_due_at: "2027-10-30T09:00:00.25+00:00",
  }));
}

function stubTurnstile(t: TestHarness, response: () => Response = () => turnstileResponse(true)) {
  t.net.on("POST", TURNSTILE_VERIFY_URL, () => response());
}

const expected = { complaint_id: COMPLAINT, status: "received", ack_due_at: "2027-10-30T09:00:00.250Z" };

Deno.test(
  "privacy-complaint-submit: signed in → linked to the user, no CAPTCHA, per-user limit",
  async () => {
    using t = createTestHarness();
    const me = t.db.addUser({ claim: { roles: ["student"] } });
    stubSubmit(t);
    const res = await t.invoke(options, handler, { body: signedIn, user: me, ip: IP });
    assertEquals(res.status, 201);
    assertEquals(res.data, expected);
    assertEquals(res.logLine?.["entity_id"], COMPLAINT);
    const call = t.db.rpcCalls("svc_submit_privacy_complaint")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, { p_user: me.id, p_subject: SUBJECT, p_body: BODY, p_email: null });
    assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("privacy-complaint-submit.user", me.id)), 1);
    t.logs.assertNotContains(SUBJECT, BODY.slice(0, 20), me.jwt, IP);
  },
);

Deno.test("privacy-complaint-submit: signed in with a different reply address", async () => {
  using t = createTestHarness();
  const me = t.db.addUser();
  stubSubmit(t);
  const res = await t.invoke(options, handler, { body: { ...signedIn, email: EMAIL }, user: me });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint")[0]?.args["p_email"], EMAIL);
  t.logs.assertNotContains(EMAIL);
});

Deno.test(
  "privacy-complaint-submit: signed out → CAPTCHA verified, IP-hash limit, no user link",
  async () => {
    using t = createTestHarness();
    stubSubmit(t);
    stubTurnstile(t);
    const key = crypto.randomUUID();
    const res = await t.invoke(options, handler, {
      body: signedOut,
      ip: IP,
      client: WEB,
      idempotencyKey: key,
    });
    assertEquals(res.status, 201);
    assertEquals(res.data, expected);
    assertEquals(res.logLine?.["user_type"], "anon");
    assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint")[0]?.args, {
      p_user: null,
      p_subject: SUBJECT,
      p_body: BODY,
      p_email: EMAIL,
    });
    // Turnstile got the token only: never the Idempotency-Key (the token stays single-use) and
    // never the caller's IP.
    const verify = t.net.callsTo("challenges.cloudflare.com");
    assertEquals(verify.length, 1);
    const form = new URLSearchParams(verify[0]?.bodyText);
    assertEquals(form.get("response"), signedOut.captcha_token);
    assertEquals(form.has("idempotency_key"), false);
    assert(!verify[0]?.bodyText.includes(key));
    assertEquals(form.has("remoteip"), false);
    assert(!verify[0]?.bodyText.includes(IP));
    // The rate-limit key is the salted hash, never the address.
    const hash = await ipHash(t.context(options.name, { ip: IP }));
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("privacy-complaint-submit.ip", hash)), 1);
    for (const k of t.db.rateLimitHits.keys()) assert(!k.includes(IP));
    t.logs.assertNotContains(SUBJECT, BODY.slice(0, 20), EMAIL, IP, signedOut.captcha_token);
  },
);

Deno.test(
  "privacy-complaint-submit: signed out without email → 422 on email, CAPTCHA not spent",
  async () => {
    using t = createTestHarness();
    stubSubmit(t);
    stubTurnstile(t);
    const { email: _omit, ...noEmail } = signedOut;
    const res = await t.invoke(options, handler, { body: noEmail, ip: IP, client: WEB });
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "validation_failed");
    assertEquals(Object.keys(res.error?.details?.["fields"] as object), ["email"]);
    assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
    assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint").length, 0);
  },
);

Deno.test(
  "privacy-complaint-submit: signed out — missing or failed CAPTCHA is refused for every client",
  async () => {
    for (const client of [WEB, "student-ios/1.0.0", null]) {
      using t = createTestHarness();
      stubSubmit(t);
      stubTurnstile(t, () => turnstileResponse(false, ["invalid-input-response"]));
      const { captcha_token: _omit, ...noToken } = signedOut;
      const missing = await t.invoke(options, handler, { body: noToken, ip: IP, client });
      assertEquals(missing.status, 422);
      assertEquals(Object.keys(missing.error?.details?.["fields"] as object), ["captcha_token"]);
      const failed = await t.invoke(options, handler, { body: signedOut, ip: IP, client });
      assertEquals(failed.status, 422);
      assertEquals(Object.keys(failed.error?.details?.["fields"] as object), ["captcha_token"]);
      assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint").length, 0);
    }
  },
);

Deno.test("privacy-complaint-submit: Turnstile down → 503, fails closed", async () => {
  using t = createTestHarness();
  stubSubmit(t);
  stubTurnstile(t, () => jsonResponse(502, {}));
  const res = await t.invoke(options, handler, { body: signedOut, ip: IP, client: WEB });
  assertEquals(res.status, 503);
  assertEquals(res.error?.code, "dependency_unavailable");
  assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint").length, 0);
});

Deno.test(
  "privacy-complaint-submit: an invalid token or anonymous session is treated as signed out",
  async () => {
    using t = createTestHarness();
    stubSubmit(t);
    stubTurnstile(t);
    const staffDevice = t.db.addUser({ isAnonymous: true });
    const anonRes = await t.invoke(options, handler, { body: signedIn, user: staffDevice, ip: IP });
    assertEquals(anonRes.status, 422);
    assertEquals(Object.keys(anonRes.error?.details?.["fields"] as object), ["email"]);

    const expired = t.db.addUser();
    t.db.revokeUser(expired);
    const expiredRes = await t.invoke(options, handler, { body: signedIn, user: expired, ip: IP });
    assertEquals(expiredRes.status, 422);

    const ok = await t.invoke(options, handler, { body: signedOut, user: staffDevice, ip: IP });
    assertEquals(ok.status, 201);
    assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint")[0]?.args["p_user"], null);
    assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 1);
  },
);

Deno.test("privacy-complaint-submit: invalid subject/body → 422 with field errors", async () => {
  using t = createTestHarness();
  const me = t.db.addUser();
  stubSubmit(t);
  const res = await t.invoke(options, handler, {
    body: { subject: " a ", body: "x".repeat(10001), email: "not-an-email" },
    user: me,
  });
  assertEquals(res.status, 422);
  assertEquals(Object.keys(res.error?.details?.["fields"] as object).sort(), ["body", "email", "subject"]);
  assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint").length, 0);
});

Deno.test("privacy-complaint-submit: replay returns the stored complaint without re-verifying", async () => {
  using t = createTestHarness();
  stubSubmit(t);
  stubTurnstile(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: signedOut,
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  const again = await t.invoke(options, handler, {
    body: signedOut,
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  assertEquals(again.status, 201);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint").length, 1);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 1);
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("privacy-complaint-submit.ip", hash)), 1); // replay not counted
  const changed = await t.invoke(options, handler, {
    body: { ...signedOut, subject: "Something else entirely" },
    ip: IP,
    idempotencyKey: key,
    client: WEB,
  });
  assertEquals(changed.error?.code, "idempotency_conflict");
  // A signed-in user cannot replay a signed-out caller's key.
  const me = t.db.addUser();
  const stranger = await t.invoke(options, handler, { body: signedOut, user: me, idempotencyKey: key });
  assertEquals(stranger.error?.code, "idempotency_conflict");
  const missing = await t.invoke(options, handler, {
    body: signedOut,
    ip: IP,
    idempotencyKey: null,
    client: WEB,
  });
  assertEquals(missing.error?.code, "idempotency_key_required");
});

Deno.test("privacy-complaint-submit: rate limits — signed out per IP hash, signed in per user", async () => {
  using t = createTestHarness();
  stubSubmit(t);
  stubTurnstile(t);
  const hash = await ipHash(t.context(options.name, { ip: IP }));
  t.db.rateLimitHits.set(
    rateLimitKey("privacy-complaint-submit.ip", hash),
    RATE_LIMITS["privacy-complaint-submit.ip"].max,
  );
  const blocked = await t.invoke(options, handler, { body: signedOut, ip: IP, client: WEB });
  assertEquals(blocked.status, 429);
  assert(blocked.headers.get("Retry-After") !== null);
  assertEquals(t.net.callsTo("challenges.cloudflare.com").length, 0);
  // Another network is not blocked; a signed-in user on the same network is not blocked.
  assertEquals(
    (await t.invoke(options, handler, { body: signedOut, ip: "198.51.100.7", client: WEB })).status,
    201,
  );
  const me = t.db.addUser();
  assertEquals((await t.invoke(options, handler, { body: signedIn, user: me, ip: IP })).status, 201);
  t.db.rateLimitHits.set(
    rateLimitKey("privacy-complaint-submit.user", me.id),
    RATE_LIMITS["privacy-complaint-submit.user"].max,
  );
  assertEquals((await t.invoke(options, handler, { body: signedIn, user: me, ip: IP })).status, 429);
});

Deno.test("privacy-complaint-submit: SQL validation refusal passes through; bad shape is 500", async () => {
  using t = createTestHarness();
  const me = t.db.addUser();
  t.db.onRpc("svc_submit_privacy_complaint", () => {
    throw sqlError("validation_failed", { fields: { email: "required" } });
  });
  const res = await t.invoke(options, handler, { body: signedIn, user: me });
  assertEquals(res.status, 422);
  assertEquals(res.error?.details?.["fields"], { email: "required" });
  t.db.onRpc("svc_submit_privacy_complaint", { complaint_id: COMPLAINT });
  const bad = await t.invoke(options, handler, { body: signedIn, user: me });
  assertEquals(bad.status, 500);
});

Deno.test("privacy-complaint-submit: a missing IP salt or Turnstile secret fails closed", async () => {
  {
    using t = createTestHarness({ env: { RATE_LIMIT_IP_SALT: null } });
    stubSubmit(t);
    const res = await t.invoke(options, handler, { body: signedOut, ip: IP, client: WEB });
    assertEquals(res.status, 500);
    assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint").length, 0);
  }
  {
    using t = createTestHarness({ env: { TURNSTILE_SECRET_KEY: null } });
    stubSubmit(t);
    const res = await t.invoke(options, handler, { body: signedOut, ip: IP, client: WEB });
    assertEquals(res.status, 500);
    assertEquals(t.db.rpcCalls("svc_submit_privacy_complaint").length, 0);
  }
});
