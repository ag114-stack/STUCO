// Tests for `invite-send` (API Part 2 §9.5), claim_business only in Bath Lite.

import { assert, assertEquals, assertExists } from "@std/assert";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const INVITE = "77777777-7777-4777-8777-777777777777";
const TOKEN = "ab".repeat(24);
const EMAIL = "owner@sally-lunns.example";

function setup(t: TestHarness): void {
  t.db.setTable("businesses", [{ id: BIZ, deleted_at: null }]);
  t.db.onRpc("svc_create_invite", () => ({
    invite_id: INVITE,
    token: TOKEN,
    expires_at: "2026-12-22T10:00:00+00:00",
  }));
}

const claim = (over: Record<string, unknown> = {}) => ({
  kind: "claim_business",
  business_id: BIZ,
  email: "Owner@Sally-Lunns.example",
  channel: "email",
  ...over,
});

Deno.test("invite-send: claim by email via the service RPC; no link returned", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  const res = await t.invoke(options, handler, { body: claim(), user: admin });
  assertEquals(res.status, 201);
  assertEquals(res.data, { invite_id: INVITE, expires_at: "2026-12-22T10:00:00+00:00", link: null });
  const call = t.db.rpcCalls("svc_create_invite")[0];
  assertExists(call);
  assertEquals(call.role, "service");
  assertEquals(call.args, {
    p_actor: admin.id,
    p_kind: "claim_business",
    p_business: BIZ,
    p_email: EMAIL,
    p_branch_ids: [],
    p_days: null,
  });
  assertEquals(res.logLine?.["entity_id"], BIZ);
  assertEquals(res.logLine?.["user_type"], "admin");
  t.logs.assertNotContains(EMAIL, TOKEN, admin.jwt);
});

Deno.test("invite-send: whatsapp_link returns the link once; the raw token is never stored", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  const key = crypto.randomUUID();
  const body = claim({ channel: "whatsapp_link" });
  const first = await t.invoke(options, handler, { body, user: admin, idempotencyKey: key });
  assertEquals(first.status, 201);
  assertEquals((first.data as { link: string }).link, `https://staging.stuco.app/business/claim/${TOKEN}`);
  for (const stored of t.db.idempotency.values()) assert(!JSON.stringify(stored).includes(TOKEN));

  const replay = await t.invoke(options, handler, { body, user: admin, idempotencyKey: key });
  assertEquals(replay.status, 201);
  assertEquals(replay.meta?.replayed, true);
  assertEquals((replay.data as { link: unknown }).link, null);
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 1);
  t.logs.assertNotContains(TOKEN, EMAIL);
});

Deno.test("invite-send: 401 without a session", async () => {
  using t = createTestHarness();
  setup(t);
  const res = await t.invoke(options, handler, { body: claim() });
  assertEquals(res.status, 401);
});

Deno.test("invite-send: non-admin, wrong role and aal1 admin are refused before SQL", async () => {
  using t = createTestHarness();
  setup(t);
  const owner = t.db.addUser();
  const moderator = t.db.addUser({ aal: "aal2", adminRole: "moderator" });
  const noMfa = t.db.addUser({ aal: "aal1", adminRole: "super_admin" });
  const a = await t.invoke(options, handler, { body: claim(), user: owner });
  assertEquals([a.status, a.error?.code], [403, "forbidden"]);
  const b = await t.invoke(options, handler, { body: claim(), user: moderator });
  assertEquals([b.status, b.error?.code], [403, "forbidden"]);
  const c = await t.invoke(options, handler, { body: claim(), user: noMfa });
  assertEquals([c.status, c.error?.code], [403, "mfa_required"]);
  // An inactive admin row is not an admin.
  const revoked = t.db.addUser({ aal: "aal2" });
  t.db.addAdmin(revoked.id, "sales", false);
  const d = await t.invoke(options, handler, { body: claim(), user: revoked });
  assertEquals(d.error?.code, "forbidden");
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
});

