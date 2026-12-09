-- 0024_security_fixes.sql
-- Backend sign-off follow-up (2026-12-09): the five small founder rulings on the questions 0023
-- raised, and the fixes from the independent security and correctness audit of Stage G + 0023.
-- Forward-only: 0001–0023 are immutable. Not yet deployed.
--
-- Sections
--   1  OQ-GAP-117  v_public_offers hides 18+ offers from anyone who is not a signed-in adult (D80)
--   2  OQ-LEG-14   guest waitlist entries no launch reaches are deleted after 365 days (D78)
--   3  OQ-GAP-115  svc_waitlist_join records the optional general-updates opt-in (D78)
--   4  Audit fixes (SF-1 … SF-5), each with a regression test in 18_security_fixes.test.sql
--        SF-1  admin_set_user_status: support cannot act on an admin account or lift a ban
--        SF-2  svc_admin_user_signout: support cannot sign an admin out
--        SF-3  admin_set_plan: withdrawing a Free business's plan exception re-applies Free limits
--        SF-4  partners audit trail never copies a partner's name or expected reach
--        SF-5  branch_address_lock also covers address_line2, town and country_code (D77)
--   5  Grants (one block, every object stated once)
--
-- Rules this file obeys (supabase/CLAUDE.md, ADR-020 §16): `set search_path = ''` on every
-- SECURITY DEFINER function; schema-qualified names; private.fail only with catalogued codes;
-- no SQL broadcasts; no `for all` policies; no private object granted to anon or authenticated;
-- every `svc_*` is service_role only; no `begin` / `commit`.

-- ============================================================
-- 1. OQ-GAP-117 (D80 amended): the CAP Code (D60) does not allow alcohol offers to be advertised
-- to an untargeted audience, and the public web pages read v_public_offers without a session.
-- An 18+ offer is now a row of the view only when the caller is a signed-in adult: an active
-- profile whose server-held date of birth (clients cannot write it, 0022 RF-S5) is at least 18
-- years before today in Europe/London, the same test as private.viewer_ctx(). Guests, anonymous
-- staff-device sessions, under-18s and callers with no date of birth do not see the row, and
-- v_public_offer_branches (which joins this view) drops its branches too. The feed, search and
-- deal-page RPCs already hid these offers the same way, so verified 18+ app feeds are unchanged.
-- The check is inline rather than a call to private.viewer_ctx(), because function calls in a
-- view are checked against the caller and anon holds no EXECUTE on it (supabase/CLAUDE.md §5);
-- the view owner reads profiles, and auth.uid() is executable by every client role.
-- REPLACES public.v_public_offers (latest: 0022_stage_g_support.sql:291). Changes: the age
-- predicate in WHERE. Same columns in the same order.
-- ============================================================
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
  and b.status = 'approved' and b.deleted_at is null
  and (not o.age_18_plus
       or exists (select 1 from public.profiles p
                   where p.id = (select auth.uid())
                     and p.status = 'active'
                     and p.date_of_birth <= ((pg_catalog.now() at time zone 'Europe/London')::date
                                             - interval '18 years')));

comment on view public.v_public_offers is
  'Public catalogue of live offers (0011, 0022). An 18+ offer is listed only to a signed-in adult (server-held date of birth); guests and under-18s never see it (D80 as amended by OQ-GAP-117, D60 CAP Code). redeem_offer and scan still refuse an under-18 with age_restricted.';

-- ============================================================
-- 2. OQ-LEG-14 (D78 amended): a guest entry that no launch ever reaches is deleted 365 days after
-- it was created: the requested place matched no city (city_id null) or the city has no launch
-- date (cities.launch_at null). As with the after-launch rule, an entry whose guest opted in to
-- general STUCO updates and has not withdrawn is kept, and a converted entry (user_id set) is
-- never touched. 365 days is a legal ceiling, not a default: the setting may shorten it but a
-- CHECK and least(…, 365) in the job stop anyone lengthening it (the OQ-IMP-03 pattern).
-- An entry for a city that has a launch date is governed by the after-launch rule only.
-- ============================================================
insert into public.settings (key, value, decision_ref, client_visible, description) values
  ('retention.waitlist_guest_days_no_launch', '365', 'D78', false,
   'Days after sign-up before an unconverted guest waitlist entry with no known or no scheduled city is deleted (unless opted in to general updates). At most 365 (OQ-LEG-14)')
