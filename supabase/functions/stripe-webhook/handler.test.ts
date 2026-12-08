// Tests for `stripe-webhook` (API Part 3 §10.2). Signed with the test webhook secret; Stripe
// re-fetches and RPCs are stubbed.

import { assert, assertEquals } from "@std/assert";
import { resetBillingPriceCache } from "../_shared/billing-sync.ts";
import { ApiError } from "../_shared/errors.ts";
import { stripeTestSignature } from "../_shared/stripe.ts";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  stripeForm,
  TEST_STRIPE_WEBHOOK_SECRET,
  type TestHarness,
} from "../_shared/testing/mod.ts";
import { failureCode, handler, options } from "./handler.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const CITY = "c1c1c1c1-0000-4000-8000-000000000001";
const RES = "a0a0a0a0-1111-4222-8333-444444444444";
const SUB_ROW = "11111111-2222-4333-8444-555555555555";
const API = "https://api.stripe.com/v1";
const YEAR1_END = "2028-09-20T00:00:00+00:00";

const PRICES = [
  ["price_fp_first", "fp_first_location_gbp_year", 9900, "one_time"],
  ["price_fp_extra", "fp_extra_location_gbp_year", 4900, "one_time"],
  ["price_pro_first", "pro_first_location_gbp_year", 12900, "recurring"],
  ["price_pro_extra", "pro_extra_location_gbp_year", 7900, "recurring"],
  ["price_loyalty", "loyalty_gbp_year", 7000, "recurring"],
] as const;

interface Setup {
  readonly t: TestHarness;
}

function setup(claim: string = "claimed"): Setup {
  resetBillingPriceCache();
  const t = createTestHarness();
  t.db.onRpc("svc_claim_stripe_event", claim);
  t.db.onRpc("svc_finish_stripe_event", null);
  t.net.on(
    "GET",
    (url) => url.href.startsWith(`${API}/prices`),
    () =>
      jsonResponse(200, {
        object: "list",
        url: "/v1/prices",
        has_more: false,
        data: PRICES.map(([id, key, amount, type]) => ({
          id,
          object: "price",
          lookup_key: key,
          unit_amount: amount,
          currency: "gbp",
          type,
        })),
      }),
  );
  return { t };
}

function event(type: string, object: Record<string, unknown>, id = "evt_test_1") {
  return {
    id,
    object: "event",
    type,
    api_version: "2026-11-18.endive",
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    pending_webhooks: 1,
    request: null,
    data: { object },
  };
}

async function deliver(t: TestHarness, payload: unknown, signature?: string | null) {
  const body = JSON.stringify(payload);
  const header =
    signature === undefined ? await stripeTestSignature(body, TEST_STRIPE_WEBHOOK_SECRET) : signature;
  return t.invoke(options, handler, {
    method: "POST",
    body,
    client: null,
    idempotencyKey: null,
    headers: header === null ? {} : { "Stripe-Signature": header },
  });
}

function stripePosts(t: TestHarness) {
  return t.net.calls.filter((c) => c.method === "POST" && c.url.startsWith(API));
}

function finishArgs(t: TestHarness) {
  return t.db.rpcCalls("svc_finish_stripe_event").map((c) => c.args);
}

// ---------- Signature and claiming ----------

Deno.test(
  "stripe-webhook: a bad, missing or stale signature is refused before any database call",
  async () => {
    const { t } = setup();
    using _ = t;
    const payload = event("invoice.paid", { id: "in_1", object: "invoice" });
    for (const sig of [
      null,
      "t=1,v1=deadbeef",
      await stripeTestSignature("{}", TEST_STRIPE_WEBHOOK_SECRET),
    ]) {
      const res = await deliver(t, payload, sig);
      assertEquals([res.status, res.error?.code], [400, "webhook_signature_invalid"]);
    }
    const stale = await stripeTestSignature(
      JSON.stringify(payload),
      TEST_STRIPE_WEBHOOK_SECRET,
      Math.floor(Date.now() / 1000) - 3600,
    );
    assertEquals((await deliver(t, payload, stale)).error?.code, "webhook_signature_invalid");
    assertEquals(t.db.calls.length, 0);
    assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  },
);

Deno.test(
  "stripe-webhook: a missing webhook secret fails closed (500), never accepts the event",
  async () => {
    resetBillingPriceCache();
    using t = createTestHarness({ env: { STRIPE_WEBHOOK_SECRET: null } });
    const res = await deliver(t, event("invoice.paid", { id: "in_1" }), "t=1,v1=x");
    assertEquals(res.status, 500);
    assertEquals(t.db.calls.length, 0);
  },
);

Deno.test("stripe-webhook: bodies above the 64 KiB default are accepted (1 MiB limit)", async () => {
  const { t } = setup();
  using _ = t;
  const res = await deliver(t, {
    ...event("customer.created", { id: "cus_1" }),
    padding: "x".repeat(200_000),
  });
  assertEquals(res.status, 200);
});

Deno.test(
  "stripe-webhook: unhandled event types are acknowledged with no write; maintenance is skipped",
  async () => {
    const { t } = setup();
    using _ = t;
    t.db.setMaintenance("all", "Down for maintenance");
    const res = await deliver(t, event("customer.created", { id: "cus_1", object: "customer" }));
    assertEquals(res.status, 200);
    assertEquals(res.body, { received: true });
    assertEquals(t.db.rpcCalls("svc_claim_stripe_event").length, 0);
  },
);

