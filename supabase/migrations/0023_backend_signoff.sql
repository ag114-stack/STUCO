-- 0023_backend_signoff.sql
-- Backend sign-off after Stage G (2026-12-09): applies the six Stage G founder decisions that
-- need SQL, and builds the P1 admin RPCs that API Part 3 §11 lists and Stages F and G left out
-- (OQ-SCOPE-25). Forward-only: 0001–0022 are immutable. Not yet deployed.
--
-- Sections
--   1  OQ-GAP-112  verified branch addresses are locked for owners and managers
--   2  OQ-LEG-13   guest waitlist retention (D78) and its daily job
--   3  OQ-GAP-113  18+ offers stay in v_public_offers with their flag (no change, documented)
--   4  OQ-GAP-111  svc_erase_partner_account (manual partner-only deletion, D79)
--   5  OQ-SCOPE-25 admin RPCs, billing summary, inbox mark-all-read, admin sign-out
--   6  Cron schedule
--   7  Grants (one block, every object stated once)
--
-- Rules this file obeys (supabase/CLAUDE.md, ADR-020 §16): `set search_path = ''` on every
-- SECURITY DEFINER function; schema-qualified names; private.fail only with catalogued codes;
-- no SQL broadcasts (a result that needs one returns `_broadcasts`); no `for all` policies; no
-- private object granted to anon or authenticated; every new `svc_*` is service_role only;
-- no `begin` / `commit`.

-- ============================================================
-- 1. OQ-GAP-112 (D77): a verified branch address is locked for owners and managers.
-- Once the business is owner-confirmed, or the branch address has been checked by an admin
-- (address_verified), a direct update of address_line1, postcode or location raises the
-- catalogued code `branch_address_locked` (403). Admins (aal2), Edge Functions (service role)
-- and definer RPCs are unaffected, so a change goes through support or an admin edit, which
-- keeps the BP-07 address check meaningful. This is an INVOKER trigger so current_user is the
-- caller, like tg_protect_columns and tg_branch_owner_fields (0011). It runs before
-- branch_owner_fields (trigger order is by name), so the clearer code wins over 42501.
-- It fails closed: a business row the caller cannot read counts as locked.
-- ============================================================
create or replace function private.tg_branch_address_lock()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if (new.address_line1, new.postcode, new.location::text)
     is not distinct from (old.address_line1, old.postcode, old.location::text) then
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

drop trigger if exists branch_address_lock on public.branches;
create trigger branch_address_lock before update on public.branches
  for each row execute function private.tg_branch_address_lock();

-- ============================================================
-- 2. OQ-LEG-13 (D78): guest waitlist retention.
-- An unconverted guest entry (user_id null) is deleted 90 days after the city it asked for has
-- launched, unless the guest explicitly opted in to general STUCO updates and has not
-- unsubscribed. The two timestamps record that opt-in; nothing in P1 sets them (the launch-alert
-- tick is a different consent, document 'waitlist'), so until a later change adds the general
-- updates opt-in every launched-city guest entry ages out. Entries with no known city (city_id
-- null) and cities that have not launched are kept for now: OQ-LEG-14. Deleting an entry cascades
-- to its consent rows (waitlist_id FK), as account deletion already does.
-- ============================================================
alter table public.waitlist
  add column if not exists general_updates_opt_in_at timestamptz,
  add column if not exists general_updates_withdrawn_at timestamptz;
comment on column public.waitlist.general_updates_opt_in_at is
  'D78 / OQ-LEG-13: explicit opt-in to general STUCO updates (not the launch alert). Keeps a guest entry past the 90-day purge until withdrawn. No P1 write path yet.';
comment on column public.waitlist.general_updates_withdrawn_at is
  'D78 / OQ-LEG-13: unsubscribe from general STUCO updates. An entry with opt-in older than or equal to this timestamp is no longer kept.';

insert into public.settings (key, value, decision_ref, client_visible, description) values
  ('retention.waitlist_guest_days_after_launch', '90', 'D78', false,
   'Days after the requested city launches before an unconverted guest waitlist entry is deleted (unless opted in to general updates)')
on conflict (key) do nothing;

create or replace function private.job_waitlist_guest_purge()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_days int := greatest(private.setting_num('retention.waitlist_guest_days_after_launch', 90)::int, 1);
  v_n int;
begin
  perform pg_catalog.set_config('stuco.actor_type', 'system', true);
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
  get diagnostics v_n = row_count;
  return pg_catalog.jsonb_build_object('guest_entries_deleted', v_n);
end $$;