Deno.test("invite-send: manager, owner_handover and join_brand are switched off in Bath Lite", async () => {
  using t = createTestHarness();
  setup(t);
  const owner = t.db.addUser();
  for (const kind of ["manager", "owner_handover", "join_brand"]) {
    const res = await t.invoke(options, handler, { body: { kind, business_id: BIZ }, user: owner });
    assertEquals(res.status, 403, kind);
    assertEquals(res.error?.code, "feature_disabled");
  }
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
});

Deno.test("invite-send: validation failures are 422", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  const unknownKind = await t.invoke(options, handler, { body: { kind: "friend" }, user: admin });
  assertEquals(unknownKind.status, 422);
  const bad = await t.invoke(options, handler, {
    body: claim({ email: "not-an-email", channel: "sms" }),
    user: admin,
  });
  assertEquals(bad.status, 422);
  const fields = bad.error?.details?.["fields"] as Record<string, string>;
  assertExists(fields["email"]);
  assertExists(fields["channel"]);
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
});

Deno.test("invite-send: Idempotency-Key required", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  const res = await t.invoke(options, handler, { body: claim(), user: admin, idempotencyKey: null });
  assertEquals(res.status, 400);
  assertEquals(res.error?.code, "idempotency_key_required");
});

Deno.test("invite-send: 20 per hour per business", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  for (let i = 0; i < 20; i++) {
    const res = await t.invoke(options, handler, { body: claim(), user: admin });
    assertEquals(res.status, 201);
  }
  const limited = await t.invoke(options, handler, { body: claim(), user: admin });
  assertEquals(limited.status, 429);
  assertEquals(limited.error?.code, "rate_limited");
  assert([...t.db.rateLimitHits.keys()].some((k) => k.startsWith("invite-send:business:")));
});

Deno.test("invite-send: unknown or deleted business is 404 before SQL", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  t.db.setTable("businesses", [{ id: BIZ, deleted_at: "2026-12-01T00:00:00Z" }]);
  const res = await t.invoke(options, handler, { body: claim(), user: admin });
  assertEquals(res.status, 404);
  assertEquals(res.error?.code, "not_found");
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
});

Deno.test("invite-send: SQL refusals keep their catalogue codes", async () => {
  for (const [code, status] of [
    ["not_allowed", 403],
    ["mismatched_business", 422],
  ] as const) {
    using t = createTestHarness();
    setup(t);
    t.db.onRpc("svc_create_invite", () => {
      throw sqlError(code);
    });
    const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
    const res = await t.invoke(options, handler, { body: claim(), user: admin });
    assertEquals([res.status, res.error?.code], [status, code]);
  }
});

Deno.test("invite-send: a business that already has an owner is 422 already_claimed before SQL", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  const owner = "99999999-9999-4999-8999-999999999999";
  t.db.setTable("team_members", [
    {
      business_id: BIZ,
      user_id: owner,
      role: "owner",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  const res = await t.invoke(options, handler, { body: claim(), user: admin });
  assertEquals([res.status, res.error?.code], [422, "already_claimed"]);
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
});

Deno.test("invite-send: a removed or never-accepted owner does not block a claim invite", async () => {
  using t = createTestHarness();
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  t.db.setTable("team_members", [
    {
      business_id: BIZ,
      user_id: "99999999-9999-4999-8999-999999999999",
      role: "owner",
      removed_at: "2026-12-02T00:00:00Z",
      accepted_at: "2026-12-01T00:00:00Z",
    },
    {
      business_id: BIZ,
      user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      role: "owner",
      removed_at: null,
      accepted_at: null,
    },
  ]);
  const res = await t.invoke(options, handler, { body: claim(), user: admin });
  assertEquals(res.status, 201);
});

Deno.test("invite-send: a bad WEB_URL fails closed before any invite is created", async () => {
  using t = createTestHarness({ env: { WEB_URL: "not a url" } });
  setup(t);
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  const res = await t.invoke(options, handler, { body: claim({ channel: "whatsapp_link" }), user: admin });
  assertEquals([res.status, res.error?.code], [500, "internal_error"]);
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
  assertEquals(t.db.idempotency.size, 0);
  // The email channel never needs WEB_URL.
  const email = await t.invoke(options, handler, { body: claim(), user: admin });
  assertEquals(email.status, 201);
});
