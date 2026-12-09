// Tests for `business-close` (API Appendix A5). RPCs, Auth admin and Stripe are stubbed.

import { assertEquals } from "@std/assert";
import {
  createTestHarness,
  fakeJwt,
  jsonResponse,
  sqlError,
  TEST_SUPABASE_URL,
} from "../_shared/testing/mod.ts";
import { handler, options, sameName } from "./handler.ts";
import { rateLimitKey } from "@stuco/core/constants/rate-limits.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const DEV1 = "d1d1d1d1-0000-4000-8000-000000000001";
const DEV2 = "d2d2d2d2-0000-4000-8000-000000000002";
const API = "https://api.stripe.com/v1";
const CLOSED_AT = "2027-10-01T09:30:00.123456+00:00";

function closeResult(overrides: Record<string, unknown> = {}) {
  return {
    replayed: false,
    business_id: BIZ,
    offers_ended: 4,
    cards_expired: 17,
    device_auth_user_ids: [DEV1, DEV2],
    stripe_subscription_ids: ["sub_1"],
    stripe_schedule_ids: ["sub_sched_1"],
    ...overrides,
  };
}

interface AuthAdmin {
  /** Auth users deleted through the admin API, with the Authorization header used. */
  readonly deleted: { id: string; authorization: string | null }[];
  /** Ids whose DELETE fails with a 500. */
  readonly fail: Set<string>;
  /** Ids Auth no longer knows (404). */
  readonly gone: Set<string>;
}

/**
 * The Supabase fake does not serve the Auth admin API, so it is answered here, in front of the
 * fetch stub. supabase-js deleteUser() reads the user first (GET), then deletes it.
 */
function stubAuthAdmin(): AuthAdmin {
  const auth: AuthAdmin = { deleted: [], fail: new Set(), gone: new Set() };
  const next = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const id = /\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/.exec(new URL(req.url).pathname)?.[1];
    if (id === undefined) return next(req);
    if (auth.gone.has(id)) {
      return Promise.resolve(
        jsonResponse(404, { code: 404, error_code: "user_not_found", msg: "User not found" }),
      );
    }
    if (req.method === "GET") {
      return Promise.resolve(
        jsonResponse(200, {
          id,
          aud: "authenticated",
          role: "authenticated",
          is_anonymous: true,
          app_metadata: {},
          user_metadata: {},
          created_at: new Date(0).toISOString(),
        }),
      );
    }
    if (auth.fail.has(id)) return Promise.resolve(jsonResponse(500, { code: 500, msg: "boom" }));
    auth.deleted.push({ id, authorization: req.headers.get("Authorization") });
    return Promise.resolve(jsonResponse(200, {}));
  };
  return auth;
}

interface Reauth {
  /** A token Auth accepts for `userId`, signed in by `method` `ageS` seconds ago. */
  issue(userId: string, ageS?: number, method?: string): string;
}

/**
 * The fake Auth does not know tokens with custom `amr` claims, so `GET /auth/v1/user` is
 * answered here for re-authentication tokens (like account-delete's tests).
 */
function stubReauth(): Reauth {
  const tokens = new Map<string, string>();
  const next = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? null;
    if (url.href === `${TEST_SUPABASE_URL}/auth/v1/user` && bearer !== null && tokens.has(bearer)) {
      return Promise.resolve(
        jsonResponse(200, { id: tokens.get(bearer), aud: "authenticated", role: "authenticated" }),
      );
    }
    return next(req);
  };
  return {
    issue(userId, ageS = 30, method = "otp") {
      const now = Math.floor(Date.now() / 1000);
      const token = fakeJwt({
        sub: userId,
        role: "authenticated",
        aal: "aal1",
        iat: now,
        exp: now + 3600,
        amr: [{ method, timestamp: now - ageS }],
      });
      tokens.set(token, userId);
      return token;
    },
  };
}

