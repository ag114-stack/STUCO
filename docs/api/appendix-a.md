# API and Edge Functions specification — Appendix A

> Source: STUCO API & Edge Functions Specification v1.0, Appendix A.
> **Stage F amendments (2026-12-08, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):** A1 (jobs refused in Bath Lite, PostHog ledger, heartbeats), A5 (`business-close` re-authentication), and the build status of A5, A9 and A10. Deviations still open are in [open-questions.md](../decisions/open-questions.md) §6, "Stage F".
> **Founder decisions (2026-12-08, [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)):** A1 (P1b jobs, staff-user clean-up), A2 (`health` confirmed), A3 (`team-remove` IN), A4, A5 (refund window; `admin-refund-delayed-launch` P1b; `already_closed` removed from `business-close`; `reauth_required`), A6, A8 (Svix signature), A9 (appeals procedure, 3 per day), A10 (limits confirmed, never silently blocked) and the checklist are amended. [`docs/decisions/2026-12-08-founder-decisions.md`](../decisions/2026-12-08-founder-decisions.md) wins where they disagree.

The API spec is already complete across **Parts 1–3**, so there's no numbered Part 4. Part 3 did list some Edge Functions in the index without full schemas. This appendix fills those gaps so the developer isn't left guessing. It follows the same conventions as Parts 1–3: zod request and response, errors from the §2 catalogue, side effects, idempotency and rate limits.

| Section | Functions |
| ----- | ----- |
| A1 | `cron-dispatch` (internal) |
| A2 | `health` and `revalidate-web` (internal) |
| A3 | Business: `branch-set-status`, `team-remove` |
| A4 | Student: `student-device-revoke`, `account-delete-cancel` |
| A5 | Billing: `billing-choose-free` (P1b), `billing-resume` (P1b), `admin-refund-delayed-launch` (P1b), `business-close` (built in Stage F) |
| A6 | Admin: `admin-set-plan`, `admin-user-signout`, `admin-business-create`, `admin-business-import`, `admin-branch-move` (P1b), `admin-edit`, `admin-restore` (IN, ADM-07) |
| A7 | Partner: `partner-statement` |
| A8 | Inbound: `resend-webhook` |
| A9 | Appeals: `appeal-submit`, `appeal-decide` (built in Stage F) |
| A10 | Privacy complaints: `privacy-complaint-submit` (built in Stage F) |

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
]);
export const CronDispatchRes = z.object({ job: z.string(), processed: z.number().int(), failed: z.number().int(), skipped: z.number().int() });
```

| Job | What it does | Notes |
| ----- | ----- | ----- |
| `billing_phase_sync` | Rebuilds the renewal items (and checks the start date) of each subscription or FP schedule renewing within 8 days, only if it differs. **Refused in Bath Lite** (403 `feature_disabled`): renewal is P1b and no renewal can start before September 2028 | §10.3 |
| `billing_reconcile` | Compares Stripe with `businesses.plan`, Loyalty and location count. Differences go to the admin queue, **never auto-fixed** | §10.3 |
| `guarantee_extend` | Pushes the renewal schedule's start back 6 months for each **eligible** Founding Partner in the city (active, paid-up, in Good Standing on the Guarantee Date), once per subscription. Never a cash refund. **Built in Stage F, but the automation (ADM-47) is P1b in scope v2**: at launch the Guarantee is calculated by hand at the Guarantee Date. Whether `guarantee_check` stays scheduled or is gated in `0022` is OQ-SCOPE-23 | §10.7, B3, D29 |
| `retention_storage` | Deletes rejected ID photos after 30 days and report photos with closed cases. Clears `photo_path` and `id_image_path` afterwards. **Stage F:** `svc_queue_retention_storage` moves expired report photos into `private.storage_deletions`, then every pending object (retention and failed account-deletion removals) is removed and confirmed (`svc_confirm_storage_deletion`). Rejected ID photos are not queued yet (P2; OQ-GAP-61) | D50 |
| `account_delete_finalise` | Calls `svc_prepare_account_deletion` (refuses with `last_owner` if the user is still the last owner of a live business), deletes storage paths, deletes the person in PostHog by `analytics_id`, then deletes the auth user. Sentry is not called: Edge and app events never carry a user id or other personal data (CLAUDE.md rule 3), so there is nothing to delete there. **Stage F (ADR-018 decision E):** PostHog is deleted here, after the 7-day grace, never at request. `svc_prepare_account_deletion` records each `analytics_id` in `private.analytics_deletions` (pseudonymous id only) and the row is confirmed after the PostHog call; unconfirmed rows are retried daily. A Storage object that fails to delete stays in `private.storage_deletions` for `retention_storage` and does not stop the account being deleted | D05 |
| `business_user_delete` | Same as above for owners and managers whose business closed 30+ days ago | Migration 0016, C20 |
| `partner_statements` | Sends monthly summary emails and CSVs. **Refused in Bath Lite** (403 `feature_disabled`): P1b, with no SQL wrapper or schedule | §12.4 |
| `acting_owner_reminders` | Owner-invite reminder after 60 days for acting-owner accounts, plus an admin list update. If ownership stays unconfirmed, admin may restrict features or suspend after review (manual, never automatic). **Refused in Bath Lite** (403 `feature_disabled`): the acting-owner path is **P1b** (scope v2; D62, OQ-GAP-14) | ADM-72, D62 |
| Staff-device user clean-up (Stage G; job name set when built) | Weekly: deletes unused anonymous staff-device auth users (never linked, or linked and revoked) | OQ-GAP-11, ADR-007 |

**SQL jobs in P1b rows (no `cron-dispatch` job):** `partner_budget_expiry` (INF-48, `0015`, daily 04:30 UTC) is P1b in scope v2 but already scheduled; it cannot act until about 12.5 months after launch. Whether it stays scheduled is OQ-SCOPE-23. `case_deadlines` (BP-45) **runs at launch**.

**Errors:** `unauthenticated` (bad secret), `validation_failed`, `feature_disabled` (a job refused in Bath Lite). Partial failures are returned in `failed` and written to `job_heartbeats` (`svc_job_heartbeat` writes `dispatch:<job>` with status `ok`, `partial` or `error` and counts only), so one bad user never stops the job. `cron-dispatch` skips maintenance mode.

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
| **Caller** | Edge Functions after a public change (`admin-edit`, `offer-live-edit`, `branch-set-status`, `admin-business-create`) |
| **Auth** | Shared secret `REVALIDATE_SECRET`, sent in a header |
| **Body** | `{ tags: string[] }` where tags are `offer:{id}`, `branch:{id}`, `business:{slug}`, `city:{slug}`. Max 50 tags |
| **Behaviour** | Calls the Next.js route handler `/api/revalidate`, which runs `revalidateTag` for each tag |
| **Failure** | Never fails the caller. Logged, and retried once after 30 s. Public pages still refresh within 5 minutes through ISR |

---

## A3. Business: branches and team

### `branch-set-status`

| Field | Value |
| ----- | ----- |
| **Purpose** | Deactivate or reactivate a branch (F35, BP-21) |
| **Caller / auth** | Owner (any branch), or manager with content permission for that branch |
| **Links** | BP-21, F35, D27 |

```ts
export const BranchSetStatusReq = z.object({
  branch_id: Uuid,
  active: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});
