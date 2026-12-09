// Server-side error reporting to Sentry (founder decisions 2026-12-08 §6; INF-28; CLAUDE.md
// rule 3, zero PII).
//
// A small zero-dependency client: no SDK is bundled. An event is built here, passed through the
// `beforeSend` scrubber, wrapped in a Sentry envelope and POSTed with fetch to the project's
// envelope endpoint, which is derived from SENTRY_DSN (`https://<key>@<host>/<project>` →
// `https://<host>/api/<project>/envelope/`). With no (or a malformed) DSN every call is a no-op.
//
//   captureServerError(ctx, error, thrown)  http.ts calls it for 5xx responses only; configured
//                                           states (`maintenance`, `places_unavailable` with no
//                                           Places key) are skipped, not reported.
//   captureIssue(ctx, code)                 a message-only event for a degraded path that still
//                                           answered (e.g. `broadcast_failed`).
//
// Guarantees:
//   - Never throws and never delays the response: the send runs in the background (handed to
//     `EdgeRuntime.waitUntil` when the runtime has it) with a 2 s timeout, and its failure is
//     swallowed without logging.
//   - SENTRY_OPTIONS: `sendDefaultPii: false` (no user, IP, request, cookies or headers are ever
//     attached), `tracesSampleRate: 0` (no performance data), no breadcrumbs, and a `beforeSend`
//     scrubber that deletes user/request/extra/breadcrumbs/server_name/contexts and frame
//     variables, redacts emails, bearer tokens and JWTs, Supabase keys, QR tokens, backup and
//     member codes, coordinates, phone numbers and long secrets from every message, and keeps
//     only the allow-listed tags `fn`, `code`, `request_id` and `env`.
//   - Request bodies, headers and user ids are never read here.
// Staging verification of envelope ingestion from the Edge runtime: OQ-VER-39.

import type { RequestContext } from "./context.ts";
import { appVersion, sentryDsn, stucoEnv } from "./env.ts";
import type { ApiError } from "./errors.ts";
import { scrubText } from "./logger.ts";

/** How long one envelope POST may take before it is abandoned. */
export const SENTRY_SEND_TIMEOUT_MS = 2000;
/** Only these tags ever reach Sentry. */
export const SENTRY_TAG_ALLOW_LIST = ["fn", "code", "request_id", "env"] as const;
const SDK = { name: "stuco.edge", version: "1.0.0" } as const;

export interface SentryFrame {
  function?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
  in_app?: boolean;
  vars?: unknown;
  [key: string]: unknown;
}

