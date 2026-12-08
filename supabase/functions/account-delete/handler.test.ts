// Unit tests for `account-delete` (API Part 1 §4.9; Appendix A4; security correction 3.4;
// Stage F review auth-spec-01, auth-security-3).
//
// The harness fake serves `GET /auth/v1/user` for users it created, but not Auth's
// `POST /logout` or tokens with custom `amr` claims, so `interceptAuth` wraps the stubbed fetch
// for those two Auth routes only. Everything else still goes to the fake (no network).
//
// The logout stub behaves as GoTrue does: a successful `scope=global` logout revokes EVERY
// session of the user (fake-Auth users and reauth tokens alike, so later `getUser` calls with
// them fail), and a token whose own session has gone is refused (403) without revoking anything.

import { assert, assertEquals } from "@std/assert";
import {
  createTestHarness,
  fakeJwt,
  jsonResponse,
  sqlError,
  TEST_SUPABASE_URL,
  type TestHarness,
  type TestUser,
} from "../_shared/testing/mod.ts";
import { handler, latestSignInAt, options, REAUTH_MAX_AGE_S } from "./handler.ts";

interface LogoutCall {
  readonly scope: string | null;
  readonly bearer: string | null;
  readonly apikey: string | null;
}

interface AuthIntercept extends Disposable {
  readonly logouts: LogoutCall[];
  /** Status every logout answers with when not 204 (simulates Auth failing). */
  logoutStatus: number;
  /** Tokens whose own session has ended: logout answers 403 and revokes nothing. */
  readonly sessionGone: Set<string>;
  /** Registers a reauth token Auth will accept for `userId`. */
  addReauth(userId: string, amr: readonly { method: string; timestamp: number }[], sub?: string): string;
  /** Lets a global logout revoke this fake-Auth user's token too. */
  track(user: TestUser): void;
}

function interceptAuth(t: TestHarness, order: string[] = []): AuthIntercept {
  const inner = globalThis.fetch;
  const tokens = new Map<string, string>();
  const tracked: TestUser[] = [];
  const state: AuthIntercept = {
    logouts: [],
    logoutStatus: 204,
    sessionGone: new Set<string>(),
    addReauth(userId, amr, sub = userId) {
      const now = Math.floor(Date.now() / 1000);
      const token = fakeJwt({ sub, role: "authenticated", aal: "aal1", iat: now, exp: now + 3600, amr });
      tokens.set(token, userId);
      return token;
    },
    track(user) {
      tracked.push(user);
    },
    [Symbol.dispose]() {
      globalThis.fetch = inner;
    },
  };
  const revokeAll = (bearer: string | null): boolean => {
    const userId =
      (bearer === null ? undefined : tokens.get(bearer)) ?? tracked.find((u) => u.jwt === bearer)?.id;
    if (userId === undefined) return false;
    for (const [token, owner] of tokens) if (owner === userId) tokens.delete(token);
    for (const user of tracked) if (user.id === userId) t.db.revokeUser(user);
    return true;
  };
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? null;
    if (url.href.startsWith(`${TEST_SUPABASE_URL}/auth/v1/logout`) && req.method === "POST") {
      order.push("logout");
      state.logouts.push({ scope: url.searchParams.get("scope"), bearer, apikey: req.headers.get("apikey") });
      let status = state.logoutStatus;
      if (status === 204 && bearer !== null && state.sessionGone.has(bearer)) status = 403;
      if (status === 204 && !revokeAll(bearer)) status = 401;
      return Promise.resolve(
        status === 204
          ? new Response(null, { status: 204 })
          : jsonResponse(status, { code: status, error_code: "session_not_found", msg: "auth error" }),
      );
    }
    if (url.pathname === "/auth/v1/user" && bearer !== null && tokens.has(bearer)) {
      return Promise.resolve(
        jsonResponse(200, { id: tokens.get(bearer), aud: "authenticated", role: "authenticated" }),
      );
    }
    if (url.pathname.startsWith("/rest/v1/rpc/svc_request_account_deletion")) order.push("rpc");
    return inner(req);
  };
  return state;
}

const nowS = () => Math.floor(Date.now() / 1000);

function setup(t: TestHarness, auth: AuthIntercept): { user: TestUser; reauth: string } {
  const user = t.db.addUser({ claim: { roles: ["student"] } });
  auth.track(user);
  t.db.onRpc("svc_request_account_deletion", { status: "pending_deletion" });
  const reauth = auth.addReauth(user.id, [{ method: "otp", timestamp: nowS() - 30 }]);
  return { user, reauth };
}

