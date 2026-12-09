// Unit tests for `admin-owner-recovery` (ADM-76, D66, runbook §9.8). svc_recover_owner is
// stubbed; the Supabase Auth admin API is intercepted (the shared fake does not serve it).

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { interceptSupabase, type InterceptedCall } from "../cron-dispatch/test_helpers.ts";
import { createTestHarness, jsonResponse, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const OWNER = "5e4d3c2b-1a09-4877-9665-544332211000";
const EMAIL = "new.owner.mailbox@example.org";
const REASON = "Phone stolen; met at the shop and verified";
const ADMIN_CLIENT = "web/2027.09.1";
const body = {
  business_id: BIZ,
  user_id: OWNER,
  checks: ["photo_id", "phone_callback"],
  callback_source: "google_listing",
  new_login_email: EMAIL,
  reason: REASON,
};

function stubRecover(t: TestHarness) {
  let replayed = false;
  t.db.onRpc("svc_recover_owner", (args) => {
    const out = {
      business_id: args["p_business"],
      user_id: args["p_user"],
      checks: ["phone_callback", "photo_id"],
      callback_source: "google_listing",
      business_record_kind: null,
      mfa_factors_removed: 1,
      identities_removed: 1,
      email_links_revoked: 2,
      sessions_revoked: 3,
      replayed,
    };
    replayed = true;
    return out;
  });
}

type AuthAnswer = (call: InterceptedCall) => Response;
const authOk: AuthAnswer = (call) =>
  jsonResponse(200, { id: OWNER, aud: "authenticated", email: (call.body as { email?: string }).email });

function auth(answer: AuthAnswer = authOk) {
  return interceptSupabase((call) =>
    call.method === "PUT" && call.path === `/auth/v1/admin/users/${OWNER}` ? answer(call) : null,
  );
}

function invoke(t: TestHarness, user: { jwt: string } | undefined, b: unknown = body, key?: string) {
  return t.invoke(options, handler, {
    body: b,
    ...(user === undefined ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: ADMIN_CLIENT,
  });
}

Deno.test("admin-owner-recovery: resets login methods in SQL, then moves the login email", async () => {
  using t = createTestHarness();
  using a = auth();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRecover(t);
  const res = await invoke(t, admin);
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    business_id: BIZ,
    user_id: OWNER,
    checks: ["phone_callback", "photo_id"],
    sessions_revoked: 3,
    identities_removed: 1,
    mfa_factors_removed: 1,
    email_links_revoked: 2,
    email_updated: true,
  });
  const call = t.db.rpcCalls("svc_recover_owner")[0];
  assertEquals(call?.role, "service");
  const args = call?.args ?? {};
  assertEquals(args["p_actor"], admin.id);
  assertEquals(args["p_business"], BIZ);
  assertEquals(args["p_user"], OWNER);
  assertEquals(args["p_checks"], ["photo_id", "phone_callback"]);
  assertEquals(args["p_evidence"], { callback_source: "google_listing" });
  assertEquals(args["p_new_email"], EMAIL);
  assertEquals(args["p_reason"], REASON);
  assert(/^[0-9a-f]{64}$/.test(String(args["p_request_key"])));
  const [put] = a.callsTo("PUT", `/auth/v1/admin/users/${OWNER}`);
  assertEquals((put?.body as Record<string, unknown>)["email"], EMAIL);
  assertEquals((put?.body as Record<string, unknown>)["email_confirm"], true);
  assertEquals(res.logLine?.["entity_id"], BIZ);
  t.logs.assertNotContains(EMAIL, "new.owner", REASON, admin.jwt);
});

Deno.test("admin-owner-recovery: only an aal2 super_admin; checks run before SQL", async () => {
  const cases: [string, (t: TestHarness) => { jwt: string } | undefined, number, string][] = [
    ["no session", () => undefined, 401, "unauthenticated"],
    ["owner", (t) => t.db.addUser({ aal: "aal2", claim: { roles: ["business_user"] } }), 403, "forbidden"],
    ["no MFA", (t) => t.db.addUser({ aal: "aal1", adminRole: "super_admin" }), 403, "mfa_required"],
    ["moderator", (t) => t.db.addUser({ aal: "aal2", adminRole: "moderator" }), 403, "forbidden"],
    ["support", (t) => t.db.addUser({ aal: "aal2", adminRole: "support" }), 403, "forbidden"],
  ];
  for (const [label, make, status, code] of cases) {
    using t = createTestHarness();
    using a = auth();
    stubRecover(t);
    const res = await invoke(t, make(t), { business_id: "x" });
    assertEquals(res.status, status, label);
    assertEquals(res.error?.code, code, label);
    assertEquals(t.db.rpcCalls("svc_recover_owner").length, 0, label);
    assertEquals(a.calls.length, 0, label);
  }
});

