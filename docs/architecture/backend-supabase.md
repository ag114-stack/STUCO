# Backend architecture (Supabase)

> Source: STUCO Technical Architecture Document v1.0 — §6. Illustrative SQL here explains the design; the authoritative SQL is in supabase/migrations/.

## 6. Backend (Supabase)

### 6.1 Schemas

| Schema | Exposed to the API? | Contents |
| ----- | ----- | ----- |
| `public` | ✅ Yes, protected by RLS | Every table the apps read or write: profiles, businesses, branches, offers, redemptions, cases and so on. Also the public views (`v_public_*`) |
| `private` | ❌ Never | Secrets (`device_secrets`), tokens (`device_link_tokens`, `invites`, `used_qr_tokens`), idempotency keys, rate limits, location samples, message log, helper functions |
| `extensions` | ❌ | PostGIS, pg_trgm, pgcrypto, citext, unaccent, pg_net |
| `cron` | ❌ | pg_cron jobs |
| `auth`, `storage`, `realtime` | Managed by Supabase | We only add policies (Storage, Realtime) and the access-token hook |

**Write rules:**

| What | How it's written |
| ----- | ----- |
| Profile fields, favourites, follows, settings toggles | Direct table writes, with RLS |
| Offer drafts, branch profile edits | Direct writes with RLS. A trigger blocks changes to protected columns (§6.3.4) |
| Status changes, live edits, moderation | **RPC only** (`submit_offer`, `admin_moderate`, `admin_edit_content`) |
| Redemptions, stamps, code reveals, earnings, billing state | **Edge Function → `SECURITY DEFINER` RPC only.** No insert policy exists for clients |

### 6.2 Identity and access-token claims

A **Custom Access Token Hook** (a Postgres function, `private.custom_access_token_hook`) adds a `stuco` claim each time a token is issued or refreshed:

```json
{
  "stuco": {
    "roles": ["student", "business_user"],
    "admin_role": null,
    "staff": null,
    "partner_ids": []
  }
}
```

For a staff device:

```json
{ "stuco": { "roles": ["staff_device"], "staff": { "device_id": "…", "business_id": "…", "branch_id": "…" } } }
```

| Role | Comes from |
| ----- | ----- |
| `student` | A row in `profiles` |
| `business_user` | A row in `business_users` plus at least one active `team_members` row |
| `staff_device` | An active `staff_devices` row for this anonymous auth user |
| `admin_role` | `admin_users.role`, where `active = true` |
| `partner_ids` | `partner_users` rows |

**Important rule:** claims are **only used for routing and UX** (which app mode to open, which web area to show). **RLS helper functions always check the tables**, because claims can be up to an hour out of date. For example, a manager who has just been removed still has the old claim, but RLS refuses them straight away.

⚠️ **Verify:** that the Custom Access Token Hook is available on your Supabase plan, and how it's configured (Dashboard → Auth → Hooks).

### 6.3 Row Level Security strategy

#### 6.3.1 Helper functions (`private`, `SECURITY DEFINER`, `STABLE`, `search_path = ''`)

| Function | Returns true when |
| ----- | ----- |
| `private.uid()` | Wraps `(select auth.uid())`, so Postgres works it out once per query rather than once per row |
| `private.is_admin(roles admin_role[] default null)` | The caller is an active admin **and** the token has `aal = 'aal2'` (MFA passed). If `roles` is given, the admin's role must be in it |
| `private.is_verified_student()` | The profile tier is `verified_student`, the latest verification hasn't expired, and the status is `active` |
| `private.business_role(b uuid)` | Returns `'owner'`, `'manager'` or null for the caller in business `b` (active `team_members` row only) |
| `private.is_business_owner(b uuid)` | `business_role(b) = 'owner'` |
| `private.can_manage_branch(br uuid, perm text default 'content')` | The caller is an owner of that branch's business, **or** a manager with `all_branches` or a `team_member_branches` row for `br`, **and** the relevant permission switch (`can_edit_content`, `can_reply_issues`, `can_view_stats`, `can_manage_devices`) is on |
| `private.managed_branch_ids(b uuid)` | Array of branch IDs the caller can manage in `b` |
| `private.staff_device()` | The caller's active staff device row (`device_id`, `business_id`, `branch_id`), or null if revoked |
| `private.is_partner_member(p uuid)` | A `partner_users` row exists for the caller and partner `p` |
| `private.setting(key text)` | Reads `public.settings.value` |

**Performance rules for policies** (as recommended in the Supabase docs, ⚠️ verify the current guidance):

* Wrap auth calls in `(select …)` so they run once per query.
* Index every column a policy filters on (`business_id`, `branch_id`, `user_id`).
* Prefer `branch_id = any(private.managed_branch_ids(business_id))` over correlated subqueries on large tables.

#### 6.3.2 Access by role

