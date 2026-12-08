// Tests for `stripe-checkout` (API Part 3 §10.1). Stripe and the RPCs are stubbed.

import { assert, assertEquals } from "@std/assert";
import { resetBillingPriceCache } from "../_shared/billing-sync.ts";
import {
  createTestHarness,
  jsonResponse,
  type RecordedFetch,
  sqlError,
  stripeErrorResponse,
  stripeForm,
  type TestHarness,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const CITY = "c1c1c1c1-0000-4000-8000-000000000001";
const RES = "a0a0a0a0-1111-4222-8333-444444444444";
const API = "https://api.stripe.com/v1";
const CHECKOUT_URL = "https://checkout.stripe.com/c/pay/cs_test_1";

const PRICES = [
  ["price_fp_first", "fp_first_location_gbp_year", 9900, "one_time"],
  ["price_fp_extra", "fp_extra_location_gbp_year", 4900, "one_time"],
  ["price_pro_first", "pro_first_location_gbp_year", 12900, "recurring"],
  ["price_pro_extra", "pro_extra_location_gbp_year", 7900, "recurring"],
  ["price_loyalty", "loyalty_gbp_year", 7000, "recurring"],
] as const;

function setup(opts: { fpFirstAmount?: number; reservation?: Record<string, unknown> } = {}) {
  resetBillingPriceCache();
  const t = createTestHarness();
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  const expiresAt = new Date(Date.now() + 29 * 60_000).toISOString();
  t.db.onRpc("svc_reserve_fp_place", {
    reservation_id: RES,
    locations: 3,
    city_id: CITY,
    stripe_customer_id: null,
    expires_at: expiresAt,
    year1_start_at: "2027-09-20T00:00:00+00:00",
    year1_end_at: "2028-09-20T00:00:00+00:00",
    replayed: false,
    ...opts.reservation,
  });
  t.db.onRpc("svc_attach_checkout", null);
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
          unit_amount: key === "fp_first_location_gbp_year" ? (opts.fpFirstAmount ?? amount) : amount,
          currency: "gbp",
          type,
          active: true,
        })),
      }),
  );
  t.net.on("POST", `${API}/customers`, () => jsonResponse(200, { id: "cus_new", object: "customer" }));
  t.net.on("POST", `${API}/checkout/sessions`, () =>
    jsonResponse(200, { id: "cs_test_1", object: "checkout.session", url: CHECKOUT_URL }),
  );
  return { t, owner, expiresAt };
}

function sessionCall(t: TestHarness): RecordedFetch {
  const call = t.net.calls.find((c) => c.method === "POST" && c.url === `${API}/checkout/sessions`);
  assert(call !== undefined, "no checkout session created");
  return call;
}

