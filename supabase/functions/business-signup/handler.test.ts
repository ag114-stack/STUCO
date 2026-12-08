// Tests for `business-signup` (API Part 2 §9.3). No database or network: the Supabase fake,
// the fetch stub and a small wrapper that adds `email_confirmed_at` to the fake Auth user.

import { assert, assertEquals, assertExists } from "@std/assert";
import { TURNSTILE_VERIFY_URL } from "../_shared/turnstile.ts";
import {
  createTestHarness,
  deferred,
  jsonResponse,
  sqlError,
  type TestHarness,
  type TestUser,
  turnstileResponse,
  until,
} from "../_shared/testing/mod.ts";
import { CHECK_LIMITS, firstFreeSlug, handler, options, slugify, websiteHost } from "./handler.ts";

const CATEGORY = "11111111-1111-4111-8111-111111111111";
const BATH = "22222222-2222-4222-8222-222222222222";
const BIZ = "33333333-3333-4333-8333-333333333333";
const BRANCH = "44444444-4444-4444-8444-444444444444";
const OTHER_BIZ = "55555555-5555-4555-8555-555555555555";

/** The fake Auth user has no `email_confirmed_at`; add one (or null) to every /auth/v1/user answer. */
function setEmailConfirmed(confirmed: boolean): void {
  const inner = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const res = await inner(input, init);
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (new URL(href).pathname !== "/auth/v1/user" || res.status !== 200) return res;
    const user = (await res.json()) as Record<string, unknown>;
    return jsonResponse(200, { ...user, email_confirmed_at: confirmed ? "2026-12-01T10:00:00Z" : null });
  };
}

function setup(opts: { confirmed?: boolean; captcha?: boolean } = {}): {
  t: TestHarness;
  owner: TestUser;
} {
  const t = createTestHarness();
  setEmailConfirmed(opts.confirmed ?? true);
  t.net.on("POST", TURNSTILE_VERIFY_URL, () => turnstileResponse(opts.captcha ?? true));
  t.db.setTable("cities", [{ id: BATH, name: "Bath", slug: "bath", timezone: "Europe/London" }]);
  t.db.setTable("businesses", []);
  t.db.setTable("reserved_slugs", [{ slug: "admin" }]);
  t.db.setTable("branches", []);
  t.db.onRpc("svc_business_signup", () => ({
    business_id: BIZ,
    branch_id: BRANCH,
    owner_confirmed: true,
    city_id: BATH,
  }));
  return { t, owner: t.db.addUser() };
}

function createBody(overrides: Record<string, unknown> = {}) {
  return {
    mode: "create",
    business: { display_name: "Café Costa & Co", type: "independent", category_id: CATEGORY },
    branch: {
      name: "Milsom Street",
      address_line1: "1 Milsom Street",
      town: "Bath",
      postcode: "BA1 1AA",
      country_code: "gb",
      lat: 51.383,
      lng: -2.36,
      google_place_id: "ChIJ-test-place",
      opening_hours: { mon: [["08:00", "17:00"]] },
    },
    contact: { full_name: "Alex Owner", role_title: "Owner", phone: "07700900123" },
    i_am: "owner",
    captcha_token: "XXXX.DUMMY.TOKEN.XXXX",
    ...overrides,
  };
}

// ---------- pure helpers ----------

Deno.test("slugify: accents, ampersands, punctuation and fallback", () => {
  assertEquals(slugify("Café Costa & Co"), "cafe-costa-and-co");
  assertEquals(slugify("  Bob's   Burgers!! "), "bobs-burgers");
  assertEquals(slugify("!!!"), "business");
  assertEquals(slugify("!!!", ""), "");
  assert(slugify("a".repeat(80)).length <= 50);
});

Deno.test("firstFreeSlug and websiteHost", () => {
  assertEquals(firstFreeSlug("costa", new Set()), "costa");
  assertEquals(firstFreeSlug("costa", new Set(["costa", "costa-2"])), "costa-3");
  assertEquals(websiteHost("https://www.Costa.co.uk/menu"), "costa.co.uk");
  assertEquals(websiteHost("costa.co.uk"), "costa.co.uk");
  assertEquals(websiteHost("not a url"), null);
  assertEquals(websiteHost(undefined), null);
});

// ---------- auth and validation ----------

Deno.test("business-signup: 401 without a session", async () => {
  const { t } = setup();
  using _t = t;
  const res = await t.invoke(options, handler, { body: createBody() });
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 0);
});

