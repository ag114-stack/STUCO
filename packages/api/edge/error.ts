// Typed error for Edge Function calls, built from the §1.5 error envelope (ADR-017).
//
// Source: docs/api/edge-functions-part-1.md §1.4 (unknown codes → `internal_error` with the
// server's message), §1.5 (envelope and HTTP status table), §1.10 (`Retry-After`,
// `error.retry_after`), §1.12 (503 `maintenance`), §1.4 (426 `upgrade_required`) and §1.6
// (409 `idempotency_conflict` with `details.in_progress`: not final, retry with the same key).

import {
  ERROR_CATALOGUE,
  formatMessage,
  isInProgressConflict,
  primitiveDetails,
  type ErrorCode,
} from "@stuco/core/constants";

/**
 * - `api`: the server answered with an error envelope (or a bare HTTP error status).
 * - `upgrade_required`: 426, show the blocking update screen (INF-32).
 * - `maintenance`: 503 `maintenance`, show the configured maintenance message (§1.12).
 * - `network`: the request never produced a response (offline, DNS, connection reset).
 * - `timeout`: the request exceeded the caller's `timeoutMs`.
 * - `invalid_response`: a 2xx response that is not a valid success envelope.
 * - `in_progress`: the first request with this Idempotency-Key is still running after the
 *   automatic waits (§1.6). Not final: keep the key and show STILL_WORKING_MESSAGE.
 */
export type StucoApiErrorKind =
  "api" | "upgrade_required" | "maintenance" | "network" | "timeout" | "invalid_response" | "in_progress";

export interface StucoApiErrorInit {
  readonly kind: StucoApiErrorKind;
  readonly code: ErrorCode;
  /** The code exactly as the server sent it (may be unknown to this app version). */
  readonly rawCode: string | null;
  readonly message: string;
  /** HTTP status; 0 when there was no response. */
  readonly status: number;
  readonly details?: Readonly<Record<string, unknown>> | undefined;
  /** Seconds the server asked us to wait, from `Retry-After` or `error.retry_after`. */
  readonly retryAfter: number | null;
  readonly requestId: string;
  /** The Idempotency-Key that was sent, so the caller can reuse it on a manual retry (§1.6). */
  readonly idempotencyKey: string | null;
  readonly cause?: unknown;
}

export class StucoApiError extends Error {
  override readonly name = "StucoApiError";
  readonly kind: StucoApiErrorKind;
  readonly code: ErrorCode;
  readonly rawCode: string | null;
  readonly status: number;
  readonly details: Readonly<Record<string, unknown>> | undefined;
  readonly retryAfter: number | null;
  readonly requestId: string;
  readonly idempotencyKey: string | null;

  constructor(init: StucoApiErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.kind = init.kind;
    this.code = init.code;
    this.rawCode = init.rawCode;
    this.status = init.status;
    this.details = init.details;
    this.retryAfter = init.retryAfter;
    this.requestId = init.requestId;
    this.idempotencyKey = init.idempotencyKey;
  }

  /**
   * True for the 409 `idempotency_conflict` with `details.in_progress` (or the `in_progress`
   * outcome built from it): the action is still running on the server (§1.6).
   */
  get inProgress(): boolean {
    return this.kind === "in_progress" || isInProgressConflict(this);
  }

  /**
   * True when sending the same request again may succeed without the user changing anything:
   * no response, a timeout, 502, 503 other than `maintenance`, 429, or an action still in
   * progress (retry with the same Idempotency-Key).
   */
  get transient(): boolean {
    if (this.inProgress) return true;
    if (this.kind === "network" || this.kind === "timeout") return true;
    if (this.kind !== "api") return false;
    return this.status === 502 || this.status === 503 || this.status === 429;
  }

  /**
   * True for a final answer about the action itself (§1.6 "final business error"): 4xx other
   * than 401 (sign in again), 408, 426 (upgrade) and 429 (try later). The Idempotency-Key for
   * the action should then be discarded. An in-progress 409 is never final (§1.6).
   */
  get final(): boolean {
    if (this.inProgress) return false;
    return this.status >= 400 && this.status < 500 && ![401, 408, 426, 429].includes(this.status);
  }

  /** Log-safe summary: codes and IDs only, never details or copy (API Part 1 §1.11). */
  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      kind: this.kind,
      code: this.code,
      rawCode: this.rawCode,
      status: this.status,
      requestId: this.requestId,
      retryAfter: this.retryAfter,
    };
  }
}

export function isStucoApiError(value: unknown): value is StucoApiError {
  return value instanceof StucoApiError;
}

/**
 * Catalogue code for a response that has no usable error envelope (e.g. the Supabase gateway
 * rejecting an expired JWT). Only statuses that the §1.5 table ties to exactly one code are
 * mapped; anything else is `internal_error` (§1.4).
 */
export function codeForBareStatus(status: number): ErrorCode {
  switch (status) {
    case 401:
      return "unauthenticated"; // §1.5 "No session or expired session", §2.1
    case 413:
      return "payload_too_large"; // §1.5 (D74), §2.1
    case 426:
      return "upgrade_required"; // §1.4, §1.5
    case 429:
      return "rate_limited"; // §1.5, §1.10
    default:
      return "internal_error";
  }
}

/** Catalogue copy for a code, falling back to the `internal_error` copy. */
export function catalogueMessage(code: ErrorCode): string {
  return ERROR_CATALOGUE[code].message ?? ERROR_CATALOGUE.internal_error.message ?? "Something went wrong.";
}

/**
 * Copy for an error the server sent without a message: the catalogue copy with its placeholders
 * filled from the primitive values of `details` (e.g. `details.min_age` → `{min_age}`).
 */
export function fallbackMessage(code: ErrorCode, details?: Readonly<Record<string, unknown>>): string {
  return formatMessage(code, "default", primitiveDetails(details));
}

export function kindFor(status: number, code: ErrorCode): StucoApiErrorKind {
  if (status === 426 || code === "upgrade_required") return "upgrade_required";
  if (code === "maintenance") return "maintenance";
  return "api";
}
