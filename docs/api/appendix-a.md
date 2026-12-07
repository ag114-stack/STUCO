# API and Edge Functions specification — Appendix A

> Source: STUCO API & Edge Functions Specification v1.0, Appendix A.

The API spec is already complete across **Parts 1–3**, so there's no numbered Part 4. Part 3 did list some Edge Functions in the index without full schemas. This appendix fills those gaps so the developer isn't left guessing. It follows the same conventions as Parts 1–3: zod request and response, errors from the §2 catalogue, side effects, idempotency and rate limits.

| Section | Functions |
| ----- | ----- |
| A1 | `cron-dispatch` (internal) |
| A2 | `health` and `revalidate-web` (internal) |
| A3 | Business: `branch-set-status`, `team-remove` |
| A4 | Student: `student-device-revoke`, `account-delete-cancel` |
| A5 | Billing: `billing-choose-free`, `billing-resume` |
| A6 | Admin: `admin-set-plan`, `admin-user-signout`, `admin-business-create`, `admin-business-import`, `admin-branch-move`, `admin-edit`, `admin-restore` |
| A7 | Partner: `partner-statement` |
| A8 | Inbound: `resend-webhook` |

---

## A1. `cron-dispatch` (internal)

| Field | Value |
| ----- | ----- |
| **Purpose** | Runs the cron jobs that need Stripe, the Auth admin API or Storage (architecture §6.5; migrations 0014 and 0016) |
| **Caller** | pg_cron → `pg_net` only. Never a client |
| **Auth** | `x-cron-secret` header, compared in constant time with the Vault secret. Anything else returns 401 |
| **Idempotency** | Each job is idempotent by design: it re-reads state before acting, and marks each subscription or user as done |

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
| `billing_phase_sync` | Rebuilds phase 2 of each subscription renewing within 8 days, only if it differs | §10.3 |
| `billing_reconcile` | Compares Stripe with `businesses.plan`, Loyalty and location count. Differences go to the admin queue, **never auto-fixed** | §10.3 |
| `guarantee_extend` | Pushes phase 1 end back 6 months for each Founding Partner subscription in the city, once per subscription | §10.7, B3 |
| `retention_storage` | Deletes rejected ID photos after 30 days and report photos with closed cases. Clears `photo_path` and `id_image_path` afterwards | D50 |
| `account_delete_finalise` | Calls `svc_prepare_account_deletion`, deletes storage paths, deletes the person in PostHog and Sentry, then deletes the auth user | D05 |
| `business_user_delete` | Same as above for owners and managers whose business closed 30+ days ago | Migration 0016, C20 |
| `partner_statements` | Sends monthly summary emails and CSVs | §12.4 |
| `acting_owner_reminders` | Reminder after 60 days for acting-owner accounts, plus an admin list update | ADM-72 |

**Errors:** `unauthenticated` (bad secret), `validation_failed`. Partial failures are returned in `failed` and written to `job_heartbeats`, so one bad user never stops the job.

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
| **Purpose** | Remove a manager or owner from the business (BP-24, F18) |
| **Caller / auth** | Owner only |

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
| **Errors** | `not_found` (also for another user's device), `conflict` (already revoked, returned as success with the original timestamp) |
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
export const AccountDeleteCancelRes = z.object({ status: z.literal("active") });
```

|  |  |
| ----- | ----- |
| **Errors** | `deletion_window_passed` (after 7 days: *"Your account has been deleted. You can sign up again."*), `not_found` (no pending deletion) |
| **Side effects** | `svc_cancel_account_deletion`. Clears `deletion_requested_at`. Sends `account.deletion` email with stage `cancelled`. Audit entry |
| **Idempotency** | Required |
| **Rate limit** | 5 per hour per user |

---

## A5. Billing: Free and resume

### `billing-choose-free`

| Field | Value |
| ----- | ----- |
| **Purpose** | Founding Partner or Pro chooses Free at the end of the paid period (D30) |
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
| **Rules** | Releases the Subscription Schedule and sets `cancel_at_period_end = true`. The business keeps all features until `ends_at`. Punch cards freeze then, not now |
| **Errors** | `subscription_not_found`, `forbidden`, `fp_already` is not relevant here |
| **Side effects** | Reminder email `billing.plan_ending` (essential). Audit `billing.choose_free` |
| **Idempotency** | Required |

### `billing-resume`

| Field | Value |
| ----- | ----- |
| **Purpose** | Undo a Free choice before the period ends |
| **Caller / auth** | Owner only |
| **Request / response** | `{ business_id }` → `{ plan, renews_at }` |
| **Rules** | Only allowed while `cancel_at_period_end = true` and `ends_at` is in the future. Re-creates phase 2 of the schedule from current state (same logic as `billing_phase_sync`) |
| **Errors** | `subscription_not_found`, `not_allowed` (period already ended: *"Your plan has ended. Start a new plan from the billing page."*) |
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
| **Side effects** | Updates the business, calls `private.set_loyalty_state`, updates Stripe if a subscription exists, audit `admin.plan_change` |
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
| **Purpose** | Moves or merges a branch between businesses (F37 scenario D, ADM-70) |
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

These are thin Edge Function wrappers around `admin_edit_content` and `admin_restore_version` (Part 3 §11.2). They exist so the Edge layer can call `revalidate-web` and the image pipeline.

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
| **Auth** | Webhook signature header checked against the raw body ⚠️ **verify Resend's current signing method and header names before building** |
| **Events handled** | `email.bounced` (hard), `email.complained`, `email.delivery_delayed` (logged only) |

| Event | Action |
| ----- | ----- |
| Hard bounce | `private.email_suppressions (reason = bounce)`. If the address is a **university** domain during a yearly re-check, mark the verification for the graduation flow (STU-17) and queue `verify.result` with `expired_bounce` |
| Complaint | Suppress, and set the user's marketing consent to withdrawn with `consent_records` (`granted = false`) |
| Delayed | Log only |

|  |  |
| ----- | ----- |
| **Idempotency** | Store the Resend event ID in `private.stripe_events`-style table `private.resend_events` (new; planned migration `0020_api_support.sql`). Replays return 200 |
| **Response** | Always 200 once the signature is valid, so Resend doesn't retry forever. Invalid signature → 400 |
| **Rate limit** | None (provider-controlled) |

---

## Checklist additions

| ✓ | Item |
| ----- | ----- |
| ☐ | Add `private.resend_events` to migration `0020_api_support.sql` (called 0017 in the design docs) |
| ☐ | Add `branch.moved`, `branch.status`, `team.removed`, `billing.plan_ending`, `billing.choose_free`, `admin.signout_all` to the audit action list and to the notification type seed |
| ☐ | Store `CRON_SHARED_SECRET` and `REVALIDATE_SECRET` in Vault and in each function's environment, never in code |
| ☐ | Confirm which admin functions are allowed through the admin host only (middleware) **and** by role inside the function |
| ☐ | Ask a solicitor to check the account deletion wording in A4 and the Free-plan transition in A5 against consumer and subscription rules before launch |