-- ============================================================
-- 3. OQ-GAP-113 (D80): 18+ offers stay visible in the public catalogue.
-- v_public_offers (0022 RD-S6) already lists age_18_plus rows and exposes the flag, and stays
-- as it is. Redemption is what enforces age: private.offer_block_reason returns
-- `age_restricted` from the profile's date of birth, which clients cannot write, for redeem_offer
-- and therefore for scan. Only the comment is new.
-- ============================================================
comment on view public.v_public_offers is
  'Public catalogue of live offers (0011, 0022). 18+ offers are listed on purpose with age_18_plus (D80, OQ-GAP-113); redeem_offer and scan refuse an under-18 with age_restricted from the server-held date of birth.';

-- ============================================================
-- 4. OQ-GAP-111 (D79): partner-only accounts are erased by hand in P1.
-- A partner-portal user with no student profile cannot use account-delete. The founder erases
-- such an account from an email request: delete the Auth user in the dashboard (partner_users
-- cascades), after svc_erase_partner_account has removed the partner's personal data. Payout
-- and earnings rows stay for the D50 six years. Refused while a payout is due, because the bank
-- details are still needed to pay it. Self-service partner deletion is P1b.
-- Service role only; the actor must be an active super_admin or support admin.
-- ============================================================
create or replace function public.svc_erase_partner_account(p_actor uuid, p_partner uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  pt       public.partners;
  v_n      int;
begin
  if p_actor is null or p_partner is null then perform private.fail('validation_failed'); end if;
  if not exists (select 1 from public.admin_users a
                  where a.user_id = p_actor and a.active and a.role in ('super_admin', 'support')) then
    perform private.fail('not_allowed');
  end if;
  if pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  if pg_catalog.char_length(v_reason) > 300 then perform private.fail('validation_failed'); end if;

  select * into pt from public.partners where id = p_partner for update;
  if not found then perform private.fail('not_found'); end if;
  if exists (select 1 from public.partner_payouts po where po.partner_id = p_partner and po.status = 'due') then
    perform private.fail('conflict');
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  delete from private.partner_payout_details where partner_id = p_partner;
  get diagnostics v_n = row_count;
  update public.partners
     set name = 'Removed partner',
         payout_method = null,
         social_links = '{}'::jsonb,
         expected_reach = null,
         contact_email = ('removed-' || p_partner::text || '@deleted.invalid'),
         status = case when status = 'active' then 'paused'::public.partner_status else status end
   where id = p_partner;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, reason)
  values (p_actor, 'admin', 'partner.erase', 'public.partners', p_partner::text, v_reason);
  return pg_catalog.jsonb_build_object('partner_id', p_partner, 'payout_details_removed', v_n > 0,
    'next_step', 'delete_auth_user');
end $$;

-- ============================================================
-- 5. OQ-SCOPE-25 (D81): the P1 admin RPCs that had no SQL.
-- All are SECURITY DEFINER, check the caller against admin_users through private.is_admin (aal2
-- and role, never a claim) and answer `not_allowed` otherwise. Reads page by keyset cursor.
-- Pages return minimal fields; free text a person typed is never returned or logged.
-- ============================================================

-- ---- admin_get_queue (ADM-02, Part 3 §11.1) ----
create or replace function public.admin_get_queue(
  p_type text default null, p_city uuid default null, p_cursor text default null, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_lim   int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_all   boolean := private.is_admin('{super_admin,moderator,support}');
  v_items jsonb;
  v_next  text;
  c       record;
begin
  if not private.is_admin('{super_admin,moderator,support,sales}') then perform private.fail('not_allowed'); end if;
  if p_type is not null and p_type not in ('offer', 'punch_card_template', 'event', 'business', 'branch') then
    perform private.fail('validation_failed');
  end if;
  select * into c from private.page_cursor_decode(p_cursor);

  with q as (
    select 'offer'::text as entity, o.id, b.display_name as business_name,
           coalesce(case when o.status = 'pending_review' then o.submitted_at else o.pending_submitted_at end, o.updated_at) as at,
           o.version,
           case when o.status = 'pending_review' then '{}'::text[] else array['live_edit'] end as flags
      from public.offers o join public.businesses b on b.id = o.business_id
     where v_all and o.deleted_at is null
       and (o.status = 'pending_review'
            or (o.pending_changes is not null and o.status in ('scheduled', 'live', 'sold_out', 'paused')))
       and (p_city is null or b.home_city_id = p_city)
    union all
    select 'punch_card_template', t.id, b.display_name, t.updated_at, t.version, '{}'::text[]
      from public.punch_card_templates t join public.businesses b on b.id = t.business_id
     where v_all and t.deleted_at is null and t.status = 'pending_review'
       and (p_city is null or b.home_city_id = p_city)
    union all
    select 'event', e.id, b.display_name, e.updated_at, e.version, '{}'::text[]
      from public.events e join public.businesses b on b.id = e.business_id
     where v_all and e.deleted_at is null and e.status = 'pending_review' and private.flag_on('events_tab')
       and (p_city is null or b.home_city_id = p_city)
    union all
    select 'business', b.id, b.display_name, coalesce(b.submitted_at, b.updated_at), b.version,
           case when b.ownership_check_required then array['ownership_check'] else '{}'::text[] end
      from public.businesses b
     where b.deleted_at is null and b.status = 'pending' and b.submitted_at is not null
       and (p_city is null or b.home_city_id = p_city)
    union all
    select 'branch', br.id, b.display_name, br.updated_at, br.version,
           case when br.address_verified then '{}'::text[] else array['address_unverified'] end
      from public.branches br join public.businesses b on b.id = br.business_id
     where br.deleted_at is null and br.status = 'pending' and b.status = 'approved' and b.deleted_at is null
       and (p_city is null or br.city_id = p_city)),
  filtered as (
    select * from q
     where (p_type is null or q.entity = p_type)
       and (c.t is null or (q.at, q.id) > (c.t, c.id))
     order by q.at, q.id
     limit v_lim + 1),
  numbered as (
    select f.*, pg_catalog.row_number() over (order by f.at, f.id) as rn, pg_catalog.count(*) over () as total
      from filtered f)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'entity', x.entity, 'id', x.id, 'business_name', x.business_name, 'submitted_at', x.at,
           'waiting_hours', pg_catalog.floor(extract(epoch from (pg_catalog.now() - x.at)) / 3600)::int,
           'flags', pg_catalog.to_jsonb(x.flags), 'version', x.version)
         order by x.rn) filter (where x.rn <= v_lim), '[]'::jsonb),
         pg_catalog.max(case when x.total > v_lim and x.rn = v_lim then private.page_cursor_encode(x.at, x.id) end)
    into v_items, v_next
    from numbered x;
  return pg_catalog.jsonb_build_object('items', v_items, 'next_cursor', v_next);
