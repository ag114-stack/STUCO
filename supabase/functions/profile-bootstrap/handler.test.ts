// Unit tests for `profile-bootstrap` (API Part 1 §4.2). No database or network: the RPC and the
// profile read-back are served by the harness fake.
//
// The harness fake's `GET /auth/v1/user` has no `email_confirmed_at` and its tokens carry no
// `amr`, both of which step 2 needs. `interceptSignIn` wraps the stubbed fetch for that one Auth
// route and only for the tokens it issued; everything else still goes to the fake (no network).

import { assert, assertEquals } from "@std/assert";
import {
  createTestHarness,
  fakeJwt,
  jsonResponse,
  sqlError,
  type TestHarness,
  type TestUser,
} from "../_shared/testing/mod.ts";
import { handler, options, sessionProvesEmail } from "./handler.ts";

const HASH = "A".repeat(32) + "0123456789abcdef0123456789abcdef";
const CITY = "5f0c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";

interface SignInOptions {
  /** `amr` methods of the session (default: email OTP). */
  readonly methods?: readonly string[];
  /** Auth's `email_confirmed_at` (default: confirmed). */
  readonly emailConfirmed?: boolean;
  readonly isAnonymous?: boolean;
}

interface SignInIntercept extends Disposable {
  signIn(options?: SignInOptions): TestUser;
}

function interceptSignIn(): SignInIntercept {
  const inner = globalThis.fetch;
  const sessions = new Map<string, { id: string; confirmed: boolean; isAnonymous: boolean }>();
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
    const found = sessions.get(bearer);
    if (new URL(req.url).pathname === "/auth/v1/user" && req.method === "GET" && found !== undefined) {
      return Promise.resolve(
        jsonResponse(200, {
          id: found.id,
          aud: "authenticated",
          role: "authenticated",
          email: found.isAnonymous ? undefined : `user-${found.id.slice(0, 8)}@example.test`,
          email_confirmed_at: found.confirmed ? new Date(0).toISOString() : null,
          is_anonymous: found.isAnonymous,
          app_metadata: {},
          user_metadata: {},
          created_at: new Date(0).toISOString(),
        }),
      );
    }
    return inner(req);
  };
  return {
    signIn(opts = {}) {
      const id = crypto.randomUUID();
      const now = Math.floor(Date.now() / 1000);
      const isAnonymous = opts.isAnonymous ?? false;
      const amr = (opts.methods ?? ["otp"]).map((method) => ({ method, timestamp: now - 5 }));
      const jwt = fakeJwt({
        sub: id,
        role: "authenticated",
        aal: "aal1",
        is_anonymous: isAnonymous,
        iat: now,
        exp: now + 3600,
        amr,
      });
      sessions.set(jwt, { id, confirmed: opts.emailConfirmed ?? true, isAnonymous });
      return { id, jwt, aal: "aal1", isAnonymous };
    },
    [Symbol.dispose]() {
      globalThis.fetch = inner;
    },
  };
}

/** The harness plus a signed-in student whose session proves the login email. */
function setup(
  options: SignInOptions = {},
): { t: TestHarness; auth: SignInIntercept; user: TestUser } & Disposable {
  const t = createTestHarness();
  const auth = interceptSignIn();
  const user = auth.signIn(options);
  t.db.setTable("cities", [{ id: CITY, slug: "bath", name: "Bath" }]);
  return {
    t,
    auth,
    user,
    [Symbol.dispose]() {
      auth[Symbol.dispose]();
      t[Symbol.dispose]();
    },
  };
}

function body(overrides: Record<string, unknown> = {}) {
  return {
    first_name: "  Sam ",
    last_name: "Taylor",
    date_of_birth: "2006-03-14",
    student_intent: true,
    home_city_id: CITY,
    consents: { terms_version: "student-terms-1.0", privacy_version: "privacy-1.0", marketing_opt_in: false },
    installation_hash: HASH,
    ...overrides,
  };
}

/** Stubs a successful RPC that also "inserts" the profile row the handler reads back. */
function stubCreated(t: TestHarness, user: TestUser, showStudent = true) {
  t.db.onRpc("svc_profile_bootstrap", () => {
    t.db.setTable("profiles", [
      { id: user.id, tier: "member", member_code: "7KX2M", show_student_offers: showStudent },
    ]);
    return { created: true, member_code: "7KX2M" };
  });
}

