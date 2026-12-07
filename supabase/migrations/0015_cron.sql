-- Imported from STUCO P1 database design, Part 5a (named 0014_cron in the design docs; inactive_warned_at made "if not exists").
-- ============================================================
-- 0014 · Scheduled jobs (pg_cron)
-- Every job runs through private.run_job(), which records a heartbeat and
-- rolls back only that job if it fails. All schedules are UTC.
-- ============================================================

alter table public.profiles add column if not exists inactive_warned_at timestamptz;   -- D50 inactive accounts

-- ---------- Infrastructure ----------

create or replace function private.heartbeat(p_job text, p_status text, p_details jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into private.job_heartbeats (job, last_run_at, last_status, details)
  values (p_job, now(), p_status, p_details)
  on conflict (job) do update
    set last_run_at = excluded.last_run_at, last_status = excluded.last_status, details = excluded.details
$$;

-- Server-side flag check (public.feature_flags mirror, 0010).
create or replace function private.flag_on(p_key text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select f.enabled from public.feature_flags f where f.key = p_key), false)
$$;

-- POST to an Edge Function. Asynchronous: pg_net sends after commit and the
-- result lands in net._http_response. The Edge Function checks x-cron-secret.
-- ⚠️ Verify: pg_net functions live in schema "net" whatever schema the extension was created in.
create or replace function private.call_edge(p_function text, p_body jsonb default '{}'::jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_url    text := private.vault_secret('edge_base_url');      -- e.g. https://<ref>.supabase.co/functions/v1
  v_secret text := private.vault_secret('cron_shared_secret');
begin
  if v_url is null or v_secret is null then
    raise exception 'Vault secrets edge_base_url / cron_shared_secret are missing';
  end if;
  return net.http_post(
    url                  := v_url || '/' || p_function,
    body                 := coalesce(p_body, '{}'::jsonb),
    headers              := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 10000);
end $$;

-- Runs private.job_<name>(). The inner BEGIN/EXCEPTION makes the job a
-- sub-transaction: on error only its changes are undone and the failure is recorded.
create or replace function private.run_job(p_job text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_res jsonb;
begin
  begin
    execute format('select private.%I()', 'job_' || p_job) into v_res;
    perform private.heartbeat(p_job, 'ok', v_res);
  exception when others then
    perform private.heartbeat(p_job, 'error', jsonb_build_object('error', sqlerrm, 'state', sqlstate));
    raise warning 'job % failed: %', p_job, sqlerrm;
  end;
end $$;

-- ============================================================
-- Offers and events lifecycle
-- ============================================================

-- Every minute: scheduled → live once starts_at passes (approved content only).
create or replace function private.job_offers_go_live()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; v_o int := 0; v_e int := 0;
begin
  perform set_config('stuco.actor_type', 'system', true);
  for r in
    update public.offers set status = 'live'
     where status = 'scheduled' and starts_at <= now()
       and (ends_at is null or ends_at > now()) and deleted_at is null
    returning id, business_id
  loop
    v_o := v_o + 1;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'offer.go_live', 'public.offers', r.id::text, jsonb_build_object('status', 'live'));
    perform private.broadcast('stock:offer:' || r.id, 'status', jsonb_build_object('status', 'live'), false);
    perform private.broadcast('biz:' || r.business_id, 'offer_status_changed', jsonb_build_object('id', r.id, 'status', 'live'));
  end loop;

  update public.events set status = 'live'
   where status = 'scheduled' and starts_at <= now() and ends_at > now() and deleted_at is null;
  get diagnostics v_e = row_count;
  return jsonb_build_object('offers', v_o, 'events', v_e);
end $$;

-- Every 5 min: anything past its end date → ended (including paused offers).
create or replace function private.job_offers_end()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_o int; v_e int;
begin
  perform set_config('stuco.actor_type', 'system', true);
  with x as (
    update public.offers set status = 'ended'
     where status in ('scheduled', 'live', 'sold_out', 'paused') and ends_at <= now() and deleted_at is null
    returning id)
  insert into public.audit_log (actor_type, action, entity, entity_id, after)
  select 'system', 'offer.ended', 'public.offers', x.id::text, '{"status":"ended"}'::jsonb from x;
  get diagnostics v_o = row_count;

  update public.events set status = 'ended'
   where status in ('scheduled', 'live') and ends_at <= now() and deleted_at is null;
  get diagnostics v_e = row_count;
  return jsonb_build_object('offers', v_o, 'events', v_e);
end $$;

-- Every 15 min: 7-day popularity for feed ranking (needs the unique index from 0010).
create or replace function private.job_refresh_popularity()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  refresh materialized view concurrently public.mv_offer_popularity_7d;
  return '{}'::jsonb;
end $$;

-- ============================================================
-- Short-lived data
-- ============================================================

-- Every 5 min: tokens, sessions, idempotency keys, rate-limit windows, location samples.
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
  delete from private.fp_reservations where consumed_at is null and expires_at < now() - interval '1 day';
  -- D06/D50: sign-up device hash kept for the 30-day window + 1 day.
  delete from private.installation_signups
   where created_at < now() - make_interval(days => private.setting_num('device.install_hash_retention_days', 31)::int);
  -- D50: raw swipe coordinates kept for 24 h at most.
  delete from private.location_samples where created_at < now() - make_interval(hours => v_loc_h);
  get diagnostics n = row_count; v := v || jsonb_build_object('location_samples', n);
  return v;
end $$;

-- Daily: daily counters are only needed for "today" (branch local date).
create or replace function private.job_daily_counter_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  delete from public.offer_daily_counters where local_date < current_date - 3;
  get diagnostics n = row_count;
  return jsonb_build_object('deleted', n);
end $$;

-- Every minute: wake the notify Edge Function only when there is work.
create or replace function private.job_notify_kick()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from private.message_queue where status = 'queued' and not_before <= now()) then
    perform private.call_edge('notify', '{}'::jsonb);
    return '{"kicked":true}'::jsonb;
  end if;
  return '{"kicked":false}'::jsonb;
