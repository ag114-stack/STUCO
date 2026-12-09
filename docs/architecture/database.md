# Database design: ERD, design notes and retention

> Source: STUCO P1 database design, Parts 1–6. This file holds no SQL; the schema is in supabase/migrations/.

## 1. Design notes

| Topic | Decision |
| ----- | ----- |
| Auth | Supabase `auth.users`. Each person or device has a row in one of: `profiles` (students and members), `business_users` (owners and managers), `staff_devices` (anonymous auth users), `admin_users` or `partner_users`. One auth user can be both a student and a business user |
| Staff devices | Each device signs in **anonymously** and is then linked to one branch with the 60 s single-use QR. RLS treats it as a staff device. Since `0022` (Stage G review 2) `staff_devices.auth_user_id` is nullable with `ON DELETE SET NULL`: revoking a device deletes its Auth user but keeps the device row (name, branch, `revoked_at`), and a trigger revokes any device whose Auth user goes, so redemptions, stamps and rewards stay attributable to the device |
| Schemas | `public` is visible to the API and protected by RLS. `private` holds secrets and internal tables and is never exposed through the API: clients get `USAGE` only, with no table grants (C7). `extensions` holds PostGIS, pg_trgm and so on |
| Keys | `uuid` with `gen_random_uuid()`. Short readable codes where people type them (member code, partner code) |
| Money | Integer **minor units** (pence, rappen, paise) plus `currency char(3)` |
| Time | `timestamptz` (UTC) everywhere. Each branch has a `timezone` that valid times and daily limits are worked out in |
| Location | `geography(Point, 4326)` on branches, campuses and events, with a GIST index, plus a geometry GIST index on branches for the map (C4). **Student coordinates are never stored on profiles or redemptions.** Raw swipe coordinates go to a fraud table that is purged every 5 minutes and never kept longer than 24 h (hard cap) |
| Search | `search_tsv` and trigram indexes on unaccented, lower-cased text (C5) |
| Soft delete | `deleted_at` on user-facing content. Hard deletion is done by retention jobs |
| Versioning | `version int`, raised **only when content changes** (C10). Full snapshots go to `content_versions` (0009). Workflow and billing changes go to `audit_log` |
| Audit | Append-only `audit_log`, written by triggers on sensitive tables and directly by RPCs |
| Adjustable values | `settings` (D01–D62 + D38a plus operational keys). `client_visible` marks the ones the apps can read (C13) |
| Writes | Redemptions, stamps, cards, earnings, billing and cases are **written only by `SECURITY DEFINER` RPCs** called from Edge Functions. Clients have no write grants on them |
| Permissions | RLS helpers check tables, not token claims, so removing someone takes effect immediately (ADR-006) |
| Redemption method (`0022`) | `offers.redemption_mode` and `businesses.default_redemption_mode` (`swipe`, `staff_scan`, `both`, `code`; default `both`, D11) are the source of truth. `check_method` keeps the detail (`till_code`, `online_link`, `online_code` for `code`) and a CHECK keeps the two consistent. `allow_swipe` is deprecated and kept in sync by trigger for older readers (ADR-019, OQ-GAP-82) |
| Broadcasts (`0022`) | No function (re)created in `0022` broadcasts from SQL: RPCs return `_broadcasts` for the Edge Function to send after commit, and pg_cron jobs use the relay to `cron-dispatch` (D75). Clients can only **receive** on private channels, through SELECT-only Realtime Authorization policies |
| Consent columns (`0022`) | `analytics_opt_in` on `profiles`, `business_users` and `partner_users` can only be changed through `set_analytics_consent`, which also writes `consent_records`; a direct write fails (42501). Server-side capture reads them through `svc_analytics_identity` |
| Verified branch address (`0023`) | Once the business is owner-confirmed or an admin has checked the address, owners and managers cannot change `address_line1`, `postcode` or `location` by direct update (trigger `branch_address_lock`, error `branch_address_locked`, D77). Admins, Edge Functions and RPCs are unaffected |
| Foreign keys to `auth.users` (`0022`) | Every reference is `ON DELETE CASCADE` or `ON DELETE SET NULL` (none is NO ACTION or RESTRICT; a pgTAP drift guard enforces it), so account deletion and the weekly staff-user clean-up never fail on a foreign key |

## 2. ERD (P1 + P1b, all migrations)

