// Edge Function invoker (`@stuco/api/edge`).
//
// Calls `{SUPABASE_URL}/functions/v1/{name}` with plain fetch (API Part 1 §1.1) and applies the
// transport conventions of API Part 1:
//   §1.3  headers: Authorization, apikey, X-Request-Id, X-Stuco-Client, X-Stuco-Api,
//         X-Stuco-Installation (only for the functions that require or accept it),
//         Idempotency-Key.
//   §1.5  success envelope `{ data, meta }` and error envelope `{ error: { … } }`.
//   §1.4  unknown error codes → `internal_error` with the server's message.
//   §1.6  one Idempotency-Key per logical action, reused across retries.
//   §1.10 429 `rate_limited` with `Retry-After` / `error.retry_after`.
//   §1.12 503 `maintenance`; §1.4 426 `upgrade_required`.
//
// Retry policy (client-side, bounded): only network failures, timeouts, 502 and 503 (not
// `maintenance`) are retried, and only for GET calls or calls that carry an Idempotency-Key —
// those are the calls the server guarantees are safe to repeat. 4xx responses are never
// retried, except 429 when the caller opts in and the server's `Retry-After` is short.
//
// In-progress rule (§1.6, D75; founder decisions 2026-12-08 §3.2): a 409 `idempotency_conflict`
// with `details.in_progress` means the first request with this key is still running. It is
// retried up to 3 times, after 1 s, 2 s and 4 s (IDEMPOTENCY_IN_PROGRESS_RETRY_DELAYS_MS), with
// the SAME Idempotency-Key and X-Request-Id, ignoring the server's `Retry-After`; these waits do
// not use up `maxRetries`. If it is still running, the call fails with kind `in_progress` and
// STILL_WORKING_MESSAGE, and the key is kept (never discarded) so a later retry replays the
// stored result. `retry: false` skips the waits but still maps the outcome.

import {
  API_VERSION,
  HEADERS,
  IDEMPOTENCY_IN_PROGRESS_RETRY_DELAYS_MS,
  INSTALLATION_HEADER_FUNCTIONS,
  INSTALLATION_HEADER_OPTIONAL_FUNCTIONS,
  STILL_WORKING_MESSAGE,
  normaliseErrorCode,
  type ApiMeta,
} from "@stuco/core/constants";
import { assertNoReservedHeaders, stucoHeaders } from "../internal/headers.ts";
import { assertPublishableKey } from "../internal/key-guard.ts";
import { uuidV4, type RandomBytes } from "../internal/uuid.ts";
import { normaliseSupabaseUrl } from "../internal/url.ts";
import { codeForBareStatus, fallbackMessage, kindFor, StucoApiError } from "./error.ts";
import {
  assertIdempotencyKey,
  createIdempotencyKeyHolder,
  isIdempotencyKeyHolder,
  newIdempotencyKey,
  type IdempotencyKeyHolder,
} from "./idempotency.ts";

export * from "./error.ts";
export * from "./idempotency.ts";
export { assertPublishableKey } from "../internal/key-guard.ts";

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

type MaybePromise<T> = T | Promise<T>;

export interface RetryPolicy {
  /** Extra attempts after the first. */
  readonly maxRetries: number;
  /** First backoff delay; doubles each retry, with full jitter. */
  readonly baseDelayMs: number;
  /** Cap on a single backoff delay. */
  readonly maxDelayMs: number;
  /** Retry 429 after `Retry-After` (only for retry-safe calls). Off unless the caller opts in. */
  readonly retryOnRateLimit: boolean;
  /** Longest `Retry-After` (seconds) worth waiting for in-line; longer ones are thrown. */
  readonly maxRetryAfterSeconds: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxRetries: 2,
  baseDelayMs: 300,
  maxDelayMs: 4000,
  retryOnRateLimit: false,
  maxRetryAfterSeconds: 10,
};

