# API and Edge Functions specification — Appendix A

> Source: STUCO API & Edge Functions Specification v1.0, Appendix A.
> **Stage F amendments (2026-12-08, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):** A1 (jobs refused in Bath Lite, PostHog ledger, heartbeats), A5 (`business-close` re-authentication), and the build status of A5, A9 and A10. Deviations still open are in [open-questions.md](../decisions/open-questions.md) §6, "Stage F".
> **Founder decisions (2026-12-08, [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)):** A1 (P1b jobs, staff-user clean-up), A2 (`health` confirmed), A3 (`team-remove` IN), A4, A5 (refund window; `admin-refund-delayed-launch` P1b; `already_closed` removed from `business-close`; `reauth_required`), A6, A8 (Svix signature), A9 (appeals procedure, 3 per day), A10 (limits confirmed, never silently blocked) and the checklist are amended. [`docs/decisions/2026-12-08-founder-decisions.md`](../decisions/2026-12-08-founder-decisions.md) wins where they disagree.

> **Stage G (2026-12-09, migration `0022`):** A1 (jobs `staff_user_cleanup`, `broadcast_relay`, `billing_schedule_shift`; `guarantee_extend` gated), A2 (`revalidate-web` built), A3, A4, A5 (`business-close` revalidation), A6 (`admin-business-create`, inline-CSV `admin-business-import`, `admin-restore`, and the new `admin-city-launch-date` and `admin-owner-recovery`), A8 (`resend-webhook` built), A9 (broadcast from the Edge Function, manager scope, admin email), A10 (guest idempotency scope) and the new A11 (`waitlist-join`, `referral-attach`) describe what was built. Every Stage G function has `verify_jwt: false` and verifies its caller inside the function (Part 1 §1.2). Where an earlier row here differs from the code, the built behaviour is described and the difference is logged in [open-questions.md](../decisions/open-questions.md).

The API spec is already complete across **Parts 1–3**, so there's no numbered Part 4. Part 3 did list some Edge Functions in the index without full schemas. This appendix fills those gaps so the developer isn't left guessing. It follows the same conventions as Parts 1–3: zod request and response, errors from the §2 catalogue, side effects, idempotency and rate limits.

| Section | Functions |
| ----- | ----- |
| A1 | `cron-dispatch` (internal) |
| A2 | `health` and `revalidate-web` (internal) |
| A3 | Business: `branch-set-status`, `team-remove` |
| A4 | Student: `student-device-revoke`, `account-delete-cancel` |
| A5 | Billing: `billing-choose-free` (P1b), `billing-resume` (P1b), `admin-refund-delayed-launch` (P1b), `business-close` (built in Stage F) |
| A6 | Admin: `admin-set-plan`, `admin-user-signout`, `admin-business-create`, `admin-business-import`, `admin-branch-move` (P1b), `admin-edit`, `admin-restore` (IN, ADM-07), `admin-city-launch-date`, `admin-owner-recovery` (built in Stage G) |
| A7 | Partner: `partner-statement` |
| A8 | Inbound: `resend-webhook` |
| A9 | Appeals: `appeal-submit`, `appeal-decide` (built in Stage F) |
| A10 | Privacy complaints: `privacy-complaint-submit` (built in Stage F) |
| A11 | Growth: `waitlist-join`, `referral-attach` (built in Stage G) |

---

## A1. `cron-dispatch` (internal)

| Field | Value |
| ----- | ----- |
| **Purpose** | Runs the cron jobs that need Stripe, the Auth admin API or Storage (architecture §6.5; migrations 0014 and 0016) |
| **Caller** | pg_cron → `pg_net` only. Never a client |
| **Auth** | `x-cron-secret` header, compared in constant time with the Vault secret. Anything else returns 401 |
| **Idempotency** | Each job is idempotent by design: it re-reads state before acting, and marks each subscription or user as done. No `Idempotency-Key` (pg_net cannot send one): a documented exception in Part 1 §1.6 (ADR-018). Every Stripe write carries a deterministic idempotency key |

```ts
export const CronDispatchReq = z.discriminatedUnion("job", [
  z.object({ job: z.literal("billing_phase_sync") }),
  z.object({ job: z.literal("billing_reconcile") }),
  z.object({ job: z.literal("guarantee_extend"), city_id: Uuid }),
  z.object({ job: z.literal("retention_storage") }),
  z.object({ job: z.literal("account_delete_finalise"), user_ids: z.array(Uuid).max(200) }),
  z.object({ job: z.literal("business_user_delete"), user_ids: z.array(Uuid).max(200) }),
  z.object({ job: z.literal("partner_statements"), period: z.string().regex(/^\d{4}-\d{2}$/) }),
  z.object({ job: z.literal("acting_owner_reminders") }),
  // Stage G (0022)
  z.object({ job: z.literal("staff_user_cleanup"), user_ids: z.array(Uuid).max(200) }),
  z.object({ job: z.literal("broadcast_relay"), messages: z.array(RelayMessage).min(1).max(200) }),
  z.object({ job: z.literal("billing_schedule_shift") }),
]);
export const CronDispatchRes = z.object({ job: z.string(), processed: z.number().int(), failed: z.number().int(), skipped: z.number().int() });
```

| Job | What it does | Notes |
| ----- | ----- | ----- |
| `billing_phase_sync` | Rebuilds the renewal items (and checks the start date) of each subscription or FP schedule renewing within 8 days, only if it differs. **Refused in Bath Lite** (403 `feature_disabled`): renewal is P1b and no renewal can start before September 2028 | §10.3 |
| `billing_reconcile` | Compares Stripe with `businesses.plan`, Loyalty and location count. Differences go to the admin queue, **never auto-fixed** | §10.3 |
| `guarantee_extend` | Pushes the renewal schedule's start back 6 months for each **eligible** Founding Partner in the city (active, paid-up, in Good Standing on the Guarantee Date), once per subscription. Never a cash refund. **Built in Stage F, but the automation (ADM-47) is P1b in scope v2**: at launch the Guarantee is calculated by hand at the Guarantee Date. **Gated in `0022` (OQ-SCOPE-23 closed):** while flag `guarantee_automation` is off (default) the job answers **403 `feature_disabled`** and writes no heartbeat, and the SQL job `guarantee_check` stays scheduled but returns `{"skipped": true, "reason": "flag_off"}` | §10.7, B3, D29 |
| `retention_storage` | Deletes rejected ID photos after 30 days and report photos with closed cases. Clears `photo_path` and `id_image_path` afterwards. **Stage F:** `svc_queue_retention_storage` moves expired report photos into `private.storage_deletions`, then every pending object (retention and failed account-deletion removals) is removed and confirmed (`svc_confirm_storage_deletion`). Rejected ID photos are not queued yet (P2; OQ-GAP-61) | D50 |
| `account_delete_finalise` | Calls `svc_prepare_account_deletion` (refuses with `last_owner` if the user is still the last owner of a live business), deletes storage paths, deletes the person in PostHog by `analytics_id`, then deletes the auth user. Sentry is not called: Edge and app events never carry a user id or other personal data (CLAUDE.md rule 3), so there is nothing to delete there. **Stage F (ADR-018 decision E):** PostHog is deleted here, after the 7-day grace, never at request. `svc_prepare_account_deletion` records each `analytics_id` in `private.analytics_deletions` (pseudonymous id only) and the row is confirmed after the PostHog call; unconfirmed rows are retried daily. A Storage object that fails to delete stays in `private.storage_deletions` for `retention_storage` and does not stop the account being deleted | D05 |
| `business_user_delete` | Same as above for owners and managers whose business closed 30+ days ago | Migration 0016, C20 |
| `partner_statements` | Sends monthly summary emails and CSVs. **Refused in Bath Lite** (403 `feature_disabled`): P1b, with no SQL wrapper or schedule | §12.4 |
| `acting_owner_reminders` | Owner-invite reminder after 60 days for acting-owner accounts, plus an admin list update. If ownership stays unconfirmed, admin may restrict features or suspend after review (manual, never automatic). **Refused in Bath Lite** (403 `feature_disabled`): the acting-owner path is **P1b** (scope v2; D62, OQ-GAP-14) | ADM-72, D62 |
| `staff_user_cleanup` (Stage G) | Weekly (pg_cron `stuco_staff_user_cleanup`, Sunday 04:45 UTC; up to 1000 ids, oldest first, in batches of 200): deletes unused anonymous staff-device auth users (never linked, or linked and revoked more than `staff_devices.cleanup_idle_hours` ago, 24 h by default). The ids are never trusted: each distinct id is re-checked in SQL (`svc_staff_user_cleanup_check`: anonymous, idle, no recent session, no person rows, no foreign key that would block the delete), then deleted with the Auth admin API (a 404 counts as done). `deletion_not_due` or `not_found` → `skipped`; any other refusal → `failed`; an answer for another id deletes nothing. Heartbeat details add `linked_revoked`. No user id is logged | OQ-GAP-11, ADR-007, SG3 |
| `broadcast_relay` (Stage G) | Sends the Realtime messages pg_cron jobs hand to `private.relay_broadcasts` (1–200 per call), after their commit, through `_shared/realtime.ts`. Strictly validated so it can never push arbitrary content: topics `admin:queue`, `biz:{uuid}` and `stock:offer:{uuid}` only; events `case_escalated`, `case_sla_breach`, `fraud_flags`, `privacy_complaint_ack_due`, `status`, `offer_status_changed` only; at most 10 flat payload fields whose string values are ids, statuses or timestamps (at most 64 characters of `[A-Za-z0-9:._+-]`). `processed` = messages Realtime accepted, `failed` = not sent | D75, BP-45, ADM-73 |
| `billing_schedule_shift` (Stage G) | Hourly (pg_cron `stuco_billing_schedule_shift` at :25, only while a row is pending): retries the Stripe renewal-schedule moves queued by `admin-city-launch-date` (up to 100 rows a run). Each target is re-read from `subscriptions.year1_end_at`; each move uses a Stripe idempotency key with the row's `generation`, and the schedule is read back afterwards. After 5 failed attempts SQL parks the row as `failed` for the admin queue (audit `billing.schedule_shift_failed`). Heartbeat details add `pending` | ADM-31, D28, Part 3 §10.4 |

