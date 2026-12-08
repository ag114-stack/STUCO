// Unit tests for `appeal-decide` (API Appendix A §A9; Part 3 §11.0). svc_decide_appeal is stubbed.

import { assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const APPEAL = "0e9d5b9b-4aee-4f2c-9deb-0c0c1e7b9d10";
const REPLY = "We have reviewed the evidence and the strike was issued in error, so it is removed.";
const decide = { appeal_id: APPEAL, outcome: "overturned", written_reply: REPLY };
const ADMIN_CLIENT = "web/2027.09.1";

function stubDecide(t: TestHarness) {
  t.db.onRpc("svc_decide_appeal", (args) => ({
    status: args["p_outcome"],
    decided_at: "2027-10-01T10:00:00.5+00:00",
    reversed: args["p_outcome"] === "overturned" ? ["strike"] : [],
    within_sla: true,
    same_admin: false,
  }));
}

Deno.test("appeal-decide: an aal2 moderator overturns an appeal", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubDecide(t);
  const res = await t.invoke(options, handler, {
    body: { ...decide, written_reply: `  ${REPLY}  ` },
    user: admin,
    client: ADMIN_CLIENT,
  });
  assertEquals(res.status, 200);
  // Trimmed to the A9 contract: same_admin stays in the audit entry.
  assertEquals(res.data, {
    status: "overturned",
    decided_at: "2027-10-01T10:00:00.500Z",
    reversed: ["strike"],
    within_sla: true,
  });
  assertEquals(res.logLine?.["user_type"], "admin");
  assertEquals(res.logLine?.["entity_id"], APPEAL);
  const call = t.db.rpcCalls("svc_decide_appeal")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, {
    p_actor: admin.id,
    p_appeal: APPEAL,
    p_outcome: "overturned",
    p_written_reply: REPLY,
  });
  t.logs.assertNotContains(REPLY.slice(0, 25), admin.jwt);
});

Deno.test("appeal-decide: each allowed role may uphold", async () => {
  for (const role of ["super_admin", "moderator", "support", "sales"] as const) {
    using t = createTestHarness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: role });
    stubDecide(t);
    const res = await t.invoke(options, handler, {
      body: { ...decide, outcome: "upheld" },
      user: admin,
      client: ADMIN_CLIENT,
    });
    assertEquals(res.status, 200, role);
    assertEquals((res.data as { reversed: string[] }).reversed, []);
  }
});

Deno.test("appeal-decide: caller checks run before the body is read or SQL is called", async () => {
  const cases: [string, (t: TestHarness) => { jwt: string } | undefined, number, string][] = [
    ["no session", () => undefined, 401, "unauthenticated"],
    [
      "not an admin",
      (t) => t.db.addUser({ aal: "aal2", claim: { roles: ["business_user"] } }),
      403,
      "forbidden",
    ],
    // The claim is never trusted: a claimed admin role without an admin_users row is refused.
    [
      "claim only",
      (t) => t.db.addUser({ aal: "aal2", claim: { admin_role: "super_admin" } }),
      403,
      "forbidden",
    ],
    ["no MFA", (t) => t.db.addUser({ aal: "aal1", adminRole: "super_admin" }), 403, "mfa_required"],
    ["finance role", (t) => t.db.addUser({ aal: "aal2", adminRole: "finance" }), 403, "forbidden"],
    [
      "inactive admin",
      (t) => {
        const u = t.db.addUser({ aal: "aal2" });
        t.db.addAdmin(u.id, "super_admin", false);
        return u;
      },
      403,
      "forbidden",
    ],
  ];
  for (const [label, make, status, code] of cases) {
    using t = createTestHarness();
    stubDecide(t);
    const user = make(t);
    const res = await t.invoke(options, handler, {
      // An invalid body proves the caller check comes first.
      body: { appeal_id: "x" },
      ...(user === undefined ? {} : { user }),
      client: ADMIN_CLIENT,
    });
    assertEquals(res.status, status, label);
    assertEquals(res.error?.code, code, label);
    assertEquals(t.db.rpcCalls("svc_decide_appeal").length, 0, label);
    assertEquals(t.db.idempotency.size, 0, label);
  }
});

Deno.test("appeal-decide: invalid body → 422 (reply under 20 characters, bad outcome)", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
  stubDecide(t);
  const res = await t.invoke(options, handler, {
    body: { appeal_id: APPEAL, outcome: "partly", written_reply: "   too short   " },
    user: admin,
    client: ADMIN_CLIENT,
  });
  assertEquals(res.status, 422);
  assertEquals(Object.keys(res.error?.details?.["fields"] as object).sort(), ["outcome", "written_reply"]);
  assertEquals(t.db.rpcCalls("svc_decide_appeal").length, 0);
});

Deno.test("appeal-decide: documented SQL refusals are passed through", async () => {
  for (const [code, status] of [
    ["not_found", 404],
    ["not_allowed", 403], // already decided
    ["validation_failed", 422],
  ] as const) {
    using t = createTestHarness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    t.db.onRpc("svc_decide_appeal", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: decide, user: admin, client: ADMIN_CLIENT });
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
  }
});

Deno.test("appeal-decide: replay never decides (or notifies) twice", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubDecide(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: decide,
    user: admin,
    idempotencyKey: key,
    client: ADMIN_CLIENT,
  });
  const again = await t.invoke(options, handler, {
    body: decide,
    user: admin,
    idempotencyKey: key,
    client: ADMIN_CLIENT,
  });
  assertEquals(again.status, 200);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_decide_appeal").length, 1);
  const flipped = await t.invoke(options, handler, {
    body: { ...decide, outcome: "upheld" },
    user: admin,
    idempotencyKey: key,
    client: ADMIN_CLIENT,
  });
  assertEquals(flipped.error?.code, "idempotency_conflict");
  const missing = await t.invoke(options, handler, {
    body: decide,
    user: admin,
    idempotencyKey: null,
    client: ADMIN_CLIENT,
  });
  assertEquals(missing.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_decide_appeal").length, 1);
});

Deno.test("appeal-decide: the shared admin rate limit applies (120 per minute)", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubDecide(t);
  t.db.rateLimitHits.set(rateLimitKey("admin", admin.id), RATE_LIMITS.admin.max);
  const res = await t.invoke(options, handler, { body: decide, user: admin, client: ADMIN_CLIENT });
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("svc_decide_appeal").length, 0);
});

Deno.test("appeal-decide: an unexpected RPC shape is a 500", async () => {
  using t = createTestHarness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  t.db.onRpc("svc_decide_appeal", { status: "overturned" });
  const res = await t.invoke(options, handler, { body: decide, user: admin, client: ADMIN_CLIENT });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});