Deno.test("business-signup create: anonymous sessions are refused", async () => {
  const { t } = setup();
  using _t = t;
  const anon = t.db.addUser({ isAnonymous: true });
  const res = await t.invoke(options, handler, { body: createBody(), user: anon });
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "forbidden");
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 0);
});

Deno.test("business-signup check: an anonymous session (wizard step 1) needs a CAPTCHA", async () => {
  const { t } = setup();
  using _t = t;
  const anon = t.db.addUser({ isAnonymous: true });
  const ok = await t.invoke(options, handler, {
    body: { mode: "check", name: "Brand New Place", captcha_token: "XXXX.DUMMY.TOKEN.XXXX" },
    user: anon,
    idempotencyKey: null,
  });
  assertEquals(ok.status, 200);
  assertEquals(ok.data, { result: "clear" });
  assertEquals(t.net.callsTo("turnstile").length, 1);
  const missing = await t.invoke(options, handler, {
    body: { mode: "check", name: "Brand New Place" },
    user: anon,
    idempotencyKey: null,
  });
  assertEquals(missing.status, 422);
  assertExists((missing.error?.details?.["fields"] as Record<string, string>)["captcha_token"]);
  t.logs.assertNotContains(anon.jwt, "XXXX.DUMMY.TOKEN.XXXX");
});

Deno.test("business-signup check: a failed CAPTCHA from an anonymous session is 422", async () => {
  const { t } = setup({ captcha: false });
  using _t = t;
  const anon = t.db.addUser({ isAnonymous: true });
  const res = await t.invoke(options, handler, {
    body: { mode: "check", name: "Brand New Place", captcha_token: "XXXX.DUMMY.TOKEN.XXXX" },
    user: anon,
  });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
});

Deno.test("business-signup: validation failures are 422 with field paths", async () => {
  const { t, owner } = setup();
  using _t = t;
  const body = createBody();
  const res = await t.invoke(options, handler, {
    body: { ...body, branch: { ...body.branch, lat: 123 }, business: { display_name: "X" } },
    user: owner,
  });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  const fields = res.error?.details?.["fields"] as Record<string, string>;
  assertExists(fields["branch.lat"]);
  assertExists(fields["business.display_name"]);
  const bad = await t.invoke(options, handler, { body: { mode: "nope" }, user: owner });
  assertEquals(bad.status, 422);
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 0);
});

// ---------- check ----------

Deno.test("business-signup check: clear, without idempotency key; counted on its own limits", async () => {
  const { t, owner } = setup();
  using _t = t;
  const res = await t.invoke(options, handler, {
    body: { mode: "check", name: "Brand New Place", google_place_id: "ChIJ-free" },
    user: owner,
    idempotencyKey: null,
    ip: "203.0.113.7",
  });
  assertEquals(res.status, 200);
  assertEquals(res.data, { result: "clear" });
  assertEquals(t.db.idempotency.size, 0);
  const keys = [...t.db.rateLimitHits.keys()].sort();
  assertEquals(keys.length, 2);
  assert(keys.every((k) => k.startsWith("business-signup-check:")));
  assert(keys.some((k) => k === `business-signup-check:user:${owner.id}`));
  for (const key of keys) assert(!key.includes("203.0.113.7"));
  assertEquals(t.net.callsTo("turnstile").length, 0); // signed-in callers need no CAPTCHA here
});

Deno.test("business-signup check: over the per-IP limit is 429; create keeps its own allowance", async () => {
  const { t, owner } = setup();
  using _t = t;
  const ip = "198.51.100.40";
  for (let i = 0; i < CHECK_LIMITS.ip.max; i++) {
    const user = i % 2 === 0 ? owner : t.db.addUser();
    const res = await t.invoke(options, handler, { body: { mode: "check", name: "Somewhere" }, user, ip });
    assertEquals(res.status, 200);
  }
  const limited = await t.invoke(options, handler, {
    body: { mode: "check", name: "Somewhere" },
    user: t.db.addUser(),
    ip,
  });
  assertEquals(limited.status, 429);
  assertEquals(limited.error?.code, "rate_limited");
  assertExists(limited.headers.get("Retry-After"));
  const created = await t.invoke(options, handler, { body: createBody(), user: owner, ip });
  assertEquals(created.status, 201);
});

Deno.test("business-signup check: over the per-user limit is 429 from any address", async () => {
  const { t, owner } = setup();
  using _t = t;
  for (let i = 0; i < CHECK_LIMITS.user.max; i++) {
    const res = await t.invoke(options, handler, {
      body: { mode: "check", name: "Somewhere" },
      user: owner,
      ip: `198.51.100.${i + 1}`,
    });
    assertEquals(res.status, 200);
  }
  const limited = await t.invoke(options, handler, {
    body: { mode: "check", name: "Somewhere" },
    user: owner,
    ip: "192.0.2.200",
  });
  assertEquals(limited.error?.code, "rate_limited");
});