`RelayMessage` is `{ topic, event, payload, private }` with the limits in the `broadcast_relay` row; the built schema lives in `cron-dispatch/relay.ts`.

**SQL jobs in P1b rows (no `cron-dispatch` job):** `partner_budget_expiry` (INF-48, `0015`, daily 04:30 UTC) is P1b in scope v2; it stays scheduled and, while flag `partner_budget_expiry` is off (default, `0022`; OQ-SCOPE-23 closed), runs and changes nothing. `case_deadlines` (BP-45) **runs at launch**; since `0022` its escalation also writes an audit row and emails the admins (`admin.case_escalated`).

**Errors:** `unauthenticated` (bad secret), `validation_failed`, `feature_disabled` (a job refused in Bath Lite, or `guarantee_extend` while `guarantee_automation` is off). Partial failures are returned in `failed` and written to `job_heartbeats` (`svc_job_heartbeat` writes `dispatch:<job>` with status `ok`, `partial` or `error` and counts only), so one bad user never stops the job. `cron-dispatch` skips maintenance mode.

**Rate limit:** none (internal). Only pg_cron can reach it.

---

## A2. `health` and `revalidate-web` (internal)

### `health`

| Field | Value |
| ----- | ----- |
| **Purpose** | Uptime checks, clock offset fallback (§6.4 Part 1), and dependency status |
| **Auth** | None for `?time=1`. The full check needs `x-cron-secret` |
| **Response** | `{ server_time, version, commit, checks?: { db, vault, stripe, resend, places } }` |
| **Caching** | Dependency checks cached 60 s |
| **Errors** | 503 `maintenance` when `app_config.maintenance_mode` is on |
| **Built (Stage E; confirmed 2026-12-08, OQ-DEC-20 closed; INF-49)** | `?time=1` (the public clock-offset fallback the QR screens rely on) always answers 200, even in maintenance. The full check (needs `x-cron-secret`) returns 503 `maintenance`, or 503 `dependency_unavailable` with `details.checks` (Vault presence as name → boolean) when `svc_health` fails or a Vault secret is missing, so uptime alerts fire. The uptime monitor polls it (devops §12.3) |

### `revalidate-web`

| Field | Value |
| ----- | ----- |
| **Purpose** | Tells the Next.js site to refresh public pages after an edit, so students never see stale offers |
| **Caller** | Internal callers only. **Built in Stage G:** the Edge Functions in this repo call `_shared/revalidate.ts` directly after a public change (`offer-live-edit`, `branch-create`, `branch-set-status`, `admin-business-create`, `admin-restore`, `admin-city-launch-date`, `business-close`), with no function-to-function hop; this endpoint is the same call behind the secret for anything else |
| **Auth** | Header `x-revalidate-secret`, compared in constant time with `REVALIDATE_SECRET` (at least 32 characters) before the body is read → otherwise 401 `unauthenticated`. A missing secret on the server is 500 and never authenticates |
| **Body** | `RevalidateReq { tags: string[] }` (`@stuco/core` `schemas/admin.ts`): 1–50 tags, each `offer:{uuid}`, `branch:{uuid}`, `business:{slug}` or `city:{slug}` (full UUIDs; slugs match the `businesses.slug` pattern; at most 120 characters). Bad body → 422 `validation_failed`; over 64 KiB → 413 |
| **Behaviour** | `POST {WEB_URL}/api/revalidate` with the same header and `{ tags }`; the Next.js route runs `revalidateTag` for each tag and answers 200. Callers get their tags from `svc_revalidate_tags(entity, id)` (`0022`). Response 200 `RevalidateRes { revalidated, tags }`: `revalidated` says whether the first attempt was accepted, `tags` how many distinct tags were sent |
| **Failure** | Never fails the caller: always 200 once authenticated and valid. A failed call is reported to Sentry as `revalidate_failed` and retried once after 30 s in the background. Public pages still refresh within 5 minutes through ISR |
| **Idempotency, limits** | No `Idempotency-Key` (Part 1 §1.6 exception: internal, changes no STUCO state); no rate limit (secret-gated); maintenance mode skipped. Tag values are never logged |

---

## A3. Business: branches and team

### `branch-set-status`

| Field | Value |
| ----- | ----- |
| **Purpose** | Deactivate or reactivate a branch (F35, BP-21). **Built in Stage G** |
| **Caller / auth** | Owner of the branch's business, or an aal2 `super_admin` / `sales` admin acting for it (Flow 22 workaround). **Managers are refused** (OQ-GAP-87): deactivation changes the location count and revokes devices, which D63 keeps with owners. The caller path is decided from the tables before the idempotency layer (`_shared/business-caller.ts`), so a manager or student gets 403 `not_allowed` without using the business's quota; SQL refuses them again. Staff devices → 403 `forbidden` |
| **Links** | BP-21, BP-106, F35, D27, D63, D65 |

```ts
export const BranchSetStatusReq = z.object({
  branch_id: Uuid,
  active: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});
export const BranchSetStatusRes = z.object({
  branch_id: Uuid,
  status: z.enum(["active", "pending", "deactivated"]),   // pending: reactivated but never address-checked (0022)
  offers_paused: z.number().int(),      // offers that only ran here
  devices_revoked: z.number().int(),
  billing_pending: z.boolean(),         // true if the Stripe update is queued
});
```

|  |  |
| ----- | ----- |
| **Deactivate** | Offers valid **only** at this branch are paused (`paused_by = business`, or `stuco` on the admin path). Offers valid at several branches keep running at the others. Staff devices on the branch are revoked, open device-link tokens expire, and each revoked device's auth user is signed out (`svc_sign_out_all`) and then deleted, only when Auth confirms it is anonymous (`_shared/staff-devices.ts`). Stamps and history are kept. A Free business may deactivate its only branch |
| **Reactivate** | Branch returns to `active` when its address was checked before, otherwise to **`pending`** (admin address check). Paused offers stay paused (the owner resumes them). Free plan over its location limit → `plan_limit_locations` |
| **Billing** | Deactivating bills nothing in P1 (no refund; the renewal is rebuilt from state). Reactivating a Founding Partner or Pro branch: with flag `location_billing_auto` on → `syncBranchBilling` (Stripe); off (default, BP-106 P1b) → `queueManualBranchBilling` (no Stripe call; `billing_pending: true` and `admin:queue` `billing_pending`). This also runs on an SQL replay of a reactivation, so a retry after a 5xx still bills; the charge claim makes a second run a no-op |
| **Errors** | `unauthenticated`, `forbidden` (staff device), `not_allowed`, `mfa_required` (admin path), `not_found`, `not_editable` (branch moved), `last_branch` (the only live branch of a Founding Partner or Pro business: *"Deactivate the business instead, or change your plan first."*), `plan_limit_locations`, `validation_failed`, `rate_limited`, `dependency_unavailable` (503: the staff-device clean-up could not reach Auth; never stored, a same-key retry finishes it, and the revocation itself has already taken effect) |
| **Side effects** | Audit `branch.status`; after the commit, only when the status changed now: `device:{id}` `revoked` `{ reason: "branch_deactivated" }` per revoked device, `biz:{id}` `branch_status_changed` `{ branch_id, status }`, `admin:queue` `billing_pending` when billing was left pending, and page revalidation (`svc_revalidate_tags('branch', id)`). The reason is never logged |
| **Idempotency** | Required. Asking for the state the branch is already in is an SQL replay with zero counts |
| **Rate limit** | 20 per hour per business |