Deno.test(
  "stripe-webhook: claim 'done' → 200 without processing; 'busy' → 409 so Stripe retries",
  async () => {
    {
      const { t } = setup("done");
      using _ = t;
      const res = await deliver(t, event("invoice.paid", { id: "in_1", object: "invoice" }));
      assertEquals([res.status, res.body], [200, { received: true }]);
      assertEquals(t.net.callsTo("api.stripe.com").length, 0);
      assertEquals(finishArgs(t).length, 0);
      assertEquals(t.db.rpcCalls("svc_claim_stripe_event")[0]?.args, {
        p_event_id: "evt_test_1",
        p_type: "invoice.paid",
      });
      assertEquals(t.db.rpcCalls("svc_claim_stripe_event")[0]?.role, "service");
    }
    {
      const { t } = setup("busy");
      using _ = t;
      const res = await deliver(t, event("invoice.paid", { id: "in_1", object: "invoice" }));
      assertEquals([res.status, res.error?.code], [409, "conflict"]);
      assertEquals(t.net.callsTo("api.stripe.com").length, 0);
    }
  },
);

// ---------- checkout.session.completed ----------

interface CheckoutStub {
  readonly session?: Record<string, unknown>;
  readonly apply?: Record<string, unknown> | (() => unknown);
  readonly schedules?: Record<string, unknown>[];
  /** `businesses` row fields (current state read before the schedule is built). */
  readonly business?: Record<string, unknown>;
  /** The live FP `subscriptions` row fields; null for no live row. */
  readonly subscription?: Record<string, unknown> | null;
}

function stubCheckout(t: TestHarness, stub: CheckoutStub = {}): void {
  t.db.setTable("businesses", [
    { id: BIZ, stripe_customer_id: "cus_1", deleted_at: null, loyalty_enabled: true, ...stub.business },
  ]);
  t.db.setTable(
    "subscriptions",
    stub.subscription === null
      ? []
      : [
          {
            business_id: BIZ,
            plan: "founding_partner",
            status: "active",
            extra_locations: 2,
            stripe_schedule_id: null,
            ...stub.subscription,
          },
        ],
  );
  t.net.on("GET", `${API}/checkout/sessions/cs_1`, () =>
    jsonResponse(200, {
      id: "cs_1",
      object: "checkout.session",
      mode: "payment",
      payment_status: "paid",
      currency: "gbp",
      amount_subtotal: 19700,
      amount_total: 23640,
      customer: "cus_1",
      metadata: { reservation_id: RES, business_id: BIZ, city_id: CITY },
      payment_intent: { id: "pi_1", object: "payment_intent", payment_method: "pm_1" },
      ...stub.session,
    }),
  );
  const apply = stub.apply ?? {
    replayed: false,
    applied: true,
    refund_required: false,
    business_id: BIZ,
    subscription_id: SUB_ROW,
    locations: 3,
    stripe_customer_id: "cus_1",
    stripe_schedule_id: null,
    year1_start_at: "2027-09-20T00:00:00+00:00",
    year1_end_at: YEAR1_END,
  };
  t.db.onRpc("svc_apply_founding_partner", apply);
  t.db.onRpc("svc_set_fp_schedule", {
    subscription_id: SUB_ROW,
    stripe_schedule_id: "sub_sched_new",
    replayed: false,
  });
  t.net.on("POST", `${API}/customers/cus_1`, () => jsonResponse(200, { id: "cus_1", object: "customer" }));
  t.net.on("GET", `${API}/subscription_schedules`, () =>
    jsonResponse(200, {
      object: "list",
      url: "/v1/subscription_schedules",
      has_more: false,
      data: stub.schedules ?? [],
    }),
  );
  t.net.on("POST", `${API}/subscription_schedules`, () =>
    jsonResponse(200, { id: "sub_sched_new", object: "subscription_schedule", status: "not_started" }),
  );
  t.net.on("POST", `${API}/refunds`, () => jsonResponse(200, { id: "re_1", object: "refund" }));
}

const checkoutEvent = () => event("checkout.session.completed", { id: "cs_1", object: "checkout.session" });