end $$;

-- ============================================================
-- Fraud flags (INF-35, INF-44). Flags only; people review them.
-- Each flag type is written at most once per subject per 24 h.
-- ============================================================
create or replace function private.job_fraud_flags()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_stamps  int := private.setting_num('fraud.stamps_per_device_hour', 60)::int;
  c_signups int := private.setting_num('fraud.partner_signups_hour', 50)::int;
  v_dev int; v_hours int; v_share int; v_partner int;
begin
  -- 1. A staff device stamping unusually often.
  with f as (
    select s.device_id, count(*) as n from public.stamps s
    where s.created_at > now() - interval '1 hour' and s.kind = 'scan' and s.device_id is not null
    group by s.device_id having count(*) > c_stamps
  ), ins as (
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    select 'system', 'fraud.stamps_device', 'public.staff_devices', f.device_id::text, jsonb_build_object('stamps_1h', f.n)
    from f where not exists (select 1 from public.audit_log a where a.action = 'fraud.stamps_device'
                             and a.entity_id = f.device_id::text and a.at > now() - interval '24 hours')
    returning 1)
  select count(*) into v_dev from ins;

  -- 2. Stamps outside the branch's opening hours.
  with f as (
    select s.branch_id, count(*) as n from public.stamps s
    join public.branches b on b.id = s.branch_id
    where s.created_at > now() - interval '1 hour' and s.kind = 'scan' and s.reversed_at is null
      and b.opening_hours <> '{}'::jsonb
      and not private.offer_valid_at('[]'::jsonb, b.opening_hours, b.holiday_closures, s.created_at at time zone b.timezone)
    group by s.branch_id
  ), ins as (
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    select 'system', 'fraud.stamps_closed_hours', 'public.branches', f.branch_id::text, jsonb_build_object('stamps_1h', f.n)
    from f where not exists (select 1 from public.audit_log a where a.action = 'fraud.stamps_closed_hours'
                             and a.entity_id = f.branch_id::text and a.at > now() - interval '24 hours')
    returning 1)
  select count(*) into v_hours from ins;

  -- 3. Possible account sharing: in-store redemptions in two cities within 60 min.
  with f as (
    select distinct r1.user_id from public.redemptions r1
    join public.branches b1 on b1.id = r1.branch_id
    join public.redemptions r2 on r2.user_id = r1.user_id and r2.id <> r1.id
     and r2.created_at between r1.created_at - interval '60 minutes' and r1.created_at
    join public.branches b2 on b2.id = r2.branch_id
    where r1.created_at > now() - interval '1 hour' and r1.user_id is not null
      and b1.city_id is distinct from b2.city_id
  ), ins as (
    insert into public.audit_log (actor_type, action, entity, entity_id)
    select 'system', 'fraud.account_sharing', 'public.profiles', f.user_id::text
    from f where not exists (select 1 from public.audit_log a where a.action = 'fraud.account_sharing'
                             and a.entity_id = f.user_id::text and a.at > now() - interval '24 hours')
    returning 1)
  select count(*) into v_share from ins;

  -- 4. Partner sign-up spike: flag that hour's referrals (their earnings will be held).
  with spikes as (
    select r.partner_id from public.referrals r
    where r.signed_up_at > now() - interval '1 hour'
    group by r.partner_id having count(*) > c_signups
  ), upd as (
    update public.referrals r set fraud_flag = true, fraud_reason = 'signup_spike'
    from spikes s
    where r.partner_id = s.partner_id and r.signed_up_at > now() - interval '1 hour' and not r.fraud_flag
    returning r.partner_id)
  select count(distinct partner_id) into v_partner from upd;

  if v_dev + v_hours + v_share + v_partner > 0 then
    perform private.broadcast('admin:queue', 'fraud_flags',
      jsonb_build_object('devices', v_dev, 'closed_hours', v_hours, 'sharing', v_share, 'partners', v_partner));
  end if;
  return jsonb_build_object('devices', v_dev, 'closed_hours', v_hours, 'sharing', v_share, 'partners', v_partner);