on conflict (key) do nothing;

alter table public.settings drop constraint if exists settings_waitlist_no_launch_days_ceiling;
alter table public.settings add constraint settings_waitlist_no_launch_days_ceiling check (
  key <> 'retention.waitlist_guest_days_no_launch'
  or (case when pg_catalog.jsonb_typeof(value) = 'number'
           then (value #>> '{}')::numeric between 1 and 365
           else false end));

-- REPLACES private.job_waitlist_guest_purge (latest: 0023_backend_signoff.sql:76). Changes: the
-- second delete (no launch reached, 365 days); the result counts both rules. Rest identical.
create or replace function private.job_waitlist_guest_purge()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_days     int := greatest(private.setting_num('retention.waitlist_guest_days_after_launch', 90)::int, 1);
  v_ceiling  int := least(greatest(private.setting_num('retention.waitlist_guest_days_no_launch', 365)::int, 1), 365);
  v_launched int;
  v_unlaunched int;
begin
  perform pg_catalog.set_config('stuco.actor_type', 'system', true);
  -- D78: 90 days after the requested city launched.
  delete from public.waitlist w
   where w.user_id is null
     and w.city_id is not null
     and exists (select 1 from public.cities c
                  where c.id = w.city_id
                    and c.status in ('live', 'paused')
                    and c.launch_at is not null
                    and c.launch_at + pg_catalog.make_interval(days => v_days) <= pg_catalog.now())
     and (w.general_updates_opt_in_at is null
          or (w.general_updates_withdrawn_at is not null
              and w.general_updates_withdrawn_at >= w.general_updates_opt_in_at));
  get diagnostics v_launched = row_count;

  -- OQ-LEG-14: 365 days after sign-up when no launch can reach the entry.
  delete from public.waitlist w
   where w.user_id is null
     and w.created_at + pg_catalog.make_interval(days => v_ceiling) <= pg_catalog.now()
     and not exists (select 1 from public.cities c where c.id = w.city_id and c.launch_at is not null)
     and (w.general_updates_opt_in_at is null
          or (w.general_updates_withdrawn_at is not null
              and w.general_updates_withdrawn_at >= w.general_updates_opt_in_at));
  get diagnostics v_unlaunched = row_count;

  return pg_catalog.jsonb_build_object('guest_entries_deleted', v_launched + v_unlaunched,
                                       'after_launch', v_launched, 'no_launch', v_unlaunched);
end $$;

comment on column public.waitlist.general_updates_opt_in_at is
  'D78 / OQ-GAP-115: explicit opt-in to general STUCO updates (not the launch alert), set by svc_waitlist_join when the form''s unticked-by-default box is ticked. Keeps a guest entry past both purge rules until withdrawn.';

-- ============================================================
-- 3. OQ-GAP-115: the waitlist form may carry a second, unticked-by-default box for general STUCO
-- updates. svc_waitlist_join takes it as p_general_updates_opt_in (default false) and records the
-- time on the entry. Like the launch-alert box, an unticked box never withdraws an earlier
-- opt-in (it means "no new consent"); ticking it again after a withdrawal records a new opt-in.
-- The withdrawal path is the unsubscribe link of the first general-updates email (none is sent
-- in P1) or a request to support; either sets general_updates_withdrawn_at.
-- REPLACES public.svc_waitlist_join (latest: 0022_stage_g_support.sql:5636). Changes: + trailing
-- p_general_updates_opt_in, the opt-in timestamp and `general_updates` in the result. A new
-- parameter changes the signature, so the old function is dropped first (its ACL is restated
-- in section 5). Seven-argument calls still resolve to it through the default.
-- ============================================================
drop function if exists public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text);
create function public.svc_waitlist_join(
  p_user uuid, p_email text, p_city_id uuid, p_city_name text,
  p_alert_opt_in boolean, p_consent_version text, p_source text,
  p_general_updates_opt_in boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email   text := nullif(pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, ''))), '');
  v_city    public.cities;
  v_name    text;
  v_id      uuid;
  v_created boolean := false;
  v_consent boolean := false;
  v_version text := pg_catalog.btrim(coalesce(p_consent_version, ''));
  v_general boolean;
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

  -- OQ-GAP-115: a ticked box records (or renews after a withdrawal) the general-updates opt-in.
  if coalesce(p_general_updates_opt_in, false) then
    update public.waitlist w set general_updates_opt_in_at = pg_catalog.now()
     where w.id = v_id
       and (w.general_updates_opt_in_at is null
            or (w.general_updates_withdrawn_at is not null
                and w.general_updates_withdrawn_at >= w.general_updates_opt_in_at));
  end if;
  select (w.general_updates_opt_in_at is not null
          and (w.general_updates_withdrawn_at is null or w.general_updates_withdrawn_at < w.general_updates_opt_in_at))
    into v_general from public.waitlist w where w.id = v_id;

  return pg_catalog.jsonb_build_object(
    'waitlist_id', v_id, 'created', v_created, 'city_id', v_city.id, 'city_name', v_name,
    'city_slug', v_city.slug, 'consent_recorded', v_consent,
    'launch_alert', private.waitlist_alert_opted_in(v_id),
    'general_updates', v_general);
