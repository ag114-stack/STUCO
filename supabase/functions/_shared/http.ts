// The Edge Function harness: one wrapper that every function uses.
//
//   serve({ name: "scan", methods: ["POST"], clientVersion: true }, async (ctx) => {
//     const user = await requireUser(ctx);
//     await enforceRateLimit(ctx, "scan", user.id);
//     return withIdempotency(ctx, { userId: user.id }, async () => {
//       const body = await parseBody(ctx, ScanReq);
//       …
//       return ok(result);
//     });
//   });
//
// Per request, in order:
//   1. Request id: a valid incoming `X-Request-Id` UUID is kept, otherwise a new UUID is made;
//      it is echoed in the `X-Request-Id` response header, `meta`/`error.request_id` and the log
//      line (API Part 1 §1.3).
//   2. CORS (cors.ts); OPTIONS preflights are answered here and never reach the handler.
//   3. Method check (only the declared methods; anything else is 404 `not_found` with `Allow`).
//   4. Maintenance (§1.12) unless the function opts out with `maintenance: "skip"`. Only
//      callers that are not apps may opt out: `health` (clock check), `stripe-webhook` (a 503
//      would make Stripe retry and back off for days), and the cron-called `cron-dispatch` and
//      `notify` (pg_cron work such as purges and essential emails must continue during an
//      app maintenance window).
//   5. Forced upgrade (§1.4), opt-in with `clientVersion: true`.
//   6. The handler. It returns ok(data) → `{ data, meta: { request_id, server_time, replayed? } }`
//      (§1.5), or a raw Response (webhooks), or throws. Thrown errors become the §1.5 error
//      envelope; anything unexpected is 500 `internal_error` with only the request id.
//      Every timestamp in `data` and in error `details` is sent as UTC `Z` with microseconds
//      kept (D75; @stuco/core/time normaliseTimestamps). A replayed stored error keeps its
//      stored status and carries `meta: { request_id, server_time, replayed: true }` next to
//      `error` (D75; API Part 1 §1.5). A 5xx is reported to Sentry, scrubbed (sentry.ts).
//   7. Exactly one structured log line (logger.ts, §1.11), whatever happened.

import { API_VERSION_PATTERN, HEADERS, type MessageAudience } from "@stuco/core/constants/index.ts";
import { normaliseTimestamps } from "@stuco/core/time/index.ts";
import { enforceClientVersion, enforceMaintenance } from "./app-config.ts";
import type { ClientApp, ClientInfo, RequestContext } from "./context.ts";
import { corsHeaders, preflightResponse } from "./cors.ts";
import { isLocal } from "./env.ts";
import { ApiError, errorBody, isServerError, toApiError } from "./errors.ts";
import { CLIENT_PATTERN, logLocalDebug, logRequest } from "./logger.ts";
import { isOk, type Ok } from "./result.ts";
import { captureServerError } from "./sentry.ts";

export type HttpMethod = "GET" | "POST";

export interface ServeOptions {
  /** Function name (folder name), e.g. `health`. Used in logs and as the idempotency endpoint. */
  readonly name: string;
  readonly methods: readonly HttpMethod[];
  /**
   * `enforce` (default): 503 `maintenance` while the caller's app is in maintenance (§1.12).
   * `skip`: only for non-app callers (health, stripe-webhook, cron-dispatch, notify).
   */
  readonly maintenance?: "enforce" | "skip";
  /** Opt-in 426 `upgrade_required` check against `app_config.min_supported_version` (§1.4). */
  readonly clientVersion?: boolean;
}

export type Handler = (ctx: RequestContext) => Promise<Ok | Response>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FUNCTION_NAME = /^[a-z][a-z0-9-]{0,63}$/;

/** Keeps a valid incoming request id (any UUID version), otherwise generates one. */
export function resolveRequestId(req: Request): string {
  const incoming = req.headers.get(HEADERS.requestId)?.trim();
  return incoming !== undefined && UUID.test(incoming) ? incoming.toLowerCase() : crypto.randomUUID();
}

/** Parses `X-Stuco-Client` (`student-ios/1.0.3`, `business-android/1.0.0`, `web/2026.05.1`). */
export function parseClient(value: string | null): ClientInfo | null {
  if (value === null) return null;
  const raw = value.trim();
  if (!CLIENT_PATTERN.test(raw)) return null;
  const [product = "", version = ""] = raw.split("/", 2);
  const [appPart = "", platform = null] = product.split("-", 2);
  const app: ClientApp | null =
    appPart === "student" || appPart === "business" || appPart === "web" ? appPart : null;
  return { raw, app, platform, version };
}