### `team-remove`

| Field | Value |
| ----- | ----- |
| **Purpose** | Remove a manager or owner from the business (BP-24, F18). **IN at launch** with the `manager` invite kind (scope v2, 2026-12-08; built in Stage G) |
| **Caller / auth** | Owner only (team management is owner only, D63) |

```ts
export const TeamRemoveReq = z.object({
  team_member_id: Uuid,
  reason: z.string().trim().max(200).optional(),
});
export const TeamRemoveRes = z.object({ removed: z.literal(true), content_kept: z.number().int() });
```

|  |  |
| ----- | ----- |
| **Rules** | Sets `removed_at`. Access ends immediately because RLS helpers read the tables (ADR-006). Content they created stays and belongs to the business. Removing the last owner → `last_owner`. An owner cannot remove themselves unless another owner exists. **As built (`svc_remove_team_member`, `0022`):** the caller must be an active owner, checked from the tables before the rate limit (a manager or stranger gets 403 `not_allowed` and spends no quota; an owner who removed themselves still gets their stored result on a same-key retry); the removed member's unused manager and owner-handover invites are revoked; a member already removed is an SQL replay (`content_kept: 0`). Staff devices → 403 `forbidden`. Errors: `unauthenticated`, `forbidden`, `not_allowed`, `not_found` (unknown member or closed business), `last_owner`, `validation_failed`, `rate_limited` |
| **Side effects** | Audit `team.remove` (reason only, no email), email to the removed person (`team.removed`, essential; not when they removed themselves), `team.member_removed` to the other owners, and `biz:{id}` `team_changed` `{ team_member_id, removed: true }` after the commit |
| **Idempotency** | Required |
| **Rate limit** | 30 per hour per business |

---

## A4. Student: devices and account deletion

### `student-device-revoke`

| Field | Value |
| ----- | ----- |
| **Purpose** | Signs out one of the student's own devices (F21, D07) |
| **Caller / auth** | Student, authenticated. The device must belong to them |

```ts
export const StudentDeviceRevokeReq = z.object({ device_id: Uuid });
export const StudentDeviceRevokeRes = z.object({ device_id: Uuid, revoked_at: z.string().datetime() });
```

