// Edge-layer idempotency (API Part 1 §1.3, §1.6; CLAUDE.md rule 2).
//
// Every state-changing Edge Function wraps its action in withIdempotency():
//   1. `Idempotency-Key` is required, 16–128 printable ASCII characters (§1.3); otherwise
//      400 `idempotency_key_required`.
//   2. The request body is normalised (JSON with object keys sorted recursively) and hashed
//      with SHA-256.
//   3. The key is CLAIMED before the action runs: `public.svc_idempotency_claim(p_key,
//      p_endpoint, p_user, p_request_hash)` (0021 §20B) inserts a pending row for this function
//      and caller, or returns the row that is already there:
//        - same caller, same body hash, final row → the stored status and body, with
//          meta.replayed = true (stored errors too: same status, same body, plus meta);
//        - another caller's key, or a different body → 409 `idempotency_conflict`;
//        - same caller and body, still pending (an in-flight duplicate) → this request waits,
//          re-claiming every IDEMPOTENCY_WAIT.stepMs, and answers with the first request's stored
//          result once it lands (or runs the action itself if the first request released the
//          key). After IDEMPOTENCY_WAIT.totalMs it is refused with 409 `idempotency_conflict`,
//          `details.in_progress = true` and Retry-After, never stored: the client retries with
//          the SAME key. The action never runs twice in parallel for one key, whatever the
//          SQL underneath does (most wrapped actions have no SQL-level key of their own).
//   4. The action's final result completes the claim with `public.svc_idempotency_put(…)`:
//      successes and 4xx business errors only, with every timestamp normalised to UTC `Z`
//      first (D75), so a replay is byte-for-byte the first answer. After a 5xx or a
//      transport-level refusal (auth, re-authentication, rate limit, upgrade, maintenance,
//      payload too large, the idempotency errors themselves) the claim is released with
//      `public.svc_idempotency_release(…)`, so a retry runs the action again. A claim left by a
//      crashed worker goes stale after IDEMPOTENCY_STALE_CLAIM_SECONDS (5 minutes, enforced in
//      SQL, 0021 §20B) and is taken over by the next request with the key.
//   5. Scope (D75; API Part 1 §1.6; integration ruling R9). Signed-in callers pass
//      `{ userId }`: the key is stored against the verified caller. Guest endpoints pass
//      `{ guest: true }`: the scope is an HMAC (RATE_LIMIT_IP_SALT) of the
//      `X-Stuco-Installation` header when it is valid, otherwise of the salted IP hash, and the
//      stored key is `"g1." + sha256(scope + "\n" + key)` with `p_user = null`. Two guests
//      sending the same key are therefore isolated, and the raw installation id or IP address
//      is never stored, logged or sent to SQL.
// The SQL layer keeps its own idempotency (redemptions.idempotency_key per student,
// stamps.action_id, offers.client_ref, branches.client_ref; §1.6 "two layers on purpose") for
// retries after a lost store or a stale claim.
//
// Replays use the current request's id and server time in `meta`; the stored body carries no
// request id.

import { z } from "zod";
import {
  HEADERS,
  IDEMPOTENCY_IN_FLIGHT_WAIT_MS,
  IDEMPOTENCY_STALE_CLAIM_SECONDS,
  isValidIdempotencyKey,
  type ErrorCode,
} from "@stuco/core/constants/index.ts";
import { normaliseTimestamps } from "@stuco/core/time/index.ts";
import type { RequestContext } from "./context.ts";
import { hmacSha256Hex, ipHash, sha256Hex } from "./crypto.ts";
import { rateLimitIpSalt } from "./env.ts";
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
  "reauth_required",
  "rate_limited",
  "upgrade_required",
  "maintenance",
  "payload_too_large",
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

/** `svc_idempotency_claim` result (0021 §20B). */
const ClaimResult = z.union([
  z.object({ claimed: z.literal(true) }),
  z.object({
    claimed: z.literal(false),
    user_matches: z.boolean(),
    pending: z.boolean(),
    status_code: z.number().int().nullable(),
    response: z.unknown().nullable(),
    request_hash: z.string().nullable(),
  }),
]);

type Existing = Extract<z.output<typeof ClaimResult>, { claimed: false }>;

/**
 * How long an in-flight duplicate waits for the first request (D75: 8 s, @stuco/core). Kept as
 * a mutable object so the test harness can shorten it.
 */
export const IDEMPOTENCY_WAIT = { totalMs: IDEMPOTENCY_IN_FLIGHT_WAIT_MS, stepMs: 250 };
/** Age after which SQL lets the next request take over a pending claim (0021 §20B; D75). */
export const IDEMPOTENCY_STALE_CLAIM_S = IDEMPOTENCY_STALE_CLAIM_SECONDS;
/** Retry-After (seconds) on the in-progress refusal. */
const IN_PROGRESS_RETRY_S = 2;

async function claim(
  ctx: RequestContext,
  key: string,
  userId: string | null,
  hash: string,
): Promise<z.output<typeof ClaimResult>> {
  const raw = await rpc(serviceClient(ctx), "svc_idempotency_claim", {
    p_key: key,
    p_endpoint: ctx.functionName,
    p_user: userId,
    p_request_hash: hash,
  });
  const parsed = ClaimResult.safeParse(raw);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_idempotency_claim shape" });
  return parsed.data;
}

