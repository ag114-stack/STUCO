// Tests for `partner-payout-details` (API Part 3 §12.3; integration design §9.1.5).

import { assert, assertEquals } from "@std/assert";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const PARTNER = "eeeeeeee-5555-4555-8555-555555555555";
const ACCOUNT = "12345678";
const SORT = "12-34-56";
const NAME = "Bath Ski Society";
const PAYPAL = "treasurer@example.com";
const UPDATED = "2026-12-08T10:00:00.123456+00:00";

const bank = {
  partner_id: PARTNER,
  method: "bank",
  details: { account_name: NAME, sort_code: SORT, account_number: ACCOUNT },
};

function lead(t: TestHarness) {
  t.db.onRpc("svc_set_partner_payout_details", (args) => ({
    partner_id: args["p_partner"],
    method: args["p_method"],
    last4: "5678",
    updated_at: UPDATED,
  }));
  return t.db.addUser({ claim: { roles: ["student"], partner_ids: [PARTNER] } });
}

Deno.test("partner-payout-details: bank happy path → last4 only, via the service client", async () => {
  using t = createTestHarness();
  const user = lead(t);
  const res = await t.invoke(options, handler, { body: bank, user, client: "web/2026.12.1" });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    partner_id: PARTNER,
    method: "bank",
    last4: "5678",
    updated_at: "2026-12-08T10:00:00.123456Z",
  });
  const call = t.db.rpcCalls("svc_set_partner_payout_details")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, {
    p_user: user.id,
    p_partner: PARTNER,
    p_method: "bank",
    p_details: { account_name: NAME, sort_code: SORT, account_number: ACCOUNT },
  });
  assert(!JSON.stringify(res.body).includes(ACCOUNT));
  assertEquals(res.logLine?.["entity_id"], PARTNER);
  t.logs.assertNotContains(ACCOUNT, SORT, NAME);
});

Deno.test("partner-payout-details: replay → stored body (last4 only), no second RPC", async () => {
  using t = createTestHarness();
  const user = lead(t);
  const key = "payout-key-0123456789abcdef";
  const first = await t.invoke(options, handler, { body: bank, user, idempotencyKey: key });
  assertEquals(first.status, 200);
  const again = await t.invoke(options, handler, { body: bank, user, idempotencyKey: key });
  assertEquals(again.status, 200);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_set_partner_payout_details").length, 1);
  // The 48-hour store never holds the details.
  const stored = JSON.stringify([...t.db.idempotency.values()]);
  assert(!stored.includes(ACCOUNT) && !stored.includes(NAME) && !stored.includes("12-34"));
});

Deno.test("partner-payout-details: PayPal and Students' Union methods pass through", async () => {
  using t = createTestHarness();
  const user = lead(t);
  const paypal = await t.invoke(options, handler, {
    body: { partner_id: PARTNER, method: "paypal", details: { paypal_email: PAYPAL } },
    user,
  });
  assertEquals(paypal.status, 200);
  assertEquals((paypal.data as Record<string, unknown>)["method"], "paypal");
  const su = await t.invoke(options, handler, {
    body: {
      partner_id: PARTNER,
      method: "students_union",
      details: { union_name: "Bath SU", su_reference: "SKI-0042" },
    },
    user,
  });
  assertEquals(su.status, 200);
  t.logs.assertNotContains(PAYPAL, "SKI-0042");
});

Deno.test("partner-payout-details: 401 without a session; anonymous 403; no RPC", async () => {
  using t = createTestHarness();
  lead(t);
  const none = await t.invoke(options, handler, { body: bank });
  assertEquals(none.status, 401);
  const anon = t.db.addUser({ isAnonymous: true });
  const res = await t.invoke(options, handler, { body: bank, user: anon });
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "forbidden");
  assertEquals(t.db.rpcCalls("svc_set_partner_payout_details").length, 0);
});

Deno.test(
  "partner-payout-details: 422 before the RPC for unknown keys, wrong method shapes and bad emails",
  async () => {
    using t = createTestHarness();
    const user = lead(t);
    for (const body of [
      {},
      { ...bank, details: { ...bank.details, iban: "GB00" } },
      { ...bank, method: "paypal" },
      { partner_id: PARTNER, method: "paypal", details: { paypal_email: "not-an-email" } },
      { partner_id: PARTNER, method: "cash", details: {} },
      { ...bank, partner_id: "nope" },
    ]) {
      const res = await t.invoke(options, handler, { body, user });
      assertEquals(res.status, 422, JSON.stringify(body));
      assertEquals(res.error?.code, "validation_failed");
    }
    assertEquals(t.db.rpcCalls("svc_set_partner_payout_details").length, 0);
    const big = await t.invoke(options, handler, { body: { ...bank, pad: "x".repeat(70 * 1024) }, user });
    assertEquals(big.status, 413);
    t.logs.assertNotContains(ACCOUNT, "not-an-email");
  },
);

Deno.test(
  "partner-payout-details: SQL errors are mapped (not_found, not_allowed, invalid_method, field errors)",
  async () => {
    for (const [code, status, details] of [
      ["not_found", 404, undefined],
      ["not_allowed", 403, undefined],
      ["invalid_method", 422, undefined],
      ["validation_failed", 422, { fields: { "details.sort_code": "Enter a 6-digit sort code." } }],
    ] as const) {
      using t = createTestHarness();
      const user = lead(t);
      t.db.onRpc("svc_set_partner_payout_details", () => {
        throw sqlError(code, details);
      });
      const res = await t.invoke(options, handler, { body: bank, user });
      assertEquals(res.status, status, code);
      assertEquals(res.error?.code, code);
      if (details !== undefined) assertEquals(res.error?.details, details);
    }
  },
);

Deno.test("partner-payout-details: a stored refusal is replayed without a second RPC", async () => {
  using t = createTestHarness();
  const user = lead(t);
  t.db.onRpc("svc_set_partner_payout_details", () => {
    throw sqlError("not_allowed");
  });
  const key = "payout-refused-0123456789";
  await t.invoke(options, handler, { body: bank, user, idempotencyKey: key });
  const again = await t.invoke(options, handler, { body: bank, user, idempotencyKey: key });
  assertEquals(again.status, 403);
  assertEquals(again.meta?.replayed, true);
  assertEquals(t.db.rpcCalls("svc_set_partner_payout_details").length, 1);
});

Deno.test(
  "partner-payout-details: an RPC result carrying anything but the summary shape is a 500",
  async () => {
    using t = createTestHarness();
    const user = lead(t);
    t.db.onRpc("svc_set_partner_payout_details", null);
    const res = await t.invoke(options, handler, { body: bank, user });
    assertEquals(res.status, 500);
    assertEquals(res.error?.code, "internal_error");
  },
);
