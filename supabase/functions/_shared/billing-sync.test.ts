// Tests for _shared/billing-sync.ts: plan prices and settings, renewal-schedule edits, and the
// internal billing-sync step that branch-create runs (API Part 3 §10.4; D31; BP-106).
// No network, no database: Stripe is stubbed through the fetch stub, RPCs through the fake.

import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  assertPriceAmount,
  BranchBillingQuote,
  fpYear1AmountMinor,
  oneLocationAmountMinor,
  planPrices,
  planSettings,
  renewalAmountMinor,
  resetBillingPriceCache,
  syncBranchBilling,
  updateRenewalSchedule,
} from "./billing-sync.ts";
import { ApiError } from "./errors.ts";
import {
  createTestHarness,
  jsonResponse,
  type RecordedFetch,
  sqlError,
  stripeErrorResponse,
  stripeForm,
  type TestHarness,
} from "./testing/mod.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const BRANCH = "3f1d2c4b-5a69-4788-9abc-0123456789ab";
const SCHED = "sub_sched_1";
const API = "https://api.stripe.com/v1";

const PRICE = {
  fpFirst: { id: "price_fp_first", key: "fp_first_location_gbp_year", amount: 9900, type: "one_time" },
  fpExtra: { id: "price_fp_extra", key: "fp_extra_location_gbp_year", amount: 4900, type: "one_time" },
  proFirst: { id: "price_pro_first", key: "pro_first_location_gbp_year", amount: 12900, type: "recurring" },
  proExtra: { id: "price_pro_extra", key: "pro_extra_location_gbp_year", amount: 7900, type: "recurring" },
  loyalty: { id: "price_loyalty", key: "loyalty_gbp_year", amount: 7000, type: "recurring" },
} as const;

function harness(): TestHarness {
  resetBillingPriceCache();
  const t = createTestHarness();
  t.db.setTable("businesses", [{ id: BIZ, deleted_at: null }]);
  return t;
}

function stubPrices(t: TestHarness, omit: readonly string[] = []): void {
  t.net.on(
    "GET",
    (url) => url.href.startsWith(`${API}/prices`),
    () =>
      jsonResponse(200, {
        object: "list",
        url: "/v1/prices",
        has_more: false,
        data: Object.values(PRICE)
          .filter((p) => !omit.includes(p.key))
          .map((p) => ({
            id: p.id,
            object: "price",
            lookup_key: p.key,
            unit_amount: p.amount,
            currency: "gbp",
            type: p.type,
            active: true,
          })),
      }),
  );
}

function scheduleBody(status: string, items: [string, number][]) {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: SCHED,
    object: "subscription_schedule",
    status,
    customer: "cus_1",
    metadata: { business_id: BIZ },
    phases: [
      {
        start_date: now + 86_400 * 200,
        end_date: now + 86_400 * 565,
        items: items.map(([price, quantity]) => ({ price, quantity, metadata: {} })),
        discounts: [{ coupon: "fp_lifetime_30", discount: null, promotion_code: null }],
        metadata: { business_id: BIZ },
      },
    ],
  };
}

function quote(overrides: Record<string, unknown> = {}) {
  return {
    business_id: BIZ,
    branch_id: BRANCH,
    plan: "founding_partner",
    action: "fp_year1_charge",
    amount_minor: 3675,
    currency: "GBP",
    locations: 2,
    paid_locations: 1,
    extra_locations_required: 1,
    stripe_customer_id: "cus_1",
    stripe_subscription_id: null,
    stripe_schedule_id: SCHED,
    subscription_id: "11111111-2222-4333-8444-555555555555",
    year1_start_at: "2027-09-20T00:00:00+00:00",
    year1_end_at: "2028-09-20T00:00:00+00:00",
    claim_no: 1,
    ...overrides,
  };
}

function stripeWrites(t: TestHarness): RecordedFetch[] {
  return t.net.calls.filter((c) => c.url.startsWith(API) && c.method === "POST");
}

