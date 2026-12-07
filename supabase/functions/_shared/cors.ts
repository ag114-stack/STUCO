// CORS for browser callers (web portal, admin, partner pages). Mobile apps send no Origin and
// are unaffected. Origins are an explicit allow-list (API Part 1 §1.1 environment table,
// web.md): never `*`, and no `Access-Control-Allow-Credentials`, because Edge Functions are
// authorised by the bearer token, not cookies.

/** Production and staging web origins. */
export const ALLOWED_ORIGINS: readonly string[] = [
  "https://stuco.app",
  "https://admin.stuco.app",
  "https://business.stuco.app",
  "https://staging.stuco.app",
];

/** Added only when STUCO_ENV=local (Next.js dev server, API Part 1 §1.1 "Local"). */
export const LOCAL_ORIGINS: readonly string[] = ["http://localhost:3000", "http://127.0.0.1:3000"];

/** Request headers a browser may send (API Part 1 §1.3, plus `x-cron-secret` from §1.1). */
export const ALLOWED_HEADERS = [
  "authorization",
  "apikey",
  "content-type",
  "x-client-info", // added by supabase-js to every request
  "x-request-id",
  "idempotency-key",
  "x-stuco-client",
  "x-stuco-api",
  "x-stuco-installation",
  "x-cron-secret",
] as const;

/** Response headers a browser may read. */
export const EXPOSED_HEADERS = ["x-request-id", "retry-after"] as const;

export const ALLOWED_METHODS = ["GET", "POST", "OPTIONS"] as const;

/** Browsers may cache a successful preflight for this long (seconds). */
const PREFLIGHT_MAX_AGE_S = 600;

export function isAllowedOrigin(origin: string | null, local: boolean): origin is string {
  if (origin === null) return false;
  return ALLOWED_ORIGINS.includes(origin) || (local && LOCAL_ORIGINS.includes(origin));
}

/** CORS headers for an actual (non-preflight) response. Always varies on Origin. */
export function corsHeaders(origin: string | null, local: boolean): Record<string, string> {
  const headers: Record<string, string> = { Vary: "Origin" };
  if (isAllowedOrigin(origin, local)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Expose-Headers"] = EXPOSED_HEADERS.join(", ");
  }
  return headers;
}

/**
 * Response to an OPTIONS preflight. An allowed origin gets the full set of CORS headers; any
 * other origin gets 204 with no `Access-Control-Allow-Origin`, so the browser blocks the call.
 */
export function preflightResponse(req: Request, local: boolean, requestId: string): Response {
  const origin = req.headers.get("Origin");
  const headers: Record<string, string> = { ...corsHeaders(origin, local), "X-Request-Id": requestId };
  if (isAllowedOrigin(origin, local)) {
    headers["Access-Control-Allow-Methods"] = ALLOWED_METHODS.join(", ");
    headers["Access-Control-Allow-Headers"] = ALLOWED_HEADERS.join(", ");
    headers["Access-Control-Max-Age"] = String(PREFLIGHT_MAX_AGE_S);
    headers["Vary"] = "Origin, Access-Control-Request-Method, Access-Control-Request-Headers";
  }
  return new Response(null, { status: 204, headers });
}
