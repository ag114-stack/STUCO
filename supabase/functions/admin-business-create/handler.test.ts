// Tests for `admin-business-create` (API Appendix A6). SQL and Realtime are stubbed.

import { assert, assertEquals, assertMatch } from "@std/assert";
import { sha256Hex } from "../_shared/crypto.ts";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "33333333-3333-4333-8333-333333333333";
const CAT = "12121212-1212-4212-8212-121212121212";
const BRANCH = "66666666-6666-4666-8666-666666666666";
const OFFER1 = "77777777-7777-4777-8777-777777777771";
const OFFER2 = "77777777-7777-4777-8777-777777777772";
const INVITE = "88888888-8888-4888-8888-888888888888";
const TOKEN = "ab".repeat(24);
const OWNER_EMAIL = "owner.private@example.test";

const branch = {
  name: "Milsom Street",
  address_line1: "12 Milsom Street",
  town: "Bath",
  postcode: "BA1 1DN",
  country_code: "GB",
  lat: 51.3837,
  lng: -2.3621,
  google_place_id: "ChIJ-admin-place",
};
const offer = {
  title: "20% off hot drinks",
  description: "Show your STUCO card for 20% off any hot drink.",
  terms: "One per visit.",
  audience: "students_only",
  check_method: "swipe",
  frequency: "daily",
  total_quantity: 100,
  image_url: "https://res.cloudinary.com/stuco/offer.jpg",
};

function body(claim: Record<string, unknown> = { send: false }, extra: Record<string, unknown> = {}) {
  return {
    business: { display_name: "Bath Beans", category_id: CAT, type: "independent" },
    branches: [branch],
    offers: [offer, { ...offer, image_url: undefined, title: "Free cookie with coffee" }],
    claim,
    ...extra,
  };
}

function sqlResult(claim: Record<string, unknown> | null = null, replayed = false) {
  return {
    business_id: BIZ,
    slug: "bath-beans",
    branch_ids: [BRANCH],
    offers: [
      { offer_id: OFFER1, status: "pending_review" },
      { offer_id: OFFER2, status: "draft" },
    ],
    claim,
    replayed,
  };
}

const WHATSAPP_CLAIM = {
  invite_id: INVITE,
  token: TOKEN,
  expires_at: "2027-01-01T00:00:00+00:00",
  channel: "whatsapp_link",
};
const EMAIL_CLAIM = { ...WHATSAPP_CLAIM, channel: "email" };

function setup(t: TestHarness, result: unknown = sqlResult()) {
  const admin = t.db.addUser({ adminRole: "sales", aal: "aal2" });
  t.db.onRpc("svc_admin_create_business", result);
  t.db.onRpc("svc_revalidate_tags", ["business:bath-beans", "city:bath"]);
  return admin;
}

Deno.test(
  "admin-business-create: 201 with offer statuses; SQL gets a hashed client_ref and the place id",
  async () => {
    using t = createTestHarness();
    const admin = setup(t);
    const key = crypto.randomUUID();
    const res = await t.invoke(options, handler, { body: body(), user: admin, idempotencyKey: key });
    assertEquals(res.status, 201);
    assertEquals(res.data, {
      business_id: BIZ,
      slug: "bath-beans",
      branch_ids: [BRANCH],
      offer_ids: [OFFER1, OFFER2],
      offers: [
        { offer_id: OFFER1, status: "pending_review" },
        { offer_id: OFFER2, status: "draft" },
      ],
      claim_link: null,
    });
    const call = t.db.rpcCalls("svc_admin_create_business")[0]!;
    assertEquals(call.role, "service");
    assertEquals(call.args["p_actor"], admin.id);
    assertEquals(call.args["p_client_ref"], await sha256Hex(`${admin.id}:${key}`));
    assert(!JSON.stringify(call.args).includes(key));
    assertEquals(call.args["p_claim"], { send: false });
    assertEquals(call.args["p_pre_approve"], false);
    assertEquals(
      (call.args["p_branches"] as Record<string, unknown>[])[0]?.["google_place_id"],
      branch.google_place_id,
    );
    // One offer went to review: the admin queue hears about it.
    assertEquals(t.db.broadcasts, [
      {
        topic: "admin:queue",
        event: "queue_changed",
        payload: { entity: "business", id: BIZ },
        private: true,
      },
    ]);
    assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 0);
    assertEquals(res.logLine?.["entity_id"], BIZ);
  },
);

Deno.test(
  "admin-business-create: WhatsApp claim → link once; replay null; token never stored or logged",
  async () => {
    using t = createTestHarness();
    const admin = setup(t, sqlResult(WHATSAPP_CLAIM));
    const key = crypto.randomUUID();
    const claim = { send: true, channel: "whatsapp_link" };
    const first = await t.invoke(options, handler, { body: body(claim), user: admin, idempotencyKey: key });
    assertEquals(first.status, 201);
    assertEquals(
      (first.data as { claim_link: string }).claim_link,
      `https://staging.stuco.app/business/claim/${TOKEN}`,
    );
    assertEquals(t.db.rpcCalls("svc_admin_create_business")[0]?.args["p_claim"], {
      send: true,
      channel: "whatsapp_link",
    });
    const stored = t.db.idempotency.get(`admin-business-create|${key}`);
    assert(stored !== undefined && !JSON.stringify(stored.response).includes(TOKEN));
    const replay = await t.invoke(options, handler, { body: body(claim), user: admin, idempotencyKey: key });
    assertEquals(replay.meta?.replayed, true);
    assertEquals((replay.data as { claim_link: string | null }).claim_link, null);
    assertEquals(t.db.rpcCalls("svc_admin_create_business").length, 1);
    assertEquals(t.db.broadcastRequests.length, 1);
    t.logs.assertNotContains(TOKEN);
  },
);