export interface EdgeClientConfig {
  /** Project URL, e.g. `http://127.0.0.1:54321` locally (API Part 1 §1.1). */
  readonly supabaseUrl: string;
  /** Publishable key only (CLAUDE.md §3); sent as `apikey`. */
  readonly publishableKey: string;
  /** `X-Stuco-Client`, e.g. `student-ios/1.0.3`. */
  readonly client: string;
  /** `X-Stuco-Api`; defaults to `API_VERSION`. */
  readonly apiVersion?: string;
  /** Current session access token, or null when signed out. Read before every attempt. */
  readonly getAccessToken?: () => MaybePromise<string | null | undefined>;
  /** Installation ID from secure storage (never a hardware ID), for `X-Stuco-Installation`. */
  readonly getInstallationId?: () => MaybePromise<string | null | undefined>;
  readonly fetch?: typeof fetch;
  /** CSPRNG for request IDs and idempotency keys (inject expo-crypto on Hermes if needed). */
  readonly randomBytes?: RandomBytes;
  readonly retry?: Partial<RetryPolicy>;
  /** Default per-attempt timeout in milliseconds (none by default). */
  readonly timeoutMs?: number;
  /** Test seams. */
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly random?: () => number;
  readonly now?: () => number;
}

export interface InvokeOptions<T> {
  /** Default `POST` (API Part 1 §1.1: "GET where noted"). */
  readonly method?: HttpMethod;
  /** JSON request body. Not allowed on GET. */
  readonly body?: unknown;
  /** Query-string parameters; `null`/`undefined` values are skipped. */
  readonly query?: Readonly<Record<string, string | number | boolean | null | undefined>>;
  /**
   * Whether the call changes state. Defaults to true for every method except GET. A mutation
   * always carries an Idempotency-Key (§1.3, §1.6); set false only for a read-only POST.
   */
  readonly mutation?: boolean;
  /**
   * The action's Idempotency-Key, or a holder that keeps it across retries (recommended).
   * When omitted on a mutation, a key is generated for this call and reused across its own
   * automatic retries; read it back from the result or error to retry manually.
   */
  readonly idempotencyKey?: string | IdempotencyKeyHolder;
  /** `X-Request-Id`; generated (UUID v4) when absent and kept across automatic retries. */
  readonly requestId?: string;
  /** Overrides `getAccessToken`: a token, or null to call anonymously. */
  readonly accessToken?: string | null;
  /** Overrides `getInstallationId`; sent only for the functions listed in §1.3. */
  readonly installationId?: string | null;
  /** Extra headers; the STUCO-owned ones cannot be overridden. */
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Per-call retry overrides, or false to disable retries. */
  readonly retry?: Partial<RetryPolicy> | false;
  /** Runtime validator for `data` (e.g. a zod schema's `parse`). */
  readonly parse?: (data: unknown) => T;
}

export interface EdgeResult<T> {
  readonly data: T;
  readonly meta: ApiMeta;
  readonly status: number;
  /** `meta.replayed === true`: the stored response of an earlier identical request (§1.6). */
  readonly replayed: boolean;
  readonly requestId: string;
  readonly idempotencyKey: string | null;
}

export interface EdgeClient {
  invoke<T = unknown>(name: string, options?: InvokeOptions<T>): Promise<EdgeResult<T>>;
  /** A holder for one logical action's Idempotency-Key (§1.6 client rule). */
  idempotencyKeyHolder(initialKey?: string): IdempotencyKeyHolder;
  newIdempotencyKey(): string;
}

/** Edge Function names: lower-case kebab-case (e.g. `redeem-swipe`). */
const FUNCTION_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Caller-supplied request IDs: 8–128 URL-safe characters. */
const REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Functions that get `X-Stuco-Installation` when an installation ID is available: the ones that
 * require it, plus guest endpoints that accept it (`waitlist-join`, R26; §1.3), where it scopes
 * the guest Idempotency-Key and the installation rate limit.
 */
const INSTALLATION_FUNCTIONS: ReadonlySet<string> = new Set([
  ...INSTALLATION_HEADER_FUNCTIONS,
  ...INSTALLATION_HEADER_OPTIONAL_FUNCTIONS,
]);

/** Creates an Edge Function client bound to one project, key and app identity. */
export function createEdgeClient(config: EdgeClientConfig): EdgeClient {
  const baseUrl = normaliseSupabaseUrl(config.supabaseUrl);
  assertPublishableKey(config.publishableKey);
  const identity = stucoHeaders(config.client, config.apiVersion ?? API_VERSION);
  const resolved: ResolvedConfig = { ...config, baseUrl, identity };
  return {
    invoke: (name, options) => invokeWith(resolved, name, options ?? {}),
    idempotencyKeyHolder: (initialKey) =>
      createIdempotencyKeyHolder({
        ...(initialKey === undefined ? {} : { initialKey }),
        ...(config.randomBytes === undefined ? {} : { randomBytes: config.randomBytes }),
      }),
    newIdempotencyKey: () => newIdempotencyKey(config.randomBytes),
  };
}