end $$;

-- ============================================================
-- Cases (D48): business reminders at 24 h and 44 h, escalation at 48 h,
-- high-priority cases flagged to admins after 4 h without an admin.
-- ============================================================
create or replace function private.job_case_deadlines()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_high int := private.setting_num('cases.high_priority_hours', 4)::int;
  r record; v_24 int := 0; v_44 int := 0; v_esc int := 0; v_sla int := 0;
begin
  for r in
    update public.cases set business_reminded_24h_at = now()
     where status not in ('resolved', 'closed') and business_replied_at is null
       and business_reminded_24h_at is null and business_notified_at <= now() - interval '24 hours'
    returning id, business_id
  loop
    v_24 := v_24 + 1;
    perform private.enqueue_many('case.business_reminder', private.case_recipients(r.id), r.business_id,
      jsonb_build_object('case_id', r.id, 'hours_left', 24), 'case_rem24:' || r.id);
  end loop;

  for r in
    update public.cases set business_reminded_44h_at = now()
     where status not in ('resolved', 'closed') and business_replied_at is null
       and business_reminded_44h_at is null and business_notified_at <= now() - interval '44 hours'
    returning id, business_id
  loop
    v_44 := v_44 + 1;
    perform private.enqueue_many('case.business_reminder', private.case_recipients(r.id), r.business_id,
      jsonb_build_object('case_id', r.id, 'hours_left', 4), 'case_rem44:' || r.id);
  end loop;

  -- No reply by the deadline: admins can pause the offer (F08).
  for r in
    update public.cases set escalated_at = now()
     where status not in ('resolved', 'closed') and business_replied_at is null
       and escalated_at is null and business_deadline_at <= now()
    returning id
  loop
    v_esc := v_esc + 1;
    perform private.broadcast('admin:queue', 'case_escalated', jsonb_build_object('case_id', r.id));
  end loop;

  -- High priority ("store refused") without an admin after 4 h. Clock hours in P1;
  -- working-hours calculation can come later.
  for r in
    select c.id from public.cases c
    where c.priority = 'high' and c.status = 'received' and c.assigned_admin is null
      and c.created_at <= now() - make_interval(hours => c_high)
      and not exists (select 1 from public.audit_log a where a.action = 'case.sla_breach' and a.entity_id = c.id::text)
  loop
    v_sla := v_sla + 1;
    insert into public.audit_log (actor_type, action, entity, entity_id) values ('system', 'case.sla_breach', 'public.cases', r.id::text);
    perform private.broadcast('admin:queue', 'case_sla_breach', jsonb_build_object('case_id', r.id));
  end loop;

  return jsonb_build_object('reminded_24h', v_24, 'reminded_44h', v_44, 'escalated', v_esc, 'sla_breach', v_sla);
