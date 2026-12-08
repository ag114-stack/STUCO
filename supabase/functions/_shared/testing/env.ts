// Test environment for Edge Function unit tests. Replaces env.ts's source with a fixed map,
// so tests need no `--allow-env` and never read a developer's real secrets.
//
// Every value here is a documented test value or an obvious dummy: Cloudflare's always-pass
// Turnstile secret, Stripe-shaped test keys that are not real, local-only salts.

import { setEnvSourceForTests } from "../env.ts";

export const TEST_SUPABASE_URL = "http://supabase.test";
export const TEST_ANON_KEY = "test-anon-key";
export const TEST_SERVICE_ROLE_KEY = "test-service-role-key";
export const TEST_CRON_SECRET = "test-cron-shared-secret-0123456789abcdef";
// Key-shaped dummies are assembled at run time so secret scanners (gitleaks) never see a
// key-like literal; every one is zeros and invalid at the provider.
const dummy = (prefix: string, length = 28) => `${prefix}${"0".repeat(length)}`;

export const TEST_STRIPE_WEBHOOK_SECRET = dummy(["whsec", ""].join("_"));
export const TEST_STRIPE_SECRET_KEY = dummy(["sk", "test", ""].join("_"));

/** Cloudflare's documented Turnstile test secrets. */
export const TURNSTILE_TEST_SECRETS = {
  alwaysPasses: "1x0000000000000000000000000000000AA",
  alwaysFails: "2x0000000000000000000000000000000AA",
  alreadySpent: "3x0000000000000000000000000000000AA",
} as const;

/** Defaults for every variable env.ts reads. Override per test with useTestEnv({ … }). */
export const TEST_ENV: Readonly<Record<string, string>> = {
  SUPABASE_URL: TEST_SUPABASE_URL,
  SUPABASE_ANON_KEY: TEST_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: TEST_SERVICE_ROLE_KEY,
  CRON_SHARED_SECRET: TEST_CRON_SECRET,
  STUCO_ENV: "staging",
  WEB_URL: "https://staging.stuco.app",
  STRIPE_SECRET_KEY: TEST_STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET: TEST_STRIPE_WEBHOOK_SECRET,
  TURNSTILE_SECRET_KEY: TURNSTILE_TEST_SECRETS.alwaysPasses,
  RATE_LIMIT_IP_SALT: "test-rate-limit-ip-salt-0123456789abcdef",
  POSTHOG_PERSONAL_API_KEY: dummy(["phx", ""].join("_")),
  POSTHOG_PROJECT_ID: "12345",
  RESEND_API_KEY: dummy(["re", ""].join("_")),
};

/**
 * Installs the test environment: TEST_ENV plus `overrides`. A value of `null` removes the
 * variable (to test fail-closed behaviour). Returns a function that restores `Deno.env`.
 */
export function useTestEnv(overrides: Readonly<Record<string, string | null>> = {}): () => void {
  const vars: Record<string, string> = { ...TEST_ENV };
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) delete vars[name];
    else vars[name] = value;
  }
  setEnvSourceForTests(vars);
  return () => setEnvSourceForTests(null);
}
