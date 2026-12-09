// Tests for `branch-create` (API Part 2 §9.6; billing-sync in _shared/billing-sync.test.ts).

import { assert, assertEquals } from "@std/assert";
import { resetBillingPriceCache } from "../_shared/billing-sync.ts";
import { createTestHarness, deferred, jsonResponse, sqlError, until } from "../_shared/testing/mod.ts";
import { handler, options, slugify } from "./handler.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const BRANCH = "3f1d2c4b-5a69-4788-9abc-0123456789ab";

const branch = {
  name: "Milsom Street",
  address_line1: "12 Milsom Street",
  town: "Bath",
  postcode: "BA1 1DN",
  country_code: "gb",
  lat: 51.3837,
  lng: -2.3621,
  google_place_id: "ChIJ-test-place",
  opening_hours: { mon: [["08:00", "17:00"]] },
};

function setup(plan: "free" | "founding_partner" = "free") {
  resetBillingPriceCache();
  const t = createTestHarness();
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  // The Edge caller check (_shared/business-caller.ts) reads the owner from `team_members`.
  t.db.setTable("team_members", [ownerRow(owner.id)]);
  // Read only by billing-sync's last check before charging, never by branch-create itself.
  t.db.setTable("businesses", [{ id: BIZ, deleted_at: null }]);
  t.db.onRpc("svc_add_branch", (args: Record<string, unknown>) => added(args, plan !== "free"));
  // The Stage F billing tests below exercise automatic billing (BP-106 flag on); the default
  // (flag off → manual invoice queue) has its own tests at the end of this file.
  t.db.setFlag("location_billing_auto", true);
  return { t, owner };
}

/** svc_add_branch's answer for a newly inserted branch (slug as sent). */
function added(args: Record<string, unknown>, billing: boolean) {
  const slug = (args["p_branch"] as { slug: string }).slug;
  const status = args["p_as_admin"] === true ? "active" : "pending";
  return { branch_id: BRANCH, slug, status, billing_update_required: billing, replayed: false };
}

Deno.test("slugify: ASCII, hyphenated, never empty", () => {
  assertEquals(slugify("Milsom Street"), "milsom-street");
  assertEquals(slugify("  Café & Bar — Bath!  "), "cafe-and-bar-bath");
  assertEquals(slugify("北京"), "branch");
  assertEquals(slugify("a".repeat(80)).length, 56);
});

Deno.test("branch-create: owner adds a pending branch; the server sets slug and city", async () => {
  const { t, owner } = setup();
  using _ = t;
  const res = await t.invoke(options, handler, {
    body: { business_id: BIZ, branch: { ...branch, city_id: "99999999-9999-4999-8999-999999999999" } },
    user: owner,
    client: "business-ios/1.0.0",
  });
  assertEquals(res.status, 201);
  assertEquals(res.data, {
    branch_id: BRANCH,
    slug: "milsom-street",
    status: "pending",
    billing_pending: false,
  });
  const call = t.db.rpcCalls("svc_add_branch")[0]!;
  assertEquals(call.role, "service");
  assertEquals(call.args["p_actor"], owner.id);
  assertEquals(call.args["p_business"], BIZ);
  const p = call.args["p_branch"] as Record<string, unknown>;
  assertEquals(p["slug"], "milsom-street");
  // The client's city_id is stripped and none is added: SQL derives the city from the location
  // (0021 fn_integ #14), and the Edge reads no business row first.
  assertEquals("city_id" in p, false);
  assertEquals(
    t.db.calls.filter((c) => c.kind === "select" && c.name === "businesses"),
    [],
  );
  assertEquals(p["country_code"], "GB");
  assertEquals(p["opening_hours"], { mon: [["08:00", "17:00"]] });
  // The client's place id is never sent (security-branch-create-client-place-id).
  assertEquals("google_place_id" in p, false);
  // The SQL idempotency reference is a hash of the caller and key, never the raw key.
  assertEquals(typeof call.args["p_client_ref"], "string");
  assertEquals((call.args["p_client_ref"] as string).length, 64);
  assertEquals(t.db.rpcCalls("svc_branch_billing_quote").length, 0);
});