end $$;

-- ============================================================
-- Verification (D02)
-- ============================================================

-- Daily: expired verifications → Alumni (J1). The app shows the graduation prompt.
create or replace function private.job_verification_expiry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  perform set_config('stuco.actor_type', 'system', true);
  for r in
    update public.verifications set status = 'expired'
     where status = 'verified' and expires_at <= now()
    returning id, user_id
  loop
    if not private.user_is_verified(r.user_id) then
      n := n + 1;
      update public.profiles set tier = 'alumni' where id = r.user_id and tier = 'verified_student';
      perform private.enqueue('verify.result', r.user_id, null,
        jsonb_build_object('result', 'expired'), 'verify.expired:' || r.id);
    end if;
  end loop;
  return jsonb_build_object('expired', n);
end $$;

-- Daily (P1b, behind flag verify_reminders): reminders 30, 7 and 1 day before expiry.
create or replace function private.job_verification_reminders()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  if not private.flag_on('verify_reminders') then return '{"skipped":"flag_off"}'::jsonb; end if;
  for r in
    select v.id, v.user_id, d.days
    from public.verifications v
    cross join unnest(array[30, 7, 1]) as d(days)
    where v.status = 'verified' and v.expires_at::date = current_date + d.days
  loop
    n := n + 1;
    perform private.enqueue('verify.reminder', r.user_id, null,
      jsonb_build_object('days_left', r.days, 'verification_id', r.id), 'verify.remind:' || r.id || ':' || r.days);
  end loop;
  return jsonb_build_object('queued', n);
end $$;

-- ============================================================
-- Punch cards
-- ============================================================

-- Daily: reverse expired stamps on ACTIVE cards (full cards keep their reward),
-- then recount those cards in a second statement so the count sees the reversals.
create or replace function private.job_stamp_expiry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_cards uuid[]; n int;
begin
  with exp as (
    update public.stamps s set reversed_at = now()
      from public.punch_cards c
     where c.id = s.card_id and c.status = 'active'
       and s.expires_at <= now() and s.reversed_at is null and s.delta = 1
    returning s.card_id)
  select coalesce(array_agg(distinct card_id), '{}') into v_cards from exp;

  update public.punch_cards pc
     set stamps_count = greatest((select coalesce(sum(st.delta), 0) from public.stamps st
                                  where st.card_id = pc.id and st.reversed_at is null), 0)
   where pc.id = any (v_cards);
  get diagnostics n = row_count;
  return jsonb_build_object('cards_recounted', n);
end $$;

-- Daily: cards frozen (Loyalty off) for more than 12 months expire (D31).
create or replace function private.job_frozen_cards_expiry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  update public.punch_cards set status = 'expired'
   where status = 'frozen'
     and frozen_at < now() - make_interval(months => private.setting_num('loyalty.freeze_restore_months', 12)::int);
  get diagnostics n = row_count;
  return jsonb_build_object('expired', n);
end $$;

-- ============================================================
-- Billing
-- ============================================================

-- Daily 07:00 UTC (08:00 UK summer): renewal reminders 30 and 7 days before (D30).
create or replace function private.job_renewal_reminders()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; v30 int := 0; v7 int := 0;
begin
  for r in
    update public.subscriptions set renewal_reminded_30d_at = now()
     where status = 'active' and not cancel_at_period_end and renewal_reminded_30d_at is null
       and current_period_end between now() and now() + interval '30 days'
    returning id, business_id, current_period_end
  loop
    v30 := v30 + 1;
    perform private.enqueue_many('billing.renewal_reminder', private.business_owner_ids(r.business_id), r.business_id,
      jsonb_build_object('subscription_id', r.id, 'renews_at', r.current_period_end, 'days', 30),
      'renew30:' || r.id || ':' || r.current_period_end::date);
  end loop;

  for r in
    update public.subscriptions set renewal_reminded_7d_at = now()
     where status = 'active' and not cancel_at_period_end and renewal_reminded_7d_at is null
       and current_period_end between now() and now() + interval '7 days'
    returning id, business_id, current_period_end
  loop
    v7 := v7 + 1;
    perform private.enqueue_many('billing.renewal_reminder', private.business_owner_ids(r.business_id), r.business_id,
      jsonb_build_object('subscription_id', r.id, 'renews_at', r.current_period_end, 'days', 7),
      'renew7:' || r.id || ':' || r.current_period_end::date);
  end loop;
  -- The stripe-webhook Edge Function clears both columns when a new period starts.
  return jsonb_build_object('reminded_30d', v30, 'reminded_7d', v7);
