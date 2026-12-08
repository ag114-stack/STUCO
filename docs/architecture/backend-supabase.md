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

All functions share `_shared/` code for: resolving the auth context, a zod validation wrapper, error mapping, idempotency, rate limiting, Sentry (not wired yet, OQ-SCOPE-13), and structured JSON logs. Stage F (2026-12-08) built 29 of these functions plus the internal `billing-sync` module; API Part 3 §16.1 marks which, and [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) records the decisions (spec names, billing, kill switches, Turnstile, scan order, idempotency exceptions).

| Function | Called by | Responsibility | Key checks |
| ----- | ----- | ----- | ----- |
| `profile-bootstrap` | Student app after first sign-in | Creates the profile, records consents (terms, marketing, `analytics` opt-in), attaches the partner (referral) **once only** and sets `referral_recorded_at`, stores student intent | Age ≥16, partner code valid, not already set up, no earlier referral (D38a) |
| `device-register` | Student app at login | Registers the installation and issues the per-device QR secret (once). Enforces the 2-device limit for verified accounts | Revokes the oldest device and notifies it over Realtime |
| `verify-uni-start` / `verify-uni-confirm` | Student app | Own email code for the university address. Matches the domain. Upgrades the tier. Triggers the first partner earning | Rate limits, one account per university email, max 5 attempts |
| `redeem-swipe` | Student app (method A) | Geofence check → `redeem_offer` → one-time 4-digit code and server time | Device active, location rules, idempotency |
| `reveal-code` | Student app (method C, online code) | Eligibility → `redeem_offer(method = till_code_reveal)` → returns the code | Branch-only reveal needs location. Showing an already-revealed code again doesn't count twice |
| `affiliate-click` | Student app and web | Creates `affiliate_clicks` with a click ID and returns the tracked URL | Online offers only |
| `scan` | Business app (staff, owner, manager) | Checks an Offer QR, ID QR or backup code. Returns a **scan session** (valid 2 min) and the list of eligible actions | HMAC, time window, replay, device is linked to this branch |
| `scan-action` | Business app | Acts on a scan session: `redeem` (offer), `stamp` (+n), `redeem_reward` | Calls `redeem_offer`, `add_stamps` or `redeem_reward` |
| `undo` | Business app | `undo_action` within the business's undo window | Same device, or an owner or manager |
| `stamp-correct` | Business app, portal | Manual add or remove, reason required | Owner or manager only |
| `device-link-create` / `device-link-claim` / `device-revoke` | Business app | Staff device linking (§7.7) | 60 s, single use. Creator still has permission |
| `places-proxy` | Portal, Business app | Google Places autocomplete and details with the server key. Short in-function cache only; **no cache table**, and STUCO stores the place id (D75; OQ-ARCH-06 closed) | Rate limit, session tokens |
| `business-signup` | Portal | Creates the business, first branch and team member (owner or acting owner). Detects duplicates and existing brands | Duplicate `google_place_id`, CAPTCHA |
| `invite-send` / `invite-accept` | Portal, admin | Claim profile, manager invite, owner handover, join-brand request | Hashed token, expiry, single use |
| RPC `submit_offer` (not an Edge Function; ADR-018) | Portal, Business app | Draft → (awaiting owner) → pending review. Quick Create uses the RPC `quick_create_offer` (`client_ref` required). Live text or image edits go to `pending_changes` (`offer-live-edit`) | Plan limits (Free plan: 1 live offer), checked in SQL |
| `admin-moderate` / `admin-edit` / `admin-restore` | Admin | The 6 moderation actions, edits with optimistic locking, restoring a version | aal2, role, audit |
| `admin-branch-move` | Admin | Moves or merges a branch with everything attached (transaction). Can be reversed for 30 days | super_admin or sales |
| `media-sign` | All apps | Signs Cloudinary uploads with a fixed folder, preset and aspect ratio | Caller can edit the target entity |
| `stripe-checkout` | Portal | Founding Partner checkout with a place reservation (§7.8). One-off Year 1 payment (`mode: 'payment'`, card saved off-session) | Owner, city places left |
| `stripe-portal` | Portal | Customer portal session link | Owner |
| `stripe-webhook` | Stripe | Activates Founding Partner, creates the renewal Subscription Schedule (starts `launch_at + 12 months`), syncs plans, subscriptions and invoices, and handles failed payments | Signature check, event ID stored once |
| `billing-sync` (internal module `_shared/billing-sync.ts`, called by `branch-create` in Stage F) | Internal (toggle, location change, renewal job, launch date change) | Updates the renewal schedule (Pro + extra locations + Loyalty, 30% coupon) and its start date. Additions are invoiced pro rata at once (`always_invoice`); removals use `proration_behavior: 'none'` (D31) | — |
| `report-create` / `case-message` | Student app, portal, Business app, admin | Creates cases (grouping duplicates) and threaded messages | Rate limit, scope |
| `partner-apply` / `partner-payout-export` | Web, admin | Partner applications (18+ confirmation, `age_confirmation_required`). Monthly payout CSV | 18+ (D36, PTR-14); aal2 finance |
| `affiliate-import` | Admin | Imports commission CSVs and matches them to click IDs | finance |
| `notify` | Internal only | **Central notification service** (§9, in Part 3) | Type registry, preferences, limits, feature flags |
| `account-delete` / `data-export` | Student app, portal | Deletion as in D05, and data export | Re-authentication |
| `cron-dispatch` | pg_cron via pg_net | Runs HTTP-based jobs (renewals, emails, guarantee checks) | Shared secret header |
| `revalidate-web` | Internal | Calls the Next.js on-demand revalidation endpoint after edits | Shared secret |
| `appeal-submit` (built in Stage F) | Portal, Business app, partner web | Business appeal of an upheld case, strike or auto-pause (BP-104); partner appeal of a held/rejected earning or suspension (PTR-15). Inserts `appeals` with `decision_at` and `reply_due_at` computed on the server | Owner (business) or partner lead; within `appeals.window_days` (14) of the decision |
| `appeal-decide` (built in Stage F) | Admin | Records the outcome and reasoned written reply; can reverse strikes, pauses or holds (ADM-74) | aal2; a different admin from the original decision where possible |
| `privacy-complaint-submit` (built in Stage F) | Web `/legal/privacy-complaint`, app | Records an s. 164A complaint in `privacy_complaints` with a 30-day acknowledgement deadline (INF-46) | CAPTCHA, rate limit; works signed out |
| `admin-refund-delayed-launch` (planned, Stage G) | Admin | Full Year 1 refund and schedule cancellation when the launch is > 60 days past the date published at payment (ADM-75, BP-105) | aal2 finance or super_admin; eligibility computed on the server |
| `business-close` (built in Stage F) | Portal | Closes the business via `svc_close_business`: ends offers, revokes staff devices, expires stamps and unclaimed rewards, ends the 30% discount (D30, D31) | Owner, re-authentication |

