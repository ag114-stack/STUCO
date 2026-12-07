-- Imported from STUCO P1 database design, Part 3 (opening C11–C13 section removed: built into 0002–0003).
-- ============================================================
-- 0011 · Role helpers, access-token hook,
--        protected-column triggers, public views, client RPCs
-- ============================================================

-- ============================================================
-- Role helpers
-- All: SECURITY DEFINER (read tables without RLS → no recursion),
-- STABLE (cacheable within a statement), empty search_path (no hijacking).
-- ============================================================

-- Current user's MFA level from the JWT ('aal1' | 'aal2').
create or replace function private.jwt_aal()
returns text language sql stable set search_path = '' as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1')
$$;

-- Active admin, MFA passed, and (optionally) one of the given roles.
create or replace function private.is_admin(p_roles public.admin_role[] default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.jwt_aal() = 'aal2'
     and exists (
       select 1 from public.admin_users a
       where a.user_id = (select auth.uid())
         and a.active
         and (p_roles is null or a.role = any (p_roles)))
$$;

-- Has an active student/member profile.
create or replace function private.is_student()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p
                 where p.id = (select auth.uid()) and p.status = 'active')
$$;

-- Verified Student with an unexpired verification (D02).
create or replace function private.is_verified_student()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.status = 'active'
      and p.tier = 'verified_student'
      and exists (select 1 from public.verifications v
                  where v.user_id = p.id and v.status = 'verified'
                    and (v.expires_at is null or v.expires_at > now())))
$$;

-- 'owner' | 'manager' | null. Only accepted, non-removed memberships count.
-- NOTE: business-signup must set accepted_at for the founding owner.
create or replace function private.business_role(p_business uuid)
returns public.team_role language sql stable security definer set search_path = '' as $$
  select tm.role from public.team_members tm
  where tm.business_id = p_business
    and tm.user_id = (select auth.uid())
    and tm.removed_at is null
    and tm.accepted_at is not null
  order by (tm.role = 'owner') desc     -- owner wins if (unusually) both rows exist
  limit 1
$$;

