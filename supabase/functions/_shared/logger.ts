// Structured request logging with a hard privacy guard (API Part 1 §1.11; CLAUDE.md rule 3).
//
// Exactly one JSON line per request with the §1.11 fields plus `error_code`:
//   request_id, function, api_version, client, user_type, entity_id, outcome, duration_ms,
//   replayed, error_code
// `outcome` is "ok" or the error code (§1.11 "outcome (ok / error code)"); `error_code` repeats
// the code (or null) so log queries can filter errors without string tests.
//
// The guard has two layers:
//   1. Allow-list: only the fields above are ever written, and each has a strict validator
//      (UUID, enum, version pattern, number, boolean). A value that fails is replaced with
//      "invalid" or null, so nothing free-form reaches the log through a known field.
//   2. Value scrubbing (scrubText): anything free-form (only the local debug line) is passed
//      through redaction patterns for emails, bearer tokens and JWTs, Supabase keys, S1 QR
//      tokens, backup codes, one-time codes, coordinates, phone numbers and long secrets.
// Request bodies, headers and exception messages are never logged in staging or production.

import type { RequestContext, UserType } from "./context.ts";

export const LOG_FIELDS = [
  "request_id",
  "function",
  "api_version",
  "client",
  "user_type",
  "entity_id",
  "outcome",
  "duration_ms",
  "replayed",
  "error_code",
] as const;

export type LogField = (typeof LOG_FIELDS)[number];
export type LogLine = Record<LogField, string | number | boolean | null>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UUID_GLOBAL = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
const FUNCTION_NAME = /^[a-z][a-z0-9-]{0,63}$/;
const API_VERSION = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Same shape http.ts accepts for `X-Stuco-Client` (e.g. `student-ios/1.0.3`, `web/2026.05.1`). */
export const CLIENT_PATTERN =
  /^[a-z]{2,16}(-[a-z]{2,16})?\/\d{1,6}(\.\d{1,6}){0,3}([-+][0-9A-Za-z.]{1,24})?$/;
const USER_TYPES: readonly UserType[] = [
  "admin",
  "business_user",
  "staff_device",
  "student",
  "partner",
  "anon",
  "service",
];

/**
 * Redaction patterns, applied in order. UUIDs are masked before these run and restored after
 * (they are opaque IDs, allowed in logs), so the digit and secret patterns never mangle them.
 */
const REDACTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  // Authorization header values and bare bearer tokens.
  [/\bbearer\s+[^\s"',;]+/gi, "Bearer [redacted]"],
  // JWTs (header.payload.signature, base64url, header starts with `eyJ`).
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, "[jwt]"],
  // New-style Supabase keys.
  [/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, "[key]"],
  // S1 QR tokens (ADR-016: `S1.<type>.<fields…>`).
  [/\bS1\.[A-Za-z0-9._-]+/g, "[qr]"],
  // Email addresses.
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, "[email]"],
  // Backup codes: 5-character member code + 3-character suffix, Crockford base32 with the
  // I/L/O aliases the normaliser accepts (ADR-016, security.md §8.1): dashed in any case, or
  // upper-case with a space or no separator (lower-case 8-letter words are left alone).
  [/\b[0-9A-Z]{5}-[0-9A-Z]{3}\b/gi, "[code]"],
  [/\b(?=[0-9A-Z ]*\d)[0-9A-Z]{5} ?[0-9A-Z]{3}\b/g, "[code]"],
  // Coordinate pairs ("51.3811, -2.3590") and labelled coordinates ("lat=51.38").
  [/-?\d{1,3}\.\d{2,}\s*[,;/ ]\s*-?\d{1,3}\.\d{2,}/g, "[coords]"],
  [/\b(?:lat|lng|lon|latitude|longitude)\b["']?\s*[:=]\s*["']?-?\d+(?:\.\d+)?/gi, "[coords]"],
  // A lone decimal with 4+ decimal places in the latitude/longitude range.
  [/(?<![\d.])-?(?:1[0-7]\d|\d{1,2}|180)\.\d{4,}(?![\d.])/g, "[coord]"],
  // Phone numbers (international or UK national format).
  [/(?:\+|\b00)\d{1,3}[\s-]?\d(?:[\s-]?\d){6,12}\b/g, "[phone]"],
  [/\b0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}\b/g, "[phone]"],
  // Long hex or base64/base64url runs (secrets, hashes, device secrets).
  [/\b[0-9a-f]{24,}\b/gi, "[secret]"],
  [/[A-Za-z0-9+/_-]{32,}={0,2}/g, "[secret]"],
  // 4–6 digit one-time codes, till codes and verification codes in free text.
  [/(?<![\d.])\d{4,6}(?![\d.])/g, "[digits]"],
];

