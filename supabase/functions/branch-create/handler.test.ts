// Tests for `branch-create` (API Part 2 §9.6; billing-sync in _shared/billing-sync.test.ts).

import { assertEquals } from "@std/assert";
import { resetBillingPriceCache } from "../_shared/billing-sync.ts";
import { createTestHarness, jsonResponse, sqlError } from "../_shared/testing/mod.ts";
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
  // Read only by billing-sync's last check before charging, never by branch-create itself.
  t.db.setTable("businesses", [{ id: BIZ, deleted_at: null }]);
  t.db.onRpc("svc_add_branch", { branch_id: BRANCH, billing_update_required: plan !== "free" });
  return { t, owner };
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
  assertEquals(t.db.rpcCalls("svc_branch_billing_quote").length, 0);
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
        return { branch_id: BRANCH, billing_update_required: false };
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
      assertEquals([res.status, res.error?.code], [422, "slug_taken"]);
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