end $$;

-- Daily: Stripe schedule safety net (Loyalty toggle, location count) in the Edge Function.
create or replace function private.job_billing_phase_sync()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.subscriptions
             where status = 'active' and current_period_end between now() and now() + interval '8 days') then
    perform private.call_edge('cron-dispatch', '{"job":"billing_phase_sync"}'::jsonb);
    return '{"dispatched":true}'::jsonb;
  end if;
  return '{"dispatched":false}'::jsonb;
end $$;

-- Daily: Student Guarantee (D29, J3). Missed → Edge Function adds the free months in Stripe.
create or replace function private.job_guarantee_check()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c record; v_target int; v_count int; v_missed int := 0; v_met int := 0;
begin
  for c in
    select * from public.cities
    where status = 'live' and guarantee_deadline <= now() and guarantee_applied_at is null
    for update
  loop
    v_target := coalesce(c.guarantee_target,
      least(private.setting_num('guarantee.students', 2000)::int,
            ceil(coalesce(c.student_population, 25000) * private.setting_num('guarantee.pct', 8) / 100)::int));

    -- Verified students whose university is in this city, verification still valid.
    select count(distinct p.id) into v_count
    from public.profiles p
    join public.universities u on u.id = p.university_id and u.city_id = c.id
    join public.verifications v on v.user_id = p.id and v.status = 'verified'
                               and (v.expires_at is null or v.expires_at > now())
    where p.status = 'active';

    update public.cities set guarantee_applied_at = now() where id = c.id;
    insert into public.audit_log (actor_type, action, entity, entity_id, after)
    values ('system', 'guarantee.checked', 'public.cities', c.id::text,
            jsonb_build_object('target', v_target, 'verified', v_count, 'met', v_count >= v_target));

    if v_count < v_target then
      v_missed := v_missed + 1;
      perform private.call_edge('cron-dispatch', jsonb_build_object('job', 'guarantee_extend', 'city_id', c.id));
    else
      v_met := v_met + 1;
    end if;
  end loop;
  return jsonb_build_object('missed', v_missed, 'met', v_met);
end $$;

-- ============================================================
-- Partners (D36–D39)
-- ============================================================

-- Budget left in a city: 30% of money actually received (J2) minus earnings
-- already released or paid. P1 is GBP only; P3 needs per-currency budgets.
create or replace function private.city_partner_budget_left(p_city uuid)
returns int language sql stable security definer set search_path = '' as $$
  select (floor((
            coalesce((select sum(i.amount_paid_minor) from public.invoices i
                      where i.city_id = p_city and i.status = 'paid'), 0)
          + coalesce((select sum(a.commission_minor) from public.affiliate_clicks a
                      where a.city_id = p_city and a.commission_status = 'approved'), 0)
         ) * private.setting_num('partner.budget_pct', 30) / 100)
         + private.setting_num('partner.founder_topup_minor', 0)          -- D39: 0
         - coalesce((select sum(e.amount_minor) from public.partner_earnings e
                     where e.city_id = p_city and e.status in ('available', 'paid')), 0))::int
$$;

-- Daily: release earnings after the 14-day hold, oldest first, while budget lasts.
-- Earnings held for budget are retried every day.
create or replace function private.job_partner_hold_release()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare e record; v_rel int := 0; v_budget int := 0; v_fraud int := 0;
begin
  for e in
    select pe.* from public.partner_earnings pe
    where pe.hold_until <= now()
      and (pe.status = 'pending' or (pe.status = 'held' and pe.held_reason = 'budget'))
    order by pe.created_at
    for update skip locked
  loop
    if exists (select 1 from public.referrals r where r.id = e.referral_id and r.fraud_flag) then
      update public.partner_earnings set status = 'held', held_reason = 'fraud_review' where id = e.id;
      v_fraud := v_fraud + 1;
    elsif e.city_id is null then
      update public.partner_earnings set status = 'held', held_reason = 'manual' where id = e.id;
    elsif private.city_partner_budget_left(e.city_id) >= e.amount_minor then
      update public.partner_earnings
         set status = 'available', held_reason = null, released_at = now() where id = e.id;
      v_rel := v_rel + 1;
    else
      update public.partner_earnings set status = 'held', held_reason = 'budget' where id = e.id;
      v_budget := v_budget + 1;
    end if;
  end loop;
  return jsonb_build_object('released', v_rel, 'held_budget', v_budget, 'held_fraud', v_fraud);
