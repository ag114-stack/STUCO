-- Stage G (2026-12-08). Stage G support migration: founder decisions 2026-12-08 §4 (migration
-- 0022) and the Stage G backend work in §6, assembled from per-cluster section files under the
-- Stage G integration design (assembly order: ADR-020). Closes OQ-GAP-82 (ADR-019
-- redemption-mode mapping), OQ-SCOPE-23 (`partner_budget_expiry`, `guarantee_automation` flags,
-- both OFF) and OQ-SCOPE-24 (`location_billing_auto` flag, OFF; manual location billing).
-- ============================================================
-- 0022 · Stage G support
--
-- Phase order: every schema section runs before any function section, because SQL-language
-- functions and views are validated at creation and read columns that other clusters add.
-- Grants come last, in one block, so every object's ACL is stated once.
--
-- Sections (phase digit, cluster digit):
--   10_redemption             redemption_mode enum and columns, ADR-019 backfill, sync triggers,
--                             v_public_offers, private.training_sessions
--   11_shared_packages        QR setting locks (settings_qr_*_locked)
--   12_business_team          invite channel, ownership check, client_ref, template paused_by,
--                             business import jobs, location_billing_auto flag, team notification types
--   13_admin_city_ops         audit request id CHECK, P1b flags, fp_refund_eligibility, schedule
--                             shifts, data exports, fraud indexes, exports bucket
--   14_student_cases_consent  lead suggestions, analytics consent columns, referral attach window,
--                             waitlist.launch_alert notification type
--   15_cron_infra             staff_devices.cleanup_idle_hours, admin.case_escalated notification type
--   16_integrations           case-attachments bucket, Resend event ledger, payout method/last4
--   30_redemption             redemption modes in redeem/stamp/undo/correction RPCs, training mode,
--                             student device revoke, Realtime Authorization policies
--   31_shared_packages        university_email_in_use, branch_location_required
--   32_business_team          invites, team removal, branch status/billing, admin create/import,
--                             duplicate_offer, page loaders, admin_mark_owner_verified
--   33_admin_city_ops         audit request id, P1b jobs, merged job_fraud_flags, launch date and
--                             schedule shifts, revalidation tags, owner recovery, data exports
--   34_student_cases_consent  waitlist, suggestions, referral attach, reports/cases/decisions,
--                             analytics consent, ADM-33 launch alert
--   35_cron_infra             broadcast relay, staff-user clean-up, case deadlines, go-live,
--                             privacy complaint alerts, geofence result
--   36_integrations           affiliate/online clicks, media access, payout details, Resend events
--   17_review_fixes           Stage G review (2026-12-09): auth.users FKs SET NULL, partner audit
--                             redaction, owner_approval guard, admin.appeal_received type
--   37_review_fixes           redefined 0017/0021 functions (billing quote, message consent and
--                             blanking, account deletion, FP schedule record, device revoke
--                             p_as_admin)
--   63_admin_city_ops         cron stuco_billing_schedule_shift
--   65_cron_infra             cron stuco_staff_user_cleanup
--   90..97                    grants for every object above (97: review fixes, read-only public views)
--
-- Rules every section obeys: search_path = '' on every function; no SQL broadcasts in 0022 code
-- (functions return `_broadcasts` for the Edge caller, pg_cron jobs use the relay); no
-- `alter type … add value`; no `for all` policies; nothing in `private` granted to clients.
-- ============================================================

-- ============================================================
-- 10_redemption · schema phase (cluster 0: redemption)
-- Redemption modes (OQ-GAP-82, D11, ADR-019; STU-49, BP-27, BP-99), training sessions (BA-18).
-- Design: Stage G redemption cluster §1, §3; integration rulings R6, R7 (QR CHECKs owned by
-- shared-packages, not here), R8 (CHECK name offers_redemption_mode_consistent).
-- ============================================================

-- ------------------------------------------------------------
-- [RD-S1] public.redemption_mode
-- ALTER TYPE public.check_method ADD VALUE 'both' cannot be used in the same migration that then
-- uses the value (SQLSTATE 55P04: Supabase applies a migration as one transaction), so 0022 adds
-- public.redemption_mode and keeps check_method as the detail:
--   swipe      -> check_method 'swipe',      allow_swipe true   (staff scans also accepted)
--   both       -> check_method 'swipe',      allow_swipe true   (default; differs from swipe in the apps only)
--   staff_scan -> check_method 'offer_scan', allow_swipe false  (swipe refused: swipe_not_allowed)
--   code       -> check_method till_code | online_link | online_code (| unique_code, P2), allow_swipe false
-- The CHECKs below make that mapping an invariant, so every pre-0022 reader of check_method /
-- allow_swipe (scan_options, compute_feed, search, reveal_code, v_public_offers, Edge reads)
-- stays correct without being rewritten.
-- ------------------------------------------------------------
create type public.redemption_mode as enum ('swipe', 'staff_scan', 'both', 'code');

alter table public.offers alter column check_method set default 'swipe';
alter table public.offers add column if not exists redemption_mode public.redemption_mode not null default 'both';
comment on column public.offers.redemption_mode is
  'D11 redemption method: swipe (A), staff_scan (B), both (A+B, default) or code (C). Source of truth since 0022; check_method keeps the detail (till_code / online_link / online_code for code).';
comment on column public.offers.allow_swipe is
  'DEPRECATED (0022, OQ-GAP-82): derived from redemption_mode (true for swipe and both) by trigger sync_redemption_mode. Read redemption_mode.';

alter table public.businesses add column if not exists default_redemption_mode public.redemption_mode not null default 'both';
comment on column public.businesses.default_redemption_mode is
  'D11 default redemption method for new offers (BP-27, BP-99). Kept in step with default_check_method by trigger sync_default_redemption_mode.';

-- ------------------------------------------------------------
-- [RD-S2] Backfill. Content triggers are switched off for the schema backfill only, so it creates
-- no offer/business versions, version bumps, updated_at changes or audit rows; re-enabled at once.
-- ------------------------------------------------------------
alter table public.offers disable trigger bump_version;
alter table public.offers disable trigger content_version;
alter table public.offers disable trigger set_updated_at;
update public.offers
   set redemption_mode = case
         when check_method in ('till_code', 'online_link', 'online_code', 'unique_code') then 'code'
         when check_method = 'offer_scan' or not allow_swipe then 'staff_scan'
         else 'both' end::public.redemption_mode,
       check_method = case when check_method = 'swipe' and not allow_swipe
                           then 'offer_scan'::public.check_method else check_method end,
       allow_swipe = (check_method = 'swipe' and allow_swipe);
alter table public.offers enable trigger bump_version;
alter table public.offers enable trigger content_version;
alter table public.offers enable trigger set_updated_at;

alter table public.businesses disable trigger audit;
alter table public.businesses disable trigger bump_version;
alter table public.businesses disable trigger content_version;
alter table public.businesses disable trigger set_updated_at;
update public.businesses
   set default_redemption_mode = case default_check_method
         when 'swipe' then 'both' when 'offer_scan' then 'staff_scan' else 'code' end::public.redemption_mode;
alter table public.businesses enable trigger audit;
alter table public.businesses enable trigger bump_version;
alter table public.businesses enable trigger content_version;
alter table public.businesses enable trigger set_updated_at;

-- ------------------------------------------------------------
-- [RD-S3] Invariant CHECKs (R8: this text is what @stuco/core's redemption-mode test parses).
-- ------------------------------------------------------------
alter table public.offers drop constraint if exists offers_redemption_mode_consistent;
alter table public.offers add constraint offers_redemption_mode_consistent check (
  allow_swipe = (redemption_mode in ('swipe', 'both'))
  and case redemption_mode
        when 'code'       then check_method in ('till_code', 'online_link', 'online_code', 'unique_code')
        when 'staff_scan' then check_method = 'offer_scan'
        else                   check_method = 'swipe'
      end);
-- Review fix: total_quantity is the shared-pool cap. redeem_offer skips it for per_branch offers
-- but still counts redeemed_count, so a per_branch offer with a total_quantity broke on the
-- quantity_consistency CHECK once N redemptions were reached. per_branch stock lives in
-- offer_branches.quantity (an overall cap is total_limit, honoured in both modes).
alter table public.offers disable trigger bump_version;
alter table public.offers disable trigger content_version;
alter table public.offers disable trigger set_updated_at;
update public.offers set total_quantity = null where quantity_mode = 'per_branch' and total_quantity is not null;
alter table public.offers enable trigger bump_version;
alter table public.offers enable trigger content_version;
alter table public.offers enable trigger set_updated_at;
alter table public.offers drop constraint if exists offers_total_quantity_shared_only;
alter table public.offers add constraint offers_total_quantity_shared_only
  check (quantity_mode = 'shared' or total_quantity is null);
alter table public.businesses drop constraint if exists businesses_default_redemption_mode_consistent;
alter table public.businesses add constraint businesses_default_redemption_mode_consistent check (
  case default_redemption_mode
    when 'code'       then default_check_method in ('till_code', 'online_link', 'online_code', 'unique_code')
    when 'staff_scan' then default_check_method = 'offer_scan'
    else                   default_check_method = 'swipe'
  end);

-- ------------------------------------------------------------
-- [RD-S4] Platform default and the two sync triggers (schema file: the invariant above needs them
-- in place before any 0022 function writes an offer or a business).
-- ------------------------------------------------------------
-- Platform default for new businesses (settings row below; D11). Invalid or missing -> 'both'.
create or replace function private.default_redemption_mode()
returns public.redemption_mode language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select (s.value #>> '{}')::public.redemption_mode from public.settings s
     where s.key = 'redeem.default_redemption_mode'
       and pg_catalog.jsonb_typeof(s.value) = 'string'
       and (s.value #>> '{}') in ('swipe', 'staff_scan', 'both', 'code')),
    'both'::public.redemption_mode)
$$;

-- Keeps redemption_mode, check_method and allow_swipe in step for EVERY writer: new writers set
-- redemption_mode; pre-0022 writers (quick_create_offer legacy options, PostgREST drafts,
-- submit_live_edit pending_changes, admin edit / restore of an old snapshot) set check_method /
-- allow_swipe. Fires only when one of the three columns is in the statement.
create or replace function private.tg_sync_redemption_mode()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c_code constant public.check_method[] :=
    array['till_code', 'online_link', 'online_code', 'unique_code']::public.check_method[];
begin
  if tg_op = 'INSERT' then
    if new.redemption_mode = 'code' then
      if not (new.check_method = any (c_code)) then
        perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields',
          pg_catalog.jsonb_build_object('check_method', 'code_method_required')));
      end if;
    elsif new.check_method = any (c_code) then
      if new.redemption_mode <> 'both' then          -- explicit swipe / staff_scan with a code method
        perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields',
          pg_catalog.jsonb_build_object('redemption_mode', 'conflicts_with_check_method')));
      end if;
      new.redemption_mode := 'code';
    elsif new.check_method = 'offer_scan' or not new.allow_swipe then
      if new.redemption_mode = 'swipe' then
        perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields',
          pg_catalog.jsonb_build_object('redemption_mode', 'conflicts_with_allow_swipe')));
      end if;
      new.redemption_mode := 'staff_scan';
    end if;
  elsif new.redemption_mode is distinct from old.redemption_mode then
    -- The mode changed: it wins (a code mode still needs a code method).
    if new.redemption_mode = 'code' and not (new.check_method = any (c_code)) then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields',
        pg_catalog.jsonb_build_object('check_method', 'code_method_required')));
    end if;
    if new.redemption_mode <> 'code' and new.check_method = any (c_code)
       and new.check_method is distinct from old.check_method then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields',
        pg_catalog.jsonb_build_object('redemption_mode', 'conflicts_with_check_method')));
    end if;
  elsif new.check_method is distinct from old.check_method or new.allow_swipe is distinct from old.allow_swipe then
    -- Pre-0022 writer: derive the mode from the resulting pair with the ADR-019 backfill mapping
    -- (the same as INSERT and @stuco/core redemptionModeFromLegacy). Review fix: (swipe, false)
    -- always means staff only. staff_scan and code rows already hold allow_swipe false, so a
    -- writer moving check_method to swipe turns swipe on only by also writing allow_swipe true;
    -- the ambiguous (swipe, false) pair fails closed instead of guessing 'both'. Swipe-only (A)
    -- is kept when nothing says otherwise.
    new.redemption_mode := case
      when new.check_method = any (c_code)                then 'code'
      when new.check_method = 'offer_scan'                then 'staff_scan'
      when not new.allow_swipe                            then 'staff_scan'
      when old.redemption_mode in ('swipe', 'both')       then old.redemption_mode
      else 'both' end::public.redemption_mode;
  else
    return new;
  end if;

  new.allow_swipe := new.redemption_mode in ('swipe', 'both');
  if new.redemption_mode = 'staff_scan' then
    new.check_method := 'offer_scan';
  elsif new.redemption_mode in ('swipe', 'both') then
    new.check_method := 'swipe';
  end if;
  return new;
end $$;
drop trigger if exists sync_redemption_mode on public.offers;
create trigger sync_redemption_mode before insert or update of redemption_mode, check_method, allow_swipe
  on public.offers for each row execute function private.tg_sync_redemption_mode();

-- Businesses: INSERT with default_check_method <> 'swipe' derives the mode (pre-0022 writer);
-- INSERT with both columns at their defaults applies the D11 setting (this is how
-- svc_business_signup, which writes the old redeem.default_check_method, gets the default
-- without being replaced). UPDATE mirrors the offers rules; 'code' normalises a non-code
-- default_check_method to till_code.
create or replace function private.tg_sync_default_redemption_mode()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  c_code constant public.check_method[] :=
    array['till_code', 'online_link', 'online_code', 'unique_code']::public.check_method[];
begin
  if tg_op = 'INSERT' then
    if new.default_check_method <> 'swipe' then       -- a pre-0022 writer chose a method
      new.default_redemption_mode := case when new.default_check_method = 'offer_scan'
                                          then 'staff_scan' else 'code' end::public.redemption_mode;
    elsif new.default_redemption_mode = 'both' then   -- nothing chosen: the D11 platform default
      new.default_redemption_mode := private.default_redemption_mode();
    end if;
  elsif new.default_redemption_mode is distinct from old.default_redemption_mode then
    null;
  elsif new.default_check_method is distinct from old.default_check_method then
    new.default_redemption_mode := case
      when new.default_check_method = any (c_code)          then 'code'
      when new.default_check_method = 'offer_scan'          then 'staff_scan'
      when old.default_redemption_mode in ('swipe', 'both') then old.default_redemption_mode
      else 'both' end::public.redemption_mode;
  else
    return new;
  end if;

  new.default_check_method := case new.default_redemption_mode
    when 'staff_scan' then 'offer_scan'::public.check_method
    when 'code' then case when new.default_check_method = any (c_code)
                          then new.default_check_method else 'till_code'::public.check_method end
    else 'swipe'::public.check_method end;
  return new;
end $$;
drop trigger if exists sync_default_redemption_mode on public.businesses;
create trigger sync_default_redemption_mode
  before insert or update of default_redemption_mode, default_check_method
  on public.businesses for each row execute function private.tg_sync_default_redemption_mode();

-- ------------------------------------------------------------
-- [RD-S5] Setting (D11). redeem.default_check_method stays seeded for pre-0022 readers
-- (svc_business_signup) and is superseded: the insert trigger above applies this one.
-- ------------------------------------------------------------
insert into public.settings (key, value, decision_ref, client_visible, description) values
  ('redeem.default_redemption_mode',        '"both"', 'D11', true,  'Default redemption method for new businesses: swipe, staff_scan, both or code')
on conflict (key) do nothing;
alter table public.settings drop constraint if exists settings_default_redemption_mode_valid;
alter table public.settings add constraint settings_default_redemption_mode_valid check (
  key <> 'redeem.default_redemption_mode'
  or (pg_catalog.jsonb_typeof(value) = 'string' and (value #>> '{}') in ('swipe', 'staff_scan', 'both', 'code')));

-- ------------------------------------------------------------
-- [RD-S6] Public offers view + redemption_mode (appended last: CREATE OR REPLACE VIEW may only add
-- trailing columns; grants are kept; still no till_code). REPLACES public.v_public_offers
-- (latest: 0011_helpers.sql:460). Changes: + o.redemption_mode as the last column.
-- ------------------------------------------------------------
create or replace view public.v_public_offers with (security_invoker = false) as
select o.id, o.business_id, o.title, o.description, o.image_url, o.terms, o.category_id,
       o.audience, o.age_18_plus, o.check_method, o.allow_swipe, o.reveal_only_at_branch,
       o.is_online, o.quantity_mode, o.total_quantity,
       case when o.total_quantity is not null and o.quantity_mode = 'shared'
            then greatest(o.total_quantity - o.redeemed_count, 0) end as left_shared,
       o.frequency, o.cooldown_minutes, o.starts_at, o.ends_at, o.valid_slots,
       o.status, o.featured_weight, o.editors_pick,
       o.redemption_mode
from public.offers o
join public.businesses b on b.id = o.business_id
where o.status in ('scheduled', 'live', 'sold_out')
  and o.deleted_at is null
  and (o.ends_at is null or o.ends_at > pg_catalog.now())
  and b.status = 'approved' and b.deleted_at is null;

-- ------------------------------------------------------------
-- [RD-S7] Staff training sessions (BA-18; API Part 2 §7.2 "Training mode"). A test QR
-- (TRAINING_QR_TOKEN in @stuco/core/qr) opens a TRAINING session here, with no student. Nothing
-- a training action does can reach redemptions, stamps, punch_cards, offer or daily counters,
-- partner earnings, audit rows, broadcasts or analytics: never counted, by construction.
-- Private table (no RLS; grants revoked in 90_redemption.sql). Rows purge themselves an hour
-- after expiry (svc_open_training_session). FKs cascade (R25).
-- ------------------------------------------------------------
create table if not exists private.training_sessions (
  id               uuid primary key default pg_catalog.gen_random_uuid(),
  scanner_auth_id  uuid not null references auth.users(id) on delete cascade,  -- staff device auth user or owner/manager
  staff_device_id  uuid references public.staff_devices(id) on delete cascade,
  business_id      uuid not null references public.businesses(id) on delete cascade,
  branch_id        uuid not null references public.branches(id) on delete cascade,
  actions_used     smallint not null default 0 check (actions_used >= 0),
  stamps           jsonb not null default '{}'::jsonb,          -- {template_id: practice stamps}, never real stamps
  expires_at       timestamptz not null,
  created_at       timestamptz not null default pg_catalog.now()
);
create index if not exists training_sessions_expires_idx on private.training_sessions (expires_at);
comment on table private.training_sessions is
  'BA-18 staff training mode (0022): practice scan sessions with no student. Never counted; purged an hour after expiry.';

-- ============================================================
-- 11_shared_packages: schema phase (cluster 1, shared-packages)
-- QR format constants are locked (OQ-GAP-23, ADR-016, founder decisions 2026-12-08 §4; ruling R7).
-- The settings rows qr.window_seconds, qr.window_tolerance and qr.backup_window_seconds (seeded in
-- 0019) mirror @stuco/core/qr QR_LOCKED_SETTINGS: QR_WINDOW_SECONDS = 30, QR_WINDOW_TOLERANCE = 1,
-- BACKUP_WINDOW_SECONDS = 60. Phones build QR tokens and backup codes offline with those constants,
-- so changing a row would only make the server disagree with every installed app. A change needs a
-- new token version, not a settings edit. An admin edit now fails with 23514, which the API maps to
-- 422 validation_failed (no new error code).
-- packages/core/test/qr/locked-settings.test.ts parses these three constraints with
--   /constraint (settings_qr_\w+_locked)\s+check \(key <> '([^']+)' or value = '(\d+)'::jsonb\)/g
-- so keep the exact form `constraint <name>` newline `check (key <> '<key>' or value = '<n>'::jsonb)`.
-- jsonb numeric equality means '30.0' also passes; '"30"' (a string) and any other number fail.
-- ============================================================
alter table public.settings
  add constraint settings_qr_window_seconds_locked
    check (key <> 'qr.window_seconds' or value = '30'::jsonb),
  add constraint settings_qr_window_tolerance_locked
    check (key <> 'qr.window_tolerance' or value = '1'::jsonb),
  add constraint settings_qr_backup_window_seconds_locked
    check (key <> 'qr.backup_window_seconds' or value = '60'::jsonb);

comment on constraint settings_qr_window_seconds_locked on public.settings is
  'Token format constant (ADR-016): phones build QR tokens offline with QR_WINDOW_SECONDS from @stuco/core/qr. Changing it needs a new token version, not a settings edit (OQ-GAP-23).';
comment on constraint settings_qr_window_tolerance_locked on public.settings is
  'Token format constant (ADR-016): QR_WINDOW_TOLERANCE in @stuco/core/qr (OQ-GAP-23).';
comment on constraint settings_qr_backup_window_seconds_locked on public.settings is
  'Token format constant (ADR-016): BACKUP_WINDOW_SECONDS in @stuco/core/qr (OQ-GAP-23).';

-- ============================================================
-- 0022 · business_team · schema phase (12_business_team.sql)
-- Owner: business-team cluster (Stage G). Design: business-team.md §1–§7 plus integration
-- corrections BT-C1..BT-C10 and gap G4 (00-integration.md §9.4).
-- Items: manager invites and team removal (BP-24, BP-25, BP-78, BP-81, D63); invite channel and
-- the WhatsApp claim ownership check (BP-13, ADM-26, ADM-27, D64, OQ-GAP-58); admin callers of
-- branch-create (ADM-69, D65, OQ-GAP-60); BP-106 manual location billing behind the P1b flag
-- location_billing_auto (OQ-SCOPE-24); admin business create and import (ADM-26, Appendix A6);
-- template pauses (BA-20).
-- ============================================================

-- ------------------------------------------------------------
-- BT1. Columns and constraints
-- ------------------------------------------------------------

-- D64 / OQ-GAP-58: the channel an invite was sent on. Only a claim_business invite can travel as a
-- WhatsApp link; an email invite always has an address. email_mismatch records that a WhatsApp
-- claim was accepted by someone signed in with another (or no stored) email.
alter table private.invites add column if not exists channel text not null default 'email'
  check (channel in ('email', 'whatsapp_link'));
alter table private.invites add column if not exists email_mismatch boolean not null default false;
alter table private.invites drop constraint if exists invites_channel_kind;
alter table private.invites add constraint invites_channel_kind
  check (channel = 'email' or kind = 'claim_business');
alter table private.invites drop constraint if exists invites_email_channel;
alter table private.invites add constraint invites_email_channel
  check (channel <> 'email' or email is not null);

-- D64 / ADM-27: a WhatsApp claim accepted with another (or no) email is flagged for the admin
-- ownership check; public.admin_mark_owner_verified clears it. Workflow columns: protected, and
-- ignored by bump_version (below).
alter table public.businesses add column if not exists ownership_check_required boolean not null default false;
alter table public.businesses add column if not exists ownership_check_reason text
  check (ownership_check_reason is null
         or ownership_check_reason in ('whatsapp_claim_email_mismatch', 'whatsapp_claim_no_email'));
alter table public.businesses drop constraint if exists businesses_ownership_check_shape;
alter table public.businesses add constraint businesses_ownership_check_shape
  check (ownership_check_required = (ownership_check_reason is not null));
create index if not exists businesses_ownership_check_idx
  on public.businesses (created_at) where ownership_check_required and deleted_at is null;

-- admin-business-create idempotency in SQL (as branches.client_ref, 0021): SHA-256 hex of the
-- admin's id and Idempotency-Key, never the raw key.
alter table public.businesses add column if not exists client_ref text
  check (client_ref is null or client_ref ~ '^[0-9a-f]{64}$');
create unique index if not exists businesses_client_ref_uq
  on public.businesses (client_ref) where client_ref is not null;

-- BA-20 / set_template_paused: who paused a punch card template (as offers.paused_by, C14).
alter table public.punch_card_templates add column if not exists paused_by text
  check (paused_by in ('business', 'stuco', 'system'));

-- OQ-SCOPE-24 / BP-106: with location_billing_auto off, a branch that adds a paid location gets a
-- 'manual_invoice' claim instead of a Stripe charge, so the quote answers charge_in_progress and
-- the branch can never be charged automatically later; an admin settles it
-- (public.admin_settle_branch_billing).
alter table private.branch_billing_charges drop constraint if exists branch_billing_charges_action_check;
alter table private.branch_billing_charges add constraint branch_billing_charges_action_check
  check (action in ('fp_year1_charge', 'subscription_quantity', 'manual_invoice'));

-- Review 2 fix: each claim of a branch has its own number, bumped every time a settled claim is
-- re-opened (svc_branch_billing_quote), so billing-sync builds Stripe idempotency keys per claim
-- (`stuco:loc-invoice:{branch}:c{n}`): a retry of one claim replays, a new claim is a new charge.
alter table private.branch_billing_charges
  add column if not exists claim_no integer not null default 1 check (claim_no >= 1);

-- ------------------------------------------------------------
-- BT1b. admin-business-import jobs (Appendix A6; OQ-GAP-86 inline CSV)
-- Only counts and per-row {row, field, message}: no cell values (contact emails, phones) are ever
-- stored. A real run is unique per file hash (replay). actor_id: on delete set null (R25).
-- Private table: no client grants (revoked in 92_business_team.sql).
-- ------------------------------------------------------------
create table if not exists private.business_import_jobs (
  id                  uuid primary key default pg_catalog.gen_random_uuid(),
  actor_id            uuid references auth.users(id) on delete set null,
  file_hash           text not null check (file_hash ~ '^[0-9a-f]{64}$'),
  dry_run             boolean not null,
  rows                integer not null check (rows between 0 and 500),
  created             integer not null default 0 check (created >= 0),
  skipped_duplicates  integer not null default 0 check (skipped_duplicates >= 0),
  errors              jsonb not null default '[]'::jsonb check (pg_catalog.jsonb_typeof(errors) = 'array'),
  business_ids        uuid[] not null default '{}',
  created_at          timestamptz not null default pg_catalog.now()
);
create unique index if not exists business_import_jobs_file_uq
  on private.business_import_jobs (file_hash) where not dry_run;
comment on table private.business_import_jobs is
  'admin-business-import runs (Appendix A6, ADM-26). Counts and {row, field, message} only; never cell values.';

-- ------------------------------------------------------------
-- BT2. Triggers on existing functions: protected columns, version bumps, audit redaction
-- Lists are the latest ones (businesses 0021:210, branches 0004:111, templates 0011:392 and
-- 0010:227) plus the new columns; nothing is removed.
-- ------------------------------------------------------------

-- REPLACES trigger protect_columns on public.businesses (latest: 0021_api_support.sql:210).
-- Changes: + ownership_check_required, ownership_check_reason, client_ref; + owner_approval_required
-- (review fix: BP-80 is P1b behind flag owner_approval, so an owner may not switch it on by PATCH).
drop trigger if exists protect_columns on public.businesses;
create trigger protect_columns before update on public.businesses for each row
  execute function private.tg_protect_columns(
    'slug', 'status', 'owner_confirmed', 'plan', 'loyalty_enabled', 'founding_partner',
    'founding_partner_discount_pct', 'plan_exception', 'quality_standing', 'trusted',
    'stripe_customer_id', 'home_city_id', 'deleted_at', 'created_by',
    'marketing_opt_out_at', 'submitted_at',
    'ownership_check_required', 'ownership_check_reason', 'client_ref',
    'owner_approval_required');

-- REPLACES trigger protect_columns on public.punch_card_templates (latest: 0011_helpers.sql:392).
-- Changes: + paused_by.
drop trigger if exists protect_columns on public.punch_card_templates;
create trigger protect_columns before update on public.punch_card_templates for each row
  execute function private.tg_protect_columns(
    'business_id', 'status', 'edited_by_stuco', 'created_by', 'deleted_at', 'paused_by');

-- Workflow/billing columns never bump the content version (C10).
-- REPLACES trigger bump_version on public.businesses (latest: 0004_businesses.sql:55).
-- Changes: + 0021's submitted_at / marketing_opt_out / marketing_opt_out_at and this file's
-- ownership_check_required / ownership_check_reason / client_ref.
drop trigger if exists bump_version on public.businesses;
create trigger bump_version before update on public.businesses for each row
  execute function private.tg_bump_version(
    'status', 'owner_confirmed', 'plan', 'loyalty_enabled', 'founding_partner',
    'founding_partner_discount_pct', 'plan_exception', 'quality_standing', 'trusted',
    'stripe_customer_id', 'submitted_at', 'marketing_opt_out', 'marketing_opt_out_at',
    'ownership_check_required', 'ownership_check_reason', 'client_ref');
-- REPLACES trigger bump_version on public.branches (latest: 0004_businesses.sql:111).
-- Changes: + 0021's billing_pending / client_ref (pre-existing gap: billing-sync bumped the branch
-- version, which could cause a spurious version_conflict on an owner's edit).
drop trigger if exists bump_version on public.branches;
create trigger bump_version before update on public.branches for each row
  execute function private.tg_bump_version('status', 'address_verified', 'moved_from_business_id', 'moved_at',
                                           'billing_pending', 'client_ref');
-- REPLACES trigger bump_version on public.punch_card_templates (latest: 0010_growth_events.sql:227).
-- Changes: + paused_by.
drop trigger if exists bump_version on public.punch_card_templates;
create trigger bump_version before update on public.punch_card_templates for each row
  execute function private.tg_bump_version('status', 'edited_by_stuco', 'last_edited_by', 'paused_by');

-- REPLACES trigger audit on public.team_members (latest: 0010 attach_audit).
-- Changes: invited_email (an email address) and role_title (free text) are redacted in audit_log
-- (CLAUDE.md rule 3; pre-existing PII leak).
drop trigger if exists audit on public.team_members;
select private.attach_audit('public.team_members', array['invited_email', 'role_title']);

-- ------------------------------------------------------------
-- BT10. Reference data: flag (§4.1 text, BT-C1), notification types
-- ------------------------------------------------------------
insert into public.feature_flags (key, enabled, description) values
  ('location_billing_auto', false, 'Automatic mid-term location billing from branch-create and branch-set-status, BP-106 (P1b); off = branch queued for a manual invoice')
on conflict (key) do nothing;

insert into public.notification_types
  (key, category, enabled, channels_allowed, default_on, counts_toward_limits, priority, legal_basis, user_controllable, description)
values
  ('team.removed', 'essential', true, '{email}', true, false, 1, 'contract', false,
   'You were removed from a business team (team-remove, BP-24)'),
  ('team.member_removed', 'transactional', true, '{inbox}', true, false, 2, 'contract', false,
   'A team member was removed (team-remove, BP-24)'),
  ('branch.added_by_stuco', 'transactional', true, '{inbox,email}', true, false, 2, 'contract', false,
   'STUCO added a branch to your business (branch-create by an admin, ADM-69)')
on conflict (key) do nothing;

-- ============================================================
-- 13_admin_city_ops — schema phase (Stage G cluster `admin-city-ops`)
-- Design: Stage G admin and city operations stream (ADR-020) with ACO-C1..C8, R1, R3, §9.5.
-- PRQ: ADM-31 (launch date), INF-48 / ADM-47 (P1b gates), INF-20 (admin data export),
--      OQ-GAP-09 (fraud flags), OQ-GAP-48 (audit request id).
-- Functions, triggers and the fraud view are in 33_admin_city_ops.sql; grants in 93_admin_city_ops.sql.
-- ============================================================

-- ---------- A. Audit request id (founder decisions §4, OQ-GAP-48) ----------
-- Backstop for every writer: audit_log.request_id holds a UUID or nothing. Only private.tg_audit
-- wrote it before 0022 (raw x-request-id header); from 0022 every writer goes through
-- private.current_request_id(). NOT VALID: existing rows are not re-checked; every new row is.
alter table public.audit_log drop constraint if exists audit_log_request_id_uuid;
alter table public.audit_log add constraint audit_log_request_id_uuid check (
  request_id is null
  or request_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') not valid;

-- ---------- B. P1b flags (OQ-SCOPE-23, rulings R1/R2) ----------
-- Both jobs stay scheduled; while their flag is off they return {"skipped":true,"reason":"flag_off"}.
insert into public.feature_flags (key, enabled, description) values
  ('partner_budget_expiry', false, 'Partner budget-queue expiry job, INF-48 (P1b); while off the 04:30 job runs and changes nothing'),
  ('guarantee_automation',  false, 'Student Guarantee automation, ADM-47 (P1b); while off guarantee_check and guarantee_extend do nothing')
on conflict (key) do nothing;

-- ---------- C. City launch date (D28, OQ-GAP-16, ADM-31) ----------
insert into public.settings (key, value, decision_ref, client_visible, description) values
  ('fp.launch_delay_refund_close_days',     '14',    'D28', false, 'Days after the actual launch until which a delayed-launch refund can still be claimed')
on conflict (key) do nothing;

-- Admin-facing list of Founding Partner subscriptions that a launch-date move made eligible for
-- the D28 delayed-launch refund. Written only by public.admin_set_city_launch_date (definer);
-- read by super_admin, finance and sales. The refund itself is manual at launch (ADM-75 / BP-105
-- are P1b). No personal data: ids and dates only.
create table public.fp_refund_eligibility (
  subscription_id              uuid primary key references public.subscriptions(id) on delete cascade,
  business_id                  uuid not null references public.businesses(id) on delete cascade,
  city_id                      uuid not null references public.cities(id) on delete cascade,
  published_launch_at_purchase timestamptz not null,
  launch_at                    timestamptz not null,    -- the launch date that made it eligible (latest move)
  window_opens_at              timestamptz not null,    -- published_launch_at_purchase + fp.launch_delay_refund_days
  window_closes_at             timestamptz not null,    -- launch_at + fp.launch_delay_refund_close_days
  flagged_at                   timestamptz not null default pg_catalog.now(),
  cleared_at                   timestamptz,             -- a later move brought the delay back under the threshold
  updated_at                   timestamptz not null default pg_catalog.now(),
  constraint fp_refund_window_order check (window_closes_at > window_opens_at)
);
create index fp_refund_eligibility_city_idx on public.fp_refund_eligibility (city_id, cleared_at);
create index fp_refund_eligibility_business_idx on public.fp_refund_eligibility (business_id);
alter table public.fp_refund_eligibility enable row level security;
-- Read-only for admins; no insert/update/delete policies, so clients can never write.
create policy fp_refund_eligibility_admin_select on public.fp_refund_eligibility
  for select to authenticated using (private.is_admin('{super_admin,finance,sales}'));
comment on table public.fp_refund_eligibility is
  'D28 / ADM-31: Founding Partner subscriptions made eligible for the delayed-launch refund by a launch-date move. Written only by admin_set_city_launch_date.';

-- Stripe renewal schedules to move after a launch-date change (API Part 3 §10.4 "Launch date
-- moved"). The target start is never stored: it is read from subscriptions.year1_end_at, so a
-- later move simply changes the target. Processed by billing-sync (admin-city-launch-date and the
-- hourly cron-dispatch job billing_schedule_shift).
create table private.billing_schedule_shifts (
  id                 bigint generated always as identity primary key,
  subscription_id    uuid not null unique references public.subscriptions(id) on delete cascade,
  business_id        uuid not null references public.businesses(id) on delete cascade,
  stripe_schedule_id text not null check (stripe_schedule_id ~ '^sub_sched_[A-Za-z0-9]{1,250}$'),
  reason             text not null default 'launch_date_moved' check (reason in ('launch_date_moved', 'schedule_recorded')),
  status             text not null default 'pending' check (status in ('pending', 'done', 'failed', 'skipped')),
  attempts           smallint not null default 0 check (attempts >= 0),
  -- Review fix: bumped on every re-queue, so a processor holding an older listing cannot close a
  -- newer move (svc_finish_schedule_shift p_generation).
  generation         integer not null default 0 check (generation >= 0),
  -- Review 2 fix: set by svc_begin_schedule_shift just before the Stripe write and cleared by
  -- svc_finish_schedule_shift, so no second processor works on a row an older one is writing.
  leased_until       timestamptz,
  last_error_code    text check (last_error_code is null or last_error_code ~ '^[a-z0-9_]{1,64}$'),
  created_at         timestamptz not null default pg_catalog.now(),
  updated_at         timestamptz not null default pg_catalog.now(),
  done_at            timestamptz
);
create index billing_schedule_shifts_pending_idx on private.billing_schedule_shifts (attempts, id) where status = 'pending';
comment on table private.billing_schedule_shifts is
  'ADM-31: Stripe renewal schedules still to move after admin_set_city_launch_date. Ids and scrubbed error codes only.';

-- ---------- G. Fraud flags (founder §4, OQ-GAP-09): indexes for v_admin_fraud_flags ----------
create index if not exists audit_log_fraud_at_idx
  on public.audit_log (at desc, id desc) where action like 'fraud.%';
create index if not exists audit_log_fraud_subject_idx
  on public.audit_log (action, entity_id, at desc) where action like 'fraud.%';

-- ---------- H. Admin data export (INF-20, API Part 1 §4.9 admin mode, Part 3 §11.4) ----------
-- Private bucket; no storage.objects policies (service role and signed URLs only). text/csv is
-- allowed for later partner payout exports.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exports', 'exports', false, 52428800, array['application/json', 'text/csv'])
on conflict (id) do nothing;

-- One row per admin-requested export. user_id has no FK on purpose: the file must still be found
-- and purged after the account is deleted. requested_by has no FK either (R25: no NO ACTION
-- references to auth.users); it is matched by svc_finish_data_export.
create table private.data_exports (
  id            uuid primary key default pg_catalog.gen_random_uuid(),
  user_id       uuid not null,
  path          text not null unique check (path ~ '^data/[0-9a-f-]{36}/[0-9a-f-]{36}\.json$'),
  requested_by  uuid not null,
  created_at    timestamptz not null default pg_catalog.now(),
  ready_at      timestamptz,
  expires_at    timestamptz,
  constraint data_exports_ready_expiry check ((ready_at is null) = (expires_at is null))
);
create index data_exports_user_ready_idx on private.data_exports (user_id, ready_at desc);
comment on table private.data_exports is
  'INF-20: admin data exports (exports/data/<user>/<id>.json). Files live 24 h after ready_at, then svc_queue_retention_storage queues them for deletion.';

-- Storage ledger: export files expire through the same ledger as other personal files.
alter table private.storage_deletions drop constraint if exists storage_deletions_bucket_check;
alter table private.storage_deletions add constraint storage_deletions_bucket_check
  check (bucket in ('case-attachments', 'id-photos', 'exports'));
alter table private.storage_deletions drop constraint if exists storage_deletions_reason_check;
alter table private.storage_deletions add constraint storage_deletions_reason_check
  check (reason in ('account_deletion', 'retention', 'export_expiry'));

-- ============================================================
-- 0022 · schema phase · cluster 4 student_cases_consent (SCC)
-- Design: student-cases-consent.md [SCC-1a], [SCC-2a], [SCC-6a]; integration §9.3 (G3, ADM-33).
-- PRQ: STU-36, STU-37, ADM-29, ADM-33, STU-05, BA-32, STU-83, INF-17.
-- No P1b items, no feature flags (every item is IN, scope v2).
-- ============================================================

-- ------------------------------------------------------------
-- [SCC-1a] STU-37 / ADM-29 / Flow 27: suggestions merge into one lead per Google place
-- (or name + city among place-less leads) with a count.
-- ------------------------------------------------------------
alter table public.leads
  add column if not exists suggestion_count integer not null default 1
    constraint leads_suggestion_count_check check (suggestion_count >= 1);
create index if not exists leads_name_city_idx on public.leads (pg_catalog.lower(business_name), city_id)
  where google_place_id is null;
comment on column public.leads.suggestion_count is
  'STU-37 / ADM-29: how many "suggest a business" submissions were merged into this lead (Flow 27)';

-- One row per suggestion (who, why). The "why you love it" text lives here, never on
-- leads.reason, so it goes with the student's auth user (on delete cascade; CLAUDE.md rule 3).
create table public.lead_suggestions (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.leads(id) on delete cascade,
  user_id     uuid references auth.users(id) on delete cascade,     -- null for guests (R25)
  reason      text check (reason is null or char_length(reason) between 1 and 500),
  source      text not null check (source in ('student_app', 'web')),
  created_at  timestamptz not null default now()
);
create unique index lead_suggestions_user_uq on public.lead_suggestions (lead_id, user_id)
  where user_id is not null;
create index lead_suggestions_lead_created_idx on public.lead_suggestions (lead_id, created_at desc);
create index lead_suggestions_user_idx on public.lead_suggestions (user_id) where user_id is not null;
alter table public.lead_suggestions enable row level security;
-- Written only by svc_suggest_business (service role). Admins read and tidy; nobody else.
create policy lead_suggestions_admin_select on public.lead_suggestions for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy lead_suggestions_admin_delete on public.lead_suggestions for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));
comment on table public.lead_suggestions is
  'STU-37 / ADM-29: individual "suggest a business" submissions merged into one lead (Flow 27). Written by svc_suggest_business only.';

-- The waitlist-join Edge Function is now the only suggestion path (dedupe, CAPTCHA and
-- rate limits are server-side). A direct client insert into leads bypassed all three.
drop policy if exists leads_suggest_insert on public.leads;

-- ------------------------------------------------------------
-- [SCC-2a] D38a / STU-05: window for adding a partner code after sign-up (founder §2.4).
-- ------------------------------------------------------------
insert into public.settings (key, value, decision_ref, client_visible, description) values
  ('referral.attach_window_days', '7', 'D38a', true, 'Days after sign-up during which a student with no recorded referral may add a partner code once')
on conflict (key) do nothing;

-- ------------------------------------------------------------
-- [SCC-6a] BA-32 / INF-17 / D59 (founder §4): analytics opt-in for business and partner users.
-- Default off; changed only through public.set_analytics_consent (guard trigger in the
-- functions phase), stamped server-side.
-- ------------------------------------------------------------
alter table public.business_users
  add column if not exists analytics_opt_in    boolean not null default false,
  add column if not exists analytics_opt_in_at timestamptz;
alter table public.partner_users
  add column if not exists analytics_opt_in    boolean not null default false,
  add column if not exists analytics_opt_in_at timestamptz;
comment on column public.business_users.analytics_opt_in is
  'BA-32 / D59: owner or manager analytics opt-in (default off). Set only by set_analytics_consent, logged in consent_records';
comment on column public.partner_users.analytics_opt_in is
  'INF-17 / D59: partner portal analytics opt-in (default off). Set only by set_analytics_consent, logged in consent_records';

-- ------------------------------------------------------------
-- [G3] ADM-33 / Flow 27: one-off launch email to waitlist entries that explicitly opted in.
-- ------------------------------------------------------------
insert into public.notification_types
  (key, category, enabled, channels_allowed, default_on, counts_toward_limits, priority, legal_basis, user_controllable, description)
values
  ('waitlist.launch_alert', 'transactional', true, '{email}', true, false, 3, 'consent', false,
   'One-off launch email to people who opted in on the waitlist (ADM-33, Flow 27)')
on conflict (key) do nothing;

-- ============================================================
-- 0022 · cron-infra · schema phase (15_cron_infra.sql)
-- Reference data for the weekly staff-device user clean-up (OQ-GAP-11, threat model SG3) and the
-- BP-45 escalation email (D48). Functions in 35_cron_infra.sql, schedule in 65_cron_infra.sql,
-- grants in 95_cron_infra.sql.
-- ============================================================

-- Idle time before an unused anonymous staff-device user may be removed (SG3, OQ-GAP-11).
-- Operational key, not client-visible. One row per line: packages/core settings drift test.
insert into public.settings (key, value, decision_ref, client_visible, description) values
  ('staff_devices.cleanup_idle_hours',      '24',    null,  false, 'Hours an anonymous staff-device user must be unused (never linked or revoked, no session refresh) before the weekly clean-up deletes it (OQ-GAP-11)')
on conflict (key) do nothing;

-- Never below 24 h (a shorter value could delete a phone halfway through "Join as staff") and
-- never above 30 days; whole hours only.
alter table public.settings add constraint settings_staff_cleanup_idle_hours_range check (
  key <> 'staff_devices.cleanup_idle_hours'
  or case when pg_catalog.jsonb_typeof(value) = 'number'
          then (value #>> '{}')::numeric between 24 and 720
               and (value #>> '{}')::numeric = pg_catalog.trunc((value #>> '{}')::numeric)
          else false end);
comment on constraint settings_staff_cleanup_idle_hours_range on public.settings is
  'staff_devices.cleanup_idle_hours is a whole number of hours between 24 and 720 (OQ-GAP-11, SG3)';

-- BP-45 escalation email to the admins (D48; single admin at launch). Essential, not
-- user-controllable, ids only in the payload ({case_id, priority}).
insert into public.notification_types
  (key, category, enabled, channels_allowed, default_on, counts_toward_limits, priority, legal_basis, user_controllable, description)
values
  ('admin.case_escalated', 'essential', true, '{email}', true, false, 1, 'legitimate_interest', false,
   'Admin alert: business did not reply to a case within 48 h (D48, BP-45)')
on conflict (key) do nothing;

-- Guest idempotency scope (founder decisions §3.2, integration ruling R9): no schema change.
comment on column private.idempotency_keys.user_id is
  'Caller auth.users id. Null for service callers and for guest endpoints: _shared/idempotency.ts then stores the key as g1.<sha256 of the HMAC guest scope (installation header or IP hash) and the client key>, so guests never share a namespace and no raw installation id or IP is stored.';

-- ============================================================
-- 16_integrations — schema phase (Stage G cluster `integrations`, integration design §9.1.0)
-- PRQ: BP-18, INF-24, STU-58 (case-attachments bucket); INF-17, STU-17 (resend-webhook ledger);
--      PTR-02, ADM-50 (payout details summary).
-- ============================================================

-- [INT-S1] Private bucket for report photos (API Part 2 §9.9 "case photos go to case-attachments";
-- report-create requires photo_path = {user_id}/{uuid}.{jpg|jpeg|png|webp}). No storage.objects
-- policies: the service role and signed upload URLs (media-sign) only. The bucket name is already
-- allowed by private.storage_deletions (0021) and cron-dispatch PERSONAL_BUCKETS.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('case-attachments', 'case-attachments', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- [INT-S2] resend-webhook delivery ledger (Appendix A8: private.resend_events, planned for 0021,
-- never built). Holds the provider message id (svix-id) and the event type only: no email address,
-- no payload. error holds a scrubbed snake_case code only (private.scrub_code).
create table if not exists private.resend_events (
  id           text primary key check (id ~ '^[A-Za-z0-9_-]{1,100}$'),
  type         text not null check (char_length(type) between 1 and 64),
  claimed_at   timestamptz,
  processed_at timestamptz,
  error        text,
  attempts     smallint not null default 1 check (attempts between 1 and 32000),
  created_at   timestamptz not null default now()
);
create index if not exists resend_events_created_idx on private.resend_events (created_at);
create index if not exists resend_events_processed_idx on private.resend_events (processed_at)
  where processed_at is not null;
comment on table private.resend_events is
  'resend-webhook delivery ledger (Appendix A8). Ids and types only; processed rows purged after 30 days by svc_claim_resend_event.';

-- [INT-S3] Payout details summary (API Part 3 §12.3: reads show the method and last 4 characters
-- only). details_enc stays the only copy of the details, encrypted with Vault partner_details_key.
alter table private.partner_payout_details
  add column if not exists method text
    constraint partner_payout_details_method_check
    check (method is null or method in ('bank', 'paypal', 'students_union')),
  add column if not exists last4 text
    constraint partner_payout_details_last4_check
    check (last4 is null or char_length(last4) between 1 and 4);
comment on column private.partner_payout_details.method is
  'Payout method of the encrypted details (bank, paypal, students_union). Safe to show.';
comment on column private.partner_payout_details.last4 is
  'Last 4 characters of the account number, PayPal local part or SU reference. Safe to show.';

-- Backfill: rows written before 0022 take the method from partners.payout_method; last4 stays
-- null (the details are not decrypted in a migration) until the lead next saves them.
update private.partner_payout_details d
   set method = p.payout_method
  from public.partners p
 where p.id = d.partner_id and d.method is null and p.payout_method is not null;

-- ============================================================
-- 17_review_fixes · schema phase (Stage G review, 2026-12-09)
-- Verified review findings fixed in this migration while it is still unmerged. Functions that
-- earlier migrations own are redefined in 37_review_fixes; grants in 97_review_fixes.
-- ============================================================

-- [RF-S1] Deletion (D05, D50): every reference to auth.users clears itself when the person is
-- deleted, so auth.admin.deleteUser can no longer fail on a removed manager's offers, a closed
-- business's created_by or a till they linked. Person links become null (database.md: "person
-- links are set to null on account deletion"); a device-link token (1 h, NOT NULL creator) goes.
alter table public.settings drop constraint settings_updated_by_fkey,
  add constraint settings_updated_by_fkey foreign key (updated_by) references auth.users(id) on delete set null;
alter table public.domain_requests drop constraint domain_requests_resolved_by_fkey,
  add constraint domain_requests_resolved_by_fkey foreign key (resolved_by) references auth.users(id) on delete set null;
alter table public.verifications drop constraint verifications_reviewed_by_fkey,
  add constraint verifications_reviewed_by_fkey foreign key (reviewed_by) references auth.users(id) on delete set null;
alter table public.businesses drop constraint businesses_created_by_fkey,
  add constraint businesses_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.team_members drop constraint team_members_invited_by_fkey,
  add constraint team_members_invited_by_fkey foreign key (invited_by) references auth.users(id) on delete set null;
alter table public.staff_devices drop constraint staff_devices_linked_by_fkey,
  add constraint staff_devices_linked_by_fkey foreign key (linked_by) references auth.users(id) on delete set null;
alter table public.staff_devices drop constraint staff_devices_revoked_by_fkey,
  add constraint staff_devices_revoked_by_fkey foreign key (revoked_by) references auth.users(id) on delete set null;
alter table private.device_link_tokens drop constraint device_link_tokens_created_by_fkey,
  add constraint device_link_tokens_created_by_fkey foreign key (created_by) references auth.users(id) on delete cascade;
alter table private.invites drop constraint invites_accepted_by_fkey,
  add constraint invites_accepted_by_fkey foreign key (accepted_by) references auth.users(id) on delete set null;
alter table private.invites drop constraint invites_created_by_fkey,
  add constraint invites_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.offers drop constraint offers_approved_by_fkey,
  add constraint offers_approved_by_fkey foreign key (approved_by) references auth.users(id) on delete set null;
alter table public.offers drop constraint offers_created_by_fkey,
  add constraint offers_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.offers drop constraint offers_last_edited_by_fkey,
  add constraint offers_last_edited_by_fkey foreign key (last_edited_by) references auth.users(id) on delete set null;
alter table public.punch_card_templates drop constraint punch_card_templates_created_by_fkey,
  add constraint punch_card_templates_created_by_fkey foreign key (created_by) references auth.users(id) on delete set null;
alter table public.punch_card_templates drop constraint punch_card_templates_last_edited_by_fkey,
  add constraint punch_card_templates_last_edited_by_fkey foreign key (last_edited_by) references auth.users(id) on delete set null;

-- [RF-S2] Partner audit rows never copy a partner's contact email or social links (account
-- deletion blanks them for personal partners; the audit trail must not keep the old values).
drop trigger if exists audit on public.partners;
create trigger audit after insert or update or delete on public.partners for each row
  execute function private.tg_audit('contact_email', 'social_links');

-- [RF-S3] BP-80 owner approval of manager content is P1b (flag owner_approval, OFF): the
-- business switch cannot be turned on, by anyone, while the flag is off.
create or replace function private.tg_guard_owner_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.owner_approval_required
     and (tg_op = 'INSERT' or not old.owner_approval_required)
     and not private.flag_on('owner_approval') then
    perform private.fail('feature_disabled');
  end if;
  return new;
end $$;
drop trigger if exists guard_owner_approval on public.businesses;
create trigger guard_owner_approval before insert or update of owner_approval_required on public.businesses
  for each row execute function private.tg_guard_owner_approval();

-- [RF-S4] D47 / BP-104: appeals are an email workflow at launch ("Founder is notified by
-- email. ADM-74 screen is P1b"). Essential, not user-controllable, ids only in the payload.
insert into public.notification_types
  (key, category, enabled, channels_allowed, default_on, counts_toward_limits, priority, legal_basis, user_controllable, description)
values
  ('admin.appeal_received', 'essential', true, '{email}', true, false, 1, 'legitimate_interest', false,
   'Admin alert: a new appeal awaits a written reply (D47, BP-104, ADM-74 email workflow)')
on conflict (key) do nothing;

-- [RF-S5] REPLACES trigger protect_columns on public.profiles (latest: 0021_api_support.sql:187).
-- Changes: + date_of_birth (the D60 18+ gate reads it, so a student must never rewrite it by
-- PATCH; a correction goes through support), + last_active_at and inactive_warned_at (the D50
-- inactivity job reads them; touch_activity, a definer RPC, still writes them). API Part 1 §4.3
-- lists every field a student may PATCH; none of these is on it. Nothing removed.
drop trigger if exists protect_columns on public.profiles;
create trigger protect_columns before update on public.profiles for each row
  execute function private.tg_protect_columns(
    'id', 'tier', 'status', 'university_id', 'partner_id', 'login_email', 'member_code',
    'deletion_requested_at', 'terms_version', 'created_at',
    'referral_recorded_at', 'analytics_opt_in_at',
    'marketing_opt_in', 'marketing_opt_in_at', 'analytics_id', 'status_before_deletion',
    'date_of_birth', 'last_active_at', 'inactive_warned_at');

-- [RF-S6] REPLACES trigger protect_columns on public.branches (latest: 0021_api_support.sql:233).
-- Changes: + google_place_id. Since 0021 a client place id is never stored (branch-create,
-- business-signup); a direct PATCH could still squat another business's place and block its
-- admin create (duplicate_place) or import (skipped duplicate). Only SECURITY DEFINER paths
-- write it now. Nothing removed.
drop trigger if exists protect_columns on public.branches;
create trigger protect_columns before update on public.branches for each row
  execute function private.tg_protect_columns(
    'business_id', 'radius_m', 'status', 'address_verified', 'city_id',
    'moved_from_business_id', 'moved_at', 'deleted_at', 'billing_pending', 'client_ref',
    'google_place_id');

-- [RF-S7] ADR-007: revoking a staff device deletes its anonymous Auth user, which used to cascade
-- the staff_devices row away, so every redemption, stamp and reward that device made lost its
-- device_id (ON DELETE SET NULL) and the fraud flags pointed at nothing. The device row now
-- survives with auth_user_id null (revoked_at, name, branch and id kept). Every lookup by
-- auth_user_id compares it with the caller's uid, so a null row never matches. NULLs are allowed
-- by the unique constraint.
alter table public.staff_devices alter column auth_user_id drop not null;
alter table public.staff_devices drop constraint staff_devices_auth_user_id_fkey,
  add constraint staff_devices_auth_user_id_fkey foreign key (auth_user_id) references auth.users(id) on delete set null;
-- A device whose Auth user is gone can never scan again, so it is revoked at the same moment if it
-- was not already (e.g. a link claimed in the weekly clean-up's accepted race window). It then
-- never counts towards plan.free_staff_devices or the go-live checklist.
create or replace function private.tg_staff_device_user_gone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.auth_user_id is null and old.auth_user_id is not null and new.revoked_at is null then
    new.revoked_at := pg_catalog.now();
  end if;
  return new;
end $$;
revoke execute on function private.tg_staff_device_user_gone() from public, anon, authenticated;
drop trigger if exists staff_device_user_gone on public.staff_devices;
create trigger staff_device_user_gone before update of auth_user_id on public.staff_devices
  for each row execute function private.tg_staff_device_user_gone();

-- [RF-S8] D31 / BP-106: a waived branch billing claim is recorded as 'waived' (it was
-- 'cancelled'), so svc_branch_billing_quote can count it as covered and never re-claim it, or
-- re-claim another (paid) branch in its place.
alter table private.branch_billing_charges drop constraint if exists branch_billing_charges_outcome_check;
alter table private.branch_billing_charges add constraint branch_billing_charges_outcome_check
  check (outcome in ('paid', 'failed', 'cancelled', 'waived'));

-- ============================================================
-- 30_redemption · functions phase (cluster 0: redemption)
-- PRQ: STU-49, BP-27, BP-99 (modes); BP-32 (per-branch limit pre-check); BA-14, BA-11, BA-12
-- (undo); BP-95, BA-29 (stamp corrections); STU-82, STU-09 (student device sign-out); BA-16
-- (get_device_today); BA-18 (training mode); Realtime Authorization (backend-supabase §6.6).
-- Broadcasts (R4, R5, D75): no function here calls private.broadcast or realtime.send. Each one
-- that must announce something returns a top-level `_broadcasts: [{topic, event, payload,
-- private}]`, which the Edge Function strips before parsing or storing and sends after the RPC
-- has returned (supabase/functions/_shared/realtime.ts), never on a replay.
-- ============================================================

-- ============================================================
-- §1 Redemption modes and per-branch limits
-- ============================================================

-- REPLACES private.editable_columns (latest: 0014_rpc_discovery_workflow.sql:93). Changes:
-- + 'redemption_mode' (offer), + 'default_redemption_mode' (business) (R6: redemption owns it);
-- + set search_path = ''. Old snapshots without the new column are restored through
-- check_method / allow_swipe and tg_sync_redemption_mode derives the mode.
create or replace function private.editable_columns(p_entity text)
returns text[] language sql immutable set search_path = '' as $$
  select case p_entity
    when 'offer' then array['title','description','image_url','terms','category_id','audience',
      'age_18_plus','check_method','allow_swipe','till_code','reveal_only_at_branch','url',
      'quantity_mode','total_quantity','frequency','cooldown_minutes','total_limit','daily_limit',
      'starts_at','ends_at','valid_slots','featured_weight','editors_pick',
      'redemption_mode']
    when 'punch_card_template' then array['title','stamps_required','reward_text','audience',
      'all_branches','stamp_gap_minutes','stamps_per_scan_max','stamp_daily_limit','stamp_expiry_days']
    when 'event' then array['title','description','image_url','terms','badge','audience',
      'starts_at','ends_at','address','location','url','linked_offer_id']
    when 'business' then array['display_name','legal_name','vat_number','category_id','tags',
      'description','logo_url','banner_url','website','instagram','tiktok','phone',
      'default_check_method','allow_unconfirmed_location',
      'default_redemption_mode']
    when 'branch' then array['name','address_line1','address_line2','town','postcode',
      'country_code','location','radius_m','timezone','opening_hours','holiday_closures',
      'phone','instagram','banner_url','short_description']
  end
$$;

-- REPLACES private.offer_block_reason (latest: 0013_rpc_core.sql:221). Changes (BP-32): limits
-- already reached are reported before the student tries (sold_out, daily_limit, sold_out_branch
-- for a cap lowered to the count without sold_out_at, daily_limit_branch), appended after the
-- cooldown check so already_used / cooldown keep their priority. Marked 0022.
create or replace function private.offer_block_reason(
  p_user uuid, p_offer_id uuid, p_branch_id uuid, p_now timestamptz default pg_catalog.now())
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  o  public.offers;
  b  public.businesses;
  br public.branches;
  p  public.profiles;
  v_local timestamp;
  v_last  timestamptz;
  c_all   constant uuid := '00000000-0000-0000-0000-000000000000';   -- 0022
  v_day   date;                                                       -- 0022
begin
  select * into o from public.offers where id = p_offer_id and deleted_at is null;
  if not found then return 'not_found'; end if;
  select * into b from public.businesses where id = o.business_id;
  if b.status <> 'approved' or b.deleted_at is not null then return 'not_live'; end if;
  if o.status = 'sold_out' then return 'sold_out'; end if;
  -- 'scheduled' past its start counts as live (cron flips the status every minute).
  if o.status not in ('live', 'scheduled') then return 'not_live'; end if;
  if o.starts_at > p_now then return 'not_started'; end if;
  if o.ends_at is not null and o.ends_at <= p_now then return 'ended'; end if;

  select * into p from public.profiles where id = p_user;
  if not found or p.status <> 'active' then return 'account_inactive'; end if;
  if o.audience = 'students_only' and not private.user_is_verified(p_user) then return 'tier_locked'; end if;
  if o.age_18_plus and p.date_of_birth > (p_now at time zone 'Europe/London')::date - interval '18 years' then
    return 'age_restricted';
  end if;

  if not o.is_online then
    if p_branch_id is null then return 'branch_required'; end if;
    select * into br from public.branches
    where id = p_branch_id and business_id = o.business_id and status = 'active' and deleted_at is null;
    if not found then return 'not_at_branch'; end if;
    if not exists (select 1 from public.offer_branches ob where ob.offer_id = o.id and ob.branch_id = br.id) then
      return 'not_at_branch';
    end if;
    if exists (select 1 from public.offer_branches ob
               where ob.offer_id = o.id and ob.branch_id = br.id and ob.sold_out_at is not null) then
      return 'sold_out_branch';
    end if;
    v_local := p_now at time zone br.timezone;
    if not private.offer_valid_at(o.valid_slots, br.opening_hours, br.holiday_closures, v_local) then
      return 'outside_valid_times';
    end if;
  else
    -- Online offers: UK market time zone in P1 (P3: take from the student's city).
    v_local := p_now at time zone 'Europe/London';
    if pg_catalog.jsonb_array_length(o.valid_slots) > 0
       and not private.offer_valid_at(o.valid_slots, '{}'::jsonb, '{}'::date[], v_local) then
      return 'outside_valid_times';
    end if;
  end if;

  -- Frequency (D21). First visit = no previous redemption at this business at all.
  if o.frequency = 'first_visit' and exists (
       select 1 from public.redemptions r
       where r.user_id = p_user and r.business_id = o.business_id and r.reversed_at is null) then
    return 'already_used';
  end if;
  if o.frequency = 'daily' and exists (
       select 1 from public.redemptions r
       where r.user_id = p_user and r.offer_id = o.id and r.reversed_at is null and r.local_date = v_local::date) then
    return 'already_used';
  end if;
  if o.frequency = 'weekly' and exists (
       select 1 from public.redemptions r
       where r.user_id = p_user and r.offer_id = o.id and r.reversed_at is null
         and r.created_at > p_now - interval '7 days') then
    return 'already_used';
  end if;

  -- Cooldown applies to every frequency (minimum 5 min, D18).
  select pg_catalog.max(r.created_at) into v_last from public.redemptions r
  where r.user_id = p_user and r.offer_id = o.id and r.reversed_at is null;
  if v_last is not null and v_last > p_now - pg_catalog.make_interval(mins => o.cooldown_minutes) then
    return 'cooldown';
  end if;

  -- 0022 (BP-32): limits already reached are reported before the student tries, with the same
  -- codes redeem_offer's counters raise (sold_out, sold_out_branch, daily_limit,
  -- daily_limit_branch). Checked last, so already_used / cooldown keep their priority. Covers a
  -- cap lowered by a live edit, which never sets offer_branches.sold_out_at.
  if (o.total_limit is not null and o.redeemed_count >= o.total_limit)
     or (o.quantity_mode = 'shared' and o.total_quantity is not null and o.redeemed_count >= o.total_quantity) then
    return 'sold_out';
  end if;
  v_day := v_local::date;
  if o.daily_limit is not null and coalesce((
       select c.count from public.offer_daily_counters c
       where c.offer_id = o.id and c.branch_id = c_all and c.local_date = v_day), 0) >= o.daily_limit then
    return 'daily_limit';
  end if;
  if not o.is_online then
    if exists (select 1 from public.offer_branches ob
               where ob.offer_id = o.id and ob.branch_id = br.id
                 and ((ob.total_limit is not null and ob.redeemed_count >= ob.total_limit)
                      or (o.quantity_mode = 'per_branch' and ob.quantity is not null
                          and ob.redeemed_count >= ob.quantity))) then
      return 'sold_out_branch';
    end if;
    if exists (select 1 from public.offer_branches ob
               join public.offer_daily_counters c
                 on c.offer_id = ob.offer_id and c.branch_id = ob.branch_id and c.local_date = v_day
               where ob.offer_id = o.id and ob.branch_id = br.id
                 and ob.daily_limit is not null and c.count >= ob.daily_limit) then
      return 'daily_limit_branch';
    end if;
  end if;

  return null;
end $$;

-- REPLACES private.reverse_redemption (latest: 0014_rpc_discovery_workflow.sql:143). Changes:
-- a reversed first-ever redemption moves the marker to the next live one or deletes the unpaid
-- partner half so it can accrue again (review fix); the private.broadcast line removed (D75, R5); the caller (undo_action) describes the stock
-- update in `_broadcasts`. Admin give-back (admin_resolve_case) no longer broadcasts a stock
-- update (low impact: the deal page refreshes on load).
create or replace function private.reverse_redemption(p_id uuid, p_actor uuid, p_reason text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  c_all constant uuid := '00000000-0000-0000-0000-000000000000';
  r public.redemptions;
  v_next_id uuid;
  v_next_at timestamptz;
  v_user    uuid;
begin
  -- Review fix: first-ever bookkeeping is serialised per student (the same lock redeem_offer
  -- takes before computing first_ever), taken before any row lock. user_id never changes, so
  -- the unlocked read is safe; first_ever is re-read under the lock below.
  select x.user_id into v_user from public.redemptions x where x.id = p_id;
  if v_user is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text || ':first_ever', 42));
  end if;
  select * into r from public.redemptions where id = p_id for update;
  if not found or r.reversed_at is not null then return false; end if;

  update public.redemptions
     set reversed_at = pg_catalog.now(), reversed_by = p_actor, reverse_reason = p_reason
   where id = p_id;

  update public.offers
     set redeemed_count = greatest(redeemed_count - 1, 0),
         status = case when status = 'sold_out' and (ends_at is null or ends_at > pg_catalog.now())
                       then 'live'::public.content_status else status end
   where id = r.offer_id;
  if r.branch_id is not null then
    update public.offer_branches
       set redeemed_count = greatest(redeemed_count - 1, 0), sold_out_at = null
     where offer_id = r.offer_id and branch_id = r.branch_id;
  end if;
  update public.offer_daily_counters set count = greatest(count - 1, 0)
   where offer_id = r.offer_id and local_date = r.local_date
     and branch_id in (c_all, coalesce(r.branch_id, c_all));

  -- First-ever redemption reversed (review fix). If another live redemption remains, it is now
  -- the student's first: the marker moves to it and the partner half is kept. Otherwise the
  -- unpaid half is withdrawn by deleting it (not 'rejected'), so a genuine later first redemption
  -- accrues it again (accrue_partner_earning's insert is ON CONFLICT DO NOTHING).
  if r.first_ever and r.user_id is not null then
    select x.id, x.created_at into v_next_id, v_next_at from public.redemptions x
     where x.user_id = r.user_id and x.reversed_at is null and x.id <> p_id
     order by x.created_at, x.id limit 1;
    if v_next_id is not null then
      update public.redemptions set first_ever = true where id = v_next_id;
      update public.referrals set first_redemption_at = v_next_at where user_id = r.user_id;
    else
      update public.referrals set first_redemption_at = null where user_id = r.user_id;
      delete from public.partner_earnings pe
       using public.referrals rf
       where rf.user_id = r.user_id and pe.referral_id = rf.id
         and pe.kind = 'first_redemption' and pe.status in ('pending', 'held') and pe.payout_id is null;
    end if;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, reason)
  values (p_actor, private.current_actor_type(), 'redemption.reverse', 'public.redemptions', p_id::text, p_reason);
  -- 0022 (D75): the stock update is described by the caller (undo_action) and sent by the Edge
  -- Function after commit. admin_resolve_case (give-back) no longer broadcasts; see design notes.
  return true;
end $$;

-- REPLACES public.redeem_offer (latest: 0021_api_support.sql:826). Changes: (1) the method rule
-- reads offers.redemption_mode (OQ-GAP-82, D11): swipe on staff_scan -> swipe_not_allowed
-- (swipe_disabled retired); staff scans accepted on swipe, staff_scan and both; code offers
-- reveal or link only; (2) the two private.broadcast calls -> `_broadcasts` (stock when the offer
-- or branch has a quantity; wallet redemption_confirmed for staff scans). Replays carry none.
create or replace function public.redeem_offer(
  p_user        uuid,
  p_offer       uuid,
  p_branch      uuid,                       -- null for online offers
  p_method      public.redemption_method,
  p_idem        text,                       -- client Idempotency-Key (≥16 chars)
  p_geo_result  text    default 'not_applicable',  -- from svc_geofence_result (swipe / branch-only reveal)
  p_distance_m  numeric default null,
  p_accuracy_m  numeric default null,
  p_device      uuid    default null,       -- staff device (method B / ID scan)
  p_scanned_by  uuid    default null)       -- owner/manager phone scanning
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c_all constant uuid := '00000000-0000-0000-0000-000000000000';
  v_now        timestamptz := pg_catalog.now();
  o            public.offers;
  b            public.businesses;
  br           public.branches;
  v_existing   uuid;
  v_exist_offer uuid;
  v_reason     text;
  v_in_person  boolean;
  v_local_date date;
  v_count int; v_qty int;
  v_bcount int; v_bqty int; v_blimit int; v_bdaily int;
  v_cnt int;
  v_first_ever boolean;
  v_geo        text;
  v_rnd        bytea;
  v_code       char(4);
  v_id         uuid;
  v_payload    jsonb;
  v_bc         jsonb := '[]'::jsonb;   -- 0022
begin
  if p_idem is null or pg_catalog.length(p_idem) < 16 then perform private.fail('idempotency_key_required'); end if;

  -- 0021: lock the (student, key) pair first, so a reuse of the key for an offer at ANOTHER
  -- business (which takes a different business lock) also sees the committed first row.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':idem:' || p_idem, 42));

  select * into o from public.offers where id = p_offer and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  select * into b from public.businesses where id = o.business_id;

  -- Serialise this student at this business: closes races on frequency, cooldown,
  -- first visit and duplicate retries, without blocking other students.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':' || o.business_id::text, 42));

  -- Idempotent replay (checked AFTER the lock so a parallel retry sees the committed row).
  -- 0020: scoped to this student, so another student's key never returns their payload.
  -- 0021: the same key for a DIFFERENT offer is idempotency_conflict (Part 1 §2.1, 409),
  -- never the other offer's payload (security correction 5.5).
  select id, offer_id into v_existing, v_exist_offer from public.redemptions
  where user_id = p_user and idempotency_key = p_idem;
  if found then
    if v_exist_offer is distinct from p_offer then perform private.fail('idempotency_conflict'); end if;
    return private.redemption_payload(v_existing, true);
  end if;

  -- ---- Method compatibility (rule R1) ----
  v_in_person := not o.is_online;
  -- 0022 (OQ-GAP-82, D11, ADR-019): decided on offers.redemption_mode. A swipe on a
  -- staff_scan offer is swipe_not_allowed (swipe_disabled retired); staff scans (ID QR, Offer QR,
  -- typed member code) are accepted on swipe, staff_scan and both; code offers reveal or link only.
  case p_method
    when 'swipe' then
      if o.redemption_mode = 'staff_scan' then perform private.fail('swipe_not_allowed'); end if;
      if o.redemption_mode not in ('swipe', 'both') then perform private.fail('method_not_allowed'); end if;
    when 'offer_scan', 'id_scan' then
      if o.redemption_mode not in ('swipe', 'staff_scan', 'both') then perform private.fail('method_not_allowed'); end if;
      if p_device is null and p_scanned_by is null then perform private.fail('scanner_required'); end if;
    when 'till_code_reveal' then
      if o.redemption_mode <> 'code' or o.check_method <> 'till_code' then perform private.fail('method_not_allowed'); end if;
    when 'online_click' then
      if o.redemption_mode <> 'code' or o.check_method <> 'online_link' then perform private.fail('method_not_allowed'); end if;
    when 'online_code_reveal' then
      if o.redemption_mode <> 'code' or o.check_method <> 'online_code' then perform private.fail('method_not_allowed'); end if;
    else
      perform private.fail('method_not_supported');      -- unique_code_reveal arrives in P2
  end case;

  -- ---- Eligibility: status, timing, tier, age, branch, valid times, frequency, cooldown ----
  v_reason := private.offer_block_reason(p_user, p_offer, p_branch, v_now);
  if v_reason is not null then perform private.fail(v_reason); end if;

  -- ---- Branch, scanner and location rules ----
  v_geo := 'not_applicable';
  if v_in_person then
    select * into br from public.branches where id = p_branch;
    v_local_date := (v_now at time zone br.timezone)::date;

    if p_device is not null and not exists (
         select 1 from public.staff_devices sd
         where sd.id = p_device and sd.branch_id = p_branch and sd.revoked_at is null) then
      perform private.fail('device_not_linked');
    end if;
    if p_device is null and p_scanned_by is not null
       and not private.actor_can_manage_branch(p_scanned_by, p_branch, 'any') then
      perform private.fail('not_allowed');
    end if;

    if p_method = 'swipe' or (p_method = 'till_code_reveal' and o.reveal_only_at_branch) then
      if p_geo_result = 'confirmed' then
        v_geo := 'confirmed';
      elsif p_geo_result = 'unconfirmed' and b.allow_unconfirmed_location then
        v_geo := 'unconfirmed';                 -- amber label on the confirmation screen
      elsif p_geo_result = 'unconfirmed' then
        perform private.fail('location_unconfirmed');
      else
        perform private.fail('too_far');
      end if;
    elsif p_method in ('offer_scan', 'id_scan') then
      v_geo := 'confirmed';                     -- staff physically scanned the student
    end if;
  else
    v_local_date := (v_now at time zone 'Europe/London')::date;
  end if;

  -- Review fix: serialise first-ever bookkeeping per student across businesses (a reversal at
  -- another business takes the same lock in reverse_redemption). Taken after the idem and
  -- (student, business) locks and before any row lock, the order every caller uses.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':first_ever', 42));
  v_first_ever := not exists (select 1 from public.redemptions r where r.user_id = p_user and r.reversed_at is null);

  -- ============ Atomic counters (lock order: offers → offer_branches → daily) ============

  -- (a) Shared quantity and overall total limit. The WHERE clause holds the row lock and
  --     re-checks the cap, so the 51st concurrent student gets 0 rows (§7.13).
  update public.offers
     set redeemed_count = redeemed_count + 1,
         status = case when status = 'scheduled' then 'live'::public.content_status else status end
   where id = p_offer
     and status in ('live', 'scheduled') and starts_at <= v_now
     and (total_quantity is null or quantity_mode = 'per_branch' or redeemed_count < total_quantity)
     and (total_limit is null or redeemed_count < total_limit)
  returning redeemed_count, total_quantity into v_count, v_qty;
  if not found then perform private.fail('sold_out'); end if;

  -- (b) Per-branch quantity and branch total limit.
  if v_in_person then
    update public.offer_branches
       set redeemed_count = redeemed_count + 1
     where offer_id = p_offer and branch_id = p_branch
       and (o.quantity_mode <> 'per_branch' or quantity is null or redeemed_count < quantity)
       and (total_limit is null or redeemed_count < total_limit)
    returning redeemed_count, quantity, total_limit, daily_limit into v_bcount, v_bqty, v_blimit, v_bdaily;
    if not found then perform private.fail('sold_out_branch'); end if;
  end if;

  -- (c) Daily counters. Always counted, so a limit added mid-day is accurate.
  --     ON CONFLICT ... WHERE false returns no row → limit reached.
  insert into public.offer_daily_counters (offer_id, branch_id, local_date, count)
  values (p_offer, c_all, v_local_date, 1)
  on conflict (offer_id, branch_id, local_date)
  do update set count = public.offer_daily_counters.count + 1
     where o.daily_limit is null or public.offer_daily_counters.count < o.daily_limit
  returning count into v_cnt;
  if not found then perform private.fail('daily_limit'); end if;

  if v_in_person then
    insert into public.offer_daily_counters (offer_id, branch_id, local_date, count)
    values (p_offer, p_branch, v_local_date, 1)
    on conflict (offer_id, branch_id, local_date)
    do update set count = public.offer_daily_counters.count + 1
       where v_bdaily is null or public.offer_daily_counters.count < v_bdaily
    returning count into v_cnt;
    if not found then perform private.fail('daily_limit_branch'); end if;
  end if;

  -- ---- Insert the redemption ----
  v_rnd  := extensions.gen_random_bytes(2);
  v_code := pg_catalog.lpad(((pg_catalog.get_byte(v_rnd, 0) * 256 + pg_catalog.get_byte(v_rnd, 1)) % 10000)::text, 4, '0');

  insert into public.redemptions
    (user_id, offer_id, business_id, branch_id, device_id, scanned_by, method, geo_result,
     distance_m, accuracy_m, one_time_code, first_visit, first_ever, local_date, idempotency_key)
  values
    (p_user, p_offer, o.business_id, case when v_in_person then p_branch end, p_device, p_scanned_by,
     p_method, v_geo, p_distance_m, p_accuracy_m, v_code,
     o.frequency = 'first_visit', v_first_ever, v_local_date, p_idem)
  returning id into v_id;

  -- ---- Sold-out flags ----
  if o.quantity_mode = 'shared' and v_qty is not null and v_count >= v_qty then
    update public.offers set status = 'sold_out' where id = p_offer;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'offer.sold_out', 'public.offers', p_offer::text, pg_catalog.jsonb_build_object('status', 'sold_out'));
  end if;
  if v_in_person and ((o.quantity_mode = 'per_branch' and v_bqty is not null and v_bcount >= v_bqty)
                      or (v_blimit is not null and v_bcount >= v_blimit)) then
    update public.offer_branches set sold_out_at = v_now where offer_id = p_offer and branch_id = p_branch;
    -- Whole offer is sold out once no branch has stock left.
    if o.quantity_mode = 'per_branch' and not exists (
         select 1 from public.offer_branches ob where ob.offer_id = p_offer and ob.sold_out_at is null) then
      update public.offers set status = 'sold_out' where id = p_offer;
    end if;
  end if;

  -- ---- Partner earning #2 on the student's first ever redemption ----
  if v_first_ever then
    update public.referrals set first_redemption_at = v_now
    where user_id = p_user and first_redemption_at is null;
    perform private.accrue_partner_earning(p_user, 'first_redemption');
  end if;

  v_payload := private.redemption_payload(v_id, false);

  -- ---- Live updates (0022, D75): described here, SENT by the Edge Function after this
  -- transaction has committed (supabase/functions/_shared/realtime.ts). Never from SQL. The
  -- caller strips `_broadcasts` before responding or storing the idempotent result.
  if v_qty is not null or v_bqty is not null then
    v_bc := v_bc || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'stock:offer:' || p_offer, 'event', 'stock', 'private', true,
      'payload', pg_catalog.jsonb_build_object('branch_id', p_branch,
                                    'left_shared', v_payload -> 'left_shared',
                                    'left_branch', v_payload -> 'left_branch')));
  end if;
  if p_method in ('offer_scan', 'id_scan') then
    v_bc := v_bc || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'wallet:user:' || p_user, 'event', 'redemption_confirmed', 'private', true,
      'payload', v_payload));
  end if;

  return v_payload || pg_catalog.jsonb_build_object('_broadcasts', v_bc);
end $$;

-- REPLACES public.add_stamps (latest: 0020_edge_harness.sql:322). Changes: the private.broadcast
-- line -> `_broadcasts` (wallet stamp_added {template_id, cards}). Replays carry none.
create or replace function public.add_stamps(
  p_user      uuid,
  p_template  uuid,
  p_count     int,
  p_branch    uuid,
  p_device    uuid,          -- staff device, or null when an owner/manager phone scans
  p_actor     uuid,          -- auth user performing the action (device auth user or owner/manager)
  p_action_id uuid)          -- client-generated; idempotency + undo grouping
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  t     public.punch_card_templates;
  s     record;
  v_tz  text;
  v_last timestamptz;
  v_today int;
  v_cards jsonb;   -- 0022
begin
  select * into t from public.punch_card_templates where id = p_template and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':card:' || p_template::text, 42));
  -- 0020: also lock the action id, always after the card lock (one fixed order, no deadlock).
  -- Without it two concurrent calls for different students or templates take different card
  -- locks, neither sees the other's uncommitted stamps, and both reuse the same action id.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stamp-action:' || p_action_id::text, 42));

  -- Idempotent replay. 0020: only for this student's cards on this template; an action id
  -- already used for another student or card is never replayed or reused.
  if exists (select 1 from public.stamps st join public.punch_cards c on c.id = st.card_id
             where st.action_id = p_action_id and c.user_id = p_user and c.template_id = p_template) then
    return pg_catalog.jsonb_build_object('replayed', true, 'cards', private.cards_payload(p_user, p_template));
  end if;
  if exists (select 1 from public.stamps where action_id = p_action_id) then
    perform private.fail('idempotency_conflict');
  end if;

  if t.status <> 'live' then perform private.fail('not_live'); end if;
  if not private.loyalty_active(t.business_id) then perform private.fail('loyalty_off'); end if;
  if not (p_branch = any (private.template_branch_ids(p_template))) then perform private.fail('not_at_branch'); end if;

  -- Staff only (D14): a device linked to THIS branch, or an owner/manager of it.
  if p_device is not null then
    if not exists (select 1 from public.staff_devices sd
                   where sd.id = p_device and sd.branch_id = p_branch and sd.revoked_at is null) then
      perform private.fail('device_not_linked');
    end if;
  elsif not private.actor_can_manage_branch(p_actor, p_branch, 'any') then
    perform private.fail('not_allowed');
  end if;

  if not exists (select 1 from public.profiles p where p.id = p_user and p.status = 'active') then
    perform private.fail('account_inactive');
  end if;
  if t.audience = 'students_only' and not private.user_is_verified(p_user) then perform private.fail('tier_locked'); end if;

  select * into s from private.card_settings(p_template);
  if p_count < 1 or p_count > s.max_per_scan then
    perform private.fail('too_many_stamps', pg_catalog.jsonb_build_object('max', s.max_per_scan));
  end if;

  -- Time between scans (D15). 0 = back-to-back coffees allowed.
  select pg_catalog.max(st.created_at) into v_last
  from public.stamps st join public.punch_cards c on c.id = st.card_id
  where c.user_id = p_user and c.template_id = p_template and st.kind = 'scan' and st.reversed_at is null;
  if s.gap_min > 0 and v_last is not null and v_last > pg_catalog.now() - pg_catalog.make_interval(mins => s.gap_min) then
    perform private.fail('stamp_cooldown');
  end if;

  -- Optional daily limit, counted in the branch's local day.
  if s.daily_limit is not null then
    select b.timezone into v_tz from public.branches b where b.id = p_branch;
    select pg_catalog.count(*) into v_today
    from public.stamps st join public.punch_cards c on c.id = st.card_id
    where c.user_id = p_user and c.template_id = p_template and st.kind = 'scan' and st.reversed_at is null
      and st.created_at >= (pg_catalog.date_trunc('day', pg_catalog.now() at time zone v_tz) at time zone v_tz);
    if v_today + p_count > s.daily_limit then perform private.fail('daily_limit'); end if;
  end if;

  perform private.apply_stamps(p_template, p_user, p_count, p_branch, p_device, p_actor, p_action_id, 'scan', null);
  -- 0022 (D75): the wallet update is sent by the Edge Function after commit, never from SQL.
  v_cards := private.cards_payload(p_user, p_template);
  return pg_catalog.jsonb_build_object('replayed', false, 'action_id', p_action_id, 'cards', v_cards,
    '_broadcasts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'wallet:user:' || p_user, 'event', 'stamp_added', 'private', true,
      'payload', pg_catalog.jsonb_build_object('template_id', p_template, 'cards', v_cards))));
end $$;

-- REPLACES public.redeem_reward (latest: 0021_api_support.sql:1235). Changes: the
-- private.broadcast line -> `_broadcasts` (wallet reward_redeemed {card_id}; none when the
-- card's student was deleted). Replays carry none.
create or replace function public.redeem_reward(
  p_card uuid, p_branch uuid, p_device uuid, p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c       public.punch_cards;
  v_grace boolean;
begin
  select * into c from public.punch_cards where id = p_card for update;
  if not found then perform private.fail('not_found'); end if;
  -- 0021: branch and scanner authorisation BEFORE the replay (README §10, security review).
  if not (p_branch = any (private.template_branch_ids(c.template_id))) then perform private.fail('not_at_branch'); end if;
  if p_device is not null then
    if not exists (select 1 from public.staff_devices sd
                   where sd.id = p_device and sd.branch_id = p_branch and sd.revoked_at is null) then
      perform private.fail('device_not_linked');
    end if;
  elsif not private.actor_can_manage_branch(p_actor, p_branch, 'any') then
    perform private.fail('not_allowed');
  end if;
  if c.status = 'completed' then
    return pg_catalog.jsonb_build_object('replayed', true, 'card_id', c.id);    -- double tap on a slow connection
  end if;
  v_grace := coalesce(c.status = 'frozen' and c.status_before_freeze = 'reward_ready'
                      and c.reward_grace_until >= pg_catalog.now(), false);
  if c.status <> 'reward_ready' and not v_grace then perform private.fail('no_reward'); end if;
  if v_grace then
    if not exists (select 1 from public.businesses b
                   where b.id = c.business_id and b.status = 'approved' and b.deleted_at is null) then
      perform private.fail('business_inactive');
    end if;
  elsif not private.loyalty_active(c.business_id) then
    perform private.fail('loyalty_off');
  end if;
  if not (p_branch = any (private.template_branch_ids(c.template_id))) then perform private.fail('not_at_branch'); end if;
  if p_device is not null then
    if not exists (select 1 from public.staff_devices sd
                   where sd.id = p_device and sd.branch_id = p_branch and sd.revoked_at is null) then
      perform private.fail('device_not_linked');
    end if;
  elsif not private.actor_can_manage_branch(p_actor, p_branch, 'any') then
    perform private.fail('not_allowed');
  end if;

  update public.punch_cards
     set status = 'completed', completed_at = pg_catalog.now(),
         reward_redeemed_branch_id = p_branch, reward_redeemed_device_id = p_device,
         -- Redeemed during the D31 honour window: the card leaves the frozen state for good.
         status_before_freeze = case when v_grace then null else status_before_freeze end,
         frozen_at            = case when v_grace then null else frozen_at end,
         reward_grace_until   = null
   where id = p_card;

  -- 0022 (D75): sent by the Edge Function after commit. No message for a deleted student.
  return pg_catalog.jsonb_build_object('replayed', false, 'card_id', p_card, 'cards', private.cards_payload(c.user_id, c.template_id),
    '_broadcasts', case when c.user_id is null then '[]'::jsonb else pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'wallet:user:' || c.user_id, 'event', 'reward_redeemed', 'private', true,
      'payload', pg_catalog.jsonb_build_object('card_id', p_card))) end);
end $$;

-- ============================================================
-- §5 Undo and stamp corrections (second-review item: redemption / stamp counting)
-- ============================================================

-- REPLACES public.undo_action (latest: 0021_api_support.sql:1130). Changes (marked 0022):
--   1. The stamp-action replay is decided AFTER the card lock (two concurrent undos of one
--      action can no longer both reverse it and both report replayed = false).
--   2. Replays carry `type` (and the cards / redemption id), as UndoRes (Part 2 §7.5) requires.
--   3. A redemption undo takes the (student, business) lock redeem_offer takes, before
--      reverse_redemption, so it never interleaves with that student's next redemption.
--   4. Broadcasts are returned in `_broadcasts` and sent by the Edge Function (D75).
--   5. An undone action whose only card was removed replays from its audit row (it used to be
--      not_found, because the card's stamps are deleted with the card).
create or replace function public.undo_action(p_action_id uuid, p_actor uuid, p_device uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_first   timestamptz;
  v_biz     uuid;
  v_branch  uuid;
  v_dev     uuid;
  v_window  int;
  v_user    uuid;
  v_tpl     uuid;
  v_card    record;
  v_cards   jsonb;
  r         public.redemptions;
  v_payload jsonb;
  v_bc      jsonb := '[]'::jsonb;
begin
  if p_action_id is null or p_actor is null then perform private.fail('validation_failed'); end if;

  -- ---------------- Stamp action ----------------
  select pg_catalog.min(st.created_at), (pg_catalog.array_agg(st.business_id))[1], (pg_catalog.array_agg(st.branch_id))[1],
         (pg_catalog.array_agg(st.device_id))[1]
    into v_first, v_biz, v_branch, v_dev
  from public.stamps st where st.action_id = p_action_id and st.kind = 'scan';

  if v_first is not null then
    -- Same device, or an owner/manager of that branch; checked before any replay (0021).
    if not ((p_device is not null and p_device = v_dev)
            or private.actor_can_manage_branch(p_actor, v_branch, 'any')) then
      perform private.fail('not_allowed');
    end if;

    select c.user_id, c.template_id into v_user, v_tpl
    from public.stamps st join public.punch_cards c on c.id = st.card_id
    where st.action_id = p_action_id limit 1;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text || ':card:' || v_tpl::text, 42));
    -- Review fix: lock the affected cards before any check. redeem_reward locks only the card
    -- row, so without this a reward redeemed between the 'completed' check and the card writes
    -- below would be undone underneath (completed card with too few stamps, or deleted).
    perform 1 from public.punch_cards c
     where c.id in (select st.card_id from public.stamps st where st.action_id = p_action_id)
     order by c.id for update;

    -- 0022: replay decided under the lock.
    if not exists (select 1 from public.stamps st
                   where st.action_id = p_action_id and st.kind = 'scan' and st.reversed_at is null) then
      return pg_catalog.jsonb_build_object('replayed', true, 'type', 'stamps', 'cards', private.cards_payload(v_user, v_tpl));
    end if;

    -- Window 0 = undo switched off.
    select b.undo_window_minutes into v_window from public.businesses b where b.id = v_biz;
    if v_first < pg_catalog.now() - pg_catalog.make_interval(mins => v_window) then perform private.fail('undo_window_passed'); end if;

    if exists (select 1 from public.stamps st join public.punch_cards c on c.id = st.card_id
               where st.action_id = p_action_id and c.status = 'completed') then
      perform private.fail('reward_already_redeemed');
    end if;
    -- C18: a later action built on these stamps → undo that one first.
    if exists (select 1 from public.stamps st join public.punch_cards c on c.id = st.card_id
               where c.user_id = v_user and c.template_id = v_tpl
                 and st.action_id <> p_action_id and st.reversed_at is null
                 and st.created_at > v_first) then
      perform private.fail('undo_after_newer_stamps');
    end if;

    update public.stamps set reversed_at = pg_catalog.now(), reversed_by = p_actor
    where action_id = p_action_id and reversed_at is null;

    -- Pass 1: delete overflow cards created by this action (no stamps from any other action).
    for v_card in
      select c.id from public.punch_cards c
      where c.id in (select card_id from public.stamps where action_id = p_action_id)
        and not exists (select 1 from public.stamps s where s.card_id = c.id and s.action_id <> p_action_id)
    loop
      -- 0022: the ids needed to replay this undo later (the card's stamps go with the card).
      insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
      values (p_actor, 'business_user', 'card.removed_by_undo', 'public.punch_cards', v_card.id::text,
              pg_catalog.jsonb_build_object('action_id', p_action_id, 'user_id', v_user, 'template_id', v_tpl,
                                 'branch_id', v_branch, 'device_id', v_dev), 'undo');
      delete from public.punch_cards where id = v_card.id;
    end loop;

    -- Pass 2: recount the remaining cards; a full card drops back to active if needed.
    for v_card in
      select c.id, t.stamps_required,
             (select coalesce(pg_catalog.sum(s.delta), 0) from public.stamps s
              where s.card_id = c.id and s.reversed_at is null) as n
      from public.punch_cards c join public.punch_card_templates t on t.id = c.template_id
      where c.id in (select card_id from public.stamps where action_id = p_action_id)
    loop
      update public.punch_cards
         set stamps_count = v_card.n,
             status = case when status = 'reward_ready' and v_card.n < v_card.stamps_required
                           then 'active'::public.punch_card_status else status end,
             reward_ready_at = case when v_card.n < v_card.stamps_required then null else reward_ready_at end
       where id = v_card.id;
    end loop;

    v_cards := private.cards_payload(v_user, v_tpl);
    if v_user is not null then
      v_bc := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'topic', 'wallet:user:' || v_user, 'event', 'stamp_added', 'private', true,
        'payload', pg_catalog.jsonb_build_object('template_id', v_tpl, 'cards', v_cards)));
    end if;
    return pg_catalog.jsonb_build_object('replayed', false, 'type', 'stamps', 'cards', v_cards, '_broadcasts', v_bc);
  end if;

  -- ---------------- Redemption (C16: shared reversal) ----------------
  select * into r from public.redemptions where id = p_action_id;
  if not found then
    -- 0022: an undone stamp action whose only card was removed (pass 1) has no stamps left; its
    -- audit row lets a later undo replay instead of answering not_found (same authorisation).
    select (a.after ->> 'user_id')::uuid, (a.after ->> 'template_id')::uuid,
           (a.after ->> 'branch_id')::uuid, (a.after ->> 'device_id')::uuid
      into v_user, v_tpl, v_branch, v_dev
    from public.audit_log a
    where a.entity = 'public.punch_cards' and a.action = 'card.removed_by_undo'
      and a.at > pg_catalog.now() - interval '1 day'
      and a.after ->> 'action_id' = p_action_id::text
    order by a.at desc limit 1;
    if v_tpl is null then perform private.fail('not_found'); end if;
    if not ((p_device is not null and p_device = v_dev)
            or private.actor_can_manage_branch(p_actor, v_branch, 'any')) then
      perform private.fail('not_allowed');
    end if;
    return pg_catalog.jsonb_build_object('replayed', true, 'type', 'stamps', 'cards', private.cards_payload(v_user, v_tpl));
  end if;
  if not ((p_device is not null and p_device = r.device_id)
          or private.actor_can_manage_branch(p_actor, r.branch_id, 'any')) then
    perform private.fail('not_allowed');
  end if;
  if r.reversed_at is not null then
    return pg_catalog.jsonb_build_object('replayed', true, 'type', 'redemption', 'redemption_id', r.id);
  end if;
  if r.method not in ('swipe', 'offer_scan', 'id_scan') then perform private.fail('cannot_undo_reveal'); end if;

  select b.undo_window_minutes into v_window from public.businesses b where b.id = r.business_id;
  if r.created_at < pg_catalog.now() - pg_catalog.make_interval(mins => v_window) then perform private.fail('undo_window_passed'); end if;

  -- 0022: same (student, business) lock as redeem_offer, taken before any row lock.
  if r.user_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(r.user_id::text || ':' || r.business_id::text, 42));
  end if;
  if not private.reverse_redemption(r.id, p_actor, 'staff_undo') then
    return pg_catalog.jsonb_build_object('replayed', true, 'type', 'redemption', 'redemption_id', r.id);  -- lost a race
  end if;

  v_payload := private.redemption_payload(r.id, false);
  v_bc := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'topic', 'stock:offer:' || r.offer_id, 'event', 'stock', 'private', true,
    'payload', pg_catalog.jsonb_build_object('branch_id', r.branch_id,
                                  'left_shared', v_payload -> 'left_shared',
                                  'left_branch', v_payload -> 'left_branch')));
  if r.user_id is not null then
    v_bc := v_bc || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'wallet:user:' || r.user_id, 'event', 'redemption_reversed', 'private', true,
      'payload', pg_catalog.jsonb_build_object('redemption_id', r.id, 'offer_id', r.offer_id)));
  end if;
  return pg_catalog.jsonb_build_object('replayed', false, 'type', 'redemption', 'redemption_id', r.id, '_broadcasts', v_bc);
end $$;

-- undo (Edge, Part 2 §7.5): the scanner's own staff device is derived HERE from the tables,
-- never from the request. A caller whose staff device is revoked gets device_not_linked; any
-- other caller is checked as an owner/manager by undo_action.
create or replace function public.svc_undo(p_actor uuid, p_action_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_dev public.staff_devices;
begin
  if p_actor is null or p_action_id is null then perform private.fail('validation_failed'); end if;
  select * into v_dev from public.staff_devices sd where sd.auth_user_id = p_actor;
  if found and v_dev.revoked_at is not null then perform private.fail('device_not_linked'); end if;
  return public.undo_action(p_action_id, p_actor, v_dev.id);
end $$;

-- REPLACES public.correct_stamps (latest: 0013_rpc_core.sql:850, never re-created since).
-- The signature gains p_action_id, so DROP + CREATE (no caller other than pgTAP and
-- svc_correct_stamps; grants re-applied in 90_redemption.sql). Changes (marked 0022):
--   + p_action_id: SQL-level idempotency like add_stamps (same student and template → replay;
--     used anywhere else → idempotency_conflict), with the card lock then the action lock;
--   + template must not be deleted; status live or paused (not_live); Loyalty on (loyalty_off),
--     so a correction never creates an active card next to frozen ones;
--   + p_branch must be a branch the template is valid at (not_at_branch);
--   + student must be active (account_inactive); additions to a students-only card need a
--     verified student (tier_locked);
--   + reason 3–300 characters after trimming (Part 2 §8.3);
--   + the broadcast is returned in `_broadcasts` (D75); the audit row also records action_id.
drop function if exists public.correct_stamps(uuid, uuid, int, text, uuid, uuid);
create function public.correct_stamps(
  p_user uuid, p_template uuid, p_delta int, p_reason text, p_actor uuid,
  p_branch uuid default null, p_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  t        public.punch_card_templates;
  v_card   public.punch_cards;
  v_act    uuid := coalesce(p_action_id, pg_catalog.gen_random_uuid());
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_cards  jsonb;
  i        int;
begin
  if p_user is null or p_actor is null then perform private.fail('validation_failed'); end if;
  select * into t from public.punch_card_templates where id = p_template and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  -- Owner anywhere; manager only for a branch in their content scope.
  if not (private.actor_is_owner(p_actor, t.business_id)
          or (p_branch is not null and private.actor_can_manage_branch(p_actor, p_branch, 'content'))) then
    perform private.fail('not_allowed');
  end if;
  if pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  if pg_catalog.char_length(v_reason) > 300 then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('reason', 'too_long')));
  end if;
  if p_delta is null or p_delta = 0 or pg_catalog.abs(p_delta) > 20 then perform private.fail('invalid_delta'); end if;
  if p_branch is not null and not (p_branch = any (private.template_branch_ids(p_template))) then
    perform private.fail('not_at_branch');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':card:' || p_template::text, 42));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('stamp-action:' || v_act::text, 42));

  if exists (select 1 from public.stamps st join public.punch_cards c on c.id = st.card_id
             where st.action_id = v_act and c.user_id = p_user and c.template_id = p_template) then
    return pg_catalog.jsonb_build_object('replayed', true, 'action_id', v_act, 'cards', private.cards_payload(p_user, p_template));
  end if;
  if exists (select 1 from public.stamps where action_id = v_act) then perform private.fail('idempotency_conflict'); end if;

  if t.status not in ('live', 'paused') then perform private.fail('not_live'); end if;
  if not private.loyalty_active(t.business_id) then perform private.fail('loyalty_off'); end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.status = 'active') then
    perform private.fail('account_inactive');
  end if;
  if p_delta > 0 and t.audience = 'students_only' and not private.user_is_verified(p_user) then
    perform private.fail('tier_locked');
  end if;

  if p_delta > 0 then
    perform private.apply_stamps(p_template, p_user, p_delta, p_branch, null, p_actor, v_act, 'correction_add', v_reason);
  else
    select * into v_card from public.punch_cards
    where user_id = p_user and template_id = p_template and status = 'active' for update;
    if not found or v_card.stamps_count < pg_catalog.abs(p_delta) then perform private.fail('cannot_remove'); end if;
    for i in 1 .. pg_catalog.abs(p_delta) loop
      insert into public.stamps (card_id, business_id, branch_id, added_by, action_id, kind, delta, reason)
      values (v_card.id, t.business_id, p_branch, p_actor, v_act, 'correction_remove', -1, v_reason);
    end loop;
    update public.punch_cards set stamps_count = stamps_count + p_delta where id = v_card.id;
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (p_actor, 'business_user', 'stamps.correct', 'public.punch_cards', p_template::text,
          pg_catalog.jsonb_build_object('user_id', p_user, 'delta', p_delta, 'action_id', v_act), v_reason);

  v_cards := private.cards_payload(p_user, p_template);
  return pg_catalog.jsonb_build_object('replayed', false, 'action_id', v_act, 'cards', v_cards,
    '_broadcasts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'wallet:user:' || p_user, 'event', 'stamp_added', 'private', true,
      'payload', pg_catalog.jsonb_build_object('template_id', p_template, 'cards', v_cards))));
end $$;

-- stamp-correct (Edge, Part 2 §8.3): identifies the student from the caller's own scan session
-- (ID QR or backup code, never an Offer QR) or from the member code shown, never by search.
-- Authorisation is checked BEFORE a member code is looked up, so a caller without rights at
-- this business cannot use the endpoint to test member codes.
create or replace function public.svc_correct_stamps(
  p_actor uuid, p_template uuid, p_branch uuid, p_session uuid, p_member_code text,
  p_delta int, p_reason text, p_action_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  s        private.scan_sessions;
  v_biz    uuid;
  v_user   uuid;
  v_branch uuid := p_branch;
begin
  if p_actor is null or p_template is null or p_action_id is null
     or (p_session is null) = (p_member_code is null) then
    perform private.fail('validation_failed');
  end if;
  select t.business_id into v_biz from public.punch_card_templates t where t.id = p_template and t.deleted_at is null;
  if v_biz is null then perform private.fail('not_found'); end if;

  if p_session is not null then
    s := private.use_scan_session(p_session, p_actor);  -- session_expired / not_allowed / session_exhausted / device_not_linked
    if s.token_type = 'O' then perform private.fail('use_id_qr'); end if;
    if s.business_id <> v_biz then perform private.fail('not_found'); end if;
    if p_branch is not null and p_branch <> s.branch_id then perform private.fail('not_at_branch'); end if;
    v_branch := s.branch_id;
    v_user := s.student_id;
  else
    if not (private.actor_is_owner(p_actor, v_biz)
            or (p_branch is not null and private.actor_can_manage_branch(p_actor, p_branch, 'content'))) then
      perform private.fail('not_allowed');
    end if;
    if p_member_code !~* '^[0-9A-HJKMNP-TV-Z]{5}$' then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('member_code', 'invalid')));
    end if;
    select p.id into v_user from public.profiles p
    where p.member_code = pg_catalog.upper(p_member_code) and p.status = 'active';
    if v_user is null then perform private.fail('not_found'); end if;
  end if;

  return public.correct_stamps(v_user, p_template, p_delta, p_reason, p_actor, v_branch, p_action_id);
end $$;

-- ============================================================
-- §6 Student device sign-out and the staff "Today" list (OQ-GAP-37; Part 1 §4.8, Part 2 §9.8 G2;
-- STU-82, BA-16)
-- ============================================================

-- student-device-revoke (Edge). One of the caller's OWN devices; anything else is not_found.
-- Same advisory lock as svc_register_device (taken first, before the row lock), so a sign-out
-- and a re-registration of the same account never interleave. Deletes the per-device QR secret,
-- so a revoked phone's ID QR is answered qr_invalid by scan (0021 §5) and redeem-swipe /
-- reveal-code answer device_revoked (requireActiveDevice). A repeat (or a device already
-- revoked by the device limit) is a replay carrying the original revoked_at.
-- Result (RD-C3, Appendix A4 StudentDeviceRevokeRes): {device_id, revoked_at, replayed}
-- (+ `_broadcasts` device:{id} revoked {reason:'signed_out'} on the first call only).
create or replace function public.svc_revoke_student_device(p_user uuid, p_device uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare d public.student_devices;
begin
  if p_user is null or p_device is null then perform private.fail('validation_failed'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':devices', 42));
  select * into d from public.student_devices where id = p_device for update;
  if not found or d.user_id <> p_user then perform private.fail('not_found'); end if;

  if d.revoked_at is not null then
    delete from private.device_secrets where device_id = p_device;   -- defensive: always gone
    return pg_catalog.jsonb_build_object('device_id', d.id, 'revoked_at', d.revoked_at, 'replayed', true);
  end if;

  update public.student_devices set revoked_at = pg_catalog.now() where id = p_device
  returning revoked_at into d.revoked_at;
  delete from private.device_secrets where device_id = p_device;
  -- Ids only (no installation id, label or platform).
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, reason)
  values (p_user, 'student', 'student_device.revoke', 'public.student_devices', p_device::text, 'signed_out');

  return pg_catalog.jsonb_build_object('device_id', d.id, 'revoked_at', d.revoked_at, 'replayed', false,
    '_broadcasts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'device:' || d.id, 'event', 'revoked', 'private', true,
      'payload', pg_catalog.jsonb_build_object('reason', 'signed_out'))));
end $$;

-- get_device_today (G2): the staff "Today" screen. A staff device sees its own redemptions,
-- stamp actions and rewards of the branch's local day; an owner/manager phone (p_branch, a
-- branch they manage) sees the scans IT made there. Student FIRST NAME only (D04), null once
-- the account is deleted. undo_until follows undo_action's rules (null when the window is 0,
-- the item is reversed, or it is a reward). Newest first, at most 200 items.
create or replace function public.get_device_today(p_branch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_dev    public.staff_devices;
  v_branch uuid;
  v_tz     text;
  v_window int;
  v_from   timestamptz;
  v_items  jsonb;
  v_totals jsonb;
begin
  if v_uid is null then perform private.fail('not_allowed'); end if;
  select * into v_dev from public.staff_devices sd where sd.auth_user_id = v_uid;
  if found then
    if v_dev.revoked_at is not null then perform private.fail('device_not_linked'); end if;
    if p_branch is not null and p_branch <> v_dev.branch_id then perform private.fail('device_not_linked'); end if;
    v_branch := v_dev.branch_id;
  else
    if p_branch is null then perform private.fail('branch_required'); end if;
    if not private.actor_can_manage_branch(v_uid, p_branch, 'any') then perform private.fail('not_allowed'); end if;
    v_branch := p_branch;
  end if;

  select br.timezone, b.undo_window_minutes into v_tz, v_window
  from public.branches br join public.businesses b on b.id = br.business_id
  where br.id = v_branch and br.deleted_at is null;
  if v_tz is null then perform private.fail('not_at_branch'); end if;
  v_from := pg_catalog.date_trunc('day', pg_catalog.now() at time zone v_tz) at time zone v_tz;

  with items as (
    select r.id, r.created_at as at, 'redemption'::text as kind, o.title, r.method::text as method,
           null::int as stamps, p.first_name, (r.reversed_at is not null) as reversed
    from public.redemptions r
    join public.offers o on o.id = r.offer_id
    left join public.profiles p on p.id = r.user_id
    where r.branch_id = v_branch and r.created_at >= v_from
      and (case when v_dev.id is not null then r.device_id = v_dev.id
                else r.device_id is null and r.scanned_by = v_uid end)
    union all
    select s.action_id, pg_catalog.min(s.created_at), 'stamps', t.title, null, pg_catalog.count(*)::int, p.first_name,
           pg_catalog.bool_and(s.reversed_at is not null)
    from public.stamps s
    join public.punch_cards c on c.id = s.card_id
    join public.punch_card_templates t on t.id = c.template_id
    left join public.profiles p on p.id = c.user_id
    where s.kind = 'scan' and s.branch_id = v_branch and s.created_at >= v_from
      and (case when v_dev.id is not null then s.device_id = v_dev.id
                else s.device_id is null and s.added_by = v_uid end)
    group by s.action_id, t.title, p.first_name
    union all
    select c.id, c.completed_at, 'reward', t.title, null, null, p.first_name, false
    from public.punch_cards c
    join public.punch_card_templates t on t.id = c.template_id
    left join public.profiles p on p.id = c.user_id
    where v_dev.id is not null and c.reward_redeemed_device_id = v_dev.id
      and c.reward_redeemed_branch_id = v_branch and c.completed_at >= v_from
  ), latest as (
    select * from items order by at desc limit 200
  )
  select
    (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
              'id', l.id, 'kind', l.kind, 'at', l.at, 'title', l.title, 'method', l.method,
              'stamps', l.stamps, 'first_name', l.first_name, 'reversed', l.reversed,
              'undo_until', case when v_window > 0 and not l.reversed
                                      and (l.kind = 'stamps' or (l.kind = 'redemption'
                                           and l.method in ('swipe', 'offer_scan', 'id_scan')))
                                 then l.at + pg_catalog.make_interval(mins => v_window) end)
              order by l.at desc), '[]'::jsonb)
     from latest l),
    (select pg_catalog.jsonb_build_object(
              'redemptions', pg_catalog.count(*) filter (where i.kind = 'redemption' and not i.reversed),
              'stamps', coalesce(pg_catalog.sum(i.stamps) filter (where i.kind = 'stamps' and not i.reversed), 0),
              'rewards', pg_catalog.count(*) filter (where i.kind = 'reward'))
     from items i)
    into v_items, v_totals;

  return pg_catalog.jsonb_build_object('branch_id', v_branch, 'local_date', (pg_catalog.now() at time zone v_tz)::date,
                            'server_time', pg_catalog.now(), 'items', v_items, 'totals', v_totals);
end $$;

-- ============================================================
-- §3 Staff training mode (BA-18, IN; F11; Part 2 §7.2 "Training mode"). Table in 10_redemption.
-- Reads public tables, writes only private.training_sessions: never counted, by construction.
-- ============================================================

-- The practice student shown on the badge (D04 shape: first name, tier, university; no photo).
create or replace function private.training_badge()
returns jsonb language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_object('first_name', 'Sam', 'tier', 'verified_student', 'university', 'STUCO training')
$$;

-- Same scanner rules as svc_assert_scanner (0021 §5), except that a PENDING branch is allowed:
-- staff practise before the business goes live.
create or replace function private.training_scanner(p_scanner uuid, p_branch uuid)
returns table (staff_device_id uuid, business_id uuid)
language plpgsql stable security definer set search_path = '' as $$
declare v_dev public.staff_devices; v_biz uuid;
begin
  if p_scanner is null or p_branch is null then perform private.fail('not_allowed'); end if;
  select * into v_dev from public.staff_devices sd where sd.auth_user_id = p_scanner and sd.revoked_at is null;
  if found then
    if v_dev.branch_id <> p_branch then perform private.fail('device_not_linked'); end if;
  elsif not private.actor_can_manage_branch(p_scanner, p_branch, 'any') then
    perform private.fail('not_allowed');
  end if;
  select b.business_id into v_biz from public.branches b
  where b.id = p_branch and b.status in ('pending', 'active') and b.deleted_at is null;
  if v_biz is null then perform private.fail('not_at_branch'); end if;
  return query select v_dev.id, v_biz;
end $$;

-- Practice cards for one template: full cards (reward_ready) plus the active card, from the
-- session's practice stamp total. Card ids are derived from the session, so they never match a
-- real card.
create or replace function private.training_cards(p_session uuid, p_template uuid, p_required int, p_total int)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(c.card order by c.n), '[]'::jsonb)
  from (
    select g.n, pg_catalog.jsonb_build_object(
             'card_id', extensions.uuid_generate_v5(p_session, p_template::text || ':' || g.n),
             'status', 'reward_ready', 'stamps', p_required, 'required', p_required) as card
    from pg_catalog.generate_series(1, greatest(p_total, 0) / p_required) as g(n)
    union all
    select 2147483647, pg_catalog.jsonb_build_object(
             'card_id', extensions.uuid_generate_v5(p_session, p_template::text || ':active'),
             'status', 'active', 'stamps', greatest(p_total, 0) % p_required, 'required', p_required)
    where greatest(p_total, 0) % p_required > 0 or greatest(p_total, 0) = 0
  ) c
$$;

-- What the training screen lists: the branch's real staff-scan offers (so staff practise the
-- real choice), or one practice offer when there are none yet (pre-launch); live punch cards
-- with practice state. Nothing is blocked in training.
create or replace function private.training_options(p_session uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s private.training_sessions; v_offers jsonb; v_cards jsonb;
begin
  select * into s from private.training_sessions where id = p_session;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('offer_id', o.id, 'title', o.title, 'blocked_reason', null)
                            order by o.title), '[]'::jsonb)
    into v_offers
  from public.offers o join public.offer_branches ob on ob.offer_id = o.id and ob.branch_id = s.branch_id
  where o.deleted_at is null and o.redemption_mode in ('swipe', 'staff_scan', 'both')
    and o.status in ('pending_review', 'scheduled', 'live', 'sold_out');
  if v_offers = '[]'::jsonb then
    v_offers := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'offer_id', extensions.uuid_generate_v5(p_session, 'practice-offer'),
      'title', 'Practice offer: 10% off', 'blocked_reason', null));
  end if;
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'template_id', t.id, 'title', t.title, 'reward', t.reward_text, 'required', t.stamps_required,
           'eligible', true,
           'cards', private.training_cards(s.id, t.id, t.stamps_required,
                                           coalesce((s.stamps ->> t.id::text)::int, 0))) order by t.title), '[]'::jsonb)
    into v_cards
  from public.punch_card_templates t
  where t.status = 'live' and t.deleted_at is null and t.business_id = s.business_id
    and s.branch_id = any (private.template_branch_ids(t.id))
    and private.loyalty_active(s.business_id);          -- 0022: as scan_options (no cards while Loyalty is off)
  return pg_catalog.jsonb_build_object('offers', v_offers, 'cards', v_cards, 'grace_rewards', '[]'::jsonb);
end $$;

-- scan (Edge) with the test QR. Opportunistically purges expired training sessions (an hour
-- after expiry), so the table needs no job.
create or replace function public.svc_open_training_session(p_scanner uuid, p_branch uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_dev uuid; v_biz uuid; v_id uuid; v_exp timestamptz;
begin
  select ts.staff_device_id, ts.business_id into v_dev, v_biz from private.training_scanner(p_scanner, p_branch) ts;
  delete from private.training_sessions where expires_at < pg_catalog.now() - interval '1 hour';
  insert into private.training_sessions (scanner_auth_id, staff_device_id, business_id, branch_id, expires_at)
  values (p_scanner, v_dev, v_biz, p_branch,
          pg_catalog.now() + pg_catalog.make_interval(mins => private.setting_num('scan.session_minutes', 2)::int))
  returning id, expires_at into v_id, v_exp;
  return pg_catalog.jsonb_build_object('session_id', v_id, 'expires_at', v_exp, 'training', true,
                            'student', private.training_badge(), 'options', private.training_options(v_id));
end $$;

-- scan idempotent replay of a training scan (same checks as svc_scan_session_replay).
create or replace function public.svc_training_session_replay(p_session uuid, p_scanner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s private.training_sessions;
begin
  if p_session is null or p_scanner is null then perform private.fail('validation_failed'); end if;
  select * into s from private.training_sessions where id = p_session;
  if not found then perform private.fail('session_expired'); end if;
  if s.scanner_auth_id <> p_scanner then perform private.fail('not_allowed'); end if;
  if s.expires_at < pg_catalog.now() then perform private.fail('session_expired'); end if;
  if s.staff_device_id is not null and not exists (
       select 1 from public.staff_devices sd where sd.id = s.staff_device_id and sd.revoked_at is null) then
    perform private.fail('device_not_linked');
  end if;
  return pg_catalog.jsonb_build_object('session_id', s.id, 'expires_at', s.expires_at, 'training', true, 'replayed', true,
                            'student', private.training_badge(), 'options', private.training_options(s.id));
end $$;

-- scan-action with { training: true }. Same session rules as private.use_scan_session (0013),
-- same result shapes as svc_scan_redeem / svc_scan_stamp / svc_scan_reward, plus training: true.
-- Reads public tables only; writes only private.training_sessions.
create or replace function public.svc_training_action(p_session uuid, p_scanner uuid, p_action jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  s        private.training_sessions;
  v_type   text := p_action ->> 'type';
  v_id     uuid;
  v_count  int;
  v_total  int;
  v_title  text;
  v_biz    text;
  v_branch text;
  t        public.punch_card_templates;
  cs       record;
  v_cards  jsonb;
  v_key    text;
  v_rnd    bytea;
begin
  select * into s from private.training_sessions where id = p_session for update;
  if not found or s.expires_at < pg_catalog.now() then perform private.fail('session_expired'); end if;
  if s.scanner_auth_id <> p_scanner then perform private.fail('not_allowed'); end if;
  if s.actions_used >= private.setting_num('scan.max_actions', 10) then perform private.fail('session_exhausted'); end if;
  if s.staff_device_id is not null and not exists (
       select 1 from public.staff_devices sd where sd.id = s.staff_device_id and sd.revoked_at is null) then
    perform private.fail('device_not_linked');
  end if;
  update private.training_sessions set actions_used = actions_used + 1 where id = p_session;

  begin
    v_id := (case v_type when 'redeem' then p_action ->> 'offer_id'
                         when 'stamp' then p_action ->> 'template_id'
                         when 'redeem_reward' then p_action ->> 'card_id' end)::uuid;
    v_count := case when v_type = 'stamp' then (p_action ->> 'count')::int end;
  exception when others then
    perform private.fail('validation_failed');
  end;
  if v_id is null then perform private.fail('validation_failed'); end if;

  select b.display_name, br.name into v_biz, v_branch
  from public.branches br join public.businesses b on b.id = br.business_id where br.id = s.branch_id;

  if v_type = 'redeem' then
    select o.title into v_title
    from public.offers o join public.offer_branches ob on ob.offer_id = o.id and ob.branch_id = s.branch_id
    where o.id = v_id and o.deleted_at is null and o.redemption_mode in ('swipe', 'staff_scan', 'both')
      and o.status in ('pending_review', 'scheduled', 'live', 'sold_out');   -- 0022: as training_options lists
    if v_title is null and v_id = extensions.uuid_generate_v5(p_session, 'practice-offer') then
      v_title := 'Practice offer: 10% off';
    end if;
    if v_title is null then perform private.fail('not_found'); end if;
    v_rnd := extensions.gen_random_bytes(2);
    return pg_catalog.jsonb_build_object('type', 'redeem', 'training', true, 'undo_until', null,
      'redemption', pg_catalog.jsonb_build_object(
        'redemption_id', pg_catalog.gen_random_uuid(),
        'one_time_code', pg_catalog.lpad(((pg_catalog.get_byte(v_rnd, 0) * 256 + pg_catalog.get_byte(v_rnd, 1)) % 10000)::text, 4, '0'),
        'server_time', pg_catalog.now(), 'redeemed_at', pg_catalog.now(), 'method', 'id_scan', 'geo_result', 'confirmed',
        'offer_id', v_id, 'offer_title', v_title, 'business_name', v_biz, 'branch_name', v_branch,
        'first_name', private.training_badge() ->> 'first_name', 'tier', 'verified_student',
        'left_shared', null, 'left_branch', null, 'replayed', false));

  elsif v_type = 'stamp' then
    select * into t from public.punch_card_templates
    where id = v_id and business_id = s.business_id and status = 'live' and deleted_at is null
      and s.branch_id = any (private.template_branch_ids(id));
    if not found then perform private.fail('not_found'); end if;
    if not private.loyalty_active(s.business_id) then perform private.fail('loyalty_off'); end if;
    select * into cs from private.card_settings(v_id);
    if v_count is null or v_count < 1 or v_count > cs.max_per_scan then
      perform private.fail('too_many_stamps', pg_catalog.jsonb_build_object('max', cs.max_per_scan));
    end if;
    v_total := coalesce((s.stamps ->> v_id::text)::int, 0) + v_count;
    update private.training_sessions set stamps = stamps || pg_catalog.jsonb_build_object(v_id::text, v_total) where id = p_session;
    v_cards := private.training_cards(p_session, v_id, t.stamps_required, v_total);
    return pg_catalog.jsonb_build_object('type', 'stamp', 'training', true, 'action_id', pg_catalog.gen_random_uuid(),
      'cards', v_cards, 'reward_ready', v_total >= t.stamps_required, 'undo_until', null);

  elsif v_type = 'redeem_reward' then
    for v_key in select pg_catalog.jsonb_object_keys(s.stamps) loop
      select * into t from public.punch_card_templates where id = v_key::uuid;
      v_total := (s.stamps ->> v_key)::int;
      if exists (select 1 from pg_catalog.jsonb_array_elements(private.training_cards(p_session, t.id, t.stamps_required, v_total)) c
                 where (c ->> 'card_id')::uuid = v_id and c ->> 'status' = 'reward_ready') then
        v_total := v_total - t.stamps_required;
        update private.training_sessions set stamps = stamps || pg_catalog.jsonb_build_object(v_key, v_total) where id = p_session;
        v_cards := private.training_cards(p_session, t.id, t.stamps_required, v_total);
        return pg_catalog.jsonb_build_object('type', 'redeem_reward', 'training', true, 'card_id', v_id,
          'new_card', (select pg_catalog.jsonb_build_object('card_id', c ->> 'card_id', 'stamps', (c ->> 'stamps')::int)
                       from pg_catalog.jsonb_array_elements(v_cards) c where c ->> 'status' = 'active' limit 1));
      end if;
    end loop;
    perform private.fail('no_reward');
  end if;
  perform private.fail('validation_failed');
end $$;

-- ============================================================
-- §1.2(13) Quick Create with redemption_mode
-- ============================================================

-- REPLACES private.quick_create_payload (latest: 0021_api_support.sql:1297). Changes:
-- + 'redemption_mode' in preview_card.
create or replace function private.quick_create_payload(p_offer uuid, p_replayed boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'offer_id', o.id, 'status', o.status, 'title', o.title, 'terms', o.terms, 'replayed', p_replayed,
    'preview_card', pg_catalog.jsonb_build_object(
      'id', o.id, 'business_id', b.id, 'business_name', b.display_name, 'business_slug', b.slug,
      'logo_url', b.logo_url, 'branch_id', null, 'title', o.title, 'image_url', o.image_url,
      'audience', o.audience, 'check_method', o.check_method, 'redemption_mode', o.redemption_mode,
      'frequency', o.frequency,
      'starts_at', o.starts_at, 'ends_at', o.ends_at,
      'left', case when o.quantity_mode = 'shared' then o.total_quantity end,
      'sold_out', false, 'locked', false, 'distance_m', null))
  from public.offers o join public.businesses b on b.id = o.business_id
  where o.id = p_offer
$$;

-- REPLACES public.quick_create_offer (latest: 0021_api_support.sql:1312). Changes (marked 0022):
-- + p_options.redemption_mode (validated; check_method derived; code uses p_options.check_method
-- or till_code); else the pre-0022 check_method / allow_swipe options (trigger derives the mode);
-- else businesses.default_redemption_mode + default_check_method. The INSERT writes
-- redemption_mode. The "Quick Create supports swipe / offer_scan / till_code only" rule is kept.
create or replace function public.quick_create_offer(
  p_business_id  uuid,
  p_template_key text,
  p_fields       jsonb,
  p_audience     public.audience,
  p_image_url    text,
  p_branch_ids   uuid[] default null,
  p_options      jsonb default '{}'::jsonb,
  p_submit       boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  v_opt      jsonb := coalesce(p_options, '{}'::jsonb);
  v_ref      text := v_opt ->> 'client_ref';
  b          public.businesses;
  t          public.quick_create_templates;
  f          jsonb;
  v_key      text;
  v_type     text;
  v_raw      jsonb;
  v_num      numeric;
  v_txt      text;
  v_title    text;
  v_terms    text;
  v_tpl_qty  int;
  v_method   text;
  v_freq     text;
  v_mode     text;
  v_qty      int;
  v_cool     int;
  v_daily    int;
  v_start    timestamptz;
  v_end      timestamptz;
  v_slots    jsonb := coalesce(v_opt -> 'valid_slots', '[]'::jsonb);
  v_allowed  uuid[];
  v_branches uuid[];
  v_br       uuid;
  v_id       uuid;
  v_existing public.offers;
  v_bq       jsonb;
  v_age18    boolean;
  v_swipe    boolean;
  v_reveal   boolean;
  v_rmode    text;          -- 0022: offers.redemption_mode (null = derived by the trigger)
begin
  if v_uid is null then perform private.fail('not_allowed'); end if;
  -- §9.11 Idempotency: client_ref is the Idempotency-Key (16–128 characters, Part 1 §1.3).
  if v_ref is null or pg_catalog.char_length(v_ref) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;

  -- Membership and content permission from tables (supabase/CLAUDE.md §2). Checked BEFORE the
  -- replay (security review), so a removed member, or one whose content switch was turned off,
  -- cannot read a draft back by replaying its client_ref.
  if not private.can_create_content(p_business_id) then perform private.fail('not_allowed'); end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_business_id::text || ':qc:' || v_ref, 42));
  select * into v_existing from public.offers where business_id = p_business_id and client_ref = v_ref;
  if found then
    if v_existing.created_by is distinct from v_uid then perform private.fail('idempotency_conflict'); end if;
    return private.quick_create_payload(v_existing.id, true);
  end if;

  select * into b from public.businesses where id = p_business_id;
  if b.deleted_at is not null or b.status in ('rejected', 'suspended') then perform private.fail('business_inactive'); end if;

  -- §9.11 Rate limit: 30 per hour per user (only new offers count; replays return above).
  if not public.svc_hit_rate_limit('quick_create:user:' || v_uid, 30, 3600) then
    perform private.fail('rate_limited');
  end if;

  select * into t from public.quick_create_templates where key = p_template_key and active;
  if not found or t.key = 'punch_card' then      -- punch cards are templates, not offers (§8.5)
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('template_key', 'invalid')));
  end if;

  -- Validate p_fields against template.fields, then render the patterns (braces stripped).
  v_title := t.title_pattern;
  v_terms := t.terms_pattern;
  for f in select * from pg_catalog.jsonb_array_elements(t.fields) loop
    v_key := f ->> 'key';
    v_type := f ->> 'type';
    v_raw := coalesce(p_fields, '{}'::jsonb) -> v_key;
    if v_raw is null or pg_catalog.jsonb_typeof(v_raw) = 'null' then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object(v_key, 'required')));
    end if;
    if v_type in ('int', 'money') then
      if pg_catalog.jsonb_typeof(v_raw) = 'number' or (v_raw #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' then
        v_num := (v_raw #>> '{}')::numeric;
      else
        perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object(v_key, 'not_a_number')));
      end if;
      if (v_type = 'int' and v_num <> pg_catalog.trunc(v_num)) or (v_type = 'money' and v_num * 100 <> pg_catalog.trunc(v_num * 100))
         or (f ? 'min' and v_num < (f ->> 'min')::numeric) or (f ? 'max' and v_num > (f ->> 'max')::numeric) then
        perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object(v_key, 'out_of_range')));
      end if;
      v_txt := case when v_num = pg_catalog.trunc(v_num) then pg_catalog.trunc(v_num)::bigint::text else pg_catalog.to_char(v_num, 'FM999990.00') end;
      if v_key = 'quantity' and v_type = 'int' then v_tpl_qty := v_num::int; end if;
    else
      v_txt := pg_catalog.translate(pg_catalog.btrim(v_raw #>> '{}'), '{}', '');
      if pg_catalog.char_length(v_txt) < 1 or pg_catalog.char_length(v_txt) > coalesce((f ->> 'max')::int, 60) then
        perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object(v_key, 'out_of_range')));
      end if;
    end if;
    v_title := pg_catalog.replace(v_title, '{' || v_key || '}', v_txt);
    v_terms := pg_catalog.replace(v_terms, '{' || v_key || '}', v_txt);
  end loop;
  if position('{' in v_title) > 0 or position('{' in v_terms) > 0
     or pg_catalog.char_length(v_title) not between 5 and 60 or pg_catalog.char_length(v_terms) > 1000 then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('title', 'out_of_range')));
  end if;

  -- Settings: template defaults, then business defaults, then p_options (§9.11 order).
  -- 0022 (D11, OQ-GAP-82): redemption_mode first; the pre-0022 options (check_method /
  -- allow_swipe) still work and tg_sync_redemption_mode derives the mode from them.
  if v_opt ? 'redemption_mode' then
    v_rmode := v_opt ->> 'redemption_mode';
    if v_rmode is null or v_rmode not in ('swipe', 'staff_scan', 'both', 'code') then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('redemption_mode', 'invalid')));
    end if;
    v_method := case v_rmode when 'staff_scan' then 'offer_scan'
                             when 'code' then coalesce(v_opt ->> 'check_method', 'till_code')
                             else 'swipe' end;
  elsif v_opt ? 'check_method' or v_opt ? 'allow_swipe' then
    v_method := coalesce(v_opt ->> 'check_method', b.default_check_method::text);
  else
    v_rmode := b.default_redemption_mode::text;
    v_method := b.default_check_method::text;     -- in step with the mode (businesses CHECK)
  end if;
  if v_method not in ('swipe', 'offer_scan', 'till_code') then       -- online offers use the full form
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('check_method', 'not_supported')));
  end if;
  if v_method = 'till_code' and pg_catalog.char_length(coalesce(v_opt ->> 'till_code', '')) not between 3 and 30 then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('till_code', 'required')));
  end if;
  v_freq := coalesce(v_opt ->> 'frequency', t.defaults ->> 'frequency', 'daily');
  if v_freq not in ('first_visit', 'daily', 'weekly', 'unlimited') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('frequency', 'invalid')));
  end if;
  v_mode := coalesce(v_opt ->> 'quantity_mode', t.defaults ->> 'quantity_mode', 'shared');
  if v_mode not in ('shared', 'per_branch') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('quantity_mode', 'invalid')));
  end if;
  begin
    v_qty   := coalesce((v_opt ->> 'total_quantity')::int, v_tpl_qty);
    v_cool  := coalesce((v_opt ->> 'cooldown_minutes')::int, 5);
    v_daily := (v_opt ->> 'daily_limit')::int;
    v_start := coalesce((v_opt ->> 'starts_at')::timestamptz, pg_catalog.now());
    v_end   := (v_opt ->> 'ends_at')::timestamptz;
    -- 0021 review: the three booleans are parsed here too, so a non-boolean value is
    -- validation_failed, never a raw 22P02 from the INSERT below.
    v_age18  := coalesce((v_opt ->> 'age_18_plus')::boolean, false);
    v_swipe  := case when v_rmode is not null then v_rmode in ('swipe', 'both')
                     else coalesce((v_opt ->> 'allow_swipe')::boolean, true) end;
    v_reveal := coalesce((v_opt ->> 'reveal_only_at_branch')::boolean, false);
  exception when others then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('options', 'invalid')));
  end;
  if (v_qty is not null and v_qty < 1) or v_cool < 5 or (v_daily is not null and v_daily < 1) then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('options', 'out_of_range')));
  end if;
  -- Review fix: total_quantity is a shared-pool cap only (CHECK offers_total_quantity_shared_only).
  -- A per_branch offer takes its stock from branch quantities; the template's quantity is ignored.
  if v_mode = 'per_branch' then
    if v_opt ? 'total_quantity' and pg_catalog.jsonb_typeof(v_opt -> 'total_quantity') <> 'null' then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('total_quantity', 'shared_only')));
    end if;
    v_qty := null;
  end if;
  -- OQ-GAP-38: a dedicated code for the CHECK offers.ends_after_start.
  if v_end is not null and v_end <= v_start then perform private.fail('ends_before_start'); end if;
  -- Part 2 §9.11 valid_slots: days from mon..sun (what private.offer_valid_at, 0013, compares
  -- against) and real times 00:00–23:59, so a stored slot can never make every redemption
  -- attempt fail on a time cast (22008) or leave the offer silently never valid.
  if pg_catalog.jsonb_typeof(v_slots) <> 'array' or exists (
       select 1 from pg_catalog.jsonb_array_elements(v_slots) s
       where pg_catalog.jsonb_typeof(s) <> 'object' or pg_catalog.jsonb_typeof(s -> 'days') <> 'array'
          or pg_catalog.jsonb_array_length(s -> 'days') = 0
          or exists (select 1 from pg_catalog.jsonb_array_elements(s -> 'days') d
                     where pg_catalog.jsonb_typeof(d) <> 'string'
                        or (d #>> '{}') not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'))
          or pg_catalog.jsonb_typeof(s -> 'from') <> 'string' or pg_catalog.jsonb_typeof(s -> 'to') <> 'string'
          or (s ->> 'from') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          or (s ->> 'to') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('valid_slots', 'invalid')));
  end if;

  -- Branch scope: every branch must be in the caller's content scope; null = the default.
  v_allowed := private.managed_branch_ids(p_business_id, 'content');
  if p_branch_ids is null then
    select coalesce(pg_catalog.array_agg(br.id), '{}') into v_branches from public.branches br
    where br.id = any (v_allowed) and br.deleted_at is null and br.status in ('pending', 'active');
  else
    select coalesce(pg_catalog.array_agg(distinct x), '{}') into v_branches from pg_catalog.unnest(p_branch_ids) x;
    if not (v_branches <@ v_allowed) then perform private.fail('not_allowed'); end if;
  end if;
  if pg_catalog.cardinality(v_branches) = 0 then perform private.fail('branch_required'); end if;

  -- branch_quantities: an object of branch id → positive whole number, only for branches in scope.
  -- Checked before anything is written, so a bad value is validation_failed, never a raw 22P02.
  v_bq := v_opt -> 'branch_quantities';
  if v_bq is not null and pg_catalog.jsonb_typeof(v_bq) <> 'null' then
    if pg_catalog.jsonb_typeof(v_bq) <> 'object' or exists (
         select 1 from pg_catalog.jsonb_each(v_bq) e
         where not (pg_catalog.lower(e.key) = any (v_branches::text[]))
            or pg_catalog.jsonb_typeof(e.value) not in ('number', 'string', 'null')
            or coalesce(e.value #>> '{}', '1') !~ '^[1-9][0-9]{0,5}$') then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('branch_quantities', 'invalid')));
    end if;
  else
    v_bq := '{}'::jsonb;
  end if;

  insert into public.offers (business_id, title, description, image_url, terms, category_id, template_key,
                             audience, age_18_plus, check_method, allow_swipe, till_code, reveal_only_at_branch,
                             quantity_mode, total_quantity, frequency, cooldown_minutes, daily_limit,
                             starts_at, ends_at, valid_slots, status, created_by, last_edited_by, client_ref,
                             redemption_mode)
  values (p_business_id, v_title, pg_catalog.left(v_title || '. ' || v_terms, 500), p_image_url, v_terms, b.category_id, t.key,
          coalesce(p_audience, (t.defaults ->> 'audience')::public.audience, 'students_only'),
          v_age18, v_method::public.check_method, v_swipe,
          case when v_method = 'till_code' then v_opt ->> 'till_code' end,
          v_reveal,
          v_mode::public.quantity_mode, v_qty, v_freq::public.use_frequency, v_cool, v_daily,
          v_start, v_end, v_slots, 'draft', v_uid, v_uid, v_ref,
          coalesce(v_rmode, 'both')::public.redemption_mode)
  returning id into v_id;

  foreach v_br in array v_branches loop
    insert into public.offer_branches (offer_id, branch_id, quantity)
    values (v_id, v_br, (select pg_catalog.max((e.value #>> '{}')::int) from pg_catalog.jsonb_each(v_bq) e where pg_catalog.lower(e.key) = v_br::text));
  end loop;

  if p_submit then perform public.submit_offer(v_id); end if;      -- §9.11: "If p_submit, call submit_offer"
  return private.quick_create_payload(v_id, false);
end $$;

-- ============================================================
-- §9.2 Realtime Authorization (RD-C4, gap G2): every policy on realtime.messages is owned here.
-- Before 0022 realtime.messages had RLS on and no policy, so no client could join ANY private
-- channel. SELECT only, to authenticated: clients receive, never send (the Edge Function sends
-- with the service key; RLS blocks the INSERT/UPDATE privileges authenticated holds, as there is
-- no INSERT/UPDATE/DELETE policy).
-- ============================================================
-- stock:offer:{id} (review fix, rule 1): private, so receive-only. On a public channel Realtime
-- runs no RLS at all and any holder of the publishable key could broadcast fake `stock` or
-- `status` events to everyone on a deal page. Guests and signed-in users may read it; nobody
-- may send (no INSERT policy), only the Edge layer with the service key.
drop policy if exists realtime_stock_read on realtime.messages;
create policy realtime_stock_read on realtime.messages for select to anon, authenticated
  using (realtime.messages.extension = 'broadcast'
         and (select realtime.topic()) like 'stock:offer:%');


-- wallet:user:{uid}: the student's own wallet (method B confirmation, stamps, rewards, reversals).
drop policy if exists realtime_wallet_own_read on realtime.messages;
create policy realtime_wallet_own_read on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast'
         and (select realtime.topic()) = 'wallet:user:' || (select auth.uid())::text);

-- device:{id}: the caller's own student device or own staff device, including a revoked one (it
-- must still hear `revoked`).
drop policy if exists realtime_device_own_read on realtime.messages;
create policy realtime_device_own_read on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast'
         and (select realtime.topic()) like 'device:%'
         and (exists (select 1 from public.student_devices d
                      where d.user_id = (select auth.uid())
                        and 'device:' || d.id::text = (select realtime.topic()))
              or exists (select 1 from public.staff_devices sd
                         where sd.auth_user_id = (select auth.uid())
                           and 'device:' || sd.id::text = (select realtime.topic()))));

-- biz:{business_id}: active accepted team members of that business (owner, manager). Staff
-- devices have no team_members row and get their events on device:{id}.
drop policy if exists realtime_biz_member_read on realtime.messages;
create policy realtime_biz_member_read on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast'
         and (select realtime.topic()) like 'biz:%'
         and exists (select 1 from public.team_members tm
                     where tm.user_id = (select auth.uid()) and tm.removed_at is null and tm.accepted_at is not null
                       and 'biz:' || tm.business_id::text = (select realtime.topic())));

-- admin:queue: any active admin; private.is_admin also requires aal2.
drop policy if exists realtime_admin_queue_read on realtime.messages;
create policy realtime_admin_queue_read on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast'
         and (select realtime.topic()) = 'admin:queue'
         and private.is_admin('{super_admin,moderator,support,finance,sales}'::public.admin_role[]));

-- ============================================================
-- 31_shared_packages: functions phase (cluster 1, shared-packages)
-- Error code renames (founder decisions 2026-12-08 §3.1, D74; OQ-GAP-28, OQ-GAP-33; INF-49).
-- email_in_use is retired (RETIRED_SQL_ERROR_CODES, retiredIn "0022") and split into
-- university_email_in_use (here) and login_email_in_use (svc_profile_bootstrap, student-cases-consent).
-- private.insert_branch raises branch_location_required; discovery keeps its silent
-- 'location_required' reason (0014, a result field, not an error).
-- Each body is the latest definition with only the code literal changed, plus pg_catalog
-- qualification of built-in function calls (trim(x) became pg_catalog.btrim(x), identical for spaces).
-- CREATE OR REPLACE keeps each ACL; 91_shared_packages.sql restates the grants.
-- ============================================================

-- REPLACES public.svc_confirm_uni_code (latest: 0013_rpc_core.sql:904). Changes: raises
-- university_email_in_use instead of email_in_use (D74, OQ-GAP-28); built-ins pg_catalog-qualified.
-- University email code confirmation (API Part 1 §4.5). Wrong codes RETURN (not raise) so the
-- attempt counter is committed.
create or replace function public.svc_confirm_uni_code(p_user uuid, p_verification uuid, p_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v       public.verifications;
  c       private.verification_codes;
  v_max   int := private.setting_num('verify.max_attempts', 5)::int;
  v_exp   timestamptz;
begin
  select * into v from public.verifications
  where id = p_verification and user_id = p_user for update;
  if not found or v.status <> 'pending' or v.method <> 'uni_email' then perform private.fail('not_found'); end if;

  select * into c from private.verification_codes where verification_id = v.id for update;
  if not found or c.expires_at < pg_catalog.now() then perform private.fail('code_expired'); end if;
  if c.attempts >= v_max then perform private.fail('too_many_attempts'); end if;

  -- Hash comparison: timing differences on a peppered hash reveal nothing useful.
  if c.code_hash <> pg_catalog.encode(extensions.digest(p_code || private.vault_secret('verification_pepper'), 'sha256'), 'hex') then
    update private.verification_codes set attempts = attempts + 1 where verification_id = v.id;
    return pg_catalog.jsonb_build_object('ok', false, 'attempts_left', greatest(v_max - c.attempts - 1, 0));
  end if;

  -- One account per university email (STU-11); the partial unique index also enforces it.
  -- 0022 (D74, OQ-GAP-28): university_email_in_use replaces email_in_use.
  if exists (select 1 from public.verifications x
             where x.uni_email = v.uni_email and x.status = 'verified' and x.user_id <> p_user) then
    perform private.fail('university_email_in_use');
  end if;

  v_exp := pg_catalog.now() + pg_catalog.make_interval(months => private.setting_num('verify.validity_months', 12)::int);
  update public.verifications set status = 'expired' where user_id = p_user and status = 'verified' and id <> v.id;
  update public.verifications set status = 'verified', verified_at = pg_catalog.now(), expires_at = v_exp where id = v.id;
  delete from private.verification_codes where verification_id = v.id;

  perform pg_catalog.set_config('stuco.actor_type', 'system', true);
  update public.profiles
     set tier = 'verified_student', university_id = v.university_id,
         student_intent = true, show_student_offers = true
   where id = p_user;

  update public.referrals set verified_at = coalesce(verified_at, pg_catalog.now()) where user_id = p_user;
  perform private.accrue_partner_earning(p_user, 'verification');
  perform private.enqueue('verify.result', p_user, null,
    pg_catalog.jsonb_build_object('result', 'verified', 'expires_at', v_exp), 'verify.result:' || v.id);

  return pg_catalog.jsonb_build_object('ok', true, 'tier', 'verified_student', 'expires_at', v_exp);
end $$;

-- REPLACES public.svc_start_uni_verification (latest: 0021_api_support.sql:2818). Changes: raises
-- university_email_in_use instead of email_in_use (D74, OQ-GAP-28); built-ins pg_catalog-qualified.
-- University verification start (API Part 1 §4.5). The code is queued for notify inside SQL
-- (verify.code) and never returned; only its peppered hash is kept.
create or replace function public.svc_start_uni_verification(p_user uuid, p_email text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_email   text := pg_catalog.lower(pg_catalog.btrim(p_email));
  v_domain  text := pg_catalog.split_part(pg_catalog.lower(pg_catalog.btrim(p_email)), '@', 2);
  v_uni     uuid;
  v_student boolean;
  v_name    text;
  v_login   text;
  v_id      uuid;
  v_expires timestamptz := pg_catalog.now() + interval '10 minutes';
  v_b       bytea := extensions.gen_random_bytes(4);
  v_code    text;
begin
  if v_domain = '' or position('@' in v_email) = 0 then perform private.fail('invalid_email'); end if;
  select p.login_email::text into v_login from public.profiles p where p.id = p_user and p.status = 'active';
  if not found then perform private.fail('account_inactive'); end if;

  select ud.university_id, ud.is_student into v_uni, v_student
  from public.university_domains ud
  where v_domain = ud.domain::text or v_domain like '%.' || ud.domain::text
  order by pg_catalog.length(ud.domain::text) desc, ud.is_student
  limit 1;
  if v_uni is null then return pg_catalog.jsonb_build_object('result', 'unknown_domain', 'domain', v_domain); end if;
  if not v_student then perform private.fail('staff_domain'); end if;

  -- 0022 (D74, OQ-GAP-28): university_email_in_use replaces email_in_use.
  if exists (select 1 from public.verifications v
             where v.uni_email = v_email and v.status = 'verified' and v.user_id <> p_user) then
    perform private.fail('university_email_in_use');
  end if;

  -- One pending code per student; serialised so two parallel starts cannot both send.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':uni_verify', 42));
  if exists (select 1 from public.verifications v
             where v.user_id = p_user and v.method = 'uni_email' and v.status = 'pending'
               and v.created_at > pg_catalog.now() - interval '60 seconds') then
    perform private.fail('verification_pending');
  end if;

  update public.verifications set status = 'expired'
   where user_id = p_user and status = 'pending' and method = 'uni_email';

  insert into public.verifications (user_id, method, uni_email, university_id, status)
  values (p_user, 'uni_email', v_email, v_uni, 'pending')
  returning id into v_id;

  v_code := pg_catalog.lpad((((pg_catalog.get_byte(v_b, 0)::bigint << 24) | (pg_catalog.get_byte(v_b, 1)::bigint << 16)
                  | (pg_catalog.get_byte(v_b, 2)::bigint << 8) | pg_catalog.get_byte(v_b, 3)::bigint) % 1000000)::text, 6, '0');

  insert into private.verification_codes (verification_id, code_hash, expires_at)
  values (v_id, private.sha256_hex(v_code || private.vault_secret('verification_pepper')), v_expires);

  -- 0021: queued here; payload.email is the university address the code is sent to.
  perform private.enqueue('verify.code', p_user, null,
    pg_catalog.jsonb_build_object('email', v_email, 'code', v_code, 'verification_id', v_id, 'expires_minutes', 10),
    'verify.code:' || v_id);

  select u.name into v_name from public.universities u where u.id = v_uni;
  return pg_catalog.jsonb_build_object('result', 'code_sent', 'verification_id', v_id,
                            'university', pg_catalog.jsonb_build_object('id', v_uni, 'name', v_name),
                            'expires_at', v_expires,
                            'needs_personal_email', coalesce(pg_catalog.lower(v_login) = v_email, false));
end $$;

-- REPLACES private.insert_branch (latest: 0017_service_rpcs.sql:51). Changes: raises
-- branch_location_required instead of location_required (D74, OQ-GAP-33); built-ins
-- pg_catalog-qualified. Callers (svc_business_signup, svc_add_branch, svc_accept_invite claim path
-- and business-team's 0022 admin paths) pass the code through unchanged.
-- Insert a branch from JSON:
-- {name, slug, address_line1, address_line2, town, postcode, country_code,
--  lat, lng, timezone, opening_hours, phone, google_place_id, city_id}
create or replace function private.insert_branch(
  p_business uuid, p jsonb, p_status public.branch_status default 'pending')
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_place text := nullif(p ->> 'google_place_id', '');
  v_dup   uuid;
begin
  if v_place is not null then
    select b.business_id into v_dup from public.branches b
    where b.google_place_id = v_place and b.deleted_at is null limit 1;
    if v_dup is not null then
      perform private.fail('duplicate_place', pg_catalog.jsonb_build_object('business_id', v_dup));   -- BP-12 → "request access"
    end if;
  end if;
  -- 0022 (D74, OQ-GAP-33): branch_location_required replaces location_required here.
  if (p ->> 'lat') is null or (p ->> 'lng') is null then perform private.fail('branch_location_required'); end if;

  begin
    insert into public.branches (business_id, name, slug, address_line1, address_line2, town, postcode,
                                 country_code, city_id, location, timezone, opening_hours, phone,
                                 google_place_id, status, address_verified)
    values (p_business, p ->> 'name', pg_catalog.lower(p ->> 'slug'), p ->> 'address_line1',
            nullif(p ->> 'address_line2', ''), p ->> 'town', p ->> 'postcode',
            coalesce(nullif(p ->> 'country_code', ''), 'GB'), nullif(p ->> 'city_id', '')::uuid,
            extensions.st_setsrid(extensions.st_makepoint((p ->> 'lng')::float8, (p ->> 'lat')::float8), 4326)::extensions.geography,
            coalesce(nullif(p ->> 'timezone', ''), 'Europe/London'),
            coalesce(p -> 'opening_hours', '{}'::jsonb), nullif(p ->> 'phone', ''), v_place, p_status,
            v_place is not null)                       -- manual entries flagged for admin (BP-07)
    returning id into v_id;
  exception when unique_violation then
    perform private.fail('slug_taken');               -- only the insert is undone
  end;
  return v_id;
end $$;

-- ============================================================
-- 0022 · business_team · functions phase (32_business_team.sql)
-- Owner: business-team cluster (Stage G). Design: business-team.md §1–§6, integration §8 (BT-C1..C10)
-- and §9.4 (admin_mark_owner_verified, gap G4). No function here broadcasts from SQL (R5): every
-- announcement is sent by the calling Edge Function after the RPC returns.
-- Security-sensitive (second AI review): invites, WhatsApp mismatch, ownership flag, team removal,
-- admin svc_add_branch, branch status and device revocation, manual billing claims.
-- ============================================================

-- ------------------------------------------------------------
-- BT2b. Template pause owner (trigger function + trigger, BA-20)
-- An admin pause (admin_moderate sets stuco.actor_type = 'admin') is a STUCO pause the business
-- cannot resume; leaving 'paused' clears it.
-- ------------------------------------------------------------
create or replace function private.tg_template_paused_by()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from 'paused'::public.content_status then
    new.paused_by := null;
  elsif old.status is distinct from 'paused'::public.content_status
        or new.paused_by is distinct from old.paused_by then
    if coalesce(pg_catalog.current_setting('stuco.actor_type', true), '') = 'admin' then
      new.paused_by := 'stuco';
    elsif coalesce(pg_catalog.current_setting('stuco.actor_type', true), '') = 'system' and new.paused_by is null then
      new.paused_by := 'system';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists template_paused_by on public.punch_card_templates;
create trigger template_paused_by before update of status, paused_by on public.punch_card_templates
  for each row execute function private.tg_template_paused_by();


-- ============================================================
-- BT3. Helpers (private; no client EXECUTE, revoked in the grants block)
-- ============================================================

-- ASCII slug from a name: lower case, hyphenated, at most 56 characters (room for "-NN").
create or replace function private.slugify(p_name text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(pg_catalog.left(pg_catalog.btrim(pg_catalog.regexp_replace(
           pg_catalog.replace(private.f_unaccent(pg_catalog.lower(coalesce(p_name, ''))), '&', ' and '),
           '[^a-z0-9]+', '-', 'g'), '-'), 56), ''), 'business')
$$;

-- A free business slug: not reserved, not a city, not taken. -2 … -50, then a random suffix.
create or replace function private.unique_business_slug(p_name text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_base text := pg_catalog.rtrim(private.slugify(p_name), '-'); v text; i int;
begin
  for i in 1..50 loop
    v := case when i = 1 then v_base else v_base || '-' || i end;
    if not exists (select 1 from public.businesses b where b.slug = v::extensions.citext)
       and not exists (select 1 from public.reserved_slugs r where r.slug = v::extensions.citext)
       and not exists (select 1 from public.cities c where c.slug = v::extensions.citext) then
      return v;
    end if;
  end loop;
  return v_base || '-' || pg_catalog.substr(private.random_token(4), 1, 6);
end $$;

create or replace function private.unique_branch_slug(p_business uuid, p_name text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_base text := pg_catalog.rtrim(private.slugify(p_name), '-'); v text; i int;
begin
  for i in 1..50 loop
    v := case when i = 1 then v_base else v_base || '-' || i end;
    if not exists (select 1 from public.branches b where b.business_id = p_business and b.slug = v::extensions.citext) then
      return v;
    end if;
  end loop;
  return v_base || '-' || pg_catalog.substr(private.random_token(4), 1, 6);
end $$;

-- valid_slots shape (same rule as quick_create_offer, 0021 §8), for live edit and copies.
create or replace function private.valid_slots_ok(p_slots jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_typeof(p_slots) = 'array' and not exists (
    select 1 from pg_catalog.jsonb_array_elements(p_slots) s
    where pg_catalog.jsonb_typeof(s) <> 'object' or pg_catalog.jsonb_typeof(s -> 'days') <> 'array'
       or pg_catalog.jsonb_array_length(s -> 'days') = 0
       or exists (select 1 from pg_catalog.jsonb_array_elements(s -> 'days') d
                  where pg_catalog.jsonb_typeof(d) <> 'string'
                     or (d #>> '{}') not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'))
       or pg_catalog.jsonb_typeof(s -> 'from') <> 'string' or pg_catalog.jsonb_typeof(s -> 'to') <> 'string'
       or (s ->> 'from') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       or (s ->> 'to') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
$$;

-- Live stock of an offer, for the offer-live-edit stock broadcast (Part 2 §9.13).
create or replace function private.offer_stock(p_offer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'left', case when o.quantity_mode = 'shared' and o.total_quantity is not null
                 then greatest(o.total_quantity - o.redeemed_count, 0) end,
    'sold_out', o.status = 'sold_out',
    'branches', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                   'branch_id', ob.branch_id,
                   'left', case when ob.quantity is not null then greatest(ob.quantity - ob.redeemed_count, 0) end,
                   'sold_out', ob.sold_out_at is not null) order by ob.branch_id)
                 from public.offer_branches ob where ob.offer_id = o.id), '[]'::jsonb))
  from public.offers o where o.id = p_offer
$$;

-- ============================================================
-- BT4. Invites (Part 2 §9.5; D63, D64; BP-13, BP-25; OQ-GAP-58)
-- ============================================================

-- REPLACES public.svc_create_invite (latest: 0021_api_support.sql:3260). Signature changed (p_channel), so drop + create. Changes:
--   - p_channel 'email' | 'whatsapp_link' (whatsapp_link: claim_business only; email optional);
--     the team.invite email is queued only for the email channel.
--   - The business is locked; missing or closed → not_found (was a raw FK error / Edge check).
--   - claim_business: an accepted owner → already_claimed (moved from invite-send into SQL);
--     a re-send revokes EVERY open claim invite of the business (one claimable link at a time).
--   - manager: an active member with that login email → already_member; branches must be live
--     branches of the business (mismatched_business).
--   - p_days limited to 1–30; email shape checked; audit row invite.create (no email stored).
drop function if exists public.svc_create_invite(uuid, text, uuid, text, uuid[], int);
create or replace function public.svc_create_invite(
  p_actor uuid, p_kind text, p_business uuid, p_email text,
  p_branch_ids uuid[] default '{}', p_days int default null, p_channel text default 'email')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_token  text := private.random_token(24);
  v_days   int;
  v_id     uuid;
  v_exp    timestamptz;
  v_branch uuid[] := coalesce(p_branch_ids, '{}');
  v_email  text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, ''))), '');
  v_chan   text := coalesce(p_channel, 'email');
  v_admin  boolean := false;
  b        public.businesses;
begin
  if v_chan not in ('email', 'whatsapp_link') or (v_chan = 'whatsapp_link' and p_kind <> 'claim_business') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('channel', 'invalid')));
  end if;
  if v_email is null and v_chan = 'email' then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('email', 'required')));
  end if;
  if v_email is not null and (pg_catalog.char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('email', 'invalid')));
  end if;
  if p_days is not null and p_days not between 1 and 30 then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('days', 'out_of_range')));
  end if;

  select * into b from public.businesses where id = p_business for update;   -- serialises re-sends
  if not found or b.deleted_at is not null then perform private.fail('not_found'); end if;

  case p_kind
    when 'claim_business' then
      if not private.actor_is_admin(p_actor, '{super_admin,sales}') then perform private.fail('not_allowed'); end if;
      v_admin := true;
      if exists (select 1 from public.team_members tm where tm.business_id = p_business and tm.role = 'owner'
                 and tm.removed_at is null and tm.accepted_at is not null) then
        perform private.fail('already_claimed');
      end if;
      v_days := coalesce(p_days, 14);
      v_branch := '{}';
    when 'manager' then
      if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
      if exists (select 1 from public.team_members tm join public.business_users bu on bu.user_id = tm.user_id
                 where tm.business_id = p_business and tm.removed_at is null and tm.accepted_at is not null
                   and pg_catalog.lower(bu.email::text) = v_email) then
        perform private.fail('already_member');
      end if;
      v_days := coalesce(p_days, 7);
    when 'owner_handover' then        -- P1b: invite-send answers feature_disabled before this
      if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
      v_days := coalesce(p_days, 7);
      if pg_catalog.cardinality(v_branch) = 0 then
        select coalesce(pg_catalog.array_agg(id), '{}') into v_branch from public.branches
        where business_id = p_business and deleted_at is null;
      end if;
    else
      perform private.fail('invalid_kind');
  end case;

  if exists (select 1 from pg_catalog.unnest(v_branch) x
             where not exists (select 1 from public.branches br
                               where br.id = x and br.business_id = p_business and br.deleted_at is null)) then
    perform private.fail('mismatched_business');
  end if;

  update private.invites set revoked_at = pg_catalog.now()
   where business_id = p_business and kind = p_kind and accepted_at is null and revoked_at is null
     and (p_kind = 'claim_business' or pg_catalog.lower(email::text) = v_email);

  v_exp := pg_catalog.now() + pg_catalog.make_interval(days => v_days);
  insert into private.invites (kind, token_hash, business_id, branch_ids, email, channel, created_by, expires_at)
  values (p_kind, private.sha256_hex(v_token), p_business, v_branch, v_email, v_chan, p_actor, v_exp)
  returning id into v_id;

  if v_chan = 'email' then
    perform private.enqueue('team.invite', null, p_business,
      pg_catalog.jsonb_build_object('email', v_email, 'kind', p_kind, 'invite_id', v_id, 'expires_at', v_exp,
                         'token', v_token, 'business_name', b.display_name), null);
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, case when v_admin then 'admin' else 'business_user' end, 'invite.create',
          'public.businesses', p_business::text,
          pg_catalog.jsonb_build_object('invite_id', v_id, 'kind', p_kind, 'channel', v_chan,
                             'branch_count', pg_catalog.cardinality(v_branch), 'expires_at', v_exp));

  return pg_catalog.jsonb_build_object('invite_id', v_id, 'token', v_token, 'expires_at', v_exp, 'channel', v_chan);
end $$;

-- REPLACES public.svc_accept_invite (latest: 0021_api_support.sql:3314, same signature). Changes:
--   - A closed business → invite_invalid (the link gives nothing any more).
--   - Email mismatch (or an invite with no email) is allowed ONLY for a claim_business invite sent
--     as a whatsapp_link (D64); the business is then flagged ownership_check_required for ADM-27
--     and the invite records email_mismatch.
--   - manager: only branches still live are attached.
--   - manager / owner_handover: the sender must still be an active owner (else invite_invalid).
--   - Result (and replay) carries channel and ownership_check; audit row carries them (no email).
create or replace function public.svc_accept_invite(p_user uuid, p_token text, p_full_name text, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  i          private.invites;
  b          public.businesses;
  v_tm       uuid;
  v_acting   record;
  v_mismatch boolean;
begin
  select * into i from private.invites where token_hash = private.sha256_hex(p_token) for update;
  if not found or i.revoked_at is not null then perform private.fail('invite_invalid'); end if;
  if i.accepted_at is not null then
    if i.accepted_by = p_user then
      return pg_catalog.jsonb_build_object('replayed', true, 'business_id', i.business_id, 'kind', i.kind,
                                'channel', i.channel, 'ownership_check', i.email_mismatch);
    end if;
    perform private.fail('invite_used');
  end if;
  if i.expires_at < pg_catalog.now() then perform private.fail('invite_expired'); end if;
  if i.kind = 'join_brand' then perform private.fail('invalid_kind'); end if;

  select * into b from public.businesses where id = i.business_id for update;
  if not found or b.deleted_at is not null then perform private.fail('invite_invalid'); end if;
  -- Review fix: a team invite is only as good as its sender. Once the owner who sent it is removed
  -- (or demoted), the link gives nothing.
  if i.kind in ('manager', 'owner_handover')
     and (i.created_by is null or not private.actor_is_owner(i.created_by, i.business_id)) then
    perform private.fail('invite_invalid');
  end if;

  v_mismatch := i.email is null or pg_catalog.lower(i.email::text) <> pg_catalog.lower(coalesce(p_email, ''));
  if v_mismatch and not (i.kind = 'claim_business' and i.channel = 'whatsapp_link') then
    perform private.fail('invite_email_mismatch');
  end if;

  perform private.ensure_business_user(p_user, p_full_name, p_email);
  perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);

  if i.kind = 'claim_business' then
    if exists (select 1 from public.team_members where business_id = i.business_id and role = 'owner'
               and removed_at is null and accepted_at is not null) then
      perform private.fail('already_claimed');
    end if;
    insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, invited_email, invited_by)
    values (i.business_id, p_user, 'owner', true, pg_catalog.now(), i.email, i.created_by);
    update public.businesses
       set owner_confirmed = true,
           ownership_check_required = ownership_check_required or v_mismatch,
           ownership_check_reason = case
             when v_mismatch then case when i.email is null then 'whatsapp_claim_no_email'
                                       else 'whatsapp_claim_email_mismatch' end
             else ownership_check_reason end
     where id = i.business_id;

  elsif i.kind = 'manager' then
    if exists (select 1 from public.team_members where business_id = i.business_id and user_id = p_user and removed_at is null) then
      perform private.fail('already_member');
    end if;
    insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, invited_email, invited_by)
    values (i.business_id, p_user, 'manager', pg_catalog.cardinality(i.branch_ids) = 0, pg_catalog.now(), i.email, i.created_by)
    returning id into v_tm;
    insert into public.team_member_branches (team_member_id, branch_id)
    select v_tm, x from pg_catalog.unnest(i.branch_ids) x
    where exists (select 1 from public.branches br where br.id = x and br.business_id = i.business_id
                  and br.deleted_at is null);

  else  -- owner_handover (P1b; unchanged from 0021)
    update public.team_members set role = 'owner', all_branches = true, acting_owner = false
     where business_id = i.business_id and user_id = p_user and removed_at is null;
    if not found then
      insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, invited_email, invited_by)
      values (i.business_id, p_user, 'owner', true, pg_catalog.now(), i.email, i.created_by);
    end if;
    select * into v_acting from public.team_members
    where business_id = i.business_id and user_id = i.created_by and acting_owner and removed_at is null;
    if found and i.created_by <> p_user then
      update public.team_members set role = 'manager', acting_owner = false, all_branches = false where id = v_acting.id;
      insert into public.team_member_branches (team_member_id, branch_id)
      select v_acting.id, x from pg_catalog.unnest(i.branch_ids) x on conflict do nothing;
    end if;
    update public.businesses set owner_confirmed = true where id = i.business_id;
  end if;

  update private.invites set accepted_at = pg_catalog.now(), accepted_by = p_user, email_mismatch = v_mismatch where id = i.id;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_user, 'business_user', 'invite.accept', 'public.businesses', i.business_id::text,
          pg_catalog.jsonb_build_object('kind', i.kind, 'channel', i.channel, 'ownership_check', v_mismatch));
  return pg_catalog.jsonb_build_object('replayed', false, 'business_id', i.business_id, 'kind', i.kind,
                            'channel', i.channel, 'ownership_check', v_mismatch);
end $$;

-- ============================================================
-- BT5. Team removal (Appendix A3 team-remove; BP-24, F18, D63)
-- ============================================================
create or replace function public.svc_remove_team_member(p_actor uuid, p_team_member uuid, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_biz    uuid;
  tm       public.team_members;
  v_kept   int;
  v_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
begin
  if v_reason is not null and pg_catalog.char_length(v_reason) > 200 then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('reason', 'too_long')));
  end if;
  select x.business_id into v_biz from public.team_members x where x.id = p_team_member;
  if v_biz is null then perform private.fail('not_found'); end if;
  -- Business first (svc_close_business order), so two owners removing each other serialise.
  perform 1 from public.businesses where id = v_biz and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  select * into tm from public.team_members where id = p_team_member for update;
  if not private.actor_is_owner(p_actor, v_biz) then perform private.fail('not_allowed'); end if;

  if tm.removed_at is not null then
    return pg_catalog.jsonb_build_object('removed', true, 'content_kept', 0, 'replayed', true,
                              'business_id', v_biz, 'user_id', tm.user_id, 'role', tm.role);
  end if;
  if tm.role = 'owner' and not exists (
       select 1 from public.team_members t2
       where t2.business_id = v_biz and t2.role = 'owner' and t2.id <> tm.id
         and t2.removed_at is null and t2.accepted_at is not null and t2.user_id is not null) then
    perform private.fail('last_owner');
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);
  update public.team_members set removed_at = pg_catalog.now() where id = tm.id;
  -- Review fix: their access ends at once, including team invites they sent and nobody has used.
  update private.invites set revoked_at = pg_catalog.now()
   where business_id = v_biz and created_by = tm.user_id and accepted_at is null and revoked_at is null
     and kind in ('manager', 'owner_handover');

  select (select pg_catalog.count(*) from public.offers o
          where o.business_id = v_biz and o.created_by = tm.user_id and o.deleted_at is null)
       + (select pg_catalog.count(*) from public.punch_card_templates t
          where t.business_id = v_biz and t.created_by = tm.user_id and t.deleted_at is null)
    into v_kept;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (p_actor, 'business_user', 'team.remove', 'public.team_members', tm.id::text,
          pg_catalog.jsonb_build_object('business_id', v_biz, 'role', tm.role, 'content_kept', v_kept,
                             'self', tm.user_id = p_actor),
          v_reason);

  if tm.user_id is not null and tm.user_id <> p_actor then
    perform private.enqueue('team.removed', tm.user_id, v_biz,
      pg_catalog.jsonb_build_object('business_name', (select display_name from public.businesses where id = v_biz)),
      'team_removed:' || tm.id);
  end if;
  perform private.enqueue_many('team.member_removed',
    array(select x from pg_catalog.unnest(private.business_owner_ids(v_biz)) x where x <> p_actor),
    v_biz, pg_catalog.jsonb_build_object('team_member_id', tm.id, 'role', tm.role), 'member_removed:' || tm.id);

  return pg_catalog.jsonb_build_object('removed', true, 'content_kept', v_kept, 'replayed', false,
                            'business_id', v_biz, 'user_id', tm.user_id, 'role', tm.role);
end $$;

-- ============================================================
-- BT6. Branches: admin callers, status, manual location billing (Part 2 §9.6; Appendix A3;
--      Part 3 §10.4; D65; OQ-GAP-60; OQ-SCOPE-24; ADM-69; BP-21, BP-106)
-- ============================================================

-- REPLACES public.svc_add_branch (latest: 0021_api_support.sql:3220). Signature changed (p_as_admin), so drop + create. Changes:
--   - p_as_admin = true: the actor must be an active super_admin or sales admin (the Edge
--     Function has already required aal2 with requireAdmin, as for every svc_* admin path). The
--     branch starts 'active' and address_verified (the admin entered or checked the address,
--     BP-07); an admin-supplied google_place_id is kept (insert_branch still refuses a place a
--     live branch already has). Owners are told (branch.added_by_stuco, ADM-69 "Owner notified").
--   - p_as_admin = false: unchanged (owner only, client place id dropped, 'pending').
--   - Result carries status; audit actor_type follows the path.
drop function if exists public.svc_add_branch(uuid, uuid, jsonb, text);
create or replace function public.svc_add_branch(p_actor uuid, p_business uuid, p_branch jsonb,
                                                 p_client_ref text default null, p_as_admin boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.businesses; v_n int; v_id uuid; v_existing public.branches; v_br public.branches;
begin
  if p_client_ref is not null and p_client_ref !~ '^[0-9a-f]{64}$' then
    perform private.fail('validation_failed');
  end if;
  select * into b from public.businesses where id = p_business for update;
  if not found or b.deleted_at is not null then perform private.fail('not_found'); end if;
  if coalesce(p_as_admin, false) then
    if not private.actor_is_admin(p_actor, '{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  elsif not private.actor_is_owner(p_actor, p_business) then
    perform private.fail('not_allowed');
  end if;
  if p_client_ref is not null then
    select * into v_existing from public.branches x
     where x.business_id = p_business and x.client_ref = p_client_ref;
    if found then
      return pg_catalog.jsonb_build_object('branch_id', v_existing.id, 'slug', v_existing.slug, 'status', v_existing.status,
                                'billing_update_required', b.plan in ('founding_partner', 'pro'),
                                'replayed', true);
    end if;
  end if;
  select pg_catalog.count(*) into v_n from public.branches
  where business_id = p_business and deleted_at is null and status in ('pending', 'active');
  if b.plan = 'free' and not b.plan_exception and v_n >= private.setting_num('plan.free_locations', 1) then
    perform private.fail('plan_limit_locations');
  end if;

  if coalesce(p_as_admin, false) then
    perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
    v_id := private.insert_branch(p_business, private.branch_with_server_city(p_branch), 'active');
    update public.branches set address_verified = true where id = v_id;
  else
    v_id := private.insert_branch(p_business, private.branch_with_server_city(p_branch) - 'google_place_id');
  end if;
  if p_client_ref is not null then
    update public.branches set client_ref = p_client_ref where id = v_id;
  end if;
  select * into v_br from public.branches where id = v_id;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, case when coalesce(p_as_admin, false) then 'admin' else 'business_user' end,
          'branch.add', 'public.branches', v_id::text,
          pg_catalog.jsonb_build_object('business_id', p_business, 'by_admin', coalesce(p_as_admin, false)));
  if coalesce(p_as_admin, false) then
    perform private.enqueue_many('branch.added_by_stuco', private.business_owner_ids(p_business), p_business,
      pg_catalog.jsonb_build_object('branch_id', v_id, 'branch_name', v_br.name, 'business_name', b.display_name),
      'branch_added:' || v_id);
  end if;
  return pg_catalog.jsonb_build_object('branch_id', v_id, 'slug', v_br.slug, 'status', v_br.status,
                            'billing_update_required', b.plan in ('founding_partner', 'pro'),
                            'replayed', false);
end $$;

-- BP-106 flag off (location_billing_auto): the location is NOT charged automatically. The
-- 0021 quote decides whether this branch adds a paid location (and claims it under its locks);
-- the claim is then turned into 'manual_invoice' in the same transaction, so nothing can charge
-- it later (the quote answers charge_in_progress) and the branch stays billing_pending for the
-- admin queue until admin_settle_branch_billing. No broadcast here: the Edge Function sends
-- admin:queue billing_pending after this returns.
create or replace function public.svc_queue_branch_billing_manual(p_branch uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_q jsonb;
begin
  v_q := public.svc_branch_billing_quote(p_branch);
  if v_q ->> 'action' in ('fp_year1_charge', 'subscription_quantity') then
    update private.branch_billing_charges set action = 'manual_invoice'
     where branch_id = p_branch and settled_at is null;
    perform pg_catalog.set_config('stuco.actor_type', 'system', true);
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'branch.billing_manual', 'public.branches', p_branch::text,
            pg_catalog.jsonb_build_object('business_id', v_q ->> 'business_id', 'amount_minor', (v_q ->> 'amount_minor')::int,
                               'quoted_action', v_q ->> 'action', 'reason', 'location_billing_auto_off'));
    return pg_catalog.jsonb_build_object('billing_pending', true, 'action', 'manual_invoice',
                              'amount_minor', (v_q ->> 'amount_minor')::int, 'reason', null);
  end if;
  return pg_catalog.jsonb_build_object('billing_pending', coalesce(v_q ->> 'reason', '') = 'charge_in_progress',
                            'action', 'none', 'amount_minor', 0, 'reason', v_q ->> 'reason');
end $$;

-- Admin queue closure for any open branch billing claim (manual_invoice, or a Stage F 'unknown'
-- charge left open): p_outcome 'paid' (money taken: counts one paid extra location for an FP
-- Year 1 / manual claim), 'not_charged' (nothing taken: may be charged again by a later quote),
-- 'waived' (nothing taken and never to be charged for this branch).
create or replace function public.admin_settle_branch_billing(p_branch uuid, p_outcome text, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  br    public.branches;
  ch    private.branch_billing_charges;
begin
  if not private.is_admin('{super_admin,finance}') then perform private.fail('not_allowed'); end if;
  if coalesce(pg_catalog.btrim(p_reason), '') = '' then perform private.fail('reason_required'); end if;
  if p_outcome is null or p_outcome not in ('paid', 'not_charged', 'waived') then perform private.fail('invalid_action'); end if;
  select * into br from public.branches where id = p_branch for update;
  if not found then perform private.fail('not_found'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('branch_billing:' || br.business_id::text, 42));
  select * into ch from private.branch_billing_charges where branch_id = p_branch and settled_at is null for update;
  if not found then
    -- Nothing open and not flagged: a retry of a settle that already happened (target state).
    if not br.billing_pending then
      return pg_catalog.jsonb_build_object('branch_id', p_branch, 'billing_pending', false, 'outcome', p_outcome, 'replayed', true);
    end if;
  else
    update private.branch_billing_charges
       set settled_at = pg_catalog.now(),
           outcome = case p_outcome when 'paid' then 'paid' when 'not_charged' then 'failed' else 'waived' end   -- review fix: waivers recorded as such
     where branch_id = p_branch;
    if p_outcome = 'paid' and ch.action in ('fp_year1_charge', 'manual_invoice') then
      update public.subscriptions set extra_locations = extra_locations + 1
       where business_id = br.business_id and status in ('active', 'past_due');
    end if;
  end if;
  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  update public.branches set billing_pending = false where id = p_branch;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (v_uid, 'admin', 'branch.billing_settled', 'public.branches', p_branch::text,
          pg_catalog.jsonb_build_object('business_id', br.business_id, 'outcome', p_outcome,
                             'claim_action', ch.action, 'amount_minor', ch.amount_minor), pg_catalog.btrim(p_reason));
  return pg_catalog.jsonb_build_object('branch_id', p_branch, 'billing_pending', false, 'outcome', p_outcome, 'replayed', false);
end $$;

-- branch-set-status (Appendix A3): deactivate / reactivate. Owner, or an admin (super_admin,
-- sales; aal2 checked by the Edge Function) for the Flow 22 launch workaround.
create or replace function public.svc_set_branch_status(p_actor uuid, p_branch uuid, p_active boolean,
                                                        p_reason text default null, p_as_admin boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_biz     uuid;
  b         public.businesses;
  br        public.branches;
  v_reason  text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  v_admin   boolean := coalesce(p_as_admin, false);
  v_others  int;
  v_next    public.branch_status;
  v_offers  uuid[] := '{}';
  v_devices uuid[] := '{}';
  v_auth    uuid[] := '{}';
begin
  if p_active is null then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('active', 'required')));
  end if;
  if v_reason is not null and pg_catalog.char_length(v_reason) > 200 then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('reason', 'too_long')));
  end if;
  select x.business_id into v_biz from public.branches x where x.id = p_branch and x.deleted_at is null;
  if v_biz is null then perform private.fail('not_found'); end if;
  select * into b from public.businesses where id = v_biz for update;
  if not found or b.deleted_at is not null then perform private.fail('not_found'); end if;
  select * into br from public.branches where id = p_branch for update;
  if v_admin then
    if not private.actor_is_admin(p_actor, '{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  elsif not private.actor_is_owner(p_actor, v_biz) then
    perform private.fail('not_allowed');
  end if;
  if br.status = 'moved' then perform private.fail('not_editable'); end if;

  perform pg_catalog.set_config('stuco.actor_type', case when v_admin then 'admin' else 'business_user' end, true);
  if v_reason is not null then perform pg_catalog.set_config('stuco.change_reason', v_reason, true); end if;

  if not p_active then
    if br.status = 'deactivated' then
      return pg_catalog.jsonb_build_object('branch_id', br.id, 'business_id', v_biz, 'status', 'deactivated',
        'offers_paused', 0, 'offer_ids', '[]'::jsonb, 'devices_revoked', 0, 'device_ids', '[]'::jsonb,
        'device_auth_user_ids', '[]'::jsonb, 'billing_update_required', false, 'replayed', true);
    end if;
    select pg_catalog.count(*) into v_others from public.branches x
    where x.business_id = v_biz and x.id <> br.id and x.deleted_at is null and x.status in ('pending', 'active');
    if v_others = 0 and b.plan in ('founding_partner', 'pro') then perform private.fail('last_branch'); end if;

    update public.branches set status = 'deactivated' where id = br.id;

    -- Offers with no other live branch are paused (Appendix A3). Offers that also run elsewhere
    -- keep running there; redemption and discovery already skip a deactivated branch.
    with x as (
      update public.offers o
         set status = 'paused', paused_by = case when v_admin then 'stuco' else 'business' end
       where o.business_id = v_biz and o.deleted_at is null and o.status in ('scheduled', 'live', 'sold_out')
         and exists (select 1 from public.offer_branches ob where ob.offer_id = o.id and ob.branch_id = br.id)
         and not exists (select 1 from public.offer_branches ob join public.branches b2 on b2.id = ob.branch_id
                         where ob.offer_id = o.id and ob.branch_id <> br.id
                           and b2.deleted_at is null and b2.status in ('pending', 'active'))
      returning o.id)
    select coalesce(pg_catalog.array_agg(id), '{}') into v_offers from x;

    with d as (
      update public.staff_devices sd set revoked_at = pg_catalog.now(), revoked_by = p_actor
       where sd.branch_id = br.id and sd.revoked_at is null
      returning sd.id, sd.auth_user_id)
    select coalesce(pg_catalog.array_agg(id), '{}'), coalesce(pg_catalog.array_agg(auth_user_id), '{}') into v_devices, v_auth from d;
    update private.device_link_tokens set expires_at = least(expires_at, pg_catalog.now())
     where branch_id = br.id and used_at is null;

    insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason)
    values (p_actor, case when v_admin then 'admin' else 'business_user' end, 'branch.status',
            'public.branches', br.id::text, pg_catalog.jsonb_build_object('status', br.status),
            pg_catalog.jsonb_build_object('status', 'deactivated', 'business_id', v_biz, 'by_admin', v_admin,
                               'offers_paused', pg_catalog.cardinality(v_offers), 'devices_revoked', pg_catalog.cardinality(v_devices)),
            v_reason);
    return pg_catalog.jsonb_build_object('branch_id', br.id, 'business_id', v_biz, 'status', 'deactivated',
      'offers_paused', pg_catalog.cardinality(v_offers), 'offer_ids', pg_catalog.to_jsonb(v_offers),
      'devices_revoked', pg_catalog.cardinality(v_devices), 'device_ids', pg_catalog.to_jsonb(v_devices),
      'device_auth_user_ids', pg_catalog.to_jsonb(v_auth), 'billing_update_required', false, 'replayed', false);
  end if;

  -- Reactivate. A replay still reports billing_update_required for a live FP / Pro branch (review
  -- fix): if the first call committed but its billing step never ran (a 5xx after the commit), the
  -- retry runs it. svc_branch_billing_quote is idempotent (already_paid, charge_in_progress, none).
  if br.status in ('pending', 'active') then
    return pg_catalog.jsonb_build_object('branch_id', br.id, 'business_id', v_biz, 'status', br.status,
      'offers_paused', 0, 'offer_ids', '[]'::jsonb, 'devices_revoked', 0, 'device_ids', '[]'::jsonb,
      'device_auth_user_ids', '[]'::jsonb, 'billing_update_required', b.plan in ('founding_partner', 'pro'),
      'replayed', true);
  end if;
  select pg_catalog.count(*) into v_others from public.branches x
  where x.business_id = v_biz and x.id <> br.id and x.deleted_at is null and x.status in ('pending', 'active');
  if b.plan = 'free' and not b.plan_exception and v_others >= private.setting_num('plan.free_locations', 1) then
    perform private.fail('plan_limit_locations');
  end if;
  v_next := case when br.address_verified then 'active' else 'pending' end;
  update public.branches set status = v_next where id = br.id;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason)
  values (p_actor, case when v_admin then 'admin' else 'business_user' end, 'branch.status',
          'public.branches', br.id::text, pg_catalog.jsonb_build_object('status', br.status),
          pg_catalog.jsonb_build_object('status', v_next, 'business_id', v_biz, 'by_admin', v_admin), v_reason);
  return pg_catalog.jsonb_build_object('branch_id', br.id, 'business_id', v_biz, 'status', v_next,
    'offers_paused', 0, 'offer_ids', '[]'::jsonb, 'devices_revoked', 0, 'device_ids', '[]'::jsonb,
    'device_auth_user_ids', '[]'::jsonb, 'billing_update_required', b.plan in ('founding_partner', 'pro'),
    'replayed', false);
end $$;

-- ============================================================
-- BT7. Admin business create and import (Appendix A6; ADM-26, ADM-27; D64)
-- ============================================================
create or replace function public.svc_admin_create_business(
  p_actor uuid, p_business jsonb, p_branches jsonb, p_offers jsonb, p_claim jsonb,
  p_pre_approve boolean, p_reason text, p_client_ref text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_b        jsonb := coalesce(p_business, '{}'::jsonb);
  v_name     text := pg_catalog.btrim(coalesce(v_b ->> 'display_name', ''));
  v_desc     text := nullif(pg_catalog.btrim(coalesce(v_b ->> 'description', '')), '');
  v_site     text := nullif(pg_catalog.btrim(coalesce(v_b ->> 'website', '')), '');
  v_cat      uuid;
  v_type     public.business_type;
  v_fields   jsonb := '{}'::jsonb;
  v_existing public.businesses;
  v_biz      uuid;
  v_slug     text;
  v_first    jsonb;
  v_p        jsonb;
  e          record;
  v_br       uuid;
  v_brs      uuid[] := '{}';
  o          record;
  v_oid      uuid;
  v_offers   jsonb := '[]'::jsonb;
  v_status   public.content_status;
  v_pending  int := 0;
  v_method   text;
  v_mode     text;
  v_claim    jsonb := null;
  v_inv      jsonb;
  v_free     boolean;
  v_msg      text;
  v_det      text;
begin
  if not private.actor_is_admin(p_actor, '{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  if p_client_ref is null or p_client_ref !~ '^[0-9a-f]{64}$' then perform private.fail('validation_failed'); end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('admin_business_create:' || p_client_ref, 42));
  select * into v_existing from public.businesses where client_ref = p_client_ref;
  if found then
    return pg_catalog.jsonb_build_object('business_id', v_existing.id, 'slug', v_existing.slug,
      'branch_ids', (select coalesce(pg_catalog.jsonb_agg(x.id order by x.created_at), '[]'::jsonb) from public.branches x where x.business_id = v_existing.id),
      'offers', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('offer_id', x.id, 'status', x.status) order by x.created_at), '[]'::jsonb)
                 from public.offers x where x.business_id = v_existing.id),
      'claim', null, 'replayed', true);
  end if;

  -- Validation (all fields first, one validation_failed with every field).
  if pg_catalog.char_length(v_name) not between 2 and 60 then v_fields := v_fields || '{"business.display_name":"out_of_range"}'; end if;
  begin
    v_cat := (v_b ->> 'category_id')::uuid;
    v_type := coalesce(v_b ->> 'type', 'independent')::public.business_type;
  exception when data_exception then
    v_fields := v_fields || '{"business":"invalid"}';
  end;
  if v_cat is null or not exists (select 1 from public.categories c where c.id = v_cat and c.active) then
    v_fields := v_fields || '{"business.category_id":"invalid"}';
  end if;
  if v_desc is not null and pg_catalog.char_length(v_desc) not between 20 and 500 then v_fields := v_fields || '{"business.description":"out_of_range"}'; end if;
  if v_site is not null and (pg_catalog.char_length(v_site) > 300 or v_site !~* '^https?://[^\s/$.?#][^\s]*$') then
    v_fields := v_fields || '{"business.website":"invalid"}';
  end if;
  if pg_catalog.jsonb_typeof(p_branches) <> 'array' or pg_catalog.jsonb_array_length(p_branches) not between 1 and 50 then
    v_fields := v_fields || '{"branches":"out_of_range"}';
  end if;
  if p_offers is not null and (pg_catalog.jsonb_typeof(p_offers) <> 'array' or pg_catalog.jsonb_array_length(p_offers) > 5) then
    v_fields := v_fields || '{"offers":"out_of_range"}';
  end if;
  for o in select value as v, ordinality - 1 as n from pg_catalog.jsonb_array_elements(coalesce(p_offers, '[]'::jsonb)) with ordinality loop
    v_method := o.v ->> 'check_method';
    if pg_catalog.char_length(coalesce(o.v ->> 'title', '')) not between 5 and 60 then v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.title', 'out_of_range'); end if;
    if pg_catalog.char_length(coalesce(o.v ->> 'description', '')) not between 20 and 500 then v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.description', 'out_of_range'); end if;
    if pg_catalog.char_length(coalesce(o.v ->> 'terms', '')) > 1000 then v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.terms', 'out_of_range'); end if;
    if v_method is null or v_method not in ('swipe', 'offer_scan', 'till_code', 'online_link', 'online_code') then
      v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.check_method', 'invalid');
    elsif v_method in ('till_code', 'online_code') and pg_catalog.char_length(coalesce(o.v ->> 'till_code', '')) not between 3 and 30 then
      v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.till_code', 'required');
    elsif v_method = 'online_link' and coalesce(o.v ->> 'url', '') !~* '^https://' then
      v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.url', 'required');
    end if;
    -- redemption_mode (D11, OQ-GAP-82): optional; must agree with the check method.
    v_mode := o.v ->> 'redemption_mode';
    if v_mode is not null and (v_mode not in ('swipe', 'staff_scan', 'both', 'code')
         or (v_mode = 'code') is distinct from (coalesce(v_method, '') in ('till_code', 'online_link', 'online_code'))
         or (v_method = 'offer_scan' and v_mode <> 'staff_scan')) then
      v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.redemption_mode', 'invalid');
    end if;
    begin
      perform (o.v ->> 'audience')::public.audience, (o.v ->> 'frequency')::public.use_frequency,
              (o.v ->> 'total_quantity')::int;
      if (o.v ->> 'total_quantity')::int < 1 then v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n || '.total_quantity', 'out_of_range'); end if;
    exception when data_exception then
      v_fields := v_fields || pg_catalog.jsonb_build_object('offers.' || o.n, 'invalid');
    end;
  end loop;
  if v_fields <> '{}'::jsonb then perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', v_fields)); end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  if nullif(pg_catalog.btrim(coalesce(p_reason, '')), '') is not null then
    perform pg_catalog.set_config('stuco.change_reason', pg_catalog.left(pg_catalog.btrim(p_reason), 300), true);
  end if;
  v_first := private.branch_with_server_city(p_branches -> 0);
  v_slug := private.unique_business_slug(v_name);
  insert into public.businesses (display_name, slug, type, category_id, website, description, home_city_id,
                                 status, owner_confirmed, default_check_method, created_by, submitted_at, client_ref)
  values (v_name, v_slug, v_type, v_cat, v_site, v_desc, nullif(v_first ->> 'city_id', '')::uuid,
          case when p_pre_approve then 'approved' else 'pending' end::public.business_status, false,
          coalesce((private.setting('redeem.default_check_method') #>> '{}')::public.check_method, 'swipe'),
          p_actor, pg_catalog.now(), p_client_ref)
  returning id into v_biz;
  v_free := true;   -- new businesses start on Free (plan default)

  for e in select value as v, ordinality - 1 as n from pg_catalog.jsonb_array_elements(p_branches) with ordinality loop
    v_p := private.branch_with_server_city(e.v)
           || pg_catalog.jsonb_build_object('slug', private.unique_branch_slug(v_biz, coalesce(nullif(e.v ->> 'slug', ''), e.v ->> 'name')));
    begin
      v_br := private.insert_branch(v_biz, v_p, case when p_pre_approve then 'active' else 'pending' end::public.branch_status);
    exception when sqlstate 'P0001' then
      -- Re-raise the same code with the branch index, so the admin form can point at the branch.
      get stacked diagnostics v_msg = message_text, v_det = pg_exception_detail;
      perform private.fail(v_msg, coalesce(nullif(v_det, '')::jsonb, '{}'::jsonb) || pg_catalog.jsonb_build_object('branch_index', e.n));
    end;
    if p_pre_approve then update public.branches set address_verified = true where id = v_br; end if;
    v_brs := v_brs || v_br;
  end loop;

  for o in select value as v, ordinality - 1 as n from pg_catalog.jsonb_array_elements(coalesce(p_offers, '[]'::jsonb)) with ordinality loop
    v_method := o.v ->> 'check_method';
    -- Code methods are 'code'; offer_scan is 'staff_scan'; otherwise the requested mode or the D11
    -- default 'both'. check_method / allow_swipe follow the mode (offers_redemption_mode_consistent).
    v_mode := case when v_method in ('till_code', 'online_link', 'online_code') then 'code'
                   when v_method = 'offer_scan' then 'staff_scan'
                   else coalesce(o.v ->> 'redemption_mode', 'both') end;
    if v_mode = 'staff_scan' then v_method := 'offer_scan'; end if;
    v_status := case when nullif(o.v ->> 'image_url', '') is not null and (not v_free or v_pending = 0)
                     then 'pending_review' else 'draft' end;
    if v_status = 'pending_review' then v_pending := v_pending + 1; end if;
    insert into public.offers (business_id, title, description, image_url, terms, audience, check_method,
                               redemption_mode, allow_swipe,
                               till_code, url, quantity_mode, total_quantity, frequency, status, submitted_at,
                               created_by, last_edited_by)
    values (v_biz, pg_catalog.btrim(o.v ->> 'title'), pg_catalog.btrim(o.v ->> 'description'), nullif(o.v ->> 'image_url', ''),
            coalesce(o.v ->> 'terms', ''), (o.v ->> 'audience')::public.audience, v_method::public.check_method,
            v_mode::public.redemption_mode, v_mode in ('swipe', 'both'),
            case when v_method in ('till_code', 'online_code') then o.v ->> 'till_code' end,
            case when v_method = 'online_link' then o.v ->> 'url' end,
            'shared', (o.v ->> 'total_quantity')::int, (o.v ->> 'frequency')::public.use_frequency,
            v_status, case when v_status = 'pending_review' then pg_catalog.now() end, p_actor, p_actor)
    returning id into v_oid;
    insert into public.offer_branches (offer_id, branch_id) select v_oid, x from pg_catalog.unnest(v_brs) x;
    v_offers := v_offers || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('offer_id', v_oid, 'status', v_status));
  end loop;

  if coalesce((p_claim ->> 'send')::boolean, false) then
    v_inv := public.svc_create_invite(p_actor, 'claim_business', v_biz, p_claim ->> 'email', '{}', null,
                                      coalesce(p_claim ->> 'channel', 'email'));
    v_claim := v_inv;     -- carries the raw token: the Edge Function removes it before storing
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (p_actor, 'admin', 'admin.business_create', 'public.businesses', v_biz::text,
          pg_catalog.jsonb_build_object('branch_count', pg_catalog.cardinality(v_brs), 'offer_count', pg_catalog.jsonb_array_length(v_offers),
                             'pre_approve', coalesce(p_pre_approve, false),
                             'claim_channel', v_claim ->> 'channel'),
          nullif(pg_catalog.left(pg_catalog.btrim(coalesce(p_reason, '')), 300), ''));

  return pg_catalog.jsonb_build_object('business_id', v_biz, 'slug', v_slug, 'branch_ids', pg_catalog.to_jsonb(v_brs),
                            'offers', v_offers, 'claim', v_claim, 'replayed', false);
end $$;

-- Bulk import (Appendix A6). p_rows: array (≤ 500) of objects with the CSV columns as strings.
-- Each row runs in its own subtransaction (all-or-nothing per row); a dry run runs the same code
-- and rolls each row back (SQLSTATE SDRY0), so it validates against the real constraints.
create or replace function public.svc_admin_import_businesses(
  p_actor uuid, p_rows jsonb, p_dry_run boolean, p_file_hash text, p_send_claims boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  j        private.business_import_jobs;
  r        record;
  v        jsonb;
  v_rowno  int;
  v_errs   jsonb := '[]'::jsonb;
  v_rowerr jsonb;
  v_created int := 0;
  v_skipped int := 0;
  v_ids    uuid[] := '{}';
  v_places text[] := '{}';
  v_keys   text[] := '{}';
  v_name   text; v_place text; v_pc text; v_key text; v_email text; v_site text; v_phone text;
  v_cat    uuid; v_type public.business_type; v_lat float8; v_lng float8;
  v_biz    uuid; v_br uuid; v_p jsonb;
begin
  if not private.actor_is_admin(p_actor, '{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  if p_file_hash is null or p_file_hash !~ '^[0-9a-f]{64}$' then perform private.fail('validation_failed'); end if;
  if pg_catalog.jsonb_typeof(p_rows) <> 'array' or pg_catalog.jsonb_array_length(p_rows) not between 1 and 500 then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('rows', 'out_of_range')));
  end if;
  if not coalesce(p_dry_run, true) then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('business_import:' || p_file_hash, 42));
    select * into j from private.business_import_jobs where file_hash = p_file_hash and not dry_run;
    if found then
      return pg_catalog.jsonb_build_object('job_id', j.id, 'dry_run', false, 'rows', j.rows, 'created', j.created,
                                'skipped_duplicates', j.skipped_duplicates, 'errors', j.errors, 'replayed', true);
    end if;
  end if;
  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);

  for r in select value as row, ordinality as n from pg_catalog.jsonb_array_elements(p_rows) with ordinality loop
    v := r.row; v_rowno := r.n + 1;        -- row 1 is the header
    v_rowerr := '[]'::jsonb;
    v_name  := pg_catalog.btrim(coalesce(v ->> 'display_name', ''));
    v_place := nullif(pg_catalog.btrim(coalesce(v ->> 'google_place_id', '')), '');
    v_pc    := pg_catalog.upper(pg_catalog.regexp_replace(coalesce(v ->> 'postcode', ''), '\s', '', 'g'));
    v_email := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(v ->> 'contact_email', ''))), '');
    v_site  := nullif(pg_catalog.btrim(coalesce(v ->> 'website', '')), '');
    v_phone := nullif(pg_catalog.btrim(coalesce(v ->> 'phone', '')), '');
    v_cat := null; v_type := null; v_lat := null; v_lng := null;

    if pg_catalog.char_length(v_name) not between 2 and 60 then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'display_name', 'message', 'Use 2 to 60 characters.'); end if;
    select c.id into v_cat from public.categories c where c.slug = pg_catalog.lower(pg_catalog.btrim(coalesce(v ->> 'category_slug', '')))::extensions.citext and c.active;
    if v_cat is null then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'category_slug', 'message', 'Unknown category.'); end if;
    begin v_type := coalesce(nullif(pg_catalog.btrim(v ->> 'type'), ''), 'independent')::public.business_type;
    exception when data_exception then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'type', 'message', 'Use independent or chain.'); end;
    if pg_catalog.char_length(pg_catalog.btrim(coalesce(v ->> 'address_line1', ''))) not between 1 and 120 then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'address_line1', 'message', 'Enter the first line of the address.'); end if;
    if pg_catalog.char_length(pg_catalog.btrim(coalesce(v ->> 'town', ''))) not between 1 and 60 then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'town', 'message', 'Enter the town.'); end if;
    if v_pc !~ '^[A-Z]{1,2}[0-9][A-Z0-9]?[0-9][A-Z]{2}$' then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'postcode', 'message', 'Enter a UK postcode.'); end if;
    begin v_lat := (v ->> 'lat')::float8; exception when data_exception then v_lat := null; end;
    begin v_lng := (v ->> 'lng')::float8; exception when data_exception then v_lng := null; end;
    if v_lat is null or v_lat not between -90 and 90 then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'lat', 'message', 'Enter a latitude between -90 and 90.'); end if;
    if v_lng is null or v_lng not between -180 and 180 then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'lng', 'message', 'Enter a longitude between -180 and 180.'); end if;
    if v_phone is not null and v_phone !~ '^\+?[0-9 ()-]{6,20}$' then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'phone', 'message', 'Enter a valid phone number.'); end if;
    if v_site is not null and (pg_catalog.char_length(v_site) > 300 or v_site !~* '^https?://[^\s/$.?#][^\s]*$') then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'website', 'message', 'Enter a full web address.'); end if;
    if v_email is not null and (pg_catalog.char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then v_rowerr := v_rowerr || pg_catalog.jsonb_build_object('row', v_rowno, 'field', 'contact_email', 'message', 'Enter a valid email address.'); end if;
    if pg_catalog.jsonb_array_length(v_rowerr) > 0 then v_errs := v_errs || v_rowerr; continue; end if;

    -- Duplicates (skipped and counted, not errors): Google place id, or name + postcode, in the
    -- database or earlier in this file.
    v_key := private.f_unaccent(pg_catalog.lower(v_name)) || '|' || v_pc;
    if (v_place is not null and (v_place = any (v_places) or exists (
          select 1 from public.branches x where x.google_place_id = v_place and x.deleted_at is null)))
       or v_key = any (v_keys)
       or exists (select 1 from public.businesses bb join public.branches bx on bx.business_id = bb.id
                  where bb.deleted_at is null and bx.deleted_at is null
                    and private.f_unaccent(pg_catalog.lower(bb.display_name)) = private.f_unaccent(pg_catalog.lower(v_name))
                    and pg_catalog.upper(pg_catalog.regexp_replace(bx.postcode, '\s', '', 'g')) = v_pc) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_keys := v_keys || v_key;
    if v_place is not null then v_places := v_places || v_place; end if;

    begin
      insert into public.businesses (display_name, slug, type, category_id, website, phone, home_city_id,
                                     status, owner_confirmed, default_check_method, created_by, submitted_at)
      values (v_name, private.unique_business_slug(v_name), v_type, v_cat, v_site, v_phone, null,
              'pending', false,
              coalesce((private.setting('redeem.default_check_method') #>> '{}')::public.check_method, 'swipe'),
              p_actor, pg_catalog.now())
      returning id into v_biz;
      v_p := private.branch_with_server_city(pg_catalog.jsonb_build_object(
               'name', v_name, 'slug', private.slugify(v_name), 'address_line1', pg_catalog.btrim(v ->> 'address_line1'),
               'town', pg_catalog.btrim(v ->> 'town'), 'postcode', pg_catalog.btrim(v ->> 'postcode'), 'country_code', 'GB',
               'lat', v_lat, 'lng', v_lng, 'phone', v_phone, 'google_place_id', v_place));
      v_br := private.insert_branch(v_biz, v_p, 'pending');
      update public.businesses set home_city_id = nullif(v_p ->> 'city_id', '')::uuid where id = v_biz;
      if coalesce(p_send_claims, false) and v_email is not null then
        perform public.svc_create_invite(p_actor, 'claim_business', v_biz, v_email, '{}', null, 'email');
      end if;
      if coalesce(p_dry_run, true) then raise exception using errcode = 'SDRY0'; end if;
      v_created := v_created + 1;
      v_ids := v_ids || v_biz;
    exception
      when sqlstate 'SDRY0' then
        v_created := v_created + 1;           -- would be created
      when sqlstate 'P0001' then
        if sqlerrm = 'duplicate_place' then
          v_skipped := v_skipped + 1;
        else
          v_errs := v_errs || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row', v_rowno, 'field', '',
                      'message', 'This row could not be created (' || pg_catalog.left(sqlerrm, 40) || ').'));
        end if;
      when others then
        v_errs := v_errs || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('row', v_rowno, 'field', '',
                    'message', 'This row could not be created (' || sqlstate || ').'));
    end;
  end loop;

  insert into private.business_import_jobs (actor_id, file_hash, dry_run, rows, created, skipped_duplicates, errors, business_ids)
  values (p_actor, p_file_hash, coalesce(p_dry_run, true), pg_catalog.jsonb_array_length(p_rows), v_created, v_skipped, v_errs, v_ids)
  returning * into j;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, 'admin', 'admin.business_import', 'private.business_import_jobs', j.id::text,
          pg_catalog.jsonb_build_object('dry_run', j.dry_run, 'rows', j.rows, 'created', j.created,
                             'skipped_duplicates', j.skipped_duplicates, 'errors', pg_catalog.jsonb_array_length(j.errors),
                             'send_claims', coalesce(p_send_claims, false)));
  return pg_catalog.jsonb_build_object('job_id', j.id, 'dry_run', j.dry_run, 'rows', j.rows, 'created', j.created,
                            'skipped_duplicates', j.skipped_duplicates, 'errors', j.errors, 'replayed', false);
end $$;

-- ============================================================
-- BT8. Offers: pause / resume / end, template pause, copy, live edit (BA-20, BP-39, BP-91;
--      Part 2 §9.10–9.13; D63; OQ-GAP-37)
-- ============================================================

-- REPLACES public.set_offer_paused (latest: 0017_service_rpcs.sql:979, same signature). Changes:
--   - Target-state idempotent (safe to retry through PostgREST, CLAUDE.md rule 2): pausing an
--     offer that is already paused, or resuming one already live / scheduled / sold out, returns
--     its status with changed = false and writes nothing.
--   - Staff devices are refused explicitly (D63; scope_editable already refuses them).
--   - Resume of a per-branch offer whose every branch is sold out returns 'sold_out' (was 'live').
--   - Result: { offer_id, business_id, status, changed }.
create or replace function public.set_offer_paused(p_offer uuid, p_paused boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  o        public.offers;
  b        public.businesses;
  v_next   public.content_status;
  v_active int;
begin
  if v_uid is null or private.staff_device_id() is not null then perform private.fail('not_allowed'); end if;
  if p_paused is null then perform private.fail('validation_failed'); end if;
  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if not private.scope_visible(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_found');
  end if;
  if not private.scope_editable(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_allowed');
  end if;

  if p_paused then
    if o.status = 'paused' then
      return pg_catalog.jsonb_build_object('offer_id', o.id, 'business_id', o.business_id, 'status', 'paused', 'changed', false);
    end if;
    if o.status not in ('scheduled', 'live', 'sold_out') then perform private.fail('not_live'); end if;
    v_next := 'paused';
    perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);
    update public.offers set status = 'paused', paused_by = 'business' where id = o.id;
  else
    if o.status in ('scheduled', 'live', 'sold_out') then
      return pg_catalog.jsonb_build_object('offer_id', o.id, 'business_id', o.business_id, 'status', o.status, 'changed', false);
    end if;
    if o.status <> 'paused' then perform private.fail('not_paused'); end if;
    if o.paused_by is distinct from 'business' then perform private.fail('paused_by_stuco'); end if;
    if o.ends_at is not null and o.ends_at <= pg_catalog.now() then perform private.fail('ended'); end if;
    select * into b from public.businesses where id = o.business_id;
    if b.plan = 'free' and not b.plan_exception then
      select pg_catalog.count(*) into v_active from public.offers x
      where x.business_id = o.business_id and x.id <> o.id and x.deleted_at is null
        and x.status in ('awaiting_owner', 'pending_review', 'scheduled', 'live', 'sold_out');
      if v_active >= private.setting_num('plan.free_live_offers', 1) then perform private.fail('plan_limit'); end if;
    end if;
    v_next := case
      when o.starts_at > pg_catalog.now() then 'scheduled'
      when o.quantity_mode = 'shared' and o.total_quantity is not null and o.redeemed_count >= o.total_quantity then 'sold_out'
      when o.quantity_mode = 'per_branch' and not exists (
             select 1 from public.offer_branches ob where ob.offer_id = o.id and ob.sold_out_at is null) then 'sold_out'
      else 'live' end;
    perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);
    update public.offers set status = v_next, paused_by = null where id = o.id;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', case when p_paused then 'offer.pause' else 'offer.resume' end,
          'public.offers', o.id::text, pg_catalog.jsonb_build_object('status', v_next, 'business_id', o.business_id));
  return pg_catalog.jsonb_build_object('offer_id', o.id, 'business_id', o.business_id, 'status', v_next, 'changed', true);
end $$;

-- Punch card template pause / resume (Part 2 §8.5, §9.12; BA-20 rules: owner any branch, manager
-- own branches, staff never). Templates have no start date, so resume returns 'live'.
create or replace function public.set_template_paused(p_template uuid, p_paused boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); t public.punch_card_templates;
begin
  if v_uid is null or private.staff_device_id() is not null then perform private.fail('not_allowed'); end if;
  if p_paused is null then perform private.fail('validation_failed'); end if;
  select * into t from public.punch_card_templates where id = p_template and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if not private.scope_visible(t.business_id, private.template_branch_ids(t.id), t.created_by) then
    perform private.fail('not_found');
  end if;
  if not private.scope_editable(t.business_id, private.template_branch_ids(t.id), t.created_by) then
    perform private.fail('not_allowed');
  end if;
  perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);
  if p_paused then
    if t.status = 'paused' then
      return pg_catalog.jsonb_build_object('template_id', t.id, 'business_id', t.business_id, 'status', 'paused', 'changed', false);
    end if;
    if t.status not in ('scheduled', 'live') then perform private.fail('not_live'); end if;
    update public.punch_card_templates set status = 'paused', paused_by = 'business' where id = t.id;
  else
    if t.status in ('scheduled', 'live') then
      return pg_catalog.jsonb_build_object('template_id', t.id, 'business_id', t.business_id, 'status', t.status, 'changed', false);
    end if;
    if t.status <> 'paused' then perform private.fail('not_paused'); end if;
    if t.paused_by is distinct from 'business' then perform private.fail('paused_by_stuco'); end if;
    if not private.loyalty_active(t.business_id) then perform private.fail('loyalty_off'); end if;
    update public.punch_card_templates set status = 'live', paused_by = null where id = t.id;
  end if;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', case when p_paused then 'template.pause' else 'template.resume' end,
          'public.punch_card_templates', t.id::text,
          pg_catalog.jsonb_build_object('status', case when p_paused then 'paused' else 'live' end, 'business_id', t.business_id));
  return pg_catalog.jsonb_build_object('template_id', t.id, 'business_id', t.business_id,
                            'status', case when p_paused then 'paused' else 'live' end, 'changed', true);
end $$;

-- "Run this again" / "Copy to other branches" (Part 2 §9.11 G5, BP-91). A new draft with the
-- live content and settings, counters reset, no dates carried over. Authenticated RPC through
-- PostgREST, so idempotency is in SQL as for quick_create_offer: p_client_ref (the
-- Idempotency-Key) is required and a retry returns the same draft.
create or replace function public.duplicate_offer(p_offer_id uuid, p_branch_ids uuid[] default null,
                                                  p_client_ref text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  s          public.offers;
  b          public.businesses;
  v_existing public.offers;
  v_allowed  uuid[];
  v_branches uuid[];
  v_id       uuid;
begin
  if v_uid is null or private.staff_device_id() is not null then perform private.fail('not_allowed'); end if;
  if p_client_ref is null or pg_catalog.char_length(p_client_ref) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;
  select * into s from public.offers where id = p_offer_id and deleted_at is null;
  if not found or not private.scope_visible(s.business_id, private.offer_branch_ids(s.id), s.created_by) then
    perform private.fail('not_found');
  end if;
  if not private.can_create_content(s.business_id) then perform private.fail('not_allowed'); end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(s.business_id::text || ':qc:' || p_client_ref, 42));
  select * into v_existing from public.offers where business_id = s.business_id and client_ref = p_client_ref;
  if found then
    if v_existing.created_by is distinct from v_uid then perform private.fail('idempotency_conflict'); end if;
    return private.quick_create_payload(v_existing.id, true);
  end if;

  select * into b from public.businesses where id = s.business_id;
  if b.deleted_at is not null or b.status in ('rejected', 'suspended') then perform private.fail('business_inactive'); end if;
  if not public.svc_hit_rate_limit('duplicate_offer:user:' || v_uid, 30, 3600) then
    perform private.fail('rate_limited');
  end if;

  v_allowed := private.managed_branch_ids(s.business_id, 'content');
  if p_branch_ids is null then
    select coalesce(pg_catalog.array_agg(ob.branch_id), '{}') into v_branches
    from public.offer_branches ob join public.branches br on br.id = ob.branch_id
    where ob.offer_id = s.id and ob.branch_id = any (v_allowed)
      and br.deleted_at is null and br.status in ('pending', 'active');
  else
    select coalesce(pg_catalog.array_agg(distinct x), '{}') into v_branches from pg_catalog.unnest(p_branch_ids) x;
    if not (v_branches <@ v_allowed) or exists (
         select 1 from pg_catalog.unnest(v_branches) x join public.branches br on br.id = x
         where br.status not in ('pending', 'active')) then
      perform private.fail('not_allowed');
    end if;
  end if;
  if pg_catalog.cardinality(v_branches) = 0 then perform private.fail('branch_required'); end if;

  perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);
  perform pg_catalog.set_config('stuco.change_source', 'business', true);
  insert into public.offers (business_id, title, description, image_url, terms, category_id, template_key,
                             audience, age_18_plus, check_method, redemption_mode, allow_swipe, till_code, reveal_only_at_branch, url,
                             quantity_mode, total_quantity, frequency, cooldown_minutes, total_limit, daily_limit,
                             starts_at, ends_at, valid_slots, status, created_by, last_edited_by, client_ref)
  values (s.business_id, s.title, s.description, s.image_url, s.terms, s.category_id, s.template_key,
          s.audience, s.age_18_plus, s.check_method, s.redemption_mode, s.allow_swipe, s.till_code, s.reveal_only_at_branch, s.url,
          s.quantity_mode, s.total_quantity, s.frequency, s.cooldown_minutes, s.total_limit, s.daily_limit,
          pg_catalog.now(), null, s.valid_slots, 'draft', v_uid, v_uid, p_client_ref)
  returning id into v_id;

  insert into public.offer_branches (offer_id, branch_id, quantity, total_limit, daily_limit)
  select v_id, x, src.quantity, src.total_limit, src.daily_limit
  from pg_catalog.unnest(v_branches) x
  left join public.offer_branches src on src.offer_id = s.id and src.branch_id = x;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', 'offer.duplicate', 'public.offers', v_id::text,
          pg_catalog.jsonb_build_object('source_offer_id', s.id, 'business_id', s.business_id, 'branch_count', pg_catalog.cardinality(v_branches)));
  return private.quick_create_payload(v_id, false);
end $$;

-- REPLACES public.submit_live_edit (latest: 0014_rpc_discovery_workflow.sql:813, same signature; offer-live-edit calls it with the caller's JWT).
-- Changes:
--   - Visibility before status: an offer the caller cannot see is not_found; staff refused (D63).
--   - end_now (BA-20): target-state idempotent (already ended → same answer, nothing written);
--     ends_at = greatest(now(), starts_at + 1 s) so ending a scheduled offer no longer breaks the
--     ends_after_start CHECK; a pending live edit is dropped; audit offer.end.
--   - Instant values validated before writing (ends_in_past, ends_before_start, below_redeemed for
--     total_quantity and total_limit, cooldown ≥ 5, limits > 0, frequency, valid_slots), and
--     per-branch limits (below_redeemed instead of a raw CHECK violation); casts that fail are
--     validation_failed, never a raw 22P02 / 23514.
--   - live ↔ sold_out follows the new caps both ways.
--   - Review fields: + redemption_mode (OQ-GAP-82); the would-be row (live + pending + new) must
--     satisfy the code / URL / mode rules now, not at approval; title, description and terms
--     lengths checked now.
--   - Nothing to change → no_changes. The admin:queue broadcast moved to the Edge Function
--     (D75: broadcasts are sent after the RPC returns, never from SQL).
--   - Result: { status, applied, pending_review, version, business_id, branch_ids, status_changed,
--     stock } (stock only when counts or caps changed).
create or replace function public.submit_live_edit(p_offer uuid, p_changes jsonb, p_expected_version int)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  c_instant constant text[] := array['ends_at','total_limit','daily_limit','valid_slots',
                                     'frequency','cooldown_minutes','total_quantity'];
  c_review  constant text[] := array['title','description','image_url','terms','category_id','audience',
                                     'age_18_plus','check_method','allow_swipe','redemption_mode','till_code',
                                     'reveal_only_at_branch','url'];
  v_changes jsonb := coalesce(p_changes, '{}'::jsonb);
  o         public.offers;
  v_keys    text[];
  v_inst    jsonb;
  v_rev     jsonb;
  v_bls     jsonb;
  bl        jsonb;
  v_blid    uuid;
  v_q       int; v_tl int; v_dl int;
  v_end     timestamptz;
  v_int     int;
  v_cand    jsonb;
  v_method  text;
  v_mode    text;
  v_fields  jsonb := '{}'::jsonb;
  v_has_cap boolean;
  v_status  public.content_status;
  v_stock   boolean := false;
  v_ver     int;
begin
  if v_uid is null or private.staff_device_id() is not null then perform private.fail('not_allowed'); end if;
  if pg_catalog.jsonb_typeof(v_changes) <> 'object' then perform private.fail('validation_failed'); end if;
  v_keys := array(select pg_catalog.jsonb_object_keys(v_changes - 'branch_limits' - 'end_now'));
  if not v_keys <@ (c_instant || c_review) then perform private.fail('field_not_editable'); end if;

  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found or not private.scope_visible(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_found');
  end if;
  if not private.scope_editable(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_allowed');
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'business_user', true);
  perform pg_catalog.set_config('stuco.change_source', 'business', true);

  -- End now (BA-20).
  if v_changes -> 'end_now' = 'true'::jsonb then
    if o.status = 'ended' then
      return pg_catalog.jsonb_build_object('status', 'ended', 'applied', '[]'::jsonb, 'pending_review', '[]'::jsonb,
        'version', o.version, 'business_id', o.business_id, 'branch_ids', pg_catalog.to_jsonb(private.offer_branch_ids(o.id)),
        'status_changed', false, 'stock', null);
    end if;
    if o.status not in ('scheduled', 'live', 'sold_out', 'paused') then perform private.fail('not_live'); end if;
    if p_expected_version is not null and o.version <> p_expected_version then
      perform private.fail('version_conflict', pg_catalog.jsonb_build_object('current_version', o.version));
    end if;
    update public.offers
       set ends_at = greatest(pg_catalog.now(), o.starts_at + interval '1 second'), status = 'ended',
           pending_changes = null, pending_submitted_at = null, last_edited_by = v_uid
     where id = o.id returning version into v_ver;
    insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after)
    values (v_uid, 'business_user', 'offer.end', 'public.offers', o.id::text,
            pg_catalog.jsonb_build_object('status', o.status), pg_catalog.jsonb_build_object('status', 'ended', 'business_id', o.business_id));
    return pg_catalog.jsonb_build_object('status', 'ended', 'applied', '["end_now"]'::jsonb, 'pending_review', '[]'::jsonb,
      'version', v_ver, 'business_id', o.business_id, 'branch_ids', pg_catalog.to_jsonb(private.offer_branch_ids(o.id)),
      'status_changed', true, 'stock', null);
  elsif v_changes ? 'end_now' and v_changes -> 'end_now' not in ('false'::jsonb, 'null'::jsonb) then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('end_now', 'invalid')));
  end if;

  if o.status not in ('scheduled', 'live', 'sold_out', 'paused') then perform private.fail('not_live'); end if;
  if p_expected_version is not null and o.version <> p_expected_version then
    perform private.fail('version_conflict', pg_catalog.jsonb_build_object('current_version', o.version));
  end if;

  v_inst := private.jsonb_pick(v_changes, c_instant);
  v_rev  := private.jsonb_pick(v_changes, c_review);
  v_bls  := coalesce(v_changes -> 'branch_limits', '[]'::jsonb);
  if pg_catalog.jsonb_typeof(v_bls) <> 'array' then perform private.fail('validation_failed', '{"fields":{"branch_limits":"invalid"}}'); end if;
  if v_inst = '{}'::jsonb and v_rev = '{}'::jsonb and pg_catalog.jsonb_array_length(v_bls) = 0 then perform private.fail('no_changes'); end if;

  -- Instant values: typed and checked before anything is written.
  begin
    if v_inst ? 'ends_at' and pg_catalog.jsonb_typeof(v_inst -> 'ends_at') <> 'null' then
      v_end := (v_inst ->> 'ends_at')::timestamptz;
    end if;
    if v_inst ? 'frequency' then perform (v_inst ->> 'frequency')::public.use_frequency; end if;
    if v_inst ? 'cooldown_minutes' then
      v_int := (v_inst ->> 'cooldown_minutes')::int;
      if v_int is null or v_int < 5 then v_fields := v_fields || '{"cooldown_minutes":"out_of_range"}'; end if;
    end if;
    if v_inst ? 'daily_limit' and pg_catalog.jsonb_typeof(v_inst -> 'daily_limit') <> 'null' and (v_inst ->> 'daily_limit')::int < 1 then
      v_fields := v_fields || '{"daily_limit":"out_of_range"}';
    end if;
    if v_inst ? 'total_limit' and pg_catalog.jsonb_typeof(v_inst -> 'total_limit') <> 'null' then
      v_int := (v_inst ->> 'total_limit')::int;
      if v_int < 1 then v_fields := v_fields || '{"total_limit":"out_of_range"}';
      elsif v_int < o.redeemed_count then perform private.fail('below_redeemed'); end if;
    end if;
    if v_inst ? 'total_quantity' and pg_catalog.jsonb_typeof(v_inst -> 'total_quantity') <> 'null' then
      v_int := (v_inst ->> 'total_quantity')::int;
      if v_int < 1 then v_fields := v_fields || '{"total_quantity":"out_of_range"}';
      elsif o.quantity_mode = 'per_branch' then v_fields := v_fields || '{"total_quantity":"shared_only"}';   -- review fix
      elsif v_int < o.redeemed_count then perform private.fail('below_redeemed'); end if;
    end if;
    if v_rev <> '{}'::jsonb then perform pg_catalog.jsonb_populate_record(null::public.offers, v_rev); end if;
  exception when data_exception then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('changes', 'invalid')));
  end;
  if v_inst ? 'valid_slots' and not private.valid_slots_ok(v_inst -> 'valid_slots') then
    v_fields := v_fields || '{"valid_slots":"invalid"}';
  end if;
  if v_fields <> '{}'::jsonb then perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', v_fields)); end if;
  if v_end is not null and v_end <= pg_catalog.now() then perform private.fail('ends_in_past'); end if;
  if v_end is not null and v_end <= o.starts_at then perform private.fail('ends_before_start'); end if;

  -- Review values: the would-be row (live + pending + this edit) must be consistent now.
  if v_rev <> '{}'::jsonb then
    v_cand := pg_catalog.to_jsonb(o) || coalesce(o.pending_changes, '{}'::jsonb) || v_rev;
    v_method := v_cand ->> 'check_method';
    if v_rev ? 'title' and pg_catalog.char_length(coalesce(v_rev ->> 'title', '')) not between 5 and 60 then v_fields := v_fields || '{"title":"out_of_range"}'; end if;
    if v_rev ? 'description' and pg_catalog.char_length(coalesce(v_rev ->> 'description', '')) not between 20 and 500 then v_fields := v_fields || '{"description":"out_of_range"}'; end if;
    if v_rev ? 'terms' and pg_catalog.char_length(coalesce(v_rev ->> 'terms', '')) > 1000 then v_fields := v_fields || '{"terms":"out_of_range"}'; end if;
    if v_rev ? 'image_url' and coalesce(v_rev ->> 'image_url', '') !~* '^https://' then v_fields := v_fields || '{"image_url":"invalid"}'; end if;
    if v_method in ('till_code', 'online_code') and pg_catalog.char_length(coalesce(v_cand ->> 'till_code', '')) not between 3 and 30 then
      v_fields := v_fields || '{"till_code":"required"}';
    end if;
    if v_method = 'online_link' and coalesce(v_cand ->> 'url', '') !~* '^https://' then v_fields := v_fields || '{"url":"required"}'; end if;
    -- redemption_mode (OQ-GAP-82): only an explicitly chosen mode (this edit or the pending one) is
    -- checked against the would-be method; a method-only change derives the mode on approval
    -- (redemption's sync_redemption_mode trigger).
    v_mode := coalesce(v_rev ->> 'redemption_mode', o.pending_changes ->> 'redemption_mode');
    if v_mode is not null
       and ((v_mode = 'code') is distinct from (coalesce(v_method, '') in ('till_code', 'online_link', 'online_code'))
            or (v_method = 'offer_scan' and v_mode in ('swipe', 'both')
                and (v_rev ? 'check_method' or coalesce(o.pending_changes, '{}'::jsonb) ? 'check_method'))) then
      v_fields := v_fields || '{"redemption_mode":"inconsistent"}';
    end if;
    if v_fields <> '{}'::jsonb then perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', v_fields)); end if;
  end if;

  if v_inst <> '{}'::jsonb then
    perform private.update_from_json('offer', o.id, v_inst, pg_catalog.format('last_edited_by = %L', v_uid));
    v_stock := v_inst ?| array['total_quantity', 'total_limit'];
  end if;

  -- Per-branch quantities and limits, only for branches in the caller's scope.
  for bl in select * from pg_catalog.jsonb_array_elements(v_bls) loop
    begin
      v_blid := (bl ->> 'branch_id')::uuid;
      v_q  := case when bl ? 'quantity' then (bl ->> 'quantity')::int end;
      v_tl := case when bl ? 'total_limit' then (bl ->> 'total_limit')::int end;
      v_dl := case when bl ? 'daily_limit' then (bl ->> 'daily_limit')::int end;
    exception when data_exception then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('branch_limits', 'invalid')));
    end;
    if v_blid is null or coalesce(v_q, 1) < 1 or coalesce(v_tl, 1) < 1 or coalesce(v_dl, 1) < 1 then
      perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('branch_limits', 'out_of_range')));
    end if;
    if not private.can_manage_branch(v_blid, 'content') then perform private.fail('not_allowed'); end if;
    if exists (select 1 from public.offer_branches ob where ob.offer_id = o.id and ob.branch_id = v_blid
               and ((v_q is not null and v_q < ob.redeemed_count) or (v_tl is not null and v_tl < ob.redeemed_count))) then
      perform private.fail('below_redeemed');
    end if;
    update public.offer_branches ob
       set quantity    = case when bl ? 'quantity' then v_q else ob.quantity end,
           total_limit = case when bl ? 'total_limit' then v_tl else ob.total_limit end,
           daily_limit = case when bl ? 'daily_limit' then v_dl else ob.daily_limit end
     where ob.offer_id = o.id and ob.branch_id = v_blid;
    if not found then perform private.fail('not_at_branch'); end if;
    update public.offer_branches ob
       set sold_out_at = case
             when (ob.quantity is null or ob.redeemed_count < ob.quantity)
              and (ob.total_limit is null or ob.redeemed_count < ob.total_limit) then null
             else coalesce(ob.sold_out_at, pg_catalog.now()) end
     where ob.offer_id = o.id and ob.branch_id = v_blid;
    v_stock := true;
  end loop;

  -- live ↔ sold_out follows the new caps.
  select (o2.quantity_mode = 'shared' and (o2.total_quantity is null or o2.redeemed_count < o2.total_quantity)
          and (o2.total_limit is null or o2.redeemed_count < o2.total_limit))
      or (o2.quantity_mode = 'per_branch' and exists (
            select 1 from public.offer_branches ob where ob.offer_id = o2.id and ob.sold_out_at is null))
    into v_has_cap from public.offers o2 where o2.id = o.id;
  if o.status = 'sold_out' and v_has_cap then
    update public.offers set status = 'live' where id = o.id;
  elsif o.status = 'live' and not v_has_cap then
    update public.offers set status = 'sold_out' where id = o.id;
  end if;

  if v_rev <> '{}'::jsonb then
    update public.offers
       set pending_changes = coalesce(pending_changes, '{}'::jsonb) || v_rev,
           pending_submitted_at = pg_catalog.now(), last_edited_by = v_uid
     where id = o.id;
  end if;

  select status, version into v_status, v_ver from public.offers where id = o.id;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', 'offer.live_edit', 'public.offers', o.id::text,
          pg_catalog.jsonb_build_object('business_id', o.business_id,
                             'applied', pg_catalog.to_jsonb(array(select pg_catalog.jsonb_object_keys(v_inst))),
                             'pending_review', pg_catalog.to_jsonb(array(select pg_catalog.jsonb_object_keys(v_rev))),
                             'branch_limits', pg_catalog.jsonb_array_length(v_bls), 'status', v_status));
  return pg_catalog.jsonb_build_object(
    'status', v_status,
    'applied', pg_catalog.to_jsonb(array(select pg_catalog.jsonb_object_keys(v_inst))
                        || case when pg_catalog.jsonb_array_length(v_bls) > 0 then array['branch_limits'] else '{}'::text[] end),
    'pending_review', pg_catalog.to_jsonb(array(select pg_catalog.jsonb_object_keys(v_rev))),
    'version', v_ver, 'business_id', o.business_id,
    'branch_ids', pg_catalog.to_jsonb(private.offer_branch_ids(o.id)),
    'status_changed', v_status <> o.status,
    'stock', case when v_stock or v_status <> o.status then private.offer_stock(o.id) end);
end $$;

-- ============================================================
-- BT9. Page loaders (Part 1 §5.6; OQ-GAP-37; STU-39, STU-40, STU-71; F35)
-- anon + authenticated, read-only. Built on the public views (never till_code, url,
-- pending_changes or url_template). Hidden or missing content is not_found.
-- ============================================================
create or replace function public.get_offer_detail(p_offer_id uuid, p_branch_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v        record;
  o        record;
  b        record;
  v_branch uuid;
  v_mode   text;
begin
  select * into v from private.viewer_ctx();
  select * into o from public.v_public_offers x where x.id = p_offer_id;
  if not found then perform private.fail('not_found'); end if;
  -- Review fix (D60, F04, F12): an 18+ offer is hidden from guests and anyone under 18, as in
  -- page_offer_cards, compute_feed and search_offers. not_found never reveals that it exists.
  if o.age_18_plus and not coalesce(v.adult, false) then perform private.fail('not_found'); end if;
  select * into b from public.v_public_businesses x where x.id = o.business_id;
  if p_branch_id is not null and exists (select 1 from public.v_public_offer_branches ob
                                         where ob.offer_id = o.id and ob.branch_id = p_branch_id) then
    v_branch := p_branch_id;
  end if;
  -- offers.redemption_mode (redemption section of 0022), read from the table (the offer is
  -- already known to be public through v_public_offers).
  select x.redemption_mode::text into v_mode from public.offers x where x.id = o.id;

  return pg_catalog.jsonb_build_object(
    'offer', pg_catalog.jsonb_build_object(
      'id', o.id, 'business_id', o.business_id, 'title', o.title, 'description', o.description,
      'image_url', o.image_url, 'terms', o.terms, 'category_id', o.category_id, 'audience', o.audience,
      'age_18_plus', o.age_18_plus, 'check_method', o.check_method, 'redemption_mode', v_mode,
      'reveal_only_at_branch', o.reveal_only_at_branch, 'is_online', o.is_online,
      'has_code', o.check_method in ('till_code', 'online_code'),
      'quantity_mode', o.quantity_mode, 'total_quantity', o.total_quantity,
      'left', case when o.quantity_mode = 'shared' then o.left_shared
                   else (select ob.left_branch from public.v_public_offer_branches ob
                         where ob.offer_id = o.id and ob.branch_id = v_branch) end,
      'sold_out', o.status = 'sold_out' or coalesce((select ob.sold_out from public.v_public_offer_branches ob
                                                     where ob.offer_id = o.id and ob.branch_id = v_branch), false),
      'frequency', o.frequency, 'cooldown_minutes', o.cooldown_minutes, 'starts_at', o.starts_at,
      'ends_at', o.ends_at, 'valid_slots', o.valid_slots, 'status', o.status, 'editors_pick', o.editors_pick,
      'locked', o.audience = 'students_only' and not v.verified),
    'branches', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'branch_id', br.id, 'name', br.name, 'slug', br.slug, 'address_line1', br.address_line1,
               'town', br.town, 'postcode', br.postcode, 'lat', br.lat, 'lng', br.lng,
               'left', ob.left_branch, 'sold_out', ob.sold_out,
               'open_now', private.offer_valid_at(o.valid_slots, br.opening_hours, br.holiday_closures,
                                                  pg_catalog.now() at time zone br.timezone)) order by br.name)
      from public.v_public_offer_branches ob join public.v_public_branches br on br.id = ob.branch_id
      where ob.offer_id = o.id), '[]'::jsonb),
    'business', pg_catalog.jsonb_build_object('id', b.id, 'display_name', b.display_name, 'slug', b.slug,
                                   'logo_url', b.logo_url, 'category_id', b.category_id,
                                   'single_location', b.branch_count = 1),
    'branch_id', v_branch,
    'state', case when v.uid is null then pg_catalog.jsonb_build_object('blocked_reason', 'sign_in_required')
                  else public.get_offer_state(o.id, v_branch) end,
    'saved', v.uid is not null and exists (select 1 from public.favourites f where f.user_id = v.uid and f.offer_id = o.id));
end $$;

-- Offer cards for a business, optionally only those valid at one branch (shared by both pages).
create or replace function private.page_offer_cards(p_business uuid, p_branch uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with v as (select * from private.viewer_ctx()),
  act as (select br.* from public.v_public_branches br where br.business_id = p_business),
  cand as (
    select o.*, b.display_name as business_name, b.slug::text as business_slug, b.logo_url,
           (select pg_catalog.array_agg(ob.branch_id order by ob.branch_id) from public.v_public_offer_branches ob
             where ob.offer_id = o.id) as branch_ids,
           (select ob.left_branch from public.v_public_offer_branches ob where ob.offer_id = o.id and ob.branch_id = p_branch) as left_here,
           (select ob.sold_out from public.v_public_offer_branches ob where ob.offer_id = o.id and ob.branch_id = p_branch) as sold_here
    from public.v_public_offers o join public.v_public_businesses b on b.id = o.business_id
    where o.business_id = p_business
      and (p_branch is null or exists (select 1 from public.v_public_offer_branches ob where ob.offer_id = o.id and ob.branch_id = p_branch)))
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'id', c.id, 'business_id', c.business_id, 'business_name', c.business_name,
           'business_slug', c.business_slug, 'logo_url', c.logo_url, 'branch_id', p_branch,
           'title', c.title, 'image_url', c.image_url, 'audience', c.audience, 'check_method', c.check_method,
           'redemption_mode', c.redemption_mode,
           'frequency', c.frequency, 'starts_at', c.starts_at, 'ends_at', c.ends_at,
           'left', case when c.quantity_mode = 'shared' then c.left_shared else c.left_here end,
           'sold_out', c.status = 'sold_out' or coalesce(c.sold_here, false),
           'locked', c.audience = 'students_only' and not v.verified,
           'open_now', case when p_branch is not null then (select private.offer_valid_at(c.valid_slots, a.opening_hours,
                         a.holiday_closures, pg_catalog.now() at time zone a.timezone) from act a where a.id = p_branch) end,
           'first_visit_used', c.frequency = 'first_visit' and v.uid is not null and exists (
              select 1 from public.redemptions r where r.user_id = v.uid and r.business_id = c.business_id and r.reversed_at is null),
           'distance_m', null, 'editors_pick', c.editors_pick,
           'branch_ids', pg_catalog.to_jsonb(coalesce(c.branch_ids, '{}'::uuid[])),
           'all_branches', coalesce(c.branch_ids, '{}'::uuid[]) @> (select coalesce(pg_catalog.array_agg(a.id), '{}'::uuid[]) from act a))
         order by c.editors_pick desc, c.featured_weight desc, c.starts_at desc), '[]'::jsonb)
  from cand c cross join v
  where (not c.age_18_plus or v.adult) and (c.audience = 'everyone' or v.show_student)
$$;

-- Punch cards of a business valid at a branch (or everywhere when p_branch is null), with the
-- caller's progress. Only while Loyalty is active (D26–D31).
create or replace function private.page_punch_cards(p_business uuid, p_branch uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'template_id', t.id, 'title', t.title, 'stamps_required', t.stamps_required,
           'reward_text', t.reward_text, 'audience', t.audience,
           'my_card', (select pg_catalog.jsonb_build_object('card_id', c.id, 'stamps', c.stamps_count, 'status', c.status)
                       from public.punch_cards c where c.template_id = t.id and c.user_id = (select auth.uid())
                         and c.status in ('active', 'reward_ready', 'frozen')
                       order by c.created_at desc limit 1)) order by t.created_at), '[]'::jsonb)
  from public.punch_card_templates t
  where t.business_id = p_business and t.deleted_at is null and t.status = 'live'
    and private.loyalty_active(p_business)
    and (case when p_branch is not null then p_branch = any (private.template_branch_ids(t.id))
              else private.template_branch_ids(t.id) @> (select coalesce(pg_catalog.array_agg(br.id), '{}'::uuid[])
                     from public.v_public_branches br where br.business_id = p_business) end)
$$;

create or replace function public.get_brand_page(p_brand_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b record; v_uid uuid := (select auth.uid());
begin
  select * into b from public.v_public_businesses x where pg_catalog.lower(x.slug::text) = pg_catalog.lower(pg_catalog.btrim(coalesce(p_brand_slug, '')));
  if not found then perform private.fail('not_found'); end if;
  return pg_catalog.jsonb_build_object(
    'brand', pg_catalog.jsonb_build_object('id', b.id, 'display_name', b.display_name, 'slug', b.slug, 'type', b.type,
      'category_id', b.category_id, 'tags', b.tags, 'description', b.description, 'logo_url', b.logo_url,
      'banner_url', b.banner_url, 'website', b.website, 'instagram', b.instagram, 'tiktok', b.tiktok,
      'phone', b.phone, 'home_city_id', b.home_city_id),
    'single_location', b.branch_count = 1,
    'branches', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', br.id, 'name', br.name, 'slug', br.slug, 'address_line1', br.address_line1, 'address_line2', br.address_line2,
        'town', br.town, 'postcode', br.postcode, 'city_id', br.city_id, 'lat', br.lat, 'lng', br.lng,
        'phone', br.phone, 'opening_hours', br.opening_hours, 'short_description', br.short_description,
        'open_now', private.offer_valid_at('[]'::jsonb, br.opening_hours, br.holiday_closures, pg_catalog.now() at time zone br.timezone))
        order by br.name) from public.v_public_branches br where br.business_id = b.id), '[]'::jsonb),
    'offers', private.page_offer_cards(b.id, null),
    'punch_cards', private.page_punch_cards(b.id, null),
    'follow', pg_catalog.jsonb_build_object(
      'brand', v_uid is not null and exists (select 1 from public.follows f where f.user_id = v_uid and f.business_id = b.id and f.branch_id is null),
      'branch_ids', coalesce((select pg_catalog.jsonb_agg(f.branch_id) from public.follows f
                              where f.user_id = v_uid and f.business_id = b.id and f.branch_id is not null), '[]'::jsonb)));
end $$;

create or replace function public.get_branch_page(p_brand_slug text, p_branch_slug text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare br record; b record; v_uid uuid := (select auth.uid());
begin
  select * into br from public.v_public_branches x
  where pg_catalog.lower(x.business_slug::text) = pg_catalog.lower(pg_catalog.btrim(coalesce(p_brand_slug, '')))
    and pg_catalog.lower(x.slug::text) = pg_catalog.lower(pg_catalog.btrim(coalesce(p_branch_slug, '')));
  if not found then perform private.fail('not_found'); end if;
  select * into b from public.v_public_businesses x where x.id = br.business_id;
  return pg_catalog.jsonb_build_object(
    'brand', pg_catalog.jsonb_build_object('id', b.id, 'display_name', b.display_name, 'slug', b.slug, 'logo_url', b.logo_url,
      'description', b.description, 'website', b.website, 'category_id', b.category_id,
      'single_location', b.branch_count = 1),
    'branch', pg_catalog.jsonb_build_object('id', br.id, 'name', br.name, 'slug', br.slug, 'address_line1', br.address_line1,
      'address_line2', br.address_line2, 'town', br.town, 'postcode', br.postcode, 'city_id', br.city_id,
      'lat', br.lat, 'lng', br.lng, 'radius_m', br.radius_m, 'timezone', br.timezone,
      'opening_hours', br.opening_hours, 'holiday_closures', br.holiday_closures, 'phone', br.phone,
      'instagram', br.instagram, 'banner_url', br.banner_url, 'short_description', br.short_description,
      'open_now', private.offer_valid_at('[]'::jsonb, br.opening_hours, br.holiday_closures, pg_catalog.now() at time zone br.timezone)),
    'offers', private.page_offer_cards(b.id, br.id),
    'punch_cards', private.page_punch_cards(b.id, br.id),
    'events', case when private.flag_on('events_tab') then coalesce((
        select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', e.id, 'title', e.title, 'image_url', e.image_url, 'badge', e.badge,
                                            'starts_at', e.starts_at, 'ends_at', e.ends_at) order by e.starts_at)
        from public.v_public_events e
        where exists (select 1 from public.event_branches eb where eb.event_id = e.id and eb.branch_id = br.id)), '[]'::jsonb)
      else '[]'::jsonb end,
    'follow', pg_catalog.jsonb_build_object(
      'brand', v_uid is not null and exists (select 1 from public.follows f where f.user_id = v_uid and f.business_id = b.id and f.branch_id is null),
      'branch', v_uid is not null and exists (select 1 from public.follows f where f.user_id = v_uid and f.business_id = b.id and f.branch_id = br.id)));
end $$;


-- ============================================================
-- BT12. ADM-27 ownership check clearing (gap G4, integration §9.4; D64, OQ-GAP-58)
-- A WhatsApp claim accepted with another (or no) email sets businesses.ownership_check_required;
-- an admin (super_admin or sales, aal2 through private.is_admin) clears it after checking
-- ownership by one of the listed methods. Target-state idempotent: a business that is not flagged
-- returns changed = false and writes nothing. Audit records the method and reason only.
-- ============================================================
create or replace function public.admin_mark_owner_verified(p_business uuid, p_method text, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.businesses;
begin
  if not private.is_admin('{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  if p_method is null or p_method not in ('phone_callback', 'companies_house', 'proof_of_trading', 'in_person') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', pg_catalog.jsonb_build_object('method', 'invalid')));
  end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  select * into b from public.businesses where id = p_business and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if not b.ownership_check_required then
    return pg_catalog.jsonb_build_object('business_id', p_business, 'changed', false);
  end if;
  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  update public.businesses set ownership_check_required = false, ownership_check_reason = null where id = p_business;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason, request_id)
  values ((select auth.uid()), 'admin', 'admin.owner_verified', 'public.businesses', p_business::text,
          pg_catalog.jsonb_build_object('method', p_method), pg_catalog.left(pg_catalog.btrim(p_reason), 300),
          private.current_request_id());
  return pg_catalog.jsonb_build_object('business_id', p_business, 'changed', true);
end $$;

-- ============================================================
-- 33_admin_city_ops — functions phase (Stage G cluster `admin-city-ops`)
-- Design: Stage G admin and city operations stream (ADR-020) with ACO-C1..C8, R1, R3, R5, §9.5.
-- Every function: set search_path = '', schema-qualified identifiers, catalogued error codes only,
-- no private.broadcast / realtime.send (R5; pg_cron jobs use the cron-infra relay, R3).
-- Grants for everything here are in 93_admin_city_ops.sql.
-- ============================================================

-- ---------- A. Request id helper + audit trigger (founder decisions §4, OQ-GAP-48) ----------
-- The x-request-id header is kept only when it is a UUID (any version), lower-cased. Anything
-- else (free text, an email pasted by a client, an over-long value) is dropped, never stored.
-- Not SECURITY DEFINER; revoked from clients (called by definer functions only).
create or replace function private.current_request_id()
returns text language sql stable set search_path = '' as $$
  select case when x.h ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              then pg_catalog.lower(x.h) end
  from (select nullif(pg_catalog.current_setting('request.headers', true), '')::json ->> 'x-request-id' as h) x
$$;

-- REPLACES private.tg_audit() (latest: 0009_messaging_audit.sql:242). Changes: request_id goes
-- through private.current_request_id() (UUID or null) instead of the raw x-request-id header;
-- built-ins schema-qualified. Everything else identical.
create or replace function private.tg_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then pg_catalog.to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then pg_catalog.to_jsonb(new) end;
  v_before jsonb;
  v_after  jsonb;
begin
  if tg_op = 'UPDATE' then
    select pg_catalog.jsonb_object_agg(e.key, v_old -> e.key), pg_catalog.jsonb_object_agg(e.key, e.value)
      into v_before, v_after
    from pg_catalog.jsonb_each(v_new) e
    where e.value is distinct from (v_old -> e.key)
      and e.key not in ('updated_at', 'version', 'search_tsv', 'last_seen_at');
    if v_after is null then return null; end if;      -- nothing meaningful changed
  else
    v_before := v_old; v_after := v_new;
  end if;

  if tg_nargs > 0 then
    select pg_catalog.jsonb_object_agg(e.key, case when e.key = any (tg_argv) and e.value <> 'null'::jsonb
                                        then pg_catalog.to_jsonb('[redacted]'::text) else e.value end)
      into v_before from pg_catalog.jsonb_each(v_before) e;
    select pg_catalog.jsonb_object_agg(e.key, case when e.key = any (tg_argv) and e.value <> 'null'::jsonb
                                        then pg_catalog.to_jsonb('[redacted]'::text) else e.value end)
      into v_after from pg_catalog.jsonb_each(v_after) e;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason, request_id)
  values (
    (select auth.uid()),
    private.current_actor_type(),
    pg_catalog.lower(tg_op),
    tg_table_schema || '.' || tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key', v_new ->> 'user_id', v_old ->> 'user_id'),
    v_before, v_after,
    nullif(pg_catalog.current_setting('stuco.change_reason', true), ''),
    private.current_request_id()                       -- 0022: UUID only (was the raw header)
  );
  return null;   -- AFTER trigger
end $$;

-- ---------- B. P1b gates (OQ-SCOPE-23, ruling R1) ----------

-- REPLACES private.job_partner_budget_expiry() (latest: 0015_cron.sql:588). Changes: INF-48 is
-- P1b, so the job returns {"skipped":true,"reason":"flag_off"} and changes nothing while flag
-- partner_budget_expiry is off; built-ins schema-qualified. Rest identical.
create or replace function private.job_partner_budget_expiry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m_max int := private.setting_num('partner.budget_queue_max_months', 12)::int;
  v_partners uuid[]; v_earn int; v_part int;
begin
  if not private.flag_on('partner_budget_expiry') then
    return pg_catalog.jsonb_build_object('skipped', true, 'reason', 'flag_off');
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'system', true);

  with x as (
    update public.partner_earnings
       set status = 'expired_converted', converted_at = pg_catalog.now()
     where status = 'held' and held_reason = 'budget'
       and hold_until < pg_catalog.now() - pg_catalog.make_interval(months => m_max)
    returning partner_id)
  select pg_catalog.count(*)::int, coalesce(pg_catalog.array_agg(distinct x.partner_id), '{}')
    into v_earn, v_partners from x;

  update public.partners set priority_noncash_reward = true
   where id = any (v_partners) and priority_noncash_reward = false;
  get diagnostics v_part = row_count;

  return pg_catalog.jsonb_build_object('earnings_converted', v_earn, 'partners_flagged', v_part);
end $$;

-- REPLACES private.job_guarantee_check() (latest: 0015_cron.sql:436). Changes: ADM-47 is P1b
-- (the Guarantee is calculated by hand at launch), so before the city loop the job returns
-- {"skipped":true,"reason":"flag_off"} while flag guarantee_automation is off: nothing is
-- checked, guarantee_applied_at is not set and cron-dispatch is never called. Built-ins
-- schema-qualified. Rest identical.
create or replace function private.job_guarantee_check()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c record; v_target int; v_count int; v_missed int := 0; v_met int := 0;
begin
  if not private.flag_on('guarantee_automation') then
    return pg_catalog.jsonb_build_object('skipped', true, 'reason', 'flag_off');
  end if;

  for c in
    select * from public.cities
    where status = 'live' and guarantee_deadline <= pg_catalog.now() and guarantee_applied_at is null
    for update
  loop
    v_target := coalesce(c.guarantee_target,
      least(private.setting_num('guarantee.students', 2000)::int,
            pg_catalog.ceil(coalesce(c.student_population, 25000) * private.setting_num('guarantee.pct', 8) / 100)::int));

    -- Verified students whose university is in this city, verification still valid.
    select pg_catalog.count(distinct p.id) into v_count
    from public.profiles p
    join public.universities u on u.id = p.university_id and u.city_id = c.id
    join public.verifications v on v.user_id = p.id and v.status = 'verified'
                               and (v.expires_at is null or v.expires_at > pg_catalog.now())
    where p.status = 'active';

    update public.cities set guarantee_applied_at = pg_catalog.now() where id = c.id;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'guarantee.checked', 'public.cities', c.id::text,
            pg_catalog.jsonb_build_object('target', v_target, 'verified', v_count, 'met', v_count >= v_target));

    if v_count < v_target then
      v_missed := v_missed + 1;
      perform private.call_edge('cron-dispatch', pg_catalog.jsonb_build_object('job', 'guarantee_extend', 'city_id', c.id));
    else
      v_met := v_met + 1;
    end if;
  end loop;
  return pg_catalog.jsonb_build_object('missed', v_missed, 'met', v_met);
end $$;

-- ---------- C. City launch date (D28, OQ-GAP-16, ADM-31) ----------

-- launch_at and published_launch_history change only through admin_set_city_launch_date
-- (API Part 3 §11.6: "A direct PATCH cities.launch_at is not the path"). An INSERT with a date and
-- an empty history seeds the first entry. Not SECURITY DEFINER; raises directly (like
-- private.tg_lock_student_population), so it needs no private.fail call.
create or replace function private.tg_guard_city_launch_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.launch_at is not null and new.published_launch_history = '[]'::jsonb then
      new.published_launch_history := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'launch_at', pg_catalog.to_char(new.launch_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'published_at', pg_catalog.to_char(pg_catalog.now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));
    end if;
    return new;
  end if;
  if (new.launch_at is distinct from old.launch_at
      or new.published_launch_history is distinct from old.published_launch_history)
     and coalesce(pg_catalog.current_setting('stuco.city_launch_rpc', true), '') <> 'on' then
    raise exception using message = 'not_allowed', errcode = 'P0001',
      detail = '{"reason":"use_admin_set_city_launch_date"}';
  end if;
  return new;
end $$;
drop trigger if exists guard_city_launch_at on public.cities;
create trigger guard_city_launch_at before insert or update on public.cities
  for each row execute function private.tg_guard_city_launch_at();

-- ADM-31 / D28 / founder §2.10: move a city's launch date. aal2 super_admin or sales. Shifts
-- every Founding Partner Year 1 in the city, the Guarantee Date, appends the public history
-- (dates only), queues Stripe renewal-schedule moves for billing-sync, raises/clears D28 refund
-- flags and writes one audit row. The same date again is a safe no-op that re-queues failed
-- schedule moves. No broadcast, no notification (OQ-GAP-89).
create or replace function public.admin_set_city_launch_date(p_city uuid, p_launch_at timestamptz, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  c          public.cities;
  v_new      timestamptz;
  v_old      timestamptz;
  v_reason   text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  d_refund   int := private.setting_num('fp.launch_delay_refund_days', 60)::int;
  d_close    int := private.setting_num('fp.launch_delay_refund_close_days', 14)::int;
  m_guar     int := private.setting_num('guarantee.months', 6)::int;
  v_deadline timestamptz;
  v_hist     jsonb;
  v_shifted  int := 0; v_queued int := 0; v_raised int := 0; v_cleared int := 0; v_requeued int := 0;
begin
  if not private.is_admin('{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  if p_city is null or p_launch_at is null then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('field', 'launch_at'));
  end if;
  if v_reason is null or pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  v_new := pg_catalog.date_trunc('second', p_launch_at);

  select * into c from public.cities where id = p_city for update;   -- serialises with svc_apply_founding_partner
  if not found then perform private.fail('not_found'); end if;
  v_old := c.launch_at;

  -- Same date again: a safe no-op (retry), which also re-queues schedule moves that failed. The
  -- re-queue bumps generation, so billing-sync sends a fresh Stripe idempotency key rather than
  -- replaying a cached failure (the body is rebuilt from Stripe's current state and read back).
  if v_old is not distinct from v_new then
    update private.billing_schedule_shifts q
       set status = 'pending', attempts = 0, last_error_code = null, updated_at = pg_catalog.now(),
           generation = q.generation + 1
      from public.businesses b
     where b.id = q.business_id and b.home_city_id = p_city and q.status = 'failed';
    get diagnostics v_requeued = row_count;
    return pg_catalog.jsonb_build_object('changed', false, 'city_id', c.id, 'launch_at', c.launch_at,
      'previous_launch_at', c.launch_at, 'guarantee_deadline', c.guarantee_deadline,
      'subscriptions_shifted', 0, 'schedule_shifts_queued', v_requeued,
      'refund_flags_raised', 0, 'refund_flags_cleared', 0,
      'revalidate_tags', pg_catalog.jsonb_build_array('city:' || c.slug::text));
  end if;

  if v_new <= pg_catalog.now() or v_new > pg_catalog.now() + interval '3 years' then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('field', 'launch_at'));
  end if;
  -- Year 1 and the Guarantee are anchored once a city has launched (or its Guarantee was checked).
  if c.status = 'live' or c.guarantee_applied_at is not null then
    perform private.fail('not_allowed', pg_catalog.jsonb_build_object('reason', 'city_launched'));
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  perform pg_catalog.set_config('stuco.change_reason', v_reason, true);
  perform pg_catalog.set_config('stuco.city_launch_rpc', 'on', true);

  -- Guarantee Date (D28): keeps any admin-set offset from the launch date; when unset or when the
  -- city had no date yet, launch + guarantee.months.
  v_deadline := case when c.guarantee_deadline is null or v_old is null
                     then v_new + pg_catalog.make_interval(months => m_guar)
                     else c.guarantee_deadline + (v_new - v_old) end;

  -- Public history (cities are readable by anyone): dates only, never the actor or the reason.
  v_hist := c.published_launch_history;
  if v_hist = '[]'::jsonb and v_old is not null then
    v_hist := pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'launch_at', pg_catalog.to_char(v_old at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'published_at', null));
  end if;
  v_hist := v_hist || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'launch_at', pg_catalog.to_char(v_new at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'published_at', pg_catalog.to_char(pg_catalog.now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')));

  update public.cities
     set launch_at = v_new, guarantee_deadline = v_deadline, published_launch_history = v_hist
   where id = p_city;

  -- Year 1 (D28): every live Founding Partner Year 1 in the city moves to the new launch date;
  -- each recorded renewal schedule is queued for billing-sync (Stripe is moved by the Edge layer).
  -- published_launch_at_purchase is never changed (the refund window is measured from it).
  with t as (
    select s.id from public.subscriptions s
    join public.businesses b on b.id = s.business_id
    where b.home_city_id = p_city and s.plan = 'founding_partner'
      and s.status in ('active', 'past_due') and s.stripe_subscription_id is null
      and s.year1_start_at is not null
    for update of s
  ), upd as (
    update public.subscriptions s
       set current_period_start = case when s.current_period_start is not distinct from s.year1_start_at
                                       then v_new else s.current_period_start end,
           current_period_end   = case when s.current_period_end is not distinct from s.year1_end_at
                                       then v_new + interval '12 months' else s.current_period_end end,
           year1_start_at = v_new,
           year1_end_at   = v_new + interval '12 months'
      from t where s.id = t.id
    returning s.id, s.business_id, s.stripe_schedule_id
  ), q as (
    insert into private.billing_schedule_shifts (subscription_id, business_id, stripe_schedule_id)
    select u.id, u.business_id, u.stripe_schedule_id from upd u where u.stripe_schedule_id is not null
    on conflict (subscription_id) do update
       set stripe_schedule_id = excluded.stripe_schedule_id, status = 'pending', attempts = 0,
           last_error_code = null, updated_at = pg_catalog.now(), done_at = null,
           reason = excluded.reason, generation = private.billing_schedule_shifts.generation + 1
    returning 1
  )
  select (select pg_catalog.count(*) from upd), (select pg_catalog.count(*) from q) into v_shifted, v_queued;

  -- D28 refund window: eligible when the new date is more than d_refund days after the date
  -- published at payment. Opens at purchase + d_refund, closes at launch + d_close.
  with e as (
    insert into public.fp_refund_eligibility as f
      (subscription_id, business_id, city_id, published_launch_at_purchase, launch_at, window_opens_at, window_closes_at)
    select s.id, s.business_id, p_city, s.published_launch_at_purchase, v_new,
           s.published_launch_at_purchase + pg_catalog.make_interval(days => d_refund),
           v_new + pg_catalog.make_interval(days => d_close)
    from public.subscriptions s join public.businesses b on b.id = s.business_id
    where b.home_city_id = p_city and s.plan = 'founding_partner' and s.status in ('active', 'past_due')
      and s.published_launch_at_purchase is not null
      and v_new > s.published_launch_at_purchase + pg_catalog.make_interval(days => d_refund)
    on conflict (subscription_id) do update
       set launch_at = excluded.launch_at, window_closes_at = excluded.window_closes_at,
           cleared_at = null, updated_at = pg_catalog.now()
    returning 1)
  select pg_catalog.count(*) into v_raised from e;

  -- A move back under the threshold clears a flag whose window has not opened yet. Once a window
  -- has opened it stays (D28 "stays open once opened"); only its closing date follows the launch.
  update public.fp_refund_eligibility f
     set cleared_at = pg_catalog.now(), updated_at = pg_catalog.now()
   where f.city_id = p_city and f.cleared_at is null and f.window_opens_at > pg_catalog.now()
     and v_new <= f.published_launch_at_purchase + pg_catalog.make_interval(days => d_refund);
  get diagnostics v_cleared = row_count;
  update public.fp_refund_eligibility f
     set launch_at = v_new,
         window_closes_at = greatest(v_new + pg_catalog.make_interval(days => d_close), f.window_opens_at + interval '1 second'),
         updated_at = pg_catalog.now()
   where f.city_id = p_city and f.cleared_at is null and f.launch_at <> v_new;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason, request_id)
  values (v_uid, 'admin', 'city.launch_date_set', 'public.cities', p_city::text,
          pg_catalog.jsonb_build_object('launch_at', v_old, 'guarantee_deadline', c.guarantee_deadline),
          pg_catalog.jsonb_build_object('launch_at', v_new, 'guarantee_deadline', v_deadline,
                             'subscriptions_shifted', v_shifted, 'schedule_shifts_queued', v_queued,
                             'refund_flags_raised', v_raised, 'refund_flags_cleared', v_cleared),
          v_reason, private.current_request_id());

  return pg_catalog.jsonb_build_object('changed', true, 'city_id', c.id, 'launch_at', v_new, 'previous_launch_at', v_old,
    'guarantee_deadline', v_deadline, 'subscriptions_shifted', v_shifted, 'schedule_shifts_queued', v_queued,
    'refund_flags_raised', v_raised, 'refund_flags_cleared', v_cleared,
    'revalidate_tags', pg_catalog.jsonb_build_array('city:' || c.slug::text));
end $$;

-- Pending schedule moves (optionally for one city), fewest attempts first. The target is always
-- read from the subscription (year1_end_at), never stored. Service role only (billing-sync).
create or replace function public.svc_pending_schedule_shifts(p_city uuid default null, p_limit int default 50)
returns table (id bigint, business_id uuid, subscription_id uuid, stripe_schedule_id text,
               target_start_at timestamptz, attempts smallint, generation integer)
language sql stable security definer set search_path = '' as $$
  select q.id, q.business_id, q.subscription_id, q.stripe_schedule_id, s.year1_end_at, q.attempts, q.generation
  from private.billing_schedule_shifts q
  join public.subscriptions s on s.id = q.subscription_id
  join public.businesses b on b.id = q.business_id
  where q.status = 'pending' and (p_city is null or b.home_city_id = p_city)
    and (q.leased_until is null or q.leased_until <= pg_catalog.now())   -- review 2: leased elsewhere
  order by q.attempts, q.id
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
$$;

-- Review 2 fix: leases one row just before its Stripe write. Returns null (skip the row) unless it
-- is still pending at p_generation (the generation the processor listed) and not leased by another
-- processor. Otherwise leases it for 300 s and returns the target re-read from the subscription at
-- this moment, so a stale listing can never write an older target over a newer move. billing-sync
-- never sends the Stripe update later than 90 s before the lease lapses.
create or replace function public.svc_begin_schedule_shift(p_id bigint, p_generation int)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare q private.billing_schedule_shifts; v_target timestamptz;
begin
  if p_id is null or p_generation is null then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('field', 'generation'));
  end if;
  select * into q from private.billing_schedule_shifts where id = p_id for update;
  if not found then perform private.fail('not_found'); end if;
  if q.status <> 'pending' or q.generation <> p_generation
     or (q.leased_until is not null and q.leased_until > pg_catalog.now()) then
    return null;
  end if;
  update private.billing_schedule_shifts
     set leased_until = pg_catalog.now() + interval '300 seconds', updated_at = pg_catalog.now()
   where id = p_id;
  select s.year1_end_at into v_target from public.subscriptions s where s.id = q.subscription_id;
  return pg_catalog.jsonb_build_object('target_start_at', v_target, 'generation', q.generation, 'lease_seconds', 300);
end $$;

-- Records the outcome of one move. 'failed' retries up to 5 attempts, then parks the row as
-- failed with an audit entry (billing.schedule_shift_failed) for the admin queue. 'done' and
-- 'skipped' are final. A row that is no longer pending returns its status unchanged (idempotent).
-- Review fix: p_generation is the row's generation as listed by svc_pending_schedule_shifts. If
-- the launch date moved again since (re-queued, generation bumped), the outcome belongs to the
-- old target: nothing is recorded and 'pending' is returned, so the new move is still applied.
create or replace function public.svc_finish_schedule_shift(p_id bigint, p_outcome text, p_error_code text default null,
                                                            p_generation int default null)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare q private.billing_schedule_shifts; v_status text;
begin
  if p_id is null or p_outcome is null or p_outcome not in ('done', 'failed', 'skipped') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('field', 'outcome'));
  end if;
  select * into q from private.billing_schedule_shifts where id = p_id for update;
  if not found then perform private.fail('not_found'); end if;
  -- Review 2 fix: every outcome ends the caller's lease, so a superseded row is picked up again
  -- by the next run (the hourly job) for the newer move.
  if q.leased_until is not null then
    update private.billing_schedule_shifts set leased_until = null where id = p_id;
  end if;
  if q.status <> 'pending' then return q.status; end if;
  if p_generation is not null and p_generation <> q.generation then return 'pending'; end if;
  if p_outcome = 'failed' then
    v_status := case when q.attempts + 1 >= 5 then 'failed' else 'pending' end;
    update private.billing_schedule_shifts
       set attempts = q.attempts + 1, status = v_status,
           last_error_code = coalesce(private.scrub_code(p_error_code), 'provider_error'), updated_at = pg_catalog.now()
     where id = p_id;
    if v_status = 'failed' then
      insert into public.audit_log (actor_type, action, entity, entity_id, after, request_id)
      values ('system', 'billing.schedule_shift_failed', 'public.subscriptions', q.subscription_id::text,
              pg_catalog.jsonb_build_object('business_id', q.business_id, 'attempts', q.attempts + 1),
              private.current_request_id());
    end if;
    return v_status;
  end if;
  update private.billing_schedule_shifts
     set status = p_outcome, last_error_code = null, updated_at = pg_catalog.now(),
         done_at = case when p_outcome = 'done' then pg_catalog.now() end
   where id = p_id;
  return p_outcome;
end $$;

-- Hourly (63_admin_city_ops.sql): dispatch cron-dispatch {job: billing_schedule_shift} only when
-- a move is pending.
create or replace function private.job_billing_schedule_shift()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.billing_schedule_shifts where status = 'pending') then
    perform private.call_edge('cron-dispatch', '{"job":"billing_schedule_shift"}'::jsonb);
    return '{"dispatched":true}'::jsonb;
  end if;
  return '{"dispatched":false}'::jsonb;
end $$;

-- ---------- D. Revalidation tags (Appendix A2, ruling R16) ----------
-- Tags for the public web pages showing an entity: offer:<id>; branch:<id> for its branches
-- (a business: all its branches, closed ones too, so closed pages are purged); business:<slug>;
-- city:<slug> for the branch cities and the home city; 'city' → city:<slug>. Sorted, max 50.
-- Unknown entity or id → '{}'.
create or replace function private.revalidate_tags(p_entity text, p_id uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  with biz as (
    select b.id, b.slug::text as slug, b.home_city_id from public.businesses b
    where p_entity in ('offer', 'punch_card_template', 'event', 'business', 'branch')
      and b.id = private.content_business_id(p_entity, p_id)
  ), br as (
    select x.id, x.city_id from public.branches x
    where (p_entity = 'branch' and x.id = p_id)
       or (p_entity = 'business' and x.business_id = p_id)
       or (p_entity = 'offer' and x.id = any (private.offer_branch_ids(p_id)))
       or (p_entity = 'punch_card_template' and x.id = any (private.template_branch_ids(p_id)))
       or (p_entity = 'event' and x.id = any (private.event_branch_ids(p_id)))
  ), tags as (
    select 'offer:' || p_id::text as t
     where p_entity = 'offer' and exists (select 1 from public.offers o where o.id = p_id)
    union select 'branch:' || br.id::text from br
    union select 'business:' || biz.slug from biz
    union select 'city:' || c.slug::text from public.cities c
     where (p_entity = 'city' and c.id = p_id)
        or c.id in (select br.city_id from br) or c.id in (select biz.home_city_id from biz)
  )
  select coalesce(pg_catalog.array_agg(x.t order by x.t), '{}') from (select tags.t from tags order by tags.t limit 50) x
$$;

-- Service-only wrapper for Edge Functions (offer-live-edit, branch-set-status,
-- admin-business-create, business-close) that need the tags before calling revalidate-web.
create or replace function public.svc_revalidate_tags(p_entity text, p_id uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select private.revalidate_tags(p_entity, p_id)
$$;

-- ---------- E. Restore an earlier version (ADM-07) ----------
-- REPLACES public.admin_restore_version(text, uuid, int, text) (latest: 0014_rpc_discovery_workflow.sql:1014).
-- Changes: invalid_entity checked first; sales may restore business and branch (mirrors
-- admin_edit_content); reason required (3+ chars); soft-deleted rows refused (not_found); only
-- fields that differ from the live row are written (no_changes when none); optimistic lock on
-- the version read under the row lock; a content.restore audit row; returns restored_from,
-- changed_fields and revalidate_tags. Still a NEW version (history is never rewritten).
create or replace function public.admin_restore_version(p_entity text, p_id uuid, p_version int, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tbl     text := private.entity_table(p_entity);
  v_reason  text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  v_snap    jsonb;
  v_cur     jsonb;
  v_cur_ver int;
  v_changes jsonb;
  v_fields  text[];
  v_new     int;
begin
  if v_tbl is null then perform private.fail('invalid_entity'); end if;
  if not private.is_admin('{super_admin,moderator}')
     and not (p_entity in ('business', 'branch') and private.is_admin('{sales}')) then
    perform private.fail('not_allowed');
  end if;
  if v_reason is null or pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;

  select cv.snapshot into v_snap from public.content_versions cv
   where cv.entity = p_entity and cv.entity_id = p_id and cv.version = p_version;
  if not found then perform private.fail('version_not_found'); end if;

  execute pg_catalog.format(
    'select pg_catalog.to_jsonb(t), t.version from public.%I t where t.id = $1 and t.deleted_at is null for update', v_tbl)
    into v_cur, v_cur_ver using p_id;
  if v_cur is null then perform private.fail('not_found'); end if;

  select coalesce(pg_catalog.jsonb_object_agg(e.key, e.value), '{}'::jsonb),
         coalesce(pg_catalog.array_agg(e.key order by e.key), '{}')
    into v_changes, v_fields
  from pg_catalog.jsonb_each(private.jsonb_pick(v_snap, private.editable_columns(p_entity))) e
  where e.value is distinct from (v_cur -> e.key);
  if v_changes = '{}'::jsonb then perform private.fail('no_changes'); end if;

  v_new := private.apply_admin_edit(p_entity, p_id, v_changes,
    pg_catalog.format('Restored version %s: %s', p_version, v_reason), 'major', v_cur_ver);

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason, request_id)
  values ((select auth.uid()), 'admin', 'content.restore', 'public.' || v_tbl, p_id::text,
          pg_catalog.jsonb_build_object('restored_from', p_version, 'version', v_new, 'fields', pg_catalog.to_jsonb(v_fields)),
          v_reason, private.current_request_id());

  return pg_catalog.jsonb_build_object('version', v_new, 'restored_from', p_version,
    'changed_fields', pg_catalog.to_jsonb(v_fields),
    'revalidate_tags', pg_catalog.to_jsonb(private.revalidate_tags(p_entity, p_id)));
end $$;

-- ---------- F. Locked-out owner recovery (ADM-76, D66, runbook §9.8) ----------
-- Service role only (Edge admin-owner-recovery, aal2 super_admin checked there and re-checked
-- here by actor). Two of three checks, each kind recorded, never the documents. Resets login
-- methods (MFA factors, passkeys, social identities, password, pending email change, outstanding
-- email links, sessions); the Edge Function
-- then moves the email login with the Auth admin API. Audit row without email or document data.
-- Replay-safe on the Idempotency-Key (key_hash in the audit row).
create or replace function public.svc_recover_owner(
  p_actor uuid, p_business uuid, p_user uuid, p_checks text[], p_evidence jsonb,
  p_new_email text, p_reason text, p_request_key text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_checks   text[] := array(select distinct x from pg_catalog.unnest(coalesce(p_checks, '{}'::text[])) x order by 1);
  v_email    text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_new_email, '')));
  v_reason   text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  v_key_hash text;
  v_prev     jsonb;
  v_callback text := p_evidence ->> 'callback_source';
  v_record   text := p_evidence ->> 'business_record_kind';
  v_mfa int := 0; v_ids int := 0; v_otts int := 0; v_out jsonb; v_signout jsonb;
begin
  if not private.actor_is_admin(p_actor, '{super_admin}') then perform private.fail('not_allowed'); end if;
  if p_business is null or p_user is null or coalesce(p_request_key, '') = '' then
    perform private.fail('validation_failed');
  end if;
  v_key_hash := private.sha256_hex('owner_recovery:' || p_request_key);

  -- Replay of the same request (the Edge retries the Auth email update with the same key).
  select a.after into v_prev from public.audit_log a
   where a.action = 'business.owner_recovered' and a.entity = 'public.businesses'
     and a.entity_id = p_business::text and a.after ->> 'key_hash' = v_key_hash
   order by a.id desc limit 1;
  if v_prev is not null then
    return (v_prev - 'key_hash') || pg_catalog.jsonb_build_object('replayed', true);
  end if;

  if p_actor = p_user then perform private.fail('not_allowed', '{"reason":"self"}'::jsonb); end if;
  if v_reason is null or pg_catalog.char_length(v_reason) < 10 then perform private.fail('reason_required'); end if;
  -- D66: any two of the three checks.
  if not (v_checks <@ array['business_record', 'phone_callback', 'photo_id']) or pg_catalog.cardinality(v_checks) < 2 then
    perform private.fail('validation_failed', '{"field":"checks"}'::jsonb);
  end if;
  if 'phone_callback' = any (v_checks) and coalesce(v_callback, '') not in ('google_listing', 'stuco_profile') then
    perform private.fail('validation_failed', '{"field":"callback_source"}'::jsonb);
  end if;
  if 'business_record' = any (v_checks)
     and coalesce(v_record, '') not in ('companies_house', 'bank_statement', 'utility_bill') then
    perform private.fail('validation_failed', '{"field":"business_record_kind"}'::jsonb);
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or pg_catalog.char_length(v_email) > 254 then
    perform private.fail('invalid_email');
  end if;

  if not exists (select 1 from public.businesses b where b.id = p_business and b.deleted_at is null) then
    perform private.fail('not_found');
  end if;
  if not exists (select 1 from public.team_members tm
                 where tm.business_id = p_business and tm.user_id = p_user and tm.role = 'owner'
                   and tm.removed_at is null) then
    perform private.fail('not_allowed', '{"reason":"not_owner"}'::jsonb);
  end if;
  if exists (select 1 from public.admin_users a where a.user_id = p_user) then
    perform private.fail('not_allowed', '{"reason":"admin_account"}'::jsonb);   -- admins use break-glass, never this
  end if;
  if exists (select 1 from auth.users u where pg_catalog.lower(u.email) = v_email and u.id <> p_user) then
    perform private.fail('login_email_in_use');
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  perform pg_catalog.set_config('stuco.change_reason', 'owner_recovery', true);

  delete from auth.mfa_factors where user_id = p_user;
  get diagnostics v_mfa = row_count;
  delete from auth.identities where user_id = p_user and provider <> 'email';
  get diagnostics v_ids = row_count;
  delete from auth.one_time_tokens where user_id = p_user;
  get diagnostics v_otts = row_count;
  delete from auth.webauthn_credentials where user_id = p_user;
  delete from auth.mfa_recovery_code_sets where user_id = p_user;
  -- Review fix: the password and any pending email change are login methods too. Without this the
  -- person recovery locks out could set a password while holding the session and sign in again
  -- with the new login email. '' (not null) is what GoTrue writes for "no password" / "no token".
  update auth.users u
     set encrypted_password = '',
         email_change = '', email_change_token_new = '', email_change_token_current = '',
         email_change_confirm_status = 0, email_change_sent_at = null,
         recovery_token = '', recovery_sent_at = null,
         reauthentication_token = '', reauthentication_sent_at = null,
         confirmation_token = '',
         phone_change = '', phone_change_token = '', phone_change_sent_at = null
   where u.id = p_user;
  v_signout := public.svc_sign_out_all(p_user);
  update public.business_users set email = v_email where user_id = p_user;

  v_out := pg_catalog.jsonb_build_object('business_id', p_business, 'user_id', p_user, 'checks', pg_catalog.to_jsonb(v_checks),
    'callback_source', case when 'phone_callback' = any (v_checks) then v_callback end,
    'business_record_kind', case when 'business_record' = any (v_checks) then v_record end,
    'mfa_factors_removed', v_mfa, 'identities_removed', v_ids, 'email_links_revoked', v_otts,
    'password_cleared', true,
    'sessions_revoked', coalesce((v_signout ->> 'sessions_revoked')::int, 0));

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason, request_id)
  values (p_actor, 'admin', 'business.owner_recovered', 'public.businesses', p_business::text,
          v_out || pg_catalog.jsonb_build_object('key_hash', v_key_hash), v_reason, private.current_request_id());

  return v_out || pg_catalog.jsonb_build_object('replayed', false);
end $$;

-- ---------- G. Read-only fraud flags (founder §4/§6, OQ-GAP-09, S3, D72) ----------
-- Owner view (security_invoker = false) so moderators and support see every flag, not only the
-- audit rows they wrote themselves (audit_read policy); the role filter (aal2) is in the view.
create or replace view public.v_admin_fraud_flags with (security_invoker = false, security_barrier = true) as
  select a.id, a.at, pg_catalog.substr(a.action, 7) as kind, a.entity, a.entity_id,
         coalesce(a.after, '{}'::jsonb) as details
  from public.audit_log a
  where a.action like 'fraud.%'
    and private.is_admin('{super_admin,moderator,support,finance}');
comment on view public.v_admin_fraud_flags is
  'Read-only fraud flags for admins (aal2 super_admin, moderator, support, finance). kind = audit action without the fraud. prefix.';

-- REPLACES private.job_fraud_flags() (latest: 0015_cron.sql:174). Changes (merged body, ruling
-- R3): (4) the partner sign-up spike uses greatest(signed_up_at, created_at) in both the spikes
-- CTE and the flag update (OQ-SCC-4: attached referrals carry the profile's sign-up time) and
-- also writes a fraud.partner_signup_spike audit row (de-duplicated per partner per 24 h) so it
-- appears in v_admin_fraud_flags; the SQL private.broadcast is replaced by the cron-infra relay
-- (private.relay_broadcasts / private.relay_message, admin:queue fraud_flags counts) so the
-- Stage C live badge keeps working without SQL realtime (D75, R5). Return shape unchanged.
create or replace function private.job_fraud_flags()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_stamps  int := private.setting_num('fraud.stamps_per_device_hour', 60)::int;
  c_signups int := private.setting_num('fraud.partner_signups_hour', 50)::int;
  v_dev int; v_hours int; v_share int; v_partner int;
begin
  -- 1. A staff device stamping unusually often.
  with f as (
    select s.device_id, pg_catalog.count(*) as n from public.stamps s
    where s.created_at > pg_catalog.now() - interval '1 hour' and s.kind = 'scan' and s.device_id is not null
    group by s.device_id having pg_catalog.count(*) > c_stamps
  ), ins as (
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    select 'system', 'fraud.stamps_device', 'public.staff_devices', f.device_id::text, pg_catalog.jsonb_build_object('stamps_1h', f.n)
    from f where not exists (select 1 from public.audit_log a where a.action = 'fraud.stamps_device'
                             and a.entity_id = f.device_id::text and a.at > pg_catalog.now() - interval '24 hours')
    returning 1)
  select pg_catalog.count(*) into v_dev from ins;

  -- 2. Stamps outside the branch's opening hours.
  with f as (
    select s.branch_id, pg_catalog.count(*) as n from public.stamps s
    join public.branches b on b.id = s.branch_id
    where s.created_at > pg_catalog.now() - interval '1 hour' and s.kind = 'scan' and s.reversed_at is null
      and b.opening_hours <> '{}'::jsonb
      and not private.offer_valid_at('[]'::jsonb, b.opening_hours, b.holiday_closures, s.created_at at time zone b.timezone)
    group by s.branch_id
  ), ins as (
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    select 'system', 'fraud.stamps_closed_hours', 'public.branches', f.branch_id::text, pg_catalog.jsonb_build_object('stamps_1h', f.n)
    from f where not exists (select 1 from public.audit_log a where a.action = 'fraud.stamps_closed_hours'
                             and a.entity_id = f.branch_id::text and a.at > pg_catalog.now() - interval '24 hours')
    returning 1)
  select pg_catalog.count(*) into v_hours from ins;

  -- 3. Possible account sharing: in-store redemptions in two cities within 60 min.
  with f as (
    select distinct r1.user_id from public.redemptions r1
    join public.branches b1 on b1.id = r1.branch_id
    join public.redemptions r2 on r2.user_id = r1.user_id and r2.id <> r1.id
     and r2.created_at between r1.created_at - interval '60 minutes' and r1.created_at
    join public.branches b2 on b2.id = r2.branch_id
    where r1.created_at > pg_catalog.now() - interval '1 hour' and r1.user_id is not null
      and b1.city_id is distinct from b2.city_id
  ), ins as (
    insert into public.audit_log (actor_type, action, entity, entity_id)
    select 'system', 'fraud.account_sharing', 'public.profiles', f.user_id::text
    from f where not exists (select 1 from public.audit_log a where a.action = 'fraud.account_sharing'
                             and a.entity_id = f.user_id::text and a.at > pg_catalog.now() - interval '24 hours')
    returning 1)
  select pg_catalog.count(*) into v_share from ins;

  -- 4. Partner sign-up spike: flag that hour's referrals (their earnings will be held) and record
  --    one fraud.partner_signup_spike flag per partner per 24 h. A referral counts from the later
  --    of signed_up_at and created_at, so a burst of referral attaches is caught too (OQ-SCC-4).
  with spikes as (
    select r.partner_id, pg_catalog.count(*) as n from public.referrals r
    where greatest(r.signed_up_at, r.created_at) > pg_catalog.now() - interval '1 hour'
    group by r.partner_id having pg_catalog.count(*) > c_signups
  ), upd as (
    update public.referrals r set fraud_flag = true, fraud_reason = 'signup_spike'
    from spikes s
    where r.partner_id = s.partner_id
      and greatest(r.signed_up_at, r.created_at) > pg_catalog.now() - interval '1 hour'
      and not r.fraud_flag
    returning r.partner_id
  ), ins as (
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    select 'system', 'fraud.partner_signup_spike', 'public.partners', s.partner_id::text,
           pg_catalog.jsonb_build_object('referrals_1h', s.n)
    from spikes s where not exists (select 1 from public.audit_log a where a.action = 'fraud.partner_signup_spike'
                                    and a.entity_id = s.partner_id::text and a.at > pg_catalog.now() - interval '24 hours')
    returning 1)
  select pg_catalog.count(distinct upd.partner_id) into v_partner from upd;

  -- Live admin badge (Stage C): relayed through cron-dispatch after commit, never SQL realtime.
  if v_dev + v_hours + v_share + v_partner > 0 then
    perform private.relay_broadcasts(private.relay_message('admin:queue', 'fraud_flags',
      pg_catalog.jsonb_build_object('devices', v_dev, 'closed_hours', v_hours, 'sharing', v_share, 'partners', v_partner),
      true));
  end if;
  return pg_catalog.jsonb_build_object('devices', v_dev, 'closed_hours', v_hours, 'sharing', v_share, 'partners', v_partner);
end $$;

-- ---------- H. Admin data export (INF-20, API Part 1 §4.9 admin mode, Part 3 §11.4) ----------

-- REPLACES public.svc_export_user_data(uuid) (latest: 0016_fixes_privacy.sql:205). Changes: every
-- existing section unchanged (built-ins schema-qualified), plus the personal data stored since
-- 0016: team_memberships, partner_accounts (with analytics_opt_in(_at) and the payout method and
-- last4 only, never details_enc), notification_preferences, muted_businesses, waitlist,
-- business_suggestions (public.lead_suggestions with the lead's business_name, plus legacy
-- leads.suggested_by rows without a suggestion row), domain_requests, affiliate_clicks
-- (platform, date). profile and business_account include the analytics_opt_in fields (to_jsonb).
-- The member code stays out.
create or replace function public.svc_export_user_data(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'generated_at', pg_catalog.now(),
    'profile', (select pg_catalog.to_jsonb(p) - 'member_code' from public.profiles p where p.id = p_user),
    'logins', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('provider', i.provider, 'created_at', i.created_at)), '[]')
               from auth.identities i where i.user_id = p_user),
    'devices', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('label', d.label, 'platform', d.platform,
                       'last_seen_at', d.last_seen_at, 'revoked_at', d.revoked_at)), '[]')
                from public.student_devices d where d.user_id = p_user),
    'verifications', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('method', v.method, 'uni_email', v.uni_email,
                       'status', v.status, 'verified_at', v.verified_at, 'expires_at', v.expires_at)), '[]')
                      from public.verifications v where v.user_id = p_user),
    'consents', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) - 'id'), '[]')
                 from public.consent_records c
                 where c.user_id = p_user   -- review fix: plus launch-alert consents of their waitlist entries
                    or c.waitlist_id in (select w.id from public.waitlist w where w.user_id = p_user)
                    -- review fix: and of guest entries under their own login address
                    or c.waitlist_id in (select w.id from public.waitlist w
                                         where w.user_id is null
                                           and pg_catalog.lower(w.email::text) in (
                                             select pg_catalog.lower(pr.login_email::text) from public.profiles pr where pr.id = p_user
                                             union
                                             select pg_catalog.lower(bu.email::text) from public.business_users bu where bu.user_id = p_user))),
    'redemptions', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', r.created_at, 'offer', o.title,
                       'business', b.display_name, 'method', r.method, 'reversed', r.reversed_at is not null)), '[]')
                    from public.redemptions r join public.offers o on o.id = r.offer_id
                    join public.businesses b on b.id = r.business_id where r.user_id = p_user),
    'punch_cards', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('business', b.display_name, 'card', t.title,
                       'stamps', c.stamps_count, 'status', c.status)), '[]')
                    from public.punch_cards c join public.punch_card_templates t on t.id = c.template_id
                    join public.businesses b on b.id = c.business_id where c.user_id = p_user),
    'reports', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', r.created_at, 'reason', r.reason,
                   'comment', r.comment, 'case_status', cs.status, 'outcome', cs.outcome)), '[]')
                from public.reports r join public.cases cs on cs.id = r.case_id where r.reporter_id = p_user),
    'case_messages', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', m.created_at, 'from', m.author_type, 'body', m.body)), '[]')
                      from public.case_messages m
                      where m.visible_to in ('student', 'both')
                        and m.case_id in (select rp.case_id from public.reports rp where rp.reporter_id = p_user)),
    -- D58 / INF-46: the requester's own s. 164A privacy complaints (admin handler omitted).
    'privacy_complaints', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('submitted_at', pc.submitted_at, 'email', pc.email,
                       'subject', pc.subject, 'body', pc.body, 'status', pc.status,
                       'acknowledged_at', pc.acknowledged_at, 'outcome', pc.outcome,
                       'resolved_at', pc.resolved_at) order by pc.submitted_at), '[]')
                           from public.privacy_complaints pc where pc.user_id = p_user),
    'favourites', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('offer_id', f.offer_id, 'event_id', f.event_id, 'at', f.created_at)), '[]')
                   from public.favourites f where f.user_id = p_user),
    'follows', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('business', b.display_name, 'at', f.created_at)), '[]')
                from public.follows f join public.businesses b on b.id = f.business_id where f.user_id = p_user),
    'referral', (select pg_catalog.jsonb_build_object('partner', pt.name, 'signed_up_at', r.signed_up_at)
                 from public.referrals r join public.partners pt on pt.id = r.partner_id where r.user_id = p_user),
    'notifications', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('at', n.created_at, 'title', n.title, 'body', n.body)), '[]')
                      from public.notifications n where n.recipient_id = p_user),
    'business_account', (select pg_catalog.to_jsonb(bu) from public.business_users bu where bu.user_id = p_user),
    -- 0022 additions
    'team_memberships', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('business', b.display_name, 'role', tm.role,
                       'role_title', tm.role_title, 'accepted_at', tm.accepted_at, 'removed_at', tm.removed_at)), '[]')
                         from public.team_members tm join public.businesses b on b.id = tm.business_id where tm.user_id = p_user),
    'partner_accounts', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('partner', pt.name, 'type', pt.type,
                       'code', pt.code, 'status', pt.status, 'contact_email', pt.contact_email, 'social_links', pt.social_links,
                       'role', pu.role, 'joined_at', pu.created_at,
                       'analytics_opt_in', pu.analytics_opt_in, 'analytics_opt_in_at', pu.analytics_opt_in_at,
                       'payout_method', ppd.method, 'payout_last4', ppd.last4)), '[]')
                         from public.partner_users pu join public.partners pt on pt.id = pu.partner_id
                         left join private.partner_payout_details ppd on ppd.partner_id = pu.partner_id
                         where pu.user_id = p_user),
    'notification_preferences', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('type', np.type_key, 'channel', np.channel,
                       'enabled', np.enabled, 'updated_at', np.updated_at)), '[]')
                                 from public.notification_preferences np where np.user_id = p_user),
    'muted_businesses', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('business', b.display_name, 'at', m.created_at)), '[]')
                         from public.business_mutes m join public.businesses b on b.id = m.business_id where m.user_id = p_user),
    'waitlist', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(w) - 'id' - 'user_id'), '[]')
                 from public.waitlist w
                 where w.user_id = p_user
                    -- review fix: guest entries under their own login address are theirs too
                    or (w.user_id is null
                        and pg_catalog.lower(w.email::text) in (
                          select pg_catalog.lower(pr.login_email::text) from public.profiles pr where pr.id = p_user
                          union
                          select pg_catalog.lower(bu.email::text) from public.business_users bu where bu.user_id = p_user))),
    'business_suggestions', (select coalesce(pg_catalog.jsonb_agg(x.j order by x.at), '[]') from (
                       select pg_catalog.jsonb_build_object('business_name', l.business_name, 'reason', s.reason,
                                                            'at', s.created_at) as j, s.created_at as at
                       from public.lead_suggestions s join public.leads l on l.id = s.lead_id
                       where s.user_id = p_user
                       union all
                       select pg_catalog.jsonb_build_object('business_name', l.business_name, 'reason', l.reason,
                                                            'at', l.created_at), l.created_at
                       from public.leads l
                       where l.suggested_by = p_user
                         and not exists (select 1 from public.lead_suggestions s2
                                         where s2.lead_id = l.id and s2.user_id = p_user)) x),
    'domain_requests', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('domain', d.domain, 'university_name', d.university_name,
                       'status', d.status, 'at', d.created_at)), '[]') from public.domain_requests d where d.requested_by = p_user),
    'affiliate_clicks', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('platform', a.platform, 'at', a.created_at)), '[]')
                         from public.affiliate_clicks a where a.user_id = p_user)
  )
$$;

-- Service role only (Edge data-export, admin mode): aal2 super_admin or support checked by the
-- Edge Function and re-checked here by actor. One finished export per person per 24 h (API Part 1
-- §4.9); the path is chosen here, never by the client.
create or replace function public.svc_admin_start_data_export(p_actor uuid, p_user uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid := pg_catalog.gen_random_uuid(); v_last timestamptz; v_path text;
begin
  if not private.actor_is_admin(p_actor, '{super_admin,support}') then perform private.fail('not_allowed'); end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user) then perform private.fail('not_found'); end if;
  -- Review fix: a person whose deletion has been prepared (deletion ledger) is gone for export.
  if exists (select 1 from private.deletion_ledger l where l.subject_hash = private.subject_hash(p_user)) then
    perform private.fail('not_found');
  end if;
  select pg_catalog.max(e.ready_at) into v_last from private.data_exports e where e.user_id = p_user and e.ready_at is not null;
  if v_last is not null and v_last > pg_catalog.now() - interval '24 hours' then
    perform private.fail('rate_limited', pg_catalog.jsonb_build_object(
      'retry_after', pg_catalog.ceil(pg_catalog.date_part('epoch', v_last + interval '24 hours' - pg_catalog.now()))::int));
  end if;
  v_path := 'data/' || p_user::text || '/' || v_id::text || '.json';
  insert into private.data_exports (id, user_id, path, requested_by) values (v_id, p_user, v_path, p_actor);
  return pg_catalog.jsonb_build_object('export_id', v_id, 'path', v_path, 'data', public.svc_export_user_data(p_user));
end $$;

-- Service role only. p_ok = true marks the export ready (24 h signed link) and audits
-- privacy.data_export; p_ok = false (upload failed) queues the path for deletion and removes the
-- row, so a retry may start again. Already ready → replayed (idempotent).
-- Review fix: the path is (re)queued with an upsert that re-arms a ledger row already confirmed
-- (account deletion queues the path of an export still being built; if the file lands after
-- that row was confirmed, DO NOTHING left it in Storage for ever). An export whose subject's
-- deletion was prepared meanwhile is never handed out: it is cancelled the same way
-- (`cancelled: true`, data-export answers not_found).
create or replace function public.svc_finish_data_export(p_actor uuid, p_export uuid, p_ok boolean, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare e private.data_exports;
begin
  select * into e from private.data_exports x where x.id = p_export and x.requested_by = p_actor for update;
  if not found then perform private.fail('not_found'); end if;
  if e.ready_at is not null then
    return pg_catalog.jsonb_build_object('export_id', e.id, 'expires_at', e.expires_at, 'replayed', true);
  end if;
  if not coalesce(p_ok, false)
     or exists (select 1 from private.deletion_ledger l where l.subject_hash = private.subject_hash(e.user_id)) then
    insert into private.storage_deletions (bucket, path, reason, subject_hash)
    values ('exports', e.path, 'export_expiry', private.subject_hash(e.user_id))
    on conflict (bucket, path) do update
      set deleted_at = null, reason = excluded.reason, subject_hash = excluded.subject_hash
      where private.storage_deletions.deleted_at is not null;
    delete from private.data_exports where id = e.id;
    return pg_catalog.jsonb_build_object('export_id', e.id, 'cancelled', true);
  end if;
  update private.data_exports set ready_at = pg_catalog.now(), expires_at = pg_catalog.now() + interval '24 hours'
   where id = e.id returning * into e;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason, request_id)
  values (p_actor, 'admin', 'privacy.data_export', 'auth.users', e.user_id::text,
          pg_catalog.jsonb_build_object('export_id', e.id, 'expires_at', e.expires_at),
          nullif(pg_catalog.btrim(coalesce(p_reason, '')), ''), private.current_request_id());
  return pg_catalog.jsonb_build_object('export_id', e.id, 'expires_at', e.expires_at, 'replayed', false);
end $$;

-- REPLACES public.svc_queue_retention_storage(int) (latest: 0021_api_support.sql:3626). Changes:
-- step 1 identical (built-ins schema-qualified); step 2 (INF-20) moves admin data exports past
-- expires_at, or unfinished for more than 1 h, into the Storage ledger (exports, export_expiry)
-- and deletes their rows; step 3 (gap G5, integration §9.5) queues orphan case photos: objects in
-- case-attachments older than 24 h that no report references and that are not already in the
-- ledger (signed but never reported), up to the remaining p_limit. Returns the total queued.
create or replace function public.svc_queue_retention_storage(p_limit int default 500)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  m_case  int := private.setting_num('retention.closed_cases_months', 24)::int;
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 1000);
  n int := 0; n2 int := 0; n3 int := 0;
begin
  perform pg_catalog.set_config('stuco.actor_type', 'system', true);

  -- 1. Report photos of cases closed (or resolved) more than retention.closed_cases_months ago.
  with due as (
    select r.id, r.photo_path from public.reports r
    join public.cases c on c.id = r.case_id
    where r.photo_path is not null and c.status in ('resolved', 'closed')
      and coalesce(c.closed_at, c.resolved_at) < pg_catalog.now() - pg_catalog.make_interval(months => m_case)
    order by r.created_at
    limit v_limit
    for update of r skip locked
  ), queued as (
    insert into private.storage_deletions (bucket, path, reason)
    select 'case-attachments', d.photo_path, 'retention' from due d
    on conflict (bucket, path) do nothing
  )
  update public.reports r set photo_path = null from due d where r.id = d.id;
  get diagnostics n = row_count;

  -- 2. Admin data exports, 24 h after they were ready, or 1 h after an export that never finished.
  if n < v_limit then
    with due as (
      select e.id, e.path, e.user_id from private.data_exports e
      where (e.expires_at is not null and e.expires_at < pg_catalog.now())
         or (e.ready_at is null and e.created_at < pg_catalog.now() - interval '1 hour')
      order by e.created_at
      limit v_limit - n
      for update skip locked
    ), queued as (
      -- Review fix: re-arm a ledger row already confirmed (the file may have landed after an
      -- account deletion confirmed the path), never DO NOTHING, or the file is orphaned.
      insert into private.storage_deletions (bucket, path, reason, subject_hash)
      select 'exports', d.path, 'export_expiry', private.subject_hash(d.user_id) from due d
      on conflict (bucket, path) do update
        set deleted_at = null, reason = excluded.reason, subject_hash = excluded.subject_hash
        where private.storage_deletions.deleted_at is not null
    )
    delete from private.data_exports e using due d where e.id = d.id;
    get diagnostics n2 = row_count;
  end if;

  -- 3. Orphan case photos: uploaded with a signed URL more than 24 h ago, never attached to a report.
  if n + n2 < v_limit then
    insert into private.storage_deletions (bucket, path, reason)
    select 'case-attachments', o.name, 'retention' from (
      select o.name from storage.objects o
      where o.bucket_id = 'case-attachments' and o.name is not null
        and o.created_at < pg_catalog.now() - interval '24 hours'
        and not exists (select 1 from public.reports r where r.photo_path = o.name)
        and not exists (select 1 from private.storage_deletions d
                        where d.bucket = 'case-attachments' and d.path = o.name)
      order by o.created_at
      limit v_limit - n - n2) o
    on conflict (bucket, path) do nothing;
    get diagnostics n3 = row_count;
  end if;

  return n + n2 + n3;
end $$;

-- ============================================================
-- 0022 · functions phase · cluster 4 student_cases_consent (SCC)
-- Design: student-cases-consent.md §1-§8 with integration §8 corrections SCC-C1..C9,
-- rulings R3, R5, R9, R18, R19, R25 and gap G3 (§9.3).
-- Order (SQL-language functions are validated at creation): cursor helpers -> appeal
-- helpers -> business_case_json -> Issues inbox -> decisions -> svc_submit_appeal ->
-- my reports -> waitlist / suggest -> ADM-33 launch alert -> referral attach ->
-- analytics consent -> svc_profile_bootstrap.
-- No function here broadcasts from SQL (R5): svc_submit_appeal returns _broadcasts for its
-- Edge caller instead.
-- ============================================================

-- ------------------------------------------------------------
-- [SCC-0] Opaque page cursors (API Part 1 §1.7): base64url of {"t": <timestamptz>, "i": <uuid>}.
-- Clients never parse them. Not SECURITY DEFINER (pure helpers called from definer RPCs).
-- STABLE, not IMMUTABLE: the timestamptz text form depends on the session time zone
-- (the instant it decodes to does not).
-- ------------------------------------------------------------
create or replace function private.page_cursor_encode(p_t timestamptz, p_id uuid)
returns text language sql stable set search_path = '' as $$
  select pg_catalog.rtrim(pg_catalog.translate(pg_catalog.encode(pg_catalog.convert_to(
           pg_catalog.jsonb_build_object('t', p_t, 'i', p_id)::text, 'UTF8'), 'base64'),
         E'+/\n', '-_'), '=')
$$;

-- Null cursor -> null t and id (first page). Anything malformed -> validation_failed.
create or replace function private.page_cursor_decode(p_cursor text, out t timestamptz, out id uuid)
language plpgsql stable set search_path = '' as $$
declare v text; j jsonb;
begin
  if p_cursor is null then return; end if;
  if pg_catalog.length(p_cursor) > 512 or p_cursor !~ '^[A-Za-z0-9_-]+$' then
    perform private.fail('validation_failed');
  end if;
  v := pg_catalog.translate(p_cursor, '-_', '+/');
  v := v || pg_catalog.repeat('=', (4 - pg_catalog.length(v) % 4) % 4);
  begin
    j := pg_catalog.convert_from(pg_catalog.decode(v, 'base64'), 'UTF8')::jsonb;
    t := (j ->> 't')::timestamptz;
    id := (j ->> 'i')::uuid;
  exception when others then
    perform private.fail('validation_failed');
  end;
  if t is null or id is null then perform private.fail('validation_failed'); end if;
end $$;

-- ------------------------------------------------------------
-- [SCC-5a] BP-104 / D47: one source for "when was this business decision made". Same
-- expressions as the 0021 svc_submit_appeal business arms.
-- ------------------------------------------------------------
create or replace function private.appeal_decision_at(p_business uuid, p_subject_type text, p_subject_id uuid)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select case p_subject_type
    when 'case' then (select c.resolved_at from public.cases c
                      where c.id = p_subject_id and c.business_id = p_business and c.upheld)
    when 'strike' then (select s.issued_at from public.strikes s
                        where s.id = p_subject_id and s.business_id = p_business and s.revoked_at is null)
    when 'auto_pause' then (select pg_catalog.max(a.at) from public.audit_log a
                            join public.offers o on o.id = p_subject_id
                            where a.action = 'offer.auto_paused' and a.entity_id = p_subject_id::text
                              and o.business_id = p_business and o.status = 'paused' and o.paused_by = 'system')
  end
$$;

-- [SCC-5b] BP-44 / founder §2.3: who may appeal a business subject. The owner always; a
-- manager only for subjects inside their Issues branches (a case on one of them, or a strike
-- / auto-pause on an offer running at one of them). Branch-less cases and strikes without an
-- offer: owner only. Mirrors cases_read / case_business_reply. Staff devices have no
-- team_members row, so never.
create or replace function private.actor_can_appeal(p_user uuid, p_business uuid, p_subject_type text, p_subject_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_branches uuid[]; v_offer uuid; v_branch uuid;
begin
  if p_user is null or p_business is null then return false; end if;
  if private.actor_is_owner(p_user, p_business) then return true; end if;
  v_branches := private.user_managed_branch_ids(p_user, p_business, 'issues');
  if pg_catalog.cardinality(v_branches) = 0 then return false; end if;
  if p_subject_type = 'case' then
    select c.branch_id into v_branch from public.cases c where c.id = p_subject_id and c.business_id = p_business;
    return v_branch is not null and v_branch = any (v_branches);
  end if;
  v_offer := case p_subject_type
    when 'strike' then (select s.offer_id from public.strikes s where s.id = p_subject_id and s.business_id = p_business)
    when 'auto_pause' then (select o.id from public.offers o where o.id = p_subject_id and o.business_id = p_business)
  end;
  return v_offer is not null and exists (
    select 1 from public.offer_branches ob where ob.offer_id = v_offer and ob.branch_id = any (v_branches));
end $$;

-- [SCC-5c] BP-104: the appeal block the apps render next to a decision ("Appeal by {date}").
create or replace function private.appeal_info(p_subject_type text, p_subject_id uuid, p_business uuid, p_actor uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_decision timestamptz := private.appeal_decision_at(p_business, p_subject_type, p_subject_id);
  v_end      timestamptz;
  a          public.appeals;
  v_can      boolean;
begin
  if v_decision is null then return null; end if;
  v_end := least(private.add_local_days(v_decision, private.setting_num('appeals.window_days', 14)::int),
                 v_decision + interval '14 days');
  select * into a from public.appeals x
   where x.subject_type = p_subject_type and x.subject_id = p_subject_id and x.status <> 'withdrawn'
   order by x.submitted_at desc limit 1;
  v_can := private.actor_can_appeal(p_actor, p_business, p_subject_type, p_subject_id);
  return pg_catalog.jsonb_build_object(
    'appealable', v_can and a.id is null and pg_catalog.now() <= v_end,
    'can_appeal', v_can, 'decision_at', v_decision, 'window_ends_at', v_end,
    'appeal', case when a.id is null then null else pg_catalog.jsonb_build_object(
                'appeal_id', a.id, 'status', a.status, 'reply_due_at', a.reply_due_at) end);
end $$;

-- ------------------------------------------------------------
-- [SCC-4] BA-22 / BP-44 / OQ-GAP-37 (G1): one Issues inbox item. Reporter first names only
-- (never email, phone, photo or reporter ids). Not client-executable.
-- ------------------------------------------------------------
create or replace function private.business_case_json(k public.cases, p_actor uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'case_id', k.id, 'branch_id', k.branch_id,
    'branch_name', (select b.name from public.branches b where b.id = k.branch_id),
    'offer_id', k.offer_id,
    'offer_title', (select o.title from public.offers o where o.id = k.offer_id),
    'reason', k.reason, 'priority', k.priority, 'status', k.status,
    'report_count', k.report_count,
    'reporters', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'first_name', p.first_name, 'reported_at', r.created_at,
               'reason', r.reason, 'comment', r.comment) order by r.created_at, r.id)
        from public.reports r left join public.profiles p on p.id = r.reporter_id
       where r.case_id = k.id), '[]'::jsonb),
    'business_deadline_at', k.business_deadline_at,
    'business_replied_at', k.business_replied_at,
    'business_marked_fixed_at', k.business_marked_fixed_at,
    'outcome', k.outcome, 'upheld', k.upheld, 'resolved_at', k.resolved_at,
    'created_at', k.created_at,
    'can_reply', k.status not in ('resolved', 'closed'),
    'appeal', case when k.upheld and k.resolved_at is not null
                   then private.appeal_info('case', k.id, k.business_id, p_actor) end)
$$;

-- [SCC-4] Issues inbox (Part 3 §14.1 get_business_cases). Owner: every case of the business
-- (incl. branch-less online cases). Manager: cases on their Issues branches. Staff devices
-- and students: not_allowed. p_status: null = all, 'open', 'closed' (resolved or closed).
-- p_case_id: one case (same shape; not_found when not visible, never revealing it exists).
create or replace function public.get_business_cases(
  p_business_id uuid, p_status text default null, p_case_id uuid default null,
  p_cursor text default null, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  v_owner    boolean;
  v_branches uuid[];
  c          record;
  v_lim      int := least(greatest(coalesce(p_limit, 30), 1), 30);
  v_items    jsonb;
  v_next     text;
begin
  if v_uid is null then perform private.fail('unauthenticated'); end if;
  if p_business_id is null or (p_status is not null and p_status not in ('open', 'closed')) then
    perform private.fail('validation_failed');
  end if;
  v_owner := private.actor_is_owner(v_uid, p_business_id);
  v_branches := private.user_managed_branch_ids(v_uid, p_business_id, 'issues');
  if not v_owner and pg_catalog.cardinality(v_branches) = 0 then perform private.fail('not_allowed'); end if;
  select * into c from private.page_cursor_decode(p_cursor);

  with page as (
    select k.id, k.created_at from public.cases k
     where k.business_id = p_business_id
       and (v_owner or (k.branch_id is not null and k.branch_id = any (v_branches)))
       and (p_case_id is null or k.id = p_case_id)
       and (p_status is null
            or (p_status = 'open'   and k.status not in ('resolved', 'closed'))
            or (p_status = 'closed' and k.status in ('resolved', 'closed')))
       and (c.t is null or (k.created_at, k.id) < (c.t, c.id))
     order by k.created_at desc, k.id desc
     limit v_lim + 1),
  numbered as (
    select page.id, page.created_at,
           pg_catalog.row_number() over (order by page.created_at desc, page.id desc) as rn,
           pg_catalog.count(*) over () as total
      from page)
  select coalesce(pg_catalog.jsonb_agg(private.business_case_json(k, v_uid) order by n.rn)
                    filter (where n.rn <= v_lim), '[]'::jsonb),
         pg_catalog.max(case when n.total > v_lim and n.rn = v_lim
                             then private.page_cursor_encode(n.created_at, n.id) end)
    into v_items, v_next
    from numbered n join public.cases k on k.id = n.id;

  if p_case_id is not null and v_items = '[]'::jsonb then perform private.fail('not_found'); end if;
  return pg_catalog.jsonb_build_object('items', v_items, 'next_cursor', v_next);
end $$;

-- ------------------------------------------------------------
-- [SCC-5d] BP-104: decisions a business can appeal (upheld cases, strikes, automatic pauses)
-- from the last 90 days (strike lifetime), scoped like the Issues inbox. Bounded, no paging.
-- ------------------------------------------------------------
create or replace function public.get_business_decisions(p_business_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid      uuid := (select auth.uid());
  v_owner    boolean;
  v_branches uuid[];
  v_since    timestamptz := pg_catalog.now() - interval '90 days';
begin
  if v_uid is null then perform private.fail('unauthenticated'); end if;
  if p_business_id is null then perform private.fail('validation_failed'); end if;
  v_owner := private.actor_is_owner(v_uid, p_business_id);
  v_branches := private.user_managed_branch_ids(v_uid, p_business_id, 'issues');
  if not v_owner and pg_catalog.cardinality(v_branches) = 0 then perform private.fail('not_allowed'); end if;

  return pg_catalog.jsonb_build_object('items', coalesce((
    select pg_catalog.jsonb_agg(d.item order by d.decision_at desc, d.item ->> 'subject_id') from (
      select k.resolved_at as decision_at, pg_catalog.jsonb_build_object(
               'subject_type', 'case', 'subject_id', k.id, 'case_id', k.id, 'offer_id', k.offer_id,
               'offer_title', (select o.title from public.offers o where o.id = k.offer_id),
               'branch_id', k.branch_id, 'reason', k.reason::text, 'outcome', k.outcome,
               'appeal', private.appeal_info('case', k.id, p_business_id, v_uid)) as item
        from public.cases k
       where k.business_id = p_business_id and k.upheld and k.resolved_at > v_since
         and private.actor_can_appeal(v_uid, p_business_id, 'case', k.id)
      union all
      select s.issued_at, pg_catalog.jsonb_build_object(
               'subject_type', 'strike', 'subject_id', s.id, 'case_id', s.case_id, 'offer_id', s.offer_id,
               'offer_title', (select o.title from public.offers o where o.id = s.offer_id),
               'branch_id', null, 'reason', s.reason, 'outcome', null, 'expires_at', s.expires_at,
               'appeal', private.appeal_info('strike', s.id, p_business_id, v_uid))
        from public.strikes s
       where s.business_id = p_business_id and s.revoked_at is null and s.issued_at > v_since
         and private.actor_can_appeal(v_uid, p_business_id, 'strike', s.id)
      union all
      select private.appeal_decision_at(p_business_id, 'auto_pause', o.id), pg_catalog.jsonb_build_object(
               'subject_type', 'auto_pause', 'subject_id', o.id, 'case_id', null, 'offer_id', o.id,
               'offer_title', o.title, 'branch_id', null, 'reason', 'auto_paused', 'outcome', null,
               'appeal', private.appeal_info('auto_pause', o.id, p_business_id, v_uid))
        from public.offers o
       where o.business_id = p_business_id and o.status = 'paused' and o.paused_by = 'system'
         and o.deleted_at is null
         and private.appeal_decision_at(p_business_id, 'auto_pause', o.id) > v_since
         and private.actor_can_appeal(v_uid, p_business_id, 'auto_pause', o.id)
    ) d), '[]'::jsonb));
end $$;

-- ------------------------------------------------------------
-- [SCC-5e] REPLACES public.svc_submit_appeal (latest: 0021_api_support.sql:1830).
-- Changes:
--  (1) Business permission: private.actor_can_appeal (owner, or an Issues manager for a
--      subject on their own branches; founder §2.3) instead of "owner or any manager with
--      can_reply_issues" (OQ-SCC-8, second AI review: auth change).
--  (2) Business decision time: private.appeal_decision_at (same expressions); partner arms
--      unchanged.
--  (3) R5 / SCC-C2: the SQL private.broadcast('admin:queue', ...) is removed; the result
--      carries _broadcasts [{topic 'admin:queue', event 'queue_changed', payload
--      {entity 'appeal', id}, private true}] for appeal-submit to send after the RPC returns.
--  (4) Built-ins schema-qualified. Signature, window maths, lock, insert, audit and enqueue
--      unchanged.
-- ------------------------------------------------------------
create or replace function public.svc_submit_appeal(
  p_actor uuid, p_appellant_type text, p_appellant_id uuid, p_subject_type text, p_subject_id uuid, p_body text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_body     text := pg_catalog.btrim(coalesce(p_body, ''));
  v_decision timestamptz;
  v_due      timestamptz;
  v_id       uuid;
  v_users    uuid[];
begin
  if pg_catalog.char_length(v_body) not between 1 and 10000
     or coalesce(p_appellant_type, '') not in ('business', 'partner')
     or coalesce(p_subject_type, '') not in ('case', 'strike', 'auto_pause', 'earning', 'partner_suspension')
     or (p_appellant_type = 'business' and p_subject_type not in ('case', 'strike', 'auto_pause'))
     or (p_appellant_type = 'partner' and p_subject_type not in ('earning', 'partner_suspension')) then
    perform private.fail('validation_failed');
  end if;

  -- Business: owner, or an Issues manager for a subject on their branches. Partner: the lead.
  if p_appellant_type = 'business' then
    if not private.actor_can_appeal(p_actor, p_appellant_id, p_subject_type, p_subject_id) then
      perform private.fail('not_allowed');
    end if;
    v_users := private.business_owner_ids(p_appellant_id);
  else
    if not exists (select 1 from public.partner_users pu
                   where pu.partner_id = p_appellant_id and pu.user_id = p_actor and pu.role = 'lead') then
      perform private.fail('not_allowed');
    end if;
    select coalesce(pg_catalog.array_agg(pu.user_id), '{}') into v_users from public.partner_users pu
    where pu.partner_id = p_appellant_id and pu.role = 'lead';
  end if;

  v_decision := case
    when p_appellant_type = 'business' then private.appeal_decision_at(p_appellant_id, p_subject_type, p_subject_id)
    when p_subject_type = 'earning' then (select coalesce(e.decided_at, e.created_at) from public.partner_earnings e
                         where e.id = p_subject_id and e.partner_id = p_appellant_id and e.status in ('held', 'rejected'))
    when p_subject_type = 'partner_suspension' then (select coalesce(p.suspended_at, p.updated_at) from public.partners p
                                    where p.id = p_subject_id and p.id = p_appellant_id and p.status = 'suspended')
  end;
  if v_decision is null then perform private.fail('not_found'); end if;

  if pg_catalog.now() > private.add_local_days(v_decision, private.setting_num('appeals.window_days', 14)::int)
     or pg_catalog.now() > v_decision + interval '14 days' then
    perform private.fail('appeal_window_closed');
  end if;

  -- One appeal per subject (a withdrawn appeal may be re-submitted inside the window).
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('appeal:' || p_subject_type || ':' || p_subject_id::text, 42));
  if exists (select 1 from public.appeals a where a.subject_type = p_subject_type
               and a.subject_id = p_subject_id and a.status <> 'withdrawn') then
    perform private.fail('appeal_exists');
  end if;

  v_due := private.add_working_days(pg_catalog.now(), private.setting_num('appeals.reply_working_days', 10)::int);
  insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id, decision_at, body, reply_due_at)
  values (p_appellant_type, p_appellant_id, p_subject_type, p_subject_id, v_decision, v_body, v_due)
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, case when p_appellant_type = 'business' then 'business_user' else 'partner' end,
          'appeal.submit', 'public.appeals', v_id::text,
          pg_catalog.jsonb_build_object('subject_type', p_subject_type, 'reply_due_at', v_due));
  perform private.enqueue_many('appeal.received', v_users,
    case when p_appellant_type = 'business' then p_appellant_id end,
    pg_catalog.jsonb_build_object('appeal_id', v_id, 'reply_due_at', v_due), 'appeal_received:' || v_id);
  -- Review fix (D47, BP-104, ADM-74 email workflow): STUCO is told by email; the admin screen is P1b.
  perform private.enqueue_many('admin.appeal_received',
    (select coalesce(pg_catalog.array_agg(a.user_id), '{}') from public.admin_users a
      where a.active and a.role in ('super_admin', 'support')),
    null,
    pg_catalog.jsonb_build_object('appeal_id', v_id, 'appellant_type', p_appellant_type,
                                  'subject_type', p_subject_type, 'reply_due_at', v_due),
    'appeal_admin:' || v_id);
  return pg_catalog.jsonb_build_object('appeal_id', v_id, 'status', 'submitted', 'reply_due_at', v_due,
    'decision_at', v_decision,
    '_broadcasts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'admin:queue', 'event', 'queue_changed',
      'payload', pg_catalog.jsonb_build_object('entity', 'appeal', 'id', v_id), 'private', true)));
end $$;

-- ------------------------------------------------------------
-- [SCC-3] STU-60 / F08: the signed-in student's own reports, newest first, with a
-- student-facing status. Never returns other reporters, report counts, admin ids, business
-- deadlines or upheld. Staff devices have no reports, so they get an empty page.
-- ------------------------------------------------------------
create or replace function public.get_my_reports(p_cursor text default null, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  c       record;
  v_lim   int := least(greatest(coalesce(p_limit, 30), 1), 30);
  v_items jsonb;
  v_next  text;
begin
  if v_uid is null then perform private.fail('unauthenticated'); end if;
  select * into c from private.page_cursor_decode(p_cursor);
  with page as (
    select r.id, r.case_id, r.created_at, r.reason, r.comment, r.photo_path is not null as has_photo,
           r.offer_id, r.branch_id, r.business_id,
           k.status, k.outcome, k.resolved_at, k.closed_at,
           o.title as offer_title, b.display_name as business_name, br.name as branch_name,
           (select pg_catalog.max(m.created_at) from public.case_messages m
             where m.case_id = r.case_id and m.visible_to in ('student', 'both')
               and m.author_type in ('admin', 'system')) as last_reply_at
      from public.reports r
      join public.cases k on k.id = r.case_id
      left join public.offers o on o.id = r.offer_id
      left join public.businesses b on b.id = r.business_id
      left join public.branches br on br.id = r.branch_id
     where r.reporter_id = v_uid
       and (c.t is null or (r.created_at, r.id) < (c.t, c.id))
     order by r.created_at desc, r.id desc
     limit v_lim + 1),
  numbered as (
    select page.*, pg_catalog.row_number() over (order by page.created_at desc, page.id desc) as rn,
           pg_catalog.count(*) over () as total
      from page)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'report_id', x.id, 'case_id', x.case_id, 'reported_at', x.created_at,
           'reason', x.reason, 'comment', x.comment, 'has_photo', x.has_photo,
           'offer_id', x.offer_id, 'offer_title', x.offer_title,
           'business_id', x.business_id, 'business_name', x.business_name,
           'branch_id', x.branch_id, 'branch_name', x.branch_name,
           'status', case x.status
                       when 'waiting_student' then 'needs_info'
                       when 'waiting_business' then 'investigating'
                       else x.status::text end,
           'outcome', x.outcome, 'resolved_at', coalesce(x.resolved_at, x.closed_at),
           'last_reply_at', x.last_reply_at,
           'can_reply', x.status <> 'closed')
         order by x.rn) filter (where x.rn <= v_lim), '[]'::jsonb),
         pg_catalog.max(case when x.total > v_lim and x.rn = v_lim
                             then private.page_cursor_encode(x.created_at, x.id) end)
    into v_items, v_next
    from numbered x;
  return pg_catalog.jsonb_build_object('items', v_items, 'next_cursor', v_next);
end $$;

-- ------------------------------------------------------------
-- [SCC-1b] STU-36 / ADM-33 / Flow 27: waitlist-join (join). Service role only. Exactly one
-- of p_user / p_email. Saves the entry first, then (if ticked) the 'waitlist' consent row
-- (OQ-GAP-18 ordering). An unticked box never withdraws: it means "no new consent".
-- City: a known city by id, else the typed name matched to a known city (name or slug),
-- else the cleaned-up typed name. Never coordinates.
-- ------------------------------------------------------------
create or replace function public.svc_waitlist_join(
  p_user uuid, p_email text, p_city_id uuid, p_city_name text,
  p_alert_opt_in boolean, p_consent_version text, p_source text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email   text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, ''))), '');
  v_city    public.cities;
  v_name    text;
  v_id      uuid;
  v_created boolean := false;
  v_consent boolean := false;
  v_version text := pg_catalog.btrim(coalesce(p_consent_version, ''));
begin
  if (p_user is null) = (v_email is null)
     or coalesce(p_source, '') not in ('student_app', 'web')
     or p_alert_opt_in is null
     or (p_alert_opt_in and pg_catalog.char_length(v_version) not between 1 and 40)
     or (v_email is not null and (pg_catalog.length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$')) then
    perform private.fail('validation_failed');
  end if;
  if p_user is not null then
    if not exists (select 1 from public.profiles p where p.id = p_user and p.status = 'active') then
      perform private.fail('account_inactive');
    end if;
  end if;

  if p_city_id is not null then
    select * into v_city from public.cities c where c.id = p_city_id;
    if not found then perform private.fail('validation_failed'); end if;
  else
    v_name := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_city_name, '')), '\s+', ' ', 'g');
    if pg_catalog.char_length(v_name) not between 1 and 80 then perform private.fail('validation_failed'); end if;
    select * into v_city from public.cities c
     where pg_catalog.lower(c.name) = pg_catalog.lower(v_name)
        or c.slug operator(extensions.=) v_name::extensions.citext
     order by c.created_at limit 1;
  end if;
  v_name := coalesce(v_city.name, v_name);

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'waitlist:' || coalesce(p_user::text, v_email) || ':' || pg_catalog.lower(v_name), 42));
  select w.id into v_id from public.waitlist w
   where pg_catalog.lower(w.city_name) = pg_catalog.lower(v_name)
     and ((p_user is not null and w.user_id = p_user)
          or (p_user is null and w.email operator(extensions.=) v_email::extensions.citext));
  if not found then
    insert into public.waitlist (user_id, email, city_name, city_id)
    values (p_user, v_email, v_name, v_city.id) returning id into v_id;
    v_created := true;
  end if;

  if p_alert_opt_in and not private.waitlist_alert_opted_in(v_id) then
    insert into public.consent_records (user_id, document, version, granted, source, waitlist_id)
    values (p_user, 'waitlist', v_version, true, p_source, v_id);
    v_consent := true;
  end if;

  return pg_catalog.jsonb_build_object(
    'waitlist_id', v_id, 'created', v_created, 'city_id', v_city.id, 'city_name', v_name,
    'city_slug', v_city.slug, 'consent_recorded', v_consent,
    'launch_alert', private.waitlist_alert_opted_in(v_id));
end $$;

-- [SCC-1c] F29 "withdraw at any time": signed-in withdrawal of the launch alert. Guests
-- withdraw through the launch email (one-off, ADM-33).
create or replace function public.svc_waitlist_alert_withdraw(p_user uuid, p_waitlist uuid, p_source text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_changed boolean := false;
begin
  if p_user is null or p_waitlist is null or coalesce(p_source, '') not in ('student_app', 'web') then
    perform private.fail('validation_failed');
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('waitlist_alert:' || p_waitlist::text, 42));
  if not exists (select 1 from public.waitlist w where w.id = p_waitlist and w.user_id = p_user) then
    perform private.fail('not_found');
  end if;
  if private.waitlist_alert_opted_in(p_waitlist) then
    insert into public.consent_records (user_id, document, version, granted, source, waitlist_id)
    select p_user, 'waitlist', cr.version, false, p_source, p_waitlist
      from public.consent_records cr
     where cr.waitlist_id = p_waitlist and cr.document = 'waitlist'
     order by cr.created_at desc limit 1;
    v_changed := true;
  end if;
  return pg_catalog.jsonb_build_object('waitlist_id', p_waitlist, 'launch_alert', false, 'changed', v_changed);
end $$;

-- [SCC-1d] STU-37 / ADM-29: suggest a business. Merges by Google place id, else by name +
-- city among place-less leads. One count per signed-in user per lead; guests always count
-- (CAPTCHA and rate limits in the Edge Function). The lead id is never returned.
create or replace function public.svc_suggest_business(
  p_user uuid, p_business_name text, p_google_place_id text, p_city_id uuid, p_reason text, p_source text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name   text := pg_catalog.regexp_replace(pg_catalog.btrim(coalesce(p_business_name, '')), '\s+', ' ', 'g');
  v_place  text := nullif(pg_catalog.btrim(coalesce(p_google_place_id, '')), '');
  v_reason text := nullif(pg_catalog.btrim(coalesce(p_reason, '')), '');
  v_lead   uuid;
  v_merged boolean := false;
  v_dup    boolean := false;
begin
  if pg_catalog.char_length(v_name) not between 1 and 120
     or (v_place is not null and (pg_catalog.char_length(v_place) not between 10 and 300 or v_place !~ '^[A-Za-z0-9_-]+$'))
     or (v_reason is not null and pg_catalog.char_length(v_reason) > 500)
     or coalesce(p_source, '') not in ('student_app', 'web') then
    perform private.fail('validation_failed');
  end if;
  if p_city_id is not null and not exists (select 1 from public.cities c where c.id = p_city_id) then
    perform private.fail('validation_failed');
  end if;
  if p_user is not null and not exists (select 1 from public.profiles p where p.id = p_user and p.status = 'active') then
    perform private.fail('account_inactive');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    'lead:' || coalesce(v_place, pg_catalog.lower(v_name) || ':' || coalesce(p_city_id::text, '')), 42));
  if v_place is not null then
    select l.id into v_lead from public.leads l where l.google_place_id = v_place
     order by (l.stage <> 'lost') desc, l.created_at limit 1;
  else
    select l.id into v_lead from public.leads l
     where l.google_place_id is null and pg_catalog.lower(l.business_name) = pg_catalog.lower(v_name)
       and l.city_id is not distinct from p_city_id and l.stage <> 'lost'
     order by l.created_at limit 1;
  end if;

  if v_lead is null then
    insert into public.leads (business_name, google_place_id, city_id, source, suggested_by, stage)
    values (v_name, v_place, p_city_id, 'student_suggestion', p_user, 'new') returning id into v_lead;
  else
    v_merged := true;
    v_dup := p_user is not null and exists (
      select 1 from public.lead_suggestions s where s.lead_id = v_lead and s.user_id = p_user);
  end if;

  if not v_dup then
    insert into public.lead_suggestions (lead_id, user_id, reason, source)
    values (v_lead, p_user, v_reason, p_source);
    if v_merged then
      update public.leads set suggestion_count = suggestion_count + 1 where id = v_lead;
    end if;
  end if;
  return pg_catalog.jsonb_build_object('status', 'received', 'merged', v_merged, 'has_place_id', v_place is not null);
end $$;

-- ------------------------------------------------------------
-- [G3] ADM-33 / Flow 27 (integration §9.3): one-off launch email to waitlist entries of a
-- live city whose latest 'waitlist' consent row is a grant. Admin (super_admin, sales; aal2
-- via is_admin). Idempotent: notified_at + dedupe key waitlist_alert:{id}. The audit row
-- carries counts only (no emails). Guest emails travel in the queue payload, which notify
-- blanks after sending (BLANK_PAYLOAD_TYPES). The payload also carries waitlist_id (review fix):
-- notify passes it to svc_check_message, which re-checks THAT entry's consent at send time.
-- ------------------------------------------------------------
create or replace function public.admin_send_waitlist_launch_alert(p_city uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c         public.cities;
  w         record;
  v_users   int := 0;
  v_guests  int := 0;
  v_skipped int := 0;
begin
  if not private.is_admin('{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('reason_required'); end if;
  select * into c from public.cities where id = p_city;
  if not found then perform private.fail('not_found'); end if;
  if c.status <> 'live' then perform private.fail('not_allowed', pg_catalog.jsonb_build_object('reason', 'city_not_live')); end if;
  for w in select x.* from public.waitlist x
            where (x.city_id = p_city or (x.city_id is null and pg_catalog.lower(x.city_name) = pg_catalog.lower(c.name)))
              and x.notified_at is null
            order by x.created_at, x.id
            for update skip locked loop
    if not private.waitlist_alert_opted_in(w.id) then v_skipped := v_skipped + 1; continue; end if;
    if w.user_id is not null then
      perform private.enqueue('waitlist.launch_alert', w.user_id, null,
        pg_catalog.jsonb_build_object('city_name', c.name, 'city_slug', c.slug, 'waitlist_id', w.id), 'waitlist_alert:' || w.id);
      v_users := v_users + 1;
    else
      perform private.enqueue('waitlist.launch_alert', null, null,
        pg_catalog.jsonb_build_object('email', w.email, 'city_name', c.name, 'city_slug', c.slug, 'waitlist_id', w.id),
        'waitlist_alert:' || w.id);
      v_guests := v_guests + 1;
    end if;
    update public.waitlist set notified_at = pg_catalog.now() where id = w.id;
  end loop;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason, request_id)
  values ((select auth.uid()), 'admin', 'waitlist.launch_alert', 'public.cities', p_city::text,
          pg_catalog.jsonb_build_object('users', v_users, 'guests', v_guests, 'skipped_no_consent', v_skipped),
          pg_catalog.btrim(p_reason), private.current_request_id());
  return pg_catalog.jsonb_build_object('queued_users', v_users, 'queued_guests', v_guests, 'skipped_no_consent', v_skipped);
end $$;

-- ------------------------------------------------------------
-- [SCC-2b] STU-05 / D38a (founder §2.4): referral-attach. Service role only. Once, within
-- referral.attach_window_days of sign-up, only while referral_recorded_at is null; never
-- changes a recorded code. Self-referral refused with the unknown-code answer. A student
-- already verified (or already redeemed) earns the partner the same as a sign-up code
-- (accrue_partner_earning is idempotent and applies D38a's 12-month rule).
-- SCC-C3: referral_window_closed carries {days}; the result carries partner_type.
-- ------------------------------------------------------------
create or replace function public.svc_attach_referral(p_user uuid, p_partner_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  p          public.profiles;
  v_partner  public.partners;
  v_code     text := pg_catalog.upper(pg_catalog.btrim(coalesce(p_partner_code, '')));
  v_days     int := private.setting_num('referral.attach_window_days', 7)::int;
  v_verified timestamptz;
  v_first    timestamptz;
  v_ref      uuid;
  v_type     text;
begin
  if p_user is null then perform private.fail('validation_failed'); end if;
  select * into p from public.profiles where id = p_user for update;
  if not found then perform private.fail('not_found'); end if;
  if p.status <> 'active' then perform private.fail('account_inactive'); end if;

  if p.referral_recorded_at is not null then
    -- Safe retry after the Edge idempotency record has expired: the same code is a replay.
    select pt.type::text into v_type from public.referrals r join public.partners pt on pt.id = r.partner_id
     where r.user_id = p_user and pt.code operator(extensions.=) v_code::extensions.citext;
    if found then
      return pg_catalog.jsonb_build_object('attached', true, 'already_attached', true,
        'partner_id', p.partner_id, 'partner_type', v_type, 'recorded_at', p.referral_recorded_at);
    end if;
    perform private.fail('referral_already_recorded');
  end if;
  if pg_catalog.now() > p.created_at + pg_catalog.make_interval(days => v_days) then
    perform private.fail('referral_window_closed', pg_catalog.jsonb_build_object('days', v_days));
  end if;

  if v_code !~ '^[A-Z0-9]{4,12}$' then perform private.fail('invalid_partner_code'); end if;
  select * into v_partner from public.partners pt
   where pt.code operator(extensions.=) v_code::extensions.citext and pt.status = 'active';
  if not found then perform private.fail('invalid_partner_code'); end if;
  -- A partner member cannot refer themselves (fraud; same answer as an unknown code).
  if exists (select 1 from public.partner_users pu where pu.partner_id = v_partner.id and pu.user_id = p_user) then
    perform private.fail('invalid_partner_code');
  end if;

  select pg_catalog.max(v.verified_at) into v_verified from public.verifications v
   where v.user_id = p_user and v.status = 'verified';
  select pg_catalog.min(r.created_at) into v_first from public.redemptions r
   where r.user_id = p_user and r.reversed_at is null;

  -- signed_up_at = profile creation keeps D38a's "12 months after sign-up" honest; the
  -- fraud spike check keys on greatest(signed_up_at, created_at) (R3, ACO's job_fraud_flags).
  insert into public.referrals (partner_id, user_id, city_id, signed_up_at, verified_at, first_redemption_at)
  values (v_partner.id, p_user, coalesce(v_partner.city_id, p.home_city_id), p.created_at, v_verified, v_first)
  on conflict (user_id) do nothing
  returning id into v_ref;
  if v_ref is null then perform private.fail('referral_already_recorded'); end if;

  update public.profiles set referral_recorded_at = pg_catalog.now(), partner_id = v_partner.id
   where id = p_user and referral_recorded_at is null
  returning * into p;

  if v_verified is not null then
    perform private.accrue_partner_earning(p_user, 'verification');   -- also pays first_redemption if set
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_user, 'student', 'referral.attach', 'public.referrals', v_ref::text,
          pg_catalog.jsonb_build_object('partner_id', v_partner.id, 'verified', v_verified is not null));
  return pg_catalog.jsonb_build_object('attached', true, 'already_attached', false,
    'partner_id', v_partner.id, 'partner_type', v_partner.type::text, 'recorded_at', p.referral_recorded_at);
end $$;

-- ------------------------------------------------------------
-- [SCC-6b] partner_users had no protect trigger: analytics_id is server-generated and never
-- changes (as for business_users, 0021:249-251). Consent columns are guarded by [SCC-6c],
-- not by tg_protect_columns (which lets admins through).
-- ------------------------------------------------------------
drop trigger if exists protect_columns on public.partner_users;
create trigger protect_columns before update on public.partner_users for each row
  execute function private.tg_protect_columns('analytics_id', 'created_at');

-- [SCC-6c] BA-32 / STU-83 / D59: consent columns are never changed by a client or admin
-- session, only by set_analytics_consent (a definer function, so current_user is the owner).
-- A client insert always starts opted out. Trigger names sort before protect_columns and
-- stamp_analytics_opt_in, so the guard sees the client's value first.
create or replace function private.tg_consent_columns_server_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.analytics_opt_in := false;
      new.analytics_opt_in_at := null;
    elsif new.analytics_opt_in is distinct from old.analytics_opt_in
       or new.analytics_opt_in_at is distinct from old.analytics_opt_in_at then
      raise exception 'Column "analytics_opt_in" can only be changed by STUCO'
        using errcode = '42501', hint = 'Use set_analytics_consent';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists consent_server_only on public.business_users;
create trigger consent_server_only before insert or update on public.business_users
  for each row execute function private.tg_consent_columns_server_only();
drop trigger if exists consent_server_only on public.partner_users;
create trigger consent_server_only before insert or update on public.partner_users
  for each row execute function private.tg_consent_columns_server_only();
-- STU-83 (OQ-SCC-6 accepted, SCC-C6): students too, so every analytics change writes a
-- consent_records row. profiles has no client insert policy; the guard covers both anyway.
drop trigger if exists consent_server_only on public.profiles;
create trigger consent_server_only before insert or update on public.profiles
  for each row execute function private.tg_consent_columns_server_only();

-- Timestamp stamped by the server however the flag changes (0011's generic trigger function).
drop trigger if exists stamp_analytics_opt_in on public.business_users;
create trigger stamp_analytics_opt_in before update of analytics_opt_in on public.business_users
  for each row execute function private.tg_stamp_analytics_opt_in();
drop trigger if exists stamp_analytics_opt_in on public.partner_users;
create trigger stamp_analytics_opt_in before update of analytics_opt_in on public.partner_users
  for each row execute function private.tg_stamp_analytics_opt_in();

-- [SCC-6d] BA-32 / STU-83 / INF-17: set (never toggle) the caller's analytics consent and log
-- it in consent_records. p_surface 'student' (profiles), 'business' (business_users: owners
-- and managers; staff devices refused), 'partner' (every partner_users row of the caller:
-- consent is personal). No-op on repeat, so a PostgREST retry is safe without an
-- Idempotency-Key (precedent set_marketing_consent, 0021 §11).
create or replace function public.set_analytics_consent(
  p_surface text, p_granted boolean, p_version text, p_source text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_version text := pg_catalog.btrim(coalesce(p_version, ''));
  v_source  text;
  v_n       int;
  v_at      timestamptz;
begin
  if v_uid is null then perform private.fail('unauthenticated'); end if;
  if coalesce(p_surface, '') not in ('student', 'business', 'partner') or p_granted is null
     or pg_catalog.char_length(v_version) not between 1 and 40
     or (p_source is not null and p_source not in ('student_app', 'business_app', 'web', 'portal')) then
    perform private.fail('validation_failed');
  end if;
  -- D59: staff devices never send analytics, so they can never opt in either.
  if private.staff_device_id() is not null then perform private.fail('forbidden'); end if;
  v_source := coalesce(p_source, case p_surface when 'student' then 'student_app'
                                                when 'business' then 'business_app' else 'web' end);

  if p_surface = 'student' then
    if not exists (select 1 from public.profiles pr where pr.id = v_uid) then perform private.fail('not_found'); end if;
    update public.profiles set analytics_opt_in = p_granted
     where id = v_uid and analytics_opt_in is distinct from p_granted;
    get diagnostics v_n = row_count;
    select pr.analytics_opt_in_at into v_at from public.profiles pr where pr.id = v_uid;
  elsif p_surface = 'business' then
    if not exists (select 1 from public.business_users bu where bu.user_id = v_uid) then perform private.fail('not_found'); end if;
    update public.business_users set analytics_opt_in = p_granted
     where user_id = v_uid and analytics_opt_in is distinct from p_granted;
    get diagnostics v_n = row_count;
    select bu.analytics_opt_in_at into v_at from public.business_users bu where bu.user_id = v_uid;
  else
    if not exists (select 1 from public.partner_users pu where pu.user_id = v_uid) then perform private.fail('not_found'); end if;
    update public.partner_users set analytics_opt_in = p_granted
     where user_id = v_uid and analytics_opt_in is distinct from p_granted;
    get diagnostics v_n = row_count;
    select pg_catalog.max(pu.analytics_opt_in_at) into v_at from public.partner_users pu where pu.user_id = v_uid;
  end if;

  if v_n > 0 then
    insert into public.consent_records (user_id, document, version, granted, source)
    values (v_uid, 'analytics', v_version, p_granted, v_source);
  end if;
  return pg_catalog.jsonb_build_object('surface', p_surface, 'analytics_opt_in', p_granted,
                                       'analytics_opt_in_at', v_at, 'changed', v_n > 0);
end $$;

-- [SCC-6e] Server capture gate (analytics-events.md §1 "Consent gate", D57/D59): the
-- analytics id to send a server event as, and whether the person opted in. Never returns a
-- user id. Staff devices -> no identity. Service role only (_shared/analytics.ts).
create or replace function public.svc_analytics_identity(p_user uuid, p_surface text, p_partner uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid; v_opt boolean;
begin
  if p_user is null or coalesce(p_surface, '') not in ('student', 'business', 'partner') then
    perform private.fail('validation_failed');
  end if;
  if exists (select 1 from public.staff_devices sd where sd.auth_user_id = p_user) then
    return pg_catalog.jsonb_build_object('distinct_id', null, 'opt_in', false, 'reason', 'staff_device');
  end if;
  if p_surface = 'student' then
    select pr.analytics_id, pr.analytics_opt_in and pr.status = 'active' into v_id, v_opt
      from public.profiles pr where pr.id = p_user;
  elsif p_surface = 'business' then
    select bu.analytics_id, bu.analytics_opt_in into v_id, v_opt
      from public.business_users bu where bu.user_id = p_user;
  else
    select pu.analytics_id, pu.analytics_opt_in into v_id, v_opt
      from public.partner_users pu
     where pu.user_id = p_user and (p_partner is null or pu.partner_id = p_partner)
     order by pu.created_at, pu.partner_id limit 1;
  end if;
  if v_id is null or not coalesce(v_opt, false) then
    return pg_catalog.jsonb_build_object('distinct_id', null, 'opt_in', false, 'reason', 'not_opted_in');
  end if;
  return pg_catalog.jsonb_build_object('distinct_id', v_id, 'opt_in', true, 'reason', null);
end $$;

-- ------------------------------------------------------------
-- [SCC-7] REPLACES public.svc_profile_bootstrap (latest: 0017_service_rpcs.sql:170).
-- Changes:
--  (1) New trailing parameter p_privacy_version (OQ-GAP-30, founder §4): the 'privacy'
--      consent row records it (falls back to p_terms_version when null/blank, so existing
--      positional callers keep working). The 12-argument overload is dropped first so
--      PostgREST never sees two candidates.
--  (2) SCC-C1 / R18 / D74: a login email already on another profile raises
--      login_email_in_use (was email_in_use, retired in 0022); under_age carries
--      {"min_age": account.min_age}.
--  (3) Flow 27: guest waitlist entries for the proven login email are linked to the new
--      profile (email cleared; their consent rows keep waitlist_id), unless the student
--      already has an entry for that city.
--  (4) Email and partner-code comparisons use citext semantics (operator(extensions.=));
--      with search_path '' the bare = compared citext as case-sensitive text.
--  (5) Built-ins schema-qualified. Age check, D06 limit, member-code retry, referral once,
--      installation_signups and return shape unchanged.
-- ------------------------------------------------------------
drop function if exists public.svc_profile_bootstrap(uuid, text, text, date, text, boolean, text, boolean, text, text, uuid, text);
create or replace function public.svc_profile_bootstrap(
  p_user              uuid,
  p_first_name        text,
  p_last_name         text,
  p_dob               date,
  p_email             text,
  p_student_intent    boolean,
  p_terms_version     text,
  p_marketing         boolean default false,
  p_partner_code      text default null,
  p_installation_hash text default null,       -- salted hash of the installation id
  p_home_city         uuid default null,
  p_source            text default 'student_app',
  p_privacy_version   text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_partner public.partners;
  v_n       int;
  v_try     int := 0;
  v_code    char(5);
  v_min_age int := private.setting_num('account.min_age', 16)::int;
begin
  select member_code into v_code from public.profiles where id = p_user;
  if found then return pg_catalog.jsonb_build_object('created', false, 'member_code', v_code); end if;

  if p_dob > current_date - pg_catalog.make_interval(years => v_min_age) then
    perform private.fail('under_age', pg_catalog.jsonb_build_object('min_age', v_min_age));
  end if;

  -- D06: max N new student accounts per phone in the window.
  if p_installation_hash is not null then
    select pg_catalog.count(*) into v_n from private.installation_signups
    where installation_hash = p_installation_hash
      and created_at > pg_catalog.now() - pg_catalog.make_interval(days => private.setting_num('devices.new_accounts_window_days', 30)::int);
    if v_n >= private.setting_num('devices.new_accounts_per_install', 2) then
      perform private.fail('device_signup_limit');
    end if;
  end if;

  if nullif(pg_catalog.btrim(p_partner_code), '') is not null then
    select * into v_partner from public.partners
    where code operator(extensions.=) pg_catalog.upper(pg_catalog.btrim(p_partner_code))::extensions.citext
      and status = 'active';
    if not found then perform private.fail('invalid_partner_code'); end if;
  end if;

  if exists (select 1 from public.profiles where login_email operator(extensions.=) p_email::extensions.citext) then
    perform private.fail('login_email_in_use');
  end if;

  -- Retry only on a (rare) member_code collision.
  loop
    begin
      insert into public.profiles (id, first_name, last_name, date_of_birth, login_email, student_intent,
                                   show_student_offers, home_city_id, partner_id, marketing_opt_in,
                                   marketing_opt_in_at, terms_version, last_active_at)
      values (p_user, pg_catalog.btrim(p_first_name), pg_catalog.btrim(p_last_name), p_dob, p_email, p_student_intent,
              p_student_intent, p_home_city, v_partner.id, coalesce(p_marketing, false),
              case when p_marketing then pg_catalog.now() end, p_terms_version, pg_catalog.now())
      returning member_code into v_code;
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 5 then raise; end if;
    end;
  end loop;

  insert into public.consent_records (user_id, document, version, granted, source) values
    (p_user, 'student_terms', p_terms_version, true, p_source),
    (p_user, 'privacy',       coalesce(nullif(pg_catalog.btrim(p_privacy_version), ''), p_terms_version), true, p_source),
    (p_user, 'marketing',     p_terms_version, coalesce(p_marketing, false), p_source);

  -- D38a: one referral per student, recorded once. referral_recorded_at is stamped when the
  -- referral row is created and is never cleared, so a second code can never be added
  -- (even after the D38a job has cleared referrals.user_id).
  if v_partner.id is not null
     and (select p.referral_recorded_at from public.profiles p where p.id = p_user) is null then
    insert into public.referrals (partner_id, user_id, city_id)
    values (v_partner.id, p_user, coalesce(v_partner.city_id, p_home_city))
    on conflict (user_id) do nothing;
    if found then
      update public.profiles set referral_recorded_at = pg_catalog.now()
       where id = p_user and referral_recorded_at is null;
    end if;
  end if;

  -- Flow 27: "Guest gives an email, signs up later with the same email": link the entry.
  -- profile-bootstrap only passes a login email the session has proved.
  -- Review fix: the guest's launch-alert consent rows are adopted too, so the student can read
  -- them (consent_read) and they appear in the data export.
  with linked as (
    update public.waitlist w set user_id = p_user, email = null
     where w.email operator(extensions.=) p_email::extensions.citext and w.user_id is null
       and not exists (select 1 from public.waitlist x
                       where x.user_id = p_user and pg_catalog.lower(x.city_name) = pg_catalog.lower(w.city_name))
    returning w.id)
  update public.consent_records c set user_id = p_user
    from linked l where c.waitlist_id = l.id and c.user_id is null;

  if p_installation_hash is not null then
    insert into private.installation_signups (installation_hash, user_id)
    values (p_installation_hash, p_user) on conflict do nothing;
  end if;

  return pg_catalog.jsonb_build_object('created', true, 'member_code', v_code);
end $$;

-- ============================================================
-- 0022 · cron-infra · functions phase (35_cron_infra.sql)
-- 1. Broadcast relay for pg_cron jobs (D75, founder decisions §3.2: broadcasts are sent by an
--    Edge Function after commit, never from SQL).
-- 2. BP-45 case deadline reminders and escalation (D48).
-- 3. pg_cron jobs that broadcast moved to the relay (job_offers_go_live, job_privacy_complaint_alerts).
--    job_fraud_flags, job_partner_budget_expiry and job_guarantee_check belong to admin-city-ops
--    (integration rulings R1, R3) and are not touched here.
-- 4. Mocked location is a fraud signal only, never a block (founder decisions §3.2; ruling R20).
-- 5. Weekly clean-up of unused anonymous staff-device users (OQ-GAP-11, SG3).
-- Grants in 95_cron_infra.sql.
-- ============================================================

-- ---------- 1. Broadcast relay ----------

-- Hands Realtime messages from a pg_cron job to cron-dispatch (job broadcast_relay), which sends
-- them through the Realtime REST API. pg_net queues the request in the job's transaction and
-- sends it only after commit, so a rolled-back job never announces anything. Best effort, like
-- the old private.broadcast: a missing Vault secret or a pg_net failure never fails the job.
-- p_messages: [{topic, event, payload, private}], ids and counts only (cron-dispatch re-validates
-- topic, event and payload shape). Batches of 200 (cron-dispatch cap). Returns the number queued.
create or replace function private.relay_broadcasts(p_messages jsonb)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  v_n     int;
  v_batch jsonb;
  i       int := 0;
begin
  if p_messages is null or pg_catalog.jsonb_typeof(p_messages) <> 'array' then return 0; end if;
  v_n := pg_catalog.jsonb_array_length(p_messages);
  if v_n = 0 then return 0; end if;
  begin
    while i * 200 < v_n loop
      select pg_catalog.jsonb_agg(x.e order by x.o) into v_batch
      from pg_catalog.jsonb_array_elements(p_messages) with ordinality as x(e, o)
      where x.o > i * 200 and x.o <= (i + 1) * 200;
      perform private.call_edge('cron-dispatch',
        pg_catalog.jsonb_build_object('job', 'broadcast_relay', 'messages', v_batch));
      i := i + 1;
    end loop;
  exception when others then
    raise warning 'relay_broadcasts failed: %', sqlerrm;
    return 0;
  end;
  return v_n;
end $$;

-- One relay message as a one-element array (keeps the job bodies short: v_msgs || relay_message(...)).
create or replace function private.relay_message(p_topic text, p_event text, p_payload jsonb, p_private boolean default true)
returns jsonb language sql immutable set search_path = '' as $$
  select pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'topic', p_topic, 'event', p_event, 'payload', coalesce(p_payload, '{}'::jsonb), 'private', p_private))
$$;

-- ---------- 2. BP-45: case deadline reminders and escalation ----------

-- REPLACES private.job_case_deadlines (latest: 0015_cron.sql:250). Changes (BP-45, D48, D75):
--   1. Reminder times are relative to business_deadline_at (notified + cases.business_reply_hours,
--      48 h): "24 h left" at deadline - 24 h, "4 h left" (the 44 h reminder) at deadline - 4 h,
--      identical to 24 h / 44 h after notification while the setting is 48. A reminder whose
--      time has passed the deadline is never sent (the case escalates instead), and the "4 h
--      left" loop runs first and also stamps the 24 h column, so a catch-up run after an outage
--      sends only the latest reminder. Payloads and dedupe keys unchanged.
--   2. Reminders need business_notified_at set, escalated_at null and an open business
--      (deleted_at null). Escalation still happens for a closed business (the admin should know).
--   3. Escalation also writes audit_log 'case.escalated' and queues admin.case_escalated to every
--      active super_admin, moderator and support admin (dedupe case_esc:<case>:<admin>), so a
--      missed broadcast never loses it.
--   4. admin:queue broadcasts (case_escalated, case_sla_breach) go through private.relay_broadcasts,
--      never realtime.send. Sets stuco.actor_type = system. Result adds 'relayed'.
create or replace function private.job_case_deadlines()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_high   int := private.setting_num('cases.high_priority_hours', 4)::int;
  r        record;
  v_24 int := 0; v_44 int := 0; v_esc int := 0; v_sla int := 0;
  v_admins uuid[];
  v_msgs   jsonb := '[]'::jsonb;
begin
  perform pg_catalog.set_config('stuco.actor_type', 'system', true);
  select coalesce(pg_catalog.array_agg(a.user_id), '{}') into v_admins
  from public.admin_users a where a.active and a.role in ('super_admin', 'moderator', 'support');

  -- "4 hours left" first, so a catch-up run sends only the latest reminder.
  for r in
    update public.cases c
       set business_reminded_44h_at = pg_catalog.now(),
           business_reminded_24h_at = coalesce(c.business_reminded_24h_at, pg_catalog.now())
     where c.status not in ('resolved', 'closed') and c.business_replied_at is null
       and c.business_reminded_44h_at is null and c.escalated_at is null
       and c.business_notified_at is not null
       and c.business_deadline_at > pg_catalog.now()
       and c.business_deadline_at - interval '4 hours' <= pg_catalog.now()
       and exists (select 1 from public.businesses b where b.id = c.business_id and b.deleted_at is null)
    returning c.id, c.business_id
  loop
    v_44 := v_44 + 1;
    perform private.enqueue_many('case.business_reminder', private.case_recipients(r.id), r.business_id,
      pg_catalog.jsonb_build_object('case_id', r.id, 'hours_left', 4), 'case_rem44:' || r.id);
  end loop;

  for r in
    update public.cases c set business_reminded_24h_at = pg_catalog.now()
     where c.status not in ('resolved', 'closed') and c.business_replied_at is null
       and c.business_reminded_24h_at is null and c.escalated_at is null
       and c.business_notified_at is not null
       and c.business_deadline_at > pg_catalog.now()
       and c.business_deadline_at - interval '24 hours' <= pg_catalog.now()
       and exists (select 1 from public.businesses b where b.id = c.business_id and b.deleted_at is null)
    returning c.id, c.business_id
  loop
    v_24 := v_24 + 1;
    perform private.enqueue_many('case.business_reminder', private.case_recipients(r.id), r.business_id,
      pg_catalog.jsonb_build_object('case_id', r.id, 'hours_left', 24), 'case_rem24:' || r.id);
  end loop;

  -- No reply by the deadline: escalate to the admins, who may pause the offer (F08).
  for r in
    update public.cases c set escalated_at = pg_catalog.now()
     where c.status not in ('resolved', 'closed') and c.business_replied_at is null
       and c.escalated_at is null and c.business_deadline_at <= pg_catalog.now()
    returning c.id, c.business_id, c.priority
  loop
    v_esc := v_esc + 1;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'case.escalated', 'public.cases', r.id::text,
            pg_catalog.jsonb_build_object('business_id', r.business_id, 'priority', r.priority));
    perform private.enqueue_many('admin.case_escalated', v_admins, null,
      pg_catalog.jsonb_build_object('case_id', r.id, 'priority', r.priority), 'case_esc:' || r.id);
    v_msgs := v_msgs || private.relay_message('admin:queue', 'case_escalated',
      pg_catalog.jsonb_build_object('case_id', r.id));
  end loop;

  -- High priority ("store refused") without an admin after 4 h. Clock hours in P1; unchanged
  -- apart from the relay.
  for r in
    select c.id from public.cases c
    where c.priority = 'high' and c.status = 'received' and c.assigned_admin is null
      and c.created_at <= pg_catalog.now() - pg_catalog.make_interval(hours => c_high)
      and not exists (select 1 from public.audit_log a where a.action = 'case.sla_breach' and a.entity_id = c.id::text)
  loop
    v_sla := v_sla + 1;
    insert into public.audit_log (actor_type, action, entity, entity_id)
    values ('system', 'case.sla_breach', 'public.cases', r.id::text);
    v_msgs := v_msgs || private.relay_message('admin:queue', 'case_sla_breach',
      pg_catalog.jsonb_build_object('case_id', r.id));
  end loop;

  return pg_catalog.jsonb_build_object('reminded_24h', v_24, 'reminded_44h', v_44, 'escalated', v_esc,
    'sla_breach', v_sla, 'relayed', private.relay_broadcasts(v_msgs));
end $$;

-- ---------- 3. Other pg_cron jobs that broadcast: move to the relay (D75) ----------

-- REPLACES private.job_offers_go_live (latest: 0015_cron.sql:65). Changes: the two per-offer
-- broadcasts (stock:offer:<id> status, private since the review fix; biz:<id> offer_status_changed, private) are
-- collected and handed to private.relay_broadcasts after the loop instead of private.broadcast.
-- Everything else identical (pg_catalog-qualified).
create or replace function private.job_offers_go_live()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; v_o int := 0; v_e int := 0; v_msgs jsonb := '[]'::jsonb;
begin
  perform pg_catalog.set_config('stuco.actor_type', 'system', true);
  for r in
    update public.offers set status = 'live'
     where status = 'scheduled' and starts_at <= pg_catalog.now()
       and (ends_at is null or ends_at > pg_catalog.now()) and deleted_at is null
    returning id, business_id
  loop
    v_o := v_o + 1;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'offer.go_live', 'public.offers', r.id::text, pg_catalog.jsonb_build_object('status', 'live'));
    v_msgs := v_msgs
      || private.relay_message('stock:offer:' || r.id, 'status', pg_catalog.jsonb_build_object('status', 'live'), true)
      || private.relay_message('biz:' || r.business_id, 'offer_status_changed',
           pg_catalog.jsonb_build_object('id', r.id, 'status', 'live'));
  end loop;

  update public.events set status = 'live'
   where status = 'scheduled' and starts_at <= pg_catalog.now() and ends_at > pg_catalog.now() and deleted_at is null;
  get diagnostics v_e = row_count;
  perform private.relay_broadcasts(v_msgs);
  return pg_catalog.jsonb_build_object('offers', v_o, 'events', v_e);
end $$;

-- REPLACES private.job_privacy_complaint_alerts (latest: 0021_api_support.sql:2051). Changes: the
-- admin:queue privacy_complaint_ack_due broadcast goes through private.relay_broadcasts instead of
-- private.broadcast. Audit row, admin email and dedupe key identical.
create or replace function private.job_privacy_complaint_alerts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d_alert  int := private.setting_num('privacy_complaints.alert_day', 21)::int;
  r record; v_n int := 0;
  v_admins uuid[];
  v_msgs jsonb := '[]'::jsonb;
begin
  select coalesce(pg_catalog.array_agg(a.user_id), '{}') into v_admins from public.admin_users a
  where a.active and a.role in ('super_admin', 'support');
  for r in
    select pc.id, pc.ack_due_at from public.privacy_complaints pc
    where pc.acknowledged_at is null
      and pc.status not in ('resolved', 'closed')
      and pc.submitted_at <= pg_catalog.now() - pg_catalog.make_interval(days => d_alert)
      and not exists (select 1 from public.audit_log a
                      where a.action = 'privacy_complaint.ack_alert' and a.entity_id = pc.id::text)
  loop
    v_n := v_n + 1;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'privacy_complaint.ack_alert', 'public.privacy_complaints', r.id::text,
            pg_catalog.jsonb_build_object('ack_due_at', r.ack_due_at));
    v_msgs := v_msgs || private.relay_message('admin:queue', 'privacy_complaint_ack_due',
      pg_catalog.jsonb_build_object('complaint_id', r.id, 'ack_due_at', r.ack_due_at));
    perform private.enqueue_many('admin.privacy_complaint_ack_due', v_admins, null,
      pg_catalog.jsonb_build_object('complaint_id', r.id, 'ack_due_at', r.ack_due_at), 'pc_ack21:' || r.id);
  end loop;
  perform private.relay_broadcasts(v_msgs);
  return pg_catalog.jsonb_build_object('alerted', v_n);
end $$;

-- ---------- 4. Mocked location is a signal only ----------

-- REPLACES public.svc_geofence_result (latest: 0013_rpc_core.sql:171). Changes (founder decisions
-- §3.2 "mocked location = fraud signal only, never a block"; integration ruling R20): the
-- 'confirmed' branch no longer requires "not coalesce(p_mocked, false)", so classification uses
-- accuracy and distance only. p_mocked stays in the signature (callers unchanged); the mocked flag
-- is still stored by svc_record_location_sample in private.location_samples (purged within 24 h)
-- as the fraud signal. No new fraud rule (INF-44 is P1b).
create or replace function public.svc_geofence_result(
  p_branch uuid, p_lat double precision, p_lng double precision,
  p_accuracy_m numeric, p_mocked boolean default false)
returns table (result text, distance_m numeric)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_radius   int;
  v_dist     numeric;
  v_max_acc  numeric := private.setting_num('redeem.accuracy_max_m', 50);
  v_cap      numeric := private.setting_num('redeem.allowance_cap_m', 20);
  v_cap_unc  numeric := private.setting_num('redeem.unconfirmed_cap_m', 200);
begin
  select b.radius_m,
         extensions.st_distance(b.location,
           extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography)
    into v_radius, v_dist
  from public.branches b where b.id = p_branch;
  if not found then return query select 'too_far'::text, null::numeric; return; end if;

  -- Confirmed: good accuracy, within radius plus a small accuracy allowance. A mocked fix is
  -- not refused here (signal only, kept in private.location_samples).
  if coalesce(p_accuracy_m, 9999) <= v_max_acc
     and v_dist <= v_radius + least(p_accuracy_m, v_cap) then
    return query select 'confirmed', pg_catalog.round(v_dist, 1);
  -- Unconfirmed: poor accuracy, but plausibly at the branch. Business decides (D13).
  elsif v_dist <= v_radius + least(coalesce(p_accuracy_m, v_cap_unc), v_cap_unc) then
    return query select 'unconfirmed', pg_catalog.round(v_dist, 1);
  else
    return query select 'too_far', pg_catalog.round(v_dist, 1);
  end if;
end $$;

-- ---------- 5. Weekly clean-up of unused anonymous staff-device users (OQ-GAP-11, SG3) ----------

-- True when p_user is an anonymous Auth user that is safe to delete:
--   * anonymous, created and last signed in more than staff_devices.cleanup_idle_hours ago (never
--     below 24 h), and no session created or refreshed within that time (an open "Join as staff"
--     or business-signup check wizard keeps refreshing, so it is never touched);
--   * no staff_devices row that is active or was revoked within the idle time (never linked, or
--     linked and revoked long ago: device-revoke normally deletes the user at once; this catches
--     a failed Auth call);
--   * not a person in any role and no consent record (kept by J5; a clean-up must never trigger
--     their cascade);
--   * not referenced by a NO ACTION foreign key to auth.users (deleteUser would fail every week).
--     The 0022 pgTAP drift guard compares this list with pg_constraint, so a new NO ACTION or
--     RESTRICT reference fails CI until it is added here.
create or replace function private.staff_user_deletable(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with cfg as (
    select pg_catalog.make_interval(hours => greatest(24,
             private.setting_num('staff_devices.cleanup_idle_hours', 24)::int)) as idle
  )
  select exists (
    select 1 from auth.users u, cfg
    where u.id = p_user and u.is_anonymous
      and u.created_at < pg_catalog.now() - cfg.idle
      and coalesce(u.last_sign_in_at, u.created_at) < pg_catalog.now() - cfg.idle
      and not exists (select 1 from auth.sessions s
                      where s.user_id = u.id
                        and greatest(s.created_at, s.updated_at) >= pg_catalog.now() - cfg.idle)
      and not exists (select 1 from public.staff_devices d
                      where d.auth_user_id = u.id
                        and (d.revoked_at is null or d.revoked_at >= pg_catalog.now() - cfg.idle))
      and not exists (select 1 from public.profiles x where x.id = u.id)
      and not exists (select 1 from public.business_users x where x.user_id = u.id)
      and not exists (select 1 from public.admin_users x where x.user_id = u.id)
      and not exists (select 1 from public.partner_users x where x.user_id = u.id)
      and not exists (select 1 from public.team_members x where x.user_id = u.id)
      and not exists (select 1 from public.consent_records x where x.user_id = u.id)
      -- NO ACTION references to auth.users (pg_constraint confdeltype = 'a').
      and not exists (select 1 from public.businesses x where x.created_by = u.id)
      and not exists (select 1 from public.offers x where u.id in (x.created_by, x.approved_by, x.last_edited_by))
      and not exists (select 1 from public.punch_card_templates x where u.id in (x.created_by, x.last_edited_by))
      and not exists (select 1 from public.team_members x where x.invited_by = u.id)
      and not exists (select 1 from public.staff_devices x where u.id in (x.linked_by, x.revoked_by))
      and not exists (select 1 from private.device_link_tokens x where x.created_by = u.id)
      and not exists (select 1 from private.invites x where u.id in (x.created_by, x.accepted_by))
      and not exists (select 1 from public.settings x where x.updated_by = u.id)
      and not exists (select 1 from public.domain_requests x where x.resolved_by = u.id)
      and not exists (select 1 from public.verifications x where x.reviewed_by = u.id)
  )
$$;

-- Weekly (Sunday 04:45 UTC, 65_cron_infra.sql): up to 1000 eligible ids, oldest first, sent to
-- cron-dispatch job staff_user_cleanup in batches of 200 (Appendix A1 cap). Ids only; cron-dispatch
-- re-checks each one with svc_staff_user_cleanup_check before the Auth admin delete.
create or replace function private.job_staff_user_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_ids   uuid[];
  v_batch uuid[];
  v_total int;
  v_sent  int := 0;
  i       int := 0;
begin
  select coalesce(pg_catalog.array_agg(x.id order by x.created_at, x.id), '{}') into v_ids from (
    select u.id, u.created_at from auth.users u
    where u.is_anonymous and private.staff_user_deletable(u.id)
    order by u.created_at, u.id
    limit 1000) x;
  v_total := pg_catalog.cardinality(v_ids);
  while i * 200 < v_total loop
    v_batch := v_ids[i * 200 + 1 : (i + 1) * 200];
    perform private.call_edge('cron-dispatch',
      pg_catalog.jsonb_build_object('job', 'staff_user_cleanup', 'user_ids', pg_catalog.to_jsonb(v_batch)));
    v_sent := v_sent + pg_catalog.cardinality(v_batch);
    i := i + 1;
  end loop;
  return pg_catalog.jsonb_build_object('queued', v_sent, 'batches', i);
end $$;

-- cron-dispatch's per-user re-check (Appendix A1 "re-reads state before acting"). Locks the
-- device row (if any) so a concurrent revoke waits; raises validation_failed (null id), not_found
-- (no such Auth user) or deletion_not_due (no longer eligible), which cron-dispatch counts as
-- skipped. Returns {user_id, linked}. EXECUTE: service_role only.
create or replace function public.svc_staff_user_cleanup_check(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_linked boolean;
begin
  if p_user is null then perform private.fail('validation_failed'); end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then perform private.fail('not_found'); end if;
  perform 1 from public.staff_devices d where d.auth_user_id = p_user for update;
  if not private.staff_user_deletable(p_user) then perform private.fail('deletion_not_due'); end if;
  select exists (select 1 from public.staff_devices d where d.auth_user_id = p_user) into v_linked;
  return pg_catalog.jsonb_build_object('user_id', p_user, 'linked', v_linked);
end $$;

-- ============================================================
-- 36_integrations — functions phase (Stage G cluster `integrations`, integration design §9.1.0b)
-- Callers: affiliate-click (§9.1.3), media-sign (§9.1.2), partner-payout-details (§9.1.5),
-- resend-webhook (§9.1.4). No function here broadcasts from SQL (R5): svc_online_offer_click passes
-- redeem_offer's `_broadcasts` through for the Edge Function to send after commit (R4).
-- ============================================================

-- ---------- affiliate-click (API Part 2 §7.4; STU-38, STU-43, INF-10, ADM-66) ----------

-- REPLACES public.svc_affiliate_click (latest: 0017_service_rpcs.sql:1147). Changes (0022):
--  (1) input validation (user, offer, platform ios|android|web) → validation_failed;
--  (2) kill_affiliate on → feature_disabled (the Edge Function checks first; defence in depth);
--  (3) the profile must exist (not_found) and be active (account_inactive);
--  (4) missing / deleted / not live / not started → not_found (was not_live, Part 2 §7.4);
--      past ends_at → ended;
--  (5) pg_catalog qualification. Click id generation, insert and result shape unchanged.
create or replace function public.svc_affiliate_click(p_user uuid, p_offer uuid, p_platform text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  a     public.affiliate_offers;
  p     public.profiles;
  v_cid text;
  v_b   bytea := extensions.gen_random_bytes(20);
begin
  if p_user is null or p_offer is null or p_platform is null or p_platform not in ('ios', 'android', 'web') then
    perform private.fail('validation_failed');
  end if;
  if private.flag_on('kill_affiliate') then perform private.fail('feature_disabled'); end if;
  select * into p from public.profiles where id = p_user;
  if not found then perform private.fail('not_found'); end if;
  if p.status <> 'active' then perform private.fail('account_inactive'); end if;
  select * into a from public.affiliate_offers
   where id = p_offer and status = 'live' and deleted_at is null and starts_at <= pg_catalog.now();
  if not found then perform private.fail('not_found'); end if;
  if a.ends_at is not null and a.ends_at <= pg_catalog.now() then perform private.fail('ended'); end if;
  if a.audience = 'students_only' and not private.user_is_verified(p_user) then perform private.fail('tier_locked'); end if;
  -- 'stc_' + 20 base32 characters (a–z, 2–7); 256 is a multiple of 32, so no bias. No personal data.
  select 'stc_' || pg_catalog.string_agg(
           pg_catalog.substr('abcdefghijklmnopqrstuvwxyz234567', (pg_catalog.get_byte(v_b, i) % 32) + 1, 1), '' order by i)
    into v_cid from pg_catalog.generate_series(0, 19) i;
  insert into public.affiliate_clicks (click_id, affiliate_offer_id, user_id, city_id, platform)
  values (v_cid, a.id, p_user, p.home_city_id, p_platform);
  return pg_catalog.jsonb_build_object('click_id', v_cid,
    'url', pg_catalog.replace(a.url_template, '{click_id}', v_cid), 'code', a.code);
end $$;

-- affiliate-click, business source (Part 2 §7.4): an online_link offer is one redemption (frequency,
-- limits, counters and the partner first-redemption earning all inside redeem_offer) plus the
-- offer's URL. Replays of the same key return the same redemption and URL (redeem_offer's replay).
-- Passes redeem_offer's `_broadcasts` through untouched (R4): the Edge Function strips and sends it.
create or replace function public.svc_online_offer_click(p_user uuid, p_offer uuid, p_idem text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_res jsonb; v_url text;
begin
  if p_user is null or p_offer is null then perform private.fail('validation_failed'); end if;
  if private.flag_on('kill_affiliate') then perform private.fail('feature_disabled'); end if;
  v_res := public.redeem_offer(p_user, p_offer, null, 'online_click'::public.redemption_method, p_idem,
                               'not_applicable', null, null, null, null);
  select o.url into v_url from public.offers o where o.id = p_offer;
  if v_url is null then perform private.fail('not_found'); end if;   -- online_url_required makes this unreachable
  return v_res || pg_catalog.jsonb_build_object('url', v_url);
end $$;

-- ---------- media-sign (API Part 2 §9.9; BP-18, INF-24, STU-58; OQ-GAP-98) ----------

-- media-sign authorisation. Never trusts the client; returns how access was granted so the Edge
-- Function can require aal2 on the admin path. Staff devices never upload (scan only), revoked or
-- not. Brand images: owner only (BP-18). Branch banner: owner or manager with content rights on
-- that branch. Offer image: owner, or a manager whose content scope covers every branch of the
-- offer. case_photo: an active student; entity = the business being reported (the case does not
-- exist yet). Admin path: super_admin / moderator on a live (not deleted) business.
create or replace function public.svc_media_access(p_actor uuid, p_target text, p_entity uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_biz uuid; v_member boolean := false; v_branches uuid[];
begin
  if p_actor is null or p_entity is null or p_target is null
     or p_target not in ('business_logo', 'business_banner', 'branch_banner', 'offer_image', 'case_photo') then
    perform private.fail('validation_failed');
  end if;
  if exists (select 1 from public.staff_devices sd where sd.auth_user_id = p_actor) then
    return pg_catalog.jsonb_build_object('allowed', false, 'via', null, 'business_id', null);
  end if;
  if p_target = 'case_photo' then
    if exists (select 1 from public.profiles p where p.id = p_actor and p.status = 'active')
       and exists (select 1 from public.businesses b where b.id = p_entity and b.deleted_at is null) then
      return pg_catalog.jsonb_build_object('allowed', true, 'via', 'student', 'business_id', p_entity);
    end if;
    return pg_catalog.jsonb_build_object('allowed', false, 'via', null, 'business_id', null);
  end if;
  if p_target in ('business_logo', 'business_banner') then
    select b.id into v_biz from public.businesses b where b.id = p_entity and b.deleted_at is null;
    v_member := v_biz is not null and private.actor_is_owner(p_actor, v_biz);
  elsif p_target = 'branch_banner' then
    select br.business_id into v_biz from public.branches br where br.id = p_entity and br.deleted_at is null;
    v_member := v_biz is not null and private.actor_can_manage_branch(p_actor, p_entity, 'content');
  else                                                                 -- offer_image
    select o.business_id into v_biz from public.offers o
     where o.id = p_entity and o.deleted_at is null and o.status not in ('ended', 'rejected');
    v_branches := private.offer_branch_ids(p_entity);
    v_member := v_biz is not null and (private.actor_is_owner(p_actor, v_biz)
                or (pg_catalog.cardinality(v_branches) > 0
                    and v_branches operator(pg_catalog.<@) private.user_managed_branch_ids(p_actor, v_biz, 'content')));
  end if;
  if v_biz is not null and not v_member
     and exists (select 1 from public.businesses b where b.id = v_biz and b.deleted_at is null)
     and private.actor_is_admin(p_actor, '{super_admin,moderator}') then
    return pg_catalog.jsonb_build_object('allowed', true, 'via', 'admin', 'business_id', v_biz);
  end if;
  return pg_catalog.jsonb_build_object('allowed', coalesce(v_member, false),
                                       'via', case when v_member then 'member' end,
                                       'business_id', case when v_member then v_biz end);
end $$;

-- ---------- partner-payout-details (API Part 3 §12.3; PTR-02, ADM-50) ----------

-- REPLACES public.svc_set_partner_payout_details (latest: 0017_service_rpcs.sql:1085; returned void).
-- The return type changes, so drop + create (grants re-applied in 96_integrations.sql). Changes:
--  (1) partner missing → not_found; caller not the lead, or partner rejected → not_allowed;
--  (2) strict per-method key and format validation in SQL (the server decides), field errors under
--      details.* (validation_failed); details normalised (trimmed, spaces/dashes removed, PayPal
--      email lower-cased) before encryption;
--  (3) method + last4 stored in clear for reads (get_partner_payout_details), key_version = 1;
--  (4) audit row partner.payout_details_set with after = {method} only (never the details);
--  (5) jsonb result {partner_id, method, last4, updated_at}; never the details.
drop function if exists public.svc_set_partner_payout_details(uuid, uuid, text, jsonb);
create function public.svc_set_partner_payout_details(p_user uuid, p_partner uuid, p_method text, p_details jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  pt       public.partners;
  v_keys   text[];
  v_clean  jsonb;
  v_last4  text;
  v_fields jsonb := '{}'::jsonb;
  v_at     timestamptz;
begin
  if p_user is null or p_partner is null then perform private.fail('validation_failed'); end if;
  select * into pt from public.partners where id = p_partner for update;
  if not found then perform private.fail('not_found'); end if;
  if not exists (select 1 from public.partner_users pu
                 where pu.partner_id = p_partner and pu.user_id = p_user and pu.role = 'lead')
     or pt.status = 'rejected' then
    perform private.fail('not_allowed');
  end if;
  if p_method is null or p_method not in ('bank', 'paypal', 'students_union') then
    perform private.fail('invalid_method');
  end if;
  v_keys := case p_method when 'bank' then array['account_name', 'sort_code', 'account_number']
                          when 'paypal' then array['paypal_email']
                          else array['union_name', 'su_reference'] end;
  if p_details is null or pg_catalog.jsonb_typeof(p_details) <> 'object'
     or exists (select 1 from pg_catalog.jsonb_object_keys(p_details) k where k <> all (v_keys))
     or exists (select 1 from pg_catalog.unnest(v_keys) k
                where pg_catalog.jsonb_typeof(p_details -> k) is distinct from 'string') then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields',
      pg_catalog.jsonb_build_object('details', 'Enter every field for this payout method.')));
  end if;
  if p_method = 'bank' then
    v_clean := pg_catalog.jsonb_build_object(
      'account_name',   pg_catalog.btrim(p_details ->> 'account_name'),
      'sort_code',      pg_catalog.regexp_replace(p_details ->> 'sort_code', '[\s-]', '', 'g'),
      'account_number', pg_catalog.regexp_replace(p_details ->> 'account_number', '\s', '', 'g'));
    if pg_catalog.char_length(v_clean ->> 'account_name') not between 2 and 70 then
      v_fields := v_fields || '{"details.account_name": "Enter the name on the account."}'::jsonb; end if;
    if (v_clean ->> 'sort_code') !~ '^[0-9]{6}$' then
      v_fields := v_fields || '{"details.sort_code": "Enter a 6-digit sort code."}'::jsonb; end if;
    if (v_clean ->> 'account_number') !~ '^[0-9]{8}$' then
      v_fields := v_fields || '{"details.account_number": "Enter an 8-digit account number."}'::jsonb; end if;
    v_last4 := pg_catalog.right(v_clean ->> 'account_number', 4);
  elsif p_method = 'paypal' then
    v_clean := pg_catalog.jsonb_build_object('paypal_email',
      pg_catalog.lower(pg_catalog.btrim(p_details ->> 'paypal_email')));
    if pg_catalog.length(v_clean ->> 'paypal_email') > 254
       or (v_clean ->> 'paypal_email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      v_fields := v_fields || '{"details.paypal_email": "Enter your PayPal email address."}'::jsonb; end if;
    v_last4 := pg_catalog.right(pg_catalog.split_part(v_clean ->> 'paypal_email', '@', 1), 4);
  else
    v_clean := pg_catalog.jsonb_build_object('union_name', pg_catalog.btrim(p_details ->> 'union_name'),
                                             'su_reference', pg_catalog.btrim(p_details ->> 'su_reference'));
    if pg_catalog.char_length(v_clean ->> 'union_name') not between 2 and 100 then
      v_fields := v_fields || '{"details.union_name": "Enter the Students'' Union name."}'::jsonb; end if;
    if pg_catalog.char_length(v_clean ->> 'su_reference') not between 2 and 60 then
      v_fields := v_fields || '{"details.su_reference": "Enter the Students'' Union account reference."}'::jsonb; end if;
    v_last4 := pg_catalog.right(v_clean ->> 'su_reference', 4);
  end if;
  if v_fields <> '{}'::jsonb then
    perform private.fail('validation_failed', pg_catalog.jsonb_build_object('fields', v_fields));
  end if;

  insert into private.partner_payout_details (partner_id, details_enc, key_version, method, last4, updated_at)
  values (p_partner, extensions.pgp_sym_encrypt(v_clean::text, private.vault_secret('partner_details_key')),
          1, p_method, v_last4, pg_catalog.now())
  on conflict (partner_id) do update
     set details_enc = excluded.details_enc, key_version = 1, method = excluded.method,
         last4 = excluded.last4, updated_at = pg_catalog.now()
  returning updated_at into v_at;
  update public.partners set payout_method = p_method where id = p_partner;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, request_id)
  values (p_user, 'partner', 'partner.payout_details_set', 'public.partners', p_partner::text,
          pg_catalog.jsonb_build_object('method', p_method), private.current_request_id());
  return pg_catalog.jsonb_build_object('partner_id', p_partner, 'method', p_method, 'last4', v_last4,
                                       'updated_at', v_at);
end $$;

-- Partner members (lead or member) and finance admins (aal2) read the summary only
-- (Part 3 §12.3, PTR-02): method, last4, updated_at, set. Never the details.
create or replace function public.get_partner_payout_details(p_partner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d private.partner_payout_details;
begin
  if (select auth.uid()) is null then perform private.fail('unauthenticated'); end if;
  if p_partner is null then perform private.fail('validation_failed'); end if;
  if not (private.is_partner_member(p_partner) or private.is_admin('{super_admin,finance}')) then
    perform private.fail('not_allowed');
  end if;
  select * into d from private.partner_payout_details where partner_id = p_partner;
  return pg_catalog.jsonb_build_object('partner_id', p_partner, 'method', d.method, 'last4', d.last4,
                                       'updated_at', d.updated_at, 'set', d.partner_id is not null);
end $$;

-- ---------- resend-webhook (Appendix A8; Part 3 §13.5; INF-17, STU-17) ----------

-- Delivery ledger claim (mirrors svc_claim_stripe_event, 0021:2092): 'claimed' | 'done' | 'busy'.
--   'claimed' → process it (new, an earlier attempt failed, or an earlier claim is over 5 minutes old);
--   'done'    → processed successfully before: answer 200;
--   'busy'    → another delivery claimed it under 5 minutes ago: answer 409 so Resend retries.
-- Opportunistic retention: up to 500 processed rows older than 30 days are deleted on each claim.
create or replace function public.svc_claim_resend_event(p_event_id text, p_type text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare n int; e private.resend_events;
begin
  if p_event_id is null or p_event_id !~ '^[A-Za-z0-9_-]{1,100}$'
     or p_type is null or pg_catalog.char_length(p_type) not between 1 and 64 then
    perform private.fail('validation_failed');
  end if;
  delete from private.resend_events r where r.ctid in (
    select x.ctid from private.resend_events x
     where x.processed_at < pg_catalog.now() - interval '30 days' limit 500);
  insert into private.resend_events (id, type, claimed_at) values (p_event_id, p_type, pg_catalog.now())
  on conflict (id) do nothing;
  get diagnostics n = row_count;
  if n = 1 then return 'claimed'; end if;
  update private.resend_events
     set claimed_at = pg_catalog.now(), processed_at = null, error = null, attempts = least(attempts + 1, 32000)
   where id = p_event_id
     and (error is not null
          or (processed_at is null and (claimed_at is null or claimed_at < pg_catalog.now() - interval '5 minutes')));
  get diagnostics n = row_count;
  if n = 1 then return 'claimed'; end if;
  select * into e from private.resend_events where id = p_event_id;
  return case when e.processed_at is not null and e.error is null then 'done' else 'busy' end;
end $$;

-- Marks a claimed event processed. Only a scrubbed snake_case code is stored (provider text can
-- contain recipient addresses; security correction 4.3).
create or replace function public.svc_finish_resend_event(p_id text, p_error text default null)
returns void language sql volatile security definer set search_path = '' as $$
  update private.resend_events set processed_at = pg_catalog.now(), error = private.scrub_code(p_error) where id = p_id
$$;

-- Applies one Resend event (Appendix A8). Permanent bounce → suppression. Complaint → suppression +
-- marketing consent withdrawn (students: profiles.marketing_opt_in = false + consent_records row
-- granted = false; business owners: businesses.marketing_opt_out = true + audit). Transient bounces
-- change nothing. Malformed addresses are skipped. Returns counts only (no addresses).
create or replace function public.svc_apply_resend_event(p_type text, p_emails text[], p_permanent boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email text; v_supp int := 0; v_students int := 0; v_biz int := 0; r record;
  v_prev_actor text := pg_catalog.current_setting('stuco.actor_type', true);
begin
  if p_type is null or p_type not in ('email.bounced', 'email.complained')
     or p_emails is null or pg_catalog.cardinality(p_emails) not between 1 and 50 then
    perform private.fail('validation_failed');
  end if;
  if p_type = 'email.bounced' and not coalesce(p_permanent, false) then
    return pg_catalog.jsonb_build_object('suppressed', 0, 'marketing_withdrawn', 0, 'business_opt_outs', 0);
  end if;
  -- Audit rows written by triggers during this call are labelled 'system'; restored on exit.
  perform pg_catalog.set_config('stuco.actor_type', 'system', true);
  foreach v_email in array p_emails loop
    v_email := pg_catalog.lower(pg_catalog.btrim(coalesce(v_email, '')));
    continue when pg_catalog.length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+$';
    if public.svc_add_email_suppression(v_email, case when p_type = 'email.bounced' then 'bounce' else 'complaint' end) then
      v_supp := v_supp + 1;
    end if;
    if p_type = 'email.complained' then
      for r in update public.profiles p set marketing_opt_in = false
                where p.login_email = v_email::extensions.citext and p.marketing_opt_in
               returning p.id, p.terms_version loop
        insert into public.consent_records (user_id, document, version, granted, source)
        values (r.id, 'marketing', coalesce(r.terms_version, 'unknown'), false, 'email_complaint');
        v_students := v_students + 1;
      end loop;
      for r in update public.businesses b set marketing_opt_out = true
                where b.deleted_at is null and not b.marketing_opt_out
                  and exists (select 1 from public.business_users bu
                                join public.team_members tm on tm.user_id = bu.user_id
                              where bu.email = v_email::extensions.citext and tm.business_id = b.id
                                and tm.role = 'owner' and tm.removed_at is null and tm.accepted_at is not null)
               returning b.id loop
        insert into public.audit_log (actor_type, action, entity, entity_id, after, request_id)
        values ('system', 'business.marketing_opt_out', 'public.businesses', r.id::text,
                pg_catalog.jsonb_build_object('opt_out', true, 'source', 'email_complaint'),
                private.current_request_id());
        v_biz := v_biz + 1;
      end loop;
    end if;
  end loop;
  perform pg_catalog.set_config('stuco.actor_type', coalesce(v_prev_actor, ''), true);
  return pg_catalog.jsonb_build_object('suppressed', v_supp, 'marketing_withdrawn', v_students,
                                       'business_opt_outs', v_biz);
end $$;

-- ============================================================
-- 37_review_fixes · functions phase (Stage G review, 2026-12-09)
-- Functions owned by earlier migrations, redefined with the smallest change that fixes a
-- verified review finding. Same signatures (except svc_revoke_device, noted there), so each ACL is kept (restated in 97_review_fixes).
-- ============================================================

-- REPLACES public.svc_branch_billing_quote (latest: 0021_api_support.sql:1633). Changes: 'already_paid'
-- only while the paid count covers every location (branch reactivation after its slot was reused);
-- open claims count only for live branches (a deactivated branch's open claim no longer hides a
-- new live one); a live 'waived' branch counts as covered (it is never charged, and it never makes
-- a paid branch be re-claimed in its place); returns claim_no, bumped on every re-opened claim
-- (review 2: billing-sync keys each Stripe write per claim).
create or replace function public.svc_branch_billing_quote(p_branch uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  br       public.branches;
  b        public.businesses;
  s        public.subscriptions;
  ch       private.branch_billing_charges;
  v_locs   int;
  v_paid   int;
  v_open   int;
  v_amt    int := 0;
  v_full   int := private.setting_num('plan.fp_extra_location_minor', 4900)::int;
  v_action text := 'none';
  v_reason text;
  v_claim  int;
begin
  select * into br from public.branches where id = p_branch and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  -- Serialise quotes per business so the location and open-claim counts below are consistent.
  perform pg_advisory_xact_lock(hashtextextended('branch_billing:' || br.business_id::text, 42));
  select * into b from public.businesses where id = br.business_id;
  select * into s from public.subscriptions x
  where x.business_id = b.id and x.status in ('active', 'past_due') limit 1;
  select count(*) into v_locs from public.branches x
  where x.business_id = b.id and x.deleted_at is null and x.status in ('pending', 'active');
  -- Review fix: a live branch whose claim was waived (admin_settle_branch_billing) is covered
  -- without an extra location; a deactivated one is not, so its slot can be reused.
  v_paid := coalesce(s.extra_locations, 0) + 1
            + (select count(*)::int from private.branch_billing_charges x
               join public.branches b2 on b2.id = x.branch_id
               where x.business_id = b.id and x.outcome = 'waived'
                 and b2.deleted_at is null and b2.status in ('pending', 'active'));
  -- Review fix: only open claims of branches counted in v_locs. A deactivated branch keeps its
  -- open claim, and subtracting it let a different live branch go unbilled.
  select count(*) into v_open from private.branch_billing_charges x
  join public.branches b2 on b2.id = x.branch_id
  where x.business_id = b.id and x.settled_at is null and x.branch_id <> br.id
    and b2.deleted_at is null and b2.status in ('pending', 'active');
  select * into ch from private.branch_billing_charges where branch_id = br.id;

  -- Review fix: a paid claim only covers this branch while the paid count still covers every
  -- location. A deactivated paid branch whose slot was reused by a new branch is charged again
  -- on reactivation (the count branch below re-opens its claim through ON CONFLICT). Never a
  -- double charge: a 'paid' settle adds its extra location under this same advisory lock. A
  -- waived claim is treated the same way (its waiver is already counted in v_paid).
  if ch.outcome in ('paid', 'waived') and v_locs - v_open <= v_paid then
    v_reason := 'already_paid';
  elsif ch.branch_id is not null and ch.settled_at is null then
    v_reason := 'charge_in_progress';
  elsif b.deleted_at is not null then
    v_reason := 'business_closed';
  elsif s.id is not null and v_locs - v_open > v_paid then
    if b.plan = 'founding_partner' and s.stripe_subscription_id is null
       and (s.year1_end_at is null or now() < s.year1_end_at) then
      v_action := 'fp_year1_charge';
      v_amt := case
        when s.year1_start_at is null or s.year1_end_at is null or now() <= s.year1_start_at then v_full
        else ceil(v_full * extract(epoch from (s.year1_end_at - now()))
                  / extract(epoch from (s.year1_end_at - s.year1_start_at)))::int end;
    else
      v_action := 'subscription_quantity';
    end if;
    insert into private.branch_billing_charges (branch_id, business_id, action, amount_minor)
    values (br.id, b.id, v_action, v_amt)
    on conflict (branch_id) do update
      set action = excluded.action, amount_minor = excluded.amount_minor, claimed_at = now(),
          settled_at = null, outcome = null,
          claim_no = private.branch_billing_charges.claim_no + 1   -- review 2: a new claim, new Stripe keys
    returning claim_no into v_claim;
    update public.branches set billing_pending = true where id = br.id;
  end if;

  return jsonb_build_object(
    'business_id', b.id, 'branch_id', br.id, 'plan', b.plan, 'action', v_action, 'reason', v_reason,
    'claim_no', v_claim,
    'amount_minor', v_amt, 'currency', coalesce(s.currency, 'GBP'),
    'locations', v_locs, 'paid_locations', v_paid, 'extra_locations_required', greatest(v_locs - 1, 0),
    'stripe_customer_id', b.stripe_customer_id, 'stripe_subscription_id', s.stripe_subscription_id,
    'stripe_schedule_id', s.stripe_schedule_id, 'subscription_id', s.id,
    'year1_start_at', s.year1_start_at, 'year1_end_at', s.year1_end_at);
end $$;

-- REPLACES public.svc_check_message (latest: 0017_service_rpcs.sql:1227). Changes: the
-- waitlist.launch_alert consent check reads the waitlist launch-alert consent, not marketing;
-- + p_waitlist (review fix): consent is per waitlist entry, so notify passes the entry id from
-- the queued payload and only THAT entry's consent counts (a withdrawal for Bath is not
-- outweighed by an Exeter opt-in), for account holders and guests alike. A guest launch alert
-- without an entry id is refused. Signature changed, so the old function is dropped (ACL
-- restated in 97_review_fixes).
drop function if exists public.svc_check_message(uuid, text, uuid);
create or replace function public.svc_check_message(p_user uuid, p_type text, p_business uuid default null,
                                                    p_waitlist uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t        public.notification_types;
  p        public.profiles;
  v_lim    jsonb := coalesce(private.setting('notifications.limits'), '{}'::jsonb);
  v_ch     text[];
  v_tz     text := 'Europe/London';
  v_local  timestamp;
  v_defer  timestamptz;
  v_day int; v_week int; v_last timestamptz; v_biz int;
  v_consent boolean;
begin
  select * into t from public.notification_types where key = p_type;
  if not found then return jsonb_build_object('allowed', false, 'reason', 'unknown_type'); end if;
  if t.category <> 'essential'
     and coalesce((private.setting('notifications.kill_switch') #>> '{}')::boolean, false) then
    return jsonb_build_object('allowed', false, 'reason', 'kill_switch');
  end if;
  if not t.enabled then return jsonb_build_object('allowed', false, 'reason', 'type_off'); end if;
  if t.flag_key is not null and not private.flag_on(t.flag_key) then
    return jsonb_build_object('allowed', false, 'reason', 'flag_off');
  end if;
  if p_user is null then           -- e.g. invites sent to an email address
    -- Review fix: a guest launch alert needs that guest entry's current consent.
    if t.key = 'waitlist.launch_alert'
       and not (p_waitlist is not null
                and exists (select 1 from public.waitlist w where w.id = p_waitlist and w.user_id is null)
                and private.waitlist_alert_opted_in(p_waitlist)) then
      return jsonb_build_object('allowed', false, 'reason', 'pref_off');
    end if;
    return jsonb_build_object('allowed', true, 'channels', to_jsonb(t.channels_allowed));
  end if;

  select coalesce(array_agg(c::text), '{}') into v_ch
  from unnest(t.channels_allowed) c
  where not t.user_controllable
     or coalesce((select np.enabled from public.notification_preferences np
                  where np.user_id = p_user and np.type_key = p_type and np.channel = c), t.default_on);

  if t.legal_basis = 'consent' and t.key = 'waitlist.launch_alert' then
    -- Review fix (ADM-33, F29): the launch alert rests on the waitlist launch-alert consent, not
    -- marketing consent. Still current at send time (a withdrawal after queueing suppresses it).
    -- Review fix: with p_waitlist, only that entry (which must be theirs) counts.
    if not exists (select 1 from public.waitlist w
                   where w.user_id = p_user and (p_waitlist is null or w.id = p_waitlist)
                     and private.waitlist_alert_opted_in(w.id)) then
      v_ch := array_remove(v_ch, 'email');
    end if;
  elsif t.legal_basis = 'consent' then                 -- marketing email needs current consent
    select cr.granted into v_consent from public.consent_records cr
    where cr.user_id = p_user and cr.document = 'marketing' order by cr.created_at desc limit 1;
    if not coalesce(v_consent, false) then v_ch := array_remove(v_ch, 'email'); end if;
  end if;
  if cardinality(v_ch) = 0 then return jsonb_build_object('allowed', false, 'reason', 'pref_off'); end if;
  if p_business is not null and exists (select 1 from public.business_mutes m
                                        where m.user_id = p_user and m.business_id = p_business) then
    return jsonb_build_object('allowed', false, 'reason', 'muted');
  end if;
  if not t.counts_toward_limits then return jsonb_build_object('allowed', true, 'channels', to_jsonb(v_ch)); end if;

  -- Quiet hours in the student's home city time zone (D41): defer, don't drop.
  select * into p from public.profiles where id = p_user;
  select c.timezone into v_tz from public.cities c where c.id = p.home_city_id;
  v_tz := coalesce(v_tz, 'Europe/London');
  v_local := now() at time zone v_tz;
  if (p.quiet_from > p.quiet_to and (v_local::time >= p.quiet_from or v_local::time < p.quiet_to))
     or (p.quiet_from < p.quiet_to and v_local::time >= p.quiet_from and v_local::time < p.quiet_to) then
    v_defer := ((case when v_local::time < p.quiet_to then v_local::date else v_local::date + 1 end) + p.quiet_to) at time zone v_tz;
    return jsonb_build_object('allowed', false, 'reason', 'quiet_hours', 'defer_until', v_defer);
  end if;

  select count(*) filter (where ml.sent_at > now() - interval '24 hours'),
         count(*) filter (where ml.sent_at > now() - interval '7 days'),
         max(ml.sent_at),
         count(*) filter (where ml.sent_at > now() - interval '7 days' and ml.business_id = p_business)
    into v_day, v_week, v_last, v_biz
  from private.message_log ml
  where ml.recipient_id = p_user and ml.counts_toward_limits and ml.status = 'sent'
    and ml.sent_at > now() - interval '7 days';

  if v_day >= coalesce((v_lim ->> 'per_day')::int, 1) then return jsonb_build_object('allowed', false, 'reason', 'daily_limit'); end if;
  if v_week >= coalesce((v_lim ->> 'per_week')::int, 3) then return jsonb_build_object('allowed', false, 'reason', 'weekly_limit'); end if;
  if v_last > now() - make_interval(hours => coalesce((v_lim ->> 'min_gap_hours')::int, 4)) then
    return jsonb_build_object('allowed', false, 'reason', 'gap');
  end if;
  if p_business is not null and v_biz >= coalesce((v_lim ->> 'per_business_per_week')::int, 1) then
    return jsonb_build_object('allowed', false, 'reason', 'per_business');
  end if;
  return jsonb_build_object('allowed', true, 'channels', to_jsonb(v_ch));
end $$;

-- Message types whose payload carries an address, code or token: blanked once the message is
-- final (sent, suppressed or out of retries), by svc_finish_message and svc_reclaim_stale_messages.
-- Keep in step with BLANK_PAYLOAD_TYPES in supabase/functions/notify/handler.ts.
create or replace function private.payload_blank_on_final(p_type text)
returns boolean language sql immutable set search_path = '' as $$
  select p_type in ('verify.code', 'team.invite', 'waitlist.launch_alert')
$$;

-- REPLACES public.svc_finish_message (latest: 0021_api_support.sql:2903). Change: the final-state
-- blanking list comes from private.payload_blank_on_final (adds waitlist.launch_alert's guest email).
create or replace function public.svc_finish_message(
  p_id bigint, p_status text, p_error text default null, p_defer_until timestamptz default null,
  p_blank_payload boolean default false)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_final boolean;
begin
  if p_status not in ('sent', 'suppressed', 'failed', 'deferred') then perform private.fail('validation_failed'); end if;
  update private.message_queue
     set status = case
                    when p_status = 'deferred' then 'queued'
                    when p_status = 'failed' and attempts < 5 then 'queued'
                    else p_status end,
         not_before = case
                    when p_status = 'deferred' then coalesce(p_defer_until, now() + interval '1 hour')
                    when p_status = 'failed' and attempts < 5 then now() + make_interval(mins => power(2, attempts)::int)
                    else not_before end,
         last_error = private.scrub_code(p_error),
         processed_at = case when p_status in ('sent', 'suppressed') or (p_status = 'failed' and attempts >= 5) then now() end
   where id = p_id
  returning status in ('sent', 'suppressed', 'failed') into v_final;
  if coalesce(p_blank_payload, false)
     or (v_final and exists (select 1 from private.message_queue q
                             where q.id = p_id and private.payload_blank_on_final(q.type_key))) then
    update private.message_queue set payload = '{}'::jsonb where id = p_id;
  end if;
end $$;

-- REPLACES public.svc_reclaim_stale_messages (latest: 0021_api_support.sql:2931). Same change.
create or replace function public.svc_reclaim_stale_messages(p_older_than_minutes int default 15)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  update private.message_queue
     set status = case when attempts >= 5 then 'failed' else 'queued' end,
         not_before = now(),
         processed_at = case when attempts >= 5 then now() end,
         last_error = case when attempts >= 5 then 'stale_claim' else last_error end,
         payload = case when attempts >= 5 and private.payload_blank_on_final(type_key) then '{}'::jsonb else payload end
   where status = 'processing'
     and coalesce(claimed_at, created_at) < now() - make_interval(mins => greatest(coalesce(p_older_than_minutes, 15), 5));
  get diagnostics n = row_count;
  return n;
end $$;

-- REPLACES public.svc_prepare_account_deletion (latest: 0021_api_support.sql:2659). Changes:
-- queues the person's admin data-export files and removes finished export rows; blanks a personal
-- partner's bank details, payout method, contact email and social links. (NO ACTION references
-- to auth.users are now ON DELETE SET NULL / CASCADE, RF-S1, so the Auth delete cannot fail.)
create or replace function public.svc_prepare_account_deletion(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_paths   text[];
  v_objects jsonb;
  v_hash    text;
  v_kind    text;
  v_ids     uuid[];
  v_partner uuid;
  p         public.profiles;
begin
  perform private.assert_not_last_owner(p_user);              -- 'last_owner' (0016)

  select * into p from public.profiles where id = p_user for update;
  if found then
    if p.status <> 'pending_deletion' or p.deletion_requested_at is null
       or p.deletion_requested_at > now() - make_interval(days => private.setting_num('account.deletion_grace_days', 7)::int) then
      perform private.fail('deletion_not_due');
    end if;
    v_kind := 'student';
  elsif exists (select 1 from public.business_users bu where bu.user_id = p_user) then
    if not private.business_user_deletable(p_user) then perform private.fail('deletion_not_due'); end if;
    v_kind := 'business_user';
  else
    perform private.fail('not_found');
  end if;
  perform set_config('stuco.actor_type', 'system', true);

  -- 0021 (fn_integ #20): every Storage object is recorded in private.storage_deletions (bucket-
  -- qualified, keyed by the peppered subject hash) before its path is cleared, and every object
  -- of this person still pending there is returned again, so a delete that failed on an earlier
  -- run is retried instead of orphaned. cron-dispatch confirms each one through
  -- svc_confirm_storage_deletion (or retries it from svc_pending_storage_deletions).
  v_hash := private.subject_hash(p_user);
  insert into private.storage_deletions (bucket, path, reason, subject_hash)
  select x.bucket, x.path, 'account_deletion', v_hash from (
    select 'case-attachments' as bucket, r.photo_path as path from public.reports r
    where r.reporter_id = p_user and r.photo_path is not null
    union
    select 'id-photos', v.id_image_path from public.verifications v
    where v.user_id = p_user and v.id_image_path is not null
    union   -- review fix: admin data-export files about this person (exports/data/<user>/<id>.json)
    select 'exports', e.path from private.data_exports e where e.user_id = p_user) x
  on conflict (bucket, path) do update
    set subject_hash = excluded.subject_hash, deleted_at = null
    where private.storage_deletions.deleted_at is not null;
  select coalesce(array_agg(d.path order by d.id), '{}'),
         coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'bucket', d.bucket, 'path', d.path) order by d.id), '[]'::jsonb)
    into v_paths, v_objects
  from private.storage_deletions d
  where d.subject_hash = v_hash and d.deleted_at is null;

  update public.reports set comment = null, photo_path = null,
         context = context - array['app_version', 'device']
   where reporter_id = p_user;
  update public.case_messages set body = '[removed: account deleted]'
   where author_id = p_user and author_type = 'student';

  -- Review fix: finished exports are gone with their file (queued above); one still being built
  -- keeps its row so svc_queue_retention_storage removes it if it lands later.
  delete from private.data_exports where user_id = p_user and ready_at is not null;

  -- Review fix: a personal partner (individual or ambassador, or one this person leads alone)
  -- loses its bank details, payout method, contact email and social links. Earnings and payouts
  -- stay for the D50 six years.
  for v_partner in
    select pt.id from public.partners pt
     where exists (select 1 from public.partner_users pu where pu.partner_id = pt.id and pu.user_id = p_user)
       and (pt.type::text in ('individual', 'ambassador')
            or not exists (select 1 from public.partner_users pu
                           where pu.partner_id = pt.id and pu.user_id <> p_user))
  loop
    delete from private.partner_payout_details where partner_id = v_partner;
    update public.partners
       set payout_method = null, social_links = '{}'::jsonb,
           contact_email = ('removed-' || v_partner::text || '@deleted.invalid')
     where id = v_partner;
  end loop;

  -- Review fix: guest waitlist entries under the person's own login address (joined signed out
  -- after sign-up, so never linked) go too; their consent rows cascade. Otherwise the email
  -- outlived the erasure and could still be sent the launch alert.
  delete from public.waitlist w
   where w.user_id is null
     and pg_catalog.lower(w.email::text) in (
       select pg_catalog.lower(pr.login_email::text) from public.profiles pr where pr.id = p_user and pr.login_email is not null
       union
       select pg_catalog.lower(bu.email::text) from public.business_users bu where bu.user_id = p_user and bu.email is not null);
  delete from public.waitlist where user_id = p_user;
  update public.leads set suggested_by = null where suggested_by = p_user;
  update public.affiliate_clicks set user_id = null where user_id = p_user;
  delete from private.location_samples where user_id = p_user;

  insert into private.deletion_ledger (subject_hash, kind)
  values (private.subject_hash(p_user), v_kind) on conflict do nothing;

  -- 0021: every analytics id of this person, kept until PostHog confirms the deletion.
  insert into private.analytics_deletions (analytics_id, subject_kind)
  select x.aid, x.kind from (
    select pr.analytics_id as aid, 'student' as kind from public.profiles pr where pr.id = p_user
    union all select bu.analytics_id, 'business_user' from public.business_users bu where bu.user_id = p_user
    union all select pu.analytics_id, 'partner_user' from public.partner_users pu where pu.user_id = p_user) x
  on conflict (analytics_id) do nothing;
  select coalesce(array_agg(x.aid), '{}') into v_ids from (
    select pr.analytics_id as aid from public.profiles pr where pr.id = p_user
    union all select bu.analytics_id from public.business_users bu where bu.user_id = p_user
    union all select pu.analytics_id from public.partner_users pu where pu.user_id = p_user) x;

  return jsonb_build_object('storage_paths', to_jsonb(v_paths), 'storage_objects', v_objects, 'kind', v_kind,
                            'analytics_id', v_ids[1], 'analytics_ids', to_jsonb(v_ids));
end $$;

-- Queues a renewal-schedule check when a schedule id is first recorded (review fix): if the launch
-- date moved while stripe-webhook was creating the schedule from an older year1_end_at, the hourly
-- billing_schedule_shift job moves it (processScheduleShifts answers 'already' when nothing moved).
create or replace function private.queue_schedule_check(p_subscription uuid, p_business uuid, p_schedule text)
returns void language sql volatile security definer set search_path = '' as $$
  insert into private.billing_schedule_shifts (subscription_id, business_id, stripe_schedule_id, reason)
  values (p_subscription, p_business, p_schedule, 'schedule_recorded')
  on conflict (subscription_id) do update
     set stripe_schedule_id = excluded.stripe_schedule_id, status = 'pending', attempts = 0,
         last_error_code = null, updated_at = pg_catalog.now(), done_at = null, reason = excluded.reason,
         generation = private.billing_schedule_shifts.generation + 1
$$;

-- REPLACES public.svc_set_fp_schedule (latest: 0021_api_support.sql:2314). Change: a first record
-- queues a schedule check (private.queue_schedule_check).
create or replace function public.svc_set_fp_schedule(p_business uuid, p_stripe_schedule text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s public.subscriptions;
begin
  if coalesce(p_stripe_schedule, '') !~ '^sub_sched_[A-Za-z0-9]+$' then perform private.fail('validation_failed'); end if;
  -- 0021 (fn_integ #12): never record a renewal schedule for a closed business (its FP row stays
  -- 'active' after svc_close_business).
  perform 1 from public.businesses b where b.id = p_business and b.deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  select * into s from public.subscriptions
  where business_id = p_business and plan = 'founding_partner' and status in ('active', 'past_due') for update;
  if not found then perform private.fail('not_found'); end if;
  if s.stripe_schedule_id is not null and s.stripe_schedule_id <> p_stripe_schedule then perform private.fail('conflict'); end if;
  update public.subscriptions set stripe_schedule_id = p_stripe_schedule where id = s.id;
  if s.stripe_schedule_id is null then
    perform private.queue_schedule_check(s.id, p_business, p_stripe_schedule);   -- review fix
  end if;
  return jsonb_build_object('subscription_id', s.id, 'stripe_schedule_id', p_stripe_schedule,
                            'replayed', s.stripe_schedule_id is not null);
end $$;

-- REPLACES public.svc_sync_fp_schedule (latest: 0021_api_support.sql:2339). Same change when it
-- records a schedule id on the live Founding Partner row.
create or replace function public.svc_sync_fp_schedule(p_business uuid, p_stripe_schedule text, p_status text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s public.subscriptions;
begin
  if p_business is null or coalesce(p_stripe_schedule, '') !~ '^sub_sched_[A-Za-z0-9]+$'
     or p_status is null or p_status not in ('not_started', 'active', 'completed', 'released', 'canceled') then
    perform private.fail('validation_failed');
  end if;
  select * into s from public.subscriptions
  where business_id = p_business and stripe_schedule_id = p_stripe_schedule for update;
  if p_status in ('completed', 'released', 'canceled') then
    if not found then
      return jsonb_build_object('matched', false, 'changed', false, 'stripe_schedule_id', null);
    end if;
    perform set_config('stuco.actor_type', 'system', true);
    update public.subscriptions set stripe_schedule_id = null where id = s.id;
    return jsonb_build_object('matched', true, 'changed', true, 'subscription_id', s.id, 'stripe_schedule_id', null);
  end if;
  if found then
    return jsonb_build_object('matched', true, 'changed', false, 'subscription_id', s.id,
                              'stripe_schedule_id', p_stripe_schedule);
  end if;
  select * into s from public.subscriptions
  where business_id = p_business and plan = 'founding_partner' and status in ('active', 'past_due')
    and stripe_schedule_id is null for update;
  if not found then
    return jsonb_build_object('matched', false, 'changed', false, 'stripe_schedule_id', null);
  end if;
  perform set_config('stuco.actor_type', 'system', true);
  update public.subscriptions set stripe_schedule_id = p_stripe_schedule where id = s.id;
  perform private.queue_schedule_check(s.id, p_business, p_stripe_schedule);   -- review fix
  return jsonb_build_object('matched', true, 'changed', true, 'subscription_id', s.id,
                            'stripe_schedule_id', p_stripe_schedule);
end $$;

-- REPLACES public.svc_revoke_device (latest: 0017_service_rpcs.sql:634). Change (review fix,
-- device-revoke): + p_as_admin. The admin branch (super_admin / support, any business) is used
-- only when the Edge Function sets p_as_admin after requireAdmin (aal2); otherwise only
-- private.actor_can_manage_branch(…, 'devices') counts (owners; managers within their scope). A
-- manager who is also an admin can no longer reach a device outside their scope through the
-- manager path. Same split as svc_add_branch / svc_set_branch_status. New signature: the old
-- two-argument function is dropped so it cannot still be called; ACL restated in 97_review_fixes.
-- D75 / R4: the device:{id} `revoked` broadcast is returned in `_broadcasts` (only when revoked
-- now) and sent by device-revoke after commit, no longer from SQL.
drop function if exists public.svc_revoke_device(uuid, uuid);
create or replace function public.svc_revoke_device(p_actor uuid, p_device uuid, p_as_admin boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare d public.staff_devices;
begin
  select * into d from public.staff_devices where id = p_device for update;
  if not found then perform private.fail('not_found'); end if;
  if not (case when coalesce(p_as_admin, false)
               then private.actor_is_admin(p_actor, '{super_admin,support}')
               else private.actor_can_manage_branch(p_actor, d.branch_id, 'devices') end) then
    perform private.fail('not_allowed');
  end if;
  if d.revoked_at is not null then
    return pg_catalog.jsonb_build_object('auth_user_id', d.auth_user_id, '_broadcasts', '[]'::jsonb);
  end if;
  update public.staff_devices set revoked_at = pg_catalog.now(), revoked_by = p_actor where id = p_device;
  return pg_catalog.jsonb_build_object('auth_user_id', d.auth_user_id,
    '_broadcasts', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
      'topic', 'device:' || p_device::text, 'event', 'revoked',
      'payload', pg_catalog.jsonb_build_object('reason', 'removed'), 'private', true)));
end $$;

-- ============================================================
-- 63_admin_city_ops — cron phase (Stage G cluster `admin-city-ops`)
-- ADM-31: hourly retry of Stripe renewal-schedule moves after a launch-date change. The job only
-- dispatches cron-dispatch {job: billing_schedule_shift} when a move is pending.
-- partner_budget_expiry (04:30) and guarantee_check (03:10) keep their 0015 schedules (R1): the
-- jobs are flag-gated in 33_admin_city_ops.sql instead.
-- ============================================================
do $$ begin
  if exists (select 1 from cron.job where jobname = 'stuco_billing_schedule_shift') then
    perform cron.unschedule('stuco_billing_schedule_shift');
  end if;
  perform cron.schedule('stuco_billing_schedule_shift', '25 * * * *', $c$select private.run_job('billing_schedule_shift')$c$);
end $$;

-- ============================================================
-- 0022 · cron-infra · cron phase (65_cron_infra.sql)
-- Weekly clean-up of unused anonymous staff-device users (OQ-GAP-11, SG3): Sunday 04:45 UTC.
-- stuco_case_deadlines keeps its 0015 schedule (*/15); no other schedule changes here.
-- ============================================================
do $$ begin
  if exists (select 1 from cron.job where jobname = 'stuco_staff_user_cleanup') then
    perform cron.unschedule('stuco_staff_user_cleanup');
  end if;
  perform cron.schedule('stuco_staff_user_cleanup', '45 4 * * 0', $c$select private.run_job('staff_user_cleanup')$c$);
end $$;

-- ==== Grants (single block for every Stage G object) ====

-- ---- 90_redemption · grants for cluster 0 (redemption) objects only ----
-- Service-only RPCs (called by Edge Functions with the service role, or by other definer RPCs).
revoke execute on function public.redeem_offer(uuid, uuid, uuid, public.redemption_method, text, text, numeric, numeric, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.add_stamps(uuid, uuid, int, uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.redeem_reward(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.undo_action(uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.correct_stamps(uuid, uuid, int, text, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function public.svc_undo(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.svc_correct_stamps(uuid, uuid, uuid, uuid, text, int, text, uuid) from public, anon, authenticated;
revoke execute on function public.svc_revoke_student_device(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.svc_open_training_session(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.svc_training_session_replay(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.svc_training_action(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function
  public.redeem_offer(uuid, uuid, uuid, public.redemption_method, text, text, numeric, numeric, uuid, uuid),
  public.add_stamps(uuid, uuid, int, uuid, uuid, uuid, uuid),
  public.redeem_reward(uuid, uuid, uuid, uuid),
  public.undo_action(uuid, uuid, uuid),
  public.correct_stamps(uuid, uuid, int, text, uuid, uuid, uuid),
  public.svc_undo(uuid, uuid),
  public.svc_correct_stamps(uuid, uuid, uuid, uuid, text, int, text, uuid),
  public.svc_revoke_student_device(uuid, uuid),
  public.svc_open_training_session(uuid, uuid),
  public.svc_training_session_replay(uuid, uuid),
  public.svc_training_action(uuid, uuid, jsonb)
  to service_role;

-- Client RPCs (PostgREST, signed-in callers; authorisation inside from tables).
revoke execute on function public.quick_create_offer(uuid, text, jsonb, public.audience, text, uuid[], jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.get_device_today(uuid) from public, anon, authenticated;
grant execute on function public.quick_create_offer(uuid, text, jsonb, public.audience, text, uuid[], jsonb, boolean) to authenticated, service_role;
grant execute on function public.get_device_today(uuid) to authenticated, service_role;

-- Private helpers and trigger functions: never callable by clients.
revoke execute on function private.default_redemption_mode() from public, anon, authenticated;
revoke execute on function private.tg_sync_redemption_mode() from public, anon, authenticated;
revoke execute on function private.tg_sync_default_redemption_mode() from public, anon, authenticated;
revoke execute on function private.editable_columns(text) from public, anon, authenticated;
revoke execute on function private.offer_block_reason(uuid, uuid, uuid, timestamptz) from public, anon, authenticated;
revoke execute on function private.reverse_redemption(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function private.quick_create_payload(uuid, boolean) from public, anon, authenticated;
revoke execute on function private.training_badge() from public, anon, authenticated;
revoke execute on function private.training_scanner(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.training_cards(uuid, uuid, int, int) from public, anon, authenticated;
revoke execute on function private.training_options(uuid) from public, anon, authenticated;

-- Private table.
revoke all on private.training_sessions from public, anon, authenticated;

-- 91_shared_packages: grants for cluster 1 (shared-packages) objects only.
-- CREATE OR REPLACE keeps each ACL; restated so the section is self-contained.
-- svc_* are service-role only (called by verify-uni-start / verify-uni-confirm Edge Functions).
revoke execute on function public.svc_confirm_uni_code(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.svc_confirm_uni_code(uuid, uuid, text) to service_role;
revoke execute on function public.svc_start_uni_verification(uuid, text) from public, anon, authenticated;
grant execute on function public.svc_start_uni_verification(uuid, text) to service_role;
-- Private helper: revoked only (integration §3.1). Its existing service_role grant from 0017 is
-- kept by CREATE OR REPLACE and is not widened here.
revoke execute on function private.insert_branch(uuid, jsonb, public.branch_status) from public, anon, authenticated;

-- ============================================================
-- 0022 · business_team · grants (92_business_team.sql)
-- Pattern: revoke from public, anon, authenticated, then grant narrowly. svc_* → service_role only;
-- client RPCs → authenticated (+ service_role); page loaders → anon + authenticated (+ service_role);
-- private helpers and tables → revoked only.
-- ============================================================

-- Service functions (Edge Functions only).
revoke execute on function public.svc_create_invite(uuid, text, uuid, text, uuid[], int, text) from public, anon, authenticated;
grant  execute on function public.svc_create_invite(uuid, text, uuid, text, uuid[], int, text) to service_role;
revoke execute on function public.svc_accept_invite(uuid, text, text, text) from public, anon, authenticated;
grant  execute on function public.svc_accept_invite(uuid, text, text, text) to service_role;
revoke execute on function public.svc_remove_team_member(uuid, uuid, text) from public, anon, authenticated;
grant  execute on function public.svc_remove_team_member(uuid, uuid, text) to service_role;
revoke execute on function public.svc_add_branch(uuid, uuid, jsonb, text, boolean) from public, anon, authenticated;
grant  execute on function public.svc_add_branch(uuid, uuid, jsonb, text, boolean) to service_role;
revoke execute on function public.svc_queue_branch_billing_manual(uuid) from public, anon, authenticated;
grant  execute on function public.svc_queue_branch_billing_manual(uuid) to service_role;
revoke execute on function public.svc_set_branch_status(uuid, uuid, boolean, text, boolean) from public, anon, authenticated;
grant  execute on function public.svc_set_branch_status(uuid, uuid, boolean, text, boolean) to service_role;
revoke execute on function public.svc_admin_create_business(uuid, jsonb, jsonb, jsonb, jsonb, boolean, text, text) from public, anon, authenticated;
grant  execute on function public.svc_admin_create_business(uuid, jsonb, jsonb, jsonb, jsonb, boolean, text, text) to service_role;
revoke execute on function public.svc_admin_import_businesses(uuid, jsonb, boolean, text, boolean) from public, anon, authenticated;
grant  execute on function public.svc_admin_import_businesses(uuid, jsonb, boolean, text, boolean) to service_role;

-- Client RPCs (authenticated; each checks auth.uid() / is_admin and refuses staff devices inside).
revoke execute on function public.set_offer_paused(uuid, boolean) from public, anon, authenticated;
grant  execute on function public.set_offer_paused(uuid, boolean) to authenticated, service_role;
revoke execute on function public.set_template_paused(uuid, boolean) from public, anon, authenticated;
grant  execute on function public.set_template_paused(uuid, boolean) to authenticated, service_role;
revoke execute on function public.duplicate_offer(uuid, uuid[], text) from public, anon, authenticated;
grant  execute on function public.duplicate_offer(uuid, uuid[], text) to authenticated, service_role;
revoke execute on function public.submit_live_edit(uuid, jsonb, int) from public, anon, authenticated;
grant  execute on function public.submit_live_edit(uuid, jsonb, int) to authenticated, service_role;
revoke execute on function public.admin_settle_branch_billing(uuid, text, text) from public, anon, authenticated;
grant  execute on function public.admin_settle_branch_billing(uuid, text, text) to authenticated, service_role;
revoke execute on function public.admin_mark_owner_verified(uuid, text, text) from public, anon, authenticated;
grant  execute on function public.admin_mark_owner_verified(uuid, text, text) to authenticated, service_role;

-- Page loaders (read-only; signed-out visitors may call them).
revoke execute on function public.get_brand_page(text) from public, anon, authenticated;
grant  execute on function public.get_brand_page(text) to anon, authenticated, service_role;
revoke execute on function public.get_branch_page(text, text) from public, anon, authenticated;
grant  execute on function public.get_branch_page(text, text) to anon, authenticated, service_role;
revoke execute on function public.get_offer_detail(uuid, uuid) from public, anon, authenticated;
grant  execute on function public.get_offer_detail(uuid, uuid) to anon, authenticated, service_role;

-- Private helpers: no client EXECUTE.
revoke execute on function private.tg_template_paused_by() from public, anon, authenticated;
revoke execute on function private.slugify(text) from public, anon, authenticated;
revoke execute on function private.unique_business_slug(text) from public, anon, authenticated;
revoke execute on function private.unique_branch_slug(uuid, text) from public, anon, authenticated;
revoke execute on function private.valid_slots_ok(jsonb) from public, anon, authenticated;
revoke execute on function private.offer_stock(uuid) from public, anon, authenticated;
revoke execute on function private.page_offer_cards(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.page_punch_cards(uuid, uuid) from public, anon, authenticated;

-- Private table: service paths only.
revoke all on private.business_import_jobs from public, anon, authenticated;

-- ---------- 93_admin_city_ops — grants (Stage G cluster `admin-city-ops`) ----------
-- Client RPCs (aal2 admins checked inside): authenticated + service_role.
revoke execute on function public.admin_set_city_launch_date(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.admin_set_city_launch_date(uuid, timestamptz, text) to authenticated, service_role;
revoke execute on function public.admin_restore_version(text, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.admin_restore_version(text, uuid, integer, text) to authenticated, service_role;

-- Service functions: service_role only.
revoke execute on function public.svc_pending_schedule_shifts(uuid, integer) from public, anon, authenticated;
grant execute on function public.svc_pending_schedule_shifts(uuid, integer) to service_role;
revoke execute on function public.svc_finish_schedule_shift(bigint, text, text, int) from public, anon, authenticated;
grant execute on function public.svc_finish_schedule_shift(bigint, text, text, int) to service_role;
revoke execute on function public.svc_begin_schedule_shift(bigint, int) from public, anon, authenticated;
grant execute on function public.svc_begin_schedule_shift(bigint, int) to service_role;
revoke execute on function public.svc_revalidate_tags(text, uuid) from public, anon, authenticated;
grant execute on function public.svc_revalidate_tags(text, uuid) to service_role;
revoke execute on function public.svc_recover_owner(uuid, uuid, uuid, text[], jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.svc_recover_owner(uuid, uuid, uuid, text[], jsonb, text, text, text) to service_role;
revoke execute on function public.svc_admin_start_data_export(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.svc_admin_start_data_export(uuid, uuid, text) to service_role;
revoke execute on function public.svc_finish_data_export(uuid, uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.svc_finish_data_export(uuid, uuid, boolean, text) to service_role;
revoke execute on function public.svc_export_user_data(uuid) from public, anon, authenticated;
grant execute on function public.svc_export_user_data(uuid) to service_role;
revoke execute on function public.svc_queue_retention_storage(integer) from public, anon, authenticated;
grant execute on function public.svc_queue_retention_storage(integer) to service_role;

-- Private helpers, triggers and jobs: revoked only.
revoke execute on function private.current_request_id() from public, anon, authenticated;
revoke execute on function private.tg_audit() from public, anon, authenticated;
revoke execute on function private.job_partner_budget_expiry() from public, anon, authenticated;
revoke execute on function private.job_guarantee_check() from public, anon, authenticated;
revoke execute on function private.tg_guard_city_launch_at() from public, anon, authenticated;
revoke execute on function private.job_billing_schedule_shift() from public, anon, authenticated;
revoke execute on function private.revalidate_tags(text, uuid) from public, anon, authenticated;
revoke execute on function private.job_fraud_flags() from public, anon, authenticated;

-- Tables and the view.
revoke all on public.fp_refund_eligibility from public, anon, authenticated;
grant select on public.fp_refund_eligibility to authenticated;               -- RLS: aal2 super_admin, finance, sales
grant select, insert, update, delete on public.fp_refund_eligibility to service_role;
revoke all on public.v_admin_fraud_flags from public, anon, authenticated;
grant select on public.v_admin_fraud_flags to authenticated, service_role;   -- role filter inside the view
revoke all on private.billing_schedule_shifts from public, anon, authenticated;
revoke all on private.data_exports from public, anon, authenticated;

-- ---- student_cases_consent (cluster 4) grants ----

-- Service-only RPCs (Edge Functions with the service role).
revoke execute on function
  public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text),
  public.svc_waitlist_alert_withdraw(uuid, uuid, text),
  public.svc_suggest_business(uuid, text, text, uuid, text, text),
  public.svc_attach_referral(uuid, text),
  public.svc_analytics_identity(uuid, text, uuid),
  public.svc_submit_appeal(uuid, text, uuid, text, uuid, text),
  public.svc_profile_bootstrap(uuid, text, text, date, text, boolean, text, boolean, text, text, uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text),
  public.svc_waitlist_alert_withdraw(uuid, uuid, text),
  public.svc_suggest_business(uuid, text, text, uuid, text, text),
  public.svc_attach_referral(uuid, text),
  public.svc_analytics_identity(uuid, text, uuid),
  public.svc_submit_appeal(uuid, text, uuid, text, uuid, text),
  public.svc_profile_bootstrap(uuid, text, text, date, text, boolean, text, boolean, text, text, uuid, text, text)
  to service_role;

-- Client RPCs (signed-in callers; authorisation inside; never anon).
revoke execute on function
  public.get_my_reports(text, int),
  public.get_business_cases(uuid, text, uuid, text, int),
  public.get_business_decisions(uuid),
  public.set_analytics_consent(text, boolean, text, text),
  public.admin_send_waitlist_launch_alert(uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.get_my_reports(text, int),
  public.get_business_cases(uuid, text, uuid, text, int),
  public.get_business_decisions(uuid),
  public.set_analytics_consent(text, boolean, text, text),
  public.admin_send_waitlist_launch_alert(uuid, text)
  to authenticated, service_role;

-- Private helpers: never client-executable (called from definer RPCs, which run as the owner).
revoke execute on function
  private.page_cursor_encode(timestamptz, uuid),
  private.page_cursor_decode(text),
  private.appeal_decision_at(uuid, text, uuid),
  private.actor_can_appeal(uuid, uuid, text, uuid),
  private.appeal_info(text, uuid, uuid, uuid),
  private.business_case_json(public.cases, uuid),
  private.tg_consent_columns_server_only()
  from public, anon, authenticated;

-- public.lead_suggestions: RLS admin-only reads and deletes; writes through svc_suggest_business.
revoke all on table public.lead_suggestions from public, anon, authenticated;
grant select, delete on table public.lead_suggestions to authenticated;
grant select, insert, update, delete on table public.lead_suggestions to service_role;

-- ---------- cron-infra grants (95_cron_infra.sql) ----------
-- Service RPCs: service_role only (cron-dispatch staff_user_cleanup; redeem-swipe / reveal-code
-- geofence via _shared/location.ts).
revoke execute on function public.svc_staff_user_cleanup_check(uuid) from public, anon, authenticated;
grant execute on function public.svc_staff_user_cleanup_check(uuid) to service_role;
revoke execute on function public.svc_geofence_result(uuid, double precision, double precision, numeric, boolean)
  from public, anon, authenticated;
grant execute on function public.svc_geofence_result(uuid, double precision, double precision, numeric, boolean)
  to service_role;
-- Private helpers and job bodies: never callable by clients.
revoke execute on function private.relay_broadcasts(jsonb) from public, anon, authenticated;
revoke execute on function private.relay_message(text, text, jsonb, boolean) from public, anon, authenticated;
revoke execute on function private.job_case_deadlines() from public, anon, authenticated;
revoke execute on function private.job_offers_go_live() from public, anon, authenticated;
revoke execute on function private.job_privacy_complaint_alerts() from public, anon, authenticated;
revoke execute on function private.staff_user_deletable(uuid) from public, anon, authenticated;
revoke execute on function private.job_staff_user_cleanup() from public, anon, authenticated;

-- ---------- 96_integrations — grants for the integrations cluster's objects only ----------
revoke execute on function public.svc_affiliate_click(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.svc_online_offer_click(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.svc_media_access(uuid, text, uuid) from public, anon, authenticated;
revoke execute on function public.svc_set_partner_payout_details(uuid, uuid, text, jsonb) from public, anon, authenticated;
revoke execute on function public.svc_claim_resend_event(text, text) from public, anon, authenticated;
revoke execute on function public.svc_finish_resend_event(text, text) from public, anon, authenticated;
revoke execute on function public.svc_apply_resend_event(text, text[], boolean) from public, anon, authenticated;
grant execute on function public.svc_affiliate_click(uuid, uuid, text), public.svc_online_offer_click(uuid, uuid, text),
  public.svc_media_access(uuid, text, uuid), public.svc_set_partner_payout_details(uuid, uuid, text, jsonb),
  public.svc_claim_resend_event(text, text), public.svc_finish_resend_event(text, text),
  public.svc_apply_resend_event(text, text[], boolean) to service_role;
revoke execute on function public.get_partner_payout_details(uuid) from public, anon, authenticated;
grant execute on function public.get_partner_payout_details(uuid) to authenticated, service_role;
revoke all on private.resend_events from public, anon, authenticated;

-- ---------- 97_review_fixes — grants for the review-fix objects ----------
-- Redefined service functions keep their ACL (same signatures); restated here.
revoke execute on function
  public.svc_branch_billing_quote(uuid),
  public.svc_check_message(uuid, text, uuid, uuid),
  public.svc_finish_message(bigint, text, text, timestamptz, boolean),
  public.svc_reclaim_stale_messages(int),
  public.svc_prepare_account_deletion(uuid),
  public.svc_set_fp_schedule(uuid, text),
  public.svc_sync_fp_schedule(uuid, text, text)
  from public, anon, authenticated;
grant execute on function
  public.svc_branch_billing_quote(uuid),
  public.svc_check_message(uuid, text, uuid, uuid),
  public.svc_finish_message(bigint, text, text, timestamptz, boolean),
  public.svc_reclaim_stale_messages(int),
  public.svc_prepare_account_deletion(uuid),
  public.svc_set_fp_schedule(uuid, text),
  public.svc_sync_fp_schedule(uuid, text, text)
  to service_role;
revoke execute on function public.svc_revoke_device(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.svc_revoke_device(uuid, uuid, boolean) to service_role;
revoke execute on function
  private.payload_blank_on_final(text),
  private.queue_schedule_check(uuid, uuid, text),
  private.tg_guard_owner_approval()
  from public, anon, authenticated;

-- Review fix (rule 1, supabase/CLAUDE.md "RLS everywhere"): views in public are read-only for
-- clients. 0011 created the v_public_* views (owner rights) before 0012 changed the default
-- privileges, so `authenticated` kept ALL, and four of them are auto-updatable: a write through
-- them ran as the owner and skipped RLS on businesses, cities, events and affiliate offers. Every
-- view and materialised view in public, not a fixed list, so later views are covered too. Each
-- keeps exactly the SELECT it had; every other privilege (write, TRUNCATE, MAINTAIN, …) goes.
do $$
declare v regclass; v_anon boolean; v_auth boolean;
begin
  for v in select c.oid::regclass from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('v', 'm') loop
    v_anon := pg_catalog.has_table_privilege('anon', v, 'select');
    v_auth := pg_catalog.has_table_privilege('authenticated', v, 'select');
    execute pg_catalog.format('revoke all on %s from public, anon, authenticated', v);
    if v_anon then execute pg_catalog.format('grant select on %s to anon', v); end if;
    if v_auth then execute pg_catalog.format('grant select on %s to authenticated', v); end if;
  end loop;
end $$;
