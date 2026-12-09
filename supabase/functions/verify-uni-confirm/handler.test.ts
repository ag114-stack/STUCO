// Unit tests for `verify-uni-confirm` (API Part 1 §4.6). RPCs and reads are stubbed by the fake.

import { assert, assertEquals } from "@std/assert";
import { toUtcZ } from "@stuco/core/time/index.ts";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const VERIFICATION = "0b6f6a1e-2c3d-4e5f-9a0b-1c2d3e4f5a6b";
const CITY = "5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
const EXPIRES = "2028-09-20T11:02:07.412+00:00";
const CODE = "048213";

const past = new Date(Date.now() - 86_400_000).toISOString();
const future = new Date(Date.now() + 86_400_000).toISOString();

const FEED = {
  offers: [
    { id: "a", frequency: "first_visit", first_visit_used: false, sold_out: false, starts_at: past },
    { id: "b", frequency: "first_visit", first_visit_used: false, sold_out: false, starts_at: past },
    { id: "c", frequency: "first_visit", first_visit_used: true, sold_out: false, starts_at: past },
    { id: "d", frequency: "first_visit", first_visit_used: false, sold_out: true, starts_at: past },
    { id: "e", frequency: "first_visit", first_visit_used: false, sold_out: false, starts_at: future },
    { id: "f", frequency: "once_per_day", first_visit_used: false, sold_out: false, starts_at: past },
    "not an offer",
  ],
  rows: {},
};

function stubSuccess(t: TestHarness, user: TestUser) {
  t.db.onRpc("svc_confirm_uni_code", { ok: true, tier: "verified_student", expires_at: EXPIRES });
  t.db.setTable("profiles", [{ id: user.id, home_city_id: null, universities: { city_id: CITY } }]);
  t.db.onRpc("compute_feed", FEED);
}

const body = { verification_id: VERIFICATION, code: CODE };

Deno.test(
  "verify-uni-confirm: upgrades and counts usable first-visit offers near the university",
  async () => {
    using t = createTestHarness();
    const user = t.db.addUser({ claim: { roles: ["student"] } });
    stubSuccess(t, user);

    const res = await t.invoke(options, handler, { body, user });

    assertEquals(res.status, 200);
    assertEquals(res.data, {
      ok: true,
      tier: "verified_student",
      expires_at: toUtcZ(EXPIRES),
      first_visit_offers_nearby: 2,
    });
    const confirm = t.db.rpcCalls("svc_confirm_uni_code")[0];
    assertEquals(confirm?.role, "service");
    assertEquals(confirm?.args, { p_user: user.id, p_verification: VERIFICATION, p_code: CODE });
    const feed = t.db.rpcCalls("compute_feed")[0];
    assertEquals(feed?.role, "user");
    assertEquals(feed?.userId, user.id);
    assertEquals(feed?.args, { p_city: CITY, p_filters: { first_visit: true }, p_limit: 200 });
    assertEquals(res.logLine?.["entity_id"], VERIFICATION);
    t.logs.assertNotContains(CODE, user.jwt);
  },
);

Deno.test("verify-uni-confirm: no university city falls back to compute_feed's home city", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  stubSuccess(t, user);
  t.db.setTable("profiles", [{ id: user.id, home_city_id: CITY, universities: null }]);
  const res = await t.invoke(options, handler, { body, user });
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcCalls("compute_feed")[0]?.args["p_city"], null);
});

Deno.test("verify-uni-confirm: a failed count is 0, never an error after the upgrade committed", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  stubSuccess(t, user);
  t.db.onRpc("compute_feed", () => {
    throw sqlError("location_required");
  });
  const res = await t.invoke(options, handler, { body, user });
  assertEquals(res.status, 200);
  assertEquals((res.data as { first_visit_offers_nearby: number }).first_visit_offers_nearby, 0);

  t.db.onRpc("compute_feed", { unexpected: true });
  const shape = await t.invoke(options, handler, { body, user });
  assertEquals((shape.data as { first_visit_offers_nearby: number }).first_visit_offers_nearby, 0);
});

Deno.test("verify-uni-confirm: a wrong code is returned (200 ok:false), not raised", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_confirm_uni_code", { ok: false, attempts_left: 3 });
  t.db.onRpc("compute_feed", FEED);
  const res = await t.invoke(options, handler, { body, user });
  assertEquals(res.status, 200);
  assertEquals(res.data, { ok: false, attempts_left: 3 });
  assertEquals(t.db.rpcCalls("compute_feed").length, 0);
});

Deno.test("verify-uni-confirm: SQL refusals map to the §2.2 codes", async () => {
  const cases: [string, number][] = [
    ["code_expired", 422],
    ["too_many_attempts", 429],
    ["university_email_in_use", 409],
    ["not_found", 404],
  ];
  for (const [code, status] of cases) {
    using t = createTestHarness();
    const user = t.db.addUser();
    t.db.onRpc("svc_confirm_uni_code", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body, user });
    assertEquals(res.status, status, code);
    assertEquals(res.error?.code, code);
  }
});

Deno.test("verify-uni-confirm: validation failures are 422 before the RPC", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  stubSuccess(t, user);
  for (const bad of [
    { verification_id: VERIFICATION, code: "12345" },
    { verification_id: VERIFICATION, code: "12a456" },
    { verification_id: "nope", code: CODE },
    {},
  ]) {
    const res = await t.invoke(options, handler, { body: bad, user });
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "validation_failed");
  }
  assertEquals(t.db.rpcCalls("svc_confirm_uni_code").length, 0);
});

Deno.test("verify-uni-confirm: a missing or invalid Idempotency-Key is 400 before the RPC", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  stubSuccess(t, user);
  for (const idempotencyKey of [null, "too-short"]) {
    const res = await t.invoke(options, handler, { body, user, idempotencyKey });
    assertEquals(res.status, 400, String(idempotencyKey));
    assertEquals(res.error?.code, "idempotency_key_required");
  }
  assertEquals(t.db.rpcCalls("svc_confirm_uni_code"), []);
});

Deno.test("verify-uni-confirm: a replay after success returns the same ok:true", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  stubSuccess(t, user);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body, user, idempotencyKey: key });
  const replay = await t.invoke(options, handler, { body, user, idempotencyKey: key });
  assertEquals(replay.meta?.replayed, true);
  assertEquals(replay.data, first.data);
  assertEquals(t.db.rpcCalls("svc_confirm_uni_code").length, 1);
  // The stored response never holds the code.
  assert(!JSON.stringify([...t.db.idempotency.values()]).includes(CODE));

  const conflict = await t.invoke(options, handler, {
    body: { ...body, code: "999999" },
    user,
    idempotencyKey: key,
  });
  assertEquals(conflict.error?.code, "idempotency_conflict");
});

Deno.test("verify-uni-confirm: no session is 401", async () => {
  using t = createTestHarness();
  const res = await t.invoke(options, handler, { body });
  assertEquals(res.status, 401);
  assertEquals(t.db.rpcCalls("svc_confirm_uni_code").length, 0);
});

Deno.test("verify-uni-confirm: an unexpected RPC shape is 500", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_confirm_uni_code", { ok: true, tier: "member" });
  const res = await t.invoke(options, handler, { body, user });
  assertEquals(res.status, 500);
});
