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

function read(name: string): string | undefined {
  const value = Deno.env.get(name);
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
