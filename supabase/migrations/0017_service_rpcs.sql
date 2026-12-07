-- Imported from STUCO P1 database design, Part 6.
-- ============================================================
-- 0017 · Service RPCs behind the remaining Edge Functions
--        + C21 (resume respects plan limit), C22 (Loyalty switch for FP)
-- ============================================================

-- ---------- New notification types (essential / transactional, ON) ----------
insert into public.notification_types
  (key, category, enabled, channels_allowed, default_on, counts_toward_limits, priority, legal_basis, user_controllable, description)
values
  ('team.invite',       'essential',     true, '{email}',       true, false, 1, 'contract', false, 'Invite to claim a business or join a team (payload.email)'),
  ('team.join_request', 'transactional', true, '{inbox,email}', true, false, 2, 'contract', false, 'A branch asked to join your business'),
  ('team.join_decided', 'transactional', true, '{inbox,email}', true, false, 2, 'contract', false, 'Your join request was approved or declined')
on conflict (key) do nothing;

-- ============================================================
-- C22: punch cards need loyalty_enabled on FP and Pro (D31)
-- ============================================================
create or replace function private.loyalty_active(p_business uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.businesses b
                 where b.id = p_business and b.status = 'approved' and b.deleted_at is null
                   and ((b.plan in ('founding_partner', 'pro') and b.loyalty_enabled) or b.plan_exception))
$$;

-- ============================================================
-- 1. Shared helpers
-- ============================================================

-- Random hex token (invites, device links).
create or replace function private.random_token(p_bytes int default 24)
returns text language sql volatile as $$
  select encode(extensions.gen_random_bytes(p_bytes), 'hex')
$$;

create or replace function private.sha256_hex(p text)
returns text language sql immutable as $$
  select encode(extensions.digest(p, 'sha256'), 'hex')
$$;

create or replace function private.actor_is_admin(p_user uuid, p_roles public.admin_role[] default null)
returns boolean language sql stable security definer set search_path = '' as $$
  -- Service-side check. MFA (aal2) must be verified by the calling Edge Function.
  select exists (select 1 from public.admin_users a
                 where a.user_id = p_user and a.active and (p_roles is null or a.role = any (p_roles)))
$$;

-- Insert a branch from JSON:
-- {name, slug, address_line1, address_line2, town, postcode, country_code,
--  lat, lng, timezone, opening_hours, phone, google_place_id, city_id}
create or replace function private.insert_branch(
  p_business uuid, p jsonb, p_status public.branch_status default 'pending')
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_place text := nullif(p ->> 'google_place_id', '');
  v_dup   uuid;
