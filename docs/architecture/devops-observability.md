# Environments, DevOps and observability

> Source: STUCO Technical Architecture Document v1.0 — §11 and §12.

## 11. Environments and DevOps

### 11.1 Environments

| Environment | Supabase | Web | Mobile | Stripe | Purpose |
| ----- | ----- | ----- | ----- | ----- | ----- |
| **Local** | Supabase CLI (Docker) | `next dev` | Expo dev build | Test mode | Daily development |
| **Preview** | Supabase branch per PR (⚠️ branching may need a paid plan; otherwise point previews at staging) | Vercel preview deployment | — | Test mode | Review PRs |
| **Staging** | Separate project `stuco-staging` (London) | `staging.stuco.app` | EAS channel `staging`, internal distribution, TestFlight | Test mode | Beta testing, QA, App Review demo |
| **Production** | `stuco-prod` (London), Pro plan | `stuco.app`, `admin.stuco.app` | Store builds, channel `production` | Live mode | Real users |

**Beta and launch (D70, founder decisions 2026-12-08 §2.9):** the beta runs on the **separate staging project** with Stripe in test mode. **Production goes live before launch** with Bath in `pre_launch`, for business onboarding, claim invites and live Founding Partner payments. No student sign-up in production until Bath is Live (OQ-DEC-10 closed).

**Data:** production data **never** goes into staging. Staging uses seed data plus fake businesses ("STUCO Test Café", with a large geofence radius for App Review).

### 11.2 GitHub Actions pipelines

Rewritten on 2026-12-08 to match the workflows in `.github/workflows/` (OQ-SCOPE-07 closed; founder decisions 2026-12-08 §6 "CI / tooling").

**In CI today**

| Workflow | Trigger | Jobs and steps |
| ----- | ----- | ----- |
| `ci.yml` | Every PR and every push to `main` | **`checks`** (Node 22, pnpm from `packageManager`, cached install with `--frozen-lockfile`): `pnpm lint` (turbo `lint` for the packages, plus ESLint over `supabase/functions` with the guardrails) → `pnpm format:check` (Prettier) → `pnpm typecheck` → `pnpm test` (Vitest, including the doc drift tests that compare `errors.ts`, `rate-limits.ts`, the analytics catalogue and the query keys with the API spec, `analytics-events.md` and `mobile.md`) → Deno set-up → `pnpm check:functions` (`deno check` of the Edge Functions) → `pnpm test:functions` (Deno tests of the Edge Functions) → `pnpm audit --audit-level=high`. **`secrets`**: gitleaks (official CLI image, full history, `.gitleaks.toml`, `--redact`) |
| `db-test.yml` | PRs that change `supabase/**`, `packages/api/supabase/**`, the root `package.json`, `pnpm-lock.yaml` or the workflow itself; or run by hand | Supabase CLI from the lockfile → start local Supabase with database services only (Postgres, Auth, Realtime) → `supabase db reset` (migrations + seed) → **pgTAP** (`supabase test db`) → `supabase db lint --schema public,private,tests --fail-on error` → `pnpm --filter @stuco/api gen:types` (keeps `--local`) → fail if `packages/api/supabase/types.ts` differs from the commit |

`supabase db lint` and the generated-types drift check therefore run in `db-test.yml`, not in `ci.yml`.

**Decided, not yet in CI (Stage G / tooling)**

| Item | Where it lands |
| ----- | ----- |
| Add `packages/api/package.json` to the `db-test.yml` paths filter, so a change to the `gen:types` script cannot escape the drift check | `db-test.yml` |
| Run `pnpm turbo build` in CI for `apps/web` once it exists; native builds stay on EAS (`mobile-build.yml`) | `ci.yml` (OQ-SCOPE-08 closed) |
| Each app gets a turbo `lint` task that uses the root `eslint.config.mjs`; CI fails if an app drops the guardrails | `package.json`, `turbo.json`, `packages/config` (OQ-SCOPE-09 closed) |
| Server-only secrets are allowed only under `apps/web/src/server/**`, through a narrow ESLint path override (guardrail 3 stays strict everywhere else) | `packages/config/eslint.config.mjs` (OQ-SCOPE-10 closed) |
| A PostHog lint rule (no direct `posthog.capture`, only catalogue event names) when the apps add PostHog | `packages/config` (OQ-SCOPE-14 closed) |
| A Markdown table cell-count check for `docs/**/*.md` | `ci.yml` or `packages/config/test` (OQ-SCOPE-15 closed) |
| Keep `gen:types --local` | `packages/api/package.json` (OQ-VER-36: verify on staging) |
| The deploy workflow sets `STUCO_VERSION` and `STUCO_COMMIT` for the Edge Functions | `deploy-db.yml` (OQ-SCOPE-12 closed) |

