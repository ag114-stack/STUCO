-- Imported from STUCO P1 database design, Part 4a (named 0013a in the design docs).
-- ============================================================
-- 0013a · Core RPCs: redemption, codes, punch cards, undo, verification,
--         devices, QR and scan sessions
-- All public functions here are service_role-only (grants at the bottom).
-- ============================================================

-- ============================================================
-- 1. Utilities
-- ============================================================

-- Numeric setting with a default (settings.value stores JSON numbers).
create or replace function private.setting_num(p_key text, p_default numeric)
returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::numeric from public.settings s where s.key = p_key), p_default)
$$;

-- Raise a mapped business error. Callers use: perform private.fail('sold_out');
create or replace function private.fail(p_code text, p_detail jsonb default null)
returns void language plpgsql as $$
begin
  raise exception using message = p_code, errcode = 'P0001', detail = coalesce(p_detail::text, '');
end $$;

-- Read a Vault secret by name (qr_master_key, verification_pepper, partner_details_key).
create or replace function private.vault_secret(p_name text)
returns text language sql stable security definer set search_path = '' as $$
  select ds.decrypted_secret from vault.decrypted_secrets ds where ds.name = p_name
$$;

-- Realtime Broadcast from SQL. Must never break a redemption, hence the handler.
-- This exception block only wraps the send, so no counter work is lost.
-- ⚠️ Verify realtime.send(payload, event, topic, private) signature and whether it
--    delivers before commit; if it does, move broadcasts to the Edge Function.
create or replace function private.broadcast(p_topic text, p_event text, p_payload jsonb, p_private boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(p_payload, p_event, p_topic, p_private);
exception when others then
  raise warning 'broadcast failed for %: %', p_topic, sqlerrm;
end $$;

-- Queue a message for the notify Edge Function (§9). dedupe_key stops duplicates.
create or replace function private.enqueue(
  p_type text, p_recipient uuid, p_business uuid, p_payload jsonb, p_dedupe text default null)
returns void language sql security definer set search_path = '' as $$
  insert into private.message_queue (type_key, recipient_id, business_id, payload, dedupe_key)
  values (p_type, p_recipient, p_business, coalesce(p_payload, '{}'::jsonb), p_dedupe)
  on conflict (dedupe_key) where dedupe_key is not null do nothing
$$;

-- ============================================================
-- 2. Parameterised role helpers (service calls have no auth.uid())
-- ============================================================

-- Same logic as private.managed_branch_ids() in 0011, but for any user id.
create or replace function private.user_managed_branch_ids(p_user uuid, p_business uuid, p_perm text default 'content')
returns uuid[] language sql stable security definer set search_path = '' as $$
  with me as (
    select tm.* from public.team_members tm
    where tm.business_id = p_business and tm.user_id = p_user
      and tm.removed_at is null and tm.accepted_at is not null
    order by (tm.role = 'owner') desc
    limit 1
  ), allowed as (
    select me.* from me
    where me.role = 'owner'
       or case p_perm
            when 'content' then me.can_edit_content
            when 'issues'  then me.can_reply_issues
            when 'stats'   then me.can_view_stats
            when 'devices' then me.can_manage_devices
            when 'promote' then me.can_promote
            when 'any'     then true
            else false
          end
  )
  select coalesce(array_agg(b.id), '{}'::uuid[])
  from public.branches b join allowed a on true
  where b.business_id = p_business and b.deleted_at is null
    and (a.role = 'owner' or a.all_branches
         or exists (select 1 from public.team_member_branches t
                    where t.team_member_id = a.id and t.branch_id = b.id))
$$;

-- Re-point the auth.uid() version at the shared logic (keeps 0011 grants).
create or replace function private.managed_branch_ids(p_business uuid, p_perm text default 'content')
returns uuid[] language sql stable security definer set search_path = '' as $$
  select private.user_managed_branch_ids((select auth.uid()), p_business, p_perm)
$$;

create or replace function private.actor_can_manage_branch(p_user uuid, p_branch uuid, p_perm text default 'any')
returns boolean language sql stable security definer set search_path = '' as $$
  select p_user is not null and coalesce(
    p_branch = any (private.user_managed_branch_ids(
      p_user, (select b.business_id from public.branches b where b.id = p_branch), p_perm)),
    false)
$$;

create or replace function private.actor_is_owner(p_user uuid, p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_members tm
                 where tm.business_id = p_business and tm.user_id = p_user and tm.role = 'owner'
                   and tm.removed_at is null and tm.accepted_at is not null)
$$;

-- Verified Student with an unexpired verification (parameterised is_verified_student).
create or replace function private.user_is_verified(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = p_user and p.status = 'active' and p.tier = 'verified_student'
      and exists (select 1 from public.verifications v
                  where v.user_id = p.id and v.status = 'verified'
                    and (v.expires_at is null or v.expires_at > now())))
$$;

-- Punch cards available: Founding Partner, Pro + Loyalty, or admin exception (D26–D31).
create or replace function private.loyalty_active(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.businesses b
                 where b.id = p_business and b.status = 'approved' and b.deleted_at is null
                   and (b.plan = 'founding_partner' or (b.plan = 'pro' and b.loyalty_enabled) or b.plan_exception))
$$;

-- ============================================================
-- 3. Time, opening hours and geofence
-- ============================================================

-- Is local time p_local inside the offer's valid slots (or, if none, branch opening hours)?
-- slots: [{"days":["mon","tue"],"from":"14:00","to":"17:00"}]
-- hours: {"mon":[["08:00","14:00"],["17:00","22:00"]], ...}
-- A range with to < from crosses midnight (e.g. 22:00–02:00).
-- Known limit: the after-midnight part of a range belongs to the PREVIOUS day's key;
-- P1 checks only today's key. Fine for UK daytime trade; revisit for late-night venues.
create or replace function private.offer_valid_at(p_slots jsonb, p_hours jsonb, p_closures date[], p_local timestamp)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v_day  text := lower(to_char(p_local, 'Dy'));   -- 'mon'..'sun' (English; no TM prefix)
  v_time time := p_local::time;
  s jsonb; r jsonb; v_from time; v_to time;
begin
  if p_local::date = any (coalesce(p_closures, '{}')) then return false; end if;

  if jsonb_typeof(p_slots) = 'array' and jsonb_array_length(p_slots) > 0 then
    for s in select * from jsonb_array_elements(p_slots) loop
      if s -> 'days' ? v_day then
        v_from := (s ->> 'from')::time; v_to := (s ->> 'to')::time;
        if (v_from <= v_to and v_time >= v_from and v_time < v_to)
           or (v_from > v_to and (v_time >= v_from or v_time < v_to)) then
          return true;
        end if;
      end if;
    end loop;
    return false;
  end if;

  -- No slots: valid whenever open. No hours entered at all → treat as always open.
  if p_hours is null or p_hours = '{}'::jsonb then return true; end if;
  for r in select * from jsonb_array_elements(coalesce(p_hours -> v_day, '[]'::jsonb)) loop
    v_from := (r ->> 0)::time; v_to := (r ->> 1)::time;
    if (v_from <= v_to and v_time >= v_from and v_time < v_to)
       or (v_from > v_to and (v_time >= v_from or v_time < v_to)) then
      return true;
    end if;
  end loop;
  return false;
end $$;

-- Geofence for method A and branch-only code reveal (§6.8, D12, D13).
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

  -- Confirmed: good accuracy, genuine fix, within radius plus a small accuracy allowance.
  if coalesce(p_accuracy_m, 9999) <= v_max_acc and not coalesce(p_mocked, false)
     and v_dist <= v_radius + least(p_accuracy_m, v_cap) then
    return query select 'confirmed', round(v_dist, 1);
  -- Unconfirmed: poor accuracy or mocked, but plausibly at the branch. Business decides (D13).
  elsif v_dist <= v_radius + least(coalesce(p_accuracy_m, v_cap_unc), v_cap_unc) then
    return query select 'unconfirmed', round(v_dist, 1);
  else
    return query select 'too_far', round(v_dist, 1);
  end if;
end $$;

-- Fixed-window rate limiter (§8.3). Returns true while under the limit.
create or replace function public.svc_hit_rate_limit(p_key text, p_max int, p_window_s int)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s);
  v_count int;