function setup(result: Record<string, unknown> = closeResult()) {
  const t = createTestHarness();
  const auth = stubAuthAdmin();
  const reauth = stubReauth();
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  const body = { ...adminBody, reauth_token: reauth.issue(owner.id) };
  t.db.setTable("businesses", [{ id: BIZ, display_name: "The Bath Bun", deleted_at: null }]);
  t.db.onRpc("svc_close_business", () => {
    const row = t.db.table("businesses")[0];
    if (row !== undefined) row["deleted_at"] ??= CLOSED_AT;
    return result;
  });
  t.db.onRpc("svc_sign_out_all", { sessions_revoked: 1, refresh_tokens_revoked: 1 });
  t.net.on("GET", `${API}/subscriptions/sub_1`, () =>
    jsonResponse(200, { id: "sub_1", object: "subscription", status: "active" }),
  );
  t.net.on("DELETE", `${API}/subscriptions/sub_1`, () =>
    jsonResponse(200, { id: "sub_1", object: "subscription", status: "canceled" }),
  );
  t.net.on("GET", `${API}/subscription_schedules/sub_sched_1`, () =>
    jsonResponse(200, { id: "sub_sched_1", object: "subscription_schedule", status: "not_started" }),
  );
  t.net.on("POST", `${API}/subscription_schedules/sub_sched_1/cancel`, () =>
    jsonResponse(200, { id: "sub_sched_1", object: "subscription_schedule", status: "canceled" }),
  );
  return { t, owner, auth, reauth, body };
}

/** Admins close without `reauth_token` (aal2 instead). */
const adminBody = { business_id: BIZ, confirm_name: "  the  bath BUN " };

function deviceDeletes(auth: AuthAdmin): string[] {
  return auth.deleted.map((d) => d.id);
}

/** Makes chosen requests fail before they reach the stubs (the stub routes match in order). */
function failing(match: (req: Request) => boolean, response: () => Response): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    return match(req) ? Promise.resolve(response()) : original(req);
  };
  return () => {
    globalThis.fetch = original;
  };
}

Deno.test("sameName: trimmed, whitespace-collapsed, case-insensitive; empty never matches", () => {
  assertEquals(sameName(" the  bath BUN", "The Bath Bun"), true);
  assertEquals(sameName("The Bath Bunn", "The Bath Bun"), false);
  assertEquals(sameName("", ""), false);
});

Deno.test(
  "business-close: owner closes; devices deleted, Stripe subscription and schedule cancelled",
  async () => {
    const { t, owner, auth, body } = setup();
    using _ = t;
    const res = await t.invoke(options, handler, { body, user: owner, client: "business-ios/1.0.0" });
    assertEquals(res.status, 200);
    assertEquals(res.data, {
      closed_at: new Date(CLOSED_AT).toISOString(),
      offers_ended: 4,
      devices_revoked: 2,
      cards_expired: 17,
      billing_cancelled: true,
    });
    const call = t.db.rpcCalls("svc_close_business")[0]!;
    assertEquals(call.args, { p_actor: owner.id, p_business: BIZ });
    assertEquals(call.role, "service");
    assertEquals(deviceDeletes(auth).sort(), [DEV1, DEV2]);
    for (const d of auth.deleted) assertEquals(d.authorization, "Bearer test-service-role-key");
    // Each device is signed out in SQL first (fn_integ #17), then its auth user deleted.
    const signOuts = t.db.rpcCalls("svc_sign_out_all");
    assertEquals(signOuts.map((c) => c.args["p_user"]).sort(), [DEV1, DEV2]);
    for (const c of signOuts) assertEquals(c.role, "service");
    const cancelSub = t.net.calls.find(
      (c) => c.method === "DELETE" && c.url.startsWith(`${API}/subscriptions/sub_1`),
    )!;
    assertEquals(cancelSub.headers.get("Idempotency-Key"), "stuco:close-sub:sub_1");
    assertEquals(new URL(cancelSub.url).searchParams.get("prorate"), "false");
    const cancelSched = t.net.calls.find(
      (c) => c.url === `${API}/subscription_schedules/sub_sched_1/cancel`,
    )!;
    assertEquals(cancelSched.headers.get("Idempotency-Key"), "stuco:close-sched:sub_sched_1");
  },
);