|  |  |
| ----- | ----- |
| **Errors** | `unauthenticated`, `not_found` (also for another user's device, and for any non-student caller), `validation_failed`, `rate_limited`. A device that is **already revoked** is not an error: 200 with the original `revoked_at`. **Built in Stage G** (`svc_revoke_student_device`, `0022`, OQ-GAP-37; details in Part 1 §4.8) |
| **Side effects** | Sets `student_devices.revoked_at`, deletes `private.device_secrets` row, writes the audit row `student_device.revoke` (ids only), and after the commit (new revocations only) broadcasts `device:{id}` `revoked` `{ reason: "signed_out" }` so the phone wipes its secret and signs out. The **current** device can revoke itself, which signs it out too. The Auth refresh token is not revoked yet (OQ-GAP-85) |
| **Idempotency** | Required |
| **Rate limit** | 20 per hour per user |

### `account-delete-cancel`

| Field | Value |
| ----- | ----- |
| **Purpose** | Cancels a pending deletion during the 7-day window (D05) |
| **Caller / auth** | The student, authenticated. Logging in is also a cancellation, handled inside the auth hook for `pending_deletion` accounts |

```ts
export const AccountDeleteCancelReq = z.object({});
// 0021: the status held before the request is restored, so a suspended student who cancels
// stays suspended (a suspension is never lifted this way).
export const AccountDeleteCancelRes = z.object({ status: z.enum(["active", "suspended"]) });
```

|  |  |
| ----- | ----- |
| **Errors** | `deletion_window_passed` (after 7 days: *"Your account has been deleted. You can sign up again."*), `not_found` (no pending deletion) |
| **Side effects** | `svc_cancel_account_deletion`. Restores the status held before the request (`active`, or `suspended` for a suspended student) and clears `deletion_requested_at`. Sends `account.deletion` email with stage `cancelled`. Audit entry |
| **Idempotency** | Required |
| **Rate limit** | 5 per hour per user |
| **App copy (STU-22)** | The app must explain both behaviours (OQ-GAP-79, confirmed as built): signing in again inside the 7-day window cancels the deletion (auth hook), and a 401 straight after a successful `account-delete` means the deletion was accepted, because every session is signed out |

---

## A5. Billing: Free, resume, delayed-launch refund and closure

### `billing-choose-free`

| Field | Value |
| ----- | ----- |
| **Purpose** | Founding Partner or Pro chooses Free at the end of the paid period (D30). The 30% discount ends permanently when Free starts. **P1b** (flag off at launch; renewal automation must be live before September 2028) |
| **Caller / auth** | Owner only |

```ts
export const BillingChooseFreeReq = z.object({ business_id: Uuid });
export const BillingChooseFreeRes = z.object({
  plan: z.literal("free"),
  ends_at: z.string().datetime(),       // end of the current paid period
  cards_freeze_at: z.string().datetime(),
  offers_over_limit_paused_at: z.string().datetime(),   // the same date: nothing changes early
});
```

|  |  |
| ----- | ----- |
| **Rules** | FP Year 1: cancels the not-yet-started renewal Subscription Schedule (`ends_at` = `year1_end_at`). Pro: sets `cancel_at_period_end = true`. The business keeps all features until `ends_at`. Punch cards freeze then, not now (Reward ready cards honoured for 30 days after, D31). At `ends_at` the server sets `discount_pct = 0` permanently |
| **Errors** | `subscription_not_found`, `forbidden`, `fp_already` is not relevant here |
| **Side effects** | Reminder email `billing.plan_ending` (essential). Audit `billing.choose_free` |
| **Idempotency** | Required |

### `billing-resume`

| Field | Value |
| ----- | ----- |
| **Purpose** | Undo a Free choice before the period ends. **P1b** with `billing-choose-free` |
| **Caller / auth** | Owner only |
| **Request / response** | `{ business_id }` → `{ plan, renews_at }` |
| **Rules** | Only allowed while the Free choice is pending and `ends_at` is in the future. Re-creates the renewal schedule from current state (same logic as `billing_phase_sync`), keeping the 30% discount because the business never left a paid plan |
| **Errors** | `subscription_not_found`, `not_allowed` (period already ended: *"Your plan has ended. Start a new plan from the billing page."*) |
| **Idempotency** | Required |

### `admin-refund-delayed-launch` (planned; **P1b**)

| Field | Value |
| ----- | ----- |
| **Purpose** | Full refund of Founding Partner Year 1 when the city's launch slips more than 60 days past the date published at payment (D28, ADM-75). Handles the business's request (BP-105). **P1b in scope v2** (flag off): at launch the founder refunds from the Stripe dashboard and logs it, applying the same window rule |
| **Roles** | `super_admin`, `finance` (aal2) |

```ts
export const AdminRefundDelayedLaunchReq = z.object({
  business_id: Uuid,
  reason: z.string().trim().min(5).max(300),
});
export const AdminRefundDelayedLaunchRes = z.object({
  refunded: Money,                      // the full Year 1 payment, VAT included
  schedule_cancelled: z.literal(true),
  plan: z.literal("free"),
  delay_days: z.number().int(),         // launch_at − published_launch_at_purchase
});
```

|  |  |
| ----- | ----- |
| **Window (D28, decided 2026-12-08)** | Computed on the server, never sent by the client. Opens at `subscriptions.published_launch_at_purchase + fp.launch_delay_refund_days` (60 days) and closes at `cities.launch_at + 14 days`; while the city has not launched yet, it stays open once opened. Outside the window → `refund_window_closed`; not a delayed Founding Partner Year 1 payment → `refund_not_eligible` (Part 1 §2.10) |
| **Rules** | Refunds the Year 1 payment in full (Stripe refund on the original PaymentIntent), **cancels the renewal Subscription Schedule**, sets `discount_pct = 0`, moves the business to Free (content over the limit paused, never deleted). Stripe and DB changes use the same idempotency key |
| **Errors** | `refund_window_closed` (new, D74), `refund_not_eligible`, `already_refunded` (409), `subscription_not_found`, `stripe_error`, `forbidden` |
| **Side effects** | Email + inbox to the owner, audit `billing.delayed_launch_refund`. `charge.refunded` webhook confirms the state |
| **Idempotency** | Required |

### `business-close` (built in Stage F)

| Field | Value |
| ----- | ----- |
| **Purpose** | Owner closes the business account (D30, D31) |
| **Caller / auth** | Owner only (closing the account is owner only, D63), with re-authentication: `reauth_token` is the access token of a fresh sign-in (email OTP, Apple or Google) under 5 minutes old, checked as in `account-delete` (Part 1 §4.9). An admin (`super_admin`, `support`) may close on an aal2 session without it. Calls `public.svc_close_business(p_actor, p_business)` |

```ts
export const BusinessCloseReq = z.object({
  business_id: Uuid,
  confirm_name: z.string(),             // must match the business display name
  reauth_token: z.string().max(8192).optional(),  // required for the owner path; refused → 403 reauth_required (D74, ADR-019 §5)
});
export const BusinessCloseRes = z.object({
  closed_at: z.string().datetime(),
  offers_ended: z.number().int(),
  devices_revoked: z.number().int(),
  cards_expired: z.number().int(),      // stamps and unclaimed rewards expired immediately (D31)
  billing_cancelled: z.boolean(),
});
```

|  |  |
| ----- | ----- |
| **Rules** | One transaction: ends live and scheduled offers, revokes staff devices, sets `businesses.deleted_at`, expires every non-completed punch card (`private.expire_business_cards`: stamps and unclaimed rewards, no 30-day grace), sets `discount_pct = 0` permanently. Then cancels the Stripe subscription or schedule with no refund (⚠️ confirm the closure wording in the Business Terms). Owner and manager data is removed 30 days later (`business_user_delete`, C20). Closing is also how a last owner unblocks their own account deletion (`last_owner`) |
| **Errors** | `forbidden`, `not_found`, `confirmation_mismatch` (new), `reauth_required` (403, missing or stale `reauth_token`; D74, ADR-019 §5), `mfa_required` (admin path). **An already closed business is a replay: 200 with zero counts, never an error** (decided 2026-12-08; OQ-GAP-80 closed), so `already_closed` is not raised here |
| **Side effects** | Email to owners and managers (`business.closed`, queued in SQL), `biz:{id}` broadcast, audit `business.close`, page revalidation for the brand, every branch and their cities (built in Stage G: `svc_revalidate_tags('business', id)` → `_shared/revalidate.ts`, after a first close only, best effort). Each revoked staff device is signed out with `svc_sign_out_all` before its anonymous auth user is deleted |
| **Idempotency** | Required |

---

## A6. Admin

All admin functions require `aal2`, check `is_admin(roles)`, write to the audit log with a `reason`, and are rate limited to 120 per minute per admin (§11.0 Part 3).

### `admin-set-plan`

> **Built as the RPC `admin_set_plan(p_business, p_plan?, p_plan_exception?, p_reason)` in `0023` (D81); the Edge Function below, with Stripe sync, Pro by hand and Founding Partner grants, is P1b.** The RPC changes a business to Free (pausing and freezing as any downgrade) and/or switches `plan_exception`, answers `feature_disabled` for `pro` and `founding_partner`, returns `stripe_action_required` when a live subscription must be changed in Stripe by hand, is target-state idempotent, and is limited to `super_admin` and `finance` (OQ-GAP-116). Reason 3–300 characters, audit `plan.admin_set`.

```ts
export const AdminSetPlanReq = z.object({
  business_id: Uuid,
  plan: z.enum(["free", "founding_partner", "pro"]),
  loyalty: z.boolean(),
  plan_exception: z.boolean().default(false),   // lifts D27 / D49 limits
  reason: z.string().trim().min(5).max(300),
});
export const AdminSetPlanRes = z.object({
  plan: z.string(), loyalty_enabled: z.boolean(), plan_exception: z.boolean(),
  stripe_updated: z.boolean(),          // false when there's no subscription (a manual grant)
});
```

|  |  |
| ----- | ----- |
| **Roles** | `super_admin`, `finance` (Part 3 §11.0 role matrix; sales is read-only for billing; OQ-GAP-116) |
| **Rules** | Changing plan to Free with a live subscription goes through `billing-choose-free`'s logic and needs `reason`. Granting a plan without Stripe sets `plan_exception = true` so billing reconciliation ignores it |
| **Side effects** | Updates the business, calls `svc_set_loyalty_state` (wrapper of `private.set_loyalty_state`, Part 2 §8.4), updates Stripe if a subscription exists, audit `admin.plan_change` |
| **Errors** | `not_allowed`, `reason_required`, `stripe_error` (the DB change is rolled back) |
| **Idempotency** | Required |

### `admin-user-signout`

**Built in the backend sign-off (D81).** Handler header: `supabase/functions/admin-user-signout/handler.ts`.

| Field | Value |
| ----- | ----- |
| **Purpose** | Signs a person out of every device (ADM-24, support request) |
| **Roles** | `super_admin`, `support` (aal2) |
| **Request** | `{ user_id, reason }` (reason 3–300 characters, never logged) |
| **Response** | `{ devices_revoked: number, sessions_revoked: boolean }` (`sessions_revoked` is true once no session remains) |
| **Target rule** | A person who holds an active admin role can only be signed out by a `super_admin` (`not_allowed` for support; `0024` SF-2) |
| **Side effects** | `svc_admin_user_signout` (`0023`, `0024`): revokes all `student_devices` and deletes their secrets, deletes every Auth session and refresh token (`svc_sign_out_all`), audit `user.signout`; the Edge Function then broadcasts `device:{id}` `revoked` for each device after commit |
| **Errors** | `not_found`, `forbidden`, `not_allowed`, `reason_required`, `mfa_required` |
| **Idempotency** | Required |

### `admin-business-create`

| Field | Value |
| ----- | ----- |
| **Purpose** | Creates a business profile for the owner to claim (ADM-26, F09 "Claiming a profile") |
| **Roles** | `super_admin`, `sales` |

```ts
export const AdminBusinessCreateReq = z.object({
  business: z.object({ display_name: z.string().min(2).max(60), category_id: Uuid,
                       type: z.enum(["independent", "chain"]), website: z.string().url().optional(),
                       description: z.string().min(20).max(500).optional() }),
  branches: z.array(BranchInput).min(1).max(50),       // BranchInput from Part 2 §9.3
  offers: z.array(z.object({ title: z.string().min(5).max(60), description: z.string().min(20).max(500),
                             terms: z.string().max(1000), audience: Audience,
                             check_method: CheckMethod, frequency: Frequency,
                             total_quantity: z.number().int().min(1).nullable() })).max(5).default([]),
  claim: z.object({ send: z.boolean(), email: z.string().email().optional(),
                    channel: z.enum(["email", "whatsapp_link"]).default("email") }),
  pre_approve: z.boolean().default(false),              // approve immediately if content is complete
  reason: z.string().max(300).optional(),
});
export const AdminBusinessCreateRes = z.object({
  business_id: Uuid, slug: z.string(), branch_ids: z.array(Uuid),
  offer_ids: z.array(Uuid), claim_link: z.string().url().nullable(),
});
```

|  |  |
| ----- | ----- |
| **Build** | **Built in Stage G** (ADM-26; `svc_admin_create_business`, `0022`). The claim link is `https://stuco.app/business/claim/{token}`; `business.stuco.app` short links redirect to it (D64). A `whatsapp_link` claim may be sent without an email and accepted with a different one; the business is then flagged for the ownership check (ADM-27, D64) |
| **As built** | Schemas `AdminBusinessCreateReq` / `AdminBusinessCreateRes` (`@stuco/core` `schemas/business.ts`). Extensions to the sketch above: each branch may carry a `slug`; each offer may carry `image_url`, `till_code`, `url` and `redemption_mode` (validated against `check_method`; `offer_scan` ↔ `staff_scan`); the response adds `offers: [{ offer_id, status }]`. `claim.email` is required for an email claim. For a WhatsApp claim `WEB_URL` is resolved before anything is written (fails closed with 500). The raw claim token never enters the 48 h store: `claim_link` is returned only on the first response and only for `whatsapp_link` (an email claim is sent by `notify`); a replay has `claim_link: null`. SQL idempotency: `businesses.client_ref` = SHA-256 of `{admin id}:{Idempotency-Key}`, so a retry after a lost store returns the same business |
| **Rules** | Business created with `owner_confirmed = false` and `status = pending` (or `approved` if `pre_approve`). The server picks the slug (so `slug_reserved` never reaches the admin) and takes each branch's city from its location. Offers go to `pending_review` when complete (with an image, within the Free plan's one-live limit), otherwise `draft`. **No owner is attached until the claim is accepted.** Claim invite created with `claim_business` (14 days) through `svc_create_invite`. After a new create: `admin:queue` `queue_changed` `{ entity: "business", id }` when offers went to review, and page revalidation with `pre_approve` |
| **Errors** | `unauthenticated`, `forbidden`, `mfa_required`, `duplicate_place` (409, with `details.branch_index`), `validation_failed` (one error with `details.fields`, e.g. `business.display_name`, `offers.0.title`), `not_allowed`, `rate_limited` (shared admin limit) |
| **Idempotency** | Required |

