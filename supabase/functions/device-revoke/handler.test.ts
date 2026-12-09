// Tests for `device-revoke` (API Part 2 §9.8): owners, managers within their scope (D63), admins. The Supabase fake has no Auth admin API, so a
// small fetch wrapper serves `GET/DELETE /auth/v1/admin/users/{id}` from a map.

import { assertEquals, assertExists } from "@std/assert";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  TEST_SUPABASE_URL,
  type TestHarness,
  type TestUser,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const DEVICE = "99999999-9999-4999-8999-999999999999";
const DEVICE_AUTH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

interface AuthAdmin {
  /** auth user id → is_anonymous; a missing id answers 404. */
  readonly users: Map<string, boolean>;
  readonly deleted: string[];
  /** Forces a status for every admin call (e.g. 500), when set. */
  failWith: number | null;
}

function installAuthAdmin(): AuthAdmin {
  const state: AuthAdmin = { users: new Map([[DEVICE_AUTH, true]]), deleted: [], failWith: null };
  const inner = globalThis.fetch;
  const prefix = `${TEST_SUPABASE_URL}/auth/v1/admin/users/`;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (!req.url.startsWith(prefix)) return inner(input, init);
    const id = req.url.slice(prefix.length).split("?")[0] ?? "";
    if (state.failWith !== null) {
      return Promise.resolve(jsonResponse(state.failWith, { code: state.failWith, msg: "test failure" }));
    }
    const anonymous = state.users.get(id);
    if (anonymous === undefined) {
      return Promise.resolve(
        jsonResponse(404, { code: 404, error_code: "user_not_found", msg: "User not found" }),
      );
    }
    if (req.method === "DELETE") {
      state.users.delete(id);
      state.deleted.push(id);
      return Promise.resolve(jsonResponse(200, {}));
    }
    return Promise.resolve(
      jsonResponse(200, {
        id,
        aud: "authenticated",
        role: "authenticated",
        is_anonymous: anonymous,
        app_metadata: {},
        user_metadata: {},
        created_at: new Date(0).toISOString(),
      }),
    );
  };
  return state;
}

