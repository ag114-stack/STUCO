# Migrations: developer notes

> Source: STUCO P1 database design, Parts 1–6 (`_import/STUCO Documentation.md`), plus the
> API and Edge Function spec §14. Non-SQL prose only; the SQL itself is in the files in this folder.

These notes go with the SQL in this folder. The ERD, design notes and retention summary live in
[`docs/architecture/database.md`](../../docs/architecture/database.md). The guardrails for every
migration and Edge Function are in [`supabase/CLAUDE.md`](../CLAUDE.md). This file does not repeat SQL.

---

## 1. Status and honest caveat

**These migrations have never been executed.** They were written by hand across seven design
replies and imported into the repo verbatim (apart from the edits listed in §5).

> **Honest caveat:** this is a large amount of SQL written without being executed. The tests are
> there to find the mistakes. Plan a few days of "make the migrations and tests run green" before
> treating the schema as finished.

Before writing any app code:

| ✓ | Step |
| ----- | ----- |
| ☐ | Apply **all migrations in order** on a fresh local project: `supabase db reset`. Fix anything that fails before writing app code |
| ☐ | Run `supabase test db`. All tests must pass. Expect a few small fixes: these files were written by hand and have never been run |
| ☐ | Run the concurrency script and confirm exactly 50 redemptions |
| ☐ | Work through every ⚠️ item in §8 (Realtime send, Vault, token hook, pg_net, Bath domains and coordinates) |
| ☐ | Add the deletion-ledger step to the backup and restore runbook |
| ☐ | Confirm rule R1 (which methods each offer type accepts) and the 5-character member code with the UI/UX lead |
| ☐ | Have a lawyer and an accountant review the retention table |
| ☐ | Check `private.f_unaccent` works in the generated column and index expressions on your Postgres version (it should on 15+) |
| ☐ | Check the migration role is `postgres`, so the default privileges in 0001 apply |
| ☐ | Run `supabase db lint`, then regenerate types: `pnpm --filter @stuco/api gen:types` (writes `packages/api/supabase/types.ts`), as `supabase/CLAUDE.md` §7 requires |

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
| `0009_messaging_audit.sql` | `0009_messaging_audit.sql` | Notification framework (built, mostly off), audit log, content versions | 2 | — |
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
| `0017_api_support.sql` (planned in API spec §14) | *(not yet written)* | See §10 | — | Must take the next free number: **`0020_api_support.sql`** |
| `tests/database/*.sql` | `supabase/tests/database/*.sql` | pgTAP tests `00000`–`09` | 5b, 6 | — |
| `scripts/concurrency_first_n.sh` | `supabase/tests/load/concurrency_first_n.sh` | Load test for limited offers | 5b | Kept with the other tests |

---

## 3. Apply order and deployment rule

Apply in numeric order: `0001` → `0019`. `supabase db reset` does this locally.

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
- `0016` replaces `undo_action` from `0013`; `0017` replaces `private.loyalty_active` (C22) and
  `public.set_offer_paused` (C21) from `0013`/`0014`. Later files win, so keep the order.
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

Also raised: `undo_after_newer_stamps` (`0016`, C18). Planned for `0020`: `location_stale` (API
spec §2.5, G8).

### Settings keys (seeded in `0019_seed_reference.sql`)

Core RPCs (`0013`):

`redeem.accuracy_max_m` (50) · `redeem.allowance_cap_m` (20) · `redeem.unconfirmed_cap_m` (200) · `devices.verified_max` (2) · `devices.member_max` (5) · `partner.rate_minor` (10) · `partner.bonus_100_minor` (500) · `partner.bonus_500_minor` (2000) · `partner.hold_days` (14) · `verify.max_attempts` (5) · `verify.validity_months` (12) · `scan.session_minutes` (2) · `scan.max_actions` (10)

Discovery and workflow (`0014`):

`plan.free_live_offers` (1) · `feed.here_accuracy_max_m` (100) · `map.cluster_threshold` (2000) · `cases.business_reply_hours` (48) · `strikes.window_days` (30) · `strikes.pause_threshold` (3) · `strikes.review_window_days` (90) · `strikes.review_threshold` (2)

Cron (`0015`): `retention.inbox_months` (12, decision J4).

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

Checklist: remove any app code that reads `verifications.code_hash` (now in
`private.verification_codes`, C11); the admin UI for internal notes uses `internal_notes` (C12);
`business-signup` sets `team_members.accepted_at = now()` for the founding owner, otherwise the
owner has no access.

⚠️ To verify on your Supabase project:

1. The access-token hook works as `SECURITY DEFINER` when owned by `postgres`, and is enabled in Auth → Hooks.
2. `postgres` can bypass RLS as the owner of the tables (needed by the `SECURITY DEFINER` helpers and RPCs). This is the Supabase default, but confirm it.
3. The `alter default privileges for role postgres …` line matches the role your migrations run as.
4. The security linter's "security definer view" warnings on `v_public_*` are expected. Record them as accepted in an ADR.

### 0013 (core RPCs; design name 0013a)

