// Unit tests for `admin-restore` (Part 3 §11.2; Appendix A6; ADM-07). admin_restore_version is
// stubbed; the Next.js revalidation route is stubbed through the fetch stub.

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import {
  broadcastCalls,
  createTestHarness,
  jsonResponse,
  sqlError,
  type TestHarness,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const OFFER = "0e9d5b9b-4aee-4f2c-9deb-0c0c1e7b9d10";
const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const REASON = "Owner edit broke the terms wording";
const NEXT = "https://staging.stuco.app/api/revalidate";
const ADMIN_CLIENT = "web/2027.09.1";
const TAGS = [`offer:${OFFER}`, "business:bath-beans", "city:bath"];
const restore = { entity: "offer", id: OFFER, version: 3, reason: REASON };

function harness(): TestHarness {
  const t = createTestHarness({ env: { REVALIDATE_SECRET: "test-revalidate-secret-0123456789abcdef" } });
  t.net.on("POST", NEXT, () => jsonResponse(200, { revalidated: true }));
  return t;
}

function stubRestore(t: TestHarness, extra: Record<string, unknown> = {}) {
  t.db.onRpc("admin_restore_version", (args) => ({
    version: 7,
    restored_from: args["p_version"],
    changed_fields: ["title"],
    revalidate_tags: TAGS,
    ...extra,
  }));
}

function invoke(t: TestHarness, user: { jwt: string } | undefined, body: unknown = restore, key?: string) {
  return t.invoke(options, handler, {
    body,
    ...(user === undefined ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: ADMIN_CLIENT,
  });
}

Deno.test("admin-restore: an aal2 moderator restores through the USER client and revalidates", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubRestore(t);
  const res = await invoke(t, admin, { ...restore, reason: `  ${REASON}  ` });
  assertEquals(res.status, 200);
  assertEquals(res.data, { version: 7, restored_from: 3 });
  const call = t.db.rpcCalls("admin_restore_version")[0];
  assertEquals(call?.role, "user");
  assertEquals(call?.userId, admin.id);
  assertEquals(call?.args, { p_entity: "offer", p_id: OFFER, p_version: 3, p_reason: REASON });
  const [reval] = t.net.callsTo("/api/revalidate");
  assert(reval !== undefined);
  assertEquals(JSON.parse(reval.bodyText), { tags: TAGS });
  assertEquals(res.logLine?.["entity_id"], OFFER);
  assertEquals(res.logLine?.["user_type"], "admin");
  t.logs.assertNotContains(REASON, "bath-beans", admin.jwt);
});

Deno.test("admin-restore: super_admin and sales may call (SQL narrows sales)", async () => {
  for (const role of ["super_admin", "sales"] as const) {
    using t = harness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: role });
    stubRestore(t);
    const res = await invoke(t, admin, { ...restore, entity: "branch" });
    assertEquals(res.status, 200, role);
  }
});

Deno.test("admin-restore: caller checks run before the body is read or SQL is called", async () => {
  const cases: [string, (t: TestHarness) => { jwt: string } | undefined, number, string][] = [
    ["no session", () => undefined, 401, "unauthenticated"],
    ["owner", (t) => t.db.addUser({ aal: "aal2", claim: { roles: ["business_user"] } }), 403, "forbidden"],
    ["no MFA", (t) => t.db.addUser({ aal: "aal1", adminRole: "super_admin" }), 403, "mfa_required"],
    ["support", (t) => t.db.addUser({ aal: "aal2", adminRole: "support" }), 403, "forbidden"],
    ["finance", (t) => t.db.addUser({ aal: "aal2", adminRole: "finance" }), 403, "forbidden"],
  ];
  for (const [label, make, status, code] of cases) {
    using t = harness();
    stubRestore(t);
    const res = await invoke(t, make(t), { id: "x" });
    assertEquals(res.status, status, label);
    assertEquals(res.error?.code, code, label);
    assertEquals(t.db.rpcCalls("admin_restore_version").length, 0, label);
    assertEquals(t.db.idempotency.size, 0, label);
  }
});