### `admin-business-import`

| Field | Value |
| ----- | ----- |
| **Purpose** | Bulk creation from a CSV (Bath launch list, ADM-26) |
| **Roles** | `super_admin`, `sales` |
| **Request** | **Built in Stage G with the CSV inline (OQ-GAP-86):** `AdminBusinessImportReq { csv, dry_run, send_claims? }` (`@stuco/core`; `csv` at most 400 000 characters, body capped at 512 KiB → 413 `payload_too_large`). The `{ file_path }` in a Storage `imports/` bucket was not built: no bucket, policies or retention existed, and the file holds contact emails. The CSV is processed in memory and never stored; only counts and `{ row, field, message }` are kept (no cell values) in `private.business_import_jobs` |
| **Columns** | `display_name, category_slug, type, address_line1, town, postcode, lat, lng, google_place_id, phone, website, contact_email` |
| **Response** | `{ job_id, dry_run, rows: number, created: number, skipped_duplicates: number, errors: Array<{ row: number, field: string, message: string }> }` |
| **Rules** | The header must hold exactly the 12 columns above, in any order (RFC 4180, `_shared/csv.ts`); cells are trimmed and at most 300 characters. Dry run runs the same code and rolls every row back. A real run is all-or-nothing **per row** (each row in its own subtransaction; row 1 is the header). Duplicates by Google place ID or postcode + name, in the database or earlier in the file, are skipped and reported. Each business and branch is created `pending` with `owner_confirmed = false`, a server slug and city. `send_claims` (real runs only) sends an email claim invite to `contact_email`. Max 500 data rows per file. After a real run that created businesses: `admin:queue` `queue_changed` `{ entity: "business" }` |
| **Errors** | `unauthenticated`, `forbidden`, `mfa_required`, `validation_failed` (file-level, with `details.fields.csv` and no cell values; e.g. missing columns or too many rows), `payload_too_large`, `not_allowed`, `rate_limited` |
| **Idempotency** | Required. The file hash is SHA-256 of the parsed rows as canonical JSON, so line endings, a BOM or the column order do not change it. A real run of a file already imported returns the original job (`replayed: true`), whoever sends it |
| **Rate limit** | 5 real imports per day per admin, counted after the replay lookup; dry runs count only against the shared admin limit |

### `admin-branch-move`

| Field | Value |
| ----- | ----- |
| **Purpose** | Moves or merges a branch between businesses (F37 scenario D, ADM-70). **P1b** (scope v2): at launch the admin deactivates the duplicate branch and recreates it under the right business; history loss is accepted and there are no manual SQL merges in production. Founding Partner places on a merge follow D67 |
| **Roles** | `super_admin`, `sales` (move); `super_admin` only for merging two live branches |

```ts
export const AdminBranchMoveReq = z.object({
  mode: z.enum(["move", "merge_into"]),
  branch_id: Uuid,
  target_business_id: Uuid,
  target_branch_id: Uuid.optional(),            // required for merge_into
  reason: z.string().trim().min(10).max(300),
});
export const AdminBranchMoveRes = z.object({
  move_id: Uuid,
  moved: z.object({ offers: z.number().int(), punch_cards: z.number().int(),
                    stamps: z.number().int(), devices: z.number().int(), managers: z.number().int() }),
  billing_credit: Money.nullable(),
  undo_until: z.string().datetime(),            // 30 days
});

export const AdminBranchMoveUndoReq = z.object({ move_id: Uuid, reason: z.string().min(10).max(300) });
export const AdminBranchMoveUndoRes = z.object({ move_id: Uuid, restored: z.literal(true) });
```

|  |  |
| ----- | ----- |
| **Rules** | Everything moves in **one transaction**: offers that are valid only at this branch, punch card links, redemption history (`business_id` on the rows is updated so stats follow), staff devices (revoked and re-linked), manager scopes (removed from the old business, given no access to the new one until invited). Stamps keep their dates. A `private.branch_moves` row holds a snapshot of what changed |
| **Slug clash** | `move_conflict`: the admin picks a new slug or merges |
| **Billing** | Credit computed pro rata for the source business, applied through `billing-sync`. If Stripe fails, the move still happens and `billing_pending` is set |
| **Undo** | Only within 30 days, only if nothing has been changed on the moved branch since (otherwise `undo_conflict`). Reverses from the snapshot |
| **Side effects** | Notifies **both** businesses' owners (`branch.moved`, essential), and the moved branch's managers. Audit entries for both businesses. `revalidate-web` for the branch and both brands |
| **Errors** | `move_conflict`, `not_found`, `not_allowed`, `reason_required`, `undo_expired`, `undo_conflict` |
| **Idempotency** | Required |

### `admin-edit` and `admin-restore`

These are thin Edge Function wrappers around `admin_edit_content` and `admin_restore_version` (Part 3 §11.2). They exist so the Edge layer can call `revalidate-web` and the image pipeline. Both are **IN**. **`admin-restore` is built in Stage G** (ADM-07); `admin-edit` is **P1b** (D81): at launch an admin calls the RPC `admin_edit_content` directly (aal2, audited, optimistic locking), and public pages catch up by ISR within 5 minutes.

```ts
export const AdminEditReq = z.object({
  entity: z.enum(["offer", "punch_card_template", "event", "business", "branch"]),
  id: Uuid,
  expected_version: z.number().int(),
  changes: z.record(z.any()).refine((o) => Object.keys(o).length > 0, "no_changes"),
  reason: z.string().trim().min(3).max(300),
  change_size: z.enum(["minor", "major"]),
});
export const AdminEditRes = z.object({ version: z.number().int(), revalidated: z.boolean() });

export const AdminRestoreReq = z.object({
  entity: z.enum(["offer", "punch_card_template", "event", "business", "branch"]),
  id: Uuid, version: z.number().int().positive(), reason: z.string().trim().min(3).max(300),
});
export const AdminRestoreRes = z.object({ version: z.number().int(), restored_from: z.number().int() });
```

|  |  |
| ----- | ----- |
| **Field whitelist** | Enforced in SQL (`editable_columns`). Workflow, billing and counter columns are rejected with `field_not_editable` |
| **Errors** | `version_conflict` (with `details.current_version`), `version_not_found`, `reason_required`, `no_changes`, `field_not_editable`, `not_allowed` |
| **Side effects** | New content version. Major edits notify the business immediately. Minor edits join the daily digest. Revalidation of affected tags |
| **Idempotency** | Required |
| **`admin-restore` as built** | Roles `super_admin`, `moderator`, `sales` (aal2; SQL narrows `sales` to `business` and `branch`, `not_allowed` otherwise). `entity: "event"` → 403 `feature_disabled` while `events_tab` is off (P1b); the body is read before the idempotency layer so this refusal is not stored. `admin_restore_version` runs with the admin's own client, writes a **new** version (a major change: the business is told at once by `content.edited_by_stuco`) and the `content.restore` audit row. Errors: `invalid_entity`, `not_allowed`, `reason_required`, `version_not_found`, `not_found` (missing or soft-deleted), `no_changes` (the version equals the live row), `version_conflict`, `field_not_editable`, `feature_disabled`, `mfa_required`. Response `{ version, restored_from }`; the changed fields and tags stay internal. Pages are revalidated after the commit. The reason is never logged |

### `admin-city-launch-date` (built in Stage G)

