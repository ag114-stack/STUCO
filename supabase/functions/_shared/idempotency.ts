// Edge-layer idempotency (API Part 1 §1.3, §1.6; CLAUDE.md rule 2).
//
// Every state-changing Edge Function wraps its action in withIdempotency():
//   1. `Idempotency-Key` is required, 16–128 printable ASCII characters (§1.3); otherwise
//      400 `idempotency_key_required`.
//   2. The request body is normalised (JSON with object keys sorted recursively) and hashed
//      with SHA-256.
//   3. `public.svc_idempotency_get(p_key, p_endpoint, p_user)` (0020_edge_harness.sql) looks the
//      key up for this function and caller:
//        - same caller, same body hash → the stored status and body, with meta.replayed = true;
//        - another caller's key, or a different body → 409 `idempotency_conflict`.
//   4. Otherwise the action runs and its final result is stored with
//      `public.svc_idempotency_put(…)`: successes and 4xx business errors only. 5xx errors and
//      transport-level refusals (auth, rate limit, upgrade, maintenance, the idempotency errors
//      themselves) are never stored, so a retry after them runs the action again.
// The SQL layer has its own idempotency (redemptions.idempotency_key per student, stamps.action_id;
// §1.6 "two layers on purpose"), which covers in-flight duplicates that both miss step 3.
//
// Replays use the current request's id and server time in `meta`; the stored body carries no
// request id.

import { z } from "zod";
import { HEADERS, isValidIdempotencyKey, type ErrorCode } from "@stuco/core/constants/index.ts";
import type { RequestContext } from "./context.ts";
import { sha256Hex } from "./crypto.ts";
import { rpc, serviceClient } from "./db.ts";
import { ApiError, errorBody, isServerError, toApiError } from "./errors.ts";
import type { Ok, SuccessStatus } from "./result.ts";
import { readJson } from "./validate.ts";

const PRINTABLE_ASCII = /^[\x21-\x7e]+$/;

/** Error codes never stored: retrying must re-run the request, not replay the refusal. */
const NOT_STORED: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  "idempotency_key_required",
  "idempotency_conflict",
  "unauthenticated",
  "mfa_required",
  "rate_limited",
  "upgrade_required",
  "maintenance",
]);

/** Reads and checks `Idempotency-Key`; throws 400 `idempotency_key_required`. */
export function requireIdempotencyKey(ctx: RequestContext): string {
  const key = ctx.req.headers.get(HEADERS.idempotencyKey);
  if (!isValidIdempotencyKey(key) || !PRINTABLE_ASCII.test(key)) {
    throw new ApiError("idempotency_key_required");
  }
  return key;
}

/** Deterministic JSON: object keys sorted recursively, arrays in order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .filter((k) => (value as Record<string, unknown>)[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`);
  return `{${entries.join(",")}}`;
}

/** SHA-256 hex of the normalised body (an empty body hashes as `null`). */
export function requestHash(body: unknown): Promise<string> {
  return sha256Hex(canonicalJson(body === undefined ? null : body));
}

const StoredError = z.object({
  code: z.string(),
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
  retry_after: z.number().int().nullable().optional(),
});

const StoredResponse = z.union([
  z.object({ data: z.unknown() }).strict(),
  z.object({ error: StoredError }).strict(),
]);

/** `svc_idempotency_get` result (0020): null, or this shape. */
const LookupResult = z
  .object({
    user_matches: z.boolean(),
    status_code: z.number().int().nullable(),
    response: z.unknown().nullable(),
    request_hash: z.string().nullable(),
  })
  .nullable();

type Lookup = z.output<typeof LookupResult>;

async function lookup(ctx: RequestContext, key: string, userId: string | null): Promise<Lookup> {
  const raw = await rpc(serviceClient(ctx), "svc_idempotency_get", {
    p_key: key,
    p_endpoint: ctx.functionName,
    p_user: userId,
  });
  const parsed = LookupResult.safeParse(raw);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_idempotency_get shape" });
  return parsed.data;
}

