-- Stage E (2026-12-07). Not in the design documents: written for the Edge Function harness.
-- ============================================================
-- 0020 · Edge harness: idempotency store helpers, health check,
--        per-user idempotent replay in redeem_offer and add_stamps
-- Every public function here is service_role-only (grants at the bottom).
-- 0001–0019 are immutable from Stage E onwards; this file changes behaviour by
-- re-creating functions and replacing one index, never by editing earlier files.
-- ============================================================

-- ============================================================
-- 1. Edge idempotency store (API Part 1 §1.3, §1.6)
-- The Edge layer stores (key, endpoint) → status_code, response for 48 h. A replay with the
-- same key and the same body returns the stored response (meta.replayed = true); the same key
-- with a different body, or a key stored by another user, is 409 idempotency_conflict
-- (Part 1 §2.1). The comparison is on a SHA-256 hex of the normalised request body.
-- ============================================================
alter table private.idempotency_keys add column if not exists request_hash text;
alter table private.idempotency_keys drop constraint if exists idempotency_keys_request_hash_hex;
alter table private.idempotency_keys add constraint idempotency_keys_request_hash_hex
  check (request_hash is null or request_hash ~ '^[0-9a-f]{64}$');

-- Looks a key up for p_user. Null when absent or older than 48 h (the purge job in 0015
-- runs every 5 minutes, so a row can briefly outlive its window). A key stored by another
-- user returns user_matches = false and never that user's response, status or body hash.
create or replace function public.svc_idempotency_get(p_key text, p_endpoint text, p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare k private.idempotency_keys;
begin
  -- Part 1 §1.3: Idempotency-Key is 16–128 characters.
  if p_key is null or pg_catalog.length(p_key) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;

  select * into k from private.idempotency_keys ik
  where ik.key = p_key and ik.endpoint = p_endpoint
    and ik.created_at >= pg_catalog.now() - interval '48 hours';
  if not found then return null; end if;

  if k.user_id is distinct from p_user then
    return pg_catalog.jsonb_build_object(
      'user_matches', false, 'status_code', null, 'response', null,
      'request_hash', null, 'created_at', k.created_at);
  end if;

  return pg_catalog.jsonb_build_object(
    'user_matches', true, 'status_code', k.status_code, 'response', k.response,
    'request_hash', k.request_hash, 'created_at', k.created_at);
end $$;

-- Stores the first response for a key. True when stored; false when a live row for
-- (key, endpoint) already exists (first writer wins, nothing is overwritten). An expired
-- row the purge job has not reached yet is removed first so the key can be stored again.
create or replace function public.svc_idempotency_put(
  p_key text, p_endpoint text, p_user uuid, p_request_hash text, p_status_code int, p_response jsonb)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare v_n int;
begin
  if p_key is null or pg_catalog.length(p_key) not between 16 and 128 then
    perform private.fail('idempotency_key_required');
  end if;

  delete from private.idempotency_keys ik
  where ik.key = p_key and ik.endpoint = p_endpoint
    and ik.created_at < pg_catalog.now() - interval '48 hours';

  insert into private.idempotency_keys (key, endpoint, user_id, request_hash, status_code, response)
  values (p_key, p_endpoint, p_user, p_request_hash, p_status_code::smallint, p_response)
  on conflict (key, endpoint) do nothing;
  get diagnostics v_n = row_count;
  return v_n = 1;
end $$;

-- ============================================================
-- 2. Health check (API Appendix A2, Part 1 §1.12)
-- Presence of the six Vault secrets (names only, never values; list from
-- migrations/README.md §3) and the maintenance switch (app_config.maintenance_mode →
-- 503 maintenance with the configured message).
-- ============================================================
create or replace function public.svc_health()
returns jsonb language sql stable security definer set search_path = '' as $$
  select pg_catalog.jsonb_build_object(
    'db', true,
    'server_time', pg_catalog.now(),
    'vault', (
      select pg_catalog.jsonb_object_agg(n.name, exists (select 1 from vault.secrets s where s.name = n.name))
      from pg_catalog.unnest(array['qr_master_key', 'partner_details_key', 'verification_pepper',
                                   'view_salt', 'edge_base_url', 'cron_shared_secret']) as n(name)),
    'maintenance', pg_catalog.jsonb_build_object(
      'active', exists (select 1 from public.app_config ac where ac.maintenance_mode),
      'apps', coalesce((select pg_catalog.jsonb_agg(ac.app order by ac.app)
                        from public.app_config ac where ac.maintenance_mode), '[]'::jsonb),
      'message', (select ac.maintenance_message from public.app_config ac
                  where ac.maintenance_mode and ac.maintenance_message is not null
                  order by ac.app limit 1)))
$$;

-- ============================================================
-- 3. Security fix: idempotent replay scoped to the student
-- redeem_offer (0013) replayed by idempotency_key alone and redemptions_idem_uq (0006) was
-- global, so a second student sending another student's key got the first student's
-- redemption payload (first name, one-time code). The replay lookup now also requires
-- user_id = p_user, and the unique index is per student. Two students with the same key get
-- two separate redemptions; the same student retrying still gets replayed = true.
-- reveal_code and svc_scan_redeem call redeem_offer by name and inherit the fix; their own
-- lookups are already scoped to the student or the scan session.
-- ============================================================
drop index if exists public.redemptions_idem_uq;
create unique index if not exists redemptions_user_idem_uq
  on public.redemptions (user_id, idempotency_key) where idempotency_key is not null;

-- Latest definition: 0013 §6. Identical apart from the replay lookup (marked 0020).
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
  -- 0020: scoped to this student, so another student's key never returns their payload.
  select id into v_existing from public.redemptions where user_id = p_user and idempotency_key = p_idem;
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


-- add_stamps (0013 §8, latest definition) replayed whenever ANY stamp carried p_action_id,
-- returning the requested student's cards before the device and branch checks ran. An
-- action id now replays only for the same student and template. An action id already used
-- for another student or card is refused with idempotency_conflict (Part 1 §2.1, 409)
-- rather than reused, because undo_action (0016) groups every stamp sharing an action id.
-- A second transaction lock on the action id makes the refusal hold under concurrency.
-- svc_scan_stamp calls add_stamps by name and inherits the fix.
-- Latest definition: 0013 §8. Identical apart from the action-id lock and replay lookup (marked 0020).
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
  -- 0020: also lock the action id, always after the card lock (one fixed order, no deadlock).
  -- Without it two concurrent calls for different students or templates take different card
  -- locks, neither sees the other's uncommitted stamps, and both reuse the same action id.
  perform pg_advisory_xact_lock(hashtextextended('stamp-action:' || p_action_id::text, 42));

  -- Idempotent replay. 0020: only for this student's cards on this template; an action id
  -- already used for another student or card is never replayed or reused.
  if exists (select 1 from public.stamps st join public.punch_cards c on c.id = st.card_id
             where st.action_id = p_action_id and c.user_id = p_user and c.template_id = p_template) then
    return jsonb_build_object('replayed', true, 'cards', private.cards_payload(p_user, p_template));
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


-- ============================================================
-- 4. Grants: service_role only
-- create or replace keeps existing ACLs, but the 0013 / 0017 grant loops are re-run for
-- every function this file creates or re-creates, so the result never depends on that.
-- ============================================================
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('svc_idempotency_get', 'svc_idempotency_put', 'svc_health',
                        'redeem_offer', 'add_stamps')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