function stubFpCharge(t: TestHarness, payStatus = "paid"): void {
  t.net.on("POST", `${API}/invoices`, () =>
    jsonResponse(200, { id: "in_1", object: "invoice", status: "draft" }),
  );
  t.net.on("POST", `${API}/invoiceitems`, () => jsonResponse(200, { id: "ii_1", object: "invoiceitem" }));
  t.net.on("POST", `${API}/invoices/in_1/finalize`, () =>
    jsonResponse(200, { id: "in_1", object: "invoice", status: "open" }),
  );
  t.net.on("POST", `${API}/invoices/in_1/pay`, () =>
    jsonResponse(200, { id: "in_1", object: "invoice", status: payStatus }),
  );
}

// ---------- Amounts and prices ----------

Deno.test("amounts: FP Year 1 and renewal prices match the spec examples", () => {
  const s = {
    fpFirst: 9900,
    fpExtra: 4900,
    proFirst: 12900,
    proExtra: 7900,
    loyalty: 7000,
    fpDiscountPct: 30,
  };
  assertEquals(fpYear1AmountMinor(s, 1), 9900);
  assertEquals(fpYear1AmountMinor(s, 3), 19700);
  assertEquals(renewalAmountMinor(s, 0, true, 30), 13930); // "£139.30/yr after your 30% discount" (§10.3)
  assertEquals(renewalAmountMinor(s, 0, false, 30), 9030);
  assertEquals(renewalAmountMinor(s, 2, false, 0), 28700);
});

Deno.test("planSettings: live values win, missing rows fall back to the seed, bad values fail", async () => {
  using t = harness();
  t.db.setTable("settings", [{ key: "plan.fp_first_location_minor", value: 10900 }]);
  const s = await planSettings(t.context("branch-create"));
  assertEquals(s.fpFirst, 10900);
  assertEquals(s.fpExtra, 4900);
  assertEquals(s.fpDiscountPct, 30);
  t.db.setTable("settings", [{ key: "plan.loyalty_minor", value: "70" }]);
  await assertRejects(() => planSettings(t.context("branch-create")), ApiError, "internal_error");
});

Deno.test("planPrices: looked up by lookup_key, cached, and a missing price is a 500", async () => {
  using t = harness();
  stubPrices(t);
  const prices = await planPrices();
  assertEquals(prices.fpFirst.id, "price_fp_first");
  assertEquals(prices.loyalty.unitAmount, 7000);
  await planPrices();
  assertEquals(t.net.callsTo("/v1/prices").length, 1);
  const call = t.net.callsTo("/v1/prices")[0]!;
  assert(decodeURIComponent(call.url).includes("lookup_keys[0]=fp_first_location_gbp_year"));

  resetBillingPriceCache();
  using t2 = harness();
  stubPrices(t2, ["loyalty_gbp_year"]);
  await assertRejects(() => planPrices(), ApiError, "internal_error");
});

Deno.test("assertPriceAmount: refuses a Stripe price that drifted from the server amount", () => {
  const price = { id: "p", lookupKey: "k", unitAmount: 9900, currency: "GBP", type: "one_time" };
  assertPriceAmount(price, 9900, "one_time");
  for (const [p, amount, type] of [
    [price, 9800, "one_time"],
    [{ ...price, currency: "EUR" }, 9900, "one_time"],
    [price, 9900, "recurring"],
  ] as const) {
    try {
      assertPriceAmount(p, amount, type);
      throw new Error("expected drift");
    } catch (error) {
      assert(error instanceof ApiError && error.code === "internal_error");
    }
  }
});

// ---------- Renewal schedule ----------