Deno.test("branch-create: a place id a live branch already has is 409 with no business id", async () => {
  const { t, owner } = setup();
  using _ = t;
  t.db.setTable("branches", [{ id: BRANCH, google_place_id: branch.google_place_id, deleted_at: null }]);
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
  assertEquals([res.status, res.error?.code], [409, "duplicate_place"]);
  assertEquals(res.error?.details, undefined);
  assertEquals(JSON.stringify(res.body).includes(BIZ), false);
  assertEquals(t.db.rpcCalls("svc_add_branch").length, 0);
  const lookup = t.db.calls.find((c) => c.kind === "select" && c.name === "branches");
  assertEquals(lookup?.role, "service");
});

Deno.test(
  "branch-create: SQL's replay of the same client_ref returns that branch, never a second",
  async () => {
    const { t, owner } = setup("founding_partner");
    using _ = t;
    t.db.setTable("branches", []);
    t.db.onRpc("svc_add_branch", () => ({
      branch_id: BRANCH,
      slug: "milsom-street-2",
      status: "pending",
      billing_update_required: true,
      replayed: true,
    }));
    t.db.onRpc("svc_branch_billing_quote", {
      business_id: BIZ,
      branch_id: BRANCH,
      plan: "founding_partner",
      action: "none",
      reason: "already_paid",
      amount_minor: 0,
      currency: "GBP",
      locations: 2,
      paid_locations: 2,
      extra_locations_required: 1,
      stripe_customer_id: "cus_1",
      stripe_subscription_id: null,
      stripe_schedule_id: null,
      subscription_id: null,
      year1_start_at: null,
      year1_end_at: null,
    });
    const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
    assertEquals(res.status, 201);
    assertEquals(res.data, {
      branch_id: BRANCH,
      slug: "milsom-street-2",
      status: "pending",
      billing_pending: false,
    });
    assertEquals(t.db.rpcCalls("svc_add_branch").length, 1);
    assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  },
);

Deno.test("branch-create: overlapping same-key requests add one branch and bill it once", async () => {
  const { t, owner } = setup("founding_partner");
  using _ = t;
  const gate = deferred();
  t.db.onRpc("svc_add_branch", async (args: Record<string, unknown>) => {
    await gate.promise;
    return added(args, false);
  });
  const key = crypto.randomUUID();
  const request = { body: { business_id: BIZ, branch }, user: owner, idempotencyKey: key };
  const first = t.invoke(options, handler, request);
  await until(() => t.db.rpcCalls("svc_add_branch").length === 1);
  const second = t.invoke(options, handler, request);
  await until(() => t.db.rpcCalls("svc_idempotency_claim").length >= 3);
  gate.resolve();
  const [a, b] = await Promise.all([first, second]);
  assertEquals([a.status, b.status], [201, 201]);
  assertEquals(b.data, a.data);
  assertEquals(b.meta?.replayed, true);
  assertEquals(t.db.rpcCalls("svc_add_branch").length, 1);
});

Deno.test(
  "branch-create: a taken automatic slug is retried with a suffix; a client slug is not",
  async () => {
    {
      const { t, owner } = setup();
      using _ = t;
      t.db.onRpc("svc_add_branch", (args: Record<string, unknown>) => {
        const slug = (args["p_branch"] as { slug: string }).slug;
        if (slug !== "milsom-street-3") throw sqlError("slug_taken");
        return added(args, false);
      });
      const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
      assertEquals((res.data as { slug: string }).slug, "milsom-street-3");
      assertEquals(t.db.rpcCalls("svc_add_branch").length, 3);
    }
    {
      const { t, owner } = setup();
      using _ = t;
      t.db.onRpc("svc_add_branch", () => {
        throw sqlError("slug_taken");
      });
      const res = await t.invoke(options, handler, {
        body: { business_id: BIZ, branch, slug: "milsom" },
        user: owner,
      });
      assertEquals([res.status, res.error?.code], [409, "slug_taken"]);
      assertEquals(t.db.rpcCalls("svc_add_branch").length, 1);
      const auto = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
      assertEquals(auto.error?.code, "slug_taken");
      assertEquals(t.db.rpcCalls("svc_add_branch").length, 1 + 5);
    }
  },
);