begin
  insert into private.rate_limits (key, window_start, count) values (p_key, v_start, 1)
  on conflict (key, window_start) do update set count = private.rate_limits.count + 1
  returning count into v_count;
  return v_count <= p_max;
end $$;

-- ============================================================
-- 4. Eligibility (shared by redeem_offer and the scan options list)
-- Returns NULL if the student may use the offer at this branch now,
-- otherwise an error code. Quantities here are a pre-check only; the
-- conditional UPDATEs in redeem_offer are authoritative.
-- ============================================================
create or replace function private.offer_block_reason(
  p_user uuid, p_offer_id uuid, p_branch_id uuid, p_now timestamptz default now())
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  o  public.offers;
  b  public.businesses;
  br public.branches;
  p  public.profiles;
  v_local timestamp;
  v_last  timestamptz;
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
    if jsonb_array_length(o.valid_slots) > 0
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
  select max(r.created_at) into v_last from public.redemptions r
  where r.user_id = p_user and r.offer_id = o.id and r.reversed_at is null;
  if v_last is not null and v_last > p_now - make_interval(mins => o.cooldown_minutes) then
    return 'cooldown';
  end if;

  return null;
end $$;

-- Payload for the live confirmation screen (and idempotent replays).
create or replace function private.redemption_payload(p_id uuid, p_replayed boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'redemption_id', r.id,
    'one_time_code', r.one_time_code,
    'server_time',   now(),
    'redeemed_at',   r.created_at,
    'method',        r.method,
    'geo_result',    r.geo_result,
    'offer_id',      o.id,
    'offer_title',   o.title,
    'business_name', b.display_name,
    'branch_name',   br.name,
    'first_name',    p.first_name,          -- staff see first name + tier only (D04)
    'tier',          p.tier,
    'left_shared',   case when o.quantity_mode = 'shared' and o.total_quantity is not null
                          then greatest(o.total_quantity - o.redeemed_count, 0) end,
    'left_branch',   case when o.quantity_mode = 'per_branch' and ob.quantity is not null
                          then greatest(ob.quantity - ob.redeemed_count, 0) end,
    'replayed',      p_replayed)
  from public.redemptions r
  join public.offers o on o.id = r.offer_id
  join public.businesses b on b.id = r.business_id
  left join public.branches br on br.id = r.branch_id
  left join public.offer_branches ob on ob.offer_id = r.offer_id and ob.branch_id = r.branch_id
  left join public.profiles p on p.id = r.user_id
  where r.id = p_id
