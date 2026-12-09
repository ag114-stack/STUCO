// Tests for `invite-accept` (API Part 2 §9.5).

import { assertEquals, assertExists } from "@std/assert";
import { createTestHarness, jsonResponse, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const BRANCH_A = "44444444-4444-4444-8444-444444444444";
const BRANCH_B = "88888888-8888-4888-8888-888888888888";
const TOKEN = "cd".repeat(24);

/** Adds `email_confirmed_at` and `user_metadata` to the fake Auth user answers. */
function patchAuthUser(confirmed: boolean, metadata: Record<string, unknown> = {}): void {
  const inner = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await inner(input, init);
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(href).pathname !== "/auth/v1/user" || res.status !== 200) return res;
    const user = (await res.json()) as Record<string, unknown>;
    return jsonResponse(200, {
      ...user,
      email_confirmed_at: confirmed ? "2026-12-01T10:00:00Z" : null,
      user_metadata: metadata,
    });
  };
}

function setup(t: TestHarness, opts: { confirmed?: boolean; metadata?: Record<string, unknown> } = {}) {
  patchAuthUser(opts.confirmed ?? true, opts.metadata ?? { full_name: "Sally Owner" });
  const user = t.db.addUser();
  t.db.onRpc("svc_accept_invite", {
    replayed: false,
    business_id: BIZ,
    kind: "claim_business",
    channel: "email",
    ownership_check: false,
  });
  t.db.setTable("team_members", [
    {
      business_id: BIZ,
      user_id: user.id,
      role: "owner",
      all_branches: true,
      removed_at: null,
      team_member_branches: [],
    },
  ]);
  t.db.setTable("branches", [
    { id: BRANCH_A, business_id: BIZ, deleted_at: null },
    { id: BRANCH_B, business_id: BIZ, deleted_at: "2026-11-01T00:00:00Z" },
  ]);
  return user;
}

Deno.test("invite-accept: claim accepted; owner of every live branch", async () => {
  using t = createTestHarness();
  const user = setup(t);
  const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    kind: "claim_business",
    business_id: BIZ,
    role: "owner",
    branch_ids: [BRANCH_A],
    ownership_check: false,
  });
  const call = t.db.rpcCalls("svc_accept_invite")[0];
  assertExists(call);
  assertEquals(call.role, "service");
  assertEquals(call.args, {
    p_user: user.id,
    p_token: TOKEN,
    p_full_name: "Sally Owner",
    p_email: `user-${user.id.slice(0, 8)}@example.test`,
  });
  assertEquals(res.logLine?.["entity_id"], BIZ);
  t.logs.assertNotContains(TOKEN, "Sally Owner", `user-${user.id.slice(0, 8)}@example.test`);
});

Deno.test("invite-accept: body full_name wins; manager scope comes from team_member_branches", async () => {
  using t = createTestHarness();
  const user = setup(t);
  t.db.onRpc("svc_accept_invite", {
    replayed: false,
    business_id: BIZ,
    kind: "manager",
    channel: "email",
    ownership_check: false,
  });
  t.db.setTable("team_members", [
    {
      business_id: BIZ,
      user_id: user.id,
      role: "manager",
      all_branches: false,
      removed_at: null,
      team_member_branches: [{ branch_id: BRANCH_A }],
    },
  ]);
  const res = await t.invoke(options, handler, { body: { token: TOKEN, full_name: "Sam M" }, user });
  assertEquals(res.data, {
    kind: "manager",
    business_id: BIZ,
    role: "manager",
    branch_ids: [BRANCH_A],
    ownership_check: false,
  });
  assertEquals(t.db.rpcCalls("svc_accept_invite")[0]?.args["p_full_name"], "Sam M");
});

Deno.test("invite-accept: a SQL replay returns the kind from SQL (fn_integ #4)", async () => {
  using t = createTestHarness();
  const user = setup(t, { metadata: {} });
  t.db.onRpc("svc_accept_invite", {
    replayed: true,
    business_id: BIZ,
    kind: "owner_handover",
    channel: "email",
    ownership_check: false,
  });
  const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    kind: "owner_handover",
    business_id: BIZ,
    role: "owner",
    branch_ids: [BRANCH_A],
    ownership_check: false,
  });
  assertEquals(t.db.rpcCalls("svc_accept_invite")[0]?.args["p_full_name"], null);
  // Nothing is read from the audit log any more.
  assertEquals(
    t.db.calls.filter((c) => c.kind === "select" && c.name === "audit_log"),
    [],
  );
});

Deno.test("invite-accept: an RPC result without kind is a contract break (500)", async () => {
  using t = createTestHarness();
  const user = setup(t);
  t.db.onRpc("svc_accept_invite", { replayed: true, business_id: BIZ });
  const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
  assertEquals([res.status, res.error?.code], [500, "internal_error"]);
});

Deno.test("invite-accept: a SQL replay after the user was removed is 422 invite_used", async () => {
  using t = createTestHarness();
  const user = setup(t);
  t.db.onRpc("svc_accept_invite", {
    replayed: true,
    business_id: BIZ,
    kind: "claim_business",
    channel: "email",
    ownership_check: false,
  });
  t.db.setTable("team_members", []);
  const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
  assertEquals([res.status, res.error?.code], [422, "invite_used"]);
});