Deno.test("branch-create: SQL refusals pass through", async () => {
  for (const [sql, status] of [
    ["not_allowed", 403],
    ["plan_limit_locations", 422],
    ["duplicate_place", 409],
    ["location_required", 422],
  ] as const) {
    const { t, owner } = setup();
    using _ = t;
    t.db.onRpc("svc_add_branch", () => {
      throw sqlError(sql, sql === "duplicate_place" ? { business_id: BIZ } : undefined);
    });
    const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
    assertEquals([res.status, res.error?.code], [status, sql]);
  }
});

Deno.test("branch-create: a missing or closed business is SQL's not_found (fn_integ #14)", async () => {
  const { t, owner } = setup("founding_partner");
  using _ = t;
  t.db.onRpc("svc_add_branch", () => {
    throw sqlError("not_found");
  });
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
  assertEquals([res.status, res.error?.code], [404, "not_found"]);
  assertEquals(t.db.rpcCalls("svc_branch_billing_quote").length, 0);
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
});

Deno.test("branch-create: a business closed after the branch was added is never billed", async () => {
  const { t, owner } = setup("founding_partner");
  using _ = t;
  // The quote sees the closure under its own lock (fn_integ #9) and answers `none`.
  t.db.onRpc("svc_branch_billing_quote", {
    business_id: BIZ,
    branch_id: BRANCH,
    plan: "founding_partner",
    action: "none",
    reason: "business_closed",
    amount_minor: 0,
    currency: "GBP",
    locations: 2,
    paid_locations: 1,
    extra_locations_required: 1,
    stripe_customer_id: "cus_1",
    stripe_subscription_id: null,
    stripe_schedule_id: null,
    subscription_id: null,
    year1_start_at: null,
    year1_end_at: null,
  });
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
  assertEquals(res.status, 201);
  assertEquals((res.data as { billing_pending: boolean }).billing_pending, false);
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_set_branch_billing").length, 0);
});

Deno.test(
  "branch-create: Founding Partner → billing-sync; a Stripe failure still creates the branch (billing_pending)",
  async () => {
    const { t, owner } = setup("founding_partner");
    using _ = t;
    t.db.onRpc("svc_branch_billing_quote", {
      business_id: BIZ,
      branch_id: BRANCH,
      plan: "founding_partner",
      action: "fp_year1_charge",
      amount_minor: 4900,
      currency: "GBP",
      locations: 2,
      paid_locations: 1,
      extra_locations_required: 1,
      stripe_customer_id: "cus_1",
      stripe_subscription_id: null,
      stripe_schedule_id: null,
      subscription_id: null,
      year1_start_at: null,
      year1_end_at: null,
      claim_no: 1,
    });
    t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
    t.net.on(
      "GET",
      (url) => url.href.startsWith("https://api.stripe.com/v1/prices"),
      () =>
        jsonResponse(
          500,
          { error: { type: "api_error", message: "test" } },
          { "Stripe-Should-Retry": "false" },
        ),
    );
    const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
    assertEquals(res.status, 201);
    assertEquals((res.data as { billing_pending: boolean }).billing_pending, true);
    assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args, {
      p_branch: BRANCH,
      p_pending: true,
      p_extra_locations: null,
      p_outcome: "failed", // nothing reached Stripe's payment step
    });
  },
);

Deno.test("branch-create: Founding Partner with nothing to bill is not pending", async () => {
  const { t, owner } = setup("founding_partner");
  using _ = t;
  t.db.onRpc("svc_branch_billing_quote", {
    business_id: BIZ,
    branch_id: BRANCH,
    plan: "founding_partner",
    action: "none",
    amount_minor: 0,
    currency: "GBP",
    locations: 2,
    paid_locations: 2,
    extra_locations_required: 1,
    stripe_customer_id: "cus_1",
    stripe_subscription_id: null,
    stripe_schedule_id: "sub_sched_1",
    subscription_id: null,
    year1_start_at: null,
    year1_end_at: null,
  });
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
  assertEquals((res.data as { billing_pending: boolean }).billing_pending, false);
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
});