end $$;

-- 1st of the month: group available earnings into payouts once ≥ £10 (D38).
-- Admins pay manually and mark them paid (which sets the earnings to 'paid').
create or replace function private.job_partner_payout_prepare()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  with sums as (
    select pe.partner_id, sum(pe.amount_minor) as total
    from public.partner_earnings pe
    join public.partners p on p.id = pe.partner_id and p.status in ('active', 'paused')
    where pe.status = 'available' and pe.payout_id is null
    group by pe.partner_id
    having sum(pe.amount_minor) >= private.setting_num('partner.payout_min_minor', 1000)
  ), ins as (
    insert into public.partner_payouts (partner_id, period, amount_minor)
    select partner_id, date_trunc('month', now())::date, total from sums
    on conflict (partner_id, period) do nothing
    returning id, partner_id
  )
  update public.partner_earnings pe set payout_id = ins.id
    from ins
   where pe.partner_id = ins.partner_id and pe.status = 'available' and pe.payout_id is null;
  get diagnostics n = row_count;
  return jsonb_build_object('earnings_grouped', n);
end $$;

-- Daily 04:15 (D38a, INF-47): decouple referred students from partners once the
-- link is no longer needed — both 5p milestones settled past the 14-day hold
-- (and no fraud flag), or 12 months after sign-up, whichever comes first.
-- Aggregate counts, bonuses and the 6-year payout records stay intact.
create or replace function private.job_partner_referral_decouple()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m_max int := private.setting_num('partner.decouple_max_months', 12)::int;
  v_ids uuid[]; v_profiles int; v_refs int;
begin
  perform set_config('stuco.actor_type', 'system', true);

  select coalesce(array_agg(x.id), '{}') into v_ids from (
    select r.id from public.referrals r
    where r.user_id is not null
      and (r.signed_up_at < now() - make_interval(months => m_max)
           or (r.fraud_flag = false
               and exists (select 1 from public.partner_earnings e
                           where e.referral_id = r.id and e.kind = 'verification'
                             and e.status in ('available', 'paid', 'rejected', 'expired_converted'))
               and exists (select 1 from public.partner_earnings e
                           where e.referral_id = r.id and e.kind = 'first_redemption'
                             and e.status in ('available', 'paid', 'rejected', 'expired_converted'))))
    for update of r skip locked) x;

  update public.profiles p set partner_id = null
    from public.referrals r
   where r.id = any(v_ids) and p.id = r.user_id and p.partner_id is not null;
  get diagnostics v_profiles = row_count;

  update public.referrals set user_id = null, decoupled_at = now()
   where id = any(v_ids);
  get diagnostics v_refs = row_count;

  return jsonb_build_object('referrals_decoupled', v_refs, 'profiles_cleared', v_profiles);
end $$;

-- Daily 04:30 (D39, INF-48): earnings queued for an exhausted budget stay queued
-- for up to 12 months after hold_until. After that cash eligibility expires
-- ('expired_converted') and the partner gets priority non-cash reward eligibility.
create or replace function private.job_partner_budget_expiry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m_max int := private.setting_num('partner.budget_queue_max_months', 12)::int;
  v_partners uuid[]; v_earn int; v_part int;
begin
  perform set_config('stuco.actor_type', 'system', true);

  with x as (
    update public.partner_earnings
       set status = 'expired_converted', converted_at = now()
     where status = 'held' and held_reason = 'budget'
       and hold_until < now() - make_interval(months => m_max)
    returning partner_id)
  select count(*)::int, coalesce(array_agg(distinct x.partner_id), '{}')
    into v_earn, v_partners from x;

  update public.partners set priority_noncash_reward = true
   where id = any(v_partners) and priority_noncash_reward = false;
  get diagnostics v_part = row_count;

  return jsonb_build_object('earnings_converted', v_earn, 'partners_flagged', v_part);