Deno.test(
  "stripe-webhook: checkout.session.completed applies FP and creates the renewal schedule once",
  async () => {
    const { t } = setup();
    using _ = t;
    stubCheckout(t);
    const res = await deliver(t, checkoutEvent());
    assertEquals([res.status, res.body], [200, { received: true }]);

    // Claimed before any re-fetch; the re-fetched (not the delivered) session is used.
    const order = t.net.calls.map((c) => (c.url.includes("/rest/v1/rpc/") ? c.url.split("/rpc/")[1] : c.url));
    assert(
      order.indexOf("svc_claim_stripe_event") < order.findIndex((u) => u?.includes("checkout/sessions/cs_1")),
    );
    assertEquals(t.db.rpcCalls("svc_apply_founding_partner")[0]?.args, {
      p_reservation: RES,
      p_stripe_session: "cs_1",
      p_amount_subtotal_minor: 19700,
    });

    const posts = stripePosts(t);
    assertEquals(
      posts.map((p) => [p.url.replace(API, ""), p.headers.get("Idempotency-Key")]),
      [
        ["/customers/cus_1", `stuco:fp-default-pm:${RES}`],
        ["/subscription_schedules", `stuco:fp-schedule:${RES}`],
      ],
    );
    assertEquals(stripeForm(posts[0]!).get("invoice_settings[default_payment_method]"), "pm_1");
    const form = stripeForm(posts[1]!);
    assertEquals(form.get("customer"), "cus_1");
    assertEquals(form.get("start_date"), String(Math.floor(new Date(YEAR1_END).getTime() / 1000)));
    assertEquals(form.get("end_behavior"), "release");
    assertEquals(form.get("default_settings[default_payment_method]"), "pm_1");
    assertEquals(form.get("phases[0][items][0][price]"), "price_pro_first");
    assertEquals(form.get("phases[0][items][1][price]"), "price_pro_extra");
    assertEquals(form.get("phases[0][items][1][quantity]"), "2");
    assertEquals(form.get("phases[0][items][2][price]"), "price_loyalty");
    assertEquals(form.get("phases[0][discounts][0][coupon]"), "fp_lifetime_30");
    assertEquals(form.get("phases[0][duration][interval]"), "year");
    assertEquals(form.get("metadata[reservation_id]"), RES);
    assertEquals(form.get("metadata[stuco_plan]"), "pro");
    assertEquals(t.db.rpcCalls("svc_set_fp_schedule")[0]?.args, {
      p_business: BIZ,
      p_stripe_schedule: "sub_sched_new",
    });
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
  },
);

Deno.test(
  "stripe-webhook: a replay with a recorded schedule, or one found at Stripe, never creates a second",
  async () => {
    {
      const { t } = setup();
      using _ = t;
      stubCheckout(t, {
        apply: {
          replayed: true,
          applied: true,
          refund_required: false,
          business_id: BIZ,
          locations: 3,
          stripe_customer_id: "cus_1",
          stripe_schedule_id: "sub_sched_old",
          year1_end_at: YEAR1_END,
        },
      });
      assertEquals((await deliver(t, checkoutEvent())).status, 200);
      assertEquals(t.net.callsTo("/subscription_schedules").length, 0);
      assertEquals(t.db.rpcCalls("svc_set_fp_schedule").length, 0);
    }
    {
      const { t } = setup();
      using _ = t;
      stubCheckout(t, {
        schedules: [
          {
            id: "sub_sched_dead",
            object: "subscription_schedule",
            status: "canceled",
            metadata: { reservation_id: RES },
          },
          {
            id: "sub_sched_live",
            object: "subscription_schedule",
            status: "not_started",
            metadata: { reservation_id: RES },
          },
        ],
      });
      assertEquals((await deliver(t, checkoutEvent())).status, 200);
      assertEquals(stripePosts(t).filter((p) => p.url === `${API}/subscription_schedules`).length, 0);
      assertEquals(t.db.rpcCalls("svc_set_fp_schedule")[0]?.args["p_stripe_schedule"], "sub_sched_live");
    }
  },
);

Deno.test(
  "stripe-webhook: refund_required refunds the payment once, creates no schedule, answers 200",
  async () => {
    for (const reason of ["fp_sold_out", "already_founding_partner", "business_inactive", "city_not_open"]) {
      const { t } = setup();
      using _ = t;
      stubCheckout(t, {
        apply: {
          replayed: false,
          applied: false,
          refund_required: true,
          reason,
          business_id: BIZ,
          locations: 3,
          stripe_customer_id: "cus_1",
        },
      });
      const res = await deliver(t, checkoutEvent());
      assertEquals(res.status, 200, reason);
      const posts = stripePosts(t);
      assertEquals(posts.length, 1);
      assertEquals(posts[0]!.url, `${API}/refunds`);
      assertEquals(posts[0]!.headers.get("Idempotency-Key"), `stuco:fp-refund:${RES}`);
      assertEquals(stripeForm(posts[0]!).get("payment_intent"), "pi_1");
      assertEquals(stripeForm(posts[0]!).get("metadata[stuco_reason]"), reason);
      assertEquals(t.db.rpcCalls("svc_set_fp_schedule").length, 0);
      assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
    }
  },
);

Deno.test("stripe-webhook: unpaid, foreign or subscription-mode sessions are never applied", async () => {
  for (const session of [
    { payment_status: "unpaid" },
    { metadata: {} },
    { mode: "subscription" },
    { metadata: { reservation_id: "not-a-uuid" } },
  ]) {
    const { t } = setup();
    using _ = t;
    stubCheckout(t, { session });
    assertEquals((await deliver(t, checkoutEvent())).status, 200);
    assertEquals(t.db.rpcCalls("svc_apply_founding_partner").length, 0, JSON.stringify(session));
    assertEquals(stripePosts(t).length, 0);
  }
});

Deno.test(
  "stripe-webhook: a non-GBP session or an amount/session mismatch is recorded and retried (500)",
  async () => {
    {
      const { t } = setup();
      using _ = t;
      stubCheckout(t, { session: { currency: "eur" } });
      const res = await deliver(t, checkoutEvent());
      assertEquals([res.status, res.error?.code], [500, "internal_error"]);
      assertEquals(t.db.rpcCalls("svc_apply_founding_partner").length, 0);
      assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: "checkout_amount_mismatch" }]);
    }
    for (const code of ["checkout_amount_mismatch", "checkout_session_mismatch"]) {
      const { t } = setup();
      using _ = t;
      stubCheckout(t, {
        apply: () => {
          throw sqlError(code);
        },
      });
      const res = await deliver(t, checkoutEvent());
      assertEquals(res.status, 500);
      assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: code }]);
      assertEquals(stripePosts(t).length, 0, "no refund or schedule on a mismatch");
    }
  },
);

