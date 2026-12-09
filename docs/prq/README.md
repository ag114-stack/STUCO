# Product requirements (PRQ)

> Source: STUCO - PRQ - README.csv, amended by the Stage C legal and product update (2026-12-07) and the [founder decisions of 2026-12-08](../decisions/2026-12-08-founder-decisions.md) (§5).

**Version:** PRQ v11.3 (sign-off follow-up, 2026-12-09, `0024`; no row added) · matches the [founder decisions of 2026-12-08](../decisions/2026-12-08-founder-decisions.md) and Feature Specification v3.0 as amended by Stage C · replaces all earlier versions. Launch scope for every P1 row (IN, P1b or OUT) is set by [bath-lite-scope.md v2](../product/bath-lite-scope.md).

## Status rule

Every row is Not Started unless it is marked In Progress, Done or Cancelled. Cancelled rows are kept so IDs don't change. A row moves to In Progress, and later Done, inside the PR that implements it. **Done** is used only when every acceptance criterion is met by what is built and tested; a row whose backend is complete but whose app, portal or admin screen is not stays **In Progress**.

Sign-off follow-up (`0024_security_fixes.sql`, 2026-12-09; the five follow-up rulings and the security audit fixes SF-1 to SF-5). **STU-34** moves to **In Progress**: every server read now hides 18+ offers from guests and under-18s, the public view included (OQ-GAP-117); screens outstanding. **Acceptance text changed** (Status kept): STU-36 (365-day ceiling, OQ-LEG-14; general-updates opt-in recorded, OQ-GAP-115), ADM-24 (super_admin only for bans and admin accounts), ADM-37 (the "You can verify now" message is P1b, OQ-GAP-114), ADM-41 (exception withdrawal applies Free limits; super_admin and finance, OQ-GAP-116), BP-07 (whole address locked), PTR-16 (no name in the audit trail).

Backend sign-off (`0023_backend_signoff.sql`, 2026-12-09; D77–D82). **PTR-16** appended (In Progress: the manual erasure is built, self-service is P1b). **In Progress** with their backend built, screens outstanding: ADM-02 (`admin_get_queue`), ADM-18 (`admin_get_cases`), ADM-24 (`admin_search_students`, `admin_set_user_status`, `admin_set_verification`, `admin-user-signout`), ADM-32 (`admin_city_progress`), ADM-37 (`admin_resolve_domain_request`), ADM-41 (`admin_set_plan`), ADM-57 (`admin_platform_stats`), BP-58 and BP-69 (`get_billing_summary`), NTF-08 (`mark_all_notifications_read`). **Acceptance text changed** (Status kept): STU-34 (18+ rules, D80), STU-36 (guest retention, D78), BP-07 (address lock, D77). **Not built, P1b (D81):** the `admin-moderate`, `admin-edit`, `partner-payout-export`, `affiliate-import` and `admin-partner-decide` wrappers, `admin_finance_stats` (ADM-60), Pro by hand and Stripe sync in ADM-41.

Stage G (backend completion: `0022_stage_g_support.sql` and 20 Edge Functions, 2026-12-09; [ADR-020](../decisions/adr/ADR-020-stage-g-backend-contracts.md)). 4 rows set to **Done** and 45 to **In Progress**; INF-20 and INF-49 move from In Progress to Done.

**Done** (pure backend rows, fully built and tested):

| ID | Requirement | What is built |
| ----- | ----- | ----- |
| INF-49 | Error catalogue, shared Edge harness and health check | 157 codes in `errors.ts` and API Part 1 §2 (drift-tested both ways), copy or a presentation for every code (`{min_age}`, `{max}`, `{days}` filled from `details`), the founder decisions §3.1 codes, retired codes listed, 413 and 403 statuses; the `_shared` harness and `health` from Stages E–F. The founder reviews the copy before launch (OQ-GAP-39) |
| INF-10 | Affiliate tracking | `affiliate-click`: `svc_affiliate_click` issues the click id; `svc_online_offer_click` for online offers; `kill_affiliate` switch |
| INF-20 | Deletion and export | Deletion end to end (Stage F) plus the admin `data-export` (24-hour signed link, `exports` bucket, removed at expiry and on account deletion). Self-service export is P1b (OQ-SCOPE-20) |
| BP-45 | 48-hour reply deadline | `job_case_deadlines`: reminders at 24 h and 4 h before the deadline, escalation with an audit row, `admin.case_escalated` emails and the `admin:queue` relay broadcast |

