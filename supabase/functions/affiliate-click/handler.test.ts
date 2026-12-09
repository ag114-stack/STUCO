// Tests for `affiliate-click` (API Part 2 §7.4; integration design §9.1.3).

import { assert, assertEquals } from "@std/assert";
import {
  createTestHarness,
  sqlError,
  type TestHarness,
  type TestRequestOptions,
  type TestUser,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const AFFILIATE = "aaaaaaaa-1111-4111-8111-111111111111";
const OFFER = "bbbbbbbb-2222-4222-8222-222222222222";
const REDEMPTION = "cccccccc-3333-4333-8333-333333333333";
const DEVICE = "dddddddd-4444-4444-8444-444444444444";
const INSTALLATION = "inst-0123456789abcdef";
const CLICK = "stc_abcdefghijklmnopqrst";
const URL_AFF = `https://network.example/track?clickref=${CLICK}`;
const URL_OFFER = "https://shop.example/student-deal";
const DISCOUNT = "BATHSTU10";

function setup(t: TestHarness, options: { revoked?: boolean } = {}): TestUser {
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.setTable("student_devices", [
    {
      id: DEVICE,
      user_id: student.id,
      installation_id: INSTALLATION,
      revoked_at: options.revoked === true ? new Date().toISOString() : null,
    },
  ]);
  t.db.onRpc("svc_affiliate_click", { click_id: CLICK, url: URL_AFF, code: DISCOUNT });
  t.db.onRpc("svc_online_offer_click", {
    redemption_id: REDEMPTION,
    replayed: false,
    method: "online_click",
    left_shared: 9,
    left_branch: null,
    url: URL_OFFER,
    _broadcasts: [
      {
        topic: `stock:offer:${OFFER}`,
        event: "stock",
        private: true,
        payload: { branch_id: null, left_shared: 9, left_branch: null },
      },
    ],
  });
  return student;
}

function click(
  user: TestUser | undefined,
  body: unknown,
  extra: Partial<TestRequestOptions> = {},
): TestRequestOptions {
  return {
    body,
    ...(user === undefined ? {} : { user }),
    headers: { "X-Stuco-Installation": INSTALLATION },
    ...extra,
  };
}

const affiliateBody = { source: "affiliate", affiliate_offer_id: AFFILIATE, platform: "ios" };
const offerBody = { source: "offer", offer_id: OFFER, platform: "android" };

// ---------- Happy paths ----------

Deno.test("affiliate-click: affiliate source → click id, URL and code via the service client", async () => {
  using t = createTestHarness();
  const student = setup(t);
  const res = await t.invoke(options, handler, click(student, affiliateBody));
  assertEquals(res.status, 200);
  assertEquals(res.data, { url: URL_AFF, click_id: CLICK, code: DISCOUNT, redemption_id: null });
  const call = t.db.rpcCalls("svc_affiliate_click")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_user: student.id, p_offer: AFFILIATE, p_platform: "ios" });
  assertEquals(t.db.broadcasts.length, 0);
  assertEquals(res.logLine?.["entity_id"], AFFILIATE);
  t.logs.assertNotContains(CLICK, URL_AFF, DISCOUNT, INSTALLATION);
});

Deno.test(
  "affiliate-click: offer source passes the key as p_idem, strips _broadcasts and sends one stock broadcast",
  async () => {
    using t = createTestHarness();
    const student = setup(t);
    const key = "affiliate-key-0123456789"; // gitleaks:allow (idempotency key fixture, not a secret)
    const res = await t.invoke(options, handler, click(student, offerBody, { idempotencyKey: key }));
    assertEquals(res.status, 200);
    assertEquals(res.data, { url: URL_OFFER, click_id: null, code: null, redemption_id: REDEMPTION });
    assert(!JSON.stringify(res.body).includes("_broadcasts"));
    const call = t.db.rpcCalls("svc_online_offer_click")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, { p_user: student.id, p_offer: OFFER, p_idem: key });
    assertEquals(t.db.broadcasts, [
      {
        topic: `stock:offer:${OFFER}`,
        event: "stock",
        private: true,
        payload: { branch_id: null, left_shared: 9, left_branch: null },
      },
    ]);
    // The stored idempotent body has no _broadcasts either.
    const stored = [...t.db.idempotency.values()][0];
    assert(!JSON.stringify(stored?.response).includes("_broadcasts"));
  },
);