export interface SentryEvent {
  event_id: string;
  timestamp: number;
  platform: "javascript";
  level: "error" | "warning";
  logger: string;
  release: string;
  environment: string;
  tags: Record<string, string>;
  message?: { formatted: string };
  exception?: {
    values: Array<{ type: string; value: string; stacktrace?: { frames: SentryFrame[] } }>;
  };
  [key: string]: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TAG_PATTERNS: Readonly<Record<(typeof SENTRY_TAG_ALLOW_LIST)[number], RegExp>> = {
  fn: /^[a-z][a-z0-9-]{0,63}$/,
  code: /^[a-z][a-z0-9_]{0,63}$/,
  request_id: UUID,
  env: /^(local|staging|production)$/,
};
/** Event keys that may carry personal data; deleted whatever put them there. */
const DROPPED_KEYS = ["user", "request", "extra", "breadcrumbs", "server_name", "contexts", "modules"];
/** Frame keys that may carry runtime values or source text. */
const DROPPED_FRAME_KEYS = ["vars", "pre_context", "context_line", "post_context", "abs_path"];

/** Exception types are class names (or `PostgrestError[SQLSTATE]`); anything else becomes `Error`. */
const EXCEPTION_TYPE = /^[A-Za-z][A-Za-z0-9_]{0,63}(\[[0-9A-Z]{5}\])?$/;
/** A bare 5-character member code (Crockford base32 with at least one digit), ADR-016. */
const MEMBER_CODE = /\b(?=[0-9A-Z]{5}\b)(?=[A-Z]*\d)[0-9A-Z]{5}\b/g;
/** `member_code: …`, `token=…`, `secret: …`-style labelled values. */
const LABELLED_SECRET =
  /\b(member_code|backup_code|token|qr|secret|password|code|apikey|api_key)\b["']?\s*[:=]\s*["']?[^\s"',;]+/gi;

/** Redacts PII and secrets from a free-text value bound for Sentry. */
export function scrubSentryText(text: string, maxLength = 500): string {
  const labelled = text.replace(LABELLED_SECRET, (_m, label: string) => `${label}=[redacted]`);
  return scrubText(labelled, maxLength).replace(MEMBER_CODE, "[code]");
}

function scrubFrames(frames: unknown): SentryFrame[] {
  if (!Array.isArray(frames)) return [];
  return frames.flatMap((frame: unknown) => {
    if (typeof frame !== "object" || frame === null) return [];
    const copy: SentryFrame = { ...(frame as SentryFrame) };
    for (const key of DROPPED_FRAME_KEYS) delete copy[key];
    if (typeof copy.function === "string") copy.function = scrubSentryText(copy.function, 120);
    if (typeof copy.filename === "string") copy.filename = scrubSentryText(copy.filename, 200);
    return [copy];
  });
}

/**
 * The `beforeSend` scrubber. Returns a scrubbed copy (never mutates its input), or null to
 * drop an event that has neither a message nor an exception left.
 */
export function scrubEvent(event: SentryEvent): SentryEvent | null {
  const out: SentryEvent = { ...event };
  for (const key of DROPPED_KEYS) delete out[key];
  const tags: Record<string, string> = {};
  for (const name of SENTRY_TAG_ALLOW_LIST) {
    const value = event.tags?.[name];
    if (typeof value === "string" && TAG_PATTERNS[name].test(value)) tags[name] = value;
  }
  out.tags = tags;
  if (event.message !== undefined) out.message = { formatted: scrubSentryText(event.message.formatted) };
  if (event.exception !== undefined) {
    out.exception = {
      values: event.exception.values.map((value) => ({
        type: EXCEPTION_TYPE.test(value.type) ? value.type : "Error",
        value: scrubSentryText(value.value),
        ...(value.stacktrace === undefined
          ? {}
          : { stacktrace: { frames: scrubFrames(value.stacktrace.frames) } }),
      })),
    };
  }
  return out.message === undefined && out.exception === undefined ? null : out;
}

/** SDK-style options. The client below honours each of them; tests assert them. */
export const SENTRY_OPTIONS = Object.freeze({
  sendDefaultPii: false,
  tracesSampleRate: 0,
  maxBreadcrumbs: 0,
  defaultIntegrations: false,
  beforeBreadcrumb: (): null => null,
  beforeSend: scrubEvent,
});

interface ParsedDsn {
  readonly publicKey: string;
  readonly envelopeUrl: string;
}

/** `https://<key>@<host>/<project>` → the envelope endpoint and public key; null if malformed. */
export function parseDsn(dsn: string | null): ParsedDsn | null {
  if (dsn === null) return null;
  const match = /^https:\/\/([^@\s/:]+)(?::[^@\s/]*)?@([^/\s]+)\/(\d+)$/.exec(dsn);
  if (match === null) return null;
  const [, publicKey = "", host = "", project = ""] = match;
  return { publicKey, envelopeUrl: `https://${host}/api/${project}/envelope/` };
}

/** Background sends not yet settled (awaited by flushSentry in tests). */
const pending = new Set<Promise<void>>();

type WaitUntil = (promise: Promise<unknown>) => void;

function runtimeWaitUntil(): WaitUntil | null {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: unknown } }).EdgeRuntime;
  return typeof runtime?.waitUntil === "function" ? (runtime.waitUntil.bind(runtime) as WaitUntil) : null;
}

function buildEnvelope(event: SentryEvent): string {
  const payload = JSON.stringify(event);
  const header = JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), sdk: SDK });
  const item = JSON.stringify({
    type: "event",
    content_type: "application/json",
    length: new TextEncoder().encode(payload).byteLength,
  });
  return `${header}\n${item}\n${payload}\n`;
}