Deno.test("updateRenewalSchedule: rebuilds items, keeps dates and coupon, keys the write", async () => {
  using t = harness();
  stubPrices(t);
  const prices = await planPrices();
  t.net.on("GET", `${API}/subscription_schedules/${SCHED}`, () =>
    jsonResponse(
      200,
      scheduleBody("not_started", [
        ["price_pro_first", 1],
        ["price_loyalty", 1],
      ]),
    ),
  );
  t.net.on("POST", `${API}/subscription_schedules/${SCHED}`, () =>
    jsonResponse(200, scheduleBody("not_started", [])),
  );
  const result = await updateRenewalSchedule(
    SCHED,
    prices,
    (c) => ({ ...c, extraLocations: 2 }),
    "loc-schedule",
    BRANCH,
  );
  assertEquals(result.changed, true);
  const write = stripeWrites(t)[0]!;
  assertEquals(write.headers.get("Idempotency-Key"), `stuco:loc-schedule:${SCHED}:${BRANCH}`);
  const form = stripeForm(write);
  assertEquals(form.get("proration_behavior"), "none");
  assertEquals(form.get("phases[0][items][0][price]"), "price_pro_first");
  assertEquals(form.get("phases[0][items][1][price]"), "price_pro_extra");
  assertEquals(form.get("phases[0][items][1][quantity]"), "2");
  assertEquals(form.get("phases[0][items][2][price]"), "price_loyalty");
  assertEquals(form.get("phases[0][discounts][0][coupon]"), "fp_lifetime_30");
  assert(form.get("phases[0][start_date]") !== null && form.get("phases[0][end_date]") !== null);
});

Deno.test("updateRenewalSchedule: no write when the items already match or the renewal started", async () => {
  using t = harness();
  stubPrices(t);
  const prices = await planPrices();
  let status = "not_started";
  t.net.on("GET", `${API}/subscription_schedules/${SCHED}`, () =>
    jsonResponse(
      200,
      scheduleBody(status, [
        ["price_pro_first", 1],
        ["price_loyalty", 1],
      ]),
    ),
  );
  assertEquals((await updateRenewalSchedule(SCHED, prices, (c) => c, "x-test", "a")).changed, false);
  status = "active";
  assertEquals(
    (await updateRenewalSchedule(SCHED, prices, (c) => ({ ...c, loyalty: false }), "x-test", "a")).changed,
    false,
  );
  assertEquals(stripeWrites(t).length, 0);
});

// ---------- syncBranchBilling ----------

Deno.test("syncBranchBilling: nothing to bill → no Stripe call, not pending", async () => {
  using t = harness();
  t.db.onRpc("svc_branch_billing_quote", quote({ action: "none", amount_minor: 0 }));
  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result, { billing_pending: false, action: "none", amount_minor: 0 });
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_set_branch_billing").length, 0);
});

Deno.test(
  "syncBranchBilling: FP Year 1 charges the server amount once per branch and raises the renewal",
  async () => {
    using t = harness();
    stubPrices(t);
    stubFpCharge(t);
    t.db.onRpc("svc_branch_billing_quote", quote());
    t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: false });
    t.net.on("GET", `${API}/subscription_schedules/${SCHED}`, () =>
      jsonResponse(
        200,
        scheduleBody("not_started", [
          ["price_pro_first", 1],
          ["price_loyalty", 1],
        ]),
      ),
    );
    t.net.on("POST", `${API}/subscription_schedules/${SCHED}`, () =>
      jsonResponse(200, scheduleBody("not_started", [])),
    );

    const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
    assertEquals(result, { billing_pending: false, action: "fp_year1_charge", amount_minor: 3675 });

    const writes = stripeWrites(t);
    assertEquals(
      writes.map((w) => w.headers.get("Idempotency-Key")),
      [
        `stuco:loc-invoice:${BRANCH}:c1`,
        `stuco:loc-item:${BRANCH}:c1`,
        `stuco:loc-finalize:${BRANCH}:c1`,
        `stuco:loc-pay:${BRANCH}:c1`,
        `stuco:loc-schedule:${SCHED}:${BRANCH}:c1`,
      ],
    );
    const invoice = stripeForm(writes[0]!);
    assertEquals(invoice.get("customer"), "cus_1");
    assertEquals(invoice.get("metadata[stuco_kind]"), "location_change");
    assertEquals(invoice.get("metadata[branch_id]"), BRANCH);
    const item = stripeForm(writes[1]!);
    assertEquals(item.get("amount"), "3675");
    assertEquals(item.get("currency"), "gbp");
    assertEquals(item.get("invoice"), "in_1");
    assertEquals(stripeForm(writes[4]!).get("phases[0][items][1][quantity]"), "1");
    assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args, {
      p_branch: BRANCH,
      p_pending: false,
      p_extra_locations: 1,
      p_outcome: "paid",
    });
    assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.role, "service");
  },
);