function isConflict(found: NonNullable<Lookup>, hash: string): boolean {
  return !found.user_matches || found.request_hash !== hash;
}

/** True when the stored response is a well-formed success (`{ data }` with a 2xx status). */
function winnerSucceeded(found: NonNullable<Lookup>): boolean {
  const stored = StoredResponse.safeParse(found.response);
  return (
    stored.success &&
    "data" in stored.data &&
    found.status_code !== null &&
    found.status_code >= 200 &&
    found.status_code < 300
  );
}

function replay(ctx: RequestContext, found: NonNullable<Lookup>): Ok {
  const stored = StoredResponse.safeParse(found.response);
  if (!stored.success || found.status_code === null) {
    throw new ApiError("internal_error", { cause: "stored idempotent response shape" });
  }
  ctx.log.replayed = true;
  if ("error" in stored.data) {
    const e = stored.data.error;
    throw new ApiError(e.code, {
      message: e.message,
      ...(e.details === undefined ? {} : { details: e.details }),
      ...(e.retry_after === undefined || e.retry_after === null ? {} : { retryAfter: e.retry_after }),
    });
  }
  const status: SuccessStatus =
    found.status_code === 201 || found.status_code === 202 ? found.status_code : 200;
  return { kind: "ok", status, data: stored.data.data, replayed: true, headers: {} };
}

async function store(
  ctx: RequestContext,
  key: string,
  userId: string | null,
  hash: string,
  status: number,
  response: unknown,
): Promise<boolean> {
  try {
    const stored = await rpc(serviceClient(ctx), "svc_idempotency_put", {
      p_key: key,
      p_endpoint: ctx.functionName,
      p_user: userId,
      p_request_hash: hash,
      p_status_code: status,
      p_response: response,
    });
    return stored === true;
  } catch {
    // The action has already happened: report its real result rather than a storage failure.
    // The SQL layer's own idempotency still protects a retry (§1.6, two layers).
    return true;
  }
}

export interface IdempotencyOptions {
  /** The verified caller (`auth.users.id`), or null for service callers. */
  readonly userId: string | null;
}

/**
 * Runs `action` at most once per (Idempotency-Key, function, caller, body). See the module
 * comment for the full contract. Validation of the body should happen inside `action` or
 * before this call; the hash covers the raw JSON body either way.
 */
export async function withIdempotency<T>(
  ctx: RequestContext,
  options: IdempotencyOptions,
  action: () => Promise<Ok<T>>,
): Promise<Ok<T | unknown>> {
  const key = requireIdempotencyKey(ctx);
  const hash = await requestHash(await readJson(ctx));

  const found = await lookup(ctx, key, options.userId);
  if (found !== null) {
    if (isConflict(found, hash)) throw new ApiError("idempotency_conflict");
    return replay(ctx, found);
  }

  let result: Ok<T>;
  try {
    result = await action();
  } catch (thrown) {
    const error = toApiError(thrown);
    if (!isServerError(error) && !NOT_STORED.has(error.code)) {
      const { status, body } = errorBody(error, ctx.requestId, ctx.audience);
      const { request_id: _omit, ...stored } = body.error;
      await store(ctx, key, options.userId, hash, status, { error: stored });
    }
    throw error;
  }

  const first = await store(ctx, key, options.userId, hash, result.status, { data: result.data ?? null });
  if (!first) {
    // A parallel request with the same key stored first. Another caller or body is a conflict.
    // Same caller and body: both ran through the SQL layer's idempotency, so only one action
    // happened, but this request's own result is the SQL replay of it (a later `server_time`,
    // reveal-code's `counted: false`, the RPC's `replayed: true`). Answer with the stored
    // original instead, exactly as a sequential retry would get it (§1.6: a duplicate key
    // returns the original result). A stored refusal is not used: this request's action
    // succeeded, and hiding a real success behind the other request's error would be worse.
    const winner = await lookup(ctx, key, options.userId);
    if (winner !== null && isConflict(winner, hash)) throw new ApiError("idempotency_conflict");
    if (winner !== null && winnerSucceeded(winner)) return replay(ctx, winner);
  }
  return result;
}
