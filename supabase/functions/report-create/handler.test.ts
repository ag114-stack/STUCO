// Unit tests for `report-create` (API Part 2 §9.14). No database or network: create_report is
// stubbed on the harness's Supabase fake.

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { handler, isOwnPhotoPath, options, ReportContext } from "./handler.ts";

const OFFER = "1b0a6f0e-5d55-4c39-9a52-1f1f2b8f0a01";
const BRANCH = "2c1b7f1f-6e66-4d4a-8b63-2a2a3c9f1b02";
const CASE = "3d2c8a2a-7f77-4e5b-9c74-3b3b4d0a2c03";
const PHOTO = "4e3d9b3b-8a88-4f6c-8d85-4c4c5e1b3d04";
const BUSINESS = "5f4e0c4c-9b99-4a7d-8e96-5d5d6f2c4e05";

function stubCreate(t: TestHarness, result: Record<string, unknown> = {}) {
  t.db.onRpc("create_report", () => ({ case_id: CASE, attached: false, priority: "high", ...result }));
}

function student(t: TestHarness): TestUser {
  return t.db.addUser({ claim: { roles: ["student"] } });
}

const storeRefused = { reason: "store_refused", offer_id: OFFER, branch_id: BRANCH };

Deno.test("report-create: files a report through the service client as the verified user", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  const res = await t.invoke(options, handler, {
    body: {
      ...storeRefused,
      comment: "  The cashier said the offer had ended.  ",
      photo_path: `${me.id}/${PHOTO}.jpg`,
      context: { app_version: "1.0.0", screen: "redeem", last_error_code: "too_far", lat: 51.38, lng: -2.36 },
      reporter_id: crypto.randomUUID(), // ignored: the reporter is never taken from the body
    },
    user: me,
  });
  assertEquals(res.status, 201);
  assertEquals(res.data, { case_id: CASE, attached: false, priority: "high" });
  assertEquals(res.logLine?.["entity_id"], CASE);

  const call = t.db.rpcCalls("create_report")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, {
    p_reporter: me.id,
    p_reason: "store_refused",
    p_offer: OFFER,
    p_branch: BRANCH,
    p_redemption: null,
    p_business: null,
    p_comment: "The cashier said the offer had ended.",
    p_photo_path: `${me.id}/${PHOTO}.jpg`,
    // Coordinates and unknown keys are stripped before SQL sees the context.
    p_context: { app_version: "1.0.0", screen: "redeem", last_error_code: "too_far" },
  });
  assertEquals(t.db.unhandledRpcs, []);
  t.logs.assertNotContains(me.jwt, "cashier", PHOTO, "51.38", "@example.test");
});

Deno.test("report-create: attached to an existing case; empty comment becomes null", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t, { attached: true, priority: "normal" });
  t.db.setTable("businesses", [{ id: BUSINESS }]);
  const res = await t.invoke(options, handler, {
    body: { reason: "wrong_info", business_id: BUSINESS, comment: "   " },
    user: me,
  });
  assertEquals(res.status, 201);
  assertEquals(t.db.calls.filter((c) => c.kind === "select" && c.name === "businesses")[0]?.role, "service");
  assertEquals(res.data, { case_id: CASE, attached: true, priority: "normal" });
  const args = t.db.rpcCalls("create_report")[0]?.args;
  assertEquals(args?.["p_comment"], null);
  assertEquals(args?.["p_context"], {});
});

Deno.test("report-create: no session → 401, nothing counted or called", async () => {
  using t = createTestHarness();
  stubCreate(t);
  const res = await t.invoke(options, handler, { body: storeRefused });
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.db.rpcNames(), []);
});

Deno.test("report-create: invalid body → 422 validation_failed with field errors", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  const res = await t.invoke(options, handler, {
    body: { reason: "made_up", offer_id: "not-a-uuid", comment: "x".repeat(501) },
    user: me,
  });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  const fields = res.error?.details?.["fields"] as Record<string, string>;
  assert("reason" in fields && "offer_id" in fields && "comment" in fields);
  assertEquals(t.db.rpcCalls("create_report").length, 0);
});

Deno.test("report-create: a photo path outside the caller's own folder is refused", async () => {
  using t = createTestHarness();
  const me = student(t);
  const other = crypto.randomUUID();
  stubCreate(t);
  for (const photo_path of [
    `${other}/${PHOTO}.jpg`, // someone else's folder
    `${me.id}/../${other}/${PHOTO}.jpg`,
    `/${me.id}/${PHOTO}.jpg`,
    `${me.id}/${PHOTO}.svg`,
    `${me.id}/photo.jpg`,
  ]) {
    const res = await t.invoke(options, handler, { body: { ...storeRefused, photo_path }, user: me });
    assertEquals(res.status, 422, photo_path);
    assertEquals(Object.keys(res.error?.details?.["fields"] as object), ["photo_path"]);
  }
  assertEquals(t.db.rpcCalls("create_report").length, 0);
});

Deno.test("report-create: isOwnPhotoPath", () => {
  const me = crypto.randomUUID();
  assert(isOwnPhotoPath(`${me}/${PHOTO}.webp`, me));
  assert(isOwnPhotoPath(`${me}/${PHOTO}.png`, me.toUpperCase()));
  assert(!isOwnPhotoPath(`${me}/${PHOTO}.jpg/x`, me));
  assert(!isOwnPhotoPath(`${crypto.randomUUID()}/${PHOTO}.jpg`, me));
});