end $$;

-- ============================================================
-- 4. Audit fixes
-- ============================================================

-- [SF-1] REPLACES public.admin_set_user_status (latest: 0023_backend_signoff.sql:334). Changes:
-- (a) an account that holds an active admin role can only be suspended, banned or reactivated
-- by a super_admin, because a suspension also deletes every session (svc_sign_out_all) and a
-- support admin could otherwise lock the founder out repeatedly; (b) lifting a ban needs a
-- super_admin, as imposing one does (D47: permanent bans are the founder's call), so support
-- cannot undo it. Both answer `not_allowed`. Rest identical.
create or replace function public.admin_set_user_status(p_user uuid, p_status text, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_super  boolean := private.is_admin('{super_admin}');
  p        public.profiles;
begin
  if not private.is_admin('{super_admin,support}') then perform private.fail('not_allowed'); end if;
  if p_user is null or coalesce(p_status, '') not in ('active', 'suspended', 'banned') then
    perform private.fail('validation_failed');
  end if;
  if p_status = 'banned' and not v_super then perform private.fail('not_allowed'); end if;
  if pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  if pg_catalog.char_length(v_reason) > 300 then perform private.fail('validation_failed'); end if;
  if not v_super and exists (select 1 from public.admin_users a where a.user_id = p_user and a.active) then
    perform private.fail('not_allowed');
  end if;

  select * into p from public.profiles where id = p_user for update;
  if not found then perform private.fail('not_found'); end if;
  if p.status = 'pending_deletion' then perform private.fail('account_pending_deletion'); end if;
  if p.status::text = p_status then
    return pg_catalog.jsonb_build_object('user_id', p_user, 'status', p.status, 'changed', false);
  end if;
  if p.status = 'banned' and not v_super then perform private.fail('not_allowed'); end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  update public.profiles set status = p_status::public.account_status where id = p_user;
  if p_status in ('suspended', 'banned') then perform public.svc_sign_out_all(p_user); end if;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason)
  values (v_uid, 'admin', 'student.status', 'public.profiles', p_user::text,
          pg_catalog.jsonb_build_object('status', p.status), pg_catalog.jsonb_build_object('status', p_status), v_reason);
  return pg_catalog.jsonb_build_object('user_id', p_user, 'status', p_status, 'changed', true);
end $$;

-- [SF-2] REPLACES public.svc_admin_user_signout (latest: 0023_backend_signoff.sql:716). Changes:
-- a person who holds an active admin role can only be signed out by a super_admin (not_allowed
-- for support), so a support admin cannot end the founder's or another admin's sessions. A
-- super_admin may still sign themselves out. Rest identical.
create or replace function public.svc_admin_user_signout(p_actor uuid, p_user uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_reason  text := pg_catalog.btrim(coalesce(p_reason, ''));
  v_devices uuid[];
  v_out     jsonb;
begin
  if p_actor is null or p_user is null then perform private.fail('validation_failed'); end if;
  if not exists (select 1 from public.admin_users a
                  where a.user_id = p_actor and a.active and a.role in ('super_admin', 'support')) then
    perform private.fail('not_allowed');
  end if;
  if pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  if pg_catalog.char_length(v_reason) > 300 then perform private.fail('validation_failed'); end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then perform private.fail('not_found'); end if;
  if exists (select 1 from public.admin_users a where a.user_id = p_user and a.active)
     and not exists (select 1 from public.admin_users a
                      where a.user_id = p_actor and a.active and a.role = 'super_admin') then
    perform private.fail('not_allowed');
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  with r as (
    update public.student_devices set revoked_at = pg_catalog.now()
     where user_id = p_user and revoked_at is null returning id)
  select coalesce(pg_catalog.array_agg(r.id), '{}') into v_devices from r;
  delete from private.device_secrets where device_id = any (v_devices);
  v_out := public.svc_sign_out_all(p_user);

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (p_actor, 'admin', 'user.signout', 'auth.users', p_user::text,
          pg_catalog.jsonb_build_object('devices_revoked', pg_catalog.cardinality(v_devices)), v_reason);
  return pg_catalog.jsonb_build_object(
    'devices_revoked', pg_catalog.cardinality(v_devices),
    'sessions_revoked', (v_out ->> 'sessions_revoked')::int,
    '_broadcasts', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'topic', 'device:' || d, 'event', 'revoked', 'private', true,
        'payload', pg_catalog.jsonb_build_object('reason', 'signed_out')))
      from pg_catalog.unnest(v_devices) as d), '[]'::jsonb));