Deno.test("business-signup check: duplicate Google place names only an approved business", async () => {
  const { t, owner } = setup();
  using _t = t;
  t.db.setTable("branches", [{ business_id: OTHER_BIZ, google_place_id: "ChIJ-taken", deleted_at: null }]);
  const biz = (status: string, deleted_at: string | null = null) => [
    { id: OTHER_BIZ, display_name: "Sally Lunn's", slug: "sally-lunns", status, deleted_at },
  ];
  const ask = () =>
    t.invoke(options, handler, {
      body: { mode: "check", name: "Sally Lunns", google_place_id: "ChIJ-taken" },
      user: owner,
    });
  t.db.setTable("businesses", biz("approved"));
  const res = await ask();
  assertEquals(res.data, { result: "duplicate_place", business_name: "Sally Lunn's" });
  assertEquals(res.logLine?.["entity_id"], OTHER_BIZ);
  for (const hidden of [biz("pending"), biz("rejected"), biz("suspended"), biz("approved", "2026-12-01")]) {
    t.db.setTable("businesses", hidden);
    const r = await ask();
    assertEquals(r.data, { result: "duplicate_place", business_name: "" });
  }
});

Deno.test("business-signup check: brand match by website host and by name, approved only", async () => {
  const { t, owner } = setup();
  using _t = t;
  const row = (over: Record<string, unknown>) => ({
    id: OTHER_BIZ,
    display_name: "Costa Coffee",
    slug: "costa-coffee",
    logo_url: "https://res.cloudinary.com/x/logo.png",
    website: "https://www.costa.co.uk",
    status: "approved",
    deleted_at: null,
    ...over,
  });
  t.db.setTable("businesses", [row({})]);
  const byHost = await t.invoke(options, handler, {
    body: { mode: "check", name: "Something else", website: "costa.co.uk/bath" },
    user: owner,
  });
  assertEquals(byHost.data, {
    result: "brand_match",
    business_id: OTHER_BIZ,
    brand_name: "Costa Coffee",
    logo_url: "https://res.cloudinary.com/x/logo.png",
  });
  const byName = await t.invoke(options, handler, {
    body: { mode: "check", name: "COSTA  coffee" },
    user: owner,
  });
  assertEquals((byName.data as { result: string }).result, "brand_match");

  t.db.setTable("businesses", [row({ status: "pending" })]);
  const pending = await t.invoke(options, handler, {
    body: { mode: "check", name: "Costa Coffee" },
    user: owner,
  });
  assertEquals(pending.data, { result: "clear" });
});

// ---------- create ----------

Deno.test("business-signup create: happy path through the service RPC", async () => {
  const { t, owner } = setup();
  using _t = t;
  const res = await t.invoke(options, handler, { body: createBody(), user: owner, ip: "203.0.113.9" });
  assertEquals(res.status, 201);
  assertEquals(res.data, {
    result: "created",
    business_id: BIZ,
    branch_id: BRANCH,
    slug: "cafe-costa-and-co",
    owner_confirmed: true,
  });
  const call = t.db.rpcCalls("svc_business_signup")[0];
  assertExists(call);
  assertEquals(call.role, "service");
  assertEquals(call.args["p_user"], owner.id);
  assertEquals(call.args["p_is_owner"], true);
  assertEquals(call.args["p_slug"], "cafe-costa-and-co");
  assertEquals(call.args["p_email"], `user-${owner.id.slice(0, 8)}@example.test`);
  // Role title goes to SQL (stored on the owner's membership, fn_integ #5); no website or phone.
  assertEquals(call.args["p_role_title"], "Owner");
  assertEquals([call.args["p_website"], call.args["p_business_phone"]], [null, null]);
  const branch = call.args["p_branch"] as Record<string, unknown>;
  // City and time zone are SQL's to decide from lat/lng (fn_integ #5): never sent, never read.
  assertEquals("city_id" in branch, false);
  assertEquals("timezone" in branch, false);
  // Cities are read only for slug collisions, never to pick the branch's city.
  assertEquals(
    t.db.calls.filter((c) => c.kind === "select" && c.name === "cities" && !("slug" in c.args)),
    [],
  );
  assertEquals(branch["country_code"], "GB");
  assertEquals(branch["slug"], "milsom-street");
  // The client's place id is never sent to SQL, so the address is flagged for admin review.
  assertEquals(branch["google_place_id"], null);
  assertEquals(t.net.callsTo("turnstile").length, 1);
  assertEquals(res.logLine?.["entity_id"], BIZ);
  t.logs.assertNotContains(
    owner.jwt,
    "Alex Owner",
    "07700900123",
    `user-${owner.id.slice(0, 8)}@example.test`,
    "203.0.113.9",
    "XXXX.DUMMY.TOKEN.XXXX",
  );
  // The IP rate-limit key is a salted hash, never the address.
  for (const key of t.db.rateLimitHits.keys()) assert(!key.includes("203.0.113.9"));
});

