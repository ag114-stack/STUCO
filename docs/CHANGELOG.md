# Changelog

All notable changes to the STUCO repository. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Releases are named by stage until the
first deployed version. Detail lives in the files linked; this log only points at it.

## [Unreleased]

Nothing yet.

## [Sign-off follow-up] – 2026-12-09

The founder's five follow-up rulings on the questions the backend sign-off raised, and the fixes from
an independent security and correctness audit of Stage G and `0023`, in migration
`0024_security_fixes.sql` (forward-only; `0001`–`0023` untouched). No UI was built.

### Changed

- **18+ offers** are hidden from `v_public_offers` (and so `v_public_offer_branches`) for anyone who is
  not a signed-in adult, so public web pages never advertise them to under-18s (D80 amended, CAP Code
  D60, OQ-GAP-117). App feeds for verified adults are unchanged.
- **Guest waitlist retention:** an unconverted guest entry with no known city, or for a city with no
  launch date, is deleted 365 days after sign-up unless opted in to general updates; new setting
  `retention.waitlist_guest_days_no_launch` (365, a ceiling enforced by a CHECK) (D78 amended,
  OQ-LEG-14). `@stuco/core` has 134 settings.
- **`waitlist-join`** accepts an optional `general_updates_opt_in` (boolean, default `false`) and
  `svc_waitlist_join` records it (OQ-GAP-115).
- API Appendix A6 `admin-set-plan` roles aligned with Part 3: `super_admin` and `finance` (OQ-GAP-116).
- The domain-approval "You can verify now" message is **P1b**; the founder emails requesters by hand at
  launch (OQ-GAP-114).
- PRQ v11.3: STU-34 moves to In Progress; STU-34, STU-36, ADM-24, ADM-37, ADM-41, BP-07 and PTR-16
  acceptance text amended. D47, D77, D78, D80 and D81 amended. OQ-GAP-114–117 and OQ-LEG-14 closed.
- pgTAP `18_security_fixes.test.sql` (54 tests; 19 files and 1,974 tests in all);
  `17_backend_signoff.test.sql` updated for the new view and purge result.

### Security

Audit of auth, RLS and grants, QR and redemption counting, webhooks and billing, consent and privacy,
and deletion and retention ([migrations README §8 (0024)](../supabase/migrations/README.md)). Five
defects found, all in `0023` functions, each fixed with a pgTAP regression test that fails on the
`0023` schema:

- **SF-1** `admin_set_user_status`: a support admin could lift a ban the founder imposed, and could
  suspend (and so sign out) an admin account, including the founder's. Both now need `super_admin`.
- **SF-2** `svc_admin_user_signout`: a support admin could end any admin's sessions. Now `super_admin`
  only for admin accounts.
- **SF-3** `admin_set_plan`: withdrawing a Free business's plan exception left its extra offers live
  with no plan to pay for them. The Free limits are now applied at once.
- **SF-4** partners audit trigger: the D79 erasure wrote the partner's old name into the append-only
  audit log. `name` and `expected_reach` are now redacted like `contact_email` and `social_links`.
- **SF-5** `branch_address_lock`: `address_line2`, `town` and `country_code` of a verified address
  could still be changed by owners and managers. Now locked (D77 widened).

Flagged for the second AI review: the `v_public_offers` age predicate, `job_waitlist_guest_purge`,
`svc_waitlist_join`, `admin_set_user_status`, `svc_admin_user_signout`, `admin_set_plan`, the partners
audit trigger and `tg_branch_address_lock`.

## [Backend sign-off] – 2026-12-09

The six Stage G founder decisions applied and the P1 admin endpoints Stages F and G left out, in
migration `0023_backend_signoff.sql` (forward-only; `0001`–`0022` untouched). Decisions:
**D77–D82** in [product-decisions.md](decisions/product-decisions.md). No UI was built.

### Added