Deno.test("stripe-webhook: Stripe down while creating the schedule → scrubbed code stored, 503", async () => {
  const { t } = setup();
  using _ = t;
  t.net.on("POST", `${API}/subscription_schedules`, () =>
    jsonResponse(
      500,
      { error: { type: "api_error", message: "owner@example.test card 4242" } },
      { "Stripe-Should-Retry": "false" },
    ),
  );
  stubCheckout(t);
  const res = await deliver(t, checkoutEvent());
  assertEquals([res.status, res.error?.code], [503, "dependency_unavailable"]);
  assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: "stripe_api_error" }]);
  t.logs.assertNotContains("owner@example.test", "4242");
});

Deno.test("stripe-webhook: a failed finish still answers 500 so Stripe retries", async () => {
  const { t } = setup();
  using _ = t;
  stubCheckout(t, {
    apply: () => {
      throw sqlError("not_found");
    },
  });
  t.db.onRpc("svc_finish_stripe_event", () => {
    throw sqlError("internal_error");
  });
  assertEquals((await deliver(t, checkoutEvent())).status, 500);
});

// ---------- Subscriptions and invoices ----------

function subscriptionBody(overrides: Record<string, unknown> = {}) {
  return {
    id: "sub_1",
    object: "subscription",
    status: "active",
    customer: "cus_1",
    metadata: { business_id: BIZ },
    cancel_at_period_end: false,
    schedule: "sub_sched_1",
    discounts: [
      { id: "di_1", object: "discount", source: { coupon: { id: "fp_lifetime_30", percent_off: 30 } } },
    ],
    items: {
      object: "list",
      data: [
        {
          id: "si_1",
          price: { id: "price_pro_first" },
          quantity: 1,
          current_period_start: 1_820_000_000,
          current_period_end: 1_851_536_000,
        },
        {
          id: "si_2",
          price: { id: "price_pro_extra" },
          quantity: 2,
          current_period_start: 1_820_000_000,
          current_period_end: 1_851_536_000,
        },
        {
          id: "si_3",
          price: { id: "price_loyalty" },
          quantity: 1,
          current_period_start: 1_820_000_000,
          current_period_end: 1_851_536_000,
        },
      ],
    },
    ...overrides,
  };
}

Deno.test("stripe-webhook: customer.subscription.updated / deleted re-fetch and sync", async () => {
  for (const [type, status, expected] of [
    ["customer.subscription.updated", "active", "active"],
    ["customer.subscription.updated", "unpaid", "past_due"],
    ["customer.subscription.deleted", "canceled", "cancelled"],
  ] as const) {
    const { t } = setup();
    using _ = t;
    t.net.on("GET", `${API}/subscriptions/sub_1`, () => jsonResponse(200, subscriptionBody({ status })));
    t.db.onRpc("svc_sync_subscription", { ok: true });
    const res = await deliver(t, event(type, { id: "sub_1", object: "subscription", status: "active" }));
    assertEquals(res.status, 200);
    const fetch = t.net.callsTo(`${API}/subscriptions/sub_1`)[0]!;
    assert(decodeURIComponent(fetch.url).includes("expand[0]=discounts"));
    assertEquals(t.db.rpcCalls("svc_sync_subscription")[0]?.args, {
      p_business: BIZ,
      p_stripe_subscription: "sub_1",
      p_plan: "pro",
      p_status: expected,
      p_loyalty: true,
      p_extra_locations: 2,
      p_discount_pct: 30,
      p_period_start: new Date(1_820_000_000 * 1000).toISOString(),
      p_period_end: new Date(1_851_536_000 * 1000).toISOString(),
      p_cancel_at_period_end: false,
      p_schedule: "sub_sched_1",
    });
  }
});

Deno.test(
  "stripe-webhook: the business falls back to the Stripe customer id; unknown customers are a no-op",
  async () => {
    {
      const { t } = setup();
      using _ = t;
      t.db.setTable("businesses", [{ id: BIZ, stripe_customer_id: "cus_9" }]);
      t.net.on("GET", `${API}/subscriptions/sub_1`, () =>
        jsonResponse(200, subscriptionBody({ metadata: {}, customer: "cus_9", discounts: [] })),
      );
      t.db.onRpc("svc_sync_subscription", { ok: true });
      await deliver(t, event("customer.subscription.updated", { id: "sub_1" }));
      assertEquals(t.db.rpcCalls("svc_sync_subscription")[0]?.args["p_business"], BIZ);
      assertEquals(t.db.rpcCalls("svc_sync_subscription")[0]?.args["p_discount_pct"], 0);
    }
    {
      const { t } = setup();
      using _ = t;
      t.db.setTable("businesses", []);
      t.net.on("GET", `${API}/subscriptions/sub_1`, () =>
        jsonResponse(200, subscriptionBody({ metadata: {}, customer: "cus_unknown" })),
      );
      const res = await deliver(t, event("customer.subscription.updated", { id: "sub_1" }));
      assertEquals(res.status, 200);
      assertEquals(t.db.rpcCalls("svc_sync_subscription").length, 0);
      assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
    }
  },
);