Deno.test("business-close: confirm_name must match before anything changes", async () => {
  const { t, owner, body } = setup();
  using _ = t;
  const res = await t.invoke(options, handler, {
    body: { ...body, confirm_name: "Bath Bun" },
    user: owner,
  });
  assertEquals([res.status, res.error?.code], [422, "confirmation_mismatch"]);
  assertEquals(t.db.rpcCalls("svc_close_business").length, 0);
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
});

Deno.test("business-close: missing business → not_found; SQL refusals pass through", async () => {
  {
    const { t, owner, body } = setup();
    using _ = t;
    t.db.setTable("businesses", []);
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals([res.status, res.error?.code], [404, "not_found"]);
    assertEquals(t.db.rpcCalls("svc_close_business").length, 0);
  }
  {
    const { t, owner, auth, body } = setup();
    using _ = t;
    t.db.onRpc("svc_close_business", () => {
      throw sqlError("not_allowed");
    });
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals([res.status, res.error?.code], [403, "not_allowed"]);
    assertEquals(deviceDeletes(auth).length + t.net.callsTo("api.stripe.com").length, 0);
  }
});

Deno.test(
  "business-close: a closing admin needs aal2 (mfa_required) before SQL runs; no reauth_token",
  async () => {
    {
      const { t } = setup();
      using _ = t;
      const admin = t.db.addUser({ adminRole: "support", aal: "aal1" });
      const res = await t.invoke(options, handler, { body: adminBody, user: admin });
      assertEquals([res.status, res.error?.code], [403, "mfa_required"]);
      assertEquals(t.db.rpcCalls("svc_close_business").length, 0);
    }
    {
      const { t } = setup();
      using _ = t;
      const admin = t.db.addUser({ adminRole: "super_admin", aal: "aal2" });
      const res = await t.invoke(options, handler, { body: adminBody, user: admin });
      assertEquals(res.status, 200);
      assertEquals(t.db.rpcCalls("svc_close_business")[0]?.args["p_actor"], admin.id);
      assertEquals(t.db.rateLimitHits.get(rateLimitKey("admin", admin.id)), 1);
    }
    {
      // Other admin roles are not a closing path: the owner path applies (re-authentication),
      // then SQL decides (here: not an owner).
      const { t, reauth } = setup();
      using _ = t;
      const admin = t.db.addUser({ adminRole: "sales", aal: "aal1" });
      t.db.onRpc("svc_close_business", () => {
        throw sqlError("not_allowed");
      });
      const res = await t.invoke(options, handler, {
        body: { ...adminBody, reauth_token: reauth.issue(admin.id) },
        user: admin,
      });
      assertEquals(res.error?.code, "not_allowed");
    }
  },
);

Deno.test(
  "business-close: already closed → replay; leftovers re-read from the tables and finished",
  async () => {
    const { t, owner, auth, body } = setup(
      closeResult({
        replayed: true,
        offers_ended: undefined,
        cards_expired: undefined,
        device_auth_user_ids: [],
        stripe_subscription_ids: [],
        stripe_schedule_ids: [],
      }),
    );
    using _ = t;
    t.db.setTable("businesses", [{ id: BIZ, display_name: "The Bath Bun", deleted_at: CLOSED_AT }]);
    t.db.setTable("subscriptions", [
      { business_id: BIZ, status: "active", stripe_subscription_id: "sub_1", stripe_schedule_id: null },
    ]);
    // 0022 RF-S7: a device whose auth user was already deleted keeps its row with a null id.
    t.db.setTable("staff_devices", [
      { business_id: BIZ, auth_user_id: DEV1 },
      { business_id: BIZ, auth_user_id: null },
    ]);
    // The subscription was already cancelled at Stripe: no second cancel.
    const restore = failing(
      (req) => req.method === "GET" && req.url === `${API}/subscriptions/sub_1`,
      () => jsonResponse(200, { id: "sub_1", object: "subscription", status: "canceled" }),
    );
    let res;
    try {
      res = await t.invoke(options, handler, { body, user: owner });
    } finally {
      restore();
    }
    assertEquals(res.status, 200);
    assertEquals(res.data, {
      closed_at: new Date(CLOSED_AT).toISOString(),
      offers_ended: 0,
      devices_revoked: 0,
      cards_expired: 0,
      billing_cancelled: false, // the subscription had already ended at Stripe: nothing cancelled now
    });
    assertEquals(deviceDeletes(auth), [DEV1]);
    assertEquals(t.net.calls.filter((c) => c.method === "DELETE" && c.url.startsWith(API)).length, 0);
  },
);