end $$;

-- ============================================================
-- Retention and accounts (D05, D50). Detailed notes in Part 5b.
-- ============================================================

-- Daily 03:30. Storage files (case photos, rejected ID photos) are deleted by
-- cron-dispatch at 03:00, which clears photo_path / id_image_path afterwards.
create or replace function private.job_retention()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m_red   int := private.setting_num('retention.redemptions_anonymise_months', 36)::int;
  m_case  int := private.setting_num('retention.closed_cases_months', 24)::int;
  m_audit int := private.setting_num('retention.audit_months', 24)::int;
  m_inbox int := private.setting_num('retention.inbox_months', 12)::int;
  m_pc    int := private.setting_num('retention.privacy_complaints_months', 24)::int;
  v jsonb := '{}'::jsonb; n int;
begin
  -- Redemptions: keep the business counts, remove the link to the person.
  update public.redemptions
     set user_id = null, idempotency_key = null, one_time_code = null, scanned_by = null,
         distance_m = null, accuracy_m = null, anonymised_at = now()
   where anonymised_at is null and created_at < now() - make_interval(months => m_red);
  get diagnostics n = row_count; v := v || jsonb_build_object('redemptions_anonymised', n);

  update public.affiliate_clicks set user_id = null
   where user_id is not null and created_at < now() - make_interval(months => m_red);

  -- Closed cases older than 24 months, once their photos are gone. Cascades to reports and messages.
  delete from public.cases c
   where c.status in ('resolved', 'closed')
     and coalesce(c.closed_at, c.resolved_at) < now() - make_interval(months => m_case)
     and not exists (select 1 from public.reports r where r.case_id = c.id and r.photo_path is not null);
  get diagnostics n = row_count; v := v || jsonb_build_object('cases_deleted', n);

  -- D50/D58: privacy complaints kept for 24 months after closure.
  delete from public.privacy_complaints pc
   where pc.status = 'closed'
     and coalesce(pc.resolved_at, pc.updated_at) < now() - make_interval(months => m_pc);
  get diagnostics n = row_count; v := v || jsonb_build_object('privacy_complaints_deleted', n);

  delete from public.notifications where created_at < now() - make_interval(months => m_inbox);   -- J4
  delete from private.message_log where sent_at < now() - make_interval(months => m_audit);
  delete from private.message_queue where status in ('sent', 'suppressed', 'failed')
                                      and created_at < now() - interval '30 days';

  -- audit_log is append-only; the trigger allows deletes only with this flag.
  perform set_config('stuco.retention_job', 'on', true);
  delete from public.audit_log where at < now() - make_interval(months => m_audit);
  get diagnostics n = row_count; v := v || jsonb_build_object('audit_deleted', n);
  perform set_config('stuco.retention_job', 'off', true);

  -- Not deleted on purpose (J5): invoices, partner_payouts, partner_earnings, consent_records.
  return v;
end $$;

-- Daily 03:00: storage clean-up first (see job_retention).
create or replace function private.job_retention_storage()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform private.call_edge('cron-dispatch', '{"job":"retention_storage"}'::jsonb);
  return '{"dispatched":true}'::jsonb;
end $$;

-- Daily: accounts in pending_deletion for 7+ days → hard delete via the Auth
-- admin API in the Edge Function (cascades to profile and own rows).
-- The last owner of a live business is skipped, never deleted: ownership must be
-- transferred or the business closed first (private.is_last_owner, 0016; plpgsql
-- so the helper resolves at call time).
create or replace function private.job_account_deletion_finalise()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d_grace int := private.setting_num('account.deletion_grace_days', 7)::int;
  v_ids uuid[]; v_skip int;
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

  if cardinality(v_ids) > 0 then
    perform private.call_edge('cron-dispatch', jsonb_build_object('job', 'account_delete_finalise', 'user_ids', to_jsonb(v_ids)));
  end if;
  return jsonb_build_object('queued', cardinality(v_ids), 'skipped_last_owner', v_skip);
end $$;