function invoiceBody(overrides: Record<string, unknown> = {}) {
  return {
    id: "in_1",
    object: "invoice",
    status: "paid",
    customer: "cus_1",
    number: "STU-0001",
    amount_due: 16716,
    amount_paid: 16716,
    currency: "gbp",
    hosted_invoice_url: "https://invoice.stripe.com/i/1",
    invoice_pdf: "https://pay.stripe.com/invoice/1/pdf",
    period_start: 1_820_000_000,
    period_end: 1_851_536_000,
    created: 1_820_000_100,
    status_transitions: { paid_at: 1_820_000_200 },
    metadata: {},
    total_taxes: [{ amount: 2786, tax_behavior: "exclusive", tax_rate_details: null }],
    parent: {
      type: "subscription_details",
      subscription_details: { subscription: "sub_1", metadata: { business_id: BIZ } },
    },
    ...overrides,
  };
}

/** Invoice Payments for `in_1` (one PaymentIntent) and its charges, with `refunded` refunded. */
function stubInvoiceRefunds(t: TestHarness, refunded: number): void {
  t.net.on(
    "GET",
    (url) => url.href.startsWith(`${API}/invoice_payments`),
    () =>
      jsonResponse(200, {
        object: "list",
        url: "/v1/invoice_payments",
        has_more: false,
        data: [
          { id: "inpay_1", invoice: "in_1", payment: { type: "payment_intent", payment_intent: "pi_1" } },
        ],
      }),
  );
  t.net.on(
    "GET",
    (url) => url.href.startsWith(`${API}/charges?`),
    () =>
      jsonResponse(200, {
        object: "list",
        url: "/v1/charges",
        has_more: false,
        data: [{ id: "ch_1", object: "charge", payment_intent: "pi_1", amount_refunded: refunded }],
      }),
  );
}

Deno.test("stripe-webhook: invoice.paid syncs the subscription first, then upserts the invoice", async () => {
  const { t } = setup();
  using _ = t;
  stubInvoiceRefunds(t, 0);
  t.net.on("GET", `${API}/invoices/in_1`, () => jsonResponse(200, invoiceBody()));
  t.net.on("GET", `${API}/subscriptions/sub_1`, () => jsonResponse(200, subscriptionBody()));
  t.db.onRpc("svc_sync_subscription", { ok: true });
  t.db.onRpc("svc_upsert_invoice", { ok: true });
  assertEquals((await deliver(t, event("invoice.paid", { id: "in_1", object: "invoice" }))).status, 200);
  const names = t.db.rpcNames();
  assert(names.indexOf("svc_sync_subscription") < names.indexOf("svc_upsert_invoice"), names.join(","));
  assertEquals(t.db.rpcCalls("svc_upsert_invoice")[0]?.args, {
    p_stripe_invoice: "in_1",
    p_business: BIZ,
    p_stripe_subscription: "sub_1",
    p_kind: "subscription",
    p_status: "paid",
    p_number: "STU-0001",
    p_amount_due: 16716,
    p_amount_paid: 16716,
    p_tax: 2786,
    p_currency: "gbp",
    p_hosted_url: "https://invoice.stripe.com/i/1",
    p_pdf_url: "https://pay.stripe.com/invoice/1/pdf",
    p_period_start: new Date(1_820_000_000_000).toISOString(),
    p_period_end: new Date(1_851_536_000_000).toISOString(),
    p_issued_at: new Date(1_820_000_100_000).toISOString(),
    p_paid_at: new Date(1_820_000_200_000).toISOString(),
  });
  // Nothing refunded on the invoice's payments: no refund is recorded.
  assertEquals(t.db.rpcCalls("svc_record_refund").length, 0);
});

Deno.test(
  "stripe-webhook: invoice.paid records a refund that charge.refunded handled before the invoice existed",
  async () => {
    const { t } = setup();
    using _ = t;
    stubInvoiceRefunds(t, 9900);
    t.net.on("GET", `${API}/invoices/in_1`, () =>
      jsonResponse(200, invoiceBody({ parent: null, metadata: { business_id: BIZ }, amount_paid: 9900 })),
    );
    t.db.onRpc("svc_upsert_invoice", { ok: true });
    t.db.onRpc("svc_record_refund", { recorded: true, fully_refunded: true, replayed: false });
    assertEquals((await deliver(t, event("invoice.paid", { id: "in_1" }))).status, 200);
    const names = t.db.rpcNames();
    assert(names.indexOf("svc_upsert_invoice") < names.indexOf("svc_record_refund"), names.join(","));
    assertEquals(t.db.rpcCalls("svc_record_refund")[0]?.args, {
      p_stripe_invoice: "in_1",
      p_amount_refunded_minor: 9900,
    });
    const list = t.net.callsTo(`${API}/invoice_payments`)[0]!;
    assert(decodeURIComponent(list.url).includes("invoice=in_1"));
    assert(decodeURIComponent(t.net.callsTo(`${API}/charges?`)[0]!.url).includes("payment_intent=pi_1"));
  },
);