Deno.test(
  "business-close: a Stripe outage → 503 (not stored); the retry replays SQL and finishes the clean-up",
  async () => {
    const { t, owner, auth, body } = setup();
    using _ = t;
    const key = crypto.randomUUID();
    const restore = failing(
      (req) => req.url.includes("/subscription_schedules/sub_sched_1/cancel"),
      () =>
        jsonResponse(
          500,
          { error: { type: "api_error", message: "test" } },
          { "Stripe-Should-Retry": "false" },
        ),
    );
    let first;
    try {
      first = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
    } finally {
      restore();
    }
    assertEquals([first.status, first.error?.code], [503, "dependency_unavailable"]);
    // The other clean-ups still ran.
    assertEquals(deviceDeletes(auth).length, 2);

    // Second attempt: SQL now replays; the schedule is still on the live subscription row.
    t.db.onRpc(
      "svc_close_business",
      closeResult({
        replayed: true,
        device_auth_user_ids: [],
        stripe_subscription_ids: [],
        stripe_schedule_ids: [],
      }),
    );
    t.db.setTable("subscriptions", [
      { business_id: BIZ, status: "active", stripe_subscription_id: null, stripe_schedule_id: "sub_sched_1" },
    ]);
    t.db.setTable("staff_devices", []);
    const second = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
    assertEquals(second.status, 200);
    assertEquals(second.meta?.replayed, undefined);
    assertEquals(t.net.callsTo("/subscription_schedules/sub_sched_1/cancel").length, 1);
  },
);

Deno.test("business-close: an Auth admin failure → 503; a user already gone counts as done", async () => {
  {
    const { t, owner, auth, body } = setup(
      closeResult({ stripe_subscription_ids: [], stripe_schedule_ids: [] }),
    );
    using _ = t;
    auth.fail.add(DEV2);
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals([res.status, res.error?.code], [503, "dependency_unavailable"]);
    assertEquals(deviceDeletes(auth), [DEV1]);
    // Auth down or not, both devices' sessions are already gone (SQL sign-out).
    assertEquals(
      t.db.rpcCalls("svc_sign_out_all").map((c) => c.args["p_user"]),
      [DEV1, DEV2],
    );
  }
  {
    const { t, owner, auth, body } = setup(
      closeResult({ stripe_subscription_ids: [], stripe_schedule_ids: [] }),
    );
    using _ = t;
    auth.gone.add(DEV1);
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals(res.status, 200);
    assertEquals(deviceDeletes(auth), [DEV2]);
    assertEquals((res.data as { billing_cancelled: boolean }).billing_cancelled, false);
  }
});

Deno.test(
  "business-close: a failed SQL sign-out is a 503 (not stored), and every device is still handled",
  async () => {
    const { t, owner, auth, body } = setup(
      closeResult({ stripe_subscription_ids: [], stripe_schedule_ids: [] }),
    );
    using _ = t;
    t.db.onRpc("svc_sign_out_all", (args: Record<string, unknown>) => {
      if (args["p_user"] === DEV1) throw sqlError("dependency_unavailable");
      return { sessions_revoked: 1, refresh_tokens_revoked: 1 };
    });
    const res = await t.invoke(options, handler, { body, user: owner });
    assertEquals(res.status, 503);
    assertEquals(deviceDeletes(auth).sort(), [DEV1, DEV2]);
    assertEquals(t.db.idempotency.size, 0);
  },
);

