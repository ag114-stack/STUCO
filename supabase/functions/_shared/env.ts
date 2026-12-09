// Typed, fail-closed access to the Edge Function environment.
//
// Every variable is read lazily, so a function only fails for the variables it actually uses
// (the public `health?time=1` check must work even if CRON_SHARED_SECRET is not set). A missing
// required variable throws ConfigError, which the harness turns into 500 `internal_error`
// without revealing which variable is missing to the caller. The error message names the
// variable, never its value, and only appears in the local debug log line (logger.ts).
//
// Names provided by the Supabase Edge runtime (checked against the local CLI 3.5 runtime,
// `docker inspect supabase_edge_runtime_stuco`): SUPABASE_URL, SUPABASE_ANON_KEY,
// SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL, SUPABASE_JWKS. STUCO_* and CRON_SHARED_SECRET are
// project secrets set with `supabase secrets set` (hosted) or `--env-file` (local).
// Third-party secrets (Stripe, Turnstile, PostHog, Resend, Expo) and the IP-hash salt are read
// only by the functions that use them; each validates the value's shape, so a placeholder or a
// key of the wrong kind (a publishable `pk_` key where `sk_` is needed) fails closed too.
// docs/runbooks/environment-setup.md documents every variable read here.

/** Thrown when a required variable is missing or malformed. Never contains a value. */
export class ConfigError extends Error {
  constructor(
    readonly variable: string,
    reason = "is not set",
  ) {
    super(`Environment variable ${variable} ${reason}`);
    this.name = "ConfigError";
  }
}

/**
 * Test-only environment source (testing/env.ts). When set, `read()` uses it INSTEAD of
 * `Deno.env`, so unit tests run without `--allow-env` and never see the developer's real
 * secrets. Never call this from function code.
 */
let testSource: ReadonlyMap<string, string> | null = null;

/** Test hook: replace the environment with `vars` (null restores `Deno.env`). */
export function setEnvSourceForTests(vars: Readonly<Record<string, string>> | null): void {
  testSource = vars === null ? null : new Map(Object.entries(vars));
}

function read(name: string): string | undefined {
  const value = testSource !== null ? testSource.get(name) : Deno.env.get(name);
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

function required(name: string): string {
  const value = read(name);
  if (value === undefined) throw new ConfigError(name);
  return value;
}

/** Supabase API URL (Kong). Provided by the runtime; `http://kong:8000` inside the local stack. */
export function supabaseUrl(): string {
  const value = required("SUPABASE_URL");
  if (!/^https?:\/\/[^\s]+$/.test(value)) throw new ConfigError("SUPABASE_URL", "is not an http(s) URL");
  return value.replace(/\/+$/, "");
}

/**
 * Publishable (anon) key, used for user-scoped clients so `auth.uid()` and RLS apply
 * (API Part 1 decision A2). Provided by the runtime as SUPABASE_ANON_KEY. The new-style key may
 * be supplied as SUPABASE_PUBLISHABLE_KEY instead (security.md §8.4 notes the key migration).
 */
export function anonKey(): string {
  const value = read("SUPABASE_ANON_KEY") ?? read("SUPABASE_PUBLISHABLE_KEY");
  if (value === undefined) throw new ConfigError("SUPABASE_ANON_KEY");
  return value;
}

/**
 * Service-role key, used only for `svc_*` RPCs and the redemption/stamp RPCs (A2). Provided by
 * the runtime as SUPABASE_SERVICE_ROLE_KEY; SUPABASE_SECRET_KEY is accepted for the new-style key.
 * Never returned, logged or sent anywhere except to Supabase itself.
 */
export function serviceRoleKey(): string {
  const value = read("SUPABASE_SERVICE_ROLE_KEY") ?? read("SUPABASE_SECRET_KEY");
  if (value === undefined) throw new ConfigError("SUPABASE_SERVICE_ROLE_KEY");
  return value;
}

/**
 * Shared secret for cron → function calls (`x-cron-secret`, API Part 1 §1.1, Appendix A1–A2).
 * Must equal the Vault secret `cron_shared_secret`. Shorter than 32 characters is refused so a
 * placeholder or truncated value can never authenticate.
 */
export function cronSharedSecret(): string {
  const value = required("CRON_SHARED_SECRET");
  if (value.length < 32) throw new ConfigError("CRON_SHARED_SECRET", "is shorter than 32 characters");
  return value;
}

/** Release version reported by `health` (Appendix A2). Optional: defaults to "dev". */
export function appVersion(): string {
  const value = read("STUCO_VERSION");
  return value !== undefined && /^[0-9A-Za-z.+_-]{1,64}$/.test(value) ? value : "dev";
}

/** Git commit SHA reported by `health` (Appendix A2). Optional: null when unset or malformed. */
export function appCommit(): string | null {
  const value = read("STUCO_COMMIT");
  return value !== undefined && /^[0-9a-f]{7,40}$/i.test(value) ? value.toLowerCase() : null;
}

/** Deployment environment. Anything other than the three known values is treated as production. */
export type StucoEnv = "local" | "staging" | "production";

export function stucoEnv(): StucoEnv {
  const value = read("STUCO_ENV");
  return value === "local" || value === "staging" ? value : "production";
}

/** True only when STUCO_ENV=local: enables localhost CORS origins and the local debug log line. */
export function isLocal(): boolean {
  return stucoEnv() === "local";
}

// ---------- Web origin (redirect targets) ----------

/**
 * Public web origin used to build redirect URLs (Stripe Checkout success/cancel, links in
 * responses), e.g. `https://stuco.app`. Required by the functions that build such URLs.
 * Must be `https://` with no path; `http://` is accepted only when STUCO_ENV=local. Callers
 * append server-chosen paths only, never a client-supplied URL (no open redirects).
 */
export function webUrl(): string {
  const value = required("WEB_URL");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError("WEB_URL", "is not a URL");
  }
  const httpsOk = url.protocol === "https:";
  const localHttpOk = url.protocol === "http:" && isLocal();
  if (!(httpsOk || localHttpOk) || url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw new ConfigError("WEB_URL", "must be an https origin with no path");
  }
  return url.origin;
}

