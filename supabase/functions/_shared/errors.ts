// API errors for Edge Functions (API Part 1 §1.5, §2; ADR-017).
//
// Handlers throw ApiError (or let a PostgREST error propagate through db.ts); the harness turns
// it into the §1.5 envelope with the catalogue HTTP status and copy from @stuco/core. Anything
// that is not an ApiError becomes 500 `internal_error` with the request id and nothing else:
// no exception text, stack, SQL or Postgres detail ever reaches the client.
// Timestamps inside `details` are sent as UTC `Z` (D75; @stuco/core/time), so a stored error and
// its replay are identical.

import {
  fromPostgrestError,
  HTTP_ERROR_STATUSES,
  httpStatusFor,
  normaliseErrorCode,
  toErrorEnvelope,
  type ApiErrorEnvelope,
  type ErrorCode,
  type HttpErrorStatus,
  type MessageAudience,
  type MessageParams,
  type PostgrestErrorLike,
} from "@stuco/core/constants/index.ts";
import { normaliseTimestamps } from "@stuco/core/time/index.ts";

export interface ApiErrorOptions {
  readonly details?: Readonly<Record<string, unknown>>;
  /** Seconds, for 429 `rate_limited` (§1.10). Also sent as the `Retry-After` header. */
  readonly retryAfter?: number;
  /** Placeholder values for the catalogue copy, e.g. `{ n: 4 }`. */
  readonly params?: MessageParams;
  /** Overrides the catalogue copy, e.g. the configured `maintenance` message (§1.12). */
  readonly message?: string;
  /** Extra response headers. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Original error, kept for the local debug log and the scrubbed Sentry event only. Never serialised. */
  readonly cause?: unknown;
  /**
   * Set by withIdempotency when it rebuilds a stored error: the envelope then carries
   * `meta.replayed = true` (D75; API Part 1 §1.5, §1.6).
   */
  readonly replayed?: boolean;
  /**
   * The stored HTTP status of a replayed error (D75: a replay keeps its stored status, even if
   * the catalogue status of the code has changed since). Ignored unless it is a catalogue status.
   */
  readonly status?: number;
}

/** An error with a catalogue code. Unknown codes are normalised to `internal_error` (§1.4). */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly options: ApiErrorOptions;

  constructor(code: string, options: ApiErrorOptions = {}) {
    const normalised = normaliseErrorCode(code);
    super(normalised);
    this.name = "ApiError";
    this.code = normalised;
    this.options = options;
  }
}

/** True for a PostgREST / supabase-js error object (`{ code, message, details, hint }`). */
export function isPostgrestErrorLike(value: unknown): value is PostgrestErrorLike {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    "message" in value &&
    (typeof (value as { code: unknown }).code === "string" || (value as { code: unknown }).code === null)
  );
}

/**
 * SQL → API mapping (§1.5) via core's fromPostgrestError: P0001 → the raised code (after the
 * SQL alias map) with its catalogue status, default 422; 42501 → 403 `forbidden`; 23505 → 409
 * `conflict`; 23514 → `slug_reserved` / `validation_failed`; anything else → 500
 * `internal_error`. Only P0001 details (built by our own SQL) are passed on.
 */
export function apiErrorFromPostgrest(error: PostgrestErrorLike): ApiError {
  const mapped = fromPostgrestError(error);
  return new ApiError(mapped.code, {
    ...(mapped.details === undefined ? {} : { details: mapped.details }),
    cause: error,
  });
}

/** Normalises anything thrown inside a handler to an ApiError. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (isPostgrestErrorLike(error)) return apiErrorFromPostgrest(error);
  return new ApiError("internal_error", { cause: error });
}

export interface ErrorBody {
  readonly status: HttpErrorStatus;
  readonly body: ApiErrorEnvelope;
  readonly headers: Readonly<Record<string, string>>;
}

/** Builds the §1.5 error envelope, status and extra headers for an ApiError. */
export function errorBody(error: ApiError, requestId: string, audience: MessageAudience): ErrorBody {
  const { details, retryAfter, params, message, headers } = error.options;
  const { status: catalogueStatus, body } = toErrorEnvelope(error.code, {
    requestId,
    audience,
    ...(details === undefined ? {} : { details: normaliseTimestamps(details) }),
    ...(retryAfter === undefined ? {} : { retryAfter }),
    ...(params === undefined ? {} : { params }),
    ...(message === undefined ? {} : { message }),
  });
  const extra: Record<string, string> = { ...(headers ?? {}) };
  if (retryAfter !== undefined) extra["Retry-After"] = String(retryAfter);
  return { status: statusOf(error, catalogueStatus), body, headers: extra };
}

function isHttpErrorStatus(value: unknown): value is HttpErrorStatus {
  return (HTTP_ERROR_STATUSES as readonly unknown[]).includes(value);
}

function statusOf(error: ApiError, catalogueStatus: HttpErrorStatus): HttpErrorStatus {
  const stored = error.options.status;
  return error.options.replayed === true && isHttpErrorStatus(stored) ? stored : catalogueStatus;
}

/** The HTTP status the error is sent with (a replay keeps its stored status). */
export function errorStatus(error: ApiError): HttpErrorStatus {
  return statusOf(error, httpStatusFor(error.code));
}

/** True when the error is a server-side failure (5xx). */
export function isServerError(error: ApiError): boolean {
  return errorStatus(error) >= 500;
}