| Field | Value |
| ----- | ----- |
| **Purpose** | Move a city's launch date (ADM-31, D28; founder decisions §2.5, §2.10). Year 1 of every Founding Partner in the city, the Guarantee Date and the renewal schedules move with it |
| **Roles** | `super_admin`, `sales` (aal2). The RPC `admin_set_city_launch_date` stays callable directly, but the admin app uses this function, which also moves the Stripe schedules |

```ts
// @stuco/core schemas/admin.ts
export const CityLaunchDateReq = z.object({ city_id: Uuid, launch_at: IsoDateTime, reason: AdminReason });
export const CityLaunchDateRes = z.object({
  city_id: Uuid, changed: z.boolean(), launch_at: IsoDateTime,
  previous_launch_at: IsoDateTime.nullable(), guarantee_deadline: IsoDateTime.nullable(),
  subscriptions_shifted: Count,
  schedules: z.object({ shifted: Count, failed: Count, skipped: Count, pending: Count }),
  refund_flags: z.object({ raised: Count, cleared: Count }),
  revalidated: z.boolean(),
});
```

|  |  |
| ----- | ----- |
| **Rules** | `admin_set_city_launch_date(p_city, p_launch_at, p_reason)` with the admin's own client decides everything under the city row lock: role, reason, a date with now < date ≤ now + 3 years, the city exists, and the city is **not yet live and its Guarantee not yet checked** (`not_allowed`, reason `city_launched`). It updates `cities.launch_at`, appends a dates-only entry to `published_launch_history`, shifts the Guarantee Date and every Founding Partner's Year 1, queues one `private.billing_schedule_shifts` row per renewal schedule, raises or clears the D28 refund flags in `fp_refund_eligibility` (a refund flag is cleared only before its window opens), and writes the `city.launch_date_set` audit row. The same date again is a safe no-op that re-queues failed schedule moves (`changed: false`) |
| **Stripe** | The function then moves up to 25 queued schedules within 20 s (`processScheduleShifts`); failures never fail the request and are retried by the hourly `cron-dispatch` job `billing_schedule_shift` (A1). If the pending list cannot be read, the remaining rows are reported as `pending` |
| **Side effects** | Page revalidation (`city:{slug}`). After the commit, never on a replay: `admin:queue` `fp_refund_flags` `{ city_id, raised }` when refund flags were raised, plus any `_broadcasts` the RPC returns. **No notification to Founding Partners**: they are emailed by hand (OQ-GAP-89). The refund itself stays manual at launch (ADM-75, BP-105 are P1b) |
| **Errors** | `unauthenticated`, `forbidden`, `mfa_required`, `not_allowed`, `reason_required`, `validation_failed`, `not_found`, `rate_limited` (shared admin limit) |
| **Idempotency** | Required. The reason is never logged |

### `admin-owner-recovery` (built in Stage G)

| Field | Value |
| ----- | ----- |
| **Purpose** | Recover a locked-out owner's account (ADM-76, D66; runbook [incident-response-and-fraud.md §9.8](../runbooks/incident-response-and-fraud.md)) |
| **Roles** | `super_admin` only (aal2; OQ-GAP-102) |

```ts
// @stuco/core schemas/admin.ts
export const OwnerRecoveryReq = z.object({
  business_id: Uuid, user_id: Uuid,
  checks: z.array(z.enum(["photo_id", "phone_callback", "business_record"])).min(2).max(3),   // distinct
  callback_source: z.enum(["google_listing", "stuco_profile"]).optional(),                  // with phone_callback
  business_record_kind: z.enum(["companies_house", "bank_statement", "utility_bill"]).optional(), // with business_record
  new_login_email: z.email().max(254),
  reason: z.string().trim().min(10).max(300),
});
export const OwnerRecoveryRes = z.object({
  business_id: Uuid, user_id: Uuid, checks: z.array(OwnerRecoveryCheck),
  sessions_revoked: Count, identities_removed: Count, mfa_factors_removed: Count,
  email_links_revoked: Count, email_updated: z.literal(true),
});
```

|  |  |
| ----- | ----- |
| **Rules** | `svc_recover_owner(…, p_request_key)` (`0022`, service role) re-checks the super admin, the checks and evidence kinds, the email (`invalid_email`), the business (`not_found`), that the target is an active owner and neither an admin nor the actor (`not_allowed`), and that no other account signs in with the new email (`login_email_in_use`, 409). It removes every MFA factor (and recovery codes), passkey, social identity, password, pending email change and outstanding email link, signs out every session, updates `business_users.email`, and writes the `business.owner_recovered` audit row (checks and counts only: no email, no document content). Then the Auth admin API moves the login to the new address (`email_confirm: true`); the owner proves control at the first OTP sign-in |
| **Retries** | `p_request_key` is a hash of the Idempotency-Key and the request body, so a retry of the same request after a failed Auth step replays the SQL step instead of resetting again, and a same-key retry with another body never replays it. Auth `email_exists` / `user_already_exists` → 409 `login_email_in_use`; any other Auth failure → 503 `dependency_unavailable` (never stored) |
| **Errors** | `unauthenticated`, `forbidden`, `mfa_required`, `validation_failed`, `invalid_email`, `not_found`, `not_allowed`, `login_email_in_use`, `dependency_unavailable`, `rate_limited` (shared admin limit) |
| **Side effects** | No broadcast and no automatic email: telling the other owners and managers stays a manual runbook step (OQ-GAP-102). The email, the reason and the evidence never appear in a log line or a Sentry event |
| **Idempotency** | Required |

---

## A7. Partner: statements

### `partner-statement`

| Field | Value |
| ----- | ----- |
| **Purpose** | On-demand CSV statement for a partner (P1b, PTR-06) |
| **Caller / auth** | Partner member (`partner_users`), authenticated |

```ts
export const PartnerStatementReq = z.object({
  partner_id: Uuid,
  period: z.string().regex(/^\d{4}-\d{2}$/).optional(),   // omitted = all time
});
export const PartnerStatementRes = z.object({
  url: z.string().url(),                 // signed Storage URL, valid 24 h
  rows: z.number().int(),
  generated_at: z.string().datetime(),
});
```

|  |  |
| ----- | ----- |
| **Content** | Date, type (verification, first redemption, bonus, adjustment), amount, status, payout reference. **No student names, emails or IDs** |
| **Rules** | Max one statement per partner per 10 minutes |
| **Errors** | `forbidden`, `partner_not_active`, `rate_limited` |
| **Idempotency** | Not needed (read only, a new URL each time) |

---

## A8. Inbound: `resend-webhook`

| Field | Value |
| ----- | ----- |
| **Purpose** | Records bounces and complaints so the app stops mailing people who can't receive it (INF-17, STU-17) |
| **Caller** | Resend only |
| **Auth** | **Svix signature checked on the raw body** before parsing (decided 2026-12-08; **built in Stage G**, `_shared/svix.ts`). The raw body is read once with a 256 KiB cap (413 `payload_too_large`). Headers `svix-id`, `svix-timestamp`, `svix-signature` (the `webhook-*` names are accepted as a fallback); HMAC-SHA-256 under `RESEND_WEBHOOK_SECRET` (`whsec_…`); timestamp within ±5 minutes; each `v1` entry compared in constant time; the id must match `^[A-Za-z0-9_-]{1,100}$`. Any failure → 400 `webhook_signature_invalid` with nothing written; a missing or malformed secret → 500 so Resend retries. ⚠️ Confirm the header names on staging (OQ-VER-17) |
| **Events handled** | `email.bounced` (permanent bounces only change anything), `email.complained`, `email.delivery_delayed` (acknowledged, nothing done) |

| Event | Action |
| ----- | ----- |
| Hard bounce | `svc_apply_resend_event(type, to[], permanent = true)` → `private.email_suppressions (reason = bounce)`. A university-domain bounce does **not** start the graduation flow in P1 (the yearly re-check, STU-17, is P1b): it is suppressed like any other |
| Complaint | Suppress, and set the user's marketing consent to withdrawn with `consent_records` (`granted = false`), in SQL |
| Delayed, other types | Nothing |

|  |  |
| ----- | ----- |
| **Idempotency** | The Svix message id is claimed in `private.resend_events` (ids and types only; built in `0022`, not `0021`) with `svc_claim_resend_event(id, type)`: `claimed` → process; `done` → already processed, 200; `busy` → another delivery holds it, **409** so Resend retries. Then `svc_finish_resend_event(id, null)`, or on failure `svc_finish_resend_event(id, code)` with a scrubbed code and 500 (an errored row can be claimed again). Processed rows are purged 30 days later, on later claims. No `Idempotency-Key` (Part 1 §1.6 exception) |
| **Response** | 200 `{ "received": true }` once the signature is valid and the event is processed or ignored. A body that is not JSON, or has an unknown shape, is acknowledged with 200 and **nothing is written**. Recipients are capped at 50. Invalid signature → 400 |
| **Rate limit** | None (provider-controlled). Maintenance mode is skipped (a 503 would make Resend back off). Resend's API is never called here, and recipient addresses are never logged |