| Role | How it's identified | Can read | Can write directly |
| ----- | ----- | ----- | ----- |
| **anon** (guest, public web) | No JWT | `v_public_offers`, `v_public_branches`, `v_public_businesses`, live cities, categories | Nothing (sign-up goes through Auth) |
| **student / member** | `profiles.id = uid()` | Own profile, devices, verifications, redemptions, punch cards, cases, inbox, favourites, follows. Public views, filtered by tier and `show_student_offers` | Own profile fields (not tier or status), favourites, follows, notification preferences |
| **owner** | `business_role(b) = 'owner'` | Everything for their business: all branches, offers, punch card templates, team, devices, cases, analytics views, subscription, invoices | Business profile, branches, offer drafts, templates, team settings (protected columns blocked by trigger) |
| **manager** | `can_manage_branch(br, perm)` | Business profile (read only). **Their branches only:** offers that touch those branches, devices, cases, analytics | Branch profile (own branches), offer drafts limited to own branches, case replies (if permitted) |
| **staff_device** | `private.staff_device()` not null | Its branch's basic details, today's redemptions and stamps from that device | **Nothing.** Every action goes through Edge Functions |
| **admin** (`aal2`) | `is_admin()` | Everything, filtered by role (below) | Through admin RPCs, which also write the audit log |
| **partner** | `is_partner_member(p)` | Own partner row, referrals (counts and statuses only, **no student names**), payouts | Payout details, through an RPC |
| **service_role** | Edge Functions and cron | Bypasses RLS | — |

**What each admin role can do:**

| Area | super_admin | moderator | support | sales | finance |
| ----- | ----- | ----- | ----- | ----- | ----- |
| Moderation, content editing | ✅ | ✅ | read | read | — |
| Cases | ✅ | ✅ | ✅ | read | — |
| Students (view, suspend, export) | ✅ | read | ✅ | — | — |
| Businesses, branches, move or merge | ✅ | edit content | read | ✅ | read |
| Plans, invoices, payouts | ✅ | — | read | read | ✅ |
| Cities, universities, launch schedule | ✅ | — | — | ✅ | — |
| Settings, flags, admin users | ✅ | — | — | — | — |
| Audit log | ✅ | read own actions | read own actions | — | read |

#### 6.3.3 Example policies

```sql
-- Students see their own redemptions; owners/managers see their branches'; admins see all.
create policy redemptions_select on public.redemptions for select using (
  user_id = private.uid()
  or private.can_manage_branch(branch_id, 'stats')
  or private.is_admin()
);
-- No insert/update/delete policies: only SECURITY DEFINER RPCs (service role) write.

-- Offers: business members see offers of their business, managers only if the offer touches one of their branches.
create policy offers_select_business on public.offers for select using (
  private.is_business_owner(business_id)
  or exists (
    select 1 from public.offer_branches ob
    where ob.offer_id = offers.id
      and ob.branch_id = any(private.managed_branch_ids(offers.business_id))
  )
  or private.is_admin()
);

-- Managers may only edit drafts whose branches are ALL within their scope (read-only otherwise: "Managed by owner").
create policy offers_update_draft on public.offers for update using (
  status in ('draft','changes_requested')
  and (
    private.is_business_owner(business_id)
    or not exists (
      select 1 from public.offer_branches ob
      where ob.offer_id = offers.id
        and not (ob.branch_id = any(private.managed_branch_ids(offers.business_id)))
    )
  )
);

-- Admin tables require MFA (aal2) inside is_admin().
-- No `for all` policies (OQ-IMP-01): one policy per command, same expressions.
create policy settings_admin_select on public.settings for select
  using (private.is_admin(array['super_admin']::public.admin_role[]));
create policy settings_admin_insert on public.settings for insert
  with check (private.is_admin(array['super_admin']::public.admin_role[]));
create policy settings_admin_update on public.settings for update
  using (private.is_admin(array['super_admin']::public.admin_role[]))
  with check (private.is_admin(array['super_admin']::public.admin_role[]));
create policy settings_admin_delete on public.settings for delete
  using (private.is_admin(array['super_admin']::public.admin_role[]));
```

**Policy guardrail:** there are **no `for all` policies** anywhere. Every former `for all` policy is split into `_select`, `_insert`, `_update` and `_delete` policies with the original expressions and roles, and a pgTAP test asserts `pg_policies` has no `cmd = 'ALL'` rows (OQ-IMP-01). Default table privileges for future tables are revoked from `anon` **and** `authenticated` (OQ-IMP-02).