$$;

-- ============================================================
-- 5. Partner earnings (D36–D39)
-- ============================================================
create or replace function private.accrue_partner_earning(p_user uuid, p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r   public.referrals;
  pt  public.partners;
  v_rate      int;
  v_amount    int;
  v_campaign  uuid;
  v_status    public.earning_status := 'pending';
  v_held      text;
  v_hold      interval := make_interval(days => private.setting_num('partner.hold_days', 14)::int);
  v_n         int;
begin
  select * into r from public.referrals where user_id = p_user for update;
  if not found then return; end if;
  select * into pt from public.partners where id = r.partner_id;
  if pt.status <> 'active' then return; end if;

  -- Only verified students earn. A redemption before verification is paid at verification.
  if r.verified_at is null then return; end if;
  if p_kind = 'first_redemption' and r.first_redemption_at is null then return; end if;
  -- D38a (INF-47): the second 5p is earned only within 12 months of sign-up and never
  -- once the referral link has been decoupled. Later first redemptions earn nothing.
  if p_kind = 'first_redemption'
     and not (r.user_id is not null
              and r.signed_up_at > now() - make_interval(months => private.setting_num('partner.decouple_max_months', 12)::int)) then
    return;
  end if;

  -- Rate: best active campaign for the city > partner override > default 10p.
  select c.id, c.rate_minor into v_campaign, v_rate
  from public.partner_campaigns c
  where (c.city_id = r.city_id or c.city_id is null) and now() between c.starts_at and c.ends_at
  order by c.rate_minor desc limit 1;
  v_rate := coalesce(v_rate, pt.rate_override_minor, private.setting_num('partner.rate_minor', 10)::int);
  -- Split 50/50; any odd penny goes to the first-redemption half.
  v_amount := case when p_kind = 'verification' then v_rate / 2 else v_rate - v_rate / 2 end;
  if v_amount <= 0 then return; end if;
  if r.fraud_flag then v_status := 'held'; v_held := 'fraud_review'; end if;

  insert into public.partner_earnings
    (partner_id, referral_id, city_id, campaign_id, kind, amount_minor, status, held_reason, hold_until)
  values (pt.id, r.id, r.city_id, v_campaign, p_kind, v_amount, v_status, v_held, now() + v_hold)
  on conflict (referral_id, kind) where referral_id is not null and kind in ('verification', 'first_redemption')
  do nothing;

  if p_kind = 'verification' then
    -- Milestone bonuses, paid once each (unique index in 0008).
    select count(*) into v_n from public.referrals
    where partner_id = pt.id and verified_at is not null and not fraud_flag;
    if v_n >= 100 then
      insert into public.partner_earnings (partner_id, city_id, kind, amount_minor, hold_until)
      values (pt.id, r.city_id, 'bonus_100', private.setting_num('partner.bonus_100_minor', 500)::int, now() + v_hold)
      on conflict (partner_id, kind) where kind in ('bonus_100', 'bonus_500') do nothing;
    end if;
    if v_n >= 500 then
      insert into public.partner_earnings (partner_id, city_id, kind, amount_minor, hold_until)
      values (pt.id, r.city_id, 'bonus_500', private.setting_num('partner.bonus_500_minor', 2000)::int, now() + v_hold)
      on conflict (partner_id, kind) where kind in ('bonus_100', 'bonus_500') do nothing;
    end if;
    -- Student redeemed before verifying: pay the second half now.
    if r.first_redemption_at is not null then
      perform private.accrue_partner_earning(p_user, 'first_redemption');
    end if;
  end if;
end $$;

-- ============================================================
-- 6. redeem_offer: the core atomic redemption (§7.3, §7.13)
-- ============================================================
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

  select * into o from public.offers where id = p_offer and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  select * into b from public.businesses where id = o.business_id;

  -- Serialise this student at this business: closes races on frequency, cooldown,
  -- first visit and duplicate retries, without blocking other students.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || o.business_id::text, 42));

  -- Idempotent replay (checked AFTER the lock so a parallel retry sees the committed row).
  select id into v_existing from public.redemptions where idempotency_key = p_idem;
  if found then return private.redemption_payload(v_existing, true); end if;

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