-- Daily 08:00 (D58, ADM-73, INF-46): flag privacy complaints still not
-- acknowledged on day 21 of the 30-day acknowledgement window. Follows the
-- admin-alert pattern of job_case_deadlines: one audit_log row per complaint
-- (dedupe) plus a Broadcast to the admin queue. Ids and dates only — no PII.
create or replace function private.job_privacy_complaint_alerts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d_alert int := private.setting_num('privacy_complaints.alert_day', 21)::int;
  r record; v_n int := 0;
begin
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
  end loop;
  return jsonb_build_object('alerted', v_n);
end $$;

-- Weekly: 24 months inactive → warning; still inactive 30 days later → deletion.
create or replace function private.job_inactive_accounts()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m_inactive int := private.setting_num('retention.inactive_months', 24)::int;
  d_grace    int := private.setting_num('retention.inactive_grace_days', 30)::int;
  d_del      int := private.setting_num('account.deletion_grace_days', 7)::int;
  r record; v_warn int := 0; v_back int; v_del int;
begin
  perform set_config('stuco.actor_type', 'system', true);

  -- Came back after the warning → clear it.
  update public.profiles set inactive_warned_at = null
   where inactive_warned_at is not null and last_active_at > inactive_warned_at;
  get diagnostics v_back = row_count;

  for r in
    update public.profiles set inactive_warned_at = now()
     where status = 'active' and inactive_warned_at is null
       and coalesce(last_active_at, created_at) < now() - make_interval(months => m_inactive)
    returning id
  loop
    v_warn := v_warn + 1;
    perform private.enqueue('account.inactive_warning', r.id, null,
      jsonb_build_object('delete_after_days', d_grace), 'inactive:' || r.id);
  end loop;

  -- Backdate the request by the normal grace so the finalise job picks them up
  -- next run (they already had 30 days' notice).
  update public.profiles
     set status = 'pending_deletion', deletion_requested_at = now() - make_interval(days => d_del)
   where status = 'active' and inactive_warned_at <= now() - make_interval(days => d_grace)
     and coalesce(last_active_at, created_at) < inactive_warned_at;
  get diagnostics v_del = row_count;

  return jsonb_build_object('warned', v_warn, 'returned', v_back, 'scheduled_for_deletion', v_del);
end $$;

-- ============================================================
-- Schedules (UTC). Re-running this migration replaces existing jobs.
-- ============================================================
do $$
declare
  j record;
begin
  for j in
    select * from (values
      ('offers_go_live',            '* * * * *'),
      ('notify_kick',               '* * * * *'),
      ('offers_end',                '*/5 * * * *'),
      ('purge_ephemeral',           '*/5 * * * *'),
      ('refresh_popularity',        '*/15 * * * *'),
      ('case_deadlines',            '*/15 * * * *'),
      ('fraud_flags',               '7 * * * *'),
      ('daily_counter_cleanup',     '20 0 * * *'),
      ('verification_expiry',       '0 1 * * *'),
      ('stamp_expiry',              '15 1 * * *'),
      ('billing_phase_sync',        '0 2 * * *'),
      ('retention_storage',         '0 3 * * *'),
      ('guarantee_check',           '10 3 * * *'),
      ('retention',                 '30 3 * * *'),
      ('account_deletion_finalise', '45 3 * * *'),
      ('partner_hold_release',      '0 4 * * *'),
      ('partner_referral_decouple', '15 4 * * *'),
      ('partner_budget_expiry',     '30 4 * * *'),
      ('frozen_cards_expiry',       '30 4 * * *'),
      ('partner_payout_prepare',    '0 5 1 * *'),
      ('inactive_accounts',         '0 5 * * 1'),
      ('renewal_reminders',         '0 7 * * *'),
      ('verification_reminders',    '5 7 * * *'),
      ('privacy_complaint_alerts',  '0 8 * * *')
    ) as t(name, sched)
  loop
    if exists (select 1 from cron.job where jobname = 'stuco_' || j.name) then
      perform cron.unschedule('stuco_' || j.name);
    end if;
    perform cron.schedule('stuco_' || j.name, j.sched, format('select private.run_job(%L)', j.name));
  end loop;
end $$;

-- Job functions and helpers are never callable by clients.
revoke execute on function private.run_job(text), private.call_edge(text, jsonb),
  private.heartbeat(text, text, jsonb), private.city_partner_budget_left(uuid)
from public, anon, authenticated;