Deno.test(
  "admin-owner-recovery: validation refinements → 422 with the field; 413 when oversized",
  async () => {
    using t = createTestHarness();
    using _a = auth();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    stubRecover(t);
    const cases: [Record<string, unknown>, string][] = [
      [{ ...body, checks: ["photo_id"] }, "checks"],
      [{ ...body, checks: ["photo_id", "photo_id"] }, "checks"],
      [{ ...body, callback_source: undefined }, "callback_source"],
      [{ ...body, checks: ["photo_id", "business_record"] }, "business_record_kind"],
      [{ ...body, new_login_email: "nope" }, "new_login_email"],
      [{ ...body, reason: "short" }, "reason"],
    ];
    for (const [b, field] of cases) {
      const res = await invoke(t, admin, b);
      assertEquals(res.status, 422, field);
      assert(Object.keys(res.error?.details?.["fields"] as object).includes(field), field);
    }
    const big = await invoke(t, admin, { ...body, pad: "x".repeat(70 * 1024) });
    assertEquals(big.status, 413);
    assertEquals(t.db.rpcCalls("svc_recover_owner").length, 0);
    t.logs.assertNotContains(EMAIL);
  },
);

Deno.test("admin-owner-recovery: SQL refusals pass through and Auth is not called", async () => {
  for (const [code, status] of [
    ["not_allowed", 403],
    ["validation_failed", 422],
    ["invalid_email", 422],
    ["reason_required", 422],
    ["not_found", 404],
    ["login_email_in_use", 409],
  ] as const) {
    using t = createTestHarness();
    using a = auth();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    t.db.onRpc("svc_recover_owner", () => {
      throw sqlError(code);
    });
    const res = await invoke(t, admin);
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
    assertEquals(a.calls.length, 0, code);
  }
});

Deno.test("admin-owner-recovery: Auth email_exists → 409 login_email_in_use", async () => {
  using t = createTestHarness();
  using _a = auth(() => jsonResponse(422, { code: 422, error_code: "email_exists", msg: "exists" }));
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRecover(t);
  const res = await invoke(t, admin);
  assertEquals(res.status, 409);
  assertEquals(res.error?.code, "login_email_in_use");
  t.logs.assertNotContains(EMAIL, REASON);
});

Deno.test(
  "admin-owner-recovery: Auth 500 → 503 not stored; a same-key retry replays SQL and succeeds",
  async () => {
    using t = createTestHarness();
    let failing = true;
    using a = auth((call) => (failing ? jsonResponse(500, { msg: "down" }) : authOk(call)));
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    stubRecover(t);
    const key = crypto.randomUUID();
    const first = await invoke(t, admin, body, key);
    assertEquals(first.status, 503);
    assertEquals(first.error?.code, "dependency_unavailable");
    failing = false;
    const retry = await invoke(t, admin, body, key);
    assertEquals(retry.status, 200);
    assertEquals(retry.meta?.replayed, undefined);
    const calls = t.db.rpcCalls("svc_recover_owner");
    assertEquals(calls.length, 2);
    // Same key and body → same SQL key, so SQL replays instead of resetting again.
    assertEquals(calls[0]?.args["p_request_key"], calls[1]?.args["p_request_key"]);
    assertEquals(a.calls.length, 2);
    t.logs.assertNotContains(EMAIL, REASON);
  },
);

Deno.test("admin-owner-recovery: a network failure reaching Auth → 503", async () => {
  using t = createTestHarness();
  using _a = auth(() => {
    throw new TypeError("auth unreachable");
  });
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRecover(t);
  const res = await invoke(t, admin);
  assertEquals(res.status, 503);
  assertEquals(res.error?.code, "dependency_unavailable");
});

Deno.test(
  "admin-owner-recovery: replay returns the stored body with no second RPC or Auth call",
  async () => {
    using t = createTestHarness();
    using a = auth();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    stubRecover(t);
    const key = crypto.randomUUID();
    const first = await invoke(t, admin, body, key);
    const again = await invoke(t, admin, body, key);
    assertEquals(again.status, 200);
    assertEquals(again.meta?.replayed, true);
    assertEquals(again.data, first.data);
    assertEquals(t.db.rpcCalls("svc_recover_owner").length, 1);
    assertEquals(a.calls.length, 1);
    const missing = await t.invoke(options, handler, {
      body,
      user: admin,
      idempotencyKey: null,
      client: ADMIN_CLIENT,
    });
    assertEquals(missing.error?.code, "idempotency_key_required");
    const different = await invoke(t, admin, { ...body, new_login_email: "other@example.org" }, key);
    assertEquals(different.error?.code, "idempotency_conflict");
    assertEquals(t.db.rpcCalls("svc_recover_owner").length, 1);
  },
);

Deno.test("admin-owner-recovery: the shared admin rate limit applies", async () => {
  using t = createTestHarness();
  using _a = auth();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRecover(t);
  t.db.rateLimitHits.set(rateLimitKey("admin", admin.id), RATE_LIMITS.admin.max);
  const res = await invoke(t, admin);
  assertEquals(res.status, 429);
  assertEquals(t.db.rpcCalls("svc_recover_owner").length, 0);
});

Deno.test("admin-owner-recovery: an unexpected RPC shape is a 500 with no Auth call", async () => {
  using t = createTestHarness();
  using a = auth();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  t.db.onRpc("svc_recover_owner", { business_id: BIZ });
  const res = await invoke(t, admin);
  assertEquals(res.status, 500);
  assertEquals(a.calls.length, 0);
});