```mermaid
erDiagram
  AUTH_USERS ||--o| PROFILES : "student / member"
  AUTH_USERS ||--o| BUSINESS_USERS : "owner / manager"
  AUTH_USERS ||--o| STAFF_DEVICES : "anonymous device"
  AUTH_USERS ||--o| ADMIN_USERS : admin
  AUTH_USERS ||--o{ PARTNER_USERS : partner
  AUTH_USERS ||--o{ CONSENT_RECORDS : gives
  AUTH_USERS ||--o{ NOTIFICATIONS : receives
  AUTH_USERS ||--o{ NOTIFICATION_PREFERENCES : sets
  AUTH_USERS ||--o{ PRIVACY_COMPLAINTS : "submits (nullable)"
  AUTH_USERS ||--o{ APPEALS : "reviews (admin)"

  PROFILES ||--o{ STUDENT_DEVICES : uses
  STUDENT_DEVICES ||--o| DEVICE_SECRETS : "private"
  PROFILES ||--o{ VERIFICATIONS : has
  VERIFICATIONS ||--o| VERIFICATION_CODES : "private"
  PROFILES }o--o| UNIVERSITIES : studies_at
  PROFILES }o--o| PARTNERS : referred_by
  PROFILES ||--o{ FAVOURITES : saves
  PROFILES ||--o{ FOLLOWS : follows
  PROFILES ||--o{ BUSINESS_MUTES : mutes
  PROFILES ||--o{ REDEMPTIONS : makes
  PROFILES ||--o{ PUNCH_CARDS : holds
  PROFILES ||--o{ REPORTS : submits
  PROFILES ||--o{ EVENT_INTERESTS : interested
  PROFILES ||--o{ WAITLIST : joins
  PROFILES ||--o{ AFFILIATE_CLICKS : clicks
  PROFILES ||--o{ PUSH_TOKENS : "dormant P2"

  CITIES ||--o{ UNIVERSITIES : contains
  UNIVERSITIES ||--o{ UNIVERSITY_DOMAINS : has
  UNIVERSITIES ||--o{ CAMPUSES : has
  CITIES ||--o{ BRANCHES : contains
  CITIES ||--o{ LAUNCH_SCHEDULE : plans
  CITIES ||--o{ PARTNERS : based_in

  CATEGORIES ||--o{ BUSINESSES : classifies
  CATEGORIES ||--o{ QUICK_CREATE_TEMPLATES : groups
  BUSINESSES ||--o{ BRANCHES : has
  BUSINESSES ||--o{ TEAM_MEMBERS : has
  BUSINESS_USERS ||--o{ TEAM_MEMBERS : is
  TEAM_MEMBERS ||--o{ TEAM_MEMBER_BRANCHES : scoped_to
  BRANCHES ||--o{ TEAM_MEMBER_BRANCHES : ""
  BRANCHES ||--o{ STAFF_DEVICES : links

  BUSINESSES ||--o{ OFFERS : publishes
  OFFERS ||--o{ OFFER_BRANCHES : "valid at + branch quantity"
  BRANCHES ||--o{ OFFER_BRANCHES : ""
  OFFERS ||--o{ OFFER_DAILY_COUNTERS : counts
  OFFERS ||--o{ OFFER_VIEWS_DAILY : viewed
  OFFERS ||--o{ REDEMPTIONS : redeemed_as
  BRANCHES ||--o{ REDEMPTIONS : at
  STAFF_DEVICES ||--o{ REDEMPTIONS : confirms
  OFFERS ||--o{ LAUNCH_SCHEDULE : released_by

  BUSINESSES ||--o{ PUNCH_CARD_TEMPLATES : defines
  PUNCH_CARD_TEMPLATES ||--o{ PUNCH_CARD_TEMPLATE_BRANCHES : valid_at
  PUNCH_CARD_TEMPLATES ||--o{ PUNCH_CARDS : instances
  PUNCH_CARDS ||--o{ STAMPS : ledger
  STAFF_DEVICES ||--o{ STAMPS : adds

  BUSINESSES ||--o{ CASES : about
  CASES ||--o{ REPORTS : groups
  CASES ||--o{ CASE_MESSAGES : thread
  CASES ||--o{ STRIKES : may_issue
  BUSINESSES ||--o{ STRIKES : receives

  PARTNERS ||--o{ PARTNER_USERS : managed_by
  PARTNERS ||--o{ REFERRALS : earns
  REFERRALS ||--o{ PARTNER_EARNINGS : generates
  PARTNERS ||--o{ PARTNER_CAMPAIGNS : runs
  PARTNERS ||--o{ PARTNER_PAYOUTS : paid
  PARTNER_PAYOUTS ||--o{ PARTNER_EARNINGS : settles
  PARTNERS ||--o{ APPEALS : "appeals (polymorphic, no FK)"
  BUSINESSES ||--o{ APPEALS : "appeals (polymorphic, no FK)"

  BUSINESSES ||--o{ SUBSCRIPTIONS : pays
  SUBSCRIPTIONS ||--o{ INVOICES : bills
  BUSINESSES ||--o{ BRAND_DEALS : buys
  BRAND_DEALS ||--o{ INVOICES : billed_by

  BUSINESSES ||--o{ EVENTS : hosts
  EVENTS ||--o{ EVENT_BRANCHES : at
  EVENTS ||--o{ EVENT_INTERESTS : ""

  AFFILIATE_OFFERS ||--o{ AFFILIATE_CLICKS : tracked
  NOTIFICATION_TYPES ||--o{ NOTIFICATIONS : typed
  NOTIFICATION_TYPES ||--o{ NOTIFICATION_PREFERENCES : ""
  LEADS }o--o| BUSINESSES : converts_to
  CONTENT_VERSIONS }o--|| OFFERS : "offer_versions view"
```

