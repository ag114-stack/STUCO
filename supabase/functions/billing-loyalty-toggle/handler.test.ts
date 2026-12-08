// Tests for `billing-loyalty-toggle` (API Part 3 §10.4; decision B: FP Year 1 only).

import { assertEquals } from "@std/assert";
import { resetBillingPriceCache } from "../_shared/billing-sync.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  stripeForm,
  type TestHarness,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const SCHED = "sub_sched_1";
const API = "https://api.stripe.com/v1";
const YEAR1_END = "2028-09-20T00:00:00+00:00";

const PRICES = [
  ["price_fp_first", "fp_first_location_gbp_year", 9900, "one_time"],
  ["price_fp_extra", "fp_extra_location_gbp_year", 4900, "one_time"],
  ["price_pro_first", "pro_first_location_gbp_year", 12900, "recurring"],
  ["price_pro_extra", "pro_extra_location_gbp_year", 7900, "recurring"],
  ["price_loyalty", "loyalty_gbp_year", 7000, "recurring"],
] as const;

function fpRow(overrides: Record<string, unknown> = {}) {
  return {
    business_id: BIZ,
    status: "active",
    plan: "founding_partner",
    stripe_subscription_id: null,
    stripe_schedule_id: SCHED,
    extra_locations: 0,
    discount_pct: 30,
    year1_end_at: YEAR1_END,
    ...overrides,
  };
}

function setup(
  rows: Record<string, unknown>[] = [fpRow()],
  scheduleItems: [string, number][] = [
    ["price_pro_first", 1],
    ["price_loyalty", 1],
  ],
) {
  resetBillingPriceCache();
  const t = createTestHarness();
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  t.db.setTable("subscriptions", rows);
  t.db.onRpc("svc_set_loyalty_state", (args: Record<string, unknown>) => ({
    loyalty_enabled: args["p_enabled"],
    changed: true,
    cards_affected: 12,
    replayed: false,
  }));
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
  const now = Math.floor(Date.now() / 1000);
  t.net.on("GET", `${API}/subscription_schedules/${SCHED}`, () =>
    jsonResponse(200, {
      id: SCHED,
      object: "subscription_schedule",
      status: "not_started",
      phases: [
        {
          start_date: now + 86_400 * 200,
          end_date: now + 86_400 * 565,
          items: scheduleItems.map(([price, quantity]) => ({ price, quantity })),
          discounts: [{ coupon: "fp_lifetime_30", discount: null, promotion_code: null }],
          metadata: {},
        },
      ],
    }),
  );
  t.net.on("POST", `${API}/subscription_schedules/${SCHED}`, () =>
    jsonResponse(200, { id: SCHED, object: "subscription_schedule" }),
  );
  return { t, owner };
}

function scheduleWrites(t: TestHarness) {
  return t.net.calls.filter((c) => c.method === "POST" && c.url === `${API}/subscription_schedules/${SCHED}`);
}

Deno.test(
  "billing-loyalty-toggle: FP Year 1 off freezes cards in SQL and drops the renewal's Loyalty item",
  async () => {
    const { t, owner } = setup();
    using _ = t;
    const key = crypto.randomUUID();
    const res = await t.invoke(options, handler, {
      body: { business_id: BIZ, enabled: false },
      user: owner,
      idempotencyKey: key,
      client: "business-ios/1.0.0",
    });
    assertEquals(res.status, 200);
    assertEquals(res.data, {
      loyalty_enabled: false,
      cards_affected: 12,
      price_change: {
        from: { amount_minor: 13930, currency: "GBP" },
        to: { amount_minor: 9030, currency: "GBP" },
        effective_from: "2028-09-20T00:00:00.000Z",
      },
    });
    const call = t.db.rpcCalls("svc_set_loyalty_state")[0]!;
    // The replay marker is a hash of this request's Idempotency-Key, never the key itself.
    assertEquals(call.args, {
      p_business: BIZ,
      p_enabled: false,
      p_actor: owner.id,
      p_request: (await sha256Hex(key)).slice(0, 40),
    });
    assertEquals(call.role, "service");
    // The subscription was read with the caller's own client (RLS decides visibility).
    const read = t.db.calls.find((c) => c.kind === "select" && c.name === "subscriptions")!;
    assertEquals(read.role, "user");
    assertEquals(read.userId, owner.id);

    const writes = scheduleWrites(t);
    assertEquals(writes.length, 1);
    const hash = (await sha256Hex(key)).slice(0, 40);
    assertEquals(writes[0]!.headers.get("Idempotency-Key"), `stuco:loyalty-schedule:${SCHED}:${hash}`);
    const form = stripeForm(writes[0]!);
    assertEquals(form.get("phases[0][items][0][price]"), "price_pro_first");
    assertEquals(form.get("phases[0][items][1][price]"), null);
    assertEquals(form.get("proration_behavior"), "none");
  },
);

