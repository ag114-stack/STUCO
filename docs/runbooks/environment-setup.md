# One-off setup per environment

> Source: STUCO P1 database design, Part 5a of 6 — "One-off setup per environment" and "What the developer needs to know".

Run these steps once for each Supabase project (staging and production separately). See
[architecture §11.1 Environments](../architecture/devops-observability.md#111-environments)
for what each environment is for.

Migration numbers below use the repo's file names: the design docs' `0014_cron.sql` is
`supabase/migrations/0015_cron.sql`, and the design docs' seed ("`supabase/seed.sql` (migration 0015)")
is `supabase/migrations/0019_seed_reference.sql`.

## Order

1. Enable `pg_cron` and `pg_net` in the Supabase dashboard.
2. Create the Vault secrets (below).
3. Apply the cron migration (`0015_cron.sql`).
4. Run the seed (`0019_seed_reference.sql`).
5. Create the first super admin (below), once that person has signed up and set up TOTP MFA.

## Vault secrets and first super admin

**Warning: never commit real values to Git.** The snippet below contains placeholders only.
Generate real values at setup time and enter them directly in each project's SQL editor.

```sql
-- Run in the SQL editor of each project (staging and production separately).
-- Generate values with: openssl rand -base64 48
select vault.create_secret('<random>',                                    'qr_master_key');
select vault.create_secret('<random>',                                    'verification_pepper');
select vault.create_secret('<random>',                                    'partner_details_key');
select vault.create_secret('<random>',                                    'view_salt');
select vault.create_secret('<random>',                                    'cron_shared_secret');
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'edge_base_url');

-- First super admin, after that person has signed up and set up TOTP MFA:
insert into public.admin_users (user_id, role) values ('<auth user uuid>', 'super_admin');
```

⚠️ Set the same `cron_shared_secret` as the Edge Function secret `CRON_SHARED_SECRET` (below),
so `cron-dispatch`, `notify` and the full `health` check can verify the `x-cron-secret` header.

## Edge Function environment

Every variable the Edge Functions read, from `supabase/functions/_shared/env.ts` (the only
module that reads the environment). Variables are read lazily and **fail closed**: if a
function needs a required variable that is missing, it returns 500 `internal_error`. The
response never says which variable is missing; only the local debug log line does.

| Variable | Required | Set by | Used for |
| --- | --- | --- | --- |
| `SUPABASE_URL` | Yes | Supabase runtime (automatic) | API base URL for both clients. Locally it is `http://kong:8000` inside the Docker network |
| `SUPABASE_ANON_KEY` | Yes, for user-scoped calls | Supabase runtime (automatic) | Publishable key for the user-scoped client. The caller's JWT is passed through so `auth.uid()` and RLS apply (API Part 1 decision A2). `SUPABASE_PUBLISHABLE_KEY` is accepted instead. Hosted projects use the **new publishable and secret keys** (`sb_publishable_…`, `sb_secret_…`; D75, OQ-ARCH-08 closed); the apps accept only `sb_publishable_…` or a legacy anon JWT (`assertPublishableKey`, tightened in Stage G) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes, for `svc_*` calls | Supabase runtime (automatic) | Service-role client for `svc_*` RPCs (idempotency, rate limits, health, `app_config`) and for `auth.getUser` verification. `SUPABASE_SECRET_KEY` is accepted instead. Never set it in `apps/` or Vercel (CLAUDE.md §3) |
| `CRON_SHARED_SECRET` | Yes, for cron-called functions and the full `health` check | `supabase secrets set` | Compared in constant time with the `x-cron-secret` header (Appendix A1–A2). Must equal the Vault secret `cron_shared_secret`. Values shorter than 32 characters are refused |
| `STUCO_ENV` | No (defaults to production behaviour) | `supabase secrets set` / local env file | `local`, `staging` or `production`. Only `local` changes behaviour: it adds the `http://localhost:3000` and `http://127.0.0.1:3000` CORS origins and writes a scrubbed debug line for unexpected (5xx) errors. Never set `local` on a hosted project |
| `STUCO_VERSION` | No (defaults to `dev`) | CI at deploy (`supabase secrets set`) | Release version returned by `health` (`version`) |
| `STUCO_COMMIT` | No (omitted as `null`) | CI at deploy | Git commit SHA (7–40 hex characters) returned by `health` (`commit`) |
| `WEB_URL` | Yes, for functions that build links or call the web app (`stripe-checkout`, `invite-send` and `admin-business-create` WhatsApp claim links, `notify`, and every caller of `_shared/revalidate.ts`) | `supabase secrets set` | Public web origin, e.g. `https://stuco.app` (staging: `https://staging.stuco.app`). `https://` with no path; `http://` only with `STUCO_ENV=local`. Only server-chosen paths are appended (`/business/claim/{token}`, `/api/revalidate`) |
| `STRIPE_SECRET_KEY` | Yes, for Stripe calls (`stripe-checkout`, `stripe-webhook`, `billing-loyalty-toggle`, `branch-create` and `branch-set-status` (only with `location_billing_auto` on), `business-close`, `admin-city-launch-date`, `cron-dispatch`) | `supabase secrets set` | Stripe secret (`sk_…`) or restricted (`rk_…`) key. A live key is refused unless `STUCO_ENV=production`; staging and local use test-mode keys |
| `STRIPE_WEBHOOK_SECRET` | Yes, for `stripe-webhook` | `supabase secrets set` (from the Stripe dashboard endpoint, or `stripe listen` locally) | `whsec_…` signing secret; every event's `Stripe-Signature` is checked against the raw body |
| `TURNSTILE_SECRET_KEY` | Yes, for CAPTCHA-protected functions (`business-signup`, `partner-apply`, signed-out `privacy-complaint-submit`, guest `waitlist-join`) | `supabase secrets set` | Cloudflare Turnstile secret for server-side checks. Local and CI use Cloudflare's test secrets: `1x0000000000000000000000000000000AA` (always passes) or `2x0000000000000000000000000000000AA` (always fails); test secrets are refused in production |
| `RATE_LIMIT_IP_SALT` | Yes, for IP-based rate limits (`verify-uni-start`, `business-signup`, `partner-apply`, `privacy-complaint-submit`, `waitlist-join`, anonymous `places-proxy`) and for guest idempotency (`waitlist-join`, signed-out `privacy-complaint-submit`) | `supabase secrets set` | At least 32 random characters (`openssl rand -base64 48`). IP rate-limit keys are HMAC-SHA-256 of the address under this salt, so raw IPs are never stored (OQ-GAP-44). The guest idempotency scope and the `waitlist-join` installation limit are HMACs of the `X-Stuco-Installation` value (or the IP hash) under the same salt, so no raw installation id is stored either. Different per environment |
| `TRUSTED_PROXY_HOPS` | No (defaults to `1`) | `supabase secrets set` | Number of trusted proxies that append to `X-Forwarded-For` in front of Edge Functions. The client address is taken from the entry this many places from the right; anything further left is caller-written and ignored. **Verify on staging** by inspecting the header (OQ-GAP-64) and record the value per environment here. Until it is verified, per-user and per-device limits stay in place alongside every IP limit (D76) |
| `POSTHOG_PERSONAL_API_KEY` | Yes, for `cron-dispatch` (`account_delete_finalise`) | `supabase secrets set` | PostHog EU personal API key (`phx_…`) with the `person:write` scope only, used to delete a person by `analytics_id` after the 7-day grace period (Stage F decision E). Never the project (capture) key |
| `POSTHOG_PROJECT_ID` | Yes, with the key above | `supabase secrets set` | Numeric PostHog project id. The host is fixed to `https://eu.posthog.com` in `env.ts` |
| `RESEND_API_KEY` | Yes, for `notify` only | `supabase secrets set` | Resend API key (`re_…`). No other function may call Resend |
| `EXPO_ACCESS_TOKEN` | No (unauthenticated sends while Expo's enhanced push security is off) | `supabase secrets set` | Expo access token for push sends, read by `notify` only |
| `REVALIDATE_SECRET` | Yes, for `revalidate-web` and every function that revalidates public pages (`offer-live-edit`, `branch-create`, `branch-set-status`, `admin-business-create`, `admin-restore`, `admin-city-launch-date`, `business-close`) | `supabase secrets set` **and** the web app's Vercel env (same value) | Shared secret sent as `x-revalidate-secret` to `{WEB_URL}/api/revalidate` and checked by `revalidate-web` in constant time (Appendix A2). At least 32 characters; a shorter value is refused. Missing: `revalidate-web` answers 500 and revalidation from other functions is skipped and reported to Sentry (`revalidate_failed`); public pages still refresh through ISR |
| `POSTHOG_PROJECT_API_KEY` | No (unset = server-side capture off) | `supabase secrets set` | PostHog EU project (capture) key, `phc_…`, used only by `_shared/analytics.ts` for consent-gated server events (`waitlist_joined`, `business_suggested`, `partner_code_applied`). Sent to `https://eu.i.posthog.com` with IP capture and GeoIP off. A malformed value counts as unset. Never the personal key above |
| `GOOGLE_PLACES_API_KEY` | No (unset = `places-proxy` answers 503 `places_unavailable`, and the wizard falls back to manual entry) | `supabase secrets set` | Google Places API (New) server key, 20–128 characters, read by `places-proxy` only and never sent to an app. Restrict it in Google Cloud to the Places API |
| `CLOUDINARY_CLOUD_NAME` | No (all three unset = `media-sign` answers 503 `dependency_unavailable` for Cloudinary targets; case photos still work) | `supabase secrets set` | Cloudinary cloud name (letters, digits, `_`, `-`) |
| `CLOUDINARY_API_KEY` | With the cloud name | `supabase secrets set` | Cloudinary API key (6–24 digits). Returned in the signed upload ticket; not a secret |
| `CLOUDINARY_API_SECRET` | With the cloud name | `supabase secrets set` | Cloudinary API secret (16–128 characters). Signs uploads inside `media-sign`; never sent anywhere or logged. The presets `logo_1x1`, `banner_16x9` and `offer_16x9` must be configured as **signed** presets in Cloudinary, so an unsigned upload to them is refused |
| `RESEND_WEBHOOK_SECRET` | Yes, for `resend-webhook` | `supabase secrets set` (from the Resend webhook endpoint) | Svix signing secret, `whsec_` + base64. Missing or malformed: `resend-webhook` answers 500 so Resend retries once it is set. Subscribe the endpoint to `email.bounced`, `email.complained` and `email.delivery_delayed`. ⚠️ Confirm the header names on staging (OQ-VER-17) |
| `SENTRY_DSN` | No (unset or malformed = error reporting off) | `supabase secrets set` | DSN of the Sentry `edge` project, `https://<key>@<host>/<project>`. `_shared/sentry.ts` posts scrubbed envelopes for 5xx responses and named issues only (`sendDefaultPii: false`, no traces, no breadcrumbs). ⚠️ Verify envelope ingestion from the Edge runtime on staging (OQ-VER-39) |

The runtime also provides `SUPABASE_DB_URL` and `SUPABASE_JWKS`; the harness does not read them.
Every Stage G variable is **optional at start-up**: nothing reads it until a function needs it,
and a function that needs a missing or malformed value fails closed (500, or the feature reports
itself unavailable), while observability helpers simply switch off. A new variable goes into
`env.ts` and this table in the same PR. Outbound hosts the Edge Functions call: Stripe
(`api.stripe.com`), Cloudflare Turnstile (`challenges.cloudflare.com`), PostHog EU
(`eu.posthog.com` for person deletion from `cron-dispatch` only; `eu.i.posthog.com` for
consent-gated capture from `_shared/analytics.ts` only), Google Places (`places.googleapis.com`,
`places-proxy` only), Sentry (the DSN's host), the web app (`{WEB_URL}/api/revalidate`), the
project's own Realtime and Storage APIs, and Resend and Expo Push (`notify` only). `media-sign`
signs Cloudinary uploads locally and makes no call to Cloudinary.

**Hosted projects (staging and production):**

```bash
# Values are generated per environment and never committed. CRON_SHARED_SECRET must equal
# the Vault secret cron_shared_secret created above.
supabase secrets set --project-ref <project-ref> CRON_SHARED_SECRET='<same value as Vault>' STUCO_ENV=staging
supabase secrets set --project-ref <project-ref> STUCO_VERSION='<release>' STUCO_COMMIT='<git sha>'
```

`STUCO_VERSION` and `STUCO_COMMIT` are set by the deploy workflow on every release (decided 2026-12-08, OQ-SCOPE-12 closed; `deploy-db.yml` is not written yet, so set them by hand until it exists).

**Local development:** the local Vault seed (`supabase/seed/local_vault.sql`) uses the dummy
cron secret `local-dummy-cron-shared-secret-not-secret`, and sets `edge_base_url` to
`http://supabase_kong_stuco:8000/functions/v1` (the Kong container's name on the Docker network;
`127.0.0.1:54321` cannot be reached from inside the database container). pg_cron → `pg_net` →
`cron-dispatch` (including the Stage G `broadcast_relay`, `staff_user_cleanup` and
`billing_schedule_shift` jobs) therefore works locally while `supabase functions serve` runs
(OQ-GAP-103). Put the local values in an env file outside the repo and pass it to the functions
server:

```bash
mkdir -p "$HOME/.config/stuco"
cat > "$HOME/.config/stuco/functions.env" <<'ENV'
CRON_SHARED_SECRET=local-dummy-cron-shared-secret-not-secret
STUCO_ENV=local
WEB_URL=http://localhost:3000
# Cloudflare's documented always-pass test secret (use 2x…AA to test failures).
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
RATE_LIMIT_IP_SALT=local-dummy-ip-salt-not-secret-0123456789
# Stripe test mode only: your own sk_test_ key, and the whsec_ printed by `stripe listen`.
STRIPE_SECRET_KEY=sk_test_replace_me_with_your_test_key
STRIPE_WEBHOOK_SECRET=whsec_replace_me_with_stripe_listen_secret
# Any test value of at least 32 characters; must match the web app's local env.
REVALIDATE_SECRET=local-dummy-revalidate-secret-not-secret-0123456789
# Optional locally: leave unset and the functions that need them answer 500 or 503 (fail
# closed), or the helper switches itself off (Sentry, PostHog capture).
# POSTHOG_PERSONAL_API_KEY=  POSTHOG_PROJECT_ID=  RESEND_API_KEY=  EXPO_ACCESS_TOKEN=
# POSTHOG_PROJECT_API_KEY=  GOOGLE_PLACES_API_KEY=  SENTRY_DSN=  RESEND_WEBHOOK_SECRET=
# CLOUDINARY_CLOUD_NAME=  CLOUDINARY_API_KEY=  CLOUDINARY_API_SECRET=
ENV
pnpm exec supabase functions serve --env-file "$HOME/.config/stuco/functions.env"
curl -s 'http://127.0.0.1:54321/functions/v1/health?time=1'
curl -s -H 'x-cron-secret: local-dummy-cron-shared-secret-not-secret' http://127.0.0.1:54321/functions/v1/health
```

Unit tests (`pnpm test:functions`) never read this file: `_shared/testing/env.ts` supplies
fixed dummy values (including the always-pass Turnstile secret), with no `--allow-env`.

Real-database Deno tests (`*.db.test.ts`, `db.test.ts`; Stage F) are skipped unless
`STUCO_DB_TESTS=1`. Run them against the **local** stack only, with the keys exported from
`supabase status -o env` into the shell (never written to a file in the repo) and a test IP salt:

```bash
eval "$(pnpm exec supabase status -o env | sed 's/^/export /')"
export STUCO_DB_TESTS=1 STUCO_ENV=local SUPABASE_URL="$API_URL" SUPABASE_ANON_KEY="$ANON_KEY" \
  SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" RATE_LIMIT_IP_SALT=local-integration-ip-salt-0123456789abcdef
cd supabase/functions && deno test --allow-all
```

Without `STUCO_ENV` and `RATE_LIMIT_IP_SALT`, the `verify-uni-start` step of
`profile-bootstrap/auth-flow.db.test.ts` answers 500 (fail closed). These tests commit rows, so run
`supabase db reset` before `supabase test db` afterwards (OQ-SCOPE-22).

Notes for local runs:

- Functions import `@stuco/core` from source through `supabase/functions/deno.json`
  (`"@stuco/core/": "../../packages/core/src/"`). Each function in `supabase/config.jsonc`
  sets `"import_map": "./functions/deno.json"`; the CLI then makes `packages/core/src`
  available to the runtime. Never copy core code into `supabase/functions`.
- The local API gateway (Kong) adds its own CORS handling to `/functions/v1/*`: it answers
  preflights itself and returns `Access-Control-Allow-Origin: *`. The function's own allow-list
  (`_shared/cors.ts`) is what applies on hosted projects (⚠️ verify on the first staging deploy
  that the hosted gateway passes CORS through to the function); to test it locally, call the runtime
  container directly (`http://<edge-runtime container IP>:8081/<function>`).
- Stopping `supabase functions serve` also removes the edge runtime container started by
  `supabase start`; `supabase stop && supabase start` brings it back.
- Signed Storage links built inside a function use the runtime's `SUPABASE_URL`. Locally that is
  `http://kong:8000`, which a browser cannot open, so the `data-export` download link and the
  `media-sign` case-photo upload URL only work as-is on hosted projects; locally, swap the host
  for `http://127.0.0.1:54321` by hand when testing.

## Staging and production (D70)

Decided on 2026-12-08 (founder decisions §2.9, OQ-DEC-10 closed):

- **Beta runs on the separate staging Supabase project**, with Stripe in **test mode**.
- **Production goes live before launch** with Bath in `pre_launch`, for business onboarding, claim invites and live Founding Partner payments (Stripe live mode; Stripe Tax switched on before the first live payment). **No student sign-up in production until Bath is Live.**

On every hosted project, turn **Allow public access** off in the Realtime settings (Project
Settings → Realtime) before any app build points at it. Every STUCO channel, `stock:offer:{id}`
included, is private and receive-only (Stage G review 2, ADR-020 §5): with public access on, any
holder of the publishable key could join `stock:offer:{id}` as a public channel and broadcast
forged stock or sold-out events to everyone else on it. ⚠️ Confirm the setting's name and
location on the current dashboard when staging is created (OQ-VER-37).

The same jobs run on staging. Point staging's `edge_base_url` at the staging project so staging
never touches live Stripe. Production data **never** goes into staging
([§11.1](../architecture/devops-observability.md#111-environments)).

## Related

- [Environments, DevOps and observability](../architecture/devops-observability.md) — §11.1 environments, §12.3 alerts (job heartbeats)
- [`supabase/CLAUDE.md`](../../supabase/CLAUDE.md) — database and Edge Function guardrails