Not shown, because they stand alone: `settings`, `app_config`, `feature_flags`, `reserved_slugs`, `domain_requests`, `internal_notes`, `audit_log`, `mv_offer_popularity_7d`, and the private operational tables (rate limits, idempotency keys, QR tokens, scan sessions, location samples, message queue and log, job heartbeats, deletion ledger).

## ERD additions (migrations 0006–0010)

```mermaid
erDiagram
  CASES ||--o{ REPORTS : groups
  CASES ||--o{ CASE_MESSAGES : thread
  CASES ||--o{ STRIKES : may_issue
  PARTNERS ||--o{ PARTNER_EARNINGS : accrues
  REFERRALS ||--o{ PARTNER_EARNINGS : generates
  PARTNER_PAYOUTS ||--o{ PARTNER_EARNINGS : settles
  PARTNERS ||--o{ PARTNER_CAMPAIGNS : runs
  BUSINESSES ||--o{ BRAND_DEALS : buys
  BRAND_DEALS ||--o{ INVOICES : billed_by
  PUNCH_CARD_TEMPLATES ||--o{ PUNCH_CARD_TEMPLATE_BRANCHES : valid_at
  PUNCH_CARDS ||--o{ STAMPS : has
  OFFERS ||--o{ OFFER_VIEWS_DAILY : counted
  EVENTS ||--o{ EVENT_BRANCHES : at
  EVENTS ||--o{ EVENT_INTERESTS : interests
  PROFILES ||--o{ BUSINESS_MUTES : mutes
  PROFILES ||--o{ PUSH_TOKENS : "dormant P2"
```

## ERD additions (Stage C: new tables and columns)

Columns added in place to migrations 0001–0009 for D28–D31, D36, D38a, D39, D47, D58 and D59. Only the new columns are shown.

```mermaid
erDiagram
  AUTH_USERS ||--o{ PRIVACY_COMPLAINTS : "submits (nullable)"
  BUSINESSES ||--o{ APPEALS : "appeals (polymorphic)"
  PARTNERS ||--o{ APPEALS : "appeals (polymorphic)"
  CITIES ||--o{ SUBSCRIPTIONS : "Year 1 anchored to launch_at"
  PROFILES }o--o| REFERRALS : "one code, ever"

  PRIVACY_COMPLAINTS {
    uuid id PK
    uuid user_id FK "null for email or signed-out complaints"
    citext email
    text subject
    text body
    timestamptz submitted_at
    timestamptz ack_due_at "submitted plus 30 days (D58)"
    timestamptz acknowledged_at
    text status "received to closed"
    text outcome
    timestamptz resolved_at
    uuid handled_by FK
  }
  APPEALS {
    uuid id PK
    text appellant_type "business or partner"
    uuid appellant_id
    text subject_type "case, strike, auto_pause, earning, partner_suspension"
    uuid subject_id
    timestamptz decision_at
    timestamptz submitted_at "within 14 days of decision_at"
    text body
    uuid reviewer_id FK
    text status "submitted to upheld or overturned"
    text written_reply
    timestamptz decided_at
    timestamptz reply_due_at "10 working days"
  }
  CITIES {
    text student_population_source "HESA citation (D29)"
    timestamptz student_population_locked_at
    jsonb published_launch_history "launch date moves (D28)"
  }
  PROFILES {
    boolean analytics_opt_in "default false (D59)"
    timestamptz analytics_opt_in_at
    timestamptz referral_recorded_at "D38a"
  }
  BUSINESSES {
    boolean marketing_opt_out "BP-103"
    timestamptz marketing_opt_out_at
  }
  PUNCH_CARDS {
    timestamptz reward_grace_until "D31, 30 days"
  }
  PARTNERS {
    boolean age_18_confirmed "must be true (D36)"
    boolean priority_noncash_reward "D39"
  }
  REFERRALS {
    timestamptz decoupled_at "D38a"
  }
  PARTNER_EARNINGS {
    timestamptz converted_at "expired_converted (D39)"
  }
  SUBSCRIPTIONS {
    timestamptz year1_start_at
    timestamptz year1_end_at
    timestamptz published_launch_at_purchase "D28 refund test"
  }
```

