// Tests for `branch-set-status` (API Appendix A3). SQL, Realtime and the Auth admin API are
// stubbed (the Supabase fake has no Auth admin API, so a fetch wrapper serves it).

import { assert, assertEquals } from "@std/assert";
import { rateLimitKey } from "@stuco/core/constants/rate-limits.ts";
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
const BRANCH = "66666666-6666-4666-8666-666666666666";
const OFFER = "77777777-7777-4777-8777-777777777777";
const DEVICE = "99999999-9999-4999-8999-999999999999";
const DEVICE_AUTH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HUMAN_AUTH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const REASON = "Closed for refurbishment until spring";

interface AuthAdmin {
  /** auth user id → is_anonymous; a missing id answers 404. */
  readonly users: Map<string, boolean>;
  readonly deleted: string[];
  failWith: number | null;
}

function installAuthAdmin(): AuthAdmin {
  const state: AuthAdmin = {
    users: new Map([
      [DEVICE_AUTH, true],
      [HUMAN_AUTH, false],
    ]),
    deleted: [],
    failWith: null,
  };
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

function deactivated(overrides: Record<string, unknown> = {}) {
  return {
    branch_id: BRANCH,
    business_id: BIZ,
    status: "deactivated",
    offers_paused: 1,
    offer_ids: [OFFER],
    devices_revoked: 1,
    device_ids: [DEVICE],
    device_auth_user_ids: [DEVICE_AUTH],
    billing_update_required: false,
    replayed: false,
    ...overrides,
  };
}

function reactivated(overrides: Record<string, unknown> = {}) {
  return deactivated({
    status: "active",
    offers_paused: 0,
    offer_ids: [],
    devices_revoked: 0,
    device_ids: [],
    device_auth_user_ids: [],
    ...overrides,
  });
}

function setup(
  t: TestHarness,
  result: Record<string, unknown> = deactivated(),
): { owner: TestUser; auth: AuthAdmin } {
  const auth = installAuthAdmin();
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.setTable("branches", [{ id: BRANCH, business_id: BIZ, deleted_at: null }]);
  t.db.setTable("team_members", [
    {
      business_id: BIZ,
      user_id: owner.id,
      role: "owner",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  t.db.onRpc("svc_set_branch_status", result);
  t.db.onRpc("svc_sign_out_all", { sessions_revoked: 1, refresh_tokens_revoked: 1 });
  t.db.onRpc("svc_revalidate_tags", [`branch:${BRANCH}`, "business:bath-beans", "city:bath"]);
  return { owner, auth };
}

const OFF = { branch_id: BRANCH, active: false, reason: REASON };
const ON = { branch_id: BRANCH, active: true };

Deno.test(
  "branch-set-status: owner deactivates; devices signed out and deleted, three broadcast types",
  async () => {
    using t = createTestHarness();
    const { owner, auth } = setup(t);
    const res = await t.invoke(options, handler, { body: OFF, user: owner });
    assertEquals(res.status, 200);
    assertEquals(res.data, {
      branch_id: BRANCH,
      status: "deactivated",
      offers_paused: 1,
      devices_revoked: 1,
      billing_pending: false,
    });
    const call = t.db.rpcCalls("svc_set_branch_status")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, {
      p_actor: owner.id,
      p_branch: BRANCH,
      p_active: false,
      p_reason: REASON,
      p_as_admin: false,
    });
    assertEquals(t.db.rpcCalls("svc_sign_out_all")[0]?.args, { p_user: DEVICE_AUTH });
    assertEquals(auth.deleted, [DEVICE_AUTH]);
    assertEquals(
      t.db.broadcasts.map((b) => [b.topic, b.event, b.payload]),
      [
        [`device:${DEVICE}`, "revoked", { reason: "branch_deactivated" }],
        [`biz:${BIZ}`, "branch_status_changed", { branch_id: BRANCH, status: "deactivated" }],
      ],
    );
    assert(t.db.broadcasts.every((b) => b.private));
    assertEquals(t.db.rpcCalls("svc_revalidate_tags")[0]?.args, { p_entity: "branch", p_id: BRANCH });
    assertEquals(res.logLine?.["entity_id"], BRANCH);
    t.logs.assertNotContains(REASON, DEVICE_AUTH);
  },
);

Deno.test("branch-set-status: a non-anonymous auth user is signed out but never deleted", async () => {
  using t = createTestHarness();
  const { owner, auth } = setup(t, deactivated({ device_auth_user_ids: [HUMAN_AUTH] }));
  const res = await t.invoke(options, handler, { body: OFF, user: owner });
  assertEquals(res.status, 200);
  assertEquals(auth.deleted, []);
  assertEquals(auth.users.has(HUMAN_AUTH), true);
});

Deno.test(
  "branch-set-status: same-key replay → stored result, no second RPC, Auth call or broadcast",
  async () => {
    using t = createTestHarness();
    const { owner, auth } = setup(t);
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, { body: OFF, user: owner, idempotencyKey: key });
    const second = await t.invoke(options, handler, { body: OFF, user: owner, idempotencyKey: key });
    assertEquals(second.status, 200);
    assertEquals(second.data, first.data);
    assertEquals(second.meta?.replayed, true);
    assertEquals(t.db.rpcCalls("svc_set_branch_status").length, 1);
    assertEquals(auth.deleted.length, 1);
    assertEquals(t.db.broadcastRequests.length, 1);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("branch-set-status", BIZ)), 1);
  },
);

