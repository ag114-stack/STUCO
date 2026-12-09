# ADR-020: Build the Stage G backend with stored redemption modes, after-commit broadcasts, P1b flags and in-function caller checks

> Source: Stage G backend completion (2026-12-09): migration `supabase/migrations/0022_stage_g_support.sql`, its pgTAP file `supabase/tests/database/16_stage_g_support.test.sql`, the 20 new Edge Functions and the `_shared` and `@stuco/core` changes. The build was coordinated by a Stage G integration design that was not committed; its rulings R1–R28, its gap list G1–G6 and its per-cluster corrections (RD-C, SP-C, BT-C, ACO-C, SCC-C, CI-C) are cited in code comments, and the [mapping table](#mapping-from-the-stage-g-build-references) below says which section of this ADR replaces each one. Where the design and the code differ, this ADR records the code. Builds on ADR-005 (the server decides), ADR-007 (anonymous staff devices), ADR-010 (Realtime Broadcast), ADR-013 (central `notify`), ADR-015 (PostHog and Sentry), ADR-017 (error envelope), ADR-018 (Stage F contracts) and ADR-019 (founder decisions for Stage G), none of which it supersedes.

## Status

Accepted

## Date

2026-12-09

## Context

ADR-019 recorded what the founder decided on 2026-12-08; Stage G had to build it. The backend work in [founder decisions](../2026-12-08-founder-decisions.md) §4 (migration `0022`) and §6 (the Stage G list) was split across seven work streams (redemption, shared packages, business and team, admin and city operations, student cases and consent, cron and infrastructure, integrations), each writing part of one migration and its own Edge Functions. That raised questions the specs do not answer:

- **Overlaps.** Several streams designed the same object (the P1b job gates, `job_fraud_flags`, a Realtime helper, a timestamp helper, guest idempotency), or chose different names for the same flag or CHECK.
- **Order inside one migration.** SQL-language functions and views are validated when created, and some read columns another stream adds.
- **Broadcasts.** D75 says broadcasts are sent from the Edge Function after the RPC, but more than 30 functions from `0011`–`0021` still call `private.broadcast` / `realtime.send`, and `realtime.messages` had RLS on with no policy, so nobody could join a private channel.
- **P1b behaviour already built.** OQ-SCOPE-23 and OQ-SCOPE-24 asked whether the INF-48 and ADM-47 jobs and the automatic Year 1 location charge run at launch.
- **Gateway JWT check.** The new Supabase publishable and secret keys (D75) are not JWTs.
- **Review findings.** The Stage G security review (25 findings) found a pre-existing write hole through the public views and several auth, billing, consent and deletion defects, all fixed in `0022` before it was ever deployed.

## Decision

We will keep the following rules. Code comments cite them as "ADR-020 §n".

### 1. Redemption modes are stored in a new enum (closes OQ-GAP-82; with ADR-019 §1)

`public.redemption_mode` (`swipe`, `staff_scan`, `both`, `code`) is stored on `offers.redemption_mode` (default `both`) and `businesses.default_redemption_mode` (default from the setting `redeem.default_redemption_mode`, seeded `"both"`). `check_method` stays as the detail and `allow_swipe` is deprecated and kept in step by the triggers `sync_redemption_mode` / `sync_default_redemption_mode`. The CHECK `offers_redemption_mode_consistent` pins the mapping in ADR-019 §1 (its text is what the `@stuco/core` redemption-mode test parses); `private.editable_columns` lists `redemption_mode` and `default_redemption_mode`, and only the redemption stream may replace it. A legacy write of `check_method = 'swipe'` with `allow_swipe = false` always means `staff_scan` (fails closed), on UPDATE as well as INSERT. A `per_branch` offer can no longer carry a `total_quantity` (CHECK `offers_total_quantity_shared_only`; `submit_live_edit` and `quick_create_offer` refuse it). `@stuco/core` mirrors the enum and the invariant (`REDEMPTION_MODE_VALUES`, `isModeConsistentWithCheckMethod`, …) for display only.

### 2. Error catalogue changes land with their SQL (INF-49)

`errors.ts` and API Part 1 §2.1–§2.9 change together (drift test both ways). Stage G adds `reauth_required` (403), `payload_too_large` (413), `university_email_in_use`, `login_email_in_use`, `swipe_not_allowed`, `branch_location_required`, `refund_window_closed`, `owner_unconfirmed`, `referral_already_recorded` and `referral_window_closed` (157 codes). `email_in_use` and `swipe_disabled` are **retired, not aliased**: they are listed in `RETIRED_SQL_ERROR_CODES` with `retiredIn: "0022"`, and a pgTAP gate proves no live function raises them. `login_email_in_use` is raised unconditionally; `under_age` carries `{min_age}` and `referral_window_closed` carries `{days}` in `details`, which `toErrorEnvelope` fills into the copy. `swipe_not_allowed` has student copy only (staff never receive it).

### 3. P1b behaviour sits behind three flags that default OFF (closes OQ-SCOPE-23, OQ-SCOPE-24)

| Flag | Gates | While off |
| --- | --- | --- |
| `partner_budget_expiry` | INF-48 job `private.job_partner_budget_expiry` (04:30 UTC) | The job stays scheduled and returns `{"skipped": true, "reason": "flag_off"}` |
| `guarantee_automation` | ADM-47 `private.job_guarantee_check` and `cron-dispatch` `guarantee_extend` (`FLAG_GATED_JOBS`) | The check is skipped the same way; `guarantee_extend` answers 403 `feature_disabled` with no heartbeat. The founder applies the Guarantee by hand |
| `location_billing_auto` | BP-106 automatic Year 1 extra-location charge from `branch-create` and `branch-set-status` (reactivation) | `queueManualBranchBilling` (`_shared/billing-sync.ts`): the quote claims the location as a `manual_invoice` charge, **no Stripe call is made**, the branch stays `billing_pending` in the admin queue and an admin settles it with `admin_settle_branch_billing` after invoicing by hand |

The descriptions contain `(P1b`, and `@stuco/core/flags` lists the same three rows (20 flags). The same pattern guards another P1b switch that Stage G made reachable: `businesses.owner_approval_required` (BP-80) is a protected column, and the trigger `guard_owner_approval` refuses to turn it on with `feature_disabled` while the `owner_approval` flag is off, admins included.

### 4. Broadcasts are sent by the Edge Function after commit (D75; OQ-GAP-84)

- No function created or replaced in `0022` calls `private.broadcast` or `realtime.send` (pgTAP gate G-B). An RPC that needs to announce something returns a top-level **`_broadcasts`** array of `{topic, event, payload, private}`.
- The Edge Function strips it with `takeBroadcasts(raw)` **before** any parse, response or idempotency store, then, after the RPC has returned and inside the idempotent action, calls `sendBroadcasts(ctx, messages)`. A replay never re-enters the action, so it never broadcasts again; a result SQL marks as replayed is not broadcast either.
- `_shared/realtime.ts` is the only sender: `POST {SUPABASE_URL}/realtime/v1/api/broadcast` with the service key, at most 100 messages per request, 2 s timeout, never throws, never logs topics or payloads, and reports a failure to Sentry as the issue code `broadcast_failed`. Topics are an allow-list: `admin:queue`, `biz:<uuid>`, `stock:offer:<uuid>`, `wallet:user:<uuid>`, `device:<uuid>`.
- pg_cron jobs have no Edge caller, so they queue messages with `private.relay_broadcasts(private.relay_message(…))`, which dispatches the `cron-dispatch` job `broadcast_relay` (allow-listed topics, events and flat payloads only). `job_case_deadlines`, `job_offers_go_live`, `job_privacy_complaint_alerts` and `job_fraud_flags` use it.
- Functions from `0011`–`0021` that still broadcast from SQL are not rewritten for their own sake; each moves to its Edge caller when it is next replaced (OQ-GAP-84). D75 is reworded to say so.

### 5. Realtime Authorization policies on `realtime.messages`

Five SELECT policies are the only policies on `realtime.messages`. Four are to `authenticated`: `realtime_wallet_own_read` (`wallet:user:<own uid>`), `realtime_device_own_read` (the caller's own student or staff device), `realtime_biz_member_read` (accepted, not removed team members of the business) and `realtime_admin_queue_read` (active admins on aal2). The fifth, `realtime_stock_read`, is to `anon` and `authenticated` for `stock:offer:<uuid>`. There is no INSERT policy: clients receive, they never send. `stock:offer:<uuid>` was a public channel until Stage G review 2; on a public channel Realtime applies no policy, so anyone with the publishable key could broadcast forged stock or sold-out events. Every sender now uses `private: true`, the apps subscribe with `{ config: { private: true } }`, and Realtime's **Allow public access** setting is off in every environment. Delivery with the `sb_secret_…` key is still to be verified on staging (OQ-VER-37).

### 6. Idempotency rules for the Stage G functions

- **Guest scope (D75, closes the build side of OQ-DEC-17).** `withIdempotency(ctx, { guest: true }, …)`: the scope is an HMAC under `RATE_LIMIT_IP_SALT` of `idem-guest:v1:` plus the `X-Stuco-Installation` value when it is valid, or the salted IP hash otherwise. The stored key is `"g1." + sha256(scope + "\n" + key)` (67 characters) with `p_user = null`, so two guests with the same key both run, without a schema change. The raw installation id is never stored or logged. Used by `waitlist-join` and signed-out `privacy-complaint-submit`. The body-hash check is unchanged.
- **Replays** keep the stored status, including stored errors, and add `meta { request_id, server_time, replayed: true }`. Success data is normalised (§7) before it is stored.
- **Not stored:** `payload_too_large` and `reauth_required` join `unauthenticated`, `mfa_required` and `rate_limited`, so a retry with the same key works after the caller fixes the cause. Refusals that depend on state outside the request (feature flags, admin role or aal2, ownership) are checked **before** `withIdempotency` so they are never stored (`admin-restore`, `data-export`, `invite-send`, `branch-create`, `branch-set-status`).
- **Exceptions** (ADR-018 rule 9 extended): `places-proxy` is read-only; `media-sign` changes no server state; `revalidate-web` is an internal call behind a shared secret; `resend-webhook` uses the provider event id in `private.resend_events` (`claimed` / `done` / `busy`, 409 while busy).
- `admin-owner-recovery` sends `sha256("owner-recovery:v1:" + key + "\n" + body hash)` as the SQL request key, so a same-key retry with a different body never replays an earlier reset.

### 7. Timestamps are normalised to `Z` in the Edge layer (D75, OQ-DEC-15)

One helper, `@stuco/core/time` (`toUtcZ`, `normaliseTimestamps`), is applied by `_shared/http.ts` to success data and error details and by `_shared/idempotency.ts` before a result is stored, so a replay matches the first answer. Fractional digits are kept as Postgres sends them (microseconds), because keyset cursors compare them. There is no second copy in `_shared`.

### 8. Stage G functions run with `verify_jwt: false` and verify the caller inside the function

All 20 Stage G functions are registered in `supabase/config.jsonc` with `"verify_jwt": false`, by instruction of the project owner, because the new publishable (`sb_publishable_…`) and secret (`sb_secret_…`) keys are not JWTs and the gateway check would refuse them. This replaces the build design's rule (gateway check on for every JWT caller). Each function verifies its caller itself, and each config comment names how: `_shared/auth.ts` `requireUser` / `optionalUser` (with `auth.getUser`), `_shared/admin.ts` `requireAdmin` (aal2 and role), Turnstile for guests, the Svix signature (`resend-webhook`) or the constant-time `x-revalidate-secret` compare (`revalidate-web`). The 25 Stage E–F functions that keep `verify_jwt: true` are unchanged; whether they should switch too is OQ-VER-40.

### 9. Sentry is a zero-dependency envelope client in `_shared` (INF-28; OQ-VER-39)

`_shared/sentry.ts` builds the event itself, passes it through a `beforeSend` scrubber and POSTs a Sentry envelope with `fetch` to the endpoint derived from `SENTRY_DSN`; no SDK is bundled (`npm:@sentry/deno` was not adopted). Options: `sendDefaultPii: false`, `tracesSampleRate: 0`, no breadcrumbs. The scrubber deletes user, request, extra, contexts and frame variables, redacts emails, tokens, keys, QR tokens, member and backup codes, coordinates and phone numbers, and keeps only the tags `fn`, `code`, `request_id` and `env`; PostgREST errors keep only their SQLSTATE. `http.ts` calls `captureServerError` for 5xx responses only, and configured states (`maintenance`, and `places_unavailable` caused by a missing Places key) are skipped. `captureIssue(ctx, code)` reports degraded paths that still answered (`broadcast_failed`, `revalidate_failed`). Sends run in the background (`EdgeRuntime.waitUntil`) with a 2 s timeout and never fail the request. No DSN means every call is a no-op.

### 10. Public pages are revalidated with the Appendix A2 tags only

Only `offer:{uuid}`, `branch:{uuid}`, `business:{slug}` and `city:{slug}` are sent (no `brand:` tags). A function gets the tags for a change from `svc_revalidate_tags(entity, id)` and calls `revalidateTags` (`_shared/revalidate.ts`) directly, which POSTs `{tags}` to the web app's `/api/revalidate` with `x-revalidate-secret` (`REVALIDATE_SECRET`), retries once after 30 s in the background, never fails the caller and reports `revalidate_failed` to Sentry. ISR still refreshes pages within 5 minutes. `revalidate-web` is the same call behind the secret for other internal callers.

### 11. BA-20 "end" is a live edit; pause and resume stay RPCs

Ending an offer early is `offer-live-edit` with `changes.end_now = true` (Part 2 §9.10). Pause and resume are the PostgREST RPCs `set_offer_paused` and `set_template_paused`, with no revalidation or broadcast; redemption is refused at once by the status check and pages catch up through ISR (OQ-GAP-100).

### 12. `duplicate_offer` is IN, with no flag (BP-91)

Founder decisions §4 list it under OQ-GAP-37, so it is built for P1 with no flag. It takes `p_client_ref` (as Quick Create) for idempotency and has a provisional SQL limit of 30 an hour (OQ-GAP-88, OQ-GAP-94).

### 13. Rate limits, and authorisation before per-business limits

The Stage G limits are in `@stuco/core` `rate-limits.ts` and API Part 1 §1.10; numbers without a spec source are marked "⚠️ To set" and cite OQ-GAP-94. `student-device-revoke` is 20 an hour per user (Appendix A4). A per-business limit is counted only after the caller is known to be allowed to act for that business (`team-remove`, `branch-set-status`, `branch-create`, `invite-send` manager kind, `device-link-create`), so a stranger or a manager cannot use up the owners' quota.

### 14. `X-Stuco-Installation` is optional on guest endpoints

`waitlist-join` is listed in `INSTALLATION_HEADER_OPTIONAL_FUNCTIONS`, not in the required list, because web guests have no installation id. When the header is present and valid it feeds the guest idempotency scope (§6) and the installation rate limit, always as an HMAC.

### 15. Server-side analytics go through one consent-gated module (D57, D59)

Only `_shared/analytics.ts` captures server events (besides the PostHog deletion ledger in `cron-dispatch`, ADR-018). It asks `svc_analytics_identity` for the person's `analytics_id` and stored opt-in, sends nothing without opt-in, never sends the user id, sets `$ip: null` and `$geoip_disable: true`, and sends nothing at all for a staff-device caller. `S∅` system counters go out as `distinct_id: "system"` with `$process_person_profile: false`. Typed text is never sent: `waitlist_joined.city_name_normalised` is the stored city name or `other`. The analytics `Src` of staff-triggered events is not reclassified in Stage G (OQ-GAP-95). Analytics consent is set only through `set_analytics_consent`, which writes `consent_records`; a direct write to the `analytics_opt_in` columns fails with 42501.

### 16. How `0022` is assembled

- **Phases, then streams.** Section files are numbered `NN_<stream>`: the tens digit is the phase (1 schema, 3 functions, 6 cron, 9 grants) and the unit digit the stream (0 redemption, 1 shared packages, 2 business and team, 3 admin and city operations, 4 student cases and consent, 5 cron and infrastructure, 6 integrations, 7 review fixes). All schema sections run before any function section, because SQL-language functions and views are validated at creation; PL/pgSQL bodies are not, so cross-stream calls inside them need no order. Grants come last in one block (`-- ==== Grants … ====`), so each object's ACL is stated once.
- **Each object has one owner.** A replaced function is preceded by `-- REPLACES <name> (latest: <file>:<line>). Changes: …` and has exactly one `0022` definition.
- **Rules every section obeys:** `set search_path = ''` on every function; schema-qualified names; `private.fail` only with catalogued codes; no SQL broadcasts (§4); no `alter type … add value`; no `for all` policies; nothing in `private` granted to `anon` or `authenticated`; every new `svc_*` executable by `service_role` only; no `begin` / `commit`.
- **Fixed in place before deployment.** `0022` has never been deployed, so review fixes were added as sections `17_review_fixes`, `37_review_fixes` and `97_review_fixes` of the same file rather than a `0023`. Once deployed, `0022` is immutable like `0001`–`0021`.
- **pgTAP.** `16_stage_g_support.test.sql` has one wrapper (`plan`, `tests.make_world()`, `finish`, `rollback`) and one body per section, each starting `-- section: NN_<stream> tests: <count>` (the counts sum to `plan()`), using fixtures prefixed by stream, restoring any world row, flag or setting it changes, and ending with `select tests.as_owner();`. Section `19_gates` holds the integration gates: G-A every SECURITY DEFINER function has `search_path=''`; G-B no `0022` function broadcasts from SQL; G-C no live function contains a retired code; G-D every public table has RLS and no `0022` policy is `for all`; G-E no `0022` private object is granted to clients; G-F no `0022` `svc_*` is executable by `authenticated`.

### 17. Every reference to `auth.users` clears itself (D05, D50)

Every foreign key to `auth.users` is `on delete set null`, or `on delete cascade` where the row has no meaning without the person (`device_link_tokens.created_by`, `training_sessions.scanner_auth_id`). The 14 earlier NO ACTION references were changed in `0022`, so deleting a removed manager, a staff-device user or a closed business's creator can no longer fail. A pgTAP drift guard fails on any NO ACTION or RESTRICT reference to `auth.users`. Account deletion also removes a personal partner's payout details and contact data (the partners audit trigger redacts `contact_email` and `social_links`) and queues the person's data-export files.

### 18. Public views are read-only for clients

`anon` and `authenticated` hold only SELECT on every view and materialised view in `public`. Before `0022` the auto-updatable public views (`v_public_businesses`, `v_public_cities` and others) inherited write privileges, so any signed-in session, including an anonymous one, could UPDATE, INSERT or DELETE through them. `97_review_fixes` revokes everything except SELECT in a loop over `pg_class`, keeping each view's existing SELECT grants, and pgTAP asserts that no public view is writable by a client role. A view added by a later migration relies on the `0012` default privileges, and the same test fails if it is writable.

### 19. Integrations

- `places-proxy` accepts anonymous sign-up wizard sessions (not staff devices) with an extra per-IP limit (OQ-GAP-99); place details are cached per isolate (10 minutes, at most 500 places), never in a table; `chain_hint` is always `null` (P1b).
- `media-sign` returns a `provider` union: a signed Cloudinary upload (server-chosen folder, public id and signed preset) or a signed upload URL for the private bucket `case-attachments` (`case_photo`, path `{user_id}/{uuid}.{ext}`). Orphan case photos are purged by `svc_queue_retention_storage` (OQ-GAP-98).
- `resend-webhook` verifies the Svix signature on the raw body (±5 minutes), claims each event once in `private.resend_events` (ids and types only, purged 30 days after processing), and answers 200 with no ledger write for a body it does not recognise. A university-email bounce does not start the graduation flow (STU-17 is P1b).
- `partner-payout-details` stores details encrypted (`private.partner_payout_details.details_enc`, key `partner_details_key`) and returns only `method` and `last4`; the audit row records the method only.
- `affiliate-click` requires an active student device for app callers (also when the app sends `platform: "web"`), and `svc_affiliate_click` answers `not_found` for an offer that is missing, deleted or not live.

### 20. Other rules settled by the build and its review

- **Geofence.** `svc_geofence_result` records a mocked fix as a fraud signal and never blocks on it (D75); only the cron and infrastructure stream may replace it.
- **QR settings** `qr.window_seconds`, `qr.window_tolerance` and `qr.backup_window_seconds` are locked by the CHECKs `settings_qr_*_locked`; `@stuco/core/qr` is the source of truth.
- **Owner recovery** (`admin-owner-recovery`, super_admin only) clears the password, any pending email change and every recovery, confirmation and reauthentication token, deletes passkeys, MFA factors, recovery codes and sessions, and is audited (ADM-76). Telling other owners stays a manual runbook step.
- **Team removal** revokes the removed member's unused manager and owner-handover invites, and `svc_accept_invite` refuses those kinds when the sender is no longer an owner.
- **Device revocation** by an admin goes through `svc_revoke_device(p_actor, p_device, p_as_admin)`; the admin roles count only when `p_as_admin` is true, which the handler sets only after `requireAdmin` (aal2) has passed.
- **Undo** of a first-ever redemption moves the partner's first-redemption marker to another live redemption, or deletes the unpaid earning so a later genuine first redemption earns it.
- **Launch-date moves** (`admin_set_city_launch_date`, `admin-city-launch-date`, hourly `billing_schedule_shift`): each queued shift has a `generation`; the Stripe idempotency key includes it and the current start; the schedule is read back after the update; an outcome from an older generation is ignored; a schedule recorded after a move is queued too.
- **Reactivated paid branches** are billed again unless the paid count still covers every location; a replayed reactivation still reports `billing_update_required`.
- **Waitlist.** The launch alert checks the waitlist consent, not marketing consent; a guest's email is blanked from the queue when the message finally fails or goes stale; linking a guest entry at sign-up adopts its consent rows. Retention of guest entries is OQ-LEG-13.
- **Appeals** notify active super_admin and support admins (`admin.appeal_received`); managers may appeal only for their own branches.
- **Referral codes.** `profile-bootstrap` drops a badly formatted partner code (`partner_applied: false`) instead of refusing the sign-up (founder decisions §2.4); `referral-attach` keeps the strict format.
- **Admin claim checks.** `admin_mark_owner_verified` clears `businesses.ownership_check_required` after an ADM-27 check, and `admin_send_waitlist_launch_alert` is the ADM-33 send path.

### 21. Fixes from the second review (2026-12-09)

Folded into `0022` and the Edge layer before merge, each with pgTAP or Deno tests:

- **Server-only columns.** Students cannot PATCH `profiles.date_of_birth`, `last_active_at` or `inactive_warned_at`, so the D60 age gate reads a value the client cannot change; a DOB correction goes through support. Owners cannot PATCH `branches.google_place_id`, so no business can squat another's place and block admin create or import. Owner edits to a verified address are OQ-GAP-112.
- **18+ deal pages.** `get_offer_detail` answers `not_found` for an 18+ offer unless the caller is a signed-in adult, like the feed, search and page loaders. The public view is OQ-GAP-113.
- **`stock:offer:<uuid>` is private** and receive-only (§5); Realtime public access is switched off in every environment.
- **Staff devices outlive their Auth user.** `staff_devices.auth_user_id` is nullable with `ON DELETE SET NULL`, and a trigger revokes a device when its Auth user goes, so a revoked device's redemptions, stamps and rewards stay attributable after `device-revoke`, `branch-set-status`, `business-close` or the weekly clean-up deletes the user.
- **Location billing.** Open claims count only for live branches; a waiver is recorded as `waived` and covers its branch, so it never makes a paid branch be charged again. Each claim has a `claim_no`, bumped whenever a settled claim is re-opened, and every location Stripe key carries it (`stuco:loc-invoice:{branch}:c{n}`): a retry replays, a new claim is a new charge, and a charging quote with no claim number is never sent to Stripe.
- **Launch-date schedule moves are leased.** `svc_begin_schedule_shift(p_id, p_generation)` leases a pending row for 300 seconds just before its Stripe write and returns the target re-read from the subscription; it returns null for an older generation or a row leased elsewhere. Listings skip leased rows, the Stripe update is never sent later than 90 seconds before the lease lapses, and every outcome ends the lease. A newer move is therefore never written while an older write is in flight, and a stale outcome leaves the newer move pending.
- **Concurrency.** First-ever bookkeeping takes a per-student advisory lock (`{user}:first_ever`) in `redeem_offer` and `reverse_redemption`, after the existing idempotency and student-business locks and before any row lock. Stamp undo locks the affected punch cards before its "reward already redeemed" check.
- **Deletion and consent.** An admin export that lands after deletion was prepared is cancelled and its file queued for removal, and no export starts for such a person; retention re-arms a path already confirmed deleted. Guest waitlist entries under the person's proven login email are exported and deleted with the account. Launch-alert consent is checked per waitlist entry at send time (`svc_check_message(..., p_waitlist)`, the entry id travels in the queued payload). Partner-only accounts are OQ-GAP-111.
- **Validation.** The Edge harness rejects any body or query string containing U+0000 with 422 `validation_failed` before the idempotency claim, and `fromPostgrestError` maps SQLSTATE `22P05` and `22021` to `validation_failed`, so such input never becomes a 500 or a Sentry event.

## Consequences

- **Easier.** The product names for redemption methods are what the database stores, so the apps, the analytics and the specs share one vocabulary, and the CHECK keeps every older reader of `check_method` correct. No P1b behaviour can start by accident: each needs a flag switched on. Broadcasts can no longer announce something that later rolls back, and private channels finally work. A failure in Realtime, revalidation or Sentry never fails a request.
- **Privacy and security.** Guest idempotency isolates guests without storing anything identifying. Sentry receives no personal data. Account deletion can no longer be blocked by a foreign key. The public views can no longer be written by clients, which closes a pre-existing hole.
- **Harder.**
  - Two broadcast paths coexist until the pre-0022 SQL broadcasters are moved (OQ-GAP-84); the admin give-back in `admin_resolve_case` lost its stock broadcast when `reverse_redemption` stopped broadcasting (OQ-GAP-107).
  - With `verify_jwt: false`, a Stage G function's own `requireUser` / `requireAdmin` call is the only gate. A function that forgot it would be open, so the config comment and the handler header must name the check, and the second review covers it.
  - The manual location-billing queue and the hand-applied Guarantee are founder workload at launch.
  - The view lockdown covers views that exist when `0022` runs; later views rely on default privileges and the pgTAP test.
- **Second AI review.** Every area here that touches auth, RLS, QR settings, redemption counting, billing, consent or deletion shipped with pgTAP or Deno tests and is listed for the second review in [CHANGELOG](../../CHANGELOG.md) (Stage G, Security).
- **Follow-up.** Open questions OQ-GAP-84 to OQ-GAP-113, OQ-SCOPE-25, OQ-VER-37 to OQ-VER-40 and OQ-LEG-13; code comments that cite the build references (R1–R28, G1–G6, RD-C/SP-C/BT-C/ACO-C/SCC-C/CI-C) are kept as written and resolved through the mapping below; rewrite one to cite this ADR directly whenever its file is next edited. Note that `redeem_offer` "rule R1" (D11) predates Stage G and is not one of these references.

## Alternatives Rejected

### Add `both` to `public.check_method`

Rejected in ADR-019: a value added with `ALTER TYPE … ADD VALUE` cannot be used in the same migration (SQLSTATE 55P04), and it would mix the product mode with the stored detail.

### Keep broadcasting from SQL and rely on `realtime.send` being transactional

Whether `realtime.send` waits for commit was never verified (OQ-ARCH-02), and a broadcast for a rolled-back change would show students and staff something that never happened. Returning `_broadcasts` costs one array per RPC.

### Gate the P1b jobs by unscheduling them

Unscheduling would need a migration to switch them back on and would leave their tests unexercised. A flag keeps the job, its heartbeat and its tests in place, and switching it on is an admin action.

### Keep the gateway JWT check on for JWT callers

The design asked for `verify_jwt: true` on 17 of the new functions. The gateway check refuses the new non-JWT API keys, and every function already verifies its caller with `auth.getUser`, so the gateway check was defence in depth only. The project owner chose compatibility; the existing functions are reviewed separately (OQ-VER-40).

### Bundle the Sentry Deno SDK

`npm:@sentry/deno` needs a dynamic import and its own flush handling in the Edge runtime (unverified), and an SDK attaches request data by default. A small envelope client gives exact control of what leaves the function.

### Write the review fixes as migration `0023`

`0022` has not been deployed, so a `0023` would only add a second definition of the same functions to read. Sections `17`/`37`/`97` keep each fix next to the Stage G work and leave one definition per function in the deployed history.

## Mapping from the Stage G build references

Code comments written during the build cite the integration design's rulings (R), gaps (G) and per-stream corrections. A later clean-up can replace each with the section below. "Build only" means the item assigned work between streams and left no durable rule; it needs no replacement beyond the file it describes.

| Reference | Subject | ADR-020 |
| --- | --- | --- |
| R1 | P1b jobs and flags `partner_budget_expiry`, `guarantee_automation`; `FLAG_GATED_JOBS` | §3 |
| R2 | P1b flag names | §3 |
| R3 | Merged `job_fraud_flags` (relay broadcast, referral spike predicate) | §4 |
| R4 | `_shared/realtime.ts`, `_broadcasts`, `takeBroadcasts` / `sendBroadcasts` | §4 |
| R5 | No SQL broadcasts in `0022` (gate G-B) | §4, §16 |
| R6 | `private.editable_columns` owned by redemption, adds the mode columns | §1 |
| R7 | QR setting CHECKs `settings_qr_*_locked` | §20 |
| R8 | CHECK `offers_redemption_mode_consistent` and its core mirror | §1 |
| R9 | Guest idempotency scope | §6 |
| R10 | `@stuco/core/time` timestamp helper | §7 |
| R11 | `packages/api` retry, key guard, query keys; rate-limit constants | §13; ADR-019 §5 |
| R12 | `verify_jwt` for new functions (superseded) | §8 |
| R13 | Stage G rate-limit numbers | §13 |
| R14 | BA-20 end through `offer-live-edit` | §11 |
| R15 | `duplicate_offer` IN, no flag | §12 |
| R16 | Revalidation tags | §10 |
| R17 | Retired codes `swipe_disabled`, `email_in_use` | §2 |
| R18 | `login_email_in_use` unconditional; `under_age` `{min_age}` | §2 |
| R19 | Referral error copy and `{days}` | §2 |
| R20 | `svc_geofence_result`: mocked fix never blocks | §20 |
| R21 | `business-close` edit order (build only) | §10, §16 |
| R22 | `_shared/billing-sync.ts` merge owner (build only) | §3, §16 |
| R23 | `notify/templates.ts` merge owner (build only) | §16 |
| R24 | `cron-dispatch` merge owner (build only) | §16 |
| R25 | Foreign keys to `auth.users` cascade or set null | §17 |
| R26 | `X-Stuco-Installation` optional on `waitlist-join` | §14 |
| R27 | Owner of the open-questions edits (build only) | §16 |
| R28 | Analytics `Src` of staff events not reclassified | §15 |
| G1 | Integrations stream: places, media, affiliate, Resend, payout details, Sentry, `case-attachments` | §9, §19 |
| G2 | Realtime policies for `biz:*` and `admin:queue` | §5 |
| G3 | ADM-33 launch-alert send path | §20 |
| G4 | `admin_mark_owner_verified` | §20 |
| G5 | Orphan case-photo purge | §19 |
| G6 | Integration-wide pgTAP gates | §16 |
| RD-C1 | QR CHECKs moved to shared packages | §20 |
| RD-C2 | `swipe_disabled` retired; `swipe_not_allowed` student copy only | §2 |
| RD-C3 | `student-device-revoke` limit and `{device_id, revoked_at}` response | §13 |
| RD-C4 | Redemption owns every `realtime.messages` policy | §5 |
| RD-C5 | `takeBroadcasts` contributed to `_shared/realtime.ts` | §4 |
| RD-C6 | Core redemption-mode helpers and `TRAINING_QR_TOKEN` | §1 |
| RD-C7 | Redemption does not replace `svc_geofence_result` | §20 |
| RD-C8 | Section file names (build only) | §16 |
| SP-C1 | QR CHECK SQL and core lock test | §20 |
| SP-C2 | Redemption-mode test parses the CHECK; setting description | §1 |
| SP-C3 | Three P1b flags in core, 20 flags | §3 |
| SP-C4 | Rate limits; provisional rows cite OQ-GAP-94 | §13 |
| SP-C5 | `referral_already_recorded` copy | §2 |
| SP-C6 | `packages/api` owner; `STILL_WORKING_MESSAGE` | ADR-019 §5 |
| SP-C7 | `_shared` consumer edits and code renames (build only) | §2, §16 |
| SP-C8 | Catalogue counts; optional installation header; no `Src` change | §2, §14, §15 |
| BT-C1 | `location_billing_auto` description contains `(P1b` | §3 |
| BT-C2 | Business functions use the shared broadcast helper | §4 |
| BT-C3 | No `brand:` tags | §10 |
| BT-C4 | Build `admin_mark_owner_verified` | §20 |
| BT-C5 | `duplicate_offer` provisional limit | §12, §13 |
| BT-C6 | `branch-set-status` `pending` status deviation | OQ-GAP-87 |
| BT-C7 | `_shared/staff-devices.ts` before the `business-close` revalidation (build only) | §16 |
| BT-C8 | Templates merged through one owner; 409 codes from the catalogue | §2, §16 |
| BT-C9 | `business_import_jobs.actor_id` FK rule | §17 |
| BT-C10 | Section file names (build only) | §16 |
| ACO-C1 | Merged `job_fraud_flags` | §4 |
| ACO-C2 | P1b job gates, flags and the `FLAG_GATED_JOBS` line | §3 |
| ACO-C3 | Orphan case-photo purge in `svc_queue_retention_storage` | §19 |
| ACO-C4 | `svc_export_user_data` contents (suggestions, payout `method`/`last4`, analytics consent) | §17, §19 |
| ACO-C5 | Catalogue copy for `no_changes`, `invalid_email` | §2 |
| ACO-C6 | `captureIssue("revalidate_failed")` | §9, §10 |
| ACO-C7 | `billing-sync.ts` merge owner; `business-close` revalidation | §10, §16 |
| ACO-C8 | Section file names; `11_stage_c` test edit (build only) | §16 |
| SCC-C1 | `login_email_in_use`, `under_age` `{min_age}` | §2 |
| SCC-C2 | `svc_submit_appeal` returns `_broadcasts` | §4 |
| SCC-C3 | `referral_window_closed` `{days}`; `partner_type` in the result | §2 |
| SCC-C4 | Guest idempotency through the shared module | §6 |
| SCC-C5 | Referral spike predicate in the fraud job | §4 |
| SCC-C6 | Analytics guard on `profiles` (OQ-SCC-6 accepted) | §15 |
| SCC-C7 | Build the ADM-33 send path | §20 |
| SCC-C8 | Case schemas; optional installation header | §14 |
| SCC-C9 | Section file names (build only) | §16 |
| CI-C1 | Drop the duplicate P1b jobs and fraud job | §3, §4 |
| CI-C2 | `_shared/realtime.ts` API, 2 s timeout | §4 |
| CI-C3 | No `_shared/time.ts` | §7 |
| CI-C4 | `packages/api` and rate-limit constants left to shared packages (build only) | §13 |
| CI-C5 | Guest idempotency implementation | §6 |
| CI-C6 | `verify_jwt` rule (superseded) | §8 |
| CI-C7 | `_shared` consumer edits; Sentry wired into `http.ts` | §9 |
| CI-C8 | Merge owner of `cron-dispatch`, `notify` templates, `env.ts`, `_shared/testing` (build only) | §16 |
| CI-C9 | Local Vault `edge_base_url` (OQ-GAP-103); P1b skip shape | §3 |
| CI-C10 | Section file names (build only) | §16 |

Build-time question ids that appear in code map to open questions as follows: OQ-SCC-1 → G3 (§20); OQ-SCC-2 and OQ-SCC-9 → OQ-GAP-91 and OQ-LEG-13; OQ-SCC-3 → OQ-GAP-92; OQ-SCC-4 → §4; OQ-SCC-5 → OQ-GAP-84; OQ-SCC-6 → §15; OQ-SCC-8 → §20 (appeals); OQ-SCC-10 → OQ-GAP-93; OQ-SCC-11 → OQ-GAP-94. Three business-stream comments cite the wrong numbers and should read: "inline CSV" OQ-GAP-86 (written as OQ-GAP-84), "`branch-set-status` callers" OQ-GAP-87 (written as OQ-GAP-85), "`duplicate_offer` `p_client_ref`" OQ-GAP-88 (written as OQ-GAP-86).
