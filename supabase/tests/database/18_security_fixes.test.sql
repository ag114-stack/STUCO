-- Backend sign-off follow-up (0024): 18+ offers hidden from the public view for anyone who is not a
-- signed-in adult (OQ-GAP-117), the 365-day ceiling for guest waitlist entries no launch reaches
-- (OQ-LEG-14), the general-updates opt-in write path (OQ-GAP-115) and the audit fixes SF-1 … SF-5.
begin;
select plan(54);
select tests.make_world();

select tests.put('sf_support', tests.new_user('sf-support@example.test'));
select tests.put('sf_finance', tests.new_user('sf-finance@example.test'));
insert into public.admin_users (user_id, role) values
  (tests.id('sf_support'), 'support'), (tests.id('sf_finance'), 'finance');

-- ============================================================
-- Structure and privileges
-- ============================================================
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'svc_waitlist_join'), 1,
          'SF: svc_waitlist_join has exactly one definition (the 7-argument one was dropped)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public'
              and p.proname in ('svc_waitlist_join', 'admin_set_user_status', 'svc_admin_user_signout', 'admin_set_plan')
              and p.prosecdef and p.proconfig @> array['search_path=""']), 4,
          'SF: the four replaced definer functions keep search_path = ''''');
select is((select has_function_privilege('service_role', 'public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text, boolean)', 'execute')
              and not has_function_privilege('authenticated', 'public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text, boolean)', 'execute')
              and not has_function_privilege('anon', 'public.svc_waitlist_join(uuid, text, uuid, text, boolean, text, text, boolean)', 'execute')), true,
          'SF: svc_waitlist_join is service_role only');
select is((select has_function_privilege('authenticated', 'public.admin_set_user_status(uuid, text, text)', 'execute')
              and has_function_privilege('authenticated', 'public.admin_set_plan(uuid, text, boolean, text)', 'execute')
              and not has_function_privilege('anon', 'public.admin_set_user_status(uuid, text, text)', 'execute')
              and not has_function_privilege('anon', 'public.admin_set_plan(uuid, text, boolean, text)', 'execute')
              and not has_function_privilege('authenticated', 'public.svc_admin_user_signout(uuid, uuid, text)', 'execute')), true,
          'SF: admin RPC grants are kept (authenticated, never anon); svc_admin_user_signout stays service only');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'v_public_offers'
              and grantee in ('anon', 'authenticated') and privilege_type <> 'SELECT'), 0,
          'SF: clients hold only SELECT on v_public_offers');
select is((select count(*)::int from information_schema.role_table_grants
            where table_schema = 'public' and table_name = 'v_public_offers'
              and grantee in ('anon', 'authenticated') and privilege_type = 'SELECT'), 2,
          'SF: anon and authenticated keep SELECT on v_public_offers');

-- ============================================================
-- OQ-GAP-117: 18+ offers are listed only to a signed-in adult
-- ============================================================
select tests.make_offer('sf_beer');
update public.offers set age_18_plus = true where id = tests.id('sf_beer');
select tests.put('sf_teen', tests.new_user('sf-teen@example.test'));
insert into public.profiles (id, first_name, last_name, date_of_birth, login_email, student_intent, show_student_offers,
                             tier, home_city_id, terms_version)
values (tests.id('sf_teen'), 'Teen', 'Test', (current_date - interval '17 years')::date, 'sf-teen@example.test',
        false, false, 'member', tests.id('city'), 'test-v1');

select tests.as_anon();
select is((select count(*)::int from public.v_public_offers where id = tests.id('sf_beer')), 0,
          'AGV: a guest (anon) does not see the 18+ offer in v_public_offers');
select is((select count(*)::int from public.v_public_offer_branches where offer_id = tests.id('sf_beer')), 0,
          'AGV: ... nor its branches in v_public_offer_branches');
select is((select count(*)::int from public.v_public_offers where id = tests.id('offer')), 1,
          'AGV: a guest still sees an ordinary offer');
select tests.as_user(tests.id('sf_teen'), 'aal1');
select is((select count(*)::int from public.v_public_offers where id = tests.id('sf_beer')), 0,
          'AGV: a signed-in under-18 does not see it');
select tests.as_user(tests.id('staff_auth'), 'aal1');
select is((select count(*)::int from public.v_public_offers where id = tests.id('sf_beer')), 0,
          'AGV: an anonymous staff-device session (no profile, no date of birth) does not see it');
select tests.as_user(tests.id('student'), 'aal1');
select is((select age_18_plus from public.v_public_offers where id = tests.id('sf_beer')), true,
          'AGV: a signed-in adult sees it, with its age flag');
select is((select count(*)::int from public.v_public_offer_branches where offer_id = tests.id('sf_beer')), 2,
          'AGV: ... and its branches');
select tests.as_owner();
update public.profiles set status = 'suspended' where id = tests.id('student');
select tests.as_user(tests.id('student'), 'aal1');
select is((select count(*)::int from public.v_public_offers where id = tests.id('sf_beer')), 0,
          'AGV: an adult whose account is not active does not see it');
select tests.as_owner();
update public.profiles set status = 'active' where id = tests.id('student');

-- ============================================================
-- OQ-LEG-14: guest entries no launch reaches are deleted after 365 days
-- ============================================================
insert into public.cities (slug, name, status, launch_at) values
  ('sf-nolaunch', 'Sf Nolaunch', 'pre_launch', null),
  ('sf-future',   'Sf Future',   'pre_launch', now() + interval '60 days');
insert into public.waitlist (email, city_name, city_id, created_at) values
  ('sf-nocity-old@example.test', 'Nowhere Old', null, now() - interval '400 days'),
  ('sf-nolaunch-old@example.test', 'Sf Nolaunch', (select id from public.cities where slug = 'sf-nolaunch'), now() - interval '400 days'),
  ('sf-nocity-young@example.test', 'Nowhere Young', null, now() - interval '300 days'),
  ('sf-future-old@example.test', 'Sf Future', (select id from public.cities where slug = 'sf-future'), now() - interval '400 days');
insert into public.waitlist (email, city_name, city_id, created_at, general_updates_opt_in_at) values
  ('sf-optin-old@example.test', 'Nowhere Optin', null, now() - interval '400 days', now() - interval '400 days');
insert into public.waitlist (email, city_name, city_id, created_at, general_updates_opt_in_at, general_updates_withdrawn_at) values
  ('sf-withdrawn-old@example.test', 'Nowhere Withdrawn', null, now() - interval '400 days',
   now() - interval '400 days', now() - interval '5 days');
insert into public.waitlist (user_id, city_name, city_id, created_at) values
  (tests.id('member'), 'Nowhere Member', null, now() - interval '400 days');
insert into public.consent_records (document, version, granted, source, waitlist_id)
  select 'waitlist', 'v1', true, 'web', w.id from public.waitlist w where w.email = 'sf-nocity-old@example.test';

select is((select value #>> '{}' from public.settings where key = 'retention.waitlist_guest_days_no_launch'), '365',
          'WL14: the no-launch ceiling setting is 365 days');
select throws_ok($$update public.settings set value = '400' where key = 'retention.waitlist_guest_days_no_launch'$$,
                 '23514', null, 'WL14: the ceiling cannot be lengthened past 365 days');
select is(private.job_waitlist_guest_purge(), '{"guest_entries_deleted": 3, "after_launch": 0, "no_launch": 3}'::jsonb,
          'WL14: the job deletes the old no-city entry, the old unscheduled-city entry and the withdrawn one');
select is((select count(*)::int from public.waitlist
            where email in ('sf-nocity-old@example.test', 'sf-nolaunch-old@example.test', 'sf-withdrawn-old@example.test')), 0,
          'WL14: a guest entry with no city, or a city with no launch date, is gone after 365 days');
select is((select count(*)::int from public.consent_records where waitlist_id is not null
            and not exists (select 1 from public.waitlist w where w.id = waitlist_id)), 0,
          'WL14: its consent rows went with it');
select is((select count(*)::int from public.waitlist where email = 'sf-nocity-young@example.test'), 1,
          'WL14: a younger entry (300 days) is kept');
select is((select count(*)::int from public.waitlist where email = 'sf-future-old@example.test'), 1,
          'WL14: an entry for a city with a launch date follows the after-launch rule only');
select is((select count(*)::int from public.waitlist where email = 'sf-optin-old@example.test'), 1,
          'WL14: a guest opted in to general updates is kept');
select is((select count(*)::int from public.waitlist where user_id = tests.id('member') and city_name = 'Nowhere Member'), 1,
          'WL14: a converted entry is never touched');
update public.settings set value = '200' where key = 'retention.waitlist_guest_days_no_launch';
select is((private.job_waitlist_guest_purge() ->> 'no_launch')::int, 1,
          'WL14: a shorter setting applies (the 300-day entry goes at 200)');
update public.settings set value = '365' where key = 'retention.waitlist_guest_days_no_launch';

-- ============================================================
-- OQ-GAP-115: the general-updates opt-in is recorded
-- ============================================================
create temp table sf_res (k text primary key, v jsonb) on commit drop;
insert into sf_res values ('plain',
  public.svc_waitlist_join(null, 'sf-plain@example.test', tests.id('city'), null, false, null, 'web'));
select is((select (v ->> 'general_updates') || ':' || coalesce(w.general_updates_opt_in_at::text, 'null')
             from sf_res join public.waitlist w on w.id = (v ->> 'waitlist_id')::uuid where k = 'plain'),
          'false:null', 'GU: a seven-argument call (no box) records no opt-in');
insert into sf_res values ('ticked',
  public.svc_waitlist_join(null, 'sf-ticked@example.test', tests.id('city'), null, false, null, 'web', true));
select tests.put('sf_wl_ticked', (v ->> 'waitlist_id')::uuid) from sf_res where k = 'ticked';
select is((select (v ->> 'general_updates')::boolean from sf_res where k = 'ticked'), true,
          'GU: a ticked box reports general_updates true');
select isnt((select general_updates_opt_in_at from public.waitlist where id = tests.id('sf_wl_ticked')), null,
            'GU: ... and stores the opt-in time on the entry');
select is((select count(*)::int from public.consent_records where waitlist_id = tests.id('sf_wl_ticked')), 0,
          'GU: the general-updates box records no launch-alert consent');
select is((select (r ->> 'general_updates')::boolean
             from (select public.svc_waitlist_join(null, 'sf-ticked@example.test', tests.id('city'), null, false, null, 'web', false) r) x),
          true, 'GU: an unticked box on an opted-in entry never withdraws');
update public.waitlist set general_updates_withdrawn_at = now() + interval '1 second' where id = tests.id('sf_wl_ticked');
select is((select (r ->> 'general_updates')::boolean
             from (select public.svc_waitlist_join(null, 'sf-ticked@example.test', tests.id('city'), null, false, null, 'web') r) x),
          false, 'GU: after a withdrawal the entry reports no opt-in');
update public.waitlist set general_updates_withdrawn_at = now() - interval '1 day',
                           general_updates_opt_in_at = now() - interval '2 days'
 where id = tests.id('sf_wl_ticked');
select is((select (r ->> 'general_updates')::boolean
             from (select public.svc_waitlist_join(null, 'sf-ticked@example.test', tests.id('city'), null, false, null, 'web', true) r) x),
          true, 'GU: ticking again after a withdrawal records a new opt-in');
select cmp_ok((select general_updates_opt_in_at from public.waitlist where id = tests.id('sf_wl_ticked')), '>',
              (select general_updates_withdrawn_at from public.waitlist where id = tests.id('sf_wl_ticked')),
              'GU: the new opt-in is later than the withdrawal, so the purge keeps the entry');

-- ============================================================
-- SF-1: admin_set_user_status
-- ============================================================
select tests.make_student('sf_mod_student', false);
insert into public.admin_users (user_id, role) values (tests.id('sf_mod_student'), 'moderator');
select tests.as_user(tests.id('sf_support'), 'aal2');
select throws_ok($$select public.admin_set_user_status(tests.id('sf_mod_student'), 'suspended', 'Reported abuse')$$,
                 'P0001', 'not_allowed', 'SF1: support cannot suspend an account that holds an admin role');
select tests.as_user(tests.id('admin'), 'aal2');
select is((select public.admin_set_user_status(tests.id('sf_mod_student'), 'suspended', 'Reported abuse') ->> 'status'), 'suspended',
          'SF1: a super_admin can');
select is((select public.admin_set_user_status(tests.id('member'), 'banned', 'Fraud confirmed') ->> 'status'), 'banned',
          'SF1: a super_admin bans');
select tests.as_user(tests.id('sf_support'), 'aal2');
select throws_ok($$select public.admin_set_user_status(tests.id('member'), 'active', 'Appeal upheld')$$,
                 'P0001', 'not_allowed', 'SF1: support cannot lift a ban');
select throws_ok($$select public.admin_set_user_status(tests.id('member'), 'suspended', 'Downgrade the ban')$$,
                 'P0001', 'not_allowed', 'SF1: ... nor turn it into a suspension');
select tests.as_user(tests.id('admin'), 'aal2');
select is((select public.admin_set_user_status(tests.id('member'), 'active', 'Appeal upheld') ->> 'status'), 'active',
          'SF1: a super_admin lifts the ban');
select tests.as_user(tests.id('sf_support'), 'aal2');
select is((select public.admin_set_user_status(tests.id('member'), 'suspended', 'Reported abuse') ->> 'status'), 'suspended',
          'SF1: support still suspends an ordinary student');
select tests.as_owner();

-- ============================================================
-- SF-2: svc_admin_user_signout
-- ============================================================
select throws_ok($$select public.svc_admin_user_signout(tests.id('sf_support'), tests.id('admin'), 'Lost phone')$$,
                 'P0001', 'not_allowed', 'SF2: support cannot sign the super_admin out');
select throws_ok($$select public.svc_admin_user_signout(tests.id('sf_support'), tests.id('moderator'), 'Lost phone')$$,
                 'P0001', 'not_allowed', 'SF2: ... or any other admin');
select is((select public.svc_admin_user_signout(tests.id('admin'), tests.id('moderator'), 'Lost phone') ->> 'devices_revoked'), '0',
          'SF2: a super_admin can sign an admin out');
select is((select public.svc_admin_user_signout(tests.id('sf_support'), tests.id('student'), 'Lost phone') ->> 'devices_revoked'), '0',
          'SF2: support still signs a student out');

-- ============================================================
-- SF-3: admin_set_plan re-applies Free limits when the exception is withdrawn
-- ============================================================
update public.businesses set plan_exception = true where id = tests.id('biz2');
select tests.make_offer('sf_b2_1', p_branches => array['branch_other'], p_business => 'biz2');
select tests.make_offer('sf_b2_2', p_branches => array['branch_other'], p_business => 'biz2');
select tests.make_offer('sf_b2_3', p_branches => array['branch_other'], p_business => 'biz2');
create temp table sf_plan (v jsonb) on commit drop;
grant select, insert on sf_plan to authenticated;
select tests.as_user(tests.id('sf_finance'), 'aal2');
insert into sf_plan select public.admin_set_plan(tests.id('biz2'), p_plan_exception => false, p_reason => 'Charity period ended');
select is((select (v ->> 'offers_paused')::int || ':' || (v ->> 'plan_exception') || ':' || (v ->> 'changed') from sf_plan), '2:false:true',
          'SF3: withdrawing the exception of a Free business pauses the offers over the Free allowance');
select tests.as_owner();
select is((select count(*)::int from public.offers where business_id = tests.id('biz2') and status = 'live' and deleted_at is null),
          (select (value #>> '{}')::int from public.settings where key = 'plan.free_live_offers'),
          'SF3: the business is left with the Free number of live offers');
select is((select count(*)::int from public.audit_log where action = 'plan.admin_set' and entity_id = tests.id('biz2')::text
             and actor_type = 'admin' and reason = 'Charity period ended'), 1,
          'SF3: the change is audited as the admin with the reason');
select tests.as_user(tests.id('sf_finance'), 'aal2');
select is((select (public.admin_set_plan(tests.id('biz2'), p_plan_exception => true, p_reason => 'Charity again') ->> 'offers_paused')::int), 0,
          'SF3: switching the exception on pauses nothing');
select tests.as_owner();

-- ============================================================
-- SF-4: the partners audit trail never copies a name or expected reach
-- ============================================================
update public.partners set name = 'Sf Renamed Society', expected_reach = 'About 300 members' where id = tests.id('partner2');
select is((select (before ->> 'name') || '|' || (after ->> 'name') from public.audit_log
            where entity = 'public.partners' and entity_id = tests.id('partner2')::text and action = 'update'
            order by id desc limit 1), '[redacted]|[redacted]',
          'SF4: a partner name change is audited with both values redacted');
select is((select public.svc_erase_partner_account(tests.id('admin'), tests.id('partner2'), 'Email request') ->> 'next_step'),
          'delete_auth_user', 'SF4: the partner-only erasure runs');
select is((select count(*)::int from public.audit_log
            where entity = 'public.partners' and entity_id = tests.id('partner2')::text
              and (before::text like '%Sf Renamed%' or after::text like '%Sf Renamed%'
                   or before::text like '%300 members%' or after::text like '%300 members%')), 0,
          'SF4: no audit row about the partner keeps its name or expected reach after the erasure');

-- ============================================================
-- SF-5: the whole verified address is locked (D77)
-- ============================================================
select tests.as_user(tests.id('owner'), 'aal1');
select throws_ok($$update public.branches set town = 'Bristol' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'SF5: an owner of a confirmed business cannot change the town');
select throws_ok($$update public.branches set address_line2 = 'Unit 9' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'SF5: ... or address line 2');
select throws_ok($$update public.branches set country_code = 'IE' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'SF5: ... or the country');
select lives_ok($$update public.branches set phone = '01225 111111' where id = tests.id('branch_a')$$,
                'SF5: other fields still change');
select tests.as_owner();

select * from finish();
rollback;