Deno.test("business-signup create: Idempotency-Key required; replay returns the stored result", async () => {
  const { t, owner } = setup();
  using _t = t;
  const missing = await t.invoke(options, handler, { body: createBody(), user: owner, idempotencyKey: null });
  assertEquals(missing.status, 400);
  assertEquals(missing.error?.code, "idempotency_key_required");

  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body: createBody(), user: owner, idempotencyKey: key });
  const second = await t.invoke(options, handler, { body: createBody(), user: owner, idempotencyKey: key });
  assertEquals(first.status, 201);
  assertEquals(second.status, 201);
  assertEquals(second.meta?.replayed, true);
  assertEquals(second.data, first.data);
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 1);
  assertEquals(t.net.callsTo("turnstile").length, 1);

  const conflict = await t.invoke(options, handler, {
    body: createBody({ i_am: "owner", partner_code: "DIFFERENT" }),
    user: owner,
    idempotencyKey: key,
  });
  assertEquals(conflict.error?.code, "idempotency_conflict");
});

Deno.test(
  "business-signup create: overlapping same-key creates verify the CAPTCHA once and create one business",
  async () => {
    const { t, owner } = setup();
    using _t = t;
    const gate = deferred();
    t.db.onRpc("svc_business_signup", async () => {
      await gate.promise;
      return { business_id: BIZ, branch_id: BRANCH, owner_confirmed: true, city_id: BATH };
    });
    const key = crypto.randomUUID();
    const request = { body: createBody(), user: owner, idempotencyKey: key };
    const first = t.invoke(options, handler, request);
    await until(() => t.db.rpcCalls("svc_business_signup").length === 1);
    const second = t.invoke(options, handler, request);
    await until(() => t.db.rpcCalls("svc_idempotency_claim").length >= 3);
    gate.resolve();
    const [a, b] = await Promise.all([first, second]);
    assertEquals(a.status, 201);
    assertEquals(b.status, 201);
    assertEquals(b.data, a.data);
    assertEquals(t.db.rpcCalls("svc_business_signup").length, 1);
    const verifies = t.net.callsTo("siteverify");
    assertEquals(verifies.length, 1);
    // The token is verified as single use: the Idempotency-Key is never forwarded.
    assertEquals(new URLSearchParams(verifies[0]?.bodyText).get("idempotency_key"), null);
  },
);

Deno.test("business-signup create: i_am manager is switched off in Bath Lite", async () => {
  const { t, owner } = setup();
  using _t = t;
  const res = await t.invoke(options, handler, { body: createBody({ i_am: "manager" }), user: owner });
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "feature_disabled");
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 0);
  assertEquals(t.net.callsTo("turnstile").length, 0); // the single-use token is not spent
});

Deno.test("business-signup create: an unconfirmed login email is refused before CAPTCHA", async () => {
  const { t, owner } = setup({ confirmed: false });
  using _t = t;
  const res = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  assertEquals(res.error?.details, { missing: ["email_confirmed"] });
  assertEquals(t.net.callsTo("turnstile").length, 0);
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 0);
});

Deno.test("business-signup create: failed or missing CAPTCHA is 422 captcha_token", async () => {
  const { t, owner } = setup({ captcha: false });
  using _t = t;
  const failed = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals(failed.status, 422);
  assertExists((failed.error?.details?.["fields"] as Record<string, string>)["captcha_token"]);
  const missing = await t.invoke(options, handler, {
    body: createBody({ captcha_token: undefined }),
    user: owner,
  });
  assertEquals(missing.status, 422);
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 0);
});

Deno.test("business-signup create: 5 per hour per IP, then 429 with Retry-After", async () => {
  const { t, owner } = setup();
  using _t = t;
  for (let i = 0; i < 5; i++) {
    const res = await t.invoke(options, handler, { body: createBody(), user: owner, ip: "198.51.100.4" });
    assertEquals(res.status, 201);
  }
  const limited = await t.invoke(options, handler, { body: createBody(), user: owner, ip: "198.51.100.4" });
  assertEquals(limited.status, 429);
  assertEquals(limited.error?.code, "rate_limited");
  assertExists(limited.headers.get("Retry-After"));
  const otherIp = await t.invoke(options, handler, { body: createBody(), user: owner, ip: "198.51.100.5" });
  assertEquals(otherIp.status, 201);
});

