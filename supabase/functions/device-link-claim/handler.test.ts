// Tests for `device-link-claim` (API Part 2 §9.8).

import { assertEquals, assertExists } from "@std/assert";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const BRANCH = "44444444-4444-4444-8444-444444444444";
const DEVICE = "99999999-9999-4999-8999-999999999999";
const NONCE = "ef".repeat(32);

function setup(t: TestHarness) {
  t.db.onRpc("svc_claim_device_link", { device_id: DEVICE, business_id: BIZ, branch_id: BRANCH });
  t.db.setTable("branches", [{ id: BRANCH, name: "Milsom Street" }]);
  t.db.setTable("businesses", [{ id: BIZ, display_name: "Sally Lunn's" }]);
  return t.db.addUser({ isAnonymous: true });
}

Deno.test("device-link-claim: an anonymous session claims the link", async () => {
  using t = createTestHarness();
  const phone = setup(t);
  const res = await t.invoke(options, handler, {
    body: { nonce: NONCE },
    user: phone,
    client: "business-android/1.0.0",
  });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    staff_device_id: DEVICE,
    business_id: BIZ,
    branch_id: BRANCH,
    branch_name: "Milsom Street",
    business_name: "Sally Lunn's",
  });
  const call = t.db.rpcCalls("svc_claim_device_link")[0];
  assertExists(call);
  assertEquals(call.role, "service");
  assertEquals(call.args, { p_device_auth: phone.id, p_nonce: NONCE });
  assertEquals(res.logLine?.["entity_id"], DEVICE);
  t.logs.assertNotContains(NONCE, phone.jwt);
});

Deno.test("device-link-claim: 401 without a session", async () => {
  using t = createTestHarness();
  setup(t);
  const res = await t.invoke(options, handler, { body: { nonce: NONCE } });
  assertEquals(res.status, 401);
});

Deno.test("device-link-claim: a real (non-anonymous) account can never become a staff device", async () => {
  using t = createTestHarness();
  setup(t);
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  const res = await t.invoke(options, handler, { body: { nonce: NONCE }, user: owner });
  assertEquals([res.status, res.error?.code], [403, "forbidden"]);
  assertEquals(t.db.rpcCalls("svc_claim_device_link").length, 0);
});

Deno.test("device-link-claim: malformed nonces are 422 and never reach SQL", async () => {
  using t = createTestHarness();
  const phone = setup(t);
  for (const nonce of ["", "stuco-link:1:" + NONCE, "EF".repeat(32), "ef".repeat(31)]) {
    const res = await t.invoke(options, handler, { body: { nonce }, user: phone });
    assertEquals(res.status, 422);
    assertExists((res.error?.details?.["fields"] as Record<string, string>)["nonce"]);
  }
  assertEquals(t.db.rpcCalls("svc_claim_device_link").length, 0);
});

Deno.test("device-link-claim: Idempotency-Key required; replay does not claim twice", async () => {
  using t = createTestHarness();
  const phone = setup(t);
  const noKey = await t.invoke(options, handler, {
    body: { nonce: NONCE },
    user: phone,
    idempotencyKey: null,
  });
  assertEquals(noKey.error?.code, "idempotency_key_required");
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: { nonce: NONCE },
    user: phone,
    idempotencyKey: key,
  });
  const again = await t.invoke(options, handler, {
    body: { nonce: NONCE },
    user: phone,
    idempotencyKey: key,
  });
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_claim_device_link").length, 1);
});

Deno.test("device-link-claim: every SQL refusal keeps its catalogue code", async () => {
  const cases: [string, number][] = [
    ["link_expired", 422],
    ["not_allowed", 403],
    ["already_linked", 422],
    ["plan_limit_devices", 422],
  ];
  for (const [code, status] of cases) {
    using t = createTestHarness();
    const phone = setup(t);
    t.db.onRpc("svc_claim_device_link", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: { nonce: NONCE }, user: phone });
    assertEquals([res.status, res.error?.code], [status, code]);
  }
});