Deno.test(
  "affiliate-click: replay returns the stored body with meta.replayed, no second RPC or broadcast",
  async () => {
    using t = createTestHarness();
    const student = setup(t);
    const key = "affiliate-replay-0123456789";
    const first = await t.invoke(options, handler, click(student, offerBody, { idempotencyKey: key }));
    assertEquals(first.status, 200);
    const again = await t.invoke(options, handler, click(student, offerBody, { idempotencyKey: key }));
    assertEquals(again.status, 200);
    assertEquals(again.meta?.replayed, true);
    assertEquals(again.data, first.data);
    assertEquals(t.db.rpcCalls("svc_online_offer_click").length, 1);
    assertEquals(t.db.broadcasts.length, 1);
    // Replays are not charged against the limit.
    assertEquals(t.db.rpcCalls("svc_hit_rate_limit").length, 1);

    const affKey = "affiliate-replay-aff-0123456789";
    await t.invoke(options, handler, click(student, affiliateBody, { idempotencyKey: affKey }));
    const affAgain = await t.invoke(
      options,
      handler,
      click(student, affiliateBody, { idempotencyKey: affKey }),
    );
    assertEquals(affAgain.meta?.replayed, true);
    assertEquals((affAgain.data as Record<string, unknown>)["click_id"], CLICK);
    assertEquals(t.db.rpcCalls("svc_affiliate_click").length, 1);
  },
);

Deno.test("affiliate-click: web callers need no installation header", async () => {
  using t = createTestHarness();
  const student = setup(t);
  const res = await t.invoke(options, handler, {
    body: { ...affiliateBody, platform: "web" },
    user: student,
    client: "web/2026.12.1",
  });
  assertEquals(res.status, 200);
  assertEquals(t.db.calls.filter((c) => c.kind === "select" && c.name === "student_devices").length, 0);
});

// ---------- Refusals ----------

Deno.test("affiliate-click: 401 without a session; anonymous sessions 403, before any RPC", async () => {
  using t = createTestHarness();
  setup(t);
  const none = await t.invoke(options, handler, click(undefined, affiliateBody));
  assertEquals(none.status, 401);
  const anon = t.db.addUser({ isAnonymous: true });
  const res = await t.invoke(options, handler, click(anon, affiliateBody));
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "forbidden");
  assertEquals(t.db.rpcCalls("svc_affiliate_click").length, 0);
});

Deno.test("affiliate-click: kill_affiliate → 403 feature_disabled before any RPC or key claim", async () => {
  using t = createTestHarness();
  const student = setup(t);
  t.db.setFlag("kill_affiliate", true);
  const res = await t.invoke(options, handler, click(student, offerBody));
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "feature_disabled");
  assertEquals(t.db.rpcCalls("svc_online_offer_click").length, 0);
  assertEquals(t.db.rpcCalls("svc_idempotency_claim").length, 0);
});

Deno.test(
  "affiliate-click: app callers without the installation header → 422, even claiming web",
  async () => {
    using t = createTestHarness();
    const student = setup(t);
    const missing = await t.invoke(options, handler, { body: affiliateBody, user: student });
    assertEquals(missing.status, 422);
    assertEquals(missing.error?.code, "validation_failed");
    // The student app cannot skip the device check by claiming to be web.
    const spoofed = await t.invoke(options, handler, {
      body: { ...affiliateBody, platform: "web" },
      user: student,
    });
    assertEquals(spoofed.status, 422);
    assertEquals(t.db.rpcCalls("svc_affiliate_click").length, 0);
  },
);

Deno.test("affiliate-click: revoked student device → 403 device_revoked", async () => {
  using t = createTestHarness();
  const student = setup(t, { revoked: true });
  const res = await t.invoke(options, handler, click(student, offerBody));
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "device_revoked");
  assertEquals(t.db.rpcCalls("svc_online_offer_click").length, 0);
});