Deno.test(
  "stripe-webhook: one-off invoices (Year 1, location_change) are recorded without a subscription",
  async () => {
    const { t } = setup();
    using _ = t;
    stubInvoiceRefunds(t, 0);
    t.net.on("GET", `${API}/invoices/in_1`, () =>
      jsonResponse(
        200,
        invoiceBody({ parent: null, metadata: { business_id: BIZ, stuco_kind: "location_change" } }),
      ),
    );
    t.db.onRpc("svc_upsert_invoice", { ok: true });
    assertEquals((await deliver(t, event("invoice.paid", { id: "in_1" }))).status, 200);
    assertEquals(t.db.rpcCalls("svc_sync_subscription").length, 0);
    const args = t.db.rpcCalls("svc_upsert_invoice")[0]!.args;
    assertEquals([args["p_kind"], args["p_stripe_subscription"]], ["location_change", null]);
  },
);

Deno.test(
  "stripe-webhook: invoice.payment_failed marks the subscription past_due (unless now paid)",
  async () => {
    for (const [invoiceStatus, expected] of [
      ["open", "past_due"],
      ["paid", "active"],
    ] as const) {
      const { t } = setup();
      using _ = t;
      t.net.on("GET", `${API}/invoices/in_1`, () =>
        jsonResponse(200, invoiceBody({ status: invoiceStatus })),
      );
      t.net.on("GET", `${API}/subscriptions/sub_1`, () => jsonResponse(200, subscriptionBody()));
      t.db.onRpc("svc_sync_subscription", { ok: true });
      assertEquals((await deliver(t, event("invoice.payment_failed", { id: "in_1" }))).status, 200);
      assertEquals(t.db.rpcCalls("svc_sync_subscription")[0]?.args["p_status"], expected);
      assertEquals(t.db.rpcCalls("svc_upsert_invoice").length, 0);
    }
  },
);

// ---------- Schedules, refunds, disputes ----------

Deno.test(
  "stripe-webhook: subscription_schedule.* re-fetches the schedule and syncs its status",
  async () => {
    for (const type of [
      "subscription_schedule.updated",
      "subscription_schedule.released",
      "subscription_schedule.completed",
      "subscription_schedule.canceled",
    ]) {
      const { t } = setup();
      using _ = t;
      t.net.on("GET", `${API}/subscription_schedules/sub_sched_1`, () =>
        jsonResponse(200, {
          id: "sub_sched_1",
          object: "subscription_schedule",
          status: "canceled",
          customer: "cus_1",
          metadata: { business_id: BIZ },
        }),
      );
      t.db.onRpc("svc_sync_fp_schedule", { matched: false, changed: false, stripe_schedule_id: null });
      const res = await deliver(
        t,
        event(type, { id: "sub_sched_1", object: "subscription_schedule", status: "active" }),
      );
      assertEquals(res.status, 200, type);
      assertEquals(t.db.rpcCalls("svc_sync_fp_schedule")[0]?.args, {
        p_business: BIZ,
        p_stripe_schedule: "sub_sched_1",
        p_status: "canceled",
      });
    }
  },
);

Deno.test(
  "stripe-webhook: charge.refunded records the refund against the invoice; no invoice → 200",
  async () => {
    {
      const { t } = setup();
      using _ = t;
      t.net.on("GET", `${API}/charges/ch_1`, () =>
        jsonResponse(200, { id: "ch_1", object: "charge", payment_intent: "pi_1", amount_refunded: 9900 }),
      );
      t.net.on("GET", `${API}/invoice_payments`, () =>
        jsonResponse(200, {
          object: "list",
          url: "/v1/invoice_payments",
          has_more: false,
          data: [{ id: "inpay_1", invoice: "in_1" }],
        }),
      );
      t.db.onRpc("svc_record_refund", {
        recorded: true,
        invoice_id: SUB_ROW,
        fully_refunded: false,
        replayed: false,
      });
      assertEquals(
        (await deliver(t, event("charge.refunded", { id: "ch_1", object: "charge" }))).status,
        200,
      );
      const list = t.net.callsTo(`${API}/invoice_payments`)[0]!;
      assert(decodeURIComponent(list.url).includes("payment[payment_intent]=pi_1"));
      assertEquals(t.db.rpcCalls("svc_record_refund")[0]?.args, {
        p_stripe_invoice: "in_1",
        p_amount_refunded_minor: 9900,
      });
    }
    {
      const { t } = setup();
      using _ = t;
      t.net.on("GET", `${API}/charges/ch_1`, () =>
        jsonResponse(200, { id: "ch_1", object: "charge", payment_intent: "pi_1", amount_refunded: 9900 }),
      );
      t.net.on("GET", `${API}/invoice_payments`, () =>
        jsonResponse(200, { object: "list", url: "/v1/invoice_payments", has_more: false, data: [] }),
      );
      assertEquals((await deliver(t, event("charge.refunded", { id: "ch_1" }))).status, 200);
      assertEquals(t.db.rpcCalls("svc_record_refund").length, 0);
      assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
    }
    {
      const { t } = setup();
      using _ = t;
      t.net.on("GET", `${API}/charges/ch_1`, () =>
        jsonResponse(200, { id: "ch_1", object: "charge", payment_intent: "pi_1", amount_refunded: 9900 }),
      );
      t.net.on("GET", `${API}/invoice_payments`, () =>
        jsonResponse(200, {
          object: "list",
          url: "/v1/invoice_payments",
          has_more: false,
          data: [{ id: "inpay_1", invoice: "in_x" }],
        }),
      );
      t.db.onRpc("svc_record_refund", { recorded: false, reason: "no_invoice", replayed: false });
      assertEquals((await deliver(t, event("charge.refunded", { id: "ch_1" }))).status, 200);
    }
  },
);

