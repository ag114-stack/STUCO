// Tests for `device-link-create` (API Part 2 §9.8): owners, and managers within their scope (D63).

import { assert, assertEquals, assertExists } from "@std/assert";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { DEVICE_LINK_SESSION_S, handler, options, REFRESH_LIMIT } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const BRANCH = "44444444-4444-4444-8444-444444444444";
const OTHER_BRANCH = "88888888-8888-4888-8888-888888888888";
const NONCE = "ef".repeat(32);

function setup(t: TestHarness): TestUser {
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.setTable("branches", [
    { id: BRANCH, business_id: BIZ, deleted_at: null },
    { id: OTHER_BRANCH, business_id: BIZ, deleted_at: null },
  ]);
  t.db.setTable("team_members", [
    {
      business_id: BIZ,
      user_id: owner.id,
      role: "owner",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  t.db.onRpc("svc_create_device_link", () => ({
    nonce: NONCE,
    expires_at: new Date(Date.now() + 60_000).toISOString(),
  }));
  return owner;
}

const body = (over: Record<string, unknown> = {}) => ({ branch_id: BRANCH, device_name: "Till 1", ...over });

Deno.test("device-link-create: owner gets a nonce and QR payload via the service RPC", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  const before = Date.now();
  const res = await t.invoke(options, handler, { body: body(), user: owner, client: "business-ios/1.0.0" });
  assertEquals(res.status, 201);
  const data = res.data as Record<string, string>;
  assertEquals(data["nonce"], NONCE);
  assertEquals(data["qr_payload"], `stuco-link:1:${NONCE}`);
  assertEquals(data["branch_id"], BRANCH);
  const until = Date.parse(data["refresh_until"] ?? "");
  assert(until >= before + DEVICE_LINK_SESSION_S * 1000 - 1000);
  const call = t.db.rpcCalls("svc_create_device_link")[0];
  assertExists(call);
  assertEquals(call.role, "service");
  assertEquals(call.args, { p_actor: owner.id, p_branch: BRANCH, p_name: "Till 1" });
  assertEquals(res.logLine?.["entity_id"], BRANCH);
  t.logs.assertNotContains(NONCE);
});

Deno.test("device-link-create: 401 without a session; anonymous sessions refused", async () => {
  using t = createTestHarness();
  setup(t);
  const none = await t.invoke(options, handler, { body: body() });
  assertEquals(none.status, 401);
  const anon = t.db.addUser({ isAnonymous: true });
  const staff = await t.invoke(options, handler, { body: body(), user: anon });
  assertEquals([staff.status, staff.error?.code], [403, "not_allowed"]);
  assertEquals(t.db.rpcCalls("svc_create_device_link").length, 0);
});

Deno.test(
  "device-link-create: removed owners, pending invitees, strangers and unknown branches are not_allowed",
  async () => {
    using t = createTestHarness();
    const owner = setup(t);
    const removed = t.db.addUser();
    const pending = t.db.addUser();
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
      { business_id: BIZ, user_id: pending.id, role: "owner", removed_at: null, accepted_at: null },
    ]);
    for (const user of [removed, pending, stranger]) {
      const res = await t.invoke(options, handler, { body: body(), user });
      assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
    }
    const unknown = await t.invoke(options, handler, {
      body: body({ branch_id: "99999999-9999-4999-8999-999999999999" }),
      user: owner,
    });
    assertEquals(unknown.error?.code, "not_allowed");
    assertEquals(t.db.rpcCalls("svc_create_device_link").length, 0);
    // Refusals before the limit never touch the business's counter.
    assertEquals(t.db.rateLimitHits.size, 0);
  },
);

Deno.test("device-link-create: validation failures are 422", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  const res = await t.invoke(options, handler, {
    body: { branch_id: "x", device_name: "y".repeat(41), refresh_of: "short" },
    user: owner,
  });
  assertEquals(res.status, 422);
  const fields = res.error?.details?.["fields"] as Record<string, string>;
  assertExists(fields["branch_id"]);
  assertExists(fields["device_name"]);
  assertExists(fields["refresh_of"]);
});

Deno.test("device-link-create: Idempotency-Key required; replay returns the same nonce", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  const noKey = await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: null });
  assertEquals(noKey.error?.code, "idempotency_key_required");
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: key });
  const again = await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: key });
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_create_device_link").length, 1);
});