Deno.test("branch-create: auth, idempotency, validation and replay", async () => {
  const { t, owner } = setup();
  using _ = t;
  assertEquals((await t.invoke(options, handler, { body: { business_id: BIZ, branch } })).status, 401);
  assertEquals(
    (
      await t.invoke(options, handler, {
        body: { business_id: BIZ, branch },
        user: owner,
        idempotencyKey: null,
      })
    ).error?.code,
    "idempotency_key_required",
  );
  for (const body of [
    { business_id: BIZ, branch: { ...branch, lat: 123 } },
    { business_id: BIZ, branch: { ...branch, name: "x" } },
    { business_id: BIZ, branch: { ...branch, opening_hours: { funday: [["08:00", "17:00"]] } } },
    { business_id: BIZ, branch: { ...branch, opening_hours: { mon: [["8am", "5pm"]] } } },
    { business_id: BIZ, branch, slug: "Not A Slug" },
    { business_id: "nope", branch },
  ]) {
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals(res.error?.code, "validation_failed", JSON.stringify(body));
  }
  assertEquals(t.db.rpcCalls("svc_add_branch").length, 0);

  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: { business_id: BIZ, branch },
    user: owner,
    idempotencyKey: key,
  });
  const again = await t.invoke(options, handler, {
    body: { business_id: BIZ, branch },
    user: owner,
    idempotencyKey: key,
  });
  assertEquals([again.status, again.meta?.replayed], [201, true]);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_add_branch").length, 1);
});

// ---------- Stage G: admin callers (ADM-69, D65) and BP-106 flag off ----------

const MANUAL_QUEUED = { billing_pending: true, action: "manual_invoice", amount_minor: 4900, reason: null };

function ownerRow(userId: string) {
  return {
    business_id: BIZ,
    user_id: userId,
    role: "owner",
    removed_at: null,
    accepted_at: "2026-12-01T00:00:00Z",
  };
}

Deno.test(
  "branch-create: aal2 super_admin and sales add an active branch; the place id is forwarded",
  async () => {
    for (const role of ["super_admin", "sales"] as const) {
      const { t } = setup();
      using _ = t;
      const admin = t.db.addUser({ adminRole: role, aal: "aal2" });
      t.db.setTable("branches", [{ id: BRANCH, google_place_id: branch.google_place_id, deleted_at: null }]);
      t.db.onRpc("svc_revalidate_tags", [`branch:${BRANCH}`, "business:bath-beans"]);
      const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: admin });
      assertEquals(res.status, 201, role);
      assertEquals((res.data as { status: string }).status, "active");
      const call = t.db.rpcCalls("svc_add_branch")[0]!;
      assertEquals(call.args["p_as_admin"], true);
      // Admin path: the place id goes to SQL (which dedupes); the Edge pre-check is skipped.
      assertEquals(
        (call.args["p_branch"] as Record<string, unknown>)["google_place_id"],
        branch.google_place_id,
      );
      assertEquals(
        t.db.calls.some((c) => c.kind === "select" && c.name === "branches"),
        false,
      );
      // Revalidation is best effort (no secret in tests): the tags were asked for once.
      assertEquals(t.db.rpcCalls("svc_revalidate_tags")[0]?.args, { p_entity: "branch", p_id: BRANCH });
    }
  },
);

Deno.test(
  "branch-create: admin aal1 → 403 mfa_required, not stored; the same key works after stepping up",
  async () => {
    const { t } = setup();
    using _ = t;
    const id = crypto.randomUUID();
    const aal1 = t.db.addUser({ id, adminRole: "sales", aal: "aal1" });
    const key = crypto.randomUUID();
    const refused = await t.invoke(options, handler, {
      body: { business_id: BIZ, branch },
      user: aal1,
      idempotencyKey: key,
    });
    assertEquals([refused.status, refused.error?.code], [403, "mfa_required"]);
    assertEquals(t.db.rpcCalls("svc_add_branch").length, 0);
    assertEquals(t.db.idempotency.size, 0);
    const aal2 = t.db.addUser({ id, adminRole: "sales", aal: "aal2" });
    t.db.onRpc("svc_revalidate_tags", []);
    const ok = await t.invoke(options, handler, {
      body: { business_id: BIZ, branch },
      user: aal2,
      idempotencyKey: key,
    });
    assertEquals(ok.status, 201);
    assertEquals(ok.meta?.replayed, undefined);
  },
);