### 6.5 pg_cron jobs

All times are **UTC**. UK local time is UTC+1 in summer, so jobs aimed at a local hour are scheduled for the summer time and will run an hour earlier in winter. That's acceptable for P1.

| Job | Schedule | Action |
| ----- | ----- | ----- |
| `offers_go_live` | every minute | `scheduled` → `live` where `starts_at <= now()`. Broadcast to the stock channel |
| `offers_end` | every 5 min | `live`/`sold_out` → `ended` where `ends_at <= now()` |
| `expire_scan_sessions`, `purge_used_qr_tokens` | every 5 min | Delete rows older than 5 min |
| `purge_device_link_tokens` | every 10 min | Delete tokens that have expired or been used and are older than 1 h |
| `purge_idempotency_keys` | hourly | Delete keys older than 48 h |
| `purge_ephemeral` (location samples) | every 5 min | **Delete raw swipe coordinates older than `retention.location_hours`** (default 24 h, **hard-capped at 24 h** in SQL and by a CHECK on `settings`; OQ-IMP-03, OQ-IMP-04, D50). Also purges sign-up device hashes after 31 days (`device.install_hash_retention_days`, D06) |
| `refresh_offer_popularity` | every 15 min | `refresh materialized view concurrently mv_offer_popularity_7d` |
| `fraud_flags` | hourly | Stamp and redemption anomaly rules (INF-44), partner spikes (INF-35) |
| `case_deadline_reminders` | every 15 min | Business reminders at 24 h and 44 h. Escalate at 48 h. High-priority cases at 4 working hours |
| `verification_reminders` | daily 08:00 | Emails and inbox messages at 30, 7 and 1 day before expiry (P1b flow) |
| `verification_expiry` | daily 01:00 | `verified` → `expired`. Tier → graduation prompt state |
| `renewal_reminders` | daily 08:00 | Founding Partner and Pro renewals at 30 and 7 days (through `cron-dispatch` → `notify`) |
| `billing_phase_sync` | daily 02:00 | For subscriptions and FP renewal schedules renewing within 8 days, make sure the renewal items match the Loyalty toggle, location count and discount, and the start date matches `launch_at + 12 months` |
| `guarantee_check` | daily 03:10 | For cities past their Guarantee Date, compare verified students to the locked HESA-based target and push the renewal schedule back 6 months for FPs that are active, paid-up and in Good Standing (D29, ADM-47) |
| `partner_hold_release` | daily 04:00 | Earnings older than 14 days, not flagged, and within the city budget → `available`. Otherwise `held` |
| `partner_referral_decouple` | daily 04:15 | Clears `profiles.partner_id` and `referrals.user_id` (sets `decoupled_at`) once both 5p milestones have settled past the hold with no fraud flag, or 12 months after sign-up, whichever comes first (D38a, INF-47) |
| `partner_budget_expiry` | daily 04:30 | Budget-held earnings still unpaid 12 months after `hold_until` → `expired_converted`; the partner gets `priority_noncash_reward` (D39, INF-48) |
| `partner_payout_prepare` | 1st of month 05:00 | Total `available` per partner ≥ £10 → `partner_payouts (due)` |
| `retention` | daily 03:30 | Anonymise redemptions and affiliate clicks older than 36 months, delete closed cases older than 24 months, inbox messages older than 12 months, audit log entries older than 24 months, and closed privacy complaints 24 months after closure (D50). Rejected ID images older than 30 days go through `retention_storage`. Invoices, payouts and partner earnings are **not** auto-deleted (6-year retention is a documented policy) |
| `account_deletion_finalise` | daily 03:45 | Accounts in `pending_deletion` for more than 7 days → hard delete through the admin API (D05). Skips anyone who is still the last owner of a live business (`private.is_last_owner`) |
| `inactive_accounts` | weekly Mon 06:00 | 24 months inactive → warning. 30 days later → delete |
| `daily_counter_cleanup` | daily | Drop `offer_daily_counters` older than 3 days |
| `privacy_complaint_alerts` | daily 08:00 | Alerts admins once per complaint still unacknowledged on day 21 (`privacy_complaints.alert_day`; 30-day deadline, D58, ADM-73) |
| `weekly_business_summary` | Mon 07:00 (P1b, behind a flag) | Weekly performance email to owners and managers |