Deno.test("profile-bootstrap: creates the profile (201) with the server's values", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);

  const res = await t.invoke(options, handler, { body: body(), user });

  assertEquals(res.status, 201);
  assertEquals(res.data, {
    profile: { id: user.id, tier: "member", member_code: "7KX2M", show_student_offers: true },
    partner_applied: false,
  });
  const call = t.db.rpcCalls("svc_profile_bootstrap")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, {
    p_user: user.id,
    p_first_name: "Sam",
    p_last_name: "Taylor",
    p_dob: "2006-03-14",
    p_email: `user-${user.id.slice(0, 8)}@example.test`,
    p_student_intent: true,
    p_terms_version: "student-terms-1.0",
    p_marketing: false,
    p_partner_code: null,
    p_installation_hash: HASH.toLowerCase(),
    p_home_city: CITY,
    p_source: "student_app",
    p_privacy_version: "privacy-1.0",
  });
  // The read-back goes through the caller's own client (RLS), not the service role.
  const read = t.db.calls.find((c) => c.kind === "select" && c.name === "profiles");
  assertEquals(read?.role, "user");
  assertEquals(res.logLine?.["entity_id"], user.id);
  assertEquals(res.logLine?.["outcome"], "ok");
  t.logs.assertNotContains("Taylor", "2006-03-14", HASH.toLowerCase(), "@example.test", user.jwt);
});

Deno.test("profile-bootstrap: web sign-ups record consent source 'web'", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);
  const res = await t.invoke(options, handler, { body: body(), user, client: "web/2026.05.1" });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap")[0]?.args["p_source"], "web");
});

Deno.test("profile-bootstrap: no session is 401 and nothing is called", async () => {
  using s = setup();
  const { t } = s;
  const res = await t.invoke(options, handler, { body: body() });
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 0);
});

Deno.test("profile-bootstrap: anonymous sessions (staff devices) are forbidden", async () => {
  using s = setup();
  const { t } = s;
  const anon = s.auth.signIn({ isAnonymous: true, methods: ["anonymous"] });
  const res = await t.invoke(options, handler, { body: body(), user: anon });
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "forbidden");
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 0);
});

Deno.test("profile-bootstrap: validation failures are 422 with field paths, before any RPC", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);

  const missing = await t.invoke(options, handler, {
    body: { ...body(), first_name: "", consents: undefined },
    user,
  });
  assertEquals(missing.status, 422);
  assertEquals(missing.error?.code, "validation_failed");
  const fields = missing.error?.details?.["fields"] as Record<string, string>;
  assert("first_name" in fields);
  assert("consents" in fields);

  const notHex = await t.invoke(options, handler, {
    body: body({ installation_hash: "z".repeat(64) }),
    user,
  });
  assertEquals(notHex.status, 422);
  assert("installation_hash" in (notHex.error?.details?.["fields"] as Record<string, string>));

  assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 0);
});

Deno.test("profile-bootstrap: Idempotency-Key is required", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);
  const res = await t.invoke(options, handler, { body: body(), user, idempotencyKey: null });
  assertEquals(res.status, 400);
  assertEquals(res.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 0);
});

Deno.test(
  "profile-bootstrap: a retry with the same key replays the 201; another body conflicts",
  async () => {
    using s = setup();
    const { t, user } = s;
    stubCreated(t, user);
    const key = crypto.randomUUID();

    const first = await t.invoke(options, handler, { body: body(), user, idempotencyKey: key });
    const replay = await t.invoke(options, handler, { body: body(), user, idempotencyKey: key });
    assertEquals(replay.status, 201);
    assertEquals(replay.meta?.replayed, true);
    assertEquals(replay.data, first.data);
    assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 1);

    const other = await t.invoke(options, handler, {
      body: body({ last_name: "Jones" }),
      user,
      idempotencyKey: key,
    });
    assertEquals(other.status, 409);
    assertEquals(other.error?.code, "idempotency_conflict");
  },
);

Deno.test("profile-bootstrap: an existing profile is 409 profile_exists", async () => {
  using s = setup();
  const { t, user } = s;
  t.db.onRpc("svc_profile_bootstrap", { created: false, member_code: "7KX2M" });
  const res = await t.invoke(options, handler, { body: body(), user });
  assertEquals(res.status, 409);
  assertEquals(res.error?.code, "profile_exists");
});