---

## A9. Appeals (built in Stage F)

Businesses can appeal an upheld report (case), a strike or an auto-pause (D47, BP-104). Partners can appeal held or rejected earnings, or a suspension (D38, PTR-15). Both get human review and a reasoned written reply within 10 working days (ADM-74). Rows live in `public.appeals`; clients never insert directly.

**Procedure at launch (D47, D38; decided 2026-12-08).** BP-104: upheld cases, strikes and automatic pauses show an **"Appeal this decision"** link to `appeal-submit` (or a pre-filled support form, category Appeal) with the 14-day window. The founder is notified by email; the ADM-74 admin screen is **P1b**. Every appeal is reviewed fresh against a written checklist (original evidence, new evidence, rule applied, would the outcome be the same without the original decision?), recorded in `audit_log`, with a written reply within 10 working days. Permanent bans and partner earning rejections over £20 need a second reviewer (the deputy).

### `appeal-submit` (built in Stage F)

| Field | Value |
| ----- | ----- |
| **Caller / auth** | Business: owner, or manager with the reply-to-issues permission, for their business. Partner: lead of the partner |

```ts
export const AppealSubmitReq = z.object({
  appellant_type: z.enum(["business", "partner"]),
  appellant_id: Uuid,                    // businesses.id or partners.id
  subject_type: z.enum(["case", "strike", "auto_pause", "earning", "partner_suspension"]),
  subject_id: Uuid,
  body: z.string().trim().min(1).max(10000),
});
export const AppealSubmitRes = z.object({
  appeal_id: Uuid,
  status: z.literal("submitted"),
  reply_due_at: z.string().datetime(),   // 10 working days, computed on the server
});
```

|  |  |
| ----- | ----- |
| **Rules** | `decision_at` is **read from the subject row on the server** (case outcome, strike, auto-pause, earning hold/rejection, suspension), never sent by the client. Refused after `appeals.window_days` (14). Business subjects only for business appellants, partner subjects only for partners (CHECK in SQL). `reply_due_at` = 10 working days (`appeals.reply_working_days`) |
| **Errors** | `appeal_window_closed` (new), `appeal_exists` (an open appeal for the same subject already exists; `svc_submit_appeal`, unique index `appeals_one_open_per_subject_uq`, `0021`), `forbidden`, `not_found`, `validation_failed`, `rate_limited` |
| **Side effects** | `appeal.received` (inbox + email), `admin.appeal_received` email to active `super_admin` and `support` admins (ids, appellant and subject types and the reply date only; `0022`), audit `appeal.submit`. The `admin:queue` `queue_changed` broadcast is sent **by the Edge Function after the commit** (`svc_submit_appeal` returns it as `_broadcasts` since `0022`), never on a replay or a refusal; a Realtime outage still returns 201 |
| **Manager scope (`0022`)** | A manager with the reply-to-issues permission may appeal only subjects on their own branches |
| **Idempotency** | Required |
| **Rate limit** | **3 per day per user** (confirmed 2026-12-08, D76) |

### `appeal-decide` (built in Stage F)

| Field | Value |
| ----- | ----- |
| **Roles** | `super_admin`, `moderator`, `support`, `sales` (aal2). With one admin at launch, the written checklist above replaces "a different admin where possible"; permanent bans and partner earning rejections over £20 need the deputy as second reviewer (D47, D38) |

```ts
export const AppealDecideReq = z.object({
  appeal_id: Uuid,
  outcome: z.enum(["upheld", "overturned"]),
  written_reply: z.string().trim().min(20).max(5000),   // reasoned reply sent to the appellant
});
export const AppealDecideRes = z.object({
  status: z.enum(["upheld", "overturned"]),
  decided_at: z.string().datetime(),
  reversed: z.array(z.string()),        // e.g. ["strike"], ["auto_pause"], ["earning_hold"]
  within_sla: z.boolean(),
});
```

|  |  |
| ----- | ----- |
| **Rules** | `overturned` reverses the subject: strike revoked (`admin_revoke_strike`), auto-pause lifted, case outcome changed, earning hold or rejection re-evaluated, suspension lifted. `upheld` keeps it. The written reply is stored in `appeals.written_reply`. If the same admin made the original decision, the response flags it in the audit entry |
| **Errors** | `not_found`, `not_allowed` (already decided), `forbidden`, `mfa_required` |
| **Side effects** | `appeal.decided` (inbox + email with the written reply), audit `appeal.decide` |
| **Idempotency** | Required |

---

## A10. Privacy complaints (built in Stage F)

### `privacy-complaint-submit` (built in Stage F)

| Field | Value |
| ----- | ----- |
| **Purpose** | s. 164A DPA 2018 complaint from `/legal/privacy-complaint` or the app (D58, INF-46). Email complaints are entered by support in the register (ADM-73) |
| **Caller / auth** | Anyone: signed in (user linked) or signed out (reply email required, CAPTCHA) |

```ts
export const PrivacyComplaintSubmitReq = z.object({
  subject: z.string().trim().min(3).max(200),
  body: z.string().trim().min(1).max(10000),
  email: z.string().email().optional(),          // required when signed out
  captcha_token: z.string().optional(),          // required when signed out on web
});
export const PrivacyComplaintSubmitRes = z.object({
  complaint_id: Uuid,
  status: z.literal("received"),
  ack_due_at: z.string().datetime(),             // 30 days, computed on the server
});
```

