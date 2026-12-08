# Changelog

All notable changes to the STUCO repository. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Releases are named by stage until the
first deployed version. Detail lives in the files linked; this log only points at it.

## [Unreleased]

Nothing yet.

## [Founder decisions, Phase 1] – 2026-12-08: scope v2, PRQ v11.1 and documentation

Documentation, PRQ and open questions only: no migration, TypeScript, Edge Function or UI changed.
Source: [decisions/2026-12-08-founder-decisions.md](decisions/2026-12-08-founder-decisions.md), which
wins over earlier specs where they conflict. Stage F work, including `stripe-checkout` with
`fp_reservations`, is kept as built.

### Added

- **Bath Lite scope v2** ([product/bath-lite-scope.md](product/bath-lite-scope.md)): the agreed
  scope gate. Every P1 and P1b PRQ row and every flow is marked IN, P1b or OUT, with launch
  workarounds and the 6-week time-box.
- **Scope gate** as rule 1 in `CLAUDE.md` (existing rules keep their numbers).
- **D63–D76** in [decisions/product-decisions.md](decisions/product-decisions.md): roles and staff
  mode, claim invites, admin branch creation, locked-out owner recovery, Founding Partner merge rule
  (P1b), small-group hiding, analytics dictionary rules, environments, break-glass, security
  governance, international prices, error codes, API conventions and rate limits.
- **[ADR-019](decisions/adr/ADR-019-stage-g-decisions.md)**: redemption methods and their mapping
  to `check_method`, delayed-launch refund window, single-admin appeals, analytics consent and system
  counters, API conventions, rate limits.
- **PRQ v11.1**: INF-49 (error catalogue, `_shared/` harness, health; In Progress), BA-32 (Business
  app analytics opt-in), ADM-76 (locked-out owner recovery). 423 rows.
- API Part 1 §2.10, the decided catalogue changes that land with `errors.ts` in Phase 2; analytics
  dictionary §9a, the pending dictionary changes; runbook sections for owner recovery and the annual
  6-year financial records purge (incident-response-and-fraud.md §9.8, §9.9); glossary entry for the
  member code.

### Changed

- D10, D11 (replaced), D28, D29, D38, D38a, D47, D50, D59 and D62 amended in place.
- PRQ: acceptance criteria of STU-05, STU-49, BA-07, BA-08, BA-20, BP-27, BP-49, BP-57, BP-99,
  BP-104, BP-105, ADM-74, ADM-75, INF-17 and PTR-01; phase moves STU-69 and STU-70 to P1; BP-96,
  BP-97, BP-98, ADM-72, BP-105, BP-106, ADM-75 and INF-48 to P1b; ADM-74 to P1 / P1b. No Status
  changed apart from the new rows.
- Feature specs F01, F05, F06, F08, F09, F10, F11, F13, F14, F17, F18, F23, F29, F30 and F37; flows
  12–27 (Mermaid included) and the flow index; API Parts 1–3 and Appendix A; analytics dictionary §0,
  §1, §2, §7, §8; devops §11.2 (matches CI, with the decided CI additions); security, threat model,
  web, integrations, backend, mobile (prose), critical flows and database notes;
  environment-setup runbook (environments, keys, `TRUSTED_PROXY_HOPS`, release metadata).
- QA: test cases for rows that are not IN are marked **Deferred** (none deleted); the test pack
  scope points at scope v2.

### Closed