Deno.test("billing-loyalty-toggle: switching on adds the Loyalty item back", async () => {
  const { t, owner } = setup(
    [fpRow({ extra_locations: 1 })],
    [
      ["price_pro_first", 1],
      ["price_pro_extra", 1],
    ],
  );
  using _ = t;
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, enabled: true }, user: owner });
  assertEquals(res.status, 200);
  const form = stripeForm(scheduleWrites(t)[0]!);
  assertEquals(form.get("phases[0][items][1][price]"), "price_pro_extra");
  assertEquals(form.get("phases[0][items][2][price]"), "price_loyalty");
  const change = (
    res.data as { price_change: { from: { amount_minor: number }; to: { amount_minor: number } } }
  ).price_change;
  assertEquals([change.from.amount_minor, change.to.amount_minor], [14560, 19460]);
});

Deno.test("billing-loyalty-toggle: no change → no Stripe write and no price change", async () => {
  const { t, owner } = setup();
  using _ = t;
  t.db.onRpc("svc_set_loyalty_state", {
    loyalty_enabled: true,
    changed: false,
    cards_affected: 0,
    replayed: false,
  });
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, enabled: true }, user: owner });
  assertEquals(res.data, { loyalty_enabled: true, cards_affected: 0, price_change: null });
  assertEquals(scheduleWrites(t).length, 0);
});