- **`0023_backend_signoff.sql`** ([migrations README §8 (0023)](../supabase/migrations/README.md)).
  - Verified branch addresses are locked for owners and managers: trigger `branch_address_lock`,
    error `branch_address_locked` (403) (D77, OQ-GAP-112).
  - Guest waitlist retention: daily job `waitlist_guest_purge` (03:50 UTC) deletes unconverted guest
    entries 90 days after the requested city launches unless the guest opted in to general updates;
    columns `waitlist.general_updates_opt_in_at` / `general_updates_withdrawn_at`; setting
    `retention.waitlist_guest_days_after_launch` (D78, OQ-LEG-13).
  - `svc_erase_partner_account` for the manual partner-only deletion, with the new
    [runbook](runbooks/partner-account-deletion.md) and PRQ **PTR-16** (D79, OQ-GAP-111).
  - 18+ offers stay in `v_public_offers` with their flag; age is enforced at redemption (D80,
    OQ-GAP-113; a view comment only).
  - P1 admin RPCs (D81, OQ-SCOPE-25): `admin_get_queue`, `admin_get_cases`, `admin_search_students`,
    `admin_set_user_status`, `admin_set_verification`, `admin_resolve_domain_request`,
    `admin_platform_stats`, `admin_city_progress`, `admin_set_plan`, `get_billing_summary`,
    `mark_all_notifications_read`, and `svc_admin_user_signout`.
- **Edge Function `admin-user-signout`** (ADM-24) with Deno tests; `config.jsonc` entry
  (`verify_jwt: false`, caller checked in the function, ADR-020 §8).
- pgTAP `17_backend_signoff.test.sql` (162 tests; 18 files and 1,920 tests in all).
- `@stuco/core`: error `branch_address_locked` (158 codes), setting `retention.waitlist_guest_days_after_launch`
  (133), schema `AdminUserSignoutReq` / `AdminUserSignoutRes`.

### Changed

- Rate limits confirmed and locked (D82, OQ-GAP-94): `provisional` removed from the six Stage G rules
  and the "⚠️ To set" markers removed from API Parts 1–2 and Appendix A.
- API Part 3 §10.6, §11, §13.4, §14 and §16.1 and Appendix A6 mark what is built and what is P1b:
  the `admin-moderate`, `admin-edit`, `partner-payout-export`, `affiliate-import`, `admin-partner-decide`
  and Edge `admin-set-plan` wrappers, `admin_finance_stats`, and `mark_alumni`.
- PRQ v11.2: PTR-16 added (424 rows); ADM-02, 18, 24, 32, 37, 41, 57, BP-58, BP-69 and NTF-08 move to
  In Progress; STU-34, STU-36, BP-07 and ADM-41 acceptance text amended.
- D05, D50 and D60 point at D79, D78 and D80. Open questions OQ-GAP-94, 111, 112, 113, OQ-LEG-13 and
  OQ-SCOPE-25 are closed; OQ-LEG-14 and OQ-GAP-114–117 are raised.

### Security

Touches RLS-adjacent triggers, consent and deletion, and admin writes: each ships with pgTAP or Deno
tests and is flagged for the second AI review (the address-lock trigger, `job_waitlist_guest_purge`,
`svc_erase_partner_account`, `admin_set_user_status`, `admin_set_plan`, `svc_admin_user_signout`).

## [Stage G] – 2026-12-09: backend completion

The Stage G backend from [founder decisions](decisions/2026-12-08-founder-decisions.md) §4 and §6:
migration `0022_stage_g_support.sql`, 20 new Edge Functions, and the `_shared`, `@stuco/core` and
`@stuco/api` changes. Third-party services are mocked in tests; nothing is deployed. Decisions:
**[ADR-020](decisions/adr/ADR-020-stage-g-backend-contracts.md)**.

### Added