Deno.test("profile-bootstrap: SQL refusals map to the §2.2 codes", async () => {
  const cases: [string, string, number][] = [
    ["under_age", "under_minimum_age", 422],
    ["device_signup_limit", "install_signup_limit", 429],
    ["login_email_in_use", "login_email_in_use", 409],
  ];
  for (const [sql, code, status] of cases) {
    using s = setup();
    const { t, user } = s;
    t.db.onRpc("svc_profile_bootstrap", () => {
      throw sqlError(sql);
    });
    const res = await t.invoke(options, handler, { body: body(), user });
    assertEquals(res.status, status, sql);
    assertEquals(res.error?.code, code, sql);
    // A business refusal is final for that key: a retry replays it without calling SQL again.
    assertEquals(t.db.idempotency.size, 1);
  }
});

Deno.test(
  "profile-bootstrap: an invalid partner code still creates the profile (partner_applied false)",
  async () => {
    using s = setup();
    const { t, user } = s;
    t.db.onRpc("svc_profile_bootstrap", (args) => {
      if (args["p_partner_code"] !== null) throw sqlError("invalid_partner_code");
      t.db.setTable("profiles", [
        { id: user.id, tier: "member", member_code: "7KX2M", show_student_offers: true },
      ]);
      return { created: true, member_code: "7KX2M" };
    });

    const res = await t.invoke(options, handler, { body: body({ partner_code: "bath01" }), user });

    assertEquals(res.status, 201);
    assertEquals((res.data as { partner_applied: boolean }).partner_applied, false);
    const calls = t.db.rpcCalls("svc_profile_bootstrap");
    assertEquals(calls.length, 2);
    // The code is trimmed and upper-cased before SQL sees it (SQL does the same).
    assertEquals(calls[0]?.args["p_partner_code"], "BATH01");
    assertEquals(calls[1]?.args["p_partner_code"], null);
    // The privacy version is recorded on both calls (OQ-GAP-30).
    assertEquals(calls[0]?.args["p_privacy_version"], "privacy-1.0");
    assertEquals(calls[1]?.args["p_privacy_version"], "privacy-1.0");
  },
);

Deno.test(
  "profile-bootstrap: a badly formatted partner code never blocks sign-up (founder decisions §2.4)",
  async () => {
    // STU-05: "Invalid code never blocks sign-up (partner_applied: false)". A pasted trailing
    // space is tidied and applied; a hyphen, a too-short or an over-long code is dropped before
    // SQL, the profile is still created and partner_applied is false.
    const dropped = ["bath-ski", "AB1", "ABCDEFGHIJKLM", "x".repeat(500), "", "   "];
    for (const code of dropped) {
      using s = setup();
      const { t, user } = s;
      stubCreated(t, user);
      const res = await t.invoke(options, handler, { body: body({ partner_code: code }), user });
      assertEquals(res.status, 201, code);
      assertEquals((res.data as { partner_applied: boolean }).partner_applied, false, code);
      const calls = t.db.rpcCalls("svc_profile_bootstrap");
      assertEquals(calls.length, 1, code);
      assertEquals(calls[0]?.args["p_partner_code"], null, code);
    }

    using s = setup();
    const { t, user } = s;
    stubCreated(t, user);
    const res = await t.invoke(options, handler, { body: body({ partner_code: " bathski " }), user });
    assertEquals(res.status, 201);
    assertEquals((res.data as { partner_applied: boolean }).partner_applied, true);
    assertEquals(t.db.rpcCalls("svc_profile_bootstrap")[0]?.args["p_partner_code"], "BATHSKI");
  },
);

Deno.test("profile-bootstrap: a valid partner code is applied", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);
  const res = await t.invoke(options, handler, { body: body({ partner_code: "BATH01" }), user });
  assertEquals(res.status, 201);
  assertEquals((res.data as { partner_applied: boolean }).partner_applied, true);
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 1);
});

Deno.test("profile-bootstrap: an unexpected RPC shape or missing read-back is 500", async () => {
  using s = setup();
  const { t, user } = s;
  t.db.onRpc("svc_profile_bootstrap", { created: true });
  const shape = await t.invoke(options, handler, { body: body(), user });
  assertEquals(shape.status, 500);
  assertEquals(shape.error?.code, "internal_error");

  t.db.onRpc("svc_profile_bootstrap", { created: true, member_code: "7KX2M" });
  t.db.setTable("profiles", []);
  const missing = await t.invoke(options, handler, { body: body(), user });
  assertEquals(missing.status, 500);
});

Deno.test("profile-bootstrap: maintenance and forced upgrade come first", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);
  t.db.setTable("app_config", [
    { app: "student", min_supported_version: "9.0.0", maintenance_mode: false, maintenance_message: null },
  ]);
  const upgrade = await t.invoke(options, handler, { body: body(), user });
  assertEquals(upgrade.status, 426);
  assertEquals(upgrade.error?.code, "upgrade_required");

  t.db.setMaintenance("student", "Back soon");
  const maintenance = await t.invoke(options, handler, { body: body(), user });
  assertEquals(maintenance.status, 503);
  assertEquals(maintenance.error?.code, "maintenance");
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 0);
});

