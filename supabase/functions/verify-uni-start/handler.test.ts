// Unit tests for `verify-uni-start` (API Part 1 §4.5). The RPC is stubbed by the harness fake.

import { assert, assertEquals } from "@std/assert";
import { normaliseTimestamps } from "@stuco/core/time/index.ts";
import { createTestHarness, sqlError } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const VERIFICATION = "0b6f6a1e-2c3d-4e5f-9a0b-1c2d3e4f5a6b";
const UNI = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const EMAIL = "sam.taylor@bath.ac.uk";

const CODE_SENT = {
  result: "code_sent",
  verification_id: VERIFICATION,
  university: { id: UNI, name: "University of Bath" },
  expires_at: "2027-09-20T11:12:07.412+00:00",
  needs_personal_email: false,
};

Deno.test("verify-uni-start: sends a code and returns the §4.5 result, never the code", async () => {
  using t = createTestHarness();
  const user = t.db.addUser({ claim: { roles: ["student"] } });
  // Even if the RPC ever returned the code again, it must not reach the app or the store.
  t.db.onRpc("svc_start_uni_verification", { ...CODE_SENT, code: "123456" });

  const res = await t.invoke(options, handler, { body: { uni_email: `  ${EMAIL.toUpperCase()} ` }, user });

  assertEquals(res.status, 200);
  assertEquals(res.data, normaliseTimestamps(CODE_SENT));
  const call = t.db.rpcCalls("svc_start_uni_verification")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_user: user.id, p_email: EMAIL });
  assertEquals(res.logLine?.["entity_id"], VERIFICATION);
  const stored = JSON.stringify([...t.db.idempotency.values()]);
  assert(!stored.includes("123456"));
  assert(!JSON.stringify(res.body).includes("123456"));
  t.logs.assertNotContains(EMAIL, "123456", user.jwt);
});

Deno.test("verify-uni-start: an unknown domain is a 200 result, not an error", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_start_uni_verification", { result: "unknown_domain", domain: "example.ac.uk" });
  const res = await t.invoke(options, handler, { body: { uni_email: "a@example.ac.uk" }, user });
  assertEquals(res.status, 200);
  assertEquals(res.data, { result: "unknown_domain", domain: "example.ac.uk" });
  assertEquals(res.logLine?.["entity_id"], null);
});

Deno.test("verify-uni-start: SQL refusals map to the §2.2 codes", async () => {
  const cases: [string, number][] = [
    ["staff_domain", 422],
    ["university_email_in_use", 409],
    ["verification_pending", 409],
    ["account_inactive", 403],
    ["invalid_email", 422],
  ];
  for (const [code, status] of cases) {
    using t = createTestHarness();
    const user = t.db.addUser();
    t.db.onRpc("svc_start_uni_verification", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: { uni_email: EMAIL }, user });
    assertEquals(res.status, status, code);
    assertEquals(res.error?.code, code);
  }
});

Deno.test("verify-uni-start: no session is 401 and counts nothing", async () => {
  using t = createTestHarness();
  const res = await t.invoke(options, handler, { body: { uni_email: EMAIL } });
  assertEquals(res.status, 401);
  assertEquals(t.db.rpcCalls("svc_start_uni_verification").length, 0);
  assertEquals(t.db.rpcCalls("svc_hit_rate_limit").length, 0);
});

Deno.test("verify-uni-start: an invalid email is 422 before the RPC", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_start_uni_verification", CODE_SENT);
  for (const uni_email of ["not-an-email", `${"a".repeat(250)}@bath.ac.uk`, 42]) {
    const res = await t.invoke(options, handler, { body: { uni_email }, user });
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "validation_failed");
    assert("uni_email" in (res.error?.details?.["fields"] as Record<string, string>));
  }
  assertEquals(t.db.rpcCalls("svc_start_uni_verification").length, 0);
});

Deno.test("verify-uni-start: replays with the same key do not send another code", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_start_uni_verification", CODE_SENT);
  const key = crypto.randomUUID();
  await t.invoke(options, handler, { body: { uni_email: EMAIL }, user, idempotencyKey: key });
  const replay = await t.invoke(options, handler, { body: { uni_email: EMAIL }, user, idempotencyKey: key });
  assertEquals(replay.status, 200);
  assertEquals(replay.meta?.replayed, true);
  assertEquals(replay.data, normaliseTimestamps(CODE_SENT));
  assertEquals(t.db.rpcCalls("svc_start_uni_verification").length, 1);

  const missing = await t.invoke(options, handler, {
    body: { uni_email: EMAIL },
    user,
    idempotencyKey: null,
  });
  assertEquals(missing.error?.code, "idempotency_key_required");
});

Deno.test("verify-uni-start: retries of a stored request never spend the 5-per-hour quota", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_start_uni_verification", CODE_SENT);
  const key = crypto.randomUUID();
  const request = { body: { uni_email: EMAIL }, user, idempotencyKey: key };
  for (let i = 0; i < 8; i++) {
    const res = await t.invoke(options, handler, request);
    assertEquals(res.status, 200, `attempt ${i + 1}`);
  }
  assertEquals(t.db.rpcCalls("svc_start_uni_verification").length, 1);
  assertEquals(t.db.rateLimitHits.get(`verify-uni-start:user:${user.id}`), 1);
});

Deno.test("verify-uni-start: 5 per hour per user, counted before the RPC", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_start_uni_verification", CODE_SENT);
  for (let i = 0; i < 5; i++) {
    const res = await t.invoke(options, handler, { body: { uni_email: EMAIL }, user, ip: `198.51.100.${i}` });
    assertEquals(res.status, 200);
  }
  const sixth = await t.invoke(options, handler, { body: { uni_email: EMAIL }, user, ip: "198.51.100.9" });
  assertEquals(sixth.status, 429);
  assertEquals(sixth.error?.code, "rate_limited");
  assert(Number(sixth.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("svc_start_uni_verification").length, 5);
});

Deno.test("verify-uni-start: 20 per hour per IP, keyed by a salted hash (never the address)", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_start_uni_verification", CODE_SENT);
  const ip = "203.0.113.77";
  for (let i = 0; i < 20; i++) {
    const res = await t.invoke(options, handler, { body: { uni_email: EMAIL }, user: t.db.addUser(), ip });
    assertEquals(res.status, 200);
  }
  const over = await t.invoke(options, handler, { body: { uni_email: EMAIL }, user: t.db.addUser(), ip });
  assertEquals(over.status, 429);
  assertEquals(t.db.rpcCalls("svc_start_uni_verification").length, 20);
  const keys = [...t.db.rateLimitHits.keys()];
  assert(keys.some((k) => /^verify-uni-start:ip:[0-9a-f]{64}$/.test(k)));
  assert(keys.every((k) => !k.includes(ip)));
  t.logs.assertNotContains(ip);
});

Deno.test("verify-uni-start: an unexpected RPC shape is 500", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_start_uni_verification", { status: "code_sent" });
  const res = await t.invoke(options, handler, { body: { uni_email: EMAIL }, user });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
  assertEquals(t.db.idempotency.size, 0);
});