Deno.test(
  "business-signup create: slug made unique against businesses, reserved and city slugs",
  async () => {
    const { t, owner } = setup();
    using _t = t;
    t.db.setTable("businesses", [{ slug: "bath" }, { slug: "bath-2" }, { slug: "bathtub" }]);
    const res = await t.invoke(options, handler, {
      body: createBody({ business: { display_name: "Bath", type: "independent", category_id: CATEGORY } }),
      user: owner,
    });
    assertEquals(res.status, 201);
    assertEquals((res.data as { slug: string }).slug, "bath-3");
  },
);

Deno.test("business-signup create: a slug race is retried with the next suffix", async () => {
  const { t, owner } = setup();
  using _t = t;
  let calls = 0;
  t.db.onRpc("svc_business_signup", () => {
    calls++;
    if (calls === 1) throw sqlError("slug_taken");
    return { business_id: BIZ, branch_id: BRANCH, owner_confirmed: true, city_id: null };
  });
  const res = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals(res.status, 201);
  const slugs = t.db.rpcCalls("svc_business_signup").map((c) => c.args["p_slug"]);
  assertEquals(slugs, ["cafe-costa-and-co", "cafe-costa-and-co-2"]);
});

Deno.test("business-signup create: repeated slug races give up with slug_taken", async () => {
  const { t, owner } = setup();
  using _t = t;
  t.db.onRpc("svc_business_signup", () => {
    throw sqlError("slug_taken");
  });
  const res = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "slug_taken");
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 4);
});

Deno.test("business-signup create: duplicate_place raced in SQL is 409 and not retried", async () => {
  const { t, owner } = setup();
  using _t = t;
  t.db.onRpc("svc_business_signup", () => {
    throw sqlError("duplicate_place", { business_id: OTHER_BIZ });
  });
  const res = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals(res.status, 409);
  assertEquals(res.error?.code, "duplicate_place");
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 1);
});

Deno.test("business-signup create: an unexpected RPC shape is a 500 with nothing leaked", async () => {
  const { t, owner } = setup();
  using _t = t;
  t.db.onRpc("svc_business_signup", () => ({ wrong: true }));
  const res = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

Deno.test("business-signup create: a place id a live branch already has is 409 before CAPTCHA", async () => {
  const { t, owner } = setup();
  using _t = t;
  t.db.setTable("branches", [
    { business_id: OTHER_BIZ, google_place_id: "ChIJ-test-place", deleted_at: null },
  ]);
  const res = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals(res.status, 409);
  assertEquals(res.error?.code, "duplicate_place");
  assertEquals(t.net.callsTo("turnstile").length, 0);
  assertEquals(t.db.rpcCalls("svc_business_signup").length, 0);
});

Deno.test("business-signup create: website and phone are stored by the RPC, not a later write", async () => {
  const { t, owner } = setup();
  using _t = t;
  const res = await t.invoke(options, handler, {
    body: createBody({
      business: {
        display_name: "Café Costa & Co",
        type: "independent",
        category_id: CATEGORY,
        website: "https://costa.example.test",
        phone: "01225 000000",
      },
    }),
    user: owner,
  });
  assertEquals(res.status, 201);
  const call = t.db.rpcCalls("svc_business_signup")[0];
  assertExists(call);
  assertEquals(call.args["p_website"], "https://costa.example.test");
  assertEquals(call.args["p_business_phone"], "01225 000000");
  // The contact's phone stays p_phone (business_users.phone).
  assertEquals(call.args["p_phone"], "07700900123");
  assertEquals(t.net.calls.filter((c) => c.method === "PATCH").length, 0);
  t.logs.assertNotContains("01225 000000", "costa.example.test");
});

Deno.test("business-signup create: SQL's field refusals pass through as 422 with fields", async () => {
  const { t, owner } = setup();
  using _t = t;
  t.db.onRpc("svc_business_signup", () => {
    throw sqlError("validation_failed", { fields: { "business.phone": "Enter a valid phone number." } });
  });
  const res = await t.invoke(options, handler, { body: createBody(), user: owner });
  assertEquals([res.status, res.error?.code], [422, "validation_failed"]);
  assertEquals(
    (res.error?.details?.["fields"] as Record<string, unknown> | undefined)?.["business.phone"],
    "Enter a valid phone number.",
  );
});
