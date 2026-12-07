-- Imported from STUCO P1 database design, Part 5b. Placeholder make_world removed; full version used,
-- with loyalty_enabled = true on Business 1 (C22, Part 6).
-- Local test database only. Creates a "tests" schema with helpers.
create extension if not exists pgtap with schema extensions;
create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

create table if not exists tests.world (key text primary key, id uuid not null);
grant select on tests.world to anon, authenticated, service_role;

-- Look up a fixture id (works under any role).
create or replace function tests.id(p_key text) returns uuid
language sql stable security definer set search_path = '' as $$
  select w.id from tests.world w where w.key = p_key
$$;

create or replace function tests.put(p_key text, p_id uuid) returns uuid
language sql as $$
  insert into tests.world values (p_key, p_id) on conflict (key) do update set id = excluded.id returning id
$$;

-- Minimal auth user.
create or replace function tests.new_user(p_email text) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, aud, role) values (v, p_email, 'authenticated', 'authenticated');
  return v;
end $$;

-- Switch to a signed-in user. Lasts until the end of the test transaction.
create or replace function tests.as_user(p_uid uuid, p_aal text default 'aal1') returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_uid, 'role', 'authenticated', 'aal', p_aal)::text, true);
  perform set_config('request.jwt.claim.sub', p_uid::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create or replace function tests.as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'anon', true);
end $$;

create or replace function tests.as_service() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('role', 'service_role', true);
end $$;

-- Back to the migration owner (session user), no JWT.
create or replace function tests.as_owner() returns void language plpgsql as $$
begin
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
end $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- A student (verified or member).
create or replace function tests.make_student(p_key text, p_verified boolean default true) returns uuid
language plpgsql as $$
declare v uuid := tests.new_user(p_key || '@example.test');
begin
  insert into public.profiles (id, first_name, last_name, date_of_birth, login_email, student_intent,
                               show_student_offers, tier, university_id, home_city_id, terms_version)
  values (v, initcap(p_key), 'Test', '2004-01-01', p_key || '@example.test', p_verified, p_verified,
          case when p_verified then 'verified_student' else 'member' end::public.user_tier,
          case when p_verified then tests.id('uni') end, tests.id('city'), 'test-v1');
  if p_verified then
    insert into public.verifications (user_id, method, uni_email, university_id, status, verified_at, expires_at)
    values (v, 'uni_email', p_key || '@test.ac.uk', tests.id('uni'), 'verified', now(), now() + interval '1 year');
  end if;
  return tests.put(p_key, v);
end $$;

-- An offer with sensible defaults; every argument can be overridden.
create or replace function tests.make_offer(
  p_key        text,
  p_audience   text    default 'everyone',
  p_frequency  text    default 'unlimited',
  p_qty        int     default null,
  p_mode       text    default 'shared',
  p_method     text    default 'swipe',
  p_branches   text[]  default array['branch_a', 'branch_b'],
  p_branch_qty int     default null,
  p_daily      int     default null,
  p_till       text    default null,
  p_status     text    default 'live',
  p_starts     timestamptz default now() - interval '1 hour',
  p_business   text    default 'biz') returns uuid
language plpgsql as $$
declare v uuid; b text;
begin
  insert into public.offers (business_id, title, description, image_url, terms, audience, check_method,
                             till_code, quantity_mode, total_quantity, frequency, daily_limit, starts_at,
                             status, created_by)
  values (tests.id(p_business), 'Offer ' || p_key, 'A test offer description long enough.',
          'https://img.test/o.jpg', 'Test terms.', p_audience::public.audience, p_method::public.check_method,
          coalesce(p_till, case when p_method in ('till_code', 'online_code') then 'STUCO10' end),
          p_mode::public.quantity_mode, p_qty, p_frequency::public.use_frequency, p_daily, p_starts,
          p_status::public.content_status, tests.id('owner'))
  returning id into v;
  foreach b in array p_branches loop
    insert into public.offer_branches (offer_id, branch_id, quantity) values (v, tests.id(b), p_branch_qty);
  end loop;
  return tests.put(p_key, v);
end $$;

-- Swipe helper (confirmed location, fresh idempotency key unless given).
create or replace function tests.swipe(p_user uuid, p_offer uuid, p_branch text default 'branch_a',
                                       p_idem text default null, p_geo text default 'confirmed') returns jsonb
language sql as $$
  select public.redeem_offer(p_user, p_offer, tests.id(p_branch), 'swipe',
                             coalesce(p_idem, gen_random_uuid()::text), p_geo, 5, 10)
$$;

