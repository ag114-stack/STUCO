// Tests for `business-submit` (API Part 2 §9.4).

import { assertEquals, assertExists } from "@std/assert";
import { normaliseTimestamps } from "@stuco/core/time/index.ts";
import { createTestHarness, sqlError } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const OFFER = "66666666-6666-4666-8666-666666666666";
const SUBMITTED = {
  status: "pending",
  submitted_at: "2026-12-08T10:00:00.123+00:00",
  offers_submitted: 1,
  offers_skipped: [{ offer_id: OFFER, reason: "image_required" }],
  replayed: false,
};

Deno.test("business-submit: happy path via the service RPC", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  t.db.onRpc("svc_business_submit", SUBMITTED);
  const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
  assertEquals(res.status, 200);
  const { replayed: _r, ...expected } = SUBMITTED;
  assertEquals(res.data, normaliseTimestamps(expected));
  const call = t.db.rpcCalls("svc_business_submit")[0];
  assertExists(call);
  assertEquals(call.role, "service");
  assertEquals(call.args, { p_actor: owner.id, p_business: BIZ });
  assertEquals(res.logLine?.["entity_id"], BIZ);
});

Deno.test("business-submit: 401 without a session; anonymous sessions refused", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_business_submit", SUBMITTED);
  const none = await t.invoke(options, handler, { body: { business_id: BIZ } });
  assertEquals(none.status, 401);
  const anon = t.db.addUser({ isAnonymous: true });
  const staff = await t.invoke(options, handler, { body: { business_id: BIZ }, user: anon });
  assertEquals(staff.status, 403);
  assertEquals(staff.error?.code, "not_allowed");
  assertEquals(t.db.rpcCalls("svc_business_submit").length, 0);
});

Deno.test("business-submit: validation and missing Idempotency-Key", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  t.db.onRpc("svc_business_submit", SUBMITTED);
  const bad = await t.invoke(options, handler, { body: { business_id: "nope" }, user: owner });
  assertEquals(bad.status, 422);
  assertExists((bad.error?.details?.["fields"] as Record<string, string>)["business_id"]);
  const noKey = await t.invoke(options, handler, {
    body: { business_id: BIZ },
    user: owner,
    idempotencyKey: null,
  });
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_business_submit").length, 0);
});

Deno.test("business-submit: replay returns the stored response without a second RPC call", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  t.db.onRpc("svc_business_submit", SUBMITTED);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: { business_id: BIZ },
    user: owner,
    idempotencyKey: key,
  });
  const again = await t.invoke(options, handler, {
    body: { business_id: BIZ },
    user: owner,
    idempotencyKey: key,
  });
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_business_submit").length, 1);
});

Deno.test("business-submit: every documented refusal maps to its catalogue status", async () => {
  const cases: [string, Record<string, unknown> | undefined, number][] = [
    ["not_allowed", undefined, 403],
    ["not_found", undefined, 404],
    ["business_inactive", undefined, 403],
    ["image_required", undefined, 422],
    ["validation_failed", { missing: ["business_terms", "logo"] }, 422],
  ];
  for (const [code, details, status] of cases) {
    using t = createTestHarness();
    const owner = t.db.addUser();
    t.db.onRpc("svc_business_submit", () => {
      throw sqlError(code, details);
    });
    const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
    assertEquals(res.status, status, code);
    assertEquals(res.error?.code, code);
    if (details !== undefined) assertEquals(res.error?.details, details);
  }
});

Deno.test("business-submit: a stored 4xx refusal is replayed for the same key", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  t.db.onRpc("svc_business_submit", () => {
    throw sqlError("image_required");
  });
  const key = crypto.randomUUID();
  await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner, idempotencyKey: key });
  const again = await t.invoke(options, handler, {
    body: { business_id: BIZ },
    user: owner,
    idempotencyKey: key,
  });
  assertEquals(again.error?.code, "image_required");
  assertEquals(t.db.rpcCalls("svc_business_submit").length, 1);
});

Deno.test("business-submit: an unexpected RPC shape is a 500", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  t.db.onRpc("svc_business_submit", { status: "weird" });
  const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
  assertEquals(res.status, 500);
});