async function post(dsn: ParsedDsn, envelope: string): Promise<void> {
  try {
    const response = await fetch(dsn.envelopeUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=${SDK.name}/${SDK.version}`,
      },
      body: envelope,
      signal: AbortSignal.timeout(SENTRY_SEND_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
  } catch {
    // Reporting is best effort: a Sentry outage must never affect the request or the logs.
  }
}

function send(event: SentryEvent): void {
  const dsn = parseDsn(sentryDsn());
  if (dsn === null) return;
  const scrubbed = SENTRY_OPTIONS.beforeSend(event);
  if (scrubbed === null) return;
  const promise = post(dsn, buildEnvelope(scrubbed));
  pending.add(promise);
  void promise.finally(() => pending.delete(promise));
  runtimeWaitUntil()?.(promise);
}

function baseEvent(ctx: RequestContext, level: SentryEvent["level"], code: string): SentryEvent {
  const env = stucoEnv();
  return {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: Date.now() / 1000,
    platform: "javascript",
    level,
    logger: "edge-function",
    release: appVersion(),
    environment: env,
    tags: { fn: ctx.functionName, code, request_id: ctx.requestId, env },
  };
}

const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;

/** Parses a V8 stack into Sentry frames (oldest first), keeping only paths below `functions/`. */
function framesOf(stack: string | undefined): SentryFrame[] {
  if (stack === undefined) return [];
  const frames: SentryFrame[] = [];
  for (const line of stack.split("\n").slice(1, 31)) {
    const match = V8_FRAME.exec(line);
    if (match === null) continue;
    const [, fn, file = "", lineno = "0", colno = "0"] = match;
    const index = file.lastIndexOf("/functions/");
    const filename = index >= 0 ? file.slice(index + "/functions/".length) : (file.split("/").pop() ?? "");
    frames.push({
      ...(fn === undefined ? {} : { function: fn }),
      filename,
      lineno: Number(lineno),
      colno: Number(colno),
      in_app: !filename.includes("node_modules") && !filename.startsWith("npm:"),
    });
  }
  return frames.reverse();
}

function exceptionOf(thrown: unknown): {
  type: string;
  value: string;
  stacktrace?: { frames: SentryFrame[] };
} {
  if (thrown instanceof Error) {
    const frames = framesOf(thrown.stack);
    return {
      type: thrown.name || "Error",
      value: thrown.message,
      ...(frames.length === 0 ? {} : { stacktrace: { frames } }),
    };
  }
  if (typeof thrown === "object" && thrown !== null && "message" in thrown) {
    // PostgREST errors arrive as plain objects ({ code, message, details, hint }); details and
    // hint can quote row values, so only the SQLSTATE (in the type) and the message (scrubbed)
    // are kept.
    const { code, message } = thrown as { code?: unknown; message?: unknown };
    const sqlState = typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? `[${code}]` : "";
    return { type: `PostgrestError${sqlState}`, value: typeof message === "string" ? message : "" };
  }
  return { type: "Error", value: typeof thrown === "string" ? thrown : "non-error value thrown" };
}

/**
 * 5xx answers that report a configured state rather than a fault, so they are never sent to
 * Sentry: `maintenance` (refused on every app request while app_config.maintenance_mode is on)
 * and `places_unavailable` when GOOGLE_PLACES_API_KEY is unset (cause `places_key_missing`).
 * Reporting them would send one event per request and use up the quota that real faults need.
 * Google timeouts, HTTP failures and bad shapes are still reported.
 */
export function isConfiguredState(error: ApiError): boolean {
  return (
    error.code === "maintenance" ||
    (error.code === "places_unavailable" && error.options.cause === "places_key_missing")
  );
}

/**
 * Reports a 5xx: one scrubbed event tagged with the function, error code, request id and
 * environment. Call only for server errors (http.ts does). Configured states
 * (isConfiguredState) send nothing. Never throws, never awaits the send.
 */
export function captureServerError(ctx: RequestContext, error: ApiError, thrown: unknown): void {
  try {
    if (isConfiguredState(error)) return;
    if (parseDsn(sentryDsn()) === null) return;
    send({ ...baseEvent(ctx, "error", error.code), exception: { values: [exceptionOf(thrown)] } });
  } catch {
    // Never let reporting break a response.
  }
}

/**
 * Reports a degraded path that still answered (e.g. `broadcast_failed`, `revalidate_failed`):
 * a message-only event whose message is the code itself. Never throws.
 */
export function captureIssue(ctx: RequestContext, code: string): void {
  try {
    if (parseDsn(sentryDsn()) === null) return;
    const safe = TAG_PATTERNS.code.test(code) ? code : "invalid_issue_code";
    send({ ...baseEvent(ctx, "warning", safe), message: { formatted: safe } });
  } catch {
    // Never let reporting break a response.
  }
}

/** Waits for background sends to settle (tests; at most `timeoutMs`). */
export async function flushSentry(timeoutMs = SENTRY_SEND_TIMEOUT_MS): Promise<void> {
  if (pending.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.allSettled([...pending]),
    new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs))),
  ]);
  clearTimeout(timer);
}
