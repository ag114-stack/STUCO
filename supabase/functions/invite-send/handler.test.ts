// Tests for `invite-send` (API Part 2 §9.5): manager (owner) and claim_business (admin) kinds.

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
  assertEquals(res.data, { invite_id: INVITE, expires_at: "2026-12-22T10:00:00Z", link: null });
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
    p_channel: "email",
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

Deno.test(
  "invite-send: owner_handover and join_brand stay P1b (403 feature_disabled before validation)",
  async () => {
    using t = createTestHarness();
    setup(t);
    const owner = t.db.addUser();
    for (const kind of ["owner_handover", "join_brand"]) {
      const res = await t.invoke(options, handler, { body: { kind, business_id: BIZ }, user: owner });
      assertEquals(res.status, 403, kind);
      assertEquals(res.error?.code, "feature_disabled");
    }
    assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
  },
);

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

Deno.test("invite-send: SQL refusals keep their catalogue codes", async () => {
  for (const [code, status] of [
    ["not_allowed", 403],
    ["mismatched_business", 422],
    ["not_found", 404],
    ["already_claimed", 409],
    ["already_member", 409],
    ["invalid_kind", 422],
    ["validation_failed", 422],
  ] as const) {
    using t = createTestHarness();
    setup(t);
    t.db.onRpc("svc_create_invite", () => {
      throw sqlError(code);
    });
    const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
    const res = await t.invoke(options, handler, { body: claim(), user: admin });
    assertEquals([res.status, res.error?.code], [status, code]);
    // The Edge no longer reads the business or its owners: SQL decides (0022).
    assertEquals(
      t.db.calls.filter((c) => c.kind === "select" && c.name !== "admin_users" && c.name !== "app_config"),
      [],
    );
  }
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

// ---------- Stage G: manager invites (D63) and WhatsApp claims without an email (D64) ----------

const BRANCH_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const manager = (over: Record<string, unknown> = {}) => ({
  kind: "manager",
  business_id: BIZ,
  email: "Manager@Sally-Lunns.example",
  all_branches: true,
  ...over,
});

/** A user who is an accepted, not removed owner of BIZ (the Edge owner check reads this). */
function addOwner(t: TestHarness, options: Parameters<TestHarness["db"]["addUser"]>[0] = {}) {
  const owner = t.db.addUser(options);
  t.db.setTable("team_members", [
    ...t.db.table("team_members"),
    {
      business_id: BIZ,
      user_id: owner.id,
      role: "owner",
      removed_at: null,
      accepted_at: "2026-12-01T00:00:00Z",
    },
  ]);
  return owner;
}

Deno.test(
  "invite-send: owner invites a manager for all branches; no admin check, email channel",
  async () => {
    using t = createTestHarness();
    setup(t);
    const owner = addOwner(t, { claim: { roles: ["business_user"] } });
    const res = await t.invoke(options, handler, { body: manager({ branch_ids: [BRANCH_A] }), user: owner });
    assertEquals(res.status, 201);
    assertEquals(res.data, { invite_id: INVITE, expires_at: "2026-12-22T10:00:00Z", link: null });
    assertEquals(t.db.rpcCalls("svc_create_invite")[0]?.args, {
      p_actor: owner.id,
      p_kind: "manager",
      p_business: BIZ,
      p_email: "manager@sally-lunns.example",
      p_branch_ids: [], // all branches
      p_days: null,
      p_channel: "email",
    });
    // No admin_users read and no admin rate limit for the owner path.
    assertEquals(
      t.db.calls.some((c) => c.kind === "select" && c.name === "admin_users"),
      false,
    );
    assertEquals(
      [...t.db.rateLimitHits.keys()].some((k) => k.startsWith("admin:")),
      false,
    );
    t.logs.assertNotContains("manager@sally-lunns.example", TOKEN);
  },
);

Deno.test("invite-send: manager for chosen branches; none chosen → 422 on branch_ids", async () => {
  using t = createTestHarness();
  setup(t);
  const owner = addOwner(t);
  const chosen = await t.invoke(options, handler, {
    body: manager({ all_branches: false, branch_ids: [BRANCH_A] }),
    user: owner,
  });
  assertEquals(chosen.status, 201);
  assertEquals(t.db.rpcCalls("svc_create_invite")[0]?.args["p_branch_ids"], [BRANCH_A]);
  const none = await t.invoke(options, handler, { body: manager({ all_branches: false }), user: owner });
  assertEquals([none.status, none.error?.code], [422, "validation_failed"]);
  assertExists((none.error?.details?.["fields"] as Record<string, string>)["branch_ids"]);
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 1);
});

Deno.test("invite-send: a staff device (anonymous) → 403 forbidden for every kind", async () => {
  using t = createTestHarness();
  setup(t);
  const device = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  for (const body of [manager(), claim()]) {
    const res = await t.invoke(options, handler, { body, user: device });
    assertEquals([res.status, res.error?.code], [403, "forbidden"]);
  }
  assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
});

Deno.test(
  "invite-send: manager SQL refusals pass through (not_allowed 403, already_member 409)",
  async () => {
    for (const [code, status] of [
      ["not_allowed", 403],
      ["already_member", 409],
      ["mismatched_business", 422],
    ] as const) {
      using t = createTestHarness();
      setup(t);
      t.db.onRpc("svc_create_invite", () => {
        throw sqlError(code);
      });
      const owner = addOwner(t);
      const res = await t.invoke(options, handler, { body: manager(), user: owner });
      assertEquals([res.status, res.error?.code], [status, code]);
    }
  },
);

Deno.test(
  "invite-send: email claim without an email → 422; WhatsApp claim without one → 201 with link",
  async () => {
    using t = createTestHarness();
    setup(t);
    const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
    const noEmail = await t.invoke(options, handler, { body: claim({ email: undefined }), user: admin });
    assertEquals([noEmail.status, noEmail.error?.code], [422, "validation_failed"]);
    const key = crypto.randomUUID();
    const body = claim({ email: undefined, channel: "whatsapp_link" });
    const whatsapp = await t.invoke(options, handler, { body, user: admin, idempotencyKey: key });
    assertEquals(whatsapp.status, 201);
    assertEquals(
      (whatsapp.data as { link: string }).link,
      `https://staging.stuco.app/business/claim/${TOKEN}`,
    );
    const call = t.db.rpcCalls("svc_create_invite")[0];
    assertEquals(call?.args["p_email"], null);
    assertEquals(call?.args["p_channel"], "whatsapp_link");
    const replay = await t.invoke(options, handler, { body, user: admin, idempotencyKey: key });
    assertEquals(replay.meta?.replayed, true);
    assertEquals((replay.data as { link: unknown }).link, null);
    assertEquals(t.db.rpcCalls("svc_create_invite").length, 1);
  },
);

Deno.test("invite-send: the rate limit is counted after a replay miss only", async () => {
  using t = createTestHarness();
  setup(t);
  const owner = addOwner(t);
  const key = crypto.randomUUID();
  await t.invoke(options, handler, { body: manager(), user: owner, idempotencyKey: key });
  await t.invoke(options, handler, { body: manager(), user: owner, idempotencyKey: key });
  const hits = [...t.db.rateLimitHits.entries()].filter(([k]) => k.startsWith("invite-send:"));
  assertEquals(
    hits.map(([, n]) => n),
    [1],
  );
});

Deno.test(
  "invite-send: manager kind from a non-owner → 403 not_allowed before the rate limit, never stored",
  async () => {
    using t = createTestHarness();
    setup(t);
    const owner = addOwner(t);
    const student = t.db.addUser();
    const teamManager = t.db.addUser({ claim: { roles: ["business_user"] } });
    const removedOwner = t.db.addUser({ claim: { roles: ["business_user"] } });
    t.db.setTable("team_members", [
      ...t.db.table("team_members"),
      {
        business_id: BIZ,
        user_id: teamManager.id,
        role: "manager",
        removed_at: null,
        accepted_at: "2026-12-01T00:00:00Z",
      },
      {
        business_id: BIZ,
        user_id: removedOwner.id,
        role: "owner",
        removed_at: "2026-12-05T00:00:00Z",
        accepted_at: "2026-12-01T00:00:00Z",
      },
    ]);
    // Business ids are public: 25 refusals each (over the shared 20/h quota) must cost nothing.
    for (const user of [student, teamManager, removedOwner]) {
      for (let i = 0; i < 25; i += 1) {
        const res = await t.invoke(options, handler, { body: manager(), user });
        assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
      }
    }
    assertEquals(
      [...t.db.rateLimitHits.keys()].filter((k) => k.startsWith("invite-send:")),
      [],
    );
    assertEquals(t.db.rpcCalls("svc_create_invite").length, 0);
    assertEquals(t.db.idempotency.size, 0);
    // The owner's invite and sales' claim invite still go through.
    assertEquals((await t.invoke(options, handler, { body: manager(), user: owner })).status, 201);
    const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
    assertEquals((await t.invoke(options, handler, { body: claim(), user: admin })).status, 201);
  },
);