Deno.test(
  "profile-bootstrap: an unconfirmed email or a password-only session is forbidden (auth-security-1)",
  async () => {
    using s = setup();
    const { t } = s;
    const refused = [
      // Auth has not confirmed the email, even though the session signed in by code.
      s.auth.signIn({ emailConfirmed: false }),
      // Autoconfirmed password sign-up: "confirmed", but nobody proved control of the mailbox.
      s.auth.signIn({ methods: ["password"] }),
      // Refreshes and second factors are not a sign-in that proves the email.
      s.auth.signIn({ methods: ["password", "token_refresh", "totp"] }),
      // No amr at all.
      s.auth.signIn({ methods: [] }),
    ];
    for (const user of refused) {
      t.db.onRpc("svc_profile_bootstrap", { created: true, member_code: "7KX2M" });
      const key = crypto.randomUUID();
      const res = await t.invoke(options, handler, { body: body(), user, idempotencyKey: key });
      assertEquals(res.status, 403);
      assertEquals(res.error?.code, "forbidden");
    }
    assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 0);
    // A caller check: refused before the idempotency layer, so nothing is stored.
    assertEquals(t.db.idempotency.size, 0);
  },
);

Deno.test(
  "profile-bootstrap: email code, magic link, confirmation link and provider sign-ins prove the email",
  async () => {
    for (const methods of [["otp"], ["magiclink"], ["email/signup"], ["oauth"], ["password", "otp"]]) {
      using s = setup({ methods });
      stubCreated(s.t, s.user);
      const res = await s.t.invoke(options, handler, { body: body(), user: s.user });
      assertEquals(res.status, 201, methods.join(","));
    }
  },
);

Deno.test("profile-bootstrap: sessionProvesEmail reads only well-formed amr entries", () => {
  assertEquals(sessionProvesEmail(null), false);
  assertEquals(sessionProvesEmail({}), false);
  assertEquals(sessionProvesEmail({ amr: ["otp"] }), false);
  assertEquals(sessionProvesEmail({ amr: [{ method: "password", timestamp: 1 }] }), false);
  assertEquals(sessionProvesEmail({ amr: [{ method: "otp", timestamp: 1 }] }), true);
});

Deno.test("profile-bootstrap: an unknown home_city_id is 422 on that field, before the RPC", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);
  const res = await t.invoke(options, handler, {
    body: body({ home_city_id: "00000000-0000-4000-8000-000000000000" }),
    user,
  });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  assert("home_city_id" in (res.error?.details?.["fields"] as Record<string, string>));
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap").length, 0);
  // The city was looked up with the service client.
  assertEquals(t.db.calls.find((c) => c.kind === "select" && c.name === "cities")?.role, "service");

  // Without a city (location refused) there is nothing to look up.
  const noCity = await t.invoke(options, handler, { body: body({ home_city_id: undefined }), user });
  assertEquals(noCity.status, 201);
  assertEquals(t.db.rpcCalls("svc_profile_bootstrap")[0]?.args["p_home_city"], null);
});

Deno.test("profile-bootstrap: under_age carries min_age into the copy and details (R18)", async () => {
  using s = setup();
  const { t, user } = s;
  t.db.onRpc("svc_profile_bootstrap", () => {
    throw sqlError("under_age", { min_age: 16 });
  });
  const res = await t.invoke(options, handler, { body: body(), user });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "under_minimum_age");
  assertEquals(res.error?.details, { min_age: 16 });
  assertEquals(res.error?.message, "You need to be 16 or over to use STUCO.");
});

Deno.test("profile-bootstrap: a different privacy version is sent as p_privacy_version", async () => {
  using s = setup();
  const { t, user } = s;
  stubCreated(t, user);
  const consents = {
    terms_version: "student-terms-1.0",
    privacy_version: "privacy-2.0",
    marketing_opt_in: true,
  };
  const res = await t.invoke(options, handler, { body: body({ consents }), user });
  assertEquals(res.status, 201);
  const args = t.db.rpcCalls("svc_profile_bootstrap")[0]?.args;
  assertEquals(args?.["p_terms_version"], "student-terms-1.0");
  assertEquals(args?.["p_privacy_version"], "privacy-2.0");
  assertEquals(args?.["p_marketing"], true);
});