Deno.test("syncBranchBilling: a declined card flags billing_pending and never throws", async () => {
  using t = harness();
  stubPrices(t);
  t.net.on("POST", `${API}/invoices/in_1/pay`, () => stripeErrorResponse(402, "card_error", "card_declined"));
  stubFpCharge(t);
  t.db.onRpc("svc_branch_billing_quote", quote());
  t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result.billing_pending, true);
  assertEquals(result.amount_minor, 0);
  // A declined card is a definite refusal: the claim may be charged again (fn_integ #9).
  assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args, {
    p_branch: BRANCH,
    p_pending: true,
    p_extra_locations: null,
    p_outcome: "failed",
  });
  assertEquals(t.net.callsTo("subscription_schedules").length, 0);
});

// Stage F review security-billing-02: once payment has been attempted, only a declined card
// is 'failed'; anything unclear leaves the claim open so it can never be charged twice.
for (const [label, response] of [
  [
    "a 5xx at payment",
    () =>
      jsonResponse(
        500,
        { error: { type: "api_error", message: "test" } },
        { "Stripe-Should-Retry": "false" },
      ),
  ],
  ["an invoice left unpaid", () => jsonResponse(200, { id: "in_1", object: "invoice", status: "open" })],
  ["a dropped connection at payment", () => Promise.reject(new TypeError("connection reset"))],
] as const) {
  Deno.test(`syncBranchBilling: ${label} leaves the charge claim open (unknown), never failed`, async () => {
    using t = harness();
    stubPrices(t);
    t.net.on("POST", `${API}/invoices/in_1/pay`, response);
    stubFpCharge(t);
    t.db.onRpc("svc_branch_billing_quote", quote());
    t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
    const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
    assertEquals(result, { billing_pending: true, action: "fp_year1_charge", amount_minor: 0 });
    assertEquals(
      t.db.rpcCalls("svc_set_branch_billing").map((c) => c.args),
      [{ p_branch: BRANCH, p_pending: true, p_extra_locations: null, p_outcome: "unknown" }],
    );
  });
}

// Stage G review 2, finding 2: a re-opened claim for the same branch (a reactivated paid branch
// whose slot was reused, or a re-claim after 'failed') must be a new Stripe charge. With
// branch-only keys Stripe would replay the first claim's paid invoice and nothing would be taken.
Deno.test("syncBranchBilling: two claims for one branch use different Stripe keys", async () => {
  using t = harness();
  stubPrices(t);
  stubFpCharge(t);
  stubSchedule(t, [["price_pro_first", 1]]);
  let claim = 0;
  t.db.onRpc("svc_branch_billing_quote", () => quote({ amount_minor: 4900, claim_no: ++claim }));
  t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: false });
  await syncBranchBilling(t.context("branch-set-status"), BRANCH);
  const firstKeys = stripeWrites(t).map((w) => w.headers.get("Idempotency-Key"));
  await syncBranchBilling(t.context("branch-set-status"), BRANCH);
  const secondKeys = stripeWrites(t)
    .slice(firstKeys.length)
    .map((w) => w.headers.get("Idempotency-Key"));
  assertEquals(secondKeys, [
    `stuco:loc-invoice:${BRANCH}:c2`,
    `stuco:loc-item:${BRANCH}:c2`,
    `stuco:loc-finalize:${BRANCH}:c2`,
    `stuco:loc-pay:${BRANCH}:c2`,
    `stuco:loc-schedule:${SCHED}:${BRANCH}:c2`,
  ]);
  for (const key of secondKeys) assert(!firstKeys.includes(key), `key ${key} reused across claims`);
});

