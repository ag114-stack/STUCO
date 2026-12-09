// Unit tests for `admin-user-signout` (Part 3 §11.4; Appendix A6; ADM-24). svc_admin_user_signout
// is stubbed; the realtime broadcast endpoint is the fetch stub's.

import { assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { broadcastCalls, createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const TARGET = "0e9d5b9b-4aee-4f2c-9deb-0c0c1e7b9d10";
const DEVICE = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const REASON = "Phone lost on a night out";
const ADMIN_CLIENT = "web/2027.09.1";
const req = { user_id: TARGET, reason: REASON };

function stub(t: TestHarness, extra: Record<string, unknown> = {}) {
  t.db.onRpc("svc_admin_user_signout", () => ({
    devices_revoked: 1,
    sessions_revoked: 2,
    _broadcasts: [
      { topic: `device:${DEVICE}`, event: "revoked", payload: { reason: "signed_out" }, private: true },
    ],
    ...extra,
  }));
}

function invoke(t: TestHarness, user: { jwt: string } | undefined, body: unknown = req, key?: string) {
  return t.invoke(options, handler, {
    body,
    ...(user === undefined ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: ADMIN_CLIENT,
  });
}

Deno.test(
  "admin-user-signout: an aal2 support admin signs the person out with the SERVICE client",
  async () => {
    using t = createTestHarness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
    stub(t);
    const res = await invoke(t, admin, { ...req, reason: `  ${REASON}  ` });
    assertEquals(res.status, 200);
    assertEquals(res.data, { devices_revoked: 1, sessions_revoked: true });
    const call = t.db.rpcCalls("svc_admin_user_signout")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, { p_actor: admin.id, p_user: TARGET, p_reason: REASON });
    assertEquals(res.logLine?.["entity_id"], TARGET);
    assertEquals(res.logLine?.["user_type"], "admin");
    t.logs.assertNotContains(REASON, admin.jwt);
  },
);

Deno.test(
  "admin-user-signout: super_admin may call; the device broadcast goes out once, a replay sends nothing",
  async () => {
    using t = createTestHarness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    stub(t);
    const key = crypto.randomUUID();
    const first = await invoke(t, admin, req, key);
    assertEquals(first.status, 200);
    const again = await invoke(t, admin, req, key);
    assertEquals(again.meta?.replayed, true);
    assertEquals(again.data, first.data);
    assertEquals(t.db.rpcCalls("svc_admin_user_signout").length, 1);
    assertEquals(broadcastCalls(t.net).length, 1);
    assertEquals(t.db.broadcasts[0]?.topic, `device:${DEVICE}`);
  },
);

Deno.test("admin-user-signout: caller checks run before the body is read or SQL is called", async () => {
  const cases: [string, (t: TestHarness) => { jwt: string } | undefined, number, string][] = [
    ["no session", () => undefined, 401, "unauthenticated"],
    ["owner", (t) => t.db.addUser({ aal: "aal2", claim: { roles: ["business_user"] } }), 403, "forbidden"],
    ["no MFA", (t) => t.db.addUser({ aal: "aal1", adminRole: "super_admin" }), 403, "mfa_required"],
    ["moderator", (t) => t.db.addUser({ aal: "aal2", adminRole: "moderator" }), 403, "forbidden"],
    ["sales", (t) => t.db.addUser({ aal: "aal2", adminRole: "sales" }), 403, "forbidden"],
    ["finance", (t) => t.db.addUser({ aal: "aal2", adminRole: "finance" }), 403, "forbidden"],
  ];
  for (const [label, make, status, code] of cases) {
    using t = createTestHarness();
    stub(t);
    const res = await invoke(t, make(t), { id: "x" });
    assertEquals(res.status, status, label);
    assertEquals(res.error?.code, code, label);
    assertEquals(t.db.rpcCalls("svc_admin_user_signout").length, 0, label);
    assertEquals(t.db.idempotency.size, 0, label);
  }
});

Deno.test("admin-user-signout: invalid body → 422; oversized body → 413", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
  stub(t);
  const res = await invoke(t, admin, { user_id: "nope", reason: " " });
  assertEquals(res.status, 422);
  assertEquals(Object.keys(res.error?.details?.["fields"] as object).sort(), ["reason", "user_id"]);
  const big = await invoke(t, admin, { ...req, pad: "x".repeat(70 * 1024) });
  assertEquals(big.status, 413);
  assertEquals(t.db.rpcCalls("svc_admin_user_signout").length, 0);
});

Deno.test("admin-user-signout: SQL refusals pass through", async () => {
  for (const [code, status] of [
    ["not_allowed", 403],
    ["reason_required", 422],
    ["not_found", 404],
    ["validation_failed", 422],
  ] as const) {
    using t = createTestHarness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    t.db.onRpc("svc_admin_user_signout", () => {
      throw sqlError(code);
    });
    const res = await invoke(t, admin);
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
    assertEquals(broadcastCalls(t.net).length, 0, code);
  }
});

Deno.test("admin-user-signout: a malformed SQL result is a 500", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
  t.db.onRpc("svc_admin_user_signout", () => ({ devices_revoked: "many" }));
  const res = await invoke(t, admin);
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

Deno.test(
  "admin-user-signout: Idempotency-Key required; a different body under the same key conflicts",
  async () => {
    using t = createTestHarness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
    stub(t);
    const missing = await t.invoke(options, handler, {
      body: req,
      user: admin,
      idempotencyKey: null,
      client: ADMIN_CLIENT,
    });
    assertEquals(missing.status, 400);
    assertEquals(missing.error?.code, "idempotency_key_required");
    const key = crypto.randomUUID();
    await invoke(t, admin, req, key);
    const conflict = await invoke(t, admin, { ...req, reason: "Another reason entirely" }, key);
    assertEquals(conflict.status, 409);
    assertEquals(conflict.error?.code, "idempotency_conflict");
  },
);

Deno.test("admin-user-signout: the shared admin limit applies (120 a minute per admin)", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
  stub(t);
  assertEquals(RATE_LIMITS.admin.max, 120);
  t.db.rateLimitHits.set(rateLimitKey("admin", admin.id), RATE_LIMITS.admin.max);
  const res = await invoke(t, admin);
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("svc_admin_user_signout").length, 0);
});
