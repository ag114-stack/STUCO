# Architecture overview

> Source: STUCO Technical Architecture Document v1.0 — §1 overview and principles, §2 system context and containers, §3 monorepo structure. Revision notes (C1–C6) at the end.

## 1. Overview and principles

### 1.1 What we're building

| Container | Users | Tech |
| ----- | ----- | ----- |
| **Student app** | Guests, Members, Verified Students, Alumni | Expo (React Native), iOS and Android |
| **Business app** | Owners, managers, staff devices | Expo (React Native), iOS and Android |
| **Web app** | Public visitors, students on web, business owners and managers, STUCO admins, partners | Next.js (App Router) on Vercel |
| **Backend** | Everything above | Supabase in the London region: Postgres with PostGIS and pg_trgm, Auth, Row Level Security (RLS), Edge Functions, pg_cron, Realtime, Storage |
| **Third parties** | — | Stripe, Resend, Cloudinary, Google Places, PostHog (EU), Sentry, affiliate networks |

### 1.2 Architecture principles

| # | Principle | What it means in practice |
| ----- | ----- | ----- |
| P1 | **Lean** | Managed services only, with no servers to run. One code repository, one web app, one database. Stay on free or cheap tiers until there's revenue. |
| P2 | **The server decides** | The apps never decide whether a redemption, stamp, limit, quantity, cooldown or permission is allowed. Every check happens in Postgres functions or Edge Functions. The apps only display the result. |
| P3 | **Privacy first** | Location is used per request and never saved against a user. Raw coordinates are kept for 24 h at most (hard-capped, purged every 5 minutes), only for fraud checks. Staff see a student's first name, tier and university, nothing more. Analytics are strict opt-in (D59), identified only by a random `analytics_id`, and contain no directly identifying data. Everything is hosted in the UK or EU. |
| P4 | **Works with poor signal** | The ID QR and Offer QR are generated **offline** on the phone from a **per-device secret**. Offers already seen are cached. When there's no signal, the app suggests something that still works ("show your ID"). Shops often have weak signal, so this is a design requirement. |
| P5 | **Switchable features** | Anything not needed at launch (push, business messaging, Boost, events in P1, ID-photo verification) is built behind **feature flags**. Flags can be set per city, per platform and per notification type. |
| P6 | **One source of truth** | Business rules live in `packages/core` (TypeScript with shared zod schemas) and in SQL functions. Adjustable values (D01–D62 + D38a) live in the `settings` table, not in code. |
| P7 | **Database permissions are the real guard** | Every table has RLS. Hiding things in the app or in middleware is only for user experience. RLS checks the tables, not token claims, so role changes take effect immediately. |
| P8 | **Safe to retry** | Every state-changing request carries an idempotency key, so retries on poor signal never cause double redemptions, double stamps or double charges. |
| P9 | **Every change is logged** | Admin and business edits create versioned records and audit log entries. |
| P10 | **Ready for AI-assisted coding** | Small typed modules, clear folder conventions and PRQ IDs in commits make AI coding tools safe and productive. Security-critical code (QR, redemption, payments, RLS) still needs human review. |

### 1.3 Quality targets (D54, D55)

| Target | Value |
| ----- | ----- |
| Feed first load on 4G | Under 2 s to first useful content |
| Scan to result | Under 1 s at the 95th percentile (under 300 ms on the server) |
| Swipe to confirmation | Under 1.5 s at the 95th percentile |
| Availability | Best effort on managed services. Every incident logged |
| Maximum data loss (RPO) / time to recover (RTO) | 24 h / 4 h |
| Accessibility | WCAG 2.2 AA |

---

## 2. System context and containers

### 2.1 System context