/** One-off call without keeping a client around. */
export function invokeEdge<T = unknown>(
  config: EdgeClientConfig,
  name: string,
  options: InvokeOptions<T> = {},
): Promise<EdgeResult<T>> {
  return createEdgeClient(config).invoke(name, options);
}

// ---------- internals ----------

interface ResolvedConfig extends EdgeClientConfig {
  readonly baseUrl: string;
  readonly identity: Record<string, string>;
}

type Outcome<T> =
  | { readonly ok: true; readonly result: EdgeResult<T> }
  | { readonly ok: false; readonly error: StucoApiError; readonly retryDelayMs: number | null };

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortReason(signal));
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortReason(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function buildUrl(baseUrl: string, name: string, query: InvokeOptions<unknown>["query"]): string {
  let url = `${baseUrl}/functions/v1/${name}`;
  if (query) {
    const parts = Object.entries(query)
      .filter(
        (entry): entry is [string, string | number | boolean] => entry[1] !== null && entry[1] !== undefined,
      )
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
    if (parts.length > 0) url += `?${parts.join("&")}`;
  }
  return url;
}

/** `Retry-After` as seconds: delta-seconds or an HTTP date (RFC 9110 §10.2.3). */
export function parseRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return null;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  if (text === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function backoffMs(policy: RetryPolicy, attempt: number, random: () => number): number {
  const ceiling = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** attempt);
  return Math.round(ceiling / 2 + (random() * ceiling) / 2); // "equal jitter"
}

async function invokeWith<T>(
  config: ResolvedConfig,
  name: string,
  options: InvokeOptions<T>,
): Promise<EdgeResult<T>> {
  if (!FUNCTION_NAME.test(name)) throw new TypeError(`Invalid Edge Function name: ${name}`);
  const method: HttpMethod = options.method ?? "POST";
  const mutation = options.mutation ?? method !== "GET";
  if (method === "GET") {
    if (mutation) throw new TypeError("A GET call cannot be a mutation.");
    if (options.body !== undefined) throw new TypeError("A GET call cannot have a body.");
    if (options.idempotencyKey !== undefined)
      throw new TypeError("A GET call cannot carry an Idempotency-Key.");
  }
  assertNoReservedHeaders(options.headers);
  if (options.requestId !== undefined && !REQUEST_ID.test(options.requestId)) {
    throw new TypeError("X-Request-Id must be 8–128 URL-safe characters.");
  }

  // §1.6: resolve the action's key once; every attempt below reuses it.
  const holder = isIdempotencyKeyHolder(options.idempotencyKey) ? options.idempotencyKey : null;
  let idempotencyKey: string | null = null;
  if (typeof options.idempotencyKey === "string") idempotencyKey = options.idempotencyKey;
  else if (holder) idempotencyKey = holder.key;
  else if (mutation) idempotencyKey = newIdempotencyKey(config.randomBytes);
  if (idempotencyKey !== null) assertIdempotencyKey(idempotencyKey);

  const requestId = options.requestId ?? uuidV4(config.randomBytes);
  const policy: RetryPolicy =
    options.retry === false
      ? { ...DEFAULT_RETRY_POLICY, ...config.retry, maxRetries: 0 }
      : { ...DEFAULT_RETRY_POLICY, ...config.retry, ...options.retry };
  const retrySafe = method === "GET" || idempotencyKey !== null;
  const sleep = config.sleep ?? defaultSleep;
  const random = config.random ?? Math.random;
  const url = buildUrl(config.baseUrl, name, options.query);
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);

  let transientRetries = 0;
  let inProgressRetries = 0;
  for (;;) {
    if (options.signal?.aborted) throw abortReason(options.signal);
    const headers = await buildHeaders(config, name, options, {
      requestId,
      idempotencyKey,
      hasBody: body !== undefined,
    });
    const outcome = await attemptOnce<T>(config, url, {
      method,
      headers,
      body,
      requestId,
      idempotencyKey,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? config.timeoutMs,
      parse: options.parse,
      policy,
    });

    if (outcome.ok) {
      holder?.reset(); // final success: discard the key (§1.6)
      return outcome.result;
    }
    const { error } = outcome;
    if (error.inProgress && idempotencyKey !== null) {
      // §1.6: still running on the server. Wait 1 s, 2 s, 4 s with the same key; the key is
      // never discarded here, so a later retry gets the stored result.
      const delay = IDEMPOTENCY_IN_PROGRESS_RETRY_DELAYS_MS[inProgressRetries];
      if (options.retry !== false && delay !== undefined) {
        inProgressRetries++;
        await sleep(delay, options.signal);
        continue;
      }
      throw stillWorking(error);
    }
    if (retrySafe && outcome.retryDelayMs !== null && transientRetries < policy.maxRetries) {
      const delay =
        outcome.retryDelayMs >= 0 ? outcome.retryDelayMs : backoffMs(policy, transientRetries, random);
      transientRetries++;
      await sleep(delay, options.signal);
      continue;
    }
    if (error.final) holder?.reset(); // final business error: discard the key (§1.6)
    throw error;
  }
}