**Public views** (`security_invoker = false`, owned by a role with narrow grants). These return only safe columns for **approved** businesses, **active** branches and **scheduled, live or sold-out** offers. Anon users and students read these rather than the base tables. Tier filtering (hiding student-only offers from people who said they're not students) happens in the `compute_feed` and `search_offers` RPCs, which know who is asking.

#### 6.3.4 Protected-column trigger

`private.tg_protect_columns` runs `BEFORE UPDATE` on `offers`, `businesses`, `branches` and `profiles`. Unless the caller is the service role or an admin, it **raises an error** if any of these change:

* **offers:** `status`, `approved_*`, `redeemed_count`, `featured_weight`, `editors_pick`, `edited_by_stuco`
* **businesses:** `plan`, `founding_partner*`, `loyalty_enabled`, `quality_standing`, `trusted`, `status`, `stripe_customer_id`
* **branches:** `radius_m`, `status`, `address_verified`
* **profiles:** `tier`, `status`, `university_id`, `partner_id`

This is simpler and safer than column-level grants with PostgREST.

### 6.4 Edge Functions

All functions share `_shared/` code for: resolving the auth context, a zod validation wrapper, error mapping, idempotency (including the guest scope), rate limiting, UTC `Z` timestamps, Realtime broadcasts after commit (`realtime.ts`), page revalidation (`revalidate.ts`), consent-gated analytics (`analytics.ts`), Sentry (`sentry.ts`, `sendDefaultPii: false`, scrubbed; wired in Stage G) and structured JSON logs ([functions README](../../supabase/functions/README.md)). Stage F (2026-12-08) built 29 of these functions plus the internal `billing-sync` module, and Stage G (`0022`) built 20 more; API Part 3 §16.1 marks which. [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) records the Stage F decisions (spec names, billing, kill switches, Turnstile, scan order, idempotency exceptions) and [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md) the Stage G ones. Every Stage G function is registered with `verify_jwt: false` (compatibility with the new publishable and secret API keys) and verifies its caller inside the function.

| Function | Called by | Responsibility | Key checks |
| ----- | ----- | ----- | ----- |
| `profile-bootstrap` | Student app after first sign-in | Creates the profile, records consents (terms, marketing, `analytics` opt-in), attaches the partner (referral) **once only** and sets `referral_recorded_at`, stores student intent | Age ≥16, partner code valid, not already set up, no earlier referral (D38a) |
| `device-register` | Student app at login | Registers the installation and issues the per-device QR secret (once). Enforces the 2-device limit for verified accounts | Revokes the oldest device and notifies it over Realtime |
| `verify-uni-start` / `verify-uni-confirm` | Student app | Own email code for the university address. Matches the domain. Upgrades the tier. Triggers the first partner earning | Rate limits, one account per university email, max 5 attempts |
| `redeem-swipe` | Student app (method A) | Geofence check → `redeem_offer` → one-time 4-digit code and server time | Device active, location rules, idempotency |
| `reveal-code` | Student app (method C, online code) | Eligibility → `redeem_offer(method = till_code_reveal)` → returns the code | Branch-only reveal needs location. Showing an already-revealed code again doesn't count twice |
| `affiliate-click` (Stage G) | Student app and web | Affiliate offers: `svc_affiliate_click` creates `affiliate_clicks` with a click ID and returns the tracked URL. Business online-link offers: `svc_online_offer_click` records one `redeem_offer(online_click)` and returns the offer URL | Signed-in student (not anonymous), `kill_affiliate`, active student device for app callers, 30 per minute |
| `scan` | Business app (staff, owner, manager) | Checks an Offer QR, ID QR or backup code. Returns a **scan session** (valid 2 min) and the list of eligible actions | HMAC, time window, replay, device is linked to this branch |
| `scan-action` | Business app | Acts on a scan session: `redeem` (offer), `stamp` (+n), `redeem_reward` | Calls `redeem_offer`, `add_stamps` or `redeem_reward` |
| `undo` (Stage G) | Business app | `svc_undo` → `undo_action` within the business's undo window; wallet and stock broadcasts after commit | Same device (derived in SQL from the caller), or an owner or manager of the branch |
| `stamp-correct` (Stage G) | Business app, portal | `svc_correct_stamps`: manual add or remove, reason required, student from the caller's own scan session or the member code | Owner (any branch) or manager with content rights on the branch; staff never; 30 per hour |
| `device-link-create` / `device-link-claim` / `device-revoke` | Business app | Staff device linking (§7.7) | 60 s, single use. Creator still has permission |
| `places-proxy` (Stage G) | Portal, Business app | Google Places autocomplete and details with the server key. Per-isolate cache only (10 min, 500 places); **no cache table**, and STUCO stores the place id (D75; OQ-ARCH-06 closed) | Signed-in or anonymous wizard session, never a staff device (OQ-GAP-99); 60 per hour per user, anonymous callers also 120 per hour per IP (provisional); session tokens |
| `business-signup` | Portal | Creates the business, first branch and team member (owner or acting owner). Detects duplicates and existing brands | Duplicate `google_place_id`, CAPTCHA |
| `invite-send` / `invite-accept` | Portal, admin | Claim profile (email or WhatsApp link, D64), manager invite (Stage G), owner handover and join brand (P1b) | Hashed token, expiry, single use; a WhatsApp claim accepted with another email is flagged for the ownership check (`ownership_check`, ADM-27) |
| RPC `submit_offer` (not an Edge Function; ADR-018) | Portal, Business app | Draft → (awaiting owner) → pending review. Quick Create uses the RPC `quick_create_offer` (`client_ref` required). Live text or image edits go to `pending_changes` (`offer-live-edit`) | Plan limits (Free plan: 1 live offer), checked in SQL |
| `admin-moderate` / `admin-edit` / `admin-restore` | Admin | The 6 moderation actions, edits with optimistic locking, restoring a version. `admin-restore` is built (Stage G); `admin-moderate` and `admin-edit` are P1b wrappers (D81): at launch the admin web calls the RPCs `admin_moderate` and `admin_edit_content` directly | aal2, role, audit; `sales` restores businesses and branches only |
| `admin-branch-move` | Admin | Moves or merges a branch with everything attached (transaction). Can be reversed for 30 days | super_admin or sales |
| `media-sign` (Stage G) | All apps | Signs Cloudinary uploads (folder `stuco/{env}/{business\|branch\|offer}/{id}`, fixed preset and random public id), or a signed upload URL to the private `case-attachments` bucket for report photos | `svc_media_access`: owner or manager with content rights, aal2 `super_admin`/`moderator`, or an active student for a case photo; staff devices never; 60 per hour |
| `stripe-checkout` | Portal | Founding Partner checkout with a place reservation (§7.8). One-off Year 1 payment (`mode: 'payment'`, card saved off-session) | Owner, city places left |
| `stripe-portal` | Portal | Customer portal session link | Owner |
| `stripe-webhook` | Stripe | Activates Founding Partner, creates the renewal Subscription Schedule (starts `launch_at + 12 months`), syncs plans, subscriptions and invoices, and handles failed payments | Signature check, event ID stored once |
| `billing-sync` (internal module `_shared/billing-sync.ts`) | `branch-create`, `branch-set-status`, `admin-city-launch-date`, `cron-dispatch` | Updates the renewal schedule (Pro + extra locations + Loyalty, 30% coupon) and its start date. Additions are invoiced pro rata at once (`always_invoice`); removals use `proration_behavior: 'none'` (D31). With `location_billing_auto` off (default, BP-106 P1b) an added location is queued for a manual invoice instead (`queueManualBranchBilling`, `admin_settle_branch_billing`). Launch-date moves shift each FP renewal schedule (`processScheduleShifts`) | — |
| `report-create` / `case-message` | Student app, portal, Business app, admin | Creates cases (grouping duplicates) and threaded messages | Rate limit, scope |
| `partner-apply` / `partner-payout-export` | Web, admin | Partner applications (18+ confirmation, `age_confirmation_required`). Monthly payout CSV | 18+ (D36, PTR-14); aal2 finance |
| `affiliate-import` | Admin | Imports commission CSVs and matches them to click IDs | finance |
| `notify` | Internal only | **Central notification service** (§9, in Part 3) | Type registry, preferences, limits, feature flags |
| `account-delete` / `data-export` | Student app, portal; admin for `data-export` | Deletion as in D05. `data-export` is admin mode only at launch (Stage G): JSON in the private `exports` bucket and a 24 h signed link returned to the admin, not emailed (OQ-GAP-101); self-service is P1b (403 `feature_disabled`) | Re-authentication (`account-delete`); aal2 `super_admin`/`support`, 1 export per person per day (`data-export`) |
| `cron-dispatch` | pg_cron via pg_net | Runs HTTP-based jobs (renewals, emails, guarantee checks) | Shared secret header |
| `revalidate-web` (Stage G) | Internal callers without `_shared/revalidate.ts` | Calls the Next.js on-demand revalidation endpoint (`{WEB_URL}/api/revalidate`) with Appendix A2 tags. Edge Functions in this repo call `_shared/revalidate.ts` directly | `x-revalidate-secret` (`REVALIDATE_SECRET`), constant-time compare |
| `appeal-submit` (built in Stage F) | Portal, Business app, partner web | Business appeal of an upheld case, strike or auto-pause (BP-104); partner appeal of a held/rejected earning or suspension (PTR-15). Inserts `appeals` with `decision_at` and `reply_due_at` computed on the server | Owner (business) or partner lead; within `appeals.window_days` (14) of the decision |
| `appeal-decide` (built in Stage F) | Admin | Records the outcome and reasoned written reply; can reverse strikes, pauses or holds (ADM-74) | aal2; a different admin from the original decision where possible |
| `privacy-complaint-submit` (built in Stage F) | Web `/legal/privacy-complaint`, app | Records an s. 164A complaint in `privacy_complaints` with a 30-day acknowledgement deadline (INF-46) | CAPTCHA, rate limit; works signed out |
| `admin-refund-delayed-launch` (**P1b**, not built) | Admin | Full Year 1 refund and schedule cancellation when the launch is > 60 days past the date published at payment (ADM-75, BP-105) | aal2 finance or super_admin; eligibility computed on the server |
| `business-close` (built in Stage F) | Portal | Closes the business via `svc_close_business`: ends offers, revokes staff devices, expires stamps and unclaimed rewards, ends the 30% discount (D30, D31). Revalidates the public pages since Stage G | Owner, re-authentication |
| `student-device-revoke` (Stage G) | Student app | `svc_revoke_student_device`: signs out one of the student's own devices, deletes its QR secret, `device:{id}` `revoked` after commit | Own devices only (`not_found` otherwise), 20 per hour |
| `team-remove` (Stage G) | Portal, Business app | `svc_remove_team_member`: removes a manager or co-owner at once; their content stays | Owner only (D63), `last_owner`, 30 per hour per business |
| `branch-set-status` (Stage G) | Portal, admin | `svc_set_branch_status`: deactivates (pauses offers that run only there, revokes its staff devices) or reactivates (`active`, or `pending` if never address-checked) | Owner, or aal2 `super_admin`/`sales`; managers refused (OQ-GAP-87); 20 per hour per business |
| `offer-live-edit` (Stage G) | Portal, Business app | `submit_live_edit` with the caller's JWT: instant fields now, review fields to `pending_changes`, `end_now` (BA-20); then broadcasts and revalidation | Owner, or manager whose content scope covers every branch; staff never |
| `admin-business-create` / `admin-business-import` (Stage G) | Admin | Create a business to claim (branches, up to 5 offers, claim invite by email or WhatsApp link); bulk create from an **inline** CSV (≤ 500 rows, never stored; OQ-GAP-86) | aal2 `super_admin`/`sales`; real imports 5 per day per admin |
| `admin-city-launch-date` (Stage G) | Admin | `admin_set_city_launch_date`, then moves each Founding Partner renewal schedule (the hourly `billing_schedule_shift` job retries) and revalidates the city page | aal2 `super_admin`/`sales`; refused once the city is live or the Guarantee is checked |
| `admin-owner-recovery` (Stage G) | Admin | `svc_recover_owner` (ADM-76, D66): removes MFA factors, identities, password and sessions, then moves the login email through the Auth admin API | aal2 `super_admin` only (OQ-GAP-102); two or three distinct checks; audited without document contents |
| `waitlist-join` (Stage G) | Web, student app | Join the city waitlist (explicit launch-email opt-in), turn the alert off, or suggest a business (merged into one lead per place) | Guests: email + CAPTCHA, guest idempotency scope, never told whether they were already on the list; provisional rate limits (OQ-GAP-94) |
| `referral-attach` (Stage G) | Student app, web | `svc_attach_referral`: add a partner code once within `referral.attach_window_days` (7) of sign-up (D38a) | Signed-in student, provisional 5 per hour |
| `resend-webhook` (Stage G) | Resend (Svix) | Bounces and complaints → `private.email_suppressions`; complaints also withdraw marketing consent. Ledger `private.resend_events` | Svix signature on the raw body (±5 min), 256 KiB cap |
| `partner-payout-details` (Stage G) | Partner web | `svc_set_partner_payout_details`: validates, normalises and encrypts the details (Vault `partner_details_key`); only method and last 4 characters are ever returned | Partner lead only, audited without details |

### 6.5 pg_cron jobs

All times are **UTC**. UK local time is UTC+1 in summer, so jobs aimed at a local hour are scheduled for the summer time and will run an hour earlier in winter. That's acceptable for P1.

| Job | Schedule | Action |
| ----- | ----- | ----- |
| `offers_go_live` | every minute | `scheduled` → `live` where `starts_at <= now()`. Broadcasts `stock:offer:{id}` `status` and `biz:{id}` `offer_status_changed` through the relay (`0022`) |
| `offers_end` | every 5 min | `live`/`sold_out` → `ended` where `ends_at <= now()` |
| `expire_scan_sessions`, `purge_used_qr_tokens` | every 5 min | Delete rows older than 5 min |
| `purge_device_link_tokens` | every 10 min | Delete tokens that have expired or been used and are older than 1 h |
| `purge_idempotency_keys` | hourly | Delete keys older than 48 h |
| `purge_ephemeral` (location samples) | every 5 min | **Delete raw swipe coordinates older than `retention.location_hours`** (default 24 h, **hard-capped at 24 h** in SQL and by a CHECK on `settings`; OQ-IMP-03, OQ-IMP-04, D50). Also purges sign-up device hashes after 31 days (`device.install_hash_retention_days`, D06) |
| `refresh_offer_popularity` | every 15 min | `refresh materialized view concurrently mv_offer_popularity_7d` |
| `fraud_flags` | hourly | Stamp and redemption anomaly rules (INF-44), partner spikes (INF-35; spike on the newer of sign-up and referral dates, audit `fraud.partner_signup_spike`). Live badge counts go to `admin:queue` `fraud_flags` through the relay. Admins read the results through the read-only view `v_admin_fraud_flags` (`0022`) |
| `case_deadline_reminders` | every 15 min | Business reminders at 24 h and 44 h. Escalate at 48 h: audit row and the `admin.case_escalated` email to admins (`0022`, BP-45). High-priority cases at 4 working hours. `admin:queue` `case_escalated` / `case_sla_breach` go through the relay |
| `verification_reminders` | daily 08:00 | Emails and inbox messages at 30, 7 and 1 day before expiry (P1b flow) |
| `verification_expiry` | daily 01:00 | `verified` → `expired`. Tier → graduation prompt state |
| `renewal_reminders` | daily 08:00 | Founding Partner and Pro renewals at 30 and 7 days (through `cron-dispatch` → `notify`) |
| `billing_phase_sync` | daily 02:00 | For subscriptions and FP renewal schedules renewing within 8 days, make sure the renewal items match the Loyalty toggle, location count and discount, and the start date matches `launch_at + 12 months` |
| `guarantee_check` | daily 03:10 | For cities past their Guarantee Date, compare verified students to the locked HESA-based target and push the renewal schedule back 6 months for FPs that are active, paid-up and in Good Standing (D29, ADM-47). **P1b, gated** by flag `guarantee_automation` (off): the job runs and returns `{"skipped": true, "reason": "flag_off"}`, and `cron-dispatch` `guarantee_extend` answers 403 `feature_disabled` (OQ-SCOPE-23 closed) |
| `partner_hold_release` | daily 04:00 | Earnings older than 14 days, not flagged, and within the city budget → `available`. Otherwise `held` |
| `partner_referral_decouple` | daily 04:15 | Clears `profiles.partner_id` and `referrals.user_id` (sets `decoupled_at`) once both 5p milestones have settled past the hold with no fraud flag, or 12 months after sign-up, whichever comes first (D38a, INF-47) |
| `partner_budget_expiry` | daily 04:30 | Budget-held earnings still unpaid 12 months after `hold_until` → `expired_converted`; the partner gets `priority_noncash_reward` (D39, INF-48). **P1b, gated** by flag `partner_budget_expiry` (off): the job runs and changes nothing (OQ-SCOPE-23 closed) |
| `partner_payout_prepare` | 1st of month 05:00 | Total `available` per partner ≥ £10 → `partner_payouts (due)` |
| `retention` | daily 03:30 | Anonymise redemptions and affiliate clicks older than 36 months, delete closed cases older than 24 months, inbox messages older than 12 months, audit log entries older than 24 months, and closed privacy complaints 24 months after closure (D50). Rejected ID images older than 30 days go through `retention_storage`. Invoices, payouts and partner earnings are **not** auto-deleted (6-year retention is a documented policy) |
| `account_deletion_finalise` | daily 03:45 | Accounts in `pending_deletion` for more than 7 days → hard delete through the admin API (D05). Skips anyone who is still the last owner of a live business (`private.is_last_owner`) |
| `inactive_accounts` | weekly Mon 06:00 | 24 months inactive → warning. 30 days later → delete |
| `daily_counter_cleanup` | daily | Drop `offer_daily_counters` older than 3 days |
| `privacy_complaint_alerts` | daily 08:00 | Alerts admins once per complaint still unacknowledged on day 21 (`privacy_complaints.alert_day`; 30-day deadline, D58, ADM-73). `admin:queue` `privacy_complaint_ack_due` goes through the relay |
| `billing_schedule_shift` (`stuco_billing_schedule_shift`, `0022`) | hourly at :25 | Only when `private.billing_schedule_shifts` has pending rows: `cron-dispatch` job `billing_schedule_shift` moves each queued Founding Partner renewal schedule to the new `year1_end_at` after a launch-date move (ADM-31). 5 failed attempts park the row as `failed` for the admin queue (audit `billing.schedule_shift_failed`) |
| `staff_user_cleanup` (`stuco_staff_user_cleanup`, `0022`) | weekly Sun 04:45 | Sends up to 1000 unused anonymous staff-device Auth users (idle for `staff_devices.cleanup_idle_hours`, 24 h by default; never linked, or linked and revoked) to `cron-dispatch` `staff_user_cleanup`, which re-checks each id in SQL (`svc_staff_user_cleanup_check`) before deleting it (OQ-GAP-11, SG3) |
| `weekly_business_summary` | Mon 07:00 (P1b, behind a flag) | Weekly performance email to owners and managers |

**Broadcast relay (`0022`, D75).** pg_cron jobs have no Edge Function in front of them, so instead of `realtime.send` they collect their messages and call `private.relay_broadcasts`, which queues `cron-dispatch` job `broadcast_relay` through `pg_net` in batches of 200. `pg_net` sends only after the job's transaction commits, so a rolled-back job never announces anything. `cron-dispatch` accepts only the `admin:queue`, `biz:{id}` and `stock:offer:{id}` topics, six known events and flat id or count payloads, and sends them through `_shared/realtime.ts`. Senders: `case_deadline_reminders`, `offers_go_live`, `privacy_complaint_alerts`, `fraud_flags`.

### 6.6 Realtime channels

**Use Broadcast, not Postgres Changes.** Postgres Changes runs RLS checks per subscriber per change, which gets expensive at scale. With Broadcast, the RPCs push small messages and access is controlled with `realtime.messages` policies (Realtime Authorization, ⚠️ verify availability and syntax on your plan).

| Channel | Private? | Who joins | Messages |
| ----- | ----- | ----- | ----- |
| `stock:offer:{offerId}` | Private, receive-only (guests and signed-in users; Stage G review 2) | Anyone viewing the deal page, subscribing with `{ config: { private: true } }` | `{branch_id, left, sold_out}`. Coalesced to at most 1 message per second per offer |
| `wallet:user:{userId}` | Private (own user) | Student app | `redemption_confirmed` (method B), `stamp_added`, `reward_ready`, `card_frozen` |
| `device:{deviceId}` | Private (own device) | Student app or staff device | `revoked` → force sign-out |
| `biz:{businessId}` | Private (owner, or manager filtered in the payload by branch) | Business app, portal | `case_new`, `offer_sold_out`, `offer_status_changed`, `edited_by_stuco`; Stage G: `team_changed`, `branch_status_changed` |
| `admin:queue` | Private (admins with aal2) | Admin | Queue counts, new high-priority cases; Stage G: `queue_changed`, `billing_pending`, `fp_refund_flags`, `fraud_flags`, `case_escalated`, `case_sla_breach`, `privacy_complaint_ack_due` |

Stage G also sends `wallet:user:{id}` `redemption_reversed` (undo) and `device:{id}` `revoked` with `reason` `signed_out` (student device sign-out) or `branch_deactivated` (staff devices of a deactivated branch).

**Realtime Authorization (`0022`).** Before `0022`, `realtime.messages` had RLS on and no policy, so no client could join a private channel. `0022` adds five **SELECT-only** policies (no INSERT, UPDATE or DELETE policy, so clients only receive): `realtime_wallet_own_read` (`wallet:user:{own id}`), `realtime_device_own_read` (the caller's own student or staff device, revoked ones included, so the device still hears `revoked`), `realtime_biz_member_read` (active, accepted team members of that business; staff devices get their events on `device:{id}`) and `realtime_admin_queue_read` (any active admin; `private.is_admin` also requires aal2), all four for `authenticated`, and `realtime_stock_read` (`stock:offer:{id}`, for `anon` and `authenticated`). `stock:offer:{id}` used to be a public channel, where Realtime runs no policy at all, so any holder of the publishable key could broadcast fake `stock` or `status` events to everyone on a deal page (Stage G review 2). It is now sent with `private: true` by every sender, and the project's Realtime setting **Allow public access** must be off on every environment ([environment setup](../runbooks/environment-setup.md#staging-and-production-d70)), so no client can join a public channel and receive a forged event. The apps still treat a `stock` or `status` event as a display hint and never as a limit (rule 1). ⚠️ Verify delivery under these policies with the new `sb_secret_…` key on staging (OQ-VER-37).

**Decided (D75, OQ-ARCH-02 closed):** broadcasts are sent **from the Edge Function after the RPC returns**, never from SQL, so a message can never describe a transaction that rolled back. Functions (re)created in `0022` return a top-level `_broadcasts` array that the Edge Function strips and sends after commit (never on a replay; `_shared/realtime.ts`), and pg_cron jobs use the relay (§6.5). The `private.broadcast()` helper in `0013` that calls `realtime.send` remains for the pre-`0022` callers still using it; each moves to its Edge caller when it is next replaced (OQ-GAP-84).

### 6.7 Storage buckets

Public images (logos, banners, offer photos) go to **Cloudinary**, not Supabase Storage.

| Bucket | Public? | Path | Policies |
| ----- | ----- | ----- | ----- |
| `id-photos` (P2) | Private | `{user_id}/{verification_id}.jpg` | Student: **insert only** into their own folder, never update or delete. Moderator (aal2): read through 5-minute signed URLs. Service role: deletes under the retention rules |
| `case-attachments` (created in `0022`; 5 MB, JPEG/PNG/WebP) | Private | `{user_id}/{uuid}.{jpg\|png\|webp}` | **No `storage.objects` policies:** the service role, and the 2-hour signed upload URL `media-sign` issues to the reporting student. `report-create` accepts only the caller's own path. Admin: read through short signed URLs. **Businesses don't see photos unless an admin shares them** in a case message. Photos never attached to a report are purged after 24 h by `retention_storage` |
| `exports` (created in `0022`; 50 MB, JSON/CSV) | Private | `data/{user_id}/{export_id}.json`; later `payouts/{yyyy-mm}.csv` | **No `storage.objects` policies:** the service role writes; the admin who asked for a `data-export` gets a 24 h signed link (admin mode at launch). Files are queued for deletion by `retention_storage` once expired, and on account deletion |
| `marketing-kit` | Public | `{business_id}/{branch_id}/sticker.pdf` | Service role writes (generated). Public read (contains only the branch QR) |

### 6.8 PostGIS usage

**Indexes:** `gist (location)` on geography for distance and radius, plus `gist ((location::geometry))` for map bounding boxes (correction C4).

**Nearby branches, sorted by distance:**

```sql
-- Used by feed, "You're here" and Browse list.
select b.id, b.business_id,
       extensions.st_distance(b.location, p.pt) as distance_m
from public.branches b,
     lateral (select extensions.st_setsrid(extensions.st_makepoint($lng, $lat), 4326)::extensions.geography as pt) p
where b.status = 'active' and b.deleted_at is null
  and extensions.st_dwithin(b.location, p.pt, $radius_m)      -- uses geography GIST index
order by b.location operator(extensions.<->) p.pt              -- KNN ordering
limit 30;
```

**Map viewport** (Browse tab):

```sql
select id, extensions.st_y(location::extensions.geometry) as lat, extensions.st_x(location::extensions.geometry) as lng
from public.branches
where status = 'active'
  and location::extensions.geometry operator(extensions.&&)
      extensions.st_makeenvelope($west, $south, $east, $north, 4326);
```

**Clustering:**

* **P1–P2:** cluster on the phone (`react-native-map-clustering` / supercluster). Even Bath with every business live is a few hundred pins.
* **From about 5,000 pins in a viewport** (big cities or national brands), cluster on the server by snapping to a grid that depends on zoom level:

```sql
select count(*) as n,
       extensions.st_y(extensions.st_centroid(extensions.st_collect(g))) as lat,
       extensions.st_x(extensions.st_centroid(extensions.st_collect(g))) as lng
from (select extensions.st_snaptogrid(location::extensions.geometry, $cell_deg) as cell,
             location::extensions.geometry as g
      from public.branches where status = 'active'
        and location::extensions.geometry operator(extensions.&&) extensions.st_makeenvelope($w,$s,$e,$n,4326)) t
group by cell;
```

**Geofence check for method A** (`public.svc_geofence_result`, service role only). All thresholds are settings (`redeem.accuracy_max_m` 50, `redeem.allowance_cap_m` 20, `redeem.unconfirmed_cap_m` 200). The rule is exactly the SQL one (OQ-IMP-05), checked in this order:

| Result | Rule | What happens |
| ----- | ----- | ----- |
| `confirmed` | accuracy ≤ 50 m **and** not mocked **and** distance ≤ branch radius + min(accuracy, 20 m) | Normal confirmation screen |
| `unconfirmed` | Otherwise, if distance ≤ radius + min(accuracy, 200 m). A missing (null) accuracy counts as 200 m. Covers poor accuracy, mocked locations (flagged for fraud review) and good fixes just outside the confirmed allowance | Allowed only if the business allows it (D13). Amber "Location not confirmed" label |
| `too_far` | Anything else | Refused: "You need to be at [branch]" |

**Worked example:** radius 15 m, student 36 m away at 25 m accuracy → confirmed limit is 15 + min(25, 20) = 35 m, so not confirmed; unconfirmed limit is 15 + min(25, 200) = 40 m, so the result is **`unconfirmed`**.

### 6.9 Full-text search

```sql
-- Immutable wrapper so unaccent can be used in indexes/generated columns (correction C5).
create function private.f_unaccent(text) returns text
language sql immutable parallel safe strict
as $$ select extensions.unaccent('extensions.unaccent'::regdictionary, $1) $$;
```

**`search_offers(q, lat, lng, radius_m, city_id)`:**

1. Normalise `q` with `lower(private.f_unaccent(q))`.
2. Find candidates where **either** `search_tsv @@ websearch_to_tsquery('simple', q)` **or** trigram similarity on the title or business name is above 0.3 (`%` operator).
3. Keep only live offers that are visible to this tier, at active branches within the radius or city.
4. Score = `0.5·ts_rank + 0.3·greatest(similarity(title), similarity(business_name)) + 0.2·distance_score`.
5. Return 30 results at a time, using a cursor.

### 6.10 Feed computation (`compute_feed`)

* **Popularity:** `mv_offer_popularity_7d` (redemptions and views per offer over the last 7 days, normalised 0–1 within each city), refreshed every 15 minutes.
* **Score** = 0.40·distance (1 at 0 m, falling to 0 at the chosen radius) + 0.20·interest match (offer category is in the student's interests) + 0.20·popularity + 0.10·freshness (newer offers score higher, halving every 7 days) + 0.10·(featured weight ÷ 10).
* **Rows** (Going fast, Starting soon, First visits, and so on) are filtered views of the same candidate set. The RPC returns them in one round trip as JSON with a `row` key, which keeps the feed under 2 s.
* Locked offers (wrong tier) are given a score penalty of −0.3 rather than hidden, except for non-students who have chosen to hide student offers.

### 6.11 Appeals and privacy complaints

Both tables are created in migration 0009 with RLS enabled, audited and given `updated_at` triggers (0010). Clients never insert directly: rows are written by Edge Functions / service RPCs that compute the deadlines on the server.

| Table | Purpose | Key rules | Access |
| ----- | ----- | ----- | ----- |
| `public.appeals` | Business appeals of upheld cases, strikes and auto-pauses (D47, BP-104); partner appeals of held/rejected earnings and suspensions (D38, PTR-15) | `submitted_at` must be within 14 days of `decision_at` (CHECK constraint as a backstop; `appeals.window_days` enforced by the RPC). `reply_due_at` = 10 working days (`appeals.reply_working_days`). Statuses `submitted` → `in_review` → `upheld` / `overturned` (or `withdrawn`). Each appeal is reviewed fresh against the D47 checklist and recorded in `audit_log`; permanent bans and partner earning rejections over £20 need a second reviewer (D47, D38). The ADM-74 screen is P1b; the founder works by email at launch | Admins (`super_admin`, `moderator`, `support`, `sales`; separate select/insert/update/delete policies). Business owners and managers with the reply-to-issues permission, and partner members, read their own appeals |
| `public.privacy_complaints` | s. 164A DPA 2018 complaints from `/legal/privacy-complaint` or email (D58, INF-46) | `ack_due_at` = submission + 30 days; `privacy_complaint_alerts` fires once at day 21 if unacknowledged. Statuses `received` → `acknowledged` → `investigating` → `resolved` → `closed`, with a written `outcome`. Deleted 24 months after closure by `retention` (D50) | Admins (`super_admin`, `support`) only (ADM-73) |

Notification types `appeal.received`, `appeal.decided`, `privacy_complaint.acknowledged` and `privacy_complaint.outcome` are seeded in 0019 and sent only through `notify`.

### 6.12 Punch card reward grace and business closure (D31)

| Situation | What the SQL does |
| ----- | ----- |
| **Loyalty switched off, business stays** | `private.freeze_cards` freezes active cards for 12 months (restored if Loyalty comes back). Cards that were `reward_ready` also get `reward_grace_until = now() + 30 days` (`loyalty.reward_honour_days`). No new stamps can be added |
| **Redeeming during grace** | `redeem_reward` accepts a `reward_ready` card, **or** a frozen card whose `status_before_freeze = 'reward_ready'` and `reward_grace_until >= now()`, even though Loyalty is off, as long as the business is approved and not deleted (BA-13). Success sets the card to `completed` and clears the grace |
| **Loyalty switched back on** | `private.unfreeze_cards` restores the cards and clears `reward_grace_until` |
| **Business closed** | `svc_close_business` → `private.expire_business_cards`: every non-completed card is `expired` at once, grace cleared. Unclaimed rewards cannot be redeemed after closure. Offers end, staff devices are revoked and the 30% discount is set to 0 |
| **Last owner** | `private.is_last_owner` / `private.assert_not_last_owner` stop an account deletion that would leave a live business with no owner (`last_owner`: transfer ownership or close the business first) |