```mermaid
flowchart LR
  subgraph Users
    S[Student / Member / Alumni]
    BO[Business owner / manager]
    SD[Staff device]
    AD[STUCO admin]
    PA[Partner<br/>society / ambassador]
    BR[Brand - P2]
  end

  STUCO[(STUCO platform)]

  S -->|discover, redeem, stamps, reports| STUCO
  BO -->|sign-up, offers, team, billing| STUCO
  SD -->|scan, redeem, stamp| STUCO
  AD -->|moderate, edit, cases, cities, settings| STUCO
  PA -->|codes, earnings| STUCO
  BR -.->|API, codes - P2| STUCO

  STUCO -->|payments, subscriptions, invoices| STRIPE[Stripe]
  STUCO -->|transactional email| RESEND[Resend]
  STUCO -->|signed upload, transform, CDN| CLOUD[Cloudinary]
  STUCO -->|place search, details| GPLACES[Google Places API]
  STUCO -->|product analytics, flags| POSTHOG[PostHog EU]
  STUCO -->|errors, performance| SENTRY[Sentry]
  STUCO -->|tracked links, commission reports| AFF[Affiliate networks]
  STUCO -->|Sign in with Apple / Google| IDP[Apple / Google identity]
  STUCO -.->|push - P2| PUSH[APNs / FCM via Expo Push]
```

### 2.2 Container diagram

```mermaid
flowchart TB
  subgraph Clients
    SA[Student app<br/>Expo RN]
    BA[Business app<br/>Expo RN]
    WEB[Web app - Next.js on Vercel<br/>stuco.app · /business · admin.stuco.app · /partner]
  end

  subgraph Supabase[Supabase - London]
    AUTH[Auth<br/>Apple · Google · email code · password<br/>anonymous sessions for staff devices<br/>MFA for admins · access-token hook adds stuco claim]
    PGREST[PostgREST API<br/>tables and public views, RLS enforced]
    RPC[Postgres functions<br/>compute_feed, search_offers, nearby_branches,<br/>redeem_offer, add_stamps, undo_action]
    EF[Edge Functions - Deno<br/>redeem-swipe, reveal-code, scan, scan-action,<br/>device-link, media-sign, stripe-*, notify, ...]
    Q[(private.message_queue)]
    DB[(Postgres<br/>PostGIS · pg_trgm · pg_cron · pgcrypto · Vault)]
    RT[Realtime<br/>Broadcast channels]
    ST[Storage<br/>private buckets: case attachments, exports, ID photos P2]
  end

  SA --> AUTH & PGREST & RPC & EF & RT
  BA --> AUTH & PGREST & RPC & EF & RT
  WEB --> AUTH & PGREST & RPC & EF
  PGREST --> DB
  RPC --> DB
  EF --> DB
  RT --> DB
  DB --> Q
  Q --> EF
  EF --> STRIPE[Stripe]
  STRIPE -->|webhooks| EF
  EF --> RESEND[Resend]
  EF -->|sign uploads| CLOUD[Cloudinary]
  SA & BA & WEB -->|upload with signature| CLOUD
  EF --> GP[Google Places]
  SA & BA & WEB -->|after opt-in only| PH[PostHog EU]
  SA & BA & WEB & EF --> SEN[Sentry]
  CRON[pg_cron] --> DB
  CRON -->|pg_net HTTP calls| EF
```

**Which path each kind of call takes:**

| Call type | Path |
| ----- | ----- |
| Simple reads covered by RLS (own profile, favourites, branch page) | Client → PostgREST, or the public views for guests |
| Computed reads (feed, search, nearby, analytics) | Client → **Postgres function (RPC)**, `SECURITY INVOKER` where possible |
| Anything involving secrets, money, QR verification, redemptions, stamps, device linking, uploads or several systems | Client → **Edge Function** → `SECURITY DEFINER` SQL function, called with the service role |
| Messages (email, inbox, later push) | Caller writes to `private.message_queue` inside its transaction → `notify` Edge Function sends |
| Scheduled work | pg_cron → SQL, or pg_cron → `pg_net` → Edge Function |

---

## 3. Monorepo structure

**Tools:** pnpm workspaces and Turborepo, TypeScript `strict`, ESLint and Prettier, Node LTS.

