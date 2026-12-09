// In-memory fake of the Supabase APIs the Edge harness uses, served through the fetch stub,
// so handlers keep calling the real supabase-js clients (`rpc()`, `serviceClient`,
// `requireUser`) and tests need no database or network.
//
//   const db = new FakeSupabase(net);                 // net = installFetchStub()
//   const student = db.addUser();                     // { id, jwt, … }; send jwt as Bearer
//   db.onRpc("redeem_offer", (args) => ({ redemption_id: "…" }));
//   db.onRpc("svc_assert_scanner", () => { throw sqlError("not_allowed"); });
//   db.rpcCalls("redeem_offer")[0]?.args            // { p_user: …, p_offer: … }
//
// What it serves:
//   - `GET  /auth/v1/user`            → the user registered for the Bearer token, or 401
//   - `POST /rest/v1/rpc/{fn}`        → the handler registered with onRpc(fn); built-ins for
//     svc_idempotency_claim/get/put/release (an in-memory store with pending claims, as 0021
//     §20B; `status: null` is a pending claim) and svc_hit_rate_limit (real counting)
//   - `GET  /rest/v1/{table}`         → rows set with setTable(), filtered by `col=eq.value`
//     and `limit`; app_config, feature_flags (seeded defaults) and admin_users are pre-filled
//   - `POST /realtime/v1/api/broadcast` → 202, messages recorded in `broadcasts` (service key
//     only); setBroadcastFailure(503) or setBroadcastFailure("network") simulates an outage
// An RPC with no handler answers PostgREST's "function not found" (→ 500 internal_error) and is
// recorded in `unhandledRpcs`, so a test fails loudly instead of passing on a missing stub.
// Each call records which key it used (`role`: service / user / anon) and the verified user,
// so tests can assert that svc_* calls went through the service client only.

import { FEATURE_FLAGS } from "@stuco/core/flags/index.ts";
import { resetAppConfigCache } from "../app-config.ts";
import { resetFlagCache } from "../flags.ts";
import type { AdminRole } from "@stuco/core/domain/enums.ts";
import type { StucoClaim } from "@stuco/core/domain/claims.ts";
import { jsonResponse, type FetchStub } from "./fetch.ts";
import { TEST_ANON_KEY, TEST_SERVICE_ROLE_KEY, TEST_SUPABASE_URL } from "./env.ts";

export type FakeRole = "service" | "user" | "anon" | "unknown";

export interface FakeCall {
  readonly kind: "rpc" | "select" | "auth";
  /** RPC function or table name (`user` for auth). */
  readonly name: string;
  readonly args: Record<string, unknown>;
  readonly role: FakeRole;
  /** The user whose JWT was sent, for user-scoped calls. */
  readonly userId: string | null;
}

/** A PostgREST error. Throw it from an onRpc handler to simulate a SQL error. */
export class SqlError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: string | null = null,
    readonly httpStatus = 400,
  ) {
    super(message);
    this.name = "SqlError";
  }
}

/** `raise exception '<code>' using errcode = 'P0001'`, optionally with JSON details. */
export function sqlError(code: string, details?: Record<string, unknown>): SqlError {
  return new SqlError("P0001", code, details === undefined ? null : JSON.stringify(details));
}

export type RpcHandler = (args: Record<string, unknown>, call: FakeCall) => unknown;

export interface TestUser {
  readonly id: string;
  /** Unsigned, well-formed JWT the fake Auth accepts. Send as `Authorization: Bearer`. */
  readonly jwt: string;
  readonly aal: "aal1" | "aal2";
  readonly isAnonymous: boolean;
}

export interface AddUserOptions {
  readonly id?: string;
  readonly aal?: "aal1" | "aal2";
  readonly isAnonymous?: boolean;
  /** The `stuco` claim (routing/logging only). */
  readonly claim?: Partial<StucoClaim>;
  /** Shortcut: also insert an active `admin_users` row with this role. */
  readonly adminRole?: AdminRole;
}