Deno.test(
  "syncBranchBilling: a charging quote without claim_no is refused before Stripe (failed)",
  async () => {
    for (const overrides of [
      { claim_no: null },
      { claim_no: undefined },
      {
        plan: "pro",
        action: "subscription_quantity",
        amount_minor: 0,
        stripe_subscription_id: "sub_1",
        claim_no: null,
      },
    ]) {
      using t = harness();
      stubPrices(t);
      stubFpCharge(t);
      t.net.on("GET", `${API}/subscriptions/sub_1`, () =>
        jsonResponse(200, { id: "sub_1", object: "subscription", items: { object: "list", data: [] } }),
      );
      t.db.onRpc("svc_branch_billing_quote", quote(overrides));
      t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
      const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
      assertEquals(result.billing_pending, true);
      assertEquals(stripeWrites(t).length, 0);
      assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args["p_outcome"], "failed");
    }
  },
);

Deno.test("syncBranchBilling: a failure before payment is attempted is a definite failure", async () => {
  using t = harness();
  stubPrices(t);
  t.net.on("POST", `${API}/invoiceitems`, () =>
    stripeErrorResponse(400, "invalid_request_error", "parameter_invalid"),
  );
  stubFpCharge(t);
  t.db.onRpc("svc_branch_billing_quote", quote());
  t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result.billing_pending, true);
  assertEquals(t.net.callsTo("/pay").length, 0);
  assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args["p_outcome"], "failed");
});

Deno.test(
  "syncBranchBilling: charged but the renewal edit failed → paid count recorded, still pending",
  async () => {
    using t = harness();
    stubPrices(t);
    stubFpCharge(t);
    t.db.onRpc("svc_branch_billing_quote", quote());
    t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
    t.net.on("GET", `${API}/subscription_schedules/${SCHED}`, () =>
      jsonResponse(
        500,
        { error: { type: "api_error", message: "test" } },
        { "Stripe-Should-Retry": "false" },
      ),
    );
    const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
    assertEquals(result, { billing_pending: true, action: "fp_year1_charge", amount_minor: 3675 });
    assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args, {
      p_branch: BRANCH,
      p_pending: true,
      p_extra_locations: 1,
      p_outcome: "paid",
    });
  },
);

Deno.test("syncBranchBilling: no saved customer, quote failure or record failure → pending", async () => {
  {
    using t = harness();
    stubPrices(t);
    t.db.onRpc("svc_branch_billing_quote", quote({ stripe_customer_id: null }));
    t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
    assertEquals((await syncBranchBilling(t.context("branch-create"), BRANCH)).billing_pending, true);
    assertEquals(stripeWrites(t).length, 0);
    assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args["p_outcome"], "failed");
  }
  {
    using t = harness();
    t.db.onRpc("svc_branch_billing_quote", () => {
      throw sqlError("not_found");
    });
    t.db.onRpc("svc_set_branch_billing", () => {
      throw sqlError("not_found");
    });
    const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
    assertEquals(result, { billing_pending: true, action: "unknown", amount_minor: 0 });
  }
  {
    using t = harness();
    stubPrices(t);
    stubFpCharge(t);
    t.db.onRpc("svc_branch_billing_quote", quote({ stripe_schedule_id: null }));
    let calls = 0;
    t.db.onRpc("svc_set_branch_billing", () => {
      calls += 1;
      if (calls === 1) throw sqlError("internal_error");
      return { branch_id: BRANCH, billing_pending: true };
    });
    const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
    assertEquals(result.billing_pending, true);
    // correctness-1, security-billing-01: the fallback after a successful charge still reports
    // the charge, so the paid location is counted and the claim is never settled 'failed'.
    assertEquals(t.db.rpcCalls("svc_set_branch_billing")[1]?.args, {
      p_branch: BRANCH,
      p_pending: true,
      p_extra_locations: 1,
      p_outcome: "paid",
    });
  }
});