/** The `in_progress` outcome shown after the waits run out (§1.6, D75). */
function stillWorking(error: StucoApiError): StucoApiError {
  return new StucoApiError({
    kind: "in_progress",
    code: "idempotency_conflict",
    rawCode: error.rawCode,
    message: STILL_WORKING_MESSAGE,
    status: error.status,
    details: error.details,
    retryAfter: error.retryAfter,
    requestId: error.requestId,
    idempotencyKey: error.idempotencyKey,
    cause: error,
  });
}

async function buildHeaders(
  config: ResolvedConfig,
  name: string,
  options: InvokeOptions<unknown>,
  ids: { requestId: string; idempotencyKey: string | null; hasBody: boolean },
): Promise<Headers> {
  const headers = new Headers(options.headers);
  for (const [k, v] of Object.entries(config.identity)) headers.set(k, v);
  headers.set(HEADERS.apiKey, config.publishableKey);
  headers.set(HEADERS.requestId, ids.requestId);
  headers.set("Accept", "application/json");
  if (ids.hasBody) headers.set("Content-Type", "application/json");
  if (ids.idempotencyKey !== null) headers.set(HEADERS.idempotencyKey, ids.idempotencyKey);

  const token = options.accessToken !== undefined ? options.accessToken : await config.getAccessToken?.();
  if (token) headers.set(HEADERS.authorization, `Bearer ${token}`);

  if (INSTALLATION_FUNCTIONS.has(name)) {
    const installation =
      options.installationId !== undefined ? options.installationId : await config.getInstallationId?.();
    if (installation) headers.set(HEADERS.installation, installation);
  }
  return headers;
}

interface AttemptInput<T> {
  readonly method: HttpMethod;
  readonly headers: Headers;
  readonly body: string | undefined;
  readonly requestId: string;
  readonly idempotencyKey: string | null;
  readonly signal: AbortSignal | undefined;
  readonly timeoutMs: number | undefined;
  readonly parse: ((data: unknown) => T) | undefined;
  readonly policy: RetryPolicy;
}

/** Sentinel for "retry after the computed backoff". */
const BACKOFF = -1;

async function attemptOnce<T>(
  config: ResolvedConfig,
  url: string,
  input: AttemptInput<T>,
): Promise<Outcome<T>> {
  const controller = new AbortController();
  const outer = input.signal;
  const onAbort = () => controller.abort(outer ? abortReason(outer) : undefined);
  outer?.addEventListener("abort", onAbort, { once: true });
  let timedOut = false;
  const timer =
    input.timeoutMs === undefined
      ? undefined
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, input.timeoutMs);

  const fetchImpl = config.fetch ?? ((u, init) => globalThis.fetch(u, init));
  let response: Response;
  let text: string;
  try {
    response = await fetchImpl(url, {
      method: input.method,
      headers: input.headers,
      ...(input.body === undefined ? {} : { body: input.body }),
      signal: controller.signal,
    });
    text = await response.text();
  } catch (cause) {
    if (outer?.aborted) throw abortReason(outer);
    const kind = timedOut ? "timeout" : "network";
    return {
      ok: false,
      retryDelayMs: BACKOFF,
      error: new StucoApiError({
        kind,
        code: "internal_error",
        rawCode: null,
        message: timedOut ? "The request timed out." : "Network request failed.",
        status: 0,
        retryAfter: null,
        requestId: input.requestId,
        idempotencyKey: input.idempotencyKey,
        cause,
      }),
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }

  const json = parseJson(text);
  const responseRequestId = response.headers.get(HEADERS.requestId) ?? input.requestId;
  if (response.ok) return parseSuccess(json, response.status, responseRequestId, input);
  return parseFailure(config, json, response, responseRequestId, input);
}

