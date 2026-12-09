# Migrations: developer notes

> Source: STUCO P1 database design, Parts 1–6 (`_import/STUCO Documentation.md`), plus the
> API and Edge Function spec §14. Non-SQL prose only; the SQL itself is in the files in this folder.

These notes go with the SQL in this folder. The ERD, design notes and retention summary live in
[`docs/architecture/database.md`](../../docs/architecture/database.md). The guardrails for every
migration and Edge Function are in [`supabase/CLAUDE.md`](../CLAUDE.md). This file does not repeat SQL.

---

## 1. Status and honest caveat

**Executed locally (Stages D and E, 2026-12-07); not yet deployed anywhere.** The migrations were
written by hand across seven design replies and imported into the repo verbatim (apart from the edits
listed in §5), then patched in place by Stage C (§5a) and Stage D (§5b) under the pre-deploy exception.
From Stage E onwards `0001`–`0019` are immutable: Stage E added `0020_edge_harness.sql` (Edge
idempotency store helpers, `svc_health`, and the per-student idempotent replay fix in `redeem_offer`
and `add_stamps`, see §8) instead of editing them. On the local Supabase stack (Postgres 17, CLI 3.5),
`supabase db reset` applies `0001`–`0020` cleanly, `supabase test db` passes every pgTAP file
(15 files, 238 tests), and `supabase db lint` reports no errors in `public`, `private` or `tests`.
Stage F added `0021_api_support.sql` and Stage G (2026-12-08) added `0022_stage_g_support.sql`
(founder decisions 2026-12-08 §4 and §6, see §8, 0022). With both, `supabase db reset` applies
`0001`–`0022` cleanly, `supabase test db` passes every pgTAP file (17 files, 1,664 tests) and
`supabase db lint --schema public,private,tests --fail-on error` reports no errors (warnings only).
The backend sign-off (2026-12-09) added `0023_backend_signoff.sql` (D77–D82, see §8, 0023): with it
`supabase db reset` applies `0001`–`0023` cleanly and `supabase test db` passes 18 files and 1,920 tests.

> **Honest caveat:** passing tests are only as good as the tests. Most behaviour is covered, but
> Edge Functions, Realtime delivery and the concurrency script have not been exercised yet.

Before writing any app code:

| ✓ | Step |
| ----- | ----- |
| ☑ | Apply **all migrations in order** on a fresh local project: `supabase db reset`. Fix anything that fails before writing app code (Stage D, §5b) |
| ☑ | Run `supabase test db`. All tests must pass (Stage D: 14 files, 204 tests; Stage E: 15 files, 238 tests; Stage G: 17 files, 1,664 tests) |
| ☐ | Run the concurrency script and confirm exactly 50 redemptions |
| ☐ | Work through every ⚠️ item in §8 (Realtime send, Vault, token hook, pg_net, Bath domains and coordinates) |
| ☐ | Add the deletion-ledger step to the backup and restore runbook |
| ☐ | Confirm rule R1 (which methods each offer type accepts) and the 5-character member code with the UI/UX lead |
| ☐ | Have a lawyer and an accountant review the retention table |
| ☑ | Check `private.f_unaccent` works in the generated column and index expressions on your Postgres version (works on local Postgres 17; `08_discovery` covers accent-insensitive search) |
| ☐ | Check the migration role is `postgres`, so the default privileges in 0001 apply |
| ☑ | Run `supabase db lint`, then regenerate types: `pnpm --filter @stuco/api gen:types` (writes `packages/api/supabase/types.ts`), as `supabase/CLAUDE.md` §7 requires |

---

## 2. File map: design-doc name → repo file

The Supabase CLI requires a purely numeric version prefix on every migration, so the design
documents' `0013a` / `0013b` names could not be kept. Everything from `0013b` onwards therefore
moved up by one number. Each file's first comment line records its design-doc name.

| Design-doc name | Repo file | Contents | Design part | Reason for change |
| ----- | ----- | ----- | ----- | ----- |
| `0001_extensions_enums.sql` | `0001_extensions_enums.sql` | Extensions, schemas and privileges, enums, trigger helpers, `f_unaccent`, member code generator | 1 (reissued) | — |
| `0002_reference.sql` | `0002_reference.sql` | settings, app_config, cities, universities, domains, domain requests, campuses, categories, Quick Create templates, reserved slugs, internal notes | 1 | — |
| `0003_people.sql` | `0003_people.sql` | profiles, admins, business users, student devices, device secrets, sign-up ledger, verifications, verification codes, consent | 1 | — |
| `0004_businesses.sql` | `0004_businesses.sql` | businesses, branches, team, team branches, staff devices, device link tokens, invites | 1 | — |
| `0005_offers.sql` | `0005_offers.sql` | offers, offer branches, daily counters | 1 | — |
| `0005b_fixups.sql` | *(not imported)* | C4, C5, C7–C10 | 2 | **Retired.** Built into the reissued 0001–0005 |
| `0006_loyalty_redemptions.sql` | `0006_loyalty_redemptions.sql` | Punch cards, stamps, redemptions, private operational tables | 2 | — |
| `0007_cases_social.sql` | `0007_cases_social.sql` | Reports, cases, messages, strikes, favourites, follows, mutes | 2 | — |
| `0008_partners_billing.sql` | `0008_partners_billing.sql` | Partner programme, billing (subscriptions, invoices, brand deals) | 2 | — |
| `0009_messaging_audit.sql` | `0009_messaging_audit.sql` | Notification framework (built, mostly off), audit log, content versions; Stage C: privacy complaints register, appeals | 2 | — |
| `0010_growth_events.sql` | `0010_growth_events.sql` | Events (P1b), affiliate, launch schedule, waitlist, leads, flags, view counts, popularity view, trigger attachments | 2 | The separate `attach_audit` snippet was not imported (0001 defines it) |
| `0011_helpers.sql` | `0011_helpers.sql` | Role helpers, token hook, protected columns, public views, client RPCs | 3 | Opening C11–C13 section removed (built into 0002/0003) |
| `0012_rls.sql` | `0012_rls.sql` | Grants hardening, RLS on and every policy | 3 | — |
| `0013a_rpc_core.sql` | `0013_rpc_core.sql` | Core RPCs: redemption, codes, punch cards, undo, verification, devices, QR and scan sessions | 4a | Numeric prefix required |
| `0013b_rpc_discovery_workflow.sql` | `0014_rpc_discovery_workflow.sql` | Discovery, search, views, stats, offer workflow, moderation, admin editing, reports and cases, launch schedule | 4b | Numeric prefix required; `paused_by` made `add column if not exists` |
| `0014_cron.sql` | `0015_cron.sql` | Scheduled jobs (pg_cron) | 5a | Renumbered after the 0013a/b split; `inactive_warned_at` made `add column if not exists` |
| `0016_fixes_privacy.sql` | `0016_fixes_privacy.sql` | C17–C20, account deletion prep, data export, deletion ledger, business user clean-up | 5b | — |
| `0017_service_rpcs.sql` | `0017_service_rpcs.sql` | Service RPCs behind the remaining Edge Functions, C21, C22 | 6 | — |
| A1 "Small database addition" (Analytics Event Dictionary v1.0) | `0018_analytics_ids.sql` | Random `analytics_id` on `profiles`, `business_users`, `partner_users` | — | Had no migration number; given the next free one |
| `supabase/seed.sql` ("migration 0015") | `0019_seed_reference.sql` | Reference seed data for all environments. Production-specific values marked ⚠️ | 5a | Runs as a migration so every environment gets the same reference data; numbered after everything it depends on. `supabase/seed/` stays for local and preview data only |
| *(none: Stage E)* | `0020_edge_harness.sql` | Edge idempotency store helpers (`svc_idempotency_get` / `svc_idempotency_put`, `idempotency_keys.request_hash`), `svc_health`, per-student idempotent replay in `redeem_offer` and `add_stamps` (security fix) | — | Not in the design documents; needed by the Edge Function harness (API Part 1 §1.6, Appendix A2) |
| `0017_api_support.sql` (planned in API spec §14) | `0021_api_support.sql` | Stage F API support: scanner check and device secret status, location samples, replay fixes, Quick Create, business submit and go-live checklist, branch billing, consent stamps, Loyalty wrapper, appeals, privacy complaints, Stripe event reclaim and Founding Partner Year 1, refunds, account deletion ledger, university code queueing, notify reclaim and suppressions, partner codes, auth email sync, guarantee lock, kill switches, cron wrappers. See §8, 0021 | 6 / API Part 3 §14 | Took the next free number (`0017` and `0020` were taken) |
| *(none: backend sign-off)* | `0023_backend_signoff.sql` | Backend sign-off (2026-12-09, D77–D82): verified-address lock (`branch_address_lock`, `branch_address_locked`), guest waitlist retention (`job_waitlist_guest_purge`, `waitlist.general_updates_*`, setting `retention.waitlist_guest_days_after_launch`), `svc_erase_partner_account`, the `v_public_offers` comment, and the P1 admin RPCs (`admin_get_queue`, `admin_get_cases`, `admin_search_students`, `admin_set_user_status`, `admin_set_verification`, `admin_resolve_domain_request`, `admin_platform_stats`, `admin_city_progress`, `admin_set_plan`, `get_billing_summary`, `mark_all_notifications_read`, `svc_admin_user_signout`) with its own grants block | 8 | Forward-only, never applied to a deployed environment |
| *(none: Stage G)* | `0022_stage_g_support.sql` | Stage G support (founder decisions 2026-12-08 §4 and §6): redemption modes (ADR-019) and training mode, Realtime Authorization policies, QR setting locks and error code renames, invites and team removal, branch status and manual location billing, admin create/import, `duplicate_offer`, page loaders, launch-date moves and schedule shifts, owner recovery, fraud view, data exports, waitlist and suggestions, analytics consent, referral attach, Issues inbox and decisions, broadcast relay for pg_cron, staff-user clean-up, case deadlines, case-attachments bucket, Resend ledger, payout details. See §8, 0022 | Founder decisions 2026-12-08, API Parts 1–3 | Assembled from per-cluster section files (schema, functions, cron, then one grants block); closes OQ-GAP-82, OQ-SCOPE-23 and OQ-SCOPE-24 |
| `tests/database/*.sql` | `supabase/tests/database/*.sql` | pgTAP tests `00000`–`09`, plus Stage C `10`–`12`, Stage D `13`, Stage E `14`, Stage F `15` and Stage G `16` | 5b, 6 | `10_policies`, `11_stage_c` and `12_stage_c_privacy` added in Stage C; `13_auth_hook` in Stage D; `14_edge_harness` in Stage E; `15_api_support` in Stage F; `16_stage_g_support` in Stage G |
| `scripts/concurrency_first_n.sh` | `supabase/tests/load/concurrency_first_n.sh` | Load test for limited offers | 5b | Kept with the other tests |

---

## 3. Apply order and deployment rule

Apply in numeric order: `0001` → `0023`. `supabase db reset` does this locally.

⚠️ **Deployment rule:** apply **0001–0012 in one deploy**. Supabase gives `anon` and
`authenticated` default grants on new `public` tables, and RLS doesn't get switched on until 0012.
Never expose a database that's only partly migrated.

Dashboard prerequisites, in this order:

1. Enable `pg_cron` and `pg_net` in the dashboard (Database → Extensions). Note that `0001` already
   runs `create extension if not exists pg_cron` and `pg_net`, so on a hosted project enable them
   **before the first deploy**, not just before the cron migration.
2. Create the Vault secrets: `qr_master_key`, `partner_details_key`, `verification_pepper`,
   `view_salt`, `edge_base_url` and `cron_shared_secret`. `private.call_edge` raises
   "Vault secrets edge_base_url / cron_shared_secret are missing" if the last two are absent.
3. Apply `0015_cron.sql` (scheduled jobs), then the seed (`0019_seed_reference.sql`).
4. Enable the custom access-token hook in Auth → Hooks (defined in `0011`).

Other ordering rules:

- Apply `0013` then `0014`. Re-run the 0013 grants block if you add any new `svc_` function.
  `0017` ends with its own grants loop over every `svc_*` function, which covers the functions
  in 0013–0017.
- `0016` defines `undo_action` (removed from `0013` by the import audit); `0017` replaces
  `private.loyalty_active` (C22) and `public.set_offer_paused` (C21) from `0013`/`0014`. Later
  files win, so keep the order.
- `0015`'s `job_account_deletion_finalise` calls `private.is_last_owner` from `0016`. Its body is
  PL/pgSQL, so the name resolves at run time; apply the whole set before the jobs first run.
- `0020` re-creates `redeem_offer` and `add_stamps` from `0013` and replaces the redemption
  idempotency index from `0006`, so it must run after both. It re-runs the service-role grants for
  every function it creates or re-creates. `svc_health` reports the Vault secrets from step 2 above
  by name, so a fresh environment shows `false` for any secret not yet created.
- `0022` re-creates functions from `0009`–`0021` (listed with their latest base in §8, 0022) and
  runs in four phases: every schema section, then every function section, then the two cron
  schedules, then one grants block that states the ACL of every function, table and view it
  creates or re-creates. Re-run that grants block if you re-create any of those objects by hand.
  It schedules `stuco_billing_schedule_shift` and `stuco_staff_user_cleanup` through `cron-dispatch`,
  so the Vault secrets in step 2 must exist before the jobs first run. Its three new feature flags
  (`partner_budget_expiry`, `guarantee_automation`, `location_billing_auto`) are seeded **off**.
- Staging runs the same jobs. Point staging's `edge_base_url` at the staging project so staging
  never touches live Stripe.

---

## 4. Corrections log (C4–C22)

C1–C3 were made in the Technical Architecture document before the database design started.

| # | Problem | Fix | Where it's built in now |
| ----- | ----- | ----- | ----- |
| C4 | Map bounding-box queries need a geometry index | `gist ((location::geometry))` on `branches` | `0004` branches |
| C5 | Search didn't ignore accents ("cafe" didn't match "café") | `private.f_unaccent()` wrapper, rebuilt `search_tsv`, trigram indexes on unaccented text | `0001` function, `0004` and `0005` indexes |
| C6 | Architecture needs `rate_limits`, `used_qr_tokens`, `scan_sessions`, `fp_reservations` | Added | `0006` and `0008` |
| C7 | RLS policies run **as the calling user**, so they can't call helpers in `private` if the caller has no schema usage, and generated columns can't call `f_unaccent` | `anon` and `authenticated` get `USAGE` on the private schema, but no table access and only the functions granted to them. PostgREST still doesn't expose `private` | `0001` |
| C8 | A 3-character member code (`K7P`) gives only about 32k combinations, which isn't enough for 495k students | Member code is **5 characters** (about 33M). The backup code becomes `K7P4Q-42X`. Check this with the UI/UX lead | `0001` generator, `0003` profiles |
| C9 | `offer_daily_counters` had an FK that rejected the all-zero placeholder UUID | Table without that FK (rows are cleaned up after 3 days anyway) | `0005` |
| C10 | The generic version bump would raise `version` on **every redemption**, because `redeemed_count` changes | `tg_bump_version` takes a list of columns to ignore. `version` only goes up when content changes. Workflow and billing changes go to `audit_log` instead | `0001` trigger, `0004` and `0005` trigger lists |
| C11 | `verifications.code_hash` sat in a public table that the student can read. A 6-digit code has only 1M combinations, so a student could read their own hash and crack it offline in seconds, which defeats the 5-attempt limit | Code hash, expiry and attempts move to `private.verification_codes`. The public row keeps only the status | `0003` |
| C12 | `universities.notes` and `partners.notes` are internal CRM notes, but RLS works on rows, not columns. Anyone allowed to read the row would see the notes | Both columns dropped. A new admin-only `public.internal_notes` table holds notes on any entity (ADM-40) | `0002` |
| C13 | Clients need some settings (swipe radius, cooldowns) but must not see others (partner budgets) | `settings.client_visible` flag, read through `public.get_client_settings()` | `0002` |
| C14 | When an admin pauses an offer (or the strike rule does), the business could simply resume it | `offers.paused_by` (`business` / `stuco` / `system`). A business can only resume its own pauses. The column is protected and ignored by the version bump | `0005`, re-asserted (if not exists) with the trigger re-creation in `0014` |
| C15 | Students can't read `punch_card_templates` (RLS limits them to business members), so wallet cards had no title or reward text. Redemption history also lost offer titles once an offer ended | `get_my_wallet()` and `get_my_history()` return the joined data | `0014` |
| C16 | `undo_action` and "give the offer back" both reverse redemptions | Shared `private.reverse_redemption()` | Function in `0014`; `undo_action` calls it from the `0016` version |
| C17 | `undo_action` selected into a list of variables that included a `record`. PL/pgSQL only accepts a record as the **sole** target, so the function failed at runtime | `undo_action` rewritten with plain variables; also uses `private.reverse_redemption` (the C16 refactor) | `0016` |
| C18 | Undo spotted overflow cards by ordering on `created_at`. All stamps in one transaction share the same `now()`, so the order was unpredictable. Undoing an action that a later stamp had built on could also break the "one active card" rule | Overflow cards are identified as "has no stamps from other actions". Undo is refused if newer stamps exist (`undo_after_newer_stamps`) | `0016` |
| C19 | `punch_cards.user_id` used `ON DELETE CASCADE`. When a student deleted their account, the business lost their stamp history and its stats went down | Changed to `SET NULL`, the same as redemptions. Stats survive and the card no longer identifies anyone | `0016` |
| C20 | Nothing removed business owners' and managers' personal data 30 days after a business closed (BP-23). Restoring a backup could also bring deleted accounts back | `job_business_user_cleanup` and a **deletion ledger** that is re-applied after any restore | `0016` |
| C21 | `set_offer_paused` let a business on the Free plan resume paused offers beyond its 1-offer limit, for example after a downgrade | Resuming now checks the plan limit | `0017` |
| C22 | `loyalty_active()` treated every Founding Partner as having punch cards, so the Loyalty switch (D31) did nothing for them | Punch cards now need `loyalty_enabled` on both Founding Partner and Pro. Founding Partner checkout switches it on | `0017` |

