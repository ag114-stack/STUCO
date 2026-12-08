// Request and RequestContext builders for Edge Function unit tests.

import { API_VERSION } from "@stuco/core/constants/index.ts";
import type { RequestContext } from "../context.ts";
import { createContext } from "../http.ts";

export interface TestRequestOptions {
  readonly method?: "GET" | "POST" | "OPTIONS" | "PUT";
  /** Query string without `?`, or a record. */
  readonly query?: string | Readonly<Record<string, string>>;
  /** JSON body (serialised), or a raw string sent as is. */
  readonly body?: unknown;
  /** Sends `Authorization: Bearer <jwt>` (a TestUser from FakeSupabase.addUser, or a raw token). */
  readonly user?: { readonly jwt: string } | string;
  /**
   * `Idempotency-Key`. Defaults to a fresh UUID for POST requests; pass `null` to omit it.
   */
  readonly idempotencyKey?: string | null;
  /** `X-Stuco-Client`; defaults to `student-ios/1.0.0`. `null` omits it. */
  readonly client?: string | null;
  /** Caller IP, sent as `X-Forwarded-For` (as the Supabase gateway does). */
  readonly ip?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export const TEST_FUNCTIONS_URL = "http://127.0.0.1:54321/functions/v1";

/** Builds a Request for `/functions/v1/{name}` with the standard STUCO headers. */
export function buildRequest(name: string, options: TestRequestOptions = {}): Request {
  const method = options.method ?? (options.body === undefined ? "GET" : "POST");
  const query =
    options.query === undefined
      ? ""
      : `?${typeof options.query === "string" ? options.query : new URLSearchParams(options.query).toString()}`;
  const headers = new Headers({ "X-Stuco-Api": API_VERSION });
  const client = options.client === undefined ? "student-ios/1.0.0" : options.client;
  if (client !== null) headers.set("X-Stuco-Client", client);
  if (options.user !== undefined) {
    headers.set(
      "Authorization",
      `Bearer ${typeof options.user === "string" ? options.user : options.user.jwt}`,
    );
  }
  const key =
    options.idempotencyKey === undefined
      ? method === "POST"
        ? crypto.randomUUID()
        : null
      : options.idempotencyKey;
  if (key !== null) headers.set("Idempotency-Key", key);
  if (options.ip !== undefined) headers.set("X-Forwarded-For", options.ip);
  let body: string | undefined;
  if (options.body !== undefined) {
    body = typeof options.body === "string" ? options.body : JSON.stringify(options.body);
    headers.set("Content-Type", "application/json");
  }
  for (const [k, v] of Object.entries(options.headers ?? {})) headers.set(k, v);
  return new Request(`${TEST_FUNCTIONS_URL}/${name}${query}`, { method, headers, body });
}

/**
 * A RequestContext for unit-testing a helper directly (without the serve() pipeline), built
 * exactly as http.ts builds it.
 */
export function fakeContext(name = "test-fn", options: TestRequestOptions = {}): RequestContext {
  return createContext(buildRequest(name, options), name, performance.now());
}