function setup(t: TestHarness): { owner: TestUser; auth: AuthAdmin } {
  const auth = installAuthAdmin();
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.setTable("staff_devices", [{ id: DEVICE, business_id: BIZ }]);
  t.db.setTable("team_members", [
    {
      business_id: BIZ,
      user_id: owner.id,
      role: "owner",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  t.db.onRpc("svc_revoke_device", { auth_user_id: DEVICE_AUTH });
  return { owner, auth };
}

const body = { staff_device_id: DEVICE };

Deno.test("device-revoke: owner revokes; the anonymous auth user is deleted", async () => {
  using t = createTestHarness();
  const { owner, auth } = setup(t);
  const res = await t.invoke(options, handler, { body, user: owner, client: "business-ios/1.0.0" });
  assertEquals(res.status, 200);
  assertEquals(res.data, { staff_device_id: DEVICE, revoked: true, session_ended: true });
  const call = t.db.rpcCalls("svc_revoke_device")[0];
  assertExists(call);
  assertEquals(call.role, "service");
  assertEquals(call.args, { p_actor: owner.id, p_device: DEVICE, p_as_admin: false });
  assertEquals(auth.deleted, [DEVICE_AUTH]);
  assertEquals(res.logLine?.["entity_id"], DEVICE);
});

Deno.test("device-revoke: 401 without a session", async () => {
  using t = createTestHarness();
  setup(t);
  const res = await t.invoke(options, handler, { body });
  assertEquals(res.status, 401);
});

Deno.test("device-revoke: removed owners and strangers get the unknown-id answer", async () => {
  using t = createTestHarness();
  const { auth } = setup(t);
  const removed = t.db.addUser();
  const stranger = t.db.addUser();
  t.db.setTable("team_members", [
    ...t.db.table("team_members"),
    {
      business_id: BIZ,
      user_id: removed.id,
      role: "owner",
      removed_at: "2026-12-02T00:00:00Z",
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  const unknownId = { staff_device_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  for (const user of [removed, stranger]) {
    const res = await t.invoke(options, handler, { body, user });
    const missing = await t.invoke(options, handler, { body: unknownId, user });
    // An existing device of another business and an unknown id are indistinguishable (§1.5).
    assertEquals([res.status, res.error?.code], [404, "not_found"]);
    assertEquals([missing.status, missing.error?.code], [res.status, res.error?.code]);
    assertEquals(missing.error?.message, res.error?.message);
  }
  assertEquals(t.db.rpcCalls("svc_revoke_device").length, 0);
  assertEquals(auth.deleted, []);
});

Deno.test("device-revoke: admins need super_admin or support with aal2", async () => {
  using t = createTestHarness();
  const { auth } = setup(t);
  const noMfa = t.db.addUser({ aal: "aal1", adminRole: "support" });
  const moderator = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  const support = t.db.addUser({ aal: "aal2", adminRole: "support" });
  const a = await t.invoke(options, handler, { body, user: noMfa });
  assertEquals([a.status, a.error?.code], [403, "mfa_required"]);
  const b = await t.invoke(options, handler, { body, user: moderator });
  assertEquals([b.status, b.error?.code], [403, "forbidden"]);
  assertEquals(t.db.rpcCalls("svc_revoke_device").length, 0);
  const c = await t.invoke(options, handler, { body, user: support });
  assertEquals(c.status, 200);
  assertEquals(t.db.rpcCalls("svc_revoke_device")[0]?.args["p_actor"], support.id);
  assertEquals(t.db.rpcCalls("svc_revoke_device")[0]?.args["p_as_admin"], true);
  assertEquals(auth.deleted, [DEVICE_AUTH]);
});

Deno.test("device-revoke: unknown device is 404; validation is 422", async () => {
  using t = createTestHarness();
  const { owner } = setup(t);
  const unknown = await t.invoke(options, handler, {
    body: { staff_device_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
    user: owner,
  });
  assertEquals([unknown.status, unknown.error?.code], [404, "not_found"]);
  // An admin without MFA learns nothing either; with aal2 the id is reported unknown.
  const noMfa = t.db.addUser({ aal: "aal1", adminRole: "support" });
  const hidden = await t.invoke(options, handler, {
    body: { staff_device_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
    user: noMfa,
  });
  assertEquals([hidden.status, hidden.error?.code], [403, "mfa_required"]);
  const support = t.db.addUser({ aal: "aal2", adminRole: "support" });
  const adminUnknown = await t.invoke(options, handler, {
    body: { staff_device_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" },
    user: support,
  });
  assertEquals([adminUnknown.status, adminUnknown.error?.code], [404, "not_found"]);
  const bad = await t.invoke(options, handler, { body: { staff_device_id: 7 }, user: owner });
  assertEquals(bad.status, 422);
  assertEquals(t.db.rpcCalls("svc_revoke_device").length, 0);
});

Deno.test("device-revoke: Idempotency-Key required; replay does not repeat the work", async () => {
  using t = createTestHarness();
  const { owner, auth } = setup(t);
  const noKey = await t.invoke(options, handler, { body, user: owner, idempotencyKey: null });
  assertEquals(noKey.error?.code, "idempotency_key_required");
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  const again = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_revoke_device").length, 1);
  assertEquals(auth.deleted.length, 1);
});

Deno.test("device-revoke: an auth user that is already gone counts as ended", async () => {
  using t = createTestHarness();
  const { owner, auth } = setup(t);
  auth.users.clear();
  const res = await t.invoke(options, handler, { body, user: owner });
  assertEquals((res.data as { session_ended: boolean }).session_ended, true);
});

Deno.test(
  "device-revoke: a kept device row whose auth user was deleted (auth_user_id null) is ended, no Auth call",
  async () => {
    // 0022 RF-S7: deleting the auth user keeps the staff_devices row with auth_user_id null.
    using t = createTestHarness();
    const { owner, auth } = setup(t);
    t.db.onRpc("svc_revoke_device", { auth_user_id: null, _broadcasts: [] });
    auth.failWith = 500; // any Auth call would fail the request
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals(res.status, 200);
    assertEquals(res.data, { staff_device_id: DEVICE, revoked: true, session_ended: true });
    assertEquals(auth.deleted, []);
  },
);

Deno.test("device-revoke: a non-anonymous auth user is never deleted", async () => {
  using t = createTestHarness();
  const { owner, auth } = setup(t);
  auth.users.set(DEVICE_AUTH, false);
  const res = await t.invoke(options, handler, { body, user: owner });
  assertEquals(res.status, 200);
  assertEquals((res.data as { session_ended: boolean }).session_ended, false);
  assertEquals(auth.deleted, []);
});

Deno.test("device-revoke: Auth failure is 503, not stored, and the retry finishes the job", async () => {
  using t = createTestHarness();
  const { owner, auth } = setup(t);
  auth.failWith = 500;
  const key = crypto.randomUUID();
  const failed = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  assertEquals([failed.status, failed.error?.code], [503, "dependency_unavailable"]);
  auth.failWith = null;
  const retry = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  assertEquals(retry.status, 200);
  assertEquals(retry.meta?.replayed, undefined);
  assertEquals(t.db.rpcCalls("svc_revoke_device").length, 2);
  assertEquals(auth.deleted, [DEVICE_AUTH]);
});

Deno.test("device-revoke: SQL refusals keep their catalogue codes", async () => {
  for (const [code, status] of [
    ["not_allowed", 403],
    ["not_found", 404],
  ] as const) {
    using t = createTestHarness();
    const { owner, auth } = setup(t);
    t.db.onRpc("svc_revoke_device", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals([res.status, res.error?.code], [status, code]);
    assertEquals(auth.deleted, []);
  }
});

// ---------- Stage G: managers (D63, Flow 15) ----------

function addManager(t: TestHarness, aal: "aal1" | "aal2" = "aal1"): TestUser {
  const manager = t.db.addUser({ aal, claim: { roles: ["business_user"] } });
  t.db.setTable("team_members", [
    ...t.db.table("team_members"),
    {
      business_id: BIZ,
      user_id: manager.id,
      role: "manager",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  return manager;
}

Deno.test("device-revoke: a manager whose devices scope covers the branch revokes the device", async () => {
  using t = createTestHarness();
  const { auth } = setup(t);
  const manager = addManager(t);
  const res = await t.invoke(options, handler, { body, user: manager });
  assertEquals(res.status, 200);
  assertEquals(res.data, { staff_device_id: DEVICE, revoked: true, session_ended: true });
  assertEquals(t.db.rpcCalls("svc_revoke_device")[0]?.args, {
    p_actor: manager.id,
    p_device: DEVICE,
    p_as_admin: false,
  });
  assertEquals(auth.deleted, [DEVICE_AUTH]);
});

Deno.test(
  "device-revoke: a manager of another branch gets the unknown-id answer (SQL not_allowed → 404)",
  async () => {
    using t = createTestHarness();
    const { auth } = setup(t);
    const manager = addManager(t);
    t.db.onRpc("svc_revoke_device", () => {
      throw sqlError("not_allowed");
    });
    const res = await t.invoke(options, handler, { body, user: manager });
    assertEquals([res.status, res.error?.code], [404, "not_found"]);
    assertEquals(auth.deleted, []);
  },
);

Deno.test(
  "device-revoke: a manager who is also a support admin needs aal2 (no MFA-free admin branch)",
  async () => {
    using t = createTestHarness();
    const { auth } = setup(t);
    const manager = addManager(t);
    t.db.addAdmin(manager.id, "support");
    // SQL would accept this caller through `private.actor_is_admin` even for a device outside
    // their branch scope; at aal1 the handler must refuse before the RPC runs.
    const res = await t.invoke(options, handler, { body, user: manager });
    assertEquals([res.status, res.error?.code], [403, "mfa_required"]);
    assertEquals(t.db.rpcCalls("svc_revoke_device").length, 0);
    assertEquals(auth.deleted, []);
  },
);

Deno.test("device-revoke: a manager who is an admin of another role keeps the manager path", async () => {
  using t = createTestHarness();
  setup(t);
  const manager = addManager(t);
  t.db.addAdmin(manager.id, "moderator");
  t.db.onRpc("svc_revoke_device", () => {
    throw sqlError("not_allowed");
  });
  const res = await t.invoke(options, handler, { body, user: manager });
  assertEquals([res.status, res.error?.code], [404, "not_found"]);
});

Deno.test("device-revoke: a staff device cannot revoke (403 forbidden, scan only)", async () => {
  using t = createTestHarness();
  setup(t);
  const device = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  const res = await t.invoke(options, handler, { body, user: device });
  assertEquals([res.status, res.error?.code], [403, "forbidden"]);
  assertEquals(t.db.rpcCalls("svc_revoke_device").length, 0);
});

Deno.test(
  "device-revoke: a manager who is also a support admin at aal2 is sent to SQL as admin (p_as_admin)",
  async () => {
    using t = createTestHarness();
    const { auth } = setup(t);
    const manager = addManager(t, "aal2");
    t.db.addAdmin(manager.id, "support");
    const res = await t.invoke(options, handler, { body, user: manager });
    assertEquals(res.status, 200);
    // Only after requireAdmin does SQL accept the admin roles; the manager path sends false.
    assertEquals(t.db.rpcCalls("svc_revoke_device")[0]?.args["p_as_admin"], true);
    assertEquals(auth.deleted, [DEVICE_AUTH]);
  },
);

Deno.test("device-revoke: the revoked broadcast is sent after commit, once, and never returned", async () => {
  using t = createTestHarness();
  const { owner } = setup(t);
  const message = {
    topic: `device:${DEVICE}`,
    event: "revoked",
    payload: { reason: "removed" },
    private: true,
  };
  let calls = 0;
  t.db.onRpc("svc_revoke_device", () => {
    calls += 1;
    // SQL describes the broadcast only on the call that revoked (a second call is a no-op).
    return { auth_user_id: DEVICE_AUTH, _broadcasts: calls === 1 ? [message] : [] };
  });
  const first = await t.invoke(options, handler, { body, user: owner });
  assertEquals(first.status, 200);
  assertEquals(first.data, { staff_device_id: DEVICE, revoked: true, session_ended: true });
  assertEquals(t.db.broadcasts, [message]);
  const again = await t.invoke(options, handler, { body, user: owner });
  assertEquals(again.status, 200);
  assertEquals(t.db.broadcasts, [message]);
});