Deno.test("syncBranchBilling: Pro raises the extra-location quantity with always_invoice", async () => {
  using t = harness();
  stubPrices(t);
  t.db.onRpc(
    "svc_branch_billing_quote",
    quote({
      plan: "pro",
      action: "subscription_quantity",
      amount_minor: 0,
      stripe_subscription_id: "sub_1",
      extra_locations_required: 2,
    }),
  );
  t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: false });
  t.net.on("GET", `${API}/subscriptions/sub_1`, () =>
    jsonResponse(200, {
      id: "sub_1",
      object: "subscription",
      items: {
        object: "list",
        data: [
          { id: "si_first", price: { id: "price_pro_first" }, quantity: 1 },
          { id: "si_extra", price: { id: "price_pro_extra" }, quantity: 1 },
        ],
      },
    }),
  );
  t.net.on("POST", `${API}/subscription_items/si_extra`, () => jsonResponse(200, { id: "si_extra" }));
  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result, { billing_pending: false, action: "subscription_quantity", amount_minor: 0 });
  const write = stripeWrites(t)[0]!;
  assertEquals(write.headers.get("Idempotency-Key"), `stuco:loc-sub-item:${BRANCH}:c1`);
  assertEquals(stripeForm(write).get("quantity"), "2");
  assertEquals(stripeForm(write).get("proration_behavior"), "always_invoice");
});

// ---------- billing-spec-01: every branch pays for itself exactly once ----------

function stubSchedule(t: TestHarness, items: [string, number][]): void {
  t.net.on("GET", `${API}/subscription_schedules/${SCHED}`, () =>
    jsonResponse(200, scheduleBody("not_started", items)),
  );
  t.net.on("POST", `${API}/subscription_schedules/${SCHED}`, () =>
    jsonResponse(200, scheduleBody("not_started", [])),
  );
}

Deno.test("oneLocationAmountMinor: the quote already prices this branch's one location (fn_integ #9)", () => {
  const q = (o: Record<string, unknown>) => BranchBillingQuote.parse(quote(o));
  assertEquals(oneLocationAmountMinor(q({ amount_minor: 3675, locations: 2, paid_locations: 1 })), 3675);
  assertEquals(oneLocationAmountMinor(q({ amount_minor: 3675, locations: 3, paid_locations: 1 })), 3675);
  try {
    oneLocationAmountMinor({ ...q({}), amount_minor: 36.5 });
    throw new Error("expected a contract error");
  } catch (error) {
    assert(error instanceof ApiError && error.code === "internal_error");
  }
});

Deno.test("syncBranchBilling: with two unpaid locations, only this branch's one is charged", async () => {
  // Either another branch-create is in flight, or an earlier branch's charge failed (it
  // stays billing_pending): the quote prices this branch's location only (fn_integ #9).
  using t = harness();
  stubPrices(t);
  stubFpCharge(t);
  stubSchedule(t, [
    ["price_pro_first", 1],
    ["price_pro_extra", 1],
    ["price_loyalty", 1],
  ]);
  t.db.onRpc(
    "svc_branch_billing_quote",
    quote({ amount_minor: 3675, locations: 3, paid_locations: 1, extra_locations_required: 2 }),
  );
  t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: false });

  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result, { billing_pending: false, action: "fp_year1_charge", amount_minor: 3675 });
  const item = stripeForm(stripeWrites(t).find((w) => w.url === `${API}/invoiceitems`)!);
  assertEquals(item.get("amount"), "3675");
  // Only this branch is cleared, and the paid count is the quote's paid count + this one.
  assertEquals(
    t.db.rpcCalls("svc_set_branch_billing").map((c) => c.args),
    [{ p_branch: BRANCH, p_pending: false, p_extra_locations: 1, p_outcome: "paid" }],
  );
  // The renewal covers every live location.
  const schedule = stripeForm(stripeWrites(t).find((w) => w.url.includes("subscription_schedules"))!);
  assertEquals(schedule.get("phases[0][items][1][quantity]"), "2");
});