Deno.test("affiliate-click: 422 for bad bodies; missing Idempotency-Key → 400", async () => {
  using t = createTestHarness();
  const student = setup(t);
  for (const body of [
    {},
    { source: "affiliate", affiliate_offer_id: AFFILIATE },
    { source: "affiliate", affiliate_offer_id: "nope", platform: "ios" },
    { source: "offer", affiliate_offer_id: AFFILIATE, platform: "ios" },
    { source: "brand", offer_id: OFFER, platform: "ios" },
    { ...offerBody, platform: "windows" },
  ]) {
    const res = await t.invoke(options, handler, click(student, body));
    assertEquals(res.status, 422, JSON.stringify(body));
    assertEquals(res.error?.code, "validation_failed");
  }
  const noKey = await t.invoke(options, handler, click(student, offerBody, { idempotencyKey: null }));
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_online_offer_click").length, 0);
});

Deno.test("affiliate-click: SQL errors are mapped (affiliate and offer sources)", async () => {
  const cases: [string, string, number, unknown][] = [
    ["svc_affiliate_click", "ended", 422, affiliateBody],
    ["svc_affiliate_click", "not_found", 404, affiliateBody],
    ["svc_affiliate_click", "tier_locked", 422, affiliateBody],
    ["svc_affiliate_click", "account_inactive", 403, affiliateBody],
    ["svc_affiliate_click", "feature_disabled", 403, affiliateBody],
    ["svc_online_offer_click", "already_used", 422, offerBody],
    ["svc_online_offer_click", "sold_out", 422, offerBody],
    ["svc_online_offer_click", "method_not_allowed", 422, offerBody],
  ];
  for (const [fn, code, status, body] of cases) {
    using t = createTestHarness();
    const student = setup(t);
    t.db.onRpc(fn, () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, click(student, body));
    assertEquals(res.error?.code, code, `${fn} ${code}`);
    assertEquals(res.status, status, code);
    assertEquals(t.db.broadcasts.length, 0);
  }
});

Deno.test("affiliate-click: a stored business error is replayed without a second RPC", async () => {
  using t = createTestHarness();
  const student = setup(t);
  t.db.onRpc("svc_affiliate_click", () => {
    throw sqlError("ended");
  });
  const key = "affiliate-ended-0123456789"; // gitleaks:allow (idempotency key fixture, not a secret)
  const first = await t.invoke(options, handler, click(student, affiliateBody, { idempotencyKey: key }));
  assertEquals(first.error?.code, "ended");
  const again = await t.invoke(options, handler, click(student, affiliateBody, { idempotencyKey: key }));
  assertEquals(again.error?.code, "ended");
  assertEquals(again.meta?.replayed, true);
  assertEquals(t.db.rpcCalls("svc_affiliate_click").length, 1);
});

Deno.test("affiliate-click: a non-http URL from SQL is never handed to the app", async () => {
  using t = createTestHarness();
  const student = setup(t);
  t.db.onRpc("svc_affiliate_click", { click_id: CLICK, url: "javascript:alert(1)", code: null });
  const res = await t.invoke(options, handler, click(student, affiliateBody));
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

Deno.test("affiliate-click: the 31st click in a minute is 429", async () => {
  using t = createTestHarness();
  const student = setup(t);
  for (let i = 0; i < 30; i++) {
    const res = await t.invoke(options, handler, click(student, affiliateBody));
    assertEquals(res.status, 200);
  }
  const res = await t.invoke(options, handler, click(student, affiliateBody));
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(Number(res.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("svc_affiliate_click").length, 30);
});

Deno.test("affiliate-click: a Realtime outage never fails the click", async () => {
  using t = createTestHarness();
  const student = setup(t);
  t.db.setBroadcastFailure(503);
  const res = await t.invoke(options, handler, click(student, offerBody));
  assertEquals(res.status, 200);
  assertEquals((res.data as Record<string, unknown>)["redemption_id"], REDEMPTION);
});
