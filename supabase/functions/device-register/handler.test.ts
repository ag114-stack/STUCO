// Unit tests for `device-register` (API Part 1 §4.7). The RPC is stubbed by the harness fake.

import { assert, assertEquals } from "@std/assert";
import { normaliseTimestamps } from "@stuco/core/time/index.ts";
import { createTestHarness, sqlError } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const DEVICE = "3c2b1a09-8f7e-4d6c-9b5a-4e3d2c1b0a9f";
const REVOKED = "6e5d4c3b-2a19-4087-a6b5-c4d3e2f1a0b9";
const SECRET = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const INSTALLATION = "inst-9f8e7d6c5b4a39281706";
const SERVER_TIME = "2027-09-20T11:02:07.412+00:00";

const RESULT = {
  device_id: DEVICE,
  secret: SECRET,
  key_version: 1,
  member_code: "7KX2M",
  revoked_device_ids: [REVOKED],
  server_time: SERVER_TIME,
};

const body = { platform: "ios", label: "Sam's iPhone", app_version: "1.0.3" };
const headers = { "X-Stuco-Installation": INSTALLATION };

Deno.test(
  "device-register: issues the secret once with key version, member code and qr constants",
  async () => {
    using t = createTestHarness();
    const user = t.db.addUser({ claim: { roles: ["student"] } });
    t.db.onRpc("svc_register_device", RESULT);

    const res = await t.invoke(options, handler, { body, user, headers });

    assertEquals(res.status, 200);
    assertEquals(res.data, normaliseTimestamps({ ...RESULT, qr: { window_s: 30, tolerance: 1 } }));
    assertEquals(res.headers.get("Cache-Control"), "no-store");
    const call = t.db.rpcCalls("svc_register_device")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, {
      p_user: user.id,
      p_installation_id: INSTALLATION,
      p_platform: "ios",
      p_label: "Sam's iPhone",
      p_app_version: "1.0.3",
    });
    assertEquals(res.logLine?.["entity_id"], DEVICE);
    t.logs.assertNotContains(SECRET, INSTALLATION, "Sam's iPhone", user.jwt);
  },
);

Deno.test(
  "device-register: not idempotent by design; the secret never reaches the idempotency store",
  async () => {
    using t = createTestHarness();
    const user = t.db.addUser();
    t.db.onRpc("svc_register_device", RESULT);
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, { body, user, headers, idempotencyKey: key });
    const second = await t.invoke(options, handler, { body, user, headers, idempotencyKey: key });
    assertEquals(first.status, 200);
    assertEquals(second.status, 200);
    assertEquals(second.meta?.replayed, undefined);
    assertEquals(t.db.rpcCalls("svc_register_device").length, 2);
    assertEquals(t.db.rpcCalls("svc_idempotency_get").length, 0);
    assertEquals(t.db.rpcCalls("svc_idempotency_put").length, 0);
    assertEquals(t.db.idempotency.size, 0);

    // No key at all is fine too (§4.7).
    const noKey = await t.invoke(options, handler, { body, user, headers, idempotencyKey: null });
    assertEquals(noKey.status, 200);
  },
);

Deno.test("device-register: a label may be omitted (null to SQL)", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_register_device", { ...RESULT, revoked_device_ids: [] });
  const res = await t.invoke(options, handler, {
    body: { platform: "android", app_version: "1.0.0" },
    user,
    headers,
  });
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcCalls("svc_register_device")[0]?.args["p_label"], null);
});

Deno.test("device-register: the installation header is required and checked", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_register_device", RESULT);
  for (const value of [undefined, "short", "has spaces in it!", "x".repeat(129)]) {
    const res = await t.invoke(options, handler, {
      body,
      user,
      headers: value === undefined ? {} : { "X-Stuco-Installation": value },
    });
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "validation_failed");
    assert("headers.X-Stuco-Installation" in (res.error?.details?.["fields"] as Record<string, string>));
  }
  assertEquals(t.db.rpcCalls("svc_register_device").length, 0);
});

Deno.test("device-register: body validation failures are 422 before the RPC", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_register_device", RESULT);
  for (const bad of [
    { ...body, platform: "windows" },
    { ...body, label: "x".repeat(61) },
    { platform: "ios" },
    { ...body, app_version: "1".repeat(21) },
  ]) {
    const res = await t.invoke(options, handler, { body: bad, user, headers });
    assertEquals(res.status, 422);
  }
  assertEquals(t.db.rpcCalls("svc_register_device").length, 0);
});

Deno.test("device-register: an inactive account is 403 account_inactive", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_register_device", () => {
    throw sqlError("account_inactive");
  });
  const res = await t.invoke(options, handler, { body, user, headers });
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "account_inactive");
});

Deno.test("device-register: 10 per hour per user", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_register_device", RESULT);
  for (let i = 0; i < 10; i++) {
    assertEquals((await t.invoke(options, handler, { body, user, headers })).status, 200);
  }
  const over = await t.invoke(options, handler, { body, user, headers });
  assertEquals(over.status, 429);
  assertEquals(over.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("svc_register_device").length, 10);
  // Another student is unaffected.
  const other = await t.invoke(options, handler, { body, user: t.db.addUser(), headers });
  assertEquals(other.status, 200);
});

Deno.test("device-register: no session is 401 and counts nothing", async () => {
  using t = createTestHarness();
  const res = await t.invoke(options, handler, { body, headers });
  assertEquals(res.status, 401);
  assertEquals(t.db.rpcNames().length, 0);
});

Deno.test("device-register: an unexpected RPC shape is 500 and leaks nothing", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_register_device", { ...RESULT, member_code: "bad" });
  const res = await t.invoke(options, handler, { body, user, headers });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
  assert(!JSON.stringify(res.body).includes(SECRET));
  t.logs.assertNotContains(SECRET);
});

Deno.test("device-register: maintenance is enforced", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_register_device", RESULT);
  t.db.setMaintenance("all");
  const res = await t.invoke(options, handler, { body, user, headers });
  assertEquals(res.status, 503);
  assertEquals(t.db.rpcCalls("svc_register_device").length, 0);
});