Also built into `0003` with the Part 1 reissue: quiet hours, `inactive_warned_at` and the D06
sign-up ledger.

---

## 5. Edits applied during import

The design documents listed edits "still needed in earlier files". All of them **have been
applied** in this folder, plus two fixes found by the import audit:

| File (repo name) | Edit | Status |
| ----- | ----- | ----- |
| `0005b_fixups.sql` | Whole file deleted; everything in it is in 0001–0005 | Applied (not imported) |
| `0010_growth_events.sql` | The separate `attach_audit` note is no longer needed (0001 defines it) | Applied (not imported) |
| `0011_helpers.sql` | Opening "C11–C13" section deleted (`private.verification_codes`, the `drop column` lines, `internal_notes`, `settings.client_visible`). Everything from "Role helpers" onwards is kept | Applied |
| `0014_rpc_discovery_workflow.sql` | `alter table public.offers add column paused_by …` changed to `add column if not exists`. The trigger re-creation below it stays | Applied |
| `0015_cron.sql` | `alter table public.profiles add column inactive_warned_at` changed to `add column if not exists` | Applied |
| `tests/database/00000_setup.sql` | First placeholder `make_world` deleted; the full version is used, with `loyalty_enabled = true` on Business 1 (needed because of C22) | Applied |
| `0013_rpc_core.sql` `undo_action` | **Removed** from 0013. The original declared `v_card record` and used it in a multiple-item `INTO` list, which PL/pgSQL rejects when the function is created, so `supabase db reset` would have stopped at 0013. `0016_fixes_privacy.sql` replaces it in full (C17 + C18) with the same signature; the 0013 grants loop matches by name, so nothing else changes | Applied (import audit) |
| `0008_partners_billing.sql` | `partners.notes` column removed. The C12 `drop column` for it lived in the retired 0011 section, and 0008 was never reissued, so partner members could otherwise read admin notes on their own row. Internal notes use `public.internal_notes` (`entity = 'partner'`) | Applied (import audit) |

`09_service.test.sql` still sets `loyalty_enabled = true` on the test business itself; that line
is now redundant but harmless.

---

## 5a. Stage C (2026-12-07): edits applied in place (pre-deploy exception)