**In Progress** (backend built and tested; screens or other parts still to build):

| ID | Requirement | What is built | Still to do |
| ----- | ----- | ----- | ----- |
| STU-05 | Referral code | `referral-attach` (once, within 7 days, never changed); `profile-bootstrap` drops a badly formatted code instead of refusing sign-up | Web and app screens, attribution notice |
| STU-36 | Waitlist | `waitlist-join` (guests with CAPTCHA, explicit unticked launch-alert opt-in logged in `consent_records`) | Web and app screens; guest retention is 90 days after the city launches, or 365 days after sign-up when no launch reaches the entry (D78, OQ-LEG-14); the optional general-updates opt-in is recorded (OQ-GAP-115, `0024`) |
| STU-37 | Suggest a business | `waitlist-join` `suggest`, merged by place id (`lead_suggestions`) | App and web screens |
| STU-38 | Brands & Online | `affiliate-click` (tracked links) | Brands & Online screens and disclosures |
| STU-39 | Deal page | Page loader `get_offer_detail` | App and web deal page |
| STU-40 | Brand page, or combined page for one location | Page loader `get_brand_page` | App and web brand page |
| STU-58 | Report an issue | `report-create` (Stage F); `media-sign` case photos into the private `case-attachments` bucket, orphan photos purged | App and web report screens |
| STU-60 | My reports | `get_my_reports` | App screen |
| STU-71 | Branch page | Page loader `get_branch_page` | App and web branch page |
| STU-83 | In-app analytics opt-in control | `set_analytics_consent` (logged in `consent_records`; direct writes refused), consent-gated `_shared/analytics.ts` | Settings toggle, sign-up opt-in, PostHog start-up in the apps |
| BP-06 | Find on Google Maps | `places-proxy` autocomplete and details (anonymous wizard sessions allowed) | Portal wizard step |
| BP-07 | Enter details by hand | `places-proxy` for the map pin; `branch_location_required` for a branch without coordinates | Portal manual-entry form |
| BP-17 | Profile filled in from Google | `places-proxy` details mapped to the branch fields | Portal pre-fill |
| BP-18 | Brand profile editor | `media-sign` signed Cloudinary uploads (brand images owner only) | Portal editor and cropper |
| BP-24 | Roles and which tool each uses | Manager invites, `team-remove`, manager scope on devices, content and appeals; staff devices refused by every new business function | Portal and app screens |
| BP-25 | Invite managers | `invite-send` `manager` kind (all or chosen branches, 7 days), `invite-accept` | Portal team screens |
| BP-27 | How staff check it | `redemption_mode` on offers and businesses (default `both`); `swipe_not_allowed` | Portal method picker |
| BP-32 | Overall and per-branch limits | Per-branch daily limit pre-check in `offer_block_reason` (`daily_limit_branch`) on top of the enforcement in `redeem_offer` | Portal limit fields |
| BP-39 | Editing a live offer | `offer-live-edit` (version check, review of text and image changes, `end_now`) | Portal and app screens |
| BP-78 | Managers create content for their branches | Manager branch scope in the content RPCs; `team-remove` keeps their content | Portal and app branch picker |
| BP-81 | Created by and edited by | `created_by` / `last_edited_by` recorded by the server and kept (set to null) when the person is deleted | "Created by me" filter in the portal |
| BP-91 | Reuse and copy to other branches | `duplicate_offer` (within the caller's scope, `p_client_ref`) | Portal and app screens |
| BP-95 | Manual stamp corrections | `stamp-correct` (reason required, audited) | Portal and app screens |
| BA-14 | Undo | `undo` (`svc_undo`, within the undo window) | Business app button |
| BA-16 | Today's activity | `get_device_today` (per device, or per branch for owner and manager phones) | Business app screen |
| BA-18 | Training mode | Test QR in `scan` / `scan-action` (`svc_training_action`; never counted) | Business app screen |
| BA-20 | Quick changes | `set_offer_paused`, `set_template_paused`, end through `offer-live-edit`; owner any branch, manager own branches, staff never | Business app screen |
| BA-22 | Issues inbox | `get_business_cases` (the caller's branches) and `get_business_decisions` | Business app screen |
| BA-29 | Correct stamps | `stamp-correct` | Business app screen |
| BA-32 | Business app analytics opt-in | `business_users.analytics_opt_in`, `set_analytics_consent('business', …)` logged in `consent_records`; staff devices never send | Business app toggle |
| ADM-07 | Version history | `admin-restore` (`admin_restore_version`) | Admin screen |
| ADM-26 | Create profiles and claim invites | `admin-business-create`, `admin-business-import` (inline CSV, dry run) | Admin screens |
| ADM-27 | Ownership checks | WhatsApp claim flag (`ownership_check_required`) and `admin_mark_owner_verified` | Admin screen |
| ADM-29 | Leads list | `lead_suggestions` and suggestion counts on `leads` | Admin screen |
| ADM-31 | City status and Student Guarantee | `admin-city-launch-date` and the hourly `billing_schedule_shift` job (Year 1 and the Guarantee Date shift) | Admin screen |
| ADM-33 | Waitlists | `admin_send_waitlist_launch_alert` and the `waitlist.launch_alert` email (opted-in entries only) | Admin screen; notified only after delivery (OQ-GAP-105) |
| ADM-47 | Apply the Student Guarantee (P1b) | Job and `guarantee_extend` built and tested, behind `guarantee_automation` (default off) | Switch on in P1b; manual at launch |
| ADM-66 | Online offer manager | Click ids and online clicks recorded; clicks anonymised after 36 months (`0015`) | Admin screen; the CSV import is the RPC `admin_affiliate_import` (the `affiliate-import` Edge wrapper is P1b, D81) |
| ADM-69 | Add branches | Admin `branch-create` (aal2 super_admin or sales) and the `branch.added_by_stuco` email to owners | Admin screen |
| ADM-76 | Locked-out owner recovery | `admin-owner-recovery` (super_admin, aal2; clears login methods and sessions, audited); runbook §9.8 | Admin screen; staging check (OQ-VER-38) |
| INF-17 | Cookie banner | Business and partner analytics opt-in columns and `set_analytics_consent` (the consent store for the portal and partner pages) | The banner itself (web stage) |
| INF-24 | Images | `media-sign`: signed Cloudinary uploads with server-chosen folder, id and preset | Image host check on saved URLs (OQ-GAP-98) |
| INF-28 | Monitoring and backups | Sentry in `_shared` (zero-dependency, scrubbed, 5xx only) | Uptime monitoring, backups and alerts (D55); staging check (OQ-VER-39) |
| INF-48 | Budget queue expiry (P1b) | Job built and tested, behind `partner_budget_expiry` (default off) | Switch on in P1b |
| PTR-02 | Terms and payout details | `partner-payout-details` (encrypted; reads show `method` and `last4` only) | Partner web form, terms version |

Already In Progress and still In Progress after Stage G, with more built: STU-49 (redemption modes), STU-82 (`student-device-revoke`), BA-03 (managers on device functions), BP-13 (admin business create), BP-21 (`branch-set-status`), BP-104 (decision list and appeal info, admin email), BP-106 (P1b: behind `location_billing_auto`, default off; manual invoice queue), INF-27 (launch-date schedule shift), INF-42 (server capture through `_shared/analytics.ts`). Not changed: ADM-50 (payout details are stored and `admin_payout_export` / `admin_mark_payout_paid` exist; the `partner-payout-export` wrapper is P1b, D81), STU-17 (P1b; `resend-webhook` logs university bounces only), STU-43 and BP-99 (screens and the sign-up choice only), and the NTF rows (the six new notification types extend the `notify` registry of NTF-03).

Founder decisions 2026-12-08 (PRQ v11.1; [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)):

- **New rows:** INF-49 Error catalogue, shared Edge harness and health check (**In Progress**: the harness, catalogue and `health` were built in Stages E–F; full user copy is outstanding) · BA-32 Business app analytics opt-in · ADM-76 Locked-out owner recovery.
- **Acceptance text changed** (Status kept): STU-05, STU-49, BA-07, BA-08, BA-20, BP-27, BP-49, BP-57, BP-99, BP-104, BP-105, ADM-74, ADM-75, INF-17, PTR-01.
- **Phase moves:** STU-69, STU-70 P1b → **P1** · BP-96, BP-97, BP-98, ADM-72, BP-105, BP-106, ADM-75, INF-48 P1 → **P1b** (ADM-47 was already P1b) · ADM-74 → **P1 / P1b** (email workflow at launch, admin screen P1b). BP-106 keeps **In Progress**: the Year 1 extra-location charge built in Stage F is not reverted (OQ-SCOPE-24).
- **Confirmed P1 / IN** (no change to the CSV): BP-24, BP-25, BP-78, BP-81, BP-32, BA-18, BA-20, BA-22, STU-36, STU-37, STU-60, ADM-07, ADM-29, ADM-33, BP-45.
- QA test cases for rows that are not IN are marked **Deferred** in `docs/qa/`, never deleted.

Stage F (P1 Edge Functions and `0021_api_support.sql`, 2026-12-08; [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):

**Done** (pure backend rows, fully built and tested):

| ID | Requirement | What is built |
| ----- | ----- | ----- |
| BA-08 | Check the code is genuine | `scan`: MAC, ±1 window (D10), single-use nonce and `B.` backup key. The criterion text still says "less than 30 s" (OQ-GAP-25) |
| BA-11 | Record the redemption | `scan-action` redeem through `redeem_offer`, idempotent per student |
| INF-02 | QR code service | `@stuco/core/qr` (Stage E), `scan`, and the 60 s single-use staff link code (`device-link-create`, `device-link-claim`) |
| INF-07 | Redemption records | Counted once (per-student key, `idempotency_conflict`), geofence result stored with the redemption |
| INF-43 | Location check service | `svc_geofence_result` with the `redeem.location_max_age_s` check (`location_stale`) in `redeem-swipe` and `reveal-code` |
| NTF-03 | Central notification service | `notify`, the only Resend and Expo Push caller (ESLint guardrail 2) |

**In Progress** (backend built and tested; screens or other parts still to build):

| ID | Requirement | What is built | Still to do |
| ----- | ----- | ----- | ----- |
| STU-01 | Short sign-up flow | `profile-bootstrap` | Student app sign-up screens |
| STU-11 | Verify with a university email | `verify-uni-start`, `verify-uni-confirm` | App and web screens |
| STU-22 | Delete account | `account-delete` (fresh re-authentication, sign out everywhere), `account-delete-cancel`, finalise job | Settings screens; explain cancellation by signing in (OQ-GAP-79) |
| STU-47 | Digital ID (ID QR) | `device-register` and the QR library | ID screen |
| STU-49 | In-store redemption | `redeem-swipe`, `scan` / `scan-action`, `reveal-code` | Student app redemption flow |
| STU-51 | Confirmation screen | Code, server time and `geo_result` returned | The screen |
| STU-82 | Max 2 devices per verified account | `svc_register_device` limit and `revoked` broadcast | Settings device list; `student-device-revoke` (Stage G) |
| BA-02 | Staff join by QR code | `device-link-create`, `device-link-claim` | Business app screens |
| BA-03 | Manage devices | `device-revoke` | App and portal screens |
| BA-07 | Scan offer QR and ID QR | `scan` | Scanner screen, backup code box |
| BA-09 | Show who it is | Badge with first name, tier, university (D04) | Business app screen |
| BA-10 | Choose what to redeem (ID QR) | Scan options with block reasons | Business app screen |
| BA-12 | Add stamps | `scan-action` stamp (linked branch only) | Business app screen |
| BA-13 | Redeem a reward | `scan-action` `redeem_reward`, D31 grace, blocked on closure | Business app screen |
| BA-31 | Several stamps per scan | +n up to the business maximum | Business app screen |
| BP-05 | Sign-up wizard | `business-signup` (owner path), `business-submit`, `get_go_live_checklist` | Portal wizard; acting owner and join brand are LATER (OQ-SCOPE-16) |
| BP-13 | Claim a profile STUCO created | `invite-send` (`claim_business`), `invite-accept` | Claim page; admin business create (Stage G) |
| BP-14 | Go-live checklist | RPC `get_go_live_checklist` | Portal and app screens |
| BP-21 | Manage branches | `branch-create` (owner) with billing | Edit and deactivate (`branch-set-status`, Stage G); portal screens |
| BP-23 | Close the account | `business-close` (re-authentication, Stripe cancelled, email and broadcast) | Portal screen |
| BP-100 | Loyalty switch | `billing-loyalty-toggle` for Founding Partner Year 1 | Pro path (P1b); portal screen |
| BP-103 | Marketing opt-out | RPC `set_business_marketing_opt_out` | Portal toggle |
| BP-104 | Appeal a decision | `appeal-submit` | Portal and app screens |
| BP-106 | Mid-term location changes | Year 1 extra-location charge (`billing-sync`) | Removal (`branch-set-status`, Stage G); Pro proration (P1b) |
| ADM-73 | Privacy complaints register | `svc_submit_privacy_complaint`, day-21 alert | Admin register screens |
| ADM-74 | Appeals review | `appeal-decide` (aal2) | Admin screen |
| INF-06 | Device checks | D06 count in SQL, D07 limit in `svc_register_device` | Installation hash in the apps |
| INF-20 | Deletion and export | Deletion end to end, PostHog ledger, Storage ledger | Admin data export (Stage G, OQ-SCOPE-20) |
| INF-27 | Keep in sync with Stripe | `stripe-webhook` (each event once), schedules, Year 1 additions, Loyalty off, `billing_reconcile` | Removals at renewal and `billing_phase_sync` (P1b / Stage G) |
| INF-45 | Login identities and linking | `auth_email_sync` trigger, `amr` checks | Identity linking UI and Auth configuration (OQ-GAP-65) |
| INF-46 | s. 164A complaints mechanism | `privacy-complaint-submit` | `/legal/privacy-complaint` page |
| PTR-01 | Application | `partner-apply` (18+ gate, Turnstile) | Web form; admin approval by an audited PATCH of `partners` (the `admin-partner-decide` wrapper is P1b, D81) |
| PTR-16 | Partner account deletion | `svc_erase_partner_account` (admin, from an email request), then the Auth user is deleted by hand; payout and earnings records kept 6 years | Runbook; self-service is P1b |
| PTR-14 | Partner 18+ age gate | `age_confirmation_required` in SQL | Web form and the Ad disclosure in the kit |
| PTR-15 | Partner appeals | `appeal-submit`, `appeal-decide` | Partner web and admin screens |

INF-47 and INF-48 (the nightly SQL jobs from Stage C, tested in pgTAP `11_stage_c`) are cited in the Stage F commits, but Stage F did not change them, so their status is unchanged.

In Progress (Stage E, 2026-12-07; INF-02 is Done since Stage F):

| ID | Requirement | What is done | Still to do |
| ----- | ----- | ----- | ----- |
| INF-02 | QR code service | QR token and backup-code library in `packages/core/src/qr` (ADR-016) | The `scan` Edge Function and the staff link code |
| INF-33 | Release process | CI workflows `.github/workflows/ci.yml` and `db-test.yml` | Deploy workflows, EAS and Vercel releases, beta testing |
| INF-42 | List of analytics events | Typed event catalogue, consent gate and privacy guard in `packages/core/src/analytics` | Capture wired into the apps and Edge Functions |

## Phases

| Phase | Meaning |
| ----- | ----- |
| P1 | Bath launch |
| P1b | First term after launch |
| P2 | UK scale and money-making features |
| P3 | International |
| P4 | Future |

## Columns

ID · Spec · Module · Requirement · Platform · Priority · Phase · Status · Acceptance criteria

## Decisions

D01–D82 + D38a ([product-decisions.md](../decisions/product-decisions.md)). D01–D73 are editable in ADM-67 where they hold a value; D74–D76 are API conventions; D77–D82 are the backend sign-off decisions.

## Totals

| Prefix | Rows |
| ----- | ----: |
| STU | 84 |
| BP | 106 |
| BA | 32 |
| ADM | 76 |
| INF | 49 |
| PTR | 16 |
| NTF | 41 |
| INT | 20 |
| **Total** | **424** |

Cancelled rows are included. Each CSV's data-row count (header excluded) must match its prefix.

## Repo rules

- **Never renumber an existing ID.** IDs are permanent; retired requirements are marked Cancelled, not removed or reused.
- **Update `Status` inside the PR that implements the requirement**, not before and not in a separate tidy-up PR.
- **New IDs continue the sequence of their prefix** (`STU`, `BP`, `BA`, `ADM`, `INF`, `PTR`, `NTF`, `INT`).
- **Remove malformed trailing rows** (empty or partial rows left by spreadsheet export) when importing or editing a CSV.

## Import log

| Version | Date | What happened |
| ----- | ----- | ----- |
| v10 | 2026-12-07 | Exported from the PRQ workbook (`_import/STUCO - PRQ.xlsx`) to the eight CSVs: 406 rows. Three malformed trailing rows were dropped: a stray `S` in ADM, a stray `\` in PTR and a stray `S` in NTF |
| v11 | 2026-12-07 | Stage C legal and product update: **14 rows appended** (STU-83–84, BP-103–106, ADM-73–75, INF-46–48, PTR-14–15) and **76 existing rows updated** in place. No ID was renumbered or removed. Details: [CHANGES-v11.md](CHANGES-v11.md) |
| v11.2 | 2026-12-09 | Backend sign-off (D77–D82, `0023`): **1 row appended** (PTR-16 partner account deletion); STU-34, STU-36, BP-07 and ADM-41 acceptance text amended; **10 rows moved to In Progress** with their backend built (ADM-02, 18, 24, 32, 37, 41, 57, BP-58, BP-69, NTF-08). No ID was renumbered |
| v11.3 | 2026-12-09 | Sign-off follow-up (`0024`): STU-34 moved to **In Progress**; STU-34, STU-36, ADM-24, ADM-37, ADM-41, BP-07 and PTR-16 acceptance text amended. No row added, no ID renumbered |
| v11.1 | 2026-12-08 | Founder decisions 2026-12-08 §5: **3 rows appended** (INF-49, BA-32, ADM-76), **15 rows' acceptance criteria updated** in place and **11 phase moves** (STU-69, STU-70 to P1; BP-96, BP-97, BP-98, ADM-72, BP-105, BP-106, ADM-75, INF-48 to P1b; ADM-74 to P1 / P1b). No ID was renumbered or removed, and no Status changed except the new INF-49 row (In Progress). 423 rows |

New in v11: STU-83 analytics opt-in control · STU-84 live-count and affiliate disclosures ·
BP-103 business marketing opt-out · BP-104 business appeals · BP-105 delayed-launch refund request ·
BP-106 mid-term location changes · ADM-73 privacy complaints register · ADM-74 appeals review ·
ADM-75 delayed-launch refund tool · INF-46 s. 164A complaint mechanism · INF-47 referral
decoupling job · INF-48 budget queue expiry job · PTR-14 partner 18+ gate and ASA Ad disclosure ·
PTR-15 partner appeals. BA-13 (redeem reward) is updated, not new.

New in v11.1: INF-49 error catalogue, shared Edge harness and health check · BA-32 Business app
analytics opt-in · ADM-76 locked-out owner recovery.
