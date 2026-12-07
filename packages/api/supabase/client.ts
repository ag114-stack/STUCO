// Typed Supabase client factory for the STUCO apps (`@stuco/api/supabase`).
//
// - Typed with the generated `Database` (packages/api/supabase/types.ts; regenerate with
//   `pnpm --filter @stuco/api gen:types` after editing a migration).
// - Publishable key only (CLAUDE.md §3). `assertPublishableKey` refuses anything else.
// - Sends `X-Stuco-Client` and `X-Stuco-Api` on every request, and a fresh `X-Request-Id` per
//   request unless one is already set (API Part 1 §1.3).
// - No React Native or Next.js imports: the caller picks a runtime preset and injects storage
//   (SecureStore on mobile, cookies on the Next.js server).

import { createClient, type SupabaseClient, type SupabaseClientOptions } from "@supabase/supabase-js";
import { API_VERSION, HEADERS } from "@stuco/core/constants";
import { assertNoReservedHeaders, stucoHeaders } from "../internal/headers.ts";
import { assertPublishableKey } from "../internal/key-guard.ts";
import { normaliseSupabaseUrl } from "../internal/url.ts";
import { uuidV4, type RandomBytes } from "../internal/uuid.ts";
import { cookieStorage, type AuthStorage, type CookieAdapter, type CookieStorageOptions } from "./storage.ts";
import type { Database } from "./types.ts";

export type { Database } from "./types.ts";
export { assertPublishableKey } from "../internal/key-guard.ts";
export { normaliseSupabaseUrl } from "../internal/url.ts";
export * from "./storage.ts";

/** The STUCO Supabase client, typed against the `public` schema of the generated types. */
export type StucoSupabaseClient = SupabaseClient<Database>;

type SupabaseAuthOptions = NonNullable<SupabaseClientOptions<"public">["auth"]>;

/** The auth options a preset controls. */
export interface StucoAuthOptions {
  readonly persistSession: boolean;
  readonly autoRefreshToken: boolean;
  readonly detectSessionInUrl: boolean;
  /** PKCE for every runtime (recommended by supabase-js for mobile and server-side flows). */
  readonly flowType: "pkce";
  readonly storage?: AuthStorage;
  readonly storageKey?: string;
}

/**
 * Runtime presets for `createStucoClient`.
 *
 * - `native`: Expo apps. Session persisted in the injected store (use `secureStoreAdapter`),
 *   refreshed automatically, never read from a URL (deep links are handled by the app). Pair
 *   with `client.auth.startAutoRefresh()` / `stopAutoRefresh()` on AppState changes.
 * - `browser`: client components on the web. Default storage is the browser's localStorage
 *   unless one is injected; OAuth / magic-link callbacks are read from the URL.
 * - `server`: Next.js server code, one client per request. With a cookie jar the session is read
 *   from (and written back to) cookies; without one the client is anonymous and stateless.
 *   Never auto-refreshes (no timers on the server).
 */
export const authPresets = {
  native(options: { storage: AuthStorage; storageKey?: string }): StucoAuthOptions {
    return {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: "pkce",
      storage: options.storage,
      ...(options.storageKey === undefined ? {} : { storageKey: options.storageKey }),
    };
  },

  browser(options: { storage?: AuthStorage; storageKey?: string } = {}): StucoAuthOptions {
    return {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
      ...(options.storage === undefined ? {} : { storage: options.storage }),
      ...(options.storageKey === undefined ? {} : { storageKey: options.storageKey }),
    };
  },

  server(
    options: { cookies?: CookieAdapter; storageKey?: string } & CookieStorageOptions = {},
  ): StucoAuthOptions {
    const { cookies, storageKey, ...cookieOptions } = options;
    return {
      persistSession: cookies !== undefined,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: "pkce",
      ...(cookies === undefined ? {} : { storage: cookieStorage(cookies, cookieOptions) }),
      ...(storageKey === undefined ? {} : { storageKey }),
    };
  },
} as const;

export interface StucoClientOptions {
  /** `X-Stuco-Client` value, e.g. `student-ios/1.0.3` (API Part 1 §1.3). */
  readonly client: string;
  /** Runtime preset from `authPresets`. */
  readonly auth: StucoAuthOptions;
  /** `X-Stuco-Api` value. Defaults to `API_VERSION` from @stuco/core/constants. */
  readonly apiVersion?: string;
  /** Extra global headers (e.g. `X-Stuco-Installation`). Cannot override the STUCO-owned ones. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Custom fetch (tests, instrumentation). Defaults to `globalThis.fetch`. */
  readonly fetch?: typeof fetch;
  /** CSPRNG for `X-Request-Id` values (inject expo-crypto on Hermes if no polyfill). */
  readonly randomBytes?: RandomBytes;
  /** PostgREST request timeout in milliseconds. */
  readonly dbTimeoutMs?: number;
}

function hasHeaders(input: unknown): boolean {
  return typeof input === "object" && input !== null && "headers" in input;
}

/**
 * Wraps `fetch` so that every request carries an `X-Request-Id`. Request objects (rather than
 * URL strings) are passed through untouched so their own headers are not replaced.
 */
export function withRequestId(baseFetch: typeof fetch, randomBytes?: RandomBytes): typeof fetch {
  return (input, init) => {
    if (hasHeaders(input) && init?.headers === undefined) return baseFetch(input, init);
    const headers = new Headers(init?.headers);
    if (!headers.has(HEADERS.requestId)) headers.set(HEADERS.requestId, uuidV4(randomBytes));
    return baseFetch(input, { ...init, headers });
  };
}

/**
 * Creates the typed Supabase client.
 *
 * ```ts
 * const supabase = createStucoClient(url, publishableKey, {
 *   client: "student-ios/1.0.3",
 *   auth: authPresets.native({ storage: secureStoreAdapter(SecureStore, { keychainAccessible }) }),
 * });
 * ```
 */
export function createStucoClient(
  url: string,
  publishableKey: string,
  options: StucoClientOptions,
): StucoSupabaseClient {
  const supabaseUrl = normaliseSupabaseUrl(url);
  assertPublishableKey(publishableKey);
  assertNoReservedHeaders(options.headers);
  const globalHeaders = {
    ...options.headers,
    ...stucoHeaders(options.client, options.apiVersion ?? API_VERSION),
  };
  const baseFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const auth: SupabaseAuthOptions = { ...options.auth };

  return createClient<Database>(supabaseUrl, publishableKey, {
    auth,
    global: { headers: globalHeaders, fetch: withRequestId(baseFetch, options.randomBytes) },
    ...(options.dbTimeoutMs === undefined ? {} : { db: { timeout: options.dbTimeoutMs } }),
  });
}