// ---------- Stripe (API Part 3 §10; integrations.md) ----------

/**
 * Stripe secret API key: `sk_live_…`/`sk_test_…`, or a restricted key `rk_…`. A publishable
 * `pk_` key is refused. Live keys are refused unless STUCO_ENV=production, so staging and
 * local can never charge a real card.
 */
export function stripeSecretKey(): string {
  const value = required("STRIPE_SECRET_KEY");
  if (!/^(sk|rk)_(live|test)_[0-9A-Za-z]{10,}$/.test(value)) {
    throw new ConfigError("STRIPE_SECRET_KEY", "is not a Stripe secret key");
  }
  if (value.includes("_live_") && stucoEnv() !== "production") {
    throw new ConfigError("STRIPE_SECRET_KEY", "is a live key outside production");
  }
  return value;
}

/** Signing secret of the Stripe webhook endpoint (`whsec_…`), for `stripe-webhook` only. */
export function stripeWebhookSecret(): string {
  const value = required("STRIPE_WEBHOOK_SECRET");
  if (!/^whsec_[0-9A-Za-z]{16,}$/.test(value)) {
    throw new ConfigError("STRIPE_WEBHOOK_SECRET", "is not a Stripe webhook secret");
  }
  return value;
}

// ---------- Cloudflare Turnstile (security.md §8; API Part 2 §9.3, Part 3 §12.1, Appendix A10) ----------

/**
 * Turnstile secret key for server-side token checks (turnstile.ts). Locally and in tests use
 * Cloudflare's documented test secrets: `1x0000000000000000000000000000000AA` (always passes)
 * or `2x0000000000000000000000000000000AA` (always fails). Test secrets are refused in
 * production.
 */
export function turnstileSecretKey(): string {
  const value = required("TURNSTILE_SECRET_KEY");
  if (!/^[0-9A-Za-z_-]{20,128}$/.test(value)) {
    throw new ConfigError("TURNSTILE_SECRET_KEY", "is not a Turnstile secret");
  }
  if (/^[123]x0{20,}/.test(value) && stucoEnv() === "production") {
    throw new ConfigError("TURNSTILE_SECRET_KEY", "is a test secret in production");
  }
  return value;
}

// ---------- IP-hash salt (OQ-GAP-44) ----------

/**
 * Secret salt for `ipHash()` (crypto.ts): IP-based rate limits store an HMAC of the address,
 * never the address itself (CLAUDE.md rule 3). At least 32 characters; rotate by changing the
 * secret (open rate-limit windows simply restart).
 */
export function rateLimitIpSalt(): string {
  const value = required("RATE_LIMIT_IP_SALT");
  if (value.length < 32) throw new ConfigError("RATE_LIMIT_IP_SALT", "is shorter than 32 characters");
  return value;
}

/**
 * How many trusted proxies append to `X-Forwarded-For` in front of the function (crypto.ts
 * clientIp). Every proxy appends the address it saw, so the client's own address is the entry
 * this many places from the right; anything further left was written by the caller and can be
 * forged. Defaults to 1 (the Supabase gateway). Must be checked against the deployed platform
 * (environment-setup runbook) before an IP limit is treated as binding.
 */
export function trustedProxyHops(): number {
  const value = read("TRUSTED_PROXY_HOPS");
  if (value === undefined || value === "") return 1;
  if (!/^[1-5]$/.test(value))
    throw new ConfigError("TRUSTED_PROXY_HOPS", "is not a whole number from 1 to 5");
  return Number(value);
}

// ---------- PostHog (EU) — person deletion only (posthog.ts) ----------

/** PostHog EU Cloud private API host. Analytics never leaves the EU region (D57). */
export const POSTHOG_EU_API_HOST = "https://eu.posthog.com";

/**
 * PostHog personal API key (`phx_…`) with the `person:write` scope only, used by cron-dispatch
 * to delete a person after account deletion (Stage F decision E). Never the project key.
 */
export function posthogPersonalApiKey(): string {
  const value = required("POSTHOG_PERSONAL_API_KEY");
  if (!/^phx_[0-9A-Za-z_-]{16,}$/.test(value)) {
    throw new ConfigError("POSTHOG_PERSONAL_API_KEY", "is not a PostHog personal API key");
  }
  return value;
}