Deno.test(
  "branch-set-status: SQL replay → no broadcasts, but still-existing staff users are cleaned up",
  async () => {
    using t = createTestHarness();
    const { owner, auth } = setup(
      t,
      deactivated({
        offers_paused: 0,
        offer_ids: [],
        devices_revoked: 0,
        device_ids: [],
        device_auth_user_ids: [],
        replayed: true,
      }),
    );
    t.db.setTable("staff_devices", [
      { branch_id: BRANCH, auth_user_id: DEVICE_AUTH, revoked_at: "2027-01-01T00:00:00Z" },
    ]);
    const res = await t.invoke(options, handler, { body: OFF, user: owner });
    assertEquals(res.status, 200);
    assertEquals(auth.deleted, [DEVICE_AUTH]);
    assertEquals(t.db.broadcastRequests, []);
    assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 0);
  },
);

Deno.test(
  "branch-set-status: Auth down → 503 dependency_unavailable, not stored; the retry finishes",
  async () => {
    using t = createTestHarness();
    const { owner, auth } = setup(t);
    auth.failWith = 500;
    const key = crypto.randomUUID();
    const res = await t.invoke(options, handler, { body: OFF, user: owner, idempotencyKey: key });
    assertEquals(res.status, 503);
    assertEquals(res.error?.code, "dependency_unavailable");
    // The change was announced once even though the clean-up failed.
    assertEquals(t.db.broadcastRequests.length, 1);
    assertEquals(t.db.idempotency.size, 0);
    auth.failWith = null;
    t.db.onRpc(
      "svc_set_branch_status",
      deactivated({
        offers_paused: 0,
        offer_ids: [],
        devices_revoked: 0,
        device_ids: [],
        device_auth_user_ids: [],
        replayed: true,
      }),
    );
    t.db.setTable("staff_devices", [
      { branch_id: BRANCH, auth_user_id: DEVICE_AUTH, revoked_at: "2027-01-01T00:00:00Z" },
    ]);
    const retry = await t.invoke(options, handler, { body: OFF, user: owner, idempotencyKey: key });
    assertEquals(retry.status, 200);
    assertEquals(retry.meta?.replayed, undefined);
    assertEquals(auth.deleted, [DEVICE_AUTH]);
    assertEquals(t.db.broadcastRequests.length, 1);
  },
);

Deno.test("branch-set-status: SQL refusals pass through with their catalogue status", async () => {
  for (const [code, status] of [
    ["last_branch", 422],
    ["plan_limit_locations", 422],
    ["not_editable", 422],
    ["not_allowed", 403],
    ["not_found", 404],
    ["validation_failed", 422],
  ] as const) {
    using t = createTestHarness();
    const { owner } = setup(t);
    t.db.onRpc("svc_set_branch_status", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: OFF, user: owner });
    assertEquals([res.status, res.error?.code], [status, code]);
    assertEquals(t.db.broadcasts, []);
  }
});

Deno.test(
  "branch-set-status: a manager or a stranger → 403 not_allowed before the rate limit, never stored",
  async () => {
    using t = createTestHarness();
    const { owner } = setup(t);
    const manager = t.db.addUser({ claim: { roles: ["business_user"] } });
    const student = t.db.addUser();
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
    // Branch ids are public: 25 calls with fresh keys must not use up the owner's quota (20/h).
    for (const user of [manager, student]) {
      for (let i = 0; i < 25; i += 1) {
        const res = await t.invoke(options, handler, { body: OFF, user });
        assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
      }
    }
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("branch-set-status", BIZ)), undefined);
    assertEquals(t.db.rpcCalls("svc_set_branch_status").length, 0);
    assertEquals(t.db.idempotency.size, 0);
    const done = await t.invoke(options, handler, { body: OFF, user: owner });
    assertEquals(done.status, 200);
  },
);

Deno.test(
  "branch-set-status: admin path — aal1 403 mfa_required (not stored), moderator 403, sales aal2 ok",
  async () => {
    using t = createTestHarness();
    setup(t);
    const aal1 = t.db.addUser({ adminRole: "sales", aal: "aal1" });
    const refused = await t.invoke(options, handler, { body: OFF, user: aal1 });
    assertEquals([refused.status, refused.error?.code], [403, "mfa_required"]);
    assertEquals(t.db.idempotency.size, 0);
    const moderator = t.db.addUser({ adminRole: "moderator", aal: "aal2" });
    const forbidden = await t.invoke(options, handler, { body: OFF, user: moderator });
    assertEquals([forbidden.status, forbidden.error?.code], [403, "forbidden"]);
    assertEquals(t.db.rpcCalls("svc_set_branch_status").length, 0);
    const sales = t.db.addUser({ adminRole: "sales", aal: "aal2" });
    const done = await t.invoke(options, handler, { body: OFF, user: sales });
    assertEquals(done.status, 200);
    assertEquals(t.db.rpcCalls("svc_set_branch_status")[0]?.args["p_as_admin"], true);
  },
);