Deno.test("stripe-checkout: creates a payment-mode session for the reservation", async () => {
  const { t, owner, expiresAt } = setup();
  using _ = t;
  const res = await t.invoke(options, handler, {
    body: { business_id: BIZ },
    user: owner,
    client: "web/2026.12.1",
  });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    checkout_url: CHECKOUT_URL,
    reservation_expires_at: expiresAt,
    amount_due: { amount_minor: 9900 + 4900 * 2, currency: "GBP" },
    locations: 3,
    year1_start_at: "2027-09-20T00:00:00.000Z",
    year1_end_at: "2028-09-20T00:00:00.000Z",
  });

  // SQL decides, with the verified caller as actor, through the service client.
  const reserve = t.db.rpcCalls("svc_reserve_fp_place")[0]!;
  assertEquals(reserve.args, { p_actor: owner.id, p_business: BIZ });
  assertEquals(reserve.role, "service");

  // Customer created with a deterministic key, then the session.
  const customer = t.net.calls.find((c) => c.url === `${API}/customers`)!;
  assertEquals(customer.headers.get("Idempotency-Key"), `stuco:customer:${BIZ}`);
  const call = sessionCall(t);
  assertEquals(call.headers.get("Idempotency-Key"), `stuco:fp-checkout:${RES}`);
  const form = stripeForm(call);
  assertEquals(form.get("mode"), "payment");
  assertEquals(form.get("customer"), "cus_new");
  assertEquals(form.get("payment_intent_data[setup_future_usage]"), "off_session");
  assertEquals(form.get("line_items[0][price]"), "price_fp_first");
  assertEquals(form.get("line_items[0][quantity]"), "1");
  assertEquals(form.get("line_items[1][price]"), "price_fp_extra");
  assertEquals(form.get("line_items[1][quantity]"), "2");
  assertEquals(form.get("automatic_tax[enabled]"), "true");
  assertEquals(form.get("tax_id_collection[enabled]"), "true");
  assertEquals(form.get("invoice_creation[enabled]"), "true");
  assertEquals(form.get("metadata[reservation_id]"), RES);
  assertEquals(form.get("metadata[business_id]"), BIZ);
  assertEquals(form.get("metadata[city_id]"), CITY);
  assertEquals(form.get("metadata[env]"), "staging");
  assertEquals(form.get("metadata[stuco_plan]"), "founding_partner");
  assertEquals(form.get("metadata[published_launch_at]"), "2027-09-20T00:00:00.000Z");
  assertEquals(form.get("success_url"), "https://staging.stuco.app/business/billing?fp=success");
  assertEquals(form.get("cancel_url"), "https://staging.stuco.app/business/billing?fp=cancelled");
  const expires = Number(form.get("expires_at"));
  assertEquals(expires, Math.floor(new Date(expiresAt).getTime() / 1000) + 31 * 60);
  assert(expires - Date.now() / 1000 >= 30 * 60, "Stripe needs at least 30 minutes");

  assertEquals(t.db.rpcCalls("svc_attach_checkout")[0]?.args, {
    p_reservation: RES,
    p_session: "cs_test_1",
    p_customer: "cus_new",
  });
  t.logs.assertNotContains(owner.jwt, CHECKOUT_URL);
});

Deno.test("stripe-checkout: reuses the saved customer and sends one line for a single location", async () => {
  const { t, owner } = setup({ reservation: { stripe_customer_id: "cus_saved", locations: 1 } });
  using _ = t;
  const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
  assertEquals(res.status, 200);
  assertEquals(t.net.callsTo(`${API}/customers`).length, 0);
  const form = stripeForm(sessionCall(t));
  assertEquals(form.get("customer"), "cus_saved");
  assertEquals(form.get("line_items[1][price]"), null);
  assertEquals((res.data as { amount_due: { amount_minor: number } }).amount_due.amount_minor, 9900);
});

Deno.test("stripe-checkout: a replay returns the same checkout_url without a second session", async () => {
  const { t, owner } = setup();
  using _ = t;
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: { business_id: BIZ },
    user: owner,
    idempotencyKey: key,
  });
  const second = await t.invoke(options, handler, {
    body: { business_id: BIZ },
    user: owner,
    idempotencyKey: key,
  });
  assertEquals(second.status, 200);
  assertEquals(second.meta?.replayed, true);
  assertEquals(second.data, first.data);
  assertEquals(t.db.rpcCalls("svc_reserve_fp_place").length, 1);
  assertEquals(t.net.callsTo("/checkout/sessions").length, 1);

  // Same key, different body → conflict.
  const other = await t.invoke(options, handler, {
    body: { business_id: BIZ, success_path: "/business/home" },
    user: owner,
    idempotencyKey: key,
  });
  assertEquals(other.error?.code, "idempotency_conflict");
});

Deno.test("stripe-checkout: auth, idempotency key and validation come first", async () => {
  const { t, owner } = setup();
  using _ = t;
  assertEquals(
    (await t.invoke(options, handler, { body: { business_id: BIZ } })).error?.code,
    "unauthenticated",
  );
  assertEquals(
    (await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner, idempotencyKey: null }))
      .error?.code,
    "idempotency_key_required",
  );
  for (const body of [
    { business_id: "nope" },
    { business_id: BIZ, success_path: "https://evil.example/business/x" },
    { business_id: BIZ, success_path: "/business/../admin" },
    { business_id: BIZ, cancel_path: "//evil.example/business/" },
    { business_id: BIZ, cancel_path: "/business/\\evil" },
  ]) {
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals(res.status, 422, JSON.stringify(body));
    assertEquals(res.error?.code, "validation_failed");
  }
  assertEquals(t.db.rpcCalls("svc_reserve_fp_place").length, 0);
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
});