/** Numeric PostHog project id for the private API paths. */
export function posthogProjectId(): string {
  const value = required("POSTHOG_PROJECT_ID");
  if (!/^[0-9]{1,12}$/.test(value)) throw new ConfigError("POSTHOG_PROJECT_ID", "is not a project id");
  return value;
}

// ---------- notify only: Resend and Expo Push (CLAUDE.md §3) ----------

/** Resend API key (`re_…`). Read only by `supabase/functions/notify`. */
export function resendApiKey(): string {
  const value = required("RESEND_API_KEY");
  if (!/^re_[0-9A-Za-z_-]{8,}$/.test(value)) throw new ConfigError("RESEND_API_KEY", "is not a Resend key");
  return value;
}

/**
 * Expo access token for push sends with enhanced security enabled. Optional: null when unset
 * (Expo accepts unauthenticated sends while the setting is off). Read only by `notify`.
 */
export function expoAccessToken(): string | null {
  const value = read("EXPO_ACCESS_TOKEN");
  if (value === undefined) return null;
  if (!/^[0-9A-Za-z_-]{16,256}$/.test(value)) {
    throw new ConfigError("EXPO_ACCESS_TOKEN", "is not an Expo access token");
  }
  return value;
}

// ---------- Stage G additions (integration design §4.5; append-only, merge owner cron-infra) ----------
//
// Every variable below is optional at boot: nothing reads it until a function needs it. A
// function that needs a missing or malformed value fails closed (ConfigError → 500, or the
// feature reports itself unavailable), and observability helpers simply switch off.

/**
 * Sentry DSN for `_shared/sentry.ts` (founder decisions §6; INF-28). Optional: null when unset
 * or malformed, and every capture is then a no-op. The DSN's public key is not a secret, but it
 * is still never logged.
 */
export function sentryDsn(): string | null {
  const value = read("SENTRY_DSN");
  return value !== undefined && /^https:\/\/[^@\s/]+@[^/\s]+\/\d+$/.test(value) ? value : null;
}

/**
 * Shared secret between Edge Functions and the web app's revalidation route (Appendix A2
 * `revalidate-web`, header `x-revalidate-secret`). Shorter than 32 characters is refused.
 */
export function revalidateSecret(): string {
  const value = required("REVALIDATE_SECRET");
  if (value.length < 32) throw new ConfigError("REVALIDATE_SECRET", "is shorter than 32 characters");
  return value;
}

/** PostHog EU ingestion host for consent-gated server-side capture (D57). */
export const POSTHOG_EU_INGEST_HOST = "https://eu.i.posthog.com";

/**
 * PostHog project API key (`phc_…`) for consent-gated server capture (`_shared/analytics.ts`,
 * D57/D59). Optional: null when unset or malformed, and server capture is then off.
 */
export function posthogProjectApiKey(): string | null {
  const value = read("POSTHOG_PROJECT_API_KEY");
  return value !== undefined && /^phc_[0-9A-Za-z_-]{16,}$/.test(value) ? value : null;
}

/**
 * Google Places API key for `places-proxy` only (Part 2 §9.2). Optional: null when unset or
 * malformed, and `places-proxy` answers 503 `places_unavailable` (the app falls back to manual
 * entry).
 */
export function googlePlacesKey(): string | null {
  const value = read("GOOGLE_PLACES_API_KEY");
  return value !== undefined && /^[0-9A-Za-z_-]{20,128}$/.test(value) ? value : null;
}

export interface CloudinaryConfig {
  readonly cloudName: string;
  readonly apiKey: string;
  /** Signs uploads locally; never sent anywhere or logged. */
  readonly apiSecret: string;
}

/**
 * Cloudinary credentials for `media-sign` (signed uploads). Null when any of the three is unset
 * or malformed, so the function fails closed.
 */
export function cloudinaryConfig(): CloudinaryConfig | null {
  const cloudName = read("CLOUDINARY_CLOUD_NAME");
  const apiKey = read("CLOUDINARY_API_KEY");
  const apiSecret = read("CLOUDINARY_API_SECRET");
  if (cloudName === undefined || !/^[0-9A-Za-z_-]{1,64}$/.test(cloudName)) return null;
  if (apiKey === undefined || !/^[0-9]{6,24}$/.test(apiKey)) return null;
  if (apiSecret === undefined || !/^[0-9A-Za-z_-]{16,128}$/.test(apiSecret)) return null;
  return { cloudName, apiKey, apiSecret };
}

/**
 * Svix signing secret of the Resend webhook endpoint (`whsec_` + base64), for `resend-webhook`
 * only. Missing or malformed → ConfigError (500, so Resend retries once it is configured).
 */
export function resendWebhookSecret(): string {
  const value = required("RESEND_WEBHOOK_SECRET");
  if (!/^whsec_[0-9A-Za-z+/]{16,}={0,2}$/.test(value)) {
    throw new ConfigError("RESEND_WEBHOOK_SECRET", "is not a Svix webhook secret");
  }
  return value;
}