| Topic | Note |
| ----- | ----- |
| **Load test (§13)** | Fire 300 `redeem_offer` calls in 60 s on one offer with `total_quantity = 50`. Pass means exactly 50 redemptions, `redeemed_count = 50`, status `sold_out`, and no deadlocks. `supabase/tests/load/concurrency_first_n.sh` does this locally; use k6 for a remote run |
| **Never catch around counters** | The only `EXCEPTION` blocks are in `broadcast` and `svc_consume_qr_token`, and neither touches counters |
| **First-visit across offers** | Two different first-visit offers at the same business are serialised by the advisory lock, and the partial unique index `redemptions_first_visit_uq` is the final safeguard |
| **Undo deletes empty overflow cards** | The deletion is recorded in `audit_log` first, and only removes stamps from the action being undone. (The `undo_action` in this file is superseded by `0016`.) |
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
| J4 | In-app inbox messages are kept for **12 months** (setting `retention.inbox_months`). D50 doesn't cover this | Keeps the inbox tidy |
| J5 | **Invoices, payouts and partner earnings are never deleted** by the retention job | UK record-keeping rules for tax may require keeping them for several years. ⚠️ Check with an accountant |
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

### 0016 (fixes and privacy)

- C17–C20 (see §4). The deletion ledger must be re-applied after any backup restore: add that step
  to the backup and restore runbook.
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
- Not covered: admin-branch-move / merge (ADM-70), see §10.

### 0018 (analytics ids)

- Staff devices use `'staff_' || staff_devices.id` (device, not a person).
- Apps read their own `analytics_id` through existing RLS (own row). Edge Functions look it up
  with the service role. Never send auth IDs to PostHog.

### 0019 (seed)

- Reference data for all environments. Production-specific values are marked ⚠️ in the file
  (Bath domains, campus coordinates); check them before launch.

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

`00000_setup.sql` **commits**, unlike the others, so the helpers exist for every later file.
Every other file runs inside `begin; … rollback`. `tests.new_user(null)` creates the staff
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
| `0020_api_support.sql` (named `0017_api_support.sql` in the API spec §14) | Not yet written. See below |
| Running every migration and test green on a fresh project | Developer, before building any app code |

### `0020_api_support.sql`

The contents (new RPCs, schema changes, seed rows, error code) are specified in
[docs/api/edge-functions-part-3.md §14](../../docs/api/edge-functions-part-3.md), which is the single source
of truth. Note: `submit_punch_card_template` and `admin_mark_payout_paid` already exist in `0017`; check
whether the API spec's versions replace or extend them before writing `0020`. Any new `public` table in
`0020` must enable RLS **in that file**: the loop in `0012_rls.sql` only covers tables that existed when it ran.

### Found during the import audit (carry into `0020` or later)

These come from instructions in the source documents that no migration yet satisfies. None were applied
during import because they need new SQL, not a copy.

| Item | Source | Notes |
| ----- | ----- | ----- |
| `private.resend_events` table for Resend webhook idempotency | API Appendix A8 | Not in any migration |
| Notification types `branch.moved`, `branch.status`, `team.removed`, `billing.plan_ending`, `billing.choose_free`, `admin.signout_all` | API Appendix A checklist | Not seeded |
| `business.invite` vs `team.invite` | API §14.3 | `0017` already seeds and uses `team.invite`; decide which name wins and fix the spec or the seed |
| Setting `redeem.location_max_age_s = 60` and error `location_stale` | API §14.3, G8 | The server does not yet apply the 60 s location-age rule |
| Cron jobs `billing_reconcile`, `partner_statements`, `acting_owner_reminders` (and nightly Stripe reconciliation, G5) | API Appendix A1, test plan 3 | No `job_` wrappers or schedules |
| `analytics_id` protected from client updates; returned by `svc_prepare_account_deletion` so PostHog persons can be deleted | Analytics §8 privacy checklist | Not in the `profiles` / `business_users` protected-column lists |
| Mirror kill-switch flags `kill_swipe_redemption`, `kill_code_reveal`, `kill_affiliate` (+ 5 PostHog-only flags) | Analytics §7 | Not in `0019`. Add in a new migration, not by editing `0019` |
| `svc_close_business(p_actor, p_business)` | Test plan 2, G1 | Not written |
| Geofence boundary tests SC-2-2a/b/c against `svc_geofence_result` | Test plan 4 (correction to test plan 3) | The SQL returns `unconfirmed` for 36 m at 25 m accuracy, but the test plan expects "Too far". Decide which is right |
| Daylight-saving tests for valid times and daily counters | Test plan 3, G8 / SC-16 | No DST cases yet |
| `last_owner` block on account deletion | Flow 26 gap | Not in the DB design |
| Legal pack cron jobs (partner referral decouple, budget queue expiry, reward grace expiry) | Legal pack technical gates | Only if confirmed; use `0021+` |
| Clamp `retention.location_hours` to ≤ 24 | `supabase/CLAUDE.md` §6 | Today it is a super-admin-editable setting with no cap |

**Local testing prerequisite:** the pgTAP tests need the six Vault secrets to exist. A local-only file,
[`supabase/seed/local_vault.sql`](../seed/local_vault.sql), creates dummy values; wire it into
`config.toml` (`[db.seed] sql_paths`) after running `supabase init`.