- **Migration `0022_stage_g_support.sql`** (never deployed; review fixes folded in as sections `17`,
  `37` and `97`). Every object is listed in [migrations README §8 (0022)](../supabase/migrations/README.md).
  - Redemption modes: enum `public.redemption_mode` on offers and businesses (default `both`), the
    ADR-019 backfill and the CHECK `offers_redemption_mode_consistent`; `swipe_not_allowed`; the
    per-branch daily limit pre-check; training sessions; `svc_undo`, `svc_correct_stamps`,
    `svc_revoke_student_device`, `get_device_today`.
  - Realtime Authorization: five SELECT policies on `realtime.messages` (wallet, device, business,
    admin queue, and `stock:offer` for guests too); no client can send.
  - Business and team: invite channel (`email` / `whatsapp_link`) and the ownership check flag, manager
    invites, `svc_remove_team_member`, admin callers in `svc_add_branch`, `svc_set_branch_status`,
    manual location billing (`svc_queue_branch_billing_manual`, `admin_settle_branch_billing`), admin
    business create and import, `duplicate_offer`, `set_template_paused`, the page loaders
    `get_brand_page`, `get_branch_page`, `get_offer_detail`, and `admin_mark_owner_verified`.
  - Admin and city: `admin_set_city_launch_date` with `fp_refund_eligibility` and the hourly
    `stuco_billing_schedule_shift`, revalidation tags, `svc_recover_owner`, admin data exports and the
    `exports` bucket, the read-only `v_admin_fraud_flags` view, the merged `job_fraud_flags`, UUID-only
    audit request ids, and `admin_restore_version` rules.
  - Students, cases and consent: waitlist join and suggestions (`lead_suggestions`), the ADM-33 launch
    alert, referral attach, `get_my_reports`, `get_business_cases`, `get_business_decisions`, analytics
    opt-in for business and partner users with `set_analytics_consent`, and `p_privacy_version` in
    `svc_profile_bootstrap`.
  - Cron and infrastructure: the broadcast relay for pg_cron jobs, the weekly
    `stuco_staff_user_cleanup`, deadline reminders and escalation (`admin.case_escalated`).
  - Integrations: online and affiliate clicks, media access, encrypted payout details with `method` and
    `last4`, the Resend event ledger and the private `case-attachments` bucket (orphan photos purged).
  - Flags `partner_budget_expiry`, `guarantee_automation` and `location_billing_auto` (P1b, all off),
    four settings, six notification types, and QR setting locks.
- **20 Edge Functions** (each with a header comment and Deno tests): `undo`, `stamp-correct`,
  `student-device-revoke`, `team-remove`, `branch-set-status`, `offer-live-edit`,
  `admin-business-create`, `admin-business-import`, `admin-city-launch-date`, `admin-restore`,
  `admin-owner-recovery`, `data-export` (admin mode), `revalidate-web`, `waitlist-join`,
  `referral-attach`, `places-proxy`, `media-sign`, `affiliate-click`, `resend-webhook`,
  `partner-payout-details`. `cron-dispatch` gains `staff_user_cleanup`, `broadcast_relay` and
  `billing_schedule_shift`.
- **New `_shared` modules:** `realtime`, `sentry`, `revalidate`, `analytics`, `business-caller`,
  `staff-devices`, `csv`, `places`, `cloudinary` and `svix`.
- **`@stuco/core`:** `time` (`Z` timestamps), `domain/redemption-mode.ts`, schemas `admin`, `cases`,
  `discovery`, `growth` and `integrations`, the training QR token and locked QR settings, and the
  Stage G rate limits, flags and settings.
- **pgTAP `16_stage_g_support.test.sql`**, with the integration gates (ADR-020 §16).
- **[ADR-020](decisions/adr/ADR-020-stage-g-backend-contracts.md)**, with a table mapping the build
  references in code comments (R1–R28, G1–G6, the per-stream corrections) to its sections.
- Open questions OQ-VER-37–40, OQ-SCOPE-25, OQ-GAP-84–113 (OQ-GAP-103 closed at once) and OQ-LEG-13
  ([open-questions.md](decisions/open-questions.md)).

### Changed

- **Error catalogue** (INF-49): 157 codes. New: `reauth_required` (403), `payload_too_large` (413),
  `university_email_in_use`, `login_email_in_use`, `swipe_not_allowed`, `branch_location_required`,
  `refund_window_closed`, `owner_unconfirmed`, `referral_already_recorded`, `referral_window_closed`.
  `email_in_use` and `swipe_disabled` are retired, not aliased. `slug_taken`, `already_member`,
  `already_linked`, `already_claimed`, `request_pending`, `already_refunded` and `already_closed` are
  409. API Part 1 §2.10 is now prose only (OQ-GAP-83 closed).