## ERD additions (Stage G: migration 0022)

New tables and new columns on existing tables. Only the new columns are shown. Private tables (`private.*`) are never exposed through the API.

```mermaid
erDiagram
  LEADS ||--o{ LEAD_SUGGESTIONS : "merged suggestions"
  AUTH_USERS ||--o{ LEAD_SUGGESTIONS : "suggests (null for guests)"
  SUBSCRIPTIONS ||--o| FP_REFUND_ELIGIBILITY : "D28 refund flag"
  BUSINESSES ||--o{ FP_REFUND_ELIGIBILITY : ""
  CITIES ||--o{ FP_REFUND_ELIGIBILITY : ""
  SUBSCRIPTIONS ||--o| BILLING_SCHEDULE_SHIFTS : "renewal schedule to move"
  BRANCHES ||--o{ TRAINING_SESSIONS : "practice scans"
  STAFF_DEVICES ||--o{ TRAINING_SESSIONS : ""
  PARTNERS ||--o| PARTNER_PAYOUT_DETAILS : "encrypted"

  LEAD_SUGGESTIONS {
    uuid id PK
    uuid lead_id FK
    uuid user_id FK "cascade with the student; null for guests"
    text reason "why you love it, 1 to 500 chars"
    text source "student_app or web"
  }
  FP_REFUND_ELIGIBILITY {
    uuid subscription_id PK
    timestamptz published_launch_at_purchase
    timestamptz launch_at "the move that made it eligible"
    timestamptz window_opens_at "purchase date plus 60 days"
    timestamptz window_closes_at "launch plus 14 days"
    timestamptz cleared_at "a later move undid it"
  }
  BILLING_SCHEDULE_SHIFTS {
    bigint id PK "private"
    uuid subscription_id FK
    text stripe_schedule_id
    text status "pending, done, failed, skipped"
    int generation "bumped on every re-queue"
    text last_error_code "scrubbed code only"
  }
  DATA_EXPORTS {
    uuid id PK "private"
    uuid user_id "no FK on purpose"
    text path "exports/data/user/id.json"
    uuid requested_by "admin, no FK"
    timestamptz ready_at
    timestamptz expires_at "ready plus 24 h"
  }
  TRAINING_SESSIONS {
    uuid id PK "private, never counted"
    uuid scanner_auth_id FK
    smallint actions_used
    jsonb stamps "practice stamps only"
    timestamptz expires_at
  }
  BUSINESS_IMPORT_JOBS {
    uuid id PK "private"
    uuid actor_id FK "set null"
    text file_hash "SHA-256 of the parsed rows"
    boolean dry_run
    jsonb errors "row, field, message; never cell values"
  }
  RESEND_EVENTS {
    text id PK "private, Svix message id"
    text type
    timestamptz processed_at
    text error "scrubbed code only"
  }
  PARTNER_PAYOUT_DETAILS {
    text method "bank, paypal, students_union"
    text last4 "safe to show"
  }
  OFFERS {
    redemption_mode redemption_mode "default both"
  }
  BUSINESSES {
    redemption_mode default_redemption_mode "default both"
    boolean ownership_check_required "WhatsApp claim flag (ADM-27)"
    text ownership_check_reason
    text client_ref "admin-business-create idempotency"
  }
  INVITES {
    text channel "email or whatsapp_link (private)"
    boolean email_mismatch
  }
  BUSINESS_USERS {
    boolean analytics_opt_in "default false (D59)"
    timestamptz analytics_opt_in_at
  }
  PARTNER_USERS {
    boolean analytics_opt_in "default false (D59)"
    timestamptz analytics_opt_in_at
  }
  PUNCH_CARD_TEMPLATES {
    text paused_by "business, stuco or system"
  }
  LEADS {
    int suggestion_count
  }
```