**Planned workflows (not written yet)**

| Workflow | Trigger | Steps |
| ----- | ----- | ----- |
| `e2e-web.yml` | PR to `main` (and nightly) | Playwright against the Vercel preview + staging DB |
| `deploy-db.yml` | Merge to `main` → staging. Manual approval → production | `supabase db push` and `supabase functions deploy`, setting `STUCO_VERSION` and `STUCO_COMMIT`. Production needs a GitHub Environment approval from the founder |
| `mobile-build.yml` | Tag `student-v*` / `business-v*`, or manual | `eas build --profile production` → `eas submit` (to TestFlight and the Play internal track) |
| `ota.yml` | Manual only | `eas update --channel production` with a release note. Blocked if the fingerprint changed (needs a store build) |
| `e2e-mobile.yml` | Nightly | Maestro flows on an EAS build in the cloud, or a local emulator runner |

**Branch rules:** trunk-based. `main` is protected: PR required, CI green, 1 review (the UI/UX lead can review UI, and the founder must review anything touching `supabase/migrations`, `functions/redeem*`, `functions/scan*`, `functions/stripe*` or `packages/core/qr`).

### 11.3 EAS profiles (`eas.json`)

| Profile | Distribution | Channel | Notes |
| ----- | ----- | ----- | ----- |
| `development` | Internal (dev client) | `development` | Bundle ID `.dev`, connects to local or staging |
| `preview` | Internal + TestFlight | `staging` | Bundle ID `.staging`, used for the beta |
| `production` | Store | `production` | Auto-increment build number, source maps uploaded to Sentry |

### 11.4 Vercel

* One project for `apps/web` with Turborepo remote caching.
* Domains: `stuco.app`, `admin.stuco.app`, `business.stuco.app`, `staging.stuco.app`.
* Environment variables per environment (only `NEXT_PUBLIC_*` reach the browser).
* Preview deployments protected with Vercel authentication so draft pages aren't public.
* ⚠️ Vercel's Hobby plan doesn't allow commercial use. Production needs **Pro** (check the current terms).

### 11.5 Release process

1. Feature work merged behind flags.
2. **Release branch cut** (`release/student-1.3.0`), staging build, QA checklist (from the test plan) run on staging.
3. Database migrations go to production **first**, and must be **backwards compatible** (add columns, don't rename or drop in the same release). Destructive changes wait for the following release, once the old app versions are below the minimum supported version.
4. Store submission → **staged rollout** (Play: 10% → 50% → 100% over 3 days. iOS phased release over 7 days).
5. Watch Sentry crash-free sessions (≥99.5% required to continue the rollout) and key funnels in PostHog.
6. Release notes added to the decision log.

### 11.6 OTA policy

| Allowed by OTA | Needs a store build |
| ----- | ----- |
| Copy and translation fixes, UI bugs, analytics fixes, layout changes, non-security JS logic | Native modules, permissions and permission text, Expo SDK upgrades, **QR, redemption or stamping client logic**, anything that changes what Apple reviewed |

* OTA updates are downloaded in the background and applied on the next cold start, except **critical fixes**, which use `checkAutomatically: ON_LOAD` with a forced reload behind a flag.
* Every OTA update is tested on the staging channel first.
* ⚠️ Follow Apple's guidelines on downloaded code (no new features that change the app's purpose via OTA).

### 11.7 Forced update

`public.app_config` (read without login on app start, cached for 1 h):