function base64url(value: unknown): string {
  return btoa(JSON.stringify(value)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Builds an unsigned JWT-shaped token (for the fake Auth only). */
export function fakeJwt(payload: Record<string, unknown>): string {
  return `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url(payload)}.fakesignature`;
}

/** A message received by the fake Realtime broadcast endpoint. */
export interface FakeBroadcast {
  readonly topic: string;
  readonly event: string;
  readonly payload: Record<string, unknown>;
  readonly private: boolean;
}

interface StoredIdempotency {
  readonly user: string | null;
  readonly hash: string;
  /** Null while the key is claimed by an in-flight request (0021 §20B). */
  readonly status: number | null;
  readonly response: unknown;
}

export class FakeSupabase {
  readonly calls: FakeCall[] = [];
  readonly unhandledRpcs: string[] = [];
  /** Hits per rate-limit key (svc_hit_rate_limit). */
  readonly rateLimitHits = new Map<string, number>();
  /** Stored idempotent responses, keyed `${endpoint}|${key}`. */
  readonly idempotency = new Map<string, StoredIdempotency>();
  /** Realtime messages accepted by the fake broadcast endpoint, in order. */
  readonly broadcasts: FakeBroadcast[] = [];
  /** Requests made to the broadcast endpoint (one per chunk), with the key role used. */
  readonly broadcastRequests: { readonly role: FakeRole; readonly count: number }[] = [];
  private broadcastFailure: number | "network" | null = null;

  private readonly rpcs = new Map<string, RpcHandler>();
  private readonly tables = new Map<string, Record<string, unknown>[]>();
  private readonly users = new Map<string, { user: TestUser; email: string | null }>();

  constructor(
    net: FetchStub,
    readonly baseUrl: string = TEST_SUPABASE_URL,
  ) {
    net.on(null, `${baseUrl}/`, (req, url) => this.handle(req, url));
    this.tables.set("app_config", [
      { app: "business", min_supported_version: "0.0.0", maintenance_mode: false, maintenance_message: null },
      { app: "student", min_supported_version: "0.0.0", maintenance_mode: false, maintenance_message: null },
      { app: "web", min_supported_version: "0.0.0", maintenance_mode: false, maintenance_message: null },
    ]);
    this.tables.set(
      "feature_flags",
      FEATURE_FLAGS.map((f) => ({
        key: f.key,
        enabled: f.seededDefault,
        rollout: {},
        description: f.description,
      })),
    );
    this.tables.set("admin_users", []);
    this.installBuiltins();
  }

  // ---------- Set-up ----------

  /** Registers (or replaces) the handler for an RPC. A non-function value is returned as is. */
  onRpc(fn: string, handler: RpcHandler): this;
  onRpc(fn: string, value: unknown): this;
  onRpc(fn: string, handler: unknown): this {
    this.rpcs.set(fn, typeof handler === "function" ? (handler as RpcHandler) : () => handler);
    return this;
  }

  /** Replaces a table's rows. */
  setTable(name: string, rows: Record<string, unknown>[]): this {
    this.tables.set(name, rows);
    this.resetCaches();
    return this;
  }

  table(name: string): Record<string, unknown>[] {
    return this.tables.get(name) ?? [];
  }

  /** Sets a feature flag or kill switch (`enabled` column). */
  setFlag(key: string, enabled: boolean): this {
    const rows = this.table("feature_flags").filter((r) => r["key"] !== key);
    this.tables.set("feature_flags", [...rows, { key, enabled, rollout: {}, description: "test" }]);
    this.resetCaches();
    return this;
  }

  /** Puts one app (or all apps) into maintenance. */
  setMaintenance(app: "student" | "business" | "web" | "all", message: string | null = null): this {
    for (const row of this.table("app_config")) {
      if (app === "all" || row["app"] === app) {
        row["maintenance_mode"] = true;
        row["maintenance_message"] = message;
      }
    }
    this.resetCaches();
    return this;
  }

  /** Registers a user the fake Auth will accept, and returns its token. */
  addUser(options: AddUserOptions = {}): TestUser {
    const id = options.id ?? crypto.randomUUID();
    const aal = options.aal ?? "aal1";
    const isAnonymous = options.isAnonymous ?? false;
    const claim =
      options.claim === undefined && options.adminRole === undefined
        ? undefined
        : {
            roles: [],
            admin_role: options.adminRole ?? null,
            staff: null,
            partner_ids: [],
            ...options.claim,
          };
    const now = Math.floor(Date.now() / 1000);
    const jwt = fakeJwt({
      sub: id,
      role: "authenticated",
      aal,
      is_anonymous: isAnonymous,
      iat: now,
      exp: now + 3600,
      ...(claim === undefined ? {} : { stuco: claim }),
    });
    const user: TestUser = { id, jwt, aal, isAnonymous };
    this.users.set(jwt, { user, email: isAnonymous ? null : `user-${id.slice(0, 8)}@example.test` });
    if (options.adminRole !== undefined) this.addAdmin(id, options.adminRole);
    return user;
  }

  /** Makes the broadcast endpoint answer `status` (or fail like a network error); null restores it. */
  setBroadcastFailure(failure: number | "network" | null): this {
    this.broadcastFailure = failure;
    return this;
  }

  /** Makes Auth reject a user's token from now on (signed out, deleted). */
  revokeUser(user: TestUser): this {
    this.users.delete(user.jwt);
    return this;
  }

  /** Inserts an `admin_users` row. */
  addAdmin(userId: string, role: AdminRole, active = true): this {
    this.tables.set("admin_users", [
      ...this.table("admin_users").filter((r) => r["user_id"] !== userId),
      { user_id: userId, role, active, created_at: new Date().toISOString() },
    ]);
    return this;
  }

  /** Flag and app_config reads are cached per worker; a test change must be seen at once. */
  private resetCaches(): void {
    resetFlagCache();
    resetAppConfigCache();
  }

  // ---------- Assertions ----------

  /** Recorded calls of one RPC. */
  rpcCalls(fn: string): FakeCall[] {
    return this.calls.filter((c) => c.kind === "rpc" && c.name === fn);
  }

  /** Names of the RPCs called, in order (built-ins included). */
  rpcNames(): string[] {
    return this.calls.filter((c) => c.kind === "rpc").map((c) => c.name);
  }

  // ---------- Serving ----------

  private roleOf(req: Request): { role: FakeRole; userId: string | null } {
    const apikey = req.headers.get("apikey");
    const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? null;
    if (apikey === TEST_SERVICE_ROLE_KEY && bearer === TEST_SERVICE_ROLE_KEY)
      return { role: "service", userId: null };
    if (apikey === TEST_ANON_KEY && bearer !== null && bearer !== TEST_ANON_KEY) {
      return { role: "user", userId: this.users.get(bearer)?.user.id ?? null };
    }
    if (apikey === TEST_ANON_KEY) return { role: "anon", userId: null };
    return { role: "unknown", userId: null };
  }

  private async handle(req: Request, url: URL): Promise<Response> {
    const path = url.pathname;
    const { role, userId } = this.roleOf(req);
    if (path === "/auth/v1/user" && req.method === "GET") {
      const bearer = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";
      const found = this.users.get(bearer);
      this.calls.push({ kind: "auth", name: "user", args: {}, role, userId: found?.user.id ?? null });
      if (found === undefined) {
        return jsonResponse(401, { code: 401, error_code: "bad_jwt", msg: "invalid JWT" });
      }
      return jsonResponse(200, {
        id: found.user.id,
        aud: "authenticated",
        role: "authenticated",
        email: found.email ?? undefined,
        is_anonymous: found.user.isAnonymous,
        app_metadata: {},
        user_metadata: {},
        created_at: new Date(0).toISOString(),
      });
    }
    if (path === "/realtime/v1/api/broadcast" && req.method === "POST") {
      const body = (await req.json()) as { messages?: FakeBroadcast[] };
      const messages = Array.isArray(body.messages) ? body.messages : [];
      this.broadcastRequests.push({ role, count: messages.length });
      if (this.broadcastFailure === "network") throw new TypeError("fake: realtime unreachable");
      if (this.broadcastFailure !== null)
        return jsonResponse(this.broadcastFailure, { message: "fake failure" });
      if (role !== "service") return jsonResponse(401, { message: "service key required" });
      this.broadcasts.push(...messages);
      return new Response(null, { status: 202 });
    }
    const rpc = /^\/rest\/v1\/rpc\/([a-z0-9_]+)$/.exec(path);
    if (rpc !== null && req.method === "POST") {
      const name = rpc[1] as string;
      const text = await req.text();
      const args = (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>;
      const call: FakeCall = { kind: "rpc", name, args, role, userId };
      this.calls.push(call);
      if (role === "unknown") return jsonResponse(401, { code: "PGRST301", message: "bad key" });
      const handler = this.rpcs.get(name);
      if (handler === undefined) {
        this.unhandledRpcs.push(name);
        return jsonResponse(404, {
          code: "PGRST202",
          message: `fake: no handler for rpc ${name}`,
          details: null,
        });
      }
      try {
        const result = await handler(args, call);
        return jsonResponse(200, result === undefined ? null : result);
      } catch (error) {
        if (error instanceof SqlError) {
          return jsonResponse(error.httpStatus, {
            code: error.code,
            message: error.message,
            details: error.details,
            hint: null,
          });
        }
        throw error;
      }
    }
    const table = /^\/rest\/v1\/([a-z0-9_]+)$/.exec(path);
    if (table !== null && req.method === "GET") {
      const name = table[1] as string;
      const filters: Record<string, unknown> = {};
      let rows = this.table(name);
      for (const [key, value] of url.searchParams) {
        if (key === "select" || key === "order") continue;
        if (key === "limit") continue;
        filters[key] = value;
        if (value.startsWith("eq.")) {
          const wanted = value.slice(3);
          rows = rows.filter((r) => String(r[key]) === wanted);
        }
      }
      const limit = Number(url.searchParams.get("limit") ?? "NaN");
      if (Number.isInteger(limit)) rows = rows.slice(0, limit);
      this.calls.push({ kind: "select", name, args: filters, role, userId });
      if (role === "unknown") return jsonResponse(401, { code: "PGRST301", message: "bad key" });
      if ((req.headers.get("Accept") ?? "").includes("vnd.pgrst.object")) {
        if (rows.length !== 1) {
          return jsonResponse(406, {
            code: "PGRST116",
            message: "JSON object requested, multiple (or no) rows returned",
          });
        }
        return jsonResponse(200, rows[0]);
      }
      return jsonResponse(200, rows);
    }
    return jsonResponse(404, { code: "PGRST000", message: `fake: unsupported ${req.method} ${path}` });
  }

  private installBuiltins(): void {
    this.onRpc("svc_idempotency_get", (args: Record<string, unknown>) => {
      const found = this.idempotency.get(`${String(args["p_endpoint"])}|${String(args["p_key"])}`);
      if (found === undefined) return null;
      return {
        user_matches: found.user === (args["p_user"] ?? null),
        status_code: found.status,
        response: found.response,
        request_hash: found.hash,
      };
    });
    this.onRpc("svc_idempotency_claim", (args: Record<string, unknown>) => {
      const key = `${String(args["p_endpoint"])}|${String(args["p_key"])}`;
      const user = (args["p_user"] as string | null) ?? null;
      const found = this.idempotency.get(key);
      if (found === undefined) {
        this.idempotency.set(key, {
          user,
          hash: String(args["p_request_hash"]),
          status: null,
          response: null,
        });
        return { claimed: true };
      }
      if (found.user !== user) {
        return {
          claimed: false,
          user_matches: false,
          pending: false,
          status_code: null,
          response: null,
          request_hash: null,
        };
      }
      return {
        claimed: false,
        user_matches: true,
        pending: found.status === null,
        status_code: found.status,
        response: found.response,
        request_hash: found.hash,
      };
    });
    this.onRpc("svc_idempotency_put", (args: Record<string, unknown>) => {
      const key = `${String(args["p_endpoint"])}|${String(args["p_key"])}`;
      const user = (args["p_user"] as string | null) ?? null;
      const hash = String(args["p_request_hash"]);
      const found = this.idempotency.get(key);
      const ownClaim =
        found !== undefined && found.status === null && found.user === user && found.hash === hash;
      if (found !== undefined && !ownClaim) return false;
      this.idempotency.set(key, {
        user,
        hash,
        status: Number(args["p_status_code"]),
        response: args["p_response"],
      });
      return true;
    });
    this.onRpc("svc_idempotency_release", (args: Record<string, unknown>) => {
      const key = `${String(args["p_endpoint"])}|${String(args["p_key"])}`;
      const found = this.idempotency.get(key);
      const own =
        found !== undefined &&
        found.status === null &&
        found.user === ((args["p_user"] as string | null) ?? null) &&
        found.hash === String(args["p_request_hash"]);
      if (own) this.idempotency.delete(key);
      return own;
    });
    this.onRpc("svc_hit_rate_limit", (args: Record<string, unknown>) => {
      const key = String(args["p_key"]);
      const hits = (this.rateLimitHits.get(key) ?? 0) + 1;
      this.rateLimitHits.set(key, hits);
      return hits <= Number(args["p_max"]);
    });
  }
}