Deno.test("device-link-create: 10 openings per hour per business, then 429", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  for (let i = 0; i < 10; i++) {
    const res = await t.invoke(options, handler, { body: body(), user: owner });
    assertEquals(res.status, 201);
  }
  const limited = await t.invoke(options, handler, { body: body(), user: owner });
  assertEquals([limited.status, limited.error?.code], [429, "rate_limited"]);
  assertExists(limited.headers.get("Retry-After"));
  assertEquals([...t.db.rateLimitHits.keys()], [`device-link-create:business:${BIZ}`]);
});

Deno.test("device-link-create: refreshes of one opening do not count against the limit", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  const openingKey = crypto.randomUUID();
  const opening = await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: openingKey });
  assertEquals(opening.status, 201);
  const until = (opening.data as { refresh_until: string }).refresh_until;
  for (let i = 0; i < 11; i++) {
    const res = await t.invoke(options, handler, { body: body({ refresh_of: openingKey }), user: owner });
    assertEquals(res.status, 201);
    assertEquals((res.data as { refresh_until: string }).refresh_until, until); // inherited
  }
  assertEquals(t.db.rateLimitHits.get(`device-link-create:business:${BIZ}`), 1);
  assertEquals(t.db.rpcCalls("svc_create_device_link").length, 12);
});

Deno.test("device-link-create: refreshes of one opening are capped, then 429", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  assertEquals(REFRESH_LIMIT.max, 13); // ceil(600 / 55) + 2
  assertEquals(REFRESH_LIMIT.windowS, DEVICE_LINK_SESSION_S);
  const openingKey = crypto.randomUUID();
  await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: openingKey });
  for (let i = 0; i < REFRESH_LIMIT.max; i++) {
    const res = await t.invoke(options, handler, { body: body({ refresh_of: openingKey }), user: owner });
    assertEquals(res.status, 201);
  }
  const limited = await t.invoke(options, handler, { body: body({ refresh_of: openingKey }), user: owner });
  assertEquals([limited.status, limited.error?.code], [429, "rate_limited"]);
  assertExists(limited.headers.get("Retry-After"));
  assertEquals(t.db.rpcCalls("svc_create_device_link").length, REFRESH_LIMIT.max + 1);
  // The refresh counter is keyed on a hash of the opening, never the raw key, and is separate
  // from the business counter (still one opening).
  const keys = [...t.db.rateLimitHits.keys()];
  const refreshKey = keys.find((k) => k.startsWith("device-link-create-refresh:opening:"));
  assertExists(refreshKey);
  assert(!refreshKey.includes(openingKey));
  assertEquals(t.db.rateLimitHits.get(`device-link-create:business:${BIZ}`), 1);
  // A fresh opening starts its own refresh allowance.
  const second = crypto.randomUUID();
  await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: second });
  const res = await t.invoke(options, handler, { body: body({ refresh_of: second }), user: owner });
  assertEquals(res.status, 201);
});

Deno.test("device-link-create: the Free plan device limit is SQL's (plan_limit_devices)", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  // 0021 fn_integ #7: svc_create_device_link raises it before a link is shown.
  t.db.onRpc("svc_create_device_link", () => {
    throw sqlError("plan_limit_devices");
  });
  const res = await t.invoke(options, handler, { body: body(), user: owner });
  assertEquals([res.status, res.error?.code], [422, "plan_limit_devices"]);
  // The Edge reads neither the plan nor the devices any more.
  assertEquals(
    t.db.calls.filter(
      (c) => c.kind === "select" && ["businesses", "staff_devices", "settings"].includes(c.name),
    ),
    [],
  );
});