Deno.test("account-delete: schedules deletion, then signs out every device", async () => {
  using t = createTestHarness();
  const order: string[] = [];
  using auth = interceptAuth(t, order);
  const { user, reauth } = setup(t, auth);

  const res = await t.invoke(options, handler, {
    body: { reason: "Graduated and moving away", reauth_token: reauth },
    user,
  });

  assertEquals(res.status, 200);
  assertEquals(res.data, { status: "pending_deletion" });
  const call = t.db.rpcCalls("svc_request_account_deletion")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_user: user.id });
  assertEquals(auth.logouts.length, 1);
  assertEquals(auth.logouts[0]?.scope, "global");
  assertEquals(auth.logouts[0]?.bearer, user.jwt);
  assertEquals(order, ["rpc", "logout"]);
  assertEquals(res.logLine?.["entity_id"], user.id);
  t.logs.assertNotContains(reauth, user.jwt, "Graduated");
});

Deno.test("account-delete: provider (oauth) and magic-link sign-ins count as re-authentication", async () => {
  for (const method of ["oauth", "magiclink"]) {
    using t = createTestHarness();
    using auth = interceptAuth(t);
    const user = t.db.addUser();
    auth.track(user);
    t.db.onRpc("svc_request_account_deletion", { status: "pending_deletion" });
    const reauth = auth.addReauth(user.id, [
      { method: "otp", timestamp: nowS() - 86_400 },
      { method, timestamp: nowS() - 10 },
    ]);
    const res = await t.invoke(options, handler, { body: { reauth_token: reauth }, user });
    assertEquals(res.status, 200, method);
  }
});

Deno.test("account-delete: the caller's own fresh token is accepted as reauth_token", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const user = t.db.addUser();
  t.db.onRpc("svc_request_account_deletion", { status: "pending_deletion" });
  const fresh = auth.addReauth(user.id, [{ method: "otp", timestamp: nowS() }]);
  const res = await t.invoke(options, handler, { body: { reauth_token: fresh }, user: fresh });
  assertEquals(res.status, 200);
  assertEquals(auth.logouts[0]?.bearer, fresh);
});

Deno.test(
  "account-delete: stale, foreign, refreshed-only or unverifiable re-authentication is refused",
  async () => {
    using t = createTestHarness();
    using auth = interceptAuth(t);
    const user = t.db.addUser();
    const other = t.db.addUser();
    t.db.onRpc("svc_request_account_deletion", { status: "pending_deletion" });

    const refused = [
      // Older than 5 minutes.
      auth.addReauth(user.id, [{ method: "otp", timestamp: nowS() - REAUTH_MAX_AGE_S - 5 }]),
      // Another user's fresh sign-in.
      auth.addReauth(other.id, [{ method: "otp", timestamp: nowS() }]),
      // Auth says one user, the token's subject another.
      auth.addReauth(user.id, [{ method: "otp", timestamp: nowS() }], other.id),
      // Only a refresh / anonymous / password / second factor: not a fresh OTP or provider login.
      auth.addReauth(user.id, [
        { method: "token_refresh", timestamp: nowS() },
        { method: "anonymous", timestamp: nowS() },
        { method: "password", timestamp: nowS() },
        { method: "totp", timestamp: nowS() },
      ]),
      // No amr at all.
      auth.addReauth(user.id, []),
      // Signed in "in the future" beyond the clock-skew allowance.
      auth.addReauth(user.id, [{ method: "otp", timestamp: nowS() + 600 }]),
      // Well-formed but unknown to Auth (expired, forged or signed out).
      fakeJwt({ sub: user.id, amr: [{ method: "otp", timestamp: nowS() }] }),
    ];
    for (const reauth_token of refused) {
      const res = await t.invoke(options, handler, { body: { reauth_token }, user });
      assertEquals(res.status, 422);
      assertEquals(res.error?.code, "validation_failed");
      assert("reauth_token" in (res.error?.details?.["fields"] as Record<string, string>));
    }
    assertEquals(t.db.rpcCalls("svc_request_account_deletion").length, 0);
    assertEquals(auth.logouts.length, 0);
    // Refusals happen before the idempotency layer: nothing stored.
    assertEquals(t.db.idempotency.size, 0);
  },
);

Deno.test("account-delete: a refused re-authentication can be retried with the same key", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  const stale = auth.addReauth(user.id, [{ method: "otp", timestamp: nowS() - 3600 }]);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: { reauth_token: stale },
    user,
    idempotencyKey: key,
  });
  assertEquals(first.status, 422);
  const retry = await t.invoke(options, handler, {
    body: { reauth_token: reauth },
    user,
    idempotencyKey: key,
  });
  assertEquals(retry.status, 200);
});