|  |  |
| ----- | ----- |
| **Rules** | Inserts `public.privacy_complaints` (`ack_due_at` = now + `privacy_complaints.ack_days`). The body is free text: it is **never logged, never sent to Sentry or PostHog**. The confirmation screen uses plain wording suitable for readers aged 16+. `privacy_complaint_alerts` alerts admins on day 21 if it hasn't been acknowledged |
| **Errors** | `validation_failed` (e.g. `email` missing when signed out, or the CAPTCHA check failed), `rate_limited`. **Never silently blocked:** on `rate_limited` the form shows "Email privacy@stuco.app instead" (D76; copy in Part 1 §2.10) |
| **Side effects** | Admin queue broadcast, audit `privacy_complaint.submit` (id only). Acknowledgement (`privacy_complaint.acknowledged`) and the written outcome (`privacy_complaint.outcome`) are sent by admins from the register |
| **Idempotency** | Required. Signed-out callers use the guest scope (Part 1 §1.6; built in Stage G): the key is scoped to a hash of a valid `X-Stuco-Installation` header, or of the salted IP hash, so two guests sending the same key both run and a signed-in user never shares a guest's result |
| **Rate limit** | 10 per day per signed-in user; 20 per hour per IP with CAPTCHA when signed out (confirmed, D76). Over the limit the form shows "Email privacy@stuco.app instead" (the rule's `overLimitMessage` in `rate-limits.ts`). Until `TRUSTED_PROXY_HOPS` is verified on staging, per-user limits stay alongside the IP limit (OQ-GAP-64) |

---

## A11. Growth: waitlist and referral (built in Stage G)

### `waitlist-join`

| Field | Value |
| ----- | ----- |
| **Purpose** | Join a city's waitlist with an explicit, unticked-by-default launch-email opt-in; turn that alert off; or suggest a business (F29, Flow 27 · STU-36, STU-37, ADM-29, ADM-33 · D51) |
| **Caller / auth** | Public, with an optional session. A verified, non-anonymous session whose user has a `profiles` row is a **signed-in student**; anything else (no token, an anonymous staff-device session, a business user without a profile, an invalid token) is a **guest**, who needs an email (`join`) and a Turnstile CAPTCHA token (`join`, `suggest`). `verify_jwt: false`: guests call it with the publishable key only, and `optionalUser` verifies a Bearer token when one is sent |
| **Headers** | `Idempotency-Key` required. `X-Stuco-Installation` **optional** (web guests have none; `INSTALLATION_HEADER_OPTIONAL_FUNCTIONS`): when valid it scopes a guest's key and adds the installation limit |

```ts
// @stuco/core schemas/growth.ts
export const WaitlistJoinReq = z.discriminatedUnion("action", [
  z.object({ action: z.literal("join"), city_id: Uuid.optional(), city_name: z.string().trim().min(1).max(80).optional(),
             launch_alert_opt_in: z.boolean().default(false),          // unticked by default (PECR)
             consent_version: z.string().trim().min(1).max(40).optional(),   // required when ticked
             general_updates_opt_in: z.boolean().default(false),       // OQ-GAP-115: unticked by default
             email: z.string().email().max(254).optional(),             // guests only, lower-cased
             captcha_token: z.string().max(2048).optional() }),         // guests only
  z.object({ action: z.literal("alert_off"), waitlist_id: Uuid }),      // signed-in students only
  z.object({ action: z.literal("suggest"), business_name: z.string().trim().min(1).max(120),
             google_place_id: GooglePlaceId.optional(), city_id: Uuid.optional(),
             reason: z.string().trim().min(1).max(500).optional(),      // "why you love it"
             captcha_token: z.string().max(2048).optional() }),
]);
export const WaitlistJoinRes = z.discriminatedUnion("action", [
  z.object({ action: z.literal("join"), already_joined: z.boolean(), city_name: z.string(),
             city_slug: z.string().nullable(), launch_alert: z.boolean() }),
  z.object({ action: z.literal("alert_off"), launch_alert: z.literal(false) }),
  z.object({ action: z.literal("suggest"), status: z.literal("received"), merged: z.boolean() }),
]);
```

|  |  |
| ----- | ----- |
| **Rules** | `join` needs `city_id` or `city_name`; a ticked box needs `consent_version`; guests need `email` and `captcha_token` (422 `validation_failed` with field paths). A student's `email` is ignored (the account is the contact). `alert_off` from a guest → 401 `unauthenticated`. The source (`web` or `student_app`) comes from `X-Stuco-Client`, never the body. SQL decides the rest: `svc_waitlist_join` (city by id, else the typed name matched to a known city, else the cleaned-up name; never coordinates; the entry first, then a `waitlist` consent row only for a ticked box), `svc_waitlist_alert_withdraw`, `svc_suggest_business` (merged into one lead per Google place, else per name and city; one count per signed-in user per lead; the "why" text goes to `lead_suggestions`). The direct client insert into `leads` is removed in `0022` |
| **Guest privacy** | Guests never learn whether the email was already on the list (no enumeration oracle; OQ-GAP-91): `already_joined` is always `false` for them and `launch_alert` echoes this request's box. A guest `join` is always 201 |
| **Status** | `join`: 201 for a new entry (guests: always 201), 200 when a student was already on the list. `alert_off`: 200. `suggest`: 201 |
| **Errors** | `unauthenticated` (`alert_off` as a guest), `validation_failed` (including a failed CAPTCHA), `account_inactive`, `not_found`, `payload_too_large`, `rate_limited` |
| **Side effects** | Waitlist row, `waitlist` consent row (ticked box only), lead and `lead_suggestions` row. Consent-gated analytics for students only, best effort: `waitlist_joined` for a new entry (with `city_name_normalised` = the stored city name, or `other` when the typed name matched no city, so free text never reaches PostHog) and `business_suggested`; guests send nothing. When the guest later signs up, the entry and its consent rows move to the new account. The launch email itself is the one-off `admin_send_waitlist_launch_alert` (ADM-33, aal2 admin through PostgREST), which checks the waitlist consent at send time |
| **Logging** | The waitlist id for students only. Email, city name, business name and reason are never logged |
| **Idempotency** | Required. Students: per user. Guests: the guest scope (Part 1 §1.6) |
| **Rate limit** | Confirmed (D82; OQ-GAP-94 closed), counted after the replay lookup: 20 per hour per signed-in user; guests 30 per hour per IP (salted IP hash) and, when `X-Stuco-Installation` is valid, 10 per hour per installation (an HMAC of the header under `RATE_LIMIT_IP_SALT`, never the raw value) |
| **Retention** | An unconverted guest entry is deleted 90 days after the requested city launches unless the guest opted in to general updates (`private.job_waitlist_guest_purge`, D78, `0023`); an entry with no known city, or for a city with no launch date, is deleted 365 days after sign-up (OQ-LEG-14, `0024`). A ticked `general_updates_opt_in` keeps the entry past both rules until the guest withdraws (`svc_waitlist_join` records it in `waitlist.general_updates_opt_in_at`; an unticked box never withdraws, OQ-GAP-115) |

### `referral-attach`

| Field | Value |
| ----- | ----- |
| **Purpose** | A signed-in student who gave no partner code at sign-up adds one, **once**, within `referral.attach_window_days` (7) of signing up (D38a; founder decisions §2.4 · STU-05). A recorded code is never changed |
| **Caller / auth** | Signed-in student. Anonymous sessions (staff devices) → 403 `forbidden`, before the idempotency layer |

```ts
// @stuco/core schemas/auth.ts
export const ReferralAttachReq = z.object({
  partner_code: PartnerCode,                                   // 4–12 letters or digits; upper-cased by the server
  code_source: z.enum(["link", "typed", "pasted"]).default("typed"),
});
export const ReferralAttachRes = z.object({
  partner_applied: z.literal(true),
  already_attached: z.boolean(),                               // the same code was already recorded (a safe retry)
  recorded_at: IsoDateTime,
});
```

|  |  |
| ----- | ----- |
| **Rules** | `svc_attach_referral(p_user, p_partner_code)` (`0022`, service role) decides everything: the profile exists (`not_found`) and is active (`account_inactive`); a code already recorded → `referral_already_recorded` (409), unless it is the same code (`already_attached: true`); outside the window → `referral_window_closed` with `details.days`; an unknown, inactive or own partner's code → `partner_code_invalid`. Unlike `profile-bootstrap`, a code in the wrong format is refused (422). For a student who is already verified, the partner earnings are backfilled (normal hold and fraud review; OQ-GAP-93). Audit row written |
| **Errors** | `unauthenticated`, `forbidden`, `validation_failed`, `not_found`, `account_inactive`, `referral_already_recorded`, `referral_window_closed`, `partner_code_invalid`, `rate_limited` |
| **Side effects** | Referral row and `profiles.referral_recorded_at`; consent-gated `partner_code_applied` for a new attach. The log line carries the user id only, never the code. No broadcasts |
| **Status** | 200 (nothing the client addresses is created) |
| **Idempotency** | Required |
| **Rate limit** | Confirmed (D82): 5 per hour per user, counted after the replay lookup. SQL allows one attach; the limit stops partner-code probing |

---

## Checklist additions

| ✓ | Item |
| ----- | ----- |
| ☑ | Add `private.resend_events`: built in `0022` (not `0021`), with the claim, finish and apply RPCs |
| ☐ | Add `branch.moved`, `branch.status`, `team.removed`, `billing.plan_ending`, `billing.choose_free`, `admin.signout_all` to the audit action list and to the notification type seed |
| ☐ | Store `CRON_SHARED_SECRET` (Vault and Edge environment) and `REVALIDATE_SECRET` (Edge environment and the web app's Vercel environment, same value) per environment, never in code ([environment-setup runbook](../runbooks/environment-setup.md)) |
| ☐ | Confirm which admin functions are allowed through the admin host only (middleware) **and** by role inside the function |
| ☐ | Ask a solicitor to check the account deletion wording in A4 and the Free-plan transition in A5 against consumer and subscription rules before launch |
| ☑ | Add error codes `refund_not_eligible`, `already_refunded`, `confirmation_mismatch`, `already_closed`, `appeal_window_closed`, `age_confirmation_required` and `last_owner` to the §2 error catalogue. **Stage G:** all of them, with `refund_window_closed`, `reauth_required` and their copy, are in Part 1 §2.1–§2.9 and `errors.ts` (D74, INF-49; OQ-GAP-83 closed) |
| ☐ | Add audit actions `billing.delayed_launch_refund`, `billing.refunded`, `business.close`, `appeal.submit`, `appeal.decide`, `privacy_complaint.submit` |
| ☑ | Build the five planned Stage C functions (A5, A9, A10) with the RPCs they need in `0021_api_support.sql`: done in Stage F except `admin-refund-delayed-launch` (P1b in scope v2) |
| ☑ | Stage G: `team-remove`, `admin-restore`, `admin-business-create`, `admin-business-import` (inline CSV), `student-device-revoke`, `branch-set-status`, `resend-webhook` (Svix), the weekly staff-device user clean-up job, plus `revalidate-web`, `admin-city-launch-date`, `admin-owner-recovery`, `waitlist-join` and `referral-attach` (founder decisions §6; built in Stage G with `0022`) |