Deno.test("device-link-create: a refresh_of the server cannot verify counts as a new opening", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  const other = t.db.addUser();
  t.db.setTable("team_members", [
    ...t.db.table("team_members"),
    {
      business_id: BIZ,
      user_id: other.id,
      role: "owner",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  const openingKey = crypto.randomUUID();
  await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: openingKey });
  const counter = () => t.db.rateLimitHits.get(`device-link-create:business:${BIZ}`);

  // Unknown key.
  await t.invoke(options, handler, { body: body({ refresh_of: crypto.randomUUID() }), user: owner });
  assertEquals(counter(), 2);
  // Another user's opening.
  await t.invoke(options, handler, { body: body({ refresh_of: openingKey }), user: other });
  assertEquals(counter(), 3);
  // Another branch.
  await t.invoke(options, handler, {
    body: body({ branch_id: OTHER_BRANCH, refresh_of: openingKey }),
    user: owner,
  });
  assertEquals(counter(), 4);
  // An expired window.
  const stored = t.db.idempotency.get(`device-link-create|${openingKey}`);
  assertExists(stored);
  const response = stored.response as { data: Record<string, unknown> };
  response.data["refresh_until"] = new Date(Date.now() - 1000).toISOString();
  await t.invoke(options, handler, { body: body({ refresh_of: openingKey }), user: owner });
  assertEquals(counter(), 5);
  // A failed opening (stored 4xx) is not an opening.
  t.db.onRpc("svc_create_device_link", () => {
    throw sqlError("not_allowed");
  });
  const failedKey = crypto.randomUUID();
  await t.invoke(options, handler, { body: body(), user: owner, idempotencyKey: failedKey });
  assertEquals(counter(), 6);
  await t.invoke(options, handler, { body: body({ refresh_of: failedKey }), user: owner });
  assertEquals(counter(), 7);
});

Deno.test("device-link-create: SQL refusals keep their catalogue codes", async () => {
  using t = createTestHarness();
  const owner = setup(t);
  t.db.onRpc("svc_create_device_link", () => {
    throw sqlError("not_allowed");
  });
  const res = await t.invoke(options, handler, { body: body(), user: owner });
  assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
  // A branch or business closed since the owner check (0021 fn_integ #7).
  t.db.onRpc("svc_create_device_link", () => {
    throw sqlError("not_found");
  });
  const gone = await t.invoke(options, handler, { body: body(), user: owner });
  assertEquals([gone.status, gone.error?.code], [404, "not_found"]);
});

// ---------- Stage G: managers (D63, Flow 15 "owners, and managers for their own branches") ----------

function addManager(t: TestHarness, scope: Record<string, unknown> = {}): TestUser {
  const manager = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.setTable("team_members", [
    ...t.db.table("team_members"),
    {
      business_id: BIZ,
      user_id: manager.id,
      role: "manager",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
      all_branches: false,
      can_manage_devices: true,
      team_member_branches: [{ branch_id: BRANCH }],
      ...scope,
    },
  ]);
  return manager;
}

Deno.test("device-link-create: a manager of the branch gets a link; SQL decides the scope", async () => {
  using t = createTestHarness();
  setup(t);
  const manager = addManager(t);
  const res = await t.invoke(options, handler, { body: body(), user: manager });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_create_device_link")[0]?.args["p_actor"], manager.id);
  const all = addManager(t, { all_branches: true, team_member_branches: [] });
  const other = await t.invoke(options, handler, { body: body({ branch_id: OTHER_BRANCH }), user: all });
  assertEquals(other.status, 201);
});

Deno.test("device-link-create: SQL still refuses a manager the pre-filter lets through", async () => {
  using t = createTestHarness();
  setup(t);
  const manager = addManager(t);
  t.db.onRpc("svc_create_device_link", () => {
    throw sqlError("not_allowed");
  });
  const res = await t.invoke(options, handler, { body: body(), user: manager });
  assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
});

Deno.test(
  "device-link-create: a manager outside the devices scope → 403 before the rate limit, never stored",
  async () => {
    using t = createTestHarness();
    const owner = setup(t);
    const otherBranch = addManager(t);
    const noSwitch = addManager(t, { all_branches: true, can_manage_devices: false });
    // 15 refusals each with fresh keys (over the 10/h quota) must cost the business nothing.
    for (const [user, branchId] of [
      [otherBranch, OTHER_BRANCH],
      [noSwitch, BRANCH],
    ] as const) {
      for (let i = 0; i < 15; i += 1) {
        const res = await t.invoke(options, handler, { body: body({ branch_id: branchId }), user });
        assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
      }
    }
    assertEquals(t.db.rateLimitHits.get(`device-link-create:business:${BIZ}`), undefined);
    assertEquals(t.db.rpcCalls("svc_create_device_link").length, 0);
    assertEquals(t.db.idempotency.size, 0);
    const res = await t.invoke(options, handler, { body: body(), user: owner });
    assertEquals(res.status, 201);
  },
);