Deno.test("account-delete: body validation (reason ≤ 500, reauth_token required)", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  for (const bad of [{}, { reauth_token: "not-a-jwt" }, { reauth_token: reauth, reason: "x".repeat(501) }]) {
    const res = await t.invoke(options, handler, { body: bad, user });
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "validation_failed");
  }
  assertEquals(t.db.rpcCalls("svc_request_account_deletion").length, 0);
});

Deno.test("account-delete: no session is 401 before anything else", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { reauth } = setup(t, auth);
  const res = await t.invoke(options, handler, { body: { reauth_token: reauth } });
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.db.rpcCalls("svc_request_account_deletion").length, 0);
});

Deno.test("account-delete: the last owner of a live business is refused and stays signed in", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  t.db.onRpc("svc_request_account_deletion", () => {
    throw sqlError("last_owner");
  });
  const res = await t.invoke(options, handler, { body: { reauth_token: reauth }, user });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "last_owner");
  assertEquals(auth.logouts.length, 0);
});

Deno.test("account-delete: no deletable profile is 404 and nobody is signed out", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  t.db.onRpc("svc_request_account_deletion", () => {
    throw sqlError("not_found");
  });
  t.db.setTable("profiles", [{ id: user.id, status: "banned" }]);
  const res = await t.invoke(options, handler, { body: { reauth_token: reauth }, user });
  assertEquals(res.status, 404);
  assertEquals(res.error?.code, "not_found");
  assertEquals(auth.logouts.length, 0);
});

Deno.test(
  "account-delete: Auth down after the request → 503; the retry signs out without re-requesting",
  async () => {
    using t = createTestHarness();
    using auth = interceptAuth(t);
    const { user, reauth } = setup(t, auth);
    let pending = false;
    t.db.onRpc("svc_request_account_deletion", () => {
      if (pending) throw sqlError("not_found");
      pending = true;
      t.db.setTable("profiles", [{ id: user.id, status: "pending_deletion" }]);
      return { status: "pending_deletion" };
    });
    const key = crypto.randomUUID();

    auth.logoutStatus = 503;
    const first = await t.invoke(options, handler, {
      body: { reauth_token: reauth },
      user,
      idempotencyKey: key,
    });
    assertEquals(first.status, 503);
    assertEquals(first.error?.code, "dependency_unavailable");
    assertEquals(t.db.idempotency.size, 0);

    auth.logoutStatus = 204;
    const retry = await t.invoke(options, handler, {
      body: { reauth_token: reauth },
      user,
      idempotencyKey: key,
    });
    assertEquals(retry.status, 200);
    assertEquals(retry.data, { status: "pending_deletion" });
    assertEquals(auth.logouts.length, 2);
    // The profile was read with the service client to confirm the earlier request.
    assertEquals(t.db.calls.find((c) => c.kind === "select" && c.name === "profiles")?.role, "service");
  },
);

Deno.test("account-delete: every session is revoked, so later calls with either token are 401", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  const res = await t.invoke(options, handler, { body: { reauth_token: reauth }, user });
  assertEquals(res.status, 200);
  for (const token of [user.jwt, reauth]) {
    const after = await t.invoke(options, handler, { body: { reauth_token: reauth }, user: token });
    assertEquals(after.status, 401);
  }
});

Deno.test(
  "account-delete: the caller's session gone before sign-out → the reauth session signs out everywhere",
  async () => {
    using t = createTestHarness();
    using auth = interceptAuth(t);
    const { user, reauth } = setup(t, auth);
    // GoTrue answers 403 session_not_found for the caller's token and revokes nothing.
    auth.sessionGone.add(user.jwt);
    const res = await t.invoke(options, handler, { body: { reauth_token: reauth }, user });
    assertEquals(res.status, 200);
    assertEquals(
      auth.logouts.map((l) => [l.bearer, l.scope]),
      [
        [user.jwt, "global"],
        [reauth, "global"],
      ],
    );
    // The second logout really revoked the user's other sessions.
    const after = await t.invoke(options, handler, { body: { reauth_token: reauth }, user: reauth });
    assertEquals(after.status, 401);
  },
);

Deno.test(
  "account-delete: no usable session for sign-out → 503, not stored, and the retry signs out",
  async () => {
    using t = createTestHarness();
    using auth = interceptAuth(t);
    const { user, reauth } = setup(t, auth);
    let pending = false;
    t.db.onRpc("svc_request_account_deletion", () => {
      if (pending) throw sqlError("not_found");
      pending = true;
      t.db.setTable("profiles", [{ id: user.id, status: "pending_deletion" }]);
      return { status: "pending_deletion" };
    });
    const key = crypto.randomUUID();
    auth.sessionGone.add(user.jwt);
    auth.sessionGone.add(reauth);
    const first = await t.invoke(options, handler, {
      body: { reauth_token: reauth },
      user,
      idempotencyKey: key,
    });
    assertEquals(first.status, 503);
    assertEquals(first.error?.code, "dependency_unavailable");
    assertEquals(auth.logouts.length, 2);
    assertEquals(t.db.idempotency.size, 0);

    // The sessions recover (or the student signs in again): the retry signs everyone out.
    auth.sessionGone.clear();
    const retry = await t.invoke(options, handler, {
      body: { reauth_token: reauth },
      user,
      idempotencyKey: key,
    });
    assertEquals(retry.status, 200);
    assertEquals(t.db.rpcCalls("svc_request_account_deletion").length, 2);
  },
);