end $$;

-- [SF-3] REPLACES public.admin_set_plan (latest: 0023_backend_signoff.sql:595). Changes: switching
-- `plan_exception` off for a business that is (or is being moved to) Free now applies the same
-- Free limits as a downgrade (private.downgrade_to_free: offers over the Free allowance paused,
-- cards frozen, Loyalty off). Before, the extra live offers stayed live with no exception and no
-- paid plan, so the plan limit was never enforced (CLAUDE.md rule 1). The exception is written
-- first, so the limits apply to the final state; a move to Free with an exception kept still
-- downgrades as before. downgrade_to_free labels its own writes 'system'; the actor type is set
-- back to 'admin' afterwards. Rest identical.
create or replace function public.admin_set_plan(
  p_business uuid, p_plan text default null, p_plan_exception boolean default null, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid       uuid := (select auth.uid());
  v_reason    text := pg_catalog.btrim(coalesce(p_reason, ''));
  b           public.businesses;
  v_changed   boolean := false;
  v_exc_off   boolean := false;
  v_down      jsonb;
begin
  if not private.is_admin('{super_admin,finance}') then perform private.fail('not_allowed'); end if;
  if p_business is null or (p_plan is null and p_plan_exception is null) then perform private.fail('validation_failed'); end if;
  if p_plan is not null and p_plan not in ('free', 'pro', 'founding_partner') then perform private.fail('validation_failed'); end if;
  if p_plan in ('pro', 'founding_partner') then perform private.fail('feature_disabled'); end if;
  if pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  if pg_catalog.char_length(v_reason) > 300 then perform private.fail('validation_failed'); end if;

  select * into b from public.businesses where id = p_business and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  if p_plan_exception is not null and p_plan_exception is distinct from b.plan_exception then
    update public.businesses set plan_exception = p_plan_exception where id = p_business;
    v_changed := true;
    v_exc_off := not p_plan_exception;
  end if;
  if (p_plan = 'free' and b.plan <> 'free')
     or (v_exc_off and coalesce(p_plan, b.plan::text) = 'free') then
    v_down := private.downgrade_to_free(p_business);
    perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
    v_changed := true;
  end if;
  if v_changed then
    insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason)
    values (v_uid, 'admin', 'plan.admin_set', 'public.businesses', p_business::text,
            pg_catalog.jsonb_build_object('plan', b.plan, 'plan_exception', b.plan_exception),
            pg_catalog.jsonb_build_object('plan', coalesce(p_plan, b.plan::text),
                                          'plan_exception', coalesce(p_plan_exception, b.plan_exception)),
            v_reason);
  end if;
  select * into b from public.businesses where id = p_business;
  return pg_catalog.jsonb_build_object(
    'business_id', p_business, 'plan', b.plan, 'plan_exception', b.plan_exception, 'changed', v_changed,
    'offers_paused', coalesce((v_down ->> 'offers_paused')::int, 0),
    'cards_frozen', coalesce((v_down ->> 'cards_frozen')::int, 0),
    'stripe_action_required', exists (select 1 from public.subscriptions s
                                       where s.business_id = p_business and s.status in ('active', 'past_due')));
