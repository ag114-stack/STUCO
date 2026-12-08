// Unit tests for `account-delete-cancel` (API Appendix A4). The RPC is stubbed by the fake.

import { assert, assertEquals } from "@std/assert";
import { createTestHarness, sqlError } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

Deno.test("account-delete-cancel: restores the status held before the request", async () => {
  for (const status of ["active", "suspended"]) {
    using t = createTestHarness();
    const user = t.db.addUser({ claim: { roles: ["student"] } });
    t.db.onRpc("svc_cancel_account_deletion", { status });
    const res = await t.invoke(options, handler, { body: {}, user });
    assertEquals(res.status, 200);
    assertEquals(res.data, { status });
    const call = t.db.rpcCalls("svc_cancel_account_deletion")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, { p_user: user.id });
    assertEquals(res.logLine?.["entity_id"], user.id);
  }
});

Deno.test("account-delete-cancel: an empty body and unknown fields are accepted (§1.9 strip)", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_cancel_account_deletion", { status: "active" });
  const empty = await t.invoke(options, handler, { method: "POST", user });
  assertEquals(empty.status, 200);
  const extra = await t.invoke(options, handler, { body: { user_id: crypto.randomUUID() }, user });
  assertEquals(extra.status, 200);
  // The target is always the verified caller, never a body field.
  for (const call of t.db.rpcCalls("svc_cancel_account_deletion")) assertEquals(call.args["p_user"], user.id);
});

Deno.test("account-delete-cancel: Appendix A4 refusals", async () => {
  const cases: [string, number][] = [
    ["not_found", 404],
    ["deletion_window_passed", 422],
  ];
  for (const [code, status] of cases) {
    using t = createTestHarness();
    const user = t.db.addUser();
    t.db.onRpc("svc_cancel_account_deletion", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: {}, user });
    assertEquals(res.status, status, code);
    assertEquals(res.error?.code, code);
  }
});

Deno.test("account-delete-cancel: deletion_window_passed carries the A4 copy", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_cancel_account_deletion", () => {
    throw sqlError("deletion_window_passed");
  });
  const res = await t.invoke(options, handler, { body: {}, user });
  assertEquals(res.error?.message, "Your account has been deleted. You can sign up again.");
});

Deno.test("account-delete-cancel: 5 per hour per user", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_cancel_account_deletion", { status: "active" });
  for (let i = 0; i < 5; i++) {
    assertEquals((await t.invoke(options, handler, { body: {}, user })).status, 200);
  }
  const over = await t.invoke(options, handler, { body: {}, user });
  assertEquals(over.status, 429);
  assertEquals(over.error?.code, "rate_limited");
  assert(Number(over.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("svc_cancel_account_deletion").length, 5);
});

Deno.test("account-delete-cancel: idempotent replay and required key", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_cancel_account_deletion", { status: "active" });
  const key = crypto.randomUUID();
  await t.invoke(options, handler, { body: {}, user, idempotencyKey: key });
  const replay = await t.invoke(options, handler, { body: {}, user, idempotencyKey: key });
  assertEquals(replay.meta?.replayed, true);
  assertEquals(replay.data, { status: "active" });
  assertEquals(t.db.rpcCalls("svc_cancel_account_deletion").length, 1);

  // Another user cannot replay (or learn) this user's result with the same key.
  const other = await t.invoke(options, handler, { body: {}, user: t.db.addUser(), idempotencyKey: key });
  assertEquals(other.status, 409);
  assertEquals(other.error?.code, "idempotency_conflict");

  const missing = await t.invoke(options, handler, { body: {}, user, idempotencyKey: null });
  assertEquals(missing.status, 400);
});

Deno.test("account-delete-cancel: no session is 401", async () => {
  using t = createTestHarness();
  const res = await t.invoke(options, handler, { body: {} });
  assertEquals(res.status, 401);
  assertEquals(t.db.rpcNames().length, 0);
});

Deno.test("account-delete-cancel: an unexpected RPC shape is 500", async () => {
  using t = createTestHarness();
  const user = t.db.addUser();
  t.db.onRpc("svc_cancel_account_deletion", { status: "pending_deletion" });
  const res = await t.invoke(options, handler, { body: {}, user });
  assertEquals(res.status, 500);
  assertEquals(t.db.idempotency.size, 0);
});