Deno.test(
  "account-delete: a retry after a dropped 200 is 401 (sessions revoked); a new sign-in re-confirms",
  async () => {
    using t = createTestHarness();
    using auth = interceptAuth(t);
    const { user, reauth } = setup(t, auth);
    let pending = false;
    t.db.onRpc("svc_request_account_deletion", () => {
      if (pending) throw sqlError("not_found");
      pending = true;
      t.db.setTable("profiles", [{ id: user.id, status: "pending_deletion" }]);
      return { status: "pending_deletion" };
    });
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, {
      body: { reauth_token: reauth },
      user,
      idempotencyKey: key,
    });
    assertEquals(first.status, 200);
    assertEquals(t.db.idempotency.size, 1);

    // Same key, same body: the session it authenticates with was revoked by the first call, so
    // the stored response cannot be reached. 401 means "done" for this endpoint (auth-spec-01).
    const replay = await t.invoke(options, handler, {
      body: { reauth_token: reauth },
      user,
      idempotencyKey: key,
    });
    assertEquals(replay.status, 401);
    assertEquals(replay.error?.code, "unauthenticated");
    assertEquals(t.db.rpcCalls("svc_request_account_deletion").length, 1);
    assertEquals(auth.logouts.length, 1);

    // After signing in again (fresh OTP), repeating with a new key answers 200 from the profile
    // row and signs out again; no second deletion is requested.
    const back = t.db.addUser({ id: user.id });
    auth.track(back);
    const fresh = auth.addReauth(user.id, [{ method: "otp", timestamp: nowS() }]);
    const again = await t.invoke(options, handler, { body: { reauth_token: fresh }, user: back });
    assertEquals(again.status, 200);
    assertEquals(again.data, { status: "pending_deletion" });
    assertEquals(auth.logouts.length, 2);

    const missing = await t.invoke(options, handler, {
      body: { reauth_token: fresh },
      user: back,
      idempotencyKey: null,
    });
    assertEquals(missing.status, 401); // the new sessions were revoked too
  },
);

Deno.test("account-delete: Idempotency-Key is required", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  const res = await t.invoke(options, handler, {
    body: { reauth_token: reauth },
    user,
    idempotencyKey: null,
  });
  assertEquals(res.status, 400);
  assertEquals(res.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_request_account_deletion").length, 0);
});

Deno.test("account-delete: a stored business refusal replays while the session lives", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  t.db.onRpc("svc_request_account_deletion", () => {
    throw sqlError("last_owner");
  });
  const key = crypto.randomUUID();
  await t.invoke(options, handler, { body: { reauth_token: reauth }, user, idempotencyKey: key });
  const replay = await t.invoke(options, handler, {
    body: { reauth_token: reauth },
    user,
    idempotencyKey: key,
  });
  assertEquals(replay.error?.code, "last_owner");
  assertEquals(replay.logLine?.["replayed"], true);
  assertEquals(t.db.rpcCalls("svc_request_account_deletion").length, 1);
});

Deno.test("account-delete: an unexpected RPC shape is 500 and nobody is signed out", async () => {
  using t = createTestHarness();
  using auth = interceptAuth(t);
  const { user, reauth } = setup(t, auth);
  t.db.onRpc("svc_request_account_deletion", { status: "active" });
  const res = await t.invoke(options, handler, { body: { reauth_token: reauth }, user });
  assertEquals(res.status, 500);
  assertEquals(auth.logouts.length, 0);
});

Deno.test("account-delete: latestSignInAt reads only fresh primary sign-ins", () => {
  assertEquals(latestSignInAt(null), null);
  assertEquals(latestSignInAt({ sub: "u" }), null);
  assertEquals(latestSignInAt({ sub: "u", amr: ["otp", { method: "otp" }] }), null);
  assertEquals(
    latestSignInAt({
      sub: "u",
      amr: [
        { method: "otp", timestamp: 100 },
        { method: "oauth", timestamp: 300 },
        { method: "token_refresh", timestamp: 900 },
      ],
    }),
    300,
  );
});