export const BranchSetStatusRes = z.object({
  branch_id: Uuid,
  status: z.enum(["active", "deactivated"]),
  offers_paused: z.number().int(),      // offers that only ran here
  devices_revoked: z.number().int(),
  billing_pending: z.boolean(),         // true if the Stripe update is queued
});
```

|  |  |
| ----- | ----- |
| **Deactivate** | Offers valid **only** at this branch are paused (`paused_by = business`). Offers valid at several branches keep running here removed. Staff devices on the branch are revoked and their anonymous auth users deleted. Stamps and history are kept |
| **Reactivate** | Branch returns to `active`. Paused offers stay paused (the owner resumes them) |
| **Billing** | Deactivating reduces the location count. Stripe is updated through `billing-sync` (B2 rules). Failure sets `billing_pending` |
| **Errors** | `forbidden`, `not_found`, `last_branch` (cannot deactivate the only active branch on a Founding Partner plan without first choosing Free: *"Deactivate the business instead, or change your plan first"*) |
| **Side effects** | Audit `branch.status`, broadcast `biz:{id}`, `revalidate-web` with `branch:{id}` |
| **Idempotency** | Required. Setting the same status twice is a no-op with `replayed: true` |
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
| **Rules** | Sets `removed_at`. Access ends immediately because RLS helpers read the tables (ADR-006). Content they created stays and belongs to the business. Removing the last owner → `last_owner`. An owner cannot remove themselves unless another owner exists |
| **Side effects** | Audit `team.remove`, email to the removed person (`team.removed`, essential), inbox to owners |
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
| **Errors** | `not_found` (also for another user's device), `conflict` (already revoked, returned as success with the original timestamp). Built in Stage G with a student device revoke RPC (`0022`, OQ-GAP-37) |
| **Side effects** | Sets `student_devices.revoked_at`, deletes `private.device_secrets` row, broadcasts `device:{id}` `revoked` so the phone wipes its secret and signs out. The **current** device can revoke itself, which signs it out too |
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
| **Errors** | `refund_window_closed` (new, D74), `refund_not_eligible`, `already_refunded` (409 once Part 1 §2.10 lands), `subscription_not_found`, `stripe_error`, `forbidden` |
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
  reauth_token: z.string().max(8192).optional(),  // required for the owner path; refused → reauth_required (D74; Stage F returns validation_failed on reauth_token until errors.ts lands it)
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
| **Errors** | `forbidden`, `not_found`, `confirmation_mismatch` (new), `reauth_required` (missing or stale `reauth_token`; decided, D74, Part 1 §2.10; Stage F returns `validation_failed` on `reauth_token` until then), `mfa_required` (admin path). **An already closed business is a replay: 200 with zero counts, never an error** (decided 2026-12-08; OQ-GAP-80 closed), so `already_closed` is not raised here |
| **Side effects** | Email to owners and managers (`business.closed`, queued in SQL), `biz:{id}` broadcast, audit `business.close`, `revalidate-web` for the brand and branches (deferred to Stage G with `revalidate-web`). Each revoked staff device is signed out with `svc_sign_out_all` before its anonymous auth user is deleted |
| **Idempotency** | Required |

---

## A6. Admin

All admin functions require `aal2`, check `is_admin(roles)`, write to the audit log with a `reason`, and are rate limited to 120 per minute per admin (§11.0 Part 3).

### `admin-set-plan`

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
| **Roles** | `super_admin`, `sales` (plans on businesses they own) |
| **Rules** | Changing plan to Free with a live subscription goes through `billing-choose-free`'s logic and needs `reason`. Granting a plan without Stripe sets `plan_exception = true` so billing reconciliation ignores it |
| **Side effects** | Updates the business, calls `svc_set_loyalty_state` (wrapper of `private.set_loyalty_state`, Part 2 §8.4), updates Stripe if a subscription exists, audit `admin.plan_change` |
| **Errors** | `not_allowed`, `reason_required`, `stripe_error` (the DB change is rolled back) |
| **Idempotency** | Required |

### `admin-user-signout`

| Field | Value |
| ----- | ----- |
| **Purpose** | Signs a student out of every device (ADM-24, support request) |
| **Roles** | `super_admin`, `support` |
| **Request** | `{ user_id, reason }` |
| **Response** | `{ devices_revoked: number, sessions_revoked: boolean }` |
| **Side effects** | Revokes all `student_devices`, deletes secrets, broadcasts `revoked`, calls the Auth admin API to sign out all sessions. Audit `admin.signout_all` |
| **Errors** | `not_found`, `forbidden` |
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
| **Build** | Stage G (ADM-26). The claim link is `https://stuco.app/business/claim/{token}`; `business.stuco.app` short links redirect to it (D64). A `whatsapp_link` claim may be accepted with a different email and is then flagged for the ownership check (ADM-27, D64; `0022` records the channel) |
| **Rules** | Business created with `owner_confirmed = false` and `status = pending` (or `approved` if `pre_approve`). Offers saved as drafts in `pending_review` (or `draft` if incomplete). **No owner is attached until the claim is accepted.** Claim invite created with `claim_business` (14 days) |
| **Errors** | `slug_reserved` (server picks another automatically), `duplicate_place`, `validation_failed` (per-row details), `forbidden` |
| **Idempotency** | Required |

