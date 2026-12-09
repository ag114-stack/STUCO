-- Backend sign-off (0023): verified branch address lock (OQ-GAP-112), guest waitlist retention
-- (OQ-LEG-13), 18+ offers in the public view with server-side age enforcement (OQ-GAP-113),
-- partner-only erasure (OQ-GAP-111) and the P1 admin RPCs (OQ-SCOPE-25).
begin;
select plan(162);
select tests.make_world();

select tests.put('so_support', tests.new_user('so-support@example.test'));
select tests.put('so_sales',   tests.new_user('so-sales@example.test'));
select tests.put('so_finance', tests.new_user('so-finance@example.test'));
insert into public.admin_users (user_id, role) values
  (tests.id('so_support'), 'support'), (tests.id('so_sales'), 'sales'), (tests.id('so_finance'), 'finance');

-- ============================================================
-- Structure and privileges
-- ============================================================
create temp table so_client_fns (name text) on commit drop;
insert into so_client_fns values ('admin_get_queue'), ('admin_get_cases'), ('admin_search_students'),
  ('admin_set_user_status'), ('admin_set_verification'), ('admin_resolve_domain_request'),
  ('admin_platform_stats'), ('admin_city_progress'), ('admin_set_plan'), ('get_billing_summary'),
  ('mark_all_notifications_read');