Backend sign-off (`0023`, D77–D82) adds two columns on `waitlist` (`general_updates_opt_in_at`, `general_updates_withdrawn_at`, timestamptz, null by default; they keep a guest entry past the 90-day purge) and no new table.

Also new in `0022`: the read-only admin view `v_admin_fraud_flags` over `fraud.*` rows of `audit_log`; `v_public_offers` gains `redemption_mode`; `private.branch_billing_charges` accepts the `manual_invoice` claim (BP-106 flag off); `private.storage_deletions` accepts the `exports` bucket and the `export_expiry` reason; the private Storage buckets `case-attachments` and `exports` ([backend §6.7](backend-supabase.md#67-storage-buckets)). `private.resend_events` was planned for `0021` and lands in `0022`.

## How access works (summary)

| Rule | Detail |
| ----- | ----- |
| **Helpers check tables, not claims** | Every `private.*` helper reads `team_members`, `admin_users`, `staff_devices` and so on, so a removed manager loses access immediately even with an hour-old token (ADR-006) |
| **Helpers are `SECURITY DEFINER`** | They read tables without triggering RLS again. This prevents "infinite recursion in policy" errors (e.g. `offers` ↔ `offer_branches`) and keeps policies fast |
| **Admins need MFA** | `private.is_admin()` returns false unless the token has `aal = 'aal2'` |
| **Server-owned tables are read-only for clients** | Redemptions, stamps, cards, earnings, billing, cases, audit: no client insert/update/delete grants, and no write policies. Only Edge Functions and `SECURITY DEFINER` RPCs write |
| **Protected columns** | A trigger blocks clients from changing status, counters, plan, tier and similar fields, even on rows they're allowed to update |
| **Public data goes through views** | Guests and students read `v_public_*` views, which expose safe columns only. **Till codes, affiliate URLs and pending changes are never in a view** |

### Who can read and write what

✅ = read and write · R = read only · S = own rows only · B = own branches only · — = none · RPC = only through functions

| Table group | anon | student | owner | manager | staff device | admin | partner |
| ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- |
| Reference (cities, categories, universities, domains, campuses) | R | R | R | R | R | ✅ (by role) | R |
| `settings` | — | via `get_client_settings()` | same | same | same | R / super ✅ | — |
| `profiles`, devices, verifications, consents | — | S | — | — | — | R (support) | — |
| `businesses` | view | view | ✅ (trigger-protected) | R | R (own) | ✅ | — |
| `branches` | view | view | ✅ | R all, write B | R (own) | ✅ | — |
| `team_members`, `team_member_branches` | — | — | ✅ | S | — | R | — |
| `staff_devices` | — | — | R | R B | S | R | — |
| `offers`, `offer_branches` | view | view | ✅ drafts | ✅ drafts within B | — | ✅ | — |
| Punch card templates | — | — | ✅ drafts | ✅ drafts within B | — | ✅ | — |
| `punch_cards` | — | S | RPC (stats) | RPC | — | R | — |
| `stamps`, `redemptions` | — | S | R | R B | R own device | R | — |
| `cases`, `case_messages` | — | S (student-visible) | R | R B (issues) | — | ✅ | — |
| Favourites, follows, mutes, preferences, interests | — | S ✅ | — | — | — | — | — |
| Partners, referrals, earnings, payouts | — | — | — | — | — | R / finance ✅ | S |
| Payout details (`private.partner_payout_details`) | — | — | — | — | — | RPC `get_partner_payout_details` (super, finance): method and last 4 only | RPC: the lead writes through `partner-payout-details`; members read method and last 4 only (`get_partner_payout_details`) |
| Subscriptions, invoices | — | — | R | — | — | R (finance) | — |
| `notifications` (inbox) | — | S (mark read) | S | S | — | — | — |
| `audit_log` | — | — | — | — | — | super/finance R, others own actions | — |
| `content_versions` | — | — | R | R | — | R | — |
| `appeals` | — | — | R (own business) | R (with issues permission) | — | ✅ (super, moderator, support, sales) | R (own) |
| `privacy_complaints` | — | RPC (submit only) | — | — | — | ✅ (super, support) | — |
| `lead_suggestions` (`0022`) | — | RPC (`waitlist-join` only) | — | — | — | R and delete (super, sales) | — |
| `fp_refund_eligibility` (`0022`) | — | — | — | — | — | R (super, finance, sales); written only by `admin_set_city_launch_date` | — |
| Analytics opt-in columns (`0022`) | — | RPC `set_analytics_consent` | RPC | RPC | — | — | RPC |
| `service_role` | Bypasses RLS (Edge Functions, cron) |  |  |  |  |  |  |

## Keeping and anonymising data (D50)

### Retention table

| Data | Where | How long | How it's removed | Notes |
| ----- | ----- | ----- | ----- | ----- |
| Raw swipe coordinates | `private.location_samples` | **≤ 24 h, hard-capped** | `purge_ephemeral` (every 5 min) | Fraud review only. Never stored on profiles or redemptions. `retention.location_hours` can only be set between 1 and 24 (CHECK on `settings`), and the job also caps it at 24 (OQ-IMP-03, OQ-IMP-04) |
| Refunded Founding Partner reservations | `private.fp_reservations` (`refunded_at` set) | **30 days** after the refund | `purge_ephemeral` (every 5 min) | Keeps the stored refund decision for Stripe redeliveries (0021 §20C). Other expired, unconsumed reservations go 1 day after expiry |
| Sign-up device hash | `private.installation_signups` | **31 days** | `purge_ephemeral` (`device.install_hash_retention_days`) | Salted installation hash for the 2-accounts-per-phone limit (D06) |
| Distance and GPS accuracy at swipe | `redemptions` | 36 months | Cleared by anonymisation | A number, not a location |
| Redemptions | `redemptions` | **Anonymised at 36 months** | `job_retention`: `user_id`, idempotency key, code, distance and scanner set to null | Business counts stay correct. On account deletion `user_id` becomes null straight away |
| Punch cards and stamps | `punch_cards`, `stamps` | While the business exists | Account deletion sets `user_id` to null (C19) | No personal data once unlinked. Closing the business expires stamps and unclaimed rewards immediately (D31, `svc_close_business`) |
| Closed cases, reports, messages | `cases` and children | **24 months after closing** | `job_retention`, after photos are removed | Account deletion blanks the student's comments and messages immediately |
| Report photos | Storage `case-attachments` | With the case | `retention_storage` (cron-dispatch) | Deleted before the case row |
| Orphan report photos (`0022`) | Storage `case-attachments` | **24 h** after upload if no report references them | `retention_storage` (`svc_queue_retention_storage` step 3) | A signed upload from `media-sign` that never became a report |
| Admin data exports (`0022`) | Storage `exports`, `private.data_exports` | **24 h** after the file is ready (1 h if the export never finished), plus at most one daily `retention_storage` run | `retention_storage` (`svc_queue_retention_storage` step 2, reason `export_expiry`); account deletion queues them at once | The row has no foreign key to the person, so the file is still found and purged after the account is deleted |
| Resend webhook ledger (`0022`) | `private.resend_events` | **30 days** after processing | Purged by `svc_claim_resend_event` on later deliveries (up to 500 rows per claim) | Svix message id and event type only, never an address |
| Training sessions (`0022`) | `private.training_sessions` | **1 h** after expiry | Purged by `svc_open_training_session` | Practice scans with no student; never counted |
| Launch-date schedule moves (`0022`) | `private.billing_schedule_shifts` | While the subscription exists | Cascade with the subscription | Ids, status and scrubbed error codes only |
| Delayed-launch refund flags (`0022`) | `fp_refund_eligibility` | While the subscription exists | Cascade with the subscription | Ids and dates only (D28). The refund itself is manual at launch (ADM-75 P1b) |
| Business import jobs (`0022`) | `private.business_import_jobs` | ⚠️ No period set | Not deleted automatically | Counts and `{row, field, message}` only: the CSV (with contact emails) is never stored. A retention period still needs deciding |
| Partner payout details | `private.partner_payout_details` | While the partner exists | Removed by `svc_prepare_account_deletion` when the deleted person was a personal partner (individual or ambassador, or the only lead); the partner's contact email is then replaced and social links emptied (`0022`) | Encrypted with the Vault key `partner_details_key`; `method` and `last4` are kept in clear for reads. The partners audit trigger no longer copies `contact_email` or `social_links` |
| Business suggestions (`0022`) | `lead_suggestions` | While the student account exists | Cascade with the student; admins may delete | The "why you love it" text lives here, not on `leads` |
| Guest waitlist entries | `waitlist` (guest rows) | **90 days after the requested city launches** (D78); an entry with no known city or for a city with no launch date, **365 days after sign-up** (OQ-LEG-14, a ceiling: `retention.waitlist_guest_days_no_launch` may only shorten it). Either way kept while opted in to general updates (OQ-GAP-115) | `job_waitlist_guest_purge`, daily 03:50 UTC (`0023`, `0024`) | Consent rows go with the entry and move to the student when a guest signs up. A guest entry under a student's own proven login email is exported with that student and deleted with their account (Stage G review 2) |
| Rejected ID photos (P2) | Storage `id-photos` | **30 days** | `retention_storage` | Approved photos are kept until the account is deleted (STU-16) |
| Verifications | `verifications` | While the account exists | Deleted with the account | One row per attempt |
| Verification codes | `private.verification_codes` | Until used, or 1 day | Deleted when used, otherwise purged | Only a peppered hash is stored |
| QR replay tokens, scan sessions | `private.*` | 5 min | `purge_ephemeral` |  |
| Device link tokens | `private.device_link_tokens` | 1 h | `purge_ephemeral` |  |
| Idempotency keys / rate limits | `private.*` | 48 h / 1 day | `purge_ephemeral` | Stored responses are kept minimal where they would carry personal data: `scan` keeps only the session id, expiry, token type and preselected offer; `scan-action` keeps `{type, redemption_id, undo_until}` and rebuilds the badge on replay; `verify-uni-start` never stores the code; `device-register` stores nothing (ADR-018). IP-keyed rate limits hold a salted hash, never the address |
| Notification queue | `private.message_queue` | **30 days** after `sent`, `suppressed` or `failed` | `job_retention` | Payloads of `verify.code` and `team.invite` (one-time code, invite token) are blanked as soon as the message is final, including when a stale claim is failed for good (`0021`) |
| PostHog deletion ledger | `private.analytics_deletions` | Until PostHog confirms the deletion, then **30 days** | Deleted by `svc_confirm_analytics_deletion` | Holds only the pseudonymous `analytics_id`, never the auth user id. Unconfirmed rows are retried daily (ADR-018 decision E) |
| Storage deletion ledger | `private.storage_deletions` | Until the object is deleted, then **30 days** | Deleted by `svc_confirm_storage_deletion` | Bucket and path of objects still to delete (account deletion and `retention_storage`), keyed by the peppered subject hash, not the user id. Rows parked as `unsafe_path` stay for operator review |
| Branch billing charge claims | `private.branch_billing_charges` | While the branch exists | Cascade with the branch | One claim per branch (`paid` / `failed`, or open while unclear), so a branch is never charged twice. Amounts and ids only. The invoices themselves follow the 6-year billing row below |
| View counting | `private.view_dedupe` | 2 h | `purge_ephemeral` | Hashed with a daily salt, so views can't be linked across days |
| In-app inbox | `notifications` | **12 months** | `job_retention` | D50 (`retention.inbox_months`) |
| Message log | `private.message_log` | 24 months | `job_retention` | Needed for frequency limits and proof of delivery |
| Admin audit log | `audit_log` | **24 months** | `job_retention` with the retention flag | D50. Append-only. Contains ids, not names |
| Privacy complaints | `privacy_complaints` | **24 months after closure** | `job_retention` (`retention.privacy_complaints_months`) | D50, D58. Only `closed` complaints are deleted |
| Appeals | `appeals` | While the business or partner exists | Not deleted automatically | ⚠️ D50 doesn't set a period for appeals. Recorded as an open question |
| Referral link to the student | `referrals.user_id`, `profiles.partner_id` | Until both 5p milestones settle past the 14-day hold with no fraud flag, or **12 months** after sign-up, whichever is first | `partner_referral_decouple` (daily 04:15, D38a) | Sets `referrals.decoupled_at`. Aggregate counts, bonuses and payout records stay intact |
| Affiliate clicks | `affiliate_clicks` | **Person unlinked at 36 months** | `job_retention` | D50. The click id is kept to reconcile commission |
| Billing, accounting and partner payout records | `invoices`, `subscriptions`, `partner_earnings`, `partner_payouts` | **6 years** (D50) | **No automatic deletion job.** Annual manual purge after accountant sign-off, from a read-only "records due" report, with batch counts in `audit_log`; first purge not before 2033 ([runbook §9.9](../runbooks/incident-response-and-fraud.md#99-six-year-financial-records-purge-annual)) | Survive referral decoupling (D38a) and account deletion (person links set to null) |
| Consent records | `consent_records` | While the account exists | Deleted with the account | ⚠️ Check whether you want to keep proof of consent after deletion. Your lawyer should decide |
| Inactive student accounts | `profiles` | 24 months inactive, then a warning, then 30 days | `job_inactive_accounts`, then `job_account_deletion_finalise` | Logging in cancels it |
| Deleted accounts | everywhere | Hidden immediately, cancellable for 7 days, hard-deleted after | `account_deletion_finalise` → `svc_prepare_account_deletion` → Auth admin delete | Everything gone within **30 days** (D05) |
| Closed business, owner and manager data | `business_users` | 30 days after closure | `job_business_user_cleanup` (C20) | Business content stays as soft-deleted |
| Backups | Supabase and our nightly R2 copy | Up to 30 days | Rotated automatically | Deletion ledger re-applied after any restore |

### Account deletion, step by step (D05)

1. **Request:** `account-delete` sets `status = 'pending_deletion'` and `deletion_requested_at = now()`. The account is hidden at once, because `is_student()` and the RLS helpers require `status = 'active'`.
2. **Cancel window:** if the user logs in within 7 days, the access-token hook cancels the deletion through `svc_cancel_account_deletion`, which restores the status held before the request (`0021`); `account-delete-cancel` does the same from Settings.
3. **Day 7:** `job_account_deletion_finalise` sends the ids to `cron-dispatch`, which for each user:
   * calls `svc_prepare_account_deletion(user)`, which records the Storage objects in `private.storage_deletions` and the `analytics_id` in `private.analytics_deletions`, deletes guest waitlist entries under the person's proven login email, and deletes the objects it returns (a failure stays in the ledger for `retention_storage`). An admin export still uploading at that moment is cancelled when it lands. A partner-only account (no profile, no business membership) is deleted by an admin from an email request in P1 (D79): `svc_erase_partner_account` removes the partner's personal data and bank details, then the Auth user is deleted by hand; payout and earnings rows stay for 6 years ([runbook](../runbooks/partner-account-deletion.md)). Self-service is P1b
   * deletes the person in **PostHog** by `analytics_id` (person delete API) and confirms the ledger row (⚠️ check PostHog's deletion API; PostHog is never called at request time, ADR-018 decision E). **Sentry** is not called: Edge and app events never carry a user id or other personal data (CLAUDE.md rule 3), so nothing is linked to the person there
   * deletes the Auth user (`auth.admin.deleteUser`), and the foreign keys handle the rest
   * removes the address from Resend contacts or lists if any exist
4. **By day 30:** every copy has gone, including backups that rotate out.

### Restoring a backup (runbook addition)

After restoring production from any backup:

1. Run `select * from public.svc_ledger_ids_to_redelete();`
2. Delete each returned user again through the Auth admin API (the same path as step 3 above).
3. Record the restore and the number of re-deleted accounts in the incident log.

### Anonymising, not deleting

| Rule | Reason |
| ----- | ----- |
| Use `SET NULL` foreign keys for activity that businesses rely on (redemptions, cards, reports) | Business statistics and invoices stay accurate after a student leaves |
| Clear free-text fields (`reports.comment`, student case messages) | Free text can identify someone even without a user id |
| Never copy names or emails into `audit_log` | It's kept for 24 months and is append-only |
| Hash anything kept for matching (deletion ledger, view dedupe) using a Vault pepper or salt | The hash can't be reversed into a person |

### ⚠️ To check with a professional

1. Decided in D50: audit logs 24 months, inbox 12 months, privacy complaints 24 months after closure, financial records 6 years. Still to check: how long to keep consent records after account deletion, and a retention period for appeals.
2. PostHog analytics are **strict opt-in** (consent) on web and mobile (D59).
3. The privacy notice must say backups keep deleted data for up to 30 days.