### `admin-business-import`

| Field | Value |
| ----- | ----- |
| **Purpose** | Bulk creation from a CSV (Bath launch list, ADM-26) |
| **Roles** | `super_admin`, `sales` |
| **Request** | `{ file_path, dry_run: boolean }`. The CSV is uploaded to Storage `imports/` with a signed URL first |
| **Columns** | `display_name, category_slug, type, address_line1, town, postcode, lat, lng, google_place_id, phone, website, contact_email` |
| **Response** | `{ job_id, dry_run, rows: number, created: number, skipped_duplicates: number, errors: Array<{ row: number, field: string, message: string }> }` |
| **Rules** | Dry run validates everything and creates nothing. A real run is all-or-nothing **per row** (each row in its own transaction). Duplicates by Google place ID or postcode + name are skipped and reported. Max 500 rows per file |
| **Errors** | `validation_failed` (file-level, e.g. missing columns), `not_allowed` |
| **Idempotency** | Required. A replay with the same file hash returns the original job |
| **Rate limit** | 5 imports per day per admin |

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

These are thin Edge Function wrappers around `admin_edit_content` and `admin_restore_version` (Part 3 §11.2). They exist so the Edge layer can call `revalidate-web` and the image pipeline. Both are **IN** and built in Stage G (`admin-restore` for ADM-07, scope v2).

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
| **Auth** | **Svix signature checked on the raw body** before parsing (decided 2026-12-08; built in Stage G). ⚠️ Confirm the header names on staging (OQ-VER-17) |
| **Events handled** | `email.bounced` (hard), `email.complained`, `email.delivery_delayed` (logged only) |