The migrations are normally immutable (see [`supabase/CLAUDE.md`](../CLAUDE.md#migration-conventions)).
Stage C patched `0001`–`0019` **in place** because no migration had yet been applied to any
environment, so there was no deployed history to protect. The exception covered Stage C only and
is not a standing licence. **From the first deploy onwards migrations are immutable:** every later
change is a new numbered migration.

Sources: decisions D01–D62 + D38a ([product-decisions.md](../../docs/decisions/product-decisions.md)),
PRQ v11, and the import-audit closures OQ-IMP-01 … 07
([open-questions.md](../../docs/decisions/open-questions.md#closed)).
Checks run: `sqlcheck.py` (pglast parse of every migration and test, including PL/pgSQL bodies)
reports 0 errors, and no `for all` policy remains. Stage C did not run `supabase db reset`,
`supabase test db`, `supabase db lint` or type generation; Stage D ran all four (§5b).

### Schema (tables, columns, enums, constraints)

| File | Change | Ref |
| ----- | ----- | ----- |
| `0001` | Enum `public.earning_status` gains `expired_converted` | D39, INF-48 |
| `0002` | `public.settings`: CHECK `location_hours_cap` keeps `retention.location_hours` between 1 and 24 | OQ-IMP-03, D50 |
| `0002` | `public.cities`: `student_population` documented as the HESA figure, locked before Founding Partner sales; new `student_population_source`, `student_population_locked_at`, `published_launch_history` (jsonb array, default `[]`, checked to be an array); D28 comment on `launch_at` | D28, D29 |
| `0002` | `public.cities` lock enforced: CHECK `population_lock_needs_figure` (a lock needs `student_population` and `student_population_source`) and trigger `lock_student_population` (`private.tg_lock_student_population`), which raises `population_locked` if the figure, its citation or `student_population_locked_at` changes once locked, for every role. A correction needs a reviewed migration that disables the trigger | D29 |
| `0003` | `public.profiles`: `analytics_opt_in` (default false), `analytics_opt_in_at`, `referral_recorded_at` | D59, STU-83, D38a |
| `0003` | `public.consent_records`: `document` CHECK allows `analytics` and `waitlist` | D57, D59, OQ-LEG-09 |
| `0004` | `public.businesses`: `marketing_opt_out` (default false), `marketing_opt_out_at` | BP-103 |
| `0006` | `public.punch_cards`: `reward_grace_until` (frozen `reward_ready` cards redeemable until then) | D31, BA-13 |
| `0008` | `public.partners`: `age_18_confirmed` (not null, CHECK true), `priority_noncash_reward` (default false) | D36, D39, PTR-14 |
| `0008` | `public.referrals`: "permanent (INF-34)" comment replaced by D38a wording; `decoupled_at`; partial index on `signed_up_at` where `user_id` is not null (for the decoupling job) | D38a, INF-47 |
| `0008` | `public.partner_earnings`: `converted_at` | D39, INF-48 |
| `0008` | `public.subscriptions`: `year1_start_at`, `year1_end_at`, `published_launch_at_purchase` (`discount_pct` kept) | D28, D30 |
| `0009` | **New table `public.privacy_complaints`** (s. 164A register): 30-day `ack_due_at` default, status `received` → `acknowledged` → `investigating` → `resolved` → `closed`, body 1–10,000 characters, `email` as `extensions.citext`. Indexes on open acknowledgements, status, user and closed date. RLS enabled in this file | D58, INF-46, ADM-73 |
| `0009` | **New table `public.appeals`**: business (`case`, `strike`, `auto_pause`) and partner (`earning`, `partner_suspension`) appeals. CHECKs `within_window` (submitted ≤ decision + 14 days, a backstop for the setting) and `appellant_subject_match`; body 1–10,000 characters. Indexes on appellant, subject and open reply deadline. RLS enabled in this file | D38, D47, BP-104, PTR-15, ADM-74 |
| `0003` | `public.consent_records.user_id` is nullable: null only for guest (email-only) waitlist launch-alert opt-ins | F29, PECR |
| `0010` | `events.location` is `extensions.geography(Point, 4326)`; both new tables added to the `attach_updated_at` list | OQ-IMP-07 |
| `0010` | `public.consent_records.waitlist_id` (FK to `public.waitlist`, cascade) with CHECKs `consent_subject` (user or waitlist entry) and `consent_waitlist_link` (`document = 'waitlist'` exactly when `waitlist_id` is set), so every launch-alert opt-in or withdrawal, signed in or not, has a consent record | F29, Flow 27, PECR, Art. 6(1)(a) |
| `0001`, `0009`, `0010` | `private.attach_audit(tbl, p_redact text[] default '{}')`; `private.tg_audit` replaces the values of the named columns with `'[redacted]'`. `privacy_complaints` is audited with `user_id`, `email`, `subject`, `body`, `outcome` redacted; `appeals` with `body`, `outcome`, `written_reply` redacted. `audit_log` is readable by `finance` and outlives the 24-month complaint retention, so it holds ids, status and timestamps only | D50, D58, ADM-73, ADM-74 |
| `0011` | `profiles` protected columns gain `referral_recorded_at` and `analytics_opt_in_at`; new trigger `stamp_analytics_opt_in` sets `analytics_opt_in_at` (now on opt-in, null on withdrawal) | D38a, D59, STU-83 |
| `0011` | `private.waitlist_alert_opted_in(uuid) returns boolean` (new, server-side only): latest `waitlist` consent for the entry is a grant. Any launch-alert sender must filter on it | F29, Flow 27 |
| `tests/database/00000_setup.sql` | Partner fixtures set `age_18_confirmed = true` | D36 |

### RLS and grants (`0012`)

| Change | Ref |
| ----- | ----- |
| All **27 `for all` policies split** into `<old_name>_select` / `_insert` / `_update` / `_delete` with the original roles and expressions (select: USING; insert: WITH CHECK; update: both; delete: USING). `brand_deals_admin` and `affiliate_offers_admin` keep `finance` on read only. The file now has 199 policies (was 109) | OQ-IMP-01 |
| Default privileges: future `public` tables are revoked from `anon` **and `authenticated`**. Any later migration that creates a public table must grant client privileges in that file | OQ-IMP-02 |
| `consent_own_insert`: a `waitlist_id` must be the student's own waitlist entry | F29 |
| `waitlist_own_insert`: a signed-in entry must have `email is null` (reached through `user_id` and the login email), so a student cannot attach a launch-alert consent to someone else's address or take its `(email, city)` slot. Guest entries (email only) still come from the Edge Function; linking a guest entry to a later account is service-side | F29, PECR, Art. 6(1)(a) |
| `privacy_complaints_admin_select/_insert/_update/_delete`: `private.is_admin('{super_admin,support}')` (aal2). No client policy: students cannot read their own complaints | D58, ADM-73 |
| `appeals_read`: business owners, managers with the "reply to issues" switch, and partner members see their own appeals. `appeals_admin_select/_insert/_update/_delete`: `super_admin`, `moderator`, `support`, `sales` (not `finance`). No client insert: appeals arrive through an Edge Function or RPC | D38, D47, ADM-74 |

### Private function EXECUTE (`0001`, `0017`)

| Change | Ref |
| ----- | ----- |
| The per-schema default `revoke execute on functions from public` in `0001` cannot remove the global PUBLIC default, so private functions were executable by `anon` and `authenticated`. `0017` §12 now revokes EXECUTE from `public`, `anon` and `authenticated` on every private `SECURITY DEFINER` function without an explicit client grant (the `0011` RLS helpers keep theirs). Any later migration that adds a private `SECURITY DEFINER` function must revoke it in that file; `01_structure.test.sql` fails otherwise | C7 |

### Functions (`0013`, `0016`, `0017`)

| File | Function | Change | Ref |
| ----- | ----- | ----- | ----- |
| `0013` | `private.accrue_partner_earning` | `first_redemption` accrues only while the referral is still linked and within `partner.decouple_max_months` (12) of sign-up | D38a, INF-47 |
| `0013` | `public.redeem_reward` | Also redeems `frozen` cards whose `status_before_freeze = 'reward_ready'` and `reward_grace_until >= now()`, even with Loyalty off, but never at a business that is not approved or is deleted (`business_inactive`). Completes the card and clears the grace fields | D31, BA-13 |
| `0013` | `private.scan_options` | New `grace_rewards` key: the student's frozen cards still inside the window at that branch (so staff have a card to redeem while Loyalty is off) | BA-13 |
| `0016` | `private.is_last_owner(uuid) returns boolean` (new, `language sql`) | True when the user is the only active owner of a live business | OQ-GAP-02 |
| `0016` | `private.assert_not_last_owner(uuid) returns void` (new) | Raises `last_owner` (P0001, hint "Transfer ownership or close the business first") | OQ-GAP-02 |
| `0016` | `public.svc_prepare_account_deletion` | Calls `assert_not_last_owner` first | OQ-GAP-02 |
| `0016` | `public.svc_export_user_data` | Adds `privacy_complaints`: the requester's own complaints (contact email, subject, body, status, dates, outcome; handling admin omitted) | D58, INF-46, INF-20 |
| `0017` | `private.freeze_cards` / `private.unfreeze_cards` | Freeze sets `reward_grace_until = now() + loyalty.reward_honour_days` (30) on cards that were `reward_ready`; unfreeze clears it | D31, BA-13 |
| `0017` | `private.expire_business_cards(uuid) returns int` (new) | Expires `active`, `reward_ready` and `frozen` cards and clears the grace fields | D31 |
| `0017` | `public.svc_close_business(p_actor uuid, p_business uuid) returns jsonb` (new, service only) | Owner, or admin with `super_admin`/`support`. Idempotent (`replayed: true`). Ends scheduled/live/sold-out/paused offers, events and punch card templates; revokes staff devices (with a `revoked` broadcast); expires cards; sets `subscriptions.discount_pct` and `businesses.founding_partner_discount_pct` to 0; sets `deleted_at`; audits `business.close`. Returns `device_auth_user_ids` and live `stripe_subscription_ids` for the Edge Function to delete and cancel | D30, D31, OQ-GAP-03 |
| `0017` | `public.svc_profile_bootstrap` | Attaches a referral only while `referral_recorded_at` is null and sets it when the referral is inserted: a second code can never be added | D38a |
| `0017` | `public.svc_request_account_deletion` | Calls `assert_not_last_owner` first | OQ-GAP-02 |
| `0017` | `public.svc_partner_apply` | New final parameter `p_age_18_confirmed boolean default false`; fails `age_confirmation_required` (detail `min_age`) unless true; inserts `age_18_confirmed`. New signature: `(uuid, text, public.partner_type, uuid, uuid, text, text, jsonb, text, text, boolean)` | D36, PTR-14 |

### Jobs and schedules (`0015`)

| Job | Schedule (UTC) | Change | Ref |
| ----- | ----- | ----- | ----- |
| `job_purge_ephemeral` | `*/5 * * * *` (unchanged) | Location hours read as `least(setting, 24)`; installation hash purge reads `device.install_hash_retention_days` (31) instead of a fixed 31 days | OQ-IMP-03, OQ-IMP-04, D06 |
| `stuco_partner_referral_decouple` → `private.job_partner_referral_decouple()` (new) | `15 4 * * *` | Clears `profiles.partner_id`, then `referrals.user_id` (sets `decoupled_at`) once both 5p milestones have settled with no fraud flag, or 12 months after sign-up. Returns `referrals_decoupled`, `profiles_cleared` | D38a, INF-47 |
| `stuco_partner_budget_expiry` → `private.job_partner_budget_expiry()` (new) | `30 4 * * *` (same minute as `frozen_cards_expiry`) | Budget-held earnings 12 months past `hold_until` become `expired_converted` (`converted_at`); their partners get `priority_noncash_reward`. Returns `earnings_converted`, `partners_flagged` | D39, INF-48 |
| `stuco_privacy_complaint_alerts` → `private.job_privacy_complaint_alerts()` (new) | `0 8 * * *` | Unacknowledged complaints at day 21 (`privacy_complaints.alert_day`): one `audit_log` row `privacy_complaint.ack_alert` per complaint (also the dedupe) and Broadcast `admin:queue` / `privacy_complaint_ack_due` with only `complaint_id` and `ack_due_at`. Does **not** use `private.enqueue` (no admin notification type exists) | D58, ADM-73, INF-46 |
| `job_retention` | unchanged | Deletes `closed` privacy complaints 24 months after closure (`retention.privacy_complaints_months`); returns `privacy_complaints_deleted`. Inbox (12 months) and audit log (24 months) deletes already existed. Invoices, payouts, earnings and consent records are still never auto-deleted (6-year records, D50) | D50 |
| `job_account_deletion_finalise` | unchanged | Skips users for whom `private.is_last_owner` is true (plpgsql, so the 0016 helper resolves at run time); returns `queued`, `skipped_last_owner` | OQ-GAP-02 |

### Seed (`0019`)

- **Settings added** (14, see §7): `device.install_hash_retention_days`, `fp.launch_delay_refund_days`,
  `loyalty.reward_honour_days`, `partner.min_age`, `partner.decouple_max_months`,
  `partner.budget_queue_max_months`, `appeals.window_days`, `appeals.reply_working_days`,
  `retention.privacy_complaints_months`, `legal.notice_days`, `cookies.reprompt_months`,
  `privacy_complaints.ack_days`, `privacy_complaints.alert_day`, `acting_owner.reminder_days`.
  Client-visible: `loyalty.reward_honour_days`, `appeals.window_days`, `cookies.reprompt_months`.
- `retention.inbox_months` now has decision reference `D50` (was J4, proposed). Section header
  reads "D01–D62 + D38a".
- **Notification types added:** `appeal.received`, `appeal.decided` (transactional, inbox + email);
  `privacy_complaint.acknowledged`, `privacy_complaint.outcome` (essential, email);
  `legal.terms_change` (essential, inbox + email, D56).
- **Syntax fix found by pglast** (commit `e758db4`, before the Stage C patches): the `limited`
  Quick Create template label `What's the offer?` had an unescaped apostrophe that ended the
  string literal early, so `0019` could not have applied. It now reads `What''s`.

### Tests (new)

- `10_policies.test.sql` (16 tests): no public policy has `cmd = 'ALL'`, RLS on both new tables,
  no default grants to `anon`/`authenticated`, and who can read complaints and appeals.
- `11_stage_c.test.sql` (39 tests): geofence SC-2-2a/b/c, reward honour window, second 5p after
  12 months, `referral_recorded_at`, the decouple and budget-expiry jobs, the 18+ gate, `last_owner`,
  `svc_close_business`.
- `12_stage_c_privacy.test.sql` (15 tests): privacy complaint audit rows hold no text or email,
  guest waitlist consent and withdrawal, consent CHECKs, `referral_recorded_at` / `analytics_opt_in_at`
  protected and stamped, complaints in the SAR export.

### Import-audit closures

OQ-IMP-01 (policies split), 02 (default privileges), 03 (24 h cap), 04 (purge every 5 minutes;
the SQL was right), 05 (SQL geofence rule kept, tests corrected), 06 (PostHog by `analytics_id`;
no SQL change), 07 (`extensions.geography`) are closed. OQ-GAP-02 (`last_owner`) and OQ-GAP-03
(`svc_close_business`) are closed by the functions above.

---

## 5b. Stage D (2026-12-07): local execution and pre-deploy fixes

Stage D ran the migrations and tests on a real database for the first time: a local Supabase stack
(CLI 3.5.0, `public.ecr.aws/supabase/postgres:17.12.0.006`), configured by `supabase/config.jsonc`
(CLI 3.5 writes JSONC rather than `config.toml`). Nothing has been deployed, so the fixes below were
made in place under the same pre-deploy exception as §5a. **From the first deploy onwards
migrations are immutable.**

### Local configuration (`supabase/config.jsonc`)

| Setting | Value | Why |
| ----- | ----- | ----- |
| `db.seed.sql_paths` | `["./seed/local_vault.sql"]` | Dummy Vault secrets on every `db reset` (local and preview only) |
| `auth.enable_anonymous_sign_ins` | `true` | Staff devices sign in anonymously |
| `auth.hook.custom_access_token` | `pg-functions://postgres/private/custom_access_token_hook` | Adds the `stuco` claim (routing and UX only; RLS never trusts it) |

Extensions in the local image: PostGIS 3.3.7, pg_trgm 1.6, pgcrypto 1.3, citext 1.6, unaccent 1.1,
pg_net 0.20.4 (functions in `net`), pg_cron 1.6.4 (in `pg_catalog`). `0015` schedules 25 jobs.
Each job's command was run once inside a rolled-back transaction on the reset database with no
errors. That shows the jobs execute, not that they behave correctly on real data.

### Fixes

| File | Problem found by running it | Fix |
| ----- | ----- | ----- |
| `0011` | `custom_access_token_hook` built roles with `v_roles \|\| 'student'`. PL/pgSQL resolves `text[] \|\| unknown` as array concatenation and fails with `malformed array literal: "student"`, so **every token issue for a student, business user or staff device would have failed** (found by `db lint`; confirmed in psql) | `array_append(v_roles, …)` for all three roles. New test file `13_auth_hook.test.sql` |
| `0011` | The hook lived in `public`, while [backend-supabase.md](../../docs/architecture/backend-supabase.md) specifies `private` | Moved to `private.custom_access_token_hook`, still `security definer` with `search_path = ''`; `supabase_auth_admin` gets `usage` on `private` and `execute` on the hook only. Execute revoked from `public`, `anon` and `authenticated` |
| `0012` | `revoke all on all tables in schema public from anon` also covers views, so it silently undid `0011`'s grant on the seven `v_public_*` views: guests got `permission denied for view v_public_offers` | `0012` re-grants `select` on the seven `v_public_*` views to `anon` right after the revoke |
| `0013` | `private.offer_valid_at` was declared `immutable` but uses `to_char` and text-to-`time` casts, which are only `stable` (found by `db lint`) | Declared `stable`. Not used in any index or generated column, so nothing else changes |
| `tests/00000_setup.sql` | Fixture `owner2` had no `business_users` row, so `team_members_user_id_fkey` failed in `make_world()` and every file from `02` onwards ran 0 tests | Inserts the `business_users` row |
| `tests/07_jobs_retention.test.sql` | The test set `starts_at = now() − 1 min` and later `ends_at = now() − 1 min`. In one transaction `now()` is fixed, so the two were equal and the `ends_after_start` CHECK rejected the update | Offer starts 2 minutes ago. The assertion is unchanged |

### Lint findings accepted (warnings, no errors)

`supabase db lint` (plpgsql_check) reports **no errors** in `public`, `private` or `tests`. The
remaining warnings are:

- **"target type is different type than source type"** (11): implicit casts such as text to enum in
  assignments. Harmless.
- **`map_branches`, `business_stats` "STABLE but expression is VOLATILE"**: the only volatile call
  is `private.fail()`, which raises. Harmless. Stage E adds the same warning for
  `svc_idempotency_get` (`0020`), for the same reason.
- **Unused or shadowed `i`** in `apply_stamps` and `correct_stamps`, and **never-read `v_cnt`** in
  `redeem_offer`: cosmetic only. Tidy them in a later migration if one touches these functions.
- **`extensions` schema**: 6 errors and about 35 warnings, all inside PostGIS's own functions
  (`st_findextent`, `populate_geometry_columns`, `postgis_full_version`, …). Not our code and can't
  be fixed here; gate CI with
  `supabase db lint --schema public,private,tests --fail-on error`.

### Type generation

`packages/api` now has a minimal `package.json` (`@stuco/api`) and a strict `tsconfig.json`.
`pnpm --filter @stuco/api gen:types` writes `packages/api/supabase/types.ts`, and
`pnpm --filter @stuco/api typecheck` (`tsc --noEmit`, TypeScript 7.0.2) passes.

---

## 6. Who calls what

### Core RPCs (`0013`)

| Rule | Detail |
| ----- | ----- |
| **Only Edge Functions can call them** | Every function here is `SECURITY DEFINER`, lives in `public` (so PostgREST can reach it), and has `EXECUTE` **revoked from `anon` and `authenticated`**. Only `service_role` can execute it. The `svc_` prefix marks service-only helpers. The plain names (`redeem_offer` and so on) have the same restriction |
| **The Edge Function passes the user** | `auth.uid()` is empty when the service role calls, so the Edge Function passes `p_user` or `p_actor`. It gets these from the verified JWT, never from the request body |
| **Errors** | `private.fail('code')` raises `SQLSTATE P0001` with the code as the message. Edge Functions map the codes to the F04 button states and the F11 staff messages (§7) |
| **All or nothing** | Any error undoes every counter change in the same transaction. **Never wrap the counter updates in an `EXCEPTION` block**, because that would keep the increments while hiding the error |
| **Idempotency** | `redeem_offer` and `reveal_code` take an idempotency key. Stamps and rewards use the client-generated `action_id`. A retry returns the original result |
| **Concurrency** | An advisory lock per student and business serialises one student's requests (frequency, cooldown, first visit, retries) without blocking other students. Quantities use conditional `UPDATE`s, always in the order **offers → offer_branches → daily counters** |

### Rule R1: which methods a business's offer accepts

The business picks A, B or C, and staff scans are the fallback when GPS fails (architecture §17):

| Offer `check_method` | Swipe (A) | Offer QR or ID scan (B) | Till code reveal (C) |
| ----- | ----- | ----- | ----- |
| `swipe` | ✅ if `allow_swipe` | ✅ fallback | ❌ |
| `offer_scan` | ❌ | ✅ | ❌ |
| `till_code` | ❌ | ❌ | ✅ |
| `online_link` / `online_code` | ❌ | ❌ | Online click or code only |

⚠️ **Please confirm R1.** If businesses on method B should also allow swipe, change one line in `redeem_offer`.

### Discovery, workflow and moderation RPCs (`0014`)

| Function | anon | authenticated | service only | Permission check inside |
| ----- | ----- | ----- | ----- | ----- |
| `compute_feed`, `search_offers`, `nearby_branches`, `map_branches`, `record_offer_view` | ✅ | ✅ |  | Public data only, filtered by viewer |
| `you_are_here`, `get_offer_state`, `get_my_wallet`, `get_my_history`, `case_student_reply` |  | ✅ |  | Own data |
| `business_stats`, `submit_offer`, `owner_review_offer`, `submit_live_edit`, `set_offer_paused`, `case_business_reply` |  | ✅ |  | Owner or manager scope |
| `admin_moderate`, `admin_edit_content`, `admin_restore_version`, `admin_case_message`, `admin_resolve_case`, `admin_apply_launch_schedule` |  | ✅ |  | `is_admin()` with the right role, MFA (aal2) |
| `create_report` |  |  | ✅ | Called by `report-create` (rate limited, photo upload) |

Client-callable functions are `SECURITY DEFINER` and read `auth.uid()` themselves. **None of them
returns till codes, affiliate URLs or pending changes.**

### Service RPCs (`0017`)

| Prefix | Callable by | Notes |
| ----- | ----- | ----- |
| `svc_*` | `service_role` only (Edge Functions) | The Edge Function passes the user ID from the verified login token. **Admin-only service calls (claim invites) rely on the Edge Function checking MFA (aal2)** |
| `admin_*`, `set_loyalty`, `submit_punch_card_template`, `touch_activity` | `authenticated` | Check `auth.uid()` and `is_admin()` themselves |

The grants loop at the end of `0017` revokes `EXECUTE` from `public`, `anon` and `authenticated`
on every `public.svc_*` function and on the listed authenticated functions, grants it to
`service_role`, and grants the authenticated list back to `authenticated`. Re-run it after adding
any function with these prefixes.

Stage E (`0020`) adds `svc_idempotency_get`, `svc_idempotency_put` (the shared idempotency step of
every state-changing Edge Function) and `svc_health` (the `health` Edge Function), all
`service_role` only, with their own grant block.

### Server-only tables

Tables with read policies only (redemptions, stamps, cases, earnings…) are written by the RPCs
and the Edge Functions. Those run as the function owner or `service_role`, which bypass RLS.
Never add client write policies to them.

---

## 7. Error-code catalogue and settings keys

### Error code catalogue (Edge Functions map these)

| Code | Student app (F04) | Staff app (F11) |
| ----- | ----- | ----- |
| `not_found`, `not_live` | Offer unavailable | "Offer not available" |
| `not_started` | "Starts at 12:00" | "Not started yet" |
| `ended` | Hidden or "Ended" | "This offer has ended" |
| `sold_out` / `sold_out_branch` | "All gone" / "All gone at this branch" | "All gone at this branch" |
| `daily_limit` / `daily_limit_branch` | "All gone today" | "Today's limit has been reached" |
| `tier_locked` | 🔒 "Verify to unlock" | "This offer is for verified students only" |
| `age_restricted` | Hidden | "18+ only" |
| `outside_valid_times` | "Available Mon–Thu from 14:00" | "Valid Mon–Thu 14:00–17:00" |
| `already_used` | "Used ✓" | "Already used on [date]" / "Already used their first-visit offer" |
| `cooldown` | "Available again in 4 min" | "Available again in 3 min" |
| `too_far` / `location_unconfirmed` | "You need to be at [branch]" / "Ask staff to scan your ID" | — |
| `swipe_disabled`, `method_not_allowed` | Shows the correct method instead | — |
| `device_not_linked`, `not_allowed` | — | "This device has been removed. Ask your manager." |
| `session_expired`, `session_exhausted` | — | "Scan again" |
| `loyalty_off` | Card frozen | "Punch cards are switched off" |
| `stamp_cooldown`, `too_many_stamps` | — | "Next stamp available in…" / "Max 3 per scan" |
| `no_reward`, `reward_already_redeemed`, `undo_window_passed`, `cannot_undo_reveal` | — | Plain explanation |
| `code_expired`, `too_many_attempts`, `email_in_use` | Verification screen messages | — |
| `account_inactive` | Support link | "Account not active" |

### Additional error codes (`0014`)

| Code | Shown as |
| ----- | ----- |
| `plan_limit` | "The Free plan allows 1 live offer. Pause or end another offer, or become a Founding Partner." |
| `image_required`, `branch_required`, `branch_quantity_required` | Field-level messages on the offer form |
| `not_editable`, `not_live`, `not_paused`, `paused_by_stuco` | "STUCO paused this offer. Check your Issues inbox." |
| `version_conflict` | "Edited by someone else a moment ago. Reload to see the latest version." |
| `field_not_editable`, `ends_in_past`, `below_redeemed` | Form validation |
| `nothing_to_approve`, `invalid_action`, `reason_required`, `note_required` | Admin UI |
| `case_closed`, `already_resolved`, `give_back_not_allowed`, `use_resolve` | Case UI |
| `invalid_bounds`, `invalid_range`, `location_required` | Silent fallbacks in the app |

### Stage C error codes (`0002`, `0013`, `0016`, `0017`)

| Code | Raised by | Shown as |
| ----- | ----- | ----- |
| `last_owner` | `private.assert_not_last_owner` (0016), from `svc_prepare_account_deletion` and `svc_request_account_deletion`. Hint: "Transfer ownership or close the business first" | Account deletion screen: transfer ownership or close the business first |
| `age_confirmation_required` | `svc_partner_apply` (0017) when `p_age_18_confirmed` is not true. Detail: `{min_age}` from `partner.min_age` | Partner application: "You must be 18 or over" |
| `population_locked` | Trigger `lock_student_population` on `public.cities` (0002) when a locked HESA figure, its citation or the lock itself is changed. Hint: "The student population is locked for Founding Partner sales (D29)" | Admin city settings: "Locked for Founding Partner sales" |
| `business_inactive` (already raised in `0014`; not catalogued before) | Now also `redeem_reward` (0013) for a grace-period reward at a closed or unapproved business | Staff app: "This business is no longer active" |

Also raised: `undo_after_newer_stamps` (`0016`, C18). Stage E (`0020`): `idempotency_key_required` is
now also raised by `svc_idempotency_get` / `svc_idempotency_put` for a key outside 16–128 characters
(Part 1 §1.3), and `add_stamps` raises `idempotency_conflict` (Part 1 §2.1, HTTP 409) when the action
id already belongs to another student or card. `location_stale` (API spec §2.5, G8) is raised by
the `redeem-swipe` Edge Function, not in SQL; `0021` only seeds `redeem.location_max_age_s`. Stage F
(`0021`): `svc_start_uni_verification` now raises `staff_domain` and `verification_pending` (both
already catalogued, Part 1 §4.5); the new codes are listed in §8, 0021.

### Settings keys (seeded in `0019_seed_reference.sql` unless stated)

Core RPCs (`0013`):

`redeem.accuracy_max_m` (50) · `redeem.allowance_cap_m` (20) · `redeem.unconfirmed_cap_m` (200) · `devices.verified_max` (2) · `devices.member_max` (5) · `partner.rate_minor` (10) · `partner.bonus_100_minor` (500) · `partner.bonus_500_minor` (2000) · `partner.hold_days` (14) · `verify.max_attempts` (5) · `verify.validity_months` (12) · `scan.session_minutes` (2) · `scan.max_actions` (10)

Discovery and workflow (`0014`):

`plan.free_live_offers` (1) · `feed.here_accuracy_max_m` (100) · `map.cluster_threshold` (2000) · `cases.business_reply_hours` (48) · `strikes.window_days` (30) · `strikes.pause_threshold` (3) · `strikes.review_window_days` (90) · `strikes.review_threshold` (2)

Cron (`0015`): `retention.inbox_months` (12, D50; was J4) · `retention.privacy_complaints_months` (24, D50) · `device.install_hash_retention_days` (31, D06) · `partner.decouple_max_months` (12, D38a) · `partner.budget_queue_max_months` (12, D39) · `privacy_complaints.alert_day` (21, D58). `retention.location_hours` is capped at 24 by a CHECK on `public.settings` and by `least(…, 24)` in the purge job (OQ-IMP-03).

Stage C functions (`0013`, `0016`, `0017`): `loyalty.reward_honour_days` (30, D31, client-visible) · `partner.decouple_max_months` (12, D38a) · `partner.min_age` (18, D36).

Stage C, seeded for Edge Functions and apps (not yet read by SQL): `fp.launch_delay_refund_days` (60, D28) · `legal.notice_days` (30, D56) · `cookies.reprompt_months` (12, D57, client-visible) · `acting_owner.reminder_days` (60, D62).

Stage F (`0021`), now read by SQL: `appeals.window_days` (14, D38/D47, client-visible; `svc_submit_appeal`) · `appeals.reply_working_days` (10, D47; `svc_submit_appeal`) · `privacy_complaints.ack_days` (30, D58; `svc_submit_privacy_complaint`). Seeded in `0021`: `redeem.location_max_age_s` (60, G8; read by `redeem-swipe`, not by SQL).

The seed sets `client_visible = true` on the settings the apps need (C13).

---

## 8. Developer notes and ⚠️ things to verify, per migration

### 0001–0005 (base)

- Tell the UI/UX lead the backup code format is `K7P4Q-42X` (C8).
- ⚠️ Check that `private.f_unaccent` is accepted in generated columns and index expressions on
  your Postgres version (it works on 15+ when declared immutable; test with `supabase db reset`).
- ⚠️ Check the migration role is `postgres`, so the default privileges in 0001 apply.
- C7 grants `anon` and `authenticated` `USAGE` on the `private` schema only (no table access, no
  default `EXECUTE`). `private` must still stay out of PostgREST's exposed schemas.

### 0006–0010

- Vault secrets `qr_master_key` and `partner_details_key` are used by the encrypt/decrypt helpers
  in 0011/0013.
- Regenerate types after applying.

### 0011–0012 (helpers and RLS)

| Topic | Note |
| ----- | ----- |
| **Business stats** | Owners and managers don't read `punch_cards`, `follows` or `event_interests` directly. Aggregates (followers, card completions, interest counts) come from stats RPCs in 0014, which apply the "hide groups under 10" rule (F23) |
| **First name on scans and cases** | Staff and businesses never read `profiles`. The `scan` Edge Function and the case RPC return only first name, tier and university |
| **`select=*` on the base tables** | Fine, because RLS works on rows and no table relies on column grants |
| **Performance** | Helpers are `STABLE`, and policies wrap `auth.uid()` in `(select …)`. Policies that pass a row column into a helper (e.g. `can_manage_branch(branch_id)`) run per row, so list endpoints for redemptions and stamps should go through paginated RPCs, not raw table reads |

Stage C (OQ-IMP-01/02): there are no `for all` policies; each former catch-all is four policies
named `<old_name>_select/_insert/_update/_delete`, and `10_policies.test.sql` fails if a `cmd = 'ALL'`
policy appears. Future `public` tables get no default grants for `anon` or `authenticated`, so a
migration creating one must grant what clients need in the same file.

Checklist: remove any app code that reads `verifications.code_hash` (now in
`private.verification_codes`, C11); the admin UI for internal notes uses `internal_notes` (C12);
`business-signup` sets `team_members.accepted_at = now()` for the founding owner, otherwise the
owner has no access.

⚠️ To verify on your Supabase project:

1. The access-token hook (`private.custom_access_token_hook`) works as `SECURITY DEFINER` when owned by `postgres`, and is enabled in Auth → Hooks with URI `pg-functions://postgres/private/custom_access_token_hook`. Verified locally (Stage D): an anonymous sign-in through GoTrue returns a token carrying the `stuco` claim.
2. `postgres` can bypass RLS as the owner of the tables (needed by the `SECURITY DEFINER` helpers and RPCs). This is the Supabase default, but confirm it.
3. The `alter default privileges for role postgres …` line matches the role your migrations run as.
4. The security linter's "security definer view" warnings on `v_public_*` are expected. Record them as accepted in an ADR.

### 0013 (core RPCs; design name 0013a)

| Topic | Note |
| ----- | ----- |
| **Load test (§13)** | Fire 300 `redeem_offer` calls in 60 s on one offer with `total_quantity = 50`. Pass means exactly 50 redemptions, `redeemed_count = 50`, status `sold_out`, and no deadlocks. `supabase/tests/load/concurrency_first_n.sh` does this locally; use k6 for a remote run |
| **Never catch around counters** | The only `EXCEPTION` blocks are in `broadcast` and `svc_consume_qr_token`, and neither touches counters |
| **First-visit across offers** | Two different first-visit offers at the same business are serialised by the advisory lock, and the partial unique index `redemptions_first_visit_uq` is the final safeguard |
| **Undo deletes empty overflow cards** | The deletion is recorded in `audit_log` first, and only removes stamps from the action being undone. (`undo_action` was removed from this file in the import audit; `0016` defines it.) |
| **Reward honour window (D31, BA-13)** | `redeem_reward` accepts a frozen card inside `reward_grace_until` even with Loyalty off, never at a closed business. `scan_options` lists those cards under `grace_rewards`. No job is needed when the window lapses: the card stays frozen and `frozen_cards_expiry` handles it |
| **Stamp expiry** | `stamps.expires_at` is set here. The cron job in `0015` reverses expired stamps and recalculates cards |
| **D06 (2 new accounts per phone in 30 days)** | Enforced through `private.installation_signups`; the SQL is `svc_profile_bootstrap` in `0017`, called by `profile-bootstrap` |

⚠️ To verify before relying on it:

1. **`realtime.send` signature and commit timing.** If it delivers before commit, move the three broadcasts into the Edge Functions after the RPC returns.
2. **Vault access:** `vault.decrypted_secrets` is readable by the function owner (`postgres`), and the secrets `qr_master_key` and `verification_pepper` exist.
3. **`pgp_sym_encrypt_bytea` / `pgp_sym_decrypt_bytea`** are available from `extensions` (pgcrypto).
4. **Rule R1** (which methods each offer accepts). Please confirm with the UI/UX lead.
5. **Daily counters across time zones:** the whole-offer daily counter uses the redeeming branch's local date. That's fine for the UK, but check it before multi-time-zone markets (P3).

### 0014 (discovery and workflow; design name 0013b)

| Topic | Note |
| ----- | ----- |
| **Feed performance** | Candidates come from branches within the radius (GIST index), not a scan of every offer. In Bath this is a few hundred rows. If `compute_feed` reaches the top of `pg_stat_statements` at 15+ cities, cache candidates per city (architecture §14.1) |
| **Search paging** | Offset paging is fine for 30-result pages at city scale. Switch to keyset paging only if deep paging matters |
| **Views are estimates** | `record_offer_view` can be inflated by a guest sending random session IDs. Never use views for billing or brand reporting. If they matter, route them through an Edge Function with IP rate limiting |
| **Admin edits on live offers** | Apply immediately and are recorded as `content_versions` with `source = admin`. The Edge Function should call `revalidate-web` afterwards (§7.12) |
| **Moderation of pending live edits** | "Request changes" and "Reject" on a live offer with `pending_changes` only decline the edit. The live version keeps running. Use **Pause** or **Archive** to take live content down |
| **`content.status_changed` dedupe** | Keys include a timestamp so repeated moderation of the same item still notifies. Notify the business once per action, not per field |

Checklist: the student app reads the wallet and history through `get_my_wallet()` and
`get_my_history()`, not the base tables (C15); the Business app shows the `paused_by_stuco` error
with a link to the Issues inbox; create the Vault secret `view_salt`.

⚠️ To verify:

1. **Word-similarity operator `<%`** uses the GIN trigram index on the `f_unaccent(lower(...))` expression on your Postgres version. Check with `EXPLAIN` after seeding.
2. **`jsonb_populate_record` into tables with generated columns** (`offers.search_tsv`, `is_online`): only the listed keys are read, so it should be fine. Confirm in tests.
3. **Geography values in admin edits:** `branches.location` accepts `'SRID=4326;POINT(lng lat)'` through `jsonb_populate_record`. The admin UI must send that format.
4. **F23 suppression scope:** the "under 10 hidden" rule applies to people-counts (unique students, first-time, repeat, followers, saves, active cards), not to redemption totals. Confirm that's the intended reading.

### 0015 (cron; design name 0014_cron)

Decisions made in this migration (to confirm):

| # | Decision | Why |
| ----- | ----- | ----- |
| J1 | When verification expires, the tier changes to **Alumni** automatically. The graduation prompt still offers "Re-verify" | No one is left in an in-between tier. Student-only offers lock straight away. Wallet and history are kept |
| J2 | The **partner budget counts paid invoices and approved affiliate commission only**, not brand deals that are signed but unpaid. Brand deals count once their Stripe invoice is paid | Avoids paying partners out of money that hasn't arrived. Also stops brand deals being counted twice |
| J3 | `cities.guarantee_applied_at` now means **"guarantee checked"** (whether it was met or missed). Free months are recorded per business in `subscriptions.guarantee_extended_at` | Stops the daily job checking the same city again |
| J4 | In-app inbox messages are kept for **12 months** (setting `retention.inbox_months`). **Confirmed by D50 in Stage C** | Keeps the inbox tidy |
| J5 | **Invoices, payouts and partner earnings are never deleted** by the retention job | D50 (Stage C) documents a 6-year retention period with no automatic deletion job; a manual review is tracked as OQ-GAP-17. ⚠️ Check with an accountant |
| J6 | Anything involving Stripe, Supabase Auth admin or Storage files runs in the **`cron-dispatch` Edge Function**, triggered by pg_net. SQL doesn't do those tasks | They need secret keys or admin APIs that SQL shouldn't hold |

| Topic | Note |
| ----- | ----- |
| **Order** | Enable `pg_cron` and `pg_net` in the dashboard → create the Vault secrets → apply 0015 → run the seed (0019) |
| **Heartbeats** | `private.job_heartbeats` shows the last run and status for every job. Alert if a job hasn't run for twice its interval (architecture §12.3). `offers_go_live` is the critical one |
| **Failed jobs** | Only the failing job is rolled back. Other jobs and the next run carry on. The error is in the heartbeat `details` and in the Postgres logs |
| **Edge Function jobs** | `cron-dispatch` must handle `billing_phase_sync`, `guarantee_extend`, `retention_storage` and `account_delete_finalise`. Each must reject requests without the right `x-cron-secret` |
| **Winter time** | Schedules are in UTC, so local-time jobs run an hour earlier in UK winter. That's fine for P1 |
| **Staging** | The same jobs run on staging. Point staging's `edge_base_url` at the staging project so staging never touches live Stripe |

⚠️ Things to verify:

1. **pg_net:** the function is `net.http_post` with named parameters (`url`, `body`, `headers`, `timeout_milliseconds`) on your Supabase version.
2. **`cron.schedule`** accepts named jobs and `cron.unschedule(name)` works. Supabase's pg_cron supports this, but confirm the version.
3. **`refresh materialized view concurrently`** works inside the job function. If it errors, run it in its own cron command without `run_job`.
4. **Domains and coordinates:** `bath.ac.uk`, `bathspa.ac.uk` and the four campus points are marked as needing checks (in `0019`).
5. **Record keeping (J5):** check with an accountant how long invoices and partner payout records must be kept.
6. **Stage C jobs:** `partner_referral_decouple` and `partner_budget_expiry` run at 04:15 and 04:30 UTC; the day-21 complaint alert uses an audit row plus Broadcast, not `private.enqueue`, until an admin notification type exists (§10).

### 0016 (fixes and privacy)

- C17–C20 (see §4). The deletion ledger must be re-applied after any backup restore: add that step
  to the backup and restore runbook.
- Stage C: `private.is_last_owner` / `private.assert_not_last_owner` block deleting the only
  owner of a live business (`last_owner`). `is_last_owner` is also called by the 0015 deletion
  job, which skips such users instead of raising.
- Retention periods, the account-deletion steps (D05), the restore runbook addition and
  anonymisation rules (D50) are summarised in
  [`docs/architecture/database.md`](../../docs/architecture/database.md). Have a lawyer and an
  accountant review the retention table.

### 0017 (service RPCs)

- Provides the SQL behind the Edge Functions that previously had none: profile-bootstrap (incl.
  D06), verify-uni-start, account-delete (request / cancel), business-signup and add branch,
  invite-send / invite-accept, join a brand, owner handover, device-link-create / claim / revoke,
  media-sign permission check, stripe-checkout (Founding Partner place reservation), stripe-webhook
  (subscription and invoice sync, downgrade, Loyalty freeze), Loyalty toggle (D31), partner-apply,
  payout details, mark payout paid, payout export, affiliate-click, affiliate-import, notify (claim
  queue, preferences and limits check, log), punch card template submission, and creating admins.
- C21 and C22 (see §4). Founding Partner checkout must switch `loyalty_enabled` on.
- Stage C: `svc_close_business` (account closure, D30/D31), the 18+ gate in `svc_partner_apply`
  (D36), one referral per student in `svc_profile_bootstrap` (D38a), reward grace in
  `freeze_cards` (D31). The `account-close` Edge Function must delete the returned device auth
  users and cancel the returned Stripe subscriptions.
- Not covered: admin-branch-move / merge (ADM-70), see §10.

### 0018 (analytics ids)

- Staff devices use `'staff_' || staff_devices.id` (device, not a person).
- Apps read their own `analytics_id` through existing RLS (own row). Edge Functions look it up
  with the service role. Never send auth IDs to PostHog.

### 0019 (seed)

- Reference data for all environments. Production-specific values are marked ⚠️ in the file
  (Bath domains, campus coordinates); check them before launch.

### 0020 (Edge harness; Stage E)

- **Idempotency store** (API Part 1 §1.6). `private.idempotency_keys` gains `request_hash` (SHA-256
  hex of the normalised request body, CHECK `^[0-9a-f]{64}$` or null).
  `svc_idempotency_get(key, endpoint, user)` returns null when the key is absent or older than 48 h,
  otherwise `{ user_matches, status_code, response, request_hash, created_at }`. When the stored
  `user_id` is not the caller, `user_matches` is false and `status_code`, `response` and
  `request_hash` are null: a key stored by another user never returns that user's response.
  `svc_idempotency_put(key, endpoint, user, request_hash, status_code, response)` returns true when
  stored and false when a live row already exists (first writer wins); an expired row the purge job
  has not reached yet is removed first. Both raise `idempotency_key_required` for a key outside
  16–128 characters (Part 1 §1.3).
- **Edge layer contract.** Look the key up before calling the RPC. `user_matches = false`, or a
  `request_hash` different from this request's, is **409 `idempotency_conflict`**; a match replays
  `response` with `meta.replayed = true`. After the RPC, `put` the final response (successes and
  final business errors, per the client rule in §1.6). The user id stored is the **caller** (student,
  business user or staff device auth user), never a user named in the request body. Unauthenticated
  endpoints store `user_id = null`, so their keys are shared between all guests; rely on the body
  hash there.
- **`svc_health()`** returns `{ db: true, server_time, vault: { qr_master_key, partner_details_key,
  verification_pepper, view_salt, edge_base_url, cron_shared_secret }, maintenance: { active, apps,
  message } }`. Vault entries are presence booleans read from `vault.secrets` names; no value is ever
  returned. `maintenance.active` is true when any `app_config` row has `maintenance_mode`; `message`
  is the first configured `maintenance_message` (by app name) for the 503 `maintenance` response
  (Part 1 §1.12, Appendix A2). The `health` Edge Function decides what an unauthenticated
  `?time=1` caller sees; the full check needs `x-cron-secret`.
- **Security fix: per-student idempotent replay.** `redeem_offer` (0013) replayed by
  `idempotency_key` alone and `redemptions_idem_uq` (0006) was global, so a second student sending
  the first student's key received the first student's redemption payload (`first_name`,
  `one_time_code`). `0020` re-creates `redeem_offer` identically except that the replay lookup also
  requires `user_id = p_user`, drops `redemptions_idem_uq`, and adds `redemptions_user_idem_uq` on
  `(user_id, idempotency_key) where idempotency_key is not null`. Two students with the same key now
  get two separate redemptions; the same student retrying still gets `replayed = true`.
  `reveal_code` and `svc_scan_redeem` call `redeem_offer` by name and inherit the fix.
- **Same flaw in `add_stamps`.** It replayed when *any* stamp carried the action id, returning the
  requested student's cards before the device and branch checks. `0020` re-creates it identically
  except that a replay needs a stamp with that action id on **this student's** card for **this
  template**; an action id already used for another student or card raises `idempotency_conflict`
  rather than being reused, because `undo_action` (0016) reverses every stamp sharing an action id.
  To make that refusal hold when two requests for different students or templates arrive at once,
  `add_stamps` also takes a transaction advisory lock on the action id, always after the card lock
  (one fixed order, so no deadlock). The second request waits, then sees the first one's stamps.
  `svc_scan_stamp` inherits the fix.
- Not changed: `undo_action`, `redeem_reward`, `correct_stamps` and the `0017` service RPCs. Their
  replay checks either take no student id (undo is authorised by device or branch) or are already
  scoped to the business, card or caller. See §10 for the remaining undo note.
- The `0013` grant block and the `0017` §12 private sweep do not cover functions created later, so
  `0020` revokes `execute` from `public`, `anon` and `authenticated` and grants `service_role` for
  every function it creates or re-creates. It creates no `private` function and no table.

### 0021 (API support; Stage F)

Source of truth: API Part 3 §14, the Stage F decisions A–G and the security corrections adopted
with them. Every object cites its requirement in a SQL comment. `0021` has its own grant block (§21):
service functions are `service_role` only; the five client RPCs are executable by `authenticated`
(and `service_role`, which the grant loop gives every function), never `anon`; every private function
it creates or re-creates is revoked from `public`, `anon` and `authenticated`.

**Tables, columns and constraints**

- `offers.client_ref` (16–128 characters) + unique `(business_id, client_ref)`: Quick Create idempotency.
- `branches.billing_pending`: set by billing-sync when Stripe fails (Part 3 §10.4).
- `businesses.submitted_at`: set by business-submit (Part 2 §9.4).
- `profiles.status_before_deletion`: restored when a deletion is cancelled.
- `invoices.amount_refunded_minor`, `invoices.refunded_at`; `invoices.kind` adds `location_change`
  (FP Year 1 mid-term extra-location charge, decision C); CHECK refund ≤ amount paid.
- `partner_earnings.decided_at`, `partners.suspended_at`: decision times for appeals (trigger-stamped).
- Partial unique index `appeals_one_open_per_subject_uq` (one open appeal per subject).
- `private.message_queue.claimed_at`; `private.stripe_events.claimed_at`, `attempts`.
- CHECK `privacy_complaints_subject_len` (3–200 characters trimmed, OQ-GAP-46).
- UNIQUE `partner_users.analytics_id` (OQ-GAP-47).
- `private.analytics_deletions (analytics_id pk, subject_kind, requested_at, posthog_deleted_at,
  attempts, last_error_code)`: the PostHog deletion ledger (decision E). It holds only the
  pseudonymous analytics id, never the auth user id. `private.deletion_ledger` (0016) keeps its
  own meaning (peppered hash, re-applied after a restore), which is why this is a new table.
  No grants. No new `public` table is created, so no new RLS policy is needed.

**Triggers**

- `protect_columns` re-created (lists only grow): profiles + `marketing_opt_in`, `marketing_opt_in_at`,
  `analytics_id`, `status_before_deletion` (the flag changes only through `set_marketing_consent`, which
  writes the `consent_records` row that `svc_check_message` reads, so the two never drift: PECR;
  Part 1 §4.3's allowed fields lose `marketing_opt_in`); businesses + `marketing_opt_out_at`, `submitted_at`; branches +
  `billing_pending`; offers + `client_ref`. New on `business_users` (`user_id`, `analytics_id`, `created_at`).
- `stamp_marketing_opt_in` (profiles) and `stamp_marketing_opt_out` (businesses): server stamps,
  like `stamp_analytics_opt_in` (0011).
- `server_analytics_id` (business_users, before insert): a client insert always gets a random id.
- `stamp_earning_decision` (partner_earnings), `stamp_partner_suspension` (partners).
- `auth_email_sync` (after update of `email` on `auth.users`, `private.tg_sync_login_email`,
  SECURITY DEFINER): keeps `profiles.login_email` in step; a clash is logged without the address
  and skipped, so it never breaks the Auth update.
- `private.tg_lock_student_population` re-created: `cities.guarantee_target` is locked with the
  population (including null → value) once `student_population_locked_at` is set (decision D);
  `guarantee_deadline` stays editable (D28).

**Reference data**: setting `redeem.location_max_age_s = 60`; flags `kill_swipe_redemption`,
`kill_code_reveal`, `kill_affiliate` (`enabled = false`; `true` means killed → 403
`feature_disabled`); notification type `admin.privacy_complaint_ack_due`.

**New functions**

| Function | Caller | Purpose |
| ----- | ----- | ----- |
| `svc_assert_scanner(scanner, staff_device, branch)` | service | Scanner check run before any token is parsed or consumed (`device_not_linked`, `not_allowed`, `not_at_branch`) |
| `svc_scan_session_replay(session, scanner)` | service | scan Idempotency-Key replay: rebuilds the StudentBadge and options from the stored session without opening a new one or using an action; `not_allowed` for another scanner, `session_expired` once expired or purged, `device_not_linked`, `account_inactive` |
| `svc_device_secret_status(device)` | service | One row: secret, user id, device status (incl. revoked), profile status. Every revocation deletes the secret (Part 1 §4.7), so a revoked device has `secret` null and `scan` answers `qr_invalid`, never `device_revoked`; `account_inactive` only after a valid MAC (OQ-GAP-22) |
| `svc_record_location_sample(user, branch, lat, lng, accuracy, mocked, outcome)` | service | The only writer of `private.location_samples`; separate statement so refusals persist. Every argument validated (null outcome or branch refused) |
| `svc_attach_location_sample(sample, user, redemption?, outcome?)` | service | After `redeem_offer` / `reveal_code`: links the sample to the redemption (`redemption_id`, D50) or records redeem_offer's own refusal code |
| `quick_create_offer(...)` | authenticated | Part 2 §9.11; `client_ref` required; membership checked before the replay; `valid_slots` days `mon`–`sun` and times 00:00–23:59; `branch_quantities` positive whole numbers for in-scope branches; `ends_before_start`; 30/h per user |
| `svc_business_submit(actor, business)` | service | business-submit in one transaction; idempotent. A held draft that fails its checks stays a draft and is returned in `offers_skipped [{offer_id, reason}]` instead of blocking the business |
| `get_go_live_checklist(business)` | authenticated | G7 wizard resume; members only |
| `svc_branch_billing_quote(branch)`, `svc_set_branch_billing(branch, pending, extra_locations, outcome?)` | service | billing-sync quote (FP Year 1 pro rata) and result; `outcome` `paid` / `failed` / `unknown` (only `failed` allows a second charge; `unknown` leaves the claim open) |
| `set_marketing_consent(granted)` | authenticated | Sets state; one `consent_records` row per change |
| `set_business_marketing_opt_out(business, opt_out)` | authenticated | Owner only; server-stamped |
| `svc_set_loyalty_state(business, enabled, actor?, request?)` + `private.set_loyalty_state(business, enabled, actor?, request?)` | service | Loyalty freeze/restore (D31, BA-13). `request` is a hash of the toggle's Idempotency-Key, stored on the audit row so only a retry of the same request is a replay. The owner's toggle is audited with `actor_type = 'business_user'` and the owner's id; a webhook call (no actor) as `system` |
| `svc_submit_appeal(...)`, `svc_decide_appeal(...)` | service | Appendix A §A9 |
| `admin_revoke_strike(strike, reason)` | authenticated + `is_admin` | Part 3 §11; recomputes the standing |
| `private.recompute_quality_standing(business)` | — | Part 3 §11.3: mirrors `apply_strike_rules` over non-revoked strikes and non-overturned automatic pauses; only ever lowers the standing. Called by `private.revoke_strike` and by `svc_decide_appeal` after an overturned business appeal |
| `svc_submit_privacy_complaint(user?, subject, body, email)` | service | Appendix A §A10; `ack_due_at` from `privacy_complaints.ack_days` |
| `svc_claim_stripe_event(id, type)` | service | Returns `claimed` (new, failed, or a claim older than 5 minutes), `done` (processed: answer 200) or `busy` (claimed under 5 minutes ago: answer 409 so Stripe retries). Replaces `svc_record_stripe_event` for the webhook |
| `svc_set_fp_schedule(business, schedule)` | service | Records the renewal schedule created after checkout (`conflict` for a different id, `replayed` for the same one) |
| `svc_sync_fp_schedule(business, schedule, stripe_status)` | service | `subscription_schedule.updated` / `.released` / `.completed` / `.canceled` (Part 3 §10.2, decision C): `not_started` / `active` record the id on a live FP row that has none; `released`, `completed`, `canceled` clear it. A schedule matching no row is a no-op, never an error |
| `svc_record_refund(invoice, amount, at)` | service | charge.refunded. A charge with no recorded invoice (the `refund_required` paths, or a Year 1 payment-mode Checkout without an invoice) returns `{recorded: false, reason: 'no_invoice'}` instead of an error Stripe would retry |
| `svc_pending_analytics_deletions(limit)`, `svc_confirm_analytics_deletion(id, ok, error_code)` | service | PostHog deletion ledger |
| `svc_reclaim_stale_messages(minutes)` | service | Stale `processing` rows back to the queue |
| `svc_email_suppressed(email)`, `svc_add_email_suppression(email, reason)` | service | `private.email_suppressions` reader and writer |
| `private.add_local_days`, `private.add_working_days` | — | Date maths in Europe/London (DST-safe) |
| `private.scrub_code`, `private.business_user_deletable`, `private.revoke_strike`, `private.submit_offer_for`, `private.quick_create_payload`, `private.job_billing_reconcile` | — | Helpers and the nightly reconciliation job (`stuco_billing_reconcile`, 02:40 UTC) |

Lock order for every redemption path: `(student, ':idem:', key)` first, then `(student, business)`.

**Re-created functions (forward-only)**

- Same signature: `svc_reserve_fp_place` (Part 3 §10.1 steps 1 and 3: `not_found` for a missing or
  closed business, `business_inactive` when suspended or rejected, `city_not_open` without a
  published `launch_at` or a locked HESA population (D29); also returns `expires_at`,
  `year1_start_at`, `year1_end_at` for CheckoutRes), `redeem_offer` (key reused for another offer → `idempotency_conflict`; a
  `(student, key)` lock), `reveal_code` (takes the key lock before the business lock, so a swipe and
  a reveal with one key cannot deadlock), `undo_action` and `redeem_reward` (authorisation before the replay),
  `svc_register_device` (+ `key_version`, `member_code`), `svc_finish_stripe_event` (scrubbed
  code), `svc_sync_subscription` (matches the schedule or the FP Year 1 row), `svc_close_business`
  (+ `stripe_schedule_ids`), `svc_mark_guarantee_extended` (also `year1_end_at` in Year 1),
  `svc_prepare_account_deletion` (re-checks state → `deletion_not_due`; returns `analytics_id(s)`),
  `svc_request_account_deletion` (stores the previous status), `svc_cancel_account_deletion`
  (`not_found`, restores the previous status, sends `account.deletion` stage `cancelled`),
  `svc_start_uni_verification` (queues `verify.code` in SQL, no longer returns the code; matches Part 1
  §4.5 and closes OQ-GAP-31: `staff_domain`, `verification_pending` for a pending code under 60 s old,
  result `{result, verification_id, university {id, name}, expires_at, needs_personal_email}`),
  `svc_claim_messages` (`claimed_at`), `svc_partner_apply` (generates a code), `private.downgrade_to_free`
  (zeroes discounts, D30), `private.city_partner_budget_left` (subtracts refunds),
  `private.job_business_user_cleanup` (cap 200), `private.job_privacy_complaint_alerts` (also
  queues the admin email), `private.job_account_deletion_finalise` (also dispatches
  `account_delete_finalise` with empty `user_ids` while a PostHog deletion is unconfirmed, so a failed
  PostHog call is retried daily; decision E), `private.revoke_strike` (recomputes the standing).
- Return type changed (created in `0021`, so no drop needed): `svc_claim_stripe_event` → `text`.
- Drop + create (signature changed): `svc_apply_founding_partner(reservation, session,
  amount_subtotal_minor, schedule?)` (session and server price checked; Year 1 from
  `cities.launch_at`; discount 30; returns `applied` / `refund_required`, with reason
  `already_founding_partner` for a second paid session, `fp_sold_out` for an expired reservation
  paid after the places ran out, `business_inactive` when the business was closed, suspended or
  rejected while the reservation was open (reservation not consumed, no schedule), or
  `city_not_open` when the launch date was withdrawn — stripe-webhook refunds instead of erroring), `svc_guarantee_targets(city)` (+ `stripe_schedule_id`,
  `year1_end_at`; Good Standing per Part 3 §10.7), `svc_finish_message(..., p_blank_payload)`
  (scrubbed code; `verify.code` payload blanked once final).

**New error codes** (catalogued in `packages/core/src/constants/errors.ts`): `ends_before_start`,
`appeal_exists`, `deletion_not_due`, `checkout_session_mismatch`, `checkout_amount_mismatch`.
`appeal_window_closed` gained copy.

**Stage F integration amendments (2026-12-08, §20A and in place).** `0021` had not been merged or
deployed, so the "Database changes still needed" list from the Stage F Edge Function integration
(fn_integ) was folded into it rather than added as `0022`. Numbers are the fn_integ item numbers.

- Tables and columns (§1): FK `private.device_link_tokens.used_by_device` → `ON DELETE SET NULL` (#2:
  revoking a device linked under an hour ago no longer fails); `team_members.role_title` (1–60
  characters, #5); `private.branch_billing_charges` (one charge claim per branch, #9);
  `private.storage_deletions` (bucket-qualified Storage objects still to delete, keyed by the
  peppered subject hash, #20 and #21). Both new tables are private with every privilege revoked.
- Reference data (§3): setting `business.city_match_radius_km = 25` (#5); notification type
  `business.closed` (essential, inbox and email, #10).
- In place: `reveal_code` re-show checks `account_inactive`, `tier_locked`, `not_live`,
  `not_at_branch` and the branch-only geofence (`too_far` / `location_unconfirmed`, amber allowed as
  in `redeem_offer`) and returns the stored `branch_name` (#3). `svc_branch_billing_quote` is now
  volatile, quotes ONE location for this branch, claims the charge under the branch row lock and a
  per-business advisory lock, does not count other branches' open claims, sets `billing_pending`
  while the claim is open, and answers `action: 'none'` with `reason` `already_paid`,
  `charge_in_progress` or `business_closed`; `svc_set_branch_billing` settles the claim (`paid` /
  `failed`) and adds exactly one paid extra location per settled FP Year 1 charge, the passed count
  being a floor (#9). `private.set_loyalty_state` returns the latest toggle's `cards_affected` with
  `replayed: true` on a replay (#13). `svc_close_business` queues `business.closed` for every owner and
  manager and broadcasts `business_closed` on `biz:{id}` (#10). `svc_apply_founding_partner`'s replay
  branch returns `applied: false, reason: 'business_closed'` for a closed business, and
  `svc_set_fp_schedule` refuses one with `not_found` (#12). `svc_guarantee_targets` returns rows only
  after the Guarantee Date, once the check has run and its latest `guarantee.checked` audit says
  missed, and only for subscriptions created by the Guarantee Date (#21). `svc_prepare_account_deletion`
  records Storage objects in `private.storage_deletions` before clearing them and returns every
  pending object of the person again (`storage_paths`, plus `storage_objects [{id, bucket, path}]`)
  (#20). `svc_finish_message` and `svc_reclaim_stale_messages` blank `team.invite` payloads once final,
  like `verify.code` (#1). `svc_partner_apply` raises `validation_failed` with `fields.city_id` /
  `fields.university_id` for unknown ids (#19).
- Re-created from earlier migrations (§20A): `svc_create_invite` (payload carries `token`, #1),
  `svc_accept_invite` (replay returns `kind`, #4), `svc_create_device_link` (`plan_limit_devices`,
  `not_found`, #7), `svc_add_branch` (locks the business first, `not_found` for missing or closed,
  server city, #14), `create_report` (`not_found` for an unknown business, #19),
  `private.custom_access_token_hook` (volatile; a login by any method except `token_refresh` cancels a
  pending deletion inside the grace period through `svc_cancel_account_deletion`, never blocking the
  token, Appendix A §A4, #16). Drop + create (signature changed): `svc_business_signup(..., p_branch,
  p_website default null, p_business_phone default null, p_role_title default null)` (business
  website and phone stored, validated; `role_title` on the owner's membership; city and time zone
  from the branch location; returns `city_id` too, #5).
- New: `private.city_for_point(lat, lng)`, `private.branch_with_server_city(branch)`;
  `svc_sign_out_all(user) → {sessions_revoked, refresh_tokens_revoked}` (#17);
  `svc_flag_dispute(charge, business, amount_minor, reason) → {flagged, replayed}` and
  `svc_set_business_vat(stripe_customer, vat_number) → {matched, changed, business_id?}` (#11);
  `svc_job_heartbeat(job, status, details)` (writes `dispatch:<job>`, numeric and boolean details only),
  `svc_queue_retention_storage(limit) → int`, `svc_pending_storage_deletions(limit)`,
  `svc_confirm_storage_deletion(id, ok, error_code) → boolean` (#21). All service_role only.
- Stage F review amendments (2026-12-08, in place):
  - `private.job_purge_ephemeral` is re-created (§20C) with the 0015 body, except that a
    refunded, unconsumed Founding Partner reservation is kept for 30 days after `refunded_at`
    instead of being purged a day after it expires. The stored refund decision then still
    answers a late Stripe redelivery of `checkout.session.completed` (money-04 follow-up).
  - `svc_set_branch_billing` gained `p_outcome text default null` (`paid` / `failed` / `unknown`;
    correctness-1, security-billing-01/02). `failed`, the only outcome that lets a later quote
    charge the branch again, is recorded only when passed explicitly; with no outcome,
    `p_pending = false` or a count means `paid` and anything else `unknown`, which leaves the
    claim open (`charge_in_progress`, branch kept `billing_pending` for the admin queue).
    `failed` and `unknown` require `p_pending = true` and no count (`validation_failed`).
    billing-sync passes `paid` for every record after a successful charge (including the
    fallback after a failed first record), `failed` only for definite refusals (no Stripe call,
    a failure before `invoices.pay`, a declined card, a Pro quantity change) and `unknown` for
    an unclear payment result.
  - `svc_set_loyalty_state` / `private.set_loyalty_state` gained `p_request text default null`
    (16–64 lower-case hex, else `validation_failed`; correctness-2): billing-loyalty-toggle
    passes a hash of its Idempotency-Key, stored as `after.request` on the
    `billing.loyalty_toggled` audit row. A call for the current state is a replay
    (`replayed: true`, original `cards_affected`) only when the latest toggle has the same
    `request` and actor; otherwise it answers `cards_affected: 0, replayed: false`.
  - `svc_pending_storage_deletions` lists fewest `attempts` first, then oldest, and leaves out
    rows whose `last_error_code` is `unsafe_path` (parked for operator review, still pending in
    the ledger), so objects that keep failing never crowd newer ones out of a batch
    (correctness-5). `storage_deletions_pending_idx` is now on `(attempts, requested_at, id)`.
  - `svc_open_scan_session` re-created from `0013` in §5 (same signature and grants, which
    `CREATE OR REPLACE` keeps; behaviour otherwise identical): the result also carries
    `expires_at`, the new `private.scan_sessions` row's own expiry (`now()` +
    `scan.session_minutes`). scan's first response now gives the database's expiry instead of one
    the Edge Function worked out from its own clock (CLAUDE.md rule 1), so it is exactly the
    value `svc_scan_session_replay` returns on a replay, and scan no longer refuses a replay on
    the Edge clock (SQL answers `session_expired`).
  - §20B (new; consistency-idem-inflight-duplicates, money-01): `private.idempotency_keys.status_code`
    and `response` are nullable (a pending claim), with CHECK `idempotency_keys_pending_shape` (both
    null or both set; a claim carries its body hash). `svc_idempotency_claim(key, endpoint, user, hash)`
    inserts the pending row or returns the live one (`{claimed: true}`, or `claimed: false` with
    `user_matches`, `pending`, `status_code`, `response`, `request_hash`; another user's row returns
    nothing of theirs); expired rows (48 h) and claims older than 5 minutes (a crashed worker) are
    removed first. `svc_idempotency_put` (re-created from `0020`, same signature and contract) completes
    the caller's own claim (same user and hash), else inserts as before; it refuses a null status or
    body. `svc_idempotency_release` deletes the caller's own pending claim, never a final row. All three
    are `service_role` only (§21). withIdempotency claims before the action, so an in-flight same-key
    duplicate never runs the action (most wrapped RPCs have no SQL-level key).
  - `branches.client_ref` (64 lower-case hex) + unique `(business_id, client_ref)`, protected by the
    branches `protect_columns` trigger (money-01). `svc_add_branch` gained `p_client_ref text default
    null` (drop + create): a branch of the business with the same client_ref is returned (`replayed:
    true`, its own `slug`) instead of inserting another; the result now carries `slug` and `replayed`.
    It also drops `google_place_id` from `p_branch` (security-branch-create-client-place-id), so a
    branch added through it is never `address_verified` and `duplicate_place` never names another
    business; branch-create refuses a taken place itself with no business id.
  - `private.fp_reservations.refunded_at`, `refund_reason` (CHECK: both or neither; one of the four
    refund reasons; never on a consumed reservation). `svc_apply_founding_partner` stores the
    refund_required decision in the same transaction and ends the reservation's hold
    (`expires_at = least(expires_at, now())`); a later call answers the same refund (`replayed: true`)
    and never applies (money-04). The First-N re-check for an expired reservation leaves out the
    business's own reservations, and applying ends the business's other open reservations (money-05).
  - `private.branch_billing_charges.outcome` allows `cancelled`; `svc_set_branch_billing` accepts
    `p_outcome = 'cancelled'` (requires `p_pending = false` and no count): the claim settles with no
    location counted and the branch is unflagged, even if it was deleted with its business.
    billing-sync records it when the business closed between the quote and the charge (money-07).
  - `svc_record_refund` comment only: Founding Partner Checkouts have an invoice (invoice creation is
    on), so a refund handled before invoice.paid stored it is recorded by invoice.paid (money-03).
- No new error codes. Deferred to `open-questions.md` §6: #6 (`svc_business_signup_check`), #8
  (WhatsApp claim channel), #18 (redemption replay RPC), ADM-69 (admin branch-create). Rejected ID
  photos (P2) are not queued by `svc_queue_retention_storage` (`verif_image_required` would need relaxing).

**Not in 0021 (deferred, see §10):** `get_brand_page`, `get_branch_page`, `get_offer_detail`,
`get_business_cases`, `get_device_today`, `set_template_paused`, `duplicate_offer`,
`get_billing_summary`, `mark_all_notifications_read`, `get_partner_summary`, the other admin RPCs
of Part 3 §11, `svc_revoke_student_device`, the delayed-launch refund RPCs, `legal_documents`,
`help_articles`, `private.branch_moves`, `private.resend_events`, notification types
`branch.status` / `billing.plan_ending` (their senders are Stage G / P1b), the `qr.*` settings lock
(OQ-GAP-23) and `p_privacy_version` (OQ-GAP-30).

### 0022 (Stage G support; Stage G)

Source of truth: founder decisions 2026-12-08 §4 (migration 0022) and §6 (Stage G backend), ADR-017/018/019
and API Parts 1–3. Closes OQ-GAP-82 (ADR-019 redemption-mode mapping), OQ-SCOPE-23 and OQ-SCOPE-24.
The file was assembled from seven per-cluster section files in a fixed phase order (schema `10`–`16`,
functions `30`–`36`, cron `63`/`65`, grants `90`–`96`); each section keeps its heading comment. Every
replaced function carries a `-- REPLACES <name> (latest: <file>:<line>). Changes: …` comment.

**Rules 0022 obeys (checked by the gates in `16_stage_g_support`, section `19_gates`):** every SECURITY
DEFINER function sets `search_path = ''`; no function created or replaced here calls `private.broadcast`
or `realtime.send`: client and service RPCs return a top-level `_broadcasts: [{topic, event, payload,
private}]` array that the Edge caller strips and sends after the RPC returns (not on a replay), and pg_cron
jobs use the relay (`private.relay_broadcasts`); no `alter type … add value`; no `for all` policy; RLS on
both new `public` tables; nothing in `private` granted to `anon` or `authenticated`; every `svc_*` is
`service_role` only; new foreign keys to `auth.users` are `on delete cascade` or `set null` (R25).

#### Redemption modes, training and Realtime (cluster redemption)

- Enum `public.redemption_mode` (`swipe`, `staff_scan`, `both`, `code`: methods A, B, A+B, C; new type, no
  `add value`). `offers.redemption_mode` (not null, default `both`) is the source of truth;
  `offers.check_method` keeps the code detail and now defaults to `swipe`; `allow_swipe` is marked
  deprecated (trigger-derived). `businesses.default_redemption_mode` (default `both`).
- Backfill (content, audit and version triggers off for the backfill only): code methods → `code`;
  `offer_scan` or `allow_swipe = false` → `staff_scan`; else `both`.
- CHECKs `offers_redemption_mode_consistent` (R8: `allow_swipe = mode in (swipe, both)`; code → code
  methods; staff_scan → `offer_scan`; swipe/both → `swipe`; parsed by the core test) and
  `businesses_default_redemption_mode_consistent`.
- `private.default_redemption_mode()` reads setting `redeem.default_redemption_mode` (`"both"`, D11,
  client-visible; CHECK `settings_default_redemption_mode_valid`; `redeem.default_check_method` stays,
  superseded). Triggers `sync_redemption_mode` (offers) and `sync_default_redemption_mode` (businesses),
  functions `private.tg_sync_redemption_mode` / `tg_sync_default_redemption_mode`, keep the three columns in
  step for new and pre-0022 writers and refuse contradictions with `validation_failed`. `allow_swipe`
  counts only when the statement itself changes it, so a legacy writer moving `check_method` from
  `offer_scan` or a code method back to `swipe` gets `both`.
- `public.v_public_offers` (from 0011:460) gains `redemption_mode` (last column; still no `till_code`).
- `private.training_sessions` (BA-18, BA-05): practice scan sessions with no student; FKs cascade; purged an
  hour after expiry; all privileges revoked.
- Re-created: `private.editable_columns` (0014:93; + `redemption_mode`, `default_redemption_mode`; R6),
  `private.offer_block_reason` (0013:221; BP-32 pre-check `sold_out`, `daily_limit`, `sold_out_branch`,
  `daily_limit_branch`, after cooldown), `private.reverse_redemption` (0014:143; broadcast removed),
  `public.redeem_offer` (0021:826; method rule on `redemption_mode`, `swipe_not_allowed` replaces the
  retired `swipe_disabled`; `_broadcasts` for stock and `redemption_confirmed`), `public.add_stamps`
  (0020:322), `public.redeem_reward` (0021:1235), `public.undo_action` (0021:1130; stamp replay under the
  card lock, redemption undo under the (student, business) lock, `card.removed_by_undo` audit so a second
  undo of a card-creating action replays), `public.correct_stamps` (0013:850; 6-argument version dropped,
  7-argument version adds `p_action_id` idempotency, authorisation first, reason 3–300, `invalid_delta`,
  `not_at_branch`, `not_live`, `loyalty_off`, `account_inactive`, `tier_locked`),
  `private.quick_create_payload` and `public.quick_create_offer` (0021:1297/1312; `p_options.redemption_mode`,
  legacy options still accepted, else the business default).
- New service RPCs: `svc_undo` (derives the caller's staff device), `svc_correct_stamps` (student from the
  caller's own scan session or member code, authorisation before lookup, staff devices refused),
  `svc_revoke_student_device` (own device only, secret deleted, returns `{device_id, revoked_at, replayed}`
  plus `_broadcasts` `device:{id} revoked`), `svc_open_training_session`, `svc_training_session_replay`,
  `svc_training_action` (writes only `private.training_sessions`; never counted). New client RPC
  `get_device_today(p_branch default null)` (BA-16: staff device or owner/manager phone, branch-local day,
  newest 200, first names only). New private helpers `training_badge`, `training_scanner`,
  `training_cards`, `training_options`.
- Realtime Authorization (gap G2): `realtime_wallet_own_read` (`wallet:user:{own uid}`),
  `realtime_device_own_read` (`device:{id}` of the caller's student or staff device),
  `realtime_biz_member_read` (`biz:{id}` for active team members), `realtime_admin_queue_read`
  (`admin:queue` for active admins at aal2). All SELECT, `to authenticated`; there is no INSERT, UPDATE or
  DELETE policy, so clients only receive. ⚠️ Verify `private: true` delivery with the new secret key on
  staging (OQ-VER-37).

#### QR locks and error code renames (cluster shared-packages)

- CHECKs on `public.settings` (R7, ADR-016, OQ-GAP-23), each with a comment:
  `settings_qr_window_seconds_locked` (30), `settings_qr_window_tolerance_locked` (1),
  `settings_qr_backup_window_seconds_locked` (60). The core test `qr/locked-settings.test.ts` parses them.
- Re-created with catalogued codes (D74): `svc_confirm_uni_code` (0013:904) and
  `svc_start_uni_verification` (0021:2818) raise `university_email_in_use` instead of `email_in_use`;
  `private.insert_branch` (0017:51) raises `branch_location_required` instead of `location_required`.

#### Business team, branches and pages (cluster business-team)

- Columns and constraints: `private.invites.channel` (`email` / `whatsapp_link`) and `email_mismatch`,
  CHECKs `invites_channel_kind` (only claims may be WhatsApp links) and `invites_email_channel`;
  `businesses.ownership_check_required` / `ownership_check_reason` + `businesses_ownership_check_shape` +
  partial index `businesses_ownership_check_idx` (ADM-27); `businesses.client_ref` (sha256 hex) +
  `businesses_client_ref_uq`; `punch_card_templates.paused_by` (business / stuco / system);
  `branch_billing_charges_action_check` re-created with `manual_invoice` (BP-106, OQ-SCOPE-24).
- `private.business_import_jobs` + `business_import_jobs_file_uq` (counts and `{row, field, message}` only;
  `actor_id` on delete set null; no client grants).
- Triggers re-created: `protect_columns` on businesses (+ the three new columns) and templates
  (+ `paused_by`); `bump_version` on businesses, branches and templates (ignores 0021 and 0022
  operational columns, which removes spurious version bumps); `audit` on `team_members` re-attached with
  `invited_email` and `role_title` redacted. New trigger `template_paused_by`
  (`private.tg_template_paused_by`).
- Seeds: flag `location_billing_auto` (off, P1b); notification types `team.removed` (essential, email),
  `team.member_removed` (inbox), `branch.added_by_stuco` (inbox, email).
- Re-created: `svc_create_invite` (0021:3260; 6-argument version dropped; + `p_channel`, `already_claimed`,
  `already_member`, live branches only, 1–30 days, email queued only for `email`), `svc_accept_invite`
  (0021:3314; WhatsApp claim mismatch allowed and flags the business; closed business → `invite_invalid`),
  `svc_add_branch` (0021:3220; 4-argument version dropped; + `p_as_admin` for super_admin/sales: active,
  verified, owners notified), `set_offer_paused` (0017:979; target-state idempotent, staff refused, result
  `{offer_id, business_id, status, changed}`), `submit_live_edit` (0014:813; `end_now` no longer hits
  23514 (R14), `redemption_mode` review field, no SQL broadcast).
- New service RPCs: `svc_remove_team_member` (BP-24), `svc_queue_branch_billing_manual` (flag off: claim
  rewritten to `manual_invoice`), `svc_set_branch_status` (BP-21, OQ-GAP-87), `svc_admin_create_business`
  and `svc_admin_import_businesses` (ADM-26; dry run via SQLSTATE `SDRY0`, file-hash replay). New client
  RPCs: `admin_settle_branch_billing` (super_admin/finance, aal2), `set_template_paused`,
  `duplicate_offer(offer, branches, client_ref)` (BP-91, R15; 30/h provisional, OQ-GAP-88/94),
  `admin_mark_owner_verified` (G4; super_admin/sales, aal2; audit `admin.owner_verified`). Page loaders
  (anon + authenticated): `get_brand_page`, `get_branch_page` (events `[]` while `events_tab` is off),
  `get_offer_detail`. Private helpers: `slugify`, `unique_business_slug`, `unique_branch_slug`,
  `valid_slots_ok`, `offer_stock`, `page_offer_cards`, `page_punch_cards`.

#### Admin and city operations (cluster admin-city-ops)

- `audit_log_request_id_uuid` (NOT VALID: null or a UUID); `private.current_request_id()` keeps
  `x-request-id` only when it is a UUID (lower-cased); `private.tg_audit` (0009:242) uses it (OQ-GAP-48).
- Flags `partner_budget_expiry`, `guarantee_automation` (off, P1b); `private.job_partner_budget_expiry`
  (0015:588) and `private.job_guarantee_check` (0015:436) return `{"skipped": true, "reason": "flag_off"}`
  while off; both stay scheduled (R1).
- Launch-date moves (ADM-31, D28): setting `fp.launch_delay_refund_close_days` = 14;
  `public.fp_refund_eligibility` (RLS, one SELECT policy `fp_refund_eligibility_admin_select` for aal2
  super_admin/finance/sales; writes service_role only); `private.billing_schedule_shifts`; trigger
  `guard_city_launch_at` (`private.tg_guard_city_launch_at`: `launch_at` and `published_launch_history`
  change only through the RPC); client RPC `admin_set_city_launch_date`; service RPCs
  `svc_pending_schedule_shifts`, `svc_finish_schedule_shift` (5 failures → `failed` + audit); job
  `private.job_billing_schedule_shift` scheduled as `stuco_billing_schedule_shift` (`25 * * * *`).
- Revalidation tags (Appendix A2, R16): `private.revalidate_tags`, `svc_revalidate_tags` (`offer:`,
  `branch:`, `business:`, `city:` only).
- `admin_restore_version` (0014:1014): `invalid_entity` first, sales for business/branch, reason ≥ 3,
  soft-deleted refused, diff-only write, `content.restore` audit, returns `revalidate_tags`.
- `svc_recover_owner` (ADM-76, D66): MFA, social identities, email links and sessions reset; audit without
  PII; replay on key. ⚠️ Verify GoTrue after SQL deletion of identities/MFA on staging (OQ-VER-38).
- Fraud: partial indexes `audit_log_fraud_at_idx`, `audit_log_fraud_subject_idx`; view
  `public.v_admin_fraud_flags` (security barrier; aal2 super_admin/moderator/support/finance);
  `private.job_fraud_flags` (0015:174) merged (R3): spike on `greatest(signed_up_at, created_at)`,
  `fraud.partner_signup_spike` audit row, relay instead of a SQL broadcast.
- Data exports (INF-20): private bucket `exports` (50 MB, JSON/CSV, no `storage.objects` policies);
  `private.data_exports`; `svc_admin_start_data_export` (super_admin/support, one per person per 24 h →
  `rate_limited` + `retry_after`), `svc_finish_data_export`; `svc_export_user_data` (0016:205) adds team
  memberships, partner accounts (payout method/last4 only), notification preferences, mutes, waitlist,
  suggestions, domain requests and affiliate clicks; `storage_deletions_bucket_check` /
  `storage_deletions_reason_check` allow `exports` / `export_expiry`; `svc_queue_retention_storage`
  (0021:3626) adds expired exports (step 2) and orphan case photos older than 24 h (step 3, G5).
- Audit actions introduced: `city.launch_date_set`, `billing.schedule_shift_failed`, `content.restore`,
  `business.owner_recovered`, `privacy.data_export`, `fraud.partner_signup_spike`.

#### Students, cases and consent (cluster student-cases-consent)

- Suggestions (STU-37, ADM-29): `leads.suggestion_count` (CHECK ≥ 1), `leads_name_city_idx`; table
  `public.lead_suggestions` (RLS; policies `lead_suggestions_admin_select` / `_admin_delete` for
  super_admin/sales; free text lives here, never on `leads.reason`; `user_id` on delete cascade; indexes
  `lead_suggestions_user_uq`, `_lead_created_idx`, `_user_idx`); policy `leads_suggest_insert` dropped
  (direct client inserts bypassed dedupe, CAPTCHA and limits); `svc_suggest_business`.
- Waitlist (STU-36, ADM-33): `svc_waitlist_join` (guest or signed in; consent row only when ticked),
  `svc_waitlist_alert_withdraw`; notification type `waitlist.launch_alert`; client RPC
  `admin_send_waitlist_launch_alert` (super_admin/sales, aal2, live city, idempotent, audit counts only; G3).
- Referral attach (STU-05, D38a): setting `referral.attach_window_days` = 7; `svc_attach_referral`
  (`referral_window_closed {days}`, same code replays).
- Issues and appeals (BA-22, BP-44, BP-104): `get_business_cases`, `get_business_decisions`,
  `get_my_reports` (STU-60); private helpers `page_cursor_encode` / `page_cursor_decode` (opaque cursors),
  `appeal_decision_at`, `actor_can_appeal`, `appeal_info`, `business_case_json`; `svc_submit_appeal`
  (0021:1830) tightens manager scope and returns `_broadcasts` instead of broadcasting (R5).
- Analytics consent (BA-32, STU-83, INF-17, D59): `analytics_opt_in` / `_at` on `business_users` and
  `partner_users`; trigger function `private.tg_consent_columns_server_only` with triggers
  `consent_server_only` on `business_users`, `partner_users` and `profiles` (clients and admin sessions can
  never change the columns; client inserts start opted out); triggers `stamp_analytics_opt_in` on
  `business_users` and `partner_users`; `protect_columns` on `partner_users`; client RPC
  `set_analytics_consent(surface, granted, privacy_version, …)` (one `consent_records` row per change, staff
  devices `forbidden`); `svc_analytics_identity` (analytics id and opt-in, never the user id).
  **Behaviour change:** a direct PATCH of `profiles.analytics_opt_in` now fails with 42501.
- `svc_profile_bootstrap` (0017:170; 12-argument version dropped; + `p_privacy_version`): privacy consent
  records the version (OQ-GAP-30), `login_email_in_use`, `under_age {min_age}`, links guest waitlist
  entries for the proven email.
- Postgres caps `{m,n}` at 255, so the place-id length is checked with `char_length`. With
  `search_path = ''` a bare `=` on citext compares as text (case-sensitive), so every citext comparison in
  this cluster uses `operator(extensions.=)`.

#### Cron infrastructure (cluster cron-infra)

- Setting `staff_devices.cleanup_idle_hours` = 24 with CHECK `settings_staff_cleanup_idle_hours_range`
  (JSON whole number, 24–720); notification type `admin.case_escalated`; comment on
  `private.idempotency_keys.user_id` for the guest scope (null user, `g1.` stored key; R9).
- Relay (D75): `private.relay_broadcasts(jsonb)` queues Realtime messages from pg_cron jobs to
  `cron-dispatch` job `broadcast_relay` through pg_net (sent after commit, batches of 200, never fails the
  job); `private.relay_message` builds one message.
- Re-created: `private.job_case_deadlines` (0015:250; reminders from `business_deadline_at`, escalation
  audit `case.escalated` + `admin.case_escalated` email, relay), `private.job_offers_go_live` (0015:65)
  and `private.job_privacy_complaint_alerts` (0021:2051) use the relay; `public.svc_geofence_result`
  (0013:171; a mocked location no longer downgrades `confirmed`, R20; `p_mocked` kept in the signature
  and stays a signal in `private.location_samples`).
- Staff-user clean-up (OQ-GAP-11, SG3): `private.staff_user_deletable`, `private.job_staff_user_cleanup`
  (up to 1,000 ids, batches of 200 to `cron-dispatch` `staff_user_cleanup`),
  `svc_staff_user_cleanup_check` (per-user re-check); schedule `stuco_staff_user_cleanup`
  (`45 4 * * 0`).

#### Integrations (cluster integrations)

- Private bucket `case-attachments` (5 MB, JPEG/PNG/WebP, no `storage.objects` policies; media-sign
  signed upload URLs only).
- `private.resend_events` (+ `resend_events_created_idx`, partial `resend_events_processed_idx`; no
  addresses): `svc_claim_resend_event` (`claimed` / `done` / `busy`; purges processed rows older than 30
  days), `svc_finish_resend_event` (scrubbed code only), `svc_apply_resend_event` (permanent bounce →
  suppression; complaint → suppression, marketing withdrawn with a `consent_records` row, owner's business
  opted out; counts only).
- `private.partner_payout_details.method` (`bank`, `paypal`, `students_union`) and `last4` with CHECKs,
  `method` backfilled from `partners.payout_method`; `svc_set_partner_payout_details` (0017:1085; drop +
  create, return type void → jsonb; strict per-method validation, encrypted with Vault
  `partner_details_key`, audit `{method}` only); client RPC `get_partner_payout_details` (method, last4,
  never the details).
- `svc_affiliate_click` (0017:1147; `not_found` for draft/future/deleted, `ended`, `tier_locked`,
  `kill_affiliate`); new `svc_online_offer_click` (one `redeem_offer(..., 'online_click')`, replays return
  the same redemption, passes `_broadcasts` through); `svc_media_access` (media-sign authorisation; staff
  devices always refused; `svc_can_edit_media` left untouched).

**Grants (one block at the end of the file):** every function created or re-created is revoked from
`public`, `anon` and `authenticated`; `svc_*` are granted to `service_role` only; client RPCs
(`quick_create_offer`, `get_device_today`, `admin_settle_branch_billing`, `set_offer_paused`,
`set_template_paused`, `duplicate_offer`, `submit_live_edit`, `admin_mark_owner_verified`,
`admin_set_city_launch_date`, `admin_restore_version`, `get_my_reports`, `get_business_cases`,
`get_business_decisions`, `set_analytics_consent`, `admin_send_waitlist_launch_alert`,
`get_partner_payout_details`) to `authenticated` and `service_role`; the three page loaders also to `anon`;
private helpers revoked only; private tables `revoke all`; `fp_refund_eligibility` and `lead_suggestions`
get exactly the client privileges their policies need; `v_admin_fraud_flags` select to `authenticated` and
`service_role`.

**Stage G review amendments (2026-12-09, in place; ADR-020 §17–§21).** Second review, tagged `RF-S5`–`RF-S8`
and "review 2" in the SQL:

- `protect_columns` re-created on `public.profiles` (+ `date_of_birth`, `last_active_at`,
  `inactive_warned_at`) and on `public.branches` (+ `google_place_id`); both lists only grow.
- `staff_devices.auth_user_id` nullable, FK `ON DELETE SET NULL`; trigger `staff_device_user_gone`
  (`private.tg_staff_device_user_gone`) revokes a device when its Auth user goes.
- `private.branch_billing_charges`: outcome CHECK allows `waived`; new `claim_no` (default 1, CHECK ≥ 1),
  bumped by `svc_branch_billing_quote` whenever a settled claim is re-opened and returned in the quote.
- `private.billing_schedule_shifts.leased_until`; new service RPC
  `svc_begin_schedule_shift(p_id, p_generation)` (300 s lease, target re-read); `svc_pending_schedule_shifts`
  skips leased rows and `svc_finish_schedule_shift` ends the lease.
- Realtime policy `realtime_stock_read` (`stock:offer:%`, SELECT to `anon` and `authenticated`); every
  `stock:offer` sender uses `private: true`.
- Function changes: `get_offer_detail` (18+ gate), `redeem_offer` / `reverse_redemption` (per-student
  `first_ever` advisory lock), `undo_action` (card row locks), `admin_settle_branch_billing` (`waived`),
  `svc_check_message` (+ `p_waitlist`), `admin_send_waitlist_launch_alert` (`waitlist_id` in the payload),
  `svc_prepare_account_deletion`, `svc_export_user_data`, `svc_admin_start_data_export`,
  `svc_finish_data_export` and `svc_queue_retention_storage` (guest waitlist entries, late exports).

**Lint:** no errors. New warnings are of the kinds already accepted in §5b (STABLE functions that call
`private.fail` or other volatile helpers, enum/text assignment casts, shadowed loop variables), plus
`svc_geofence_result`'s deliberately unused `p_mocked` and two never-read variables (`redeem_offer`
`v_cnt`, `svc_admin_import_businesses` `v_br`).

**Existing tests edited with 0022:** `03_redeem.test.sql` (`swipe_disabled` → `swipe_not_allowed`),
`11_stage_c.test.sql` (INF-48 block switches `partner_budget_expiry` on before the job) and
`12_stage_c_privacy.test.sql` (analytics opt-in through `set_analytics_consent`).

### 0023 (backend sign-off; 2026-12-09)

Source of truth: the six Stage G founder decisions applied on 2026-12-09 (D77–D82). Closes OQ-GAP-94, OQ-GAP-111, OQ-GAP-112, OQ-GAP-113, OQ-LEG-13 and OQ-SCOPE-25; raises OQ-LEG-14 and OQ-GAP-114–117. Forward-only: `0001`–`0022` are untouched. It obeys the same rules as `0022` (`search_path = ''` on every SECURITY DEFINER function, no SQL broadcasts, no `for all` policy, one grants block, no `begin` / `commit`). `0022` has been merged, so a mistake here is fixed by a `0024`.

- **Verified address lock (D77, OQ-GAP-112).** INVOKER trigger `branch_address_lock` (before `branch_owner_fields`, which keeps the 42501 for managers changing other owner-only fields): for `authenticated` and `anon` callers that are not aal2 admins, a changed `address_line1`, `postcode` or `location` raises `branch_address_locked` (P0001, catalogue 403) when the branch is `address_verified` or its business is `owner_confirmed`. Fails closed (an unreadable business row counts as locked). `owner_confirmed` defaults to true, so in practice owners cannot move a pin; an acting-owner business whose address is unverified can. The error is raised with `raise exception using message = …` rather than `private.fail` because an invoker trigger cannot call a private function.
- **Guest waitlist retention (D78, OQ-LEG-13).** Columns `waitlist.general_updates_opt_in_at` and `general_updates_withdrawn_at` (nothing writes them yet: OQ-GAP-115), the setting `retention.waitlist_guest_days_after_launch` (90), `private.job_waitlist_guest_purge()` and the pg_cron job `stuco_waitlist_guest_purge` (03:50 UTC, through `private.run_job`, heartbeat `waitlist_guest_purge`). Deletes `user_id is null` rows whose city is `live` or `paused` with `launch_at + 90 days <= now()` and no live general-updates opt-in; consent rows cascade. Entries with no city or an unlaunched city are kept (OQ-LEG-14). The job is `private.*` and not executable by clients.
- **Partner-only erasure (D79, OQ-GAP-111).** `public.svc_erase_partner_account(p_actor, p_partner, p_reason)`, service role only; the actor must be an active `super_admin` or `support`; refuses while a payout is due (`conflict`); blanks the partner, deletes `private.partner_payout_details`, pauses an active partner, audits `partner.erase`. Procedure: [runbook](../../docs/runbooks/partner-account-deletion.md).
- **18+ offers (D80, OQ-GAP-113).** Only a `comment on view public.v_public_offers`. The view already lists 18+ rows with `age_18_plus`; `private.offer_block_reason` (0022) returns `age_restricted` for an under-18 and `redeem_offer` raises it. pgTAP proves it for a swipe and a staff scan.
- **Admin RPCs (D81, OQ-SCOPE-25).** `admin_get_queue`, `admin_get_cases`, `admin_search_students`, `admin_set_user_status`, `admin_set_verification`, `admin_resolve_domain_request`, `admin_platform_stats`, `admin_city_progress`, `admin_set_plan`, `get_billing_summary`, `mark_all_notifications_read`: SECURITY DEFINER, executable by `authenticated` and `service_role`, each checking its caller inside (`private.is_admin(roles)`, aal2) and answering `not_allowed`. Reads page by the `0022` keyset cursor helpers. `svc_admin_user_signout` (service role only) backs the Edge Function `admin-user-signout`.
- **Settings and flags.** One new setting (`retention.waitlist_guest_days_after_launch`, so 133 in `@stuco/core`); no new flag. **Error code:** `branch_address_locked` (158 codes).

**Things to verify on staging:** `branch_address_lock` under PostgREST (`current_user` is the request role there; pgTAP switches the role with `set_config`); GoTrue behaves after `svc_sign_out_all` deletes sessions for a suspended or banned person; the cron job runs under the hosted `pg_cron`.

### 0024 (sign-off follow-up and security fixes; 2026-12-09)

Source of truth: the founder's five follow-up rulings on the questions `0023` raised, and the independent security and correctness audit of Stage G and `0023` (six high-risk areas: auth, RLS and grants, QR and redemption counting, webhooks and billing, consent and privacy, deletion and retention). Closes OQ-GAP-114 (as P1b, no SQL), OQ-GAP-115, OQ-GAP-116 (docs only), OQ-GAP-117 and OQ-LEG-14. Forward-only: `0001`–`0023` are untouched. Same file rules as `0023` (`search_path = ''` on every definer, schema-qualified, catalogued codes only, no SQL broadcasts, one grants block at the end).

- **18+ offers (D80 amended, OQ-GAP-117).** `v_public_offers` is replaced with the same columns and one more WHERE predicate: an `age_18_plus` row is visible only when `auth.uid()` has an active profile whose `date_of_birth` is at least 18 years before today in Europe/London (the `private.viewer_ctx()` test, written inline because anon has no EXECUTE on that helper and function calls in a view are checked against the caller). `v_public_offer_branches` joins the view, so the branches go too. Its only SQL callers (`get_offer_detail`, `private.page_offer_cards`) already hid these rows the same way. Grants restated: SELECT only for `anon` and `authenticated`.
- **No-launch waitlist ceiling (D78 amended, OQ-LEG-14).** Setting `retention.waitlist_guest_days_no_launch` (365) with the CHECK `settings_waitlist_no_launch_days_ceiling` (a number from 1 to 365) and `least(…, 365)` in the job. `private.job_waitlist_guest_purge` gains a second delete: unconverted guest entries older than the ceiling whose city is unknown or has no `launch_at`, unless opted in to general updates and not withdrawn. The result is now `{guest_entries_deleted, after_launch, no_launch}`.
- **General-updates opt-in (OQ-GAP-115).** `svc_waitlist_join` is dropped and recreated with a trailing `p_general_updates_opt_in boolean default false` (seven-argument calls still resolve): a ticked box sets `general_updates_opt_in_at` (also after an earlier withdrawal), an unticked box never withdraws, and the result carries `general_updates`. `waitlist-join` and `@stuco/core` `WaitlistJoinAction` accept `general_updates_opt_in`. Service role only.
- **SF-1 `admin_set_user_status`.** Only a `super_admin` may lift a ban (support could undo the founder's ban) or change an account that holds an active admin role (a suspension deletes every session, so support could lock the founder out). `not_allowed`.
- **SF-2 `svc_admin_user_signout`.** Only a `super_admin` may sign out a person who holds an active admin role. `not_allowed`.
- **SF-3 `admin_set_plan`.** Switching `plan_exception` off for a business that is or becomes Free runs `private.downgrade_to_free` (extra offers paused, cards frozen, Loyalty off); before, the extra live offers stayed live with no exception and no paid plan. The exception is written first; the actor type is restored to `admin` after the downgrade labels its own writes `system`.
- **SF-4 partners audit trigger.** `tg_audit('contact_email', 'social_links', 'name', 'expected_reach')`: the D79 erasure renames the partner, and the old name (a person's name for individual and ambassador partners) was copied into the append-only `audit_log`. Rows written before `0024` age out with the audit retention.
- **SF-5 `tg_branch_address_lock`.** Also locks `address_line2`, `town` and `country_code` (D77 widened).
- **Settings:** one new (`retention.waitlist_guest_days_no_launch`, so 134 in `@stuco/core`). No new flag or error code.

**Audit areas checked with no defect found:** every `verify_jwt: false` function verifies its caller as its first statement (OQ-VER-40 inventory); admin paths of `branch-create`, `branch-set-status` and `device-revoke` re-check the actor in SQL; `reauth_required`, guest idempotency scope and `assertPublishableKey`; no public table without RLS, no client write privilege on a public view, no private object granted to clients, no definer function without `search_path = ''`, only SELECT policies on `realtime.messages`; QR CHECKs, `redeem_offer` modes, per-branch total and daily limits and the first-ever lock; Svix verification on the raw body and complaint withdrawal; `stripe-webhook` claim ledger; `location_billing_auto` gate; analytics consent gate and staff-device exclusion; Sentry scrubbing.

**Existing tests edited with 0024:** `17_backend_signoff.test.sql` (the guest view assertion now reads as a signed-in adult; the purge assertions read the new result keys).

---

## 9. Tests

### pgTAP

**Location:** `supabase/tests/database/`. Run with `supabase test db` against the **local**
database only.

| File | Covers |
| ----- | ----- |
| `00000_setup.sql` | Test helpers: fake users, switching role, world fixture |
| `01_structure.test.sql` | RLS on every table, grants, private schema closed, service functions closed |
| `02_rls.test.sql` | Every role: guest, student, member, owner, scoped manager, staff device, revoked device, admin aal1 and aal2, moderator, partner |
| `03_redeem.test.sql` | `redeem_offer` and `reveal_code`: success, idempotency, every error, counters rolled back, partner earnings |
| `04_stamps_undo.test.sql` | `add_stamps`, overflow, limits, devices, undo (C17/C18), rewards, Loyalty off |
| `05_workflow.test.sql` | Submit, plan limit, moderation, admin edits, versions, live edits, pause rules, strikes |
| `06_cases.test.sql` | Reports grouping, visibility, business reply, resolve and give back |
| `07_jobs_retention.test.sql` | Go live, end, purge, expiry to Alumni, partner budget, anonymisation, audit log immutable, deletion prep |
| `08_discovery.test.sql` | Feed, audience filtering, accent-insensitive search |
| `09_service.test.sql` | Service RPCs from `0017`: profile bootstrap and D06, and the other `svc_*` functions |
| `10_policies.test.sql` | Stage C: no `ALL` policies, RLS on the new tables, default privileges, complaint and appeal visibility |
| `11_stage_c.test.sql` | Stage C: geofence SC-2-2a/b/c, reward honour window, D38a referral rules, decouple and budget-expiry jobs, partner 18+ gate, `last_owner`, `svc_close_business` |
| `12_stage_c_privacy.test.sql` | Stage C privacy: redacted complaint audit (D50/D58), guest waitlist consent (F29), protected profile timestamps (D38a/D59), complaints in the SAR export (INF-46) |
| `13_auth_hook.test.sql` | Stage D: access-token hook location and privileges, `stuco` claim for student, business user, staff device, admin and partner; existing claims kept |
| `14_edge_harness.test.sql` | Stage E (`0020`): helper privileges and `search_path`, idempotency get/put round trip, foreign-user key, 48 h window, key length 16–128, `svc_health` shape with the dummy Vault secrets and maintenance mode, per-student redemption replay (no cross-student leak), per-student stamp replay |
| `15_api_support.test.sql` | Stage F (`0021`, 421 tests, including the integration amendments and the Stage F review amendments (§20B idempotency claims, scan session `expires_at`, `branches.client_ref`, stored Founding Partner refund decisions, cancelled branch billing claims, refunded reservations kept by the ephemeral purge): invite token and blanking, device link FK and limit, invite replay kind, business-signup city, website, phone and role title, add-branch refusals, reveal re-show checks, branch billing claims and outcomes, Loyalty replay (same request only), Storage sweep order, closure email and broadcast, closed-business FP refusals, disputes and VAT, auth-hook cancellation, sign out all, report and partner existence checks, Storage deletion ledger, retention queue, heartbeat writer, Guarantee Date): existence, privileges and `search_path` of every new or re-created public and private function (SECURITY DEFINER where required), scan session replay, svc_reserve_fp_place checks, schedule sync, refund without an invoice, business-user deletion and its cleanup job, billing_reconcile dispatch, notify finish and stale-claim reclaim, scanner check before token use, device secret status (real eviction path), location samples and linking, replay fixes (`idempotency_conflict`, undo of stamps and redemptions and reward authorisation first, `reveal_code` lock order), Quick Create (slot and branch-quantity validation, removed member cannot replay), business submit (failing drafts skipped), consent (direct PATCH refused, stamps, consent rows), appeals for every subject and the upheld outcome, standing recompute, three-way Stripe claim and crash recovery, Founding Partner refund cases, business submit and checklist, branch billing, consent stamps and protected analytics ids, Loyalty wrapper, appeals (window, one per subject, decide), privacy complaints (`ack_due_at`, subject CHECK, day-21 alert), Stripe event reclaim, Founding Partner Year 1, schedule-matched sync, refunds and partner budget, guarantee targets, account deletion ledger, university code queueing and payload blanking, notify reclaim and suppressions, partner codes, auth email sync, guarantee lock, kill switches, cron, daylight-saving date maths |
| `18_security_fixes.test.sql` | Sign-off follow-up (`0024`, 54 tests): grants and signatures; 18+ rows hidden from anon, an under-18, a staff-device session and an inactive adult, shown to an active adult (offers and branches); the 365-day no-launch purge (no city, unscheduled city, young, scheduled city, opted-in, withdrawn, converted, consent cascade, shorter setting, ceiling CHECK); the general-updates opt-in (seven-argument call, ticked, unticked never withdraws, renewal after withdrawal); SF-1 to SF-5, each with an assertion that fails on the `0023` schema |
| `17_backend_signoff.test.sql` | Backend sign-off (`0023`, 162 tests): function structure and privileges; the address lock for an owner, a manager, an admin with and without MFA, the migration owner, an unconfirmed business and a verified address; the guest waitlist purge (old, recent, unlaunched, no-city, opted-in, withdrawn and converted entries, consent cascade, idempotent re-run); 18+ in the public view and `age_restricted` for a swipe and a staff scan; partner erasure; every admin RPC for each allowed and refused role, paging, validation and audit rows; `get_billing_summary` arithmetic; `mark_all_notifications_read`; `svc_admin_user_signout` |
| `16_stage_g_support.test.sql` | Stage G (`0022`, 1,098 tests in nine sections: one per cluster, `18_review_fixes` (78, both Stage G reviews) and the gates). **`10_redemption` (214):** mode enum, backfill and sync triggers, both CHECKs and the setting CHECK, `v_public_offers`; method rule (`swipe_not_allowed`, `method_not_allowed`); `_broadcasts` shapes and none on replays; BP-32 branch and daily limit pre-checks; undo (card-creating replay, counters restored, authorisation); stamp corrections (member code, session, scope, idempotency, every refusal, 6-argument overload gone); student device sign-out and replay; `get_device_today`; training mode never counted; Quick Create `redemption_mode`; Realtime policies (own topics only, no client INSERT). **`11_shared_packages` (33):** QR locks (23514 for other values and strings), `university_email_in_use`, `branch_location_required` and their callers. **`12_business_team` (228):** invites and WhatsApp claims (ownership flag), team removal, admin `svc_add_branch`, manual location billing and settlement, branch status, admin create and import, offer and template pause, `duplicate_offer`, `submit_live_edit` (`end_now`), page loaders (no `till_code`/URL at any depth), `admin_mark_owner_verified`. **`13_admin_city_ops` (134):** audit request id, P1b gates off, launch-date moves (Year 1, Guarantee Date, history, schedule queue, refund flags, RLS), schedule-shift outcomes, revalidation tags, restore, owner recovery, fraud view and job, data exports, retention of exports and orphan case photos. **`14_student_cases_consent` (181):** `lead_suggestions` RLS and grants, waitlist, suggestions, ADM-33 launch alert, referral attach, my reports, Issues inbox, decisions and appeal scope, analytics consent guard on three tables, `svc_analytics_identity`, `svc_profile_bootstrap`. **`15_cron_infra` (88):** clean-up setting CHECK, relay, BP-45 deadlines and escalation, go-live and complaint alerts through the relay, mocked location, staff-user clean-up eligibility with a NO ACTION/RESTRICT FK drift guard. **`16_integrations` (120):** case-attachments bucket, Resend ledger and event application, affiliate and online clicks (replay returns the same redemption), media access, encrypted payout details. **`19_gates` (6):** G-A every SECURITY DEFINER function has `search_path=""`; G-B no 0022 function broadcasts from SQL; G-C no live function raises `email_in_use` or `swipe_disabled`; G-D RLS on every public table and no `ALL` policy on a 0022 table; G-E no 0022 private table or function granted to clients; G-F no 0022 `svc_*` executable by clients |

`00000_setup.sql` **commits**, unlike the others, so the helpers exist for every later file.
Every other file runs inside `begin; … rollback`. `16_stage_g_support.test.sql` is assembled from per-cluster bodies (each starts with a
`-- section: <name> tests: <n>` line; the counts are summed into `plan()`), so one cluster's section never relies on
another's fixture rows. `tests.new_user(null)` creates the staff
device's anonymous user (no email), which matches how staff devices sign in.

### Concurrency: "first N" under load

pgTAP runs in one session, so it can't test real races.
`supabase/tests/load/concurrency_first_n.sh` fires 300 redemptions in parallel (50 at a time) at
an offer limited to 50, then asserts exactly 50 redemptions, `redeemed_count = 50` and status
`sold_out`.

- Run against **local** Supabase only. It uses `DB_URL`, defaulting to
  `postgresql://postgres:postgres@127.0.0.1:54322/postgres`, and needs `psql` and the test helpers
  from `00000_setup.sql` (run `supabase test db` first).
- Also check the Postgres logs during the run: there should be **no deadlock errors**.
- The fixtures are committed; run `supabase db reset` afterwards to remove them.

---

## 10. Still open

| Item | When |
| ----- | ----- |
| `admin_move_branch` / merge (ADM-70): moving offers, punch cards with stamps, devices and managers between businesses, reversible for 30 days | P1b. Needs its own short design |
| Places API cache table (if Places results are cached) | Decide with the API spec |
| API Part 3 §14 items still not built after `0023`: `get_partner_summary` (P1b), `admin_finance_stats` (P1b), the Edge wrappers `admin-moderate`, `admin-edit`, `partner-payout-export`, `affiliate-import`, `admin-partner-decide` and the Edge `admin-set-plan` with Stripe sync (P1b, D81), the delayed-launch refund RPCs (BP-105/ADM-75, P1b; `0022` only raises `fp_refund_eligibility` flags), `legal_documents`, `help_articles`, `private.branch_moves`, notification types `branch.status` / `billing.plan_ending` | With the admin web / app stages before beta, or P1b, each with its Edge Function |
| Pre-0022 functions that still call `private.broadcast` from SQL (several are client RPCs with no Edge caller) | OQ-GAP-84: each moves to its Edge caller (`_broadcasts`) when next re-created; `0022` code never broadcasts from SQL (gate G-B) |
| Student device sign-out leaves the refresh token alive (`svc_revoke_student_device` revokes the device and secret only) | OQ-GAP-85: P1 follow-up (store the JWT `session_id` at register, delete that `auth.sessions` row on revoke) |
| Realtime `private: true` delivery under the `0022` policies with the `sb_secret_…` key; GoTrue after SQL deletion of identities/MFA (`svc_recover_owner`) | OQ-VER-37, OQ-VER-38: verify on staging |
| Training sessions on pending branches, corrections by member code, `get_device_today(p_branch)` | OQ-GAP-104: accepted; confirm with the founder |
| Running every migration and test green on a fresh project | Developer, before building any app code |

**Closed in Stage G (`0022`):** OQ-GAP-82 (ADR-019 redemption modes and backfill), OQ-SCOPE-23
(`partner_budget_expiry`, `guarantee_automation`, off), OQ-SCOPE-24 (`location_billing_auto` off, manual location
billing), the `qr.*` settings lock (OQ-GAP-23), `p_privacy_version` (OQ-GAP-30), `private.resend_events`,
Realtime Authorization policies (no client could join a private channel before), and the Stage F deferrals
`get_brand_page`, `get_branch_page`, `get_offer_detail`, `get_business_cases`, `get_device_today`,
`set_template_paused`, `duplicate_offer` and `svc_revoke_student_device`; see §8, 0022.

**Closed in the backend sign-off (`0023`):** OQ-GAP-94 (rate limits confirmed, no SQL), OQ-GAP-111 (manual partner erasure),
OQ-GAP-112 (verified address lock), OQ-GAP-113 (18+ in the public view, with age enforced at redemption), OQ-LEG-13 (guest
waitlist retention) and OQ-SCOPE-25 (the P1 admin RPCs); see §8, 0023. Raised: OQ-LEG-14, OQ-GAP-114–117.

**Closed in the sign-off follow-up (`0024`):** OQ-GAP-114 (P1b, manual founder email), OQ-GAP-115 (general-updates
opt-in recorded), OQ-GAP-116 (Appendix A6 aligned with Part 3), OQ-GAP-117 (18+ hidden from the public view for
non-adults) and OQ-LEG-14 (365-day ceiling); plus audit fixes SF-1 to SF-5; see §8, 0024.

**Closed in Stage F (`0021`):** the `undo_action` replay before authorisation (and the same pattern in
`redeem_reward`); see §8, 0021.

**Closed in Stage E (`0020`):** the cross-student idempotent replay leak in `redeem_offer` (another
student's key returned that student's redemption payload, including first name and one-time code) and
the equivalent unscoped replay in `add_stamps`. See §8, 0020.

### `0021_api_support.sql` (written in Stage F)

Written: see §8, 0021, for every object. The contents were specified in
[docs/api/edge-functions-part-3.md §14](../../docs/api/edge-functions-part-3.md), which is the single source
of truth. Outcome for the two Part 3 §14.1 RPCs that already existed: `0021` does not touch
`submit_punch_card_template` or `admin_mark_payout_paid`; the `0017` versions stand. `0021` creates no new
`public` table (only `private.analytics_deletions`). It re-creates the `0020` `svc_idempotency_put` (same
signature) and adds `svc_idempotency_claim` / `svc_idempotency_release` (§20B, Stage F review); `svc_idempotency_get`
and the health RPC are unchanged.

### Carry into `0021` or later (import audit and Stage C)

These come from instructions in the source documents, or from Stage C, that no migration yet satisfies.
They need new SQL (or a decision first). Items closed by Stage C (`last_owner`, the 24 h location clamp,
`svc_close_business`, the geofence boundary tests, the referral decouple and budget expiry jobs) are
recorded in §5a and no longer listed here. The reward grace needs no expiry job (see 0013 notes).

| Item | Source | Notes |
| ----- | ----- | ----- |
| `private.resend_events` table for Resend webhook idempotency | API Appendix A8 | **Closed in Stage G (`0022`)** |
| Notification types `branch.moved`, `branch.status`, `team.removed`, `billing.plan_ending`, `billing.choose_free`, `admin.signout_all` | API Appendix A checklist | Not seeded: their senders are Stage G, P1b or LATER. (`0021` seeded only `admin.privacy_complaint_ack_due`; `0022` seeds `team.removed`, plus `team.member_removed`, `branch.added_by_stuco`, `admin.case_escalated` and `waitlist.launch_alert`) |
| `business.invite` vs `team.invite` | API §14.3 | `0017` already seeds and uses `team.invite`; decide which name wins and fix the spec or the seed |
| Cron job `partner_statements` | API Appendix A1 | P1b; no wrapper or schedule. (`billing_reconcile` was added in `0021`) |
| `acting_owner_reminders`: owner-invite reminder at 60 days (`acting_owner.reminder_days`), then admin restrict or suspend | D62, OQ-GAP-14, OQ-DEC-14 | Not built in Stage C: there is no reminder notification type, and resending `team.invite` needs the invite record, not just `team_members.acting_owner` and `created_at` |
| Daylight-saving tests for valid times and daily counters | Test plan 3, G8 / SC-16 | `0021` tests DST for its own date maths (`add_local_days`, `add_working_days`); valid-time and daily-counter DST cases are still missing |
| **P1b quick 👍/👎 feedback rule** | F21, F26, OQ-GAP-15 | Server-gated: the caller must be a verified redeemer whose redemption was not reversed, i.e. `exists(select 1 from public.redemptions where user_id = auth.uid() and offer_id = p_offer and reversed_at is null)`, and **one rating per redemption** (unique on the redemption). Not built: P1b |
| Waitlist launch-alert sender and opt-in capture | F29, Flow 27 | The guest Edge Function and the signed-in client must write a `consent_records` row (`document = 'waitlist'`, `waitlist_id`) only when the unticked box is ticked; the sender must filter on `private.waitlist_alert_opted_in(id)` and address signed-in entries (which carry no email, see `waitlist_own_insert`) at `profiles.login_email`. Waitlist entries are not yet in `svc_export_user_data`. **Closed in Stage G (`0022`):** `svc_waitlist_join` writes the consent row only when ticked, `admin_send_waitlist_launch_alert` queues `waitlist.launch_alert` for opted-in entries, and the export includes waitlist entries |
| `analytics_opt_in` consent record | D59, STU-83 | The trigger stamps `analytics_opt_in_at`; decide whether the toggle should go through an RPC that also writes `consent_records` (`analytics`). **Closed in Stage G (`0022`):** `set_analytics_consent` writes the row; direct writes are refused by `consent_server_only` |
| Privacy complaint own-read | D58, INF-46, ADM-73 | `svc_submit_privacy_complaint` exists (`0021`). Still to decide whether complainants can read their own complaint and outcome in the app (today: admins only) |
| Launch date moves | D28, OQ-GAP-16 | Shift `subscriptions.year1_start_at` / `year1_end_at`, the Guarantee Date and the Stripe schedule, append to `cities.published_launch_history`, and flag the >60-day refund (`fp.launch_delay_refund_days`). **Closed in Stage G (`0022`):** `admin_set_city_launch_date`, `private.billing_schedule_shifts`, `fp_refund_eligibility` |
| Delayed-launch refund | BP-105, ADM-75 | RPCs not written (Stage G). Marketing opt-out, appeals, complaints and closure RPCs exist (`0017`, `0021`) |

**Closed in Stage F (`0021`):** `redeem.location_max_age_s` (enforced by `redeem-swipe`; `location_stale`
was already catalogued), `analytics_id` protection on `profiles` and `business_users` and its return from
`svc_prepare_account_deletion`, the three Mirror kill switches (the five PostHog-only flags are not Mirror
flags and stay out of `public.feature_flags`), the appeals RPCs (window from `appeals.window_days`,
`reply_due_at` in working days, one open appeal per subject), the day-21 complaint alert through
`private.enqueue`, the marketing opt-out RPC and the `billing_reconcile` wrapper.

**Local testing prerequisite:** the pgTAP tests need the six Vault secrets to exist. A local-only file,
[`supabase/seed/local_vault.sql`](../seed/local_vault.sql), creates dummy values; it is wired into
`supabase/config.jsonc` (`db.seed.sql_paths`), so every `supabase db reset` seeds them.
