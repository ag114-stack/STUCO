# STUCO documentation index

The one-page map of where each source of truth lives. Start here before answering a
question about how STUCO works, and update this file whenever a folder gains or loses a
responsibility.

Entries marked **[Missing]** were not in the Stage B import. They are tracked in
[decisions/open-questions.md](decisions/open-questions.md#missing-source-documents).

What changed in each stage (A scaffold, B documentation import, C legal and product update,
D local database verification, E monorepo foundation and CI, F P1 Edge Functions and `0021`, the founder decisions of 2026-12-08, G backend completion with `0022`, the backend sign-off with `0023`, and its follow-up with `0024`) is in [CHANGELOG.md](CHANGELOG.md).

---

## `docs/product/` — what we are building and why

| File | Owns |
| --- | --- |
| [overview.md](product/overview.md) | How to read the spec, phases, feature index F01–F37, conceptual data model |
| [glossary.md](product/glossary.md) | Canonical vocabulary: business, branch, offer, check method, punch card, case… |
| [lifecycles.md](product/lifecycles.md) | Status lifecycles: tier, verification, offers, punch cards, cases, businesses, subscriptions |
| [bath-lite-scope.md](product/bath-lite-scope.md) | **Scope gate (v2, agreed 2026-12-08).** The only scope authority for P1: every P1 PRQ row and every flow marked IN, P1b or OUT, with launch workarounds. Check before building (`CLAUDE.md` Rule 0) |

## `docs/decisions/` — what we settled and what is still open

| File | Owns |
| --- | --- |
| [2026-12-08-founder-decisions.md](decisions/2026-12-08-founder-decisions.md) | Founder decisions of 2026-12-08: scope v2, product and business rules, API conventions, PRQ v11.1 changes, open-question resolution map. Wins over earlier specs where they conflict |
| [product-decisions.md](decisions/product-decisions.md) | Decisions register D01–D82 + D38a (D01–D73 editable in ADM-67 where they hold a value; D74–D76 are API conventions; D77–D82 are the backend sign-off decisions) |
| [open-questions.md](decisions/open-questions.md) | Unresolved questions, items to verify, schema and API gaps (including the Stage E API-vs-SQL differences, the Stage F deferred items, decisions needed and spec deviations, and the Phase 1 conflicts with the founder decisions of 2026-12-08, and the Stage G deviations and follow-ups), PRQ-vs-scope conflicts, items tagged P1b, Later, Verify on staging, Founder and Parked, missing source documents, and the Closed register |
| [adr/TEMPLATE.md](decisions/adr/TEMPLATE.md) | Template for new architecture decision records |
| `adr/ADR-001-*.md` … `adr/ADR-020-*.md` | Architecture decision records |
| [adr/ADR-016](decisions/adr/ADR-016-qr-token-and-backup-code.md) | S1 QR token and `K7P4Q-42X` backup-code wire formats, built with pure TypeScript HMAC in `packages/core` (Stage E) |
| [adr/ADR-017](decisions/adr/ADR-017-edge-error-envelope-and-http-mapping.md) | One error envelope, error catalogue and SQL → HTTP mapping for every API surface, with the SQL alias map (Stage E) |
| [adr/ADR-018](decisions/adr/ADR-018-stage-f-edge-function-contracts.md) | Stage F Edge Function contracts: spec names, Founding Partner Checkout Session with reservation, Year 1-only Loyalty toggle, Guarantee target lock, PostHog deletion ledger, kill switch semantics, Turnstile and salted IP hashing, scan order, idempotency exceptions |
| [adr/ADR-019](decisions/adr/ADR-019-stage-g-decisions.md) | Founder decisions of 2026-12-08 for Stage G: redemption methods and their mapping to `check_method`, delayed-launch refund window, single-admin appeals, analytics consent and system counters, API conventions, rate limits |
| [adr/ADR-020](decisions/adr/ADR-020-stage-g-backend-contracts.md) | Stage G backend contracts: stored `redemption_mode`, P1b flags (`partner_budget_expiry`, `guarantee_automation`, `location_billing_auto`), `_broadcasts` sent by the Edge Function after commit, Realtime Authorization policies, guest idempotency, `Z` timestamps, `verify_jwt: false` with in-function caller checks, the Sentry envelope client, revalidation tags, `0022` assembly rules, view lockdown and the review fixes; maps the build references (R, G, \*-C) to its sections |

A decision that changes behaviour belongs here **and** in the affected feature, flow, and
PRQ files. Use `.claude/commands/apply-decision.md` to propagate one consistently.

## `docs/features/` — one file per feature

`F01-student-signup.md` … `F37-branch-first-signup.md`: purpose, PRQ IDs, flow, rules,
edge cases, tracking. Verbatim from Feature Specification v3.0.

## `docs/flows/` — end-to-end journeys (Mermaid)

| File | Owns |
| --- | --- |
| [README.md](flows/README.md) | Diagram conventions, flow index with Bath Lite status |
| [student-flows.md](flows/student-flows.md) | Flows 1–12: sign-up, verification, discovery, redemption methods A/B/C, limited and scheduled offers, punch cards, reports |
| [business-flows.md](flows/business-flows.md) | Flows 13–20: sign-up wizard, claim invite, staff devices, Quick Create, offer form, live edit, permissions, Issues inbox |
| [admin-billing-partner.md](flows/admin-billing-partner.md) | Flows 21–27: moderation, move/merge branch, Founding Partner checkout, renewal and Loyalty, partner payouts, account deletion, waitlist |

## `docs/architecture/` — how the system is built

| File | Owns |
| --- | --- |
| [overview.md](architecture/overview.md) | §1–3: principles, quality targets, system context, containers, monorepo structure |
| [mobile.md](architecture/mobile.md) | §4: Expo Router trees, state, offline, location, theming, i18n, deep links, OTA, env config |
| [web.md](architecture/web.md) | §5: hostnames, route map, middleware, rendering/SEO, web UI stack |
| [backend-supabase.md](architecture/backend-supabase.md) | §6: schemas, claims, RLS strategy, Edge Functions list, pg_cron, Realtime, storage, PostGIS, search, feed |
| [critical-flows.md](architecture/critical-flows.md) | §7: sequence diagrams for sign-up, verification, redemption, stamps, devices, billing, partners, cases, first-N |
| [security.md](architecture/security.md) | §8: rotating QR tokens, device limits, rate limiting, secrets, admin 2FA, audit, OWASP |
| [security-threat-model.md](architecture/security-threat-model.md) | Security playbook Part 1: STRIDE threat model, controls, access, admin MFA, logging, vulnerability handling, severity levels |
| [notifications.md](architecture/notifications.md) | §9: the `notify` pipeline, type registry, preferences, limits engine (built, switched off) |
| [integrations.md](architecture/integrations.md) | §10: Stripe, Resend, Cloudinary, Google Places, PostHog EU, Sentry, affiliate links |
| [devops-observability.md](architecture/devops-observability.md) | §11–12: environments, CI/CD, EAS, Vercel, releases, logging, metrics, alerts, backups |
| [performance-scale.md](architecture/performance-scale.md) | §13–14: performance targets, scalability stages, Supabase limits |
| [costs.md](architecture/costs.md) | §15: monthly infrastructure cost estimates (verify vendor prices) |
| [risks.md](architecture/risks.md) | §17.1: technical risks and mitigations |
| [analytics-events.md](architecture/analytics-events.md) | PostHog event dictionary: naming, properties, events, KPIs, funnels, flags, privacy gate |
| [database.md](architecture/database.md) | **ERD, design notes, access summary, retention — never SQL** |

## `docs/api/` — Edge Function and RPC contracts

| File | Owns |
| --- | --- |
| [edge-functions-part-1.md](api/edge-functions-part-1.md) | §0–6: conventions (envelope, idempotency, pagination, rate limits, logging, maintenance), error code catalogue, shared schemas, auth helpers, discovery, QR codes. Imported in Stage E |
| [edge-functions-part-2.md](api/edge-functions-part-2.md) | §7–9: redemption, punch cards, business endpoints. Imported in Stage E |
| [edge-functions-part-3.md](api/edge-functions-part-3.md) | Billing, admin, partner, notifications core, Brand API placeholder, endpoint index |
| [appendix-a.md](api/appendix-a.md) | Internal functions, branches/team, devices/deletion, billing, admin, partner statements, Resend webhook |

Parts 1–2 predate the Stage C decisions and migrations `0017`–`0020`; where they disagree, the
decisions and migrations win, and each difference is logged in
[open-questions.md §6](decisions/open-questions.md#6-schema-and-api-gaps). Stage F amended all four
files in place where the built functions settled a question (each amended section cites ADR-018);
Part 3 §14 and §16.1 mark what is built. The founder decisions of 2026-12-08 ([ADR-019](decisions/adr/ADR-019-stage-g-decisions.md)) were applied to all four in Phase 1, and the catalogue changes landed in Part 1 §2 with `errors.ts` in Stage G (OQ-GAP-83 closed). Stage G behaviour that differs from the spec is recorded in [ADR-020](decisions/adr/ADR-020-stage-g-backend-contracts.md) and [open-questions.md §6](decisions/open-questions.md#6-schema-and-api-gaps) (Stage G rows).

## `docs/qa/` — test plan (P1)

| File | Owns |
| --- | --- |
| [test-plan-1-strategy-and-student.md](qa/test-plan-1-strategy-and-student.md) | Scope, strategy, environments, device matrix, severity, case format, STU cases |
| [test-plan-2-business.md](qa/test-plan-2-business.md) | BP and BA cases |
| [test-plan-3-admin-infra-partner.md](qa/test-plan-3-admin-infra-partner.md) | ADM, INF, PTR, NTF, INT cases and special cases |
| [test-plan-4-nonfunctional-and-release.md](qa/test-plan-4-nonfunctional-and-release.md) | Accessibility, performance, security tests, beta, go/no-go checklist |

## `docs/prq/` — product requirements (CSV, permanent IDs)

| File | Owns |
| --- | --- |
| [README.md](prq/README.md) | PRQ v11.1: columns, status rule, phases, row totals, import log |
| `STU.csv`, `BP.csv`, `BA.csv`, `ADM.csv`, `INF.csv`, `PTR.csv`, `NTF.csv`, `INT.csv` | The requirements: 424 rows (STU 84 · BP 106 · BA 32 · ADM 76 · INF 49 · PTR 16 · NTF 41 · INT 20) |
| [CHANGES-v11.md](prq/CHANGES-v11.md) | What PRQ v11 changed against v10: 14 rows appended, 76 rows updated |

**Never renumber an existing ID.** Update `Status` in the PR that implements the
requirement.

## `docs/runbooks/` — operating the live service

| File | Owns |
| --- | --- |
| [environment-setup.md](runbooks/environment-setup.md) | One-off per-environment setup: Vault secrets, first super admin, apply order, Edge Function environment variables, local function serving and the real-database Deno tests |
| [partner-account-deletion.md](runbooks/partner-account-deletion.md) | Manual deletion of a partner-only account in P1 (D79, PTR-16) |
| [incident-response-and-fraud.md](runbooks/incident-response-and-fraud.md) | Incident runbooks, communication templates, post-incident review, fraud rules |

---

## `supabase/` — the backend is the spec

| Path | Owns |
| --- | --- |
| `CLAUDE.md` | **Backend guardrails — read before touching anything here** |
| [migrations/README.md](../supabase/migrations/README.md) | File map (design-doc names → repo files), apply order, corrections log, Stage C and Stage D in-place edits (§5a, §5b), error codes, settings keys, notes to verify per migration (§8, including `0020`, `0021` with its Stage F integration and review amendments, and `0022` with its Stage G review fixes), pgTAP coverage (§9), items still open (§10) |
| `migrations/0023_backend_signoff.sql` | Backend sign-off (2026-12-09): the verified-address lock `branch_address_lock` (D77), the guest waitlist purge job (D78), `svc_erase_partner_account` (D79), the `v_public_offers` note (D80), and the P1 admin RPCs left over from Stage G (D81: `admin_get_queue`, `admin_get_cases`, `admin_search_students`, `admin_set_user_status`, `admin_set_verification`, `admin_resolve_domain_request`, `admin_platform_stats`, `admin_city_progress`, `admin_set_plan`, `get_billing_summary`, `mark_all_notifications_read`, `svc_admin_user_signout`) with its own grants block. Not yet deployed; every object is listed in migrations README §8 (0023) |
| `migrations/0024_security_fixes.sql` | Sign-off follow-up (2026-12-09): `v_public_offers` hides 18+ offers from anyone who is not a signed-in adult (D80, OQ-GAP-117); the 365-day ceiling for guest waitlist entries no launch reaches (D78, OQ-LEG-14); `svc_waitlist_join` records the general-updates opt-in (OQ-GAP-115); security audit fixes SF-1 to SF-5 (`admin_set_user_status`, `svc_admin_user_signout`, `admin_set_plan`, the partners audit trigger, `branch_address_lock`), with its own grants block. Not yet deployed; listed in migrations README §8 (0024) |
| `migrations/0001`–`0020` | Numbered, forward-only SQL. The authoritative schema. Executed locally (Stage D), not yet deployed. `0001`–`0019` were patched in place in Stages C and D before any deploy and are now immutable |
| `migrations/0020_edge_harness.sql` | Stage E: Edge idempotency store helpers (`svc_idempotency_get` / `svc_idempotency_put`, `idempotency_keys.request_hash`), `svc_health`, and the per-student idempotent replay fix in `redeem_offer` and `add_stamps` |
| `migrations/0021_api_support.sql` | Stage F: API Part 3 §14 support for the P1 Edge Functions (Quick Create, scanning, billing and Stripe, appeals, privacy complaints, account deletion with the PostHog and Storage ledgers, kill switches, Guarantee lock, notify worker RPCs, cron wrappers) and its own grants block. Not yet deployed, so it was amended in place during Stage F; every object is listed in migrations README §8 (0021) |
| `migrations/0022_stage_g_support.sql` | Stage G: founder decisions §4 and the Stage G backend. Redemption modes (`public.redemption_mode`), training sessions, Realtime Authorization policies, QR setting locks, invites and team removal, branch status and manual location billing, admin business create and import, `duplicate_offer` and the page loaders, launch-date moves and schedule shifts, revalidation tags, owner recovery, data exports and the `exports` bucket, the fraud-flags view, waitlist and suggestions, referral attach, reports and cases, analytics consent, the broadcast relay and staff-user clean-up, affiliate and media access, payout details, the Resend ledger and the `case-attachments` bucket, the P1b flags, and the review fixes (sections `17`/`37`/`97`: `auth.users` foreign keys, read-only public views and more). Section order and rules: ADR-020 §16. Not yet deployed; every object is listed in migrations README §8 (0022) |
| [functions/README.md](../supabase/functions/README.md) | How to write and unit-test an Edge Function (layout, harness order, test helpers, local serve) |
| `functions/_shared/` | Edge Function harness: one `serve()` wrapper (`http.ts`) plus `auth`, `idempotency`, `validate`, `env`, `errors`, `cors`, `rate-limit`, `logger`, `db`, `crypto` (incl. `ipHash`), `context`, `app-config`, `result`, and from Stage F `admin` (aal2 guard), `flags` (feature flags and kill switches), `stripe`, `turnstile`, `posthog` (cron-dispatch only), `reauth` (fresh sign-in check), `settings`, `location` (device and geofence steps) and `billing-sync` (internal Year 1 extra-location charge, and from Stage G the manual location-billing queue and the launch-date schedule shift), and from Stage G `realtime` (after-commit broadcasts, ADR-020 §4), `sentry` (zero-dependency envelope client, §9), `revalidate` (web page tags, §10), `analytics` (consent-gated server capture, §15), `business-caller` (owner or admin path), `staff-devices` (staff device sign-out and clean-up), `csv` (RFC 4180), `places` (Google Places), `cloudinary` (signed uploads) and `svix` (Resend webhook signatures). `testing/` holds the Deno test helpers (fake Supabase, fetch stub). Imports `@stuco/core` from source through `functions/deno.json` |
| `functions/health/` | `health` function (Appendix A2, Part 1 §6.4): public `?time=1` clock check; full check needs `x-cron-secret` and calls `svc_health` |
| `functions/notify/` | The **only** place Resend and Expo Push are called (Part 3 §13.2; built in Stage F) |
| `functions/<name>/` (Stage F) | One folder per P1 function, each with `index.ts` (calls `serve`), `handler.ts` (header comment lists the spec section, PRQ IDs and the server steps in order) and `handler.test.ts`. Student: `profile-bootstrap`, `verify-uni-start`, `verify-uni-confirm`, `device-register`, `account-delete`, `account-delete-cancel`. Redemption: `redeem-swipe`, `reveal-code`, `scan`, `scan-action`. Business: `business-signup`, `business-submit`, `invite-send`, `invite-accept`, `branch-create`, `device-link-create`, `device-link-claim`, `device-revoke`, `report-create`. Billing: `stripe-checkout`, `stripe-webhook`, `billing-loyalty-toggle`, `business-close`. Trust: `appeal-submit`, `appeal-decide`, `privacy-complaint-submit`, `partner-apply`. Workers: `notify`, `cron-dispatch`. Decisions: ADR-018; built-endpoint index: API Part 3 §16.1 |
| `functions/<name>/` (Stage G) | Same layout; 20 functions, each registered with `verify_jwt: false` and checking its caller itself (ADR-020 §8). Redemption: `undo`, `stamp-correct`, `student-device-revoke`. Business and team: `team-remove`, `branch-set-status`, `offer-live-edit`, `admin-business-create`, `admin-business-import`. Admin and city: `admin-city-launch-date`, `admin-restore`, `admin-owner-recovery`, `data-export` (admin mode), `revalidate-web`. Students: `waitlist-join`, `referral-attach`. Integrations: `places-proxy`, `media-sign`, `affiliate-click`, `resend-webhook`, `partner-payout-details`. `cron-dispatch` gains the `staff_user_cleanup`, `broadcast_relay` and `billing_schedule_shift` jobs. Decisions: ADR-020 |
| `functions/**/*.db.test.ts`, `db.test.ts` | Real-database Deno tests, skipped unless `STUCO_DB_TESTS=1`. They need the local stack plus `STUCO_ENV=local`, `RATE_LIMIT_IP_SALT` (any test value of at least 32 characters; `env.ts` fails closed on a shorter one) and `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` exported from `supabase status -o env` (never committed). How to run them: [environment-setup runbook](runbooks/environment-setup.md) (local function serving) |
| `config.jsonc` | Local Supabase stack configuration (Stage D): Vault seed, anonymous sign-ins, access-token hook, and per-function settings (Stage E; every Stage F and Stage G function has an entry; Stage G entries use `verify_jwt: false`, ADR-020 §8) |
| `seed/` | Local and preview-only fixtures (reference data for every environment is migration `0019`) |
| `tests/database/` | pgTAP tests `00000_setup` and `01`–`18`, 19 files and 1,974 tests (`18_security_fixes` in the sign-off follow-up with 54 tests, `17_backend_signoff` in the backend sign-off with 162 tests, `10`–`12` added in Stage C, `13_auth_hook` in Stage D, `14_edge_harness` in Stage E, `15_api_support` in Stage F, `16_stage_g_support` in Stage G with 1,048 tests in sections, including the integration gates, ADR-020 §16). Coverage per file: [migrations README §9](../supabase/migrations/README.md) |
| `tests/load/` | `concurrency_first_n.sh` — run against local Supabase only |

## `apps/web/content/legal/` — published legal copy (drafts)

Student Terms, Partner Terms, Privacy Notice, Cookie Policy. All marked
`publishable: false` until solicitor sign-off; patched for Stage C (D56–D61). Business Terms
(Document 2): **[Missing]**; `business-terms.md` will be added after solicitor review (OQ-MISS-03).

## Code

| Path | Owns |
| --- | --- |
| `apps/student/` | Expo student app |
| `apps/business/` | Expo business app |
| `apps/web/` | Next.js site |
| `packages/core/` | Shared domain logic (`@stuco/core`), pure TypeScript with no platform imports. Modules below |
| `packages/core/src/qr/` | QR token and backup-code build, parse and verify; SHA-256 and HMAC; base64url and UUID packing (ADR-016). **Owner-reviewed** (`/packages/core/src/qr/` in CODEOWNERS) |
| `packages/core/src/constants/` | Error catalogue and SQL → HTTP mapping (`errors.ts`, ADR-017), settings catalogue from `0019`, API Part 1 §1.10 rate limits, API headers, version and envelopes |
| `packages/core/src/domain/` | TypeScript mirrors of the public enums (from every migration), CHECK value sets, check-method letters, redemption modes and their invariant (`redemption-mode.ts`, ADR-020 §1), offer block reasons, `stuco` claim parser |
| `packages/core/src/time/` | `toUtcZ` and `normaliseTimestamps`: the one `Z` timestamp helper used by the Edge layer (ADR-020 §7) |
| `packages/core/src/schemas/` | zod request and response schemas from API Parts 1–3 and Appendix A (Stage G adds `admin`, `cases`, `discovery`, `growth` and `integrations`) |
| `packages/core/src/analytics/` | Typed PostHog catalogue from [analytics-events.md](architecture/analytics-events.md), consent gate, `analytics_id` branding and the forbidden-property guard |
| `packages/core/src/flags/` | The feature flags seeded in `0019`, `0021` and `0022` and their defaults (20, including the three P1b flags, ADR-020 §3) |
| `packages/core/test/` | Vitest suites, including drift tests against the migrations, API Part 1 §2 and the analytics dictionary |
| `packages/api/` | `@stuco/api`: Supabase client factory with auth presets and a publishable-key guard (`supabase/`), TanStack query keys and stale times (`queries/`), Edge invoker with idempotency, envelope parsing and bounded retries (`edge/`), and the generated `supabase/types.ts` |
| `packages/ui/` | Shared UI primitives |
| `packages/config/` | `@stuco/config`: shared tsconfig presets (base, node, nextjs, react-native), ESLint config with the repo guardrails, Prettier config, and tests for both |
| `e2e/web/`, `e2e/mobile/` | End-to-end test suites |

## Root

| File | Owns |
| --- | --- |
| `CLAUDE.md` | Project summary, stack, scope gate (Rule 0), non-negotiable rules, commit format |
| [docs/CHANGELOG.md](CHANGELOG.md) | Stage-by-stage change history (Keep a Changelog style) |
| `turbo.json`, `pnpm-workspace.yaml` | Workspace and task configuration |
| `eslint.config.mjs`, `prettier.config.mjs`, `vitest.config.ts` | Root lint, format and test entry points (extend `packages/config`) |
| `.github/workflows/ci.yml` | Every PR and push to `main`: lint, format check, typecheck, Vitest, Deno check and tests of Edge Functions, `pnpm audit` (high), gitleaks history scan |
| `.github/workflows/db-test.yml` | PRs that touch `supabase/**`, generated types or the lockfile: local Supabase, `db reset`, pgTAP, `db lint --fail-on error`, generated-types drift |
| `.gitleaks.toml` | Gitleaks default rules; the only allowlist is the `local-dummy-*-not-secret` Vault values in `supabase/seed/local_vault.sql` |
| `.github/CODEOWNERS` | Paths requiring owner review |
| `.claude/commands/apply-decision.md` | Propagate a decision across every affected file |