```
stuco/
├─ apps/
│  ├─ student/                  # Expo app: STUCO
│  │  ├─ app/                   # Expo Router routes (§4.1)
│  │  ├─ src/
│  │  │  ├─ features/           # discovery, offers, wallet, verify, reports, settings
│  │  │  ├─ hooks/              # location, you're-here, QR timer, server clock offset
│  │  │  ├─ stores/             # Zustand: session, filters, city
│  │  │  └─ lib/                # supabase client, posthog, sentry, query client
│  │  ├─ assets/
│  │  ├─ app.config.ts          # env config, universal links, permission text
│  │  └─ eas.json
│  ├─ business/                 # Expo app: STUCO Business
│  │  ├─ app/                   # routes (§4.2)
│  │  ├─ src/features/          # scan, offers (quick create), issues, stats, team, branch-profile, settings
│  │  ├─ app.config.ts
│  │  └─ eas.json
│  └─ web/                      # Next.js (App Router)
│     ├─ app/
│     │  ├─ (public)/           # landing, city, brand/branch, offer, legal, help pages
│     │  ├─ business/           # portal
│     │  ├─ admin/              # served on admin.stuco.app via host rewrite
│     │  ├─ partner/            # partner portal (P1: application form only)
│     │  ├─ api/                # healthz, revalidate (secret-protected), OG images
│     │  └─ .well-known/        # apple-app-site-association, assetlinks.json
│     ├─ middleware.ts
│     └─ next.config.ts
├─ packages/
│  ├─ core/                     # pure TypeScript, no React, no Supabase
│  │  ├─ domain/                # types: Offer, Branch, Redemption, Tier, Role...
│  │  ├─ schemas/               # zod schemas shared by apps and Edge Functions
│  │  ├─ rules/                 # client previews of server rules (eligibility, countdowns), display only
│  │  ├─ qr/                    # token encode/decode, HMAC (runs in RN, Deno and Node)
│  │  ├─ emails/                # React Email templates used by the notify function
│  │  ├─ i18n/                  # en.json (later hi, de, fr), i18next config
│  │  ├─ analytics/             # typed event catalogue
│  │  ├─ flags/                 # feature flag keys and defaults
│  │  └─ constants/             # setting keys (D01–D62 + D38a), error codes
│  ├─ api/                      # typed data access
│  │  ├─ supabase/              # clients for RN / browser / server; generated DB types
│  │  ├─ queries/               # TanStack Query hooks and query keys
│  │  ├─ mutations/             # useRedeem, useAddStamps, useQuickCreate...
│  │  └─ edge/                  # typed wrappers for each Edge Function
│  ├─ ui/                       # design system
│  │  ├─ tokens/                # colours, spacing, type, radii, motion (JSON → TS)
│  │  ├─ native/                # Button, OfferCard, Badge, Countdown, QRCard, PunchCard,
│  │  │                         # ConfirmationScreen, BottomSheet, MapPin...
│  │  ├─ web/                   # Tailwind + shadcn/Radix equivalents
│  │  └─ icons/
│  └─ config/                   # shared tsconfig, eslint, prettier, tailwind preset, test presets
├─ supabase/
│  ├─ config.jsonc
│  ├─ migrations/               # numbered SQL: schema, RLS, functions, cron
│  ├─ functions/                # Edge Functions (Deno), one folder each
│  │  ├─ _shared/               # auth context, zod wrapper, errors, idempotency, rate limit, qr (from packages/core/qr)
│  │  ├─ profile-bootstrap/  device-register/  verify-uni-start/  verify-uni-confirm/
│  │  ├─ redeem-swipe/  reveal-code/  affiliate-click/
│  │  ├─ scan/  scan-action/  undo/  stamp-correct/
│  │  ├─ device-link-create/  device-link-claim/  device-revoke/
│  │  ├─ business-signup/  business-submit/  places-proxy/  invite-send/  invite-accept/  branch-create/
│  │  │                         # offer submit is the RPC submit_offer, Quick Create the RPC quick_create_offer (ADR-018)
│  │  ├─ admin-moderate/  admin-edit/  admin-restore/  admin-branch-move/
│  │  ├─ media-sign/
│  │  ├─ stripe-checkout/  stripe-portal/  stripe-webhook/  billing-loyalty-toggle/  business-close/
│  │  │                         # billing-sync is the internal module _shared/billing-sync.ts
│  │  ├─ report-create/  case-message/
│  │  ├─ partner-apply/  partner-payout-export/  affiliate-import/
│  │  ├─ appeal-submit/  appeal-decide/  privacy-complaint-submit/
│  │  ├─ notify/  cron-dispatch/  revalidate-web/  health/
│  │  └─ account-delete/  account-delete-cancel/  data-export/
│  ├─ seed/                     # universities, domains, campuses, categories, templates, settings, notification types
│  └─ tests/                    # pgTAP tests for RLS and functions
├─ e2e/
│  ├─ web/                      # Playwright
│  └─ mobile/                   # Maestro flows
├─ docs/                        # architecture, adr/, runbooks, PRQ links
├─ .github/workflows/           # CI/CD (§11)
├─ turbo.json
├─ pnpm-workspace.yaml
└─ README.md
```