-- ============================================================
-- 7. reveal_code: method C and online codes. Each reveal counts as a redemption,
--    but re-showing within the same frequency window does not count again.
-- ============================================================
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
  v_tz    text := 'Europe/London';
  v_prev  public.redemptions;
  v_res   jsonb;
begin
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
  if found and o.status in ('live', 'sold_out') and (o.ends_at is null or o.ends_at > now()) then
    return jsonb_build_object('code', o.till_code, 'counted', false, 'redemption_id', v_prev.id);
  end if;

  v_res := public.redeem_offer(
    p_user, p_offer, p_branch,
    case when o.check_method = 'till_code' then 'till_code_reveal' else 'online_code_reveal' end::public.redemption_method,
    p_idem, p_geo_result, p_distance_m, p_accuracy_m);

  return v_res || jsonb_build_object('code', o.till_code, 'counted', not coalesce((v_res ->> 'replayed')::boolean, false));
end $$;

-- ============================================================
-- 8. Punch cards (F07): staff-only stamps, overflow to a new card, rewards
-- ============================================================

-- Effective card settings: template override, else business default.
create or replace function private.card_settings(p_template uuid)
returns table (gap_min int, max_per_scan int, daily_limit int, undo_min int, required int)
language sql stable security definer set search_path = '' as $$
  select coalesce(t.stamp_gap_minutes, b.stamp_gap_minutes)::int,
         coalesce(t.stamps_per_scan_max, b.stamps_per_scan_max)::int,
         coalesce(t.stamp_daily_limit, b.stamp_daily_limit)::int,
         b.undo_window_minutes::int,
         t.stamps_required::int
  from public.punch_card_templates t join public.businesses b on b.id = t.business_id
  where t.id = p_template
$$;

-- Student's cards for a template (wallet and staff screen).
create or replace function private.cards_payload(p_user uuid, p_template uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'card_id', c.id, 'status', c.status, 'stamps', c.stamps_count,
           'required', t.stamps_required, 'reward', t.reward_text) order by c.started_at), '[]'::jsonb)
  from public.punch_cards c join public.punch_card_templates t on t.id = c.template_id
  where c.user_id = p_user and c.template_id = p_template and c.status in ('active', 'reward_ready')
$$;