Deno.test(
  "stripe-checkout: every documented SQL refusal is passed through, before any Stripe call",
  async () => {
    const cases: [string, number, string][] = [
      ["already_founding_partner", 409, "fp_already"],
      ["fp_sold_out", 422, "fp_sold_out"],
      ["city_not_open", 422, "city_not_open"],
      ["city_required", 422, "city_required"],
      ["business_inactive", 403, "business_inactive"],
      ["not_found", 404, "not_found"],
      ["not_allowed", 403, "not_allowed"],
    ];
    for (const [sql, status, code] of cases) {
      const { t, owner } = setup();
      using _ = t;
      t.db.onRpc("svc_reserve_fp_place", () => {
        throw sqlError(sql);
      });
      const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
      assertEquals([res.status, res.error?.code], [status, code], sql);
      assertEquals(t.net.callsTo("api.stripe.com").length, 0);
      assertEquals(t.db.rateLimitHits.size, 0, "a refused caller never spends the business's allowance");
    }
  },
);

Deno.test("stripe-checkout: 10 per hour per business, counted only for the owner", async () => {
  const { t, owner } = setup();
  using _ = t;
  for (let i = 0; i < 10; i++) {
    assertEquals((await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner })).status, 200);
  }
  const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(Number(res.headers.get("Retry-After")) > 0);
  assertEquals([...t.db.rateLimitHits.keys()], [`stripe-checkout:business:${BIZ}`]);
});

Deno.test(
  "stripe-checkout: Stripe failures map to stripe_error / dependency_unavailable / conflict",
  async () => {
    {
      resetBillingPriceCache();
      using t = createTestHarness();
      const owner = t.db.addUser();
      t.db.onRpc("svc_reserve_fp_place", {
        reservation_id: RES,
        locations: 1,
        city_id: CITY,
        stripe_customer_id: "cus_saved",
        expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
        year1_start_at: "2027-09-20T00:00:00Z",
        year1_end_at: "2028-09-20T00:00:00Z",
        replayed: true,
      });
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
      let mode = "card";
      t.net.on("POST", `${API}/checkout/sessions`, () => {
        if (mode === "card") return stripeErrorResponse(400, "invalid_request_error", "parameter_invalid");
        if (mode === "down") {
          return jsonResponse(
            500,
            { error: { type: "api_error", message: "test" } },
            { "Stripe-Should-Retry": "false" },
          );
        }
        return stripeErrorResponse(400, "idempotency_error");
      });
      const run = () => t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
      let res = await run();
      assertEquals([res.status, res.error?.code], [502, "stripe_error"]);
      mode = "down";
      res = await run();
      assertEquals([res.status, res.error?.code], [503, "dependency_unavailable"]);
      mode = "idem";
      res = await run();
      assertEquals([res.status, res.error?.code], [409, "conflict"]);
      assertEquals(t.db.rpcCalls("svc_attach_checkout").length, 0);
      // Stripe's message never reaches the client.
      assert(res.error?.message !== "test");
    }
  },
);

Deno.test(
  "stripe-checkout: a Stripe price that drifted from settings is refused before any write",
  async () => {
    const { t, owner } = setup({ fpFirstAmount: 9800 });
    using _ = t;
    const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
    assertEquals([res.status, res.error?.code], [500, "internal_error"]);
    assertEquals(t.net.calls.filter((c) => c.method === "POST" && c.url.startsWith(API)).length, 0);
  },
);

Deno.test("stripe-checkout: server price follows public.settings", async () => {
  const { t, owner } = setup({ fpFirstAmount: 10900 });
  using _ = t;
  t.db.setTable("settings", [{ key: "plan.fp_first_location_minor", value: 10900 }]);
  const res = await t.invoke(options, handler, { body: { business_id: BIZ }, user: owner });
  assertEquals(
    (res.data as { amount_due: { amount_minor: number } }).amount_due.amount_minor,
    10900 + 4900 * 2,
  );
});