Deno.test(
  "admin-business-create: email claim → no link; the email is forwarded but never logged",
  async () => {
    using t = createTestHarness();
    const admin = setup(t, sqlResult(EMAIL_CLAIM));
    const res = await t.invoke(options, handler, {
      body: body({ send: true, channel: "email", email: OWNER_EMAIL }),
      user: admin,
    });
    assertEquals(res.status, 201);
    assertEquals((res.data as { claim_link: string | null }).claim_link, null);
    assertEquals(t.db.rpcCalls("svc_admin_create_business")[0]?.args["p_claim"], {
      send: true,
      channel: "email",
      email: OWNER_EMAIL,
    });
    t.logs.assertNotContains(OWNER_EMAIL, TOKEN);
  },
);

Deno.test("admin-business-create: pre_approve revalidates the business pages (best effort)", async () => {
  using t = createTestHarness();
  const admin = setup(t);
  const res = await t.invoke(options, handler, {
    body: body({ send: false }, { pre_approve: true }),
    user: admin,
  });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_admin_create_business")[0]?.args["p_pre_approve"], true);
  assertEquals(t.db.rpcCalls("svc_revalidate_tags")[0]?.args, { p_entity: "business", p_id: BIZ });
});

Deno.test("admin-business-create: an SQL replay (lost store) sends nothing and has no link", async () => {
  using t = createTestHarness();
  const admin = setup(t, sqlResult(null, true));
  const res = await t.invoke(options, handler, {
    body: body({ send: true, channel: "whatsapp_link" }, { pre_approve: true }),
    user: admin,
  });
  assertEquals(res.status, 201);
  assertEquals((res.data as { claim_link: string | null }).claim_link, null);
  assertEquals(t.db.broadcastRequests, []);
  assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 0);
});

Deno.test("admin-business-create: send with the email channel and no email → 422 before SQL", async () => {
  using t = createTestHarness();
  const admin = setup(t);
  for (const b of [
    body({ send: true, channel: "email" }),
    body({ send: false }, { branches: [] }),
    body({ send: false }, { offers: Array(6).fill(offer) }),
    { ...body(), business: { display_name: "B", category_id: CAT, type: "independent" } },
  ]) {
    const res = await t.invoke(options, handler, { body: b, user: admin });
    assertEquals([res.status, res.error?.code], [422, "validation_failed"]);
  }
  assertEquals(t.db.rpcCalls("svc_admin_create_business").length, 0);
});

Deno.test(
  "admin-business-create: moderator 403 forbidden, aal1 403 mfa_required, no session 401",
  async () => {
    using t = createTestHarness();
    setup(t);
    const moderator = t.db.addUser({ adminRole: "moderator", aal: "aal2" });
    assertEquals(
      (await t.invoke(options, handler, { body: body(), user: moderator })).error?.code,
      "forbidden",
    );
    const aal1 = t.db.addUser({ adminRole: "super_admin", aal: "aal1" });
    const mfa = await t.invoke(options, handler, { body: body(), user: aal1 });
    assertEquals([mfa.status, mfa.error?.code], [403, "mfa_required"]);
    const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
    assertEquals((await t.invoke(options, handler, { body: body(), user: owner })).error?.code, "forbidden");
    assertEquals((await t.invoke(options, handler, { body: body() })).status, 401);
    assertEquals(t.db.rpcCalls("svc_admin_create_business").length, 0);
    assertEquals(t.db.idempotency.size, 0);
  },
);

Deno.test(
  "admin-business-create: SQL duplicate_place → 409 with details.branch_index; field errors pass through",
  async () => {
    using t = createTestHarness();
    const admin = setup(t);
    t.db.onRpc("svc_admin_create_business", () => {
      throw sqlError("duplicate_place", { branch_index: 0 });
    });
    const res = await t.invoke(options, handler, { body: body(), user: admin });
    assertEquals([res.status, res.error?.code], [409, "duplicate_place"]);
    assertEquals(res.error?.details?.["branch_index"], 0);
    t.db.onRpc("svc_admin_create_business", () => {
      throw sqlError("validation_failed", { fields: { "offers.0.title": "out_of_range" } });
    });
    const invalid = await t.invoke(options, handler, { body: body(), user: admin });
    assertEquals([invalid.status, invalid.error?.code], [422, "validation_failed"]);
    assertEquals(
      (invalid.error?.details?.["fields"] as Record<string, string>)["offers.0.title"],
      "out_of_range",
    );
    t.db.onRpc("svc_admin_create_business", () => {
      throw sqlError("not_allowed");
    });
    assertEquals((await t.invoke(options, handler, { body: body(), user: admin })).status, 403);
    assertEquals(t.db.broadcasts, []);
  },
);

Deno.test(
  "admin-business-create: a missing WEB_URL fails closed for a WhatsApp claim before SQL",
  async () => {
    using t = createTestHarness({ env: { WEB_URL: null } });
    const admin = setup(t, sqlResult(WHATSAPP_CLAIM));
    const res = await t.invoke(options, handler, {
      body: body({ send: true, channel: "whatsapp_link" }),
      user: admin,
    });
    assertEquals(res.status, 500);
    assertEquals(t.db.rpcCalls("svc_admin_create_business").length, 0);
    assertMatch(res.error?.code ?? "", /internal_error/);
  },
);