-- Adds stamps one by one; when a card fills it becomes reward_ready and the next
-- stamp starts a new active card (overflow). Callers hold the user+template lock.
create or replace function private.apply_stamps(
  p_template uuid, p_user uuid, p_count int, p_branch uuid, p_device uuid,
  p_actor uuid, p_action uuid, p_kind text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t      public.punch_card_templates;
  v_card public.punch_cards;
  i      int;
begin
  select * into t from public.punch_card_templates where id = p_template;
  for i in 1 .. p_count loop
    select * into v_card from public.punch_cards
    where user_id = p_user and template_id = p_template and status = 'active'
    for update;
    if not found then
      insert into public.punch_cards (template_id, business_id, user_id)
      values (p_template, t.business_id, p_user)
      returning * into v_card;
    end if;

    insert into public.stamps (card_id, business_id, branch_id, device_id, added_by, action_id, kind, delta, reason, expires_at)
    values (v_card.id, t.business_id, p_branch, p_device, p_actor, p_action, p_kind, 1, p_reason,
            case when t.stamp_expiry_days is not null then now() + make_interval(days => t.stamp_expiry_days) end);

    update public.punch_cards
       set stamps_count    = stamps_count + 1,
           last_stamp_at   = now(),
           status          = case when stamps_count + 1 >= t.stamps_required
                                  then 'reward_ready'::public.punch_card_status else status end,
           reward_ready_at = case when stamps_count + 1 >= t.stamps_required then now() else reward_ready_at end
     where id = v_card.id;
  end loop;
end $$;

-- Staff/owner/manager adds 1–N stamps after scanning the student's ID QR or backup code.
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
begin
  select * into t from public.punch_card_templates where id = p_template and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':card:' || p_template::text, 42));

  -- Idempotent replay.
  if exists (select 1 from public.stamps where action_id = p_action_id) then
    return jsonb_build_object('replayed', true, 'cards', private.cards_payload(p_user, p_template));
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
    perform private.fail('too_many_stamps', jsonb_build_object('max', s.max_per_scan));
  end if;

  -- Time between scans (D15). 0 = back-to-back coffees allowed.
  select max(st.created_at) into v_last
  from public.stamps st join public.punch_cards c on c.id = st.card_id
  where c.user_id = p_user and c.template_id = p_template and st.kind = 'scan' and st.reversed_at is null;
  if s.gap_min > 0 and v_last is not null and v_last > now() - make_interval(mins => s.gap_min) then
    perform private.fail('stamp_cooldown');
  end if;

  -- Optional daily limit, counted in the branch's local day.
  if s.daily_limit is not null then
    select b.timezone into v_tz from public.branches b where b.id = p_branch;
    select count(*) into v_today
    from public.stamps st join public.punch_cards c on c.id = st.card_id
    where c.user_id = p_user and c.template_id = p_template and st.kind = 'scan' and st.reversed_at is null
      and st.created_at >= (date_trunc('day', now() at time zone v_tz) at time zone v_tz);
    if v_today + p_count > s.daily_limit then perform private.fail('daily_limit'); end if;
  end if;

  perform private.apply_stamps(p_template, p_user, p_count, p_branch, p_device, p_actor, p_action_id, 'scan', null);
  perform private.broadcast('wallet:user:' || p_user, 'stamp_added',
    jsonb_build_object('template_id', p_template, 'cards', private.cards_payload(p_user, p_template)));

  return jsonb_build_object('replayed', false, 'action_id', p_action_id,
                            'cards', private.cards_payload(p_user, p_template));
end $$;

-- Reward redemption: staff scan only (D17).
-- D31 / BA-13: a full card frozen because Loyalty was switched off stays redeemable until
-- reward_grace_until (30 days), even with Loyalty off, but never once the business has
-- closed or is no longer approved (closure expires cards immediately).
create or replace function public.redeem_reward(
  p_card uuid, p_branch uuid, p_device uuid, p_actor uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  c       public.punch_cards;
  v_grace boolean;
begin
  select * into c from public.punch_cards where id = p_card for update;
  if not found then perform private.fail('not_found'); end if;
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

-- Manual correction by owner/manager with a reason (BP-95). No gap/limit checks.
-- Removals only come off the ACTIVE card; a reward_ready card is left alone.
create or replace function public.correct_stamps(
  p_user uuid, p_template uuid, p_delta int, p_reason text, p_actor uuid, p_branch uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  t      public.punch_card_templates;
  v_card public.punch_cards;
  v_act  uuid := gen_random_uuid();
  i      int;
begin
  select * into t from public.punch_card_templates where id = p_template;
  if not found then perform private.fail('not_found'); end if;
  if coalesce(trim(p_reason), '') = '' then perform private.fail('reason_required'); end if;
  if p_delta = 0 or abs(p_delta) > 20 then perform private.fail('invalid_delta'); end if;
  -- Owner anywhere; manager only for a branch in their scope.
  if not (private.actor_is_owner(p_actor, t.business_id)
          or (p_branch is not null and private.actor_can_manage_branch(p_actor, p_branch, 'content'))) then
    perform private.fail('not_allowed');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':card:' || p_template::text, 42));

  if p_delta > 0 then
    perform private.apply_stamps(p_template, p_user, p_delta, p_branch, null, p_actor, v_act, 'correction_add', p_reason);
  else
    select * into v_card from public.punch_cards
    where user_id = p_user and template_id = p_template and status = 'active' for update;
    if not found or v_card.stamps_count < abs(p_delta) then perform private.fail('cannot_remove'); end if;
    for i in 1 .. abs(p_delta) loop
      insert into public.stamps (card_id, business_id, branch_id, added_by, action_id, kind, delta, reason)
      values (v_card.id, t.business_id, p_branch, p_actor, v_act, 'correction_remove', -1, p_reason);
    end loop;
    update public.punch_cards set stamps_count = stamps_count + p_delta where id = v_card.id;
  end if;

  perform set_config('stuco.actor_type', 'business_user', true);
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (p_actor, 'business_user', 'stamps.correct', 'public.punch_cards', p_template::text,
          jsonb_build_object('user_id', p_user, 'delta', p_delta), p_reason);

  perform private.broadcast('wallet:user:' || p_user, 'stamp_added',
    jsonb_build_object('template_id', p_template, 'cards', private.cards_payload(p_user, p_template)));
  return jsonb_build_object('action_id', v_act, 'cards', private.cards_payload(p_user, p_template));