-- The shared world: city, university, two businesses, branches, team, device, partner, admins.
create or replace function tests.make_world() returns void language plpgsql as $$
declare v uuid; v_tm uuid;
begin
  insert into public.cities (slug, name, status, launch_at, centre)
  values ('testcity', 'Test City', 'live', now() - interval '1 month',
          'SRID=4326;POINT(-2.3590 51.3811)') returning id into v;
  perform tests.put('city', v);

  insert into public.universities (name, short_name, city_id) values ('Test University', 'TU', v) returning id into v;
  perform tests.put('uni', v);
  insert into public.university_domains (domain, university_id) values ('test.ac.uk', v);

  -- Business 1: Founding Partner, two branches 300 m apart.
  insert into public.businesses (display_name, slug, status, plan, founding_partner, loyalty_enabled, home_city_id)
  values ('Café Test', 'cafe-test', 'approved', 'founding_partner', true, true, tests.id('city')) returning id into v;
  perform tests.put('biz', v);
  insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
  values (v, 'Branch A', 'branch-a', '1 Test St', 'Bath', 'BA1 1AA', tests.id('city'),
          'SRID=4326;POINT(-2.3590 51.3811)', 'active') returning id into v;
  perform tests.put('branch_a', v);
  insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
  values (tests.id('biz'), 'Branch B', 'branch-b', '9 Test St', 'Bath', 'BA1 2BB', tests.id('city'),
          'SRID=4326;POINT(-2.3550 51.3830)', 'active') returning id into v;
  perform tests.put('branch_b', v);

  -- Owner (all branches) and manager scoped to Branch A.
  v := tests.put('owner', tests.new_user('owner@example.test'));
  insert into public.business_users (user_id, full_name, email) values (v, 'Olive Owner', 'owner@example.test');
  insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
  values (tests.id('biz'), v, 'owner', true, now());

  v := tests.put('manager', tests.new_user('manager@example.test'));
  insert into public.business_users (user_id, full_name, email) values (v, 'Mo Manager', 'manager@example.test');
  insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
  values (tests.id('biz'), v, 'manager', false, now()) returning id into v_tm;
  insert into public.team_member_branches values (v_tm, tests.id('branch_a'));

  -- Staff device on Branch A.
  v := tests.new_user(null);
  perform tests.put('staff_auth', v);
  insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
  values (v, tests.id('biz'), tests.id('branch_a'), 'Till') returning id into v;
  perform tests.put('staff_device', v);

  -- Business 2 (isolation checks).
  insert into public.businesses (display_name, slug, status, plan, home_city_id)
  values ('Other Shop', 'other-shop', 'approved', 'free', tests.id('city')) returning id into v;
  perform tests.put('biz2', v);
  insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
  values (v, 'Other', 'other', '5 Other Rd', 'Bath', 'BA2 2CC', tests.id('city'),
          'SRID=4326;POINT(-2.3600 51.3800)', 'active') returning id into v;
  perform tests.put('branch_other', v);
  v := tests.put('owner2', tests.new_user('owner2@example.test'));
  insert into public.business_users (user_id, full_name, email) values (v, 'Otto Owner', 'owner2@example.test');
  insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
  values (tests.id('biz2'), v, 'owner', true, now());

  -- Students.
  perform tests.make_student('student', true);
  perform tests.make_student('member', false);

  -- Partner with the verified student referred.
  insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
  values ('Ski Society', 'society', tests.id('city'), 'BATHSKI', 'active', 'ski@example.test', true) returning id into v;
  perform tests.put('partner', v);
  insert into public.referrals (partner_id, user_id, city_id, verified_at) values (v, tests.id('student'), tests.id('city'), now());
  v := tests.put('partner_user', tests.new_user('ski@example.test'));
  insert into public.partner_users (partner_id, user_id) values (tests.id('partner'), v);
  insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
  values ('Other Society', 'society', tests.id('city'), 'OTHERSOC', 'active', 'o@example.test', true) returning id into v;
  perform tests.put('partner2', v);

  -- Admins.
  v := tests.put('admin', tests.new_user('admin@example.test'));
  insert into public.admin_users (user_id, role) values (v, 'super_admin');
  v := tests.put('moderator', tests.new_user('mod@example.test'));
  insert into public.admin_users (user_id, role) values (v, 'moderator');

  -- Live punch card template on business 1.
  insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, audience, status)
  values (tests.id('biz'), 'Coffee card', 5, 'Free coffee', 'everyone', 'live') returning id into v;
  perform tests.put('card_tpl', v);

  -- Base offer used by many tests.
  perform tests.make_offer('offer');
end $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

select plan(1);
select ok(true, 'test helpers installed');
select * from finish();
