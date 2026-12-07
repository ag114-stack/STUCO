// Standard STUCO request headers shared by the Supabase client and the Edge invoker.
// Source: API Part 1 §1.3 (header table) and §1.4 (versioning); names and the version constant
// come from @stuco/core/constants (ADR-017).

import { API_VERSION, API_VERSION_PATTERN, HEADERS } from "@stuco/core/constants";

/**
 * Shape of an `X-Stuco-Client` value: `{app}-{platform}/{version}` or `web/{version}`, e.g.
 * `student-ios/1.0.3`, `business-android/1.0.0`, `web/2026.05.1` (API Part 1 §1.3). Also stops
 * header injection (no whitespace or control characters).
 */
export const STUCO_CLIENT_PATTERN = /^[a-z][a-z0-9-]*\/[0-9A-Za-z][0-9A-Za-z.+_-]{0,63}$/;

export function assertStucoClient(client: unknown): asserts client is string {
  if (typeof client !== "string" || !STUCO_CLIENT_PATTERN.test(client)) {
    throw new TypeError("X-Stuco-Client must look like 'student-ios/1.0.3' (API Part 1 §1.3).");
  }
}

export function assertApiVersion(version: unknown): asserts version is string {
  if (typeof version !== "string" || !API_VERSION_PATTERN.test(version)) {
    throw new TypeError("X-Stuco-Api must be YYYY-MM (API Part 1 §1.4).");
  }
}

/** `X-Stuco-Client` and `X-Stuco-Api`, validated. */
export function stucoHeaders(client: string, apiVersion: string = API_VERSION): Record<string, string> {
  assertStucoClient(client);
  assertApiVersion(apiVersion);
  return { [HEADERS.client]: client, [HEADERS.apiVersion]: apiVersion };
}

/** Headers a caller may not set through a generic `headers` option. */
const RESERVED = new Set(
  [
    HEADERS.authorization,
    HEADERS.apiKey,
    HEADERS.client,
    HEADERS.apiVersion,
    HEADERS.idempotencyKey,
    HEADERS.requestId,
  ].map((h) => h.toLowerCase()),
);

/** Throws if `headers` tries to override a header that packages/api owns. */
export function assertNoReservedHeaders(headers: Readonly<Record<string, string>> | undefined): void {
  if (headers === undefined) return;
  for (const name of Object.keys(headers)) {
    if (RESERVED.has(name.toLowerCase())) {
      throw new TypeError(`The ${name} header is set by @stuco/api and cannot be overridden.`);
    }
  }
}