function audienceFor(client: ClientInfo | null): MessageAudience {
  if (client?.app === "business") return "staff";
  if (client?.app === "student") return "student";
  return "default";
}

/** Builds the per-request context (exported for the test helpers). */
export function createContext(req: Request, name: string, startedAt: number): RequestContext {
  const client = parseClient(req.headers.get(HEADERS.client));
  const apiVersion = req.headers.get(HEADERS.apiVersion)?.trim() ?? null;
  return {
    req,
    url: new URL(req.url),
    functionName: name,
    requestId: resolveRequestId(req),
    apiVersion: apiVersion !== null && API_VERSION_PATTERN.test(apiVersion) ? apiVersion : null,
    client,
    audience: audienceFor(client),
    startedAt,
    log: { userType: "anon", entityId: null, replayed: false },
  };
}

function baseHeaders(ctx: RequestContext, local: boolean): Headers {
  const headers = new Headers(corsHeaders(ctx.req.headers.get("Origin"), local));
  headers.set("X-Request-Id", ctx.requestId);
  headers.set("Cache-Control", "no-store");
  return headers;
}

function json(status: number, body: unknown, headers: Headers): Response {
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

/** Success envelope (§1.5). */
export function successResponse(ctx: RequestContext, result: Ok, local: boolean): Response {
  const headers = baseHeaders(ctx, local);
  for (const [k, v] of Object.entries(result.headers)) headers.set(k, v);
  const meta = {
    request_id: ctx.requestId,
    server_time: new Date().toISOString(),
    ...(result.replayed ? { replayed: true } : {}),
  };
  return json(result.status, { data: normaliseTimestamps(result.data), meta }, headers);
}

/** Error envelope (§1.5). */
export function errorResponse(ctx: RequestContext, error: ApiError, local: boolean): Response {
  const { status, body, headers: extra } = errorBody(error, ctx.requestId, ctx.audience);
  const headers = baseHeaders(ctx, local);
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  if (error.options.replayed === true) {
    const meta = { request_id: ctx.requestId, server_time: new Date().toISOString(), replayed: true };
    return json(status, { ...body, meta }, headers);
  }
  return json(status, body, headers);
}

/**
 * Builds the request handler (exported separately from serve() so it can be tested): put the
 * options and handler in `handler.ts`, call serve() from `index.ts`, and test with
 * `createHandler(options, handler)` (supabase/functions/README.md).
 */
export function createHandler(options: ServeOptions, handler: Handler): (req: Request) => Promise<Response> {
  if (!FUNCTION_NAME.test(options.name)) throw new Error("serve(): invalid function name");
  return async (req: Request): Promise<Response> => {
    const ctx = createContext(req, options.name, performance.now());
    const local = isLocal();

    if (req.method === "OPTIONS") {
      logRequest(ctx, { errorCode: null }, performance.now());
      return preflightResponse(req, local, ctx.requestId);
    }

    let response: Response;
    let errorCode: string | null = null;
    try {
      if (!(options.methods as readonly string[]).includes(req.method)) {
        throw new ApiError("not_found", { headers: { Allow: [...options.methods, "OPTIONS"].join(", ") } });
      }
      if (options.maintenance !== "skip") await enforceMaintenance(ctx);
      if (options.clientVersion === true) await enforceClientVersion(ctx);

      const result = await handler(ctx);
      if (isOk(result)) {
        response = successResponse(ctx, result, local);
      } else {
        // Raw responses (e.g. webhooks) still get the request id and CORS headers.
        const headers = baseHeaders(ctx, local);
        result.headers.forEach((v, k) => headers.set(k, v));
        response = new Response(result.body, { status: result.status, headers });
      }
    } catch (thrown) {
      const error = toApiError(thrown);
      errorCode = error.code;
      if (isServerError(error)) {
        logLocalDebug(ctx, error.options.cause ?? thrown, local);
        captureServerError(ctx, error, error.options.cause ?? thrown);
      }
      response = errorResponse(ctx, error, local);
    }
    logRequest(ctx, { errorCode }, performance.now());
    return response;
  };
}

/** Starts the function: `serve(options, handler)` at the bottom of each `index.ts`. */
export function serve(options: ServeOptions, handler: Handler): void {
  Deno.serve(createHandler(options, handler));
}