function isConflict(found: Existing, hash: string): boolean {
  return !found.user_matches || found.request_hash !== hash;
}

function replay(ctx: RequestContext, found: Existing): Ok {
  const stored = StoredResponse.safeParse(found.response);
  if (!stored.success || found.status_code === null) {
    throw new ApiError("internal_error", { cause: "stored idempotent response shape" });
  }
  ctx.log.replayed = true;
  if ("error" in stored.data) {
    const e = stored.data.error;
    throw new ApiError(e.code, {
      replayed: true,
      status: found.status_code,
      message: e.message,
      ...(e.details === undefined ? {} : { details: e.details }),
      ...(e.retry_after === undefined || e.retry_after === null ? {} : { retryAfter: e.retry_after }),
    });
  }
  const status: SuccessStatus =
    found.status_code === 201 || found.status_code === 202 ? found.status_code : 200;
  return { kind: "ok", status, data: stored.data.data, replayed: true, headers: {} };
}

/**
 * Claims the key, waiting while a same-key, same-body request is in flight. Returns null when
 * this request holds the claim (the action may run), or the replayed result.
 */
async function claimOrReplay(
  ctx: RequestContext,
  key: string,
  userId: string | null,
  hash: string,
): Promise<Ok | null> {
  const deadline = Date.now() + IDEMPOTENCY_WAIT.totalMs;
  for (;;) {
    const found = await claim(ctx, key, userId, hash);
    if (found.claimed) return null;
    if (isConflict(found, hash)) throw new ApiError("idempotency_conflict");
    if (!found.pending) return replay(ctx, found);
    if (Date.now() + IDEMPOTENCY_WAIT.stepMs > deadline) {
      throw new ApiError("idempotency_conflict", {
        message: "A request with this Idempotency-Key is still in progress. Retry with the same key.",
        details: { in_progress: true },
        retryAfter: IN_PROGRESS_RETRY_S,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, IDEMPOTENCY_WAIT.stepMs));
  }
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
    // The claim stays pending until it goes stale (5 minutes), and the SQL layer's own
    // idempotency still protects a later retry (§1.6, two layers).
    return true;
  }
}

async function release(ctx: RequestContext, key: string, userId: string | null, hash: string): Promise<void> {
  try {
    await rpc(serviceClient(ctx), "svc_idempotency_release", {
      p_key: key,
      p_endpoint: ctx.functionName,
      p_user: userId,
      p_request_hash: hash,
    });
  } catch {
    // The claim goes stale after 5 minutes (0021 §20B); the original error is what matters.
  }
}

/**
 * `{ userId }`: the verified caller (`auth.users.id`), or null for service callers.
 * `{ guest: true }`: a signed-out caller of a guest endpoint (scope from the installation
 * header or the salted IP hash; see the module comment). A signed-in caller of a guest
 * endpoint passes `{ userId }` instead (the handler decides with optionalUser).
 */
export type IdempotencyOptions = { readonly userId: string | null } | { readonly guest: true };

/** Installation ids the apps send in `X-Stuco-Installation` (as device-register accepts them). */
const INSTALLATION_ID = /^[A-Za-z0-9._:-]{8,128}$/;

/**
 * Opaque guest scope (64 hex): HMAC-SHA-256 under RATE_LIMIT_IP_SALT of the installation id
 * when the header is valid, otherwise of the salted IP hash. A missing salt throws ConfigError
 * (500); there is no unsalted fallback.
 */
export async function guestIdempotencyScope(ctx: RequestContext): Promise<string> {
  const raw = ctx.req.headers.get(HEADERS.installation)?.trim() ?? "";
  const basis = INSTALLATION_ID.test(raw) ? `inst:${raw}` : `ip:${await ipHash(ctx)}`;
  return hmacSha256Hex(rateLimitIpSalt(), `idem-guest:v1:${basis}`);
}

/** The key as stored for a guest: `g1.` + 64 hex (67 characters, inside the 16–128 SQL check). */
export async function guestStoredKey(scope: string, key: string): Promise<string> {
  return `g1.${await sha256Hex(`${scope}\n${key}`)}`;
}

async function resolveScope(
  ctx: RequestContext,
  options: IdempotencyOptions,
  key: string,
): Promise<{ key: string; userId: string | null }> {
  if ("guest" in options)
    return { key: await guestStoredKey(await guestIdempotencyScope(ctx), key), userId: null };
  return { key, userId: options.userId };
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
  const rawKey = requireIdempotencyKey(ctx);
  const hash = await requestHash(await readJson(ctx));
  const { key, userId } = await resolveScope(ctx, options, rawKey);

  const replayed = await claimOrReplay(ctx, key, userId, hash);
  if (replayed !== null) return replayed;

  let result: Ok<T>;
  try {
    result = await action();
  } catch (thrown) {
    const error = toApiError(thrown);
    if (!isServerError(error) && !NOT_STORED.has(error.code)) {
      const { status, body } = errorBody(error, ctx.requestId, ctx.audience);
      const { request_id: _omit, ...stored } = body.error;
      await store(ctx, key, userId, hash, status, { error: stored });
    } else {
      await release(ctx, key, userId, hash);
    }
    throw error;
  }

  // This request holds the claim, so its own result is the original (a false return means the
  // claim went stale and was taken over; this result is still the true answer for this request).
  await store(ctx, key, userId, hash, result.status, { data: normaliseTimestamps(result.data ?? null) });
  return result;
}