function parseSuccess<T>(
  json: unknown,
  status: number,
  requestId: string,
  input: AttemptInput<T>,
): Outcome<T> {
  const meta = isRecord(json) ? json["meta"] : undefined;
  if (
    !isRecord(json) ||
    !("data" in json) ||
    !isRecord(meta) ||
    typeof meta["request_id"] !== "string" ||
    typeof meta["server_time"] !== "string"
  ) {
    return {
      ok: false,
      retryDelayMs: null,
      error: invalidResponse(
        status,
        requestId,
        input.idempotencyKey,
        "Response is not a STUCO success envelope.",
      ),
    };
  }
  let data: T;
  try {
    data = input.parse ? input.parse(json["data"]) : (json["data"] as T);
  } catch (cause) {
    return {
      ok: false,
      retryDelayMs: null,
      error: invalidResponse(
        status,
        meta["request_id"],
        input.idempotencyKey,
        "Response data failed validation.",
        cause,
      ),
    };
  }
  const apiMeta: ApiMeta = {
    request_id: meta["request_id"],
    server_time: meta["server_time"],
    ...(typeof meta["replayed"] === "boolean" ? { replayed: meta["replayed"] } : {}),
  };
  return {
    ok: true,
    result: {
      data,
      meta: apiMeta,
      status,
      replayed: apiMeta.replayed === true,
      requestId: apiMeta.request_id,
      idempotencyKey: input.idempotencyKey,
    },
  };
}

function invalidResponse(
  status: number,
  requestId: string,
  idempotencyKey: string | null,
  message: string,
  cause?: unknown,
): StucoApiError {
  return new StucoApiError({
    kind: "invalid_response",
    code: "internal_error",
    rawCode: null,
    message,
    status,
    retryAfter: null,
    requestId,
    idempotencyKey,
    ...(cause === undefined ? {} : { cause }),
  });
}

function parseFailure<T>(
  config: ResolvedConfig,
  json: unknown,
  response: Response,
  fallbackRequestId: string,
  input: AttemptInput<T>,
): Outcome<T> {
  const status = response.status;
  const envelope = isRecord(json) && isRecord(json["error"]) ? json["error"] : null;
  const rawCode = envelope && typeof envelope["code"] === "string" ? envelope["code"] : null;
  const code = rawCode === null ? codeForBareStatus(status) : normaliseErrorCode(rawCode);
  // §1.4: unknown codes are shown with the server's message. Without one, the catalogue copy is
  // used with its placeholders filled from `details` (e.g. `{min_age}`).
  const serverMessage = envelope && typeof envelope["message"] === "string" ? envelope["message"] : null;
  const details = envelope && isRecord(envelope["details"]) ? envelope["details"] : undefined;
  const message = serverMessage ?? fallbackMessage(code, details);
  const bodyRetryAfter =
    envelope && typeof envelope["retry_after"] === "number" && envelope["retry_after"] >= 0
      ? envelope["retry_after"]
      : null;
  const retryAfter =
    parseRetryAfter(response.headers.get(HEADERS.retryAfter), config.now?.() ?? Date.now()) ?? bodyRetryAfter;
  const requestId =
    envelope && typeof envelope["request_id"] === "string" ? envelope["request_id"] : fallbackRequestId;

  const error = new StucoApiError({
    kind: kindFor(status, code),
    code,
    rawCode,
    message,
    status,
    details,
    retryAfter,
    requestId,
    idempotencyKey: input.idempotencyKey,
  });

  let retryDelayMs: number | null = null;
  if (error.kind === "api" && (status === 502 || status === 503)) {
    retryDelayMs = BACKOFF;
  } else if (
    status === 429 &&
    input.policy.retryOnRateLimit &&
    retryAfter !== null &&
    retryAfter <= input.policy.maxRetryAfterSeconds
  ) {
    retryDelayMs = retryAfter * 1000;
  }
  return { ok: false, error, retryDelayMs };
}