### 3.1 What each package is responsible for

| Package | Owns | Must not |
| ----- | ----- | ----- |
| `apps/student` | Student screens, navigation, device features (location, secure storage, camera, haptics) | Contain business rules or call third parties with secrets |
| `apps/business` | Business screens, scanner, Quick Create, staff mode | Same |
| `apps/web` | Public site and SEO, portal, admin, partner, well-known files, OG images, health check | Bypass RLS. **No service-role key in the web app.** Uploads, payments and other privileged actions go through Edge Functions |
| `packages/core` | Domain model, validation, QR token format, email templates, i18n, analytics catalogue, flag keys | Import React or Supabase |
| `packages/api` | All data access, query keys, cache rules | Contain UI |
| `packages/ui` | Tokens and components, accessibility defaults | Fetch data |
| `packages/config` | Lint, TypeScript and test presets | — |
| `supabase/` | Schema, RLS, SQL functions, Edge Functions, cron, seed, database tests | — |

### 3.2 Conventions

* **PRQ IDs in commits and PRs,** for example `feat(redeem): method A geofence [STU-49, INF-43]`.
* **Generated database types:** `supabase gen types typescript` writes `packages/api/supabase/types.ts`. CI fails if they're out of date.
* **One feature folder per spec area,** for example `features/wallet` covers F05 and F07.
* **No secrets in the apps.** Only `EXPO_PUBLIC_*` and `NEXT_PUBLIC_*` values: Supabase URL and publishable/anon key, PostHog project key, Sentry DSN, and Maps keys restricted by bundle ID or domain.
* **No direct email or push sending** outside `functions/notify` (enforced by a lint rule).

## What changed from the original Part 1

| # | Change | Where |
| ----- | ----- | ----- |
| C1 | The single `user_type` claim is now a `stuco` claim object with a `roles` array, so one Google login can be a student and a café owner at the same time | §4.2 (how the app picks a mode), §5.3 (middleware) |
| C2 | Cloudinary upload signing moved from a Next.js route handler to the **`media-sign` Edge Function**, which all three apps use | §3 tree, §3.1, §5.5 |
| C3 | The QR secret is now explicitly **per device**, not per user | §1.2, §4.3, §4.4 |
| — | Aligned with Parts 2 and 3: `notify` service and message queue added to the container diagram, `packages/core/emails` (React Email), `/api/healthz`, `app_config` forced update, Turnstile CAPTCHA, admin MFA (`aal2`), Vercel Pro note, Edge Function folders matching §6.4 | Throughout |

C4 (geometry index), C5 (`f_unaccent` search) and C6 (new private tables) only affect the **database migrations**, so they aren't covered here. They are built into `supabase/migrations/0004`, `0005` and `0006`–`0008`.

⚠️ **Verify** marks anything that depends on current vendor behaviour or pricing. Check these against the official docs before relying on them.