begin
  if v_place is not null then
    select b.business_id into v_dup from public.branches b
    where b.google_place_id = v_place and b.deleted_at is null limit 1;
    if v_dup is not null then
      perform private.fail('duplicate_place', jsonb_build_object('business_id', v_dup));   -- BP-12 → "request access"
    end if;
  end if;
  if (p ->> 'lat') is null or (p ->> 'lng') is null then perform private.fail('location_required'); end if;

  begin
    insert into public.branches (business_id, name, slug, address_line1, address_line2, town, postcode,
                                 country_code, city_id, location, timezone, opening_hours, phone,
                                 google_place_id, status, address_verified)
    values (p_business, p ->> 'name', lower(p ->> 'slug'), p ->> 'address_line1',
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

create or replace function private.ensure_business_user(p_user uuid, p_full_name text, p_email text, p_phone text default null)
returns void language sql volatile security definer set search_path = '' as $$
  insert into public.business_users (user_id, full_name, email, phone)
  values (p_user, coalesce(nullif(p_full_name, ''), split_part(p_email, '@', 1)), p_email, p_phone)
  on conflict (user_id) do update
    set full_name = coalesce(nullif(excluded.full_name, ''), public.business_users.full_name),
        phone     = coalesce(excluded.phone, public.business_users.phone)
$$;

-- Freeze / restore punch cards when Loyalty goes off / on (D31).
-- Incomplete cards freeze for 12 months. Full ("Reward ready") cards must still be
-- honoured for loyalty.reward_honour_days (30): reward_grace_until is set from the
-- PRE-update status (SET expressions read the old row), and redeem_reward allows them.
create or replace function private.freeze_cards(p_business uuid)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  update public.punch_cards
     set status_before_freeze = status, status = 'frozen', frozen_at = now(),
         reward_grace_until = case when status = 'reward_ready'
                                   then now() + make_interval(days => private.setting_num('loyalty.reward_honour_days', 30)::int)
                              end
   where business_id = p_business and status in ('active', 'reward_ready');
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function private.unfreeze_cards(p_business uuid)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  update public.punch_cards
     set status = coalesce(status_before_freeze, 'active'), status_before_freeze = null, frozen_at = null,
         reward_grace_until = null
   where business_id = p_business and status = 'frozen'
     and frozen_at > now() - make_interval(months => private.setting_num('loyalty.freeze_restore_months', 12)::int);
  get diagnostics n = row_count;
  return n;
end $$;

-- Account closure (D31): every stamp and unclaimed reward expires immediately,
-- including frozen cards still inside their honour window. Completed cards are history.
create or replace function private.expire_business_cards(p_business uuid)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  update public.punch_cards
     set status = 'expired', reward_grace_until = null, status_before_freeze = null
   where business_id = p_business and status in ('active', 'reward_ready', 'frozen');
  get diagnostics n = row_count;
  return n;
end $$;

-- Downgrade to Free (D32): content over the limit is PAUSED, never deleted.
-- Keeps the newest live offer; paused_by = 'business' so the owner can swap which one runs.
create or replace function private.downgrade_to_free(p_business uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_paused int; v_frozen int;
begin
  perform set_config('stuco.actor_type', 'system', true);
  update public.businesses set plan = 'free', loyalty_enabled = false where id = p_business;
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

-- ============================================================
-- 2. Student accounts
-- ============================================================

-- profile-bootstrap: profile, consents, referral, D06 limit. Idempotent.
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
  p_source            text default 'student_app')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_partner public.partners;
  v_n       int;
  v_try     int := 0;
  v_code    char(5);
begin
  select member_code into v_code from public.profiles where id = p_user;
  if found then return jsonb_build_object('created', false, 'member_code', v_code); end if;

  if p_dob > current_date - make_interval(years => private.setting_num('account.min_age', 16)::int) then
    perform private.fail('under_age');
  end if;

  -- D06: max N new student accounts per phone in the window.
  if p_installation_hash is not null then
    select count(*) into v_n from private.installation_signups
    where installation_hash = p_installation_hash
      and created_at > now() - make_interval(days => private.setting_num('devices.new_accounts_window_days', 30)::int);
    if v_n >= private.setting_num('devices.new_accounts_per_install', 2) then
      perform private.fail('device_signup_limit');
    end if;
  end if;

  if nullif(trim(p_partner_code), '') is not null then
    select * into v_partner from public.partners
    where code = upper(trim(p_partner_code)) and status = 'active';
    if not found then perform private.fail('invalid_partner_code'); end if;
  end if;

  if exists (select 1 from public.profiles where login_email = p_email) then
    perform private.fail('email_in_use');
  end if;

  -- Retry only on a (rare) member_code collision.
  loop
    begin
      insert into public.profiles (id, first_name, last_name, date_of_birth, login_email, student_intent,
                                   show_student_offers, home_city_id, partner_id, marketing_opt_in,
                                   marketing_opt_in_at, terms_version, last_active_at)
      values (p_user, trim(p_first_name), trim(p_last_name), p_dob, p_email, p_student_intent,
              p_student_intent, p_home_city, v_partner.id, coalesce(p_marketing, false),
              case when p_marketing then now() end, p_terms_version, now())
      returning member_code into v_code;
      exit;
    exception when unique_violation then
      v_try := v_try + 1;
      if v_try > 5 then raise; end if;
    end;
  end loop;

  insert into public.consent_records (user_id, document, version, granted, source) values
    (p_user, 'student_terms', p_terms_version, true, p_source),
    (p_user, 'privacy',       p_terms_version, true, p_source),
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
      update public.profiles set referral_recorded_at = now()
       where id = p_user and referral_recorded_at is null;
    end if;
  end if;

  if p_installation_hash is not null then
    insert into private.installation_signups (installation_hash, user_id)
    values (p_installation_hash, p_user) on conflict do nothing;
  end if;

  return jsonb_build_object('created', true, 'member_code', v_code);
end $$;

-- verify-uni-start: match the domain, create a pending verification and a code.
-- Returns the raw code ONLY to the Edge Function, which emails it (never to the app).
create or replace function public.svc_start_uni_verification(p_user uuid, p_email text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_email  text := lower(trim(p_email));
  v_domain text := split_part(lower(trim(p_email)), '@', 2);
  v_uni    uuid;
  v_id     uuid;
  v_b      bytea := extensions.gen_random_bytes(4);
  v_code   text;
begin
  if v_domain = '' or position('@' in v_email) = 0 then perform private.fail('invalid_email'); end if;
  if not exists (select 1 from public.profiles where id = p_user and status = 'active') then
    perform private.fail('account_inactive');
  end if;

  -- Exact domain or any parent domain (e.g. student.bath.ac.uk → bath.ac.uk). Longest match wins.
  select ud.university_id into v_uni
  from public.university_domains ud
  where ud.is_student
    and (v_domain = ud.domain::text or v_domain like '%.' || ud.domain::text)
  order by length(ud.domain::text) desc
  limit 1;
  if v_uni is null then return jsonb_build_object('status', 'unknown_domain', 'domain', v_domain); end if;

  if exists (select 1 from public.verifications v
             where v.uni_email = v_email and v.status = 'verified' and v.user_id <> p_user) then
    perform private.fail('email_in_use');
  end if;

  update public.verifications set status = 'expired'
   where user_id = p_user and status = 'pending' and method = 'uni_email';

  insert into public.verifications (user_id, method, uni_email, university_id, status)
  values (p_user, 'uni_email', v_email, v_uni, 'pending')
  returning id into v_id;

  v_code := lpad((((get_byte(v_b, 0)::bigint << 24) | (get_byte(v_b, 1)::bigint << 16)
                  | (get_byte(v_b, 2)::bigint << 8) | get_byte(v_b, 3)::bigint) % 1000000)::text, 6, '0');

  insert into private.verification_codes (verification_id, code_hash, expires_at)
  values (v_id, private.sha256_hex(v_code || private.vault_secret('verification_pepper')),
          now() + interval '10 minutes');

  return jsonb_build_object('status', 'code_sent', 'verification_id', v_id, 'code', v_code,
                            'university_id', v_uni);
end $$;

-- account-delete: request (hidden immediately) and cancel within the grace period (D05).
create or replace function public.svc_request_account_deletion(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.assert_not_last_owner(p_user);            -- 'last_owner' (0016)
  perform set_config('stuco.actor_type', 'student', true);
  update public.profiles set status = 'pending_deletion', deletion_requested_at = now()
   where id = p_user and status in ('active', 'suspended');
  if not found then perform private.fail('not_found'); end if;
  perform private.enqueue('account.deletion', p_user, null,
    jsonb_build_object('stage', 'requested',
      'cancel_until', now() + make_interval(days => private.setting_num('account.deletion_grace_days', 7)::int)),
    'deletion_requested:' || p_user || ':' || current_date);
  return jsonb_build_object('status', 'pending_deletion');
end $$;

create or replace function public.svc_cancel_account_deletion(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.profiles set status = 'active', deletion_requested_at = null
   where id = p_user and status = 'pending_deletion'
     and deletion_requested_at > now() - make_interval(days => private.setting_num('account.deletion_grace_days', 7)::int);
  if not found then perform private.fail('deletion_window_passed'); end if;
  return jsonb_build_object('status', 'active');
end $$;

-- Client: keeps last_active_at current for the inactive-accounts job (max one write per hour).
create or replace function public.touch_activity()
returns void language sql volatile security definer set search_path = '' as $$
  update public.profiles set last_active_at = now(), inactive_warned_at = null
   where id = (select auth.uid())
     and (last_active_at is null or last_active_at < now() - interval '1 hour')
$$;

-- ============================================================
-- 3. Business onboarding, branches, invites, join requests (F09, F37)
-- ============================================================

create or replace function public.svc_business_signup(
  p_user          uuid,
  p_full_name     text,
  p_email         text,
  p_phone         text,
  p_display_name  text,
  p_slug          text,
  p_type          public.business_type,
  p_category      uuid,
  p_is_owner      boolean,          -- false → "I manage this location" (acting owner)
  p_branch        jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_biz uuid; v_branch uuid;
begin
  perform private.ensure_business_user(p_user, p_full_name, p_email, p_phone);

  begin
    insert into public.businesses (display_name, slug, type, category_id, home_city_id, status,
                                   owner_confirmed, default_check_method, created_by)
    values (trim(p_display_name), lower(p_slug), p_type, p_category,
            nullif(p_branch ->> 'city_id', '')::uuid, 'pending', p_is_owner,
            coalesce((private.setting('redeem.default_check_method') #>> '{}')::public.check_method, 'swipe'),
            p_user)
    returning id into v_biz;
  exception when unique_violation then
    perform private.fail('slug_taken');
  end;

  v_branch := private.insert_branch(v_biz, p_branch);    -- also checks duplicate Google place

  insert into public.team_members (business_id, user_id, role, acting_owner, all_branches, accepted_at)
  values (v_biz, p_user, 'owner', not p_is_owner, true, now());   -- accepted_at is required for access

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_user, 'business_user', 'business.signup', 'public.businesses', v_biz::text,
          jsonb_build_object('acting_owner', not p_is_owner, 'branch_id', v_branch));
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'business', 'id', v_biz));

  return jsonb_build_object('business_id', v_biz, 'branch_id', v_branch, 'owner_confirmed', p_is_owner);
end $$;

-- Owner adds a branch. Free plan: 1 location (D27). FP/Pro: extra location changes billing.
create or replace function public.svc_add_branch(p_actor uuid, p_business uuid, p_branch jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.businesses; v_n int; v_id uuid;
begin
  if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
  select * into b from public.businesses where id = p_business and deleted_at is null for update;
  select count(*) into v_n from public.branches
  where business_id = p_business and deleted_at is null and status in ('pending', 'active');
  if b.plan = 'free' and not b.plan_exception and v_n >= private.setting_num('plan.free_locations', 1) then
    perform private.fail('plan_limit_locations');
  end if;
  v_id := private.insert_branch(p_business, p_branch);
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, 'business_user', 'branch.add', 'public.branches', v_id::text, jsonb_build_object('business_id', p_business));
  return jsonb_build_object('branch_id', v_id, 'billing_update_required', b.plan in ('founding_partner', 'pro'));
end $$;

-- invite-send: claim_business (admin, 14 d), manager (owner, 7 d), owner_handover (owner, 7 d).
-- Returns the raw token once; only its hash is stored.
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
    jsonb_build_object('email', lower(p_email), 'kind', p_kind, 'invite_id', v_id, 'expires_at', v_exp), null);

  return jsonb_build_object('invite_id', v_id, 'token', v_token, 'expires_at', v_exp);
end $$;

-- invite-accept. p_email must come from the verified login token, not the request body.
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
    if i.accepted_by = p_user then return jsonb_build_object('replayed', true, 'business_id', i.business_id); end if;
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

-- Branch asks to join an existing brand (F37 C). Owners decide; admin after 7 days.
create or replace function public.svc_request_join_brand(
  p_user uuid, p_business uuid, p_branch jsonb, p_full_name text, p_email text, p_phone text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.businesses where id = p_business and deleted_at is null) then
    perform private.fail('not_found');
  end if;
  perform private.ensure_business_user(p_user, p_full_name, p_email, p_phone);
  if exists (select 1 from private.invites where kind = 'join_brand' and business_id = p_business
             and created_by = p_user and accepted_at is null and revoked_at is null and expires_at > now()) then
    perform private.fail('request_pending');
  end if;

  insert into private.invites (kind, token_hash, business_id, email, payload, created_by, expires_at)
  values ('join_brand', private.sha256_hex(private.random_token(24)), p_business, lower(p_email),
          jsonb_build_object('branch', p_branch, 'requester_name', p_full_name), p_user, now() + interval '7 days')
  returning id into v_id;

  perform private.enqueue_many('team.join_request', private.business_owner_ids(p_business), p_business,
    jsonb_build_object('request_id', v_id, 'branch_name', p_branch ->> 'name', 'requester', p_full_name),
    'join_request:' || v_id);
  return jsonb_build_object('request_id', v_id);
end $$;

create or replace function public.svc_decide_join_brand(p_actor uuid, p_request uuid, p_approve boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare i private.invites; v_branch uuid; v_tm uuid;
begin
  select * into i from private.invites where id = p_request and kind = 'join_brand' for update;
  if not found or i.revoked_at is not null or i.accepted_at is not null then perform private.fail('not_found'); end if;
  if not (private.actor_is_owner(p_actor, i.business_id)
          or (i.expires_at < now() and private.actor_is_admin(p_actor, '{super_admin,sales}'))) then
    perform private.fail('not_allowed');
  end if;

  if p_approve then
    v_branch := private.insert_branch(i.business_id, i.payload -> 'branch');
    insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, invited_by)
    values (i.business_id, i.created_by, 'manager', false, now(), p_actor)
    on conflict (business_id, user_id) where removed_at is null and user_id is not null do nothing
    returning id into v_tm;
    if v_tm is null then
      select id into v_tm from public.team_members
      where business_id = i.business_id and user_id = i.created_by and removed_at is null;
    end if;
    insert into public.team_member_branches (team_member_id, branch_id) values (v_tm, v_branch) on conflict do nothing;
    update private.invites set accepted_at = now(), accepted_by = p_actor where id = i.id;
  else
    update private.invites set revoked_at = now() where id = i.id;
  end if;

  perform private.enqueue('team.join_decided', i.created_by, i.business_id,
    jsonb_build_object('approved', p_approve, 'branch_id', v_branch), 'join_decided:' || i.id);
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, 'business_user', 'join_brand.decide', 'public.businesses', i.business_id::text,
          jsonb_build_object('approved', p_approve, 'requester', i.created_by, 'branch_id', v_branch));
  return jsonb_build_object('approved', p_approve, 'branch_id', v_branch);
end $$;

-- ============================================================
-- 4. Staff devices (F11, BA-02/03)
-- ============================================================

create or replace function public.svc_create_device_link(p_actor uuid, p_branch uuid, p_name text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_nonce text := private.random_token(32); v_exp timestamptz; v_biz uuid;
begin
  if not private.actor_can_manage_branch(p_actor, p_branch, 'devices') then perform private.fail('not_allowed'); end if;
  select business_id into v_biz from public.branches where id = p_branch and deleted_at is null;
  v_exp := now() + make_interval(secs => private.setting_num('qr.device_link_seconds', 60)::int);
  insert into private.device_link_tokens (nonce, business_id, branch_id, device_name, created_by, expires_at)
  values (v_nonce, v_biz, p_branch, coalesce(nullif(trim(p_name), ''), 'Staff device'), p_actor, v_exp);
  return jsonb_build_object('nonce', v_nonce, 'expires_at', v_exp);
end $$;

-- Called with the NEW device's anonymous auth user id.
create or replace function public.svc_claim_device_link(p_device_auth uuid, p_nonce text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  t   private.device_link_tokens;
  b   public.businesses;
  v_n int;
  v_id uuid;
begin
  select * into t from private.device_link_tokens where nonce = p_nonce for update;
  if not found or t.used_at is not null or t.expires_at < now() then perform private.fail('link_expired'); end if;
  if not private.actor_can_manage_branch(t.created_by, t.branch_id, 'devices') then perform private.fail('not_allowed'); end if;
  if exists (select 1 from public.staff_devices where auth_user_id = p_device_auth) then perform private.fail('already_linked'); end if;

  select * into b from public.businesses where id = t.business_id for update;
  select count(*) into v_n from public.staff_devices where business_id = t.business_id and revoked_at is null;
  if b.plan = 'free' and not b.plan_exception and v_n >= private.setting_num('plan.free_staff_devices', 1) then
    perform private.fail('plan_limit_devices');
  end if;

  insert into public.staff_devices (auth_user_id, business_id, branch_id, name, linked_by)
  values (p_device_auth, t.business_id, t.branch_id, t.device_name, t.created_by)
  returning id into v_id;
  update private.device_link_tokens set used_at = now(), used_by_device = v_id where nonce = p_nonce;

  return jsonb_build_object('device_id', v_id, 'business_id', t.business_id, 'branch_id', t.branch_id);
end $$;

-- Returns the device's auth user id so the Edge Function can delete it (kills refresh tokens).
create or replace function public.svc_revoke_device(p_actor uuid, p_device uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare d public.staff_devices;
begin
  select * into d from public.staff_devices where id = p_device for update;
  if not found then perform private.fail('not_found'); end if;
  if not (private.actor_can_manage_branch(p_actor, d.branch_id, 'devices')
          or private.actor_is_admin(p_actor, '{super_admin,support}')) then
    perform private.fail('not_allowed');
  end if;
  if d.revoked_at is null then
    update public.staff_devices set revoked_at = now(), revoked_by = p_actor where id = p_device;
    perform private.broadcast('device:' || p_device, 'revoked', jsonb_build_object('reason', 'removed'));
  end if;
  return jsonb_build_object('auth_user_id', d.auth_user_id);
end $$;

-- account-close (D30, D31, BP-23): the owner (or support/super admin) closes the business.
-- Ends running content, revokes staff devices, expires every stamp and unclaimed reward,
-- ends the lifetime discount permanently and soft-deletes the business. Idempotent: a
-- second call returns replayed = true. The Edge Function deletes the returned device
-- auth users (kills refresh tokens) and cancels the returned Stripe subscriptions.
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
  d           record;
begin
  if not (v_owner or private.actor_is_admin(p_actor, '{super_admin,support}')) then
    perform private.fail('not_allowed');
  end if;
  select * into b from public.businesses where id = p_business for update;
  if not found then perform private.fail('not_found'); end if;
  if b.deleted_at is not null then
    return jsonb_build_object('replayed', true, 'business_id', p_business,
                              'device_auth_user_ids', '[]'::jsonb, 'stripe_subscription_ids', '[]'::jsonb);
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
  update public.subscriptions set discount_pct = 0 where business_id = p_business and discount_pct <> 0;
  update public.businesses set deleted_at = now(), founding_partner_discount_pct = 0 where id = p_business;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (p_actor, case when v_owner then 'business_user' else 'admin' end, 'business.close',
          'public.businesses', p_business::text,
          jsonb_build_object('offers_ended', v_offers, 'events_ended', v_events, 'templates_ended', v_templates,
                             'devices_revoked', cardinality(v_devices), 'cards_expired', v_cards));

  return jsonb_build_object('replayed', false, 'business_id', p_business,
                            'offers_ended', v_offers, 'cards_expired', v_cards,
                            'device_auth_user_ids', to_jsonb(v_devices),
                            'stripe_subscription_ids', to_jsonb(v_subs));
end $$;

-- media-sign: may this person upload an image for this entity?
create or replace function public.svc_can_edit_media(p_actor uuid, p_entity text, p_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare v_biz uuid; v_branches uuid[];
begin
  if private.actor_is_admin(p_actor, '{super_admin,moderator}') then return true; end if;
  case p_entity
    when 'business' then return private.actor_is_owner(p_actor, p_id);
    when 'branch'   then return private.actor_can_manage_branch(p_actor, p_id, 'content');
    when 'offer'    then select business_id into v_biz from public.offers where id = p_id;
                         v_branches := private.offer_branch_ids(p_id);
    when 'punch_card_template' then select business_id into v_biz from public.punch_card_templates where id = p_id;
                         v_branches := private.template_branch_ids(p_id);
    when 'event'    then select business_id into v_biz from public.events where id = p_id;
                         v_branches := private.event_branch_ids(p_id);
    else return false;
  end case;
  if v_biz is null then return false; end if;
  return private.actor_is_owner(p_actor, v_biz)
      or (cardinality(v_branches) > 0 and v_branches <@ private.user_managed_branch_ids(p_actor, v_biz, 'content'));
end $$;

-- ============================================================
-- 5. Billing (F13, F24)
-- ============================================================

-- stripe-checkout step 1: hold a Founding Partner place for 30 min (no overselling the 50).
create or replace function public.svc_reserve_fp_place(p_actor uuid, p_business uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  b       public.businesses;
  c       public.cities;
  v_left  int;
  v_locs  int;
  r       private.fp_reservations;
begin
  if not private.actor_is_owner(p_actor, p_business) then perform private.fail('not_allowed'); end if;
  select * into b from public.businesses where id = p_business and deleted_at is null;
  if b.founding_partner then perform private.fail('already_founding_partner'); end if;
  if b.home_city_id is null then perform private.fail('city_required'); end if;

  select * into c from public.cities where id = b.home_city_id for update;     -- serialises reservations per city
  if c.status not in ('pre_launch', 'live') then perform private.fail('city_not_open'); end if;

  select * into r from private.fp_reservations
  where business_id = p_business and consumed_at is null and expires_at > now() limit 1;
  if found then
    return jsonb_build_object('reservation_id', r.id, 'locations', r.locations, 'city_id', r.city_id,
                              'stripe_customer_id', b.stripe_customer_id, 'replayed', true);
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
                            'stripe_customer_id', b.stripe_customer_id, 'replayed', false);
end $$;

create or replace function public.svc_attach_checkout(p_reservation uuid, p_session text, p_customer text)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_biz uuid;
begin
  update private.fp_reservations set stripe_session_id = p_session where id = p_reservation
  returning business_id into v_biz;
  if p_customer is not null then
    update public.businesses set stripe_customer_id = p_customer
     where id = v_biz and stripe_customer_id is null;
  end if;
end $$;

-- stripe-webhook (checkout.session.completed). Honours payment even if the hold expired.
create or replace function public.svc_apply_founding_partner(
  p_reservation uuid, p_stripe_subscription text, p_stripe_schedule text,
  p_period_start timestamptz, p_period_end timestamptz)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r private.fp_reservations; v_pct int := private.setting_num('plan.fp_lifetime_discount_pct', 30)::int;
begin
  select * into r from private.fp_reservations where id = p_reservation for update;
  if not found then perform private.fail('not_found'); end if;
  if r.consumed_at is not null then return jsonb_build_object('replayed', true, 'business_id', r.business_id); end if;

  perform set_config('stuco.actor_type', 'system', true);
  update public.businesses
     set plan = 'founding_partner', founding_partner = true, founding_partner_discount_pct = v_pct,
         loyalty_enabled = true                          -- C22: FP includes punch cards
   where id = r.business_id;

  insert into public.subscriptions (business_id, stripe_subscription_id, stripe_schedule_id, plan, loyalty,
                                    extra_locations, status, discount_pct, current_period_start, current_period_end)
  values (r.business_id, p_stripe_subscription, p_stripe_schedule, 'founding_partner', true,
          greatest(r.locations - 1, 0), 'active', 0, p_period_start, p_period_end)
  on conflict (stripe_subscription_id) do update
    set stripe_schedule_id = excluded.stripe_schedule_id, status = 'active',
        current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end;

  update private.fp_reservations set consumed_at = now() where id = r.id;
  perform private.unfreeze_cards(r.business_id);

  perform private.enqueue_many('billing.receipt', private.business_owner_ids(r.business_id), r.business_id,
    jsonb_build_object('welcome', 'founding_partner'), 'fp_welcome:' || r.business_id);
  return jsonb_build_object('replayed', false, 'business_id', r.business_id);
end $$;

-- stripe-webhook (customer.subscription.updated / deleted, invoice.*). The Edge Function
-- always re-fetches the subscription from Stripe and passes the current state.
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
  select * into s from public.subscriptions where stripe_subscription_id = p_stripe_subscription for update;

  if found then
    update public.subscriptions
       set plan = p_plan, status = p_status, loyalty = p_loyalty, extra_locations = greatest(p_extra_locations, 0),
           discount_pct = coalesce(p_discount_pct, discount_pct), current_period_start = p_period_start,
           current_period_end = p_period_end, cancel_at_period_end = p_cancel_at_period_end,
           stripe_schedule_id = coalesce(p_schedule, stripe_schedule_id),
           -- New period → reminders can fire again next year.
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

create or replace function public.svc_upsert_invoice(
  p_stripe_invoice text, p_business uuid, p_stripe_subscription text, p_kind text, p_status text,
  p_number text, p_amount_due int, p_amount_paid int, p_tax int, p_currency text,
  p_hosted_url text, p_pdf_url text, p_period_start timestamptz, p_period_end timestamptz,
  p_issued_at timestamptz, p_paid_at timestamptz, p_brand_deal uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_prev text; v_city uuid;
begin
  select status into v_prev from public.invoices where stripe_invoice_id = p_stripe_invoice;
  v_city := coalesce((select city_id from public.brand_deals where id = p_brand_deal),
                     (select home_city_id from public.businesses where id = p_business));

  insert into public.invoices (business_id, subscription_id, brand_deal_id, stripe_invoice_id, number, kind, status,
                               amount_due_minor, amount_paid_minor, tax_minor, currency, city_id,
                               hosted_invoice_url, pdf_url, period_start, period_end, issued_at, paid_at)
  values (p_business, (select id from public.subscriptions where stripe_subscription_id = p_stripe_subscription),
          p_brand_deal, p_stripe_invoice, p_number, p_kind, p_status, p_amount_due, p_amount_paid, p_tax,
          upper(p_currency), v_city, p_hosted_url, p_pdf_url, p_period_start, p_period_end, p_issued_at, p_paid_at)
  on conflict (stripe_invoice_id) do update
    set status = excluded.status, amount_due_minor = excluded.amount_due_minor,
        amount_paid_minor = excluded.amount_paid_minor, tax_minor = excluded.tax_minor,
        hosted_invoice_url = excluded.hosted_invoice_url, pdf_url = excluded.pdf_url, paid_at = excluded.paid_at;

  if p_status = 'paid' and v_prev is distinct from 'paid' and p_business is not null then
    perform private.enqueue_many('billing.receipt', private.business_owner_ids(p_business), p_business,
      jsonb_build_object('invoice', p_stripe_invoice, 'amount_minor', p_amount_paid, 'pdf_url', p_pdf_url),
      'receipt:' || p_stripe_invoice);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Webhook de-duplication: true the first time an event id is seen.
create or replace function public.svc_record_stripe_event(p_id text, p_type text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare n int;
begin
  insert into private.stripe_events (id, type) values (p_id, p_type) on conflict do nothing;
  get diagnostics n = row_count;
  return n = 1;
end $$;

create or replace function public.svc_finish_stripe_event(p_id text, p_error text default null)
returns void language sql volatile security definer set search_path = '' as $$
  update private.stripe_events set processed_at = now(), error = p_error where id = p_id
$$;

-- Student Guarantee (cron-dispatch job 'guarantee_extend').
create or replace function public.svc_guarantee_targets(p_city uuid)
returns table (business_id uuid, stripe_subscription_id text, current_period_end timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.id, s.stripe_subscription_id, s.current_period_end
  from public.businesses b
  join public.subscriptions s on s.business_id = b.id and s.status in ('active', 'past_due')
  where b.home_city_id = p_city and b.founding_partner and b.deleted_at is null
    and s.guarantee_extended_at is null
$$;

create or replace function public.svc_mark_guarantee_extended(p_business uuid, p_new_period_end timestamptz)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  update public.subscriptions
     set guarantee_extended_at = now(), current_period_end = p_new_period_end
   where business_id = p_business and status in ('active', 'past_due');
  perform private.enqueue_many('billing.guarantee_extended', private.business_owner_ids(p_business), p_business,
    jsonb_build_object('new_period_end', p_new_period_end), 'guarantee:' || p_business);
end $$;

-- Client: owner switches punch cards (Loyalty) on/off (D31, BP-100).
-- Price change happens at renewal via billing-sync; cards freeze/restore now.
create or replace function public.set_loyalty(p_business uuid, p_enabled boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare b public.businesses; v_cards int := 0;
begin
  if not private.is_business_owner(p_business) then perform private.fail('not_allowed'); end if;
  select * into b from public.businesses where id = p_business for update;
  if b.plan not in ('founding_partner', 'pro') then perform private.fail('plan_required'); end if;
  if b.loyalty_enabled = p_enabled then return jsonb_build_object('loyalty', p_enabled, 'changed', false); end if;

  update public.businesses set loyalty_enabled = p_enabled where id = p_business;
  v_cards := case when p_enabled then private.unfreeze_cards(p_business) else private.freeze_cards(p_business) end;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values ((select auth.uid()), 'business_user', 'loyalty.toggle', 'public.businesses', p_business::text,
          jsonb_build_object('enabled', p_enabled, 'cards_affected', v_cards));
  return jsonb_build_object('loyalty', p_enabled, 'changed', true, 'cards_affected', v_cards,
                            'billing_update_required', true);
end $$;

-- C21: resume respects the Free plan limit. Otherwise identical to 0013b.
create or replace function public.set_offer_paused(p_offer uuid, p_paused boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  o        public.offers;
  b        public.businesses;
  v_next   public.content_status;
  v_active int;
begin
  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if not private.scope_editable(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_allowed');
  end if;

  if p_paused then
    if o.status not in ('scheduled', 'live', 'sold_out') then perform private.fail('not_live'); end if;
    v_next := 'paused';
    update public.offers set status = 'paused', paused_by = 'business' where id = o.id;
  else
    if o.status <> 'paused' then perform private.fail('not_paused'); end if;
    if o.paused_by <> 'business' then perform private.fail('paused_by_stuco'); end if;
    if o.ends_at is not null and o.ends_at <= now() then perform private.fail('ended'); end if;
    select * into b from public.businesses where id = o.business_id;
    if b.plan = 'free' and not b.plan_exception then
      select count(*) into v_active from public.offers x
      where x.business_id = o.business_id and x.id <> o.id and x.deleted_at is null
        and x.status in ('awaiting_owner', 'pending_review', 'scheduled', 'live', 'sold_out');
      if v_active >= private.setting_num('plan.free_live_offers', 1) then perform private.fail('plan_limit'); end if;
    end if;
    v_next := case
      when o.starts_at > now() then 'scheduled'
      when o.quantity_mode = 'shared' and o.total_quantity is not null and o.redeemed_count >= o.total_quantity then 'sold_out'
      else 'live' end;
    update public.offers set status = v_next, paused_by = null where id = o.id;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', case when p_paused then 'offer.pause' else 'offer.resume' end,
          'public.offers', o.id::text, jsonb_build_object('status', v_next));
  return jsonb_build_object('status', v_next);
end $$;

-- Client: submit a punch card template for review (same rules as offers).
create or replace function public.submit_punch_card_template(p_template uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare t public.punch_card_templates; b public.businesses; v_next public.content_status;
begin
  select * into t from public.punch_card_templates where id = p_template and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if not private.scope_editable(t.business_id, private.template_branch_ids(t.id), t.created_by) then
    perform private.fail('not_allowed');
  end if;
  if t.status not in ('draft', 'changes_requested') then perform private.fail('not_editable'); end if;
  if not private.loyalty_active(t.business_id) then perform private.fail('loyalty_off'); end if;
  if cardinality(private.template_branch_ids(t.id)) = 0 then perform private.fail('branch_required'); end if;

  select * into b from public.businesses where id = t.business_id;
  v_next := case when private.business_role(b.id) = 'manager' and b.owner_approval_required
                 then 'awaiting_owner' else 'pending_review' end;
  update public.punch_card_templates set status = v_next, last_edited_by = (select auth.uid()) where id = t.id;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values ((select auth.uid()), 'business_user', 'template.submit', 'public.punch_card_templates', t.id::text,
          jsonb_build_object('status', v_next));
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'punch_card_template', 'id', t.id));
  return jsonb_build_object('status', v_next);
end $$;

-- ============================================================
-- 6. Partners (F14)
-- ============================================================

-- D36 / PTR-14: every Partner account (cash and non-cash) is 18+. The applicant must
-- confirm it; the server refuses the application otherwise.
create or replace function public.svc_partner_apply(
  p_user uuid, p_name text, p_type public.partner_type, p_university uuid, p_city uuid,
  p_code text, p_email text, p_social jsonb default '{}'::jsonb, p_reach text default null,
  p_terms_version text default null, p_age_18_confirmed boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not coalesce(p_age_18_confirmed, false) then
    perform private.fail('age_confirmation_required',
      jsonb_build_object('min_age', private.setting_num('partner.min_age', 18)::int));
  end if;
  begin
    insert into public.partners (name, type, university_id, city_id, code, status, contact_email,
                                 social_links, expected_reach, terms_version, age_18_confirmed)
    values (trim(p_name), p_type, p_university, p_city, upper(trim(p_code)), 'applied', lower(p_email),
            coalesce(p_social, '{}'::jsonb), p_reach, p_terms_version, true)
    returning id into v_id;
  exception when unique_violation then
    perform private.fail('code_taken');
  end;
  if p_user is not null then
    insert into public.partner_users (partner_id, user_id, role) values (v_id, p_user, 'lead');
    if p_terms_version is not null then
      insert into public.consent_records (user_id, document, version, source)
      values (p_user, 'partner_terms', p_terms_version, 'web');
    end if;
  end if;
  perform private.broadcast('admin:queue', 'partner_applied', jsonb_build_object('partner_id', v_id));
  return jsonb_build_object('partner_id', v_id);
end $$;

-- Encrypted bank / PayPal / Students' Union details (lead only).
create or replace function public.svc_set_partner_payout_details(
  p_user uuid, p_partner uuid, p_method text, p_details jsonb)
returns void language plpgsql volatile security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.partner_users where partner_id = p_partner and user_id = p_user and role = 'lead') then
    perform private.fail('not_allowed');
  end if;
  if p_method not in ('bank', 'paypal', 'students_union') then perform private.fail('invalid_method'); end if;
  insert into private.partner_payout_details (partner_id, details_enc)
  values (p_partner, extensions.pgp_sym_encrypt(p_details::text, private.vault_secret('partner_details_key')))
  on conflict (partner_id) do update set details_enc = excluded.details_enc, updated_at = now();
  update public.partners set payout_method = p_method where id = p_partner;
end $$;

-- Client (finance admin): payout list for a month, with decrypted details.
create or replace function public.admin_payout_export(p_period date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin('{super_admin,finance}') then perform private.fail('not_allowed'); end if;
  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id)
  values ((select auth.uid()), 'admin', 'payout.export', 'public.partner_payouts', p_period::text);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'payout_id', po.id, 'partner', pt.name, 'code', pt.code, 'amount_minor', po.amount_minor,
             'currency', po.currency, 'status', po.status, 'method', pt.payout_method,
             'details', case when d.details_enc is not null
                             then extensions.pgp_sym_decrypt(d.details_enc, private.vault_secret('partner_details_key'))::jsonb end)
           order by pt.name)
    from public.partner_payouts po
    join public.partners pt on pt.id = po.partner_id
    left join private.partner_payout_details d on d.partner_id = pt.id
    where po.period = date_trunc('month', p_period)::date), '[]'::jsonb);
end $$;
-- Note: STABLE + audit insert is not allowed; see grants block — function redefined VOLATILE below.

create or replace function public.admin_mark_payout_paid(p_payout uuid, p_reference text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare po public.partner_payouts;
begin
  if not private.is_admin('{super_admin,finance}') then perform private.fail('not_allowed'); end if;
  select * into po from public.partner_payouts where id = p_payout for update;
  if not found then perform private.fail('not_found'); end if;
  if po.status = 'paid' then return jsonb_build_object('replayed', true); end if;

  update public.partner_payouts set status = 'paid', paid_at = now(), paid_by = (select auth.uid()), reference = p_reference
   where id = p_payout;
  update public.partner_earnings set status = 'paid' where payout_id = p_payout and status = 'available';

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values ((select auth.uid()), 'admin', 'payout.paid', 'public.partner_payouts', p_payout::text,
          jsonb_build_object('amount_minor', po.amount_minor, 'reference', p_reference));
  perform private.enqueue_many('partner.statement',
    (select coalesce(array_agg(user_id), '{}') from public.partner_users where partner_id = po.partner_id),
    null, jsonb_build_object('payout_id', p_payout, 'amount_minor', po.amount_minor), 'payout_paid:' || p_payout);
  return jsonb_build_object('replayed', false);
end $$;

-- ============================================================
-- 7. Affiliate (F16)
-- ============================================================

-- affiliate-click: click id + tracked URL (+ code if the offer has one).
create or replace function public.svc_affiliate_click(p_user uuid, p_offer uuid, p_platform text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  a      public.affiliate_offers;
  v_cid  text;
  v_b    bytea := extensions.gen_random_bytes(20);
begin
  select * into a from public.affiliate_offers
  where id = p_offer and status = 'live' and deleted_at is null
    and starts_at <= now() and (ends_at is null or ends_at > now());
  if not found then perform private.fail('not_live'); end if;
  if a.audience = 'students_only' and not private.user_is_verified(p_user) then perform private.fail('tier_locked'); end if;

  -- 'stc_' + 20 base32 characters (a–z, 2–7). No personal data in the id.
  select 'stc_' || string_agg(substr('abcdefghijklmnopqrstuvwxyz234567', (get_byte(v_b, i) % 32) + 1, 1), '' order by i)
    into v_cid from generate_series(0, 19) i;

  insert into public.affiliate_clicks (click_id, affiliate_offer_id, user_id, city_id, platform)
  values (v_cid, a.id, p_user, (select home_city_id from public.profiles where id = p_user), p_platform);

  return jsonb_build_object('click_id', v_cid, 'url', replace(a.url_template, '{click_id}', v_cid), 'code', a.code);
end $$;

-- Client (finance admin): monthly commission import.
-- p_rows: [{"click_id","status":"pending|approved|reversed","commission_minor","currency","network_ref"}]
create or replace function public.admin_affiliate_import(p_rows jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r jsonb; v_m int := 0; v_u int := 0; n int;
begin
  if not private.is_admin('{super_admin,finance}') then perform private.fail('not_allowed'); end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    update public.affiliate_clicks
       set commission_status = r ->> 'status', commission_minor = (r ->> 'commission_minor')::int,
           currency = upper(r ->> 'currency'), network_ref = r ->> 'network_ref', matched_at = now()
     where click_id = r ->> 'click_id' and (r ->> 'status') in ('pending', 'approved', 'reversed');
    get diagnostics n = row_count;
    if n = 1 then v_m := v_m + 1; else v_u := v_u + 1; end if;
  end loop;
  insert into public.audit_log (actor_id, actor_type, action, entity, after)
  values ((select auth.uid()), 'admin', 'affiliate.import', 'public.affiliate_clicks',
          jsonb_build_object('matched', v_m, 'unmatched', v_u));
  return jsonb_build_object('matched', v_m, 'unmatched', v_u);
end $$;

-- ============================================================
-- 8. Notify worker (§9)
-- ============================================================

-- Claim a batch; parallel workers never get the same rows.
create or replace function public.svc_claim_messages(p_limit int default 200)
returns setof private.message_queue language sql volatile security definer set search_path = '' as $$
  update private.message_queue q
     set status = 'processing', attempts = q.attempts + 1
   where q.id in (select id from private.message_queue
                  where status = 'queued' and not_before <= now()
                  order by id limit least(greatest(p_limit, 1), 500)
                  for update skip locked)
  returning q.*
$$;

-- Finish a message. Failures retry up to 5 times with backoff.
create or replace function public.svc_finish_message(p_id bigint, p_status text, p_error text default null,
                                                     p_defer_until timestamptz default null)
returns void language sql volatile security definer set search_path = '' as $$
  update private.message_queue
     set status = case
                    when p_status = 'deferred' then 'queued'
                    when p_status = 'failed' and attempts < 5 then 'queued'
                    else p_status end,
         not_before = case
                    when p_status = 'deferred' then coalesce(p_defer_until, now() + interval '1 hour')
                    when p_status = 'failed' and attempts < 5 then now() + make_interval(mins => power(2, attempts)::int)
                    else not_before end,
         last_error = p_error,
         processed_at = case when p_status in ('sent', 'suppressed') or (p_status = 'failed' and attempts >= 5) then now() end
   where id = p_id
$$;

-- Decide channels for one recipient: kill switch → type → flag → preferences/consent
-- → quiet hours → limits. Essential types skip quiet hours and limits.
create or replace function public.svc_check_message(p_user uuid, p_type text, p_business uuid default null)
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
    return jsonb_build_object('allowed', true, 'channels', to_jsonb(t.channels_allowed));
  end if;

  select coalesce(array_agg(c::text), '{}') into v_ch
  from unnest(t.channels_allowed) c
  where not t.user_controllable
     or coalesce((select np.enabled from public.notification_preferences np
                  where np.user_id = p_user and np.type_key = p_type and np.channel = c), t.default_on);

  if t.legal_basis = 'consent' then                    -- marketing email needs current consent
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

create or replace function public.svc_log_message(
  p_queue bigint, p_type text, p_user uuid, p_channel public.notification_channel, p_business uuid,
  p_status text, p_reason text default null, p_counts boolean default false, p_provider text default null)
returns void language sql volatile security definer set search_path = '' as $$
  insert into private.message_log (queue_id, type_key, recipient_id, channel, business_id, status,
                                   held_back_reason, counts_toward_limits, provider_id)
  values (p_queue, p_type, p_user, p_channel, p_business, p_status, p_reason, p_counts, p_provider)
$$;

-- ============================================================
-- 9. Admin users
-- ============================================================
create or replace function public.admin_set_admin(p_user uuid, p_role public.admin_role, p_active boolean default true)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.is_admin('{super_admin}') then perform private.fail('not_allowed'); end if;
  if p_user = (select auth.uid()) and not p_active then perform private.fail('cannot_deactivate_self'); end if;
  perform set_config('stuco.actor_type', 'admin', true);
  insert into public.admin_users (user_id, role, active) values (p_user, p_role, p_active)
  on conflict (user_id) do update set role = excluded.role, active = excluded.active;
  return jsonb_build_object('user_id', p_user, 'role', p_role, 'active', p_active);
end $$;

-- ============================================================
-- 10. Fix: admin_payout_export writes to audit_log, so it must be VOLATILE.
-- ============================================================
alter function public.admin_payout_export(date) volatile;

-- ============================================================
-- 11. Grants
-- ============================================================
do $$
declare
  f regprocedure;
  c_auth constant text[] := array['touch_activity','set_loyalty','set_offer_paused','submit_punch_card_template',
    'admin_payout_export','admin_mark_payout_paid','admin_affiliate_import','admin_set_admin'];
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and (p.proname like 'svc\_%' or p.proname = any (c_auth))
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if (select proname from pg_proc where oid = f) = any (c_auth) then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end $$;

revoke execute on function private.insert_branch(uuid, jsonb, public.branch_status),
                           private.ensure_business_user(uuid, text, text, text),
                           private.freeze_cards(uuid), private.unfreeze_cards(uuid),
                           private.expire_business_cards(uuid),
                           private.downgrade_to_free(uuid), private.random_token(int),
                           private.actor_is_admin(uuid, public.admin_role[])
from public, anon, authenticated;

-- ============================================================
-- 12. Private SECURITY DEFINER functions: no client EXECUTE (C7, defence in depth)
-- `alter default privileges in schema private revoke execute ... from public` (0001)
-- cannot remove the global default, which grants EXECUTE on every new function to
-- PUBLIC, so without this sweep every private job and helper would be executable by
-- anon and authenticated (both have USAGE on private). PostgREST does not expose
-- private, so this is a second line of defence. Revoke from PUBLIC, anon and
-- authenticated on every SECURITY DEFINER function in private that was not granted
-- to a client role explicitly; the RLS helpers granted in 0011 keep their grants.
-- Runs last because 0017 is the last migration that creates private functions; any
-- later migration adding one must revoke it explicitly (01_structure.test.sql checks).
-- Triggers are unaffected: EXECUTE on a trigger function is checked only at CREATE TRIGGER.
-- ============================================================
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.prosecdef
      and not exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
         where a.privilege_type = 'EXECUTE'
           and a.grantee in (to_regrole('anon')::oid, to_regrole('authenticated')::oid))
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
