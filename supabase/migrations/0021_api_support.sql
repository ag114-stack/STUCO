-- Stage F (2026-12-08). API support migration: the contents listed in
-- docs/api/edge-functions-part-3.md §14 (named 0017_api_support.sql there), the Stage F
-- decisions A–G and the security corrections adopted with them.
-- ============================================================
-- 0021 · API support: scanning order, location samples, Quick Create, business submit,
--        branch billing, consent stamps, Loyalty wrapper, appeals, privacy complaints,
--        Stripe event reclaim and Founding Partner Year 1, account deletion ledger,
--        university code queueing, notify reclaim and suppressions, partner codes,
--        auth email sync, guarantee lock, kill switches, cron wrappers
-- Amended in place before merge (2026-12-08) with the Stage F integration list (§20A and the
-- changes marked "fn_integ #n"); recorded in migrations/README.md §8, 0021.
-- 0001–0020 are immutable. This file changes behaviour only by adding objects, re-creating
-- functions (drop + create where the signature changes) and re-creating triggers.
-- Every public function here is granted explicitly at the bottom (§21).
-- ============================================================

-- ============================================================
-- 1. Tables, columns and constraints
-- ============================================================

-- Part 3 §14.3, Part 2 §9.11, OQ-GAP-37: Quick Create idempotency. packages/api sends the
-- Idempotency-Key as p_options.client_ref; a retry returns the same offer.
alter table public.offers add column if not exists client_ref text
  check (client_ref is null or char_length(client_ref) between 16 and 128);
create unique index if not exists offers_business_client_ref_uq
  on public.offers (business_id, client_ref) where client_ref is not null;

-- Part 3 §14.3 and §10.4 (billing-sync): a Stripe outage never blocks branch creation; the
-- branch is created and flagged for the admin queue.
alter table public.branches add column if not exists billing_pending boolean not null default false;

-- Part 2 §9.4 (business-submit): the signed-up business is already 'pending'; this marks
-- the moment it was submitted for review (protected column, §2).
alter table public.businesses add column if not exists submitted_at timestamptz;

-- Security correction 3.3 (Stage F): a suspended account that requests deletion and then
-- cancels returns to 'suspended', not 'active'.
alter table public.profiles add column if not exists status_before_deletion public.account_status;

-- Part 3 §10.2 charge.refunded ("record the refund against the invoice") and §10.4 FP Year 1
-- extra-location charge (decision C). 'location_change' is a separate kind so finance can
-- reconcile mid-term location charges apart from 'subscription' and 'other'.
alter table public.invoices add column if not exists amount_refunded_minor integer not null default 0
  check (amount_refunded_minor >= 0);
alter table public.invoices add column if not exists refunded_at timestamptz;
alter table public.invoices drop constraint if exists invoices_kind_check;
alter table public.invoices add constraint invoices_kind_check
  check (kind in ('subscription', 'brand_deal', 'other', 'location_change'));
alter table public.invoices drop constraint if exists invoices_refund_le_paid;
alter table public.invoices add constraint invoices_refund_le_paid
  check (amount_refunded_minor <= greatest(amount_paid_minor, 0));

-- Appendix A §A9: decision_at is read from the subject row. Earning holds/rejections and
-- partner suspensions had no decision timestamp; both are stamped by trigger (§2).
alter table public.partner_earnings add column if not exists decided_at timestamptz;
alter table public.partners add column if not exists suspended_at timestamptz;

-- Appendix A §A9 / README §10 (appeals): one open appeal per subject.
create unique index if not exists appeals_one_open_per_subject_uq
  on public.appeals (subject_type, subject_id) where status in ('submitted', 'in_review');

-- Security correction 8.3: notify reclaims rows stuck in 'processing' after a crash.
alter table private.message_queue add column if not exists claimed_at timestamptz;

-- Security correction 6.1: a failed Stripe event can be claimed again on Stripe's retry.
alter table private.stripe_events add column if not exists claimed_at timestamptz;
alter table private.stripe_events add column if not exists attempts smallint not null default 1;

-- OQ-GAP-46: the server holds the Appendix A §A10 subject limit (3–200 characters, trimmed).
alter table public.privacy_complaints drop constraint if exists privacy_complaints_subject_len;
alter table public.privacy_complaints add constraint privacy_complaints_subject_len
  check (char_length(btrim(subject)) between 3 and 200);

-- OQ-GAP-47: a PostHog distinct_id must be unique, as for profiles and business_users (0018).
alter table public.partner_users drop constraint if exists partner_users_analytics_id_key;
alter table public.partner_users add constraint partner_users_analytics_id_key unique (analytics_id);

-- Decision E / security correction 3.6: PostHog person deletion runs at account_delete_finalise
-- after the 7-day grace. The analytics_id is kept here until PostHog confirms the deletion, so
-- deleting the auth user (which cascades the profile) can never lose it. Only the pseudonymous
-- analytics_id is stored, never the auth user id. private.deletion_ledger (0016) keeps its own
-- meaning (peppered hash, re-applied after a restore), so this is a separate table.
-- Private schema: no grants to anon or authenticated (supabase/CLAUDE.md §5).
create table if not exists private.analytics_deletions (
  analytics_id        uuid primary key,
  subject_kind        text not null check (subject_kind in ('student', 'business_user', 'partner_user')),
  requested_at        timestamptz not null default now(),
  posthog_deleted_at  timestamptz,
  attempts            smallint not null default 0,
  last_error_code     text check (last_error_code is null or last_error_code ~ '^[a-z0-9_]{1,64}$')
);
create index if not exists analytics_deletions_pending_idx
  on private.analytics_deletions (requested_at) where posthog_deleted_at is null;
revoke all on private.analytics_deletions from public, anon, authenticated;