- **Edge harness:** timestamps normalised to `Z`; replays keep their stored status with
  `meta.replayed`; guest idempotency scope (`g1.` keys); 413 for oversized bodies; 403 for stale
  re-authentication; Sentry for 5xx responses; broadcasts only through `_shared/realtime.ts` after the
  RPC (ADR-020 §4–§9).
- **`@stuco/api`:** `invokeEdge` retries an in-progress 409 after 1 s, 2 s and 4 s with the same key;
  `assertPublishableKey` accepts only `sb_publishable_…` keys and legacy anon JWTs; the `brand` query
  key and the decided stale times.
- **Analytics dictionary:** the D69 renames, row splits and closed enums applied with the catalogue
  (analytics-events.md §9a); staff devices never send.
- **Modified functions:** `scan`, `scan-action`, `redeem-swipe`, `reveal-code`, `invite-send`,
  `invite-accept`, `branch-create`, `device-link-create`, `device-revoke`, `business-close`,
  `profile-bootstrap`, `appeal-submit`, `privacy-complaint-submit`, `cron-dispatch` and `notify`.
- **`supabase/config.jsonc`:** the 20 functions use `verify_jwt: false` and check the caller inside
  the function (ADR-020 §8; OQ-VER-40 for the existing 25). Local Vault `edge_base_url` points at Kong
  (OQ-GAP-103).
- **P1b behaviour gated** (ADR-020 §3): the INF-48 and ADM-47 jobs stay scheduled but do nothing while
  their flags are off; a new paid location goes to the admin queue for a manual invoice while
  `location_billing_auto` is off (OQ-SCOPE-23, OQ-SCOPE-24 closed).
- **Decisions:** D11 and D75 reworded to record what `0022` built (no value changed); ADR-019
  consequences point at the P1b flags; OQ-GAP-82, OQ-GAP-83, OQ-GAP-103, OQ-SCOPE-23 and OQ-SCOPE-24
  closed on 2026-12-09.
- **PRQ:** 4 rows set to **Done** (INF-49, INF-10, INF-20, BP-45) and 45 to **In Progress**, as listed
  in [prq/README.md](prq/README.md).
- **Tests**, all passing at the end of the second Stage G review: pgTAP **17 files, 1,758 tests**
  (`16_stage_g_support` 1,098); Deno **911 passed** with **16 DB-gated tests** skipped (all 927 pass
  with `STUCO_DB_TESTS=1`); Vitest **`@stuco/core` 589**, **`@stuco/api` 75**, **`@stuco/config` 64**;
  `supabase db lint --fail-on error` clean; `packages/api/supabase/types.ts` regenerated.

### Fixed

Stage G security review (25 findings; 24 fixed, one recorded as OQ-LEG-13):

- **Public views were writable** (pre-existing since `0012`): any signed-in session, including an
  anonymous one, could UPDATE, INSERT or DELETE businesses, cities, events and affiliate offers
  through the auto-updatable public views. Clients now hold only SELECT on every public view and
  materialised view (ADR-020 §18).
- Owner recovery left the password and any pending email change in place; it now clears them and every
  recovery token, passkey and recovery code.
- A removed co-owner's unused invites stayed valid; they are revoked, and acceptance re-checks the
  sender.
- Per-business rate limits were counted before authorisation, so anyone could lock owners out of
  `team-remove`, `branch-set-status` and `invite-send`.
- A manager who was also an admin could revoke devices outside their branches without MFA
  (`svc_revoke_device` gains `p_as_admin`).
- A legacy-shaped live edit or restore could turn a `staff_scan` or `code` offer into `both`.
- A `per_branch` offer with `total_quantity` failed with a raw CHECK error after N redemptions.
- Undoing a first-ever redemption lost the partner's first-redemption earning for good.
- Reactivating a paid branch was never billed when its slot had been reused; a retry after a 5xx also
  skipped the billing.
- Launch-date schedule shifts: a reused Stripe idempotency key, a stale outcome closing a newer move,
  and a schedule recorded after a move were all mishandled (per-row `generation`, read-back check).
- The waitlist launch alert checked marketing consent instead of the waitlist consent; a guest's email
  stayed in failed messages; linked guest consents were invisible to the student and the export.