create or replace function private.is_business_owner(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(private.business_role(p_business) = 'owner', false)
$$;

create or replace function private.is_business_member(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.business_role(p_business) is not null
$$;

-- Owner, or manager with the content switch on (BP-79). Used for creating drafts.
create or replace function private.can_create_content(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.team_members tm
    where tm.business_id = p_business
      and tm.user_id = (select auth.uid())
      and tm.removed_at is null and tm.accepted_at is not null
      and (tm.role = 'owner' or tm.can_edit_content))
$$;

-- Branch ids the caller can act on in a business for a given permission.
-- p_perm: 'content' | 'issues' | 'stats' | 'devices' | 'promote' | 'any'.
-- Owners: all branches. Managers: all_branches or team_member_branches, AND the switch on.
create or replace function private.managed_branch_ids(p_business uuid, p_perm text default 'content')
returns uuid[] language sql stable security definer set search_path = '' as $$
  with me as (
    select tm.* from public.team_members tm
    where tm.business_id = p_business
      and tm.user_id = (select auth.uid())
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
  from public.branches b
  join allowed a on true
  where b.business_id = p_business
    and b.deleted_at is null
    and (a.role = 'owner'
         or a.all_branches
         or exists (select 1 from public.team_member_branches t
                    where t.team_member_id = a.id and t.branch_id = b.id))
$$;

create or replace function private.can_manage_branch(p_branch uuid, p_perm text default 'content')
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_branch = any (private.managed_branch_ids(
      (select b.business_id from public.branches b where b.id = p_branch), p_perm)),
    false)
$$;

-- Staff device context (null when caller isn't an active staff device).
create or replace function private.staff_device_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select sd.id from public.staff_devices sd
  where sd.auth_user_id = (select auth.uid()) and sd.revoked_at is null
$$;
create or replace function private.staff_branch_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select sd.branch_id from public.staff_devices sd
  where sd.auth_user_id = (select auth.uid()) and sd.revoked_at is null
$$;
create or replace function private.staff_business_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select sd.business_id from public.staff_devices sd
  where sd.auth_user_id = (select auth.uid()) and sd.revoked_at is null
$$;

create or replace function private.is_partner_member(p_partner uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.partner_users pu
                 where pu.partner_id = p_partner and pu.user_id = (select auth.uid()))
$$;
create or replace function private.is_any_partner()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.partner_users pu where pu.user_id = (select auth.uid()))
$$;

-- Settings reader for SQL/RPCs (returns jsonb; cast at call site).
create or replace function private.setting(p_key text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select s.value from public.settings s where s.key = p_key
$$;

-- ---------- Scope helpers for content with branch sets ----------

-- Branch ids an offer/template/event is valid at (bypasses RLS).
create or replace function private.offer_branch_ids(p_offer uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(ob.branch_id), '{}'::uuid[])
  from public.offer_branches ob where ob.offer_id = p_offer
$$;
create or replace function private.template_branch_ids(p_template uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select case when t.all_branches
    then (select coalesce(array_agg(b.id), '{}'::uuid[]) from public.branches b
          where b.business_id = t.business_id and b.deleted_at is null)
    else (select coalesce(array_agg(tb.branch_id), '{}'::uuid[])
          from public.punch_card_template_branches tb where tb.template_id = t.id)
  end
  from public.punch_card_templates t where t.id = p_template
$$;
create or replace function private.event_branch_ids(p_event uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(eb.branch_id), '{}'::uuid[])
  from public.event_branches eb where eb.event_id = p_event
$$;

-- Can the caller SEE this content? Owner; or it touches one of their branches;
-- or they created it (covers a manager's draft before branches are attached).
create or replace function private.scope_visible(p_business uuid, p_branches uuid[], p_creator uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_business_owner(p_business)
      or (private.is_business_member(p_business)
          and (p_branches && private.managed_branch_ids(p_business, 'any')
               or p_creator = (select auth.uid())))
$$;

-- Can the caller EDIT this content? Owner; or a content-permitted manager whose
-- scope covers EVERY branch of the item ("Managed by owner" otherwise, F18).
create or replace function private.scope_editable(p_business uuid, p_branches uuid[], p_creator uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_business_owner(p_business)
      or (private.can_create_content(p_business)
          and (cardinality(p_branches) > 0 or p_creator = (select auth.uid()))
          and p_branches <@ private.managed_branch_ids(p_business, 'content'))
$$;

-- Parent lookup for child rows (offer_branches, template_branches, event_branches).
create type private.parent_ref as (business_id uuid, status public.content_status);
create or replace function private.parent_ref(p_kind text, p_id uuid)
returns private.parent_ref language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'offer'    then (select row(o.business_id, o.status)::private.parent_ref from public.offers o where o.id = p_id)
    when 'template' then (select row(t.business_id, t.status)::private.parent_ref from public.punch_card_templates t where t.id = p_id)
    when 'event'    then (select row(e.business_id, e.status)::private.parent_ref from public.events e where e.id = p_id)
  end
$$;

-- Business that owns a versioned entity (for content_versions visibility).
create or replace function private.content_business_id(p_entity text, p_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case p_entity
    when 'business'            then p_id
    when 'branch'              then (select b.business_id from public.branches b where b.id = p_id)
    when 'offer'               then (select o.business_id from public.offers o where o.id = p_id)
    when 'punch_card_template' then (select t.business_id from public.punch_card_templates t where t.id = p_id)
    when 'event'               then (select e.business_id from public.events e where e.id = p_id)
  end
$$;

create or replace function private.is_case_reporter(p_case uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reports r
                 where r.case_id = p_case and r.reporter_id = (select auth.uid()))
$$;
create or replace function private.card_user_id(p_card uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select pc.user_id from public.punch_cards pc where pc.id = p_card
$$;
create or replace function private.team_member_business_id(p_tm uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select tm.business_id from public.team_members tm where tm.id = p_tm
$$;

-- F29 / Flow 27: may this waitlist entry be sent the launch-alert email? True only
-- when its latest 'waitlist' consent record is a grant (explicit opt-in, not withdrawn).
-- Server-side only (launch-alert sender); not granted to clients.
create or replace function private.waitlist_alert_opted_in(p_waitlist uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select cr.granted from public.consent_records cr
                   where cr.waitlist_id = p_waitlist and cr.document = 'waitlist'
                   order by cr.created_at desc limit 1), false)
$$;

-- Helpers are called from policies running as anon/authenticated.
grant execute on function
  private.jwt_aal(), private.is_admin(public.admin_role[]), private.is_student(),
  private.is_verified_student(), private.business_role(uuid), private.is_business_owner(uuid),
  private.is_business_member(uuid), private.can_create_content(uuid),
  private.managed_branch_ids(uuid, text), private.can_manage_branch(uuid, text),
  private.staff_device_id(), private.staff_branch_id(), private.staff_business_id(),
  private.is_partner_member(uuid), private.is_any_partner(),
  private.offer_branch_ids(uuid), private.template_branch_ids(uuid), private.event_branch_ids(uuid),
  private.scope_visible(uuid, uuid[], uuid), private.scope_editable(uuid, uuid[], uuid),
  private.parent_ref(text, uuid), private.content_business_id(text, uuid),
  private.is_case_reporter(uuid), private.card_user_id(uuid), private.team_member_business_id(uuid)
to anon, authenticated;
grant usage on type private.parent_ref to anon, authenticated;
-- private.setting() is NOT granted: apps use public.get_client_settings().

-- ============================================================
-- Custom Access Token Hook (§6.2). Adds the "stuco" claim.
-- Claims are for app routing/UX only; RLS never trusts them.
-- Lives in private (docs/architecture/backend-supabase.md), so PostgREST never exposes it.
-- Enabled locally in supabase/config.jsonc; on hosted projects under Dashboard → Auth → Hooks.
-- ============================================================
create or replace function private.custom_access_token_hook(event jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid      uuid  := (event ->> 'user_id')::uuid;
  v_claims   jsonb := coalesce(event -> 'claims', '{}'::jsonb);
  v_roles    text[] := '{}';
  v_staff    jsonb;
  v_admin    text;
  v_partners jsonb;
begin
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
grant  usage   on schema private to supabase_auth_admin;
grant  execute on function private.custom_access_token_hook(jsonb) to supabase_auth_admin;

-- ============================================================
-- Protected columns (§6.3.4)
-- Clients (anon/authenticated) may not change listed columns. RPCs run as the
-- function owner and Edge Functions as service_role, so they pass. Admins (aal2) pass.
-- ============================================================
create or replace function private.tg_protect_columns()
returns trigger language plpgsql as $$
declare
  c     text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if private.is_admin() then return new; end if;
  foreach c in array tg_argv loop
    if (v_new -> c) is distinct from (v_old -> c) then
      raise exception 'Column "%" can only be changed by STUCO', c
        using errcode = '42501', hint = 'Use the matching RPC or Edge Function';
    end if;
  end loop;
  return new;
end $$;

-- referral_recorded_at (D38a) is stamped once by svc_profile_bootstrap and never cleared;
-- analytics_opt_in_at (D59) is stamped by the trigger below, so clients cannot set either.
create trigger protect_columns before update on public.profiles for each row
  execute function private.tg_protect_columns(
    'id', 'tier', 'status', 'university_id', 'partner_id', 'login_email', 'member_code',
    'deletion_requested_at', 'terms_version', 'created_at',
    'referral_recorded_at', 'analytics_opt_in_at');

-- D59 / STU-83: analytics_opt_in is the student's own toggle; its timestamp is set by
-- the server (now() on opt-in, null on withdrawal). Fires after protect_columns
-- (triggers run in name order), so the client-supplied value has already been checked.
create or replace function private.tg_stamp_analytics_opt_in()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.analytics_opt_in is distinct from old.analytics_opt_in then
    new.analytics_opt_in_at := case when new.analytics_opt_in then now() end;
  end if;
  return new;
end $$;
create trigger stamp_analytics_opt_in before update of analytics_opt_in on public.profiles
  for each row execute function private.tg_stamp_analytics_opt_in();

create trigger protect_columns before update on public.businesses for each row
  execute function private.tg_protect_columns(
    'slug', 'status', 'owner_confirmed', 'plan', 'loyalty_enabled', 'founding_partner',
    'founding_partner_discount_pct', 'plan_exception', 'quality_standing', 'trusted',
    'stripe_customer_id', 'home_city_id', 'deleted_at', 'created_by');

create trigger protect_columns before update on public.branches for each row
  execute function private.tg_protect_columns(
    'business_id', 'radius_m', 'status', 'address_verified', 'city_id',
    'moved_from_business_id', 'moved_at', 'deleted_at');

-- Name, address and map location are OWNER-only (F35); managers edit hours, phone etc.
create or replace function private.tg_branch_owner_fields()
returns trigger language plpgsql as $$
begin
  if current_user in ('authenticated', 'anon')
     and not private.is_admin()
     and not private.is_business_owner(old.business_id)
     and (new.name, new.slug, new.address_line1, new.address_line2, new.town, new.postcode,
          new.country_code, new.location::text, new.google_place_id)
         is distinct from
         (old.name, old.slug, old.address_line1, old.address_line2, old.town, old.postcode,
          old.country_code, old.location::text, old.google_place_id) then
    raise exception 'Only the owner can change branch name, address or location' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger branch_owner_fields before update on public.branches
  for each row execute function private.tg_branch_owner_fields();

create trigger protect_columns before update on public.offers for each row
  execute function private.tg_protect_columns(
    'business_id', 'status', 'submitted_at', 'approved_at', 'approved_by', 'rejection_reason',
    'change_request_note', 'pending_changes', 'pending_submitted_at', 'redeemed_count',
    'featured_weight', 'editors_pick', 'edited_by_stuco', 'created_by', 'deleted_at');

create trigger protect_columns before update on public.offer_branches for each row
  execute function private.tg_protect_columns('offer_id', 'redeemed_count', 'sold_out_at');

create trigger protect_columns before update on public.punch_card_templates for each row
  execute function private.tg_protect_columns(
    'business_id', 'status', 'edited_by_stuco', 'created_by', 'deleted_at');

create trigger protect_columns before update on public.events for each row
  execute function private.tg_protect_columns(
    'business_id', 'partner_id', 'status', 'edited_by_stuco', 'created_by', 'deleted_at');

-- Owners edit permission switches; membership changes go through invite/transfer RPCs.
create trigger protect_columns before update on public.team_members for each row
  execute function private.tg_protect_columns(
    'business_id', 'user_id', 'role', 'acting_owner', 'invited_email', 'invited_by',
    'accepted_at', 'removed_at', 'created_at');

-- Inbox: recipients may only mark messages read.
create trigger protect_columns before update on public.notifications for each row
  execute function private.tg_protect_columns(
    'recipient_id', 'type_key', 'business_id', 'title', 'body', 'deep_link', 'data',
    'expires_at', 'created_at');

-- ============================================================
-- Public views (§6.3.3)
-- Owner-privileged views (security_invoker = false): they bypass base-table RLS
-- and expose ONLY safe columns of approved/active/live rows.
-- ⚠️ The Supabase security linter flags these as "security definer views".
--    That is intentional here; record it in ADR-006.
-- NEVER add: till_code, url (affiliate/online), pending_changes, code, url_template.
-- ============================================================

create view public.v_public_cities with (security_invoker = false) as
select c.id, c.slug, c.name, c.country_code, c.currency, c.timezone, c.status, c.launch_at,
       c.guarantee_deadline,
       coalesce(c.guarantee_target, least(2000, ceil(coalesce(c.student_population, 25000) * 0.08)::int))
         as guarantee_target,
       greatest(0, c.founding_partner_places
         - (select count(*) from public.businesses b
            where b.home_city_id = c.id and b.founding_partner and b.deleted_at is null)
         - (select count(*) from private.fp_reservations r
            where r.city_id = c.id and r.consumed_at is null and r.expires_at > now()))::int
         as founding_places_left,
       extensions.st_y(c.centre::extensions.geometry) as centre_lat,
       extensions.st_x(c.centre::extensions.geometry) as centre_lng
from public.cities c
where c.status in ('pre_launch', 'live');

create view public.v_public_businesses with (security_invoker = false) as
select b.id, b.display_name, b.slug, b.type, b.category_id, b.tags, b.description,
       b.logo_url, b.banner_url, b.website, b.instagram, b.tiktok, b.phone, b.home_city_id,
       (select count(*) from public.branches x
        where x.business_id = b.id and x.status = 'active' and x.deleted_at is null)::int as branch_count
from public.businesses b
where b.status = 'approved' and b.deleted_at is null;

create view public.v_public_branches with (security_invoker = false) as
select br.id, br.business_id, b.slug as business_slug, b.display_name as business_name,
       br.name, br.slug, br.address_line1, br.address_line2, br.town, br.postcode, br.country_code,
       br.city_id, br.radius_m, br.timezone, br.opening_hours, br.holiday_closures,
       coalesce(br.phone, b.phone) as phone,
       coalesce(br.instagram, b.instagram) as instagram,
       coalesce(br.banner_url, b.banner_url) as banner_url,          -- falls back to brand (F35)
       br.short_description, b.logo_url,
       extensions.st_y(br.location::extensions.geometry) as lat,
       extensions.st_x(br.location::extensions.geometry) as lng
from public.branches br
join public.businesses b on b.id = br.business_id
where br.status = 'active' and br.deleted_at is null
  and b.status = 'approved' and b.deleted_at is null;

create view public.v_public_offers with (security_invoker = false) as
select o.id, o.business_id, o.title, o.description, o.image_url, o.terms, o.category_id,
       o.audience, o.age_18_plus, o.check_method, o.allow_swipe, o.reveal_only_at_branch,
       o.is_online, o.quantity_mode, o.total_quantity,
       case when o.total_quantity is not null and o.quantity_mode = 'shared'
            then greatest(o.total_quantity - o.redeemed_count, 0) end as left_shared,
       o.frequency, o.cooldown_minutes, o.starts_at, o.ends_at, o.valid_slots,
       o.status, o.featured_weight, o.editors_pick
from public.offers o
join public.businesses b on b.id = o.business_id
where o.status in ('scheduled', 'live', 'sold_out')
  and o.deleted_at is null
  and (o.ends_at is null or o.ends_at > now())
  and b.status = 'approved' and b.deleted_at is null;

create view public.v_public_offer_branches with (security_invoker = false) as
select ob.offer_id, ob.branch_id, ob.quantity,
       case when ob.quantity is not null then greatest(ob.quantity - ob.redeemed_count, 0) end as left_branch,
       ob.sold_out_at is not null as sold_out
from public.offer_branches ob
join public.v_public_offers vo on vo.id = ob.offer_id
join public.branches br on br.id = ob.branch_id
where br.status = 'active' and br.deleted_at is null;

create view public.v_public_events with (security_invoker = false) as
select e.id, e.business_id, e.title, e.description, e.image_url, e.terms, e.badge, e.audience,
       e.starts_at, e.ends_at, e.address, e.url, e.linked_offer_id,
       extensions.st_y(e.location::extensions.geometry) as lat,
       extensions.st_x(e.location::extensions.geometry) as lng,
       (select count(*) from public.event_interests i where i.event_id = e.id)::int as interested_count
from public.events e
where e.status in ('scheduled', 'live')
  and e.deleted_at is null
  and e.ends_at > now() - interval '6 hours';           -- hidden 6 h after end (F19)

create view public.v_public_affiliate_offers with (security_invoker = false) as
select a.id, a.brand_name, a.title, a.description, a.image_url, a.terms, a.category_id,
       a.audience, (a.code is not null) as has_code, a.starts_at, a.ends_at, a.featured_weight
from public.affiliate_offers a
where a.status = 'live' and a.deleted_at is null
  and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now());

grant select on public.v_public_cities, public.v_public_businesses, public.v_public_branches,
                public.v_public_offers, public.v_public_offer_branches, public.v_public_events,
                public.v_public_affiliate_offers
to anon, authenticated;

-- ============================================================
-- Small client RPCs
-- ============================================================

-- Settings the apps may read (C13).
create or replace function public.get_client_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(s.key, s.value), '{}'::jsonb)
  from public.settings s where s.client_visible
$$;
grant execute on function public.get_client_settings() to anon, authenticated;

-- Business context for the Business app and portal (§4.2). Reads tables, not claims.
create or replace function public.get_my_business_context()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'business_id',     b.id,
    'display_name',    b.display_name,
    'role',            tm.role,
    'acting_owner',    tm.acting_owner,
    'owner_confirmed', b.owner_confirmed,
    'status',          b.status,
    'plan',            b.plan,
    'loyalty_enabled', b.loyalty_enabled,
    'single_location', (select count(*) from public.branches x
                        where x.business_id = b.id and x.deleted_at is null and x.status <> 'moved') = 1,
    'branch_ids',      to_jsonb(private.managed_branch_ids(b.id, 'any')),
    'permissions',     jsonb_build_object(
                         'content', tm.role = 'owner' or tm.can_edit_content,
                         'issues',  tm.role = 'owner' or tm.can_reply_issues,
                         'stats',   tm.role = 'owner' or tm.can_view_stats,
                         'devices', tm.role = 'owner' or tm.can_manage_devices,
                         'promote', tm.role = 'owner' or tm.can_promote)
  ) order by b.display_name), '[]'::jsonb)
  from public.team_members tm
  join public.businesses b on b.id = tm.business_id
  where tm.user_id = (select auth.uid())
    and tm.removed_at is null and tm.accepted_at is not null
    and b.deleted_at is null
$$;
grant execute on function public.get_my_business_context() to authenticated;