| Event | Action |
| ----- | ----- |
| Hard bounce | `private.email_suppressions (reason = bounce)`. If the address is a **university** domain during a yearly re-check, mark the verification for the graduation flow (STU-17) and queue `verify.result` with `expired_bounce` |
| Complaint | Suppress, and set the user's marketing consent to withdrawn with `consent_records` (`granted = false`) |
| Delayed | Log only |

|  |  |
| ----- | ----- |
| **Idempotency** | Store the Resend event ID in `private.stripe_events`-style table `private.resend_events` (new; planned migration `0021_api_support.sql`). Replays return 200 |
| **Response** | Always 200 once the signature is valid, so Resend doesn't retry forever. Invalid signature → 400 |
| **Rate limit** | None (provider-controlled) |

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
| **Side effects** | `appeal.received` (inbox + email), admin queue broadcast, audit `appeal.submit` |
| **Idempotency** | Required |
| **Rate limit** | Confirmed 2026-12-08 (D76; was ⚠️ To set): **3 per day per user**. `rate-limits.ts` still holds the provisional Stage F value of 10 per day until Phase 2 (OQ-GAP-83) |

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
| **Idempotency** | Required |
| **Rate limit** | Confirmed 2026-12-08 (D76; was ⚠️ To set, generous enough never to block a genuine complaint): 10 per day per signed-in user; 20 per hour per IP with CAPTCHA when signed out. Until `TRUSTED_PROXY_HOPS` is verified on staging, per-user limits stay alongside the IP limit (OQ-GAP-64) |

---

## Checklist additions

| ✓ | Item |
| ----- | ----- |
| ☐ | Add `private.resend_events` to migration `0021_api_support.sql` (called 0017 in the design docs) |
| ☐ | Add `branch.moved`, `branch.status`, `team.removed`, `billing.plan_ending`, `billing.choose_free`, `admin.signout_all` to the audit action list and to the notification type seed |
| ☐ | Store `CRON_SHARED_SECRET` and `REVALIDATE_SECRET` in Vault and in each function's environment, never in code |
| ☐ | Confirm which admin functions are allowed through the admin host only (middleware) **and** by role inside the function |
| ☐ | Ask a solicitor to check the account deletion wording in A4 and the Free-plan transition in A5 against consumer and subscription rules before launch |
| ☐ | Add error codes `refund_not_eligible`, `already_refunded`, `confirmation_mismatch`, `already_closed`, `appeal_window_closed`, `age_confirmation_required` and `last_owner` to the §2 error catalogue. **2026-12-08:** `appeal_window_closed` is now in Part 1 §2.9; the rest, with `refund_window_closed`, `reauth_required` and their copy, are in Part 1 §2.10 and land with `errors.ts` in Phase 2 (D74, INF-49) |
| ☐ | Add audit actions `billing.delayed_launch_refund`, `billing.refunded`, `business.close`, `appeal.submit`, `appeal.decide`, `privacy_complaint.submit` |
| ☑ | Build the five planned Stage C functions (A5, A9, A10) with the RPCs they need in `0021_api_support.sql`: done in Stage F except `admin-refund-delayed-launch` (P1b in scope v2) |
| ☐ | Stage G: `team-remove`, `admin-restore`, `admin-business-create`, `admin-business-import`, `student-device-revoke`, `branch-set-status`, `resend-webhook` (Svix), the weekly staff-device user clean-up job (founder decisions §6) |