Deno.test("report-create: idempotent replay returns the stored result without a second report", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body: storeRefused, user: me, idempotencyKey: key });
  const again = await t.invoke(options, handler, { body: storeRefused, user: me, idempotencyKey: key });
  assertEquals(first.status, 201);
  assertEquals(again.status, 201);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("create_report").length, 1);

  // Same key, different body → 409; another user's key → 409.
  const changed = await t.invoke(options, handler, {
    body: { ...storeRefused, reason: "other" },
    user: me,
    idempotencyKey: key,
  });
  assertEquals(changed.error?.code, "idempotency_conflict");
  const stranger = await t.invoke(options, handler, {
    body: storeRefused,
    user: student(t),
    idempotencyKey: key,
  });
  assertEquals(stranger.error?.code, "idempotency_conflict");
  assertEquals(t.db.rpcCalls("create_report").length, 1);
});

Deno.test("report-create: missing Idempotency-Key → 400", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  const res = await t.invoke(options, handler, { body: storeRefused, user: me, idempotencyKey: null });
  assertEquals(res.status, 400);
  assertEquals(res.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("create_report").length, 0);
});

Deno.test("report-create: SQL refusals are passed through with their catalogue status", async () => {
  for (const [code, status] of [
    ["account_inactive", 403],
    ["not_found", 404],
    ["business_required", 422],
    ["mismatched_business", 422],
  ] as const) {
    using t = createTestHarness();
    const me = student(t);
    t.db.onRpc("create_report", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: storeRefused, user: me });
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
  }
});

Deno.test("report-create: 10 per day per user, then 429 with Retry-After", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  t.db.rateLimitHits.set(rateLimitKey("report-create", me.id), RATE_LIMITS["report-create"].max);
  const res = await t.invoke(options, handler, { body: storeRefused, user: me });
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(Number(res.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("create_report").length, 0);
  // Another student is not affected.
  const other = await t.invoke(options, handler, { body: storeRefused, user: student(t) });
  assertEquals(other.status, 201);
});

Deno.test("report-create: an unknown business_id is 404 not_found, never a foreign-key 500", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  t.db.setTable("businesses", [{ id: BUSINESS }]);
  const res = await t.invoke(options, handler, {
    body: { reason: "wrong_info", business_id: crypto.randomUUID() },
    user: me,
  });
  assertEquals(res.status, 404);
  assertEquals(res.error?.code, "not_found");
  assertEquals(t.db.rpcCalls("create_report").length, 0);
  // Without a business_id there is nothing to look up: SQL decides from the offer/branch.
  await t.invoke(options, handler, { body: storeRefused, user: me });
  assertEquals(t.db.calls.filter((c) => c.kind === "select" && c.name === "businesses").length, 1);
});

Deno.test("report-create: context fields are bounded tokens, not free text", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  for (const [context, field] of [
    [{ app_version: "1.0.0 ".repeat(2000) }, "context.app_version"],
    [{ app_version: "Jane Smith, 07700 900123" }, "context.app_version"],
    [{ last_error_code: "x".repeat(65) }, "context.last_error_code"],
    [{ last_error_code: "My name is Jane" }, "context.last_error_code"],
    [{ screen: "a long sentence about what happened" }, "context.screen"],
  ] as const) {
    const res = await t.invoke(options, handler, { body: { ...storeRefused, context }, user: me });
    assertEquals(res.status, 422, field);
    assertEquals(Object.keys(res.error?.details?.["fields"] as object), [field]);
  }
  assertEquals(t.db.rpcCalls("create_report").length, 0);

  // A well-formed but unknown error code is dropped rather than refusing the report.
  const res = await t.invoke(options, handler, {
    body: {
      ...storeRefused,
      context: { app_version: "1.2.3+45", last_error_code: "jane_smith", screen: "offer/[id]" },
    },
    user: me,
  });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("create_report")[0]?.args["p_context"], {
    app_version: "1.2.3+45",
    screen: "offer/[id]",
  });
  t.logs.assertNotContains("jane_smith");
});

Deno.test("report-create: ReportContext keeps catalogue codes", () => {
  assertEquals(ReportContext.parse({ last_error_code: "too_far" }), { last_error_code: "too_far" });
  assertEquals(ReportContext.parse(undefined), {});
});

Deno.test("report-create: a replay still succeeds after the daily limit is used up", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body: storeRefused, user: me, idempotencyKey: key });
  assertEquals(first.status, 201);
  t.db.rateLimitHits.set(rateLimitKey("report-create", me.id), RATE_LIMITS["report-create"].max);
  const again = await t.invoke(options, handler, { body: storeRefused, user: me, idempotencyKey: key });
  assertEquals(again.status, 201);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(
    t.db.rateLimitHits.get(rateLimitKey("report-create", me.id)),
    RATE_LIMITS["report-create"].max,
  );
  const fresh = await t.invoke(options, handler, { body: storeRefused, user: me });
  assertEquals(fresh.status, 429);
  assertEquals(t.db.rpcCalls("create_report").length, 1);
  // The 429 is not stored, so its key stays usable once the window has passed.
  assertEquals(t.db.idempotency.size, 1);
});

Deno.test("report-create: a replay spends no quota", async () => {
  using t = createTestHarness();
  const me = student(t);
  stubCreate(t);
  const key = crypto.randomUUID();
  await t.invoke(options, handler, { body: storeRefused, user: me, idempotencyKey: key });
  await t.invoke(options, handler, { body: storeRefused, user: me, idempotencyKey: key });
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("report-create", me.id)), 1);
});

Deno.test("report-create: an unexpected RPC shape is a 500 with nothing leaked", async () => {
  using t = createTestHarness();
  const me = student(t);
  t.db.onRpc("create_report", { case_id: "nope" });
  const res = await t.invoke(options, handler, { body: storeRefused, user: me });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});