-- Stage F integration (fn_integ #2): revoking a staff device that was linked less than an hour
-- ago failed on this FK (the link token is purged after 1 h), so the token row lets go of it.
alter table private.device_link_tokens drop constraint if exists device_link_tokens_used_by_device_fkey;
alter table private.device_link_tokens add constraint device_link_tokens_used_by_device_fkey
  foreign key (used_by_device) references public.staff_devices(id) on delete set null;

-- Stage F integration (fn_integ #5): Part 2 §9.3 contact.role_title ("Owner", "Manager", …),
-- stored on the membership it describes. Free text, max 60 characters, never in analytics.
alter table public.team_members add column if not exists role_title text
  check (role_title is null or char_length(role_title) between 1 and 60);

-- Stage F integration (fn_integ #9): one row per branch whose added location is billed
-- (Part 3 §10.4 billing-sync). svc_branch_billing_quote claims the charge here under the branch
-- row lock and svc_set_branch_billing settles it, so quote → charge → record is serialised per
-- branch: a branch is charged for itself at most once, and a crash between the Stripe charge and
-- the record leaves the claim open and the branch billing_pending for the admin queue, never a
-- second charge. A failed charge ('failed', recorded only when Stripe definitely took nothing)
-- may be claimed again; an unclear one stays open for the admin queue.
create table if not exists private.branch_billing_charges (
  branch_id     uuid primary key references public.branches(id) on delete cascade,
  business_id   uuid not null references public.businesses(id) on delete cascade,
  action        text not null check (action in ('fp_year1_charge', 'subscription_quantity')),
  amount_minor  integer not null check (amount_minor >= 0),
  claimed_at    timestamptz not null default now(),
  settled_at    timestamptz,
  -- 'cancelled' (Stage F review money-07): the business closed between the quote and the
  -- charge, so nothing was charged and no location is counted.
  outcome       text check (outcome in ('paid', 'failed', 'cancelled')),
  constraint branch_billing_settled check ((settled_at is null) = (outcome is null))
);
create index if not exists branch_billing_charges_open_idx
  on private.branch_billing_charges (business_id) where settled_at is null;
revoke all on private.branch_billing_charges from public, anon, authenticated;

-- Stage F review (money-04): a refund decision is stored on the reservation, in the same
-- transaction as svc_apply_founding_partner's refund_required answer, so a redelivered
-- checkout.session.completed gets the same answer and is never applied after its payment was
-- refunded (even if the suspension was lifted or a place was freed in between).
alter table private.fp_reservations add column if not exists refunded_at timestamptz;
alter table private.fp_reservations add column if not exists refund_reason text;
alter table private.fp_reservations drop constraint if exists fp_reservations_refund_shape;
alter table private.fp_reservations add constraint fp_reservations_refund_shape
  check ((refunded_at is null) = (refund_reason is null)
         and (refund_reason is null or refund_reason in
              ('business_inactive', 'already_founding_partner', 'city_not_open', 'fp_sold_out'))
         and (refunded_at is null or consumed_at is null));

-- Stage F review (money-01): branch-create idempotency in SQL. client_ref is a SHA-256 hex of the
-- caller and Idempotency-Key (never the raw key), unique per business, so a retry that runs the
-- action again (after a lost store or a stale claim) returns the branch it already created
-- instead of inserting another one and billing it again. As offers.client_ref for Quick Create.
alter table public.branches add column if not exists client_ref text
  check (client_ref is null or client_ref ~ '^[0-9a-f]{64}$');
create unique index if not exists branches_business_client_ref_uq
  on public.branches (business_id, client_ref) where client_ref is not null;

-- Stage F integration (fn_integ #20, #21): Storage objects still to delete. Account deletion
-- (svc_prepare_account_deletion) and retention_storage (svc_queue_retention_storage) clear the
-- path on the row at once and keep it here until cron-dispatch confirms the Storage delete, so a
-- failed delete is retried rather than orphaned. Bucket-qualified (database.md retention table).
-- subject_hash is the peppered private.subject_hash (0016), never the user id; null for
-- retention rows. Confirmed rows are kept 30 days, then removed by svc_confirm_storage_deletion.
create table if not exists private.storage_deletions (
  id               bigint generated always as identity primary key,
  bucket           text not null check (bucket in ('case-attachments', 'id-photos')),
  path             text not null check (char_length(path) between 1 and 1024),
  reason           text not null check (reason in ('account_deletion', 'retention')),
  subject_hash     text,
  requested_at     timestamptz not null default now(),
  attempts         smallint not null default 0,
  last_error_code  text check (last_error_code is null or last_error_code ~ '^[a-z0-9_]{1,64}$'),
  deleted_at       timestamptz,
  unique (bucket, path)
);
create index if not exists storage_deletions_pending_idx
  on private.storage_deletions (attempts, requested_at, id) where deleted_at is null;
create index if not exists storage_deletions_subject_idx
  on private.storage_deletions (subject_hash) where deleted_at is null and subject_hash is not null;
revoke all on private.storage_deletions from public, anon, authenticated;

-- ============================================================
-- 2. Protected columns and server-stamped timestamps
-- The protect_columns triggers (0011, offers re-created in 0014) are re-created with the
-- previous lists plus the new columns; nothing is removed from any list.
-- ============================================================

-- Profiles: + marketing_opt_in and marketing_opt_in_at (Part 1 §4.3, PECR: the flag changes only
-- through set_marketing_consent, which also writes the consent_records row that svc_check_message
-- (0017) reads, so a direct PATCH can never leave the two out of step), analytics_id (README §10,
-- Analytics §8: never client-chosen), status_before_deletion (security correction 3.3).
drop trigger if exists protect_columns on public.profiles;
create trigger protect_columns before update on public.profiles for each row
  execute function private.tg_protect_columns(
    'id', 'tier', 'status', 'university_id', 'partner_id', 'login_email', 'member_code',
    'deletion_requested_at', 'terms_version', 'created_at',
    'referral_recorded_at', 'analytics_opt_in_at',
    'marketing_opt_in', 'marketing_opt_in_at', 'analytics_id', 'status_before_deletion');

-- Part 1 §4.3: the marketing timestamp is set by the server (now() on opt-in, null on
-- withdrawal), like tg_stamp_analytics_opt_in (0011, D59), whichever server path changes the flag.
create or replace function private.tg_stamp_marketing_opt_in()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.marketing_opt_in is distinct from old.marketing_opt_in then
    new.marketing_opt_in_at := case when new.marketing_opt_in then pg_catalog.now() end;
  end if;
  return new;
end $$;
drop trigger if exists stamp_marketing_opt_in on public.profiles;
create trigger stamp_marketing_opt_in before update of marketing_opt_in on public.profiles
  for each row execute function private.tg_stamp_marketing_opt_in();

-- Businesses: + marketing_opt_out_at (BP-103: server-stamped), submitted_at (Part 2 §9.4).
drop trigger if exists protect_columns on public.businesses;
create trigger protect_columns before update on public.businesses for each row
  execute function private.tg_protect_columns(
    'slug', 'status', 'owner_confirmed', 'plan', 'loyalty_enabled', 'founding_partner',
    'founding_partner_discount_pct', 'plan_exception', 'quality_standing', 'trusted',
    'stripe_customer_id', 'home_city_id', 'deleted_at', 'created_by',
    'marketing_opt_out_at', 'submitted_at');

-- BP-103 / README §10: the opt-out timestamp is stamped by the server however the flag changes.
create or replace function private.tg_stamp_marketing_opt_out()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.marketing_opt_out is distinct from old.marketing_opt_out then
    new.marketing_opt_out_at := case when new.marketing_opt_out then pg_catalog.now() end;
  end if;
  return new;
end $$;
drop trigger if exists stamp_marketing_opt_out on public.businesses;
create trigger stamp_marketing_opt_out before update of marketing_opt_out on public.businesses
  for each row execute function private.tg_stamp_marketing_opt_out();

-- Branches: + billing_pending (Part 3 §10.4: set only by billing-sync through a service RPC),
-- + client_ref (branch-create idempotency, never changes; Stage F review money-01).
drop trigger if exists protect_columns on public.branches;
create trigger protect_columns before update on public.branches for each row
  execute function private.tg_protect_columns(
    'business_id', 'radius_m', 'status', 'address_verified', 'city_id',
    'moved_from_business_id', 'moved_at', 'deleted_at', 'billing_pending', 'client_ref');

-- Offers (latest list: 0014): + client_ref (Quick Create idempotency key never changes).
drop trigger if exists protect_columns on public.offers;
create trigger protect_columns before update on public.offers for each row
  execute function private.tg_protect_columns(
    'business_id', 'status', 'submitted_at', 'approved_at', 'approved_by', 'rejection_reason',
    'change_request_note', 'pending_changes', 'pending_submitted_at', 'redeemed_count',
    'featured_weight', 'editors_pick', 'edited_by_stuco', 'created_by', 'deleted_at', 'paused_by',
    'client_ref');

-- Business users had no protect trigger (0011). README §10 / Analytics §8: analytics_id is
-- server-generated and never changes.
drop trigger if exists protect_columns on public.business_users;
create trigger protect_columns before update on public.business_users for each row
  execute function private.tg_protect_columns('user_id', 'analytics_id', 'created_at');

-- business_users_own_insert (0012) lets the client insert its own row, which would let it
-- choose analytics_id. A client insert always gets a fresh random id.
create or replace function private.tg_business_user_analytics_id()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.analytics_id := pg_catalog.gen_random_uuid();
  end if;
  return new;
end $$;
drop trigger if exists server_analytics_id on public.business_users;
create trigger server_analytics_id before insert on public.business_users for each row
  execute function private.tg_business_user_analytics_id();

-- Appendix A §A9: decision timestamps for earning and partner-suspension appeals. Computed
-- from the status change only, so a client cannot supply them.
create or replace function private.tg_stamp_earning_decision()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status in ('held', 'rejected') then
    if tg_op = 'INSERT' or old.status is distinct from new.status
       or old.held_reason is distinct from new.held_reason then
      new.decided_at := pg_catalog.now();
    else
      new.decided_at := old.decided_at;
    end if;
  else
    new.decided_at := null;
  end if;
  return new;
end $$;
drop trigger if exists stamp_earning_decision on public.partner_earnings;
create trigger stamp_earning_decision before insert or update on public.partner_earnings
  for each row execute function private.tg_stamp_earning_decision();

create or replace function private.tg_stamp_partner_suspension()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'suspended' then
    new.suspended_at := case when tg_op = 'UPDATE' and old.status = 'suspended'
                             then old.suspended_at else pg_catalog.now() end;
  else
    new.suspended_at := null;
  end if;
  return new;
end $$;
drop trigger if exists stamp_partner_suspension on public.partners;
create trigger stamp_partner_suspension before insert or update on public.partners
  for each row execute function private.tg_stamp_partner_suspension();

-- Part 1 §4.4, Part 3 §14.3 (auth-email-sync), OQ-GAP-01: linking an identity can change the
-- login email; profiles.login_email follows it. Never breaks the Auth update: a clash with
-- another profile's email is logged (no address in the message) and skipped.
create or replace function private.tg_sync_login_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is not null and new.email is distinct from old.email then
    perform pg_catalog.set_config('stuco.actor_type', 'system', true);
    begin
      update public.profiles p set login_email = new.email
       where p.id = new.id and p.login_email is distinct from new.email::extensions.citext;
    exception when unique_violation then
      raise warning 'auth-email-sync: login email already used by another profile';
    end;
  end if;
  return new;
end $$;
drop trigger if exists auth_email_sync on auth.users;
create trigger auth_email_sync after update of email on auth.users
  for each row execute function private.tg_sync_login_email();

-- Decision D (Stage F): cities.guarantee_target is editable until student_population_locked_at
-- is set, then locked like the HESA figure (D29; reconciles Part 3 §10.7 "never edited
-- afterwards" with §11 PATCH cities). null → value is also blocked, because job_guarantee_check
-- (0015) falls back to the derived target when it is null. guarantee_deadline stays editable
-- (D28: launch delays shift the Guarantee Date). Latest definition: 0002.
create or replace function private.tg_lock_student_population()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.student_population_locked_at is not null
     and (new.student_population_locked_at is distinct from old.student_population_locked_at
          or new.student_population is distinct from old.student_population
          or new.student_population_source is distinct from old.student_population_source
          or new.guarantee_target is distinct from old.guarantee_target) then
    raise exception using message = 'population_locked', errcode = 'P0001',
      hint = 'The student population and Guarantee target are locked for Founding Partner sales (D29)';
  end if;
  return new;
end $$;

-- ============================================================
-- 3. Reference data
-- ============================================================

-- Part 3 §14.3, G8: the swipe location fix must be at most 60 s old (enforced by redeem-swipe,
-- which raises location_stale). Operational key, not client-visible.
insert into public.settings (key, value, decision_ref, client_visible, description) values
  ('redeem.location_max_age_s',             '60',    null,  false, 'Max age in seconds of the swipe location fix (G8)'),
  -- Stage F integration (fn_integ #5): business-signup and branch-create take the city from the
  -- branch location on the server (nearest city centre within this radius), never from the client.
  ('business.city_match_radius_km',         '25',    null,  false, 'Max distance from a city centre for a new branch to join that city')
on conflict (key) do nothing;

-- Decision F, analytics-events.md §7 (Mirror kill switches), OQ-GAP-08: seeded off.
-- enabled = true means the feature is KILLED; Edge Functions then return 403 feature_disabled.
insert into public.feature_flags (key, enabled, description) values
  ('kill_swipe_redemption', false, 'Kill switch (P1): on stops swipe redemption; staff scan still works'),
  ('kill_code_reveal',      false, 'Kill switch (P1): on stops till and online code reveals'),
  ('kill_affiliate',        false, 'Kill switch (P1): on hides Brands & Online and stops affiliate clicks')
on conflict (key) do nothing;

-- README §10 (day-21 complaint alert via private.enqueue), D58, ADM-73. branch.status and
-- billing.plan_ending are not seeded: their senders (branch-set-status, billing-choose-free)
-- are deferred to Stage G / P1b.
insert into public.notification_types
  (key, category, enabled, channels_allowed, default_on, counts_toward_limits, priority, legal_basis, user_controllable, description)
values
  ('admin.privacy_complaint_ack_due', 'essential', true, '{email}', true, false, 1, 'legitimate_interest', false,
   'Admin alert: privacy complaint not acknowledged by day 21 (D58, ADM-73)'),
  -- Stage F integration (fn_integ #10): Appendix A §A5 business-close "email to owners and managers".
  ('business.closed', 'essential', true, '{inbox,email}', true, false, 1, 'contract', false,
   'Your business account was closed (business-close, BP-23)')
on conflict (key) do nothing;

-- ============================================================
-- 4. Shared helpers (private, no client EXECUTE: revoked in §21)
-- ============================================================

-- Calendar days in a local time zone, so a deadline keeps its wall-clock time across a
-- daylight-saving change (README §10 / OQ-GAP-07 DST rule). Used for ack_due_at and the
-- appeal window.
create or replace function private.add_local_days(p_from timestamptz, p_days int, p_tz text default 'Europe/London')
returns timestamptz language sql stable set search_path = '' as $$
  select ((p_from at time zone p_tz) + pg_catalog.make_interval(days => p_days)) at time zone p_tz
$$;

-- Working days (Mon–Fri in the local time zone, same wall-clock time). Appendix A §A9:
-- reply_due_at = appeals.reply_working_days (10). UK bank holidays are not skipped, which
-- only ever makes the deadline earlier (stricter for STUCO), never later.
create or replace function private.add_working_days(p_from timestamptz, p_days int, p_tz text default 'Europe/London')
returns timestamptz language plpgsql stable set search_path = '' as $$
declare
  v_local timestamp := p_from at time zone p_tz;
  v_day   date := v_local::date;
  n       int := 0;
begin
  if p_days is null or p_days < 0 then perform private.fail('validation_failed'); end if;
  while n < p_days loop
    v_day := v_day + 1;
    if extract(isodow from v_day) < 6 then n := n + 1; end if;
  end loop;
  return (v_day + v_local::time) at time zone p_tz;
end $$;

-- Security correction 4.3: provider error text (which can contain recipient emails) never
-- reaches a table. Only a short snake_case code is kept; anything else becomes 'provider_error'.
create or replace function private.scrub_code(p text)
returns text language sql immutable set search_path = '' as $$
  select case when p is null then null
              when p ~ '^[a-z0-9_]{1,64}$' then p
              else 'provider_error' end
$$;

-- Part 2 §8.4 / Part 3 §14.1 private.set_loyalty_state (G6), OQ-GAP-26, D31, BA-13:
-- off freezes cards (Reward-ready cards honoured for loyalty.reward_honour_days = 30 through
-- reward_grace_until, set by freeze_cards); on restores cards frozen < 12 months ago.
-- Switching on needs a paid plan (rule 1: the server decides). p_actor is the owner who
-- toggled it (billing-loyalty-toggle); NULL for stripe-webhook, audited as 'system'.
-- p_request is an opaque hash of the caller's Idempotency-Key (billing-loyalty-toggle), stored on
-- the audit row so a retry of the SAME request can be recognised (Stage F review correctness-2).
create or replace function private.set_loyalty_state(p_business uuid, p_enabled boolean, p_actor uuid default null,
                                                     p_request text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.businesses; v_cards int := 0; v_last public.audit_log;
begin
  if p_request is not null and p_request !~ '^[0-9a-f]{16,64}$' then perform private.fail('validation_failed'); end if;
  select * into b from public.businesses where id = p_business and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if p_enabled and b.plan not in ('founding_partner', 'pro') and not b.plan_exception then
    perform private.fail('plan_required');
  end if;
  if b.loyalty_enabled = p_enabled then
    -- 0021 (fn_integ #13): a replay returns the original result. Only a retry of the request
    -- that made the latest toggle is a replay: same p_request (the hashed Idempotency-Key), same
    -- actor, same state (billing-loyalty-toggle retries after a Stripe failure). Anything else
    -- (a new request, a double tap with a new key, a stale UI, the webhook) changed nothing:
    -- cards_affected 0, replayed false (Stage F review correctness-2).
    select a.* into v_last from public.audit_log a
    where a.action = 'billing.loyalty_toggled' and a.entity = 'public.businesses' and a.entity_id = p_business::text
    order by a.id desc limit 1;
    if p_request is not null and v_last.id is not null
       and v_last.after ->> 'request' = p_request
       and v_last.actor_id is not distinct from p_actor
       and (v_last.after ->> 'enabled')::boolean is not distinct from p_enabled
       and v_last.after ? 'cards_affected' then
      v_cards := (v_last.after ->> 'cards_affected')::int;
      return jsonb_build_object('loyalty_enabled', p_enabled, 'changed', false, 'cards_affected', v_cards,
                                'replayed', true);
    end if;
    return jsonb_build_object('loyalty_enabled', p_enabled, 'changed', false, 'cards_affected', 0,
                              'replayed', false);
  end if;
  perform set_config('stuco.actor_type', case when p_actor is null then 'system' else 'business_user' end, true);
  update public.businesses set loyalty_enabled = p_enabled where id = p_business;
  v_cards := case when p_enabled then private.unfreeze_cards(p_business) else private.freeze_cards(p_business) end;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, case when p_actor is null then 'system' else 'business_user' end,
          'billing.loyalty_toggled', 'public.businesses', p_business::text,
          jsonb_strip_nulls(jsonb_build_object('enabled', p_enabled, 'cards_affected', v_cards, 'request', p_request)));
  return jsonb_build_object('loyalty_enabled', p_enabled, 'changed', true, 'cards_affected', v_cards,
                            'replayed', false);
end $$;

-- C20b eligibility (0016 job_business_user_cleanup), shared by the job and by
-- svc_prepare_account_deletion's re-check (security correction 3.5).
create or replace function private.business_user_deletable(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.business_users bu where bu.user_id = p_user)
    and not exists (select 1 from public.team_members tm join public.businesses b on b.id = tm.business_id
                    where tm.user_id = p_user and tm.removed_at is null and b.deleted_at is null)
    and exists (select 1 from public.team_members tm join public.businesses b on b.id = tm.business_id
                where tm.user_id = p_user
                  and coalesce(b.deleted_at, tm.removed_at) < now() - make_interval(days =>
                      private.setting_num('account.deletion_final_days', 30)::int))
    and not exists (select 1 from public.profiles p where p.id = p_user)
    and not exists (select 1 from public.admin_users a where a.user_id = p_user)
    and not exists (select 1 from public.partner_users pu where pu.user_id = p_user)
$$;

-- Part 3 §11.3 ("Recomputes standing"), D47. Mirrors private.apply_strike_rules (0014) over what
-- still stands: 'at_risk' while any offer has strikes.pause_threshold (3) non-revoked, unexpired
-- strikes inside strikes.window_days (30); 'restricted' while strikes.review_threshold (2)
-- automatic pauses inside strikes.review_window_days (90) have not been overturned on appeal.
-- Only ever LOWERS the standing (after a strike revocation or an overturned appeal); raising it
-- stays with apply_strike_rules. Returns the standing after the call.
create or replace function private.recompute_quality_standing(p_business uuid)
returns public.quality_standing language plpgsql volatile security definer set search_path = '' as $$
declare
  v_cur    public.quality_standing;
  v_new    public.quality_standing := 'good'::public.quality_standing;
  v_pauses int;
begin
  select b.quality_standing into v_cur from public.businesses b where b.id = p_business for update;
  if not found then return null; end if;

  if exists (select 1 from public.strikes s
             where s.business_id = p_business and s.offer_id is not null
               and s.revoked_at is null and s.expires_at > pg_catalog.now()
               and s.issued_at > pg_catalog.now() - pg_catalog.make_interval(days => private.setting_num('strikes.window_days', 30)::int)
             group by s.offer_id
             having count(*) >= private.setting_num('strikes.pause_threshold', 3)) then
    v_new := 'at_risk';
  end if;

  select count(*) into v_pauses from public.audit_log a
  where a.action = 'offer.auto_paused' and a.after ->> 'business_id' = p_business::text
    and a.at > pg_catalog.now() - pg_catalog.make_interval(days => private.setting_num('strikes.review_window_days', 90)::int)
    and not exists (select 1 from public.appeals ap
                    where ap.subject_type = 'auto_pause' and ap.subject_id::text = a.entity_id
                      and ap.status = 'overturned' and ap.decided_at >= a.at);
  if v_pauses >= private.setting_num('strikes.review_threshold', 2) then v_new := 'restricted'; end if;

  if v_new < v_cur then
    perform pg_catalog.set_config('stuco.actor_type', 'system', true);
    update public.businesses set quality_standing = v_new where id = p_business;
    insert into public.audit_log (actor_type, action, entity, entity_id, before, after)
    values ('system', 'business.standing_recomputed', 'public.businesses', p_business::text,
            jsonb_build_object('quality_standing', v_cur), jsonb_build_object('quality_standing', v_new));
    return v_new;
  end if;
  return v_cur;
end $$;

-- Appendix A §A9 appeal-decide and Part 3 §11 admin_revoke_strike. True when revoked now.
-- 0021 review: the business's standing is recomputed after every revocation (Part 3 §11.3).
create or replace function private.revoke_strike(p_strike uuid, p_actor uuid, p_reason text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare s public.strikes;
begin
  select * into s from public.strikes where id = p_strike for update;
  if not found then perform private.fail('not_found'); end if;
  if s.revoked_at is not null then return false; end if;
  update public.strikes set revoked_at = now(), revoked_by = p_actor where id = p_strike;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, reason, after)
  values (p_actor, 'admin', 'strike.revoke', 'public.strikes', p_strike::text, p_reason,
          jsonb_build_object('business_id', s.business_id));
  perform private.recompute_quality_standing(s.business_id);
  return true;
end $$;

-- Part 2 §9.4 business-submit: submits a held draft for an OWNER (checked by the caller).
-- Same checks as public.submit_offer (0014), which reads auth.uid() and so cannot be called
-- from a service-role RPC. Owners always go straight to pending_review.
create or replace function private.submit_offer_for(p_actor uuid, p_offer uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare o public.offers; b public.businesses; v_active int;
begin
  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  select * into b from public.businesses where id = o.business_id;
  if not private.actor_is_owner(p_actor, o.business_id) then perform private.fail('not_allowed'); end if;
  if o.status not in ('draft', 'changes_requested') then perform private.fail('not_editable'); end if;
  if b.status in ('rejected', 'suspended') or b.deleted_at is not null then perform private.fail('business_inactive'); end if;
  if o.image_url is null then perform private.fail('image_required'); end if;
  if o.ends_at is not null and o.ends_at <= now() then perform private.fail('ended'); end if;
  if not o.is_online and not exists (select 1 from public.offer_branches ob where ob.offer_id = o.id) then
    perform private.fail('branch_required');
  end if;
  if o.quantity_mode = 'per_branch' and exists (
       select 1 from public.offer_branches ob where ob.offer_id = o.id and ob.quantity is null) then
    perform private.fail('branch_quantity_required');
  end if;
  if b.plan = 'free' and not b.plan_exception then
    select count(*) into v_active from public.offers x
    where x.business_id = b.id and x.id <> o.id and x.deleted_at is null
      and x.status in ('awaiting_owner', 'pending_review', 'scheduled', 'live', 'sold_out', 'paused');
    if v_active >= private.setting_num('plan.free_live_offers', 1) then perform private.fail('plan_limit'); end if;
  end if;

  perform set_config('stuco.actor_type', 'business_user', true);
  update public.offers
     set status = 'pending_review', submitted_at = now(), change_request_note = null,
         rejection_reason = null, last_edited_by = p_actor
   where id = o.id;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, 'business_user', 'offer.submit', 'public.offers', o.id::text,
          jsonb_build_object('status', 'pending_review'));
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'offer', 'id', o.id));
  return jsonb_build_object('status', 'pending_review');
end $$;

-- ============================================================
-- 5. Scanning (security corrections 1.1–1.3, ADR-016, OQ-GAP-22, OQ-GAP-24)
-- ============================================================

-- scan / scan-action call this straight after requireUser, BEFORE parsing the token or touching
-- svc_backup_devices / svc_consume_qr_token, so a caller who is not a scanner for this branch
-- can neither burn a student's QR or backup code nor learn whether a guessed backup code is
-- right. Same rules as svc_open_scan_session (0013): a linked staff device must be on this
-- branch (device_not_linked); otherwise an owner or manager of the branch (not_allowed).
create or replace function public.svc_assert_scanner(p_scanner uuid, p_staff_device uuid, p_branch uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_dev public.staff_devices; v_biz uuid;
begin
  if p_scanner is null then perform private.fail('not_allowed'); end if;
  select * into v_dev from public.staff_devices where auth_user_id = p_scanner and revoked_at is null;
  if found then
    if (p_staff_device is not null and p_staff_device <> v_dev.id) or v_dev.branch_id <> p_branch then
      perform private.fail('device_not_linked');
    end if;
  elsif p_staff_device is not null then
    perform private.fail('device_not_linked');            -- revoked, or not this caller's device
  elsif not private.actor_can_manage_branch(p_scanner, p_branch, 'any') then
    perform private.fail('not_allowed');
  end if;
  select b.business_id into v_biz from public.branches b
  where b.id = p_branch and b.status = 'active' and b.deleted_at is null;
  if v_biz is null then perform private.fail('not_at_branch'); end if;
  return jsonb_build_object('scanner_type', case when v_dev.id is not null then 'staff_device' else 'business_user' end,
                            'staff_device_id', v_dev.id, 'business_id', v_biz, 'branch_id', p_branch);
end $$;

-- scan Idempotency-Key replay (Stage F decision; security correction 2.5). scan stores only the
-- session id and expiry under the key; a replay rebuilds the StudentBadge and options from the
-- stored session WITHOUT opening a new one or using an action. Same checks as
-- private.use_scan_session (0013): the session must be this scanner's (not_allowed), still open
-- (session_expired, also once the row has been purged) and its staff device still linked
-- (device_not_linked); the student must still be active (account_inactive), as at open.
create or replace function public.svc_scan_session_replay(p_session uuid, p_scanner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s private.scan_sessions; p public.profiles; v_uni text;
begin
  if p_session is null or p_scanner is null then perform private.fail('validation_failed'); end if;
  select * into s from private.scan_sessions where id = p_session;
  if not found then perform private.fail('session_expired'); end if;
  if s.scanner_auth_id <> p_scanner then perform private.fail('not_allowed'); end if;
  if s.expires_at < now() then perform private.fail('session_expired'); end if;
  if s.staff_device_id is not null and not exists (
       select 1 from public.staff_devices sd where sd.id = s.staff_device_id and sd.revoked_at is null) then
    perform private.fail('device_not_linked');
  end if;
  select * into p from public.profiles where id = s.student_id;
  if not found or p.status <> 'active' then perform private.fail('account_inactive'); end if;
  select u.short_name into v_uni from public.universities u where u.id = p.university_id;
  return jsonb_build_object(
    'session_id', s.id,
    'student', jsonb_build_object('first_name', p.first_name, 'tier', p.tier, 'university', v_uni),  -- no photo (D04)
    'options', private.scan_options(s.student_id, s.branch_id, s.offer_id),
    'expires_at', s.expires_at,
    'replayed', true);
end $$;

-- Re-created from 0013 (same signature, grants kept by CREATE OR REPLACE; Stage F review, CLAUDE.md
-- rule 1): the result also carries the session row's own `expires_at`, so scan's first response
-- gives the database's expiry rather than one the Edge Function worked out from its own clock.
-- It is the value svc_scan_session_replay, private.use_scan_session and the purge job read, so a
-- replay returns exactly what the first response did. Everything else is identical to 0013.
create or replace function public.svc_open_scan_session(
  p_scanner uuid, p_branch uuid, p_student uuid, p_token_type char(1), p_offer uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_dev   public.staff_devices;
  v_biz   uuid;
  v_id    uuid;
  v_exp   timestamptz;
  p       public.profiles;
  v_uni   text;
begin
  select * into v_dev from public.staff_devices where auth_user_id = p_scanner and revoked_at is null;
  if found then
    if v_dev.branch_id <> p_branch then perform private.fail('device_not_linked'); end if;
  elsif not private.actor_can_manage_branch(p_scanner, p_branch, 'any') then
    perform private.fail('not_allowed');
  end if;

  select * into p from public.profiles where id = p_student;
  if not found or p.status <> 'active' then perform private.fail('account_inactive'); end if;
  select b.business_id into v_biz from public.branches b where b.id = p_branch and b.status = 'active';
  if v_biz is null then perform private.fail('not_at_branch'); end if;
  select u.short_name into v_uni from public.universities u where u.id = p.university_id;

  insert into private.scan_sessions (scanner_auth_id, staff_device_id, business_id, branch_id, student_id, token_type, offer_id, expires_at)
  values (p_scanner, v_dev.id, v_biz, p_branch, p_student, p_token_type, p_offer,
          now() + make_interval(mins => private.setting_num('scan.session_minutes', 2)::int))
  returning id, expires_at into v_id, v_exp;

  return jsonb_build_object(
    'session_id', v_id,
    'student', jsonb_build_object('first_name', p.first_name, 'tier', p.tier, 'university', v_uni),  -- no photo (D04)
    'options', private.scan_options(p_student, p_branch, p_offer),
    'expires_at', v_exp);
end $$;

-- One round trip for the scan step (P1:825): secret, owner and both statuses (OQ-GAP-22).
-- An unknown device returns no row → qr_invalid. Every revocation path deletes the device's
-- secret (svc_register_device eviction below, Part 1 §4.7 "their secrets deleted"), so a revoked
-- student device comes back as device_status 'revoked' with secret NULL: no MAC can be checked
-- and scan answers qr_invalid, never device_revoked (decision recorded in Part 1 §6.3 and
-- OQ-GAP-22; the revoked phone already learns it was signed out from its device:{id} broadcast).
-- account_inactive is answered only AFTER a valid MAC, from profile_status.
create or replace function public.svc_device_secret_status(p_device uuid)
returns table (secret bytea, user_id uuid, device_status text, profile_status public.account_status)
language sql stable security definer set search_path = '' as $$
  select case when s.secret_enc is not null
              then extensions.pgp_sym_decrypt_bytea(s.secret_enc, private.vault_secret('qr_master_key')) end,
         d.user_id,
         case when d.revoked_at is null then 'active' else 'revoked' end,
         p.status
  from public.student_devices d
  join public.profiles p on p.id = d.user_id
  left join private.device_secrets s on s.device_id = d.id
  where d.id = p_device
$$;

-- OQ-GAP-24: device-register also needs key_version and member_code (Part 1 §4.7).
-- Latest definition: 0013 §11. Identical apart from the two extra keys in the result (jsonb,
-- so the signature is unchanged).
create or replace function public.svc_register_device(
  p_user uuid, p_installation_id text, p_platform text, p_label text default null, p_app_version text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_dev      uuid;
  v_secret   bytea := extensions.gen_random_bytes(32);
  v_max      int;
  v_revoked  uuid[] := '{}';
  v_old      uuid;
  v_kv       smallint;
  v_member   text;
begin
  select p.member_code into v_member from public.profiles p where p.id = p_user and p.status = 'active';
  if not found then perform private.fail('account_inactive'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':devices', 42));

  insert into public.student_devices (user_id, installation_id, platform, label, app_version)
  values (p_user, p_installation_id, p_platform, p_label, p_app_version)
  on conflict (user_id, installation_id)
  do update set revoked_at = null, last_seen_at = now(), platform = excluded.platform,
                label = coalesce(excluded.label, public.student_devices.label), app_version = excluded.app_version
  returning id into v_dev;

  v_max := case when private.user_is_verified(p_user)
                then private.setting_num('devices.verified_max', 2)::int
                else private.setting_num('devices.member_max', 5)::int end;
  for v_old in
    select d.id from public.student_devices d
    where d.user_id = p_user and d.revoked_at is null and d.id <> v_dev
    order by d.last_seen_at desc
    offset v_max - 1
  loop
    update public.student_devices set revoked_at = now() where id = v_old;
    delete from private.device_secrets where device_id = v_old;
    v_revoked := v_revoked || v_old;
    perform private.broadcast('device:' || v_old, 'revoked', jsonb_build_object('reason', 'device_limit'));
  end loop;

  insert into private.device_secrets (device_id, secret_enc, key_version, rotated_at)
  values (v_dev, extensions.pgp_sym_encrypt_bytea(v_secret, private.vault_secret('qr_master_key')), 1, now())
  on conflict (device_id) do update
    set secret_enc = excluded.secret_enc, key_version = excluded.key_version, rotated_at = now()
  returning key_version into v_kv;

  if array_length(v_revoked, 1) > 0 then
    perform private.enqueue('account.device_revoked', p_user, null,
      jsonb_build_object('count', array_length(v_revoked, 1)), null);
  end if;

  return jsonb_build_object('device_id', v_dev, 'secret', encode(v_secret, 'base64'),
                            'key_version', v_kv, 'member_code', v_member,
                            'revoked_device_ids', to_jsonb(v_revoked), 'server_time', now());
end $$;

-- ============================================================
-- 6. Location samples (Part 2 §7.1 step "record the sample", D50, supabase/CLAUDE.md §6)
-- redeem-swipe calls this as a SEPARATE statement before redeem_offer, so refusals
-- (too_far, location_unconfirmed, location_stale) persist even when redeem_offer raises.
-- Coordinates are written here and nowhere else; job_purge_ephemeral (0015/0016) deletes
-- them within retention.location_hours (≤ 24).
-- ============================================================
create or replace function public.svc_record_location_sample(
  p_user uuid, p_branch uuid, p_lat double precision, p_lng double precision,
  p_accuracy_m numeric, p_is_mocked boolean, p_outcome text)
returns bigint language plpgsql volatile security definer set search_path = '' as $$
declare v_id bigint;
begin
  -- Every argument validated (supabase/CLAUDE.md §3); a NULL outcome is refused explicitly,
  -- because "NULL not in (...)" is NULL and would slip through.
  if p_user is null or p_branch is null or p_lat is null or p_lng is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180
     or (p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m > 999999))
     or p_outcome is null or p_outcome not in ('confirmed', 'unconfirmed', 'too_far', 'location_stale')
     or not exists (select 1 from public.branches b where b.id = p_branch) then
    perform private.fail('validation_failed');
  end if;
  insert into private.location_samples (user_id, branch_id, lat, lng, accuracy_m, is_mocked, outcome)
  values (p_user, p_branch, p_lat, p_lng, round(p_accuracy_m, 1), p_is_mocked, p_outcome)
  returning id into v_id;
  return v_id;
end $$;

-- Part 2 §7.1 step 7 ("record the sample with the final outcome"), D50 fraud review. After
-- redeem_offer / reveal_code, redeem-swipe and reveal-code call this with either the new
-- redemption (links the sample: location_samples.redemption_id) or redeem_offer's own refusal
-- code (location_unconfirmed, sold_out, ...), which replaces the geofence outcome. The sample
-- must be this student's, and a linked redemption this student's at the same branch.
create or replace function public.svc_attach_location_sample(
  p_sample bigint, p_user uuid, p_redemption uuid default null, p_outcome text default null)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_sample private.location_samples;
begin
  if p_sample is null or p_user is null or (p_redemption is null) = (p_outcome is null)
     or (p_outcome is not null and p_outcome !~ '^[a-z][a-z0-9_]{0,63}$') then
    perform private.fail('validation_failed');
  end if;
  select * into v_sample from private.location_samples where id = p_sample for update;
  if not found or v_sample.user_id is distinct from p_user then perform private.fail('not_found'); end if;
  if p_redemption is not null then
    if not exists (select 1 from public.redemptions r
                   where r.id = p_redemption and r.user_id = p_user and r.branch_id = v_sample.branch_id) then
      perform private.fail('not_found');
    end if;
    update private.location_samples set redemption_id = p_redemption where id = p_sample;
  else
    update private.location_samples set outcome = p_outcome where id = p_sample;
  end if;
  return true;
end $$;

-- ============================================================
-- 7. Redemption, undo and reward replays
-- ============================================================

-- Latest definition: 0020 §3. Identical apart from the (student, key) lock and the
-- idempotency_conflict refusal (marked 0021). reveal_code and svc_scan_redeem inherit it.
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
  v_now        timestamptz := now();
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
begin
  if p_idem is null or length(p_idem) < 16 then perform private.fail('idempotency_key_required'); end if;

  -- 0021: lock the (student, key) pair first, so a reuse of the key for an offer at ANOTHER
  -- business (which takes a different business lock) also sees the committed first row.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':idem:' || p_idem, 42));

  select * into o from public.offers where id = p_offer and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  select * into b from public.businesses where id = o.business_id;

  -- Serialise this student at this business: closes races on frequency, cooldown,
  -- first visit and duplicate retries, without blocking other students.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || o.business_id::text, 42));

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
  case p_method
    when 'swipe' then
      if not (o.check_method = 'swipe' and o.allow_swipe) then perform private.fail('swipe_disabled'); end if;
    when 'offer_scan', 'id_scan' then
      if o.check_method not in ('swipe', 'offer_scan') then perform private.fail('method_not_allowed'); end if;
      if p_device is null and p_scanned_by is null then perform private.fail('scanner_required'); end if;
    when 'till_code_reveal' then
      if o.check_method <> 'till_code' then perform private.fail('method_not_allowed'); end if;
    when 'online_click' then
      if o.check_method <> 'online_link' then perform private.fail('method_not_allowed'); end if;
    when 'online_code_reveal' then
      if o.check_method <> 'online_code' then perform private.fail('method_not_allowed'); end if;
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
  v_code := lpad(((get_byte(v_rnd, 0) * 256 + get_byte(v_rnd, 1)) % 10000)::text, 4, '0');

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
    values ('system', 'offer.sold_out', 'public.offers', p_offer::text, jsonb_build_object('status', 'sold_out'));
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

  -- ---- Live updates ----
  if v_qty is not null or v_bqty is not null then
    perform private.broadcast('stock:offer:' || p_offer, 'stock',
      jsonb_build_object('branch_id', p_branch,
                         'left_shared', v_payload -> 'left_shared',
                         'left_branch', v_payload -> 'left_branch'), false);
  end if;
  if p_method in ('offer_scan', 'id_scan') then
    perform private.broadcast('wallet:user:' || p_user, 'redemption_confirmed', v_payload);
  end if;

  return v_payload;
end $$;

-- Latest definition: 0013 §7. Identical apart from the lock order and the re-show checks (marked 0021).
-- Lock order for every redemption path: (student, ':idem:', key) FIRST, then (student, business).
-- redeem_offer takes them in that order; reveal_code used to take the business lock and then
-- call redeem_offer, so a swipe and a reveal with the same key at one business could deadlock
-- (40P01 → internal_error instead of a replay or idempotency_conflict). It now takes the key
-- lock first; redeem_offer re-takes both locks, which is a no-op inside the same transaction.
create or replace function public.reveal_code(
  p_user        uuid,
  p_offer       uuid,
  p_branch      uuid,          -- required for till codes, null for online codes
  p_idem        text,
  p_geo_result  text    default 'not_applicable',
  p_distance_m  numeric default null,
  p_accuracy_m  numeric default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  o       public.offers;
  biz     public.businesses;
  v_tz    text := 'Europe/London';
  v_prev  public.redemptions;
  v_res   jsonb;
begin
  -- 0021: the key is checked and locked before anything else (same order as redeem_offer).
  if p_idem is null or length(p_idem) < 16 then perform private.fail('idempotency_key_required'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':idem:' || p_idem, 42));

  select * into o from public.offers where id = p_offer and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  if o.check_method not in ('till_code', 'online_code') then perform private.fail('method_not_supported'); end if;
  if o.check_method = 'till_code' and p_branch is null then perform private.fail('branch_required'); end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || o.business_id::text, 42));

  if p_branch is not null then select b.timezone into v_tz from public.branches b where b.id = p_branch; end if;

  -- Latest reveal of this offer by this student that is still inside its window.
  select r.* into v_prev from public.redemptions r
  where r.user_id = p_user and r.offer_id = p_offer and r.reversed_at is null
    and r.method in ('till_code_reveal', 'online_code_reveal')
    and case o.frequency
          when 'first_visit' then true
          when 'daily'       then r.local_date = (now() at time zone v_tz)::date
          when 'weekly'      then r.created_at > now() - interval '7 days'
          else                    r.created_at > now() - make_interval(mins => o.cooldown_minutes)
        end
  order by r.created_at desc limit 1;

  -- Re-show without counting, as long as the offer is still running.
  -- 0021 (fn_integ #3): the re-show applies the same account, tier, business and location rules
  -- as a counted reveal, so a suspended student, a student whose verification lapsed, or one
  -- 2 km from a branch-only till code never sees the code again. It returns the branch stored
  -- on the earlier reveal, never one the client chose.
  if found and o.status in ('live', 'sold_out') and (o.ends_at is null or o.ends_at > now()) then
    if not exists (select 1 from public.profiles p where p.id = p_user and p.status = 'active') then
      perform private.fail('account_inactive');
    end if;
    if o.audience = 'students_only' and not private.user_is_verified(p_user) then
      perform private.fail('tier_locked');
    end if;
    select * into biz from public.businesses where id = o.business_id;
    if biz.status <> 'approved' or biz.deleted_at is not null then perform private.fail('not_live'); end if;
    if o.check_method = 'till_code' then
      if not exists (select 1 from public.offer_branches ob
                     join public.branches br on br.id = ob.branch_id
                     where ob.offer_id = p_offer and ob.branch_id = p_branch
                       and br.status = 'active' and br.deleted_at is null) then
        perform private.fail('not_at_branch');
      end if;
      if o.reveal_only_at_branch and p_geo_result is distinct from 'confirmed' then
        if p_geo_result = 'unconfirmed' and biz.allow_unconfirmed_location then
          null;                                   -- amber, as in redeem_offer
        elsif p_geo_result = 'unconfirmed' then
          perform private.fail('location_unconfirmed');
        else
          perform private.fail('too_far');
        end if;
      end if;
    end if;
    return jsonb_build_object('code', o.till_code, 'counted', false, 'redemption_id', v_prev.id,
      'branch_name', (select br.name from public.branches br where br.id = v_prev.branch_id));
  end if;

  v_res := public.redeem_offer(
    p_user, p_offer, p_branch,
    case when o.check_method = 'till_code' then 'till_code_reveal' else 'online_code_reveal' end::public.redemption_method,
    p_idem, p_geo_result, p_distance_m, p_accuracy_m);

  return v_res || jsonb_build_object('code', o.till_code, 'counted', not coalesce((v_res ->> 'replayed')::boolean, false));
end $$;

-- Latest definition: 0016 (C17/C18). Identical apart from the authorisation check moving
-- before both replay returns (README §10 "Still open", marked 0021).
create or replace function public.undo_action(p_action_id uuid, p_actor uuid, p_device uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_first   timestamptz;
  v_biz     uuid;
  v_branch  uuid;
  v_dev     uuid;
  v_all_rev boolean;
  v_window  int;
  v_user    uuid;
  v_tpl     uuid;
  v_card    record;
  r         public.redemptions;
begin
  -- ---------------- Stamp action ----------------
  select min(st.created_at), (array_agg(st.business_id))[1], (array_agg(st.branch_id))[1],
         (array_agg(st.device_id))[1], bool_and(st.reversed_at is not null)
    into v_first, v_biz, v_branch, v_dev, v_all_rev
  from public.stamps st where st.action_id = p_action_id and st.kind = 'scan';

  if v_first is not null then
    -- Same device, or an owner/manager of that branch. 0021: checked BEFORE the replay, so an
    -- unauthorised caller cannot learn that an action id exists and was undone.
    if not ((p_device is not null and p_device = v_dev)
            or private.actor_can_manage_branch(p_actor, v_branch, 'any')) then
      perform private.fail('not_allowed');
    end if;
    if v_all_rev then return jsonb_build_object('replayed', true); end if;

    -- Window 0 = undo switched off.
    select b.undo_window_minutes into v_window from public.businesses b where b.id = v_biz;
    if v_first < now() - make_interval(mins => v_window) then perform private.fail('undo_window_passed'); end if;

    select c.user_id, c.template_id into v_user, v_tpl
    from public.stamps st join public.punch_cards c on c.id = st.card_id
    where st.action_id = p_action_id limit 1;
    perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':card:' || v_tpl::text, 42));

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

    update public.stamps set reversed_at = now(), reversed_by = p_actor
    where action_id = p_action_id and reversed_at is null;

    -- Pass 1: delete overflow cards created by this action (no stamps from any other action).
    for v_card in
      select c.id from public.punch_cards c
      where c.id in (select card_id from public.stamps where action_id = p_action_id)
        and not exists (select 1 from public.stamps s where s.card_id = c.id and s.action_id <> p_action_id)
    loop
      insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, reason)
      values (p_actor, 'business_user', 'card.removed_by_undo', 'public.punch_cards', v_card.id::text, 'undo');
      delete from public.punch_cards where id = v_card.id;
    end loop;

    -- Pass 2: recount the remaining cards; a full card drops back to active if needed.
    for v_card in
      select c.id, t.stamps_required,
             (select coalesce(sum(s.delta), 0) from public.stamps s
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

    perform private.broadcast('wallet:user:' || v_user, 'stamp_added',
      jsonb_build_object('template_id', v_tpl, 'cards', private.cards_payload(v_user, v_tpl)));
    return jsonb_build_object('replayed', false, 'type', 'stamps', 'cards', private.cards_payload(v_user, v_tpl));
  end if;

  -- ---------------- Redemption (C16: shared reversal) ----------------
  select * into r from public.redemptions where id = p_action_id;
  if not found then perform private.fail('not_found'); end if;
  -- 0021: authorisation before the replay and the method check.
  if not ((p_device is not null and p_device = r.device_id)
          or private.actor_can_manage_branch(p_actor, r.branch_id, 'any')) then
    perform private.fail('not_allowed');
  end if;
  if r.reversed_at is not null then return jsonb_build_object('replayed', true); end if;
  if r.method not in ('swipe', 'offer_scan', 'id_scan') then perform private.fail('cannot_undo_reveal'); end if;

  select b.undo_window_minutes into v_window from public.businesses b where b.id = r.business_id;
  if r.created_at < now() - make_interval(mins => v_window) then perform private.fail('undo_window_passed'); end if;

  perform private.reverse_redemption(r.id, p_actor, 'staff_undo');
  return jsonb_build_object('replayed', false, 'type', 'redemption', 'redemption_id', r.id);
end $$;

-- Latest definition: 0013 §8. Identical apart from the branch/scanner checks moving before the
-- completed-card replay (marked 0021); the later duplicate checks are kept unchanged.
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
    return jsonb_build_object('replayed', true, 'card_id', c.id);    -- double tap on a slow connection
  end if;
  v_grace := coalesce(c.status = 'frozen' and c.status_before_freeze = 'reward_ready'
                      and c.reward_grace_until >= now(), false);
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
     set status = 'completed', completed_at = now(),
         reward_redeemed_branch_id = p_branch, reward_redeemed_device_id = p_device,
         -- Redeemed during the D31 honour window: the card leaves the frozen state for good.
         status_before_freeze = case when v_grace then null else status_before_freeze end,
         frozen_at            = case when v_grace then null else frozen_at end,
         reward_grace_until   = null
   where id = p_card;

  perform private.broadcast('wallet:user:' || c.user_id, 'reward_redeemed', jsonb_build_object('card_id', p_card));
  return jsonb_build_object('replayed', false, 'card_id', p_card, 'cards', private.cards_payload(c.user_id, c.template_id));
end $$;

-- ============================================================
-- 8. Quick Create (Part 2 §9.11, G4, F36; OQ-GAP-37, OQ-GAP-38)
-- Authenticated RPC called through PostgREST (no Edge layer), so idempotency is in SQL:
-- p_options.client_ref is required and a retry returns the same offer.
-- ============================================================

create or replace function private.quick_create_payload(p_offer uuid, p_replayed boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'offer_id', o.id, 'status', o.status, 'title', o.title, 'terms', o.terms, 'replayed', p_replayed,
    'preview_card', jsonb_build_object(
      'id', o.id, 'business_id', b.id, 'business_name', b.display_name, 'business_slug', b.slug,
      'logo_url', b.logo_url, 'branch_id', null, 'title', o.title, 'image_url', o.image_url,
      'audience', o.audience, 'check_method', o.check_method, 'frequency', o.frequency,
      'starts_at', o.starts_at, 'ends_at', o.ends_at,
      'left', case when o.quantity_mode = 'shared' then o.total_quantity end,
      'sold_out', false, 'locked', false, 'distance_m', null))
  from public.offers o join public.businesses b on b.id = o.business_id
  where o.id = p_offer
$$;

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
begin
  if v_uid is null then perform private.fail('not_allowed'); end if;
  -- §9.11 Idempotency: client_ref is the Idempotency-Key (16–128 characters, Part 1 §1.3).
  if v_ref is null or char_length(v_ref) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;

  -- Membership and content permission from tables (supabase/CLAUDE.md §2). Checked BEFORE the
  -- replay (security review), so a removed member, or one whose content switch was turned off,
  -- cannot read a draft back by replaying its client_ref.
  if not private.can_create_content(p_business_id) then perform private.fail('not_allowed'); end if;

  perform pg_advisory_xact_lock(hashtextextended(p_business_id::text || ':qc:' || v_ref, 42));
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
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('template_key', 'invalid')));
  end if;

  -- Validate p_fields against template.fields, then render the patterns (braces stripped).
  v_title := t.title_pattern;
  v_terms := t.terms_pattern;
  for f in select * from jsonb_array_elements(t.fields) loop
    v_key := f ->> 'key';
    v_type := f ->> 'type';
    v_raw := coalesce(p_fields, '{}'::jsonb) -> v_key;
    if v_raw is null or jsonb_typeof(v_raw) = 'null' then
      perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object(v_key, 'required')));
    end if;
    if v_type in ('int', 'money') then
      if jsonb_typeof(v_raw) = 'number' or (v_raw #>> '{}') ~ '^-?[0-9]+(\.[0-9]+)?$' then
        v_num := (v_raw #>> '{}')::numeric;
      else
        perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object(v_key, 'not_a_number')));
      end if;
      if (v_type = 'int' and v_num <> trunc(v_num)) or (v_type = 'money' and v_num * 100 <> trunc(v_num * 100))
         or (f ? 'min' and v_num < (f ->> 'min')::numeric) or (f ? 'max' and v_num > (f ->> 'max')::numeric) then
        perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object(v_key, 'out_of_range')));
      end if;
      v_txt := case when v_num = trunc(v_num) then trunc(v_num)::bigint::text else to_char(v_num, 'FM999990.00') end;
      if v_key = 'quantity' and v_type = 'int' then v_tpl_qty := v_num::int; end if;
    else
      v_txt := translate(btrim(v_raw #>> '{}'), '{}', '');
      if char_length(v_txt) < 1 or char_length(v_txt) > coalesce((f ->> 'max')::int, 60) then
        perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object(v_key, 'out_of_range')));
      end if;
    end if;
    v_title := replace(v_title, '{' || v_key || '}', v_txt);
    v_terms := replace(v_terms, '{' || v_key || '}', v_txt);
  end loop;
  if position('{' in v_title) > 0 or position('{' in v_terms) > 0
     or char_length(v_title) not between 5 and 60 or char_length(v_terms) > 1000 then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('title', 'out_of_range')));
  end if;

  -- Settings: template defaults, then business defaults, then p_options (§9.11 order).
  v_method := coalesce(v_opt ->> 'check_method', b.default_check_method::text);
  if v_method not in ('swipe', 'offer_scan', 'till_code') then       -- online offers use the full form
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('check_method', 'not_supported')));
  end if;
  if v_method = 'till_code' and char_length(coalesce(v_opt ->> 'till_code', '')) not between 3 and 30 then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('till_code', 'required')));
  end if;
  v_freq := coalesce(v_opt ->> 'frequency', t.defaults ->> 'frequency', 'daily');
  if v_freq not in ('first_visit', 'daily', 'weekly', 'unlimited') then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('frequency', 'invalid')));
  end if;
  v_mode := coalesce(v_opt ->> 'quantity_mode', t.defaults ->> 'quantity_mode', 'shared');
  if v_mode not in ('shared', 'per_branch') then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('quantity_mode', 'invalid')));
  end if;
  begin
    v_qty   := coalesce((v_opt ->> 'total_quantity')::int, v_tpl_qty);
    v_cool  := coalesce((v_opt ->> 'cooldown_minutes')::int, 5);
    v_daily := (v_opt ->> 'daily_limit')::int;
    v_start := coalesce((v_opt ->> 'starts_at')::timestamptz, now());
    v_end   := (v_opt ->> 'ends_at')::timestamptz;
    -- 0021 review: the three booleans are parsed here too, so a non-boolean value is
    -- validation_failed, never a raw 22P02 from the INSERT below.
    v_age18  := coalesce((v_opt ->> 'age_18_plus')::boolean, false);
    v_swipe  := coalesce((v_opt ->> 'allow_swipe')::boolean, true);
    v_reveal := coalesce((v_opt ->> 'reveal_only_at_branch')::boolean, false);
  exception when others then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('options', 'invalid')));
  end;
  if (v_qty is not null and v_qty < 1) or v_cool < 5 or (v_daily is not null and v_daily < 1) then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('options', 'out_of_range')));
  end if;
  -- OQ-GAP-38: a dedicated code for the CHECK offers.ends_after_start.
  if v_end is not null and v_end <= v_start then perform private.fail('ends_before_start'); end if;
  -- Part 2 §9.11 valid_slots: days from mon..sun (what private.offer_valid_at, 0013, compares
  -- against) and real times 00:00–23:59, so a stored slot can never make every redemption
  -- attempt fail on a time cast (22008) or leave the offer silently never valid.
  if jsonb_typeof(v_slots) <> 'array' or exists (
       select 1 from jsonb_array_elements(v_slots) s
       where jsonb_typeof(s) <> 'object' or jsonb_typeof(s -> 'days') <> 'array'
          or jsonb_array_length(s -> 'days') = 0
          or exists (select 1 from jsonb_array_elements(s -> 'days') d
                     where jsonb_typeof(d) <> 'string'
                        or (d #>> '{}') not in ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'))
          or jsonb_typeof(s -> 'from') <> 'string' or jsonb_typeof(s -> 'to') <> 'string'
          or (s ->> 'from') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          or (s ->> 'to') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('valid_slots', 'invalid')));
  end if;

  -- Branch scope: every branch must be in the caller's content scope; null = the default.
  v_allowed := private.managed_branch_ids(p_business_id, 'content');
  if p_branch_ids is null then
    select coalesce(array_agg(br.id), '{}') into v_branches from public.branches br
    where br.id = any (v_allowed) and br.deleted_at is null and br.status in ('pending', 'active');
  else
    select coalesce(array_agg(distinct x), '{}') into v_branches from unnest(p_branch_ids) x;
    if not (v_branches <@ v_allowed) then perform private.fail('not_allowed'); end if;
  end if;
  if cardinality(v_branches) = 0 then perform private.fail('branch_required'); end if;

  -- branch_quantities: an object of branch id → positive whole number, only for branches in scope.
  -- Checked before anything is written, so a bad value is validation_failed, never a raw 22P02.
  v_bq := v_opt -> 'branch_quantities';
  if v_bq is not null and jsonb_typeof(v_bq) <> 'null' then
    if jsonb_typeof(v_bq) <> 'object' or exists (
         select 1 from jsonb_each(v_bq) e
         where not (lower(e.key) = any (v_branches::text[]))
            or jsonb_typeof(e.value) not in ('number', 'string', 'null')
            or coalesce(e.value #>> '{}', '1') !~ '^[1-9][0-9]{0,5}$') then
      perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('branch_quantities', 'invalid')));
    end if;
  else
    v_bq := '{}'::jsonb;
  end if;

  insert into public.offers (business_id, title, description, image_url, terms, category_id, template_key,
                             audience, age_18_plus, check_method, allow_swipe, till_code, reveal_only_at_branch,
                             quantity_mode, total_quantity, frequency, cooldown_minutes, daily_limit,
                             starts_at, ends_at, valid_slots, status, created_by, last_edited_by, client_ref)
  values (p_business_id, v_title, left(v_title || '. ' || v_terms, 500), p_image_url, v_terms, b.category_id, t.key,
          coalesce(p_audience, (t.defaults ->> 'audience')::public.audience, 'students_only'),
          v_age18, v_method::public.check_method, v_swipe,
          case when v_method = 'till_code' then v_opt ->> 'till_code' end,
          v_reveal,
          v_mode::public.quantity_mode, v_qty, v_freq::public.use_frequency, v_cool, v_daily,
          v_start, v_end, v_slots, 'draft', v_uid, v_uid, v_ref)
  returning id into v_id;

  foreach v_br in array v_branches loop
    insert into public.offer_branches (offer_id, branch_id, quantity)
    values (v_id, v_br, (select max((e.value #>> '{}')::int) from jsonb_each(v_bq) e where lower(e.key) = v_br::text));
  end loop;

  if p_submit then perform public.submit_offer(v_id); end if;      -- §9.11: "If p_submit, call submit_offer"
  return private.quick_create_payload(v_id, false);
end $$;

-- ============================================================
-- 9. Business submit and go-live checklist (Part 2 §9.1 step 8, §9.4, G7)
-- ============================================================

-- business-submit: owner (or acting owner) only, in one transaction: checks, held drafts to the
-- review queue, submitted_at (protected), audit and admin queue broadcast. Idempotent.
-- Part 2 §9.4 (0021 review): one bad draft never blocks going live. Each held draft is submitted
-- in its own sub-transaction; a draft that fails its checks (image_required, ended,
-- branch_required, branch_quantity_required, plan_limit, ...) stays a draft and is returned in
-- offers_skipped [{offer_id, reason}] for the wizard to show.
create or replace function public.svc_business_submit(p_actor uuid, p_business uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  b         public.businesses;
  v_missing text[] := '{}'::text[];
  v_n       int := 0;
  v_skipped jsonb := '[]'::jsonb;
  o         record;
begin
  select * into b from public.businesses where id = p_business for update;
  if not found or b.deleted_at is not null then perform private.fail('not_found'); end if;
  if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
  if b.status in ('rejected', 'suspended') then perform private.fail('business_inactive'); end if;
  if b.submitted_at is not null then
    return jsonb_build_object('status', b.status, 'submitted_at', b.submitted_at,
                              'offers_submitted', 0, 'offers_skipped', '[]'::jsonb, 'replayed', true);
  end if;

  if not exists (select 1 from auth.users u where u.id = p_actor and u.email_confirmed_at is not null) then
    v_missing := v_missing || 'email_confirmed'::text;
  end if;
  if not coalesce((select cr.granted from public.consent_records cr
                   where cr.user_id = p_actor and cr.document = 'business_terms'
                   order by cr.created_at desc limit 1), false) then
    v_missing := v_missing || 'business_terms'::text;
  end if;
  if b.logo_url is null then v_missing := v_missing || 'logo'::text; end if;
  if not exists (select 1 from public.branches br where br.business_id = p_business
                   and br.deleted_at is null and br.status in ('pending', 'active')) then
    v_missing := v_missing || 'branch'::text;
  end if;
  if v_missing = array['logo'] then perform private.fail('image_required'); end if;
  if cardinality(v_missing) > 0 then
    perform private.fail('validation_failed', jsonb_build_object('missing', to_jsonb(v_missing)));
  end if;

  for o in select x.id from public.offers x
           where x.business_id = p_business and x.deleted_at is null and x.status = 'draft'
           order by x.created_at, x.id loop
    begin
      perform private.submit_offer_for(p_actor, o.id);
      v_n := v_n + 1;
    exception when raise_exception then          -- private.fail codes only; anything else aborts
      v_skipped := v_skipped || jsonb_build_object('offer_id', o.id, 'reason', sqlerrm);
    end;
  end loop;

  perform set_config('stuco.actor_type', 'business_user', true);
  update public.businesses set submitted_at = now() where id = p_business returning * into b;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, 'business_user', 'business.submit', 'public.businesses', p_business::text,
          jsonb_build_object('offers_submitted', v_n, 'offers_skipped', jsonb_array_length(v_skipped)));
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'business', 'id', p_business));
  return jsonb_build_object('status', b.status, 'submitted_at', b.submitted_at,
                            'offers_submitted', v_n, 'offers_skipped', v_skipped, 'replayed', false);
end $$;

-- Wizard resume (G7). Members (or admins) of the business only, from tables. Steps without a
-- server-side record: check_method always has a value (redeem.default_check_method), plan is
-- done once the business is paid or has moved past step 7 (terms or submit), sticker is not
-- tracked server-side yet (null, excluded from percent).
create or replace function public.get_go_live_checklist(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b public.businesses; v_terms boolean; v_steps jsonb; v_done int;
begin
  if not (private.is_business_member(p_business) or private.is_admin()) then perform private.fail('not_allowed'); end if;
  select * into b from public.businesses where id = p_business and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  v_terms := exists (select 1 from public.consent_records cr
                     where cr.document = 'business_terms' and cr.granted
                       and cr.user_id = any (private.business_owner_ids(p_business)));
  v_steps := jsonb_build_object(
    'found', true,
    'account', exists (select 1 from auth.users u
                       where u.id = any (private.business_owner_ids(p_business)) and u.email_confirmed_at is not null),
    'branding', b.logo_url is not null,
    'check_method', true,
    'first_offer', exists (select 1 from public.offers o where o.business_id = p_business and o.deleted_at is null),
    'plan', b.plan <> 'free' or b.submitted_at is not null or v_terms,
    'terms', v_terms,
    'staff_device', exists (select 1 from public.staff_devices sd where sd.business_id = p_business and sd.revoked_at is null),
    'sticker', null);
  select count(*) into v_done from jsonb_each(v_steps) e where e.value = 'true'::jsonb;
  return jsonb_build_object('steps', v_steps, 'percent', round(100.0 * v_done / 8)::int,
                            'status', b.status, 'submitted_at', b.submitted_at);
end $$;

-- ============================================================
-- 10. Branch billing (Part 3 §10.4 billing-sync, decision C, BP-106)
-- ============================================================

-- Server-computed quote for the location this branch adds. FP Year 1: a one-off pro-rata charge
-- of plan.fp_extra_location_minor for the rest of Year 1 (full price before launch); Pro: Stripe
-- prorates the quantity change itself; Free: nothing (plan limit 1, svc_add_branch).
-- 0021 (fn_integ #9): quotes ONE location, for this branch only, and claims the charge in
-- private.branch_billing_charges under the branch row lock (volatile, so a read replica can
-- never serve it). Locations already being charged for other branches (open claims) are not
-- counted again, so concurrent branch-creates are each charged for their own location. A
-- branch already paid, or with a charge in progress, gets action 'none' with a reason. The claim
-- sets billing_pending until svc_set_branch_billing settles it, so a crash between the Stripe
-- charge and the record is visible in the admin queue and never charged twice.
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
  v_paid := coalesce(s.extra_locations, 0) + 1;
  select count(*) into v_open from private.branch_billing_charges x
  where x.business_id = b.id and x.settled_at is null and x.branch_id <> br.id;
  select * into ch from private.branch_billing_charges where branch_id = br.id;

  if ch.outcome = 'paid' then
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
          settled_at = null, outcome = null;
    update public.branches set billing_pending = true where id = br.id;
  end if;

  return jsonb_build_object(
    'business_id', b.id, 'branch_id', br.id, 'plan', b.plan, 'action', v_action, 'reason', v_reason,
    'amount_minor', v_amt, 'currency', coalesce(s.currency, 'GBP'),
    'locations', v_locs, 'paid_locations', v_paid, 'extra_locations_required', greatest(v_locs - 1, 0),
    'stripe_customer_id', b.stripe_customer_id, 'stripe_subscription_id', s.stripe_subscription_id,
    'stripe_schedule_id', s.stripe_schedule_id, 'subscription_id', s.id,
    'year1_start_at', s.year1_start_at, 'year1_end_at', s.year1_end_at);
end $$;

-- billing-sync result: success records the new extra-location count; failure flags the branch
-- billing_pending for the admin queue (a Stripe outage never blocks branch creation).
-- 0021 (fn_integ #9): settles the branch's open charge claim. p_outcome says what Stripe did:
--   'paid'    the charge was made: the claim settles 'paid', and an FP Year 1 charge adds exactly
--             one paid extra location (p_extra_locations is a floor), so two concurrent
--             branch-creates can no longer record the same count. p_pending = true with 'paid'
--             keeps the branch flagged (charged, but the renewal edit or first record failed).
--   'failed'  Stripe definitely took nothing (a declined card, no saved customer, no Stripe call
--             made): the claim settles 'failed' and the branch may be quoted and charged again.
--   'unknown' the outcome is unclear (a timeout or 5xx at payment): the claim stays OPEN, so
--             the quote answers charge_in_progress and the branch stays billing_pending for the
--             admin queue, which settles it after checking Stripe. Never charged twice.
-- With no p_outcome, p_pending = false or a count means 'paid' and anything else 'unknown':
-- 'failed' (the only outcome that allows a second charge) is only ever recorded on purpose
-- (Stage F review correctness-1, security-billing-01/02). 'failed' and 'unknown' keep the branch
-- flagged and carry no count. A second call for a settled claim changes no count.
--   'cancelled' (Stage F review money-07) the business closed between the quote and the charge,
--             so nothing was charged: the claim settles 'cancelled', no location is counted and
--             the branch is no longer flagged. Requires p_pending = false and no count; a branch
--             already deleted with its business is accepted (only the claim is settled).
create or replace function public.svc_set_branch_billing(p_branch uuid, p_pending boolean, p_extra_locations int default null,
                                                         p_outcome text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  br        public.branches;
  ch        private.branch_billing_charges;
  v_outcome text := coalesce(p_outcome, case when not coalesce(p_pending, false) or p_extra_locations is not null
                                              then 'paid' else 'unknown' end);
begin
  if p_extra_locations is not null and p_extra_locations < 0 then perform private.fail('validation_failed'); end if;
  if v_outcome not in ('paid', 'failed', 'unknown', 'cancelled')
     or (v_outcome in ('failed', 'unknown') and (not coalesce(p_pending, false) or p_extra_locations is not null))
     or (v_outcome = 'cancelled' and (coalesce(p_pending, true) or p_extra_locations is not null)) then
    perform private.fail('validation_failed');
  end if;
  perform set_config('stuco.actor_type', 'system', true);
  if v_outcome = 'cancelled' then
    update private.branch_billing_charges set settled_at = now(), outcome = 'cancelled'
     where branch_id = p_branch and settled_at is null;
    update public.branches set billing_pending = false where id = p_branch returning * into br;
    if not found then perform private.fail('not_found'); end if;
    return jsonb_build_object('branch_id', p_branch, 'billing_pending', false);
  end if;
  update public.branches set billing_pending = coalesce(p_pending, false)
   where id = p_branch and deleted_at is null returning * into br;
  if not found then perform private.fail('not_found'); end if;

  update private.branch_billing_charges
     set settled_at = now(), outcome = v_outcome
   where branch_id = p_branch and settled_at is null and v_outcome in ('paid', 'failed')
  returning * into ch;

  if ch.branch_id is not null and ch.outcome = 'paid' and ch.action = 'fp_year1_charge' then
    update public.subscriptions
       set extra_locations = greatest(extra_locations + 1, coalesce(p_extra_locations, 0))
     where business_id = br.business_id and status in ('active', 'past_due');
  elsif p_extra_locations is not null and (ch.branch_id is not null or not exists (
          select 1 from private.branch_billing_charges x where x.branch_id = p_branch and x.outcome = 'paid')) then
    update public.subscriptions set extra_locations = p_extra_locations
     where business_id = br.business_id and status in ('active', 'past_due');
  end if;
  if p_pending then
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'branch.billing_pending', 'public.branches', p_branch::text,
            jsonb_build_object('business_id', br.business_id));
    perform private.broadcast('admin:queue', 'billing_pending', jsonb_build_object('branch_id', p_branch));
  end if;
  return jsonb_build_object('branch_id', p_branch, 'billing_pending', br.billing_pending);
end $$;

-- ============================================================
-- 11. Marketing consent (Part 1 §4.3, Part 3 §14.1; BP-103)
-- Both set a state (never toggle) and are no-ops when nothing changes (security correction 5.4).
-- ============================================================

create or replace function public.set_marketing_consent(p_granted boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); p public.profiles;
begin
  if v_uid is null or p_granted is null then perform private.fail('not_allowed'); end if;
  select * into p from public.profiles where id = v_uid for update;
  if not found then perform private.fail('not_found'); end if;
  if p.marketing_opt_in = p_granted then
    return jsonb_build_object('marketing_opt_in', p_granted, 'marketing_opt_in_at', p.marketing_opt_in_at, 'changed', false);
  end if;
  update public.profiles set marketing_opt_in = p_granted where id = v_uid returning * into p;   -- trigger stamps _at
  insert into public.consent_records (user_id, document, version, granted, source)
  values (v_uid, 'marketing', p.terms_version, p_granted, 'student_app');
  return jsonb_build_object('marketing_opt_in', p_granted, 'marketing_opt_in_at', p.marketing_opt_in_at, 'changed', true);
end $$;

create or replace function public.set_business_marketing_opt_out(p_business uuid, p_opt_out boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); b public.businesses;
begin
  if p_opt_out is null or not private.is_business_owner(p_business) then perform private.fail('not_allowed'); end if;
  select * into b from public.businesses where id = p_business and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if b.marketing_opt_out = p_opt_out then
    return jsonb_build_object('marketing_opt_out', p_opt_out, 'marketing_opt_out_at', b.marketing_opt_out_at, 'changed', false);
  end if;
  perform set_config('stuco.actor_type', 'business_user', true);
  update public.businesses set marketing_opt_out = p_opt_out where id = p_business returning * into b;  -- trigger stamps _at
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', 'business.marketing_opt_out', 'public.businesses', p_business::text,
          jsonb_build_object('opt_out', p_opt_out));
  return jsonb_build_object('marketing_opt_out', p_opt_out, 'marketing_opt_out_at', b.marketing_opt_out_at, 'changed', true);
end $$;

-- ============================================================
-- 12. Loyalty wrapper (decision B, security correction 3.7; D31, BA-13)
-- private is not exposed to PostgREST, so stripe-webhook and billing-loyalty-toggle call
-- this. With p_actor (the toggle), the caller must own the business; without (webhook), not.
-- ============================================================
-- p_request: the hashed Idempotency-Key of a billing-loyalty-toggle request (see set_loyalty_state).
create or replace function public.svc_set_loyalty_state(p_business uuid, p_enabled boolean, p_actor uuid default null,
                                                        p_request text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if p_enabled is null then perform private.fail('validation_failed'); end if;
  if p_actor is not null and not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
  return private.set_loyalty_state(p_business, p_enabled, p_actor, p_request);
end $$;

-- ============================================================
-- 13. Appeals (Appendix A §A9; D38, D47; BP-104, PTR-15, ADM-74; README §10)
-- ============================================================

-- appeal-submit. decision_at is read from the subject row, never sent by the client:
--   case → cases.resolved_at (upheld only); strike → strikes.issued_at (not revoked);
--   auto_pause → latest audit 'offer.auto_paused' for a system-paused offer;
--   earning → partner_earnings.decided_at (held / rejected, stamped by trigger §2);
--   partner_suspension → partners.suspended_at.
-- Window: appeals.window_days in local calendar days, never past the table's 14-day CHECK.
create or replace function public.svc_submit_appeal(
  p_actor uuid, p_appellant_type text, p_appellant_id uuid, p_subject_type text, p_subject_id uuid, p_body text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_body     text := btrim(coalesce(p_body, ''));
  v_decision timestamptz;
  v_due      timestamptz;
  v_id       uuid;
  v_users    uuid[];
begin
  if char_length(v_body) not between 1 and 10000
     or p_appellant_type not in ('business', 'partner')
     or p_subject_type not in ('case', 'strike', 'auto_pause', 'earning', 'partner_suspension')
     or (p_appellant_type = 'business' and p_subject_type not in ('case', 'strike', 'auto_pause'))
     or (p_appellant_type = 'partner' and p_subject_type not in ('earning', 'partner_suspension')) then
    perform private.fail('validation_failed');
  end if;

  -- Business: owner, or a manager with the reply-to-issues switch. Partner: the lead.
  if p_appellant_type = 'business' then
    if not exists (select 1 from public.team_members tm
                   where tm.business_id = p_appellant_id and tm.user_id = p_actor
                     and tm.removed_at is null and tm.accepted_at is not null
                     and (tm.role = 'owner' or tm.can_reply_issues)) then
      perform private.fail('not_allowed');
    end if;
    v_users := private.business_owner_ids(p_appellant_id);
  else
    if not exists (select 1 from public.partner_users pu
                   where pu.partner_id = p_appellant_id and pu.user_id = p_actor and pu.role = 'lead') then
      perform private.fail('not_allowed');
    end if;
    select coalesce(array_agg(pu.user_id), '{}') into v_users from public.partner_users pu
    where pu.partner_id = p_appellant_id and pu.role = 'lead';
  end if;

  v_decision := case p_subject_type
    when 'case' then (select c.resolved_at from public.cases c
                      where c.id = p_subject_id and c.business_id = p_appellant_id and c.upheld)
    when 'strike' then (select s.issued_at from public.strikes s
                        where s.id = p_subject_id and s.business_id = p_appellant_id and s.revoked_at is null)
    when 'auto_pause' then (select max(a.at) from public.audit_log a
                            join public.offers o on o.id = p_subject_id
                            where a.action = 'offer.auto_paused' and a.entity_id = p_subject_id::text
                              and o.business_id = p_appellant_id and o.status = 'paused' and o.paused_by = 'system')
    when 'earning' then (select coalesce(e.decided_at, e.created_at) from public.partner_earnings e
                         where e.id = p_subject_id and e.partner_id = p_appellant_id and e.status in ('held', 'rejected'))
    when 'partner_suspension' then (select coalesce(p.suspended_at, p.updated_at) from public.partners p
                                    where p.id = p_subject_id and p.id = p_appellant_id and p.status = 'suspended')
  end;
  if v_decision is null then perform private.fail('not_found'); end if;

  if now() > private.add_local_days(v_decision, private.setting_num('appeals.window_days', 14)::int)
     or now() > v_decision + interval '14 days' then
    perform private.fail('appeal_window_closed');
  end if;

  -- One appeal per subject (a withdrawn appeal may be re-submitted inside the window).
  perform pg_advisory_xact_lock(hashtextextended('appeal:' || p_subject_type || ':' || p_subject_id::text, 42));
  if exists (select 1 from public.appeals a where a.subject_type = p_subject_type
               and a.subject_id = p_subject_id and a.status <> 'withdrawn') then
    perform private.fail('appeal_exists');
  end if;

  v_due := private.add_working_days(now(), private.setting_num('appeals.reply_working_days', 10)::int);
  insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id, decision_at, body, reply_due_at)
  values (p_appellant_type, p_appellant_id, p_subject_type, p_subject_id, v_decision, v_body, v_due)
  returning id into v_id;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, case when p_appellant_type = 'business' then 'business_user' else 'partner' end,
          'appeal.submit', 'public.appeals', v_id::text,
          jsonb_build_object('subject_type', p_subject_type, 'reply_due_at', v_due));
  perform private.enqueue_many('appeal.received', v_users,
    case when p_appellant_type = 'business' then p_appellant_id end,
    jsonb_build_object('appeal_id', v_id, 'reply_due_at', v_due), 'appeal_received:' || v_id);
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'appeal', 'id', v_id));
  return jsonb_build_object('appeal_id', v_id, 'status', 'submitted', 'reply_due_at', v_due, 'decision_at', v_decision);
end $$;

-- appeal-decide (admin, aal2 checked by the Edge Function). 'overturned' reverses the subject.
-- The written reply is stored on the appeal; notifications carry ids only.
create or replace function public.svc_decide_appeal(p_actor uuid, p_appeal uuid, p_outcome text, p_written_reply text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  a          public.appeals;
  v_reply    text := btrim(coalesce(p_written_reply, ''));
  v_reversed text[] := '{}'::text[];
  v_decider  uuid;
  v_users    uuid[];
  o          public.offers;
  v_next     public.content_status;
  v_strike   uuid;
begin
  if not private.actor_is_admin(p_actor, '{super_admin,moderator,support,sales}') then perform private.fail('not_allowed'); end if;
  if p_outcome not in ('upheld', 'overturned') or char_length(v_reply) not between 20 and 5000 then
    perform private.fail('validation_failed');
  end if;
  select * into a from public.appeals where id = p_appeal for update;
  if not found then perform private.fail('not_found'); end if;
  if a.status not in ('submitted', 'in_review') then perform private.fail('not_allowed'); end if;   -- already decided

  v_decider := case a.subject_type
    when 'case' then (select c.resolved_by from public.cases c where c.id = a.subject_id)
    when 'strike' then (select s.issued_by from public.strikes s where s.id = a.subject_id)
    else null end;
  perform set_config('stuco.actor_type', 'admin', true);

  if p_outcome = 'overturned' then
    case a.subject_type
      when 'strike' then
        if private.revoke_strike(a.subject_id, p_actor, 'appeal overturned') then v_reversed := v_reversed || 'strike'::text; end if;
      when 'case' then
        update public.cases set upheld = false, outcome = 'not_upheld' where id = a.subject_id;
        v_reversed := v_reversed || 'case'::text;
        for v_strike in select s.id from public.strikes s where s.case_id = a.subject_id and s.revoked_at is null loop
          perform private.revoke_strike(v_strike, p_actor, 'appeal overturned');
          if not ('strike' = any (v_reversed)) then v_reversed := v_reversed || 'strike'::text; end if;
        end loop;
      when 'auto_pause' then
        select * into o from public.offers where id = a.subject_id for update;
        if o.status = 'paused' and o.paused_by = 'system' then
          v_next := case
            when o.ends_at is not null and o.ends_at <= now() then 'ended'::public.content_status
            when o.starts_at > now() then 'scheduled'::public.content_status
            when o.quantity_mode = 'shared' and o.total_quantity is not null and o.redeemed_count >= o.total_quantity
              then 'sold_out'::public.content_status
            else 'live'::public.content_status end;
          update public.offers set status = v_next, paused_by = null where id = o.id;
          v_reversed := v_reversed || 'auto_pause'::text;
        end if;
      when 'earning' then
        update public.partner_earnings set status = 'pending', held_reason = null, hold_until = now()
         where id = a.subject_id and status in ('held', 'rejected');
        if found then v_reversed := v_reversed || 'earning_hold'::text; end if;
      when 'partner_suspension' then
        update public.partners set status = 'active' where id = a.subject_id and status = 'suspended';
        if found then v_reversed := v_reversed || 'partner_suspension'::text; end if;
    end case;
  end if;

  update public.appeals
     set status = p_outcome, outcome = p_outcome, written_reply = v_reply, decided_at = now(), reviewer_id = p_actor
   where id = p_appeal returning * into a;
  -- Part 3 §11.3: an overturned business decision recomputes the standing (after the appeal row
  -- is marked overturned, so an overturned automatic pause no longer counts).
  if p_outcome = 'overturned' and a.appellant_type = 'business' then
    perform private.recompute_quality_standing(a.appellant_id);
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, 'admin', 'appeal.decide', 'public.appeals', p_appeal::text,
          jsonb_build_object('outcome', p_outcome, 'reversed', to_jsonb(v_reversed),
                             'same_admin', v_decider is not null and v_decider = p_actor,
                             'within_sla', a.decided_at <= a.reply_due_at));
  if a.appellant_type = 'business' then
    v_users := private.business_owner_ids(a.appellant_id);
  else
    select coalesce(array_agg(pu.user_id), '{}') into v_users from public.partner_users pu
    where pu.partner_id = a.appellant_id and pu.role = 'lead';
  end if;
  perform private.enqueue_many('appeal.decided', v_users,
    case when a.appellant_type = 'business' then a.appellant_id end,
    jsonb_build_object('appeal_id', p_appeal, 'status', p_outcome), 'appeal_decided:' || p_appeal);

  return jsonb_build_object('status', p_outcome, 'decided_at', a.decided_at, 'reversed', to_jsonb(v_reversed),
                            'within_sla', a.decided_at <= a.reply_due_at,
                            'same_admin', v_decider is not null and v_decider = p_actor);
end $$;

-- Part 3 §11 / §14.1: admin RPC (authenticated + is_admin, aal2 from the JWT).
create or replace function public.admin_revoke_strike(p_strike uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_done boolean;
begin
  if not private.is_admin('{super_admin,moderator,support}') then perform private.fail('not_allowed'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then perform private.fail('validation_failed'); end if;
  perform set_config('stuco.actor_type', 'admin', true);
  v_done := private.revoke_strike(p_strike, (select auth.uid()), btrim(p_reason));
  return jsonb_build_object('strike_id', p_strike, 'revoked', true, 'replayed', not v_done);
end $$;

-- ============================================================
-- 14. Privacy complaints (Appendix A §A10; D58, INF-46, ADM-73; OQ-GAP-46)
-- ============================================================

-- privacy-complaint-submit. ack_due_at = now + privacy_complaints.ack_days (30) local days.
-- Free text is stored only in the register (redacted from audit_log by 0010); the audit row and
-- the broadcast carry the id only. A signed-in complainant's reply address defaults to the
-- account email.
create or replace function public.svc_submit_privacy_complaint(p_user uuid, p_subject text, p_body text, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_subject text := btrim(coalesce(p_subject, ''));
  v_body    text := btrim(coalesce(p_body, ''));
  v_email   text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_due     timestamptz := private.add_local_days(now(), private.setting_num('privacy_complaints.ack_days', 30)::int);
  v_id      uuid;
begin
  if char_length(v_subject) not between 3 and 200 or char_length(v_body) not between 1 and 10000 then
    perform private.fail('validation_failed');
  end if;
  if v_email is null and p_user is not null then
    select u.email into v_email from auth.users u where u.id = p_user;
  end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    perform private.fail('validation_failed', jsonb_build_object('fields', jsonb_build_object('email', 'required')));
  end if;

  insert into public.privacy_complaints (user_id, email, subject, body, ack_due_at)
  values (p_user, v_email, v_subject, v_body, v_due)
  returning id into v_id;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id)
  values (p_user, case when p_user is null then 'system' else 'user' end,
          'privacy_complaint.submit', 'public.privacy_complaints', v_id::text);
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'privacy_complaint', 'id', v_id));
  return jsonb_build_object('complaint_id', v_id, 'status', 'received', 'ack_due_at', v_due);
end $$;

-- Latest definition: 0015. Identical apart from also queueing the admin email (README §10:
-- day-21 alert via private.enqueue, dedupe pc_ack21:<complaint id>:<admin>), ids only.
create or replace function private.job_privacy_complaint_alerts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d_alert  int := private.setting_num('privacy_complaints.alert_day', 21)::int;
  r record; v_n int := 0;
  v_admins uuid[];
begin
  select coalesce(array_agg(a.user_id), '{}') into v_admins from public.admin_users a
  where a.active and a.role in ('super_admin', 'support');
  for r in
    select pc.id, pc.ack_due_at from public.privacy_complaints pc
    where pc.acknowledged_at is null
      and pc.status not in ('resolved', 'closed')
      and pc.submitted_at <= now() - make_interval(days => d_alert)
      and not exists (select 1 from public.audit_log a
                      where a.action = 'privacy_complaint.ack_alert' and a.entity_id = pc.id::text)
  loop
    v_n := v_n + 1;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'privacy_complaint.ack_alert', 'public.privacy_complaints', r.id::text,
            jsonb_build_object('ack_due_at', r.ack_due_at));
    perform private.broadcast('admin:queue', 'privacy_complaint_ack_due',
      jsonb_build_object('complaint_id', r.id, 'ack_due_at', r.ack_due_at));
    perform private.enqueue_many('admin.privacy_complaint_ack_due', v_admins, null,
      jsonb_build_object('complaint_id', r.id, 'ack_due_at', r.ack_due_at), 'pc_ack21:' || r.id);
  end loop;
  return jsonb_build_object('alerted', v_n);
end $$;

-- ============================================================
-- 15. Stripe (Part 3 §10.1–10.7; decision C; security corrections 4.3, 5.2, 6.1, 6.3)
-- ============================================================

-- Claims an event for processing. Three-way result (security review: a boolean could not tell
-- "already done" from "another delivery is processing it", so a retry after a crash inside the
-- 5-minute claim was answered 200 and the event was lost):
--   'claimed' → process it: the event is new, an earlier attempt failed (error recorded), or an
--               earlier claim never finished within 5 minutes (crash or wall-clock limit);
--   'done'    → processed successfully before (processed_at set, no error): answer 200;
--   'busy'    → another delivery claimed it under 5 minutes ago: answer 409 so Stripe retries.
-- Replaces the first-seen-only svc_record_stripe_event (0017) for stripe-webhook.
create or replace function public.svc_claim_stripe_event(p_event_id text, p_type text)
returns text language plpgsql volatile security definer set search_path = '' as $$
declare n int; e private.stripe_events;
begin
  if p_event_id is null or p_event_id !~ '^evt_[A-Za-z0-9_]{1,250}$' or coalesce(p_type, '') = '' then
    perform private.fail('validation_failed');
  end if;
  insert into private.stripe_events (id, type, claimed_at) values (p_event_id, p_type, now())
  on conflict (id) do nothing;
  get diagnostics n = row_count;
  if n = 1 then return 'claimed'; end if;
  update private.stripe_events
     set claimed_at = now(), processed_at = null, error = null, attempts = least(attempts + 1, 32000)
   where id = p_event_id
     and (error is not null
          or (processed_at is null and (claimed_at is null or claimed_at < now() - interval '5 minutes')));
  get diagnostics n = row_count;
  if n = 1 then return 'claimed'; end if;
  select * into e from private.stripe_events where id = p_event_id;
  return case when e.processed_at is not null and e.error is null then 'done' else 'busy' end;
end $$;

-- Latest definition: 0017. Only a scrubbed error code is stored (security correction 4.3).
create or replace function public.svc_finish_stripe_event(p_id text, p_error text default null)
returns void language sql volatile security definer set search_path = '' as $$
  update private.stripe_events set processed_at = now(), error = private.scrub_code(p_error) where id = p_id
$$;

-- Latest definition: 0017 §5. Re-created (same signature) for the Part 3 §10.1 checks 0017 skipped
-- (marked 0021): not_found for a missing or closed business, business_inactive for a suspended or
-- rejected one (step 1), and city_not_open unless the city has a published launch_at and a locked
-- HESA population (step 3, D29: locked before FP sales open). The result also carries Year 1
-- (year1_start_at, year1_end_at) for CheckoutRes.
create or replace function public.svc_reserve_fp_place(p_actor uuid, p_business uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  b       public.businesses;
  c       public.cities;
  v_left  int;
  v_locs  int;
  r       private.fp_reservations;
begin
  select * into b from public.businesses where id = p_business;
  if not found or b.deleted_at is not null then perform private.fail('not_found'); end if;   -- 0021
  if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
  if b.status in ('rejected', 'suspended') then perform private.fail('business_inactive'); end if;   -- 0021
  if b.founding_partner then perform private.fail('already_founding_partner'); end if;
  if b.home_city_id is null then perform private.fail('city_required'); end if;

  select * into c from public.cities where id = b.home_city_id for update;     -- serialises reservations per city
  if c.status not in ('pre_launch', 'live') or c.launch_at is null
     or c.student_population_locked_at is null then                            -- 0021
    perform private.fail('city_not_open');
  end if;

  select * into r from private.fp_reservations
  where business_id = p_business and consumed_at is null and expires_at > now() limit 1;
  if found then
    return jsonb_build_object('reservation_id', r.id, 'locations', r.locations, 'city_id', r.city_id,
                              'stripe_customer_id', b.stripe_customer_id, 'expires_at', r.expires_at,
                              'year1_start_at', c.launch_at, 'year1_end_at', c.launch_at + interval '12 months',
                              'replayed', true);
  end if;

  v_left := c.founding_partner_places
    - (select count(*) from public.businesses x where x.home_city_id = c.id and x.founding_partner and x.deleted_at is null)
    - (select count(*) from private.fp_reservations x where x.city_id = c.id and x.consumed_at is null and x.expires_at > now());
  if v_left <= 0 then perform private.fail('fp_sold_out'); end if;

  select greatest(count(*), 1) into v_locs from public.branches
  where business_id = p_business and deleted_at is null and status in ('pending', 'active');

  insert into private.fp_reservations (business_id, city_id, locations, expires_at)
  values (p_business, c.id, v_locs, now() + interval '30 minutes')
  returning * into r;

  return jsonb_build_object('reservation_id', r.id, 'locations', v_locs, 'city_id', c.id,
                            'stripe_customer_id', b.stripe_customer_id, 'expires_at', r.expires_at,
                            'year1_start_at', c.launch_at, 'year1_end_at', c.launch_at + interval '12 months',
                            'replayed', false);
end $$;

-- checkout.session.completed (Part 3 §10.2). Signature changed, so drop + create. The session
-- must be the reservation's own and the pre-tax amount must equal the server price
-- (plan.fp_first_location_minor + plan.fp_extra_location_minor × (locations − 1)) before
-- Founding Partner is applied. Year 1 = cities.launch_at → + 12 months (D28); discount 30 on
-- the subscription row. The schedule id may be passed now or recorded later by
-- svc_set_fp_schedule (the Edge Function creates the schedule keyed on the reservation id).
-- Result: applied (true when Founding Partner is active from this reservation, including a
-- replay) and refund_required. A paid session that can no longer be honoured is NOT an error
-- (an error would make Stripe retry for ever): it returns applied false, refund_required true and
-- a reason, and stripe-webhook refunds the payment (Stripe idempotency key on the reservation):
--   already_founding_partner → the business became Founding Partner from another reservation
--                              (e.g. an expired reservation's session paid after a second one);
--   fp_sold_out              → the reservation expired (30 min) before payment and the city has no
--                              place left (founding_partner_places), so First-N is never exceeded;
--   business_inactive        → the business was closed, suspended or rejected while the
--                              reservation was open (the reservation is NOT consumed and no
--                              renewal schedule is created);
--   city_not_open            → the city's published launch_at was withdrawn after reservation.
-- Stage F review amendments: the refund decision is stored on the reservation (refunded_at,
-- refund_reason; money-04) and the reservation stops holding a place, so a later call for it
-- (a redelivered event) answers the same refund_required result and never applies. The First-N
-- re-check for an expired reservation ignores the business's own other reservations, and
-- applying ends every other open reservation of the business (money-05), so a business never
-- competes with itself for the last place nor keeps a second place blocked.
-- Lock order: reservation → business → city (svc_reserve_fp_place locks only the city).
drop function if exists public.svc_apply_founding_partner(uuid, text, text, timestamptz, timestamptz);
create or replace function public.svc_apply_founding_partner(
  p_reservation uuid, p_stripe_session text, p_amount_subtotal_minor int, p_stripe_schedule text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  r       private.fp_reservations;
  c       public.cities;
  b       public.businesses;
  s       public.subscriptions;
  v_pct   int := private.setting_num('plan.fp_lifetime_discount_pct', 30)::int;
  v_price  int;
  v_start  timestamptz;
  v_end    timestamptz;
  v_reason text;
begin
  select * into r from private.fp_reservations where id = p_reservation for update;
  if not found then perform private.fail('not_found'); end if;
  if r.stripe_session_id is null or p_stripe_session is distinct from r.stripe_session_id then
    perform private.fail('checkout_session_mismatch');
  end if;
  select * into b from public.businesses where id = r.business_id for update;
  if r.refunded_at is not null then
    -- money-04: the refund was decided before; the answer never changes.
    return jsonb_build_object('replayed', true, 'applied', false, 'refund_required', true,
                              'reason', r.refund_reason, 'business_id', r.business_id,
                              'locations', r.locations, 'stripe_customer_id', b.stripe_customer_id);
  end if;
  if r.consumed_at is not null then
    -- 0021 (fn_integ #12): a replay for a business closed since then is refused (applied false,
    -- no refund: the place was honoured), so stripe-webhook never creates a renewal schedule.
    if b.id is null or b.deleted_at is not null then
      return jsonb_build_object('replayed', true, 'applied', false, 'refund_required', false,
                                'reason', 'business_closed', 'business_id', r.business_id,
                                'locations', r.locations, 'stripe_customer_id', b.stripe_customer_id);
    end if;
    select * into s from public.subscriptions x
    where x.business_id = r.business_id and x.plan = 'founding_partner' order by x.created_at desc limit 1;
    return jsonb_build_object('replayed', true, 'applied', true, 'refund_required', false,
                              'business_id', r.business_id, 'subscription_id', s.id,
                              'locations', r.locations, 'stripe_customer_id', b.stripe_customer_id,
                              'stripe_schedule_id', s.stripe_schedule_id,
                              'year1_start_at', s.year1_start_at, 'year1_end_at', s.year1_end_at);
  end if;

  v_price := private.setting_num('plan.fp_first_location_minor', 9900)::int
           + private.setting_num('plan.fp_extra_location_minor', 4900)::int * greatest(r.locations - 1, 0);
  if p_amount_subtotal_minor is distinct from v_price then perform private.fail('checkout_amount_mismatch'); end if;

  -- 0021 review: closed, suspended or rejected while the reservation was open → refund, never apply.
  if b.id is null or b.deleted_at is not null or b.status in ('rejected', 'suspended') then
    v_reason := 'business_inactive';
  -- Already Founding Partner from a different reservation: never a second live subscription
  -- (subscriptions_one_live) and never a double charge.
  elsif b.founding_partner then
    v_reason := 'already_founding_partner';
  else
    select * into c from public.cities where id = r.city_id for update;   -- serialises with svc_reserve_fp_place
    if c.launch_at is null then           -- 0021 review: refunded, never a retrying error
      v_reason := 'city_not_open';
    -- An expired reservation's seat was released to the place count: re-check First-N. The
    -- business's own other reservations do not count against it (money-05).
    elsif r.expires_at < now() and (
         c.founding_partner_places
         - (select count(*) from public.businesses x
            where x.home_city_id = c.id and x.founding_partner and x.deleted_at is null)
         - (select count(*) from private.fp_reservations x
            where x.city_id = c.id and x.consumed_at is null and x.expires_at > now()
              and x.business_id <> r.business_id)) <= 0 then
      v_reason := 'fp_sold_out';
    end if;
  end if;

  if v_reason is not null then
    update private.fp_reservations
       set refunded_at = now(), refund_reason = v_reason, expires_at = least(expires_at, now())
     where id = r.id;
    return jsonb_build_object('replayed', false, 'applied', false, 'refund_required', true,
                              'reason', v_reason, 'business_id', r.business_id,
                              'locations', r.locations, 'stripe_customer_id', b.stripe_customer_id);
  end if;
  v_start := c.launch_at;
  v_end := c.launch_at + interval '12 months';

  perform set_config('stuco.actor_type', 'system', true);
  update public.businesses
     set plan = 'founding_partner', founding_partner = true, founding_partner_discount_pct = v_pct,
         loyalty_enabled = true
   where id = r.business_id;

  insert into public.subscriptions (business_id, stripe_subscription_id, stripe_schedule_id, plan, loyalty,
                                    extra_locations, status, discount_pct, current_period_start, current_period_end,
                                    year1_start_at, year1_end_at, published_launch_at_purchase)
  values (r.business_id, null, p_stripe_schedule, 'founding_partner', true, greatest(r.locations - 1, 0),
          'active', v_pct, v_start, v_end, v_start, v_end, c.launch_at)
  returning * into s;

  update private.fp_reservations set consumed_at = now() where id = r.id;
  -- money-05: any other open reservation of this business stops holding a place.
  update private.fp_reservations set expires_at = now()
   where business_id = r.business_id and consumed_at is null and id <> r.id and expires_at > now();
  perform private.unfreeze_cards(r.business_id);
  insert into public.audit_log (actor_type, action, entity, entity_id, after)
  values ('system', 'billing.fp_activated', 'public.businesses', r.business_id::text,
          jsonb_build_object('locations', r.locations, 'year1_end_at', v_end));
  perform private.enqueue_many('billing.receipt', private.business_owner_ids(r.business_id), r.business_id,
    jsonb_build_object('welcome', 'founding_partner'), 'fp_welcome:' || r.business_id);
  return jsonb_build_object('replayed', false, 'applied', true, 'refund_required', false,
                            'business_id', r.business_id, 'subscription_id', s.id,
                            'locations', r.locations, 'stripe_customer_id', b.stripe_customer_id,
                            'stripe_schedule_id', s.stripe_schedule_id,
                            'year1_start_at', v_start, 'year1_end_at', v_end);
end $$;

-- Records the renewal schedule created after svc_apply_founding_partner (security correction
-- 5.2: the Edge Function checks stripe_schedule_id first, so a retry never creates a second).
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
  return jsonb_build_object('subscription_id', s.id, 'stripe_schedule_id', p_stripe_schedule,
                            'replayed', s.stripe_schedule_id is not null);
end $$;

-- subscription_schedule.updated / .released / .completed / .canceled (Part 3 §10.2; decision C).
-- stripe-webhook re-fetches the schedule and passes its Stripe status. 'not_started' / 'active'
-- record the id on the business's live FP row when none is recorded yet; 'released',
-- 'completed' and 'canceled' clear it from the row holding it, so svc_guarantee_targets,
-- svc_close_business and billing_phase_sync never act on a dead schedule. A schedule matching
-- no row (already cleared, or superseded by another id) is a no-op, never an error, so Stripe
-- does not retry it. Every call can run twice safely.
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
  return jsonb_build_object('matched', true, 'changed', true, 'subscription_id', s.id,
                            'stripe_schedule_id', p_stripe_schedule);
end $$;

-- Latest definition: 0017. Changed (security review B2): when the FP schedule creates the Pro
-- subscription, the event is matched on stripe_schedule_id or on the business's live FP Year 1
-- row (no subscription id yet), which is updated in place instead of inserting a second live
-- row (subscriptions_one_live).
create or replace function public.svc_sync_subscription(
  p_business             uuid,
  p_stripe_subscription  text,
  p_plan                 public.plan_code,
  p_status               public.subscription_status,
  p_loyalty              boolean,
  p_extra_locations      int,
  p_discount_pct         int,
  p_period_start         timestamptz,
  p_period_end           timestamptz,
  p_cancel_at_period_end boolean,
  p_schedule             text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  s        public.subscriptions;
  b        public.businesses;
  v_result jsonb := '{}'::jsonb;
begin
  perform set_config('stuco.actor_type', 'system', true);
  select * into b from public.businesses where id = p_business for update;
  if not found then perform private.fail('not_found'); end if;
  select * into s from public.subscriptions
  where stripe_subscription_id = p_stripe_subscription and business_id = p_business for update;
  if not found and p_schedule is not null then
    select * into s from public.subscriptions
    where stripe_schedule_id = p_schedule and business_id = p_business for update;
  end if;
  if not found then
    select * into s from public.subscriptions
    where business_id = p_business and stripe_subscription_id is null and status in ('active', 'past_due')
    for update;
  end if;

  if found then
    update public.subscriptions
       set stripe_subscription_id = coalesce(p_stripe_subscription, stripe_subscription_id),
           plan = p_plan, status = p_status, loyalty = p_loyalty, extra_locations = greatest(p_extra_locations, 0),
           discount_pct = coalesce(p_discount_pct, discount_pct), current_period_start = p_period_start,
           current_period_end = p_period_end, cancel_at_period_end = p_cancel_at_period_end,
           stripe_schedule_id = coalesce(p_schedule, stripe_schedule_id),
           renewal_reminded_30d_at = case when current_period_end is distinct from p_period_end then null else renewal_reminded_30d_at end,
           renewal_reminded_7d_at  = case when current_period_end is distinct from p_period_end then null else renewal_reminded_7d_at end
     where id = s.id;
  else
    insert into public.subscriptions (business_id, stripe_subscription_id, stripe_schedule_id, plan, loyalty,
                                      extra_locations, status, discount_pct, current_period_start,
                                      current_period_end, cancel_at_period_end)
    values (p_business, p_stripe_subscription, p_schedule, p_plan, p_loyalty, greatest(p_extra_locations, 0),
            p_status, coalesce(p_discount_pct, 0), p_period_start, p_period_end, p_cancel_at_period_end);
  end if;

  if p_status in ('active', 'past_due') then
    update public.businesses set plan = p_plan, loyalty_enabled = p_loyalty where id = p_business;
    if p_loyalty and not b.loyalty_enabled then perform private.unfreeze_cards(p_business); end if;
    if not p_loyalty and b.loyalty_enabled then perform private.freeze_cards(p_business); end if;
    if p_status = 'past_due' and s.status is distinct from 'past_due' then
      perform private.enqueue_many('billing.payment_failed', private.business_owner_ids(p_business), p_business,
        jsonb_build_object('subscription', p_stripe_subscription), 'pay_failed:' || p_stripe_subscription || ':' || current_date);
    end if;
  elsif p_status = 'cancelled' then
    v_result := private.downgrade_to_free(p_business);
  end if;

  return jsonb_build_object('ok', true) || v_result;
end $$;

-- Latest definition: 0017 §1. D30 / Part 3 §10.2 customer.subscription.deleted: a downgrade
-- also ends "30% for life" permanently (discounts zeroed, marked 0021).
create or replace function private.downgrade_to_free(p_business uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_paused int; v_frozen int;
begin
  perform set_config('stuco.actor_type', 'system', true);
  -- 0021: D30 discount ends permanently.
  update public.businesses set plan = 'free', loyalty_enabled = false, founding_partner_discount_pct = 0
   where id = p_business;
  update public.subscriptions set discount_pct = 0 where business_id = p_business and discount_pct <> 0;
  v_frozen := private.freeze_cards(p_business);

  with keep as (
    select id from public.offers
    where business_id = p_business and deleted_at is null and status in ('live', 'scheduled', 'sold_out')
    order by (status = 'live') desc, approved_at desc nulls last
    limit greatest(private.setting_num('plan.free_live_offers', 1)::int, 0))
  update public.offers set status = 'paused', paused_by = 'business'
   where business_id = p_business and deleted_at is null
     and status in ('live', 'scheduled', 'sold_out') and id not in (select id from keep);
  get diagnostics v_paused = row_count;

  insert into public.audit_log (actor_type, action, entity, entity_id, after)
  values ('system', 'billing.downgrade_to_free', 'public.businesses', p_business::text,
          jsonb_build_object('offers_paused', v_paused, 'cards_frozen', v_frozen));
  return jsonb_build_object('offers_paused', v_paused, 'cards_frozen', v_frozen);
end $$;

-- charge.refunded (Part 3 §10.2). Stripe's amount_refunded is cumulative, so the larger value
-- wins and a replay changes nothing. Partner budget subtracts refunds (below).
-- 0021 review: a charge with no recorded invoice is a no-op {recorded: false, reason:
-- 'no_invoice'}, never an error Stripe would retry for days. Founding Partner Checkouts have
-- an invoice (stripe-checkout turns on invoice_creation), including the refund_required ones,
-- so a refund handled before invoice.paid stored the invoice is recorded by stripe-webhook's
-- invoice.paid handler instead (Stage F review money-03; Stripe's amount is cumulative).
create or replace function public.svc_record_refund(
  p_stripe_invoice text, p_amount_refunded_minor int, p_refunded_at timestamptz default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare i public.invoices; v_changed boolean;
begin
  if p_amount_refunded_minor is null or p_amount_refunded_minor < 0 then perform private.fail('validation_failed'); end if;
  select * into i from public.invoices where stripe_invoice_id = p_stripe_invoice for update;
  if not found then
    return jsonb_build_object('recorded', false, 'reason', 'no_invoice', 'replayed', false);
  end if;
  if p_amount_refunded_minor > i.amount_paid_minor then
    perform private.fail('validation_failed');
  end if;
  v_changed := p_amount_refunded_minor > i.amount_refunded_minor;
  if v_changed then
    update public.invoices set amount_refunded_minor = p_amount_refunded_minor,
                               refunded_at = coalesce(p_refunded_at, now())
     where id = i.id returning * into i;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'billing.refunded', 'public.invoices', i.id::text,
            jsonb_build_object('business_id', i.business_id, 'amount_refunded_minor', i.amount_refunded_minor));
  end if;
  return jsonb_build_object('recorded', true, 'invoice_id', i.id, 'business_id', i.business_id,
                            'amount_refunded_minor', i.amount_refunded_minor,
                            'fully_refunded', i.amount_refunded_minor >= i.amount_paid_minor, 'replayed', not v_changed);
end $$;

-- Latest definition: 0015. Refunds no longer count towards the partner budget (J2: money
-- actually received).
create or replace function private.city_partner_budget_left(p_city uuid)
returns int language sql stable security definer set search_path = '' as $$
  select (floor((
            coalesce((select sum(i.amount_paid_minor - i.amount_refunded_minor) from public.invoices i
                      where i.city_id = p_city and i.status = 'paid'), 0)
          + coalesce((select sum(a.commission_minor) from public.affiliate_clicks a
                      where a.city_id = p_city and a.commission_status = 'approved'), 0)
         ) * private.setting_num('partner.budget_pct', 30) / 100)
         + private.setting_num('partner.founder_topup_minor', 0)
         - coalesce((select sum(e.amount_minor) from public.partner_earnings e
                     where e.city_id = p_city and e.status in ('available', 'paid')), 0))::int
$$;

-- Student Guarantee targets (Part 3 §10.7, AA:49, D29, ADR-012/B3). Return type changed
-- (stripe_schedule_id, year1_end_at), so drop + create. Good Standing as defined in §10.7:
-- active (not past_due), not suspended, not closed, not on Free.
drop function if exists public.svc_guarantee_targets(uuid);
create or replace function public.svc_guarantee_targets(p_city uuid)
returns table (business_id uuid, stripe_subscription_id text, stripe_schedule_id text,
               current_period_end timestamptz, year1_end_at timestamptz)
language sql stable security definer set search_path = '' as $$
  -- 0021 (fn_integ #21): the Guarantee Date check is enforced here, not only in the caller. Rows
  -- come back only once the city's Guarantee Date has passed, job_guarantee_check has checked it
  -- (guarantee_applied_at) and its latest guarantee.checked audit says the target was missed;
  -- and only for Founding Partners who had paid by the Guarantee Date (§10.7 "on the Guarantee
  -- Date"). Otherwise the set is empty, so guarantee_extend cannot extend anyone early.
  select b.id, s.stripe_subscription_id, s.stripe_schedule_id, s.current_period_end, s.year1_end_at
  from public.cities c
  join public.businesses b on b.home_city_id = c.id
  join public.subscriptions s on s.business_id = b.id and s.status = 'active'
  where c.id = p_city
    and c.guarantee_deadline is not null and c.guarantee_deadline <= now()
    and c.guarantee_applied_at is not null
    and (select (a.after ->> 'met')::boolean from public.audit_log a
         where a.action = 'guarantee.checked' and a.entity = 'public.cities' and a.entity_id = c.id::text
         order by a.id desc limit 1) is false
    and b.founding_partner and b.plan = 'founding_partner'
    and b.status = 'approved' and b.deleted_at is null
    and s.created_at <= c.guarantee_deadline
    and s.guarantee_extended_at is null
$$;

-- Latest definition: 0017. Once per subscription; in FP Year 1 (no Stripe subscription yet)
-- the renewal start is year1_end_at, which moves with the schedule.
create or replace function public.svc_mark_guarantee_extended(p_business uuid, p_new_period_end timestamptz)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.subscriptions
     set guarantee_extended_at = now(), current_period_end = p_new_period_end,
         year1_end_at = case when stripe_subscription_id is null and plan = 'founding_partner'
                             then p_new_period_end else year1_end_at end
   where business_id = p_business and status in ('active', 'past_due') and guarantee_extended_at is null;
  if found then
    perform private.enqueue_many('billing.guarantee_extended', private.business_owner_ids(p_business), p_business,
      jsonb_build_object('new_period_end', p_new_period_end), 'guarantee:' || p_business);
  end if;
end $$;

-- Latest definition: 0017 §4. Identical apart from also returning stripe_schedule_ids (marked
-- 0021), so business-close can cancel an FP Year 1 renewal schedule, and the business.closed
-- message and biz:{id} broadcast (fn_integ #10).
create or replace function public.svc_close_business(p_actor uuid, p_business uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  b           public.businesses;
  v_owner     boolean := private.actor_is_owner(p_actor, p_business);
  v_offers    int;
  v_events    int;
  v_templates int;
  v_cards     int;
  v_devices   uuid[] := '{}';
  v_subs      text[];
  v_scheds    text[];
  d           record;
begin
  if not (v_owner or private.actor_is_admin(p_actor, '{super_admin,support}')) then
    perform private.fail('not_allowed');
  end if;
  select * into b from public.businesses where id = p_business for update;
  if not found then perform private.fail('not_found'); end if;
  if b.deleted_at is not null then
    return jsonb_build_object('replayed', true, 'business_id', p_business,
                              'device_auth_user_ids', '[]'::jsonb, 'stripe_subscription_ids', '[]'::jsonb,
                              'stripe_schedule_ids', '[]'::jsonb);
  end if;
  perform set_config('stuco.actor_type', case when v_owner then 'business_user' else 'admin' end, true);

  update public.offers set status = 'ended'
   where business_id = p_business and deleted_at is null and status in ('scheduled', 'live', 'sold_out', 'paused');
  get diagnostics v_offers = row_count;
  update public.events set status = 'ended'
   where business_id = p_business and deleted_at is null and status in ('scheduled', 'live', 'sold_out', 'paused');
  get diagnostics v_events = row_count;
  update public.punch_card_templates set status = 'ended'
   where business_id = p_business and deleted_at is null and status in ('scheduled', 'live', 'sold_out', 'paused');
  get diagnostics v_templates = row_count;

  for d in
    update public.staff_devices set revoked_at = now(), revoked_by = p_actor
     where business_id = p_business and revoked_at is null
    returning id, auth_user_id
  loop
    v_devices := v_devices || d.auth_user_id;
    perform private.broadcast('device:' || d.id, 'revoked', jsonb_build_object('reason', 'business_closed'));
  end loop;

  v_cards := private.expire_business_cards(p_business);

  -- D30: closure ends "30% off for life" permanently.
  select coalesce(array_agg(s.stripe_subscription_id) filter (where s.stripe_subscription_id is not null), '{}')
    into v_subs
  from public.subscriptions s where s.business_id = p_business and s.status in ('active', 'past_due');
  -- 0021: FP Year 1 has only a renewal schedule (AA:276 "subscription or schedule").
  select coalesce(array_agg(s.stripe_schedule_id) filter (where s.stripe_schedule_id is not null), '{}')
    into v_scheds
  from public.subscriptions s where s.business_id = p_business and s.status in ('active', 'past_due');
  update public.subscriptions set discount_pct = 0 where business_id = p_business and discount_pct <> 0;
  update public.businesses set deleted_at = now(), founding_partner_discount_pct = 0 where id = p_business;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, case when v_owner then 'business_user' else 'admin' end, 'business.close',
          'public.businesses', p_business::text,
          jsonb_build_object('offers_ended', v_offers, 'events_ended', v_events, 'templates_ended', v_templates,
                             'devices_revoked', cardinality(v_devices), 'cards_expired', v_cards));

  -- 0021 (fn_integ #10, Appendix A §A5): email (and inbox) to every owner and manager, and the
  -- biz:{id} broadcast so open Business app sessions leave the business. Queued in this
  -- transaction, so a replay (deleted_at already set) never sends a second one.
  perform private.enqueue_many('business.closed',
    (select coalesce(array_agg(distinct tm.user_id), '{}'::uuid[]) from public.team_members tm
      where tm.business_id = p_business and tm.user_id is not null
        and tm.removed_at is null and tm.accepted_at is not null),
    p_business, jsonb_build_object('business_name', b.display_name, 'cards_expired', v_cards),
    'business_closed:' || p_business);
  perform private.broadcast('biz:' || p_business, 'business_closed', jsonb_build_object('business_id', p_business));

  return jsonb_build_object('replayed', false, 'business_id', p_business,
                            'offers_ended', v_offers, 'cards_expired', v_cards,
                            'device_auth_user_ids', to_jsonb(v_devices),
                            'stripe_subscription_ids', to_jsonb(v_subs),
                            'stripe_schedule_ids', to_jsonb(v_scheds));
end $$;

-- ============================================================
-- 16. Account deletion (D05, AA:29/51; decision E; security corrections 3.3, 3.5, 3.6)
-- ============================================================

-- Latest definition: 0016. Re-reads state before acting (AA:29): a student must be
-- pending_deletion past the grace period, a business user must meet C20b; otherwise
-- deletion_not_due (not_found when the user has neither). Returns every analytics_id the
-- person has and queues them in private.analytics_deletions for PostHog (decision E).
create or replace function public.svc_prepare_account_deletion(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_paths   text[];
  v_objects jsonb;
  v_hash    text;
  v_kind    text;
  v_ids     uuid[];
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
    where v.user_id = p_user and v.id_image_path is not null) x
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

-- Latest definition: 0017. Also stores the status before deletion (security correction 3.3).
create or replace function public.svc_request_account_deletion(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.assert_not_last_owner(p_user);
  perform set_config('stuco.actor_type', 'student', true);
  update public.profiles set status_before_deletion = status, status = 'pending_deletion', deletion_requested_at = now()
   where id = p_user and status in ('active', 'suspended');
  if not found then perform private.fail('not_found'); end if;
  perform private.enqueue('account.deletion', p_user, null,
    jsonb_build_object('stage', 'requested',
      'cancel_until', now() + make_interval(days => private.setting_num('account.deletion_grace_days', 7)::int)),
    'deletion_requested:' || p_user || ':' || current_date);
  return jsonb_build_object('status', 'pending_deletion');
end $$;

-- Latest definition: 0017. AA §A4: not_found when nothing is pending, deletion_window_passed
-- after the grace; restores the stored status (a suspension is never lifted this way);
-- sends account.deletion stage 'cancelled' and writes an audit entry.
create or replace function public.svc_cancel_account_deletion(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare p public.profiles; v_status public.account_status;
begin
  select * into p from public.profiles where id = p_user for update;
  if not found or p.status <> 'pending_deletion' then perform private.fail('not_found'); end if;
  if p.deletion_requested_at <= now() - make_interval(days => private.setting_num('account.deletion_grace_days', 7)::int) then
    perform private.fail('deletion_window_passed');
  end if;
  v_status := coalesce(p.status_before_deletion, 'active');
  perform set_config('stuco.actor_type', 'student', true);
  update public.profiles set status = v_status, deletion_requested_at = null, status_before_deletion = null
   where id = p_user;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id)
  values (p_user, 'student', 'account.deletion_cancelled', 'public.profiles', p_user::text);
  perform private.enqueue('account.deletion', p_user, null, jsonb_build_object('stage', 'cancelled'),
    'deletion_cancelled:' || p_user || ':' || extract(epoch from now())::bigint);
  return jsonb_build_object('status', v_status);
end $$;

-- cron-dispatch: PostHog deletions still to confirm (retries after a failed call).
create or replace function public.svc_pending_analytics_deletions(p_limit int default 200)
returns table (analytics_id uuid, subject_kind text, requested_at timestamptz, attempts smallint)
language sql stable security definer set search_path = '' as $$
  select d.analytics_id, d.subject_kind, d.requested_at, d.attempts
  from private.analytics_deletions d
  where d.posthog_deleted_at is null
  order by d.requested_at
  limit least(greatest(coalesce(p_limit, 200), 1), 500)
$$;

-- Confirms (or records a failed) PostHog deletion. Errors are stored as scrubbed codes only.
-- Confirmed rows are kept 30 days as evidence, then removed here.
create or replace function public.svc_confirm_analytics_deletion(p_analytics_id uuid, p_ok boolean, p_error_code text default null)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if p_ok then
    update private.analytics_deletions set posthog_deleted_at = coalesce(posthog_deleted_at, now()), last_error_code = null
     where analytics_id = p_analytics_id;
  else
    update private.analytics_deletions
       set attempts = least(attempts + 1, 32000), last_error_code = coalesce(private.scrub_code(p_error_code), 'provider_error')
     where analytics_id = p_analytics_id and posthog_deleted_at is null;
  end if;
  get diagnostics n = row_count;
  delete from private.analytics_deletions where posthog_deleted_at < now() - interval '30 days';
  return n = 1;
end $$;

-- ============================================================
-- 17. University verification start (Part 1 §4.5; security correction 4.1; OQ-GAP-31)
-- Latest definition: 0017. The code is queued for notify inside SQL (verify.code) and is no
-- longer returned, so it can never reach the app or the idempotency store. Only the peppered
-- hash is kept in private.verification_codes; notify blanks the queue payload after sending
-- (svc_finish_message, §18). 0021 review: now matches Part 1 §4.5 and VerifyUniStartRes
-- (closes OQ-GAP-31): the best (longest) domain match decides, and a staff domain
-- (is_student = false) is staff_domain; a pending code under 60 s old is verification_pending
-- (so every call no longer sends another email); the result carries `result`, university
-- {id, name}, the server's expires_at and needs_personal_email (login email = university email).
-- ============================================================
create or replace function public.svc_start_uni_verification(p_user uuid, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email   text := lower(trim(p_email));
  v_domain  text := split_part(lower(trim(p_email)), '@', 2);
  v_uni     uuid;
  v_student boolean;
  v_name    text;
  v_login   text;
  v_id      uuid;
  v_expires timestamptz := now() + interval '10 minutes';
  v_b       bytea := extensions.gen_random_bytes(4);
  v_code    text;
begin
  if v_domain = '' or position('@' in v_email) = 0 then perform private.fail('invalid_email'); end if;
  select p.login_email::text into v_login from public.profiles p where p.id = p_user and p.status = 'active';
  if not found then perform private.fail('account_inactive'); end if;

  select ud.university_id, ud.is_student into v_uni, v_student
  from public.university_domains ud
  where v_domain = ud.domain::text or v_domain like '%.' || ud.domain::text
  order by length(ud.domain::text) desc, ud.is_student
  limit 1;
  if v_uni is null then return jsonb_build_object('result', 'unknown_domain', 'domain', v_domain); end if;
  if not v_student then perform private.fail('staff_domain'); end if;

  if exists (select 1 from public.verifications v
             where v.uni_email = v_email and v.status = 'verified' and v.user_id <> p_user) then
    perform private.fail('email_in_use');
  end if;

  -- One pending code per student; serialised so two parallel starts cannot both send.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':uni_verify', 42));
  if exists (select 1 from public.verifications v
             where v.user_id = p_user and v.method = 'uni_email' and v.status = 'pending'
               and v.created_at > now() - interval '60 seconds') then
    perform private.fail('verification_pending');
  end if;

  update public.verifications set status = 'expired'
   where user_id = p_user and status = 'pending' and method = 'uni_email';

  insert into public.verifications (user_id, method, uni_email, university_id, status)
  values (p_user, 'uni_email', v_email, v_uni, 'pending')
  returning id into v_id;

  v_code := lpad((((get_byte(v_b, 0)::bigint << 24) | (get_byte(v_b, 1)::bigint << 16)
                  | (get_byte(v_b, 2)::bigint << 8) | get_byte(v_b, 3)::bigint) % 1000000)::text, 6, '0');

  insert into private.verification_codes (verification_id, code_hash, expires_at)
  values (v_id, private.sha256_hex(v_code || private.vault_secret('verification_pepper')), v_expires);

  -- 0021: queued here; payload.email is the university address the code is sent to.
  perform private.enqueue('verify.code', p_user, null,
    jsonb_build_object('email', v_email, 'code', v_code, 'verification_id', v_id, 'expires_minutes', 10),
    'verify.code:' || v_id);

  select u.name into v_name from public.universities u where u.id = v_uni;
  return jsonb_build_object('result', 'code_sent', 'verification_id', v_id,
                            'university', jsonb_build_object('id', v_uni, 'name', v_name),
                            'expires_at', v_expires,
                            'needs_personal_email', coalesce(lower(v_login) = v_email, false));
end $$;

-- ============================================================
-- 18. Notify worker (Part 3 §13; security corrections 4.1, 4.3, 8.3)
-- ============================================================

-- Latest definition: 0017 §8. Also stamps claimed_at so stale claims can be reclaimed.
create or replace function public.svc_claim_messages(p_limit int default 200)
returns setof private.message_queue language sql volatile security definer set search_path = '' as $$
  update private.message_queue q
     set status = 'processing', attempts = q.attempts + 1, claimed_at = now()
   where q.id in (select id from private.message_queue
                  where status = 'queued' and not_before <= now()
                  order by id limit least(greatest(p_limit, 1), 500)
                  for update skip locked)
  returning q.*
$$;

-- Signature changed (p_blank_payload), so drop + create. Errors are stored as scrubbed codes
-- only. The payload is blanked when asked, and always for verify.code and team.invite (0021,
-- fn_integ #1: it carries the invite token) once the message is final (sent, suppressed or out
-- of retries), so neither the code nor the token sits in the queue.
drop function if exists public.svc_finish_message(bigint, text, text, timestamptz);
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
                             where q.id = p_id and q.type_key in ('verify.code', 'team.invite'))) then
    update private.message_queue set payload = '{}'::jsonb where id = p_id;
  end if;
end $$;

-- Rows left in 'processing' by a crashed worker go back to the queue (or fail after 5 tries).
create or replace function public.svc_reclaim_stale_messages(p_older_than_minutes int default 15)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  update private.message_queue
     set status = case when attempts >= 5 then 'failed' else 'queued' end,
         not_before = now(),
         processed_at = case when attempts >= 5 then now() end,
         last_error = case when attempts >= 5 then 'stale_claim' else last_error end,
         payload = case when attempts >= 5 and type_key in ('verify.code', 'team.invite') then '{}'::jsonb else payload end
   where status = 'processing'
     and coalesce(claimed_at, created_at) < now() - make_interval(mins => greatest(coalesce(p_older_than_minutes, 15), 5));
  get diagnostics n = row_count;
  return n;
end $$;

-- private.email_suppressions (0009) had no reader or writer (security review B7).
create or replace function public.svc_email_suppressed(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.email_suppressions s
                 where s.email = lower(btrim(coalesce(p_email, '')))::extensions.citext)
$$;

create or replace function public.svc_add_email_suppression(p_email text, p_reason text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare n int; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if v_email !~ '^[^@\s]+@[^@\s]+$' or p_reason not in ('bounce', 'complaint', 'manual') then
    perform private.fail('validation_failed');
  end if;
  insert into private.email_suppressions (email, reason) values (v_email, p_reason) on conflict (email) do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

-- ============================================================
-- 19. Partner apply (Part 3 §12.1; OQ-GAP-32)
-- Latest definition: 0017 §6. When no code is requested the server generates one from the
-- name (up to 8 letters/digits + 4 random digits, within partners.code's 4–12 rule) and retries
-- on a collision; a requested code that is taken is still code_taken. Returns the code.
-- ============================================================
create or replace function public.svc_partner_apply(
  p_user uuid, p_name text, p_type public.partner_type, p_university uuid, p_city uuid,
  p_code text, p_email text, p_social jsonb default '{}'::jsonb, p_reach text default null,
  p_terms_version text default null, p_age_18_confirmed boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_code  text := nullif(upper(trim(coalesce(p_code, ''))), '');
  v_gen   boolean := v_code is null;
  v_base  text := left(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9]', '', 'g'), 8);
  v_try   int := 0;
  v_b     bytea;
  v_fields jsonb := '{}'::jsonb;
begin
  if not coalesce(p_age_18_confirmed, false) then
    perform private.fail('age_confirmation_required',
      jsonb_build_object('min_age', private.setting_num('partner.min_age', 18)::int));
  end if;
  -- 0021 (fn_integ #19): the city (required) and university (optional) must exist; an unknown id
  -- is validation_failed on that field (Part 3 §12.1), never a foreign-key 500.
  if p_city is null or not exists (select 1 from public.cities c where c.id = p_city) then
    v_fields := v_fields || jsonb_build_object('city_id', 'Choose a city from the list.');
  end if;
  if p_university is not null and not exists (select 1 from public.universities u where u.id = p_university) then
    v_fields := v_fields || jsonb_build_object('university_id', 'Choose a university from the list.');
  end if;
  if v_fields <> '{}'::jsonb then perform private.fail('validation_failed', jsonb_build_object('fields', v_fields)); end if;
  if char_length(v_base) < 2 then v_base := 'STUCO'; end if;
  loop
    if v_gen then
      v_b := extensions.gen_random_bytes(2);
      v_code := v_base || lpad(((get_byte(v_b, 0) * 256 + get_byte(v_b, 1)) % 10000)::text, 4, '0');
    end if;
    begin
      insert into public.partners (name, type, university_id, city_id, code, status, contact_email,
                                   social_links, expected_reach, terms_version, age_18_confirmed)
      values (trim(p_name), p_type, p_university, p_city, v_code, 'applied', lower(p_email),
              coalesce(p_social, '{}'::jsonb), p_reach, p_terms_version, true)
      returning id into v_id;
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if not v_gen or v_try >= 5 then perform private.fail('code_taken'); end if;
    end;
  end loop;
  if p_user is not null then
    insert into public.partner_users (partner_id, user_id, role) values (v_id, p_user, 'lead');
    if p_terms_version is not null then
      insert into public.consent_records (user_id, document, version, source)
      values (p_user, 'partner_terms', p_terms_version, 'web');
    end if;
  end if;
  perform private.broadcast('admin:queue', 'partner_applied', jsonb_build_object('partner_id', v_id));
  return jsonb_build_object('partner_id', v_id, 'code', v_code);
end $$;

-- ============================================================
-- 20. Cron (Appendix A §A1; README §10; OQ-GAP-05)
-- partner_statements is P1b and acting_owner_reminders is LATER (D62): neither is added.
-- ============================================================

-- Nightly Stripe reconciliation (Part 3 §10.3): differences go to the admin queue, never fixed.
create or replace function private.job_billing_reconcile()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.subscriptions where status in ('active', 'past_due')) then
    perform private.call_edge('cron-dispatch', '{"job":"billing_reconcile"}'::jsonb);
    return '{"dispatched":true}'::jsonb;
  end if;
  return '{"dispatched":false}'::jsonb;
end $$;

-- Latest definition: 0016 (C20b). AA §A1 caps user_ids at 200; eligibility now lives in
-- private.business_user_deletable, which svc_prepare_account_deletion re-checks.
create or replace function private.job_business_user_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  select coalesce(array_agg(x.user_id), '{}') into v_ids from (
    select bu.user_id from public.business_users bu
    where private.business_user_deletable(bu.user_id)
    order by bu.created_at
    limit 200) x;

  if cardinality(v_ids) > 0 then
    insert into private.deletion_ledger (subject_hash, kind)
    select private.subject_hash(x), 'business_user' from unnest(v_ids) x on conflict do nothing;
    perform private.call_edge('cron-dispatch', jsonb_build_object('job', 'business_user_delete', 'user_ids', to_jsonb(v_ids)));
  end if;
  return jsonb_build_object('queued', cardinality(v_ids));
end $$;

-- Latest definition: 0015. Decision E retry path (0021 review): cron-dispatch is also called,
-- with an empty user_ids list (AA §A1 allows 0–200), while any PostHog deletion in
-- private.analytics_deletions is still unconfirmed, so a failed PostHog call is retried on the
-- next daily run even when no account falls due. account_delete_finalise always works through
-- svc_pending_analytics_deletions after the users it was given.
create or replace function private.job_account_deletion_finalise()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d_grace int := private.setting_num('account.deletion_grace_days', 7)::int;
  v_ids uuid[]; v_skip int; v_pending int;
begin
  select coalesce(array_agg(id), '{}') into v_ids from (
    select p.id from public.profiles p
    where p.status = 'pending_deletion'
      and p.deletion_requested_at <= now() - make_interval(days => d_grace)
      and not private.is_last_owner(p.id)
    order by p.deletion_requested_at
    limit 200) x;

  select count(*)::int into v_skip from public.profiles p
   where p.status = 'pending_deletion'
     and p.deletion_requested_at <= now() - make_interval(days => d_grace)
     and private.is_last_owner(p.id);

  select count(*)::int into v_pending from private.analytics_deletions d where d.posthog_deleted_at is null;

  if cardinality(v_ids) > 0 or v_pending > 0 then
    perform private.call_edge('cron-dispatch', jsonb_build_object('job', 'account_delete_finalise', 'user_ids', to_jsonb(v_ids)));
  end if;
  return jsonb_build_object('queued', cardinality(v_ids), 'skipped_last_owner', v_skip,
                            'analytics_pending', v_pending);
end $$;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'stuco_billing_reconcile') then
    perform cron.unschedule('stuco_billing_reconcile');
  end if;
  perform cron.schedule('stuco_billing_reconcile', '40 2 * * *', $c$select private.run_job('billing_reconcile')$c$);
end $$;

-- ============================================================
-- 20A. Stage F integration amendments (fn_integ "Database changes still needed")
-- Functions from 0011, 0014 and 0017 re-created here, plus the new service RPCs the Edge
-- Functions were waiting for. Each re-created function says which definition it replaces and
-- what changed; everything else is identical. Granted in §21.
-- ============================================================

-- fn_integ #5: the city of a new branch, from its location (nearest city centre within
-- business.city_match_radius_km). Never taken from the client (CLAUDE.md rule 1).
create or replace function private.city_for_point(p_lat float8, p_lng float8)
returns table (id uuid, timezone text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.timezone from public.cities c
  where p_lat between -90 and 90 and p_lng between -180 and 180 and c.centre is not null
    and extensions.st_dwithin(c.centre,
          extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
          private.setting_num('business.city_match_radius_km', 25) * 1000)
  order by extensions.st_distance(c.centre,
          extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography)
  limit 1
$$;

-- Server-side city and time zone for a branch JSON: any client city_id / timezone is replaced.
create or replace function private.branch_with_server_city(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid; v_tz text;
begin
  if (p ->> 'lat') is not null and (p ->> 'lng') is not null then
    select x.id, x.timezone into v_id, v_tz from private.city_for_point((p ->> 'lat')::float8, (p ->> 'lng')::float8) x;
  end if;
  return coalesce(p, '{}'::jsonb) - 'city_id' - 'timezone'
         || jsonb_build_object('city_id', v_id, 'timezone', coalesce(v_tz, 'Europe/London'));
end $$;

-- Latest definition: 0017 §3. Signature changed (fn_integ #5: p_website, p_business_phone and
-- p_role_title; the existing p_phone is the contact's phone), so drop + create. The city and
-- time zone come from the branch location on the server (private.branch_with_server_city);
-- business website and phone are stored in the same transaction; role_title is stored on the
-- owner's team_members row.
drop function if exists public.svc_business_signup(uuid, text, text, text, text, text, public.business_type, uuid, boolean, jsonb);
create or replace function public.svc_business_signup(
  p_user           uuid,
  p_full_name      text,
  p_email          text,
  p_phone          text,             -- the contact's phone (business_users.phone)
  p_display_name   text,
  p_slug           text,
  p_type           public.business_type,
  p_category       uuid,
  p_is_owner       boolean,          -- false → "I manage this location" (acting owner)
  p_branch         jsonb,
  p_website        text default null,
  p_business_phone text default null,
  p_role_title     text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_biz     uuid;
  v_branch  uuid;
  v_site    text := nullif(btrim(coalesce(p_website, '')), '');
  v_bphone  text := nullif(btrim(coalesce(p_business_phone, '')), '');
  v_role    text := nullif(btrim(coalesce(p_role_title, '')), '');
  v_fields  jsonb := '{}'::jsonb;
  v_p       jsonb := private.branch_with_server_city(p_branch);
begin
  if v_site is not null and (char_length(v_site) > 300 or v_site !~* '^https?://[^\s/$.?#][^\s]*$') then
    v_fields := v_fields || jsonb_build_object('business.website', 'Enter a full web address.');
  end if;
  if v_bphone is not null and v_bphone !~ '^\+?[0-9 ()-]{6,20}$' then
    v_fields := v_fields || jsonb_build_object('business.phone', 'Enter a valid phone number.');
  end if;
  if v_role is not null and char_length(v_role) > 60 then
    v_fields := v_fields || jsonb_build_object('contact.role_title', 'Use 60 characters or fewer.');
  end if;
  if v_fields <> '{}'::jsonb then perform private.fail('validation_failed', jsonb_build_object('fields', v_fields)); end if;

  perform private.ensure_business_user(p_user, p_full_name, p_email, p_phone);

  begin
    insert into public.businesses (display_name, slug, type, category_id, home_city_id, status,
                                   owner_confirmed, default_check_method, created_by, website, phone)
    values (trim(p_display_name), lower(p_slug), p_type, p_category,
            nullif(v_p ->> 'city_id', '')::uuid, 'pending', p_is_owner,
            coalesce((private.setting('redeem.default_check_method') #>> '{}')::public.check_method, 'swipe'),
            p_user, v_site, v_bphone)
    returning id into v_biz;
  exception when unique_violation then
    perform private.fail('slug_taken');
  end;

  v_branch := private.insert_branch(v_biz, v_p);         -- also checks duplicate Google place

  insert into public.team_members (business_id, user_id, role, acting_owner, all_branches, accepted_at, role_title)
  values (v_biz, p_user, 'owner', not p_is_owner, true, now(), v_role);   -- accepted_at is required for access

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_user, 'business_user', 'business.signup', 'public.businesses', v_biz::text,
          jsonb_build_object('acting_owner', not p_is_owner, 'branch_id', v_branch));
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'business', 'id', v_biz));

  return jsonb_build_object('business_id', v_biz, 'branch_id', v_branch, 'owner_confirmed', p_is_owner,
                            'city_id', nullif(v_p ->> 'city_id', '')::uuid);
end $$;

-- Latest definition: 0017 §3. fn_integ #14: the business row is locked first and a missing or
-- closed business is not_found (before the owner check, which a closed business's former owner
-- would still pass); the branch city comes from its location (fn_integ #5). Admin callers
-- (ADM-69) are Stage G.
-- Stage F review amendments (signature changed, so drop + create):
--   - p_client_ref (money-01): a SHA-256 hex of the caller and Idempotency-Key. A branch of this
--     business with the same client_ref is returned as it is (replayed: true, its own slug)
--     instead of inserting another, so a retry can never create, and bill, a second branch.
--   - google_place_id is dropped from p_branch (security-branch-create-client-place-id, as
--     business-signup): a client place id must never make the branch address_verified, nor
--     squat another business's place, nor answer duplicate_place with that business's id. Every
--     owner-added branch gets the BP-07 admin address check until places-proxy resolves ids.
drop function if exists public.svc_add_branch(uuid, uuid, jsonb);
create or replace function public.svc_add_branch(p_actor uuid, p_business uuid, p_branch jsonb,
                                                 p_client_ref text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.businesses; v_n int; v_id uuid; v_existing public.branches;
begin
  if p_client_ref is not null and p_client_ref !~ '^[0-9a-f]{64}$' then
    perform private.fail('validation_failed');
  end if;
  select * into b from public.businesses where id = p_business for update;
  if not found or b.deleted_at is not null then perform private.fail('not_found'); end if;
  if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
  if p_client_ref is not null then
    select * into v_existing from public.branches x
     where x.business_id = p_business and x.client_ref = p_client_ref;
    if found then
      return jsonb_build_object('branch_id', v_existing.id, 'slug', v_existing.slug,
                                'billing_update_required', b.plan in ('founding_partner', 'pro'),
                                'replayed', true);
    end if;
  end if;
  select count(*) into v_n from public.branches
  where business_id = p_business and deleted_at is null and status in ('pending', 'active');
  if b.plan = 'free' and not b.plan_exception and v_n >= private.setting_num('plan.free_locations', 1) then
    perform private.fail('plan_limit_locations');
  end if;
  v_id := private.insert_branch(p_business, private.branch_with_server_city(p_branch) - 'google_place_id');
  if p_client_ref is not null then
    update public.branches set client_ref = p_client_ref where id = v_id;
  end if;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, 'business_user', 'branch.add', 'public.branches', v_id::text, jsonb_build_object('business_id', p_business));
  return jsonb_build_object('branch_id', v_id, 'slug', (select x.slug from public.branches x where x.id = v_id),
                            'billing_update_required', b.plan in ('founding_partner', 'pro'),
                            'replayed', false);
end $$;

-- Latest definition: 0017 §3. fn_integ #1: the team.invite payload carries the raw token, so the
-- email can link to /business/claim/{token} or /business/join/{token} (Part 2 §9.5: the token is
-- sent only in the link). svc_finish_message and svc_reclaim_stale_messages blank the payload
-- once the message is final, so the token does not stay in the queue; only its hash is kept.
create or replace function public.svc_create_invite(
  p_actor uuid, p_kind text, p_business uuid, p_email text,
  p_branch_ids uuid[] default '{}', p_days int default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_token  text := private.random_token(24);
  v_days   int;
  v_id     uuid;
  v_exp    timestamptz;
  v_branch uuid[] := coalesce(p_branch_ids, '{}');
begin
  case p_kind
    when 'claim_business' then
      if not private.actor_is_admin(p_actor, '{super_admin,sales}') then perform private.fail('not_allowed'); end if;
      v_days := coalesce(p_days, 14);
    when 'manager' then
      if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
      v_days := coalesce(p_days, 7);
    when 'owner_handover' then
      if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
      v_days := coalesce(p_days, 7);
      -- The acting owner's future manager scope: defaults to all current branches.
      if cardinality(v_branch) = 0 then
        select coalesce(array_agg(id), '{}') into v_branch from public.branches
        where business_id = p_business and deleted_at is null;
      end if;
    else
      perform private.fail('invalid_kind');
  end case;

  if exists (select 1 from unnest(v_branch) x
             where not exists (select 1 from public.branches b where b.id = x and b.business_id = p_business)) then
    perform private.fail('mismatched_business');
  end if;

  -- One open invite per kind and email.
  update private.invites set revoked_at = now()
   where business_id = p_business and kind = p_kind and lower(email::text) = lower(p_email)
     and accepted_at is null and revoked_at is null;

  v_exp := now() + make_interval(days => v_days);
  insert into private.invites (kind, token_hash, business_id, branch_ids, email, created_by, expires_at)
  values (p_kind, private.sha256_hex(v_token), p_business, v_branch, lower(p_email), p_actor, v_exp)
  returning id into v_id;

  perform private.enqueue('team.invite', null, p_business,
    jsonb_build_object('email', lower(p_email), 'kind', p_kind, 'invite_id', v_id, 'expires_at', v_exp,
                       'token', v_token), null);

  return jsonb_build_object('invite_id', v_id, 'token', v_token, 'expires_at', v_exp);
end $$;

-- Latest definition: 0017 §3. fn_integ #4: a replay also returns kind (and replayed = true),
-- the same shape as the first accept.
create or replace function public.svc_accept_invite(p_user uuid, p_token text, p_full_name text, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  i       private.invites;
  v_tm    uuid;
  v_acting record;
begin
  select * into i from private.invites where token_hash = private.sha256_hex(p_token) for update;
  if not found or i.revoked_at is not null then perform private.fail('invite_invalid'); end if;
  if i.accepted_at is not null then
    if i.accepted_by = p_user then
      return jsonb_build_object('replayed', true, 'business_id', i.business_id, 'kind', i.kind);
    end if;
    perform private.fail('invite_used');
  end if;
  if i.expires_at < now() then perform private.fail('invite_expired'); end if;
  if i.email is not null and lower(i.email::text) <> lower(p_email) then perform private.fail('invite_email_mismatch'); end if;
  if i.kind = 'join_brand' then perform private.fail('invalid_kind'); end if;

  perform private.ensure_business_user(p_user, p_full_name, p_email);

  if i.kind = 'claim_business' then
    if exists (select 1 from public.team_members where business_id = i.business_id and role = 'owner'
               and removed_at is null and accepted_at is not null) then
      perform private.fail('already_claimed');
    end if;
    insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, invited_email, invited_by)
    values (i.business_id, p_user, 'owner', true, now(), i.email, i.created_by);
    update public.businesses set owner_confirmed = true where id = i.business_id;

  elsif i.kind = 'manager' then
    if exists (select 1 from public.team_members where business_id = i.business_id and user_id = p_user and removed_at is null) then
      perform private.fail('already_member');
    end if;
    insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, invited_email, invited_by)
    values (i.business_id, p_user, 'manager', cardinality(i.branch_ids) = 0, now(), i.email, i.created_by)
    returning id into v_tm;
    insert into public.team_member_branches (team_member_id, branch_id)
    select v_tm, x from unnest(i.branch_ids) x;

  else  -- owner_handover
    -- New owner (upgrade an existing membership if there is one).
    update public.team_members set role = 'owner', all_branches = true, acting_owner = false
     where business_id = i.business_id and user_id = p_user and removed_at is null;
    if not found then
      insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, invited_email, invited_by)
      values (i.business_id, p_user, 'owner', true, now(), i.email, i.created_by);
    end if;
    -- An acting owner who sent the invite becomes manager of their branches (F37 B).
    -- A genuine owner transferring to someone else stays co-owner until removed (ADM-68 checks this).
    select * into v_acting from public.team_members
    where business_id = i.business_id and user_id = i.created_by and acting_owner and removed_at is null;
    if found and i.created_by <> p_user then
      update public.team_members
         set role = 'manager', acting_owner = false, all_branches = false
       where id = v_acting.id;
      insert into public.team_member_branches (team_member_id, branch_id)
      select v_acting.id, x from unnest(i.branch_ids) x on conflict do nothing;
    end if;
    update public.businesses set owner_confirmed = true where id = i.business_id;
  end if;

  update private.invites set accepted_at = now(), accepted_by = p_user where id = i.id;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_user, 'business_user', 'invite.accept', 'public.businesses', i.business_id::text,
          jsonb_build_object('kind', i.kind));
  return jsonb_build_object('replayed', false, 'business_id', i.business_id, 'kind', i.kind);
end $$;

-- Latest definition: 0017 §4. fn_integ #7: the Free plan's staff device limit
-- (plan.free_staff_devices) is refused here with plan_limit_devices, before a link is shown,
-- not only when the link is claimed (svc_claim_device_link keeps its check for races). A
-- missing or closed branch or business is not_found.
create or replace function public.svc_create_device_link(p_actor uuid, p_branch uuid, p_name text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_nonce text := private.random_token(32); v_exp timestamptz; b public.businesses; v_biz uuid; v_n int;
begin
  if not private.actor_can_manage_branch(p_actor, p_branch, 'devices') then perform private.fail('not_allowed'); end if;
  select br.business_id into v_biz from public.branches br where br.id = p_branch and br.deleted_at is null;
  if v_biz is null then perform private.fail('not_found'); end if;
  select * into b from public.businesses where id = v_biz and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  select count(*) into v_n from public.staff_devices where business_id = v_biz and revoked_at is null;
  if b.plan = 'free' and not b.plan_exception and v_n >= private.setting_num('plan.free_staff_devices', 1) then
    perform private.fail('plan_limit_devices');
  end if;
  v_exp := now() + make_interval(secs => private.setting_num('qr.device_link_seconds', 60)::int);
  insert into private.device_link_tokens (nonce, business_id, branch_id, device_name, created_by, expires_at)
  values (v_nonce, v_biz, p_branch, coalesce(nullif(trim(p_name), ''), 'Staff device'), p_actor, v_exp);
  return jsonb_build_object('nonce', v_nonce, 'expires_at', v_exp);
end $$;

-- Latest definition: 0014 (create_report). fn_integ #19: an unknown p_business is not_found
-- (the case insert used to fail on its foreign key). A closed business can still be reported.
create or replace function public.create_report(
  p_reporter   uuid,
  p_reason     public.case_reason,
  p_offer      uuid default null,
  p_branch     uuid default null,
  p_redemption uuid default null,
  p_business   uuid default null,
  p_comment    text default null,
  p_photo_path text default null,
  p_context    jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_biz      uuid;
  v_case     uuid;
  v_attached boolean := false;
  v_prio     public.case_priority := (case when p_reason = 'store_refused' then 'high' else 'normal' end)::public.case_priority;
begin
  if not exists (select 1 from public.profiles p where p.id = p_reporter and p.status = 'active') then
    perform private.fail('account_inactive');
  end if;
  if p_redemption is not null and not exists (
       select 1 from public.redemptions r where r.id = p_redemption and r.user_id = p_reporter) then
    perform private.fail('not_found');
  end if;

  v_biz := coalesce(p_business,
                    (select o.business_id from public.offers o where o.id = p_offer),
                    (select b.business_id from public.branches b where b.id = p_branch),
                    (select r.business_id from public.redemptions r where r.id = p_redemption));
  if v_biz is null then perform private.fail('business_required'); end if;
  -- 0021 (fn_integ #19): a business_id that names no business is not_found, never a FK 500.
  if not exists (select 1 from public.businesses x where x.id = v_biz) then perform private.fail('not_found'); end if;
  if (p_offer is not null and not exists (select 1 from public.offers o where o.id = p_offer and o.business_id = v_biz))
     or (p_branch is not null and not exists (select 1 from public.branches b where b.id = p_branch and b.business_id = v_biz)) then
    perform private.fail('mismatched_business');
  end if;

  -- Never store coordinates in report context (privacy, D50).
  p_context := coalesce(p_context, '{}'::jsonb) - array['lat', 'lng', 'latitude', 'longitude', 'location', 'coords'];

  -- Same offer + branch reported in the last 24 h → add to that case.
  select c.id into v_case from public.cases c
  where c.business_id = v_biz and c.status not in ('resolved', 'closed')
    and c.offer_id is not distinct from p_offer and c.branch_id is not distinct from p_branch
    and c.created_at > now() - interval '24 hours'
  order by c.created_at desc limit 1
  for update;

  if found then
    v_attached := true;
    update public.cases
       set report_count = report_count + 1,
           priority = case when v_prio = 'high' then 'high'::public.case_priority else priority end
     where id = v_case;
  else
    insert into public.cases (business_id, branch_id, offer_id, reason, priority,
                              business_notified_at, business_deadline_at)
    values (v_biz, p_branch, p_offer, p_reason, v_prio, now(),
            now() + make_interval(hours => private.setting_num('cases.business_reply_hours', 48)::int))
    returning id into v_case;
  end if;

  insert into public.reports (case_id, reporter_id, business_id, branch_id, offer_id, redemption_id,
                              reason, comment, photo_path, context)
  values (v_case, p_reporter, v_biz, p_branch, p_offer, p_redemption, p_reason,
          left(p_comment, 500), p_photo_path, p_context);

  if not v_attached then
    perform private.enqueue_many('case.business_new', private.case_recipients(v_case), v_biz,
      jsonb_build_object('case_id', v_case, 'reason', p_reason, 'priority', v_prio), 'case_new:' || v_case);
    perform private.broadcast('biz:' || v_biz, 'case_new', jsonb_build_object('case_id', v_case, 'branch_id', p_branch));
  end if;
  perform private.broadcast('admin:queue', 'case_changed',
    jsonb_build_object('case_id', v_case, 'priority', v_prio, 'attached', v_attached));

  return jsonb_build_object('case_id', v_case, 'attached', v_attached, 'priority', v_prio);
end $$;

-- Latest definition: 0011. fn_integ #16, Appendix A §A4 ("logging in is also a cancellation,
-- handled inside the auth hook"): when a pending_deletion student signs in (any method except a
-- token refresh, which is not a login), the pending deletion is cancelled through
-- svc_cancel_account_deletion (stored status restored, cancelled email, audit). Inside the grace
-- period only; after it, or on any error, the token is still issued unchanged (a hook error
-- would block every login). Volatile now (it can write). Claims logic unchanged.
create or replace function private.custom_access_token_hook(event jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid      uuid  := (event ->> 'user_id')::uuid;
  v_claims   jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_method   text  := nullif(event ->> 'authentication_method', '');
  v_roles    text[] := '{}'::text[];
  v_staff    jsonb;
  v_admin    text;
  v_partners jsonb;
begin
  if v_method is not null and v_method <> 'token_refresh' and exists (
       select 1 from public.profiles p
       where p.id = v_uid and p.status = 'pending_deletion' and p.deletion_requested_at is not null
         and p.deletion_requested_at > now() - make_interval(days => private.setting_num('account.deletion_grace_days', 7)::int)) then
    begin
      perform public.svc_cancel_account_deletion(v_uid);
    exception when others then
      raise warning 'auth hook: pending deletion not cancelled (%)', sqlstate;
    end;
  end if;

  if exists (select 1 from public.profiles p where p.id = v_uid and p.status <> 'banned') then
    v_roles := array_append(v_roles, 'student');
  end if;
  if exists (select 1 from public.team_members tm
             where tm.user_id = v_uid and tm.removed_at is null and tm.accepted_at is not null) then
    v_roles := array_append(v_roles, 'business_user');
  end if;
  select jsonb_build_object('device_id', sd.id, 'business_id', sd.business_id, 'branch_id', sd.branch_id)
    into v_staff
  from public.staff_devices sd where sd.auth_user_id = v_uid and sd.revoked_at is null;
  if v_staff is not null then v_roles := array_append(v_roles, 'staff_device'); end if;

  select a.role::text into v_admin from public.admin_users a where a.user_id = v_uid and a.active;
  select coalesce(jsonb_agg(pu.partner_id), '[]'::jsonb) into v_partners
  from public.partner_users pu where pu.user_id = v_uid;

  v_claims := jsonb_set(v_claims, '{stuco}', jsonb_build_object(
    'roles', to_jsonb(v_roles), 'admin_role', v_admin, 'staff', v_staff, 'partner_ids', v_partners));
  return jsonb_set(event, '{claims}', v_claims);
end $$;
revoke execute on function private.custom_access_token_hook(jsonb) from public, anon, authenticated;
grant  execute on function private.custom_access_token_hook(jsonb) to supabase_auth_admin;

-- fn_integ #17: "sign out all devices" (account-delete, security correction 3.4) without needing
-- one live session: deletes every Auth session and refresh token of the user, so no refresh
-- succeeds afterwards (access tokens expire on their own, at most the JWT lifetime).
create or replace function public.svc_sign_out_all(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_sessions int; v_tokens int;
begin
  if p_user is null then perform private.fail('validation_failed'); end if;
  delete from auth.refresh_tokens where user_id = p_user::text;
  get diagnostics v_tokens = row_count;
  delete from auth.sessions where user_id = p_user;
  get diagnostics v_sessions = row_count;
  return jsonb_build_object('sessions_revoked', v_sessions, 'refresh_tokens_revoked', v_tokens);
end $$;

-- fn_integ #11, Part 3 §10.2 charge.dispute.created: "flag for finance, audit log, admin queue
-- broadcast". One audit row per charge (a redelivered event returns flagged = false). Only the
-- Stripe ids, the amount and a scrubbed reason code are stored.
create or replace function public.svc_flag_dispute(p_charge text, p_business uuid, p_amount_minor int, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_reason text := coalesce(private.scrub_code(p_reason), 'unknown');
begin
  if coalesce(p_charge, '') !~ '^(ch|py)_[A-Za-z0-9]{1,250}$' or p_amount_minor is null or p_amount_minor < 0 then
    perform private.fail('validation_failed');
  end if;
  if p_business is not null and not exists (select 1 from public.businesses b where b.id = p_business) then
    perform private.fail('not_found');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('dispute:' || p_charge, 42));
  if exists (select 1 from public.audit_log a where a.action = 'billing.dispute' and a.entity = 'stripe.charge'
             and a.entity_id = p_charge) then
    return jsonb_build_object('flagged', false, 'replayed', true);
  end if;
  insert into public.audit_log (actor_type, action, entity, entity_id, after)
  values ('system', 'billing.dispute', 'stripe.charge', p_charge,
          jsonb_build_object('business_id', p_business, 'amount_minor', p_amount_minor, 'reason', v_reason));
  perform private.broadcast('admin:queue', 'billing_dispute',
    jsonb_build_object('charge', p_charge, 'business_id', p_business, 'amount_minor', p_amount_minor));
  return jsonb_build_object('flagged', true, 'replayed', false);
end $$;

-- fn_integ #11, Part 3 §10.2 customer.tax_id.created / .updated: "store the VAT number on the
-- business". Matched by the Stripe customer; a customer that is not a STUCO business is
-- matched = false (200, not retried). Normalised to upper case without spaces.
create or replace function public.svc_set_business_vat(p_stripe_customer text, p_vat_number text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_vat text := nullif(upper(regexp_replace(coalesce(p_vat_number, ''), '[\s.-]', '', 'g')), '');
  b     public.businesses;
begin
  if coalesce(p_stripe_customer, '') !~ '^cus_[A-Za-z0-9]{1,250}$'
     or (v_vat is not null and v_vat !~ '^[A-Z]{2}[A-Z0-9]{2,13}$') then
    perform private.fail('validation_failed');
  end if;
  select * into b from public.businesses where stripe_customer_id = p_stripe_customer for update;
  if not found then return jsonb_build_object('matched', false, 'changed', false); end if;
  if b.vat_number is not distinct from v_vat then
    return jsonb_build_object('matched', true, 'changed', false, 'business_id', b.id);
  end if;
  perform set_config('stuco.actor_type', 'system', true);
  update public.businesses set vat_number = v_vat where id = b.id;
  insert into public.audit_log (actor_type, action, entity, entity_id, after)
  values ('system', 'billing.vat_number', 'public.businesses', b.id::text, jsonb_build_object('set', v_vat is not null));
  return jsonb_build_object('matched', true, 'changed', true, 'business_id', b.id);
end $$;

-- fn_integ #21, Appendix A §A1 ("partial failures … written to job_heartbeats"): cron-dispatch
-- records each job's counts. Stored as 'dispatch:<job>' so it never overwrites the pg_cron
-- heartbeat of the job that dispatched it. Only numeric and boolean details are kept (no ids,
-- no free text: CLAUDE.md privacy rule).
create or replace function public.svc_job_heartbeat(p_job text, p_status text, p_details jsonb default '{}'::jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_details jsonb;
begin
  if coalesce(p_job, '') !~ '^[a-z][a-z0-9_]{1,62}$' or p_status is null or p_status not in ('ok', 'partial', 'error') then
    perform private.fail('validation_failed');
  end if;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_details
  from jsonb_each(case when jsonb_typeof(p_details) = 'object' then p_details else '{}'::jsonb end) e
  where e.key ~ '^[a-z][a-z0-9_]{0,62}$' and jsonb_typeof(e.value) in ('number', 'boolean');
  perform private.heartbeat('dispatch:' || p_job, p_status, v_details);
end $$;

-- fn_integ #21, Appendix A §A1 retention_storage (D50; database.md retention table): report
-- photos of cases closed (or resolved) more than retention.closed_cases_months ago are moved to
-- private.storage_deletions and their photo_path cleared, so job_retention can then delete the
-- case. Rejected ID photos (P2, student_id verification) are not handled here: that method is
-- not in Bath Lite and verif_image_required (0003) would need relaxing first. Returns the number
-- queued; cron-dispatch then deletes the pending objects (svc_pending_storage_deletions).
create or replace function public.svc_queue_retention_storage(p_limit int default 500)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  m_case int := private.setting_num('retention.closed_cases_months', 24)::int;
  n int;
begin
  perform set_config('stuco.actor_type', 'system', true);
  with due as (
    select r.id, r.photo_path from public.reports r
    join public.cases c on c.id = r.case_id
    where r.photo_path is not null and c.status in ('resolved', 'closed')
      and coalesce(c.closed_at, c.resolved_at) < now() - make_interval(months => m_case)
    order by r.created_at
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
    for update of r skip locked
  ), queued as (
    insert into private.storage_deletions (bucket, path, reason)
    select 'case-attachments', d.photo_path, 'retention' from due d
    on conflict (bucket, path) do nothing
  )
  update public.reports r set photo_path = null from due d where r.id = d.id;
  get diagnostics n = row_count;
  return n;
end $$;

-- Storage objects still to delete (account deletion retries and retention): fewest attempts
-- first, then oldest, so objects that keep failing can never crowd newer ones out of a batch.
-- A path cron-dispatch refused as unsafe_path can never succeed and is parked for operator
-- review (it stays pending in the ledger) rather than listed (Stage F review correctness-5).
create or replace function public.svc_pending_storage_deletions(p_limit int default 200)
returns table (id bigint, bucket text, path text, reason text, attempts smallint)
language sql stable security definer set search_path = '' as $$
  select d.id, d.bucket, d.path, d.reason, d.attempts
  from private.storage_deletions d
  where d.deleted_at is null and d.last_error_code is distinct from 'unsafe_path'
  order by d.attempts, d.requested_at, d.id
  limit least(greatest(coalesce(p_limit, 200), 1), 500)
$$;

-- Confirms (or records a failed) Storage delete. A missing object counts as deleted (the caller
-- passes p_ok = true). Errors are stored as scrubbed codes only. Confirmed rows are kept 30 days.
create or replace function public.svc_confirm_storage_deletion(p_id bigint, p_ok boolean, p_error_code text default null)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  if p_id is null or p_ok is null then perform private.fail('validation_failed'); end if;
  if p_ok then
    update private.storage_deletions set deleted_at = coalesce(deleted_at, now()), last_error_code = null
     where id = p_id;
  else
    update private.storage_deletions
       set attempts = least(attempts + 1, 32000), last_error_code = coalesce(private.scrub_code(p_error_code), 'provider_error')
     where id = p_id and deleted_at is null;
  end if;
  get diagnostics n = row_count;
  delete from private.storage_deletions where deleted_at < now() - interval '30 days';
  return n = 1;
end $$;

-- ============================================================
-- 20B. Edge idempotency claims (Stage F review: consistency-idem-inflight-duplicates, money-01;
--      API Part 1 §1.6 "In-flight duplicate"; CLAUDE.md rule 2)
-- withIdempotency claims a key BEFORE the action runs, so a same-key request that arrives while
-- the first is still in flight never runs the action a second time (most wrapped actions have no
-- SQL-level key of their own: svc_add_branch, svc_create_invite, svc_business_signup, ...).
-- A claim is a pending row (status_code and response null). svc_idempotency_put (0020,
-- re-created here with the same signature and grants) completes it; svc_idempotency_release
-- deletes it after a result that must not be stored (5xx, 401, 429, ...). A claim older than
-- 5 minutes is stale (a worker that crashed or hit its wall-clock limit) and may be taken over,
-- so a crash never blocks a key for the whole 48 h window. svc_idempotency_get (0020) is
-- unchanged: a pending row reads as user_matches = true with status_code null.
-- ============================================================
alter table private.idempotency_keys alter column status_code drop not null;
alter table private.idempotency_keys alter column response drop not null;
alter table private.idempotency_keys drop constraint if exists idempotency_keys_pending_shape;
alter table private.idempotency_keys add constraint idempotency_keys_pending_shape
  check ((status_code is null) = (response is null) and (status_code is not null or request_hash is not null));

-- Claims (p_key, p_endpoint) for p_user. {claimed: true} when this call inserted the pending row;
-- otherwise {claimed: false, user_matches, pending, status_code, response, request_hash} for the
-- live row. Another user's row returns user_matches = false and nothing else of theirs.
create or replace function public.svc_idempotency_claim(
  p_key text, p_endpoint text, p_user uuid, p_request_hash text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare k private.idempotency_keys; v_n int;
begin
  if p_key is null or pg_catalog.length(p_key) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;
  if p_endpoint is null or p_request_hash is null or p_request_hash !~ '^[0-9a-f]{64}$' then
    perform private.fail('validation_failed');
  end if;

  -- Expired results (48 h, as 0020) and stale claims (5 minutes) give the key back.
  delete from private.idempotency_keys ik
   where ik.key = p_key and ik.endpoint = p_endpoint
     and (ik.created_at < pg_catalog.now() - interval '48 hours'
          or (ik.status_code is null and ik.created_at < pg_catalog.now() - interval '5 minutes'));

  insert into private.idempotency_keys (key, endpoint, user_id, request_hash, status_code, response)
  values (p_key, p_endpoint, p_user, p_request_hash, null, null)
  on conflict (key, endpoint) do nothing;
  get diagnostics v_n = row_count;
  if v_n = 1 then return pg_catalog.jsonb_build_object('claimed', true); end if;

  select * into k from private.idempotency_keys ik where ik.key = p_key and ik.endpoint = p_endpoint;
  if not found then
    -- Released between the insert and the read: the caller tries again.
    return pg_catalog.jsonb_build_object('claimed', false, 'user_matches', true, 'pending', true,
      'status_code', null, 'response', null, 'request_hash', p_request_hash);
  end if;
  if k.user_id is distinct from p_user then
    return pg_catalog.jsonb_build_object('claimed', false, 'user_matches', false, 'pending', false,
      'status_code', null, 'response', null, 'request_hash', null);
  end if;
  return pg_catalog.jsonb_build_object('claimed', false, 'user_matches', true,
    'pending', k.status_code is null, 'status_code', k.status_code, 'response', k.response,
    'request_hash', k.request_hash);
end $$;

-- Stores the final response for a key (0020 contract: true when stored, false when another
-- final row exists; first writer wins). Completes this caller's own pending claim when one
-- exists (same user and body hash); otherwise inserts as 0020 did.
create or replace function public.svc_idempotency_put(
  p_key text, p_endpoint text, p_user uuid, p_request_hash text, p_status_code int, p_response jsonb)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  if p_key is null or pg_catalog.length(p_key) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;
  if p_status_code is null or p_response is null then perform private.fail('validation_failed'); end if;

  delete from private.idempotency_keys ik
  where ik.key = p_key and ik.endpoint = p_endpoint
    and ik.created_at < pg_catalog.now() - interval '48 hours';

  update private.idempotency_keys ik
     set status_code = p_status_code::smallint, response = p_response
   where ik.key = p_key and ik.endpoint = p_endpoint and ik.status_code is null
     and ik.user_id is not distinct from p_user and ik.request_hash is not distinct from p_request_hash;
  get diagnostics v_n = row_count;
  if v_n = 1 then return true; end if;

  insert into private.idempotency_keys (key, endpoint, user_id, request_hash, status_code, response)
  values (p_key, p_endpoint, p_user, p_request_hash, p_status_code::smallint, p_response)
  on conflict (key, endpoint) do nothing;
  get diagnostics v_n = row_count;
  return v_n = 1;
end $$;

-- Deletes this caller's own pending claim (same user and body hash) so a retry runs the action
-- again. A final row is never deleted. True when a claim was removed.
create or replace function public.svc_idempotency_release(
  p_key text, p_endpoint text, p_user uuid, p_request_hash text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  if p_key is null or pg_catalog.length(p_key) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;
  delete from private.idempotency_keys ik
   where ik.key = p_key and ik.endpoint = p_endpoint and ik.status_code is null
     and ik.user_id is not distinct from p_user and ik.request_hash is not distinct from p_request_hash;
  get diagnostics v_n = row_count;
  return v_n = 1;
end $$;

-- ============================================================
-- 20C. Keep refunded Founding Partner reservations for Stripe redeliveries (Stage F close-out;
--      money-04 follow-up). A refund decision is stored on the reservation (refunded_at,
--      refund_reason) so a redelivered checkout.session.completed replays it. 0015's 1-day purge
--      of expired, unconsumed reservations would delete that decision, and a redelivery after
--      a day would get not_found and retry. Same body as 0015 except that refunded reservations
--      are kept for 30 days after the refund (Stripe redelivers for up to 3 days).
-- ============================================================
create or replace function private.job_purge_ephemeral()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  -- OQ-IMP-03: hard-capped at 24 h here as well as by the settings CHECK (0002).
  v_loc_h int := least(private.setting_num('retention.location_hours', 24)::int, 24);
  v jsonb := '{}'::jsonb; n int;
begin
  delete from private.used_qr_tokens where used_at < now() - interval '5 minutes';
  get diagnostics n = row_count; v := v || jsonb_build_object('qr_tokens', n);
  delete from private.scan_sessions where expires_at < now() - interval '5 minutes';
  get diagnostics n = row_count; v := v || jsonb_build_object('scan_sessions', n);
  delete from private.device_link_tokens where expires_at < now() - interval '1 hour';
  get diagnostics n = row_count; v := v || jsonb_build_object('link_tokens', n);
  delete from private.verification_codes where expires_at < now() - interval '1 day';
  delete from private.idempotency_keys where created_at < now() - interval '48 hours';
  delete from private.rate_limits where window_start < now() - interval '1 day';
  delete from private.view_dedupe where hour_bucket < now() - interval '2 hours';
  delete from private.fp_reservations
   where consumed_at is null and refunded_at is null and expires_at < now() - interval '1 day';
  delete from private.fp_reservations
   where consumed_at is null and refunded_at is not null and refunded_at < now() - interval '30 days';
  -- D06/D50: sign-up device hash kept for the 30-day window + 1 day.
  delete from private.installation_signups
   where created_at < now() - make_interval(days => private.setting_num('device.install_hash_retention_days', 31)::int);
  -- D50: raw swipe coordinates kept for 24 h at most.
  delete from private.location_samples where created_at < now() - make_interval(hours => v_loc_h);
  get diagnostics n = row_count; v := v || jsonb_build_object('location_samples', n);
  return v;
end $$;

-- ============================================================
-- 21. Grants
-- create or replace keeps existing ACLs, but every function created or re-created here is
-- granted explicitly so the result never depends on earlier loops (0013, 0016, 0017, 0020 do
-- not cover functions created later; 01_structure.test.sql checks).
-- ============================================================
do $$
declare
  f regprocedure;
  c_auth constant text[] := array['quick_create_offer', 'get_go_live_checklist', 'set_marketing_consent',
                                  'set_business_marketing_opt_out', 'admin_revoke_strike'];
  c_svc  constant text[] := array['svc_assert_scanner', 'svc_scan_session_replay', 'svc_device_secret_status',
    'svc_register_device', 'svc_reserve_fp_place', 'svc_sync_fp_schedule',
    'svc_record_location_sample', 'svc_attach_location_sample', 'redeem_offer', 'reveal_code', 'undo_action',
    'redeem_reward', 'svc_business_submit',
    'svc_branch_billing_quote', 'svc_set_branch_billing', 'svc_set_loyalty_state', 'svc_submit_appeal',
    'svc_decide_appeal', 'svc_submit_privacy_complaint', 'svc_claim_stripe_event', 'svc_finish_stripe_event',
    'svc_apply_founding_partner', 'svc_set_fp_schedule', 'svc_sync_subscription', 'svc_close_business',
    'svc_record_refund', 'svc_guarantee_targets', 'svc_mark_guarantee_extended', 'svc_prepare_account_deletion',
    'svc_request_account_deletion', 'svc_cancel_account_deletion', 'svc_pending_analytics_deletions',
    'svc_confirm_analytics_deletion', 'svc_start_uni_verification', 'svc_claim_messages', 'svc_finish_message',
    'svc_reclaim_stale_messages', 'svc_email_suppressed', 'svc_add_email_suppression', 'svc_partner_apply',
    -- §20A (Stage F integration amendments)
    'svc_business_signup', 'svc_add_branch', 'svc_create_invite', 'svc_accept_invite', 'svc_create_device_link',
    'create_report', 'svc_sign_out_all', 'svc_flag_dispute', 'svc_set_business_vat', 'svc_job_heartbeat',
    'svc_queue_retention_storage', 'svc_pending_storage_deletions', 'svc_confirm_storage_deletion',
    -- §20B (Stage F review amendments)
    'svc_idempotency_claim', 'svc_idempotency_put', 'svc_idempotency_release'];
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname = any (c_auth) or p.proname = any (c_svc))
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if (select proname from pg_proc where oid = f) = any (c_auth) then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;

  -- Private functions created or re-created here: no client EXECUTE (C7, 0017 §12).
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = any (array[
      'tg_stamp_marketing_opt_in', 'tg_stamp_marketing_opt_out', 'tg_business_user_analytics_id',
      'tg_stamp_earning_decision', 'tg_stamp_partner_suspension', 'tg_sync_login_email',
      'tg_lock_student_population', 'add_local_days', 'add_working_days', 'scrub_code', 'set_loyalty_state',
      'business_user_deletable', 'recompute_quality_standing', 'revoke_strike', 'submit_offer_for',
      'quick_create_payload', 'job_privacy_complaint_alerts', 'downgrade_to_free', 'city_partner_budget_left',
      'job_billing_reconcile', 'job_business_user_cleanup', 'job_account_deletion_finalise',
      'city_for_point', 'branch_with_server_city'])
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