end $$;

-- ============================================================
-- 9. undo_action: removed during import. The original version here could not be created
--    (a record variable inside a multiple-item INTO list is a PL/pgSQL compile error), and
--    0016_fixes_privacy.sql replaces it in full (C17 + C18) with the same signature and grants.
-- ============================================================

-- ============================================================
-- 10. University email code confirmation (§7.2)
--     Wrong codes RETURN (not raise) so the attempt counter is committed.
-- ============================================================
create or replace function public.svc_confirm_uni_code(p_user uuid, p_verification uuid, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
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
  if not found or c.expires_at < now() then perform private.fail('code_expired'); end if;
  if c.attempts >= v_max then perform private.fail('too_many_attempts'); end if;

  -- Hash comparison: timing differences on a peppered hash reveal nothing useful.
  if c.code_hash <> encode(extensions.digest(p_code || private.vault_secret('verification_pepper'), 'sha256'), 'hex') then
    update private.verification_codes set attempts = attempts + 1 where verification_id = v.id;
    return jsonb_build_object('ok', false, 'attempts_left', greatest(v_max - c.attempts - 1, 0));
  end if;

  -- One account per university email (STU-11); the partial unique index also enforces it.
  if exists (select 1 from public.verifications x
             where x.uni_email = v.uni_email and x.status = 'verified' and x.user_id <> p_user) then
    perform private.fail('email_in_use');
  end if;

  v_exp := now() + make_interval(months => private.setting_num('verify.validity_months', 12)::int);
  update public.verifications set status = 'expired' where user_id = p_user and status = 'verified' and id <> v.id;
  update public.verifications set status = 'verified', verified_at = now(), expires_at = v_exp where id = v.id;
  delete from private.verification_codes where verification_id = v.id;

  perform set_config('stuco.actor_type', 'system', true);
  update public.profiles
     set tier = 'verified_student', university_id = v.university_id,
         student_intent = true, show_student_offers = true
   where id = p_user;

  update public.referrals set verified_at = coalesce(verified_at, now()) where user_id = p_user;
  perform private.accrue_partner_earning(p_user, 'verification');
  perform private.enqueue('verify.result', p_user, null,
    jsonb_build_object('result', 'verified', 'expires_at', v_exp), 'verify.result:' || v.id);

  return jsonb_build_object('ok', true, 'tier', 'verified_student', 'expires_at', v_exp);
end $$;

-- ============================================================
-- 11. Student devices and QR secrets (§8.1, §8.2)
-- ============================================================

-- Register (or re-activate) this installation; enforce device limits; issue a fresh secret.
-- The raw secret is returned ONCE (base64) and stored by the app in secure storage.
create or replace function public.svc_register_device(
  p_user uuid, p_installation_id text, p_platform text, p_label text default null, p_app_version text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_dev      uuid;
  v_secret   bytea := extensions.gen_random_bytes(32);
  v_max      int;
  v_revoked  uuid[] := '{}';
  v_old      uuid;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user and p.status = 'active') then
    perform private.fail('account_inactive');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':devices', 42));

  insert into public.student_devices (user_id, installation_id, platform, label, app_version)
  values (p_user, p_installation_id, p_platform, p_label, p_app_version)
  on conflict (user_id, installation_id)
  do update set revoked_at = null, last_seen_at = now(), platform = excluded.platform,
                label = coalesce(excluded.label, public.student_devices.label), app_version = excluded.app_version
  returning id into v_dev;

  -- D07: verified accounts max 2 devices; members a soft cap (abuse only).
  v_max := case when private.user_is_verified(p_user)
                then private.setting_num('devices.verified_max', 2)::int
                else private.setting_num('devices.member_max', 5)::int end;
  for v_old in
    select d.id from public.student_devices d
    where d.user_id = p_user and d.revoked_at is null and d.id <> v_dev
    order by d.last_seen_at desc
    offset v_max - 1                       -- keep the (max - 1) most recent others + this one
  loop
    update public.student_devices set revoked_at = now() where id = v_old;
    delete from private.device_secrets where device_id = v_old;
    v_revoked := v_revoked || v_old;
    perform private.broadcast('device:' || v_old, 'revoked', jsonb_build_object('reason', 'device_limit'));
  end loop;

  insert into private.device_secrets (device_id, secret_enc, key_version, rotated_at)
  values (v_dev, extensions.pgp_sym_encrypt_bytea(v_secret, private.vault_secret('qr_master_key')), 1, now())
  on conflict (device_id) do update
    set secret_enc = excluded.secret_enc, key_version = excluded.key_version, rotated_at = now();

  if array_length(v_revoked, 1) > 0 then
    perform private.enqueue('account.device_revoked', p_user, null,
      jsonb_build_object('count', array_length(v_revoked, 1)), null);
  end if;

  return jsonb_build_object('device_id', v_dev, 'secret', encode(v_secret, 'base64'),
                            'revoked_device_ids', to_jsonb(v_revoked), 'server_time', now());