end $$;

-- [SF-4] REPLACES trigger audit on public.partners (latest: 0022_stage_g_support.sql:854).
-- Changes: + name, + expected_reach. An individual or ambassador partner's name is the person's
-- name, and svc_erase_partner_account (D79) renames the partner, so before this fix the erasure
-- itself wrote the old name into the append-only audit_log, where it outlived the erasure. The
-- fact and time of every change stay audited; only the values are redacted. Audit rows written
-- before 0024 age out with the audit retention (D50).
drop trigger if exists audit on public.partners;
create trigger audit after insert or update or delete on public.partners for each row
  execute function private.tg_audit('contact_email', 'social_links', 'name', 'expected_reach');

-- [SF-5] REPLACES private.tg_branch_address_lock (latest: 0023_backend_signoff.sql:32). Changes:
-- address_line2, town and country_code are part of the locked address too. Before, an owner of a
-- confirmed business could keep line 1 and the postcode but rewrite the town or the unit line
-- that public pages show. Rest identical (still INVOKER, so current_user is the caller).
create or replace function private.tg_branch_address_lock()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if (new.address_line1, new.address_line2, new.town, new.postcode, new.country_code, new.location::text)
     is not distinct from
     (old.address_line1, old.address_line2, old.town, old.postcode, old.country_code, old.location::text) then
    return new;
  end if;
  if private.is_admin() then return new; end if;
  if old.address_verified
     or coalesce((select b.owner_confirmed from public.businesses b where b.id = old.business_id), true) then
    raise exception using message = 'branch_address_locked', errcode = 'P0001',
      detail = '', hint = 'Ask STUCO support to change a verified address';
  end if;
  return new;
end $$;

-- ==== Grants (single block for every 0024 object) ====
-- The view keeps SELECT only for clients (ADR-020 §18).
revoke all on public.v_public_offers from public, anon, authenticated;
grant select on public.v_public_offers to anon, authenticated;

revoke execute on function private.job_waitlist_guest_purge() from public, anon, authenticated;
revoke execute on function private.tg_branch_address_lock() from public, anon, authenticated;

-- Client RPCs: authenticated (each checks its caller inside), never anon.
revoke execute on function
  public.admin_set_user_status(uuid, text, text),
  public.admin_set_plan(uuid, text, boolean, text)
  from public, anon, authenticated;
grant execute on function
  public.admin_set_user_status(uuid, text, text),
  public.admin_set_plan(uuid, text, boolean, text)
  to authenticated, service_role;

-- Service-only RPCs.
revoke execute on function
  public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text, boolean),
  public.svc_admin_user_signout(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text, boolean),
  public.svc_admin_user_signout(uuid, uuid, text)
  to service_role;
