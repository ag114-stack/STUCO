# Open questions

> Source: `_import/STUCO Documentation.md` — Technical Architecture Document v1.0 §16 ("ADRs to write later") and §17.2; DB design "Things to verify", "Decisions I made in this part", "Decisions still waiting for your confirmation" and "Still open after this"; API & Edge Functions spec Part 3 "Decisions in this part", §14 and §16.3; User Flows Batch 3 "Gaps found"; Analytics Event Dictionary §0; Test Plan "Gaps found"; Security Playbook §0 "Decisions and gaps"; plus inline ⚠️ verify notes. Internal legal working documents and professional-adviser correspondence are deliberately not reproduced here.

Unresolved questions, items to verify and known gaps. IDs are stable: never renumber or reuse one. When an item is settled, record the answer in [product-decisions.md](product-decisions.md) or an ADR, update the affected feature, flow, PRQ and migration files (use `.claude/commands/apply-decision.md`), and move the row to the [Closed](#closed) section with the decision, the date and a pointer, keeping its ID. Rows that are only partly settled stay where they are, marked **Partly resolved**, with the remaining question.

**Owner** is given only where the source names one; "—" means not stated. Source IDs (R1, J1, B1, A1, S1, G1, SG1 …) are kept in brackets so they can be traced back.

## 1. Technical questions for week 1 of the build

Architecture §17.2. The source asks the developer to answer all twelve in week 1 ("Next steps for the developer"). OQ-ARCH-12 is [closed](#closed).

| ID | Question | Owner | Affects |
| --- | --- | --- | --- |
| OQ-ARCH-01 | Are the Custom Access Token Hook, MFA, anonymous sign-in, Realtime Authorization and branching available on the Supabase plan we'll use? Also confirm hook configuration (Auth → Hooks) and that anonymous sign-ins are enabled with the CAPTCHA recommendation. Fallbacks: claims via RPC, staging project instead of branching, Postgres Changes for low-volume channels (§17.1) | Developer | `docs/architecture/backend-supabase.md` §6.2, §6.6; `docs/architecture/critical-flows.md` §7.7; `docs/architecture/devops-observability.md` §11.1; `supabase/migrations/0011_helpers.sql` |
| OQ-ARCH-02 | Does `realtime.send` from SQL send only after commit, and what is its exact signature? If not after commit, send broadcasts from the Edge Function after the RPC returns (also raised in DB Part 4a and API §16.3) | Developer | `docs/architecture/backend-supabase.md` §6.6; `supabase/migrations/0013_rpc_core.sql`; ADR-010 |
| OQ-ARCH-03 | What does expo-location expose for mocked or simulated locations on iOS and Android? | Developer | `docs/architecture/mobile.md` §4.5 |
| OQ-ARCH-04 | Play Install Referrer: which Expo-compatible module, and does it work with EAS builds? | Developer | `docs/architecture/mobile.md` §4.8; ADR-014 |
| OQ-ARCH-05 | **Partly resolved 2026-12-07.** Decided: Founding Partner Year 1 is a one-off payment anchored to `cities.launch_at`, with a Subscription Schedule starting at `launch_at + 12 months` (ADR-012, D28); mid-term additions and Loyalty ON are invoiced immediately pro rata, removals and Loyalty OFF take effect at renewal (D31); the Student Guarantee applies only to Founding Partners in Good Standing on the Guarantee Date and is never cash (D29), modelled by moving the schedule start 6 months later (ADR-012). Still to verify with test clocks: schedule creation on a `mode: 'payment'` Checkout with `setup_future_usage: 'off_session'`, the forever 30% coupon on the schedule's first phase, moving the schedule start when the launch date or Guarantee moves, and Smart Retries settings for about 14 days (D33) | Developer (§17.2); Founder + developer, week 1 (G6) | `docs/architecture/integrations.md` §10.1; `docs/api/edge-functions-part-3.md` §10; `docs/qa/test-plan-3-admin-infra-partner.md` (TC-ADM-31-3, SC-13); ADR-012 |
| OQ-ARCH-06 | Google Places: current pricing and SKUs, and which fields may be stored or cached permanently (`places-proxy` caches for 30 days) | Developer | `docs/architecture/integrations.md` §10.4; `docs/architecture/backend-supabase.md` §6.4 |
| OQ-ARCH-07 | Bundle IDs and domain depend on the brand check (brand and trademark check). Don't create store listings until the name is confirmed (release checklist R26) | Developer | `docs/architecture/mobile.md` §4.10; `docs/qa/test-plan-4-nonfunctional-and-release.md` |
| OQ-ARCH-08 | Supabase API keys: new publishable/secret keys or legacy anon/service_role? | Developer | `docs/architecture/security.md` §8.4 |
| OQ-ARCH-09 | Admin session length: can Supabase enforce a shorter session for admins (12 h), or do we enforce it in middleware from `iat`? | Developer | `docs/architecture/web.md` §5.3; `docs/architecture/security.md` §8.5 |
| OQ-ARCH-10 | Apple App Attest / Play Integrity: worth adding in P1b given cost and complexity? (Also listed as an ADR to write, OQ-ADR-03) | Developer | `docs/architecture/security.md` §8.2 |
| OQ-ARCH-11 | India data residency: legal check before P3 (affects the region decision; also OQ-ADR-01) | Developer | `docs/architecture/performance-scale.md` §14.4; ADR-004 |

## 2. ADRs to write later

Architecture §16 and §8.3.

| ID | ADR to write | When | Affects |
| --- | --- | --- | --- |
| OQ-ADR-01 | India data residency and region (separate Supabase project in an Asian region if required) | Before P3 | `docs/architecture/performance-scale.md` §14.4 |
| OQ-ADR-02 | Offline stamping | P2 | `docs/architecture/mobile.md` §4.4 (BA-15) |
| OQ-ADR-03 | Device attestation | P1b | `docs/architecture/security.md` §8.2 |
| OQ-ADR-04 | Rate limiting in Redis (Upstash), if the Postgres counter becomes a hot spot | If needed | `docs/architecture/security.md` §8.3 |
| OQ-ADR-05 | Partitioning redemptions | Y2–Y3 | `docs/architecture/performance-scale.md` §14 |

## 3. Things to verify on the platform and vendors

Items marked ⚠️ verify in the source, deduplicated. The DB design asks for every ⚠️ item in Parts 3–5 to be worked through before app code is written.

| ID | Verify | Owner | Affects |
| --- | --- | --- | --- |
| OQ-VER-01 | The access-token hook works as `SECURITY DEFINER` when owned by `postgres` and is enabled in Auth → Hooks (DB Part 3) | — | `supabase/migrations/0011_helpers.sql`; `supabase/migrations/README.md` §8 |
| OQ-VER-02 | `postgres` bypasses RLS as table owner (needed by `SECURITY DEFINER` helpers and RPCs) (DB Part 3) | — | `supabase/migrations/0012_rls.sql` |
| OQ-VER-03 | The `alter default privileges for role postgres …` line matches the role migrations run as (DB Part 3) | — | `supabase/migrations/0001_extensions_enums.sql`, `0012_rls.sql` |
| OQ-VER-04 | Vault: `vault.decrypted_secrets` is readable by the function owner, and secrets `qr_master_key`, `verification_pepper` and `view_salt` exist (DB Parts 4a, 4b) | — | `supabase/migrations/0013_rpc_core.sql`; `docs/runbooks/environment-setup.md` |
| OQ-VER-05 | `pgp_sym_encrypt_bytea` / `pgp_sym_decrypt_bytea` available from `extensions` (pgcrypto) (DB Part 4a) | — | `supabase/migrations/0013_rpc_core.sql` |
| OQ-VER-06 | Daily counters use the redeeming branch's local date; fine for the UK, check before multi-time-zone markets (P3) (DB Part 4a) | — | `supabase/migrations/0013_rpc_core.sql` |
| OQ-VER-07 | Word-similarity operator `<%` uses the GIN trigram index on the `f_unaccent(lower(...))` expression (check with `EXPLAIN` after seeding) (DB Part 4b) | — | `supabase/migrations/0014_rpc_discovery_workflow.sql` |
| OQ-VER-08 | `jsonb_populate_record` into tables with generated columns (`offers.search_tsv`, `is_online`) behaves as expected; confirm in tests (DB Part 4b) | — | `supabase/migrations/0014_rpc_discovery_workflow.sql` |
| OQ-VER-09 | Admin edits of `branches.location` must send `'SRID=4326;POINT(lng lat)'` (DB Part 4b) | — | `supabase/migrations/0014_rpc_discovery_workflow.sql`; `apps/web` admin |
| OQ-VER-10 | `private.f_unaccent` is accepted in generated columns and index expressions on our Postgres version (15+) | — | `supabase/migrations/0001_extensions_enums.sql`, `0005_offers.sql` |
| OQ-VER-11 | pg_net: `net.http_post` with named parameters on our Supabase version (DB Part 5a) | — | `supabase/migrations/0015_cron.sql` |
| OQ-VER-12 | `cron.schedule` accepts named jobs and `cron.unschedule(name)` works (DB Part 5a) | — | `supabase/migrations/0015_cron.sql` |
| OQ-VER-13 | `refresh materialized view concurrently` works inside the job function; otherwise run it in its own cron command (DB Part 5a) | — | `supabase/migrations/0015_cron.sql` |
| OQ-VER-14 | Bath domains (`bath.ac.uk`, `bathspa.ac.uk`, student vs staff addresses) with each university, city centre and four campus coordinates on a map; set `launch_at` once Freshers 2027 dates are confirmed (release checklist R15) | — | `supabase/migrations/0019_seed_reference.sql` |
| OQ-VER-15 | Supabase automatic identity linking (verified email), manual linking/unlinking, and whether unlinking the last identity is blocked (Arch §7.1, API §16.3) | — | `docs/architecture/critical-flows.md` §7.1 |
| OQ-VER-16 | Cloudflare Turnstile support in Supabase Auth (web sign-up, partner application, anonymous staff sign-in) | — | `docs/architecture/web.md` §5.3; `docs/architecture/security.md` §8.3 |
| OQ-VER-17 | Resend: webhook signing method and header names; DNS records (SPF, DKIM, DMARC) for `mail.stuco.app` | — | `docs/api/appendix-a.md` A8; `docs/architecture/integrations.md` §10.2 |
| OQ-VER-18 | Each affiliate network's sub-ID parameter name (API §16.3) | — | `docs/architecture/integrations.md` §10.7 |
| OQ-VER-19 | PostHog: group analytics availability on our plan, personless event support, current project-setting names (discard IP, GeoIP off, etc.), data-retention options (proposed 24 months) | — | `docs/architecture/analytics-events.md` §2, §3, §8 |
| OQ-VER-20 | PostHog person-delete and Sentry deletion APIs for account deletion | — | `docs/architecture/database.md` (retention) |
| OQ-VER-21 | Supabase log retention on the Pro plan; if short, ship Edge Function logs to the backup bucket nightly or rely on `audit_log` (SG4) | Developer | `docs/architecture/security-threat-model.md` §0, §6 |
| OQ-VER-22 | Supabase daily backup retention on the Pro plan | — | `docs/architecture/devops-observability.md` §12.4; `docs/runbooks/incident-response-and-fraud.md` |
| OQ-VER-23 | Current Supabase limits for our plan and compute size | — | `docs/architecture/performance-scale.md` §14.2 |
| OQ-VER-24 | Supabase RLS performance guidance (`(select …)` wrapping) and the Security Advisor's current name | — | `docs/architecture/backend-supabase.md` §6.3.1; `docs/architecture/security.md` §8.7 |
| OQ-VER-25 | Supabase org roles available for read-only dashboard access | — | `docs/architecture/security-threat-model.md` §4 |
| OQ-VER-26 | Vercel: Hobby plan doesn't allow commercial use, so production needs Pro (check current terms) | — | `docs/architecture/web.md` §5.1; `docs/architecture/devops-observability.md` §11.4 |
| OQ-VER-27 | `expo-screen-capture` behaviour for blurring QR screens in the app switcher | — | `docs/architecture/mobile.md` §4.6 |
| OQ-VER-28 | Minimum OS versions supported by the Expo SDK we build with | — | `docs/qa/test-plan-1-strategy-and-student.md` §4 |
| OQ-VER-29 | Google's current structured-data guidelines (`LocalBusiness`, `Offer`) | — | `docs/architecture/web.md` §5.4 |
| OQ-VER-30 | Apple guidelines on downloaded code for OTA updates | — | `docs/architecture/devops-observability.md` §11.6 |
| OQ-VER-31 | Stripe PCI self-assessment type (S7) and Radar rules available on our plan | — | `docs/architecture/security-threat-model.md` §0; `docs/runbooks/incident-response-and-fraud.md` |
| OQ-VER-32 | Vendor prices in the cost estimate (approximate; to confirm against each vendor's pricing page), including uptime monitor, password manager and device-cloud free tiers | — | `docs/architecture/costs.md` |
| OQ-VER-33 | PostHog feature flags and kill switches when analytics consent is off (D59): can flags be evaluated without initialising capture or sending a person profile, or do kill switches need a server-side source (for example `public.settings`)? | Developer | ADR-015; `docs/architecture/analytics-events.md` §7; `docs/architecture/integrations.md` §10.5 |

## 4. Decisions waiting for confirmation

Proposals made in the source documents that are marked "please check" or "waiting for your confirmation".

| ID | Decision to confirm | Owner | Affects |
| --- | --- | --- | --- |
| OQ-DEC-01 | Rule R1: which redemption methods each offer accepts (if method B businesses should also allow swipe, one line in `redeem_offer` changes) | Founder with UI/UX lead | `supabase/migrations/0013_rpc_core.sql`; `docs/features/F05-redemption.md` |
| OQ-DEC-02 | 5-character member code (`K7P4Q-42X`) | Founder with UI/UX lead | `supabase/migrations/0001_extensions_enums.sql`; `docs/architecture/security.md` §8.1 |
| OQ-DEC-03 | J1–J5: expiry turns Verified Students into Alumni; partner budget counts money received only; `guarantee_applied_at` means "guarantee checked"; inbox kept 12 months; invoices, payouts and partner earnings never auto-deleted. (J6, Stripe/Auth/Storage work in `cron-dispatch`, was also "please check"). **Partly resolved 2026-12-07:** J4 (inbox 12 months) and J5 (financial records kept 6 years, no automatic deletion job) are confirmed by D50. J1–J3 and J6 still to confirm | Founder | `supabase/migrations/0015_cron.sql`, `0019_seed_reference.sql`; `docs/architecture/database.md` |
| OQ-DEC-04 | F23 "hide groups under 10" applies to people-counts only, not redemption totals | Founder | `supabase/migrations/0014_rpc_discovery_workflow.sql`; `docs/features/F23-business-analytics.md` |
| OQ-DEC-05 | Swiss and Indian prices | Founder | `docs/architecture/integrations.md` §10.1 |
| OQ-DEC-06 | API decisions B1–B6: Loyalty added at next renewal; extra locations charged pro rata immediately; Guarantee by shifting phase 1 end (see OQ-ARCH-05); acting owners can buy Founding Partner; partners sign in before applying; help articles and legal versions get their own tables. **Partly resolved 2026-12-07:** B1 is superseded by D31 (Loyalty ON on Pro is invoiced immediately pro rata; OFF takes effect at renewal); B2 is confirmed by D31; B3 is replaced by the ADR-012 model (Guarantee moves the schedule start, as Year 1 is a one-off payment). B4–B6 still to confirm | Founder | `docs/api/edge-functions-part-3.md` |
| OQ-DEC-07 | Analytics decisions A1–A7 (separate `analytics_id`; outcome events server-side; PostHog for behaviour, Postgres for records; no raw search query; no coordinates; repeated events become property filters; autocapture and replay off). **Partly resolved 2026-12-07:** A1 is confirmed by D59 (PostHog identifies only by `analytics_id`, strict opt-in). A2–A7 still to confirm; A2 (server-side outcome events) must respect the D59 opt-in | Founder | `docs/architecture/analytics-events.md` §0; `supabase/migrations/0018_analytics_ids.sql` |
| OQ-DEC-08 | Security decisions S1–S7 (incident lead, no standing developer access to production data, fraud flags review-only in P1, breach register outside the app database, break-glass super admin, security mailbox with no paid bounty, no card data) | Founder | `docs/architecture/security-threat-model.md` §0 |
| OQ-DEC-09 | Founding Partner place rule when both merged businesses had one (decide before P1b) | Founder | `docs/flows/admin-billing-partner.md` (Flow 22) |
| OQ-DEC-10 | Beta environment: production with the city in `pre_launch`, or staging (decide in the sprint plan) | Founder | `docs/qa/test-plan-4-nonfunctional-and-release.md` §19.1 |
| OQ-DEC-11 | Who can hold an emergency access envelope if the founder is unreachable, and what they may do | Founder | `docs/architecture/security-threat-model.md` §4.5 |
| OQ-DEC-12 | Require MFA for owners of multi-branch businesses in P1b? | — | `docs/architecture/security-threat-model.md` §5.1 |
| OQ-DEC-13 | Appeals (D38, D47) are reviewed "by a different admin where possible". With one admin at launch, who reviews an appeal against the founder's own decision, and is ADM-74 (Should) a screen or a manual email process in Bath Lite? The 14-day window and 10-working-day reply apply either way | Founder | `docs/features/F08-reports.md`, `docs/features/F14-partner-programme.md`; ADM-74, BP-104, PTR-15 |
| OQ-DEC-14 | D62: what "restrict features" means for an unconfirmed acting-owner account (for example no new offers, no Founding Partner purchase) and whether it needs its own state beyond Suspended | Founder | `docs/features/F37-branch-first-signup.md`; ADM-72 |

## 5. Scope and build

| ID | Question | Owner | Affects |
| --- | --- | --- | --- |
| OQ-SCOPE-01 | Write the formal Bath Lite scope agreement. [../product/bath-lite-scope.md](../product/bath-lite-scope.md) is a derived draft. Then mark test cases for rows moved to P1b as "Deferred" | Founder | `docs/product/bath-lite-scope.md`; `docs/qa/*` |
| OQ-SCOPE-02 | What exactly the fixed-budget launch build covers (listed with the decisions still waiting in the DB design) | Founder | `docs/product/bath-lite-scope.md` |
| OQ-SCOPE-03 | Conflicting scope markers: Flow 19 "owner only" (flow index) vs "owner + staff only" (Batch 2); Flow 22 "⛔ P1b" (flow index) vs "⏩ LATER, manual at launch" (Batch 3) | Founder | `docs/product/bath-lite-scope.md`; `docs/flows/README.md` |
| OQ-SCOPE-04 | `admin_move_branch` / merge (ADM-70): moving offers, punch cards with stamps, devices and managers, reversible for 30 days. Needs its own short design | — (P1b) | `supabase/migrations/README.md` §10; `docs/flows/admin-billing-partner.md` |
| OQ-SCOPE-05 | Whether to cache Google Places results in a table (decide during the API spec) | — | `docs/api/*`; `supabase/migrations/README.md` §10 |
| OQ-SCOPE-06 | Run every migration and test green on a fresh project before any app code | Developer | `supabase/migrations/README.md` §1 |

## 6. Schema and API gaps

OQ-GAP-02, OQ-GAP-03 and OQ-GAP-18 are [closed](#closed).

| ID | Gap | Proposed fix (from source) | Owner | Affects |
| --- | --- | --- | --- | --- |
| OQ-GAP-01 | API spec §14 lists a migration `0017_api_support.sql` (new RPCs, Edge Functions, `offers.client_ref`, `profiles.login_email` sync, `branches.billing_pending`, `legal_documents`, `help_articles`, `private.branch_moves`, `business.invite` type, `redeem.location_max_age_s` setting, `location_stale` error). **No SQL was written**, and `0017` is already taken by `0017_service_rpcs.sql` | Write as `0020_api_support.sql` (next free number) and re-run the grants block | — | `docs/api/edge-functions-part-3.md` §14; `supabase/migrations/README.md` |
| OQ-GAP-04 | Ownership-check status uses `owner_confirmed` for P1 (G2); Free plan's 1-upcoming-event limit has no check until P1b (G3); brand vs branch edit rights need both paths tested (G4) | Noted; no change for P1 | — | `docs/qa/test-plan-2-business.md` |
| OQ-GAP-05 | Nightly Stripe reconciliation job (Stripe vs `businesses.plan`) not built (G5) | `billing_reconcile` in `cron-dispatch` | Developer | `docs/qa/test-plan-3-admin-infra-partner.md` (SC-12, SC-13) |
| OQ-GAP-06 | City status change is a direct table edit through RLS (G7) | Acceptable for P1 | — | `docs/qa/test-plan-3-admin-infra-partner.md` |
| OQ-GAP-07 | Daylight-saving tests (G8) | Added as SC-16 | Developer | `docs/qa/test-plan-3-admin-infra-partner.md` |
| OQ-GAP-08 | Analytics needs `analytics_id` (done in `0018_analytics_ids.sql`) and 8 new flags marked *new* (`kill_swipe_redemption`, `kill_code_reveal`, `kill_affiliate`, `onboarding_tips`, `app_rating_prompt`, `redemption_feedback`, `exp_feed_row_order`, `exp_quick_create_templates`) that are **not yet seeded** | Add the flags to the seed | — | `docs/architecture/analytics-events.md` §7; `supabase/migrations/0019_seed_reference.sql` |
| OQ-GAP-09 | No admin screen to review fraud flags (SG1) | "Fraud review" view over `audit_log` | Developer | `docs/architecture/security-threat-model.md` §0 |
| OQ-GAP-10 | No account recovery procedure for business owners who lose email access (SG2) | Ownership checks (ADM-27), documented in §5.6 | Founder | `docs/architecture/security-threat-model.md` §5.6 |
| OQ-GAP-11 | Unused anonymous staff-device users pile up (SG3) | Weekly clean-up in `cron-dispatch` | Developer | `docs/architecture/security-threat-model.md` §0; ADR-007 |
| OQ-GAP-12 | Some `fraud.*` rules not built (SG8) | Add to `job_fraud_flags` or mark as manual weekly checks | Developer | `docs/runbooks/incident-response-and-fraud.md` |
| OQ-GAP-13 | Duplicate business suggestions should merge by Google place ID (Flow 27) | Increment a count on one lead | — | `docs/flows/admin-billing-partner.md` (Flow 27) |
| OQ-GAP-14 | D62 acting-owner reminder at 60 days: the `acting_owner_reminders` job is specified for `cron-dispatch` (API Appendix A) but has no SQL or Edge Function yet, and the acting-owner path is ⏩ LATER in Bath Lite | Build with the acting-owner path (SQL job or `cron-dispatch`), sending through `notify` | Developer | `docs/api/appendix-a.md`; `docs/product/bath-lite-scope.md` row 13; `supabase/migrations/README.md` §10 |
| OQ-GAP-15 | P1b/P2 quick 👍/👎 redemption feedback must be server-gated to verified, non-reversed redeemers, one rating per redemption. No SQL yet | Add to `0020_api_support.sql` (unique per redemption, checked in the RPC) | Developer | `docs/features/F21-student-profile.md`, `docs/features/F26-weekly-email-value-score.md`; `supabase/migrations/README.md` §10 |
| OQ-GAP-16 | Moving a city's launch date (D28) must shift every Founding Partner's Year 1 (`subscriptions.year1_start_at` / `year1_end_at`), the Guarantee Date and the Stripe schedule start, append to `cities.published_launch_history`, and flag businesses whose delay passes 60 days against `published_launch_at_purchase` for the ADM-75 refund. No RPC or Edge Function owns this yet | Admin RPC + `billing-sync` call, audited | Developer | `docs/features/F13-plans.md`, `docs/features/F17-admin-settings.md`; ADR-012; ADM-75, BP-105 |
| OQ-GAP-17 | 6-year financial records (D50) have no automatic deletion job. Who reviews and deletes records older than 6 years, and how is it logged? | Annual manual review in a runbook | Founder (accountant) | `docs/architecture/database.md`; `docs/runbooks/` |

## 6a. Found by the import audit

Conflicts between the imported SQL and the repo guardrails, or within the source documents. Full list of SQL still to write: [supabase/migrations/README.md §10](../../supabase/migrations/README.md).

All seven items (OQ-IMP-01 … OQ-IMP-07) were [closed](#closed) on 2026-12-07.

## 7. Legal, compliance and operations (founder)

Pointers only. The legal drafts are in `apps/web/content/legal/`; internal compliance working documents are kept outside the repo.

OQ-LEG-09 is [closed](#closed).

| ID | Item | Owner | Affects |
| --- | --- | --- | --- |
| OQ-LEG-01 | Retention periods (audit log 24 months, inbox 12 months, consent records after deletion) to be reviewed against the privacy notice; privacy notice must say backups keep deleted data for up to 30 days. **Partly resolved 2026-12-07:** the periods themselves are now set in D50; the lawyer review of the privacy notice and the consent-records period remain | Founder (lawyer review) | `docs/architecture/database.md`; `apps/web/content/legal/privacy-notice.md` |
| OQ-LEG-02 | How long invoices and partner payout records must be kept (J5), and UK VAT threshold / Stripe Tax settings. **Partly resolved 2026-12-07:** billing, accounting and partner payout records are kept 6 years (D50). UK VAT threshold and Stripe Tax settings remain | Founder (accountant) | `docs/architecture/database.md`; `docs/architecture/integrations.md` §10.1 |
| OQ-LEG-03 | Auto-renewal notices must meet UK subscription rules (DMCC Act 2024) before the first renewals in September 2028 | Founder (solicitor check) | `docs/flows/admin-billing-partner.md` (Flow 24); `docs/features/F24-billing-renewal.md` |
| OQ-LEG-04 | ICO data protection fee / registration (SG6, release checklist R22) | Founder | `docs/qa/test-plan-4-nonfunctional-and-release.md` |
| OQ-LEG-05 | DPIA completed and signed off before launch (release checklist R21); ROPA exists (SG7) | Founder | `docs/qa/test-plan-4-nonfunctional-and-release.md` |
| OQ-LEG-06 | security@stuco.app mailbox and `/.well-known/security.txt` (SG5) | Founder | `docs/architecture/security-threat-model.md` §7 |
| OQ-LEG-07 | Whether the UK Online Safety Act applies to business-posted offers and student comments. F12 and F22 now carry an Online Safety Act 2023 pre-moderation and safety-controls table on the assumption that it may apply; solicitor confirmation of applicability remains | Founder (solicitor check) | `docs/runbooks/incident-response-and-fraud.md` |
| OQ-LEG-08 | Students' Union payout rules for societies paid via `students_union` | — | `docs/flows/admin-billing-partner.md` (Flow 25) |
| OQ-LEG-10 | Which HESA dataset and year define a city's "latest published student population" for D29 (both Bath universities, full-time and part-time?), and how the locked figure and its source are shown on the city launch page before Founding Partner sales open | Founder | `docs/features/F13-plans.md`; `cities.student_population_source`, `student_population_locked_at` |
| OQ-LEG-11 | Business Terms must carry D28–D31, D47 appeals, D56 notice, the licences and insurance warranty, the business marketing opt-out (BP-103) and the branch move/merge right (§2.3A) once drafted (see OQ-MISS-03) | Founder (solicitor review) | `apps/web/content/legal/business-terms.md` (to be added) |
| OQ-LEG-12 | D56 asks for terms-change notice by email **and** in-app or portal inbox, but Partners have no inbox until the P1b partner portal (PTR-05). Until then Partner Terms §17.1 gives notice by email only, adding the portal once live. Confirm that email alone is adequate notice for Partners at launch, or provide a second channel (for example the monthly statement) | Founder (solicitor review) | `apps/web/content/legal/partner-terms.md` §17.1; D56; PTR-05; `docs/features/F30-privacy-consent-legal.md` |

## Missing source documents

These documents are referenced by the imported material but were not in the import. OQ-MISS-01 is [closed](#closed).

| ID | Document | Why it matters | Affects |
| --- | --- | --- | --- |
| OQ-MISS-02 | **API & Edge Functions spec Parts 1–2** (§0–9: conventions, error catalogue, shared schemas, auth, discovery, QR, redemption, punch cards, business) | Part 3 and Appendix A refer to them throughout | `docs/api/` |
| OQ-MISS-03 | **Legal Document 2: Business Terms** | Release checklist R20 requires business terms; Founding Partner and "30% off for life" wording depends on it (D28–D31). Business Terms (`business-terms.md`) will be added to `apps/web/content/legal/` after solicitor review, with `publishable: false` until approved | `apps/web/content/legal/business-terms.md` (to be added); OQ-LEG-11 |
| OQ-MISS-04 | **Formal Bath Lite scope agreement** | The scope gate; currently a derived draft | `docs/product/bath-lite-scope.md` (OQ-SCOPE-01) |
| OQ-MISS-05 | **Migration `0020_api_support.sql`** (planned in the API spec as `0017_api_support.sql`) | No SQL exists yet | `supabase/migrations/` (OQ-GAP-01) |

## Closed

Settled items, moved here with their original IDs. The **Decision** column is the answer; the affected files are updated in the same change.

| ID | Question (as raised) | Decision | Closed | Pointer |
| --- | --- | --- | --- | --- |
| OQ-ARCH-12 | Analytics consent in the apps: legitimate interest with opt-out, or opt-in? | **Strict opt-in** on web and mobile (default Off); PostHog only initialises after explicit consent, turning it off stops capture immediately, and it identifies people only by `analytics_id`. Web cookies are strict opt-in too | 2026-12-07 | D57, D59; ADR-015; STU-83 |
| OQ-IMP-01 | `0012_rls.sql` has 27 `for all` policies; `supabase/CLAUDE.md` §1 asks for one policy per operation. Split them, or relax the guardrail? | **Split all 27** into separate select / insert / update / delete policies with identical expressions and roles. The guardrail stays strict; a pgTAP test asserts there are no `ALL` policies | 2026-12-07 | `supabase/migrations/0012_rls.sql`; `supabase/tests/database/` |
| OQ-IMP-02 | Revoke future default table privileges for `authenticated` as well as `anon`? | **Yes**: the default-privileges revoke covers `authenticated` too | 2026-12-07 | `supabase/migrations/0012_rls.sql` |
| OQ-IMP-03 | `retention.location_hours` can be raised by a super admin above 24 h. Clamp it in SQL? | **Hard-capped at ≤ 24 h in SQL**: a CHECK constraint on `public.settings` (1–24) and `least(…, 24)` in the purge job | 2026-12-07 | D50; `0002`, `0015_cron.sql` |
| OQ-IMP-04 | Location samples purged every 5 minutes (SQL) or hourly (docs)? | **Every 5 minutes**. The SQL is right; docs that say hourly are wrong and are corrected | 2026-12-07 | `supabase/migrations/0015_cron.sql`; `docs/architecture/backend-supabase.md` |
| OQ-IMP-05 | Geofence SC-2-2c: SQL returns `unconfirmed` for 36 m at 25 m accuracy; the test plan expects "Too far" | **Keep the SQL rule**: `confirmed` if accuracy ≤ 50 m, not mocked and distance ≤ radius + min(accuracy, 20 m); otherwise `unconfirmed` if distance ≤ radius + min(accuracy, 200 m) (null accuracy counts as 200 m); else `too_far`. Radius 15 m, 36 m at 25 m accuracy → `unconfirmed` (36 > 35 but ≤ 40). The test plan is corrected | 2026-12-07 | D12, D13; `0013_rpc_core.sql` (`svc_geofence_result`); `docs/qa/test-plan-4-nonfunctional-and-release.md` |
| OQ-IMP-06 | PostHog identified by Supabase user ID (ADR-015, integrations §10.5) or by `analytics_id` (A1, `0018`)? | **`analytics_id` only**, never the Supabase user ID | 2026-12-07 | D59; ADR-015; `0018_analytics_ids.sql`; `docs/architecture/integrations.md` §10.5 |
| OQ-IMP-07 | `events.location` uses unqualified `geography` | **Use `extensions.geography`**, matching every other file | 2026-12-07 | `supabase/migrations/0010_growth_events.sql` |
| OQ-GAP-02 | Account deletion when the user is also a business's last owner | **Block it**: `private.is_last_owner` / `private.assert_not_last_owner` (0016) raise `last_owner` in `svc_prepare_account_deletion` and `svc_request_account_deletion`; the finalise job skips such users instead of deleting them. The owner must transfer ownership or close the business first | 2026-12-07 | `0015_cron.sql`, `0016_fixes_privacy.sql`, `0017_service_rpcs.sql`; Flow 26 |
| OQ-GAP-03 | No function to close a business account (BP-23); nothing sets `businesses.deleted_at` | **`public.svc_close_business(p_actor, p_business)`** (service role only): ends offers, revokes staff devices, sets `deleted_at`, expires stamps and unclaimed rewards immediately (D31), sets the discount to 0 (D30) and writes `business.close` to the audit log | 2026-12-07 | D30, D31; `0017_service_rpcs.sql`; BP-23 |
| OQ-LEG-09 | Launch email consent wording against PECR | Waitlist launch-alert email needs an **explicit, unticked opt-in**, logged in `consent_records` (document `waitlist`) on the basis of PECR and UK GDPR Art. 6(1)(a). Final wording goes through the privacy-notice review. Every opt-in or withdrawal, for guests and signed-in users alike, is a `consent_records` row with document `waitlist` and the `waitlist_id` of the entry (see OQ-GAP-18) | 2026-12-07 | F29; Flow 27; `0003` (`consent_records`); privacy notice §3.1 |
| OQ-GAP-18 | Guest waitlist launch-alert consent had nowhere to be logged: `public.consent_records.user_id` was NOT NULL, but `public.waitlist` accepts email-only guest entries (F29, Flow 27) | **Log it in `consent_records`**: `user_id` is nullable (null only for guest opt-ins) and `waitlist_id` ties the row to the waitlist entry, enforced by the CHECKs `consent_subject` (user or waitlist entry) and `consent_waitlist_link` (`document = 'waitlist'` exactly when `waitlist_id` is set). Every opt-in or withdrawal, guest or signed in, is a `waitlist` row written after the entry is saved; launch-alert senders filter on `private.waitlist_alert_opted_in(id)`. The Bath Lite web form keeps its spreadsheet evidence until the in-app flow is built | 2026-12-07 | `0003` (`consent_records`); `0010` (`waitlist_id`, checks); `0011` (`private.waitlist_alert_opted_in`); F29; Flow 27 |
| OQ-MISS-01 | **PRQ v10 CSVs (8 files)** were missing from the import | **Imported**, now as **PRQ v11** (420 requirements: STU 84 · BP 106 · BA 31 · ADM 75 · INF 48 · PTR 15 · NTF 41 · INT 20) | 2026-12-07 | `docs/prq/` |