* Below `min_supported_version` → blocking "Update required" screen with a store link. Used when an API change makes old versions unsafe.
* Below `recommended_version` → dismissible banner.
* `maintenance_mode = true` → full-screen message (also returned by Edge Functions as `503 maintenance`).

## 12. Observability

### 12.1 Logging

* **Edge Functions:** structured JSON logs (`request_id`, `function`, `user_type`, `entity_id`, `outcome`, `duration_ms`, `error_code`). **No personal data** (no emails, names, coordinates or tokens). Read in the Supabase logs explorer.
* **Postgres:** slow query log (statements over 200 ms), `pg_stat_statements` reviewed weekly.
* **Client:** Sentry breadcrumbs only, with scrubbing.
* **Audit log:** business-level events (§8.6), separate from technical logs.

### 12.2 Key metrics

| Area | Metric | Source |
| ----- | ----- | ----- |
| Redemption health | Redemption success rate, error mix (`too_far`, `sold_out`, `location_unconfirmed`), p95 latency of `redeem-swipe` and `scan` | Edge logs + PostHog |
| Location quality | % of swipes with location unconfirmed, per branch | `redemptions.geo_confirmed` |
| Auth | Sign-up funnel completion, OTP send failures, verification success | PostHog, Resend |
| Database | CPU, memory, connections, disk, cache hit ratio, replication lag (later) | Supabase dashboard |
| Billing | Webhook failures, past-due subscriptions | `stripe_events`, Stripe dashboard |
| Jobs | Last successful run per cron job | `cron.job_run_details` + `private.job_heartbeats` |
| Apps | Crash-free sessions per version | Sentry |

### 12.3 Alerts

Free or cheap tooling: Sentry alerts, Supabase usage alerts, and an uptime monitor (e.g. Better Stack or UptimeRobot free tier, ⚠️ verify). Alerts go to a shared email and a WhatsApp or Slack channel.

| Alert | Threshold | Severity |
| ----- | ----- | ----- |
| `/healthz` (web) or `health` Edge Function down | 2 failed checks in a row (1-min interval) | High |
| Redemption error rate | \> 5% of attempts over 10 min (excluding expected `sold_out` / `cooldown`) | High |
| `scan` p95 latency | \> 1.5 s over 10 min | Medium |
| Stripe webhook failures | Any 5xx returned to Stripe | High |
| Cron job missed | No heartbeat for 2× the schedule interval | Medium (High for `offers_go_live`) |
| Database CPU | \> 80% for 15 min | Medium |
| Disk usage | \> 80% | Medium |
| Sentry new issue in `redeem*`, `scan*`, `stripe*`, QR code | Any | High |
| Crash-free sessions | \< 99.5% for the latest release | High (pause rollout) |
| Partner earnings spike | INF-35 rule fires | Medium |

### 12.4 Backups (RPO 24 h / RTO 4 h)

| Layer | Approach |
| ----- | ----- |
| Supabase daily backups | Included on the Pro plan (⚠️ verify the retention period) |
| **Our own nightly export** | GitHub Action at 02:30 UTC: `pg_dump` of the production database (schema + data, excluding `private.location_samples` and purgeable tables), encrypted with `age`, uploaded to a separate storage account (e.g. Cloudflare R2 or Backblaze B2) with 30-day retention. **Covers loss of the Supabase project or account** |
| Point-in-time recovery | Paid add-on. Not needed at P1. Revisit at about 30 cities |
| Code and config | Git (GitHub) |
| Cloudinary images | Originals kept in Cloudinary. Optional monthly backup to R2 (P2) |
| Stripe | Source of truth for billing. Rebuild `subscriptions`/`invoices` from the API if needed |
| **Restore drill** | Every quarter: restore the latest export into a fresh staging project, run smoke tests, record the time taken. Must be under 4 h |

### 12.5 Status checks

* `GET /api/healthz` (Next.js): checks DB connectivity with a trivial query, returns version and commit.
* `health` Edge Function: DB + Vault access + Stripe reachability (cached for 60 s).
* Public status page (optional, P1b), e.g. the uptime monitor's free status page.