Deno.test(
  "syncBranchBilling: two branch-creates that read the same quote are charged once each",
  async () => {
    using t = harness();
    stubPrices(t);
    stubFpCharge(t);
    stubSchedule(t, [["price_pro_first", 1]]);
    const OTHER = "4e2e3d5c-6b7a-4899-8bcd-123456789abc";
    t.db.onRpc("svc_branch_billing_quote", (args: Record<string, unknown>) =>
      quote({
        branch_id: args["p_branch"],
        amount_minor: 3675,
        locations: 3,
        paid_locations: 1,
        extra_locations_required: 2,
      }),
    );
    t.db.onRpc("svc_set_branch_billing", (args: Record<string, unknown>) => ({
      branch_id: args["p_branch"],
      billing_pending: false,
    }));
    const [a, b] = await Promise.all([
      syncBranchBilling(t.context("branch-create"), BRANCH),
      syncBranchBilling(t.context("branch-create"), OTHER),
    ]);
    assertEquals([a.amount_minor, b.amount_minor], [3675, 3675]);
    const items = stripeWrites(t).filter((w) => w.url === `${API}/invoiceitems`);
    assertEquals(
      items.map((w) => stripeForm(w).get("amount")),
      ["3675", "3675"],
    );
    assertEquals(
      items.map((w) => w.headers.get("Idempotency-Key")).sort(),
      [`stuco:loc-item:${BRANCH}:c1`, `stuco:loc-item:${OTHER}:c1`].sort(),
    );
    // Neither records more than it knows was paid (no over-count that could skip a later charge).
    for (const call of t.db.rpcCalls("svc_set_branch_billing"))
      assertEquals(call.args["p_extra_locations"], 1);
  },
);

Deno.test("syncBranchBilling: the renewal's extra-location quantity is never lowered", async () => {
  using t = harness();
  stubPrices(t);
  stubFpCharge(t);
  stubSchedule(t, [
    ["price_pro_first", 1],
    ["price_pro_extra", 3],
  ]);
  t.db.onRpc("svc_branch_billing_quote", quote());
  t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: false });
  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result.billing_pending, false);
  assertEquals(stripeWrites(t).filter((w) => w.url.includes("subscription_schedules")).length, 0);
});

Deno.test("syncBranchBilling: a closed business is never billed", async () => {
  using t = harness();
  stubPrices(t);
  stubFpCharge(t);
  t.db.setTable("businesses", [{ id: BIZ, deleted_at: "2027-10-01T09:30:00+00:00" }]);
  t.db.onRpc("svc_branch_billing_quote", quote());
  t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: false });
  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result, { billing_pending: false, action: "business_closed", amount_minor: 0 });
  assertEquals(stripeWrites(t).length, 0);
  // The claim the quote opened is settled as cancelled, with no location counted (money-07).
  assertEquals(
    t.db.rpcCalls("svc_set_branch_billing").map((c) => c.args),
    [{ p_branch: BRANCH, p_pending: false, p_extra_locations: null, p_outcome: "cancelled" }],
  );
});

Deno.test("syncBranchBilling: a branch already paid or being charged is never charged again", async () => {
  for (const reason of ["already_paid", "charge_in_progress"] as const) {
    using t = harness();
    stubPrices(t);
    stubFpCharge(t);
    t.db.onRpc("svc_branch_billing_quote", quote({ action: "none", amount_minor: 0, reason }));
    const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
    // A charge in progress keeps the branch flagged in the database, and the answer says so.
    assertEquals(result, {
      billing_pending: reason === "charge_in_progress",
      action: "none",
      amount_minor: 0,
    });
    assertEquals(stripeWrites(t).length, 0);
  }
});

Deno.test("syncBranchBilling: a quote for a closed business is never billed", async () => {
  using t = harness();
  stubPrices(t);
  t.db.onRpc(
    "svc_branch_billing_quote",
    quote({ action: "none", amount_minor: 0, reason: "business_closed" }),
  );
  const result = await syncBranchBilling(t.context("branch-create"), BRANCH);
  assertEquals(result, { billing_pending: false, action: "business_closed", amount_minor: 0 });
  assertEquals(stripeWrites(t).length, 0);
});