Deno.test("invite-accept: 401 without a session; anonymous sessions refused", async () => {
  using t = createTestHarness();
  setup(t);
  const none = await t.invoke(options, handler, { body: { token: TOKEN } });
  assertEquals(none.status, 401);
  const anon = t.db.addUser({ isAnonymous: true });
  const res = await t.invoke(options, handler, { body: { token: TOKEN }, user: anon });
  assertEquals([res.status, res.error?.code], [403, "forbidden"]);
  assertEquals(t.db.rpcCalls("svc_accept_invite").length, 0);
});

Deno.test("invite-accept: an unconfirmed login email is refused before SQL", async () => {
  using t = createTestHarness();
  const user = setup(t, { confirmed: false });
  const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
  assertEquals([res.status, res.error?.code], [403, "forbidden"]);
  assertEquals(t.db.rpcCalls("svc_accept_invite").length, 0);
});

Deno.test("invite-accept: malformed tokens are 422 and never reach SQL", async () => {
  using t = createTestHarness();
  const user = setup(t);
  for (const token of ["short", "ZZ".repeat(24), "a".repeat(43), 42]) {
    const res = await t.invoke(options, handler, { body: { token }, user });
    assertEquals(res.status, 422);
    assertExists((res.error?.details?.["fields"] as Record<string, string>)["token"]);
  }
  assertEquals(t.db.rpcCalls("svc_accept_invite").length, 0);
});

Deno.test("invite-accept: Idempotency-Key required; replay does not call SQL twice", async () => {
  using t = createTestHarness();
  const user = setup(t);
  const noKey = await t.invoke(options, handler, { body: { token: TOKEN }, user, idempotencyKey: null });
  assertEquals(noKey.error?.code, "idempotency_key_required");
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body: { token: TOKEN }, user, idempotencyKey: key });
  const again = await t.invoke(options, handler, { body: { token: TOKEN }, user, idempotencyKey: key });
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_accept_invite").length, 1);
  // Another user cannot reuse the key.
  const other = t.db.addUser();
  const stolen = await t.invoke(options, handler, {
    body: { token: TOKEN },
    user: other,
    idempotencyKey: key,
  });
  assertEquals(stolen.error?.code, "idempotency_conflict");
});

Deno.test("invite-accept: every SQL refusal keeps its catalogue code and status", async () => {
  const cases: [string, number][] = [
    ["invite_invalid", 404],
    ["invite_used", 422],
    ["invite_expired", 422],
    ["invite_email_mismatch", 422],
    ["already_claimed", 409],
    ["already_member", 409],
    ["invalid_kind", 422],
  ];
  for (const [code, status] of cases) {
    using t = createTestHarness();
    const user = setup(t);
    t.db.onRpc("svc_accept_invite", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
    assertEquals([res.status, res.error?.code], [status, code]);
  }
});

Deno.test("invite-accept: a missing membership after accept is a 500", async () => {
  using t = createTestHarness();
  const user = setup(t);
  t.db.setTable("team_members", []);
  const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
  assertEquals(res.status, 500);
});

// ---------- Stage G: WhatsApp claims and the ownership check (D64, ADM-27) ----------

Deno.test(
  "invite-accept: a WhatsApp claim with another email → 200 ownership_check and one admin queue broadcast",
  async () => {
    using t = createTestHarness();
    const user = setup(t);
    t.db.onRpc("svc_accept_invite", {
      replayed: false,
      business_id: BIZ,
      kind: "claim_business",
      channel: "whatsapp_link",
      ownership_check: true,
    });
    const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
    assertEquals(res.status, 200);
    assertEquals((res.data as { ownership_check: boolean }).ownership_check, true);
    assertEquals(t.db.broadcasts, [
      {
        topic: "admin:queue",
        event: "queue_changed",
        payload: { entity: "business", id: BIZ, reason: "ownership_check" },
        private: true,
      },
    ]);
    assertEquals(t.net.callsTo("/realtime/v1/api/broadcast").length, 1);
    t.logs.assertNotContains(TOKEN);
  },
);

Deno.test(
  "invite-accept: an SQL replay of a flagged claim, or a same-key replay, sends no broadcast",
  async () => {
    using t = createTestHarness();
    const user = setup(t);
    t.db.onRpc("svc_accept_invite", {
      replayed: true,
      business_id: BIZ,
      kind: "claim_business",
      channel: "whatsapp_link",
      ownership_check: true,
    });
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, { body: { token: TOKEN }, user, idempotencyKey: key });
    assertEquals((first.data as { ownership_check: boolean }).ownership_check, true);
    const again = await t.invoke(options, handler, { body: { token: TOKEN }, user, idempotencyKey: key });
    assertEquals(again.meta?.replayed, true);
    assertEquals(t.db.broadcastRequests, []);
  },
);

Deno.test(
  "invite-accept: an email-channel mismatch stays 422 invite_email_mismatch, nothing broadcast",
  async () => {
    using t = createTestHarness();
    const user = setup(t);
    t.db.onRpc("svc_accept_invite", () => {
      throw sqlError("invite_email_mismatch");
    });
    const res = await t.invoke(options, handler, { body: { token: TOKEN }, user });
    assertEquals([res.status, res.error?.code], [422, "invite_email_mismatch"]);
    assertEquals(t.db.broadcastRequests, []);
  },
);