function lettersFor(index: number): string {
  let out = "";
  let n = index;
  do {
    out = String.fromCharCode(97 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/** Private-use character delimiting UUID placeholders while the redactions run. */
const MARK = "\uE000";

/** Replaces C0 control characters, DEL and the placeholder mark with spaces. */
function stripControl(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f || ch === MARK ? " " : ch;
  }
  return out;
}

/** Redacts PII and secrets from free text. Used for anything not covered by a field validator. */
export function scrubText(text: string, maxLength = 300): string {
  // Control characters and the placeholder mark out first, so input can't forge a placeholder.
  let out = stripControl(text);
  const uuids: string[] = [];
  out = out.replace(UUID_GLOBAL, (match) => {
    uuids.push(match);
    return `${MARK}${lettersFor(uuids.length - 1)}${MARK}`;
  });
  for (const [pattern, replacement] of REDACTIONS) out = out.replace(pattern, replacement);
  out = out.replace(new RegExp(`${MARK}([a-z]+)${MARK}`, "g"), (_m, letters: string) => {
    let index = 0;
    for (const ch of letters) index = index * 26 + (ch.charCodeAt(0) - 96);
    return uuids[index - 1] ?? "[redacted]";
  });
  return out.length > maxLength ? `${out.slice(0, maxLength)}…` : out;
}

function uuidOrNull(value: unknown): string | null {
  return typeof value === "string" && UUID.test(value) ? value.toLowerCase() : null;
}

function patternOr(value: unknown, pattern: RegExp, fallback: string | null): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" && pattern.test(value) ? value : fallback;
}

export interface RequestOutcome {
  /** null for success. */
  readonly errorCode: string | null;
}

/** Builds the allow-listed log line for a finished request. Exported for tests. */
export function buildLogLine(ctx: RequestContext, outcome: RequestOutcome, now = performance.now()): LogLine {
  const errorCode = patternOr(outcome.errorCode, CODE, "internal_error");
  return {
    request_id: uuidOrNull(ctx.requestId) ?? "invalid",
    function: patternOr(ctx.functionName, FUNCTION_NAME, "invalid"),
    api_version: patternOr(ctx.apiVersion, API_VERSION, "invalid"),
    client: patternOr(ctx.client?.raw ?? null, CLIENT_PATTERN, "invalid"),
    user_type: USER_TYPES.includes(ctx.log.userType) ? ctx.log.userType : "anon",
    entity_id: uuidOrNull(ctx.log.entityId),
    outcome: errorCode ?? "ok",
    duration_ms: Math.max(0, Math.round(now - ctx.startedAt)),
    replayed: ctx.log.replayed === true,
    error_code: errorCode,
  };
}

/** Writes the single request log line (stdout, one JSON object). */
export function logRequest(ctx: RequestContext, outcome: RequestOutcome, now = performance.now()): void {
  const line = buildLogLine(ctx, outcome, now);
  // Re-serialise through the allow-list so a future change to buildLogLine cannot add a field.
  const safe: Partial<LogLine> = {};
  for (const field of LOG_FIELDS) safe[field] = line[field];
  console.log(JSON.stringify(safe));
}

/**
 * Local development only (STUCO_ENV=local): one extra scrubbed line describing an unexpected
 * error, so a developer can see why a request returned 500. Never written in staging or
 * production, where error tracking belongs to Sentry with its own scrubbing (§1.11).
 */
export function logLocalDebug(ctx: RequestContext, error: unknown, enabled: boolean): void {
  if (!enabled) return;
  let description: string;
  if (error instanceof Error) {
    description = `${error.name}: ${error.message}`;
  } else if (typeof error === "object" && error !== null) {
    const e = error as { code?: unknown; message?: unknown };
    description = `code=${String(e.code ?? "")} message=${String(e.message ?? "")}`;
  } else {
    description = String(error);
  }
  console.error(
    JSON.stringify({
      level: "debug",
      request_id: uuidOrNull(ctx.requestId) ?? "invalid",
      function: patternOr(ctx.functionName, FUNCTION_NAME, "invalid"),
      debug_error: scrubText(description),
    }),
  );
}