end $$;

-- ---- admin_get_cases (ADM-18, Part 3 §11.3) ----
create or replace function public.admin_get_cases(
  p_status public.case_status default null, p_priority public.case_priority default null,
  p_city uuid default null, p_assigned uuid default null, p_cursor text default null, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_lim   int := least(greatest(coalesce(p_limit, 30), 1), 100);
  v_items jsonb;
  v_next  text;
  c       record;
begin
  if not private.is_admin('{super_admin,moderator,support,sales}') then perform private.fail('not_allowed'); end if;
  select * into c from private.page_cursor_decode(p_cursor);

  with q as (
    select cs.id, cs.business_id, b.display_name as business_name, cs.branch_id, cs.offer_id, cs.reason,
           cs.priority, cs.status, cs.report_count, cs.assigned_admin, cs.created_at,
           cs.business_deadline_at, cs.escalated_at
      from public.cases cs join public.businesses b on b.id = cs.business_id
     where (case when p_status is null then cs.status not in ('resolved', 'closed') else cs.status = p_status end)
       and (p_priority is null or cs.priority = p_priority)
       and (p_city is null or b.home_city_id = p_city)
       and (p_assigned is null or cs.assigned_admin = p_assigned)),
  filtered as (
    select * from q
     where (c.t is null or (q.created_at, q.id) > (c.t, c.id))
     order by q.created_at, q.id
     limit v_lim + 1),
  numbered as (
    select f.*, pg_catalog.row_number() over (order by f.created_at, f.id) as rn, pg_catalog.count(*) over () as total
      from filtered f)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'case_id', x.id, 'business_id', x.business_id, 'business_name', x.business_name,
           'branch_id', x.branch_id, 'offer_id', x.offer_id, 'reason', x.reason, 'priority', x.priority,
           'status', x.status, 'report_count', x.report_count, 'assigned_admin', x.assigned_admin,
           'created_at', x.created_at, 'business_deadline_at', x.business_deadline_at,
           'age_hours', pg_catalog.floor(extract(epoch from (pg_catalog.now() - x.created_at)) / 3600)::int,
           'deadline_hours_left', case when x.business_deadline_at is not null
              then pg_catalog.floor(extract(epoch from (x.business_deadline_at - pg_catalog.now())) / 3600)::int end,
           'escalated', x.escalated_at is not null)
         order by x.rn) filter (where x.rn <= v_lim), '[]'::jsonb),
         pg_catalog.max(case when x.total > v_lim and x.rn = v_lim then private.page_cursor_encode(x.created_at, x.id) end)
    into v_items, v_next
    from numbered x;
  return pg_catalog.jsonb_build_object('items', v_items, 'next_cursor', v_next);
end $$;

-- ---- admin_search_students (ADM-24, Part 3 §11.4) ----
-- Exact login or personal email, exact member code, or a name prefix. The search text is never
-- stored: the audit row keeps only its length. Newest sign-ups first.
create or replace function public.admin_search_students(
  p_q text, p_cursor text default null, p_limit int default 20)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_q     text := pg_catalog.btrim(coalesce(p_q, ''));
  v_lim   int := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_like  text;
  v_items jsonb;
  v_next  text;
  c       record;