Deno.test("business-close: auth, idempotency key, validation and replay", async () => {
  const { t, owner, body } = setup();
  using _ = t;
  assertEquals((await t.invoke(options, handler, { body })).status, 401);
  assertEquals(
    (await t.invoke(options, handler, { body, user: owner, idempotencyKey: null })).error?.code,
    "idempotency_key_required",
  );
  for (const bad of [{ business_id: BIZ }, { business_id: "x", confirm_name: "a" }]) {
    assertEquals(
      (await t.invoke(options, handler, { body: bad, user: owner })).error?.code,
      "validation_failed",
    );
  }
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  const again = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
  assertEquals([again.status, again.meta?.replayed], [200, true]);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_close_business").length, 1);
  t.logs.assertNotContains(owner.jwt, "The Bath Bun");
});

// ---------- Re-authentication (Appendix A5; billing-spec-02, billing-security-1) ----------

Deno.test("business-close: the owner path needs a fresh re-authentication before anything runs", async () => {
  const { t, owner, reauth } = setup();
  using _ = t;
  const other = t.db.addUser({ claim: { roles: ["business_user"] } });
  for (const reauth_token of [
    undefined, // missing
    reauth.issue(owner.id, 600), // signed in 10 minutes ago
    reauth.issue(owner.id, 30, "password_recovery"), // not a primary sign-in method
    reauth.issue(other.id), // someone else's fresh session
    fakeJwt({ sub: owner.id, amr: [{ method: "otp", timestamp: Math.floor(Date.now() / 1000) }] }), // Auth refuses it
  ]) {
    const res = await t.invoke(options, handler, { body: { ...adminBody, reauth_token }, user: owner });
    assertEquals([res.status, res.error?.code], [403, "reauth_required"]);
    assertEquals(res.error?.details, undefined);
  }
  assertEquals(t.db.rpcCalls("svc_close_business").length, 0);
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  t.logs.assertNotContains(owner.jwt);
});

Deno.test(
  "business-close: a refused re-authentication is not stored; the same key then succeeds",
  async () => {
    const { t, owner, body } = setup();
    using _ = t;
    const key = crypto.randomUUID();
    const refused = await t.invoke(options, handler, { body: adminBody, user: owner, idempotencyKey: key });
    assertEquals([refused.status, refused.error?.code], [403, "reauth_required"]);
    assertEquals(t.db.idempotency.size, 0);
    const res = await t.invoke(options, handler, { body, user: owner, idempotencyKey: key });
    assertEquals(res.status, 200);
    assertEquals(t.db.rpcCalls("svc_close_business").length, 1);
  },
);

Deno.test(
  "business-close: mfa_required is not stored; after stepping up to aal2 the same key succeeds",
  async () => {
    const { t } = setup();
    using _ = t;
    const aal1 = t.db.addUser({ adminRole: "support", aal: "aal1" });
    const aal2 = t.db.addUser({ id: aal1.id, adminRole: "support", aal: "aal2" });
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, { body: adminBody, user: aal1, idempotencyKey: key });
    assertEquals([first.status, first.error?.code], [403, "mfa_required"]);
    const second = await t.invoke(options, handler, { body: adminBody, user: aal2, idempotencyKey: key });
    assertEquals(second.status, 200);
    assertEquals(second.meta?.replayed, undefined);
    assertEquals(t.db.rpcCalls("svc_close_business")[0]?.args["p_actor"], aal1.id);
  },
);

Deno.test("business-close: billing_cancelled reports only what this call cancelled", async () => {
  const { t, owner, body } = setup();
  using _ = t;
  // Both Stripe objects had already ended (e.g. cancelled from the dashboard).
  const restore = failing(
    (req) => req.method === "GET" && req.url.startsWith(`${API}/subscription`),
    () => jsonResponse(200, { id: "x", object: "subscription", status: "canceled" }),
  );
  let res;
  try {
    res = await t.invoke(options, handler, { body, user: owner });
  } finally {
    restore();
  }
  assertEquals(res.status, 200);
  assertEquals((res.data as { billing_cancelled: boolean }).billing_cancelled, false);
  assertEquals(
    t.net.calls.filter((c) => c.url.startsWith(API) && c.method !== "GET").length,
    0,
    "nothing was cancelled",
  );
});