Deno.test("billing-loyalty-toggle: a retry after a Stripe failure completes the schedule edit", async () => {
  const { t, owner } = setup();
  using _ = t;
  let down = true;
  const failedKeys: (string | null)[] = [];
  // Wrap the fetch stub so the first schedule write fails (the stub's own route answers later).
  const key = crypto.randomUUID();
  const original = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (down && req.method === "POST" && req.url === `${API}/subscription_schedules/${SCHED}`) {
      failedKeys.push(req.headers.get("Idempotency-Key"));
      return Promise.resolve(
        jsonResponse(
          503,
          { error: { type: "api_error", message: "test" } },
          { "Stripe-Should-Retry": "false" },
        ),
      );
    }
    return original(req);
  };
  try {
    const first = await t.invoke(options, handler, {
      body: { business_id: BIZ, enabled: false },
      user: owner,
      idempotencyKey: key,
    });
    assertEquals([first.status, first.error?.code], [503, "dependency_unavailable"]);
    down = false;
    // SQL already switched it off: the retry is SQL's replay (changed:false, the original
    // cards_affected, fn_integ #13) but still rebuilds Stripe.
    t.db.onRpc("svc_set_loyalty_state", {
      loyalty_enabled: false,
      changed: false,
      cards_affected: 12,
      replayed: true,
    });
    const second = await t.invoke(options, handler, {
      body: { business_id: BIZ, enabled: false },
      user: owner,
      idempotencyKey: key,
    });
    assertEquals(second.status, 200);
    assertEquals(second.meta?.replayed, undefined);
    // The stored response still reports this request's renewal price change (judged from what
    // Stripe held), not SQL's `changed: false`, and the original toggle's cards_affected.
    assertEquals(second.data, {
      loyalty_enabled: false,
      cards_affected: 12,
      price_change: {
        from: { amount_minor: 13930, currency: "GBP" },
        to: { amount_minor: 9030, currency: "GBP" },
        effective_from: "2028-09-20T00:00:00.000Z",
      },
    });
    const replay = await t.invoke(options, handler, {
      body: { business_id: BIZ, enabled: false },
      user: owner,
      idempotencyKey: key,
    });
    assertEquals([replay.meta?.replayed, replay.data], [true, second.data]);
    const writes = scheduleWrites(t);
    assertEquals(writes.length, 1);
    assertEquals(failedKeys.length, 1);
    assertEquals(writes[0]!.headers.get("Idempotency-Key"), failedKeys[0]);
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test(
  "billing-loyalty-toggle: the Pro branch is not built (decision B) → feature_disabled before SQL",
  async () => {
    for (const row of [
      fpRow({ plan: "pro", stripe_schedule_id: null }),
      fpRow({ stripe_subscription_id: "sub_1" }),
    ]) {
      const { t, owner } = setup([row]);
      using _ = t;
      const res = await t.invoke(options, handler, {
        body: { business_id: BIZ, enabled: true },
        user: owner,
      });
      assertEquals([res.status, res.error?.code], [403, "feature_disabled"]);
      assertEquals(t.db.rpcCalls("svc_set_loyalty_state").length, 0);
      assertEquals(t.net.callsTo("api.stripe.com").length, 0);
    }
  },
);

Deno.test(
  "billing-loyalty-toggle: SQL refusals pass through (not owner, Free plan, missing business)",
  async () => {
    for (const [sql, status] of [
      ["not_allowed", 403],
      ["plan_required", 422],
      ["not_found", 404],
    ] as const) {
      const { t, owner } = setup([]);
      using _ = t;
      t.db.onRpc("svc_set_loyalty_state", () => {
        throw sqlError(sql);
      });
      const res = await t.invoke(options, handler, {
        body: { business_id: BIZ, enabled: true },
        user: owner,
      });
      assertEquals([res.status, res.error?.code], [status, sql]);
      assertEquals(t.net.callsTo("api.stripe.com").length, 0);
    }
  },
);

Deno.test("billing-loyalty-toggle: Free plan switching off is a no-op with no Stripe call", async () => {
  const { t, owner } = setup([]);
  using _ = t;
  t.db.onRpc("svc_set_loyalty_state", {
    loyalty_enabled: false,
    changed: false,
    cards_affected: 0,
    replayed: false,
  });
  const res = await t.invoke(options, handler, { body: { business_id: BIZ, enabled: false }, user: owner });
  assertEquals(res.data, { loyalty_enabled: false, cards_affected: 0, price_change: null });
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
});

Deno.test("billing-loyalty-toggle: auth, idempotency key, validation and replay", async () => {
  const { t, owner } = setup();
  using _ = t;
  assertEquals((await t.invoke(options, handler, { body: { business_id: BIZ, enabled: true } })).status, 401);
  assertEquals(
    (
      await t.invoke(options, handler, {
        body: { business_id: BIZ, enabled: true },
        user: owner,
        idempotencyKey: null,
      })
    ).error?.code,
    "idempotency_key_required",
  );
  for (const body of [
    { business_id: BIZ },
    { business_id: BIZ, enabled: "yes" },
    { business_id: "x", enabled: true },
  ]) {
    assertEquals((await t.invoke(options, handler, { body, user: owner })).error?.code, "validation_failed");
  }
  assertEquals(t.db.rpcCalls("svc_set_loyalty_state").length, 0);

  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: { business_id: BIZ, enabled: false },
    user: owner,
    idempotencyKey: key,
  });
  const again = await t.invoke(options, handler, {
    body: { business_id: BIZ, enabled: false },
    user: owner,
    idempotencyKey: key,
  });
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_set_loyalty_state").length, 1);
});