begin
  if not private.is_admin('{super_admin,support}') then perform private.fail('not_allowed'); end if;
  if pg_catalog.char_length(v_q) not between 3 and 100 then perform private.fail('validation_failed'); end if;
  v_like := pg_catalog.replace(pg_catalog.replace(pg_catalog.replace(pg_catalog.lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  select * into c from private.page_cursor_decode(p_cursor);

  with q as (
    select p.id, p.first_name, p.last_name, p.login_email::text as login_email, p.member_code::text as member_code,
           p.tier, p.status, p.created_at
      from public.profiles p
     where (p.login_email operator(extensions.=) v_q::extensions.citext
            or p.personal_email operator(extensions.=) v_q::extensions.citext
            or p.member_code::text = pg_catalog.upper(v_q)
            or pg_catalog.lower(p.first_name || ' ' || p.last_name) like v_like escape '\')),
  filtered as (
    select * from q
     where (c.t is null or (q.created_at, q.id) < (c.t, c.id))
     order by q.created_at desc, q.id desc
     limit v_lim + 1),
  numbered as (
    select f.*, pg_catalog.row_number() over (order by f.created_at desc, f.id desc) as rn,
           pg_catalog.count(*) over () as total
      from filtered f)
  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
           'user_id', x.id, 'first_name', x.first_name, 'last_name', x.last_name,
           'login_email', x.login_email, 'member_code', x.member_code, 'tier', x.tier,
           'status', x.status, 'created_at', x.created_at)
         order by x.rn) filter (where x.rn <= v_lim), '[]'::jsonb),
         pg_catalog.max(case when x.total > v_lim and x.rn = v_lim then private.page_cursor_encode(x.created_at, x.id) end)
    into v_items, v_next
    from numbered x;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values ((select auth.uid()), 'admin', 'student.search', 'public.profiles', null,
          pg_catalog.jsonb_build_object('query_length', pg_catalog.char_length(v_q)));
  return pg_catalog.jsonb_build_object('items', v_items, 'next_cursor', v_next);
end $$;

-- ---- admin_set_user_status (ADM-24, Part 3 §11.4) ----
-- active / suspended / banned. A ban needs super_admin (D47: permanent bans are the founder's
-- call; the deputy second review stays a process step). A suspension or ban signs the person out
-- at once. An account that is pending deletion is not touched. Target-state idempotent.
create or replace function public.admin_set_user_status(p_user uuid, p_status text, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  p        public.profiles;
begin
  if not private.is_admin('{super_admin,support}') then perform private.fail('not_allowed'); end if;
  if p_user is null or coalesce(p_status, '') not in ('active', 'suspended', 'banned') then
    perform private.fail('validation_failed');
  end if;
  if p_status = 'banned' and not private.is_admin('{super_admin}') then perform private.fail('not_allowed'); end if;
  if pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  if pg_catalog.char_length(v_reason) > 300 then perform private.fail('validation_failed'); end if;

  select * into p from public.profiles where id = p_user for update;
  if not found then perform private.fail('not_found'); end if;
  if p.status = 'pending_deletion' then perform private.fail('account_pending_deletion'); end if;
  if p.status::text = p_status then
    return pg_catalog.jsonb_build_object('user_id', p_user, 'status', p.status, 'changed', false);
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  update public.profiles set status = p_status::public.account_status where id = p_user;
  if p_status in ('suspended', 'banned') then perform public.svc_sign_out_all(p_user); end if;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason)
  values (v_uid, 'admin', 'student.status', 'public.profiles', p_user::text,
          pg_catalog.jsonb_build_object('status', p.status), pg_catalog.jsonb_build_object('status', p_status), v_reason);
  return pg_catalog.jsonb_build_object('user_id', p_user, 'status', p_status, 'changed', true);
end $$;

-- ---- admin_set_verification (ADM-24, Part 3 §11.4) ----
-- extend: a new expiry on the current verification (later than now, at most 24 months out).
-- expire_now: the verification expires and, as the nightly job does, a Verified Student who no
-- longer has one becomes Alumni. `mark_alumni` is P1b with Alumni itself (Bath Lite v2) and is
-- refused with invalid_action.
create or replace function public.admin_set_verification(
  p_user uuid, p_action text, p_expires_at timestamptz default null, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_reason text := pg_catalog.btrim(coalesce(p_reason, ''));
  v        public.verifications;
begin
  if not private.is_admin('{super_admin,support}') then perform private.fail('not_allowed'); end if;
  if p_user is null then perform private.fail('validation_failed'); end if;
  if coalesce(p_action, '') not in ('extend', 'expire_now') then perform private.fail('invalid_action'); end if;
  if pg_catalog.char_length(v_reason) < 3 then perform private.fail('reason_required'); end if;
  if pg_catalog.char_length(v_reason) > 300 then perform private.fail('validation_failed'); end if;
  if p_action = 'extend'
     and (p_expires_at is null or p_expires_at <= pg_catalog.now()
          or p_expires_at > pg_catalog.now() + interval '24 months') then
    perform private.fail('validation_failed');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':verification', 42));
  select * into v from public.verifications
   where user_id = p_user and status = 'verified' order by verified_at desc nulls last, created_at desc limit 1 for update;
  if not found then perform private.fail('not_found'); end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  if p_action = 'extend' then
    update public.verifications set expires_at = p_expires_at, reviewed_by = v_uid where id = v.id;
  else
    update public.verifications set status = 'expired', expires_at = pg_catalog.now(), reviewed_by = v_uid where id = v.id;
    if not private.user_is_verified(p_user) then
      update public.profiles set tier = 'alumni' where id = p_user and tier = 'verified_student';
    end if;
  end if;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason)
  values (v_uid, 'admin', 'verification.' || p_action, 'public.verifications', v.id::text,
          pg_catalog.jsonb_build_object('status', v.status, 'expires_at', v.expires_at),
          case when p_action = 'extend' then pg_catalog.jsonb_build_object('expires_at', p_expires_at)
               else pg_catalog.jsonb_build_object('status', 'expired') end,
          v_reason);
  return pg_catalog.jsonb_build_object('user_id', p_user, 'verification_id', v.id, 'action', p_action,
    'tier', (select p.tier from public.profiles p where p.id = p_user));
