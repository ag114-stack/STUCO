// API transport constants and response envelopes (ADR-017).
//
// Source: docs/api/edge-functions-part-1.md §1.3 (headers), §1.4 (versioning), §1.5 (envelope),
// §1.6 (idempotency) and §1.7 (pagination). These are wire-format constants shared by the apps,
// packages/api and the Edge Function harness so that every caller spells them the same way.
// None of them is a tunable business rule: the server still decides (CLAUDE.md rule 1).

import type { ApiErrorEnvelope } from "./errors.ts";

/** Standard request and response header names. Source: API Part 1 §1.3, §1.10, §1.1. */
export const HEADERS = {
  /** `Authorization: Bearer <jwt>` on every authenticated call (§1.3). */
  authorization: "Authorization",
  /** Publishable (anon) key on every Supabase call; added by supabase-js (§1.3). */
  apiKey: "apikey",
  /** Request correlation ID: echoed in every response and every log line (§1.3). */
  requestId: "X-Request-Id",
  /** Required on every state-changing Edge Function (§1.3, §1.6). */
  idempotencyKey: "Idempotency-Key",
  /** Client identifier, e.g. `student-ios/1.0.3` (§1.3). */
  client: "X-Stuco-Client",
  /** API version header, `YYYY-MM` (§1.3, §1.4). */
  apiVersion: "X-Stuco-Api",
  /** Installation ID from secure storage, never a hardware ID (§1.3). */
  installation: "X-Stuco-Installation",
  /** Sent with 429 `rate_limited` (§1.10). */
  retryAfter: "Retry-After",
  /** Cron → function shared secret; never sent by clients (§1.1, Appendix A §A1). */
  cronSecret: "x-cron-secret",
} as const;

export type HeaderName = (typeof HEADERS)[keyof typeof HEADERS];

/**
 * Edge Functions that require `X-Stuco-Installation`. Source: API Part 1 §1.3.
 */
export const INSTALLATION_HEADER_FUNCTIONS = [
  "device-register",
  "redeem-swipe",
  "reveal-code",
  "affiliate-click",
] as const;

/** API version for v1.0 (`X-Stuco-Api`). Source: API Part 1 §1.3, §1.4 (decision A5). */
export const API_VERSION = "2026-05";

/** Pattern of the `X-Stuco-Api` header value. Source: API Part 1 §1.4 (`YYYY-MM`). */
export const API_VERSION_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** An old API version stays supported for at least this many days. Source: API Part 1 §1.4. */
export const API_VERSION_MIN_SUPPORT_DAYS = 90;

/** Idempotency key length limits. Source: API Part 1 §1.3 ("UUID v4, 16–128 chars"), §1.6. */
export const IDEMPOTENCY_KEY_MIN_LENGTH = 16;
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

/**
 * Stored idempotent responses are replayed for this long.
 * Source: API Part 1 §1.6 (`private.idempotency_keys` kept for 48 h).
 */
export const IDEMPOTENCY_REPLAY_WINDOW_HOURS = 48;
export const IDEMPOTENCY_REPLAY_WINDOW_MS = IDEMPOTENCY_REPLAY_WINDOW_HOURS * 60 * 60 * 1000;

/**
 * Length check for an `Idempotency-Key` value (§1.3). This is only a shape check so that the
 * client fails fast; the Edge harness and SQL (`length(p_idem) < 16` in 0013 `redeem_offer`)
 * enforce it again.
 */
export function isValidIdempotencyKey(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= IDEMPOTENCY_KEY_MIN_LENGTH &&
    value.length <= IDEMPOTENCY_KEY_MAX_LENGTH
  );
}

/** Page size: default and maximum 30 (INF-11). Source: API Part 1 §1.7. */
export const PAGE_SIZE_DEFAULT = 30;
export const PAGE_SIZE_MAX = 30;
/** Admin tables may ask for up to 100 rows. Source: API Part 1 §1.7. */
export const ADMIN_PAGE_SIZE_MAX = 100;
/** Opaque cursor maximum length. Source: API Part 1 §1.7 (`cursor: z.string().max(512)`). */
export const CURSOR_MAX_LENGTH = 512;

/** `meta` block of a successful Edge Function response. Source: API Part 1 §1.5, §1.6. */
export interface ApiMeta {
  readonly request_id: string;
  /** ISO 8601 UTC; clients use it to refresh their clock offset (§6.4). */
  readonly server_time: string;
  /** `true` when an idempotent replay returned the stored response (§1.6). */
  readonly replayed?: boolean;
}

/** Success envelope for Edge Functions: `{ data, meta }`. Source: API Part 1 §1.5. */
export interface ApiSuccess<T> {
  readonly data: T;
  readonly meta: ApiMeta;
}

/** Either envelope, as returned by an Edge Function. */
export type ApiResponse<T> = ApiSuccess<T> | ApiErrorEnvelope;

/** Narrows an Edge Function response to the error envelope. */
export function isApiError<T>(response: ApiResponse<T>): response is ApiErrorEnvelope {
  return "error" in response;
}