Deno.test(
  "stripe-webhook: charge.dispute.created re-fetches the dispute and flags it in SQL (audit + admin queue)",
  async () => {
    const { t } = setup();
    using _ = t;
    t.db.setTable("businesses", [{ id: BIZ, stripe_customer_id: "cus_1" }]);
    t.db.onRpc("svc_flag_dispute", { flagged: true, replayed: false });
    t.net.on("GET", `${API}/disputes/dp_1`, () =>
      jsonResponse(200, {
        id: "dp_1",
        object: "dispute",
        amount: 9900,
        reason: "fraudulent",
        charge: { id: "ch_1", object: "charge", customer: "cus_1", metadata: { business_id: BIZ } },
      }),
    );
    const res = await deliver(t, event("charge.dispute.created", { id: "dp_1", object: "dispute" }));
    assertEquals([res.status, res.body], [200, { received: true }]);
    assertEquals(t.db.rpcCalls("svc_claim_stripe_event")[0]?.args["p_type"], "charge.dispute.created");
    const fetch = t.net.callsTo(`${API}/disputes/dp_1`)[0]!;
    assert(decodeURIComponent(fetch.url).includes("expand[0]=charge"));
    // fn_integ #11: one audit row and an admin:queue broadcast, in SQL.
    const flag = t.db.rpcCalls("svc_flag_dispute");
    assertEquals(
      flag.map((c) => [c.role, c.args]),
      [["service", { p_charge: "ch_1", p_business: BIZ, p_amount_minor: 9900, p_reason: "fraudulent" }]],
    );
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
    assertEquals(res.logLine?.["entity_id"], BIZ);
  },
);

Deno.test(
  "stripe-webhook: a dispute whose metadata business SQL does not know is still flagged",
  async () => {
    const { t } = setup();
    using _ = t;
    t.db.onRpc("svc_flag_dispute", (args: Record<string, unknown>) => {
      if (args["p_business"] !== null) throw sqlError("not_found");
      return { flagged: true, replayed: false };
    });
    t.net.on("GET", `${API}/disputes/dp_1`, () =>
      jsonResponse(200, {
        id: "dp_1",
        object: "dispute",
        amount: 500,
        reason: "general",
        charge: { id: "ch_9", object: "charge", customer: null, metadata: { business_id: BIZ } },
      }),
    );
    const res = await deliver(t, event("charge.dispute.created", { id: "dp_1", object: "dispute" }));
    assertEquals(res.status, 200);
    assertEquals(
      t.db.rpcCalls("svc_flag_dispute").map((c) => c.args["p_business"]),
      [BIZ, null],
    );
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
  },
);

Deno.test("stripe-webhook: customer.tax_id.* stores a STUCO customer's VAT number in SQL", async () => {
  for (const type of ["customer.tax_id.created", "customer.tax_id.updated"]) {
    const { t } = setup();
    using _ = t;
    t.db.onRpc("svc_set_business_vat", { matched: true, changed: true, business_id: BIZ });
    t.net.on("GET", `${API}/tax_ids/txi_1`, () =>
      jsonResponse(200, {
        id: "txi_1",
        object: "tax_id",
        type: "gb_vat",
        value: "GB123456789",
        customer: "cus_1",
        owner: { type: "customer", customer: "cus_1" },
      }),
    );
    const res = await deliver(t, event(type, { id: "txi_1", object: "tax_id", value: "GB123456789" }));
    assertEquals(res.status, 200, type);
    assertEquals(
      t.db.rpcCalls("svc_set_business_vat").map((c) => [c.role, c.args]),
      [["service", { p_stripe_customer: "cus_1", p_vat_number: "GB123456789" }]],
    );
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
    assertEquals(res.logLine?.["entity_id"], BIZ);
    t.logs.assertNotContains("GB123456789");
  }
  {
    // Not a STUCO business customer: SQL matches nothing, a plain processed event.
    const { t } = setup();
    using _ = t;
    t.db.onRpc("svc_set_business_vat", { matched: false, changed: false });
    t.net.on("GET", `${API}/tax_ids/txi_1`, () =>
      jsonResponse(200, {
        id: "txi_1",
        object: "tax_id",
        type: "eu_vat",
        value: "IE1234567T",
        customer: "cus_other",
        owner: null,
      }),
    );
    assertEquals((await deliver(t, event("customer.tax_id.created", { id: "txi_1" }))).status, 200);
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
  }
  {
    // Not a VAT number at all: ignored, nothing stored.
    const { t } = setup();
    using _ = t;
    t.net.on("GET", `${API}/tax_ids/txi_1`, () =>
      jsonResponse(200, {
        id: "txi_1",
        object: "tax_id",
        type: "us_ein",
        value: "12-3456789",
        customer: "cus_1",
      }),
    );
    assertEquals((await deliver(t, event("customer.tax_id.created", { id: "txi_1" }))).status, 200);
    assertEquals(t.db.rpcCalls("svc_set_business_vat").length, 0);
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
  }
});