end $$;

-- ---- admin_resolve_domain_request (ADM-37, Part 3 §11.6) ----
-- Approve adds the domain (as a student domain) and approves every pending request for it;
-- reject closes the one request. The same decision again replays; the opposite one is
-- `already_resolved`. The "You can verify now" inbox message is OQ-GAP-114 (not sent yet).
create or replace function public.admin_resolve_domain_request(
  p_request uuid, p_approve boolean, p_university_id uuid default null, p_domain text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  r        public.domain_requests;
  v_domain text;
  v_n      int := 0;
  v_status text;
begin
  if not private.is_admin('{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  if p_request is null or p_approve is null then perform private.fail('validation_failed'); end if;
  select * into r from public.domain_requests where id = p_request for update;
  if not found then perform private.fail('not_found'); end if;

  v_status := case when p_approve then 'approved' else 'rejected' end;
  if r.status <> 'pending' then
    if r.status = v_status then
      return pg_catalog.jsonb_build_object('request_id', r.id, 'status', r.status, 'resolved', 0, 'replayed', true);
    end if;
    perform private.fail('already_resolved');
  end if;

  perform pg_catalog.set_config('stuco.actor_type', 'admin', true);
  if p_approve then
    v_domain := pg_catalog.lower(pg_catalog.btrim(coalesce(p_domain, r.domain::text)));
    if p_university_id is null
       or v_domain !~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$'
       or pg_catalog.length(v_domain) > 253
       or not exists (select 1 from public.universities u where u.id = p_university_id) then
      perform private.fail('validation_failed');
    end if;
    if exists (select 1 from public.university_domains d
                where d.domain operator(extensions.=) v_domain::extensions.citext
                  and d.university_id <> p_university_id) then
      perform private.fail('conflict');
    end if;
    insert into public.university_domains (domain, university_id, is_student)
    values (v_domain::extensions.citext, p_university_id, true)
    on conflict (domain) do nothing;
    update public.domain_requests
       set status = 'approved', resolved_by = v_uid, resolved_at = pg_catalog.now()
     where status = 'pending' and domain operator(extensions.=) r.domain;
    get diagnostics v_n = row_count;
  else
    update public.domain_requests
       set status = 'rejected', resolved_by = v_uid, resolved_at = pg_catalog.now()
     where id = r.id;
    v_n := 1;
  end if;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'admin', 'domain_request.' || (case when p_approve then 'approve' else 'reject' end),
          'public.domain_requests', r.id::text,
          pg_catalog.jsonb_build_object('domain', v_domain, 'university_id', p_university_id, 'resolved', v_n));
  return pg_catalog.jsonb_build_object('request_id', r.id, 'status', v_status, 'resolved', v_n, 'replayed', false);
end $$;

-- ---- admin_platform_stats (ADM-57, Part 3 §11.9) ----
-- Counts only: no person is identifiable. Defaults to the last 30 days; the window is at most
-- 366 days. `weekly_redeeming_students` is the North Star: distinct students with a redemption in
-- the 7 days before the end of the window. `city` filters by the business home city (redemptions)
-- or the student's home city (people).
create or replace function public.admin_platform_stats(
  p_from timestamptz default null, p_to timestamptz default null, p_city uuid default null,
  p_university uuid default null, p_partner uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_to   timestamptz := coalesce(p_to, pg_catalog.now());
  v_from timestamptz := coalesce(p_from, coalesce(p_to, pg_catalog.now()) - interval '30 days');
  v_verified int; v_members int; v_biz int; v_red int; v_weekly int; v_dau int; v_mau int;
  v_geo_total int; v_geo_unconfirmed int;
begin
  if not private.is_admin() then perform private.fail('not_allowed'); end if;
  if v_from >= v_to or v_to - v_from > interval '366 days' then perform private.fail('invalid_range'); end if;

  select pg_catalog.count(*) filter (where p.tier = 'verified_student'),
         pg_catalog.count(*) filter (where p.tier = 'member'),
         pg_catalog.count(*) filter (where p.last_active_at >= v_to - interval '1 day' and p.last_active_at <= v_to),
         pg_catalog.count(*) filter (where p.last_active_at >= v_to - interval '30 days' and p.last_active_at <= v_to)
    into v_verified, v_members, v_dau, v_mau
    from public.profiles p
   where p.status = 'active'
     and (p_city is null or p.home_city_id = p_city)
     and (p_university is null or p.university_id = p_university)
     and (p_partner is null or p.partner_id = p_partner);

  select pg_catalog.count(*) into v_biz
    from public.businesses b
   where b.status = 'approved' and b.deleted_at is null
     and (p_city is null or b.home_city_id = p_city)
     and exists (select 1 from public.offers o where o.business_id = b.id and o.status in ('live', 'sold_out') and o.deleted_at is null);

  select pg_catalog.count(*),
         pg_catalog.count(distinct r.user_id) filter (where r.created_at >= v_to - interval '7 days'),
         pg_catalog.count(*) filter (where r.geo_result in ('confirmed', 'unconfirmed')),
         pg_catalog.count(*) filter (where r.geo_result = 'unconfirmed')
    into v_red, v_weekly, v_geo_total, v_geo_unconfirmed
    from public.redemptions r
    join public.businesses b on b.id = r.business_id
    left join public.profiles p on p.id = r.user_id
   where r.reversed_at is null and r.created_at >= v_from and r.created_at <= v_to
     and (p_city is null or b.home_city_id = p_city)
     and (p_university is null or p.university_id = p_university)
     and (p_partner is null or p.partner_id = p_partner);

  return pg_catalog.jsonb_build_object(
    'from', v_from, 'to', v_to,
    'verified_students', v_verified, 'members', v_members, 'businesses_live', v_biz,
    'redemptions', v_red, 'weekly_redeeming_students', v_weekly, 'dau', v_dau, 'mau', v_mau,
    'unconfirmed_location_rate',
      case when v_geo_total > 0 then pg_catalog.round(v_geo_unconfirmed::numeric / v_geo_total, 4) end);
end $$;

-- ---- admin_city_progress (ADM-32, Part 3 §11.9) ----
-- Guarantee progress (the same target and count job_guarantee_check uses), the D25 launch
-- target (30 businesses, 15 offering a limited or first-visit item, 300 limited items, a
-- first-visit offer from every business) and Founding Partner places sold.
create or replace function public.admin_city_progress(p_city uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  c record;
  v_target int; v_verified int; v_biz int; v_limited_biz int; v_limited_items int; v_first_biz int; v_sold int;
begin
  if not private.is_admin() then perform private.fail('not_allowed'); end if;
  select * into c from public.cities where id = p_city;
  if not found then perform private.fail('not_found'); end if;

  v_target := coalesce(c.guarantee_target,
    least(private.setting_num('guarantee.students', 2000)::int,
          pg_catalog.ceil(coalesce(c.student_population, 25000) * private.setting_num('guarantee.pct', 8) / 100)::int));
  select pg_catalog.count(distinct p.id) into v_verified
    from public.profiles p
    join public.universities u on u.id = p.university_id and u.city_id = c.id
    join public.verifications v on v.user_id = p.id and v.status = 'verified'
                               and (v.expires_at is null or v.expires_at > pg_catalog.now())
   where p.status = 'active';

  with live as (
    select o.id, o.business_id, o.quantity_mode, o.total_quantity, o.frequency
      from public.offers o join public.businesses b on b.id = o.business_id
     where b.home_city_id = c.id and b.status = 'approved' and b.deleted_at is null
       and o.status in ('live', 'sold_out') and o.deleted_at is null)
  select (select pg_catalog.count(distinct l.business_id) from live l),
         (select pg_catalog.count(distinct l.business_id) from live l
           where l.total_quantity is not null or l.frequency = 'first_visit'
              or exists (select 1 from public.offer_branches ob where ob.offer_id = l.id and ob.quantity is not null)),
         (select coalesce(pg_catalog.sum(case when l.quantity_mode = 'shared' then coalesce(l.total_quantity, 0)
                  else coalesce((select pg_catalog.sum(ob.quantity) from public.offer_branches ob where ob.offer_id = l.id), 0) end), 0)::int
            from live l),
         (select pg_catalog.count(distinct l.business_id) from live l where l.frequency = 'first_visit')
    into v_biz, v_limited_biz, v_limited_items, v_first_biz;

  select pg_catalog.count(*) into v_sold
    from public.businesses b
   where b.home_city_id = c.id and b.founding_partner and b.deleted_at is null;

  return pg_catalog.jsonb_build_object(
    'city_id', c.id, 'status', c.status, 'launch_at', c.launch_at,
    'guarantee', pg_catalog.jsonb_build_object(
      'target', v_target, 'verified_students', v_verified, 'met', v_verified >= v_target,
      'deadline', c.guarantee_deadline, 'checked_at', c.guarantee_applied_at),
    'launch_target', pg_catalog.jsonb_build_object(
      'businesses', v_biz, 'businesses_needed', 30,
      'limited_or_first_visit_businesses', v_limited_biz, 'limited_or_first_visit_needed', 15,
      'limited_items', v_limited_items, 'limited_items_needed', 300,
      'businesses_with_first_visit_offer', v_first_biz,
      'every_business_has_first_visit', v_biz > 0 and v_first_biz = v_biz),
    'founding_partner', pg_catalog.jsonb_build_object('places_sold', v_sold, 'places', c.founding_partner_places));
end $$;

-- ---- admin_set_plan (ADM-41, Part 3 §11.5) ----
-- At launch the plans are Free and Founding Partner only (D26, `plan.launch_plans`), and a
-- Founding Partner place is only ever granted by stripe-checkout (it reserves the place under the
-- city lock). So by hand an admin can (a) move a business to Free, with the same pausing and
-- freezing as any downgrade, and (b) switch `plan_exception` (full plan limits without a paid
-- plan). Pro by hand, Founding Partner grants and Stripe sync are P1b: `feature_disabled`.
-- `stripe_action_required` tells the admin a live subscription still exists in Stripe and must
-- be changed there by hand. Target-state idempotent.
create or replace function public.admin_set_plan(
  p_business uuid, p_plan text default null, p_plan_exception boolean default null, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_reason  text := pg_catalog.btrim(coalesce(p_reason, ''));
  b         public.businesses;
  v_changed boolean := false;
  v_down    jsonb;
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
  if p_plan = 'free' and b.plan <> 'free' then
    v_down := private.downgrade_to_free(p_business);
    v_changed := true;
  end if;
  if p_plan_exception is not null and p_plan_exception is distinct from b.plan_exception then
    update public.businesses set plan_exception = p_plan_exception where id = p_business;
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

-- ---- get_billing_summary (BP billing page, Part 3 §10.6) ----
-- Owner only (an owner of that business, or an admin reading for support). Returns the plan, the
-- renewal date and the next renewal price broken down from the settings: Pro first location,
-- extra locations, Loyalty, and the Founding Partner lifetime discount (D30) off the list
-- price. Pence, GBP. No Stripe ids.
create or replace function public.get_billing_summary(p_business uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  b          public.businesses;
  s          public.subscriptions;
  c          public.cities;
  v_locs     int;
  v_extra    int;
  v_first    int := private.setting_num('plan.pro_first_location_minor', 12900)::int;
  v_extra_p  int := private.setting_num('plan.pro_extra_location_minor', 7900)::int;
  v_loyalty  int := private.setting_num('plan.loyalty_minor', 7000)::int;
  v_pct      int;
  v_sub      int;
  v_disc     int;
  v_renews   timestamptz;
begin
  if p_business is null then perform private.fail('validation_failed'); end if;
  if not (private.is_business_owner(p_business) or private.is_admin('{super_admin,support,sales,finance}')) then
    perform private.fail('not_allowed');
  end if;
  select * into b from public.businesses where id = p_business and deleted_at is null;
  if not found then perform private.fail('not_found'); end if;
  select * into s from public.subscriptions where business_id = p_business and status in ('active', 'past_due')
   order by created_at desc limit 1;
  select * into c from public.cities where id = b.home_city_id;
  select pg_catalog.count(*) into v_locs from public.branches br
   where br.business_id = p_business and br.status = 'active' and br.deleted_at is null;
  v_extra := greatest(v_locs - 1, 0);
  v_pct := case when b.plan in ('founding_partner', 'pro') then coalesce(b.founding_partner_discount_pct, 0) else 0 end;
  v_sub := v_first + v_extra * v_extra_p + case when b.loyalty_enabled then v_loyalty else 0 end;
  v_disc := pg_catalog.round(v_sub * v_pct / 100.0)::int;
  v_renews := case when b.plan = 'founding_partner' then coalesce(s.year1_end_at, s.current_period_end)
                   else s.current_period_end end;

  return pg_catalog.jsonb_build_object(
    'business_id', p_business, 'plan', b.plan, 'loyalty_enabled', b.loyalty_enabled, 'currency', 'GBP',
    'subscription_status', coalesce(s.status::text, 'free'),
    'cancel_at_period_end', coalesce(s.cancel_at_period_end, false),
    'renews_at', case when b.plan = 'free' then null else v_renews end,
    'locations', v_locs,
    'next_renewal', case when b.plan = 'free' then null else pg_catalog.jsonb_build_object(
      'plan', 'pro', 'first_location_minor', v_first, 'extra_locations', v_extra,
      'extra_locations_minor', v_extra * v_extra_p,
      'loyalty_minor', case when b.loyalty_enabled then v_loyalty else 0 end,
      'subtotal_minor', v_sub, 'discount_pct', v_pct, 'discount_minor', v_disc,
      'total_minor', v_sub - v_disc) end,
    'guarantee', case when b.plan = 'founding_partner' then pg_catalog.jsonb_build_object(
      'deadline', c.guarantee_deadline, 'checked_at', c.guarantee_applied_at,
      'extended', s.guarantee_extended_at is not null) end);
end $$;

-- ---- mark_all_notifications_read (Part 3 §13.4) ----
-- Marks the caller's own unread inbox rows read; with a business, only that business's rows.
create or replace function public.mark_all_notifications_read(p_business_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_n int;
begin
  if v_uid is null then perform private.fail('unauthenticated'); end if;
  update public.notifications n set read_at = pg_catalog.now()
   where n.recipient_id = v_uid and n.read_at is null
     and (p_business_id is null or n.business_id = p_business_id);
  get diagnostics v_n = row_count;
  return pg_catalog.jsonb_build_object('marked', v_n);
end $$;

-- ---- svc_admin_user_signout (admin-user-signout, Part 3 §11.4) ----
-- Service role only; the Edge Function has already required an aal2 admin, and the actor is
-- checked here against admin_users again. Revokes every student device (and its secret), then
-- deletes every Auth session and refresh token for the person. One broadcast per revoked device
-- is returned for the Edge Function to send after commit (ADR-020 §4).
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

-- ============================================================
-- 6. Cron: the guest waitlist purge runs daily at 03:50 UTC (after job_retention, 03:30).
-- ============================================================
do $$ begin
  if exists (select 1 from cron.job where jobname = 'stuco_waitlist_guest_purge') then
    perform cron.unschedule('stuco_waitlist_guest_purge');
  end if;
  perform cron.schedule('stuco_waitlist_guest_purge', '50 3 * * *', $c$select private.run_job('waitlist_guest_purge')$c$);
end $$;

-- ==== Grants (single block for every 0023 object) ====
revoke execute on function private.tg_branch_address_lock() from public, anon, authenticated;
revoke execute on function private.job_waitlist_guest_purge() from public, anon, authenticated;

-- Client RPCs: authenticated (each checks its caller inside), never anon.
revoke execute on function
  public.admin_get_queue(text, uuid, text, int),
  public.admin_get_cases(public.case_status, public.case_priority, uuid, uuid, text, int),
  public.admin_search_students(text, text, int),
  public.admin_set_user_status(uuid, text, text),
  public.admin_set_verification(uuid, text, timestamptz, text),
  public.admin_resolve_domain_request(uuid, boolean, uuid, text),
  public.admin_platform_stats(timestamptz, timestamptz, uuid, uuid, uuid),
  public.admin_city_progress(uuid),
  public.admin_set_plan(uuid, text, boolean, text),
  public.get_billing_summary(uuid),
  public.mark_all_notifications_read(uuid)
  from public, anon, authenticated;
grant execute on function
  public.admin_get_queue(text, uuid, text, int),
  public.admin_get_cases(public.case_status, public.case_priority, uuid, uuid, text, int),
  public.admin_search_students(text, text, int),
  public.admin_set_user_status(uuid, text, text),
  public.admin_set_verification(uuid, text, timestamptz, text),
  public.admin_resolve_domain_request(uuid, boolean, uuid, text),
  public.admin_platform_stats(timestamptz, timestamptz, uuid, uuid, uuid),
  public.admin_city_progress(uuid),
  public.admin_set_plan(uuid, text, boolean, text),
  public.get_billing_summary(uuid),
  public.mark_all_notifications_read(uuid)
  to authenticated, service_role;

-- Service-only RPCs (Edge Functions with the service role, or the founder in the SQL editor).
revoke execute on function
  public.svc_erase_partner_account(uuid, uuid, text),
  public.svc_admin_user_signout(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function
  public.svc_erase_partner_account(uuid, uuid, text),
  public.svc_admin_user_signout(uuid, uuid, text)
  to service_role;