end $$;

-- Decrypted secret for HMAC verification. NULL if the device or account isn't active.
create or replace function public.svc_device_secret(p_device uuid)
returns bytea language sql stable security definer set search_path = '' as $$
  select extensions.pgp_sym_decrypt_bytea(s.secret_enc, private.vault_secret('qr_master_key'))
  from private.device_secrets s
  join public.student_devices d on d.id = s.device_id and d.revoked_at is null
  join public.profiles p on p.id = d.user_id and p.status = 'active'
  where s.device_id = p_device
$$;

-- Replay protection: true the first time a (device, window, nonce) is used.
create or replace function public.svc_consume_qr_token(p_device uuid, p_win bigint, p_nonce text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into private.used_qr_tokens (device_id, win, nonce) values (p_device, p_win, p_nonce);
  return true;
exception when unique_violation then
  return false;      -- only this insert is undone; nothing else happens in this function
end $$;

-- Backup code K7P4Q-42X: active devices for a member code (the Edge Function tries each secret).
create or replace function public.svc_backup_devices(p_member_code text)
returns table (device_id uuid, user_id uuid)
language sql stable security definer set search_path = '' as $$
  select d.id, d.user_id
  from public.profiles p join public.student_devices d on d.user_id = p.id and d.revoked_at is null
  where p.member_code = upper(p_member_code) and p.status = 'active'
$$;

-- ============================================================
-- 12. Scan sessions (Business app, §7.4 and §7.6)
--     One verified scan → up to 10 actions in 2 minutes without rescanning.
-- ============================================================

-- What the staff screen offers after scanning this student at this branch.
create or replace function private.scan_options(p_student uuid, p_branch uuid, p_offer uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'offer_id', o.id, 'title', o.title,
               'blocked_reason', private.offer_block_reason(p_student, o.id, p_branch)) order by o.title)
      from public.offers o join public.offer_branches ob on ob.offer_id = o.id and ob.branch_id = p_branch
      where o.deleted_at is null and not o.is_online
        and o.check_method in ('swipe', 'offer_scan')
        and o.status in ('live', 'scheduled', 'sold_out')
        and (p_offer is null or o.id = p_offer)), '[]'::jsonb),
    'cards', case when private.loyalty_active((select b.business_id from public.branches b where b.id = p_branch))
                  then coalesce((
      select jsonb_agg(jsonb_build_object(
               'template_id', t.id, 'title', t.title, 'reward', t.reward_text,
               'required', t.stamps_required,
               'eligible', t.audience = 'everyone' or private.user_is_verified(p_student),
               'cards', private.cards_payload(p_student, t.id)))
      from public.punch_card_templates t
      where t.status = 'live' and t.deleted_at is null
        and p_branch = any (private.template_branch_ids(t.id))), '[]'::jsonb)
                  else '[]'::jsonb end,
    -- D31 / BA-13: full cards frozen by Loyalty OFF that staff must still honour
    -- (until reward_grace_until), shown even while punch cards are switched off.
    'grace_rewards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'card_id', c.id, 'template_id', t.id, 'title', t.title, 'reward', t.reward_text,
               'reward_grace_until', c.reward_grace_until) order by c.reward_grace_until)
      from public.punch_cards c
      join public.punch_card_templates t on t.id = c.template_id
      join public.businesses b on b.id = c.business_id
      where c.user_id = p_student and c.status = 'frozen' and c.status_before_freeze = 'reward_ready'
        and c.reward_grace_until >= now()
        and b.status = 'approved' and b.deleted_at is null
        and p_branch = any (private.template_branch_ids(t.id))), '[]'::jsonb))
