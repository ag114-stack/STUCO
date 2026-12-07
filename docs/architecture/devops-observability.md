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

**Data:** production data **never** goes into staging. Staging uses seed data plus fake businesses ("STUCO Test Café", with a large geofence radius for App Review).

### 11.2 GitHub Actions pipelines

| Workflow | Trigger | Steps |
| ----- | ----- | ----- |
| `ci.yml` | Every PR | pnpm install (cached) → lint → typecheck → unit tests (Vitest) → `supabase db lint` → check generated types are up to date → `gitleaks` → `pnpm audit` (fail on high) |
| `db-test.yml` | PR touching `supabase/` | Start local Supabase → apply migrations → seed → **pgTAP tests (RLS + RPC)** |
| `e2e-web.yml` | PR to `main` (and nightly) | Playwright against the Vercel preview + staging DB |
| `deploy-db.yml` | Merge to `main` → staging. Manual approval → production | `supabase db push` and `supabase functions deploy`. Production needs a GitHub Environment approval from the founder |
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