create temp table so_svc_fns (name text) on commit drop;
insert into so_svc_fns values ('svc_erase_partner_account'), ('svc_admin_user_signout');
grant select on so_client_fns, so_svc_fns to public;

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in (select name from so_client_fns union all select name from so_svc_fns)
              and p.prosecdef and p.proconfig @> array['search_path=""']), 13,
          'SO: all 13 new public functions are SECURITY DEFINER with search_path = ''''');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in (select name from so_client_fns)
              and has_function_privilege('authenticated', p.oid, 'execute')
              and has_function_privilege('service_role', p.oid, 'execute')
              and not has_function_privilege('anon', p.oid, 'execute')), 11,
          'SO: the 11 client RPCs are executable by authenticated and service_role, never anon');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in (select name from so_svc_fns)
              and has_function_privilege('service_role', p.oid, 'execute')
              and not has_function_privilege('authenticated', p.oid, 'execute')
              and not has_function_privilege('anon', p.oid, 'execute')), 2,
          'SO: the two svc_ functions are service_role only');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'private' and p.proname in ('tg_branch_address_lock', 'job_waitlist_guest_purge')
              and not has_function_privilege('anon', p.oid, 'execute')
              and not has_function_privilege('authenticated', p.oid, 'execute')), 2,
          'SO: the new private objects are not executable by clients');
select is((select pg_catalog.pg_get_functiondef('private.job_waitlist_guest_purge()'::regprocedure) like '%search_path%'), true,
          'SO: the purge job sets a search_path');

-- ============================================================
-- OQ-GAP-112: a verified branch address is locked
-- ============================================================
select tests.as_user(tests.id('owner'), 'aal1');
select throws_ok($$update public.branches set address_line1 = '99 New Road' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'AL: an owner of a confirmed business cannot change address_line1');
select throws_ok($$update public.branches set postcode = 'BA9 9ZZ' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'AL: ... or the postcode');
select throws_ok($$update public.branches set location = 'SRID=4326;POINT(-2.3 51.4)' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'AL: ... or the map location');
select tests.as_user(tests.id('manager'), 'aal1');
select throws_ok($$update public.branches set postcode = 'BA9 9ZZ' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'AL: a manager is refused with the same code');
select tests.as_user(tests.id('owner'), 'aal1');
select lives_ok($$update public.branches set address_line1 = address_line1 where id = tests.id('branch_a')$$,
                'AL: writing the same address value is not a change');
update public.branches set phone = '01225 000000' where id = tests.id('branch_a');
select is((select phone from public.branches where id = tests.id('branch_a')), '01225 000000',
          'AL: other fields still change (phone), through the same role');
select tests.as_user(tests.id('admin'), 'aal2');
update public.branches set postcode = 'BA7 7AA' where id = tests.id('branch_a');
select is((select postcode from public.branches where id = tests.id('branch_a')), 'BA7 7AA',
          'AL: an aal2 admin can change a locked address');
select tests.as_owner();
update public.branches set address_line1 = '2 Test St' where id = tests.id('branch_a');
select is((select address_line1 from public.branches where id = tests.id('branch_a')), '2 Test St',
          'AL: the migration owner (RPCs, Edge Functions through definers) is unaffected');
update public.businesses set owner_confirmed = false where id = tests.id('biz');
select tests.as_user(tests.id('owner'), 'aal1');
update public.branches set address_line1 = '3 Test St' where id = tests.id('branch_a');
select is((select address_line1 from public.branches where id = tests.id('branch_a')), '3 Test St',
          'AL: an unconfirmed business whose address is not verified can still edit it');
select tests.as_owner();
update public.branches set address_verified = true where id = tests.id('branch_a');
select tests.as_user(tests.id('owner'), 'aal1');
select throws_ok($$update public.branches set address_line1 = '4 Test St' where id = tests.id('branch_a')$$,
                 'P0001', 'branch_address_locked', 'AL: a verified address stays locked even while the owner is unconfirmed');
select tests.as_owner();
update public.businesses set owner_confirmed = true where id = tests.id('biz');
update public.branches set address_verified = false where id = tests.id('branch_a');

-- ============================================================
-- OQ-LEG-13: guest waitlist retention
-- ============================================================
insert into public.cities (slug, name, status, launch_at) values
  ('so-old', 'So Old', 'live', now() - interval '100 days'),
  ('so-new', 'So New', 'live', now() - interval '30 days'),
  ('so-pre', 'So Pre', 'pre_launch', now() - interval '200 days');
insert into public.waitlist (email, city_name, city_id, created_at) values
  ('g-old@example.test', 'So Old', (select id from public.cities where slug = 'so-old'), now() - interval '150 days'),
  ('g-new@example.test', 'So New', (select id from public.cities where slug = 'so-new'), now() - interval '150 days'),
  ('g-pre@example.test', 'So Pre', (select id from public.cities where slug = 'so-pre'), now() - interval '150 days'),
  ('g-nocity@example.test', 'Nowhere', null, now() - interval '150 days');
insert into public.waitlist (email, city_name, city_id, general_updates_opt_in_at) values
  ('g-optin@example.test', 'So Old', (select id from public.cities where slug = 'so-old'), now() - interval '120 days');
insert into public.waitlist (email, city_name, city_id, general_updates_opt_in_at, general_updates_withdrawn_at) values
  ('g-withdrawn@example.test', 'So Old', (select id from public.cities where slug = 'so-old'),
   now() - interval '120 days', now() - interval '10 days');
insert into public.waitlist (user_id, city_name, city_id) values
  (tests.id('student'), 'So Old', (select id from public.cities where slug = 'so-old'));
insert into public.consent_records (document, version, granted, source, waitlist_id)
  select 'waitlist', 'v1', true, 'web', w.id from public.waitlist w where w.email = 'g-old@example.test';

select is((select value #>> '{}' from public.settings where key = 'retention.waitlist_guest_days_after_launch'), '90',
          'WL: the guest retention setting is 90 days after launch');
select is((select count(*)::int from cron.job where jobname = 'stuco_waitlist_guest_purge' and schedule = '50 3 * * *'), 1,
          'WL: the purge job is scheduled daily at 03:50');
select is(private.job_waitlist_guest_purge() -> 'after_launch', '2'::jsonb,
          'WL: the job deletes the 100-day-old guest entry and the withdrawn one');
select is((select count(*)::int from public.waitlist where email = 'g-old@example.test'), 0,
          'WL: an unconverted guest entry 100 days past launch is gone');
select is((select count(*)::int from public.consent_records where waitlist_id is not null
            and not exists (select 1 from public.waitlist w where w.id = waitlist_id)), 0,
          'WL: its consent rows went with it');
select is((select count(*)::int from public.waitlist where email = 'g-withdrawn@example.test'), 0,
          'WL: a guest who unsubscribed from general updates is purged');
select is((select count(*)::int from public.waitlist where email in ('g-new@example.test', 'g-pre@example.test', 'g-nocity@example.test')), 3,
          'WL: entries for a city under 90 days past launch, not launched, or with no known city are kept (under the OQ-LEG-14 365-day ceiling, 0024)');
select is((select count(*)::int from public.waitlist where email = 'g-optin@example.test'), 1,
          'WL: a guest opted in to general updates is kept until they unsubscribe');
select is((select count(*)::int from public.waitlist where user_id = tests.id('student')), 1,
          'WL: a converted (signed-in) entry is never touched');
select is(private.job_waitlist_guest_purge() -> 'guest_entries_deleted', '0'::jsonb, 'WL: a second run deletes nothing');

-- ============================================================
-- OQ-GAP-113: redemption enforces age (the public view itself was narrowed in 0024, OQ-GAP-117:
-- 18_security_fixes.test.sql)
-- ============================================================
select tests.make_offer('so_adult');
update public.offers set age_18_plus = true where id = tests.id('so_adult');
select tests.put('so_teen', tests.new_user('so-teen@example.test'));
insert into public.profiles (id, first_name, last_name, date_of_birth, login_email, student_intent, show_student_offers,
                             tier, home_city_id, terms_version)
values (tests.id('so_teen'), 'Teen', 'Test', (current_date - interval '17 years')::date, 'so-teen@example.test',
        false, false, 'member', tests.id('city'), 'test-v1');
select tests.as_user(tests.id('student'), 'aal1');
select is((select age_18_plus from public.v_public_offers where id = tests.id('so_adult')), true,
          'AG: a signed-in adult sees the 18+ offer in v_public_offers with its age flag (guests no longer do, 0024)');
select tests.as_owner();
select throws_ok($$select public.redeem_offer(tests.id('so_teen'), tests.id('so_adult'), tests.id('branch_a'), 'swipe',
                   gen_random_uuid()::text, 'confirmed', 5, 10)$$, 'P0001', 'age_restricted',
                 'AG: redeem_offer refuses an under-18 on the date of birth held by the server');
select throws_ok($$select public.redeem_offer(tests.id('so_teen'), tests.id('so_adult'), tests.id('branch_a'), 'offer_scan',
                   gen_random_uuid()::text, 'confirmed', 5, 10, tests.id('staff_device'))$$, 'P0001', 'age_restricted',
                 'AG: a staff scan (scan, scan-action) refuses the under-18 too');
select lives_ok($$select tests.swipe(tests.id('student'), tests.id('so_adult'))$$,
                'AG: an adult redeems the same 18+ offer');
select tests.as_user(tests.id('so_teen'), 'aal1');
select throws_ok($$update public.profiles set date_of_birth = '1990-01-01' where id = tests.id('so_teen')$$,
                 '42501', null, 'AG: a student cannot rewrite the date of birth the gate reads');
select tests.as_owner();

-- ============================================================
-- OQ-GAP-111: partner-only erasure
-- ============================================================
insert into private.partner_payout_details (partner_id, details_enc) values (tests.id('partner'), '\x00'::bytea);
insert into public.partner_payouts (partner_id, period, amount_minor, status)
  values (tests.id('partner'), date_trunc('month', now() - interval '2 months')::date, 1500, 'due');
select throws_ok($$select public.svc_erase_partner_account(tests.id('owner'), tests.id('partner'), 'Email request')$$,
                 'P0001', 'not_allowed', 'PE: only an active super_admin or support admin may erase');
select throws_ok($$select public.svc_erase_partner_account(tests.id('admin'), tests.id('partner'), 'ab')$$,
                 'P0001', 'reason_required', 'PE: a reason of 3 or more characters is required');
select throws_ok($$select public.svc_erase_partner_account(tests.id('admin'), gen_random_uuid(), 'Email request')$$,
                 'P0001', 'not_found', 'PE: an unknown partner is not_found');
select throws_ok($$select public.svc_erase_partner_account(tests.id('admin'), tests.id('partner'), 'Email request')$$,
                 'P0001', 'conflict', 'PE: refused while a payout is due (the details are needed to pay it)');
update public.partner_payouts set status = 'paid', paid_at = now(), reference = 'REF1' where partner_id = tests.id('partner');
select is((select public.svc_erase_partner_account(tests.id('admin'), tests.id('partner'), 'Email request')),
          jsonb_build_object('partner_id', tests.id('partner'), 'payout_details_removed', true, 'next_step', 'delete_auth_user'),
          'PE: the erasure reports the removal and the next manual step');
select is((select count(*)::int from private.partner_payout_details where partner_id = tests.id('partner')), 0,
          'PE: the bank details are gone');
select is((select count(*)::int from public.partners where id = tests.id('partner') and name = 'Removed partner'
             and contact_email::text like 'removed-%@deleted.invalid' and social_links = '{}'::jsonb
             and payout_method is null and status = 'paused'), 1,
          'PE: name, contact email, social links and payout method are removed and the partner is paused');
select is((select count(*)::int from public.partner_payouts where partner_id = tests.id('partner')), 1,
          'PE: the payout record stays for the six years (D50)');
select is((select count(*)::int from public.audit_log where action = 'partner.erase' and entity_id = tests.id('partner')::text
             and reason = 'Email request' and actor_id = tests.id('admin')), 1,
          'PE: the erasure is audited with its reason');
select is((select count(*)::int from public.audit_log where action = 'partner.erase' and after::text like '%ski@example%'), 0,
          'PE: the audit trail keeps no contact email');

-- ============================================================
-- admin_get_queue
-- ============================================================
select tests.make_offer('so_pending', p_status => 'pending_review');
update public.offers set submitted_at = now() - interval '5 hours' where id = tests.id('so_pending');
update public.offers set pending_changes = '{"title":"A new live title"}'::jsonb, pending_submitted_at = now() - interval '2 hours'
 where id = tests.id('offer');
insert into public.businesses (display_name, slug, status, plan, home_city_id, submitted_at)
  values ('Queue Cafe', 'queue-cafe', 'pending', 'free', tests.id('city'), now() - interval '1 hour');
insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
  values (tests.id('biz'), 'Queue Branch', 'queue-branch', '7 Queue St', 'Bath', 'BA1 7QQ', tests.id('city'),
          'SRID=4326;POINT(-2.3560 51.3820)', 'pending');

select tests.as_user(tests.id('moderator'), 'aal2');
select is(jsonb_array_length(public.admin_get_queue() -> 'items'), 4,
          'Q: the queue holds the pending offer, the live edit, the pending business and the pending branch');
select is((public.admin_get_queue() -> 'items' -> 0 ->> 'id')::uuid, tests.id('so_pending'), 'Q: oldest first');
select is((public.admin_get_queue() -> 'items' -> 1 -> 'flags'), '["live_edit"]'::jsonb, 'Q: a waiting live edit is flagged');
select is((public.admin_get_queue() -> 'items' -> 3 -> 'flags'), '["address_unverified"]'::jsonb, 'Q: a branch with a hand-entered address is flagged');
select ok((public.admin_get_queue() -> 'items' -> 0 ->> 'waiting_hours')::int >= 5, 'Q: waiting_hours is reported');
select is(jsonb_array_length(public.admin_get_queue(p_type => 'business') -> 'items'), 1, 'Q: filter by type');
select is(jsonb_array_length(public.admin_get_queue(p_city => tests.id('city')) -> 'items'), 4, 'Q: filter by city');
select is(jsonb_array_length(public.admin_get_queue(p_city => gen_random_uuid()) -> 'items'), 0, 'Q: another city has no items');
select isnt(public.admin_get_queue(p_limit => 2) ->> 'next_cursor', null, 'Q: a full page returns a cursor');
select is(jsonb_array_length(public.admin_get_queue(p_limit => 2, p_cursor => public.admin_get_queue(p_limit => 2) ->> 'next_cursor') -> 'items'), 2,
          'Q: the next page holds the rest');
select is(public.admin_get_queue(p_limit => 2, p_cursor => public.admin_get_queue(p_limit => 2) ->> 'next_cursor') ->> 'next_cursor', null,
          'Q: the last page has no cursor');
select throws_ok($$select public.admin_get_queue(p_type => 'nonsense')$$, 'P0001', 'validation_failed', 'Q: an unknown type is refused');
select throws_ok($$select public.admin_get_queue(p_cursor => 'not a cursor!')$$, 'P0001', 'validation_failed', 'Q: a malformed cursor is refused');
select tests.as_user(tests.id('so_sales'), 'aal2');
select is(jsonb_array_length(public.admin_get_queue() -> 'items'), 2, 'Q: sales sees businesses and branches only');
select tests.as_user(tests.id('so_finance'), 'aal2');
select throws_ok($$select public.admin_get_queue()$$, 'P0001', 'not_allowed', 'Q: finance has no moderation access');
select tests.as_user(tests.id('moderator'), 'aal1');
select throws_ok($$select public.admin_get_queue()$$, 'P0001', 'not_allowed', 'Q: an admin without MFA is refused');
select tests.as_user(tests.id('owner'), 'aal2');
select throws_ok($$select public.admin_get_queue()$$, 'P0001', 'not_allowed', 'Q: a business owner is refused');
select tests.as_anon();
select throws_ok($$select public.admin_get_queue()$$, '42501', null, 'Q: anon cannot execute it');
select tests.as_owner();

-- ============================================================
-- admin_get_cases
-- ============================================================
insert into public.cases (business_id, reason, priority, status, business_deadline_at)
  values (tests.id('biz'), 'store_refused', 'high', 'received', now() + interval '10 hours');
insert into public.cases (business_id, reason, priority, status, outcome, resolved_at)
  values (tests.id('biz2'), 'other', 'normal', 'resolved', 'not_upheld', now());
select tests.as_user(tests.id('so_support'), 'aal2');
select is(jsonb_array_length(public.admin_get_cases() -> 'items'), 1, 'C: the default queue holds open cases only');
select is((public.admin_get_cases() -> 'items' -> 0 ->> 'priority'), 'high', 'C: priority is reported');
select ok((public.admin_get_cases() -> 'items' -> 0 ->> 'deadline_hours_left')::int between 8 and 10, 'C: hours left to the business deadline');
select is(jsonb_array_length(public.admin_get_cases(p_status => 'resolved') -> 'items'), 1, 'C: filter by status');
select is(jsonb_array_length(public.admin_get_cases(p_priority => 'normal') -> 'items'), 0, 'C: filter by priority (open normal cases)');
select is(jsonb_array_length(public.admin_get_cases(p_city => gen_random_uuid()) -> 'items'), 0, 'C: filter by city');
select tests.as_user(tests.id('so_finance'), 'aal2');
select throws_ok($$select public.admin_get_cases()$$, 'P0001', 'not_allowed', 'C: finance is refused');
select tests.as_user(tests.id('student'), 'aal2');
select throws_ok($$select public.admin_get_cases()$$, 'P0001', 'not_allowed', 'C: a student is refused');
select tests.as_owner();

-- ============================================================
-- admin_search_students
-- ============================================================
select tests.as_user(tests.id('so_support'), 'aal2');
select is(jsonb_array_length(public.admin_search_students('student@example.test') -> 'items'), 1, 'S: exact email');
select is((public.admin_search_students('STUDENT@example.test') -> 'items' -> 0 ->> 'user_id')::uuid, tests.id('student'), 'S: email match ignores case');
select is(jsonb_array_length(public.admin_search_students((select member_code::text from public.profiles where id = tests.id('student'))) -> 'items'), 1,
          'S: member code');
select cmp_ok(jsonb_array_length(public.admin_search_students('Student T') -> 'items'), '>=', 1, 'S: name prefix');
select is(jsonb_array_length(public.admin_search_students('%%%') -> 'items'), 0, 'S: wildcards are literal');
select is(jsonb_array_length(public.admin_search_students('stude') -> 'items'), 1, 'S: a name prefix of five letters finds the student');
select throws_ok($$select public.admin_search_students('ab')$$, 'P0001', 'validation_failed', 'S: fewer than 3 characters is refused');
select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok($$select public.admin_search_students('student@example.test')$$, 'P0001', 'not_allowed', 'S: moderators cannot search students');
select tests.as_owner();
select is((select count(*)::int from public.audit_log where action = 'student.search' and after::text like '%example%'), 0,
          'S: the audit row keeps no search text');
select cmp_ok((select count(*)::int from public.audit_log where action = 'student.search' and (after ->> 'query_length') is not null), '>=', 1,
              'S: the search is audited by length only');

-- ============================================================
-- admin_set_user_status
-- ============================================================
select tests.as_user(tests.id('so_support'), 'aal2');
select is((select public.admin_set_user_status(tests.id('member'), 'suspended', 'Reported abuse')),
          jsonb_build_object('user_id', tests.id('member'), 'status', 'suspended', 'changed', true), 'U: support suspends an account');
select is((select status::text from public.profiles where id = tests.id('member')), 'suspended', 'U: the status is stored');
select is((select (public.admin_set_user_status(tests.id('member'), 'suspended', 'Reported abuse') ->> 'changed')::boolean), false,
          'U: the same status again changes nothing');
select throws_ok($$select public.admin_set_user_status(tests.id('member'), 'banned', 'Repeat abuse')$$, 'P0001', 'not_allowed',
                 'U: support cannot ban');
select throws_ok($$select public.admin_set_user_status(tests.id('member'), 'active', 'ok')$$, 'P0001', 'reason_required', 'U: a reason is required');
select throws_ok($$select public.admin_set_user_status(tests.id('member'), 'deleted', 'Some reason')$$, 'P0001', 'validation_failed', 'U: unknown status');
select throws_ok($$select public.admin_set_user_status(gen_random_uuid(), 'active', 'Some reason')$$, 'P0001', 'not_found', 'U: unknown user');
select is((select public.admin_set_user_status(tests.id('member'), 'active', 'Appeal upheld') ->> 'status'), 'active', 'U: support reactivates');
select tests.as_user(tests.id('admin'), 'aal2');
select is((select public.admin_set_user_status(tests.id('member'), 'banned', 'Fraud confirmed') ->> 'status'), 'banned', 'U: super_admin bans');
select tests.as_owner();
update public.profiles set status = 'pending_deletion', deletion_requested_at = now() where id = tests.id('member');
select tests.as_user(tests.id('admin'), 'aal2');
select throws_ok($$select public.admin_set_user_status(tests.id('member'), 'active', 'Some reason')$$, 'P0001', 'account_pending_deletion',
                 'U: an account pending deletion is not touched');
select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok($$select public.admin_set_user_status(tests.id('student'), 'suspended', 'Some reason')$$, 'P0001', 'not_allowed', 'U: moderators cannot');
select tests.as_owner();
select is((select count(*)::int from public.audit_log where action = 'student.status' and entity_id = tests.id('member')::text), 3,
          'U: each change is audited (suspend, reactivate, ban) and the no-op is not');
update public.profiles set status = 'active', deletion_requested_at = null where id = tests.id('member');

-- ============================================================
-- admin_set_verification
-- ============================================================
select tests.as_user(tests.id('so_support'), 'aal2');
select is((select public.admin_set_verification(tests.id('student'), 'extend', now() + interval '18 months', 'Placement year') ->> 'action'), 'extend',
          'V: extend returns the action');
select cmp_ok((select expires_at from public.verifications where user_id = tests.id('student') and status = 'verified'), '>', now() + interval '17 months',
              'V: the expiry moved');
select throws_ok($$select public.admin_set_verification(tests.id('student'), 'extend', now() - interval '1 day', 'Some reason')$$,
                 'P0001', 'validation_failed', 'V: an expiry in the past is refused');
select throws_ok($$select public.admin_set_verification(tests.id('student'), 'extend', now() + interval '30 months', 'Some reason')$$,
                 'P0001', 'validation_failed', 'V: more than 24 months out is refused');
select throws_ok($$select public.admin_set_verification(tests.id('student'), 'mark_alumni', null, 'Some reason')$$,
                 'P0001', 'invalid_action', 'V: mark_alumni is P1b');
select throws_ok($$select public.admin_set_verification(tests.id('student'), 'expire_now', null, 'x')$$,
                 'P0001', 'reason_required', 'V: a reason is required');
select throws_ok($$select public.admin_set_verification(tests.id('member'), 'expire_now', null, 'Some reason')$$,
                 'P0001', 'not_found', 'V: no verified verification, nothing to change');
select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok($$select public.admin_set_verification(tests.id('student'), 'expire_now', null, 'Some reason')$$,
                 'P0001', 'not_allowed', 'V: moderators cannot');
select tests.as_user(tests.id('so_support'), 'aal2');
select is((select public.admin_set_verification(tests.id('student'), 'expire_now', null, 'Left the university') ->> 'tier'), 'alumni',
          'V: expiring the only verification makes a Verified Student an Alumnus, as the nightly job does');
select is((select count(*)::int from public.verifications where user_id = tests.id('student') and status = 'expired'), 1, 'V: the verification is expired');
select throws_ok($$select public.admin_set_verification(tests.id('student'), 'expire_now', null, 'Some reason')$$,
                 'P0001', 'not_found', 'V: a second expiry finds nothing');
select tests.as_owner();
select is((select count(*)::int from public.audit_log where action in ('verification.extend', 'verification.expire_now')), 2, 'V: both changes are audited');

-- ============================================================
-- admin_resolve_domain_request
-- ============================================================
insert into public.domain_requests (domain, university_name) values
  ('newuni.ac.uk', 'New Uni'), ('newuni.ac.uk', 'New Uni again'), ('other.ac.uk', 'Other Uni'), ('test.ac.uk', 'Clash Uni');
insert into public.universities (name, short_name, city_id) values ('New University', 'NU', tests.id('city'));
select tests.as_user(tests.id('so_sales'), 'aal2');
select is((select public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'New Uni'), true,
             (select id from public.universities where short_name = 'NU')) ->> 'resolved'), '2',
          'D: approving adds the domain and approves every pending request for it');
select is((select count(*)::int from public.university_domains where domain = 'newuni.ac.uk' and is_student), 1, 'D: the domain is a student domain');
select is((select count(*)::int from public.domain_requests where domain = 'newuni.ac.uk' and status = 'approved' and resolved_by = tests.id('so_sales')), 2,
          'D: both requests are approved by the admin');
select is((select (public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'New Uni again'), true,
             (select id from public.universities where short_name = 'NU')) ->> 'replayed')::boolean), true, 'D: the same decision replays');
select throws_ok($$select public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'New Uni'), false)$$,
                 'P0001', 'already_resolved', 'D: the opposite decision is refused');
select is((select public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'Other Uni'), false) ->> 'status'),
          'rejected', 'D: rejecting closes the one request');
select throws_ok($$select public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'Clash Uni'), true,
                   (select id from public.universities where short_name = 'NU'))$$,
                 'P0001', 'conflict', 'D: a domain already held by another university is a conflict');
select throws_ok($$select public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'Clash Uni'), true,
                   (select id from public.universities where short_name = 'TU'), 'not a domain')$$,
                 'P0001', 'validation_failed', 'D: a malformed domain is refused');
select throws_ok($$select public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'Clash Uni'), true)$$,
                 'P0001', 'validation_failed', 'D: approval needs a university');
select throws_ok($$select public.admin_resolve_domain_request(gen_random_uuid(), true, (select id from public.universities where short_name = 'NU'))$$,
                 'P0001', 'not_found', 'D: an unknown request is not_found');
select tests.as_user(tests.id('so_support'), 'aal2');
select throws_ok($$select public.admin_resolve_domain_request((select id from public.domain_requests where university_name = 'Clash Uni'), false)$$,
                 'P0001', 'not_allowed', 'D: support cannot resolve (reference data is super_admin and sales)');
select tests.as_owner();

-- ============================================================
-- admin_platform_stats and admin_city_progress
-- ============================================================
select tests.swipe(tests.id('student'), tests.id('offer'));
select tests.as_user(tests.id('so_finance'), 'aal2');
select is((public.admin_platform_stats(p_city => tests.id('city')) ->> 'verified_students')::int, 0,
          'T: the stats count the students who are still verified (the test student is now Alumnus)');
select is((public.admin_platform_stats(p_city => tests.id('city')) ->> 'redemptions')::int, 2, 'T: redemptions in the window');
select is((public.admin_platform_stats(p_city => tests.id('city')) ->> 'weekly_redeeming_students')::int, 1, 'T: weekly redeeming students (the North Star)');
select is((public.admin_platform_stats(p_city => tests.id('city')) ->> 'unconfirmed_location_rate')::numeric, 0::numeric, 'T: the unconfirmed-location rate');
select is((public.admin_platform_stats(p_city => tests.id('city')) ->> 'businesses_live')::int, 1, 'T: live businesses have a live offer');
select is((public.admin_platform_stats(p_city => gen_random_uuid()) ->> 'redemptions')::int, 0, 'T: another city has none');
select is((public.admin_platform_stats(p_city => gen_random_uuid()) ->> 'unconfirmed_location_rate'), null, 'T: no redemptions, no rate');
select throws_ok($$select public.admin_platform_stats(now(), now() - interval '1 day')$$, 'P0001', 'invalid_range', 'T: a backwards window is refused');
select throws_ok($$select public.admin_platform_stats(now() - interval '400 days', now())$$, 'P0001', 'invalid_range', 'T: a window over 366 days is refused');
select tests.as_user(tests.id('owner'), 'aal2');
select throws_ok($$select public.admin_platform_stats()$$, 'P0001', 'not_allowed', 'T: business owners are refused');
select tests.as_user(tests.id('so_sales'), 'aal2');
select is((public.admin_city_progress(tests.id('city')) -> 'guarantee' ->> 'target')::int, 2000, 'P: the Guarantee target follows 8% of the population, capped at 2,000');
select is((public.admin_city_progress(tests.id('city')) -> 'launch_target' ->> 'businesses')::int, 1, 'P: businesses with a live offer');
select is((public.admin_city_progress(tests.id('city')) -> 'launch_target' ->> 'businesses_needed')::int, 30, 'P: the D25 target of 30 businesses');
select is((public.admin_city_progress(tests.id('city')) -> 'founding_partner' ->> 'places_sold')::int, 1, 'P: Founding Partner places sold');
select throws_ok($$select public.admin_city_progress(gen_random_uuid())$$, 'P0001', 'not_found', 'P: an unknown city is not_found');
select tests.as_user(tests.id('student'), 'aal2');
select throws_ok($$select public.admin_city_progress(tests.id('city'))$$, 'P0001', 'not_allowed', 'P: a student is refused');
select tests.as_owner();

-- ============================================================
-- get_billing_summary
-- ============================================================
update public.businesses set founding_partner_discount_pct = 30 where id = tests.id('biz');
select tests.as_user(tests.id('owner'), 'aal1');
select is(public.get_billing_summary(tests.id('biz')) -> 'next_renewal',
          jsonb_build_object('plan', 'pro', 'first_location_minor', 12900, 'extra_locations', 1, 'extra_locations_minor', 7900,
                             'loyalty_minor', 7000, 'subtotal_minor', 27800, 'discount_pct', 30, 'discount_minor', 8340, 'total_minor', 19460),
          'B: the next renewal is the Pro list price with extra locations and Loyalty, less the 30% discount');
select is(public.get_billing_summary(tests.id('biz')) ->> 'plan', 'founding_partner', 'B: the plan');
select is(public.get_billing_summary(tests.id('biz')) ->> 'currency', 'GBP', 'B: pence in GBP');
select ok(public.get_billing_summary(tests.id('biz')) -> 'guarantee' is not null, 'B: a Founding Partner sees the Guarantee status');
select ok(public.get_billing_summary(tests.id('biz'))::text not like '%stripe%', 'B: no Stripe ids are returned');
select tests.as_user(tests.id('manager'), 'aal1');
select throws_ok($$select public.get_billing_summary(tests.id('biz'))$$, 'P0001', 'not_allowed', 'B: a manager has no billing access');
select tests.as_user(tests.id('owner2'), 'aal1');
select throws_ok($$select public.get_billing_summary(tests.id('biz'))$$, 'P0001', 'not_allowed', 'B: another business''s owner is refused');
select is(public.get_billing_summary(tests.id('biz2')) -> 'next_renewal', 'null'::jsonb, 'B: a Free business has no renewal');
select tests.as_user(tests.id('so_finance'), 'aal2');
select is(public.get_billing_summary(tests.id('biz')) ->> 'locations', '2', 'B: an admin can read for support');
select throws_ok($$select public.get_billing_summary(gen_random_uuid())$$, 'P0001', 'not_found', 'B: an admin asking for an unknown business gets not_found');
select tests.as_owner();

-- ============================================================
-- admin_set_plan
-- ============================================================
select tests.as_user(tests.id('so_finance'), 'aal2');
select is((select public.admin_set_plan(tests.id('biz'), p_plan_exception => true, p_reason => 'Charity partner') ->> 'changed'), 'true', 'L: an exception can be switched on');
select is((select public.admin_set_plan(tests.id('biz'), p_plan_exception => true, p_reason => 'Charity partner') ->> 'changed'), 'false', 'L: the same exception again changes nothing');
select throws_ok($$select public.admin_set_plan(tests.id('biz'), 'pro', null, 'Some reason')$$, 'P0001', 'feature_disabled', 'L: Pro by hand is P1b');
select throws_ok($$select public.admin_set_plan(tests.id('biz'), 'founding_partner', null, 'Some reason')$$, 'P0001', 'feature_disabled', 'L: a Founding Partner grant by hand is P1b');
select throws_ok($$select public.admin_set_plan(tests.id('biz'), 'gold', null, 'Some reason')$$, 'P0001', 'validation_failed', 'L: an unknown plan is refused');
select throws_ok($$select public.admin_set_plan(tests.id('biz'), null, null, 'Some reason')$$, 'P0001', 'validation_failed', 'L: nothing to change is refused');
select throws_ok($$select public.admin_set_plan(tests.id('biz'), 'free', null, 'no')$$, 'P0001', 'reason_required', 'L: a reason is required');
select throws_ok($$select public.admin_set_plan(gen_random_uuid(), 'free', null, 'Some reason')$$, 'P0001', 'not_found', 'L: an unknown business is not_found');
select tests.as_owner();
insert into public.subscriptions (business_id, plan, status) values (tests.id('biz'), 'founding_partner', 'active');
select tests.as_user(tests.id('so_finance'), 'aal2');
select is((select public.admin_set_plan(tests.id('biz'), 'free', false, 'Owner asked to leave') -> 'stripe_action_required'), 'true'::jsonb,
          'L: a live Stripe subscription is flagged for the admin to change by hand');
select is((select plan::text || ':' || loyalty_enabled::text || ':' || founding_partner_discount_pct::text || ':' || plan_exception::text
             from public.businesses where id = tests.id('biz')), 'free:false:0:false',
          'L: Free removes Loyalty and the discount, and the exception is switched off');
select is((select (public.admin_set_plan(tests.id('biz'), 'free', null, 'Owner asked to leave') ->> 'changed')::boolean), false, 'L: Free again changes nothing');
select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok($$select public.admin_set_plan(tests.id('biz'), 'free', null, 'Some reason')$$, 'P0001', 'not_allowed', 'L: moderators cannot change plans');
select tests.as_owner();
select cmp_ok((select count(*)::int from public.audit_log where action = 'plan.admin_set' and entity_id = tests.id('biz')::text), '>=', 2,
              'L: plan changes are audited with the reason');

-- ============================================================
-- mark_all_notifications_read
-- ============================================================
insert into public.notifications (recipient_id, type_key, business_id, title, body) values
  (tests.id('student'), 'billing.receipt', tests.id('biz'), 'One', 'Body'),
  (tests.id('student'), 'billing.receipt', tests.id('biz'), 'Two', 'Body'),
  (tests.id('student'), 'billing.receipt', null, 'Three', 'Body'),
  (tests.id('member'), 'billing.receipt', null, 'Other person', 'Body');
select tests.as_user(tests.id('student'), 'aal1');
select is(public.mark_all_notifications_read(tests.id('biz')), '{"marked": 2}'::jsonb, 'N: only the named business''s rows are marked');
select is(public.mark_all_notifications_read(), '{"marked": 1}'::jsonb, 'N: the rest of the caller''s own inbox is marked');
select is(public.mark_all_notifications_read(), '{"marked": 0}'::jsonb, 'N: a second call marks nothing');
select tests.as_owner();
select is((select count(*)::int from public.notifications where recipient_id = tests.id('member') and read_at is null), 1,
          'N: another person''s inbox is untouched');
select tests.as_anon();
select throws_ok($$select public.mark_all_notifications_read()$$, '42501', null, 'N: anon cannot execute it');
select tests.as_owner();

-- ============================================================
-- svc_admin_user_signout
-- ============================================================
insert into public.student_devices (user_id, installation_id, platform) values (tests.id('student'), 'so-install-1', 'ios');
select throws_ok($$select public.svc_admin_user_signout(tests.id('moderator'), tests.id('student'), 'Lost phone')$$,
                 'P0001', 'not_allowed', 'O: only an active super_admin or support admin');
select throws_ok($$select public.svc_admin_user_signout(tests.id('so_support'), tests.id('student'), 'x')$$,
                 'P0001', 'reason_required', 'O: a reason is required');
select throws_ok($$select public.svc_admin_user_signout(tests.id('so_support'), gen_random_uuid(), 'Lost phone')$$,
                 'P0001', 'not_found', 'O: an unknown user is not_found');
select is((select public.svc_admin_user_signout(tests.id('so_support'), tests.id('student'), 'Lost phone') ->> 'devices_revoked'), '1',
          'O: every student device is revoked');
select is((select count(*)::int from public.student_devices where user_id = tests.id('student') and revoked_at is null), 0, 'O: none stays active');
select is((select public.svc_admin_user_signout(tests.id('so_support'), tests.id('student'), 'Lost phone') -> '_broadcasts'), '[]'::jsonb,
          'O: a repeat revokes nothing and announces nothing');
select is((select count(*)::int from public.audit_log where action = 'user.signout' and entity_id = tests.id('student')::text and reason = 'Lost phone'), 2,
          'O: each call is audited with the reason');

select * from finish();
rollback;