- `profile-bootstrap` refused sign-up for a badly formatted partner code (founder decisions §2.4).
- A typed waitlist city name reached PostHog; it is now the stored city name or `other`.
- Account deletion failed on NO ACTION foreign keys to `auth.users` (now SET NULL or CASCADE); a
  personal partner's bank details and an admin export file survived deletion.
- Every maintenance 503 was sent to Sentry.
- The P1b owner approval of manager content could be switched on without its flag.
- Appeals notified no admin (new `admin.appeal_received`).

Second review (17 findings, two of them the same issue; 15 fixed, partner-only account deletion
recorded as OQ-GAP-111; ADR-020 §21):

- A student could PATCH their own date of birth and unlock 18+ offers; `date_of_birth`,
  `last_active_at` and `inactive_warned_at` are now server-only.
- `get_offer_detail` returned 18+ deal pages to guests and under-18s; it now answers `not_found`
  (the public view is OQ-GAP-113).
- Anyone with the publishable key could broadcast fake stock or sold-out events on the public
  `stock:offer:{id}` channel; it is now private and receive-only, and Realtime public access is off.
- Revoking a staff device erased which redemptions it made; the device row now survives its Auth user.
- A deactivated branch's open billing claim let another live branch go unbilled; a waiver made a paid
  branch be re-claimed; a re-opened claim reused the first charge's Stripe keys and could be recorded
  paid with no money taken (new `claim_no` in every location key).
- A stale launch-date schedule pass could write an older date over a newer move in Stripe (new
  `svc_begin_schedule_shift` lease).
- An owner could PATCH any Google place id onto their branch and block admin create and import for the
  real business (owner address edits are OQ-GAP-112).
- U+0000 in any free-text field gave 500 and a Sentry event; it is now 422 `validation_failed`.
- First-ever partner bookkeeping raced with a redemption at another business, and stamp undo raced with
  a reward redemption; both now take the missing locks.
- An admin export landing after account deletion survived in Storage; guest waitlist entries under the
  person's own email survived deletion and were missing from the export; a withdrawn launch alert was
  still sent when another waitlist entry was opted in.

### Security

Needs the second AI review (CLAUDE.md Rule 0). Each item shipped with pgTAP or Deno tests:

- **Auth:** owner recovery (`svc_recover_owner`, `admin-owner-recovery`); `reauth_required`;
  `assertPublishableKey`; `verify_jwt: false` on the 20 Stage G functions and their in-function caller
  checks; admin callers in `svc_add_branch`, `branch-create`, `branch-set-status`; managers on device
  functions and `device-revoke` `p_as_admin`; invites, the WhatsApp claim mismatch and
  `admin_mark_owner_verified`; `team-remove`; guest idempotency isolation; the appeal manager scope.
- **RLS:** read-only public views; Realtime Authorization policies, including the private
  `stock:offer` channel; analytics consent guards on `profiles`, `business_users` and `partner_users`;
  the reporter `cases_read` branch (OQ-GAP-92); the server-only `profiles` and `branches` columns.
- **QR signing:** the CHECK-locked QR settings and the training QR path in `scan` / `scan-action`.
- **Redemption counting:** `redeem_offer` modes, `offer_block_reason`, `undo` and `reverse_redemption`,
  `svc_correct_stamps`, training never counted, `svc_online_offer_click`, `svc_geofence_result`
  (mocked location never blocks).
- **Billing and webhooks:** the launch-date schedule shift and its lease, manual location billing
  claims, waivers, per-claim Stripe keys and branch reactivation billing; the `resend-webhook` Svix
  signature on the raw body.
- **Consent:** waitlist consent rows and the launch alert, `set_analytics_consent`, the privacy
  version, `_shared/analytics.ts`, Resend complaint withdrawal.
- **Deletion:** the staff-user clean-up (deletes Auth users, keeps device rows), foreign keys to
  `auth.users`, partner data, export files and guest waitlist entries on account deletion, data-export
  expiry, the orphan photo purge.
- **Privacy:** Sentry scrubbing, encrypted payout details (only `method` and `last4` returned).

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