- 102 open questions closed on 2026-12-08 (OQ-ARCH, OQ-DEC, OQ-SCOPE, OQ-GAP and OQ-MISS-04), and
  OQ-GAP-27 amended; remaining items tagged **P1b**, **Later**, **Verify on staging**, **Founder**
  or **Parked**. See the [Closed register](decisions/open-questions.md#closed).
- New open questions: OQ-GAP-82 (redemption-method mapping), OQ-GAP-83 (changes held back by the
  doc drift tests until Phase 2), OQ-SCOPE-23 (P1b jobs already scheduled), OQ-SCOPE-24 (automatic
  Year 1 extra-location charge).

## [Stage F] – 2026-12-08: P1 Edge Functions and `0021_api_support.sql`

### Added

- **Migration `0021_api_support.sql`**: the API Part 3 §14 support for the P1 functions. It adds:
  - Quick Create (`quick_create_offer`, `offers.client_ref`) and scanning (`svc_assert_scanner`,
    `svc_device_secret_status`, `svc_scan_session_replay`);
  - Founding Partner checkout and Stripe event claiming, branch billing claims, the Loyalty wrapper,
    business closure, appeals, privacy complaints and marketing consent;
  - account deletion with the PostHog and Storage ledgers, the notify worker RPCs, the
    `billing_reconcile` cron wrapper, the three Mirror kill switches and the Guarantee target lock.

  It has its own grants block. Never deployed, so the Stage F integration and review findings were
  folded into it in place. Every object is listed in
  [migrations README §8 (0021)](../supabase/migrations/README.md). pgTAP `15_api_support.test.sql`.
- **29 Edge Functions** in `supabase/functions/`, plus the internal `billing-sync` module and nine new
  `_shared` modules (`admin`, `flags`, `stripe`, `turnstile`, `posthog`, `reauth`, `settings`,
  `location`, `billing-sync`):
  - student: `profile-bootstrap`, `verify-uni-start`, `verify-uni-confirm`, `device-register`,
    `account-delete`, `account-delete-cancel`;
  - redemption: `redeem-swipe`, `reveal-code`, `scan`, `scan-action`;
  - business: `business-signup`, `business-submit`, `invite-send`, `invite-accept`, `branch-create`,
    `device-link-create`, `device-link-claim`, `device-revoke`, `report-create`;
  - billing: `stripe-checkout`, `stripe-webhook`, `billing-loyalty-toggle`, `business-close`;
  - trust: `appeal-submit`, `appeal-decide`, `privacy-complaint-submit`, `partner-apply`;
  - workers: `notify`, `cron-dispatch`.

  [API Part 3 §16.1](api/edge-functions-part-3.md) marks every built endpoint.
- **[ADR-018](decisions/adr/ADR-018-stage-f-edge-function-contracts.md)**: the Stage F decisions.
  - Spec names win.
  - Founding Partner checkout is a Checkout Session with a reservation, not a Payment Link.
  - The Loyalty toggle covers Founding Partner Year 1 only.
  - The Guarantee target locks with the population.
  - PostHog deletion happens at finalise, with a ledger.
  - Kill switches: `enabled = true` means killed.
  - Turnstile and salted IP hashing on public forms.
  - The scan order is rewritten.
  - The idempotency exceptions are written down.
- `@stuco/core`: the `0021` error codes, kill switches, the new setting, and the Stage F rate limits.
  The scan counters are per scanner and per student. The provisional rows are marked.
- Environment variables `TURNSTILE_SECRET_KEY`, `RATE_LIMIT_IP_SALT` and `TRUSTED_PROXY_HOPS`
  ([environment-setup runbook](runbooks/environment-setup.md)), plus how to run the real-database
  Deno tests.

### Changed

- **Tests**, all passing:
  - pgTAP: **16 files, 660 tests** (on a freshly reset database; see OQ-SCOPE-22);
  - Deno: **518 passed** with **16 DB-gated tests** skipped, which pass against the local stack with
    `STUCO_DB_TESTS=1`;
  - Vitest: **`@stuco/core` 440**, **`@stuco/config` 64**, **`@stuco/api` 60**;
  - Stage F review fixes: `withIdempotency` claims the key before the action (`0021` §20B, ADR-018
    rule 10), so an in-flight same-key duplicate never runs the action twice; Edge rate limits are
    counted after the replay; `branch-create` has a SQL key (`branches.client_ref`) and never sends a
    client place id; Founding Partner refund decisions are stored on the reservation; a refund that
    arrives before its invoice is recorded by `invoice.paid`; `business-signup` no longer forwards the
    Idempotency-Key to Turnstile;
  - `packages/api/supabase/types.ts` is regenerated for `0021`.
- **API docs amended in place, citing ADR-018:**
  - [Part 1](api/edge-functions-part-1.md): §1.6 idempotency exceptions; §1.10 scan counters and
    provisional rows; §4.5 the code is queued in SQL and never returned; §4.7; §4.9; §6.2; §6.3
    rewritten scan order;
  - [Part 2](api/edge-functions-part-2.md): §8.4 `svc_set_loyalty_state`; §9.5 `team.invite` and the
    48-character invite token;
  - [Part 3](api/edge-functions-part-3.md): header, §10.1, §10.2, §10.4, §10.7, §11.6, §13.3,
    §14 status of each item, §16.1 built markers;
  - [Appendix A](api/appendix-a.md): A1 jobs refused in Bath Lite, PostHog ledger, heartbeats;
    A4; A5 `business-close` `reauth_token`; A9 and A10 built.
- [bath-lite-scope.md](product/bath-lite-scope.md): Flow 23 is now a Checkout Session with a
  reservation (ADR-018 decision C); new "Stage F build status" table; kill switches seeded.
  Flow 23 is also updated in [flows/admin-billing-partner.md](flows/admin-billing-partner.md) and
  [flows/README.md](flows/README.md).
- Architecture:
  - [backend-supabase.md](architecture/backend-supabase.md) and
    [overview.md](architecture/overview.md): offer submit is the RPC `submit_offer`, and Quick Create
    the RPC `quick_create_offer`;
  - [security.md](architecture/security.md): the outbound host allow-list adds PostHog EU,
    Cloudflare Turnstile and Expo Push;
  - [database.md](architecture/database.md): retention rows for the message queue, the PostHog and
    Storage ledgers, branch billing claims and stored idempotency responses.
- Features F05, F08, F09, F11, F13, F14, F15, F24 and F30: a "Build status (Stage F)" section each.
- PRQ: 6 rows set to **Done** and 34 to **In Progress** (INF-02 moves from In Progress to Done), as
  listed in [prq/README.md](prq/README.md).

### Security

- `scan`:
  - the scanner is checked before any code is parsed;
  - `device_revoked` comes only after a valid MAC;
  - backup codes are single use, and rate-limited per scanner and per student;
  - a keyed replay stores no student data.
- The `verify.code` one-time code and the `team.invite` token never reach an Edge response or the
  idempotency store, and are blanked from the queue once sent.
- `account-delete` and `business-close` need a fresh sign-in under 5 minutes old.
- `stripe-webhook`:
  - verifies the signature on the raw body;
  - checks the payment status, the session and the amount before applying Founding Partner;
  - puts a Stripe idempotency key on every write.
- Branch billing can never charge a branch twice: an unclear Stripe result is left for the admin
  queue.
- IP-keyed limits store a salted hash, never the address. The client address is taken
  `TRUSTED_PROXY_HOPS` from the right of `X-Forwarded-For`.

### Closed

- Open questions OQ-DEC-21, OQ-GAP-01, 05, 08, 20, 21, 22, 24, 26, 27, 29, 31, 32, 34, 38, 44, 45, 46,
  47, 66–69 and OQ-MISS-05; see the
  [Closed register](decisions/open-questions.md#closed).
- New open questions:
  - PRQ-vs-scope conflicts and deferred functions: OQ-SCOPE-16 to 22;
  - deferred items, decisions needed and spec deviations: OQ-GAP-57 to 65 and 70 to 80.

## [Stage E] – 2026-12-07: monorepo foundation and CI

### Added

- **`packages/config`** (`@stuco/config`): tsconfig presets (base, node, nextjs, react-native),
  the shared ESLint config with the repo guardrails, Prettier config, and tests for both. Root
  `eslint.config.mjs`, `prettier.config.mjs`, `vitest.config.ts` and `.prettierignore` extend it.
- **`packages/core`** (`@stuco/core`), pure TypeScript, with Vitest suites and drift tests against
  the migrations and docs ([INDEX.md](INDEX.md#code) lists the modules):
  - `qr`: S1 QR token and `K7P4Q-42X` backup code build, parse and verify, with pure TypeScript
    SHA-256 and HMAC ([ADR-016](decisions/adr/ADR-016-qr-token-and-backup-code.md)).
  - `constants`: the error catalogue, SQL alias map and SQL → HTTP mapping
    ([ADR-017](decisions/adr/ADR-017-edge-error-envelope-and-http-mapping.md)), settings catalogue,
    rate limits and API header constants.
  - `analytics`: the typed PostHog catalogue from
    [analytics-events.md](architecture/analytics-events.md), consent gate (D57, D59) and privacy guard.
  - `domain`, `schemas` and `flags`: enum mirrors and claim parser, zod schemas for API Parts 1–3
    and Appendix A, and the seeded feature flags.
- **`packages/api`** (`@stuco/api`): Supabase client factory with a publishable-key guard, TanStack
  query keys and stale times ([mobile.md §4.3](architecture/mobile.md)), and the Edge invoker with
  idempotency keys, envelope parsing and bounded retries.
- **Edge Functions:** the shared harness in `supabase/functions/_shared/` and the `health` function,
  with `@stuco/core` imported from source through `supabase/functions/deno.json`; a `functions`
  section in `supabase/config.jsonc`. Environment variables are in the
  [environment-setup runbook](runbooks/environment-setup.md) (Edge Function environment).
- **Migration `0020_edge_harness.sql`**: Edge idempotency store helpers, `svc_health`, and the
  security fixes below ([migrations README §8, 0020](../supabase/migrations/README.md)). pgTAP
  `14_edge_harness.test.sql`; the suite is now 15 files, 238 tests.
- **CI:** `.github/workflows/ci.yml` (lint, format, typecheck, Vitest, Deno check and tests of
  Edge Functions, `pnpm audit`, gitleaks) and `.github/workflows/db-test.yml` (pgTAP, `db lint`,
  generated-types drift); `.gitleaks.toml`.
- **API spec Parts 1–2** imported as [edge-functions-part-1.md](api/edge-functions-part-1.md) and
  [edge-functions-part-2.md](api/edge-functions-part-2.md).
- **ADR-016** (QR token and backup-code formats) and **ADR-017** (error envelope and HTTP mapping).

### Changed

- Root `package.json` scripts, `turbo.json` tasks and `pnpm-workspace.yaml` for the new packages;
  `packages/api/supabase/types.ts` regenerated for `0020`.
- The planned API-support migration is renumbered `0020_api_support.sql` → `0021_api_support.sql`
  ([migrations README §10](../supabase/migrations/README.md)), with the API docs and open questions
  updated to match.
- `.github/CODEOWNERS`: the QR path is now `/packages/core/src/qr/`.
- PRQ: INF-02, INF-33 and INF-42 set to **In Progress** ([prq/README.md](prq/README.md)).

### Security

- `redeem_offer` (`0020`): an Idempotency-Key sent by another student no longer replays the first
  student's redemption payload (`first_name`, `one_time_code`); replay is now per student, with
  `redemptions_user_idem_uq` replacing the global `redemptions_idem_uq`.
- `add_stamps` (`0020`): an action id is no longer replayed or reused across students or cards
  (`idempotency_conflict`), and an advisory lock on the action id makes that refusal hold under
  concurrent requests.
- `packages/api` key guard: whitespace around a key can no longer slip a secret key past the
  publishable-key check.
- Edge harness: the request body-size cap also applies to chunked requests with no
  `Content-Length`.

### Docs

- [security.md §8.1](architecture/security.md): replay returns `qr_replayed`, the restored `mac`
  definition, the 5-character member code and a link to ADR-016;
  [critical-flows.md](architecture/critical-flows.md) uses the `qr_*` codes.
- [analytics-events.md](architecture/analytics-events.md) and
  [edge-functions-part-3.md](api/edge-functions-part-3.md): pipes inside code spans escaped so GFM
  tables keep their cells; meaning unchanged.
- [INDEX.md](INDEX.md) maps the new packages, functions, workflows and ADRs.

### Closed

- OQ-MISS-02 (API Parts 1–2 imported). The questions raised while building Stage E are logged as
  OQ-VER-34–36, OQ-DEC-15–27, OQ-SCOPE-07–15 and OQ-GAP-19–56
  ([open-questions.md](decisions/open-questions.md)).

## [Stage D] – 2026-12-07: local database verification

### Added

- `supabase/config.jsonc`: local Supabase stack (CLI 3.5.0, Postgres 17) with the dummy Vault seed,
  anonymous sign-ins and the custom access-token hook.
- pgTAP `13_auth_hook.test.sql`.
- `@stuco/api` with the `gen:types` script and the generated `packages/api/supabase/types.ts`.

### Changed

- Migrations `0001`–`0019` executed for the first time: `supabase db reset`, `supabase test db`
  (14 files, 204 tests) and `supabase db lint` all pass on the local stack.

### Fixed

- Pre-deploy fixes made in place, listed in [migrations README §5b](../supabase/migrations/README.md):
  the access-token hook's role array (every token issue would have failed), the hook moved to
  `private`, the `v_public_*` view grants for `anon`, `private.offer_valid_at` relabelled `stable`,
  and two test fixtures.

## [Stage C] – 2026-12-07: legal and product update

### Added

- **PRQ v11** ([prq/README.md](prq/README.md), [prq/CHANGES-v11.md](prq/CHANGES-v11.md)): 14 rows
  appended (STU-83–84, BP-103–106, ADM-73–75, INF-46–48, PTR-14–15), 76 updated; 420 rows in total.
- **Decisions D56–D62 and D38a** ([product-decisions.md](decisions/product-decisions.md)): terms
  notice, strict opt-in cookies and analytics, s. 164A privacy complaints, alcohol/18+ offers,
  mandatory live-count and affiliate copy, acting owners, referral link decoupling.
- **SQL (patched in place under the pre-deploy exception;** full list in
  [migrations README §5a](../supabase/migrations/README.md)**):**
  - Tables `public.privacy_complaints` and `public.appeals` with RLS and policies.
  - New columns for analytics opt-in, one referral per student, reward grace, marketing opt-out,
    partner 18+ confirmation, Year 1 anchoring and the HESA figure.
  - Functions `svc_close_business`, `is_last_owner` / `assert_not_last_owner` (`last_owner`),
    `expire_business_cards`; the 18+ gate in `svc_partner_apply` (`age_confirmation_required`).
  - Jobs `partner_referral_decouple`, `partner_budget_expiry`, `privacy_complaint_alerts`.
  - 14 settings keys and 5 notification types in `0019`.
  - pgTAP files `10_policies.test.sql` and `11_stage_c.test.sql`.
- This changelog.

### Changed

- **Decisions D06, D28–D31, D36, D38, D39, D47 and D50 amended in place** (no renumbering).
- Feature, flow, architecture, API, QA and ADR-012/014/015 docs updated to match: Founding Partner
  Year 1 as a one-off payment anchored to the launch date, no referral cookie, strict opt-in
  PostHog keyed on `analytics_id`, appeals, the 30-day reward honour window, account closure.
- All 27 `for all` RLS policies split into per-operation policies; future default table
  privileges revoked from `authenticated` as well as `anon`.
- `retention.location_hours` hard-capped at 24 h in SQL; `events.location` uses
  `extensions.geography`.
- `redeem_reward` honours frozen "Reward ready" cards until `reward_grace_until`; the second 5p
  is not paid more than 12 months after sign-up.
- Legal drafts in `apps/web/content/legal/` patched (still `publishable: false`): complaint form
  path, Art. 22C appeal safeguards, PostHog opt-in, privacy complaint retention, three cookie
  categories.
- `supabase/CLAUDE.md`: no `for all` policies, the pre-deploy exception, and settings
  D01–D62 + D38a.

### Fixed

- `0019_seed_reference.sql`: an unescaped apostrophe in the `limited` Quick Create template
  label (`What's the offer?`) ended the string literal early; found by the pglast syntax check
  and doubled to `''` (commit `e758db4`).

### Closed

- OQ-IMP-01 … 07, OQ-ARCH-12, OQ-MISS-01, OQ-GAP-02, OQ-GAP-03, OQ-GAP-18, OQ-LEG-09
  ([open-questions.md](decisions/open-questions.md#closed)). New follow-ups are listed there.

## [Stage B] – 2026-12-07: documentation import

### Added

- STUCO documentation split from `_import/` into `docs/` (product, decisions, features, flows,
  architecture, API, QA, runbooks), legal drafts in `apps/web/content/legal/`, and
  [INDEX.md](INDEX.md).
- Migrations `0001`–`0019` and pgTAP tests `00000`–`09`, renumbered for the Supabase CLI (file
  map in the [migrations README §2](../supabase/migrations/README.md)).
- `supabase/seed/local_vault.sql`: dummy Vault secrets for local pgTAP runs only.
- PRQ v10 exported from the workbook to eight CSVs (406 rows).

### Removed (import audit)

- `undo_action` from `0013`: it could not be created (record in a multi-item `INTO`); `0016`
  defines it in full.
- `partners.notes` from `0008`: partner members could have read admin notes on their own row;
  notes use `public.internal_notes`.

## [Stage A] – 2026-12-07: scaffold and governance

### Added

- Turborepo + pnpm workspace layout (`apps/`, `packages/`, `e2e/`, `supabase/`).
- Root and `supabase/` `CLAUDE.md` guardrails, `.github/CODEOWNERS` (`@OWNER` placeholder), PR
  template, the `/apply-decision` command and the ADR template.