Deno.test(
  "branch-create: a moderator is 403 forbidden; an owner who is also an admin takes the owner path",
  async () => {
    {
      const { t } = setup();
      using _ = t;
      const moderator = t.db.addUser({ adminRole: "moderator", aal: "aal2" });
      const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: moderator });
      assertEquals([res.status, res.error?.code], [403, "forbidden"]);
      assertEquals(t.db.rpcCalls("svc_add_branch").length, 0);
    }
    {
      const { t } = setup();
      using _ = t;
      const both = t.db.addUser({ adminRole: "super_admin", aal: "aal2" });
      t.db.setTable("team_members", [ownerRow(both.id)]);
      t.db.setTable("branches", []);
      const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: both });
      assertEquals(res.status, 201);
      assertEquals((res.data as { status: string }).status, "pending");
      const call = t.db.rpcCalls("svc_add_branch")[0]!;
      assertEquals(call.args["p_as_admin"], false);
      assertEquals("google_place_id" in (call.args["p_branch"] as Record<string, unknown>), false);
    }
  },
);

Deno.test("branch-create: a non-owner, non-admin → 403 not_allowed before SQL, never stored", async () => {
  const { t } = setup();
  using _ = t;
  const stranger = t.db.addUser({ claim: { roles: ["business_user"] } });
  const res = await t.invoke(options, handler, {
    body: { business_id: BIZ, branch: { ...branch, google_place_id: undefined } },
    user: stranger,
  });
  assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
  assertEquals(t.db.rpcCalls("svc_add_branch").length, 0);
  assertEquals(t.db.idempotency.size, 0);
});

Deno.test(
  "branch-create: flag off (default), Founding Partner → manual invoice queue, no Stripe, one admin:queue broadcast",
  async () => {
    const { t, owner } = setup("founding_partner");
    using _ = t;
    t.db.setFlag("location_billing_auto", false);
    t.db.setTable("branches", []);
    t.db.onRpc("svc_queue_branch_billing_manual", MANUAL_QUEUED);
    const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
    assertEquals(res.status, 201);
    assertEquals((res.data as { billing_pending: boolean }).billing_pending, true);
    assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual")[0]?.args, { p_branch: BRANCH });
    assertEquals(t.db.rpcCalls("svc_branch_billing_quote").length, 0);
    assertEquals(t.net.callsTo("api.stripe.com").length, 0);
    assertEquals(t.db.broadcasts, [
      { topic: "admin:queue", event: "billing_pending", payload: { branch_id: BRANCH }, private: true },
    ]);
  },
);

Deno.test(
  "branch-create: flag off, the manual queue failing still answers billing_pending (svc_set_branch_billing failed)",
  async () => {
    const { t, owner } = setup("founding_partner");
    using _ = t;
    t.db.setFlag("location_billing_auto", false);
    t.db.setTable("branches", []);
    t.db.onRpc("svc_queue_branch_billing_manual", () => {
      throw sqlError("internal_error");
    });
    t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
    const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
    assertEquals(res.status, 201);
    assertEquals((res.data as { billing_pending: boolean }).billing_pending, true);
    assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args, {
      p_branch: BRANCH,
      p_pending: true,
      p_extra_locations: null,
      p_outcome: "failed",
    });
    assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  },
);

Deno.test("branch-create: Free plan → neither billing path, no broadcast", async () => {
  const { t, owner } = setup("free");
  using _ = t;
  t.db.setFlag("location_billing_auto", false);
  t.db.setTable("branches", []);
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, branch }, user: owner });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual").length, 0);
  assertEquals(t.db.rpcCalls("svc_branch_billing_quote").length, 0);
  assertEquals(t.db.broadcastRequests, []);
  assert(t.db.unhandledRpcs.length === 0);
});