Deno.test("admin-restore: invalid body → 422; oversized body → 413", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubRestore(t);
  const res = await invoke(t, admin, { entity: "city", id: OFFER, version: 0, reason: " " });
  assertEquals(res.status, 422);
  assertEquals(Object.keys(res.error?.details?.["fields"] as object).sort(), ["entity", "reason", "version"]);
  const big = await invoke(t, admin, { ...restore, pad: "x".repeat(70 * 1024) });
  assertEquals(big.status, 413);
  assertEquals(t.db.rpcCalls("admin_restore_version").length, 0);
});

Deno.test("admin-restore: an event while events_tab is off → 403 feature_disabled, not stored", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubRestore(t);
  const key = crypto.randomUUID();
  const off = await invoke(t, admin, { ...restore, entity: "event" }, key);
  assertEquals(off.status, 403);
  assertEquals(off.error?.code, "feature_disabled");
  assertEquals(t.db.rpcCalls("admin_restore_version").length, 0);
  t.db.setFlag("events_tab", true);
  const on = await invoke(t, admin, { ...restore, entity: "event" }, key);
  assertEquals(on.status, 200);
  assertEquals(on.meta?.replayed, undefined);
});

Deno.test("admin-restore: SQL refusals pass through", async () => {
  for (const [code, status] of [
    ["invalid_entity", 422],
    ["not_allowed", 403],
    ["reason_required", 422],
    ["version_not_found", 404],
    ["not_found", 404],
    ["no_changes", 422],
    ["version_conflict", 409],
    ["field_not_editable", 422],
  ] as const) {
    using t = harness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    t.db.onRpc("admin_restore_version", () => {
      throw sqlError(code);
    });
    const res = await invoke(t, admin);
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
    assertEquals(t.net.callsTo("/api/revalidate").length, 0, code);
  }
});

Deno.test("admin-restore: a revalidation failure does not change the 200", async () => {
  using t = createTestHarness({ env: { REVALIDATE_SECRET: "test-revalidate-secret-0123456789abcdef" } });
  t.net.on("POST", NEXT, () => jsonResponse(500, {}));
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubRestore(t);
  const res = await invoke(t, admin);
  assertEquals(res.status, 200);
  assertEquals(res.data, { version: 7, restored_from: 3 });
});

Deno.test(
  "admin-restore: broadcasts returned by SQL are stripped and sent once; replay sends nothing",
  async () => {
    using t = harness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
    stubRestore(t, {
      _broadcasts: [
        {
          topic: `biz:${BIZ}`,
          event: "content_updated",
          payload: { entity: "offer", id: OFFER },
          private: true,
        },
      ],
    });
    const key = crypto.randomUUID();
    const first = await invoke(t, admin, restore, key);
    assertEquals(first.data, { version: 7, restored_from: 3 });
    const again = await invoke(t, admin, restore, key);
    assertEquals(again.meta?.replayed, true);
    assertEquals(again.data, first.data);
    assertEquals(t.db.rpcCalls("admin_restore_version").length, 1);
    assertEquals(broadcastCalls(t.net).length, 1);
    assertEquals(t.db.broadcasts[0]?.topic, `biz:${BIZ}`);
    assertEquals(t.net.callsTo("/api/revalidate").length, 1);
  },
);

Deno.test(
  "admin-restore: Idempotency-Key required and a different body under the same key conflicts",
  async () => {
    using t = harness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
    stubRestore(t);
    const missing = await t.invoke(options, handler, {
      body: restore,
      user: admin,
      idempotencyKey: null,
      client: ADMIN_CLIENT,
    });
    assertEquals(missing.status, 400);
    assertEquals(missing.error?.code, "idempotency_key_required");
    const key = crypto.randomUUID();
    await invoke(t, admin, restore, key);
    const conflict = await invoke(t, admin, { ...restore, version: 2 }, key);
    assertEquals(conflict.error?.code, "idempotency_conflict");
    assertEquals(t.db.rpcCalls("admin_restore_version").length, 1);
  },
);

Deno.test("admin-restore: the shared admin rate limit applies", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  stubRestore(t);
  t.db.rateLimitHits.set(rateLimitKey("admin", admin.id), RATE_LIMITS.admin.max);
  const res = await invoke(t, admin);
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("admin_restore_version").length, 0);
});

Deno.test("admin-restore: an unexpected RPC shape is a 500 and is not stored", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  t.db.onRpc("admin_restore_version", { version: 7 });
  const res = await invoke(t, admin);
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
  assertEquals([...t.db.idempotency.values()].filter((v) => v.status !== null).length, 0);
});