### 6.6 Realtime channels

**Use Broadcast, not Postgres Changes.** Postgres Changes runs RLS checks per subscriber per change, which gets expensive at scale. With Broadcast, the RPCs push small messages and access is controlled with `realtime.messages` policies (Realtime Authorization, ⚠️ verify availability and syntax on your plan).

| Channel | Private? | Who joins | Messages |
| ----- | ----- | ----- | ----- |
| `stock:offer:{offerId}` | Public | Anyone viewing the deal page | `{branch_id, left, sold_out}`. Coalesced to at most 1 message per second per offer |
| `wallet:user:{userId}` | Private (own user) | Student app | `redemption_confirmed` (method B), `stamp_added`, `reward_ready`, `card_frozen` |
| `device:{deviceId}` | Private (own device) | Student app or staff device | `revoked` → force sign-out |
| `biz:{businessId}` | Private (owner, or manager filtered in the payload by branch) | Business app, portal | `case_new`, `offer_sold_out`, `offer_status_changed`, `edited_by_stuco` |
| `admin:queue` | Private (admins with aal2) | Admin | Queue counts, new high-priority cases |

**Decided (D75, OQ-ARCH-02 closed):** broadcasts are sent **from the Edge Function after the RPC returns**, never from SQL, so a message can never describe a transaction that rolled back. (The `private.broadcast()` helper in `0013` that calls `realtime.send` remains in the schema until Stage G moves the remaining callers to the Edge layer.)

### 6.7 Storage buckets

Public images (logos, banners, offer photos) go to **Cloudinary**, not Supabase Storage.

| Bucket | Public? | Path | Policies |
| ----- | ----- | ----- | ----- |
| `id-photos` (P2) | Private | `{user_id}/{verification_id}.jpg` | Student: **insert only** into their own folder, never update or delete. Moderator (aal2): read through 5-minute signed URLs. Service role: deletes under the retention rules |
| `case-attachments` | Private | `{case_id}/{uuid}.jpg` | Reporter: insert into cases they own. Admin: read. **Businesses don't see photos unless an admin shares them** in a case message |
| `exports` | Private | `data/{user_id}/…`, `payouts/{yyyy-mm}.csv` | Service role writes. Owner of the export: 24 h signed URL. Finance: payout files |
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