Deno.test("stripe-webhook: a VAT number SQL refuses is flagged for finance, not retried", async () => {
  const { t } = setup();
  using _ = t;
  t.db.onRpc("svc_set_business_vat", () => {
    throw sqlError("validation_failed");
  });
  t.net.on("GET", `${API}/tax_ids/txi_1`, () =>
    jsonResponse(200, {
      id: "txi_1",
      object: "tax_id",
      type: "gb_vat",
      value: "nonsense!",
      customer: "cus_1",
    }),
  );
  const res = await deliver(t, event("customer.tax_id.updated", { id: "txi_1" }));
  assertEquals(res.status, 200);
  assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: "finance_vat_number_invalid" }]);
  t.logs.assertNotContains("nonsense!");
});

// ---------- billing-spec-06/07: the renewal schedule follows current state ----------

Deno.test(
  "stripe-webhook: a replayed checkout for a business closed since never creates a renewal",
  async () => {
    for (const stub of [
      { business: { deleted_at: "2027-10-01T09:30:00+00:00" } },
      { subscription: null }, // no live FP subscription any more
    ] satisfies CheckoutStub[]) {
      const { t } = setup();
      using _ = t;
      stubCheckout(t, {
        ...stub,
        apply: {
          replayed: true,
          applied: true,
          refund_required: false,
          business_id: BIZ,
          locations: 3,
          stripe_customer_id: "cus_1",
          stripe_schedule_id: null,
          year1_end_at: YEAR1_END,
        },
      });
      const res = await deliver(t, checkoutEvent());
      assertEquals(res.status, 200, JSON.stringify(stub));
      assertEquals(stripePosts(t).length, 0);
      assertEquals(t.net.callsTo("/subscription_schedules").length, 0);
      assertEquals(t.db.rpcCalls("svc_set_fp_schedule").length, 0);
      assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
    }
  },
);

Deno.test(
  "stripe-webhook: a replay SQL answers business_closed (fn_integ #12) creates no renewal",
  async () => {
    const { t } = setup();
    using _ = t;
    stubCheckout(t, {
      apply: {
        replayed: true,
        applied: false,
        refund_required: false,
        reason: "business_closed",
        business_id: BIZ,
        locations: 3,
        stripe_customer_id: "cus_1",
        stripe_schedule_id: null,
        year1_end_at: YEAR1_END,
      },
    });
    const res = await deliver(t, checkoutEvent());
    assertEquals(res.status, 200);
    assertEquals(stripePosts(t).length, 0);
    assertEquals(t.db.rpcCalls("svc_set_fp_schedule").length, 0);
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
  },
);

Deno.test(
  "stripe-webhook: a close racing the schedule record cancels the new schedule (never bills)",
  async () => {
    const { t } = setup();
    using _ = t;
    stubCheckout(t);
    t.db.onRpc("svc_set_fp_schedule", () => {
      throw sqlError("not_found");
    });
    t.net.on("POST", `${API}/subscription_schedules/sub_sched_new/cancel`, () =>
      jsonResponse(200, { id: "sub_sched_new", object: "subscription_schedule", status: "canceled" }),
    );
    const res = await deliver(t, checkoutEvent());
    assertEquals(res.status, 200);
    const cancel = stripePosts(t).find((p) => p.url === `${API}/subscription_schedules/sub_sched_new/cancel`);
    assert(cancel !== undefined);
    assertEquals(cancel.headers.get("Idempotency-Key"), "stuco:fp-schedule-cancel:sub_sched_new");
    assertEquals(finishArgs(t), [{ p_id: "evt_test_1", p_error: null }]);
  },
);

Deno.test(
  "stripe-webhook: the renewal is built from current Loyalty and extra locations, not the reservation",
  async () => {
    const { t } = setup();
    using _ = t;
    // Loyalty switched off and a branch added while the schedule was still missing.
    stubCheckout(t, { business: { loyalty_enabled: false }, subscription: { extra_locations: 3 } });
    assertEquals((await deliver(t, checkoutEvent())).status, 200);
    const create = stripePosts(t).find((p) => p.url === `${API}/subscription_schedules`)!;
    const form = stripeForm(create);
    assertEquals(form.get("phases[0][items][0][price]"), "price_pro_first");
    assertEquals(form.get("phases[0][items][1][price]"), "price_pro_extra");
    assertEquals(form.get("phases[0][items][1][quantity]"), "3");
    assertEquals(form.get("phases[0][items][2][price]"), null, "no Loyalty item");
    assertEquals(form.get("phases[0][discounts][0][coupon]"), "fp_lifetime_30");
  },
);

Deno.test(
  "stripe-webhook: a schedule already recorded on the live FP row is never created again",
  async () => {
    const { t } = setup();
    using _ = t;
    stubCheckout(t, { subscription: { stripe_schedule_id: "sub_sched_old" } });
    assertEquals((await deliver(t, checkoutEvent())).status, 200);
    assertEquals(t.net.callsTo("/subscription_schedules").length, 0);
    assertEquals(t.db.rpcCalls("svc_set_fp_schedule").length, 0);
  },
);

Deno.test("stripe-webhook: failureCode stores only short, safe codes", () => {
  assertEquals(
    failureCode(new ApiError("stripe_error", { cause: "StripeCardError:card_declined" })),
    "stripe_card_error_card_declined",
  );
  assertEquals(failureCode(new ApiError("checkout_amount_mismatch")), "checkout_amount_mismatch");
  assertEquals(failureCode(new Error("owner@example.test")), "unexpected_error");
});