$$;

create or replace function public.svc_open_scan_session(
  p_scanner uuid, p_branch uuid, p_student uuid, p_token_type char(1), p_offer uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_dev   public.staff_devices;
  v_biz   uuid;
  v_id    uuid;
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
  returning id into v_id;

  return jsonb_build_object(
    'session_id', v_id,
    'student', jsonb_build_object('first_name', p.first_name, 'tier', p.tier, 'university', v_uni),  -- no photo (D04)
    'options', private.scan_options(p_student, p_branch, p_offer));
end $$;

-- Validates and consumes one action from a session.
create or replace function private.use_scan_session(p_session uuid, p_scanner uuid)
returns private.scan_sessions language plpgsql volatile security definer set search_path = '' as $$
declare s private.scan_sessions;
begin
  select * into s from private.scan_sessions where id = p_session for update;
  if not found or s.expires_at < now() then perform private.fail('session_expired'); end if;
  if s.scanner_auth_id <> p_scanner then perform private.fail('not_allowed'); end if;
  if s.actions_used >= private.setting_num('scan.max_actions', 10) then perform private.fail('session_exhausted'); end if;
  if s.staff_device_id is not null and not exists (
       select 1 from public.staff_devices sd where sd.id = s.staff_device_id and sd.revoked_at is null) then
    perform private.fail('device_not_linked');            -- revoked mid-session
  end if;
  update private.scan_sessions set actions_used = actions_used + 1 where id = p_session;
  return s;
end $$;

-- Thin wrappers so the scan-action Edge Function stays simple.
create or replace function public.svc_scan_redeem(p_session uuid, p_scanner uuid, p_offer uuid, p_idem text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s private.scan_sessions := private.use_scan_session(p_session, p_scanner);
begin
  if s.token_type = 'O' and s.offer_id <> p_offer then perform private.fail('offer_mismatch'); end if;
  return public.redeem_offer(
    s.student_id, p_offer, s.branch_id,
    case when s.token_type = 'O' then 'offer_scan' else 'id_scan' end::public.redemption_method,
    p_idem, 'not_applicable', null, null,
    s.staff_device_id, case when s.staff_device_id is null then p_scanner end);
end $$;

create or replace function public.svc_scan_stamp(p_session uuid, p_scanner uuid, p_template uuid, p_count int, p_action_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s private.scan_sessions := private.use_scan_session(p_session, p_scanner);
begin
  if s.token_type = 'O' then perform private.fail('use_id_qr'); end if;   -- stamps need the ID QR / backup code
  return public.add_stamps(s.student_id, p_template, p_count, s.branch_id, s.staff_device_id, p_scanner, p_action_id);
end $$;

create or replace function public.svc_scan_reward(p_session uuid, p_scanner uuid, p_card uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare s private.scan_sessions := private.use_scan_session(p_session, p_scanner);
begin
  if s.token_type = 'O' then perform private.fail('use_id_qr'); end if;
  if not exists (select 1 from public.punch_cards c where c.id = p_card and c.user_id = s.student_id) then
    perform private.fail('not_found');
  end if;
  return public.redeem_reward(p_card, s.branch_id, s.staff_device_id, p_scanner);
end $$;

-- ============================================================
-- 13. Grants: service_role only
-- Supabase grants EXECUTE on new public functions to anon/authenticated by
-- default, so revoke explicitly. ⚠️ Re-run this block for any new svc_ function.
-- ============================================================
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and (p.proname like 'svc\_%'
           or p.proname in ('redeem_offer', 'reveal_code', 'add_stamps', 'redeem_reward',
                            'correct_stamps', 'undo_action'))
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