Deno.test(
  "branch-set-status: reactivation, FP, flag off → manual queue, billing_pending, no Stripe",
  async () => {
    using t = createTestHarness();
    const { owner } = setup(t, reactivated({ billing_update_required: true }));
    t.db.onRpc("svc_queue_branch_billing_manual", {
      billing_pending: true,
      action: "manual_invoice",
      amount_minor: 4900,
      reason: null,
    });
    const res = await t.invoke(options, handler, { body: ON, user: owner });
    assertEquals(res.status, 200);
    assertEquals(res.data, {
      branch_id: BRANCH,
      status: "active",
      offers_paused: 0,
      devices_revoked: 0,
      billing_pending: true,
    });
    assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual").length, 1);
    assertEquals(t.db.rpcCalls("svc_branch_billing_quote").length, 0);
    assertEquals(t.net.callsTo("api.stripe.com").length, 0);
    assertEquals(
      t.db.broadcasts.map((b) => [b.topic, b.event]),
      [
        [`biz:${BIZ}`, "branch_status_changed"],
        ["admin:queue", "billing_pending"],
      ],
    );
  },
);

// Review finding webhooks-billing #2: the reactivation commits before billing runs, so a 5xx
// after the commit (here the RPC response lost on the way back; a failed feature_flags read
// is the same) makes the client retry; SQL then replays, and billing used to be skipped,
// leaving a live paid location unbilled.
Deno.test(
  "branch-set-status: reactivation retried after a 5xx → billing still runs on the SQL replay",
  async () => {
    using t = createTestHarness();
    const { owner } = setup(t, reactivated({ billing_update_required: true }));
    t.db.onRpc("svc_queue_branch_billing_manual", {
      billing_pending: true,
      action: "manual_invoice",
      amount_minor: 4900,
      reason: null,
    });
    t.db.onRpc("svc_set_branch_status", () => {
      throw sqlError("internal_error");
    });
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, { body: ON, user: owner, idempotencyKey: key });
    assertEquals(first.status, 500);
    assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual").length, 0);
    assertEquals(t.db.idempotency.size, 0);

    t.db.onRpc("svc_set_branch_status", reactivated({ billing_update_required: true, replayed: true }));
    const retry = await t.invoke(options, handler, { body: ON, user: owner, idempotencyKey: key });
    assertEquals(retry.status, 200);
    assertEquals((retry.data as { billing_pending: boolean }).billing_pending, true);
    assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual").length, 1);
    // Only the admin queue is told on a replay; the status change itself is not re-announced.
    assertEquals(
      t.db.broadcasts.map((b) => [b.topic, b.event, b.payload]),
      [["admin:queue", "billing_pending", { branch_id: BRANCH }]],
    );
    assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 0);
  },
);

Deno.test("branch-set-status: reactivation on Free (or pending) → no billing at all", async () => {
  using t = createTestHarness();
  const { owner } = setup(t, reactivated({ status: "pending" }));
  const res = await t.invoke(options, handler, { body: ON, user: owner });
  assertEquals(res.status, 200);
  assertEquals((res.data as { status: string }).status, "pending");
  assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual").length, 0);
  assertEquals(t.db.rpcCalls("svc_branch_billing_quote").length, 0);
  assertEquals(t.db.unhandledRpcs, []);
});

Deno.test("branch-set-status: auth, staff device, unknown branch, validation, 21st call", async () => {
  using t = createTestHarness();
  const { owner } = setup(t);
  assertEquals((await t.invoke(options, handler, { body: OFF })).status, 401);
  const device = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  const staff = await t.invoke(options, handler, { body: OFF, user: device });
  assertEquals([staff.status, staff.error?.code], [403, "forbidden"]);
  const bad = await t.invoke(options, handler, { body: { branch_id: BRANCH }, user: owner });
  assertEquals([bad.status, bad.error?.code], [422, "validation_failed"]);
  const long = await t.invoke(options, handler, { body: { ...OFF, reason: "x".repeat(201) }, user: owner });
  assertEquals(long.status, 422);
  t.db.setTable("branches", []);
  const missing = await t.invoke(options, handler, { body: OFF, user: owner });
  assertEquals([missing.status, missing.error?.code], [404, "not_found"]);
  assertEquals(t.db.rpcCalls("svc_set_branch_status").length, 0);
  t.db.setTable("branches", [{ id: BRANCH, business_id: BIZ, deleted_at: null }]);
  t.db.rateLimitHits.set(rateLimitKey("branch-set-status", BIZ), 20);
  const limited = await t.invoke(options, handler, { body: OFF, user: owner });
  assertEquals([limited.status, limited.error?.code], [429, "rate_limited"]);
  assertEquals(t.db.rpcCalls("svc_set_branch_status").length, 0);
});
