-- Stage G (2026-12-08). Stage G support (0022): redemption modes and training mode, QR setting
-- locks and error code renames, business team and branch work, admin city operations, student
-- cases and consent, cron infrastructure and integrations, plus the integration gates. Each
-- section below is one cluster's body; counts are summed into plan().
begin;
select plan(1098);
select tests.make_world();

-- ==== 10_redemption ====
-- section: 10_redemption tests: 220
-- Stage G redemption cluster (0022 sections 10/30/90_redemption). Redemption modes, BP-32 limit
-- pre-check, `_broadcasts` instead of SQL broadcasts, undo, stamp corrections, student device
-- sign-out, get_device_today, training mode, Quick Create redemption_mode and every
-- realtime.messages policy. Second-AI-review areas: redemption counting, stamps, RLS/Realtime.
-- Fixtures are prefixed rd_ and live on their own business (rd_biz), so no world row, counter
-- or card used by another section changes. World fixtures are only read.

-- ============================================================
-- Fixtures
-- ============================================================
with x as (insert into public.businesses (display_name, slug, status, plan, founding_partner, loyalty_enabled, home_city_id)
           values ('RD Cafe', 'rd-cafe', 'approved', 'founding_partner', true, true, tests.id('city')) returning id)
select tests.put('rd_biz', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rd_biz'), 'RD Branch A', 'rd-a', '1 RD St', 'Bath', 'BA1 1AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3590 51.3811)', 'active') returning id)
select tests.put('rd_br_a', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rd_biz'), 'RD Branch B', 'rd-b', '2 RD St', 'Bath', 'BA1 2BB', tests.id('city'),
                   'SRID=4326;POINT(-2.3550 51.3830)', 'active') returning id)
select tests.put('rd_br_b', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rd_biz'), 'RD Branch P', 'rd-p', '3 RD St', 'Bath', 'BA1 3CC', tests.id('city'),
                   'SRID=4326;POINT(-2.3570 51.3820)', 'pending') returning id)
select tests.put('rd_br_p', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status, deleted_at)
           values (tests.id('rd_biz'), 'RD Branch D', 'rd-d', '4 RD St', 'Bath', 'BA1 4DD', tests.id('city'),
                   'SRID=4326;POINT(-2.3580 51.3825)', 'active', now()) returning id)
select tests.put('rd_br_del', id) from x;

select tests.put('rd_owner', tests.new_user('rd_owner@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('rd_owner'), 'Rhea Owner', 'rd_owner@example.test');
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('rd_biz'), tests.id('rd_owner'), 'owner', true, now());
select tests.put('rd_mgr', tests.new_user('rd_mgr@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('rd_mgr'), 'Max Manager', 'rd_mgr@example.test');
with tm as (insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
            values (tests.id('rd_biz'), tests.id('rd_mgr'), 'manager', false, now()) returning id)
insert into public.team_member_branches (team_member_id, branch_id) select id, tests.id('rd_br_a') from tm;

select tests.put('rd_dev_a_auth', tests.new_user('rd_dev_a@example.test'));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('rd_dev_a_auth'), tests.id('rd_biz'), tests.id('rd_br_a'), 'RD Till A') returning id)
select tests.put('rd_dev_a', id) from x;
select tests.put('rd_dev_b_auth', tests.new_user('rd_dev_b@example.test'));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('rd_dev_b_auth'), tests.id('rd_biz'), tests.id('rd_br_b'), 'RD Till B') returning id)
select tests.put('rd_dev_b', id) from x;
select tests.put('rd_dev_r_auth', tests.new_user('rd_dev_r@example.test'));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name, revoked_at)
           values (tests.id('rd_dev_r_auth'), tests.id('rd_biz'), tests.id('rd_br_a'), 'RD Old Till', now()) returning id)
select tests.put('rd_dev_r', id) from x;

select tests.make_student('rd_s1'); select tests.make_student('rd_s2'); select tests.make_student('rd_s3');
select tests.make_student('rd_s4'); select tests.make_student('rd_s5'); select tests.make_student('rd_s6');
select tests.make_student('rd_s7'); select tests.make_student('rd_s8'); select tests.make_student('rd_s9');
select tests.make_student('rd_m1', false);
select tests.make_student('rd_sus');
update public.profiles set status = 'suspended' where id = tests.id('rd_sus');

-- A partner of our own, with rd_ref referred and verified (first-redemption earning).
with x as (insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
           values ('RD Society', 'society', tests.id('city'), 'RDSOC1', 'active', 'rdsoc@example.test', true) returning id)
select tests.put('rd_partner', id) from x;
select tests.make_student('rd_ref');
insert into public.referrals (partner_id, user_id, city_id, verified_at)
values (tests.id('rd_partner'), tests.id('rd_ref'), tests.id('city'), now());

with x as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, audience, status)
           values (tests.id('rd_biz'), 'RD coffee card', 5, 'Free coffee', 'everyone', 'live') returning id)
select tests.put('rd_tpl', id) from x;
with x as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, audience, status)
           values (tests.id('rd_biz'), 'RD students card', 5, 'Free cake', 'students_only', 'live') returning id)
select tests.put('rd_tpl_so', id) from x;
with x as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, audience, status)
           values (tests.id('rd_biz'), 'RD ended card', 5, 'Free tea', 'everyone', 'ended') returning id)
select tests.put('rd_tpl_end', id) from x;
with x as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, audience, status, all_branches)
           values (tests.id('rd_biz'), 'RD branch A card', 5, 'Free bun', 'everyone', 'live', false) returning id)
select tests.put('rd_tpl_a', id) from x;
insert into public.punch_card_template_branches (template_id, branch_id) values (tests.id('rd_tpl_a'), tests.id('rd_br_a'));
with x as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, audience, status, deleted_at)
           values (tests.id('rd_biz'), 'RD deleted card', 5, 'Free roll', 'everyone', 'live', now()) returning id)
select tests.put('rd_tpl_del', id) from x;

create temp table rd_rt (n bigint);
insert into rd_rt select count(*) from realtime.messages;
create temp table rd_res (k text primary key, r jsonb);
grant all on rd_res to public;

-- ============================================================
-- A. Redemption modes: enum, columns, sync triggers, CHECKs, setting, view (STU-49, BP-27, BP-99)
-- ============================================================
select is(enum_range(null::public.redemption_mode)::text[], array['swipe', 'staff_scan', 'both', 'code'],
          'RD: redemption_mode has exactly swipe, staff_scan, both, code, in that order');
select is((select redemption_mode::text || '/' || check_method::text || '/' || allow_swipe::text
           from public.offers where id = tests.id('offer')), 'both/swipe/true',
          'RD: a legacy swipe offer (world fixture) is both, check_method swipe, allow_swipe true');
select is((select default_redemption_mode::text || '/' || default_check_method::text from public.businesses where id = tests.id('rd_biz')),
          'both/swipe', 'RD: a new business with no method gets the D11 default both');

select tests.make_offer('rd_scan', p_method => 'offer_scan', p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
select is((select redemption_mode::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_scan')),
          'staff_scan/false', 'RD: legacy insert with check_method offer_scan becomes staff_scan, allow_swipe false');
select tests.make_offer('rd_till', p_method => 'till_code', p_frequency => 'daily', p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
select is((select redemption_mode::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_till')),
          'code/false', 'RD: legacy insert with check_method till_code becomes code');
with x as (insert into public.offers (business_id, title, description, image_url, terms, audience, frequency, redemption_mode, status, starts_at, created_by)
           values (tests.id('rd_biz'), 'Offer rd_modeb', 'A test offer description long enough.', 'https://img.test/o.jpg', 'Test terms.',
                   'everyone', 'unlimited', 'staff_scan', 'live', now() - interval '1 hour', tests.id('rd_owner')) returning id)
select tests.put('rd_modeb', id) from x;
insert into public.offer_branches (offer_id, branch_id) values (tests.id('rd_modeb'), tests.id('rd_br_a'));
select is((select check_method::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_modeb')),
          'offer_scan/false', 'RD: a new writer setting only redemption_mode staff_scan gets check_method offer_scan');
select throws_ok(format($q$insert into public.offers (business_id, title, description, terms, redemption_mode, created_by)
                         values (%L, 'Offer rd_bad1', 'A test offer description long enough.', 'T.', 'code', %L)$q$,
                        tests.id('rd_biz'), tests.id('rd_owner')),
                 'P0001', 'validation_failed', 'RD: insert with redemption_mode code and no code method is refused');
select throws_ok(format($q$insert into public.offers (business_id, title, description, terms, redemption_mode, allow_swipe, created_by)
                         values (%L, 'Offer rd_bad2', 'A test offer description long enough.', 'T.', 'swipe', false, %L)$q$,
                        tests.id('rd_biz'), tests.id('rd_owner')),
                 'P0001', 'validation_failed', 'RD: insert with redemption_mode swipe and allow_swipe false is refused');
select throws_ok(format($q$insert into public.offers (business_id, title, description, terms, redemption_mode, check_method, till_code, created_by)
                         values (%L, 'Offer rd_bad3', 'A test offer description long enough.', 'T.', 'staff_scan', 'till_code', 'TILL10', %L)$q$,
                        tests.id('rd_biz'), tests.id('rd_owner')),
                 'P0001', 'validation_failed', 'RD: insert with redemption_mode staff_scan and a code method is refused');

select tests.make_offer('rd_sync', p_business => 'rd_biz', p_branches => array['rd_br_a']);
update public.offers set allow_swipe = false where id = tests.id('rd_sync');
select is((select redemption_mode::text || '/' || check_method::text from public.offers where id = tests.id('rd_sync')),
          'staff_scan/offer_scan', 'RD: legacy update allow_swipe = false on a both offer derives staff_scan / offer_scan');
update public.offers set redemption_mode = 'swipe' where id = tests.id('rd_sync');
select is((select check_method::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_sync')),
          'swipe/true', 'RD: staff_scan -> swipe normalises check_method and allow_swipe');
update public.offers set check_method = 'swipe' where id = tests.id('rd_sync');
select is((select redemption_mode::text from public.offers where id = tests.id('rd_sync')), 'swipe',
          'RD: a legacy check_method rewrite keeps a swipe-only (A) offer swipe');
select throws_ok(format($q$update public.offers set redemption_mode = 'code' where id = %L$q$, tests.id('rd_sync')),
                 'P0001', 'validation_failed', 'RD: update to redemption_mode code without a code method is refused');
update public.offers set redemption_mode = 'code', check_method = 'till_code', till_code = 'RDTILL' where id = tests.id('rd_sync');
select is((select redemption_mode::text || '/' || check_method::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_sync')),
          'code/till_code/false', 'RD: update to code with a code method is accepted');
update public.offers set check_method = 'swipe', allow_swipe = true, till_code = null where id = tests.id('rd_sync');
select is((select redemption_mode::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_sync')),
          'both/true', 'RD: a legacy writer moving a code offer back to (swipe, true) derives both (swipe on)');
update public.offers set allow_swipe = false where id = tests.id('rd_sync');
update public.offers set check_method = 'swipe' where id = tests.id('rd_sync');
select is((select redemption_mode::text || '/' || check_method::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_sync')),
          'staff_scan/offer_scan/false', 'RD: a legacy (swipe, false) write on a staff_scan offer stays staff_scan (review fix: fails closed)');
update public.offers set check_method = 'swipe', allow_swipe = false where id = tests.id('rd_sync');
select is((select redemption_mode::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_sync')),
          'staff_scan/false', 'RD: an explicit legacy (swipe, false) pair means staff only, as in INSERT and the ADR-019 backfill');
update public.offers set redemption_mode = 'code', check_method = 'till_code', till_code = 'RDTILL' where id = tests.id('rd_sync');
update public.offers set check_method = 'swipe', allow_swipe = false, till_code = null where id = tests.id('rd_sync');
select is((select redemption_mode::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_sync')),
          'staff_scan/false', 'RD: a legacy (swipe, false) write on a code offer gives staff_scan, never swipe');
update public.offers set check_method = 'swipe', allow_swipe = true where id = tests.id('rd_sync');
select is((select redemption_mode::text || '/' || allow_swipe::text from public.offers where id = tests.id('rd_sync')),
          'both/true', 'RD: a legacy writer turns swipe back on only with (swipe, true)');
update public.offers set redemption_mode = 'both' where id = tests.id('rd_sync');

select ok(exists (select 1 from pg_constraint where conname = 'offers_redemption_mode_consistent'
                    and conrelid = 'public.offers'::regclass and contype = 'c'),
          'RD: CHECK offers_redemption_mode_consistent exists (R8 name)');
alter table public.offers disable trigger sync_redemption_mode;
select throws_ok(format($q$update public.offers set allow_swipe = false where id = %L$q$, tests.id('rd_sync')),
                 '23514', null, 'RD: with the trigger off, an inconsistent offer row violates the CHECK (23514)');
alter table public.offers enable trigger sync_redemption_mode;
alter table public.businesses disable trigger sync_default_redemption_mode;
select throws_ok(format($q$update public.businesses set default_redemption_mode = 'staff_scan' where id = %L$q$, tests.id('rd_biz')),
                 '23514', null, 'RD: with the trigger off, an inconsistent business row violates businesses_default_redemption_mode_consistent');
alter table public.businesses enable trigger sync_default_redemption_mode;

with x as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('RD New One', 'rd-new-one', 'pending', 'free', tests.id('city')) returning id)
select tests.put('rd_biz_n1', id) from x;
update public.settings set value = '"staff_scan"' where key = 'redeem.default_redemption_mode';
with x as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('RD New Two', 'rd-new-two', 'pending', 'free', tests.id('city')) returning id)
select tests.put('rd_biz_n2', id) from x;
update public.settings set value = '"both"' where key = 'redeem.default_redemption_mode';
select is((select default_redemption_mode::text || '/' || default_check_method::text from public.businesses where id = tests.id('rd_biz_n2')),
          'staff_scan/offer_scan', 'RD: setting redeem.default_redemption_mode applies to new businesses (svc_business_signup path)');
with x as (insert into public.businesses (display_name, slug, status, plan, home_city_id, default_check_method)
           values ('RD New Three', 'rd-new-three', 'pending', 'free', tests.id('city'), 'offer_scan') returning id)
select tests.put('rd_biz_n3', id) from x;
select is((select default_redemption_mode::text from public.businesses where id = tests.id('rd_biz_n3')), 'staff_scan',
          'RD: legacy business insert with default_check_method offer_scan derives staff_scan');
update public.businesses set default_redemption_mode = 'code' where id = tests.id('rd_biz_n1');
select is((select default_check_method::text from public.businesses where id = tests.id('rd_biz_n1')), 'till_code',
          'RD: business default code normalises default_check_method to till_code');
update public.businesses set default_check_method = 'offer_scan' where id = tests.id('rd_biz_n1');
select is((select default_redemption_mode::text from public.businesses where id = tests.id('rd_biz_n1')), 'staff_scan',
          'RD: legacy business update of default_check_method derives the mode');
select throws_ok($q$update public.settings set value = '"nfc"' where key = 'redeem.default_redemption_mode'$q$,
                 '23514', null, 'RD: setting redeem.default_redemption_mode refuses an unknown mode');
select throws_ok($q$update public.settings set value = '1' where key = 'redeem.default_redemption_mode'$q$,
                 '23514', null, 'RD: setting redeem.default_redemption_mode refuses a non-string');
select is((select value #>> '{}' || '/' || client_visible::text || '/' || decision_ref from public.settings
           where key = 'redeem.default_redemption_mode'), 'both/true/D11',
          'RD: setting seeded as "both", client-visible, D11 (and restored)');
select is(private.default_redemption_mode()::text, 'both', 'RD: private.default_redemption_mode() reads the setting');

select has_column('public', 'v_public_offers', 'redemption_mode', 'RD: v_public_offers exposes redemption_mode');
select hasnt_column('public', 'v_public_offers', 'till_code', 'RD: v_public_offers still never exposes till codes');
select tests.as_anon();
select is((select redemption_mode::text from public.v_public_offers where id = tests.id('rd_scan')), 'staff_scan',
          'RD: guests read redemption_mode from the public offers view');
select tests.as_owner();
select ok('redemption_mode' = any (private.editable_columns('offer'))
          and 'default_redemption_mode' = any (private.editable_columns('business')),
          'RD: private.editable_columns lists redemption_mode (offer) and default_redemption_mode (business)');

-- ============================================================
-- B. redeem_offer method rule (D11, ADR-019 mapping)
-- ============================================================
select throws_ok(format('select tests.swipe(%L, %L, %L)', tests.id('rd_s1'), tests.id('rd_scan'), 'rd_br_a'),
                 'P0001', 'swipe_not_allowed', 'RD: swipe refused on a staff_scan offer (swipe_not_allowed)');
select throws_ok(format('select tests.swipe(%L, %L, %L)', tests.id('rd_s1'), tests.id('rd_till'), 'rd_br_a'),
                 'P0001', 'method_not_allowed', 'RD: swipe on a code offer is method_not_allowed');
select tests.make_offer('rd_aonly', p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
update public.offers set redemption_mode = 'swipe' where id = tests.id('rd_aonly');
select tests.make_offer('rd_both', p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
select lives_ok(format('select tests.swipe(%L, %L, %L)', tests.id('rd_s1'), tests.id('rd_aonly'), 'rd_br_a'),
                'RD: swipe accepted on a swipe offer');
select lives_ok(format('select tests.swipe(%L, %L, %L)', tests.id('rd_s1'), tests.id('rd_both'), 'rd_br_a'),
                'RD: swipe accepted on a both offer');
select lives_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000001', 'not_applicable', null, null, %L)$q$,
                       tests.id('rd_s2'), tests.id('rd_aonly'), tests.id('rd_br_a'), tests.id('rd_dev_a')),
                'RD: staff scan accepted on a swipe offer (decision 1)');
select lives_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000002', 'not_applicable', null, null, %L)$q$,
                       tests.id('rd_s2'), tests.id('rd_scan'), tests.id('rd_br_a'), tests.id('rd_dev_a')),
                'RD: staff scan accepted on a staff_scan offer');
select lives_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000003', 'not_applicable', null, null, %L)$q$,
                       tests.id('rd_s2'), tests.id('rd_both'), tests.id('rd_br_a'), tests.id('rd_dev_a')),
                'RD: staff scan accepted on a both offer');
select throws_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000004', 'not_applicable', null, null, %L)$q$,
                        tests.id('rd_s2'), tests.id('rd_till'), tests.id('rd_br_a'), tests.id('rd_dev_a')),
                 'P0001', 'method_not_allowed', 'RD: staff scan refused on a code offer');
select throws_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000005')$q$,
                        tests.id('rd_s3'), tests.id('rd_both'), tests.id('rd_br_a')),
                 'P0001', 'scanner_required', 'RD: a staff scan with no device or scanner is refused');
select throws_ok(format($q$select public.redeem_offer(%L, %L, %L, 'online_click', 'rd-click-key-000000001')$q$,
                        tests.id('rd_s3'), tests.id('rd_till'), tests.id('rd_br_a')),
                 'P0001', 'method_not_allowed', 'RD: an online click on a till_code offer is method_not_allowed');
insert into rd_res select 'oscan', public.svc_open_scan_session(tests.id('rd_dev_a_auth'), tests.id('rd_br_a'), tests.id('rd_s3'), 'O', tests.id('rd_aonly'));
select is(public.svc_scan_redeem((select (r ->> 'session_id')::uuid from rd_res where k = 'oscan'), tests.id('rd_dev_a_auth'),
                                 tests.id('rd_aonly'), 'rd-scan-key-0000000006') ->> 'method',
          'offer_scan', 'RD: Offer QR scan through svc_scan_redeem accepted on a swipe offer');
select is((public.reveal_code(tests.id('rd_s3'), tests.id('rd_till'), tests.id('rd_br_a'), 'rd-reveal-key-0000001') ->> 'counted')::boolean,
          true, 'RD: code offers still reveal (till_code_reveal counted)');

-- ============================================================
-- C. Broadcasts are described in `_broadcasts`, never sent from SQL (R4, R5, D75)
-- ============================================================
select tests.make_offer('rd_lim', p_qty => 5, p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
insert into rd_res select 'lim1', public.redeem_offer(tests.id('rd_s4'), tests.id('rd_lim'), tests.id('rd_br_a'), 'id_scan',
  'rd-scan-key-0000000007', 'not_applicable', null, null, tests.id('rd_dev_a'));
select is((select jsonb_array_length(r -> '_broadcasts') from rd_res where k = 'lim1'), 2,
          'RD: a staff scan of a limited offer describes two broadcasts');
select is((select r -> '_broadcasts' -> 0 ->> 'topic' || '|' || (r -> '_broadcasts' -> 0 ->> 'event') || '|' || (r -> '_broadcasts' -> 0 ->> 'private')
           from rd_res where k = 'lim1'), 'stock:offer:' || tests.id('rd_lim') || '|stock|true',
          'RD: the stock update goes to stock:offer:{id}, private (receive-only; review fix)');
select is((select r -> '_broadcasts' -> 1 ->> 'topic' || '|' || (r -> '_broadcasts' -> 1 ->> 'event') || '|' || (r -> '_broadcasts' -> 1 ->> 'private')
           from rd_res where k = 'lim1'), 'wallet:user:' || tests.id('rd_s4') || '|redemption_confirmed|true',
          'RD: the method B confirmation goes to the student''s private wallet channel');
select is((select (r -> '_broadcasts' -> 0 -> 'payload' ->> 'left_shared')::int from rd_res where k = 'lim1'), 4,
          'RD: the stock payload carries what is left');
select is(tests.swipe(tests.id('rd_s4'), tests.id('rd_both'), 'rd_br_b') -> '_broadcasts', '[]'::jsonb,
          'RD: an unlimited swipe describes no broadcast');
select ok(public.redeem_offer(tests.id('rd_s4'), tests.id('rd_lim'), tests.id('rd_br_a'), 'id_scan',
            'rd-scan-key-0000000007', 'not_applicable', null, null, tests.id('rd_dev_a')) -> '_broadcasts' is null,
          'RD: a replay describes no broadcast');

-- Stamps and rewards (rd_s5 fills the RD coffee card: 3 + 2).
insert into rd_res select 'st1', public.add_stamps(tests.id('rd_s5'), tests.id('rd_tpl'), 3, tests.id('rd_br_a'), tests.id('rd_dev_a'),
  tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000001');
select is((select jsonb_array_length(r -> '_broadcasts') || '|' || (r -> '_broadcasts' -> 0 ->> 'event') || '|' || (r -> '_broadcasts' -> 0 ->> 'topic')
           from rd_res where k = 'st1'), '1|stamp_added|wallet:user:' || tests.id('rd_s5'),
          'RD: add_stamps describes one stamp_added broadcast to the wallet');
select ok(public.add_stamps(tests.id('rd_s5'), tests.id('rd_tpl'), 3, tests.id('rd_br_a'), tests.id('rd_dev_a'),
            tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000001') -> '_broadcasts' is null,
          'RD: an add_stamps replay describes none');
insert into rd_res select 'st2', public.add_stamps(tests.id('rd_s5'), tests.id('rd_tpl'), 2, tests.id('rd_br_a'), tests.id('rd_dev_a'),
  tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000002');
select tests.put('rd_card5', (select (c ->> 'card_id')::uuid from rd_res, jsonb_array_elements(r -> 'cards') c
                              where k = 'st2' and c ->> 'status' = 'reward_ready'));
insert into rd_res select 'rw1', public.redeem_reward(tests.id('rd_card5'), tests.id('rd_br_a'), tests.id('rd_dev_a'), tests.id('rd_dev_a_auth'));
select is((select r -> '_broadcasts' -> 0 ->> 'event' || '|' || (r -> '_broadcasts' -> 0 -> 'payload' ->> 'card_id') from rd_res where k = 'rw1'),
          'reward_redeemed|' || tests.id('rd_card5'), 'RD: redeem_reward describes reward_redeemed with the card id');
select ok(public.redeem_reward(tests.id('rd_card5'), tests.id('rd_br_a'), tests.id('rd_dev_a'), tests.id('rd_dev_a_auth')) -> '_broadcasts' is null,
          'RD: a redeem_reward double tap describes none');
select is((select count(*) from realtime.messages) - (select n from rd_rt), 0::bigint,
          'RD: redeem_offer, add_stamps and redeem_reward write nothing to realtime.messages');

-- ============================================================
-- D. BP-32 per-branch limits, enforced on both paths and pre-checked by offer_block_reason
-- ============================================================
select tests.make_offer('rd_brlim', p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
update public.offer_branches set total_limit = 1 where offer_id = tests.id('rd_brlim') and branch_id = tests.id('rd_br_a');
select tests.swipe(tests.id('rd_s1'), tests.id('rd_brlim'), 'rd_br_a');
select throws_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000008', 'not_applicable', null, null, %L)$q$,
                        tests.id('rd_s2'), tests.id('rd_brlim'), tests.id('rd_br_a'), tests.id('rd_dev_a')),
                 'P0001', 'sold_out_branch', 'RD: branch total limit enforced on the staff scan path');
select lives_ok(format('select tests.swipe(%L, %L, %L)', tests.id('rd_s2'), tests.id('rd_brlim'), 'rd_br_b'),
                'RD: the other branch is unaffected');
select tests.make_offer('rd_brday', p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
update public.offer_branches set daily_limit = 1 where offer_id = tests.id('rd_brday') and branch_id = tests.id('rd_br_a');
select tests.put('rd_brday_red', (public.redeem_offer(tests.id('rd_s1'), tests.id('rd_brday'), tests.id('rd_br_a'), 'id_scan',
  'rd-scan-key-0000000009', 'not_applicable', null, null, tests.id('rd_dev_a')) ->> 'redemption_id')::uuid);
select throws_ok(format('select tests.swipe(%L, %L, %L)', tests.id('rd_s2'), tests.id('rd_brday'), 'rd_br_a'),
                 'P0001', 'daily_limit_branch', 'RD: branch daily limit enforced on the swipe path');
select is(private.offer_block_reason(tests.id('rd_s3'), tests.id('rd_brday'), tests.id('rd_br_a')), 'daily_limit_branch',
          'RD: offer_block_reason reports the branch daily limit before the tap');
insert into rd_res select 'bscan', public.svc_open_scan_session(tests.id('rd_dev_a_auth'), tests.id('rd_br_a'), tests.id('rd_s3'), 'I');
select is((select o ->> 'blocked_reason' from rd_res, jsonb_array_elements(r -> 'options' -> 'offers') o
           where k = 'bscan' and (o ->> 'offer_id')::uuid = tests.id('rd_brday')), 'daily_limit_branch',
          'RD: the staff scan options show the branch daily limit');
select is(private.offer_block_reason(tests.id('rd_s3'), tests.id('rd_brday'), tests.id('rd_br_b')), null,
          'RD: the other branch is still available');
select is(public.svc_undo(tests.id('rd_owner'), tests.id('rd_brday_red')) ->> 'type', 'redemption',
          'RD: the owner undoes the capped redemption');
select is(private.offer_block_reason(tests.id('rd_s3'), tests.id('rd_brday'), tests.id('rd_br_a')), null,
          'RD: after the undo the branch daily limit is free again');
select lives_ok(format('select tests.swipe(%L, %L, %L)', tests.id('rd_s3'), tests.id('rd_brday'), 'rd_br_a'),
                'RD: and a new swipe succeeds');
update public.offer_branches set total_limit = 1 where offer_id = tests.id('rd_brday') and branch_id = tests.id('rd_br_b');
update public.offer_branches set redeemed_count = 1 where offer_id = tests.id('rd_brday') and branch_id = tests.id('rd_br_b');
select is(private.offer_block_reason(tests.id('rd_s4'), tests.id('rd_brday'), tests.id('rd_br_b')), 'sold_out_branch',
          'RD: a branch cap lowered to the count (no sold_out_at) is reported as sold_out_branch');
select tests.make_offer('rd_day', p_daily => 1, p_business => 'rd_biz', p_branches => array['rd_br_a', 'rd_br_b']);
select lives_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000010', 'not_applicable', null, null, %L)$q$,
                       tests.id('rd_s1'), tests.id('rd_day'), tests.id('rd_br_a'), tests.id('rd_dev_a')),
                'RD: first staff scan under the whole-offer daily limit');
select throws_ok(format($q$select public.redeem_offer(%L, %L, %L, 'id_scan', 'rd-scan-key-0000000011', 'not_applicable', null, null, %L)$q$,
                        tests.id('rd_s2'), tests.id('rd_day'), tests.id('rd_br_a'), tests.id('rd_dev_a')),
                 'P0001', 'daily_limit', 'RD: whole-offer daily limit enforced on the staff scan path');
select is(private.offer_block_reason(tests.id('rd_s2'), tests.id('rd_day'), tests.id('rd_br_b')), 'daily_limit',
          'RD: offer_block_reason reports the whole-offer daily limit');
select tests.make_offer('rd_tot', p_business => 'rd_biz', p_branches => array['rd_br_a']);
select tests.swipe(tests.id('rd_s1'), tests.id('rd_tot'), 'rd_br_a');
update public.offers set total_limit = 1 where id = tests.id('rd_tot');
select is(private.offer_block_reason(tests.id('rd_s2'), tests.id('rd_tot'), tests.id('rd_br_a')), 'sold_out',
          'RD: an overall total_limit reached is reported as sold_out');
select tests.make_offer('rd_dfreq', p_frequency => 'daily', p_business => 'rd_biz', p_branches => array['rd_br_a']);
update public.offer_branches set daily_limit = 1 where offer_id = tests.id('rd_dfreq');
select tests.swipe(tests.id('rd_s1'), tests.id('rd_dfreq'), 'rd_br_a');
select is(private.offer_block_reason(tests.id('rd_s1'), tests.id('rd_dfreq'), tests.id('rd_br_a')), 'already_used',
          'RD: frequency keeps its priority over the branch limit (already_used)');

-- ============================================================
-- E. Undo (BA-14; second-review item)
-- ============================================================
-- rd_s6: a card-creating action (A1), undone twice. The card is removed with its stamps; the second
-- undo replays from the audit row instead of answering not_found.
select public.add_stamps(tests.id('rd_s6'), tests.id('rd_tpl'), 2, tests.id('rd_br_a'), tests.id('rd_dev_a'),
                         tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000011');
insert into rd_res select 'u1', public.svc_undo(tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000011');
select is((select r ->> 'type' || '|' || (r ->> 'replayed') || '|' || (r -> '_broadcasts' -> 0 ->> 'event') from rd_res where k = 'u1'),
          'stamps|false|stamp_added', 'RD: the staff device undoes its own stamp action (stamp_added described)');
select is((select count(*)::int from public.punch_cards where user_id = tests.id('rd_s6') and template_id = tests.id('rd_tpl')), 0,
          'RD: the card the action created is removed');
select is(public.svc_undo(tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000011') ->> 'replayed', 'true',
          'RD: undoing the same card-creating action again replays (was not_found)');
select throws_ok($q$select public.svc_undo(tests.id('rd_dev_b_auth'), 'd0000000-0000-4000-8000-000000000011')$q$,
                 'P0001', 'not_allowed', 'RD: the audit replay keeps the authorisation (another device refused)');
-- rd_s7: two actions; the second is undone and replays under the card lock.
select public.add_stamps(tests.id('rd_s7'), tests.id('rd_tpl'), 1, tests.id('rd_br_a'), tests.id('rd_dev_a'),
                         tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000012');
select public.add_stamps(tests.id('rd_s7'), tests.id('rd_tpl'), 2, tests.id('rd_br_a'), tests.id('rd_dev_a'),
                         tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000013');
-- One transaction has one now(): the older action is moved a minute back so "newer" is real.
update public.stamps set created_at = now() - interval '1 minute' where action_id = 'd0000000-0000-4000-8000-000000000012';
select throws_ok($q$select public.svc_undo(tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000012')$q$,
                 'P0001', 'undo_after_newer_stamps', 'RD: an older action with newer stamps on top is refused (unchanged)');
select is(public.svc_undo(tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000013') -> 'cards' -> 0 ->> 'stamps', '1',
          'RD: undo returns the recounted cards');
insert into rd_res select 'u2', public.svc_undo(tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000013');
select is((select r ->> 'replayed' || '|' || (r ->> 'type') || '|' || coalesce(r ->> '_broadcasts', 'none') from rd_res where k = 'u2'),
          'true|stamps|none', 'RD: a second undo replays with its type and describes no broadcast');
select throws_ok($q$select public.svc_undo(tests.id('rd_dev_b_auth'), 'd0000000-0000-4000-8000-000000000012')$q$,
                 'P0001', 'not_allowed', 'RD: a staff device of another branch cannot undo');
select public.add_stamps(tests.id('rd_s7'), tests.id('rd_tpl'), 1, tests.id('rd_br_b'), tests.id('rd_dev_b'),
                         tests.id('rd_dev_b_auth'), 'd0000000-0000-4000-8000-000000000014');
select throws_ok($q$select public.svc_undo(tests.id('rd_mgr'), 'd0000000-0000-4000-8000-000000000014')$q$,
                 'P0001', 'not_allowed', 'RD: a manager of branch A cannot undo an action at branch B');
select throws_ok($q$select public.svc_undo(tests.id('rd_dev_r_auth'), 'd0000000-0000-4000-8000-000000000014')$q$,
                 'P0001', 'device_not_linked', 'RD: a revoked staff device gets device_not_linked');
select throws_ok($q$select public.svc_undo(tests.id('rd_owner'), null)$q$,
                 'P0001', 'validation_failed', 'RD: svc_undo needs an action id');
select throws_ok($q$select public.svc_undo(tests.id('rd_owner'), 'd0000000-0000-4000-8000-0000000000ff')$q$,
                 'P0001', 'not_found', 'RD: an unknown action id is not_found');
update public.stamps set created_at = now() - interval '10 minutes'
 where action_id = 'd0000000-0000-4000-8000-000000000014';
select throws_ok($q$select public.svc_undo(tests.id('rd_dev_b_auth'), 'd0000000-0000-4000-8000-000000000014')$q$,
                 'P0001', 'undo_window_passed', 'RD: outside the undo window is undo_window_passed (unchanged)');
select throws_ok($q$select public.svc_undo(tests.id('rd_dev_a_auth'), 'd0000000-0000-4000-8000-000000000002')$q$,
                 'P0001', 'reward_already_redeemed', 'RD: undo after the reward was redeemed is refused (unchanged)');

-- Redemption undo by the owner: counters restored, sold-out re-opened, partner earning withdrawn.
select tests.make_offer('rd_one', p_qty => 1, p_business => 'rd_biz', p_branches => array['rd_br_a']);
select tests.put('rd_one_red', (tests.swipe(tests.id('rd_ref'), tests.id('rd_one'), 'rd_br_a') ->> 'redemption_id')::uuid);
select is((select status::text || '|' || redeemed_count from public.offers where id = tests.id('rd_one')), 'sold_out|1',
          'RD: a 1-unit offer is sold out after one redemption');
select is((select count(*)::int from public.partner_earnings pe join public.referrals rf on rf.id = pe.referral_id
           where rf.user_id = tests.id('rd_ref') and pe.kind = 'first_redemption' and pe.status = 'pending'), 1,
          'RD: the referred student''s first redemption earned the partner its second half');
insert into rd_res select 'ur', public.svc_undo(tests.id('rd_owner'), tests.id('rd_one_red'));
select is((select r ->> 'type' || '|' || (r ->> 'replayed') || '|' || (r ->> 'redemption_id') from rd_res where k = 'ur'),
          'redemption|false|' || tests.id('rd_one_red'), 'RD: the owner undoes a swipe');
select is((select string_agg(e ->> 'event', ',' order by e ->> 'event') from rd_res, jsonb_array_elements(r -> '_broadcasts') e where k = 'ur'),
          'redemption_reversed,stock', 'RD: the undo describes stock and redemption_reversed');
select is((select o.status::text || '|' || o.redeemed_count || '|' || ob.redeemed_count
           from public.offers o join public.offer_branches ob on ob.offer_id = o.id where o.id = tests.id('rd_one')),
          'live|0|0', 'RD: offer and branch counters restored and sold-out re-opened');
select is((select coalesce(sum(count), 0)::int from public.offer_daily_counters where offer_id = tests.id('rd_one')), 0,
          'RD: the daily counters are restored');
select is((select count(*)::int from public.partner_earnings pe join public.referrals rf on rf.id = pe.referral_id
           where rf.user_id = tests.id('rd_ref') and pe.kind = 'first_redemption'), 0,
          'RD: the unpaid first-redemption earning is withdrawn (deleted, so it can accrue again)');
-- Review fix: a genuine later first redemption earns the partner half again.
select tests.make_offer('rd_one2', p_business => 'rd_biz', p_branches => array['rd_br_a']);
select tests.make_offer('rd_one3', p_business => 'rd_biz', p_branches => array['rd_br_a']);
select tests.put('rd_one2_red', (tests.swipe(tests.id('rd_ref'), tests.id('rd_one2'), 'rd_br_a') ->> 'redemption_id')::uuid);
select is((select string_agg(pe.status::text, ',') || '|' || (rf.first_redemption_at is not null)::text
           from public.referrals rf left join public.partner_earnings pe on pe.referral_id = rf.id and pe.kind = 'first_redemption'
           where rf.user_id = tests.id('rd_ref') group by rf.first_redemption_at), 'pending|true',
          'RD: after an undone first redemption, the next real one accrues the partner half again (review fix)');
select tests.put('rd_one3_red', (tests.swipe(tests.id('rd_ref'), tests.id('rd_one3'), 'rd_br_a') ->> 'redemption_id')::uuid);
select is(public.svc_undo(tests.id('rd_owner'), tests.id('rd_one2_red')) ->> 'type', 'redemption',
          'RD: the owner undoes the first-ever redemption while a later one stands');
select is((select string_agg(pe.status::text, ',') || '|' || (rf.first_redemption_at is not null)::text || '|'
                  || (select first_ever::text from public.redemptions where id = tests.id('rd_one3_red'))
           from public.referrals rf left join public.partner_earnings pe on pe.referral_id = rf.id and pe.kind = 'first_redemption'
           where rf.user_id = tests.id('rd_ref') group by rf.first_redemption_at), 'pending|true|true',
          'RD: the earning is kept and the first-ever marker moves to the remaining live redemption (review fix)');
select is(public.svc_undo(tests.id('rd_owner'), tests.id('rd_one_red')) ->> 'type', 'redemption',
          'RD: a replay of a redemption undo carries its type');
select throws_ok(format('select public.svc_undo(%L, %L)', tests.id('owner2'), tests.id('rd_one_red')),
                 'P0001', 'not_allowed', 'RD: the owner of another business cannot undo (checked before the replay)');
select throws_ok(format('select public.svc_undo(%L, (public.reveal_code(%L, %L, %L, %L) ->> %L)::uuid)', tests.id('rd_owner'),
                        tests.id('rd_s4'), tests.id('rd_till'), tests.id('rd_br_a'), 'rd-reveal-key-0000002', 'redemption_id'),
                 'P0001', 'cannot_undo_reveal', 'RD: code reveals cannot be undone');
select is(has_function_privilege('authenticated', 'public.svc_undo(uuid, uuid)', 'execute')
          or has_function_privilege('anon', 'public.svc_undo(uuid, uuid)', 'execute'), false,
          'RD: svc_undo is not executable by clients');
select is(has_function_privilege('service_role', 'public.svc_undo(uuid, uuid)', 'execute'), true,
          'RD: svc_undo is executable by the service role');

-- ============================================================
-- F. Stamp corrections (BP-95, BA-29; second-review item)
-- ============================================================
insert into rd_res select 'c1', public.svc_correct_stamps(tests.id('rd_owner'), tests.id('rd_tpl'), null, null,
  (select lower(member_code) from public.profiles where id = tests.id('rd_s8')), 2, '  Till was busy  ', 'd0000000-0000-4000-8000-000000000021');
select is((select count(*)::int from public.stamps where action_id = 'd0000000-0000-4000-8000-000000000021' and kind = 'correction_add'), 2,
          'RD: the owner adds 2 stamps by member code (case-insensitive)');
select is((select reason || '|' || (after ->> 'action_id') || '|' || (after ->> 'delta') from public.audit_log
           where action = 'stamps.correct' and after ->> 'action_id' = 'd0000000-0000-4000-8000-000000000021'),
          'Till was busy|d0000000-0000-4000-8000-000000000021|2', 'RD: the correction is audited with the trimmed reason and action id');
select is((select r -> '_broadcasts' -> 0 ->> 'event' || '|' || (r ->> 'replayed') from rd_res where k = 'c1'), 'stamp_added|false',
          'RD: the correction describes stamp_added');
select is(public.svc_correct_stamps(tests.id('rd_owner'), tests.id('rd_tpl'), null, null,
            (select member_code from public.profiles where id = tests.id('rd_s8')), 2, 'Till was busy',
            'd0000000-0000-4000-8000-000000000021') ->> 'replayed', 'true', 'RD: the same action id replays');
select is((select count(*)::int from public.stamps where action_id = 'd0000000-0000-4000-8000-000000000021'), 2,
          'RD: the replay added nothing');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select member_code from public.profiles where id = tests.id('rd_s9')), 'Till was busy', 'd0000000-0000-4000-8000-000000000021'),
                 'P0001', 'idempotency_conflict', 'RD: an action id reused for another student is idempotency_conflict');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 1, %L, %L)', tests.id('owner2'), tests.id('rd_tpl'),
                        'ZZZZZ', 'Till was busy', gen_random_uuid()),
                 'P0001', 'not_allowed', 'RD: another business is refused before the member code is looked up');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        'ZZZZZ', 'Till was busy', gen_random_uuid()),
                 'P0001', 'not_found', 'RD: an unknown member code is not_found');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        'IIIII', 'Till was busy', gen_random_uuid()),
                 'P0001', 'validation_failed', 'RD: a member code outside the Crockford alphabet is validation_failed');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, %L, %L, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        gen_random_uuid(), 'ABCDE', 'Till was busy', gen_random_uuid()),
                 'P0001', 'validation_failed', 'RD: a session and a member code together are validation_failed');
select lives_ok(format('select public.svc_correct_stamps(%L, %L, %L, null, %L, 1, %L, %L)', tests.id('rd_mgr'), tests.id('rd_tpl'),
                       tests.id('rd_br_a'), (select member_code from public.profiles where id = tests.id('rd_s9')), 'Missed scan', gen_random_uuid()),
                'RD: a manager corrects for a branch in their scope');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 1, %L, %L)', tests.id('rd_mgr'), tests.id('rd_tpl'),
                        (select member_code from public.profiles where id = tests.id('rd_s9')), 'Missed scan', gen_random_uuid()),
                 'P0001', 'not_allowed', 'RD: a manager must name a branch');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, %L, null, %L, 1, %L, %L)', tests.id('rd_mgr'), tests.id('rd_tpl'),
                        tests.id('rd_br_b'), (select member_code from public.profiles where id = tests.id('rd_s9')), 'Missed scan', gen_random_uuid()),
                 'P0001', 'not_allowed', 'RD: a manager cannot correct at a branch outside their scope');
insert into rd_res select 'dsess', public.svc_open_scan_session(tests.id('rd_dev_a_auth'), tests.id('rd_br_a'), tests.id('rd_s9'), 'I');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, %L, null, 1, %L, %L)', tests.id('rd_dev_a_auth'), tests.id('rd_tpl'),
                        (select r ->> 'session_id' from rd_res where k = 'dsess'), 'Staff try', gen_random_uuid()),
                 'P0001', 'not_allowed', 'RD: a staff device cannot correct stamps, even from its own scan session');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, %L, null, %L, 1, %L, %L)', tests.id('rd_dev_a_auth'), tests.id('rd_tpl'),
                        tests.id('rd_br_a'), (select member_code from public.profiles where id = tests.id('rd_s9')), 'Staff try', gen_random_uuid()),
                 'P0001', 'not_allowed', 'RD: a staff device cannot correct stamps by member code either (checked before the lookup)');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, %L, null, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select r ->> 'session_id' from rd_res where k = 'dsess'), 'Not mine', gen_random_uuid()),
                 'P0001', 'not_allowed', 'RD: a scan session opened by someone else is refused');
insert into rd_res select 'osess', public.svc_open_scan_session(tests.id('rd_owner'), tests.id('rd_br_b'), tests.id('rd_s9'), 'O', tests.id('rd_both'));
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, %L, null, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select r ->> 'session_id' from rd_res where k = 'osess'), 'Offer QR', gen_random_uuid()),
                 'P0001', 'use_id_qr', 'RD: an Offer QR session cannot identify a student for stamps');
insert into rd_res select 'isess', public.svc_open_scan_session(tests.id('rd_owner'), tests.id('rd_br_b'), tests.id('rd_s9'), 'I');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, %L, %L, null, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        tests.id('rd_br_a'), (select r ->> 'session_id' from rd_res where k = 'isess'), 'Wrong branch', gen_random_uuid()),
                 'P0001', 'not_at_branch', 'RD: a branch other than the session''s is not_at_branch');
insert into rd_res select 'c22', public.svc_correct_stamps(tests.id('rd_owner'), tests.id('rd_tpl'), null,
  (select (r ->> 'session_id')::uuid from rd_res where k = 'isess'), null, 1, 'From the scan', 'd0000000-0000-4000-8000-000000000022');
select is((select r ->> 'replayed' from rd_res where k = 'c22')
          || '|' || (select branch_id::text from public.stamps where action_id = 'd0000000-0000-4000-8000-000000000022'),
          'false|' || tests.id('rd_br_b'), 'RD: the owner corrects from their own ID scan session; the stamp records the session branch');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select member_code from public.profiles where id = tests.id('rd_s8')), ' ab ', gen_random_uuid()),
                 'P0001', 'reason_required', 'RD: a reason of at least 3 characters (trimmed) is required');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select member_code from public.profiles where id = tests.id('rd_s8')), repeat('x', 301), gen_random_uuid()),
                 'P0001', 'validation_failed', 'RD: a reason over 300 characters is validation_failed');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 21, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select member_code from public.profiles where id = tests.id('rd_s8')), 'Too many', gen_random_uuid()),
                 'P0001', 'invalid_delta', 'RD: a delta over 20 is invalid_delta');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, 0, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select member_code from public.profiles where id = tests.id('rd_s8')), 'Nothing', gen_random_uuid()),
                 'P0001', 'invalid_delta', 'RD: a zero delta is invalid_delta');
select throws_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, -9, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                        (select member_code from public.profiles where id = tests.id('rd_s8')), 'Too many', gen_random_uuid()),
                 'P0001', 'cannot_remove', 'RD: cannot remove more than the active card holds');
select lives_ok(format('select public.svc_correct_stamps(%L, %L, null, null, %L, -1, %L, %L)', tests.id('rd_owner'), tests.id('rd_tpl'),
                       (select member_code from public.profiles where id = tests.id('rd_s8')), 'One too many', gen_random_uuid()),
                'RD: a removal within the active card is accepted');
select throws_ok(format('select public.correct_stamps(%L, %L, -1, %L, %L)', tests.id('rd_s5'), tests.id('rd_tpl'), 'No active card', tests.id('rd_owner')),
                 'P0001', 'cannot_remove', 'RD: a removal with no active card (only a completed one) is cannot_remove');
select throws_ok(format('select public.correct_stamps(%L, %L, 1, %L, %L)', tests.id('rd_s8'), tests.id('rd_tpl_end'), 'Ended card', tests.id('rd_owner')),
                 'P0001', 'not_live', 'RD: an ended template is not_live');
select throws_ok(format('select public.correct_stamps(%L, %L, 1, %L, %L)', tests.id('rd_s8'), tests.id('rd_tpl_del'), 'Deleted card', tests.id('rd_owner')),
                 'P0001', 'not_found', 'RD: a deleted template is not_found');
select throws_ok(format('select public.correct_stamps(%L, %L, 1, %L, %L)', tests.id('rd_m1'), tests.id('rd_tpl_so'), 'Members no', tests.id('rd_owner')),
                 'P0001', 'tier_locked', 'RD: adding to a students-only card needs a verified student');
select throws_ok(format('select public.correct_stamps(%L, %L, 1, %L, %L)', tests.id('rd_sus'), tests.id('rd_tpl'), 'Suspended', tests.id('rd_owner')),
                 'P0001', 'account_inactive', 'RD: a suspended student is account_inactive');
select throws_ok(format('select public.correct_stamps(%L, %L, 1, %L, %L, %L)', tests.id('rd_s8'), tests.id('rd_tpl_a'), 'Wrong branch',
                        tests.id('rd_owner'), tests.id('rd_br_b')),
                 'P0001', 'not_at_branch', 'RD: a branch the template is not valid at is not_at_branch');
select throws_ok(format('select public.correct_stamps(%L, %L, 1, %L, %L)', tests.id('rd_s8'), tests.id('rd_tpl'), 'Staff try', tests.id('rd_dev_a_auth')),
                 'P0001', 'not_allowed', 'RD: a staff device is never allowed to correct stamps');
update public.businesses set loyalty_enabled = false where id = tests.id('rd_biz');
select throws_ok(format('select public.correct_stamps(%L, %L, 1, %L, %L)', tests.id('rd_s8'), tests.id('rd_tpl'), 'Loyalty off', tests.id('rd_owner')),
                 'P0001', 'loyalty_off', 'RD: corrections need Loyalty on');
update public.businesses set loyalty_enabled = true where id = tests.id('rd_biz');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'correct_stamps'), 1,
          'RD: the 6-argument correct_stamps is dropped (one overload left)');
select is(has_function_privilege('authenticated', 'public.correct_stamps(uuid, uuid, int, text, uuid, uuid, uuid)', 'execute')
          or has_function_privilege('authenticated', 'public.svc_correct_stamps(uuid, uuid, uuid, uuid, text, int, text, uuid)', 'execute')
          or has_function_privilege('anon', 'public.svc_correct_stamps(uuid, uuid, uuid, uuid, text, int, text, uuid)', 'execute'), false,
          'RD: correct_stamps and svc_correct_stamps are not executable by clients');

-- ============================================================
-- G. Student device sign-out (STU-82; OQ-GAP-37; RD-C3)
-- ============================================================
with x as (insert into public.student_devices (user_id, installation_id, platform) values (tests.id('rd_s1'), 'rd-inst-0001', 'ios') returning id)
select tests.put('rd_sdev', id) from x;
insert into private.device_secrets (device_id, secret_enc, key_version) values (tests.id('rd_sdev'), '\x00', 1);
insert into rd_res select 'rv1', public.svc_revoke_student_device(tests.id('rd_s1'), tests.id('rd_sdev'));
select is((select (r ->> 'device_id') || '|' || (r ->> 'replayed') || '|' || ((r ->> 'revoked_at') is not null)::text from rd_res where k = 'rv1'),
          tests.id('rd_sdev') || '|false|true', 'RD: the student signs out one of their devices ({device_id, revoked_at})');
select is((select r -> '_broadcasts' -> 0 from rd_res where k = 'rv1'),
          jsonb_build_object('topic', 'device:' || tests.id('rd_sdev'), 'event', 'revoked', 'private', true,
                             'payload', jsonb_build_object('reason', 'signed_out')),
          'RD: the sign-out describes device:{id} revoked {reason: signed_out}, private');
select ok(not exists (select 1 from private.device_secrets where device_id = tests.id('rd_sdev')), 'RD: the device QR secret is deleted');
select is((select actor_type || '|' || reason from public.audit_log where action = 'student_device.revoke' and entity_id = tests.id('rd_sdev')::text),
          'student|signed_out', 'RD: the sign-out is audited (ids only)');
insert into rd_res select 'rv2', public.svc_revoke_student_device(tests.id('rd_s1'), tests.id('rd_sdev'));
select is((select (r2.r ->> 'replayed') || '|' || ((r2.r ->> 'revoked_at') = (r1.r ->> 'revoked_at'))::text || '|' || coalesce(r2.r ->> '_broadcasts', 'none')
           from rd_res r1, rd_res r2 where r1.k = 'rv1' and r2.k = 'rv2'),
          'true|true|none', 'RD: a repeat is a replay with the original revoked_at and no broadcast');
select throws_ok(format('select public.svc_revoke_student_device(%L, %L)', tests.id('rd_s2'), tests.id('rd_sdev')),
                 'P0001', 'not_found', 'RD: another user''s device is not_found');
select throws_ok(format('select public.svc_revoke_student_device(%L, %L)', tests.id('rd_s1'), gen_random_uuid()),
                 'P0001', 'not_found', 'RD: an unknown device is not_found');
select throws_ok(format('select public.svc_revoke_student_device(%L, null)', tests.id('rd_s1')),
                 'P0001', 'validation_failed', 'RD: a missing device id is validation_failed');
select is((select device_status || '|' || (secret is null)::text from public.svc_device_secret_status(tests.id('rd_sdev'))),
          'revoked|true', 'RD: svc_device_secret_status reports the device revoked with no secret (scan answers qr_invalid)');
select public.svc_register_device(tests.id('rd_s1'), 'rd-inst-0001', 'ios');
select is((select revoked_at from public.student_devices where id = tests.id('rd_sdev')), null,
          'RD: signing in again on that phone re-registers it (revoked_at cleared)');
select is(has_function_privilege('authenticated', 'public.svc_revoke_student_device(uuid, uuid)', 'execute'), false,
          'RD: svc_revoke_student_device is not executable by clients');

-- ============================================================
-- H. get_device_today (BA-16; OQ-GAP-37 G2)
-- ============================================================
-- Device A today so far: redemptions for rd_s2 (x3 scans), rd_s4, rd_s1 ... stamps, reward rd_card5.
select tests.as_user(tests.id('rd_dev_a_auth'));
insert into rd_res select 'td1', public.get_device_today();
select tests.as_owner();
select is((select r ->> 'branch_id' from rd_res where k = 'td1'), tests.id('rd_br_a')::text,
          'RD: a staff device gets its own branch''s day');
select ok((select bool_and(i ->> 'kind' in ('redemption', 'stamps', 'reward'))
                  and count(*) filter (where i ->> 'kind' = 'redemption') >= 3
                  and count(*) filter (where i ->> 'kind' = 'stamps') >= 2
                  and count(*) filter (where i ->> 'kind' = 'reward') = 1
           from rd_res, jsonb_array_elements(r -> 'items') i where k = 'td1'),
          'RD: the device sees its redemptions, stamp actions and rewards today');
select is((select i ->> 'first_name' from rd_res, jsonb_array_elements(r -> 'items') i
           where k = 'td1' and i ->> 'kind' = 'reward'), 'Rd_s5', 'RD: items carry the student''s first name only');
select ok((select bool_and((i ->> 'undo_until') is not null) from rd_res, jsonb_array_elements(r -> 'items') i
           where k = 'td1' and i ->> 'kind' = 'stamps' and not (i ->> 'reversed')::boolean),
          'RD: live stamp actions carry undo_until');
select ok((select bool_and((i ->> 'reversed')::boolean and i -> 'undo_until' = 'null'::jsonb) from rd_res, jsonb_array_elements(r -> 'items') i
           where k = 'td1' and i ->> 'id' in ('d0000000-0000-4000-8000-000000000011', 'd0000000-0000-4000-8000-000000000013')),
          'RD: undone actions show reversed with no undo_until');
select ok((select not exists (select 1 from jsonb_array_elements(r -> 'items') i where i ->> 'id' = 'd0000000-0000-4000-8000-000000000014')
           from rd_res where k = 'td1'), 'RD: another device''s actions are absent');
select ok((select (r -> 'totals' ->> 'rewards')::int = 1 and (r -> 'totals' ->> 'redemptions')::int >= 3 from rd_res where k = 'td1'),
          'RD: totals count the day''s non-reversed redemptions and rewards');
update public.redemptions set created_at = now() - interval '25 hours'
 where idempotency_key = 'rd-scan-key-0000000001';
update public.businesses set undo_window_minutes = 0 where id = tests.id('rd_biz');
select tests.as_user(tests.id('rd_dev_a_auth'));
insert into rd_res select 'td2', public.get_device_today(tests.id('rd_br_a'));
select tests.as_owner();
update public.businesses set undo_window_minutes = 2 where id = tests.id('rd_biz');
select is((select count(*)::int from rd_res, jsonb_array_elements(r -> 'items') i where k = 'td1') -
          (select count(*)::int from rd_res, jsonb_array_elements(r -> 'items') i where k = 'td2'), 1,
          'RD: yesterday''s scan is not in today''s list');
select ok((select bool_and(i -> 'undo_until' = 'null'::jsonb) from rd_res, jsonb_array_elements(r -> 'items') i where k = 'td2'),
          'RD: with the undo window off no item carries undo_until');
select public.redeem_offer(tests.id('rd_s5'), tests.id('rd_both'), tests.id('rd_br_a'), 'id_scan', 'rd-scan-key-0000000012',
                           'not_applicable', null, null, null, tests.id('rd_owner'));
select tests.as_user(tests.id('rd_owner'));
insert into rd_res select 'td3', public.get_device_today(tests.id('rd_br_a'));
select tests.as_owner();
select is((select count(*)::int || '|' || min(i ->> 'first_name') from rd_res, jsonb_array_elements(r -> 'items') i where k = 'td3'),
          '1|Rd_s5', 'RD: an owner phone sees only the scans it made at that branch');
select tests.as_user(tests.id('rd_owner'));
select throws_ok('select public.get_device_today()', 'P0001', 'branch_required', 'RD: an owner phone must name a branch');
select tests.as_user(tests.id('owner2'));
select throws_ok(format('select public.get_device_today(%L)', tests.id('rd_br_a')), 'P0001', 'not_allowed',
                 'RD: the owner of another business is not_allowed');
select tests.as_user(tests.id('rd_dev_a_auth'));
select throws_ok(format('select public.get_device_today(%L)', tests.id('rd_br_b')), 'P0001', 'device_not_linked',
                 'RD: a staff device cannot read another branch');
select tests.as_user(tests.id('rd_dev_r_auth'));
select throws_ok('select public.get_device_today()', 'P0001', 'device_not_linked', 'RD: a revoked staff device is device_not_linked');
select tests.as_anon();
select throws_ok('select public.get_device_today()', '42501', null, 'RD: guests cannot call get_device_today');
select tests.as_owner();

-- ============================================================
-- I. Training mode (BA-18): test QR, never counted
-- ============================================================
create temp table rd_counts as
  select (select count(*) from public.redemptions) r, (select count(*) from public.stamps) s,
         (select count(*) from public.punch_cards) c, (select sum(redeemed_count) from public.offers) o,
         (select count(*) from public.offer_daily_counters) d, (select count(*) from public.partner_earnings) e,
         (select count(*) from public.audit_log) a, (select count(*) from realtime.messages) m;
insert into rd_res select 'tr1', public.svc_open_training_session(tests.id('rd_dev_a_auth'), tests.id('rd_br_a'));
select tests.put('rd_tsess', (select (r ->> 'session_id')::uuid from rd_res where k = 'tr1'));
select is((select (r ->> 'training') || '|' || (r -> 'student' ->> 'first_name') || '|' || (r -> 'student' ->> 'tier') from rd_res where k = 'tr1'),
          'true|Sam|verified_student', 'RD: the test QR opens a training session with the practice badge');
select ok((select bool_or((o ->> 'offer_id')::uuid = tests.id('rd_scan')) and not bool_or((o ->> 'offer_id')::uuid = tests.id('rd_till'))
           from rd_res, jsonb_array_elements(r -> 'options' -> 'offers') o where k = 'tr1'),
          'RD: training lists the branch''s real staff-scan offers and never code offers');
select ok((select bool_or((c ->> 'template_id')::uuid = tests.id('rd_tpl')) from rd_res, jsonb_array_elements(r -> 'options' -> 'cards') c where k = 'tr1'),
          'RD: training lists the live punch cards');
select is((select r -> 'options' -> 'offers' -> 0 ->> 'title' from rd_res where k = 'tr1' limit 1) is not null, true,
          'RD: training options are well formed');
insert into rd_res select 'trp', public.svc_open_training_session(tests.id('rd_owner'), tests.id('rd_br_p'));
select is((select (r -> 'options' -> 'offers' -> 0 ->> 'title') || '|' || jsonb_array_length(r -> 'options' -> 'offers') from rd_res where k = 'trp'),
          'Practice offer: 10% off|1', 'RD: a pending branch with no offers trains on the practice offer');
select throws_ok(format('select public.svc_open_training_session(%L, %L)', tests.id('rd_dev_a_auth'), tests.id('rd_br_b')),
                 'P0001', 'device_not_linked', 'RD: a staff device cannot train at another branch');
select throws_ok(format('select public.svc_open_training_session(%L, %L)', tests.id('owner2'), tests.id('rd_br_a')),
                 'P0001', 'not_allowed', 'RD: a non-member cannot open a training session');
select throws_ok(format('select public.svc_open_training_session(%L, %L)', tests.id('rd_owner'), tests.id('rd_br_del')),
                 'P0001', 'not_allowed', 'RD: a deleted branch is no longer a managed branch (not_allowed)');
update public.branches set status = 'deactivated' where id = tests.id('rd_br_b');
select throws_ok(format('select public.svc_open_training_session(%L, %L)', tests.id('rd_dev_b_auth'), tests.id('rd_br_b')),
                 'P0001', 'not_at_branch', 'RD: a deactivated branch is not_at_branch (training allows pending and active only)');
update public.branches set status = 'active' where id = tests.id('rd_br_b');
select is(public.svc_training_action(tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
            jsonb_build_object('type', 'redeem', 'offer_id', tests.id('rd_scan'))) ->> 'training', 'true', 'RD: training redeem');
select is(public.svc_training_action(tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
            jsonb_build_object('type', 'stamp', 'template_id', tests.id('rd_tpl'), 'count', 3)) ->> 'reward_ready', 'false', 'RD: training +3 stamps');
insert into rd_res select 'trs', public.svc_training_action(tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
  jsonb_build_object('type', 'stamp', 'template_id', tests.id('rd_tpl'), 'count', 3));
select is((select r ->> 'reward_ready' || '|' || (r -> 'undo_until')::text from rd_res where k = 'trs'), 'true|null',
          'RD: the practice card fills (no undo in training)');
select is(public.svc_training_action(tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
            jsonb_build_object('type', 'redeem_reward', 'card_id',
              (select c ->> 'card_id' from rd_res, jsonb_array_elements(r -> 'cards') c where k = 'trs' and c ->> 'status' = 'reward_ready'))) ->> 'type',
          'redeem_reward', 'RD: training reward redeemed');
select ok((select (select count(*) from public.redemptions) = r and (select count(*) from public.stamps) = s
                  and (select count(*) from public.punch_cards) = c and (select sum(redeemed_count) from public.offers) = o
                  and (select count(*) from public.offer_daily_counters) = d and (select count(*) from public.partner_earnings) = e
                  and (select count(*) from public.audit_log) = a and (select count(*) from realtime.messages) = m
           from rd_counts),
          'RD: training never counts (redemptions, stamps, cards, counters, earnings, audit, realtime unchanged)');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
                        jsonb_build_object('type', 'redeem_reward', 'card_id', gen_random_uuid())),
                 'P0001', 'no_reward', 'RD: a training reward needs a full practice card');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
                        jsonb_build_object('type', 'redeem', 'offer_id', tests.id('rd_till'))),
                 'P0001', 'not_found', 'RD: training cannot redeem a code offer');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
                        jsonb_build_object('type', 'stamp', 'template_id', tests.id('rd_tpl'), 'count', 9)),
                 'P0001', 'too_many_stamps', 'RD: training keeps the stamps-per-scan maximum');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'), '{"type":"dance"}'),
                 'P0001', 'validation_failed', 'RD: a malformed training action is validation_failed');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_owner'), '{"type":"redeem"}'),
                 'P0001', 'not_allowed', 'RD: another scanner cannot use the training session');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', (select r ->> 'session_id' from rd_res where k = 'dsess'),
                        tests.id('rd_dev_a_auth'), jsonb_build_object('type', 'redeem', 'offer_id', tests.id('rd_scan'))),
                 'P0001', 'session_expired', 'RD: a real scan session id is not a training session');
select is(public.svc_training_session_replay(tests.id('rd_tsess'), tests.id('rd_dev_a_auth')) ->> 'replayed', 'true',
          'RD: scan replays a training session without opening a new one');
select throws_ok(format('select public.svc_training_session_replay(%L, %L)', tests.id('rd_tsess'), tests.id('rd_owner')),
                 'P0001', 'not_allowed', 'RD: another scanner cannot replay the training session');
update private.training_sessions set actions_used = 10 where id = tests.id('rd_tsess');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
                        jsonb_build_object('type', 'redeem', 'offer_id', tests.id('rd_scan'))),
                 'P0001', 'session_exhausted', 'RD: the 11th training action is session_exhausted');
update private.training_sessions set actions_used = 0, expires_at = now() - interval '1 second' where id = tests.id('rd_tsess');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
                        jsonb_build_object('type', 'redeem', 'offer_id', tests.id('rd_scan'))),
                 'P0001', 'session_expired', 'RD: an expired training session is session_expired');
update private.training_sessions set expires_at = now() + interval '2 minutes' where id = tests.id('rd_tsess');
update public.businesses set loyalty_enabled = false where id = tests.id('rd_biz');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
                        jsonb_build_object('type', 'stamp', 'template_id', tests.id('rd_tpl'), 'count', 1)),
                 'P0001', 'loyalty_off', 'RD: training stamps need Loyalty on');
update public.businesses set loyalty_enabled = true where id = tests.id('rd_biz');
update public.staff_devices set revoked_at = now() where id = tests.id('rd_dev_a');
select throws_ok(format('select public.svc_training_action(%L, %L, %L)', tests.id('rd_tsess'), tests.id('rd_dev_a_auth'),
                        jsonb_build_object('type', 'redeem', 'offer_id', tests.id('rd_scan'))),
                 'P0001', 'device_not_linked', 'RD: a device revoked mid-session is device_not_linked');
update public.staff_devices set revoked_at = null where id = tests.id('rd_dev_a');
select tests.as_user(tests.id('rd_dev_a_auth'));
insert into rd_res select 'td4', public.get_device_today();
select tests.as_owner();
select is((select jsonb_array_length(r -> 'items') from rd_res where k = 'td4'),
          (select jsonb_array_length(r -> 'items') from rd_res where k = 'td2'),
          'RD: get_device_today never lists training actions');
select is(has_table_privilege('authenticated', 'private.training_sessions', 'select')
          or has_table_privilege('anon', 'private.training_sessions', 'select'), false,
          'RD: clients cannot read private.training_sessions');
select is((select count(*)::int from pg_constraint where conrelid = 'private.training_sessions'::regclass
             and contype = 'f' and confdeltype = 'c'), 4,
          'RD: every training_sessions foreign key cascades (incl. auth.users, R25)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('svc_open_training_session', 'svc_training_session_replay', 'svc_training_action')
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and not has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('anon', p.oid, 'execute')
             and has_function_privilege('service_role', p.oid, 'execute')), 3,
          'RD: the training RPCs are definer, search_path pinned and service-only');

-- ============================================================
-- J. Quick Create with redemption_mode (BP-27)
-- ============================================================
select tests.as_user(tests.id('rd_owner'));
insert into rd_res select 'qc1', public.quick_create_offer(tests.id('rd_biz'), 'percent_off', '{"amount":15,"item":"cakes"}', 'everyone',
  'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000001","redemption_mode":"staff_scan"}', false);
select tests.as_owner();
select is((select o.redemption_mode::text || '/' || o.check_method::text || '/' || (r -> 'preview_card' ->> 'redemption_mode')
           from rd_res join public.offers o on o.id = (r ->> 'offer_id')::uuid where k = 'qc1'),
          'staff_scan/offer_scan/staff_scan', 'RD: Quick Create with redemption_mode staff_scan (preview_card carries it)');
select tests.as_user(tests.id('rd_owner'));
insert into rd_res select 'qc2', public.quick_create_offer(tests.id('rd_biz'), 'percent_off', '{"amount":15,"item":"buns"}', 'everyone',
  'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000002","check_method":"offer_scan"}', false);
select tests.as_owner();
select is((select o.redemption_mode::text from rd_res join public.offers o on o.id = (r ->> 'offer_id')::uuid where k = 'qc2'),
          'staff_scan', 'RD: Quick Create with the legacy check_method option derives the mode');
update public.businesses set default_redemption_mode = 'swipe' where id = tests.id('rd_biz');
select tests.as_user(tests.id('rd_owner'));
insert into rd_res select 'qc3', public.quick_create_offer(tests.id('rd_biz'), 'percent_off', '{"amount":15,"item":"teas"}', 'everyone',
  'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000003"}', false);
select tests.as_owner();
update public.businesses set default_redemption_mode = 'both' where id = tests.id('rd_biz');
select is((select o.redemption_mode::text from rd_res join public.offers o on o.id = (r ->> 'offer_id')::uuid where k = 'qc3'),
          'swipe', 'RD: Quick Create with no option uses the business default');
select tests.as_user(tests.id('rd_owner'));
select throws_ok(format($q$select public.quick_create_offer(%L, 'percent_off', '{"amount":15,"item":"pies"}', 'everyone',
                         'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000004","redemption_mode":"nfc"}', false)$q$, tests.id('rd_biz')),
                 'P0001', 'validation_failed', 'RD: an unknown redemption_mode is validation_failed');
select throws_ok(format($q$select public.quick_create_offer(%L, 'percent_off', '{"amount":15,"item":"pies"}', 'everyone',
                         'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000005","redemption_mode":"code"}', false)$q$, tests.id('rd_biz')),
                 'P0001', 'validation_failed', 'RD: code without a till code is validation_failed');
select throws_ok(format($q$select public.quick_create_offer(%L, 'percent_off', '{"amount":15,"item":"pies"}', 'everyone',
                         'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000006","redemption_mode":"code","check_method":"online_link"}', false)$q$,
                        tests.id('rd_biz')),
                 'P0001', 'validation_failed', 'RD: code with an online method stays refused in Quick Create');
insert into rd_res select 'qc7', public.quick_create_offer(tests.id('rd_biz'), 'percent_off', '{"amount":15,"item":"pies"}', 'everyone',
  'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000007","redemption_mode":"code","till_code":"RDPIES"}', false);
select tests.as_user(tests.id('rd_dev_a_auth'));
select throws_ok(format($q$select public.quick_create_offer(%L, 'percent_off', '{"amount":15,"item":"pies"}', 'everyone',
                         'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000008"}', false)$q$, tests.id('rd_biz')),
                 'P0001', 'not_allowed', 'RD: a staff device cannot create offers (scan only)');
select tests.as_owner();
select is((select o.redemption_mode::text || '/' || o.check_method::text from rd_res join public.offers o on o.id = (r ->> 'offer_id')::uuid where k = 'qc7'),
          'code/till_code', 'RD: Quick Create with redemption_mode code and a till code');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('quick_create_offer', 'get_device_today')
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('anon', p.oid, 'execute')), 2,
          'RD: quick_create_offer and get_device_today are definer client RPCs for authenticated, not anon');

-- ============================================================
-- K. Realtime Authorization: every realtime.messages policy (RD-C4, §9.2)
-- ============================================================
select is((select string_agg(polname || ':' || polcmd::text || ':' || array_to_string(array(select rolname from pg_roles where oid = any (polroles) order by rolname), ','), ' '
                             order by polname)
           from pg_policy where polrelid = 'realtime.messages'::regclass),
          'realtime_admin_queue_read:r:authenticated realtime_biz_member_read:r:authenticated '
          || 'realtime_device_own_read:r:authenticated realtime_stock_read:r:anon,authenticated '
          || 'realtime_wallet_own_read:r:authenticated',
          'RD: exactly five SELECT-only policies on realtime.messages (stock also for anon; no INSERT/UPDATE/DELETE/ALL)');
insert into realtime.messages (topic, extension, payload, event, private) values
  ('biz:' || tests.id('biz'), 'broadcast', '{}', 'rd_test', true),
  ('admin:queue', 'broadcast', '{}', 'rd_test', true),
  ('wallet:user:' || tests.id('rd_s2'), 'broadcast', '{}', 'rd_test', true),
  ('device:' || tests.id('rd_sdev'), 'broadcast', '{}', 'rd_test', true),
  ('device:' || tests.id('rd_dev_a'), 'broadcast', '{}', 'rd_test', true);
select set_config('realtime.topic', 'biz:' || tests.id('biz'), true);
select tests.as_user(tests.id('owner'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 1, 'RD: biz:{id} is visible to the owner of that business');
select tests.as_user(tests.id('manager'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 1, 'RD: biz:{id} is visible to a manager of that business');
select tests.as_user(tests.id('owner2'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 0, 'RD: biz:{id} is hidden from another business''s owner');
select tests.as_user(tests.id('staff_auth'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 0, 'RD: biz:{id} is hidden from staff devices');
select tests.as_owner();
select set_config('realtime.topic', 'admin:queue', true);
select tests.as_user(tests.id('admin'), 'aal2');
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 1, 'RD: admin:queue is visible to an admin at aal2');
select tests.as_user(tests.id('admin'), 'aal1');
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 0, 'RD: admin:queue is hidden at aal1');
select tests.as_user(tests.id('owner'), 'aal2');
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 0, 'RD: admin:queue is hidden from a business owner');
select tests.as_owner();
select set_config('realtime.topic', 'wallet:user:' || tests.id('rd_s2'), true);
select tests.as_user(tests.id('rd_s2'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 1, 'RD: a student hears their own wallet channel');
select tests.as_user(tests.id('rd_s3'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 0, 'RD: another student''s wallet channel is hidden');
select tests.as_owner();
select set_config('realtime.topic', 'device:' || tests.id('rd_sdev'), true);
select tests.as_user(tests.id('rd_s1'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 1, 'RD: a student hears their own device channel');
select tests.as_user(tests.id('rd_s2'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 0, 'RD: another student''s device channel is hidden');
select tests.as_owner();
select set_config('realtime.topic', 'device:' || tests.id('rd_dev_a'), true);
select tests.as_user(tests.id('rd_dev_a_auth'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 1, 'RD: a staff device hears its own device channel');
select tests.as_user(tests.id('rd_dev_b_auth'));
select is((select count(*)::int from realtime.messages where event = 'rd_test' and topic = (select realtime.topic())), 0, 'RD: another staff device''s channel is hidden');
select tests.as_user(tests.id('rd_s2'));
select throws_ok($q$insert into realtime.messages (topic, extension, payload, event, private)
                    values ('wallet:user:' || tests.id('rd_s2'), 'broadcast', '{}', 'rd_forged', true)$q$,
                 '42501', null, 'RD: clients cannot send on realtime.messages (no INSERT policy)');
select tests.as_owner();
select set_config('realtime.topic', '', true);

-- ============================================================
-- L. Invariants for every function this section (re)creates
-- ============================================================
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname, p.proname) in (('public', 'redeem_offer'), ('public', 'add_stamps'), ('public', 'redeem_reward'),
                 ('public', 'undo_action'), ('public', 'correct_stamps'), ('public', 'svc_undo'), ('public', 'svc_correct_stamps'),
                 ('public', 'svc_revoke_student_device'), ('public', 'get_device_today'), ('public', 'svc_open_training_session'),
                 ('public', 'svc_training_session_replay'), ('public', 'svc_training_action'), ('public', 'quick_create_offer'),
                 ('private', 'quick_create_payload'), ('private', 'offer_block_reason'), ('private', 'reverse_redemption'),
                 ('private', 'editable_columns'), ('private', 'default_redemption_mode'), ('private', 'tg_sync_redemption_mode'),
                 ('private', 'tg_sync_default_redemption_mode'), ('private', 'training_badge'), ('private', 'training_scanner'),
                 ('private', 'training_cards'), ('private', 'training_options'))
             and p.proconfig @> array['search_path=""']
             and p.prosrc !~ 'private\.broadcast|realtime\.send'), 24,
          'RD: all 24 (re)created functions pin search_path and never broadcast from SQL');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in ('quick_create_payload', 'offer_block_reason', 'reverse_redemption',
                 'editable_columns', 'default_redemption_mode', 'tg_sync_redemption_mode', 'tg_sync_default_redemption_mode',
                 'training_badge', 'training_scanner', 'training_cards', 'training_options')
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 0,
          'RD: no private function of this section is executable by clients');
select is((select count(*)::int from pg_proc p where p.prosrc ~ '''swipe_disabled'''
             and p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)), 0,
          'RD: no live function raises the retired swipe_disabled');
select is((select count(*) filter (where event is distinct from 'rd_test') from realtime.messages) - (select n from rd_rt), 0::bigint,
          'RD: nothing in this section wrote to realtime.messages from SQL');

select tests.as_owner();

-- ==== 11_shared_packages ====
-- section: 11_shared_packages tests: 33
-- ============================================================
-- shared-packages (cluster 1): QR setting locks (R7, OQ-GAP-23) and the error code renames
-- university_email_in_use / branch_location_required (D74, OQ-GAP-28, OQ-GAP-33; INF-49).
-- Fixtures are prefixed sp_. Settings touched here are restored before the last assertion.
-- ============================================================

-- ------------------------------------------------------------
-- A. QR format constants are locked (settings_qr_*_locked)
-- ------------------------------------------------------------
select results_eq(
  $$select conname::text collate "default", pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.settings'::regclass and conname::text like 'settings\_qr\_%\_locked' order by 1$$,
  $$values ('settings_qr_backup_window_seconds_locked', 'CHECK (((key <> ''qr.backup_window_seconds''::text) OR (value = ''60''::jsonb)))'),
           ('settings_qr_window_seconds_locked', 'CHECK (((key <> ''qr.window_seconds''::text) OR (value = ''30''::jsonb)))'),
           ('settings_qr_window_tolerance_locked', 'CHECK (((key <> ''qr.window_tolerance''::text) OR (value = ''1''::jsonb)))')$$,
  'The three QR setting locks exist on public.settings with the values of QR_LOCKED_SETTINGS (30, 1, 60)');

select is((select count(*)::int from pg_constraint c
           where c.conrelid = 'public.settings'::regclass and c.conname::text like 'settings\_qr\_%\_locked'
             and obj_description(c.oid, 'pg_constraint') like 'Token format constant (ADR-016)%OQ-GAP-23).'),
          3, 'Each QR setting lock carries its ADR-016 / OQ-GAP-23 comment');

select throws_ok($$update public.settings set value = '45' where key = 'qr.window_seconds'$$,
                 '23514', null, 'qr.window_seconds cannot be changed to another number');
select throws_ok($$update public.settings set value = '"30"' where key = 'qr.window_seconds'$$,
                 '23514', null, 'qr.window_seconds cannot be stored as a string');
select throws_ok($$update public.settings set value = '2' where key = 'qr.window_tolerance'$$,
                 '23514', null, 'qr.window_tolerance cannot be widened');
select throws_ok($$update public.settings set value = '90' where key = 'qr.backup_window_seconds'$$,
                 '23514', null, 'qr.backup_window_seconds cannot be changed');
select throws_ok($$insert into public.settings (key, value, description)
                   values ('qr.window_seconds', '45', 'sp lock test')
                   on conflict (key) do update set value = excluded.value$$,
                 '23514', null, 'A later seed upsert cannot change a locked QR setting either');

select lives_ok($$update public.settings set value = '30' where key = 'qr.window_seconds'$$,
                'Writing the locked value itself still works');
select lives_ok($$update public.settings set value = '30.0' where key = 'qr.window_seconds'$$,
                'jsonb numeric equality: 30.0 is the same value as 30');
update public.settings set value = '30' where key = 'qr.window_seconds';

-- The super_admin edit path (RLS update policy) is refused by the CHECK, which the API maps to 422.
select tests.as_user(tests.id('admin'), 'aal2');
select throws_ok($$update public.settings set value = '2' where key = 'qr.window_tolerance'$$,
                 '23514', null, 'A super_admin with MFA cannot change a locked QR setting');
select tests.as_owner();

-- The locks bind only their own key: another qr.* setting stays editable.
select lives_ok($$update public.settings set value = '90' where key = 'qr.device_link_seconds'$$,
                'qr.device_link_seconds is not locked');
update public.settings set value = '60' where key = 'qr.device_link_seconds';

select results_eq(
  $$select key, value from public.settings
    where key in ('qr.window_seconds', 'qr.window_tolerance', 'qr.backup_window_seconds', 'qr.device_link_seconds') order by key$$,
  $$values ('qr.backup_window_seconds', '60'::jsonb), ('qr.device_link_seconds', '60'::jsonb),
           ('qr.window_seconds', '30'::jsonb), ('qr.window_tolerance', '1'::jsonb)$$,
  'QR settings hold their seeded values after the lock tests');

-- ------------------------------------------------------------
-- B. university_email_in_use (svc_start_uni_verification, svc_confirm_uni_code)
-- ------------------------------------------------------------
select tests.make_student('sp_uni_own', true);    -- verified with sp_uni_own@test.ac.uk
select tests.make_student('sp_uni_a', false);
select tests.make_student('sp_uni_b', false);

select throws_ok(format('select public.svc_start_uni_verification(%L, %L)', tests.id('sp_uni_b'), 'sp_uni_own@test.ac.uk'),
                 'P0001', 'university_email_in_use',
                 'Starting with a university email verified on another account is university_email_in_use');
select throws_ok(format('select public.svc_start_uni_verification(%L, %L)', tests.id('sp_uni_b'), '  SP_UNI_OWN@Test.AC.uk '),
                 'P0001', 'university_email_in_use',
                 'The in-use check still lower-cases and trims the address');
select is(public.svc_start_uni_verification(tests.id('sp_uni_own'), 'sp_uni_own@test.ac.uk') ->> 'result', 'code_sent',
          'Re-verifying your own university email is not in use');

create temp table sp_uni (k text primary key, v jsonb);
insert into sp_uni values ('b', public.svc_start_uni_verification(tests.id('sp_uni_b'), 'sp_shared@test.ac.uk'));
select is((select v ->> 'result' from sp_uni where k = 'b'), 'code_sent', 'A free university email still gets a code');

-- Another account verifies the same address while B's code is pending.
insert into public.verifications (user_id, method, uni_email, university_id, status, verified_at, expires_at)
values (tests.id('sp_uni_a'), 'uni_email', 'sp_shared@test.ac.uk', tests.id('uni'), 'verified', now(), now() + interval '1 year');

select throws_ok(format('select public.svc_confirm_uni_code(%L, %L, %L)', tests.id('sp_uni_b'),
                        (select v ->> 'verification_id' from sp_uni where k = 'b'),
                        (select q.payload ->> 'code' from private.message_queue q
                          where q.dedupe_key = 'verify.code:' || (select v ->> 'verification_id' from sp_uni where k = 'b'))),
                 'P0001', 'university_email_in_use',
                 'Confirming the right code for an email verified meanwhile elsewhere is university_email_in_use');
select is((select x.status::text || ':' || p.tier::text from public.verifications x join public.profiles p on p.id = x.user_id
           where x.id = (select (v ->> 'verification_id')::uuid from sp_uni where k = 'b')),
          'pending:member', 'The refused confirmation changes neither the verification nor the tier');
select is(public.svc_confirm_uni_code(tests.id('sp_uni_b'), (select (v ->> 'verification_id')::uuid from sp_uni where k = 'b'), '000000x'),
          '{"ok": false, "attempts_left": 4}'::jsonb, 'A wrong code still returns ok false with attempts_left');

delete from public.verifications where user_id = tests.id('sp_uni_a');
select is(public.svc_confirm_uni_code(tests.id('sp_uni_b'), (select (v ->> 'verification_id')::uuid from sp_uni where k = 'b'),
                                      (select q.payload ->> 'code' from private.message_queue q
                                        where q.dedupe_key = 'verify.code:' || (select v ->> 'verification_id' from sp_uni where k = 'b')))
          ->> 'tier', 'verified_student', 'Once the address is free the right code verifies the student');
select is((select x.status::text || ':' || p.tier::text from public.verifications x join public.profiles p on p.id = x.user_id
           where x.id = (select (v ->> 'verification_id')::uuid from sp_uni where k = 'b')),
          'verified:verified_student', 'The verification and the profile tier are updated');

-- ------------------------------------------------------------
-- C. branch_location_required (private.insert_branch and its callers)
-- ------------------------------------------------------------
select tests.put('sp_owner', tests.new_user('sp_owner@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('sp_owner'), 'Sp Owner', 'sp_owner@example.test');
with i as (insert into public.businesses (display_name, slug, status, plan, plan_exception, home_city_id)
           values ('SP Shop', 'sp-shop', 'approved', 'free', true, tests.id('city')) returning id)
select tests.put('sp_biz', i.id) from i;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('sp_biz'), tests.id('sp_owner'), 'owner', true, now());

select throws_ok(format($$select private.insert_branch(%L, '{"name":"SP","slug":"sp-1","address_line1":"1 Sp St","town":"Bath","postcode":"BA1 1SP","lng":-2.36}')$$,
                        tests.id('sp_biz')),
                 'P0001', 'branch_location_required', 'insert_branch without lat is branch_location_required');
select throws_ok(format($$select private.insert_branch(%L, '{"name":"SP","slug":"sp-1","address_line1":"1 Sp St","town":"Bath","postcode":"BA1 1SP","lat":51.38}')$$,
                        tests.id('sp_biz')),
                 'P0001', 'branch_location_required', 'insert_branch without lng is branch_location_required');
select throws_ok(format($$select private.insert_branch(%L, '{"name":"SP","slug":"sp-1","address_line1":"1 Sp St","town":"Bath","postcode":"BA1 1SP","lat":null,"lng":null}')$$,
                        tests.id('sp_biz')),
                 'P0001', 'branch_location_required', 'JSON null coordinates are branch_location_required');

select tests.put('sp_branch', private.insert_branch(tests.id('sp_biz'),
  '{"name":"SP One","slug":"SP-One","address_line1":"1 Sp St","town":"Bath","postcode":"BA1 1SP","lat":51.3811,"lng":-2.3590,"google_place_id":"sp-place-1"}'));
select is((select b.status::text || ':' || b.slug || ':' || b.address_verified::text || ':' || b.timezone || ':'
                  || round(extensions.st_y(b.location::extensions.geometry)::numeric, 4)::text
           from public.branches b where b.id = tests.id('sp_branch')),
          'pending:sp-one:true:Europe/London:51.3811', 'A branch with a location is still inserted as before');
select throws_ok(format($$select private.insert_branch(%L, '{"name":"SP","slug":"sp-2","address_line1":"1 Sp St","town":"Bath","postcode":"BA1 1SP","google_place_id":"sp-place-1"}')$$,
                        tests.id('sp_biz')),
                 'P0001', 'duplicate_place', 'A duplicate Google place is still refused before the location check');
select throws_ok(format($$select private.insert_branch(%L, '{"name":"SP","slug":"sp-one","address_line1":"1 Sp St","town":"Bath","postcode":"BA1 1SP","lat":51.38,"lng":-2.36}')$$,
                        tests.id('sp_biz')),
                 'P0001', 'slug_taken', 'A taken branch slug is still slug_taken');

select tests.put('sp_signer', tests.new_user('sp_signer@example.test'));
select throws_ok(format($$select public.svc_business_signup(%L, 'Sp Signer', 'sp_signer@example.test', null, 'SP Signup', 'sp-signup',
                   'independent', null, true, '{"name":"B","slug":"b","address_line1":"1","town":"T","postcode":"P"}')$$,
                        tests.id('sp_signer')),
                 'P0001', 'branch_location_required', 'business-signup without a map location is branch_location_required');
select throws_ok(format($$select public.svc_add_branch(%L, %L, '{"name":"B2","slug":"sp-b2","address_line1":"2 Sp St","town":"Bath","postcode":"BA1 2SP"}')$$,
                        tests.id('sp_owner'), tests.id('sp_biz')),
                 'P0001', 'branch_location_required', 'branch-create without a map location is branch_location_required');

-- ------------------------------------------------------------
-- D. Replaced functions keep their security shape
-- ------------------------------------------------------------
create temp table sp_fns (f regprocedure primary key);
insert into sp_fns values ('public.svc_confirm_uni_code(uuid, uuid, text)'::regprocedure),
                          ('public.svc_start_uni_verification(uuid, text)'::regprocedure),
                          ('private.insert_branch(uuid, jsonb, public.branch_status)'::regprocedure);

select is((select count(*)::int from sp_fns s join pg_proc p on p.oid = s.f
           where p.prosecdef and p.proconfig @> array['search_path=""']), 3,
          'The three replaced functions stay SECURITY DEFINER with search_path = ''''');
select is((select count(*)::int from sp_fns s
           where has_function_privilege('anon', s.f, 'execute') or has_function_privilege('authenticated', s.f, 'execute')
              or exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = s.f and a.grantee = 0)),
          0, 'No replaced function is executable by public, anon or authenticated');
select ok((select bool_and(has_function_privilege('service_role', s.f, 'execute')) from sp_fns s),
          'service_role keeps execute on the three replaced functions');
select is((select count(*)::int from sp_fns s join pg_proc p on p.oid = s.f
           where p.prosrc ~ '''(email_in_use|location_required)'''
              or p.prosrc !~ '''(university_email_in_use|branch_location_required)'''), 0,
          'The replaced bodies raise only the new codes (no email_in_use or location_required literal)');

select tests.as_owner();

-- ==== 12_business_team ====
-- section: 12_business_team tests: 232
-- ============================================================
-- business-team (cluster 2): manager invites and team removal, invite channel and the WhatsApp
-- claim ownership check (+ admin_mark_owner_verified, G4), admin svc_add_branch, manual location
-- billing behind location_billing_auto (P1b, off), branch status, admin business create/import,
-- offer and template pause, duplicate_offer, submit_live_edit, page loaders.
-- Fixtures are prefixed bt_. No world row, flag or setting is changed.
-- ============================================================

-- Error text helper for detail checks: "<code> <detail json>" (or 'no error').
-- (A PL/pgSQL block, not a transaction statement; rolled back with the test transaction.)
create or replace function tests.bt_err(p_sql text) returns text language plpgsql as $f$
  declare v_det text; begin execute p_sql; return 'no error';
  exception when others then
    get stacked diagnostics v_det = pg_exception_detail;
    return sqlerrm || coalesce(' ' || nullif(v_det, ''), '');
  end $f$;
-- Every key at any depth of a JSON document (forbidden-key checks on page loaders).
create or replace function tests.bt_keys(p jsonb) returns setof text language sql immutable as $f$
  with recursive t(v) as (
    select p
    union all
    select c.value from t, lateral (
      select e.value from jsonb_each(case when jsonb_typeof(t.v) = 'object' then t.v else '{}'::jsonb end) e
      union all
      select a.value from jsonb_array_elements(case when jsonb_typeof(t.v) = 'array' then t.v else '[]'::jsonb end) a
    ) c)
  select e.key from t, lateral jsonb_each(case when jsonb_typeof(t.v) = 'object' then t.v else '{}'::jsonb end) e
$f$;
grant execute on function tests.bt_err(text), tests.bt_keys(jsonb) to anon, authenticated, service_role;

create temp table bt_r (k text primary key, v jsonb) on commit drop;
grant all on bt_r to public;

-- ------------------------------------------------------------
-- Fixtures
-- ------------------------------------------------------------
-- People.
select tests.put('bt_owner',  tests.new_user('bt-owner@example.test'));
select tests.put('bt_owner2', tests.new_user('bt-owner2@example.test'));
select tests.put('bt_mgr',    tests.new_user('bt-mgr@example.test'));
select tests.put('bt_new',    tests.new_user('bt-new@example.test'));
select tests.put('bt_fowner', tests.new_user('bt-fowner@example.test'));
select tests.put('bt_cowner', tests.new_user('bt-cowner@example.test'));
select tests.put('bt_cmgr',   tests.new_user('bt-cmgr@example.test'));
select tests.put('bt_powner', tests.new_user('bt-powner@example.test'));
select tests.put('bt_claim1', tests.new_user('bt-claim1@example.test'));
select tests.put('bt_claim2', tests.new_user('bt-claim2@example.test'));
select tests.put('bt_claim3', tests.new_user('bt-claim3@example.test'));
select tests.put('bt_claim4', tests.new_user('bt-claim4@example.test'));
select tests.put('bt_claim5', tests.new_user('bt-claim5@example.test'));
select tests.put('bt_sales',  tests.new_user('bt-sales@example.test'));
select tests.put('bt_finance', tests.new_user('bt-finance@example.test'));
insert into public.admin_users (user_id, role) values (tests.id('bt_sales'), 'sales'), (tests.id('bt_finance'), 'finance');
insert into public.business_users (user_id, full_name, email) values
  (tests.id('bt_owner'), 'Bea Owner', 'bt-owner@example.test'),
  (tests.id('bt_owner2'), 'Bo Owner', 'bt-owner2@example.test'),
  (tests.id('bt_mgr'), 'Bram Manager', 'bt-mgr@example.test'),
  (tests.id('bt_fowner'), 'Fay Owner', 'bt-fowner@example.test'),
  (tests.id('bt_cowner'), 'Cal Owner', 'bt-cowner@example.test'),
  (tests.id('bt_cmgr'), 'Cy Manager', 'bt-cmgr@example.test'),
  (tests.id('bt_powner'), 'Pat Owner', 'bt-powner@example.test');

-- bt_biz: Founding Partner, branches A and B (active, not address-verified), owner + manager (A),
-- a staff device on A and an open device-link token on A.
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, loyalty_enabled, home_city_id)
           values ('BT Bakery', 'bt-bakery', 'approved', 'founding_partner', true, true, tests.id('city')) returning id)
select tests.put('bt_biz', id) from b;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_biz'), 'BT A', 'bt-a', '1 Bake St', 'Bath', 'BA1 7AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3591 51.3812)', 'active') returning id)
select tests.put('bt_br_a', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_biz'), 'BT B', 'bt-b', '2 Bake St', 'Bath', 'BA1 7BB', tests.id('city'),
                   'SRID=4326;POINT(-2.3592 51.3813)', 'active') returning id)
select tests.put('bt_br_b', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status, deleted_at)
           values (tests.id('bt_biz'), 'BT Gone', 'bt-gone', '3 Bake St', 'Bath', 'BA1 7CC', tests.id('city'),
                   'SRID=4326;POINT(-2.3593 51.3814)', 'active', now()) returning id)
select tests.put('bt_br_del', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_biz'), 'BT Temp', 'bt-temp', '4 Bake St', 'Bath', 'BA1 7DD', tests.id('city'),
                   'SRID=4326;POINT(-2.3594 51.3815)', 'pending') returning id)
select tests.put('bt_br_tmp', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_biz'), 'BT Moved', 'bt-moved', '5 Bake St', 'Bath', 'BA1 7EE', tests.id('city'),
                   'SRID=4326;POINT(-2.3595 51.3816)', 'moved') returning id)
select tests.put('bt_br_moved', id) from x;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('bt_biz'), tests.id('bt_owner'), 'owner', true, now());
with x as (insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
           values (tests.id('bt_biz'), tests.id('bt_mgr'), 'manager', false, now()) returning id)
insert into public.team_member_branches (team_member_id, branch_id) select id, tests.id('bt_br_a') from x;
select tests.put('bt_staff_auth', tests.new_user(null));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('bt_staff_auth'), tests.id('bt_biz'), tests.id('bt_br_a'), 'BT Till') returning id)
select tests.put('bt_staff_device', id) from x;
insert into private.device_link_tokens (nonce, business_id, branch_id, device_name, created_by, expires_at)
values ('bt-nonce-0000000000000000000000000001', tests.id('bt_biz'), tests.id('bt_br_a'), 'BT Till 2',
        tests.id('bt_owner'), now() + interval '60 seconds');
insert into public.subscriptions (business_id, plan, loyalty, extra_locations, status, discount_pct, year1_start_at, year1_end_at)
values (tests.id('bt_biz'), 'founding_partner', true, 1, 'active', 30, now() - interval '30 days', now() + interval '335 days');
-- Offers on bt_biz: one only at A, one at A and B.
select tests.make_offer('bt_o_single', p_branches => array['bt_br_a'], p_business => 'bt_biz');
select tests.make_offer('bt_o_multi', p_branches => array['bt_br_a', 'bt_br_b'], p_business => 'bt_biz');

-- bt_closed: closed business (deleted).
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id, deleted_at)
           values ('BT Closed', 'bt-closed', 'approved', 'free', tests.id('city'), now()) returning id)
select tests.put('bt_closed', id) from b;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('bt_closed'), tests.id('bt_owner'), 'owner', true, now());

-- bt_fbiz: Free plan, one active branch, single owner.
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('BT Free', 'bt-free', 'approved', 'free', tests.id('city')) returning id)
select tests.put('bt_fbiz', id) from b;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_fbiz'), 'BT F', 'bt-f', '1 Free St', 'Bath', 'BA2 7AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3596 51.3817)', 'active') returning id)
select tests.put('bt_fbr', id) from x;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('bt_fbiz'), tests.id('bt_fowner'), 'owner', true, now());

-- bt_fp1: Founding Partner with a single branch (last_branch).
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, home_city_id)
           values ('BT Solo', 'bt-solo', 'approved', 'founding_partner', true, tests.id('city')) returning id)
select tests.put('bt_fp1', id) from b;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_fp1'), 'BT Solo', 'bt-solo', '1 Solo St', 'Bath', 'BA2 7BB', tests.id('city'),
                   'SRID=4326;POINT(-2.3597 51.3818)', 'active') returning id)
select tests.put('bt_fp1_br', id) from x;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('bt_fp1'), tests.id('bt_owner'), 'owner', true, now());

-- Unclaimed businesses for claim invites (no owner).
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id, owner_confirmed)
           values ('BT U1', 'bt-u1', 'pending', 'free', tests.id('city'), false),
                  ('BT U2', 'bt-u2', 'pending', 'free', tests.id('city'), false),
                  ('BT U3', 'bt-u3', 'pending', 'free', tests.id('city'), false),
                  ('BT U4', 'bt-u4', 'pending', 'free', tests.id('city'), false),
                  ('BT U5', 'bt-u5', 'pending', 'free', tests.id('city'), false) returning id, slug)
select tests.put(replace(slug::text, '-', '_'), id) from b;

-- bt_cbiz: content business (Founding Partner, Loyalty) for pause / copy / live edit / page loaders.
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, loyalty_enabled, home_city_id)
           values ('BT Coffee', 'bt-coffee', 'approved', 'founding_partner', true, true, tests.id('city')) returning id)
select tests.put('bt_cbiz', id) from b;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_cbiz'), 'BT Coffee North', 'north', '1 Bean St', 'Bath', 'BA1 8AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3598 51.3819)', 'active') returning id)
select tests.put('bt_c_a', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_cbiz'), 'BT Coffee South', 'south', '2 Bean St', 'Bath', 'BA1 8BB', tests.id('city'),
                   'SRID=4326;POINT(-2.3599 51.3820)', 'active') returning id)
select tests.put('bt_c_b', id) from x;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('bt_cbiz'), tests.id('bt_cowner'), 'owner', true, now());
with x as (insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
           values (tests.id('bt_cbiz'), tests.id('bt_cmgr'), 'manager', false, now()) returning id)
insert into public.team_member_branches (team_member_id, branch_id) select id, tests.id('bt_c_a') from x;
select tests.put('bt_c_staff_auth', tests.new_user(null));
insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
values (tests.id('bt_c_staff_auth'), tests.id('bt_cbiz'), tests.id('bt_c_a'), 'BT Coffee Till');

-- bt_pbiz: Free plan content business (plan_limit, loyalty_off, business_inactive).
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('BT Pie', 'bt-pie', 'approved', 'free', tests.id('city')) returning id)
select tests.put('bt_pbiz', id) from b;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_pbiz'), 'BT Pie', 'bt-pie', '1 Pie St', 'Bath', 'BA1 9AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3600 51.3821)', 'active') returning id)
select tests.put('bt_p_br', id) from x;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('bt_pbiz'), tests.id('bt_powner'), 'owner', true, now());

-- ============================================================
-- S. Structure, privileges, seeds
-- ============================================================
create temp table bt_svc (name text) on commit drop;
insert into bt_svc values ('svc_create_invite'), ('svc_accept_invite'), ('svc_remove_team_member'), ('svc_add_branch'),
  ('svc_queue_branch_billing_manual'), ('svc_set_branch_status'), ('svc_admin_create_business'), ('svc_admin_import_businesses');
create temp table bt_cli (name text) on commit drop;
insert into bt_cli values ('set_offer_paused'), ('set_template_paused'), ('duplicate_offer'), ('submit_live_edit'),
  ('admin_settle_branch_billing'), ('admin_mark_owner_verified');
create temp table bt_page (name text) on commit drop;
insert into bt_page values ('get_brand_page'), ('get_branch_page'), ('get_offer_detail');
create temp table bt_priv (name text) on commit drop;
insert into bt_priv values ('tg_template_paused_by'), ('slugify'), ('unique_business_slug'), ('unique_branch_slug'),
  ('valid_slots_ok'), ('offer_stock'), ('page_offer_cards'), ('page_punch_cards');
grant select on bt_svc, bt_cli, bt_page, bt_priv to public;

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from bt_svc)
             and p.prosecdef and p.proconfig @> array['search_path=""']), 8,
          'BT service functions exist exactly once (old svc_create_invite / svc_add_branch overloads dropped), definer, search_path empty');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from bt_svc)
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))), 0,
          'anon and authenticated cannot execute BT service functions');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from bt_svc)
             and has_function_privilege('service_role', p.oid, 'execute')), 8,
          'service_role can execute BT service functions');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from bt_cli)
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('anon', p.oid, 'execute')), 6,
          'BT client RPCs: definer, authenticated may execute, anon may not');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from bt_page)
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and has_function_privilege('authenticated', p.oid, 'execute')
             and has_function_privilege('anon', p.oid, 'execute')), 3,
          'Page loaders: definer, executable by anon and authenticated');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in (select name from bt_priv)
             and p.proconfig @> array['search_path=""']
             and not has_function_privilege('anon', p.oid, 'execute')
             and not has_function_privilege('authenticated', p.oid, 'execute')), 8,
          'BT private helpers set search_path and are not executable by clients');
select ok(not has_table_privilege('authenticated', 'private.business_import_jobs', 'select')
          and not has_table_privilege('anon', 'private.business_import_jobs', 'select'),
          'private.business_import_jobs is not readable by clients');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname in ('public', 'private')
             and p.proname in (select name from bt_svc union all select name from bt_cli union all select name from bt_page
                               union all select name from bt_priv)
             and p.prosrc ~ 'private\.broadcast|realtime\.send'), 0,
          'No BT function broadcasts from SQL (R5; submit_live_edit''s admin:queue broadcast moved to the Edge)');
select is((select enabled::text || ':' || (description like '%(P1b%')::text from public.feature_flags where key = 'location_billing_auto'),
          'false:true', 'Flag location_billing_auto is seeded off and marked P1b (BP-106, OQ-SCOPE-24)');
select is((select string_agg(key || '/' || category, ',' order by key) from public.notification_types
           where key in ('team.removed', 'team.member_removed', 'branch.added_by_stuco')),
          'branch.added_by_stuco/transactional,team.member_removed/transactional,team.removed/essential',
          'Notification types for team removal and admin-added branches are seeded');
select is((select pg_get_triggerdef(t.oid) like '%tg_audit(''invited_email'', ''role_title'')%'
           from pg_trigger t where t.tgrelid = 'public.team_members'::regclass and t.tgname = 'audit'), true,
          'team_members audit trigger redacts invited_email and role_title');
select throws_ok(format($$insert into private.invites (kind, token_hash, business_id, email, channel, expires_at)
                   values ('manager', 'bt-hash-1', %L, 'x@example.test', 'whatsapp_link', now())$$, tests.id('bt_u1')),
                 '23514', null, 'invites_channel_kind: only a claim invite may be a WhatsApp link');
select throws_ok(format($$insert into private.invites (kind, token_hash, business_id, email, channel, expires_at)
                   values ('claim_business', 'bt-hash-2', %L, null, 'email', now())$$, tests.id('bt_u1')),
                 '23514', null, 'invites_email_channel: an email invite needs an address');
select throws_ok(format($$insert into private.branch_billing_charges (branch_id, business_id, action, amount_minor)
                   values (%L, %L, 'other', 0)$$, tests.id('bt_br_b'), tests.id('bt_biz')),
                 '23514', null, 'branch_billing_charges.action accepts only the three known actions');
select throws_ok(format($$update public.businesses set ownership_check_required = true where id = %L$$, tests.id('bt_biz')),
                 '23514', null, 'businesses_ownership_check_shape: the flag needs a reason');

-- ============================================================
-- A. Manager invites (D63; BP-25)
-- ============================================================
insert into bt_r values ('inv_m1', public.svc_create_invite(tests.id('bt_owner'), 'manager', tests.id('bt_biz'),
                                                           ' BT-New@Example.test ', array[tests.id('bt_br_a')]));
select is((select i.kind || ':' || i.channel || ':' || i.email::text || ':' ||
                  (i.expires_at between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour')::text
           from private.invites i where i.id = (select (v ->> 'invite_id')::uuid from bt_r where k = 'inv_m1')),
          'manager:email:bt-new@example.test:true', 'Owner creates a manager invite: email channel, normalised email, 7 days');
select ok((select v ->> 'channel' = 'email' and length(v ->> 'token') > 20 and v ? 'expires_at' from bt_r where k = 'inv_m1'),
          'svc_create_invite returns invite_id, token, expires_at and channel');
select is((select count(*)::int from private.message_queue q
           where q.type_key = 'team.invite' and q.payload ->> 'invite_id' = (select v ->> 'invite_id' from bt_r where k = 'inv_m1')
             and q.payload ->> 'kind' = 'manager' and q.payload ->> 'business_name' = 'BT Bakery'), 1,
          'An email invite queues one team.invite message');
select ok((select not (a.after ? 'email') and a.after ->> 'kind' = 'manager' and a.after ->> 'channel' = 'email'
                  and (a.after ->> 'branch_count')::int = 1 and a.actor_type = 'business_user'
           from public.audit_log a where a.action = 'invite.create'
             and a.after ->> 'invite_id' = (select v ->> 'invite_id' from bt_r where k = 'inv_m1')),
          'Audit invite.create records kind, channel and branch count but no email');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('bt_mgr'), 'manager', tests.id('bt_biz'), 'x1@example.test'),
                 'P0001', 'not_allowed', 'A manager cannot invite managers');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('bt_owner'), 'manager', tests.id('bt_biz'), 'BT-MGR@example.test'),
                 'P0001', 'already_member', 'Inviting the login email of an active member is already_member');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L, %L)', tests.id('bt_owner'), 'manager', tests.id('bt_biz'),
                        'x2@example.test', array[tests.id('branch_other')]),
                 'P0001', 'mismatched_business', 'A branch of another business is mismatched_business');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L, %L)', tests.id('bt_owner'), 'manager', tests.id('bt_biz'),
                        'x3@example.test', array[tests.id('bt_br_del')]),
                 'P0001', 'mismatched_business', 'A deleted branch is mismatched_business');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('bt_owner'), 'manager', tests.id('bt_closed'), 'x4@example.test'),
                 'P0001', 'not_found', 'A closed business is not_found');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L, %L, null, %L)', tests.id('bt_owner'), 'manager', tests.id('bt_biz'),
                        'x5@example.test', '{}', 'whatsapp_link'),
                 'P0001', 'validation_failed', 'A manager invite cannot be a WhatsApp link');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, null)', tests.id('bt_owner'), 'manager', tests.id('bt_biz')),
                 'P0001', 'validation_failed', 'An email invite without an email is validation_failed');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('bt_owner'), 'manager', tests.id('bt_biz'), 'not-an-email'),
                 'P0001', 'validation_failed', 'A malformed email is validation_failed');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L, %L, 31)', tests.id('bt_owner'), 'manager', tests.id('bt_biz'),
                        'x6@example.test', '{}'),
                 'P0001', 'validation_failed', 'p_days above 30 is validation_failed');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('bt_owner'), 'join_brand', tests.id('bt_biz'), 'x7@example.test'),
                 'P0001', 'invalid_kind', 'join_brand is not created here (invalid_kind)');
-- Re-send to the same email revokes the open invite; another email keeps it.
insert into bt_r values ('inv_m2', public.svc_create_invite(tests.id('bt_owner'), 'manager', tests.id('bt_biz'), 'other-mgr@example.test'));
insert into bt_r values ('inv_m3', public.svc_create_invite(tests.id('bt_owner'), 'manager', tests.id('bt_biz'), 'bt-new@example.test',
                                                           array[tests.id('bt_br_a'), tests.id('bt_br_tmp')]));
select is((select string_agg(k || '=' || (i.revoked_at is not null)::text, ',' order by k)
           from bt_r r join private.invites i on i.id = (r.v ->> 'invite_id')::uuid where k in ('inv_m1', 'inv_m2', 'inv_m3')),
          'inv_m1=true,inv_m2=false,inv_m3=false', 'Re-sending to the same email revokes the open invite; other invites are kept');

-- ============================================================
-- B. Claim invites and the WhatsApp channel (D64, OQ-GAP-58)
-- ============================================================
insert into bt_r values ('inv_w1', public.svc_create_invite(tests.id('admin'), 'claim_business', tests.id('bt_u1'), null, '{}', null, 'whatsapp_link'));
select is((select i.channel || ':' || coalesce(i.email::text, 'null') || ':' ||
                  (i.expires_at between now() + interval '13 days 23 hours' and now() + interval '14 days 1 hour')::text
           from private.invites i where i.id = (select (v ->> 'invite_id')::uuid from bt_r where k = 'inv_w1')),
          'whatsapp_link:null:true', 'Admin creates a WhatsApp claim link with no email (14 days)');
select is((select count(*)::int from private.message_queue q
           where q.type_key = 'team.invite' and q.payload ->> 'invite_id' = (select v ->> 'invite_id' from bt_r where k = 'inv_w1')), 0,
          'No email is queued for a WhatsApp link');
select ok((select a.actor_type = 'admin' and a.after ->> 'channel' = 'whatsapp_link' from public.audit_log a
           where a.action = 'invite.create' and a.after ->> 'invite_id' = (select v ->> 'invite_id' from bt_r where k = 'inv_w1')),
          'Audit invite.create for a claim is an admin action with the channel');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('bt_owner'), 'claim_business', tests.id('bt_u1'), 'c@example.test'),
                 'P0001', 'not_allowed', 'Only super_admin / sales create claim invites');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('moderator'), 'claim_business', tests.id('bt_u1'), 'c@example.test'),
                 'P0001', 'not_allowed', 'A moderator cannot create claim invites');
select throws_ok(format('select public.svc_create_invite(%L, %L, %L, %L)', tests.id('admin'), 'claim_business', tests.id('bt_biz'), 'c@example.test'),
                 'P0001', 'already_claimed', 'A business with an accepted owner is already_claimed');
insert into bt_r values ('inv_e1', public.svc_create_invite(tests.id('bt_sales'), 'claim_business', tests.id('bt_u1'), 'bt-claim1@example.test'));
select is((select (i.revoked_at is not null)::text from private.invites i
           where i.id = (select (v ->> 'invite_id')::uuid from bt_r where k = 'inv_w1')), 'true',
          'A new claim invite revokes every open claim invite of the business (any channel)');
insert into bt_r values ('inv_w2', public.svc_create_invite(tests.id('admin'), 'claim_business', tests.id('bt_u2'), 'u2-listed@example.test', '{}', null, 'whatsapp_link'));
insert into bt_r values ('inv_w3', public.svc_create_invite(tests.id('admin'), 'claim_business', tests.id('bt_u3'), null, '{}', null, 'whatsapp_link'));
insert into bt_r values ('inv_w4', public.svc_create_invite(tests.id('admin'), 'claim_business', tests.id('bt_u4'), 'bt-claim4@example.test', '{}', null, 'whatsapp_link'));
insert into bt_r values ('inv_e5', public.svc_create_invite(tests.id('admin'), 'claim_business', tests.id('bt_u5'), 'bt-claim5@example.test'));

-- Accepting.
select throws_ok(format('select public.svc_accept_invite(%L, %L, %L, %L)', tests.id('bt_claim1'),
                        (select v ->> 'token' from bt_r where k = 'inv_w1'), 'Cleo Claim', 'bt-claim1@example.test'),
                 'P0001', 'invite_invalid', 'A revoked claim link is invite_invalid');
select throws_ok(format('select public.svc_accept_invite(%L, %L, %L, %L)', tests.id('bt_claim2'),
                        (select v ->> 'token' from bt_r where k = 'inv_e1'), 'Cleo Claim', 'someone-else@example.test'),
                 'P0001', 'invite_email_mismatch', 'An email claim accepted with another email is invite_email_mismatch');
insert into bt_r values ('acc_e1', public.svc_accept_invite(tests.id('bt_claim1'), (select v ->> 'token' from bt_r where k = 'inv_e1'),
                                                            'Cleo Claim', 'BT-Claim1@example.test'));
select is((select (v ->> 'kind') || ':' || (v ->> 'channel') || ':' || (v ->> 'ownership_check') || ':' || (v ->> 'replayed') from bt_r where k = 'acc_e1'),
          'claim_business:email:false:false', 'An email claim with the matching email is accepted with no ownership check');
select is((select b.owner_confirmed::text || ':' || b.ownership_check_required::text from public.businesses b where b.id = tests.id('bt_u1')),
          'true:false', 'The claimed business is owner-confirmed and not flagged');
select is((select (x ->> 'replayed') || ':' || (x ->> 'kind') || ':' || (x ->> 'channel')
           from (select public.svc_accept_invite(tests.id('bt_claim1'), (select v ->> 'token' from bt_r where k = 'inv_e1'),
                                                 'Cleo Claim', 'bt-claim1@example.test') x) y),
          'true:claim_business:email', 'Accepting again as the same user is a replay with kind and channel');
select throws_ok(format('select public.svc_accept_invite(%L, %L, %L, %L)', tests.id('bt_claim2'),
                        (select v ->> 'token' from bt_r where k = 'inv_e1'), 'Cleo Claim', 'bt-claim1@example.test'),
                 'P0001', 'invite_used', 'Another user cannot use an accepted invite');
insert into bt_r values ('acc_w2', public.svc_accept_invite(tests.id('bt_claim2'), (select v ->> 'token' from bt_r where k = 'inv_w2'),
                                                            'Cass Claim', 'bt-claim2@example.test'));
select is((select v ->> 'ownership_check' from bt_r where k = 'acc_w2'), 'true',
          'A WhatsApp claim accepted with another email is allowed and reports ownership_check');
select is((select b.ownership_check_required::text || ':' || b.ownership_check_reason || ':' || b.owner_confirmed::text
           from public.businesses b where b.id = tests.id('bt_u2')),
          'true:whatsapp_claim_email_mismatch:true', 'The business is flagged for the ADM-27 ownership check (still owner-confirmed)');
select is((select i.email_mismatch::text from private.invites i where i.id = (select (v ->> 'invite_id')::uuid from bt_r where k = 'inv_w2')),
          'true', 'The invite records the email mismatch');
select is((select tm.role::text from public.team_members tm where tm.business_id = tests.id('bt_u2') and tm.user_id = tests.id('bt_claim2')),
          'owner', 'The WhatsApp claimant becomes the owner');
select ok((select a.after ->> 'channel' = 'whatsapp_link' and (a.after ->> 'ownership_check')::boolean and not (a.after ? 'email')
           from public.audit_log a where a.action = 'invite.accept' and a.entity_id = tests.id('bt_u2')::text),
          'Audit invite.accept records channel and ownership check, no email');
select public.svc_accept_invite(tests.id('bt_claim3'), (select v ->> 'token' from bt_r where k = 'inv_w3'), 'Cara Claim', 'bt-claim3@example.test');
select is((select b.ownership_check_reason from public.businesses b where b.id = tests.id('bt_u3')), 'whatsapp_claim_no_email',
          'A WhatsApp claim link with no stored email is flagged whatsapp_claim_no_email');
select public.svc_accept_invite(tests.id('bt_claim4'), (select v ->> 'token' from bt_r where k = 'inv_w4'), 'Cy Claim', 'bt-claim4@example.test');
select is((select b.ownership_check_required::text from public.businesses b where b.id = tests.id('bt_u4')), 'false',
          'A WhatsApp claim accepted with the listed email is not flagged');
update public.businesses set deleted_at = now() where id = tests.id('bt_u5');
select throws_ok(format('select public.svc_accept_invite(%L, %L, %L, %L)', tests.id('bt_claim5'),
                        (select v ->> 'token' from bt_r where k = 'inv_e5'), 'Cat Claim', 'bt-claim5@example.test'),
                 'P0001', 'invite_invalid', 'An invite to a closed business is invite_invalid');
select tests.as_user(tests.id('bt_claim2'));
select throws_ok(format($$update public.businesses set ownership_check_required = false, ownership_check_reason = null where id = %L$$, tests.id('bt_u2')),
                 '42501', null, 'The owner cannot clear the ownership check flag directly (protected column)');
select tests.as_owner();

-- Manager accept: only branches still live are attached.
update public.branches set deleted_at = now() where id = tests.id('bt_br_tmp');
insert into bt_r values ('acc_m3', public.svc_accept_invite(tests.id('bt_new'), (select v ->> 'token' from bt_r where k = 'inv_m3'),
                                                            'Nia New', 'bt-new@example.test'));
select is((select tm.role::text || ':' || tm.all_branches::text || ':' ||
                  (select string_agg(tb.branch_id::text, ',') from public.team_member_branches tb where tb.team_member_id = tm.id)
           from public.team_members tm where tm.business_id = tests.id('bt_biz') and tm.user_id = tests.id('bt_new')),
          'manager:false:' || tests.id('bt_br_a')::text, 'A manager joins with only the invited branches that are still live');
select is((select a.after ->> 'invited_email' from public.audit_log a
           where a.entity = 'public.team_members' and a.action = 'insert'
             and a.after ->> 'user_id' = tests.id('bt_new')::text), '[redacted]',
          'team_members audit rows redact invited_email');
select is((select (x ->> 'replayed') || ':' || (x ->> 'kind') || ':' || (x ->> 'channel')
           from (select public.svc_accept_invite(tests.id('bt_new'), (select v ->> 'token' from bt_r where k = 'inv_m3'),
                                                 'Nia New', 'bt-new@example.test') x) y),
          'true:manager:email', 'A second manager accept is a replay');
insert into bt_r values ('inv_m4', public.svc_create_invite(tests.id('bt_owner'), 'manager', tests.id('bt_biz'), 'mgr-alias@example.test'));
select throws_ok(format('select public.svc_accept_invite(%L, %L, %L, %L)', tests.id('bt_mgr'),
                        (select v ->> 'token' from bt_r where k = 'inv_m4'), 'Bram Manager', 'mgr-alias@example.test'),
                 'P0001', 'already_member', 'An existing member cannot accept another manager invite');

-- ============================================================
-- A2. Team removal (team-remove; BP-24, D63)
-- ============================================================
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('bt_biz'), tests.id('bt_owner2'), 'owner', true, now());
select tests.make_offer('bt_o_by_new', p_branches => array['bt_br_a'], p_business => 'bt_biz', p_status => 'draft');
update public.offers set created_by = tests.id('bt_new') where id = tests.id('bt_o_by_new');
insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, created_by)
values (tests.id('bt_biz'), 'BT draft card', 6, 'Free bun', tests.id('bt_new'));
select tests.put('bt_tm_new', (select id from public.team_members where business_id = tests.id('bt_biz') and user_id = tests.id('bt_new')));
select throws_ok(format('select public.svc_remove_team_member(%L, %L)', tests.id('bt_mgr'), tests.id('bt_tm_new')),
                 'P0001', 'not_allowed', 'A manager cannot remove team members');
select throws_ok(format('select public.svc_remove_team_member(%L, %L)', tests.id('bt_owner'), gen_random_uuid()),
                 'P0001', 'not_found', 'An unknown team member is not_found');
select throws_ok(format('select public.svc_remove_team_member(%L, %L, %L)', tests.id('bt_owner'), tests.id('bt_tm_new'), repeat('x', 201)),
                 'P0001', 'validation_failed', 'A reason over 200 characters is validation_failed');
insert into bt_r values ('rm1', public.svc_remove_team_member(tests.id('bt_owner'), tests.id('bt_tm_new'), 'Left the company'));
select is((select (v ->> 'removed') || ':' || (v ->> 'content_kept') || ':' || (v ->> 'replayed') || ':' || (v ->> 'role') from bt_r where k = 'rm1'),
          'true:2:false:manager', 'Owner removes a manager; content_kept counts their offers and templates');
select ok((select removed_at is not null from public.team_members where id = tests.id('bt_tm_new')), 'removed_at is set');
select is(private.user_managed_branch_ids(tests.id('bt_new'), tests.id('bt_biz'), 'any'), '{}'::uuid[],
          'A removed member has no branch access any more');
select is((select (x ->> 'replayed') || ':' || (x ->> 'removed')
           from (select public.svc_remove_team_member(tests.id('bt_owner'), tests.id('bt_tm_new')) x) y), 'true:true',
          'Removing again is a replay');
select is((select count(*)::int from public.audit_log where action = 'team.remove' and entity_id = tests.id('bt_tm_new')::text), 1,
          'A replay writes no second team.remove audit row');
select ok((select a.reason = 'Left the company' and a.after ->> 'role' = 'manager' and (a.after ->> 'content_kept')::int = 2
           from public.audit_log a where a.action = 'team.remove' and a.entity_id = tests.id('bt_tm_new')::text),
          'Audit team.remove carries role, content kept and the reason');
select is((select count(*)::int from private.message_queue where type_key = 'team.removed' and recipient_id = tests.id('bt_new')), 1,
          'team.removed is queued for the removed person');
select is((select string_agg(recipient_id::text, ',') from private.message_queue
           where type_key = 'team.member_removed' and payload ->> 'team_member_id' = tests.id('bt_tm_new')::text),
          tests.id('bt_owner2')::text, 'team.member_removed is queued for the other owners, not the actor');
select throws_ok(format('select public.svc_remove_team_member(%L, %L)', tests.id('bt_fowner'),
                        (select id from public.team_members where business_id = tests.id('bt_fbiz') and user_id = tests.id('bt_fowner'))),
                 'P0001', 'last_owner', 'The only owner cannot be removed (or remove themselves)');
-- Review fix: an owner's unused team invites die with their membership.
insert into bt_r values ('inv_o2', public.svc_create_invite(tests.id('bt_owner2'), 'manager', tests.id('bt_biz'), 'bt-o2-alt@example.test'));
select is((select x ->> 'removed' from (select public.svc_remove_team_member(tests.id('bt_owner2'),
             (select id from public.team_members where business_id = tests.id('bt_biz') and user_id = tests.id('bt_owner2'))) x) y),
          'true', 'An owner may remove themselves while another owner remains');
select is((select count(*)::int from private.message_queue where type_key = 'team.removed' and recipient_id = tests.id('bt_owner2')), 0,
          'Removing yourself queues no team.removed email to yourself');
select is((select (i.revoked_at is not null)::text from private.invites i
           where i.id = (select (v ->> 'invite_id')::uuid from bt_r where k = 'inv_o2')), 'true',
          'Removing a member revokes the unused team invites they sent (review fix)');
select throws_ok(format('select public.svc_accept_invite(%L, %L, %L, %L)', tests.id('bt_claim5'),
                        (select v ->> 'token' from bt_r where k = 'inv_o2'), 'Alt Person', 'bt-o2-alt@example.test'),
                 'P0001', 'invite_invalid', 'The revoked invite of a removed owner cannot be accepted');
update private.invites set revoked_at = null where id = (select (v ->> 'invite_id')::uuid from bt_r where k = 'inv_o2');
select throws_ok(format('select public.svc_accept_invite(%L, %L, %L, %L)', tests.id('bt_claim5'),
                        (select v ->> 'token' from bt_r where k = 'inv_o2'), 'Alt Person', 'bt-o2-alt@example.test'),
                 'P0001', 'invite_invalid', 'A manager invite whose sender is no longer an owner is invite_invalid (defence in depth)');

-- ============================================================
-- C. svc_add_branch: admin callers (ADM-69, D65, OQ-GAP-60)
-- ============================================================
insert into bt_r values ('br_admin', public.svc_add_branch(tests.id('bt_sales'), tests.id('bt_biz'),
  jsonb_build_object('name', 'BT Admin Added', 'slug', 'bt-admin-added', 'address_line1', '9 Bake St', 'town', 'Bath',
                     'postcode', 'BA1 7FF', 'lat', 51.3817, 'lng', -2.3596, 'google_place_id', 'bt-place-admin-1'),
  null, true));
select tests.put('bt_br_admin', (select (v ->> 'branch_id')::uuid from bt_r where k = 'br_admin'));
select is((select (v ->> 'status') || ':' || (v ->> 'replayed') || ':' || (v ->> 'billing_update_required') from bt_r where k = 'br_admin'),
          'active:false:true', 'An admin-added branch starts active and needs a billing update (FP)');
select is((select b.address_verified::text || ':' || b.google_place_id || ':' || (b.city_id is not null)::text
           from public.branches b where b.id = tests.id('bt_br_admin')),
          'true:bt-place-admin-1:true', 'The admin path keeps the place id, verifies the address and sets the server city');
select is((select a.actor_type || ':' || (a.after ->> 'by_admin') from public.audit_log a
           where a.action = 'branch.add' and a.entity_id = tests.id('bt_br_admin')::text), 'admin:true',
          'Audit branch.add is an admin action');
select is((select string_agg(recipient_id::text, ',') from private.message_queue
           where type_key = 'branch.added_by_stuco' and payload ->> 'branch_id' = tests.id('bt_br_admin')::text),
          tests.id('bt_owner')::text, 'The owners are told STUCO added a branch (branch.added_by_stuco)');
select throws_ok(format('select public.svc_add_branch(%L, %L, %L, null, true)', tests.id('moderator'), tests.id('bt_biz'), '{}'),
                 'P0001', 'not_allowed', 'A moderator cannot use the admin path');
select throws_ok(format('select public.svc_add_branch(%L, %L, %L, null, true)', tests.id('bt_owner'), tests.id('bt_biz'), '{}'),
                 'P0001', 'not_allowed', 'A non-admin owner cannot use the admin path');
select throws_ok(format('select public.svc_add_branch(%L, %L, %L)', tests.id('bt_sales'), tests.id('bt_biz'), '{}'),
                 'P0001', 'not_allowed', 'An admin who is not an owner gets no silent elevation on the owner path');
select throws_ok(format('select public.svc_add_branch(%L, %L, %L, null, true)', tests.id('bt_sales'), tests.id('bt_biz'),
                        jsonb_build_object('name', 'Dup', 'slug', 'bt-dup', 'address_line1', '1 X', 'town', 'Bath', 'postcode', 'BA1 1XX',
                                           'lat', 51.3817, 'lng', -2.3596, 'google_place_id', 'bt-place-admin-1')),
                 'P0001', 'duplicate_place', 'The admin path still refuses a place another live branch has');
select throws_ok(format('select public.svc_add_branch(%L, %L, %L, null, true)', tests.id('bt_sales'), tests.id('bt_fbiz'),
                        jsonb_build_object('name', 'F2', 'slug', 'bt-f2', 'address_line1', '2 Free St', 'town', 'Bath', 'postcode', 'BA2 7AB',
                                           'lat', 51.3817, 'lng', -2.3596)),
                 'P0001', 'plan_limit_locations', 'The Free plan location limit applies to admins too');
insert into bt_r values ('br_ref1', public.svc_add_branch(tests.id('bt_sales'), tests.id('bt_cbiz'),
  jsonb_build_object('name', 'BT Coffee East', 'slug', 'east', 'address_line1', '3 Bean St', 'town', 'Bath', 'postcode', 'BA1 8CC',
                     'lat', 51.3818, 'lng', -2.3597), repeat('ab', 32), true));
select is((select (x ->> 'branch_id') || ':' || (x ->> 'replayed') || ':' || (x ->> 'status')
           from (select public.svc_add_branch(tests.id('bt_sales'), tests.id('bt_cbiz'), '{}'::jsonb, repeat('ab', 32), true) x) y),
          (select (v ->> 'branch_id') || ':true:active' from bt_r where k = 'br_ref1'),
          'A replay by client_ref returns the same branch with its status');
update public.branches set status = 'deactivated' where id = (select (v ->> 'branch_id')::uuid from bt_r where k = 'br_ref1');
insert into bt_r values ('br_owner', public.svc_add_branch(tests.id('bt_cowner'), tests.id('bt_cbiz'),
  jsonb_build_object('name', 'BT Coffee West', 'slug', 'west', 'address_line1', '4 Bean St', 'town', 'Bath', 'postcode', 'BA1 8DD',
                     'lat', 51.3818, 'lng', -2.3597, 'google_place_id', 'bt-place-owner-1')));
select is((select (r.v ->> 'status') || ':' || coalesce(b.google_place_id, 'none') || ':' || b.address_verified::text
           from bt_r r join public.branches b on b.id = (r.v ->> 'branch_id')::uuid where r.k = 'br_owner'),
          'pending:none:false', 'The owner path is unchanged: pending, client place id dropped, not verified');

-- ============================================================
-- D. BP-106 manual location billing (location_billing_auto off) and admin settlement
-- ============================================================
insert into bt_r values ('ver_adm', to_jsonb((select version from public.branches where id = tests.id('bt_br_admin'))));
insert into bt_r values ('man1', public.svc_queue_branch_billing_manual(tests.id('bt_br_admin')));
select ok((select (v ->> 'billing_pending')::boolean and v ->> 'action' = 'manual_invoice' and (v ->> 'amount_minor')::int > 0
           from bt_r where k = 'man1'),
          'With the flag off a paid extra location is queued as a manual invoice (billing_pending)');
select is((select c.action || ':' || (c.settled_at is null)::text || ':' || b.billing_pending::text
           from private.branch_billing_charges c join public.branches b on b.id = c.branch_id where c.branch_id = tests.id('bt_br_admin')),
          'manual_invoice:true:true', 'The open claim is a manual_invoice and the branch is flagged for the admin queue');
select is((select version from public.branches where id = tests.id('bt_br_admin')), (select (v #>> '{}')::int from bt_r where k = 'ver_adm'),
          'billing_pending changes no longer bump the branch version');
select is((select (x ->> 'action') || ':' || (x ->> 'reason') from (select public.svc_branch_billing_quote(tests.id('bt_br_admin')) x) y),
          'none:charge_in_progress', 'A later quote (even with the flag on) never charges a manual claim');
select is((select (x ->> 'billing_pending') || ':' || (x ->> 'action') from (select public.svc_queue_branch_billing_manual(tests.id('bt_br_admin')) x) y),
          'true:none', 'Queueing again keeps the branch pending and claims nothing new');
select ok((select a.actor_type = 'system' and a.after ->> 'quoted_action' = 'fp_year1_charge' and a.after ->> 'reason' = 'location_billing_auto_off'
           from public.audit_log a where a.action = 'branch.billing_manual' and a.entity_id = tests.id('bt_br_admin')::text),
          'Audit branch.billing_manual records the quoted action and why');
select is((select (x ->> 'billing_pending') || ':' || (x ->> 'action') from (select public.svc_queue_branch_billing_manual(tests.id('bt_fbr')) x) y),
          'false:none', 'A Free business branch adds no paid location');
select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok(format('select public.admin_settle_branch_billing(%L, %L, %L)', tests.id('bt_br_admin'), 'paid', 'Invoice paid'),
                 'P0001', 'not_allowed', 'A moderator cannot settle branch billing');
select tests.as_user(tests.id('bt_finance'), 'aal1');
select throws_ok(format('select public.admin_settle_branch_billing(%L, %L, %L)', tests.id('bt_br_admin'), 'paid', 'Invoice paid'),
                 'P0001', 'not_allowed', 'Finance without MFA (aal1) cannot settle branch billing');
select tests.as_user(tests.id('bt_finance'), 'aal2');
select throws_ok(format('select public.admin_settle_branch_billing(%L, %L, %L)', tests.id('bt_br_admin'), 'paid', '  '),
                 'P0001', 'reason_required', 'Settling needs a reason');
select throws_ok(format('select public.admin_settle_branch_billing(%L, %L, %L)', tests.id('bt_br_admin'), 'refunded', 'Invoice paid'),
                 'P0001', 'invalid_action', 'An unknown outcome is invalid_action');
select throws_ok(format('select public.admin_settle_branch_billing(%L, %L, %L)', gen_random_uuid(), 'paid', 'Invoice paid'),
                 'P0001', 'not_found', 'An unknown branch is not_found');
insert into bt_r values ('set1', public.admin_settle_branch_billing(tests.id('bt_br_admin'), 'paid', 'Invoice INV-1 paid'));
select tests.as_owner();
select is((select c.outcome || ':' || b.billing_pending::text || ':' || (select s.extra_locations from public.subscriptions s where s.business_id = tests.id('bt_biz'))
           from private.branch_billing_charges c join public.branches b on b.id = c.branch_id where c.branch_id = tests.id('bt_br_admin')),
          'paid:false:2', 'Paid settles the claim, counts one more paid location and clears the flag');
select ok((select a.actor_id = tests.id('bt_finance') and a.reason = 'Invoice INV-1 paid' and a.after ->> 'claim_action' = 'manual_invoice'
           from public.audit_log a where a.action = 'branch.billing_settled' and a.entity_id = tests.id('bt_br_admin')::text),
          'Audit branch.billing_settled records the admin, claim and reason');
select tests.as_user(tests.id('bt_finance'), 'aal2');
select is(public.admin_settle_branch_billing(tests.id('bt_br_admin'), 'paid', 'Invoice INV-1 paid') ->> 'replayed', 'true',
          'Settling again is a target-state replay');
select tests.as_owner();
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('bt_biz'), 'BT D', 'bt-d', '6 Bake St', 'Bath', 'BA1 7GG', tests.id('city'),
                   'SRID=4326;POINT(-2.3597 51.3818)', 'active') returning id)
select tests.put('bt_br_d', id) from x;
select public.svc_queue_branch_billing_manual(tests.id('bt_br_d'));
select tests.as_user(tests.id('bt_finance'), 'aal2');
select public.admin_settle_branch_billing(tests.id('bt_br_d'), 'not_charged', 'Customer disputed');
select tests.as_owner();
select is((select c.outcome || ':' || (select s.extra_locations from public.subscriptions s where s.business_id = tests.id('bt_biz'))
           from private.branch_billing_charges c where c.branch_id = tests.id('bt_br_d')),
          'failed:2', 'not_charged settles the claim as failed and counts nothing');
select is(public.svc_branch_billing_quote(tests.id('bt_br_d')) ->> 'action', 'fp_year1_charge',
          'After not_charged the location can be claimed again');

-- ============================================================
-- E1. Branch status (branch-set-status; Appendix A3, OQ-GAP-87)
-- ============================================================
insert into bt_r values ('ver_a', to_jsonb((select version from public.branches where id = tests.id('bt_br_a'))));
insert into bt_r values ('st1', public.svc_set_branch_status(tests.id('bt_owner'), tests.id('bt_br_a'), false, 'Closed for refit'));
select is((select (v ->> 'status') || ':' || (v ->> 'offers_paused') || ':' || (v ->> 'devices_revoked') || ':' || (v ->> 'replayed') || ':' ||
                  (v -> 'offer_ids' ->> 0) || ':' || (v -> 'device_auth_user_ids' ->> 0) from bt_r where k = 'st1'),
          'deactivated:1:1:false:' || tests.id('bt_o_single') || ':' || tests.id('bt_staff_auth'),
          'Deactivating a branch pauses its single-branch offers and revokes its devices (ids returned for the Edge clean-up)');
select is((select string_agg(o.status::text || '/' || coalesce(o.paused_by, '-'), ',' order by o.title)
           from public.offers o where o.id in (tests.id('bt_o_multi'), tests.id('bt_o_single'))),
          'live/-,paused/business', 'Only offers with no other live branch are paused (by business); multi-branch offers keep running');
select ok((select sd.revoked_at is not null and sd.revoked_by = tests.id('bt_owner') from public.staff_devices sd where sd.id = tests.id('bt_staff_device'))
          and (select t.expires_at <= now() from private.device_link_tokens t where t.nonce = 'bt-nonce-0000000000000000000000000001'),
          'The branch''s staff devices are revoked and open device-link tokens expired');
select set_config('request.jwt.claims', json_build_object('sub', tests.id('bt_staff_auth'), 'role', 'authenticated')::text, true);
select set_config('request.jwt.claim.sub', tests.id('bt_staff_auth')::text, true);
select is(private.staff_branch_id(), null::uuid, 'The revoked staff device has no branch context any more');
select tests.as_owner();
select is((select version from public.branches where id = tests.id('bt_br_a')), (select (v #>> '{}')::int from bt_r where k = 'ver_a'),
          'A status change does not bump the branch version');
select ok((select a.actor_type = 'business_user' and a.reason = 'Closed for refit' and a.after ->> 'status' = 'deactivated'
                  and (a.after ->> 'by_admin')::boolean = false
           from public.audit_log a where a.action = 'branch.status' and a.entity_id = tests.id('bt_br_a')::text),
          'Audit branch.status records the change and reason');
select is((select (x ->> 'replayed') || ':' || (x ->> 'offers_paused') from (select public.svc_set_branch_status(tests.id('bt_owner'), tests.id('bt_br_a'), false) x) y),
          'true:0', 'Deactivating again is a replay that changes nothing');
select throws_ok(format('select public.svc_set_branch_status(%L, %L, false)', tests.id('bt_mgr'), tests.id('bt_br_b')),
                 'P0001', 'not_allowed', 'Managers cannot change branch status (location count is billing, D63)');
select throws_ok(format('select public.svc_set_branch_status(%L, %L, false, null, true)', tests.id('moderator'), tests.id('bt_br_b')),
                 'P0001', 'not_allowed', 'A moderator cannot use the admin path');
select throws_ok(format('select public.svc_set_branch_status(%L, %L, false)', tests.id('bt_owner'), tests.id('bt_fp1_br')),
                 'P0001', 'last_branch', 'A Founding Partner cannot deactivate its last branch');
select is(public.svc_set_branch_status(tests.id('bt_fowner'), tests.id('bt_fbr'), false) ->> 'status', 'deactivated',
          'A Free business may deactivate its only branch');
insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
values (tests.id('bt_fbiz'), 'BT F2', 'bt-f2', '2 Free St', 'Bath', 'BA2 7AC', tests.id('city'), 'SRID=4326;POINT(-2.3596 51.3817)', 'active');
select throws_ok(format('select public.svc_set_branch_status(%L, %L, true)', tests.id('bt_fowner'), tests.id('bt_fbr')),
                 'P0001', 'plan_limit_locations', 'Reactivating over the Free plan location limit is refused');
insert into bt_r values ('st_adm', public.svc_set_branch_status(tests.id('bt_sales'), tests.id('bt_br_b'), false, 'Owner asked by phone', true));
select is((select o.status::text || '/' || o.paused_by from public.offers o where o.id = tests.id('bt_o_multi')), 'paused/stuco',
          'An admin deactivation pauses offers as STUCO');
select tests.as_user(tests.id('bt_owner'));
select throws_ok(format('select public.set_offer_paused(%L, false)', tests.id('bt_o_multi')),
                 'P0001', 'paused_by_stuco', 'The business cannot resume an offer STUCO paused');
select tests.as_owner();
select is((select a.actor_type || ':' || (a.after ->> 'by_admin') from public.audit_log a
           where a.action = 'branch.status' and a.entity_id = tests.id('bt_br_b')::text), 'admin:true',
          'An admin status change is audited as admin');
select is((select (x ->> 'status') || ':' || (x ->> 'billing_update_required')
           from (select public.svc_set_branch_status(tests.id('bt_owner'), tests.id('bt_br_a'), true) x) y),
          'pending:true', 'Reactivating a never-verified branch returns it to pending (admin check) and needs billing (FP)');
update public.branches set address_verified = true where id = tests.id('bt_br_b');
select is(public.svc_set_branch_status(tests.id('bt_owner'), tests.id('bt_br_b'), true) ->> 'status', 'active',
          'Reactivating a verified branch makes it active');
select is((select o.status::text from public.offers o where o.id = tests.id('bt_o_single')), 'paused',
          'Paused offers stay paused after reactivation');
select is((select (x ->> 'replayed') || ':' || (x ->> 'billing_update_required')
           from (select public.svc_set_branch_status(tests.id('bt_owner'), tests.id('bt_br_b'), true) x) y), 'true:true',
          'Reactivating an active branch is a replay that still asks for the (idempotent) FP billing check, so a retry after a 5xx bills it');
select throws_ok(format('select public.svc_set_branch_status(%L, %L, false)', tests.id('bt_owner'), tests.id('bt_br_moved')),
                 'P0001', 'not_editable', 'A moved branch is not_editable');
select throws_ok(format('select public.svc_set_branch_status(%L, %L, false)', tests.id('bt_owner'), gen_random_uuid()),
                 'P0001', 'not_found', 'An unknown branch is not_found');
select throws_ok(format('select public.svc_set_branch_status(%L, %L, null)', tests.id('bt_owner'), tests.id('bt_br_b')),
                 'P0001', 'validation_failed', 'p_active is required');

-- ============================================================
-- E2. Admin business create (admin-business-create; Appendix A6, ADM-26, ADM-27)
-- ============================================================
insert into bt_r values ('ac_branch', jsonb_build_array(
  jsonb_build_object('name', 'Main', 'address_line1', '1 Admin St', 'town', 'Bath', 'postcode', 'BA1 6AA', 'lat', 51.3811, 'lng', -2.3590),
  jsonb_build_object('name', 'Main', 'address_line1', '2 Admin St', 'town', 'Bath', 'postcode', 'BA1 6AB', 'lat', 51.3812, 'lng', -2.3591)));
insert into bt_r values ('ac_offers', jsonb_build_array(
  jsonb_build_object('title', 'Ten percent off', 'description', 'Ten percent off everything for students.',
                     'audience', 'everyone', 'frequency', 'unlimited', 'check_method', 'till_code', 'till_code', 'STUCO10',
                     'image_url', 'https://img.test/a.jpg'),
  jsonb_build_object('title', 'Free cookie', 'description', 'A free cookie with any hot drink, all day.',
                     'audience', 'everyone', 'frequency', 'unlimited', 'check_method', 'swipe', 'redemption_mode', 'staff_scan',
                     'image_url', 'https://img.test/b.jpg')));
select throws_ok(format('select public.svc_admin_create_business(%L, %L, %L, null, null, false, null, %L)', tests.id('bt_owner'),
                        jsonb_build_object('display_name', 'X'), (select v from bt_r where k = 'ac_branch'), repeat('c', 64)),
                 'P0001', 'not_allowed', 'Only super_admin / sales may create businesses');
select throws_ok(format('select public.svc_admin_create_business(%L, %L, %L, null, null, false, null, %L)', tests.id('bt_sales'),
                        jsonb_build_object('display_name', 'X'), (select v from bt_r where k = 'ac_branch'), 'raw-key'),
                 'P0001', 'validation_failed', 'client_ref must be a SHA-256 hex digest, never the raw key');
select ok((select x like 'validation_failed %' and x like '%business.display_name%' and x like '%business.category_id%'
                  and x like '%offers.0.title%' and x like '%offers.0.redemption_mode%'
           from (select tests.bt_err(format('select public.svc_admin_create_business(%L, %L, %L, %L, null, false, null, %L)', tests.id('bt_sales'),
                   jsonb_build_object('display_name', 'X'), (select v from bt_r where k = 'ac_branch'),
                   jsonb_build_array(jsonb_build_object('title', 'Hi', 'description', 'Long enough description here.',
                     'audience', 'everyone', 'frequency', 'unlimited', 'check_method', 'swipe', 'redemption_mode', 'code')),
                   repeat('c', 64))) x) y),
          'Validation reports every bad field at once (incl. a redemption_mode that contradicts the method)');
insert into bt_r values ('ac1', public.svc_admin_create_business(tests.id('bt_sales'),
  jsonb_build_object('display_name', 'Café Test', 'category_id', (select id from public.categories where slug = 'cafe')),
  (select v from bt_r where k = 'ac_branch'), (select v from bt_r where k = 'ac_offers'),
  jsonb_build_object('send', true, 'channel', 'whatsapp_link'), false, 'Walk-in sign-up', repeat('d', 64)));
select tests.put('bt_ac1', (select (v ->> 'business_id')::uuid from bt_r where k = 'ac1'));
select is((select b.slug::text || ':' || b.status::text || ':' || b.owner_confirmed::text || ':' || b.client_ref || ':' ||
                  (b.home_city_id is not null)::text || ':' || b.created_by::text
           from public.businesses b where b.id = tests.id('bt_ac1')),
          'cafe-test-2:pending:false:' || repeat('d', 64) || ':true:' || tests.id('bt_sales'),
          'Admin create: server slug avoids the taken one, pending, not owner-confirmed, server city, client_ref stored');
select is((select count(*)::int from public.team_members where business_id = tests.id('bt_ac1')), 0,
          'An admin-created business has no team members until it is claimed');
select is((select string_agg(br.slug::text || '/' || br.status::text, ',' order by br.slug::text collate "C") from public.branches br where br.business_id = tests.id('bt_ac1')),
          'main/pending,main-2/pending', 'Branches get unique per-business slugs and wait for review');
select is((select string_agg(o.status::text || '/' || o.redemption_mode::text || '/' || o.check_method::text, ',' order by o.title)
           from public.offers o where o.business_id = tests.id('bt_ac1')),
          'draft/staff_scan/offer_scan,pending_review/code/till_code',
          'Free plan: only the first offer goes to review; code methods are mode code; staff_scan maps to offer_scan');
select is((select count(*)::int from public.offer_branches ob join public.offers o on o.id = ob.offer_id where o.business_id = tests.id('bt_ac1')), 4,
          'Each offer is valid at every new branch');
select is((select i.channel || ':' || coalesce(i.email::text, 'null') from private.invites i
           where i.business_id = tests.id('bt_ac1') and i.kind = 'claim_business'), 'whatsapp_link:null',
          'A WhatsApp claim link is created with no email');
select ok((select v -> 'claim' ? 'token' and v -> 'claim' ->> 'channel' = 'whatsapp_link' from bt_r where k = 'ac1'),
          'The claim token is returned to the Edge Function (which strips it before storing)');
select ok((select not (a.after ? 'email') and a.after ->> 'claim_channel' = 'whatsapp_link' and (a.after ->> 'offer_count')::int = 2
                  and a.reason = 'Walk-in sign-up'
           from public.audit_log a where a.action = 'admin.business_create' and a.entity_id = tests.id('bt_ac1')::text),
          'Audit admin.business_create holds counts and channel, no email');
select is((select (x ->> 'business_id') || ':' || (x ->> 'replayed') || ':' || coalesce(x ->> 'claim', 'null')
           from (select public.svc_admin_create_business(tests.id('bt_sales'), '{}'::jsonb, '[]'::jsonb, null, null, false, null, repeat('d', 64)) x) y),
          tests.id('bt_ac1') || ':true:null', 'A replay by client_ref returns the same business without the claim token');
insert into bt_r values ('ac2', public.svc_admin_create_business(tests.id('admin'),
  jsonb_build_object('display_name', 'Testcity', 'category_id', (select id from public.categories where slug = 'cafe')),
  jsonb_build_array(jsonb_build_object('name', 'Admin', 'address_line1', '3 Admin St', 'town', 'Bath', 'postcode', 'BA1 6AC',
                                       'lat', 51.3813, 'lng', -2.3592)),
  null, null, true, null, repeat('e', 64)));
select is((select b.slug::text || ':' || b.status::text || ':' ||
                  (select string_agg(br.status::text || '/' || br.address_verified::text, ',') from public.branches br where br.business_id = b.id)
           from public.businesses b where b.id = (select (v ->> 'business_id')::uuid from bt_r where k = 'ac2')),
          'testcity-2:approved:active/true', 'A city slug is never taken; pre-approve makes the business approved and branches active and verified');
select is((select tests.bt_err(format('select public.svc_admin_create_business(%L, %L, %L, null, null, false, null, %L)', tests.id('bt_sales'),
             jsonb_build_object('display_name', 'BT Dup Place', 'category_id', (select id from public.categories where slug = 'cafe')),
             jsonb_build_array(jsonb_build_object('name', 'A', 'address_line1', '1 A St', 'town', 'Bath', 'postcode', 'BA1 6AD',
                                                  'lat', 51.3813, 'lng', -2.3592, 'google_place_id', 'bt-place-admin-1')),
             repeat('f', 64)))),
          'duplicate_place {"business_id": "' || tests.id('bt_biz') || '", "branch_index": 0}',
          'A branch error is re-raised with its branch_index');

-- ============================================================
-- E3. Admin business import (admin-business-import; Appendix A6, OQ-GAP-86 inline CSV)
-- ============================================================
insert into bt_r values ('imp_rows', jsonb_build_array(
  jsonb_build_object('display_name', 'BT Import One', 'category_slug', 'cafe', 'type', 'independent', 'address_line1', '1 Import St',
                     'town', 'Bath', 'postcode', 'ba1 5aa', 'lat', '51.3811', 'lng', '-2.3590', 'phone', '01225 000000',
                     'website', 'https://one.example.test', 'contact_email', 'bt-import-one@example.test', 'google_place_id', ''),
  jsonb_build_object('display_name', 'BT Import Bad', 'category_slug', 'cafe', 'type', '', 'address_line1', '2 Import St',
                     'town', 'Bath', 'postcode', 'NOTAPOSTCODE', 'lat', 'north', 'lng', '-2.3590', 'phone', '',
                     'website', '', 'contact_email', '', 'google_place_id', ''),
  jsonb_build_object('display_name', 'BT Import One', 'category_slug', 'cafe', 'type', '', 'address_line1', '1 Import St',
                     'town', 'Bath', 'postcode', 'BA1 5AA', 'lat', '51.3811', 'lng', '-2.3590', 'phone', '',
                     'website', '', 'contact_email', '', 'google_place_id', ''),
  jsonb_build_object('display_name', 'Cafe Test', 'category_slug', 'cafe', 'type', '', 'address_line1', '1 Test St',
                     'town', 'Bath', 'postcode', 'BA1 1AA', 'lat', '51.3811', 'lng', '-2.3590', 'phone', '',
                     'website', '', 'contact_email', '', 'google_place_id', ''),
  jsonb_build_object('display_name', 'BT Import Place', 'category_slug', 'cafe', 'type', '', 'address_line1', '5 Import St',
                     'town', 'Bath', 'postcode', 'BA1 5EE', 'lat', '51.3811', 'lng', '-2.3590', 'phone', '',
                     'website', '', 'contact_email', '', 'google_place_id', 'bt-place-admin-1')));
insert into bt_r values ('biz_count', to_jsonb((select count(*) from public.businesses)));
select throws_ok(format('select public.svc_admin_import_businesses(%L, %L, true, %L)', tests.id('bt_owner'),
                        (select v from bt_r where k = 'imp_rows'), repeat('1', 64)),
                 'P0001', 'not_allowed', 'Only super_admin / sales may import');
select throws_ok(format('select public.svc_admin_import_businesses(%L, %L, true, %L)', tests.id('bt_sales'),
                        (select v from bt_r where k = 'imp_rows'), 'not-a-hash'),
                 'P0001', 'validation_failed', 'The file hash must be a SHA-256 hex digest');
select throws_ok(format('select public.svc_admin_import_businesses(%L, %L, true, %L)', tests.id('bt_sales'),
                        (select jsonb_agg('{}'::jsonb) from generate_series(1, 501)), repeat('1', 64)),
                 'P0001', 'validation_failed', 'More than 500 rows is validation_failed');
insert into bt_r values ('imp_dry', public.svc_admin_import_businesses(tests.id('bt_sales'), (select v from bt_r where k = 'imp_rows'),
                                                                       true, repeat('1', 64), true));
select is((select (v ->> 'dry_run') || ':' || (v ->> 'rows') || ':' || (v ->> 'created') || ':' || (v ->> 'skipped_duplicates') || ':' || (v ->> 'replayed')
           from bt_r where k = 'imp_dry'),
          'true:5:1:3:false', 'Dry run: one row would be created, in-file / name+postcode / place id duplicates skipped');
select is((select count(*) from public.businesses), (select (v #>> '{}')::bigint from bt_r where k = 'biz_count'),
          'A dry run creates nothing');
select is((select string_agg((e ->> 'row') || '/' || (e ->> 'field'), ',' order by e ->> 'field') from bt_r, jsonb_array_elements(v -> 'errors') e
           where k = 'imp_dry'),
          '3/lat,3/postcode', 'Errors give the CSV row number (header = 1) and field');
select ok((select (v -> 'errors')::text not like '%NOTAPOSTCODE%' and (v -> 'errors')::text not like '%north%' from bt_r where k = 'imp_dry'),
          'Errors never echo cell values');
select is((select count(*)::int from private.message_queue where type_key = 'team.invite' and payload ->> 'email' = 'bt-import-one@example.test'), 0,
          'A dry run queues no claim email');
select is((select dry_run::text || ':' || created from private.business_import_jobs where id = (select (v ->> 'job_id')::uuid from bt_r where k = 'imp_dry')),
          'true:1', 'The dry run job is recorded (counts only)');
insert into bt_r values ('imp_real', public.svc_admin_import_businesses(tests.id('bt_sales'), (select v from bt_r where k = 'imp_rows'),
                                                                        false, repeat('2', 64), true));
select is((select b.slug::text || ':' || b.status::text || ':' || b.owner_confirmed::text || ':' || (b.home_city_id is not null)::text || ':' ||
                  (select br.status::text from public.branches br where br.business_id = b.id)
           from public.businesses b where b.display_name = 'BT Import One'),
          'bt-import-one:pending:false:true:pending', 'A real import creates a pending business and branch with server slug and city');
select is((select count(*)::int from private.message_queue where type_key = 'team.invite' and payload ->> 'email' = 'bt-import-one@example.test'), 1,
          'send_claims queues one claim email on a real run');
select is((select (x ->> 'job_id') || ':' || (x ->> 'replayed')
           from (select public.svc_admin_import_businesses(tests.id('admin'), (select v from bt_r where k = 'imp_rows'), false, repeat('2', 64)) x) y),
          (select (v ->> 'job_id') || ':true' from bt_r where k = 'imp_real'), 'The same file again (any admin) replays the original job');
select ok((select not (a.after ? 'email') and (a.after ->> 'created')::int = 1 and (a.after ->> 'dry_run')::boolean = false
           from public.audit_log a where a.action = 'admin.business_import' and a.entity_id = (select v ->> 'job_id' from bt_r where k = 'imp_real')),
          'Audit admin.business_import holds counts only');

-- ============================================================
-- F1. Offer pause / resume (BA-20; set_offer_paused)
-- ============================================================
select set_config('stuco.actor_type', '', true);
select tests.make_offer('bt_f_o1', p_branches => array['bt_c_a', 'bt_c_b'], p_business => 'bt_cbiz');
select tests.make_offer('bt_f_o2', p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
select tests.make_offer('bt_f_o3', p_branches => array['bt_c_a', 'bt_c_b'], p_business => 'bt_cbiz');
select tests.make_offer('bt_f_o4', p_branches => array['bt_c_a'], p_business => 'bt_cbiz', p_status => 'paused');
update public.offers set paused_by = 'stuco' where id = tests.id('bt_f_o4');
select tests.make_offer('bt_f_o5', p_branches => array['bt_c_a'], p_business => 'bt_cbiz', p_status => 'paused',
                        p_starts => now() - interval '2 hours');
update public.offers set paused_by = 'business', ends_at = now() - interval '1 hour' where id = tests.id('bt_f_o5');
select tests.make_offer('bt_f_o6', p_mode => 'per_branch', p_branch_qty => 1, p_branches => array['bt_c_a'],
                        p_business => 'bt_cbiz', p_status => 'paused');
update public.offers set paused_by = 'business' where id = tests.id('bt_f_o6');
update public.offer_branches set redeemed_count = 1, sold_out_at = now() where offer_id = tests.id('bt_f_o6');
select tests.make_offer('bt_p_live', p_branches => array['bt_p_br'], p_business => 'bt_pbiz');
select tests.make_offer('bt_p_paused', p_branches => array['bt_p_br'], p_business => 'bt_pbiz', p_status => 'paused');
update public.offers set paused_by = 'business' where id = tests.id('bt_p_paused');

select tests.as_user(tests.id('bt_cowner'));
select is((select (x ->> 'status') || ':' || (x ->> 'changed') || ':' || (x ->> 'business_id')
           from (select public.set_offer_paused(tests.id('bt_f_o1'), true) x) y),
          'paused:true:' || tests.id('bt_cbiz'), 'The owner pauses an offer: { offer_id, business_id, status, changed }');
select is(public.set_offer_paused(tests.id('bt_f_o1'), true) ->> 'changed', 'false',
          'Pausing a paused offer is a no-op (safe to retry)');
select tests.as_owner();
select is((select o.paused_by || ':' || (select count(*) from public.audit_log a where a.action = 'offer.pause' and a.entity_id = o.id::text)
           from public.offers o where o.id = tests.id('bt_f_o1')), 'business:1',
          'Paused by business with exactly one audit row');
select tests.as_user(tests.id('bt_cmgr'));
select is(public.set_offer_paused(tests.id('bt_f_o2'), true) ->> 'changed', 'true',
          'A manager pauses an offer that runs only at their branch');
select throws_ok(format('select public.set_offer_paused(%L, true)', tests.id('bt_f_o3')),
                 'P0001', 'not_allowed', 'A manager cannot pause an offer that also runs at a branch they do not manage');
select throws_ok(format('select public.set_offer_paused(%L, true)', tests.id('offer')),
                 'P0001', 'not_found', 'An offer of another business is not_found');
select tests.as_user(tests.id('bt_c_staff_auth'));
select throws_ok(format('select public.set_offer_paused(%L, true)', tests.id('bt_f_o3')),
                 'P0001', 'not_allowed', 'Staff devices can never pause offers (D63)');
select tests.as_anon();
select throws_ok(format('select public.set_offer_paused(%L, true)', tests.id('bt_f_o3')),
                 '42501', null, 'Signed-out callers cannot execute set_offer_paused');
select tests.as_user(tests.id('bt_cowner'));
select throws_ok(format('select public.set_offer_paused(%L, false)', tests.id('bt_f_o4')),
                 'P0001', 'paused_by_stuco', 'A STUCO pause cannot be resumed by the business');
select throws_ok(format('select public.set_offer_paused(%L, false)', tests.id('bt_f_o5')),
                 'P0001', 'ended', 'An offer past its end cannot be resumed');
select is(public.set_offer_paused(tests.id('bt_f_o6'), false) ->> 'status', 'sold_out',
          'Resuming a per-branch offer sold out at every branch returns sold_out');
select is((select (x ->> 'status') || ':' || (x ->> 'changed') from (select public.set_offer_paused(tests.id('bt_f_o1'), false) x) y),
          'live:true', 'Resume returns the offer to live');
select is((select (x ->> 'status') || ':' || (x ->> 'changed') from (select public.set_offer_paused(tests.id('bt_f_o1'), false) x) y),
          'live:false', 'Resuming a live offer is a no-op');
select tests.as_user(tests.id('bt_powner'));
select throws_ok(format('select public.set_offer_paused(%L, false)', tests.id('bt_p_paused')),
                 'P0001', 'plan_limit', 'The Free plan live-offer limit applies on resume');
select tests.as_owner();

-- ============================================================
-- F2. Template pause / resume (set_template_paused; Part 2 §8.5, §9.12)
-- ============================================================
with t as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, status)
           values (tests.id('bt_cbiz'), 'BT coffee card', 6, 'Free coffee', 'live') returning id)
select tests.put('bt_tpl', id) from t;
with t as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, status, all_branches)
           values (tests.id('bt_cbiz'), 'BT north card', 6, 'Free tea', 'live', false) returning id)
select tests.put('bt_tpl_a', id) from t;
insert into public.punch_card_template_branches (template_id, branch_id) values (tests.id('bt_tpl_a'), tests.id('bt_c_a'));
with t as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, status, paused_by)
           values (tests.id('bt_pbiz'), 'BT pie card', 6, 'Free pie', 'paused', 'business') returning id)
select tests.put('bt_tpl_p', id) from t;
with t as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, status, created_by)
           values (tests.id('bt_cbiz'), 'BT draft coffee card', 6, 'Free coffee', 'draft', tests.id('bt_cowner')) returning id)
select tests.put('bt_tpl_draft', id) from t;
insert into bt_r values ('ver_tpl', to_jsonb((select version from public.punch_card_templates where id = tests.id('bt_tpl'))));
select tests.as_user(tests.id('bt_cowner'));
select is((select (x ->> 'status') || ':' || (x ->> 'changed') from (select public.set_template_paused(tests.id('bt_tpl'), true) x) y),
          'paused:true', 'The owner pauses a punch card template');
select tests.as_owner();
select is((select t.paused_by || ':' || (t.version = (select (v #>> '{}')::int from bt_r where k = 'ver_tpl'))::text
           from public.punch_card_templates t where t.id = tests.id('bt_tpl')), 'business:true',
          'A template pause is by business and does not bump the version');
select tests.as_user(tests.id('bt_cowner'));
select is(public.set_template_paused(tests.id('bt_tpl'), true) ->> 'changed', 'false', 'Pausing a paused template is a no-op');
select is(public.set_template_paused(tests.id('bt_tpl'), false) ->> 'status', 'live', 'Resume returns the template to live');
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_moderate('punch_card_template', tests.id('bt_tpl'), 'pause');
select tests.as_owner();
select is((select t.status::text || '/' || t.paused_by from public.punch_card_templates t where t.id = tests.id('bt_tpl')), 'paused/stuco',
          'An admin pause of a template is recorded as STUCO');
select tests.as_user(tests.id('bt_cowner'));
select throws_ok(format('select public.set_template_paused(%L, false)', tests.id('bt_tpl')),
                 'P0001', 'paused_by_stuco', 'The business cannot resume a STUCO template pause');
select throws_ok(format($$update public.punch_card_templates set paused_by = 'business' where id = %L$$, tests.id('bt_tpl_draft')),
                 '42501', null, 'Clients cannot change paused_by directly (protected column)');
select tests.as_user(tests.id('bt_cmgr'));
select throws_ok(format('select public.set_template_paused(%L, true)', tests.id('bt_tpl')),
                 'P0001', 'not_allowed', 'A manager cannot pause a template valid at branches outside their scope');
select is(public.set_template_paused(tests.id('bt_tpl_a'), true) ->> 'changed', 'true',
          'A manager pauses a template valid only at their branch');
select tests.as_user(tests.id('bt_c_staff_auth'));
select throws_ok(format('select public.set_template_paused(%L, false)', tests.id('bt_tpl_a')),
                 'P0001', 'not_allowed', 'Staff devices can never pause or resume templates');
select tests.as_user(tests.id('bt_powner'));
select throws_ok(format('select public.set_template_paused(%L, false)', tests.id('bt_tpl_p')),
                 'P0001', 'loyalty_off', 'A template cannot be resumed while Loyalty is not active');
select tests.as_owner();

-- ============================================================
-- F3. duplicate_offer (BP-91; Part 2 §9.11 G5; OQ-GAP-88 p_client_ref)
-- ============================================================
select tests.make_offer('bt_f_o7', p_method => 'offer_scan', p_mode => 'per_branch', p_branch_qty => 5,
                        p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
update public.offers set pending_changes = '{"title":"Pending new title"}', pending_submitted_at = now(), redeemed_count = 2,
                         ends_at = now() + interval '30 days'
 where id = tests.id('bt_f_o7');
update public.offer_branches set redeemed_count = 2 where offer_id = tests.id('bt_f_o7');
select tests.as_user(tests.id('bt_cowner'));
insert into bt_r values ('dup1', public.duplicate_offer(tests.id('bt_f_o7'), null, 'bt-dup-key-0000001'));
select tests.as_owner();
select is((select o.status::text || ':' || o.redeemed_count || ':' || coalesce(o.ends_at::text, 'null') || ':' ||
                  (o.starts_at > now() - interval '1 minute')::text || ':' || o.title || ':' || coalesce(o.pending_changes::text, 'null') || ':' ||
                  o.redemption_mode::text || ':' || o.check_method::text || ':' || o.created_by::text
           from public.offers o where o.id = (select (v ->> 'offer_id')::uuid from bt_r where k = 'dup1')),
          'draft:0:null:true:Offer bt_f_o7:null:staff_scan:offer_scan:' || tests.id('bt_cowner'),
          'A copy is a fresh draft of the live content: counters reset, no end date, no pending edit, same redemption method');
select is((select string_agg(ob.branch_id::text || '/' || ob.quantity || '/' || ob.redeemed_count, ',') from public.offer_branches ob
           where ob.offer_id = (select (v ->> 'offer_id')::uuid from bt_r where k = 'dup1')),
          tests.id('bt_c_a') || '/5/0', 'The copy runs at the source''s branches with their quantities and fresh counts');
select ok((select a.after ->> 'source_offer_id' = tests.id('bt_f_o7')::text from public.audit_log a
           where a.action = 'offer.duplicate' and a.entity_id = (select v ->> 'offer_id' from bt_r where k = 'dup1')),
          'Audit offer.duplicate names the source');
select tests.as_user(tests.id('bt_cowner'));
select is((select (x ->> 'offer_id') || ':' || (x ->> 'replayed') from (select public.duplicate_offer(tests.id('bt_f_o7'), null, 'bt-dup-key-0000001') x) y),
          (select (v ->> 'offer_id') || ':true' from bt_r where k = 'dup1'), 'A retry with the same key returns the same draft');
select throws_ok(format('select public.duplicate_offer(%L)', tests.id('bt_f_o7')),
                 'P0001', 'idempotency_key_required', 'A copy needs an idempotency key');
select throws_ok(format('select public.duplicate_offer(%L, null, %L)', tests.id('bt_f_o7'), 'short'),
                 'P0001', 'idempotency_key_required', 'A key shorter than 16 characters is refused');
select tests.as_user(tests.id('bt_cmgr'));
select throws_ok(format('select public.duplicate_offer(%L, null, %L)', tests.id('bt_f_o7'), 'bt-dup-key-0000001'),
                 'P0001', 'idempotency_conflict', 'Another user re-using the key gets idempotency_conflict');
select throws_ok(format('select public.duplicate_offer(%L, %L, %L)', tests.id('bt_f_o7'), array[tests.id('bt_c_b')], 'bt-dup-key-0000002'),
                 'P0001', 'not_allowed', 'A manager cannot copy to a branch outside their scope');
insert into bt_r values ('dup3', public.duplicate_offer(tests.id('bt_f_o3'), null, 'bt-dup-key-0000003'));
select tests.as_owner();
select is((select string_agg(ob.branch_id::text, ',') from public.offer_branches ob
           where ob.offer_id = (select (v ->> 'offer_id')::uuid from bt_r where k = 'dup3')),
          tests.id('bt_c_a')::text, 'A manager''s default copy keeps only the branches they manage');
select tests.as_user(tests.id('bt_c_staff_auth'));
select throws_ok(format('select public.duplicate_offer(%L, null, %L)', tests.id('bt_f_o7'), 'bt-dup-key-0000004'),
                 'P0001', 'not_allowed', 'Staff devices cannot copy offers');
select tests.as_owner();
update public.businesses set status = 'suspended' where id = tests.id('bt_pbiz');
select tests.as_user(tests.id('bt_powner'));
select throws_ok(format('select public.duplicate_offer(%L, null, %L)', tests.id('bt_p_live'), 'bt-dup-key-0000005'),
                 'P0001', 'business_inactive', 'A suspended business cannot copy offers');
select tests.as_owner();
update public.businesses set status = 'approved' where id = tests.id('bt_pbiz');
select count(public.svc_hit_rate_limit('duplicate_offer:user:' || tests.id('bt_cowner'), 30, 3600)) from generate_series(1, 30);
select tests.as_user(tests.id('bt_cowner'));
select throws_ok(format('select public.duplicate_offer(%L, null, %L)', tests.id('bt_f_o7'), 'bt-dup-key-0000006'),
                 'P0001', 'rate_limited', 'More than 30 copies an hour is rate_limited');
select tests.as_owner();

-- ============================================================
-- F4. submit_live_edit (BP-39, BA-20 end; Part 2 §9.13; R14)
-- ============================================================
select tests.make_offer('bt_l_sched', p_status => 'scheduled', p_starts => now() + interval '1 day',
                        p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
select tests.make_offer('bt_l_sched2', p_status => 'scheduled', p_starts => now() + interval '2 days',
                        p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
select tests.make_offer('bt_l_live', p_qty => 10, p_branches => array['bt_c_a', 'bt_c_b'], p_business => 'bt_cbiz');
update public.offers set redeemed_count = 4 where id = tests.id('bt_l_live');
select tests.make_offer('bt_l_pb', p_mode => 'per_branch', p_branch_qty => 5, p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
update public.offer_branches set redeemed_count = 3 where offer_id = tests.id('bt_l_pb');
select tests.as_user(tests.id('bt_cowner'));
select is((select (x ->> 'status') || ':' || (x ->> 'status_changed') || ':' || (x -> 'applied' ->> 0) || ':' || (x ->> 'business_id')
           from (select public.submit_live_edit(tests.id('bt_l_sched'), '{"end_now": true}', null) x) y),
          'ended:true:end_now:' || tests.id('bt_cbiz'), 'End now works on a scheduled offer (no ends_after_start violation)');
select tests.as_owner();
select ok((select o.status = 'ended' and o.ends_at > o.starts_at from public.offers o where o.id = tests.id('bt_l_sched')),
          'The ended scheduled offer keeps ends_at after starts_at');
select tests.as_user(tests.id('bt_cowner'));
select is(public.submit_live_edit(tests.id('bt_l_sched'), '{"end_now": true}', null) ->> 'status_changed', 'false',
          'Ending an ended offer again is a no-op');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"end_now": "yes"}'),
                 'P0001', 'validation_failed', 'end_now must be a boolean');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"cooldown_minutes": "x"}'),
                 'P0001', 'validation_failed', 'A bad cast is validation_failed, never a raw 22P02');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"total_limit": 3}'),
                 'P0001', 'below_redeemed', 'total_limit below the redeemed count is below_redeemed');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_pb'),
                        jsonb_build_object('branch_limits', jsonb_build_array(jsonb_build_object('branch_id', tests.id('bt_c_a'), 'quantity', 2)))),
                 'P0001', 'below_redeemed', 'A branch quantity below its redeemed count is below_redeemed (not a raw 23514)');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_sched2'),
                        jsonb_build_object('ends_at', now() + interval '1 day')),
                 'P0001', 'ends_before_start', 'ends_at before starts_at is ends_before_start');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'),
                        jsonb_build_object('ends_at', now() - interval '1 day')),
                 'P0001', 'ends_in_past', 'ends_at in the past is ends_in_past');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"valid_slots": [{"days": ["mon"], "from": "9am"}]}'),
                 'P0001', 'validation_failed', 'Malformed valid_slots are validation_failed');
select ok(tests.bt_err(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"check_method": "till_code"}'))
            like 'validation_failed %till_code%',
          'Switching to till_code without a code is validation_failed now, not at approval');
select ok(tests.bt_err(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"redemption_mode": "code"}'))
            like 'validation_failed %redemption_mode%',
          'redemption_mode code with a swipe method is validation_failed');
select is((select (x ->> 'status') || ':' || (x ->> 'status_changed') || ':' || (x -> 'applied' ->> 0) || ':' || (x -> 'stock' ->> 'left')
           from (select public.submit_live_edit(tests.id('bt_l_live'), '{"total_quantity": 4}', null) x) y),
          'sold_out:true:total_quantity:0', 'Reducing the quantity to the redeemed count sells the offer out (with stock)');
select is((select (x ->> 'status') || ':' || (x -> 'stock' ->> 'left')
           from (select public.submit_live_edit(tests.id('bt_l_live'), '{"total_quantity": 12}', null) x) y),
          'live:8', 'Raising it again returns the offer to live');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{}'),
                 'P0001', 'no_changes', 'An empty edit is no_changes');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"status": "live"}'),
                 'P0001', 'field_not_editable', 'Workflow fields are not editable');
select ok(tests.bt_err(format('select public.submit_live_edit(%L, %L, 999)', tests.id('bt_l_live'), '{"total_quantity": 11}'))
            like 'version_conflict {"current_version": %',
          'A stale version is version_conflict with the current version');
select is((select (x -> 'pending_review' ->> 0) || ':' || (x ->> 'status') || ':' || jsonb_array_length(x -> 'applied')
           from (select public.submit_live_edit(tests.id('bt_l_live'), '{"title": "A better offer title"}', null) x) y),
          'title:live:0', 'A content edit goes to review while the live version keeps running');
select tests.as_owner();
select is((select o.pending_changes ->> 'title' || ':' || o.title from public.offers o where o.id = tests.id('bt_l_live')),
          'A better offer title:Offer bt_l_live', 'The pending edit is stored; the live title is unchanged');
select tests.as_user(tests.id('bt_c_staff_auth'));
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_pb'), '{"end_now": true}'),
                 'P0001', 'not_allowed', 'Staff devices can never edit or end offers');
select tests.as_user(tests.id('bt_cmgr'));
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('bt_l_live'), '{"total_quantity": 11}'),
                 'P0001', 'not_allowed', 'A manager cannot edit an offer outside their scope');
select throws_ok(format('select public.submit_live_edit(%L, %L, null)', tests.id('offer'), '{"total_quantity": 11}'),
                 'P0001', 'not_found', 'An offer of another business is not_found');
select tests.as_owner();

-- ============================================================
-- P. Page loaders (Part 1 §5.6; STU-39, STU-40, STU-71)
-- ============================================================
select tests.make_offer('bt_pg_o1', p_branches => array['bt_c_a', 'bt_c_b'], p_business => 'bt_cbiz');
select tests.make_offer('bt_pg_18', p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
update public.offers set age_18_plus = true where id = tests.id('bt_pg_18');
select tests.make_offer('bt_pg_draft', p_branches => array['bt_c_a'], p_business => 'bt_cbiz', p_status => 'draft');
select tests.make_offer('bt_pg_code', p_method => 'till_code', p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
with t as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, status)
           values (tests.id('bt_cbiz'), 'BT page card', 8, 'Free flat white', 'live') returning id)
select tests.put('bt_pg_tpl', id) from t;
insert into public.punch_cards (template_id, business_id, user_id, stamps_count)
values (tests.id('bt_pg_tpl'), tests.id('bt_cbiz'), tests.id('student'), 3);
insert into public.follows (user_id, business_id) values (tests.id('student'), tests.id('bt_cbiz'));
select tests.as_anon();
insert into bt_r values ('pg_brand', public.get_brand_page(' BT-Coffee '));
insert into bt_r values ('pg_branch', public.get_branch_page('bt-coffee', 'NORTH'));
insert into bt_r values ('pg_detail', public.get_offer_detail(tests.id('bt_pg_o1'), tests.id('bt_c_a')));
insert into bt_r values ('pg_code', public.get_offer_detail(tests.id('bt_pg_code')));
select is((select (v -> 'brand' ->> 'slug') || ':' || (v ->> 'single_location') || ':' || jsonb_array_length(v -> 'branches') from bt_r where k = 'pg_brand'),
          'bt-coffee:false:2', 'Brand page (anon, case-insensitive slug) lists the active branches only');
select ok((select v -> 'offers' @> jsonb_build_array(jsonb_build_object('id', tests.id('bt_pg_o1'), 'redemption_mode', 'both'))
                  and not (v -> 'offers' @> jsonb_build_array(jsonb_build_object('id', tests.id('bt_pg_18'))))
                  and not (v -> 'offers' @> jsonb_build_array(jsonb_build_object('id', tests.id('bt_pg_draft'))))
           from bt_r where k = 'pg_brand'),
          'Brand page offers: live offers with redemption_mode; 18+ hidden from guests; drafts never shown');
select is((select count(*)::int from bt_r r, lateral tests.bt_keys(r.v) key
           where r.k in ('pg_brand', 'pg_branch', 'pg_detail', 'pg_code') and key in ('till_code', 'url', 'pending_changes', 'url_template')), 0,
          'Page loaders never return till_code, url, pending_changes or url_template');
select is((select (v -> 'branch' ->> 'slug') || ':' || (v ->> 'events') || ':' ||
                  (v -> 'offers' @> jsonb_build_array(jsonb_build_object('id', tests.id('bt_pg_o1'))))::text from bt_r where k = 'pg_branch'),
          'north:[]:true', 'Branch page: case-insensitive slugs, offers valid here, events empty while events_tab is off');
select is((select (v -> 'offer' ->> 'id') || ':' || (v -> 'state' ->> 'blocked_reason') || ':' || (v ->> 'branch_id') from bt_r where k = 'pg_detail'),
          tests.id('bt_pg_o1') || ':sign_in_required:' || tests.id('bt_c_a'),
          'The deal page returns an offer to guests with sign_in_required');
select throws_ok(format('select public.get_offer_detail(%L, %L)', tests.id('bt_pg_18'), tests.id('bt_c_a')),
                 'P0001', 'not_found', 'An 18+ deal page is not_found for guests (D60 DOB gate, STU-39; review fix)');
select is((select (v -> 'offer' ->> 'redemption_mode') || ':' || (v -> 'offer' ->> 'has_code') from bt_r where k = 'pg_code'),
          'code:true', 'Offer detail carries redemption_mode and has_code without the code itself');
select throws_ok(format('select public.get_offer_detail(%L)', tests.id('bt_pg_draft')),
                 'P0001', 'not_found', 'A draft offer is not_found');
select throws_ok($$select public.get_brand_page('bt-no-such-brand')$$, 'P0001', 'not_found', 'An unknown brand is not_found');
select throws_ok($$select public.get_branch_page('bt-coffee', 'west')$$, 'P0001', 'not_found', 'A pending branch has no public page');
select tests.as_user(tests.id('student'));
insert into bt_r values ('pg_brand_st', public.get_brand_page('bt-coffee'));
select is((select (v -> 'follow' ->> 'brand') from bt_r where k = 'pg_brand_st'), 'true', 'follow.brand reflects the student''s follow');
select is((select c -> 'my_card' ->> 'stamps' from bt_r, jsonb_array_elements(v -> 'punch_cards') c
           where k = 'pg_brand_st' and c ->> 'template_id' = tests.id('bt_pg_tpl')::text), '3',
          'Punch cards show the student''s own progress');
select tests.as_owner();

-- ============================================================
-- G4. admin_mark_owner_verified (ADM-27; integration §9.4)
-- ============================================================
insert into bt_r values ('ver_u2', to_jsonb((select version from public.businesses where id = tests.id('bt_u2'))));
select tests.as_user(tests.id('bt_sales'), 'aal1');
select throws_ok(format('select public.admin_mark_owner_verified(%L, %L, %L)', tests.id('bt_u2'), 'phone_callback', 'Called the shop'),
                 'P0001', 'not_allowed', 'Sales without MFA (aal1) cannot mark ownership verified');
select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok(format('select public.admin_mark_owner_verified(%L, %L, %L)', tests.id('bt_u2'), 'phone_callback', 'Called the shop'),
                 'P0001', 'not_allowed', 'A moderator cannot mark ownership verified');
select tests.as_user(tests.id('bt_claim2'), 'aal2');
select throws_ok(format('select public.admin_mark_owner_verified(%L, %L, %L)', tests.id('bt_u2'), 'phone_callback', 'Called the shop'),
                 'P0001', 'not_allowed', 'The owner cannot clear their own ownership check');
select tests.as_user(tests.id('bt_sales'), 'aal2');
select throws_ok(format('select public.admin_mark_owner_verified(%L, %L, %L)', tests.id('bt_u2'), 'email', 'Called the shop'),
                 'P0001', 'validation_failed', 'An unknown method is validation_failed');
select throws_ok(format('select public.admin_mark_owner_verified(%L, %L, %L)', tests.id('bt_u2'), 'phone_callback', ' ok '),
                 'P0001', 'reason_required', 'A reason of at least 3 characters is required');
select throws_ok(format('select public.admin_mark_owner_verified(%L, %L, %L)', gen_random_uuid(), 'phone_callback', 'Called the shop'),
                 'P0001', 'not_found', 'An unknown business is not_found');
select is(public.admin_mark_owner_verified(tests.id('bt_u2'), 'phone_callback', 'Called the shop on its listed number') ->> 'changed', 'true',
          'Sales (aal2) clears the ownership check');
select tests.as_owner();
select is((select b.ownership_check_required::text || ':' || coalesce(b.ownership_check_reason, 'null') || ':' ||
                  (b.version = (select (v #>> '{}')::int from bt_r where k = 'ver_u2'))::text
           from public.businesses b where b.id = tests.id('bt_u2')),
          'false:null:true', 'The flag and reason are cleared through the protect trigger, without a version bump');
select ok((select a.actor_id = tests.id('bt_sales') and a.actor_type = 'admin' and a.after = '{"method": "phone_callback"}'::jsonb
                  and a.reason = 'Called the shop on its listed number'
           from public.audit_log a where a.action = 'admin.owner_verified' and a.entity_id = tests.id('bt_u2')::text),
          'Audit admin.owner_verified records the method and reason only');
select tests.as_user(tests.id('bt_sales'), 'aal2');
select is(public.admin_mark_owner_verified(tests.id('bt_u2'), 'phone_callback', 'Called the shop again') ->> 'changed', 'false',
          'Marking an unflagged business is a no-op');
select tests.as_owner();
select is((select count(*)::int from public.audit_log where action = 'admin.owner_verified' and entity_id = tests.id('bt_u2')::text), 1,
          'The no-op writes no audit row');

-- Restore transaction-local state the RPCs above set (stuco.* GUCs), so later sections start clean.
select set_config('stuco.actor_type', '', true), set_config('stuco.change_reason', '', true),
       set_config('stuco.change_source', '', true);
select tests.as_owner();

-- ==== 13_admin_city_ops ====
-- section: 13_admin_city_ops tests: 135
-- Stage G cluster admin-city-ops (integration §3.3 body; the integrator adds begin/plan/make_world/finish).
-- Covers: audit request id (OQ-GAP-48), P1b gates (INF-48, ADM-47; R1), city launch date + schedule
-- shifts + refund flags (ADM-31, D28), revalidation tags (Appendix A2), restore (ADM-07), owner
-- recovery (ADM-76), fraud-flags view + merged job (R3), admin data export + retention + orphan
-- case photos (INF-20, §9.5). Fixtures are prefixed aco_; world rows are read, never changed.

-- ============================================================
-- Fixtures (as the migration owner)
-- ============================================================
create temp table aco_detail (k text primary key, v text) on commit drop;
grant select on aco_detail to anon, authenticated, service_role;

select tests.put('aco_sales', tests.new_user('aco.sales@example.test'));
select tests.put('aco_support', tests.new_user('aco.support@example.test'));
select tests.put('aco_finance', tests.new_user('aco.finance@example.test'));
insert into public.admin_users (user_id, role) values
  (tests.id('aco_sales'), 'sales'), (tests.id('aco_support'), 'support'), (tests.id('aco_finance'), 'finance');

-- Pre-launch city 30 days out (the insert seeds its launch history), a live city past its
-- Guarantee deadline and a pre-launch city whose Guarantee was already checked.
with c as (insert into public.cities (slug, name, status, launch_at)
           values ('aco-city', 'Aco City', 'pre_launch', pg_catalog.date_trunc('second', now()) + interval '30 days')
           returning id)
select tests.put('aco_city', id) from c;
with c as (insert into public.cities (slug, name, status, launch_at, guarantee_deadline)
           values ('aco-live', 'Aco Live', 'live', now() - interval '8 months', now() - interval '1 day')
           returning id)
select tests.put('aco_live', id) from c;
with c as (insert into public.cities (slug, name, status, launch_at, guarantee_applied_at)
           values ('aco-gcity', 'Aco G City', 'pre_launch', now() + interval '10 days', now())
           returning id)
select tests.put('aco_gcity', id) from c;

-- Businesses in aco_city: FP with a renewal schedule, FP without (paid 70 days ago), Pro, cancelled FP.
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, home_city_id) values
  ('Aco FP One', 'aco-fp-one', 'approved', 'founding_partner', true, tests.id('aco_city')) returning id)
select tests.put('aco_fp1', id) from b;
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, home_city_id) values
  ('Aco FP Two', 'aco-fp-two', 'approved', 'founding_partner', true, tests.id('aco_city')) returning id)
select tests.put('aco_fp2', id) from b;
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id) values
  ('Aco Pro', 'aco-pro', 'approved', 'pro', tests.id('aco_city')) returning id)
select tests.put('aco_pro', id) from b;
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, home_city_id) values
  ('Aco Cancelled', 'aco-cancelled', 'approved', 'founding_partner', true, tests.id('aco_city')) returning id)
select tests.put('aco_fpx', id) from b;

with s as (insert into public.subscriptions (business_id, plan, status, stripe_schedule_id, year1_start_at, year1_end_at,
                                             current_period_start, current_period_end, published_launch_at_purchase)
  select tests.id('aco_fp1'), 'founding_partner', 'active', 'sub_sched_ACO1', c.launch_at, c.launch_at + interval '12 months',
         c.launch_at, c.launch_at + interval '12 months', c.launch_at
  from public.cities c where c.id = tests.id('aco_city') returning id)
select tests.put('aco_sub1', id) from s;
with s as (insert into public.subscriptions (business_id, plan, status, year1_start_at, year1_end_at,
                                             current_period_start, current_period_end, published_launch_at_purchase)
  select tests.id('aco_fp2'), 'founding_partner', 'active', c.launch_at, c.launch_at + interval '12 months',
         c.launch_at, c.launch_at + interval '12 months', now() - interval '70 days'
  from public.cities c where c.id = tests.id('aco_city') returning id)
select tests.put('aco_sub2', id) from s;
with s as (insert into public.subscriptions (business_id, plan, status, current_period_start, current_period_end)
  values (tests.id('aco_pro'), 'pro', 'active', now() - interval '1 day', now() + interval '29 days') returning id)
select tests.put('aco_sub_pro', id) from s;
with s as (insert into public.subscriptions (business_id, plan, status, year1_start_at, year1_end_at, published_launch_at_purchase)
  select tests.id('aco_fpx'), 'founding_partner', 'cancelled', c.launch_at, c.launch_at + interval '12 months', c.launch_at
  from public.cities c where c.id = tests.id('aco_city') returning id)
select tests.put('aco_sub_x', id) from s;

-- Partner for the P1b budget job and the sign-up spike.
with p as (insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
           values ('Aco Society', 'society', tests.id('city'), 'ACOSOC', 'active', 'aco.soc@example.test', true) returning id)
select tests.put('aco_partner', id) from p;

-- ============================================================
-- A. Audit request id (founder §4, OQ-GAP-48)
-- ============================================================
select set_config('request.headers', '{"x-request-id":"not-a-uuid"}', true);
update public.cities set name = 'Aco City A' where id = tests.id('aco_city');
select is((select request_id from public.audit_log where entity = 'public.cities' and entity_id = tests.id('aco_city')::text
           order by id desc limit 1), null, 'A non-UUID x-request-id header is never stored in audit_log');
select set_config('request.headers', '{"x-request-id":"7F3C2A10-1B2C-4D5E-8F90-ABCDEF012345"}', true);
update public.cities set name = 'Aco City B' where id = tests.id('aco_city');
select is((select request_id from public.audit_log where entity = 'public.cities' and entity_id = tests.id('aco_city')::text
           order by id desc limit 1), '7f3c2a10-1b2c-4d5e-8f90-abcdef012345', 'A UUID x-request-id is stored lower-cased');
select set_config('request.headers', '', true);
update public.cities set name = 'Aco City' where id = tests.id('aco_city');
select is((select request_id from public.audit_log where entity = 'public.cities' and entity_id = tests.id('aco_city')::text
           order by id desc limit 1), null, 'No request headers: request_id is null');
select throws_ok($$insert into public.audit_log (actor_type, action, entity, request_id)
                   values ('system', 'aco.test', 'public.cities', 'someone@example.test')$$,
                 '23514', null, 'audit_log_request_id_uuid rejects a non-UUID request_id written directly');
select is((select convalidated::text || ':' || has_function_privilege('anon', 'private.current_request_id()', 'execute')::text
                  || ':' || has_function_privilege('authenticated', 'private.current_request_id()', 'execute')::text
           from pg_constraint where conname = 'audit_log_request_id_uuid' and conrelid = 'public.audit_log'::regclass),
          'false:false:false', 'The request-id CHECK is NOT VALID and current_request_id is not executable by clients');

-- ============================================================
-- B. P1b gates (OQ-SCOPE-23, R1)
-- ============================================================
select is((select count(*)::int from public.feature_flags
           where key in ('partner_budget_expiry', 'guarantee_automation') and not enabled and description like '%(P1b)%'),
          2, 'Both P1b job flags are seeded off with (P1b) descriptions');

with e as (insert into public.partner_earnings (partner_id, city_id, kind, amount_minor, status, held_reason, hold_until)
           values (tests.id('aco_partner'), tests.id('city'), 'adjustment', 5, 'held', 'budget', now() - interval '13 months')
           returning id)
select tests.put('aco_earn', id) from e;
select is(private.job_partner_budget_expiry(), '{"skipped":true,"reason":"flag_off"}'::jsonb,
          'job_partner_budget_expiry is a no-op while partner_budget_expiry is off');
select is((select status::text from public.partner_earnings where id = tests.id('aco_earn')), 'held',
          'With the flag off the 13-month-old budget-queued earning stays held');
update public.feature_flags set enabled = true where key = 'partner_budget_expiry';
insert into aco_detail select 'budget_on', private.job_partner_budget_expiry()::text;
select is((select (select (v::jsonb ->> 'earnings_converted')::int from aco_detail where k = 'budget_on') >= 1
                  and (select status::text from public.partner_earnings where id = tests.id('aco_earn')) = 'expired_converted'
                  and (select priority_noncash_reward from public.partners where id = tests.id('aco_partner'))),
          true, 'With the flag on the job converts the old earning and flags the partner (as before)');
update public.feature_flags set enabled = false where key = 'partner_budget_expiry';

select is(private.job_guarantee_check(), '{"skipped":true,"reason":"flag_off"}'::jsonb,
          'job_guarantee_check is a no-op while guarantee_automation is off');
select is((select (c.guarantee_applied_at is null)::text || ':'
                  || (select count(*) from public.audit_log a where a.action = 'guarantee.checked' and a.entity_id = c.id::text)::text
           from public.cities c where c.id = tests.id('aco_live')),
          'true:0', 'With the flag off a live city past its deadline is not checked and no audit row is written');
select is((select count(*)::int from cron.job
           where (jobname = 'stuco_partner_budget_expiry' and schedule = '30 4 * * *')
              or (jobname = 'stuco_guarantee_check' and schedule = '10 3 * * *')),
          2, 'Both P1b jobs stay scheduled');

-- ============================================================
-- C. City launch date (ADM-31, D28)
-- ============================================================
select is(has_function_privilege('authenticated', 'public.admin_set_city_launch_date(uuid,timestamptz,text)', 'execute')
          and not has_function_privilege('anon', 'public.admin_set_city_launch_date(uuid,timestamptz,text)', 'execute'),
          true, 'admin_set_city_launch_date is executable by authenticated, not anon');
select is((select string_agg(r || ':' || has_function_privilege(r, f, 'execute')::text, ',' order by f, r)
           from unnest(array['anon', 'authenticated', 'service_role']) r,
                unnest(array['public.svc_pending_schedule_shifts(uuid,integer)', 'public.svc_finish_schedule_shift(bigint,text,text,integer)']) f),
          'anon:false,authenticated:false,service_role:true,anon:false,authenticated:false,service_role:true',
          'The schedule-shift service functions are service_role only');
select is((select c.relrowsecurity::text || ':' || string_agg(p.polcmd::text, ',')
           from pg_class c join pg_policy p on p.polrelid = c.oid
           where c.oid = 'public.fp_refund_eligibility'::regclass group by c.relrowsecurity),
          'true:r', 'fp_refund_eligibility has RLS with a single SELECT policy (no client writes)');
select is((select string_agg(r || ':' || p || ':' || has_table_privilege(r, 'public.fp_refund_eligibility', p)::text, ',' order by r, p)
           from unnest(array['anon', 'authenticated']) r, unnest(array['insert', 'select']) p),
          'anon:insert:false,anon:select:false,authenticated:insert:false,authenticated:select:true',
          'fp_refund_eligibility: anon has nothing, authenticated may only select');

select tests.as_user(tests.id('admin'), 'aal2');
select throws_ok(format('insert into public.fp_refund_eligibility (subscription_id, business_id, city_id, published_launch_at_purchase,
                          launch_at, window_opens_at, window_closes_at) values (%L, %L, %L, now(), now(), now(), now() + interval ''1 day'')',
                        tests.id('aco_sub1'), tests.id('aco_fp1'), tests.id('aco_city')),
                 '42501', null, 'Even a super_admin cannot write fp_refund_eligibility directly');
select throws_ok(format('update public.cities set launch_at = now() + interval ''90 days'' where id = %L', tests.id('aco_city')),
                 'P0001', 'not_allowed', 'A direct update of cities.launch_at is refused');
select throws_ok(format($$update public.cities set published_launch_history = '[]'::jsonb where id = %L$$, tests.id('aco_city')),
                 'P0001', 'not_allowed', 'A direct update of published_launch_history is refused');
select lives_ok(format('update public.cities set guarantee_deadline = null where id = %L', tests.id('aco_city')),
                'Other city columns (guarantee_deadline) can still be updated directly');
select tests.as_owner();

select is((select jsonb_array_length(published_launch_history)::text || ':'
                  || (published_launch_history -> 0 ->> 'launch_at' = to_char(launch_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))::text
           from public.cities where id = tests.id('aco_city')),
          '1:true', 'Inserting a city with a launch date seeds a one-entry history');

select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok(format('select public.admin_set_city_launch_date(%L, now() + interval ''100 days'', ''Delay'')', tests.id('aco_city')),
                 'P0001', 'not_allowed', 'A moderator cannot move a launch date');
select tests.as_user(tests.id('admin'), 'aal1');
select throws_ok(format('select public.admin_set_city_launch_date(%L, now() + interval ''100 days'', ''Delay'')', tests.id('aco_city')),
                 'P0001', 'not_allowed', 'A super_admin without MFA (aal1) cannot move a launch date');
select tests.as_user(tests.id('aco_sales'), 'aal2');
select throws_ok(format('select public.admin_set_city_launch_date(%L, now() + interval ''100 days'', ''  '')', tests.id('aco_city')),
                 'P0001', 'reason_required', 'A reason is required');
select throws_ok(format('select public.admin_set_city_launch_date(%L, now() - interval ''1 day'', ''Delay'')', tests.id('aco_city')),
                 'P0001', 'validation_failed', 'A launch date in the past is refused');
select throws_ok(format('select public.admin_set_city_launch_date(%L, now() + interval ''4 years'', ''Delay'')', tests.id('aco_city')),
                 'P0001', 'validation_failed', 'A launch date more than 3 years out is refused');
select throws_ok(format('select public.admin_set_city_launch_date(%L, null, ''Delay'')', tests.id('aco_city')),
                 'P0001', 'validation_failed', 'A missing launch date is refused');
select throws_ok('select public.admin_set_city_launch_date(gen_random_uuid(), now() + interval ''100 days'', ''Delay'')',
                 'P0001', 'not_found', 'An unknown city is not_found');
select throws_ok(format('select public.admin_set_city_launch_date(%L, now() + interval ''100 days'', ''Delay'')', tests.id('aco_live')),
                 'P0001', 'not_allowed', 'A live city''s launch date cannot be moved');
select throws_ok(format('select public.admin_set_city_launch_date(%L, now() + interval ''100 days'', ''Delay'')', tests.id('aco_gcity')),
                 'P0001', 'not_allowed', 'A city whose Guarantee was checked cannot be moved');

-- Move +75 days as sales (aal2), with an upper-case request id.
select tests.as_owner();
insert into aco_detail
select 'L0', launch_at::text from public.cities where id = tests.id('aco_city');
select set_config('request.headers', '{"x-request-id":"0A1B2C3D-4E5F-4A6B-8C7D-9E0F1A2B3C4D"}', true);
select tests.as_user(tests.id('aco_sales'), 'aal2');
select is((select (r ->> 'changed') || ':' || (r ->> 'subscriptions_shifted') || ':' || (r ->> 'schedule_shifts_queued')
                  || ':' || (r ->> 'refund_flags_raised') || ':' || (r ->> 'refund_flags_cleared') || ':' || (r -> 'revalidate_tags')::text
           from (select public.admin_set_city_launch_date(tests.id('aco_city'),
                          (select v::timestamptz + interval '75 days' from aco_detail where k = 'L0'), 'Building works delayed') as r) x),
          'true:2:1:2:0:["city:aco-city"]', 'Moving the date shifts both FP Year 1s, queues one schedule and raises two refund flags');
select tests.as_owner();
select set_config('request.headers', '', true);
insert into aco_detail select 'L1', (v::timestamptz + interval '75 days')::text from aco_detail where k = 'L0';

select is((select (s.year1_start_at = l1.t and s.year1_end_at = l1.t + interval '12 months'
                   and s.current_period_start = l1.t and s.current_period_end = l1.t + interval '12 months'
                   and s.published_launch_at_purchase = l0.t)::text
           from public.subscriptions s,
                (select v::timestamptz as t from aco_detail where k = 'L1') l1,
                (select v::timestamptz as t from aco_detail where k = 'L0') l0
           where s.id = tests.id('aco_sub1')),
          'true', 'Year 1 and the current period move; the purchase snapshot never changes');
select is((select (x.year1_start_at = l0.t and x.year1_end_at = l0.t + interval '12 months'
                   and p.current_period_start = now() - interval '1 day' and p.year1_start_at is null)::text
           from public.subscriptions x, public.subscriptions p, (select v::timestamptz as t from aco_detail where k = 'L0') l0
           where x.id = tests.id('aco_sub_x') and p.id = tests.id('aco_sub_pro')),
          'true', 'Pro and cancelled subscriptions are untouched');
select is((select (c.launch_at = l1.t and c.guarantee_deadline = l1.t + interval '6 months')::text
           from public.cities c, (select v::timestamptz as t from aco_detail where k = 'L1') l1 where c.id = tests.id('aco_city')),
          'true', 'launch_at moves; an unset Guarantee deadline becomes launch + guarantee.months');
select is((select jsonb_array_length(c.published_launch_history)::text || ':'
                  || (select string_agg(k, ',' order by k) from jsonb_object_keys(c.published_launch_history -> -1) k) || ':'
                  || (c.published_launch_history -> -1 ->> 'launch_at' = to_char(c.launch_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))::text
                  || ':' || (c.published_launch_history -> -1 ->> 'published_at' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$')::text
           from public.cities c where c.id = tests.id('aco_city')),
          '2:launch_at,published_at:true:true', 'The public history gains a dates-only entry with Z timestamps');
select is((select q.status || ':' || q.attempts || ':' || q.stripe_schedule_id || ':' || q.generation from private.billing_schedule_shifts q
           where q.subscription_id = tests.id('aco_sub1')), 'pending:0:sub_sched_ACO1:0', 'One pending schedule move is queued (generation 0)');
select is((select count(*)::int from private.billing_schedule_shifts where subscription_id = tests.id('aco_sub2')), 0,
          'A subscription without a renewal schedule is shifted but not queued');
select tests.as_service();
select is((select (p.target_start_at = s.year1_end_at)::text || ':' || p.stripe_schedule_id
           from public.svc_pending_schedule_shifts(tests.id('aco_city')) p join public.subscriptions s on s.id = p.subscription_id),
          'true:sub_sched_ACO1', 'svc_pending_schedule_shifts returns the target read from year1_end_at');
select tests.as_owner();
select is((select (f.window_opens_at = l0.t + interval '60 days' and f.window_closes_at = l1.t + interval '14 days'
                   and f.launch_at = l1.t and f.cleared_at is null)::text
           from public.fp_refund_eligibility f,
                (select v::timestamptz as t from aco_detail where k = 'L1') l1,
                (select v::timestamptz as t from aco_detail where k = 'L0') l0
           where f.subscription_id = tests.id('aco_sub1')),
          'true', 'Refund window opens at purchase + 60 days and closes at the new launch + 14 days');
select is((select a.actor_id::text || ':' || a.reason || ':' || a.request_id || ':' || (a.after ->> 'subscriptions_shifted')
                  || ':' || (a.after ->> 'refund_flags_raised')
           from public.audit_log a where a.action = 'city.launch_date_set' and a.entity_id = tests.id('aco_city')::text),
          tests.id('aco_sales')::text || ':Building works delayed:0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d:2:2',
          'One city.launch_date_set audit row with actor, reason, counts and the lower-cased request id');

select tests.as_user(tests.id('aco_finance'), 'aal2');
select is((select count(*)::int from public.fp_refund_eligibility where city_id = tests.id('aco_city')), 2,
          'Finance (aal2) can read the refund-eligibility list');
select tests.as_user(tests.id('owner'), 'aal1');
select is((select count(*)::int from public.fp_refund_eligibility), 0, 'A business owner reads no refund-eligibility rows');

-- Move back to L0 + 10 days as super_admin: the not-yet-open flag clears, the open one stays.
select tests.as_user(tests.id('admin'), 'aal2');
select is((select (r ->> 'refund_flags_raised') || ':' || (r ->> 'refund_flags_cleared') || ':' || (r ->> 'schedule_shifts_queued')
           from (select public.admin_set_city_launch_date(tests.id('aco_city'),
                          (select v::timestamptz + interval '10 days' from aco_detail where k = 'L0'), 'Works finished early') as r) x),
          '1:1:1', 'Moving back clears the not-yet-open flag, re-raises the open one and re-queues the schedule');
select tests.as_owner();
insert into aco_detail select 'L2', (v::timestamptz + interval '10 days')::text from aco_detail where k = 'L0';
select is((select string_agg((f.cleared_at is not null)::text || '/' || (f.launch_at = l2.t)::text || '/'
                             || (f.window_closes_at = l2.t + interval '14 days')::text, ',' order by f.subscription_id = tests.id('aco_sub1'))
           from public.fp_refund_eligibility f, (select v::timestamptz as t from aco_detail where k = 'L2') l2
           where f.city_id = tests.id('aco_city')),
          'false/true/true,true/false/false', 'An opened window stays and follows the launch; a not-yet-open one is cleared');
select is((select (c.guarantee_deadline = l1.t + interval '6 months' + (l2.t - l1.t))::text
           from public.cities c, (select v::timestamptz as t from aco_detail where k = 'L1') l1,
                (select v::timestamptz as t from aco_detail where k = 'L2') l2
           where c.id = tests.id('aco_city')),
          'true', 'A set Guarantee deadline is shifted by the same delta');

-- Same date again: no-op, re-queues failed moves, no new audit row.
update private.billing_schedule_shifts set status = 'failed', attempts = 5 where subscription_id = tests.id('aco_sub1');
select tests.as_user(tests.id('aco_sales'), 'aal2');
select is((select (r ->> 'changed') || ':' || (r ->> 'schedule_shifts_queued') || ':' || (r ->> 'subscriptions_shifted')
           from (select public.admin_set_city_launch_date(tests.id('aco_city'),
                          (select v::timestamptz from aco_detail where k = 'L2'), 'Retry Stripe') as r) x),
          'false:1:0', 'The same date again is a no-op that re-queues failed schedule moves');
select tests.as_owner();
select is((select (select count(*) from public.audit_log a where a.action = 'city.launch_date_set'
                     and a.entity_id = tests.id('aco_city')::text)::text || ':' || q.status || ':' || q.attempts || ':' || q.generation
           from private.billing_schedule_shifts q where q.subscription_id = tests.id('aco_sub1')),
          '2:pending:0:2', 'The no-op writes no audit row and resets the failed move to pending; each re-queue (move back, same-date retry) bumps generation');

-- svc_finish_schedule_shift
insert into aco_detail select 'shift', id::text from private.billing_schedule_shifts where subscription_id = tests.id('aco_sub1');
select tests.as_service();
select public.svc_finish_schedule_shift((select v::bigint from aco_detail where k = 'shift'), 'failed', 'card_declined')
from generate_series(1, 4);
select is(public.svc_finish_schedule_shift((select v::bigint from aco_detail where k = 'shift'), 'failed', 'Stripe 500!'), 'failed',
          'The fifth failure parks the move as failed');
select tests.as_owner();
select is((select q.attempts || ':' || q.last_error_code || ':'
                  || (select count(*) from public.audit_log a where a.action = 'billing.schedule_shift_failed'
                        and a.entity_id = tests.id('aco_sub1')::text)
           from private.billing_schedule_shifts q where q.subscription_id = tests.id('aco_sub1')),
          '5:provider_error:1', 'Attempts counted, a free-text error scrubbed to provider_error, one billing.schedule_shift_failed audit row');
select tests.as_service();
select is(public.svc_finish_schedule_shift((select v::bigint from aco_detail where k = 'shift'), 'done'), 'failed',
          'A move that is no longer pending returns its status unchanged');
select throws_ok(format('select public.svc_finish_schedule_shift(%s, ''maybe'')', (select v from aco_detail where k = 'shift')),
                 'P0001', 'validation_failed', 'An unknown outcome is validation_failed');
select throws_ok('select public.svc_finish_schedule_shift(-1, ''done'')', 'P0001', 'not_found', 'An unknown move is not_found');
select tests.as_owner();
update private.billing_schedule_shifts set status = 'pending', attempts = 0 where subscription_id = tests.id('aco_sub1');
select tests.as_service();
select is(public.svc_finish_schedule_shift((select v::bigint from aco_detail where k = 'shift'), 'done'), 'done',
          'done is accepted for a pending move');
select is((select count(*)::int from public.svc_pending_schedule_shifts(tests.id('aco_city'))), 0,
          'Nothing is pending after done');
select tests.as_owner();
select is((select done_at is not null from private.billing_schedule_shifts where subscription_id = tests.id('aco_sub1')), true,
          'done stamps done_at');
select is(private.job_billing_schedule_shift(), '{"dispatched":false}'::jsonb,
          'The hourly job dispatches nothing when no move is pending');
select is((select schedule || ' ' || command from cron.job where jobname = 'stuco_billing_schedule_shift'),
          '25 * * * * select private.run_job(''billing_schedule_shift'')', 'billing_schedule_shift is scheduled hourly at :25');

-- ============================================================
-- D. Revalidation tags (Appendix A2, R16)
-- ============================================================
select is(private.revalidate_tags('offer', tests.id('offer')),
          (select array_agg(t order by t) from unnest(array['offer:' || tests.id('offer'), 'branch:' || tests.id('branch_a'),
                  'branch:' || tests.id('branch_b'), 'business:cafe-test', 'city:testcity']) t),
          'Offer tags: offer, its branches, its business and city');
select is(private.revalidate_tags('branch', tests.id('branch_a')),
          (select array_agg(t order by t) from unnest(array['branch:' || tests.id('branch_a'), 'business:cafe-test', 'city:testcity']) t),
          'Branch tags: branch, business and city');
select is(private.revalidate_tags('business', tests.id('biz')),
          (select array_agg(t order by t) from unnest(array['branch:' || tests.id('branch_a'), 'branch:' || tests.id('branch_b'),
                  'business:cafe-test', 'city:testcity']) t),
          'Business tags: every branch, business and city');
select is(private.revalidate_tags('city', tests.id('city')), array['city:testcity'], 'City tags: city slug only');
select is(private.revalidate_tags('offer', gen_random_uuid()) || private.revalidate_tags('nonsense', tests.id('offer')), '{}'::text[],
          'Unknown id or entity gives no tags');
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.svc_revalidate_tags(text,uuid)', 'execute')::text, ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r)
          || ',' || has_function_privilege('authenticated', 'private.revalidate_tags(text,uuid)', 'execute')::text,
          'anon:false,authenticated:false,service_role:true,false', 'svc_revalidate_tags is service-only; the private helper is revoked');

-- ============================================================
-- E. Restore an earlier version (ADM-07)
-- ============================================================
select tests.make_offer('aco_offer');
update public.offers set title = 'Aco changed title' where id = tests.id('aco_offer');
select tests.as_user(tests.id('moderator'), 'aal2');
select is((select (r ->> 'version') || ':' || (r ->> 'restored_from') || ':' || (r -> 'changed_fields')::text
           from (select public.admin_restore_version('offer', tests.id('aco_offer'), 1, 'Undo vandalism') as r) x),
          '3:1:["title"]', 'A moderator restores version 1 as a new version 3, writing only the changed field');
select tests.as_owner();
select is((select cv.source::text || ':' || ('title' = any (cv.changed_fields))::text || ':' || (cv.changed_by = tests.id('moderator'))::text
                  || ':' || o.title
           from public.content_versions cv join public.offers o on o.id = cv.entity_id
           where cv.entity = 'offer' and cv.entity_id = tests.id('aco_offer') and cv.version = 3),
          'admin:true:true:Offer aco_offer', 'The new version is an admin change and the old title is live again');
select is((select (a.after ->> 'restored_from') || ':' || (a.after ->> 'version') || ':' || (a.after -> 'fields')::text || ':' || a.reason
           from public.audit_log a where a.action = 'content.restore' and a.entity_id = tests.id('aco_offer')::text),
          '1:3:["title"]:Undo vandalism', 'A content.restore audit row records the restore');
select is((select count(*)::int from private.message_queue q
           where q.type_key = 'content.edited_by_stuco' and q.recipient_id = tests.id('owner')
             and q.payload ->> 'id' = tests.id('aco_offer')::text and (q.payload ->> 'version')::int = 3),
          1, 'The owner is told about the restore (major change, immediate)');
select tests.as_user(tests.id('moderator'), 'aal2');
select is((select (r -> 'revalidate_tags') ?& array['offer:' || tests.id('aco_offer'), 'business:cafe-test',
                                                     'branch:' || tests.id('branch_a'), 'city:testcity']
           from (select public.admin_restore_version('offer', tests.id('aco_offer'), 2, 'Put it back') as r) x),
          true, 'The result carries the revalidation tags');
select throws_ok(format('select public.admin_restore_version(''offer'', %L, 2, ''Again'')', tests.id('aco_offer')),
                 'P0001', 'no_changes', 'Restoring a version identical to the live row is no_changes');
select throws_ok(format('select public.admin_restore_version(''offer'', %L, 99, ''Again'')', tests.id('aco_offer')),
                 'P0001', 'version_not_found', 'An unknown version is version_not_found');
select throws_ok(format('select public.admin_restore_version(''venue'', %L, 1, ''Again'')', tests.id('aco_offer')),
                 'P0001', 'invalid_entity', 'An unknown entity is invalid_entity');
select throws_ok(format('select public.admin_restore_version(''offer'', %L, 1, '' x '')', tests.id('aco_offer')),
                 'P0001', 'reason_required', 'A reason of 3+ characters is required');
select tests.as_user(tests.id('moderator'), 'aal1');
select throws_ok(format('select public.admin_restore_version(''offer'', %L, 1, ''Again'')', tests.id('aco_offer')),
                 'P0001', 'not_allowed', 'A moderator without MFA cannot restore');
select tests.as_user(tests.id('aco_sales'), 'aal2');
select throws_ok(format('select public.admin_restore_version(''offer'', %L, 1, ''Again'')', tests.id('aco_offer')),
                 'P0001', 'not_allowed', 'Sales cannot restore offers');
select tests.as_user(tests.id('owner'), 'aal2');
select throws_ok(format('select public.admin_restore_version(''offer'', %L, 1, ''Again'')', tests.id('aco_offer')),
                 'P0001', 'not_allowed', 'A business owner cannot use the admin restore');
select tests.as_owner();
select tests.make_offer('aco_offer_del');
update public.offers set title = 'Aco deleted', deleted_at = now() where id = tests.id('aco_offer_del');
select tests.as_user(tests.id('admin'), 'aal2');
select throws_ok(format('select public.admin_restore_version(''offer'', %L, 1, ''Restore deleted'')', tests.id('aco_offer_del')),
                 'P0001', 'not_found', 'A soft-deleted row cannot be restored');
select tests.as_owner();

-- Sales restores a branch: name and location round-trip through the snapshot.
with b as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('biz2'), 'Aco Branch', 'aco-branch', '7 Aco St', 'Bath', 'BA1 7AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3610 51.3820)', 'active') returning id)
select tests.put('aco_branch', id) from b;
update public.branches set name = 'Aco Moved', location = 'SRID=4326;POINT(-2.3700 51.3900)' where id = tests.id('aco_branch');
select tests.as_user(tests.id('aco_sales'), 'aal2');
select is((select (r -> 'changed_fields') @> '["location","name"]'::jsonb
           from (select public.admin_restore_version('branch', tests.id('aco_branch'), 1, 'Wrong pin') as r) x),
          true, 'Sales may restore a branch');
select tests.as_owner();
select is((select b.name || ':' || extensions.st_astext(b.location::extensions.geometry) from public.branches b where b.id = tests.id('aco_branch')),
          'Aco Branch:POINT(-2.361 51.382)', 'The branch name and map location are restored');

-- ============================================================
-- F. Locked-out owner recovery (ADM-76)
-- ============================================================
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('Aco Recover', 'aco-recover', 'approved', 'free', tests.id('city')) returning id)
select tests.put('aco_rbiz', id) from b;
select tests.put('aco_rowner', tests.new_user('aco.lost@example.test'));
select tests.put('aco_rmanager', tests.new_user('aco.mgr@example.test'));
select tests.put('aco_radmin', tests.new_user('aco.adminowner@example.test'));
insert into public.business_users (user_id, full_name, email) values
  (tests.id('aco_rowner'), 'Lost Owner', 'aco.lost@example.test'),
  (tests.id('aco_rmanager'), 'Mgr', 'aco.mgr@example.test'),
  (tests.id('aco_radmin'), 'Admin Owner', 'aco.adminowner@example.test');
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at) values
  (tests.id('aco_rbiz'), tests.id('aco_rowner'), 'owner', true, now()),
  (tests.id('aco_rbiz'), tests.id('aco_rmanager'), 'manager', true, now()),
  (tests.id('aco_rbiz'), tests.id('aco_radmin'), 'owner', true, now());
insert into public.admin_users (user_id, role) values (tests.id('aco_radmin'), 'moderator');
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
values (gen_random_uuid(), tests.id('aco_rowner'), 'phone', 'totp', 'verified', now(), now());
insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at) values
  ('google-aco-1', tests.id('aco_rowner'), '{"email":"aco.lost@example.test"}', 'google', now(), now()),
  (tests.id('aco_rowner')::text, tests.id('aco_rowner'), '{"email":"aco.lost@example.test"}', 'email', now(), now());
with s as (insert into auth.sessions (id, user_id, created_at) values (gen_random_uuid(), tests.id('aco_rowner'), now()) returning id)
insert into auth.refresh_tokens (token, user_id, session_id, revoked, created_at)
select 'aco-refresh-1', tests.id('aco_rowner')::text, id, false, now() from s;
insert into auth.one_time_tokens (id, user_id, token_type, token_hash, relates_to)
values (gen_random_uuid(), tests.id('aco_rowner'), 'recovery_token', 'aco-hash', 'aco.lost@example.test');
-- Review fix: the attacker set a password and started an email change while holding the session.
update auth.users set encrypted_password = '$2a$10$acoattackerpasswordhashxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
       email_change = 'aco.evil@example.test', email_change_token_new = 'aco-tok', email_change_confirm_status = 1,
       recovery_token = 'aco-rec'
 where id = tests.id('aco_rowner');

select is((select string_agg(r || ':' || has_function_privilege(r, 'public.svc_recover_owner(uuid,uuid,uuid,text[],jsonb,text,text,text)', 'execute')::text, ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
          'anon:false,authenticated:false,service_role:true', 'svc_recover_owner is service_role only');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,business_record}',
                          '{"business_record_kind":"companies_house"}', 'aco.new@example.test', 'Lost phone and mailbox', 'k1')$$,
                        tests.id('moderator'), tests.id('aco_rbiz'), tests.id('aco_rowner')),
                 'P0001', 'not_allowed', 'Only a super_admin may recover an owner');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id}', '{}', 'aco.new@example.test',
                          'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner')),
                 'P0001', 'validation_failed', 'One check is not enough (two of three required)');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{}', 'aco.new@example.test',
                          'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner')),
                 'P0001', 'validation_failed', 'A phone callback needs its source recorded');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'aco.new@example.test', 'Lost phone and mailbox', '')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner')),
                 'P0001', 'validation_failed', 'An empty request key is refused');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'aco.new@example.test', 'short', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner')),
                 'P0001', 'reason_required', 'A reason of 10+ characters is required');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'not-an-email', 'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner')),
                 'P0001', 'invalid_email', 'A malformed new email is invalid_email');
select throws_ok(format($$select public.svc_recover_owner(%L, gen_random_uuid(), %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'aco.new@example.test', 'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rowner')),
                 'P0001', 'not_found', 'An unknown business is not_found');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'aco.new@example.test', 'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rmanager')),
                 'P0001', 'not_allowed', 'A manager is not an owner and cannot be recovered this way');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'aco.new@example.test', 'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_radmin')),
                 'P0001', 'not_allowed', 'An owner who is also an admin uses break-glass, not recovery');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'aco.new@example.test', 'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('admin')),
                 'P0001', 'not_allowed', 'An admin cannot recover their own account');
select throws_ok(format($$select public.svc_recover_owner(%L, %L, %L, '{photo_id,phone_callback}', '{"callback_source":"google_listing"}',
                          'OWNER@example.test', 'Lost phone and mailbox', 'k1')$$, tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner')),
                 'P0001', 'login_email_in_use', 'An email already used by another login is login_email_in_use');

select is((select (r ->> 'mfa_factors_removed') || ':' || (r ->> 'identities_removed') || ':' || (r ->> 'email_links_revoked')
                  || ':' || (r ->> 'sessions_revoked') || ':' || (r ->> 'replayed') || ':' || (r -> 'checks')::text
           from (select public.svc_recover_owner(tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner'),
                          '{phone_callback,business_record,phone_callback}', '{"callback_source":"google_listing","business_record_kind":"companies_house"}',
                          ' Aco.New@Example.test ', 'Lost phone and mailbox', 'aco-key-1') as r) x),
          '1:1:1:1:false:["business_record", "phone_callback"]', 'Recovery removes MFA, the Google identity, email links and sessions');
select is((select (select count(*) from auth.mfa_factors where user_id = tests.id('aco_rowner'))::text || ':'
                  || (select string_agg(provider, ',') from auth.identities where user_id = tests.id('aco_rowner')) || ':'
                  || (select count(*) from auth.one_time_tokens where user_id = tests.id('aco_rowner'))::text || ':'
                  || (select count(*) from auth.sessions where user_id = tests.id('aco_rowner'))::text || ':'
                  || (select count(*) from auth.refresh_tokens where user_id = tests.id('aco_rowner')::text)::text || ':'
                  || (select email from public.business_users where user_id = tests.id('aco_rowner'))),
          '0:email:0:0:0:aco.new@example.test', 'Only the email identity survives; the business login email is updated');
select is((select coalesce(u.encrypted_password, '') || ':' || coalesce(u.email_change, '') || ':'
                  || coalesce(u.email_change_token_new, '') || ':' || u.email_change_confirm_status::text || ':'
                  || coalesce(u.recovery_token, '')
           from auth.users u where u.id = tests.id('aco_rowner')),
          '::' || ':0:', 'Recovery clears the password, the pending email change and outstanding tokens (review fix)');
select is((select (a.after ? 'key_hash')::text || ':' || (a.after::text like '%@%')::text || ':' || (a.after ->> 'callback_source')
                  || ':' || (a.after ->> 'business_record_kind') || ':' || a.actor_id::text || ':' || a.reason
           from public.audit_log a where a.action = 'business.owner_recovered' and a.entity_id = tests.id('aco_rbiz')::text),
          'true:false:google_listing:companies_house:' || tests.id('admin')::text || ':Lost phone and mailbox',
          'The audit row records checks and counts but no email address');
select is((select (r ->> 'replayed') || ':' || (r ? 'key_hash')::text || ':' || (r ->> 'mfa_factors_removed') || ':'
                  || (select count(*) from public.audit_log a where a.action = 'business.owner_recovered'
                        and a.entity_id = tests.id('aco_rbiz')::text)
           from (select public.svc_recover_owner(tests.id('admin'), tests.id('aco_rbiz'), tests.id('aco_rowner'),
                          '{phone_callback,business_record}', '{"callback_source":"google_listing","business_record_kind":"companies_house"}',
                          'aco.new@example.test', 'Lost phone and mailbox', 'aco-key-1') as r) x),
          'true:false:1:1', 'The same key replays the original result without a second reset or audit row');

-- ============================================================
-- G. Read-only fraud flags (founder §4/§6, OQ-GAP-09) and the merged job (R3)
-- ============================================================
with a as (insert into public.audit_log (actor_type, action, entity, entity_id, after)
           values ('system', 'fraud.stamps_device', 'public.staff_devices', tests.id('staff_device')::text, '{"stamps_1h": 99}')
           returning id)
insert into aco_detail select 'fraud_row', id::text from a;
with a as (insert into public.audit_log (actor_type, action, entity, entity_id) values ('system', 'aco.not_fraud', 'public.cities', 'x')
           returning id)
insert into aco_detail select 'plain_row', id::text from a;

select tests.as_user(tests.id('admin'), 'aal2');
select is((select kind || ':' || entity || ':' || (details ->> 'stamps_1h') from public.v_admin_fraud_flags
           where id = (select v::bigint from aco_detail where k = 'fraud_row')),
          'stamps_device:public.staff_devices:99', 'A super_admin sees the flag; kind has no fraud. prefix');
select is((select count(*)::int from public.v_admin_fraud_flags where id = (select v::bigint from aco_detail where k = 'plain_row')), 0,
          'Non-fraud audit rows never appear in the view');
select tests.as_user(tests.id('moderator'), 'aal2');
select is((select count(*)::int from public.v_admin_fraud_flags where id = (select v::bigint from aco_detail where k = 'fraud_row')), 1,
          'A moderator (aal2) sees flags written by the system');
select tests.as_user(tests.id('aco_support'), 'aal2');
select is((select count(*)::int from public.v_admin_fraud_flags where id = (select v::bigint from aco_detail where k = 'fraud_row')), 1,
          'Support (aal2) sees the flag');
select tests.as_user(tests.id('aco_finance'), 'aal2');
select is((select count(*)::int from public.v_admin_fraud_flags where id = (select v::bigint from aco_detail where k = 'fraud_row')), 1,
          'Finance (aal2) sees the flag');
select tests.as_user(tests.id('moderator'), 'aal1');
select is((select count(*)::int from public.v_admin_fraud_flags), 0, 'A moderator without MFA sees nothing');
select tests.as_user(tests.id('aco_sales'), 'aal2');
select is((select count(*)::int from public.v_admin_fraud_flags), 0, 'Sales sees nothing');
select tests.as_user(tests.id('owner'), 'aal2');
select is((select count(*)::int from public.v_admin_fraud_flags), 0, 'A business owner sees nothing');
select tests.as_anon();
select throws_ok('select count(*) from public.v_admin_fraud_flags', '42501', null, 'Guests cannot read the fraud view');
select tests.as_owner();
select is((select count(*)::int from pg_indexes where schemaname = 'public' and tablename = 'audit_log'
           and indexname in ('audit_log_fraud_at_idx', 'audit_log_fraud_subject_idx')), 2, 'Both partial fraud indexes exist');

-- 51 referrals attached in the last hour (sign-up two days ago): a spike by created_at (OQ-SCC-4).
insert into public.referrals (partner_id, city_id, signed_up_at, created_at)
select tests.id('aco_partner'), tests.id('city'), now() - interval '2 days', now() from generate_series(1, 51);
insert into aco_detail select 'fraud_run', private.job_fraud_flags()::text;
select is((select string_agg(j.key, ',' order by j.key) from aco_detail d, jsonb_object_keys(d.v::jsonb) as j(key) where d.k = 'fraud_run')
          || ':' || (select v::jsonb ->> 'partners' from aco_detail where k = 'fraud_run')
          || ':' || (select count(*) from public.referrals where partner_id = tests.id('aco_partner') and fraud_flag)::text,
          'closed_hours,devices,partners,sharing:1:51', 'The job keeps its return keys and flags attached referrals by created_at');
select is((select count(*)::text || ':' || max(a.after ->> 'referrals_1h') from public.audit_log a
           where a.action = 'fraud.partner_signup_spike' and a.entity_id = tests.id('aco_partner')::text),
          '1:51', 'A partner spike writes one fraud.partner_signup_spike flag');
select private.job_fraud_flags();
select is((select count(*)::int from public.audit_log a
           where a.action = 'fraud.partner_signup_spike' and a.entity_id = tests.id('aco_partner')::text),
          1, 'A second run within 24 h writes no second spike flag');
select is((select (prosrc ~ 'private\.broadcast|realtime\.send')::text || ':' || (prosrc ~ 'private\.relay_broadcasts')::text
           from pg_proc where oid = 'private.job_fraud_flags()'::regprocedure),
          'false:true', 'job_fraud_flags no longer broadcasts from SQL; it uses the relay');

-- ============================================================
-- H. Admin data export (INF-20) and Storage retention (§9.5)
-- ============================================================
select is((select public::text || ':' || file_size_limit || ':' || array_to_string(allowed_mime_types, ',')
           from storage.buckets where id = 'exports'),
          'false:52428800:application/json,text/csv', 'The exports bucket is private, 50 MB, JSON/CSV');
select is((select string_agg(r || ':' || has_function_privilege(r, f, 'execute')::text, ',' order by f, r)
           from unnest(array['anon', 'authenticated', 'service_role']) r,
                unnest(array['public.svc_admin_start_data_export(uuid,uuid,text)', 'public.svc_export_user_data(uuid)',
                             'public.svc_finish_data_export(uuid,uuid,boolean,text)']) f),
          'anon:false,authenticated:false,service_role:true,anon:false,authenticated:false,service_role:true,anon:false,authenticated:false,service_role:true',
          'The export service functions are service_role only');
select is((select has_table_privilege('authenticated', 'private.data_exports', 'select')
                  or has_table_privilege('anon', 'private.data_exports', 'select')
                  or has_table_privilege('authenticated', 'private.billing_schedule_shifts', 'select')),
          false, 'The private export and schedule tables are not readable by clients');
select throws_ok(format('select public.svc_admin_start_data_export(%L, %L, ''Subject access request'')', tests.id('moderator'), tests.id('student')),
                 'P0001', 'not_allowed', 'A moderator cannot start a data export');
select throws_ok(format('select public.svc_admin_start_data_export(%L, %L, ''Subject access request'')', tests.id('student'), tests.id('student')),
                 'P0001', 'not_allowed', 'A non-admin cannot start a data export');
select throws_ok(format('select public.svc_admin_start_data_export(%L, gen_random_uuid(), ''Subject access request'')', tests.id('aco_support')),
                 'P0001', 'not_found', 'An unknown user is not_found');
select throws_ok(format('select public.svc_admin_start_data_export(%L, %L, ''x'')', tests.id('aco_support'), tests.id('student')),
                 'P0001', 'reason_required', 'A reason is required');

insert into aco_detail
select 'export1', public.svc_admin_start_data_export(tests.id('aco_support'), tests.id('student'), 'Subject access request')::text;
select is((select (j ->> 'path') = 'data/' || tests.id('student') || '/' || (j ->> 'export_id') || '.json'
                  and (j -> 'data' -> 'profile' ->> 'id') = tests.id('student')::text
           from (select v::jsonb as j from aco_detail where k = 'export1') x),
          true, 'Start returns a server-chosen path under data/<user>/ and the export data');
select is((select (r ->> 'replayed') || ':' || ((r ->> 'expires_at')::timestamptz = now() + interval '24 hours')::text
           from (select public.svc_finish_data_export(tests.id('aco_support'), (select (v::jsonb ->> 'export_id')::uuid from aco_detail where k = 'export1'),
                          true, 'Subject access request') as r) x),
          'false:true', 'Finish marks the export ready for 24 hours');
select is((select a.entity || ':' || a.entity_id || ':' || (a.actor_id = tests.id('aco_support'))::text || ':' || a.reason
           from public.audit_log a where a.action = 'privacy.data_export'),
          'auth.users:' || tests.id('student')::text || ':true:Subject access request', 'A privacy.data_export audit row is written');
select is(public.svc_finish_data_export(tests.id('aco_support'), (select (v::jsonb ->> 'export_id')::uuid from aco_detail where k = 'export1'), true) ->> 'replayed',
          'true', 'Finishing again is a replay');
select throws_ok(format('select public.svc_finish_data_export(%L, %L, true)', tests.id('admin'),
                        (select (v::jsonb ->> 'export_id') from aco_detail where k = 'export1')),
                 'P0001', 'not_found', 'Another admin cannot finish someone else''s export');
select throws_ok(format('select public.svc_admin_start_data_export(%L, %L, ''Second request'')', tests.id('admin'), tests.id('student')),
                 'P0001', 'rate_limited', 'A second export for the same person within 24 hours is rate_limited');
do $$ declare v_detail text; begin
  perform public.svc_admin_start_data_export(tests.id('admin'), tests.id('student'), 'Second request');
exception when others then
  get stacked diagnostics v_detail = pg_exception_detail;
  insert into aco_detail values ('rate_detail', v_detail);
end $$;
select is((select (v::jsonb ->> 'retry_after')::int between 86000 and 86400 from aco_detail where k = 'rate_detail'), true,
          'rate_limited carries retry_after in seconds');

-- Upload failure: the row is removed, the path goes to the ledger, a new start is allowed.
insert into aco_detail
select 'export2', public.svc_admin_start_data_export(tests.id('aco_support'), tests.id('member'), 'Subject access request')::text;
insert into aco_detail
select 'export2_finish', public.svc_finish_data_export(tests.id('aco_support'), (v::jsonb ->> 'export_id')::uuid, false)::text
from aco_detail where k = 'export2';
select is((select (select v::jsonb ->> 'cancelled' from aco_detail where k = 'export2_finish') || ':'
                  || (select d.reason || '/' || (d.subject_hash is not distinct from private.subject_hash(tests.id('member')))::text
                      from private.storage_deletions d where d.bucket = 'exports' and d.path = j ->> 'path') || ':'
                  || (select count(*) from private.data_exports e where e.id = (j ->> 'export_id')::uuid)::text
           from (select v::jsonb as j from aco_detail where k = 'export2') x),
          'true:export_expiry/true:0', 'A failed upload queues the path (exports, export_expiry) and removes the row');
select lives_ok(format('select public.svc_admin_start_data_export(%L, %L, ''Retry after failure'')', tests.id('aco_support'), tests.id('member')),
                'A new export may start after a failed one');

-- svc_export_user_data: 0022 sections (ACO-C4).
insert into private.partner_payout_details (partner_id, details_enc, key_version, method, last4)
values (tests.id('partner'), '\x00'::bytea, 1, 'bank', '1234');
with l as (insert into public.leads (business_name, city_id, source, stage) values ('Aco Bakery', tests.id('city'), 'student_suggestion', 'new')
           returning id)
insert into public.lead_suggestions (lead_id, user_id, reason, source) select id, tests.id('student'), 'Best pastries', 'student_app' from l;
select is((select (select count(*) from jsonb_object_keys(x.j) k
                   where k in ('team_memberships', 'partner_accounts', 'notification_preferences', 'muted_businesses', 'waitlist',
                               'business_suggestions', 'domain_requests', 'affiliate_clicks'))::text || ':'
                  || (x.j -> 'profile' ? 'member_code')::text || ':'
                  || (x.j -> 'business_suggestions' -> 0 ->> 'business_name') || '/' || (x.j -> 'business_suggestions' -> 0 ->> 'reason')
           from (select public.svc_export_user_data(tests.id('student')) as j) x),
          '8:false:Aco Bakery/Best pastries', 'The export has the eight 0022 sections, suggestions from lead_suggestions, no member code');
select is((select (x.j -> 'team_memberships' -> 0 ->> 'role') || ':' || (x.j -> 'business_account' ? 'analytics_opt_in')::text
           from (select public.svc_export_user_data(tests.id('owner')) as j) x),
          'owner:true', 'A business owner''s export lists the team membership and the analytics consent field');
select is((select (x.j -> 'partner_accounts' -> 0 ->> 'payout_method') || ':' || (x.j -> 'partner_accounts' -> 0 ->> 'payout_last4')
                  || ':' || (x.j -> 'partner_accounts' -> 0 ? 'analytics_opt_in')::text || ':' || (x.j::text like '%details_enc%')::text
           from (select public.svc_export_user_data(tests.id('partner_user')) as j) x),
          'bank:1234:true:false', 'Partner accounts show the payout method and last 4 only, never the encrypted details');

-- Retention: expired and abandoned exports, orphan case photos (§9.5).
update private.data_exports set ready_at = now() - interval '2 days', expires_at = now() - interval '1 day'
 where id = (select (v::jsonb ->> 'export_id')::uuid from aco_detail where k = 'export1');
update private.data_exports set created_at = now() - interval '2 hours' where user_id = tests.id('member') and ready_at is null;
insert into storage.objects (bucket_id, name, created_at) values
  ('case-attachments', tests.id('student') || '/aco-orphan.jpg', now() - interval '2 days'),
  ('case-attachments', tests.id('student') || '/aco-kept.jpg', now() - interval '2 days'),
  ('case-attachments', tests.id('student') || '/aco-young.jpg', now() - interval '1 hour');
with c as (insert into public.cases (business_id, reason) values (tests.id('biz'), 'other') returning id)
insert into public.reports (case_id, reporter_id, business_id, reason, photo_path)
select id, tests.id('student'), tests.id('biz'), 'other', tests.id('student') || '/aco-kept.jpg' from c;
select tests.as_service();
select ok(public.svc_queue_retention_storage() >= 3, 'Retention queues the expired export, the abandoned export and the orphan photo');
select tests.as_owner();
select is((select count(*)::int from private.data_exports where user_id in (tests.id('student'), tests.id('member'))), 0,
          'Expired and abandoned export rows are removed');
select is((select count(*)::int from private.storage_deletions d
           where d.bucket = 'exports' and d.reason = 'export_expiry'
             and d.path in (select 'data/' || tests.id('student') || '/' || (v::jsonb ->> 'export_id') || '.json' from aco_detail where k = 'export1')),
          1, 'The expired export file is in the Storage ledger');
select is((select string_agg(pg_catalog.split_part(d.path, '/', 2) || ':' || d.reason, ',' order by d.path)
           from private.storage_deletions d where d.bucket = 'case-attachments' and d.path like tests.id('student') || '/aco-%'),
          'aco-orphan.jpg:retention', 'Only the unreferenced photo older than 24 h is queued (referenced and young ones are kept)');
select tests.as_service();
select is(public.svc_queue_retention_storage(), 0, 'A second run queues nothing new');
select tests.as_owner();
select lives_ok($$insert into private.storage_deletions (bucket, path, reason) values ('exports', 'data/aco/x.json', 'export_expiry')$$,
                'The Storage ledger accepts exports / export_expiry');
select throws_ok($$insert into private.storage_deletions (bucket, path, reason) values ('avatars', 'aco/y.jpg', 'retention')$$,
                 '23514', null, 'The Storage ledger still rejects an unknown bucket');

-- Restore global state (flags already restored above; request headers cleared).
select set_config('request.headers', '', true);
select tests.as_owner();

-- ==== 14_student_cases_consent ====
-- section: 14_student_cases_consent tests: 186
-- Stage G cluster `student_cases_consent` (student-cases-consent.md + integration §8 SCC-C1..C9,
-- §9.3 G3): waitlist and suggestions (STU-36, STU-37, ADM-29), ADM-33 launch alert, referral
-- attach (STU-05, D38a), My reports (STU-60), Issues inbox (BA-22, BP-44), appeal link data and
-- the svc_submit_appeal scope change (BP-104), analytics consent (BA-32, STU-83, INF-17) and
-- svc_profile_bootstrap (OQ-GAP-30, D74). Fixtures are prefixed scc_; no world row, flag or
-- setting is changed.

create temp table scc_res (k text primary key, v jsonb) on commit drop;
grant all on scc_res to public;

-- 'message|detail' of the error raised by p_sql (or 'no error'), so error details can be asserted.
create function pg_temp.scc_err(p_sql text) returns text language plpgsql as $$
declare v_msg text; v_detail text; begin execute p_sql; return 'no error';
exception when others then
  get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
  return v_msg || '|' || coalesce(v_detail, '');
end $$;

-- Case fixture on scc_biz (as the migration owner).
create function pg_temp.scc_case(p_key text, p_branch text, p_status text, p_outcome text, p_upheld boolean,
                                 p_resolved interval, p_created interval, p_offer text default null)
returns uuid language sql as $$
  insert into public.cases (business_id, branch_id, offer_id, reason, status, outcome, upheld, resolved_at, created_at)
  values (tests.id('scc_biz'), tests.id(p_branch), tests.id(p_offer), 'store_refused', p_status::public.case_status,
          p_outcome::public.case_outcome, p_upheld, now() - p_resolved, now() - p_created)
  returning tests.put(p_key, id)
$$;

-- ============================================================
-- Structure, definer hygiene and grants
-- ============================================================
create temp table scc_fn (name text primary key, kind text not null) on commit drop;
insert into scc_fn values
  ('private.appeal_decision_at', 'private'), ('private.actor_can_appeal', 'private'),
  ('private.appeal_info', 'private'), ('private.business_case_json', 'private'),
  ('private.page_cursor_encode', 'helper'), ('private.page_cursor_decode', 'helper'),
  ('private.tg_consent_columns_server_only', 'helper'),
  ('public.get_business_cases', 'client'), ('public.get_business_decisions', 'client'),
  ('public.get_my_reports', 'client'), ('public.set_analytics_consent', 'client'),
  ('public.admin_send_waitlist_launch_alert', 'client'),
  ('public.svc_waitlist_join', 'service'), ('public.svc_waitlist_alert_withdraw', 'service'),
  ('public.svc_suggest_business', 'service'), ('public.svc_attach_referral', 'service'),
  ('public.svc_analytics_identity', 'service'), ('public.svc_submit_appeal', 'service'),
  ('public.svc_profile_bootstrap', 'service');

select has_table('public', 'lead_suggestions', 'public.lead_suggestions exists');
select is((select c.relrowsecurity from pg_class c where c.oid = 'public.lead_suggestions'::regclass), true,
          'RLS is enabled on lead_suggestions');
select policies_are('public', 'lead_suggestions', array['lead_suggestions_admin_select', 'lead_suggestions_admin_delete'],
                    'lead_suggestions has only the admin select and delete policies');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'lead_suggestions' and cmd = 'ALL'),
          0, 'No for-all policy on lead_suggestions');
select is((select array[has_table_privilege('anon', 'public.lead_suggestions', 'select'),
                        has_table_privilege('authenticated', 'public.lead_suggestions', 'select'),
                        has_table_privilege('authenticated', 'public.lead_suggestions', 'insert'),
                        has_table_privilege('authenticated', 'public.lead_suggestions', 'update'),
                        has_table_privilege('authenticated', 'public.lead_suggestions', 'delete')]),
          array[false, true, false, false, true],
          'lead_suggestions: anon nothing; authenticated select and delete only (RLS admin-only)');
select is((select c.confdeltype::text from pg_constraint c
           where c.conrelid = 'public.lead_suggestions'::regclass and c.contype = 'f'
             and c.confrelid = 'auth.users'::regclass), 'c',
          'lead_suggestions.user_id cascades with the auth user (R25)');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'leads'
             and policyname = 'leads_suggest_insert'), 0, 'The direct client lead insert policy is dropped');
select col_not_null('public', 'leads', 'suggestion_count', 'leads.suggestion_count is not null');
select col_not_null('public', 'business_users', 'analytics_opt_in', 'business_users.analytics_opt_in is not null');
select col_default_is('public', 'business_users', 'analytics_opt_in', 'false', 'business_users.analytics_opt_in defaults to off');
select col_not_null('public', 'partner_users', 'analytics_opt_in', 'partner_users.analytics_opt_in is not null');
select col_default_is('public', 'partner_users', 'analytics_opt_in', 'false', 'partner_users.analytics_opt_in defaults to off');
select is((select count(*)::int from information_schema.columns where table_schema = 'public'
             and table_name in ('business_users', 'partner_users') and column_name = 'analytics_opt_in_at'), 2,
          'business_users and partner_users have analytics_opt_in_at');
select is((select bool_or(bu.analytics_opt_in) from public.business_users bu
           where bu.user_id in (tests.id('owner'), tests.id('manager'), tests.id('owner2'))), false,
          'Existing business users start opted out');
select is((select s.value::text || ':' || s.client_visible::text || ':' || s.decision_ref from public.settings s
           where s.key = 'referral.attach_window_days'), '7:true:D38a',
          'Setting referral.attach_window_days = 7, client-visible, D38a');
select is((select nt.category || ':' || nt.legal_basis || ':' || nt.channels_allowed::text || ':' || nt.enabled::text
                  || ':' || nt.user_controllable::text
           from public.notification_types nt where nt.key = 'waitlist.launch_alert'),
          'transactional:consent:{email}:true:false', 'Notification type waitlist.launch_alert seeded (ADM-33)');
select is((select count(*)::int from scc_fn f join pg_proc p on true join pg_namespace n on n.oid = p.pronamespace
           where n.nspname || '.' || p.proname = f.name), 19,
          'Every SCC function exists with exactly one overload (svc_profile_bootstrap and svc_submit_appeal included)');
select is((select count(*)::int from scc_fn f join pg_proc p on true join pg_namespace n on n.oid = p.pronamespace
           where n.nspname || '.' || p.proname = f.name
             and (p.prosecdef <> (f.kind <> 'helper')
                  or not coalesce(p.proconfig, '{}'::text[]) @> array['search_path=""'])), 0,
          'SCC RPCs and private helpers are SECURITY DEFINER, pure helpers are not, and all pin search_path to empty');
select has_function('public', 'svc_profile_bootstrap',
                    array['uuid', 'text', 'text', 'date', 'text', 'boolean', 'text', 'boolean', 'text', 'text', 'uuid', 'text', 'text'],
                    'svc_profile_bootstrap takes the trailing p_privacy_version');
select is((select count(*)::int from scc_fn f join pg_proc p on true join pg_namespace n on n.oid = p.pronamespace
           where n.nspname || '.' || p.proname = f.name and f.kind = 'service'
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
          0, 'SCC service RPCs are not executable by anon or authenticated');
select is((select count(*)::int from scc_fn f join pg_proc p on true join pg_namespace n on n.oid = p.pronamespace
           where n.nspname || '.' || p.proname = f.name and f.kind = 'service'
             and has_function_privilege('service_role', p.oid, 'execute')), 7,
          'SCC service RPCs are executable by service_role');
select is((select count(*)::int from scc_fn f join pg_proc p on true join pg_namespace n on n.oid = p.pronamespace
           where n.nspname || '.' || p.proname = f.name and f.kind = 'client'
             and has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('anon', p.oid, 'execute')), 5,
          'SCC client RPCs are executable by authenticated, never anon');
select is((select count(*)::int from scc_fn f join pg_proc p on true join pg_namespace n on n.oid = p.pronamespace
           where n.nspname || '.' || p.proname = f.name and f.kind in ('private', 'helper')
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
          0, 'SCC private helpers are not client-executable');
select is((select count(*)::int from scc_fn f join pg_proc p on true join pg_namespace n on n.oid = p.pronamespace
           where n.nspname || '.' || p.proname = f.name and p.prosrc ~ 'private\.broadcast|realtime\.send'), 0,
          'No SCC function broadcasts from SQL (R5)');

-- ============================================================
-- Fixtures (as the migration owner)
-- ============================================================
with c as (insert into public.cities (slug, name, status, centre)
           values ('scc-live', 'Scc Live', 'live', 'SRID=4326;POINT(-2.30 51.30)') returning id)
select tests.put('scc_city', id) from c;
with c as (insert into public.cities (slug, name, status, centre)
           values ('scc-launch', 'Scc Launch', 'live', 'SRID=4326;POINT(-2.31 51.31)') returning id)
select tests.put('scc_city_launch', id) from c;
with c as (insert into public.cities (slug, name, status, centre)
           values ('scc-soon', 'Scc Soon', 'pre_launch', 'SRID=4326;POINT(-2.32 51.32)') returning id)
select tests.put('scc_city_soon', id) from c;

select tests.make_student('scc_stu1', false);
select tests.make_student('scc_stu2', false);
select tests.make_student('scc_stu3', true);
select tests.make_student('scc_susp', false);
update public.profiles set status = 'suspended' where id = tests.id('scc_susp');
select tests.make_student('scc_del', false);

-- Business with two branches, an owner, an Issues manager on branch A, a manager without the
-- Issues switch, and a staff device.
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('Scc Cafe', 'scc-cafe', 'approved', 'free', tests.id('city')) returning id)
select tests.put('scc_biz', id) from b;
with b as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('scc_biz'), 'Scc Branch A', 'scc-branch-a', '1 Scc St', 'Bath', 'BA1 1SC', tests.id('city'),
                   'SRID=4326;POINT(-2.3591 51.3812)', 'active') returning id)
select tests.put('scc_branch_a', id) from b;
with b as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('scc_biz'), 'Scc Branch B', 'scc-branch-b', '2 Scc St', 'Bath', 'BA1 2SC', tests.id('city'),
                   'SRID=4326;POINT(-2.3551 51.3831)', 'active') returning id)
select tests.put('scc_branch_b', id) from b;
select tests.put('scc_owner', tests.new_user('scc_owner@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('scc_owner'), 'Sam Owner', 'scc_owner@example.test');
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('scc_biz'), tests.id('scc_owner'), 'owner', true, now());
select tests.put('scc_mgr', tests.new_user('scc_mgr@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('scc_mgr'), 'Max Manager', 'scc_mgr@example.test');
with t as (insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
           values (tests.id('scc_biz'), tests.id('scc_mgr'), 'manager', false, now()) returning id)
insert into public.team_member_branches select t.id, tests.id('scc_branch_a') from t;
select tests.put('scc_mgr2', tests.new_user('scc_mgr2@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('scc_mgr2'), 'Mia Manager', 'scc_mgr2@example.test');
with t as (insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, can_reply_issues)
           values (tests.id('scc_biz'), tests.id('scc_mgr2'), 'manager', false, now(), false) returning id)
insert into public.team_member_branches select t.id, tests.id('scc_branch_a') from t;
select tests.put('scc_staff', tests.new_user(null));
insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
values (tests.id('scc_staff'), tests.id('scc_biz'), tests.id('scc_branch_a'), 'Scc till');

-- Partners: SCCREF1 (active ambassador), SCCPAUSE (paused), SCCSELF (its member tries to self-refer).
with p as (insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
           values ('Scc Ref', 'ambassador', tests.id('city'), 'SCCREF1', 'active', 'scc_ref@example.test', true) returning id)
select tests.put('scc_partner', id) from p;
with p as (insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
           values ('Scc Paused', 'society', tests.id('city'), 'SCCPAUSE', 'paused', 'scc_pause@example.test', true) returning id)
select tests.put('scc_partner_paused', id) from p;
with p as (insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
           values ('Scc Self', 'society', tests.id('city'), 'SCCSELF', 'active', 'scc_self@example.test', true) returning id)
select tests.put('scc_partner_self', id) from p;

-- ============================================================
-- STU-36 / ADM-33: svc_waitlist_join and svc_waitlist_alert_withdraw
-- ============================================================
insert into scc_res values ('wl_guest',
  public.svc_waitlist_join(null, 'Guest1@Example.TEST', null, '  scc-live ', false, null, 'web'));
select tests.put('scc_wl_guest', (v ->> 'waitlist_id')::uuid) from scc_res where k = 'wl_guest';
select is((select w.city_id::text || '|' || w.city_name || '|' || w.email::text from public.waitlist w
           where w.id = tests.id('scc_wl_guest')),
          tests.id('scc_city')::text || '|Scc Live|guest1@example.test',
          'Guest join matches a typed slug to the known city, stores the canonical name and a lower-cased email');
select is((select count(*)::int from public.consent_records where waitlist_id = tests.id('scc_wl_guest')), 0,
          'Joining without the launch-alert tick records no consent');
select is((select (r ->> 'created') || ':' || ((r ->> 'waitlist_id')::uuid = tests.id('scc_wl_guest'))::text
           from (select public.svc_waitlist_join(null, ' GUEST1@example.test', null, 'SCC  LIVE', true, 'wl-1.0', 'web') r) x),
          'false:true', 'The same guest email and city (any case or spacing) reuses the entry');
select is((select count(*)::text || ':' || bool_and(cr.user_id is null and cr.granted and cr.version = 'wl-1.0'
                                                   and cr.document = 'waitlist' and cr.source = 'web')::text
           from public.consent_records cr where cr.waitlist_id = tests.id('scc_wl_guest')),
          '1:true', 'Opting in records one guest waitlist consent row (user_id null, version, source)');
select is(private.waitlist_alert_opted_in(tests.id('scc_wl_guest')), true, 'The guest entry is opted in to the launch alert');
select is((select r ->> 'consent_recorded'
           from (select public.svc_waitlist_join(null, 'guest1@example.test', tests.id('scc_city'), null, true, 'wl-1.0', 'web') r) x),
          'false', 'Opting in again while opted in records nothing new');
select public.svc_waitlist_join(null, 'guest1@example.test', tests.id('scc_city'), null, false, null, 'web');
select is((select count(*)::int || ':' || private.waitlist_alert_opted_in(tests.id('scc_wl_guest'))::text
           from public.consent_records where waitlist_id = tests.id('scc_wl_guest')),
          '1:true', 'An unticked box on an existing opted-in entry never withdraws');

insert into scc_res values ('wl_stu1',
  public.svc_waitlist_join(tests.id('scc_stu1'), null, tests.id('scc_city'), null, true, 'wl-1.0', 'student_app'));
select tests.put('scc_wl_stu1', (v ->> 'waitlist_id')::uuid) from scc_res where k = 'wl_stu1';
select is((select (w.user_id = tests.id('scc_stu1') and w.email is null)::text || ':'
                  || (select count(*) from public.consent_records cr
                      where cr.waitlist_id = w.id and cr.user_id = tests.id('scc_stu1') and cr.granted)::text
           from public.waitlist w where w.id = tests.id('scc_wl_stu1')),
          'true:1', 'A signed-in join stores the user (no email) and a consent row carrying the user id');
select throws_ok($$select public.svc_waitlist_join(null, null, null, 'Bath', false, null, 'web')$$,
                 'P0001', 'validation_failed', 'Neither a user nor an email is refused');
select throws_ok(format($$select public.svc_waitlist_join(%L, 'a@b.test', null, 'Bath', false, null, 'web')$$, tests.id('scc_stu1')),
                 'P0001', 'validation_failed', 'Both a user and an email is refused');
select throws_ok($$select public.svc_waitlist_join(null, 'a@b.test', null, 'Bath', true, '  ', 'web')$$,
                 'P0001', 'validation_failed', 'Opting in without a consent wording version is refused');
select throws_ok($$select public.svc_waitlist_join(null, 'a@b.test', gen_random_uuid(), null, false, null, 'web')$$,
                 'P0001', 'validation_failed', 'An unknown city id is refused');
select throws_ok(format($$select public.svc_waitlist_join(null, 'a@b.test', null, %L, false, null, 'web')$$, repeat('x', 81)),
                 'P0001', 'validation_failed', 'A typed city name over 80 characters is refused');
select throws_ok($$select public.svc_waitlist_join(null, 'not-an-email', null, 'Bath', false, null, 'web')$$,
                 'P0001', 'validation_failed', 'A malformed guest email is refused');
select throws_ok($$select public.svc_waitlist_join(null, 'a@b.test', null, 'Bath', false, null, null)$$,
                 'P0001', 'validation_failed', 'A missing source is refused');
select throws_ok(format($$select public.svc_waitlist_join(%L, null, null, 'Bath', false, null, 'student_app')$$, tests.id('scc_susp')),
                 'P0001', 'account_inactive', 'A suspended student cannot join');

-- Withdrawal (the grant is backdated: rows written in one test transaction share now()).
update public.consent_records set created_at = created_at - interval '1 minute' where waitlist_id = tests.id('scc_wl_stu1');
select is((select r ->> 'changed' from (select public.svc_waitlist_alert_withdraw(tests.id('scc_stu1'), tests.id('scc_wl_stu1'), 'student_app') r) x),
          'true', 'A student withdraws the launch alert');
select is((select cr.granted::text || ':' || cr.version from public.consent_records cr
           where cr.waitlist_id = tests.id('scc_wl_stu1') order by cr.created_at desc limit 1) || ':'
          || private.waitlist_alert_opted_in(tests.id('scc_wl_stu1'))::text,
          'false:wl-1.0:false', 'Withdrawal writes a granted=false row with the latest version');
select is((select r ->> 'changed' from (select public.svc_waitlist_alert_withdraw(tests.id('scc_stu1'), tests.id('scc_wl_stu1'), 'student_app') r) x),
          'false', 'Withdrawing again changes nothing');
select throws_ok(format($$select public.svc_waitlist_alert_withdraw(%L, %L, 'student_app')$$, tests.id('scc_stu2'), tests.id('scc_wl_stu1')),
                 'P0001', 'not_found', 'Another user''s entry is not found');
select throws_ok(format($$select public.svc_waitlist_alert_withdraw(%L, %L, 'student_app')$$, tests.id('scc_stu1'), tests.id('scc_wl_guest')),
                 'P0001', 'not_found', 'A guest entry cannot be withdrawn through a signed-in account');

-- ============================================================
-- STU-37 / ADM-29: svc_suggest_business
-- ============================================================
select is((select r ->> 'merged' from (select public.svc_suggest_business(tests.id('scc_stu1'), 'Scc Bakery', 'ChIJscc0000001',
                                                                          tests.id('scc_city'), 'Great bread', 'student_app') r) x),
          'false', 'A first suggestion creates a lead');
select is((select r ->> 'merged' from (select public.svc_suggest_business(tests.id('scc_stu2'), 'Scc Bakery Ltd', 'ChIJscc0000001',
                                                                          tests.id('scc_city'), null, 'student_app') r) x),
          'true', 'A second student suggesting the same place merges into the lead');
select is((select l.suggestion_count || ':' || (select count(*) from public.lead_suggestions s where s.lead_id = l.id)
           from public.leads l where l.google_place_id = 'ChIJscc0000001'), '2:2',
          'Two students: suggestion_count 2 and two suggestion rows');
select public.svc_suggest_business(tests.id('scc_stu1'), 'Scc Bakery', 'ChIJscc0000001', tests.id('scc_city'), 'Again', 'student_app');
select is((select l.suggestion_count || ':' || (select count(*) from public.lead_suggestions s where s.lead_id = l.id)
           from public.leads l where l.google_place_id = 'ChIJscc0000001'), '2:2',
          'The same student suggesting again does not count twice');
select public.svc_suggest_business(null, 'Scc Bakery', 'ChIJscc0000001', null, null, 'web');
select public.svc_suggest_business(null, 'Scc Bakery', 'ChIJscc0000001', null, null, 'web');
select is((select count(*)::text || ':' || max(l.suggestion_count)::text from public.leads l
           where l.google_place_id = 'ChIJscc0000001'), '1:4', 'Guests always count; still one lead for the place');
select is((select coalesce(l.reason, 'null') || ':' || (select count(*) from public.lead_suggestions s
                                                         where s.lead_id = l.id and s.reason = 'Great bread')::text
           from public.leads l where l.google_place_id = 'ChIJscc0000001'), 'null:1',
          'The free-text reason is kept on the suggestion row, never on the lead');
select public.svc_suggest_business(null, 'scc   corner shop', null, tests.id('scc_city'), null, 'web');
select public.svc_suggest_business(null, 'SCC Corner Shop', null, tests.id('scc_city'), null, 'web');
select is((select count(*)::text || ':' || max(l.suggestion_count)::text from public.leads l
           where lower(l.business_name) = 'scc corner shop' and l.city_id = tests.id('scc_city')), '1:2',
          'Without a place id, suggestions merge by name and city');
insert into public.leads (business_name, google_place_id, city_id, source, stage, created_at)
values ('Scc Lost', 'ChIJscc0000002', tests.id('scc_city'), 'admin', 'lost', now() - interval '1 day'),
       ('Scc Found', 'ChIJscc0000002', tests.id('scc_city'), 'admin', 'new', now());
select public.svc_suggest_business(null, 'Scc Found', 'ChIJscc0000002', null, null, 'web');
select is((select string_agg(l.stage::text || '=' || l.suggestion_count, ',' order by l.stage::text) from public.leads l
           where l.google_place_id = 'ChIJscc0000002'), 'lost=1,new=2',
          'A non-lost lead is preferred over an older lost lead with the same place id');
select throws_ok($$select public.svc_suggest_business(null, 'Scc X', 'short', null, null, 'web')$$,
                 'P0001', 'validation_failed', 'A malformed place id is refused');
select throws_ok(format($$select public.svc_suggest_business(null, %L, null, null, null, 'web')$$, repeat('n', 121)),
                 'P0001', 'validation_failed', 'A business name over 120 characters is refused');
select throws_ok(format($$select public.svc_suggest_business(null, 'Scc X', null, null, %L, 'web')$$, repeat('r', 501)),
                 'P0001', 'validation_failed', 'A reason over 500 characters is refused');
select throws_ok(format($$select public.svc_suggest_business(%L, 'Scc X', null, null, null, 'student_app')$$, tests.id('scc_susp')),
                 'P0001', 'account_inactive', 'A suspended student cannot suggest');
select public.svc_suggest_business(tests.id('scc_del'), 'Scc Bakery', 'ChIJscc0000001', null, 'Lovely', 'student_app');
delete from auth.users where id = tests.id('scc_del');
select is((select (select count(*) from public.lead_suggestions s where s.reason = 'Lovely')::text || ':' || l.suggestion_count
           from public.leads l where l.google_place_id = 'ChIJscc0000001'), '0:5',
          'Deleting the account removes the suggestion text; the lead and its count remain');
select tests.as_user(tests.id('scc_stu1'));
select throws_ok($$insert into public.leads (business_name, source, suggested_by) values ('Direct', 'student_suggestion', auth.uid())$$,
                 '42501', null, 'A student can no longer insert a lead directly');
select is((select count(*)::int from public.lead_suggestions), 0, 'A student reads no suggestion rows');
select tests.as_user(tests.id('admin'), 'aal2');
select ok((select count(*) from public.lead_suggestions) >= 5, 'An admin with MFA reads suggestion rows');
select tests.as_owner();

-- ============================================================
-- ADM-33 (G3): admin_send_waitlist_launch_alert
-- ============================================================
insert into scc_res values ('wl_g_in', public.svc_waitlist_join(null, 'scc-g-in@example.test', tests.id('scc_city_launch'), null, true, 'wl-1.0', 'web'));
insert into scc_res values ('wl_g_out', public.svc_waitlist_join(null, 'scc-g-out@example.test', tests.id('scc_city_launch'), null, false, null, 'web'));
insert into scc_res values ('wl_u_in', public.svc_waitlist_join(tests.id('scc_stu3'), null, tests.id('scc_city_launch'), null, true, 'wl-1.0', 'student_app'));
with w as (insert into public.waitlist (email, city_name) values ('scc-noid@example.test', 'scc launch') returning id)
insert into public.consent_records (user_id, document, version, granted, source, waitlist_id)
select null, 'waitlist', 'wl-1.0', true, 'web', w.id from w;
select tests.put('scc_wl_u_in', (v ->> 'waitlist_id')::uuid) from scc_res where k = 'wl_u_in';

select tests.as_user(tests.id('scc_stu1'));
select throws_ok(format($$select public.admin_send_waitlist_launch_alert(%L, 'Launch day')$$, tests.id('scc_city_launch')),
                 'P0001', 'not_allowed', 'A student cannot send the launch alert');
select tests.as_user(tests.id('admin'), 'aal1');
select throws_ok(format($$select public.admin_send_waitlist_launch_alert(%L, 'Launch day')$$, tests.id('scc_city_launch')),
                 'P0001', 'not_allowed', 'An admin without MFA (aal1) cannot send the launch alert');
select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok(format($$select public.admin_send_waitlist_launch_alert(%L, 'Launch day')$$, tests.id('scc_city_launch')),
                 'P0001', 'not_allowed', 'A moderator cannot send the launch alert');
select tests.as_user(tests.id('admin'), 'aal2');
select throws_ok(format($$select public.admin_send_waitlist_launch_alert(%L, 'Launch day')$$, tests.id('scc_city_soon')),
                 'P0001', 'not_allowed', 'The launch alert needs a live city');
select throws_ok(format($$select public.admin_send_waitlist_launch_alert(%L, 'x')$$, tests.id('scc_city_launch')),
                 'P0001', 'reason_required', 'The launch alert needs a reason');
select throws_ok($$select public.admin_send_waitlist_launch_alert(gen_random_uuid(), 'Launch day')$$,
                 'P0001', 'not_found', 'An unknown city is not found');
select is(public.admin_send_waitlist_launch_alert(tests.id('scc_city_launch'), 'Launch day'),
          '{"queued_users": 1, "queued_guests": 2, "skipped_no_consent": 1}'::jsonb,
          'Opted-in signed-in and guest entries (incl. a name-only entry) are queued; un-opted entries skipped');
select is(public.admin_send_waitlist_launch_alert(tests.id('scc_city_launch'), 'Launch day'),
          '{"queued_users": 0, "queued_guests": 0, "skipped_no_consent": 1}'::jsonb,
          'A second send queues nothing (idempotent)');
select tests.as_owner();
select is((select count(*)::int from private.message_queue q where q.type_key = 'waitlist.launch_alert'
             and q.dedupe_key in (select 'waitlist_alert:' || w.id from public.waitlist w
                                  where w.city_id = tests.id('scc_city_launch') or lower(w.city_name) = 'scc launch')),
          3, 'Three launch-alert messages are queued, one per opted-in entry');
select is((select (q.recipient_id = tests.id('scc_stu3'))::text || ':' || (q.payload ? 'email')::text
           from private.message_queue q where q.dedupe_key = 'waitlist_alert:' || tests.id('scc_wl_u_in')),
          'true:false', 'A signed-in entry is addressed by recipient id, with no email in the payload');
select is((select q.recipient_id is null and q.payload ->> 'email' = 'scc-noid@example.test' and q.payload ->> 'city_slug' = 'scc-launch'
           from private.message_queue q join public.waitlist w on q.dedupe_key = 'waitlist_alert:' || w.id
           where w.email = 'scc-noid@example.test'), true,
          'A guest entry carries its email and the city slug in the payload');
select is((select count(*) filter (where w.notified_at is not null) || ':' || count(*) filter (where w.notified_at is null)
           from public.waitlist w where w.city_id = tests.id('scc_city_launch') or lower(w.city_name) = 'scc launch'),
          '3:1', 'notified_at is set on queued entries only');
select is((select a.after from public.audit_log a where a.action = 'waitlist.launch_alert'
             and a.entity_id = tests.id('scc_city_launch')::text order by a.id limit 1),
          '{"users": 1, "guests": 2, "skipped_no_consent": 1}'::jsonb, 'The audit row holds counts only');
select is((select a.actor_type || ':' || (a.actor_id = tests.id('admin'))::text || ':' || (a.after::text !~ '@')::text
           from public.audit_log a where a.action = 'waitlist.launch_alert'
             and a.entity_id = tests.id('scc_city_launch')::text order by a.id limit 1),
          'admin:true:true', 'The audit row names the admin and carries no email');
select is((select w.notified_at from public.waitlist w where w.id = tests.id('scc_wl_guest')), null,
          'Entries for other cities are untouched');

-- ============================================================
-- STU-05 / D38a: svc_attach_referral
-- ============================================================
select tests.make_student('scc_ref1', false);
insert into scc_res values ('ref1', public.svc_attach_referral(tests.id('scc_ref1'), ' sccref1 '));
select is((select (v ->> 'attached') || ':' || (v ->> 'already_attached') || ':' || (v ->> 'partner_type') || ':'
                  || ((v ->> 'partner_id')::uuid = tests.id('scc_partner'))::text
           from scc_res where k = 'ref1'), 'true:false:ambassador:true',
          'A member with no referral attaches a code (case-insensitive) and learns the partner type');
select is((select (r.signed_up_at = p.created_at and r.verified_at is null and r.partner_id = tests.id('scc_partner')
                   and p.partner_id = tests.id('scc_partner') and p.referral_recorded_at is not null)
           from public.referrals r join public.profiles p on p.id = r.user_id where r.user_id = tests.id('scc_ref1')), true,
          'The referral keeps the sign-up time; the profile records the partner once');
select is((select array(select jsonb_object_keys(a.after) order by 1) from public.audit_log a
           where a.action = 'referral.attach' and a.actor_id = tests.id('scc_ref1')),
          array['partner_id', 'verified'], 'The attach audit row holds ids and flags only');
select is((select (r ->> 'already_attached') from (select public.svc_attach_referral(tests.id('scc_ref1'), 'SCCREF1') r) x)
          || ':' || (select count(*) from public.referrals where user_id = tests.id('scc_ref1'))::text,
          'true:1', 'The same code again is a safe replay (one referral)');
select throws_ok(format($$select public.svc_attach_referral(%L, 'OTHERSOC')$$, tests.id('scc_ref1')),
                 'P0001', 'referral_already_recorded', 'A recorded code can never be changed');
select tests.make_student('scc_ref2', false);
insert into public.referrals (partner_id, user_id, city_id) values (tests.id('partner2'), tests.id('scc_ref2'), tests.id('city'));
select throws_ok(format($$select public.svc_attach_referral(%L, 'SCCREF1')$$, tests.id('scc_ref2')),
                 'P0001', 'referral_already_recorded', 'A student with a referral row cannot add another code');
select tests.make_student('scc_ref3', false);
update public.profiles set created_at = now() - interval '8 days' where id = tests.id('scc_ref3');
select is(pg_temp.scc_err(format($$select public.svc_attach_referral(%L, 'SCCREF1')$$, tests.id('scc_ref3'))),
          'referral_window_closed|{"days": 7}', 'After 7 days the window is closed and the detail carries days');
select tests.make_student('scc_ref4', false);
update public.profiles set created_at = now() - interval '6 days' where id = tests.id('scc_ref4');
select is((select r ->> 'attached' from (select public.svc_attach_referral(tests.id('scc_ref4'), 'SCCREF1') r) x),
          'true', 'Six days after sign-up a code can still be added');
select tests.make_student('scc_ref5', false);
select throws_ok(format($$select public.svc_attach_referral(%L, 'NOPE99')$$, tests.id('scc_ref5')),
                 'P0001', 'invalid_partner_code', 'An unknown code is refused');
select throws_ok(format($$select public.svc_attach_referral(%L, 'ab')$$, tests.id('scc_ref5')),
                 'P0001', 'invalid_partner_code', 'A malformed code is refused');
select throws_ok(format($$select public.svc_attach_referral(%L, 'SCCPAUSE')$$, tests.id('scc_ref5')),
                 'P0001', 'invalid_partner_code', 'A paused partner''s code is refused');
select tests.make_student('scc_ref6', false);
insert into public.partner_users (partner_id, user_id) values (tests.id('scc_partner_self'), tests.id('scc_ref6'));
select throws_ok(format($$select public.svc_attach_referral(%L, 'SCCSELF')$$, tests.id('scc_ref6')),
                 'P0001', 'invalid_partner_code', 'A partner member cannot refer themselves');
select tests.make_student('scc_ref7', true);
select public.svc_attach_referral(tests.id('scc_ref7'), 'SCCREF1');
select is((select string_agg(e.kind || ':' || e.status::text, ',' order by e.kind) from public.partner_earnings e
           join public.referrals r on r.id = e.referral_id where r.user_id = tests.id('scc_ref7')),
          'verification:pending', 'A verified student attaching a code earns the partner the verification half');
select tests.make_student('scc_ref8', true);
select tests.make_offer('scc_offer_red', p_branches => array['scc_branch_a'], p_business => 'scc_biz');
insert into public.redemptions (user_id, offer_id, business_id, branch_id, method, local_date)
values (tests.id('scc_ref8'), tests.id('scc_offer_red'), tests.id('scc_biz'), tests.id('scc_branch_a'), 'swipe', current_date);
select public.svc_attach_referral(tests.id('scc_ref8'), 'SCCREF1');
select public.svc_attach_referral(tests.id('scc_ref8'), 'SCCREF1');
select is((select string_agg(e.kind || ':' || e.status::text, ',' order by e.kind) from public.partner_earnings e
           join public.referrals r on r.id = e.referral_id where r.user_id = tests.id('scc_ref8')),
          'first_redemption:pending,verification:pending',
          'A verified student who already redeemed earns both halves once, even when replayed');
select throws_ok(format($$select public.svc_attach_referral(%L, 'SCCREF1')$$, tests.id('scc_susp')),
                 'P0001', 'account_inactive', 'A suspended student cannot attach a code');
select throws_ok($$select public.svc_attach_referral(gen_random_uuid(), 'SCCREF1')$$,
                 'P0001', 'not_found', 'An unknown user has no profile');
select tests.as_user(tests.id('scc_ref5'));
select throws_ok(format($$update public.profiles set partner_id = %L where id = auth.uid()$$, tests.id('scc_partner')),
                 '42501', null, 'A student still cannot set partner_id directly');
select tests.as_owner();

-- ============================================================
-- Cases fixtures (BA-22, STU-60, BP-104)
-- ============================================================
select tests.make_offer('scc_offer_a', p_branches => array['scc_branch_a'], p_business => 'scc_biz');
select tests.make_offer('scc_offer_b', p_branches => array['scc_branch_b'], p_business => 'scc_biz');
select pg_temp.scc_case('scc_case_a', 'scc_branch_a', 'waiting_student', null, null, null, interval '3 hours', 'scc_offer_a');
select pg_temp.scc_case('scc_case_b', 'scc_branch_b', 'waiting_business', null, null, null, interval '2 hours');
select pg_temp.scc_case('scc_case_c', null, 'received', null, null, null, interval '1 hour');
select pg_temp.scc_case('scc_case_up', 'scc_branch_a', 'resolved', 'business_fixed', true, interval '1 day', interval '5 days', 'scc_offer_a');
select pg_temp.scc_case('scc_case_old', 'scc_branch_a', 'resolved', 'business_fixed', true, interval '15 days', interval '20 days');
select pg_temp.scc_case('scc_case_closed', 'scc_branch_a', 'closed', 'not_upheld', false, interval '2 days', interval '6 days');
select pg_temp.scc_case('scc_case_upb', 'scc_branch_b', 'resolved', 'business_fixed', true, interval '1 day', interval '4 days');
update public.cases set report_count = 2 where id = tests.id('scc_case_a');
select tests.make_student('scc_rep1', false);
select tests.make_student('scc_rep2', false);
select tests.make_student('scc_rep3', false);
insert into public.reports (case_id, reporter_id, business_id, branch_id, offer_id, reason, comment, photo_path, created_at) values
  (tests.id('scc_case_a'), tests.id('scc_rep1'), tests.id('scc_biz'), tests.id('scc_branch_a'), tests.id('scc_offer_a'),
   'store_refused', 'Refused at the till', 'reports/x.jpg', now() - interval '3 hours'),
  (tests.id('scc_case_c'), tests.id('scc_rep1'), tests.id('scc_biz'), null, null, 'wrong_info', null, null, now() - interval '1 hour'),
  (tests.id('scc_case_up'), tests.id('scc_rep1'), tests.id('scc_biz'), tests.id('scc_branch_a'), tests.id('scc_offer_a'),
   'store_refused', null, null, now() - interval '5 days'),
  (tests.id('scc_case_a'), tests.id('scc_rep2'), tests.id('scc_biz'), tests.id('scc_branch_a'), tests.id('scc_offer_a'),
   'store_refused', 'Same here', null, now() - interval '150 minutes'),
  (tests.id('scc_case_closed'), tests.id('scc_rep2'), tests.id('scc_biz'), tests.id('scc_branch_a'), null,
   'other', null, null, now() - interval '6 days'),
  (tests.id('scc_case_b'), tests.id('scc_rep3'), tests.id('scc_biz'), tests.id('scc_branch_b'), null,
   'closed_or_moved', null, null, now() - interval '2 hours');
insert into public.case_messages (case_id, author_type, visible_to, body, created_at) values
  (tests.id('scc_case_a'), 'admin', 'both', 'We are looking into it', now() - interval '30 minutes'),
  (tests.id('scc_case_a'), 'admin', 'internal', 'Internal note', now() - interval '10 minutes'),
  (tests.id('scc_case_a'), 'business', 'both', 'Sorry about that', now() - interval '5 minutes');

-- ============================================================
-- STU-60: get_my_reports
-- ============================================================
select tests.as_user(tests.id('scc_rep1'));
select is((select array_agg(i ->> 'case_id' order by o) from jsonb_array_elements(public.get_my_reports() -> 'items') with ordinality t(i, o)),
          array[tests.id('scc_case_c'), tests.id('scc_case_a'), tests.id('scc_case_up')]::text[],
          'A student sees their own three reports, newest first');
select is((select array_agg(i ->> 'status' order by o) from jsonb_array_elements(public.get_my_reports() -> 'items') with ordinality t(i, o)),
          array['received', 'needs_info', 'resolved'], 'Statuses are student-facing (waiting_student -> needs_info)');
select is((select count(*)::int from jsonb_array_elements(public.get_my_reports() -> 'items') i
           where i ?| array['assigned_admin', 'report_count', 'upheld', 'resolved_by', 'business_deadline_at', 'reporter_id', 'photo_path']),
          0, 'No admin ids, counts, upheld, deadlines, reporter ids or photo paths are returned');
select is((select (i ->> 'last_reply_at')::timestamptz || '|' || (i ->> 'has_photo') || '|' || (i ->> 'business_name') || '|' || (i ->> 'branch_name')
           from jsonb_array_elements(public.get_my_reports() -> 'items') i where i ->> 'case_id' = tests.id('scc_case_a')::text),
          (now() - interval '30 minutes')::text || '|true|Scc Cafe|Scc Branch A',
          'last_reply_at ignores internal and business messages; names and has_photo are joined in');
select is((with p1 as (select public.get_my_reports(null, 1) r),
               p2 as (select public.get_my_reports((select r ->> 'next_cursor' from p1), 1) r),
               p3 as (select public.get_my_reports((select r ->> 'next_cursor' from p2), 1) r)
           select array[(select r -> 'items' -> 0 ->> 'case_id' from p1), (select r -> 'items' -> 0 ->> 'case_id' from p2),
                        (select r -> 'items' -> 0 ->> 'case_id' from p3), coalesce((select r ->> 'next_cursor' from p3), 'none')]),
          array[tests.id('scc_case_c'), tests.id('scc_case_a'), tests.id('scc_case_up')]::text[] || array['none'],
          'Paging with limit 1 walks three pages without overlap and ends with no cursor');
select throws_ok($$select public.get_my_reports('not a cursor!')$$, 'P0001', 'validation_failed', 'A garbage cursor is refused');
select throws_ok(format($$select public.get_my_reports(%L)$$,
                        rtrim(translate(encode(convert_to('{"x":1}', 'UTF8'), 'base64'), '+/', '-_'), '=')),
                 'P0001', 'validation_failed', 'A well-formed but foreign cursor is refused');
select tests.as_user(tests.id('scc_rep2'));
select is((select array_agg((i ->> 'case_id') || ':' || (i ->> 'status') || ':' || (i ->> 'can_reply') order by o)
           from jsonb_array_elements(public.get_my_reports() -> 'items') with ordinality t(i, o)),
          array[tests.id('scc_case_a') || ':needs_info:true', tests.id('scc_case_closed') || ':closed:false'],
          'Another student sees only their own reports; closed cases cannot be replied to');
select tests.as_user(tests.id('scc_rep3'));
select is((select public.get_my_reports() -> 'items' -> 0 ->> 'status'), 'investigating',
          'waiting_business is shown to the student as investigating');
select tests.as_user(tests.id('scc_staff'));
select is(public.get_my_reports() -> 'items', '[]'::jsonb, 'A staff device sees no reports');
select tests.as_anon();
select throws_ok($$select public.get_my_reports()$$, '42501', null, 'Guests cannot call get_my_reports');
select tests.as_owner();

-- ============================================================
-- BA-22 / BP-44 (G1): get_business_cases
-- ============================================================
insert into scc_res
select 'case_up_end', to_jsonb(least(private.add_local_days(c.resolved_at, 14), c.resolved_at + interval '14 days'))
from public.cases c where c.id = tests.id('scc_case_up');

select tests.as_user(tests.id('scc_owner'));
select is((select array_agg(i ->> 'case_id' order by i ->> 'case_id')
           from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz')) -> 'items') i),
          (select array_agg(x::text order by x::text) from unnest(array[tests.id('scc_case_a'), tests.id('scc_case_b'), tests.id('scc_case_c'),
                tests.id('scc_case_up'), tests.id('scc_case_old'), tests.id('scc_case_closed'), tests.id('scc_case_upb')]) x),
          'The owner sees every case of the business, incl. branch-less online cases');
select is((select count(*)::int from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz'), 'open') -> 'items')), 3,
          'p_status open lists unresolved cases');
select is((select count(*)::int from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz'), 'closed') -> 'items')), 4,
          'p_status closed lists resolved and closed cases');
select throws_ok(format($$select public.get_business_cases(%L, 'bogus')$$, tests.id('scc_biz')),
                 'P0001', 'validation_failed', 'An unknown status filter is refused');
select is((select count(*)::int from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz'), null, tests.id('scc_case_c')) -> 'items')),
          1, 'p_case_id returns the one visible case');
select is((select array(select jsonb_object_keys(r) order by 1)
           from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz'), null, tests.id('scc_case_a')) -> 'items' -> 0 -> 'reporters') r
           limit 1), array['comment', 'first_name', 'reason', 'reported_at'],
          'Reporter entries carry first name, time, reason and comment only');
select is((select jsonb_path_exists(j, '$.**.photo_path') or jsonb_path_exists(j, '$.**.reporter_id')
                  or jsonb_path_exists(j, '$.**.email') or jsonb_path_exists(j, '$.**.assigned_admin')
                  or jsonb_path_exists(j, '$.**.resolved_by')
           from (select public.get_business_cases(tests.id('scc_biz')) j) x), false,
          'No photo path, reporter id, email or admin id appears anywhere in the inbox');
select is((select jsonb_array_length(i -> 'reporters') || ':' || (i ->> 'report_count') || ':' || (i -> 'reporters' -> 0 ->> 'first_name')
           from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz'), null, tests.id('scc_case_a')) -> 'items') i),
          '2:2:Scc_rep1', 'An attached report shows both reporters (oldest first) and the report count');
select is((with p1 as (select public.get_business_cases(tests.id('scc_biz'), null, null, null, 3) r),
               p2 as (select public.get_business_cases(tests.id('scc_biz'), null, null, (select r ->> 'next_cursor' from p1), 3) r),
               p3 as (select public.get_business_cases(tests.id('scc_biz'), null, null, (select r ->> 'next_cursor' from p2), 3) r),
               ids as (select i ->> 'case_id' as id from p1, jsonb_array_elements(p1.r -> 'items') i
                       union all select i ->> 'case_id' from p2, jsonb_array_elements(p2.r -> 'items') i
                       union all select i ->> 'case_id' from p3, jsonb_array_elements(p3.r -> 'items') i)
           select (select count(distinct id) from ids) || ':' || (select count(*) from ids) || ':'
                  || coalesce((select r ->> 'next_cursor' from p3), 'none')),
          '7:7:none', 'Paging with limit 3 returns all seven cases once over three pages');
select throws_ok(format($$select public.get_business_cases(%L, null, null, %L)$$, tests.id('scc_biz'), 'eyJ0IjoxfQ'),
                 'P0001', 'validation_failed', 'A tampered cursor is refused');
select is((select (i -> 'appeal' ->> 'appealable') || ':' || (i -> 'appeal' ->> 'can_appeal') || ':'
                  || ((i -> 'appeal' ->> 'window_ends_at')::timestamptz = (select (v #>> '{}')::timestamptz from scc_res where k = 'case_up_end'))::text
           from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz'), null, tests.id('scc_case_up')) -> 'items') i),
          'true:true:true', 'An upheld case carries an open appeal block ending 14 local days after the decision');
select is((select count(*)::int from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz')) -> 'items') i
           where i ->> 'case_id' in (tests.id('scc_case_a')::text, tests.id('scc_case_closed')::text) and i -> 'appeal' <> 'null'::jsonb),
          0, 'Open and not-upheld cases have no appeal block');
select tests.as_owner();
update public.reports set reporter_id = null where case_id = tests.id('scc_case_b');
select tests.as_user(tests.id('scc_owner'));
select is((select (i -> 'reporters' -> 0 -> 'first_name') = 'null'::jsonb
           from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz'), null, tests.id('scc_case_b')) -> 'items') i), true,
          'A deleted reporter shows a null first name and the case is still listed');
select tests.as_user(tests.id('scc_mgr'));
select is((select array_agg(i ->> 'case_id' order by i ->> 'case_id')
           from jsonb_array_elements(public.get_business_cases(tests.id('scc_biz')) -> 'items') i),
          (select array_agg(x::text order by x::text) from unnest(array[tests.id('scc_case_a'), tests.id('scc_case_up'),
                tests.id('scc_case_old'), tests.id('scc_case_closed')]) x),
          'A manager sees only cases on their own Issues branches');
select throws_ok(format($$select public.get_business_cases(%L, null, %L)$$, tests.id('scc_biz'), tests.id('scc_case_b')),
                 'P0001', 'not_found', 'A case on another branch is not found for the manager (never revealed)');
select tests.as_user(tests.id('scc_mgr2'));
select throws_ok(format($$select public.get_business_cases(%L)$$, tests.id('scc_biz')),
                 'P0001', 'not_allowed', 'A manager without the Issues switch is refused');
select tests.as_user(tests.id('owner2'));
select throws_ok(format($$select public.get_business_cases(%L)$$, tests.id('scc_biz')),
                 'P0001', 'not_allowed', 'Another business''s owner is refused');
select tests.as_user(tests.id('scc_staff'));
select throws_ok(format($$select public.get_business_cases(%L)$$, tests.id('scc_biz')),
                 'P0001', 'not_allowed', 'A staff device is refused');
select tests.as_user(tests.id('scc_rep1'));
select throws_ok(format($$select public.get_business_cases(%L)$$, tests.id('scc_biz')),
                 'P0001', 'not_allowed', 'A student is refused');
select tests.as_anon();
select throws_ok(format($$select public.get_business_cases(%L)$$, tests.id('scc_biz')),
                 '42501', null, 'Guests cannot call get_business_cases');
select tests.as_owner();

-- ============================================================
-- BP-104: get_business_decisions and the svc_submit_appeal scope change
-- ============================================================
with s as (insert into public.strikes (business_id, offer_id, reason, issued_at)
           values (tests.id('scc_biz'), tests.id('scc_offer_a'), 'Upheld report: store_refused', now() - interval '2 days') returning id)
select tests.put('scc_strike_a', id) from s;
with s as (insert into public.strikes (business_id, offer_id, reason, issued_at)
           values (tests.id('scc_biz'), tests.id('scc_offer_b'), 'Upheld report: other', now() - interval '2 days') returning id)
select tests.put('scc_strike_b', id) from s;
with s as (insert into public.strikes (business_id, reason, issued_at)
           values (tests.id('scc_biz'), 'Account-level strike', now() - interval '3 days') returning id)
select tests.put('scc_strike_none', id) from s;
with s as (insert into public.strikes (business_id, offer_id, reason, issued_at, revoked_at)
           values (tests.id('scc_biz'), tests.id('scc_offer_a'), 'Revoked', now() - interval '4 days', now()) returning id)
select tests.put('scc_strike_rev', id) from s;
select tests.make_offer('scc_offer_ap', p_branches => array['scc_branch_a'], p_business => 'scc_biz');
update public.offers set status = 'paused', paused_by = 'system' where id = tests.id('scc_offer_ap');
insert into public.audit_log (at, actor_type, action, entity, entity_id, after)
values (now() - interval '1 hour', 'system', 'offer.auto_paused', 'public.offers', tests.id('scc_offer_ap')::text,
        jsonb_build_object('business_id', tests.id('scc_biz')));

select tests.as_user(tests.id('scc_owner'));
select is((select array_agg(i ->> 'subject_type' || ':' || (i ->> 'subject_id') order by i ->> 'subject_id')
           from jsonb_array_elements(public.get_business_decisions(tests.id('scc_biz')) -> 'items') i),
          (select array_agg(x order by split_part(x, ':', 2)) from unnest(array[
             'case:' || tests.id('scc_case_up'), 'case:' || tests.id('scc_case_old'), 'case:' || tests.id('scc_case_upb'),
             'strike:' || tests.id('scc_strike_a'), 'strike:' || tests.id('scc_strike_b'), 'strike:' || tests.id('scc_strike_none'),
             'auto_pause:' || tests.id('scc_offer_ap')]) x),
          'The owner sees upheld cases, live strikes and automatic pauses (not revoked or not-upheld ones)');
select is((select (i -> 'appeal' ->> 'decision_at')::timestamptz = now() - interval '1 hour'
           from jsonb_array_elements(public.get_business_decisions(tests.id('scc_biz')) -> 'items') i
           where i ->> 'subject_type' = 'auto_pause'), true, 'An automatic pause is dated by its audit row');
select tests.as_user(tests.id('scc_mgr'));
select is((select array_agg(i ->> 'subject_id' order by i ->> 'subject_id')
           from jsonb_array_elements(public.get_business_decisions(tests.id('scc_biz')) -> 'items') i),
          (select array_agg(x::text order by x::text) from unnest(array[tests.id('scc_case_up'), tests.id('scc_case_old'),
                tests.id('scc_strike_a'), tests.id('scc_offer_ap')]) x),
          'A manager sees decisions on their own branches only');
select is((select string_agg(i -> 'appeal' ->> 'appealable', ':' order by (i ->> 'subject_id') = tests.id('scc_case_old')::text)
           from jsonb_array_elements(public.get_business_decisions(tests.id('scc_biz')) -> 'items') i
           where i ->> 'subject_id' in (tests.id('scc_case_up')::text, tests.id('scc_case_old')::text)),
          'true:false', 'A 1-day-old upheld case is appealable; a 15-day-old one is listed but closed');
select tests.as_user(tests.id('owner2'));
select throws_ok(format($$select public.get_business_decisions(%L)$$, tests.id('scc_biz')),
                 'P0001', 'not_allowed', 'Another business''s decisions are refused');
select tests.as_user(tests.id('scc_staff'));
select throws_ok(format($$select public.get_business_decisions(%L)$$, tests.id('scc_biz')),
                 'P0001', 'not_allowed', 'A staff device cannot read decisions');
select tests.as_user(tests.id('scc_rep1'));
select throws_ok(format($$select public.get_business_decisions(%L)$$, tests.id('scc_biz')),
                 'P0001', 'not_allowed', 'A student cannot read decisions');
select tests.as_anon();
select throws_ok(format($$select public.get_business_decisions(%L)$$, tests.id('scc_biz')),
                 '42501', null, 'Guests cannot call get_business_decisions');
select tests.as_owner();

select throws_ok(format($$select public.svc_submit_appeal(%L, 'business', %L, 'case', %L, 'Please review')$$,
                        tests.id('scc_mgr'), tests.id('scc_biz'), tests.id('scc_case_upb')),
                 'P0001', 'not_allowed', 'A manager cannot appeal a case on another branch (founder §2.3)');
insert into scc_res values ('appeal_upb', public.svc_submit_appeal(tests.id('scc_owner'), 'business', tests.id('scc_biz'), 'case',
                                                                   tests.id('scc_case_upb'), 'Please review'));
select is((select v ->> 'status' from scc_res where k = 'appeal_upb'), 'submitted', 'The owner can appeal it');
select ok((select bool_or(q.recipient_id = tests.id('admin'))
                  and bool_and(q.payload ?& array['appeal_id', 'appellant_type', 'subject_type', 'reply_due_at']
                               and not q.payload ? 'body')
           from private.message_queue q
           where q.type_key = 'admin.appeal_received'
             and q.payload ->> 'appeal_id' = (select v ->> 'appeal_id' from scc_res where k = 'appeal_upb')),
          'STUCO admins are emailed about a new appeal, ids only (review fix: D47 email workflow, BP-104)');
select is((select v -> '_broadcasts' from scc_res where k = 'appeal_upb'),
          (select jsonb_build_array(jsonb_build_object('topic', 'admin:queue', 'event', 'queue_changed',
                    'payload', jsonb_build_object('entity', 'appeal', 'id', v ->> 'appeal_id'), 'private', true))
           from scc_res where k = 'appeal_upb'),
          'svc_submit_appeal returns the admin:queue broadcast for its Edge caller (R5)');
select is((select count(*)::int from realtime.messages m
           where m.topic = 'admin:queue' and m.payload ->> 'id' = (select v ->> 'appeal_id' from scc_res where k = 'appeal_upb')),
          0, 'svc_submit_appeal no longer broadcasts from SQL');
select throws_ok(format($$select public.svc_submit_appeal(%L, 'business', %L, 'strike', %L, 'Please review')$$,
                        tests.id('scc_mgr'), tests.id('scc_biz'), tests.id('scc_strike_none')),
                 'P0001', 'not_allowed', 'A manager cannot appeal a strike without an offer');
select is((public.svc_submit_appeal(tests.id('scc_owner'), 'business', tests.id('scc_biz'), 'strike', tests.id('scc_strike_none'),
                                    'Please review') ->> 'status'), 'submitted', 'The owner can appeal a strike without an offer');
select is((public.svc_submit_appeal(tests.id('scc_mgr'), 'business', tests.id('scc_biz'), 'strike', tests.id('scc_strike_a'),
                                    'Please review') ->> 'status'), 'submitted', 'A manager can appeal a strike on an offer at their branch');
select throws_ok(format($$select public.svc_submit_appeal(%L, 'business', %L, 'case', %L, 'Late')$$,
                        tests.id('scc_owner'), tests.id('scc_biz'), tests.id('scc_case_old')),
                 'P0001', 'appeal_window_closed', 'The 14-day window still applies');
select tests.as_user(tests.id('scc_owner'));
select is((select (i -> 'appeal' -> 'appeal' ->> 'status') || ':' || (i -> 'appeal' ->> 'appealable') || ':'
                  || ((i -> 'appeal' -> 'appeal' ->> 'appeal_id') is not null)::text
           from jsonb_array_elements(public.get_business_decisions(tests.id('scc_biz')) -> 'items') i
           where i ->> 'subject_id' = tests.id('scc_strike_a')::text),
          'submitted:false:true', 'After an appeal the block shows it and is no longer appealable');
select tests.as_owner();
update public.appeals set status = 'withdrawn' where subject_id = tests.id('scc_strike_a');
select tests.as_user(tests.id('scc_owner'));
select is((select (i -> 'appeal' -> 'appeal')::text || ':' || (i -> 'appeal' ->> 'appealable')
           from jsonb_array_elements(public.get_business_decisions(tests.id('scc_biz')) -> 'items') i
           where i ->> 'subject_id' = tests.id('scc_strike_a')::text),
          'null:true', 'A withdrawn appeal frees the subject inside the window');
select tests.as_owner();

-- ============================================================
-- BA-32 / STU-83 / INF-17: analytics consent
-- ============================================================
select tests.put('scc_pu', tests.new_user('scc_pu@example.test'));
insert into public.partner_users (partner_id, user_id) values (tests.id('scc_partner'), tests.id('scc_pu')),
                                                         (tests.id('scc_partner_paused'), tests.id('scc_pu'));
select tests.put('scc_newbu', tests.new_user('scc_newbu@example.test'));

select tests.as_user(tests.id('scc_owner'));
select throws_ok($$update public.business_users set analytics_opt_in = true where user_id = auth.uid()$$,
                 '42501', null, 'An owner cannot flip analytics_opt_in directly');
select throws_ok($$update public.business_users set analytics_opt_in_at = now() where user_id = auth.uid()$$,
                 '42501', null, 'An owner cannot stamp analytics_opt_in_at directly');
select tests.as_user(tests.id('scc_newbu'));
select lives_ok($$insert into public.business_users (user_id, full_name, email, analytics_opt_in, analytics_opt_in_at)
                  values (auth.uid(), 'New Person', 'scc_newbu@example.test', true, now())$$,
                'A new business user can insert their own row');
select tests.as_owner();
select is((select analytics_opt_in::text || ':' || coalesce(analytics_opt_in_at::text, 'null') from public.business_users
           where user_id = tests.id('scc_newbu')), 'false:null', 'A client insert always starts opted out');
select tests.as_user(tests.id('admin'), 'aal2');
select throws_ok(format($$update public.profiles set analytics_opt_in = true where id = %L$$, tests.id('scc_rep2')),
                 '42501', null, 'An admin cannot opt a student in (guard beats the admin bypass)');
select throws_ok(format($$update public.partner_users set analytics_opt_in = true where user_id = %L$$, tests.id('scc_pu')),
                 '42501', null, 'An admin cannot opt a partner user in');

select tests.as_user(tests.id('scc_owner'));
select is((select (r ->> 'changed') || ':' || (r ->> 'analytics_opt_in') || ':' || (r ->> 'surface')
           from (select public.set_analytics_consent('business', true, 'privacy-1.0') r) x),
          'true:true:business', 'An owner opts in through set_analytics_consent');
select tests.as_owner();
select is((select (bu.analytics_opt_in_at is not null)::text || ':' || count(cr.id) || ':' || string_agg(cr.source || '/' || cr.granted || '/' || cr.version, ',')
           from public.business_users bu left join public.consent_records cr on cr.user_id = bu.user_id and cr.document = 'analytics'
           where bu.user_id = tests.id('scc_owner') group by bu.analytics_opt_in_at),
          'true:1:business_app/true/privacy-1.0', 'Opting in stamps the time and writes one analytics consent row');
select tests.as_user(tests.id('scc_owner'));
select is((select r ->> 'changed' from (select public.set_analytics_consent('business', true, 'privacy-1.0') r) x), 'false',
          'Opting in again is a no-op');
select is((select r ->> 'changed' || ':' || (r -> 'analytics_opt_in_at')::text
           from (select public.set_analytics_consent('business', false, 'privacy-1.0') r) x), 'true:null',
          'Withdrawing clears the timestamp');
select tests.as_owner();
select is((select count(*)::text || ':' || count(*) filter (where not granted)::text from public.consent_records
           where user_id = tests.id('scc_owner') and document = 'analytics'), '2:1',
          'The repeat wrote nothing; the withdrawal wrote a granted=false row');
select tests.as_user(tests.id('scc_mgr'));
select is((select r ->> 'changed' from (select public.set_analytics_consent('business', true, 'privacy-1.0') r) x), 'true',
          'A manager can opt in');
select tests.as_user(tests.id('scc_staff'));
select throws_ok($$select public.set_analytics_consent('business', true, 'privacy-1.0')$$,
                 'P0001', 'forbidden', 'A staff device can never opt in (D59)');
select tests.as_user(tests.id('scc_rep1'));
select throws_ok($$select public.set_analytics_consent('business', true, 'privacy-1.0')$$,
                 'P0001', 'not_found', 'A student has no business account to opt in');
select is((select r ->> 'changed' from (select public.set_analytics_consent('student', true, 'privacy-1.0') r) x), 'true',
          'A student opts in through set_analytics_consent');
select throws_ok($$update public.profiles set analytics_opt_in = false where id = auth.uid()$$,
                 '42501', null, 'A student can no longer flip analytics_opt_in directly (STU-83)');
select throws_ok($$select public.set_analytics_consent('kiosk', true, 'privacy-1.0')$$,
                 'P0001', 'validation_failed', 'An unknown surface is refused');
select throws_ok($$select public.set_analytics_consent('student', true, '  ')$$,
                 'P0001', 'validation_failed', 'An empty version is refused');
select throws_ok(format($$select public.set_analytics_consent('student', true, %L)$$, repeat('v', 41)),
                 'P0001', 'validation_failed', 'A version over 40 characters is refused');
select throws_ok($$select public.set_analytics_consent('student', true, 'privacy-1.0', 'fax')$$,
                 'P0001', 'validation_failed', 'An unknown source is refused');
select throws_ok($$select public.set_analytics_consent('student', null, 'privacy-1.0')$$,
                 'P0001', 'validation_failed', 'A missing choice is refused');
select tests.as_user(tests.id('scc_pu'));
select is((select r ->> 'changed' from (select public.set_analytics_consent('partner', true, 'privacy-1.0') r) x), 'true',
          'A partner user opts in');
select tests.as_anon();
select throws_ok($$select public.set_analytics_consent('student', true, 'privacy-1.0')$$,
                 '42501', null, 'Guests cannot call set_analytics_consent');
select tests.as_owner();
select is((select (select count(*) from public.partner_users pu where pu.user_id = tests.id('scc_pu') and pu.analytics_opt_in)::text
                  || ':' || count(*)::text || ':' || string_agg(cr.source, ',')
           from public.consent_records cr where cr.user_id = tests.id('scc_pu') and cr.document = 'analytics'),
          '2:1:web', 'Partner consent covers every partner row of the person, with one consent row');
select is((select p.analytics_opt_in::text || ':' || (p.analytics_opt_in_at is not null)::text || ':'
                  || (select string_agg(cr.source || '/' || cr.granted, ',') from public.consent_records cr
                      where cr.user_id = p.id and cr.document = 'analytics')
           from public.profiles p where p.id = tests.id('scc_rep1')),
          'true:true:student_app/true', 'Student analytics consent is logged in consent_records (STU-83)');

select is((select (r ->> 'distinct_id')::uuid = p.analytics_id and (r ->> 'distinct_id')::uuid <> p.id and (r ->> 'opt_in')::boolean
           from public.profiles p, lateral (select public.svc_analytics_identity(p.id, 'student') r) x
           where p.id = tests.id('scc_rep1')), true,
          'svc_analytics_identity gives an opted-in student''s analytics id, never the user id');
select is(public.svc_analytics_identity(tests.id('scc_rep2'), 'student'),
          '{"distinct_id": null, "opt_in": false, "reason": "not_opted_in"}'::jsonb, 'A student not opted in has no identity');
select is(public.svc_analytics_identity(tests.id('scc_staff'), 'business'),
          '{"distinct_id": null, "opt_in": false, "reason": "staff_device"}'::jsonb, 'A staff device never has an identity');
select is((select (public.svc_analytics_identity(bu.user_id, 'business') ->> 'distinct_id')::uuid = bu.analytics_id
           from public.business_users bu where bu.user_id = tests.id('scc_mgr')), true,
          'An opted-in manager is identified by their business analytics id');
select is((select (public.svc_analytics_identity(pu.user_id, 'partner', pu.partner_id) ->> 'distinct_id')::uuid = pu.analytics_id
           from public.partner_users pu where pu.user_id = tests.id('scc_pu') and pu.partner_id = tests.id('scc_partner_paused')), true,
          'A partner user is identified by the analytics id of the chosen partner row');
select throws_ok(format($$select public.svc_analytics_identity(%L, 'admin')$$, tests.id('scc_rep1')),
                 'P0001', 'validation_failed', 'svc_analytics_identity refuses an unknown surface');

-- ============================================================
-- OQ-GAP-30 / D74 / Flow 27: svc_profile_bootstrap
-- ============================================================
select tests.put('scc_boot1', tests.new_user('scc_boot1@example.test'));
select public.svc_profile_bootstrap(tests.id('scc_boot1'), 'Bea', 'B', '2004-05-05', 'scc_boot1@example.test', true,
                                    'terms-1.0', false, null, null, null, 'student_app', 'privacy-2.0');
select is((select string_agg(document || '=' || version, ',' order by document) from public.consent_records
           where user_id = tests.id('scc_boot1') and document in ('privacy', 'student_terms')),
          'privacy=privacy-2.0,student_terms=terms-1.0', 'The privacy consent row records p_privacy_version');
select tests.put('scc_boot2', tests.new_user('scc_boot2@example.test'));
select public.svc_profile_bootstrap(tests.id('scc_boot2'), 'Bo', 'B', '2004-05-05', 'scc_boot2@example.test', true, 'terms-1.0');
select is((select version from public.consent_records where user_id = tests.id('scc_boot2') and document = 'privacy'),
          'terms-1.0', 'Without p_privacy_version the privacy row falls back to the terms version');
select is((public.svc_profile_bootstrap(tests.id('scc_boot1'), 'Bea', 'B', '2004-05-05', 'scc_boot1@example.test', true, 'terms-1.0')
           ->> 'created'), 'false', 'A replay for an existing profile changes nothing');
select throws_ok(format($$select public.svc_profile_bootstrap(%L, 'Cy', 'C', '2004-05-05', 'SCC_BOOT1@Example.TEST', true, 'terms-1.0')$$,
                        tests.new_user('scc_boot3@example.test')),
                 'P0001', 'login_email_in_use', 'A login email already on another profile (any case) is login_email_in_use');
select is(pg_temp.scc_err(format($$select public.svc_profile_bootstrap(%L, 'Kid', 'K', %L, 'scc_kid@example.test', true, 'terms-1.0')$$,
                                 tests.new_user('scc_kid@example.test'), current_date - interval '10 years')),
          'under_age|' || jsonb_build_object('min_age', private.setting_num('account.min_age', 16)::int)::text,
          'under_age carries the minimum age in its detail (R18)');
insert into scc_res values ('wl_boot', public.svc_waitlist_join(null, 'scc_boot4@example.test', tests.id('scc_city'), null, true, 'wl-1.0', 'web'));
insert into scc_res values ('wl_other', public.svc_waitlist_join(null, 'scc_other@example.test', tests.id('scc_city'), null, true, 'wl-1.0', 'web'));
select tests.put('scc_boot4', tests.new_user('scc_boot4@example.test'));
select public.svc_profile_bootstrap(tests.id('scc_boot4'), 'Di', 'D', '2004-05-05', 'scc_boot4@example.test', true,
                                    'terms-1.0', false, 'sccref1', null, null, 'student_app', 'privacy-2.0');
select is((select (w.user_id = tests.id('scc_boot4'))::text || ':' || coalesce(w.email::text, 'null') || ':'
                  || private.waitlist_alert_opted_in(w.id)::text
           from public.waitlist w join scc_res r on r.k = 'wl_boot' and (r.v ->> 'waitlist_id')::uuid = w.id),
          'true:null:true', 'Signing up with a guest waitlist email links the entry; its consent still counts');
select is((select string_agg(coalesce(cr.user_id::text, 'null'), ',') from public.consent_records cr
           join scc_res r on r.k = 'wl_boot' and (r.v ->> 'waitlist_id')::uuid = cr.waitlist_id),
          tests.id('scc_boot4')::text, 'The guest''s launch-alert consent is adopted by the new profile (review fix)');
select ok((select bool_or(e ->> 'document' = 'waitlist')
           from jsonb_array_elements(public.svc_export_user_data(tests.id('scc_boot4')) -> 'consents') e),
          'The data export lists the launch-alert consent of a linked waitlist entry (review fix)');
select is(public.svc_check_message(tests.id('scc_boot4'), 'waitlist.launch_alert'),
          '{"allowed": true, "channels": ["email"]}'::jsonb,
          'A student with the waitlist launch-alert consent but no marketing consent can be sent the alert (review fix)');
select is(public.svc_check_message(tests.id('scc_boot2'), 'waitlist.launch_alert') ->> 'reason', 'pref_off',
          'A student with no launch-alert consent is not sent the alert');
select is((select coalesce(w.user_id::text, 'null') || ':' || w.email::text
           from public.waitlist w join scc_res r on r.k = 'wl_other' and (r.v ->> 'waitlist_id')::uuid = w.id),
          'null:scc_other@example.test', 'A guest entry for another email is untouched');
select is((select (p.partner_id = tests.id('scc_partner') and p.referral_recorded_at is not null)
           from public.profiles p where p.id = tests.id('scc_boot4')), true,
          'A lower-case partner code at sign-up is still recognised');

select tests.as_owner();

-- ==== 15_cron_infra ====
-- section: 15_cron_infra tests: 88
-- cron-infra (Stage G): staff_devices.cleanup_idle_hours and its CHECK, admin.case_escalated seed,
-- the broadcast relay (D75), BP-45 deadlines and escalation (D48), job_offers_go_live and
-- job_privacy_complaint_alerts on the relay, mocked location as a signal only (R20) and the weekly
-- clean-up of unused anonymous staff-device users (OQ-GAP-11, SG3). Fixtures are prefixed ci_.

-- Helpers for this section only (pg_temp, gone at the end of the test transaction).
create function pg_temp.ci_anon(p_key text, p_created interval, p_anon boolean default true,
                                p_last_sign_in interval default null) returns uuid
language sql as $$
  with u as (
    insert into auth.users (id, aud, role, is_anonymous, created_at, last_sign_in_at)
    values (gen_random_uuid(), 'authenticated', 'authenticated', p_anon, now() - p_created,
            now() - coalesce(p_last_sign_in, p_created))
    returning id)
  select tests.put(p_key, u.id) from u
$$;
create function pg_temp.ci_case(p_key text, p_business uuid, p_notified interval, p_deadline interval,
                                p_status text default 'received', p_priority text default 'normal') returns uuid
language sql as $$
  with c as (
    insert into public.cases (business_id, reason, priority, status, outcome, business_notified_at,
                              business_deadline_at, created_at)
    values (p_business, 'not_as_described', p_priority::public.case_priority, p_status::public.case_status,
            case when p_status in ('resolved', 'closed') then 'not_upheld'::public.case_outcome end,
            now() - p_notified, now() + p_deadline, now() - p_notified)
    returning id)
  select tests.put(p_key, c.id) from c
$$;
-- cron-dispatch requests queued by pg_net in this transaction (pg_net sends them only once the transaction succeeds).
create temp view ci_edge as
  select q.id, convert_from(q.body, 'utf8')::jsonb as body
  from net.http_request_queue q where q.url like '%/cron-dispatch';
create temp view ci_relayed as
  select e.id, m.value as msg from ci_edge e
  cross join lateral jsonb_array_elements(e.body -> 'messages') m
  where e.body ->> 'job' = 'broadcast_relay';
create temp table ci_mark (k text primary key, id bigint);
create temp table ci_res (k text primary key, r jsonb);
create temp table ci_saved (k text primary key, v text);

-- ============================================================
-- Reference data and schedule
-- ============================================================
select is((select value from public.settings where key = 'staff_devices.cleanup_idle_hours'), '24'::jsonb,
          'staff_devices.cleanup_idle_hours is seeded at 24 hours');
select is((select client_visible from public.settings where key = 'staff_devices.cleanup_idle_hours'), false,
          'staff_devices.cleanup_idle_hours is not client-visible');
select throws_ok($$update public.settings set value = '1' where key = 'staff_devices.cleanup_idle_hours'$$,
                 '23514', null, 'The idle time cannot go below 24 hours (settings_staff_cleanup_idle_hours_range)');
select throws_ok($$update public.settings set value = '721' where key = 'staff_devices.cleanup_idle_hours'$$,
                 '23514', null, 'The idle time cannot go above 720 hours');
select throws_ok($$update public.settings set value = '24.5' where key = 'staff_devices.cleanup_idle_hours'$$,
                 '23514', null, 'The idle time is a whole number of hours');
select throws_ok($$update public.settings set value = '"48"' where key = 'staff_devices.cleanup_idle_hours'$$,
                 '23514', null, 'The idle time must be a JSON number, not a string');
select lives_ok($$update public.settings set value = '48' where key = 'staff_devices.cleanup_idle_hours'$$,
                'A whole number of hours inside 24–720 is accepted');
update public.settings set value = '24' where key = 'staff_devices.cleanup_idle_hours';
select is((select category::text || '|' || enabled || '|' || channels_allowed::text || '|' || user_controllable
           from public.notification_types where key = 'admin.case_escalated'),
          'essential|true|{email}|false', 'admin.case_escalated is an essential, email-only admin alert');
select is((select schedule || ' ' || command from cron.job where jobname = 'stuco_staff_user_cleanup'),
          '45 4 * * 0 select private.run_job(''staff_user_cleanup'')',
          'stuco_staff_user_cleanup runs weekly on Sunday at 04:45 UTC through run_job');
select is((select schedule from cron.job where jobname = 'stuco_case_deadlines'), '*/15 * * * *',
          'stuco_case_deadlines keeps its 15-minute schedule (BP-45 runs at launch, no flag)');

-- ============================================================
-- Broadcast relay (D75): pg_cron jobs hand messages to cron-dispatch, never realtime.send
-- ============================================================
select is(private.relay_message('admin:queue', 'case_escalated', '{"case_id":"x"}'),
          '[{"topic":"admin:queue","event":"case_escalated","payload":{"case_id":"x"},"private":true}]'::jsonb,
          'relay_message builds one private message as a one-element array');
select is(array[private.relay_broadcasts(null), private.relay_broadcasts('[]'), private.relay_broadcasts('{}')],
          array[0, 0, 0], 'relay_broadcasts ignores null, empty and non-array input');
insert into ci_mark select 'relay2', coalesce(max(id), 0) from net.http_request_queue;
select is(private.relay_broadcasts(private.relay_message('admin:queue', 'case_escalated', '{"case_id":"ci-1"}')
                                   || private.relay_message('stock:offer:ci', 'status', '{"status":"live"}', false)),
          2, 'relay_broadcasts reports two messages queued');
select is((select count(*)::int from ci_edge
           where id > (select id from ci_mark where k = 'relay2') and body ->> 'job' = 'broadcast_relay'
             and jsonb_array_length(body -> 'messages') = 2), 1,
          'Both messages travel in one cron-dispatch broadcast_relay request (pg_net sends it once the transaction succeeds)');
insert into ci_mark select 'relay201', coalesce(max(id), 0) from net.http_request_queue;
select is(private.relay_broadcasts((select jsonb_agg(private.relay_message('admin:queue', 'fraud_flags',
                                                       jsonb_build_object('n', g)) -> 0)
                                    from generate_series(1, 201) g)), 201,
          'relay_broadcasts accepts 201 messages');
select is((select array_agg(jsonb_array_length(body -> 'messages') order by id) from ci_edge
           where id > (select id from ci_mark where k = 'relay201') and body ->> 'job' = 'broadcast_relay'),
          array[200, 1], 'Messages are sent in batches of 200 (cron-dispatch cap)');

-- ============================================================
-- BP-45: reminders relative to the deadline, escalation with audit + admin email, relay
-- ============================================================
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id, deleted_at)
           values ('CI Closed Shop', 'ci-closed-shop', 'approved', 'free', tests.id('city'), now() - interval '1 day')
           returning id)
select tests.put('ci_biz_closed', b.id) from b;
select pg_temp.ci_case('ci_case_24',       tests.id('biz'), interval '25 hours', interval '23 hours');
select pg_temp.ci_case('ci_case_44',       tests.id('biz'), interval '45 hours', interval '3 hours');
select pg_temp.ci_case('ci_case_esc',      tests.id('biz'), interval '49 hours', interval '-1 hour');
select pg_temp.ci_case('ci_case_far',      tests.id('biz'), interval '25 hours', interval '30 hours');
select pg_temp.ci_case('ci_case_replied',  tests.id('biz'), interval '49 hours', interval '-1 hour');
update public.cases set business_replied_at = now() - interval '2 hours' where id = tests.id('ci_case_replied');
select pg_temp.ci_case('ci_case_resolved', tests.id('biz'), interval '49 hours', interval '-1 hour', 'resolved');
select pg_temp.ci_case('ci_case_closed',   tests.id('ci_biz_closed'), interval '25 hours', interval '23 hours');
select pg_temp.ci_case('ci_case_closed_esc', tests.id('ci_biz_closed'), interval '49 hours', interval '-1 hour');
select pg_temp.ci_case('ci_case_sla',      tests.id('biz'), interval '5 hours', interval '43 hours', 'received', 'high');
insert into ci_mark select 'cases', coalesce(max(id), 0) from net.http_request_queue;
insert into ci_res select 'run1', private.job_case_deadlines();

select is((select count(*)::int from private.message_queue
           where type_key = 'case.business_reminder' and dedupe_key like 'case_rem24:' || tests.id('ci_case_24') || ':%'
             and (payload ->> 'hours_left')::int = 24),
          cardinality(private.case_recipients(tests.id('ci_case_24'))),
          'Deadline in 23 h: one "24 hours left" reminder per case recipient');
select ok(cardinality(private.case_recipients(tests.id('ci_case_24'))) >= 1, 'The case has at least one recipient (owner)');
select is((select (business_reminded_24h_at is not null) || '|' || (business_reminded_44h_at is null)
           from public.cases where id = tests.id('ci_case_24')), 'true|true',
          'Deadline in 23 h: 24 h column stamped, 44 h column still empty');
select is((select count(*)::int from private.message_queue
           where type_key = 'case.business_reminder' and dedupe_key like 'case_rem24:' || tests.id('ci_case_44') || ':%'),
          0, 'Deadline in 3 h with no reminder yet: the overdue "24 hours left" reminder is not sent');
select is((select count(*)::int from private.message_queue
           where type_key = 'case.business_reminder' and dedupe_key like 'case_rem44:' || tests.id('ci_case_44') || ':%'
             and (payload ->> 'hours_left')::int = 4),
          cardinality(private.case_recipients(tests.id('ci_case_44'))),
          'Deadline in 3 h: only the "4 hours left" (44 h) reminder is sent');
select is((select (business_reminded_24h_at is not null) || '|' || (business_reminded_44h_at is not null)
           from public.cases where id = tests.id('ci_case_44')), 'true|true',
          'A catch-up reminder stamps both reminder columns');
select is((select (escalated_at is not null) || '|' || (business_reminded_24h_at is null) || '|' || (business_reminded_44h_at is null)
           from public.cases where id = tests.id('ci_case_esc')), 'true|true|true',
          'Past the deadline: escalated, and no reminder is sent after the deadline');
select is((select count(*)::int from public.audit_log
           where action = 'case.escalated' and entity_id = tests.id('ci_case_esc')::text and actor_type = 'system'
             and after ->> 'priority' = 'normal' and after ->> 'business_id' = tests.id('biz')::text), 1,
          'Escalation writes one system audit row case.escalated');
select is((select count(*)::int from private.message_queue
           where type_key = 'admin.case_escalated' and dedupe_key like 'case_esc:' || tests.id('ci_case_esc') || ':%'),
          (select count(*)::int from public.admin_users where active and role in ('super_admin', 'moderator', 'support')),
          'Escalation emails every active super_admin, moderator and support admin');
select is((select array_agg(distinct payload::text) from private.message_queue
           where type_key = 'admin.case_escalated' and dedupe_key like 'case_esc:' || tests.id('ci_case_esc') || ':%'),
          array[jsonb_build_object('case_id', tests.id('ci_case_esc'), 'priority', 'normal')::text],
          'The admin email payload carries ids only ({case_id, priority})');
select is((select (business_reminded_24h_at is null) || '|' || (business_reminded_44h_at is null)
           from public.cases where id = tests.id('ci_case_far')), 'true|true',
          'Reminders follow business_deadline_at: 25 h after notification with 30 h left, nothing is sent');
select is((select (escalated_at is null) || '|' || (business_reminded_24h_at is null)
           from public.cases where id = tests.id('ci_case_replied')), 'true|true',
          'A case the business replied to is untouched');
select is((select (escalated_at is null) || '|' || (business_reminded_24h_at is null)
           from public.cases where id = tests.id('ci_case_resolved')), 'true|true',
          'A resolved case is untouched');
select is((select business_reminded_24h_at from public.cases where id = tests.id('ci_case_closed')), null::timestamptz,
          'A case of a closed business gets no reminder');
select isnt((select escalated_at from public.cases where id = tests.id('ci_case_closed_esc')), null::timestamptz,
            'A case of a closed business still escalates to the admins');
select is((select count(*)::int from public.audit_log where action = 'case.sla_breach' and entity_id = tests.id('ci_case_sla')::text),
          1, 'A high-priority case without an admin after 4 h writes case.sla_breach once');
select is((select count(*)::int from realtime.messages m
           where m.payload ->> 'case_id' in (select w.id::text from tests.world w where w.key like 'ci_case_%')), 0,
          'job_case_deadlines writes nothing to realtime.messages (no SQL broadcast)');
select is((select count(*)::int from ci_relayed
           where id > (select id from ci_mark where k = 'cases') and msg ->> 'topic' = 'admin:queue' and (msg ->> 'private')::boolean
             and ((msg ->> 'event' = 'case_escalated' and msg -> 'payload' ->> 'case_id' = tests.id('ci_case_esc')::text)
                  or (msg ->> 'event' = 'case_sla_breach' and msg -> 'payload' ->> 'case_id' = tests.id('ci_case_sla')::text))),
          2, 'The escalation and SLA broadcasts go to cron-dispatch broadcast_relay instead');
select ok((select (r ->> 'relayed')::int >= 3 and (r ->> 'escalated')::int >= 2 and (r ->> 'reminded_24h')::int >= 1
                  and (r ->> 'reminded_44h')::int >= 1 and (r ->> 'sla_breach')::int >= 1
           from ci_res where k = 'run1'), 'The job reports reminded_24h, reminded_44h, escalated, sla_breach and relayed');
insert into ci_saved select 'mq', count(*)::text from private.message_queue
  where dedupe_key ~ ('^case_(rem24|rem44|esc):(' || (select string_agg(w.id::text, '|') from tests.world w where w.key like 'ci_case_%') || ')');
select is(private.job_case_deadlines(),
          '{"reminded_24h":0,"reminded_44h":0,"escalated":0,"sla_breach":0,"relayed":0}'::jsonb,
          'A second run changes nothing (idempotent)');
select is((select count(*)::text from private.message_queue
           where dedupe_key ~ ('^case_(rem24|rem44|esc):(' || (select string_agg(w.id::text, '|') from tests.world w where w.key like 'ci_case_%') || ')')),
          (select v from ci_saved where k = 'mq'), 'A second run queues no new reminder or escalation email');
select is((select count(*)::int from public.audit_log where action = 'case.sla_breach' and entity_id = tests.id('ci_case_sla')::text),
          1, 'case.sla_breach is not repeated');

-- Best effort: without the Vault edge_base_url the relay and the job still succeed (relayed = 0).
insert into ci_saved select 'edge_base_url', decrypted_secret from vault.decrypted_secrets where name = 'edge_base_url';
delete from vault.secrets where name = 'edge_base_url';
select pg_temp.ci_case('ci_case_vault', tests.id('biz'), interval '49 hours', interval '-1 hour');
select is(private.relay_broadcasts(private.relay_message('admin:queue', 'case_escalated', '{}')), 0,
          'relay_broadcasts returns 0 instead of failing when the Vault secret is missing');
insert into ci_res select 'vault', private.job_case_deadlines();
select is((select (r ->> 'escalated')::int || '|' || (r ->> 'relayed')::int from ci_res where k = 'vault'), '1|0',
          'job_case_deadlines still escalates with the relay unavailable (relayed = 0)');
select isnt((select escalated_at from public.cases where id = tests.id('ci_case_vault')), null::timestamptz,
            'The escalation is kept although the broadcast could not be queued');
select vault.create_secret((select v from ci_saved where k = 'edge_base_url'), 'edge_base_url');
select is(private.vault_secret('edge_base_url'), (select v from ci_saved where k = 'edge_base_url'),
          'Vault edge_base_url restored');

-- ============================================================
-- job_offers_go_live and job_privacy_complaint_alerts use the relay
-- ============================================================
select tests.make_offer('ci_sched', p_status => 'scheduled', p_starts => now() - interval '1 minute');
insert into ci_mark select 'golive', coalesce(max(id), 0) from net.http_request_queue;
select private.job_offers_go_live();
select is((select status::text from public.offers where id = tests.id('ci_sched')), 'live',
          'job_offers_go_live still moves a due scheduled offer to live');
select is((select count(*)::int from ci_relayed
           where id > (select id from ci_mark where k = 'golive')
             and msg = jsonb_build_object('topic', 'stock:offer:' || tests.id('ci_sched'), 'event', 'status',
                                          'payload', jsonb_build_object('status', 'live'), 'private', true)), 1,
          'The stock:offer status message (private, receive-only; review fix) goes through the relay');
select is((select count(*)::int from ci_relayed
           where id > (select id from ci_mark where k = 'golive')
             and msg = jsonb_build_object('topic', 'biz:' || tests.id('biz'), 'event', 'offer_status_changed',
                                          'payload', jsonb_build_object('id', tests.id('ci_sched'), 'status', 'live'),
                                          'private', true)), 1,
          'The private biz offer_status_changed message goes through the relay');
select is((select count(*)::int from realtime.messages
           where topic = 'stock:offer:' || tests.id('ci_sched')
              or (topic = 'biz:' || tests.id('biz') and payload ->> 'id' = tests.id('ci_sched')::text)), 0,
          'job_offers_go_live writes nothing to realtime.messages');

with pc as (insert into public.privacy_complaints (email, subject, body, submitted_at)
            values ('ci-complaint@example.test', 'CI subject', 'CI body', now() - interval '22 days') returning id)
select tests.put('ci_pc', pc.id) from pc;
insert into ci_mark select 'pc', coalesce(max(id), 0) from net.http_request_queue;
select private.job_privacy_complaint_alerts();
select is((select count(*)::int from public.audit_log
           where action = 'privacy_complaint.ack_alert' and entity_id = tests.id('ci_pc')::text), 1,
          'The day-21 complaint alert still writes its audit row');
select is((select count(*)::int from private.message_queue
           where type_key = 'admin.privacy_complaint_ack_due' and dedupe_key like 'pc_ack21:' || tests.id('ci_pc') || ':%'),
          (select count(*)::int from public.admin_users where active and role in ('super_admin', 'support')),
          'The day-21 complaint alert still emails the super_admin and support admins');
select is((select count(*)::int from ci_relayed
           where id > (select id from ci_mark where k = 'pc') and msg ->> 'topic' = 'admin:queue'
             and msg ->> 'event' = 'privacy_complaint_ack_due'
             and msg -> 'payload' ->> 'complaint_id' = tests.id('ci_pc')::text), 1,
          'The privacy_complaint_ack_due broadcast goes through the relay');
select is((select count(*)::int from realtime.messages where payload ->> 'complaint_id' = tests.id('ci_pc')::text), 0,
          'job_privacy_complaint_alerts writes nothing to realtime.messages');

-- ============================================================
-- Mocked location is a fraud signal only (founder decisions §3.2, R20). Branch A radius 15 m.
-- ============================================================
create temp table ci_pts as
  select d.k, extensions.st_y(p::extensions.geometry) as lat, extensions.st_x(p::extensions.geometry) as lng
  from (values ('near', 5::float8), ('mid', 30::float8), ('far', 500::float8)) d(k, m)
  cross join lateral (select extensions.st_project(b.location, d.m, 0::float8) as p
                      from public.branches b where b.id = tests.id('branch_a')) x;
select is((select g.result from ci_pts p cross join lateral public.svc_geofence_result(tests.id('branch_a'), p.lat, p.lng, 10, true) g
           where p.k = 'near'), 'confirmed', 'A mocked but accurate fix inside the radius is confirmed');
select is((select g.result from ci_pts p cross join lateral public.svc_geofence_result(tests.id('branch_a'), p.lat, p.lng, 10, false) g
           where p.k = 'near'), 'confirmed', 'The same genuine fix is confirmed (unchanged)');
select is((select g.result from ci_pts p cross join lateral public.svc_geofence_result(tests.id('branch_a'), p.lat, p.lng, 100, true) g
           where p.k = 'mid'), 'unconfirmed', 'Poor accuracy is still unconfirmed, mocked or not');
select is((select g.result from ci_pts p cross join lateral public.svc_geofence_result(tests.id('branch_a'), p.lat, p.lng, 10, true) g
           where p.k = 'far'), 'too_far', 'A mocked fix 500 m away is still too far');
insert into ci_saved select 'allow_unconfirmed', allow_unconfirmed_location::text from public.businesses where id = tests.id('biz');
update public.businesses set allow_unconfirmed_location = false where id = tests.id('biz');
select tests.make_student('ci_student');
select tests.make_offer('ci_geo_offer');
select tests.make_offer('ci_geo_offer2');
select is((tests.swipe(tests.id('ci_student'), tests.id('ci_geo_offer'), 'branch_a', null,
                       (select g.result from ci_pts p
                        cross join lateral public.svc_geofence_result(tests.id('branch_a'), p.lat, p.lng, 10, true) g
                        where p.k = 'near')) ->> 'replayed')::boolean, false,
          'A business that refuses unconfirmed swipes still accepts a mocked but accurate in-radius swipe');
select throws_ok(format('select tests.swipe(%L, %L, %L, null, %L)', tests.id('ci_student'), tests.id('ci_geo_offer2'), 'branch_a',
                        (select g.result from ci_pts p
                         cross join lateral public.svc_geofence_result(tests.id('branch_a'), p.lat, p.lng, 100, true) g
                         where p.k = 'mid')),
                 'P0001', 'location_unconfirmed', 'A genuinely unconfirmed fix is still refused when the business requires it');
update public.businesses set allow_unconfirmed_location = (select v::boolean from ci_saved where k = 'allow_unconfirmed')
 where id = tests.id('biz');
select is(array[has_function_privilege('anon', 'public.svc_geofence_result(uuid, double precision, double precision, numeric, boolean)', 'execute'),
                has_function_privilege('authenticated', 'public.svc_geofence_result(uuid, double precision, double precision, numeric, boolean)', 'execute'),
                has_function_privilege('service_role', 'public.svc_geofence_result(uuid, double precision, double precision, numeric, boolean)', 'execute')],
          array[false, false, true], 'svc_geofence_result stays service_role only');

-- ============================================================
-- Weekly clean-up of unused anonymous staff-device users (OQ-GAP-11, SG3)
-- ============================================================
select pg_temp.ci_anon('ci_anon_old', interval '3 days');
select pg_temp.ci_anon('ci_anon_new', interval '1 hour');
select pg_temp.ci_anon('ci_real_old', interval '3 days', false);
select pg_temp.ci_anon('ci_anon_recent_login', interval '3 days', true, interval '1 hour');
select pg_temp.ci_anon('ci_anon_session', interval '3 days');
insert into auth.sessions (id, user_id, created_at, updated_at)
values (gen_random_uuid(), tests.id('ci_anon_session'), now() - interval '3 days', now() - interval '1 hour');
select pg_temp.ci_anon('ci_anon_old_session', interval '3 days');
insert into auth.sessions (id, user_id, created_at, updated_at)
values (gen_random_uuid(), tests.id('ci_anon_old_session'), now() - interval '3 days', now() - interval '3 days');
select pg_temp.ci_anon('ci_anon_linked', interval '3 days');
select pg_temp.ci_anon('ci_anon_revoked_old', interval '3 days');
select pg_temp.ci_anon('ci_anon_revoked_new', interval '3 days');
insert into public.staff_devices (auth_user_id, business_id, branch_id, name, linked_at, revoked_at) values
  (tests.id('ci_anon_linked'),      tests.id('biz'), tests.id('branch_a'), 'CI active',  now() - interval '3 days', null),
  (tests.id('ci_anon_revoked_old'), tests.id('biz'), tests.id('branch_a'), 'CI old',     now() - interval '3 days', now() - interval '2 days'),
  (tests.id('ci_anon_revoked_new'), tests.id('biz'), tests.id('branch_a'), 'CI recent',  now() - interval '3 days', now() - interval '1 hour');
select pg_temp.ci_anon('ci_anon_profile', interval '3 days');
insert into public.profiles (id, first_name, last_name, date_of_birth, login_email, student_intent, show_student_offers,
                             tier, home_city_id, terms_version)
values (tests.id('ci_anon_profile'), 'Ci', 'Test', '2004-01-01', 'ci-anon-profile@example.test', false, false,
        'member', tests.id('city'), 'test-v1');
select pg_temp.ci_anon('ci_anon_bizuser', interval '3 days');
insert into public.business_users (user_id, full_name, email) values (tests.id('ci_anon_bizuser'), 'Ci Owner', 'ci-anon-biz@example.test');
select pg_temp.ci_anon('ci_anon_consent', interval '3 days');
insert into public.consent_records (user_id, document, version, granted, source)
values (tests.id('ci_anon_consent'), 'cookies', 'test-v1', true, 'web');
select pg_temp.ci_anon('ci_anon_admin', interval '3 days');
insert into public.admin_users (user_id, role, active) values (tests.id('ci_anon_admin'), 'support', false);
select pg_temp.ci_anon('ci_anon_linker', interval '3 days');
select pg_temp.ci_anon('ci_anon_dev2', interval '1 hour');
insert into public.staff_devices (auth_user_id, business_id, branch_id, name, linked_by)
values (tests.id('ci_anon_dev2'), tests.id('biz'), tests.id('branch_a'), 'CI linked by', tests.id('ci_anon_linker'));

select is(private.staff_user_deletable(tests.id('ci_anon_old')), true,
          'An anonymous user unused for 3 days with no device and no session is deletable');
select is(private.staff_user_deletable(tests.id('ci_anon_new')), false, 'An anonymous user created 1 h ago is kept');
select is(private.staff_user_deletable(tests.id('ci_real_old')), false, 'A non-anonymous user is never deletable');
select is(private.staff_user_deletable(tests.id('ci_anon_recent_login')), false, 'A sign-in 1 h ago keeps the user');
select is(private.staff_user_deletable(tests.id('ci_anon_session')), false,
          'A session refreshed 1 h ago keeps the user (open wizard or live phone)');
select is(private.staff_user_deletable(tests.id('ci_anon_old_session')), true, 'A session idle for 3 days does not');
select is(private.staff_user_deletable(tests.id('ci_anon_linked')), false, 'A linked, active staff device is never deleted');
select is(private.staff_user_deletable(tests.id('ci_anon_revoked_old')), true, 'A device revoked 2 days ago is deletable');
select is(private.staff_user_deletable(tests.id('ci_anon_revoked_new')), false, 'A device revoked 1 h ago is kept');
select is(private.staff_user_deletable(tests.id('ci_anon_profile')), false, 'A user with a student profile is kept');
select is(private.staff_user_deletable(tests.id('ci_anon_bizuser')), false, 'A user with a business_users row is kept');
select is(private.staff_user_deletable(tests.id('ci_anon_consent')), false, 'A user with a consent record is kept (J5)');
select is(private.staff_user_deletable(tests.id('ci_anon_admin')), false, 'A user with an admin_users row is kept');
select is(private.staff_user_deletable(tests.id('ci_anon_linker')), false,
          'A user referenced by a NO ACTION foreign key (staff_devices.linked_by) is kept');
select is(array[private.staff_user_deletable(null), private.staff_user_deletable(gen_random_uuid())], array[false, false],
          'A null or unknown id is not deletable');
update public.settings set value = '96' where key = 'staff_devices.cleanup_idle_hours';
select is(private.staff_user_deletable(tests.id('ci_anon_old')), false,
          'The idle time follows staff_devices.cleanup_idle_hours (96 h keeps a 72 h old user)');
update public.settings set value = '24' where key = 'staff_devices.cleanup_idle_hours';
-- Drift guard (review fix): no NO ACTION / RESTRICT reference to auth.users may exist, or the
-- Auth delete of a person (account deletion, business-user clean-up, staff-user clean-up) fails.
select is(
  (select coalesce(string_agg(n.nspname::text || '.' || t.relname::text || '.' || a.attname::text, ', '
                             ), '')
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
    where c.contype = 'f' and c.confrelid = 'auth.users'::regclass and c.confdeltype in ('a', 'r')),
  '', 'No reference to auth.users is NO ACTION / RESTRICT: every one is SET NULL or CASCADE (deletion drift guard)');

-- svc_staff_user_cleanup_check (cron-dispatch re-check before the Auth delete)
select tests.as_service();
select is(public.svc_staff_user_cleanup_check(tests.id('ci_anon_old')),
          jsonb_build_object('user_id', tests.id('ci_anon_old'), 'linked', false),
          'Re-check of a never-linked eligible user returns linked = false');
select is(public.svc_staff_user_cleanup_check(tests.id('ci_anon_revoked_old')) -> 'linked', 'true'::jsonb,
          'Re-check of a long-revoked device user returns linked = true');
select throws_ok(format('select public.svc_staff_user_cleanup_check(%L)', tests.id('ci_anon_new')),
                 'P0001', 'deletion_not_due', 'A user that is no longer eligible is refused with deletion_not_due');
select throws_ok($$select public.svc_staff_user_cleanup_check('00000000-0000-4000-8000-000000000000')$$,
                 'P0001', 'not_found', 'An unknown user is refused with not_found');
select throws_ok($$select public.svc_staff_user_cleanup_check(null)$$,
                 'P0001', 'validation_failed', 'A null id is refused with validation_failed');
select tests.as_user(tests.id('staff_auth'));
select throws_ok(format('select public.svc_staff_user_cleanup_check(%L)', tests.id('ci_anon_old')),
                 '42501', null, 'A staff device (or any signed-in user) cannot call the clean-up check');
select tests.as_owner();
select is(array[has_function_privilege('anon', 'public.svc_staff_user_cleanup_check(uuid)', 'execute'),
                has_function_privilege('authenticated', 'public.svc_staff_user_cleanup_check(uuid)', 'execute'),
                has_function_privilege('service_role', 'public.svc_staff_user_cleanup_check(uuid)', 'execute')],
          array[false, false, true], 'svc_staff_user_cleanup_check is executable by service_role only');

-- The weekly job: ids only, batches of 200, to cron-dispatch staff_user_cleanup
insert into ci_mark select 'cleanup', coalesce(max(id), 0) from net.http_request_queue;
insert into ci_res select 'cleanup', private.job_staff_user_cleanup();
select is((select r from ci_res where k = 'cleanup'),
          (select jsonb_build_object('queued', n, 'batches', (n + 199) / 200)
           from (select least(count(*), 1000)::int as n from auth.users u
                 where u.is_anonymous and private.staff_user_deletable(u.id)) x),
          'job_staff_user_cleanup queues every eligible user in batches of 200');
select is((select count(distinct uid)::int from ci_edge e
           cross join lateral jsonb_array_elements_text(e.body -> 'user_ids') uid
           where e.id > (select id from ci_mark where k = 'cleanup') and e.body ->> 'job' = 'staff_user_cleanup'
             and uid::uuid in (tests.id('ci_anon_old'), tests.id('ci_anon_old_session'), tests.id('ci_anon_revoked_old'))), 3,
          'The eligible fixtures are sent to cron-dispatch staff_user_cleanup');
select is((select count(*)::int from ci_edge e
           cross join lateral jsonb_array_elements_text(e.body -> 'user_ids') uid
           where e.id > (select id from ci_mark where k = 'cleanup') and e.body ->> 'job' = 'staff_user_cleanup'
             and uid::uuid in (select w.id from tests.world w
                               where w.key in ('ci_anon_new', 'ci_real_old', 'ci_anon_recent_login', 'ci_anon_session',
                                               'ci_anon_linked', 'ci_anon_revoked_new', 'ci_anon_profile', 'ci_anon_bizuser',
                                               'ci_anon_consent', 'ci_anon_admin', 'ci_anon_linker', 'ci_anon_dev2',
                                               'staff_auth'))), 0,
          'No ineligible user (or the world staff device) is ever sent');
select private.run_job('staff_user_cleanup');
select is((select last_status from private.job_heartbeats where job = 'staff_user_cleanup'), 'ok',
          'run_job(staff_user_cleanup) runs the job and records an ok heartbeat');
delete from private.job_heartbeats where job = 'staff_user_cleanup';

-- ============================================================
-- Privileges and invariants for every cron-infra function
-- ============================================================
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private'
             and p.proname in ('relay_broadcasts', 'relay_message', 'job_case_deadlines', 'job_offers_go_live',
                               'job_privacy_complaint_alerts', 'staff_user_deletable', 'job_staff_user_cleanup')
             and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))),
          0, 'cron-infra private functions are not executable by anon or authenticated');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where ((n.nspname = 'private' and p.proname in ('relay_broadcasts', 'job_case_deadlines', 'job_offers_go_live',
                                                            'job_privacy_complaint_alerts', 'staff_user_deletable',
                                                            'job_staff_user_cleanup'))
                  or (n.nspname = 'public' and p.proname in ('svc_geofence_result', 'svc_staff_user_cleanup_check')))
             and p.prosecdef and p.proconfig @> array['search_path=""']), 8,
          'All eight cron-infra SECURITY DEFINER functions exist once with search_path = ''''');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where ((n.nspname = 'private' and p.proname in ('relay_broadcasts', 'relay_message', 'job_case_deadlines',
                                                            'job_offers_go_live', 'job_privacy_complaint_alerts',
                                                            'staff_user_deletable', 'job_staff_user_cleanup'))
                  or (n.nspname = 'public' and p.proname in ('svc_geofence_result', 'svc_staff_user_cleanup_check')))
             and p.prosrc ~ 'private\.broadcast|realtime\.send'), 0,
          'No cron-infra function broadcasts from SQL (D75)');

-- Clean up this section's rows on shared world records.
delete from public.staff_devices
 where auth_user_id in (select w.id from tests.world w where w.key like 'ci\_anon\_%' or w.key = 'ci_real_old')
    or linked_by in (select w.id from tests.world w where w.key like 'ci\_anon\_%');
delete from auth.users where id in (select w.id from tests.world w where w.key like 'ci\_anon\_%' or w.key = 'ci_real_old');
delete from public.cases where id in (select w.id from tests.world w where w.key like 'ci\_case\_%');
select tests.as_owner();

-- ==== 16_integrations ====
-- section: 16_integrations tests: 120
-- Stage G cluster `integrations` (integration design §9.1): case-attachments bucket, resend-webhook
-- ledger and event application, affiliate-click (affiliate + online_link offers), media-sign
-- authorisation, encrypted partner payout details. Fixtures are prefixed int_.

create temp table int_res (k text primary key, v jsonb) on commit drop;
grant all on int_res to public;

-- Returns 'message|detail' of the error raised by p_sql (or 'no error'), so field errors in the
-- detail can be asserted. A PL/pgSQL block (not a transaction statement); dropped on rollback.
create function pg_temp.int_err(p_sql text) returns text language plpgsql as $$
declare v_msg text; v_detail text; begin execute p_sql; return 'no error';
exception when others then
  get stacked diagnostics v_msg = message_text, v_detail = pg_exception_detail;
  return v_msg || '|' || coalesce(v_detail, '');
end $$;

-- ============================================================
-- Schema (16_integrations.sql)
-- ============================================================
select is((select row(b.public, b.file_size_limit, b.allowed_mime_types)::text from storage.buckets b
           where b.id = 'case-attachments'),
          row(false, 5242880::bigint, array['image/jpeg', 'image/png', 'image/webp'])::text,
          'case-attachments bucket is private, 5 MB, JPEG/PNG/WebP only');
select is((select count(*)::int from pg_policy p where p.polrelid = 'storage.objects'::regclass
           and pg_catalog.pg_get_expr(p.polqual, p.polrelid) ilike '%case-attachments%'), 0,
          'No storage.objects policy opens case-attachments to clients');
select has_table('private', 'resend_events', 'private.resend_events exists');
select is((select count(*)::int from (values ('anon'), ('authenticated')) r(role)
           cross join (values ('select'), ('insert'), ('update'), ('delete')) p(priv)
           where has_table_privilege(r.role, 'private.resend_events', p.priv)), 0,
          'resend_events is not readable or writable by anon or authenticated');
select throws_ok($$insert into private.resend_events (id, type) values ('bad id!', 'email.bounced')$$,
                 '23514', null, 'resend_events rejects an id outside the provider id format');
select has_column('private', 'partner_payout_details', 'method', 'partner_payout_details.method exists');
select has_column('private', 'partner_payout_details', 'last4', 'partner_payout_details.last4 exists');
select throws_ok(format($$insert into private.partner_payout_details (partner_id, details_enc, method)
                          values (%L, '\x00', 'cash')$$, tests.id('partner2')),
                 '23514', null, 'partner_payout_details.method only allows bank, paypal, students_union');

-- ============================================================
-- Functions and grants (36 / 96)
-- ============================================================
create temp table int_fns (sig text) on commit drop;
insert into int_fns values
  ('public.svc_affiliate_click(uuid,uuid,text)'), ('public.svc_online_offer_click(uuid,uuid,text)'),
  ('public.svc_media_access(uuid,text,uuid)'), ('public.svc_set_partner_payout_details(uuid,uuid,text,jsonb)'),
  ('public.svc_claim_resend_event(text,text)'), ('public.svc_finish_resend_event(text,text)'),
  ('public.svc_apply_resend_event(text,text[],boolean)');

select is((select count(*)::int from int_fns f
           where has_function_privilege('anon', f.sig::regprocedure, 'execute')
              or has_function_privilege('authenticated', f.sig::regprocedure, 'execute')), 0,
          'integrations svc_* functions are not executable by anon or authenticated');
select is((select count(*)::int from int_fns f
           where has_function_privilege('service_role', f.sig::regprocedure, 'execute')), 7,
          'service_role can execute every integrations svc_* function');
select is((select count(*)::int from pg_proc p
           where p.oid in (select f.sig::regprocedure from int_fns f
                           union all select 'public.get_partner_payout_details(uuid)'::regprocedure)
             and p.prosecdef and p.proconfig @> array['search_path=""']), 8,
          'Every integrations function is SECURITY DEFINER with search_path = ''''');
select is(has_function_privilege('authenticated', 'public.get_partner_payout_details(uuid)', 'execute')
          and not has_function_privilege('anon', 'public.get_partner_payout_details(uuid)', 'execute'), true,
          'get_partner_payout_details is executable by authenticated but not anon');
select is((select pg_catalog.string_agg(pg_catalog.pg_get_function_result(p.oid), ',') from pg_proc p
           join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'svc_set_partner_payout_details'), 'jsonb',
          'svc_set_partner_payout_details has one overload, returning jsonb (void version dropped)');
select is((select count(*)::int from pg_proc p
           where p.oid in (select f.sig::regprocedure from int_fns f
                           union all select 'public.get_partner_payout_details(uuid)'::regprocedure)
             and p.prosrc ~ 'private\.broadcast|realtime\.send'), 0,
          'No integrations function broadcasts from SQL');

-- ============================================================
-- svc_affiliate_click (affiliate-click, source "affiliate")
-- ============================================================
select tests.make_student('int_aff_stu', true);
select tests.make_student('int_aff_mem', false);
select tests.make_student('int_aff_susp', true);
update public.profiles set status = 'suspended' where id = tests.id('int_aff_susp');
with i as (
  insert into public.affiliate_offers (brand_name, network, title, url_template, status, audience, code, starts_at, ends_at, deleted_at)
  values ('Int Brand', 'awin', 'Int live offer', 'https://aff.test/?ref={click_id}', 'live', 'everyone', 'INT10',
          now() - interval '1 day', null, null) returning id)
select tests.put('int_aff_live', id) from i;
with i as (
  insert into public.affiliate_offers (brand_name, network, title, url_template, status, audience)
  values ('Int Brand', 'awin', 'Int students offer', 'https://aff.test/s?ref={click_id}', 'live', 'students_only') returning id)
select tests.put('int_aff_students', id) from i;
with i as (
  insert into public.affiliate_offers (brand_name, network, title, url_template, status, audience, starts_at, ends_at)
  values ('Int Brand', 'awin', 'Int ended offer', 'https://aff.test/e?ref={click_id}', 'live', 'everyone',
          now() - interval '10 days', now() - interval '1 day') returning id)
select tests.put('int_aff_ended', id) from i;
with i as (
  insert into public.affiliate_offers (brand_name, network, title, url_template, status, audience)
  values ('Int Brand', 'awin', 'Int draft offer', 'https://aff.test/d?ref={click_id}', 'draft', 'everyone') returning id)
select tests.put('int_aff_draft', id) from i;
with i as (
  insert into public.affiliate_offers (brand_name, network, title, url_template, status, audience, starts_at)
  values ('Int Brand', 'awin', 'Int future offer', 'https://aff.test/f?ref={click_id}', 'live', 'everyone',
          now() + interval '1 day') returning id)
select tests.put('int_aff_future', id) from i;
with i as (
  insert into public.affiliate_offers (brand_name, network, title, url_template, status, audience, deleted_at)
  values ('Int Brand', 'awin', 'Int deleted offer', 'https://aff.test/x?ref={click_id}', 'live', 'everyone', now())
  returning id)
select tests.put('int_aff_deleted', id) from i;

select tests.as_service();
insert into int_res values ('aff1', public.svc_affiliate_click(tests.id('int_aff_stu'), tests.id('int_aff_live'), 'ios'));
select tests.as_owner();
select matches((select v ->> 'click_id' from int_res where k = 'aff1'), '^stc_[a-z2-7]{20}$',
               'svc_affiliate_click (service_role) returns a stc_ click id');
select is((select v ->> 'url' from int_res where k = 'aff1'),
          'https://aff.test/?ref=' || (select v ->> 'click_id' from int_res where k = 'aff1'),
          'The tracked URL carries the click id');
select is((select v ->> 'code' from int_res where k = 'aff1'), 'INT10', 'The affiliate code is returned');
select is((select row(c.user_id, c.city_id, c.platform)::text from public.affiliate_clicks c
           where c.click_id = (select v ->> 'click_id' from int_res where k = 'aff1')),
          row(tests.id('int_aff_stu'), tests.id('city'), 'ios')::text,
          'The click row records the user, home city and platform');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), tests.id('int_aff_ended'), 'web'),
                 'P0001', 'ended', 'An affiliate offer past its end is ended');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), tests.id('int_aff_draft'), 'web'),
                 'P0001', 'not_found', 'A draft affiliate offer is not_found (was not_live)');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), tests.id('int_aff_future'), 'web'),
                 'P0001', 'not_found', 'An affiliate offer that has not started is not_found');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), tests.id('int_aff_deleted'), 'web'),
                 'P0001', 'not_found', 'A deleted affiliate offer is not_found');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), gen_random_uuid(), 'web'),
                 'P0001', 'not_found', 'An unknown affiliate offer is not_found');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_mem'), tests.id('int_aff_students'), 'android'),
                 'P0001', 'tier_locked', 'A students-only affiliate offer refuses a member');
select matches(public.svc_affiliate_click(tests.id('int_aff_stu'), tests.id('int_aff_students'), 'android') ->> 'click_id',
               '^stc_[a-z2-7]{20}$', 'A students-only affiliate offer accepts a Verified Student');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_susp'), tests.id('int_aff_live'), 'ios'),
                 'P0001', 'account_inactive', 'A suspended student is account_inactive');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', gen_random_uuid(), tests.id('int_aff_live'), 'ios'),
                 'P0001', 'not_found', 'A user without a profile is not_found');
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), tests.id('int_aff_live'), 'desktop'),
                 'P0001', 'validation_failed', 'An unknown platform is validation_failed');
update public.feature_flags set enabled = true where key = 'kill_affiliate';
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), tests.id('int_aff_live'), 'ios'),
                 'P0001', 'feature_disabled', 'kill_affiliate on → svc_affiliate_click is feature_disabled');
update public.feature_flags set enabled = false where key = 'kill_affiliate';
select tests.as_user(tests.id('int_aff_stu'));
select throws_ok(format('select public.svc_affiliate_click(%L, %L, %L)', tests.id('int_aff_stu'), tests.id('int_aff_live'), 'ios'),
                 '42501', null, 'A signed-in student cannot call svc_affiliate_click directly');
select tests.as_owner();

-- ============================================================
-- svc_online_offer_click (affiliate-click, source "offer"; redemption counting)
-- ============================================================
select tests.make_student('int_clicker', true);
select tests.make_student('int_clicker2', true);
with i as (
  insert into public.offers (business_id, title, description, image_url, terms, audience, check_method, url,
                             allow_swipe, quantity_mode, total_quantity, frequency, starts_at, status, created_by)
  values (tests.id('biz'), 'Int online deal', 'An online test offer description long enough.',
          'https://img.test/o.jpg', 'Test terms.', 'everyone', 'online_link', 'https://shop.test/deal',
          false, 'shared', 10, 'daily', now() - interval '1 hour', 'live', tests.id('owner'))
  returning id)
select tests.put('int_online', id) from i;

select tests.as_service();
insert into int_res values ('oc1', public.svc_online_offer_click(tests.id('int_clicker'), tests.id('int_online'), 'int-online-key-000001'));
select tests.as_owner();
insert into int_res values ('oc2', public.svc_online_offer_click(tests.id('int_clicker'), tests.id('int_online'), 'int-online-key-000001'));

select ok((select (v ->> 'redemption_id') is not null and v ->> 'url' = 'https://shop.test/deal' from int_res where k = 'oc1'),
          'svc_online_offer_click (service_role) returns a redemption and the offer URL');
select is((select row(r.method, r.branch_id, r.user_id)::text from public.redemptions r
           where r.id = (select (v ->> 'redemption_id')::uuid from int_res where k = 'oc1')),
          row('online_click'::public.redemption_method, null::uuid, tests.id('int_clicker'))::text,
          'The redemption is an online_click with no branch');
select ok((select pg_catalog.jsonb_typeof(v -> '_broadcasts') = 'array'
                  and exists (select 1 from pg_catalog.jsonb_array_elements(v -> '_broadcasts') e
                              where e ->> 'topic' = 'stock:offer:' || tests.id('int_online')
                                and e ->> 'event' = 'stock')
           from int_res where k = 'oc1'),
          'A quantity offer passes the stock broadcast through in _broadcasts (sent by the Edge Function)');
select is((select v ->> 'redemption_id' from int_res where k = 'oc2'),
          (select v ->> 'redemption_id' from int_res where k = 'oc1'),
          'Replaying the same key returns the same redemption');
select ok((select (v ->> 'replayed')::boolean and v ->> 'url' = 'https://shop.test/deal' from int_res where k = 'oc2'),
          'The replay is marked replayed and still carries the URL');
select is((select o.redeemed_count from public.offers o where o.id = tests.id('int_online')), 1,
          'A replay does not count the redemption twice');
select throws_ok(format('select public.svc_online_offer_click(%L, %L, %L)', tests.id('int_clicker'), tests.id('int_online'),
                        'int-online-key-000002'),
                 'P0001', 'already_used', 'A second click inside the daily frequency window is already_used');
select throws_ok(format('select public.svc_online_offer_click(%L, %L, %L)', tests.id('int_clicker2'), tests.id('offer'),
                        'int-online-key-000003'),
                 'P0001', 'method_not_allowed', 'An in-person offer cannot be redeemed by an online click');
select throws_ok(format('select public.svc_online_offer_click(%L, %L, null)', tests.id('int_clicker2'), tests.id('int_online')),
                 'P0001', 'idempotency_key_required', 'An online click without an idempotency key is refused');
select throws_ok(format('select public.svc_online_offer_click(null, %L, %L)', tests.id('int_online'), 'int-online-key-000004'),
                 'P0001', 'validation_failed', 'An online click without a user is validation_failed');
select throws_ok(format('select public.svc_online_offer_click(%L, %L, %L)', tests.id('staff_auth'), tests.id('int_online'),
                        'int-online-key-000005'),
                 'P0001', 'account_inactive', 'A staff device (no student profile) cannot redeem an online offer');
update public.feature_flags set enabled = true where key = 'kill_affiliate';
select throws_ok(format('select public.svc_online_offer_click(%L, %L, %L)', tests.id('int_clicker2'), tests.id('int_online'),
                        'int-online-key-000006'),
                 'P0001', 'feature_disabled', 'kill_affiliate on → svc_online_offer_click is feature_disabled');
update public.feature_flags set enabled = false where key = 'kill_affiliate';
select is((select o.redeemed_count from public.offers o where o.id = tests.id('int_online')), 1,
          'Refused online clicks never change the offer counter');

-- ============================================================
-- svc_media_access (media-sign)
-- ============================================================
select tests.make_offer('int_offer_a', p_branches => array['branch_a']);
select tests.make_offer('int_offer_del');
update public.offers set deleted_at = now() where id = tests.id('int_offer_del');
select tests.make_offer('int_offer_ended', p_status => 'ended');
select tests.make_student('int_reporter', false);
select tests.make_student('int_reporter_susp', false);
update public.profiles set status = 'suspended' where id = tests.id('int_reporter_susp');
with i as (
  insert into public.businesses (display_name, slug, status, plan, home_city_id, deleted_at)
  values ('Int Gone Shop', 'int-gone-shop', 'approved', 'free', tests.id('city'), now()) returning id)
select tests.put('int_biz_gone', id) from i;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('int_biz_gone'), tests.id('owner2'), 'owner', true, now());

select is(public.svc_media_access(tests.id('owner'), 'business_logo', tests.id('biz')),
          pg_catalog.jsonb_build_object('allowed', true, 'via', 'member', 'business_id', tests.id('biz')),
          'Owner may sign a business logo (member)');
select is(public.svc_media_access(tests.id('owner'), 'business_banner', tests.id('biz')) ->> 'via', 'member',
          'Owner may sign a business banner');
select is(public.svc_media_access(tests.id('manager'), 'business_logo', tests.id('biz')),
          pg_catalog.jsonb_build_object('allowed', false, 'via', null, 'business_id', null),
          'A manager may not change the brand logo (owner only)');
select is(public.svc_media_access(tests.id('manager'), 'branch_banner', tests.id('branch_a')) ->> 'via', 'member',
          'A manager may sign the banner of a branch they manage');
select is((public.svc_media_access(tests.id('manager'), 'branch_banner', tests.id('branch_b')) ->> 'allowed')::boolean, false,
          'A manager may not sign the banner of another branch');
select is((public.svc_media_access(tests.id('manager'), 'offer_image', tests.id('offer')) ->> 'allowed')::boolean, false,
          'A manager may not sign an image for an offer that runs outside their branches');
select is(public.svc_media_access(tests.id('manager'), 'offer_image', tests.id('int_offer_a')) ->> 'via', 'member',
          'A manager may sign an image for an offer inside their branch scope');
select is(public.svc_media_access(tests.id('owner'), 'offer_image', tests.id('offer')) ->> 'via', 'member',
          'Owner may sign an offer image');
select is((public.svc_media_access(tests.id('owner2'), 'business_logo', tests.id('biz')) ->> 'allowed')::boolean, false,
          'Another business''s owner is refused');
select is((public.svc_media_access(tests.id('staff_auth'), 'branch_banner', tests.id('branch_a')) ->> 'allowed')::boolean, false,
          'A staff device is always refused (scan only)');
select is((public.svc_media_access(tests.id('staff_auth'), 'case_photo', tests.id('biz')) ->> 'allowed')::boolean, false,
          'A staff device cannot sign a case photo either');
select is(public.svc_media_access(tests.id('admin'), 'business_logo', tests.id('biz')),
          pg_catalog.jsonb_build_object('allowed', true, 'via', 'admin', 'business_id', tests.id('biz')),
          'A super_admin who is not a member gets the admin path (Edge then requires aal2)');
select is(public.svc_media_access(tests.id('moderator'), 'offer_image', tests.id('offer')) ->> 'via', 'admin',
          'A moderator gets the admin path for an offer image');
select is((public.svc_media_access(tests.id('owner2'), 'business_logo', tests.id('int_biz_gone')) ->> 'allowed')::boolean, false,
          'A deleted business cannot be signed for, even by its owner');
select is((public.svc_media_access(tests.id('admin'), 'business_logo', tests.id('int_biz_gone')) ->> 'allowed')::boolean, false,
          'A deleted business is refused on the admin path too');
select is((public.svc_media_access(tests.id('owner'), 'offer_image', tests.id('int_offer_del')) ->> 'allowed')::boolean, false,
          'A deleted offer is refused');
select is((public.svc_media_access(tests.id('owner'), 'offer_image', tests.id('int_offer_ended')) ->> 'allowed')::boolean, false,
          'An ended offer is refused');
select is(public.svc_media_access(tests.id('int_reporter'), 'case_photo', tests.id('biz')),
          pg_catalog.jsonb_build_object('allowed', true, 'via', 'student', 'business_id', tests.id('biz')),
          'An active student may sign a case photo for the business they report');
select is((public.svc_media_access(tests.id('int_reporter_susp'), 'case_photo', tests.id('biz')) ->> 'allowed')::boolean, false,
          'A suspended student cannot sign a case photo');
select is((public.svc_media_access(tests.id('int_reporter'), 'case_photo', tests.id('int_biz_gone')) ->> 'allowed')::boolean, false,
          'A case photo for a deleted business is refused');
select is((public.svc_media_access(tests.id('int_reporter'), 'business_logo', tests.id('biz')) ->> 'allowed')::boolean, false,
          'A student cannot sign a business logo');
select throws_ok(format('select public.svc_media_access(%L, %L, %L)', tests.id('owner'), 'event_image', tests.id('biz')),
                 'P0001', 'validation_failed', 'An unknown media target is validation_failed (no event target)');
select throws_ok(format('select public.svc_media_access(%L, %L, null)', tests.id('owner'), 'business_logo'),
                 'P0001', 'validation_failed', 'A missing entity id is validation_failed');
select tests.as_user(tests.id('owner'));
select throws_ok(format('select public.svc_media_access(%L, %L, %L)', tests.id('owner'), 'business_logo', tests.id('biz')),
                 '42501', null, 'A signed-in user cannot call svc_media_access directly');
select tests.as_owner();

-- ============================================================
-- svc_set_partner_payout_details / get_partner_payout_details (partner-payout-details)
-- ============================================================
select tests.put('int_lead', tests.new_user('int_lead@example.test'));
select tests.put('int_pmember', tests.new_user('int_pmember@example.test'));
with i as (
  insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
  values ('Int Society', 'society', tests.id('city'), 'INTSOC', 'active', 'intsoc@example.test', true) returning id)
select tests.put('int_partner', id) from i;
with i as (
  insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
  values ('Int Rejected', 'society', tests.id('city'), 'INTREJ', 'rejected', 'intrej@example.test', true) returning id)
select tests.put('int_partner_rej', id) from i;
with i as (
  insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed)
  values ('Int Empty', 'society', tests.id('city'), 'INTNONE', 'active', 'intnone@example.test', true) returning id)
select tests.put('int_partner_none', id) from i;
insert into public.partner_users (partner_id, user_id, role) values
  (tests.id('int_partner'), tests.id('int_lead'), 'lead'),
  (tests.id('int_partner'), tests.id('int_pmember'), 'member'),
  (tests.id('int_partner_rej'), tests.id('int_lead'), 'lead'),
  (tests.id('int_partner_none'), tests.id('int_lead'), 'lead');

select tests.as_service();
insert into int_res values ('pay1', public.svc_set_partner_payout_details(tests.id('int_lead'), tests.id('int_partner'), 'bank',
  '{"account_name": "  Ann Lead ", "sort_code": "12-34-56", "account_number": "1234 5678"}'::jsonb));
select tests.as_owner();

select is((select v - 'updated_at' from int_res where k = 'pay1'),
          pg_catalog.jsonb_build_object('partner_id', tests.id('int_partner'), 'method', 'bank', 'last4', '5678'),
          'Lead saves bank details (service_role): result is partner, method and last4 only');
select ok((select v ->> 'updated_at' is not null and v::text !~ '12345678|123456|Ann Lead' from int_res where k = 'pay1'),
          'The result never contains the details');
select is((select extensions.pgp_sym_decrypt(d.details_enc, private.vault_secret('partner_details_key'))::jsonb
           from private.partner_payout_details d where d.partner_id = tests.id('int_partner')),
          '{"account_name": "Ann Lead", "sort_code": "123456", "account_number": "12345678"}'::jsonb,
          'Stored details decrypt back to the normalised JSON');
select is((select row(d.method, d.last4, d.key_version)::text from private.partner_payout_details d
           where d.partner_id = tests.id('int_partner')), row('bank', '5678', 1::smallint)::text,
          'Method, last4 and key version are stored in clear for reads');
select is((select p.payout_method from public.partners p where p.id = tests.id('int_partner')), 'bank',
          'partners.payout_method follows the saved method');
select is((select row(a.actor_id, a.actor_type, a.after)::text from public.audit_log a
           where a.action = 'partner.payout_details_set' and a.entity_id = tests.id('int_partner')::text
           order by a.id desc limit 1),
          row(tests.id('int_lead'), 'partner', '{"method": "bank"}'::jsonb)::text,
          'The audit row records the lead and the method only');
select is((select count(*)::int from public.audit_log a
           where a.entity_id = tests.id('int_partner')::text
             and (coalesce(a.after::text, '') || coalesce(a.before::text, '')) ~ '12345678|123456|Ann Lead'), 0,
          'No audit row for the partner contains the details');
select throws_ok(format($$select public.svc_set_partner_payout_details(%L, %L, 'bank',
                          '{"account_name": "Mem", "sort_code": "123456", "account_number": "12345678"}')$$,
                        tests.id('int_pmember'), tests.id('int_partner')),
                 'P0001', 'not_allowed', 'A partner member who is not the lead is not_allowed');
select throws_ok(format($$select public.svc_set_partner_payout_details(%L, %L, 'bank',
                          '{"account_name": "Ann Lead", "sort_code": "123456", "account_number": "12345678"}')$$,
                        tests.id('int_lead'), tests.id('int_partner_rej')),
                 'P0001', 'not_allowed', 'A rejected partner cannot save payout details');
select throws_ok(format($$select public.svc_set_partner_payout_details(%L, %L, 'bank',
                          '{"account_name": "Ann Lead", "sort_code": "123456", "account_number": "12345678"}')$$,
                        tests.id('int_lead'), gen_random_uuid()),
                 'P0001', 'not_found', 'An unknown partner is not_found');
select is(pg_temp.int_err(format($$select public.svc_set_partner_payout_details(%L, %L, 'bank',
                          '{"account_name": "Ann Lead", "sort_code": "12-34-5", "account_number": "12345678"}')$$,
                        tests.id('int_lead'), tests.id('int_partner'))),
          'validation_failed|{"fields": {"details.sort_code": "Enter a 6-digit sort code."}}',
          'A 5-digit sort code is validation_failed with a details.sort_code field error');
select is(pg_temp.int_err(format($$select public.svc_set_partner_payout_details(%L, %L, 'bank',
                          '{"account_name": "Ann Lead", "sort_code": "123456", "account_number": "12345678", "iban": "x"}')$$,
                        tests.id('int_lead'), tests.id('int_partner'))),
          'validation_failed|{"fields": {"details": "Enter every field for this payout method."}}',
          'An unexpected details key is validation_failed');
select throws_ok(format($$select public.svc_set_partner_payout_details(%L, %L, 'bank', '{"account_name": "Ann Lead"}')$$,
                        tests.id('int_lead'), tests.id('int_partner')),
                 'P0001', 'validation_failed', 'Missing bank fields are validation_failed');
select throws_ok(format($$select public.svc_set_partner_payout_details(%L, %L, 'cash', '{}')$$,
                        tests.id('int_lead'), tests.id('int_partner')),
                 'P0001', 'invalid_method', 'An unknown payout method is invalid_method');
select is(pg_temp.int_err(format($$select public.svc_set_partner_payout_details(%L, %L, 'paypal', '{"paypal_email": "not-an-email"}')$$,
                        tests.id('int_lead'), tests.id('int_partner'))),
          'validation_failed|{"fields": {"details.paypal_email": "Enter your PayPal email address."}}',
          'A malformed PayPal email is validation_failed with a details.paypal_email field error');
select is(public.svc_set_partner_payout_details(tests.id('int_lead'), tests.id('int_partner_none'), 'students_union',
            '{"union_name": " Bath SU ", "su_reference": "SU-778899"}') ->> 'last4', '8899',
          'Students'' Union details save with the reference''s last 4 characters');
insert into int_res values ('pay2', public.svc_set_partner_payout_details(tests.id('int_lead'), tests.id('int_partner'), 'paypal',
  '{"paypal_email": "  Ann.Lead@Example.TEST "}'::jsonb));
select is((select row(v ->> 'method', v ->> 'last4')::text from int_res where k = 'pay2'), row('paypal', 'lead')::text,
          'Saving again overwrites: method switches to paypal, last4 from the email local part');
select is((select extensions.pgp_sym_decrypt(d.details_enc, private.vault_secret('partner_details_key'))::jsonb
                  || pg_catalog.jsonb_build_object('method', d.method, 'payout_method', p.payout_method)
           from private.partner_payout_details d join public.partners p on p.id = d.partner_id
           where d.partner_id = tests.id('int_partner')),
          '{"paypal_email": "ann.lead@example.test", "method": "paypal", "payout_method": "paypal"}'::jsonb,
          'The overwrite replaces the encrypted details (email lower-cased) and both method columns');
select tests.as_user(tests.id('int_lead'));
select throws_ok(format($$select public.svc_set_partner_payout_details(%L, %L, 'paypal', '{"paypal_email": "a@b.co"}')$$,
                        tests.id('int_lead'), tests.id('int_partner')),
                 '42501', null, 'A signed-in lead cannot call svc_set_partner_payout_details directly (Edge only)');
select is(public.get_partner_payout_details(tests.id('int_partner')) - 'updated_at',
          pg_catalog.jsonb_build_object('partner_id', tests.id('int_partner'), 'method', 'paypal', 'last4', 'lead', 'set', true),
          'The lead reads the summary only (method, last4, set)');
select tests.as_user(tests.id('int_pmember'));
select is(public.get_partner_payout_details(tests.id('int_partner')) ->> 'last4', 'lead',
          'A partner member reads the summary too');
select tests.as_user(tests.id('int_lead'));
select is(public.get_partner_payout_details(tests.id('int_partner_rej')) - 'updated_at',
          pg_catalog.jsonb_build_object('partner_id', tests.id('int_partner_rej'), 'method', null, 'last4', null, 'set', false),
          'A partner without details reads set = false');
select tests.as_user(tests.id('student'));
select throws_ok(format('select public.get_partner_payout_details(%L)', tests.id('int_partner')),
                 'P0001', 'not_allowed', 'Another user cannot read a partner''s payout summary');
select tests.as_user(tests.id('admin'), 'aal1');
select throws_ok(format('select public.get_partner_payout_details(%L)', tests.id('int_partner')),
                 'P0001', 'not_allowed', 'An admin without MFA (aal1) cannot read the payout summary');
select tests.as_user(tests.id('admin'), 'aal2');
select is(public.get_partner_payout_details(tests.id('int_partner')) ->> 'method', 'paypal',
          'A super_admin with MFA reads the payout summary');
select tests.as_owner();
insert into public.partner_payouts (partner_id, period, amount_minor)
values (tests.id('int_partner'), date_trunc('month', now())::date, 500);
select tests.as_user(tests.id('admin'), 'aal2');
select is((select e -> 'details' ->> 'paypal_email'
           from pg_catalog.jsonb_array_elements(public.admin_payout_export(date_trunc('month', now())::date)) e
           where e ->> 'code' = 'INTSOC'), 'ann.lead@example.test',
          'admin_payout_export still decrypts the details for finance');
select tests.as_anon();
select throws_ok(format('select public.get_partner_payout_details(%L)', tests.id('int_partner')),
                 '42501', null, 'anon cannot execute get_partner_payout_details');
select tests.as_owner();

-- ============================================================
-- resend-webhook ledger (svc_claim_resend_event / svc_finish_resend_event)
-- ============================================================
select tests.as_service();
select is(public.svc_claim_resend_event('msg_int_0001', 'email.bounced'), 'claimed',
          'A new Resend event is claimed (service_role)');
select tests.as_owner();
select is(public.svc_claim_resend_event('msg_int_0001', 'email.bounced'), 'busy',
          'An unfinished claim under 5 minutes old is busy');
select public.svc_finish_resend_event('msg_int_0001', null);
select is(public.svc_claim_resend_event('msg_int_0001', 'email.bounced'), 'done',
          'A processed event is done');
select public.svc_claim_resend_event('msg_int_0002', 'email.complained');
select public.svc_finish_resend_event('msg_int_0002', 'Bounce for someone@example.test failed');
select is((select error from private.resend_events where id = 'msg_int_0002'), 'provider_error',
          'Only a scrubbed code is stored as the error (never provider text)');
select is(public.svc_claim_resend_event('msg_int_0002', 'email.complained'), 'claimed',
          'An errored event is claimed again');
select is((select attempts::int from private.resend_events where id = 'msg_int_0002'), 2,
          'The retry counts a second attempt');
select public.svc_claim_resend_event('msg_int_0003', 'email.bounced');
update private.resend_events set claimed_at = now() - interval '6 minutes' where id = 'msg_int_0003';
select is(public.svc_claim_resend_event('msg_int_0003', 'email.bounced'), 'claimed',
          'A claim older than 5 minutes that never finished is claimed again');
insert into private.resend_events (id, type, claimed_at, processed_at, created_at)
values ('msg_int_old', 'email.bounced', now() - interval '40 days', now() - interval '31 days', now() - interval '40 days');
select public.svc_claim_resend_event('msg_int_0004', 'email.delivered');
select is((select count(*)::int from private.resend_events where id = 'msg_int_old'), 0,
          'Processed rows older than 30 days are purged on the next claim');
select throws_ok($$select public.svc_claim_resend_event('bad id!', 'email.bounced')$$,
                 'P0001', 'validation_failed', 'A malformed event id is validation_failed');
select throws_ok($$select public.svc_claim_resend_event('msg_int_0005', '')$$,
                 'P0001', 'validation_failed', 'An empty event type is validation_failed');

-- ============================================================
-- svc_apply_resend_event (suppression and consent withdrawal)
-- ============================================================
select tests.make_student('int_rs', false);
update public.profiles set marketing_opt_in = true where id = tests.id('int_rs');
select tests.put('int_rs_owner', tests.new_user('int_rsowner@example.test'));
insert into public.business_users (user_id, full_name, email)
values (tests.id('int_rs_owner'), 'Rae Owner', 'int_rsowner@example.test');
with i as (
  insert into public.businesses (display_name, slug, status, plan, home_city_id)
  values ('Int Resend Shop', 'int-resend-shop', 'approved', 'free', tests.id('city')) returning id)
select tests.put('int_rs_biz', id) from i;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('int_rs_biz'), tests.id('int_rs_owner'), 'owner', true, now());

insert into int_res values ('actor_before', pg_catalog.to_jsonb(coalesce(pg_catalog.current_setting('stuco.actor_type', true), '')));
select tests.as_service();
select is(public.svc_apply_resend_event('email.bounced', array[' INT_Bounce@Example.Test '], true),
          '{"suppressed": 1, "marketing_withdrawn": 0, "business_opt_outs": 0}'::jsonb,
          'A permanent bounce suppresses the address (service_role)');
select tests.as_owner();
select is((select reason from private.email_suppressions where email = 'int_bounce@example.test'), 'bounce',
          'The suppression is stored lower-cased with reason bounce');
select is(public.svc_apply_resend_event('email.bounced', array['int_soft@example.test'], false),
          '{"suppressed": 0, "marketing_withdrawn": 0, "business_opt_outs": 0}'::jsonb,
          'A transient bounce changes nothing');
select is((select count(*)::int from private.email_suppressions where email = 'int_soft@example.test'), 0,
          'A transient bounce writes no suppression');
select is(public.svc_apply_resend_event('email.complained',
            array['int_rs@example.test', 'INT_RSOWNER@example.test', 'not-an-email', null]),
          '{"suppressed": 2, "marketing_withdrawn": 1, "business_opt_outs": 1}'::jsonb,
          'A complaint suppresses both addresses, withdraws student marketing and opts the business out; malformed skipped');
select is((select p.marketing_opt_in from public.profiles p where p.id = tests.id('int_rs')), false,
          'The complaining student''s marketing consent is withdrawn');
select is((select row(c.document, c.granted, c.source, c.version)::text from public.consent_records c
           where c.user_id = tests.id('int_rs') and c.document = 'marketing'),
          row('marketing', false, 'email_complaint', 'test-v1')::text,
          'A consent record (granted = false, source email_complaint) is written');
select is((select b.marketing_opt_out from public.businesses b where b.id = tests.id('int_rs_biz')), true,
          'The owner''s business is opted out of marketing');
select is((select row(a.actor_type, a.after)::text from public.audit_log a
           where a.action = 'business.marketing_opt_out' and a.entity_id = tests.id('int_rs_biz')::text),
          row('system', '{"opt_out": true, "source": "email_complaint"}'::jsonb)::text,
          'The business opt-out is audited as system, without the address');
select is(public.svc_apply_resend_event('email.complained', array['int_rs@example.test']),
          '{"suppressed": 0, "marketing_withdrawn": 0, "business_opt_outs": 0}'::jsonb,
          'A repeated complaint changes nothing');
select is((select count(*)::int from public.consent_records c
           where c.user_id = tests.id('int_rs') and c.document = 'marketing'), 1,
          'An already-withdrawn student gets no second consent record');
select is(coalesce(pg_catalog.current_setting('stuco.actor_type', true), ''), (select v #>> '{}' from int_res where k = 'actor_before'),
          'svc_apply_resend_event restores the audit actor type on exit');
select throws_ok(format('select public.svc_apply_resend_event(%L, %L::text[], true)', 'email.bounced',
                        (select array_agg('int' || g || '@example.test') from generate_series(1, 51) g)),
                 'P0001', 'validation_failed', 'More than 50 addresses is validation_failed');
select throws_ok($$select public.svc_apply_resend_event('email.bounced', array[]::text[], true)$$,
                 'P0001', 'validation_failed', 'An empty address list is validation_failed');
select throws_ok($$select public.svc_apply_resend_event('email.delivered', array['int_x@example.test'])$$,
                 'P0001', 'validation_failed', 'Only bounce and complaint events are applied');
select tests.as_user(tests.id('student'));
select throws_ok($$select public.svc_claim_resend_event('msg_int_0009', 'email.bounced')$$,
                 '42501', null, 'A signed-in user cannot touch the Resend ledger');

select tests.as_owner();

-- ==== 18_review_fixes ====
-- section: 18_review_fixes tests: 78
-- ============================================================
-- Stage G review fixes (2026-12-09): regression tests for the verified findings fixed in 0022.
-- Second-AI-review areas: RLS/grants, redemption counting, billing, deletion, consent.
-- Fixtures are prefixed rf_. World and earlier-section fixtures are read, never changed.
-- ============================================================
create temp table rf_r (k text primary key, v jsonb) on commit drop;
grant all on rf_r to public;

-- ---------- Public views are read-only for clients (rule 1, RLS everywhere) ----------
select is((select coalesce(string_agg(c.relname || ':' || r, ',' order by c.relname, r), '')
           from pg_class c join pg_namespace n on n.oid = c.relnamespace
           cross join unnest(array['anon', 'authenticated']) r
           where n.nspname = 'public' and c.relkind in ('v', 'm')
             and (has_table_privilege(r, c.oid, 'insert') or has_table_privilege(r, c.oid, 'update')
                  or has_table_privilege(r, c.oid, 'delete') or has_table_privilege(r, c.oid, 'truncate'))),
          '', 'RF: no view in public can be written by anon or authenticated');
select tests.put('rf_anon', tests.new_user('rf-anon@example.test'));
update auth.users set is_anonymous = true, email = null where id = tests.id('rf_anon');
select tests.as_user(tests.id('rf_anon'));
select throws_ok(format($q$update public.v_public_businesses set website = 'https://phish.example' where id = %L$q$, tests.id('biz')),
                 '42501', null, 'RF: an anonymous session cannot UPDATE businesses through v_public_businesses');
select throws_ok(format($q$delete from public.v_public_cities where id = %L$q$, tests.id('city')),
                 '42501', null, 'RF: an anonymous session cannot DELETE cities through v_public_cities');
select lives_ok($q$select count(*) from public.v_public_businesses$q$, 'RF: signed-in sessions can still read v_public_businesses');
select tests.as_anon();
select lives_ok($q$select count(*) from public.v_public_cities$q$, 'RF: guests can still read v_public_cities');
select tests.as_owner();

-- ---------- per_branch offers never hold a total_quantity ----------
select tests.make_offer('rf_pb', p_mode => 'per_branch', p_branch_qty => 5, p_branches => array['bt_c_a'], p_business => 'bt_cbiz');
select throws_ok(format($q$update public.offers set total_quantity = 1 where id = %L$q$, tests.id('rf_pb')),
                 '23514', null, 'RF: CHECK offers_total_quantity_shared_only refuses a total_quantity on a per_branch offer');
select tests.as_user(tests.id('bt_cowner'));
select ok(tests.bt_err(format('select public.submit_live_edit(%L, %L, null)', tests.id('rf_pb'), '{"total_quantity": 1}'))
            like 'validation_failed %shared_only%',
          'RF: a live edit of total_quantity on a per_branch offer is validation_failed (shared_only), not a later 23514');
select tests.as_user(tests.id('rd_owner'));
select ok(tests.bt_err(format($q$select public.quick_create_offer(%L, 'percent_off', '{"amount":15,"item":"pears"}', 'everyone',
                         'https://img.test/q.jpg', null, '{"client_ref":"rd-qc-ref-000000091","quantity_mode":"per_branch","total_quantity":3}', false)$q$,
                       tests.id('rd_biz'))) like 'validation_failed %shared_only%',
          'RF: Quick Create refuses a total_quantity on a per_branch offer');
select tests.as_owner();

-- ---------- Reactivating a paid branch whose slot was reused is billed ----------
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, home_city_id)
           values ('RF Bakery', 'rf-bakery', 'approved', 'founding_partner', true, tests.id('city')) returning id)
select tests.put('rf_biz', id) from b;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf_biz'), 'RF A', 'rf-a', '1 RF St', 'Bath', 'BA1 9AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3591 51.3812)', 'active') returning id)
select tests.put('rf_br_a', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf_biz'), 'RF B', 'rf-b', '2 RF St', 'Bath', 'BA1 9BB', tests.id('city'),
                   'SRID=4326;POINT(-2.3592 51.3813)', 'active') returning id)
select tests.put('rf_br_b', id) from x;
insert into public.subscriptions (business_id, plan, loyalty, extra_locations, status, discount_pct, year1_start_at, year1_end_at)
values (tests.id('rf_biz'), 'founding_partner', false, 1, 'active', 30, now() - interval '30 days', now() + interval '335 days');
insert into private.branch_billing_charges (branch_id, business_id, action, amount_minor, settled_at, outcome)
values (tests.id('rf_br_b'), tests.id('rf_biz'), 'fp_year1_charge', 4900, now(), 'paid');
select is((select (x ->> 'action') || ':' || (x ->> 'reason') from (select public.svc_branch_billing_quote(tests.id('rf_br_b')) x) y),
          'none:already_paid', 'RF: a paid branch is already_paid while the paid count covers every location');
update public.branches set status = 'deactivated' where id = tests.id('rf_br_b');
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf_biz'), 'RF C', 'rf-c', '3 RF St', 'Bath', 'BA1 9CC', tests.id('city'),
                   'SRID=4326;POINT(-2.3593 51.3814)', 'active') returning id)
select tests.put('rf_br_c', id) from x;
select is(public.svc_branch_billing_quote(tests.id('rf_br_c')) ->> 'action', 'none',
          'RF: a new branch reusing a deactivated paid branch''s slot is not charged');
update public.branches set status = 'active' where id = tests.id('rf_br_b');
select is((select (x ->> 'billing_pending') || ':' || (x ->> 'action') from (select public.svc_queue_branch_billing_manual(tests.id('rf_br_b')) x) y),
          'true:manual_invoice', 'RF: reactivating the paid branch after its slot was reused queues a charge (review fix)');

-- ---------- Renewal schedule: recorded schedules are checked; stale outcomes are ignored ----------
select public.svc_set_fp_schedule(tests.id('rf_biz'), 'sub_sched_RF1');
select is((select q.status || ':' || q.reason || ':' || q.generation::text from private.billing_schedule_shifts q
           where q.business_id = tests.id('rf_biz')), 'pending:schedule_recorded:0',
          'RF: recording a renewal schedule queues a check, so a launch-date move made meanwhile is applied');
select is((select string_agg(x.generation::text, ',') from public.svc_pending_schedule_shifts(null, 200) x
           where x.business_id = tests.id('rf_biz')), '0', 'RF: svc_pending_schedule_shifts returns the row generation');
update private.billing_schedule_shifts set generation = generation + 1 where business_id = tests.id('rf_biz');   -- moved again
select is((select public.svc_finish_schedule_shift(q.id, 'done', null, 0) || ':' || (select q2.status from private.billing_schedule_shifts q2 where q2.id = q.id)
           from private.billing_schedule_shifts q where q.business_id = tests.id('rf_biz')), 'pending:pending',
          'RF: an outcome for an older generation leaves the re-queued move pending (no lost update)');
select is((select public.svc_finish_schedule_shift(q.id, 'done', null, 1)
           from private.billing_schedule_shifts q where q.business_id = tests.id('rf_biz')), 'done',
          'RF: the outcome for the current generation is recorded');

-- ---------- Message payloads with a guest email are blanked once final ----------
insert into private.message_queue (type_key, payload, status, attempts, claimed_at)
values ('waitlist.launch_alert', '{"email":"rf-guest1@example.test","city_name":"Bath","city_slug":"bath"}', 'processing', 5, now());
select public.svc_finish_message((select max(id) from private.message_queue where payload ->> 'email' = 'rf-guest1@example.test'),
                                 'failed', 'provider_error');
select is((select q.status || ':' || q.payload::text from private.message_queue q
           where q.type_key = 'waitlist.launch_alert' and q.last_error = 'provider_error' and q.payload = '{}'::jsonb), 'failed:{}',
          'RF: a launch alert out of retries has its guest email blanked');
insert into private.message_queue (type_key, payload, status, attempts, claimed_at)
values ('waitlist.launch_alert', '{"email":"rf-guest2@example.test","city_name":"Bath","city_slug":"bath"}', 'processing', 5, now() - interval '1 hour');
select public.svc_reclaim_stale_messages(15);
select is((select count(*)::int from private.message_queue q where q.payload::text like '%rf-guest%'), 0,
          'RF: a stale launch alert on its last attempt has its guest email blanked too');

-- ---------- Account deletion: auth.users references, personal partner data, export files ----------
select lives_ok(format('delete from auth.users where id = %L', tests.id('bt_new')),
                'RF: a removed manager who created content can be deleted from Auth (no NO ACTION reference left)');
select is((select coalesce(created_by::text, 'null') from public.offers where id = tests.id('bt_o_by_new')), 'null',
          'RF: their offer is kept with created_by cleared');
select tests.make_student('rf_amb');
update public.profiles set status = 'pending_deletion', deletion_requested_at = now() - interval '8 days' where id = tests.id('rf_amb');
with x as (insert into public.partners (name, type, city_id, code, status, contact_email, age_18_confirmed, payout_method, social_links)
           values ('RF Ambassador', 'ambassador', tests.id('city'), 'RFAMB1', 'active', 'rf-amb-contact@example.test', true, 'bank',
                   '{"instagram":"rf.amb"}') returning id)
select tests.put('rf_partner', id) from x;
insert into public.partner_users (partner_id, user_id, role) values (tests.id('rf_partner'), tests.id('rf_amb'), 'lead');
insert into private.partner_payout_details (partner_id, details_enc, key_version, updated_at, method, last4)
values (tests.id('rf_partner'), '\x00'::bytea, 1, now(), 'bank', '5678');
insert into private.data_exports (user_id, path, requested_by, ready_at, expires_at)
values (tests.id('rf_amb'), 'data/' || tests.id('rf_amb') || '/' || 'aaaaaaaa-0000-4000-8000-000000000001.json', tests.id('admin'),
        now(), now() + interval '1 day');
insert into rf_r values ('prep', public.svc_prepare_account_deletion(tests.id('rf_amb')));
select is((select (select count(*) from private.partner_payout_details d where d.partner_id = p.id)::text || ':'
                  || coalesce(p.payout_method, 'null') || ':' || p.social_links::text || ':'
                  || (p.contact_email::text like '%@deleted.invalid')::text
           from public.partners p where p.id = tests.id('rf_partner')), '0:null:{}:true',
          'RF: deleting an ambassador removes the bank details, payout method, contact email and social links');
select is((select count(*)::int from public.audit_log a
           where a.entity = 'public.partners' and a.entity_id = tests.id('rf_partner')::text
             and (coalesce(a.before::text, '') || coalesce(a.after::text, '')) like '%rf-amb-contact%'), 0,
          'RF: the partner audit trail never copies the contact email');
select ok((select exists (select 1 from private.storage_deletions d
                          where d.bucket = 'exports' and d.path like 'data/' || tests.id('rf_amb') || '/%' and d.deleted_at is null)
                  and not exists (select 1 from private.data_exports e where e.user_id = tests.id('rf_amb'))
                  and exists (select 1 from rf_r, jsonb_array_elements(v -> 'storage_objects') o
                              where k = 'prep' and o ->> 'bucket' = 'exports')),
          'RF: account deletion queues the person''s ready data-export file in the same run');

-- ---------- BP-80 owner approval stays off while its P1b flag is off ----------
update public.feature_flags set enabled = true where key = 'owner_approval';   -- isolate the column guard
select tests.as_user(tests.id('bt_owner'));
select throws_ok(format($q$update public.businesses set owner_approval_required = true where id = %L$q$, tests.id('bt_biz')),
                 '42501', null, 'RF: an owner cannot switch on owner approval, even with the flag on (protected column)');
select tests.as_owner();
update public.feature_flags set enabled = false where key = 'owner_approval';
select throws_ok(format($q$update public.businesses set owner_approval_required = true where id = %L$q$, tests.id('bt_biz')),
                 'P0001', 'feature_disabled', 'RF: nobody can switch on owner approval while the owner_approval flag is off');

-- ---------- svc_revoke_device: admin roles count only with p_as_admin (device-revoke) ----------
select tests.put('rf_mgr', tests.new_user('rf-mgr@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('rf_mgr'), 'Rory Manager', 'rf-mgr@example.test');
with tm as (insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
            values (tests.id('rd_biz'), tests.id('rf_mgr'), 'manager', false, now()) returning id)
insert into public.team_member_branches (team_member_id, branch_id) select id, tests.id('rd_br_a') from tm;
insert into public.admin_users (user_id, role) values (tests.id('rf_mgr'), 'support');
select tests.put('rf_dev_a_auth', tests.new_user(null));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('rf_dev_a_auth'), tests.id('rd_biz'), tests.id('rd_br_a'), 'RF Till A') returning id)
select tests.put('rf_dev_a', id) from x;
select tests.put('rf_dev_b_auth', tests.new_user(null));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('rf_dev_b_auth'), tests.id('rd_biz'), tests.id('rd_br_b'), 'RF Till B') returning id)
select tests.put('rf_dev_b', id) from x;
select hasnt_function('public', 'svc_revoke_device', array['uuid', 'uuid'],
                      'RF: the two-argument svc_revoke_device is gone (the admin branch needs p_as_admin)');
select throws_ok(format('select public.svc_revoke_device(%L, %L)', tests.id('rf_mgr'), tests.id('rf_dev_b')),
                 'P0001', 'not_allowed',
                 'RF: a manager who is also a support admin cannot revoke a device outside their scope on the manager path');
select is((select (r ->> 'auth_user_id') || ':' || jsonb_array_length(r -> '_broadcasts')::text
           from (select public.svc_revoke_device(tests.id('rf_mgr'), tests.id('rf_dev_a')) r) x),
          tests.id('rf_dev_a_auth')::text || ':1', 'RF: the same manager revokes a device inside their scope (p_as_admin false)');
insert into rf_r values ('rev_b', public.svc_revoke_device(tests.id('rf_mgr'), tests.id('rf_dev_b'), true));
select is((select (v -> '_broadcasts' -> 0 ->> 'topic') || ':' || (v -> '_broadcasts' -> 0 ->> 'event') || ':'
                  || (v -> '_broadcasts' -> 0 ->> 'private') || ':'
                  || (select (sd.revoked_at is not null)::text from public.staff_devices sd where sd.id = tests.id('rf_dev_b'))
           from rf_r where k = 'rev_b'),
          'device:' || tests.id('rf_dev_b')::text || ':revoked:true:true',
          'RF: with p_as_admin (set only after requireAdmin) the admin branch revokes; the broadcast is returned, not sent from SQL');
select is(jsonb_array_length(public.svc_revoke_device(tests.id('rf_mgr'), tests.id('rf_dev_b'), true) -> '_broadcasts'), 0,
          'RF: revoking an already revoked device is a no-op with no broadcast');

-- ============================================================
-- Stage G review fixes, round 2 (2026-12-09). Fixtures prefixed rf2_.
-- ============================================================
create or replace function tests.rf2_holds_lock(p_key text) returns boolean language sql stable as $f$
  select exists (select 1 from pg_locks l, (select hashtextextended(p_key, 42) k) x
                 where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.objsubid = 1 and l.granted
                   and l.classid::bigint = ((x.k >> 32) & 4294967295) and l.objid::bigint = (x.k & 4294967295))
$f$;

-- ---------- #1 Students cannot rewrite date_of_birth or the activity columns (D60, D50) ----------
select tests.make_student('rf2_teen');
update public.profiles set date_of_birth = (current_date - interval '17 years')::date where id = tests.id('rf2_teen');
select tests.make_offer('rf2_beer');
update public.offers set age_18_plus = true where id = tests.id('rf2_beer');
select tests.as_user(tests.id('rf2_teen'));
select throws_ok(format($q$update public.profiles set date_of_birth = '1990-01-01' where id = %L$q$, tests.id('rf2_teen')),
                 '42501', null, 'RF2: a student cannot PATCH their own date_of_birth (protected column)');
select throws_ok(format($q$update public.profiles set last_active_at = now() + interval '5 years', inactive_warned_at = null where id = %L$q$,
                        tests.id('rf2_teen')),
                 '42501', null, 'RF2: a student cannot PATCH last_active_at / inactive_warned_at');
select lives_ok($q$select public.touch_activity()$q$, 'RF2: touch_activity (definer RPC) still records activity');
select lives_ok(format($q$update public.profiles set first_name = 'Tess' where id = %L$q$, tests.id('rf2_teen')),
                'RF2: §4.3 fields stay writable by the student');
select tests.as_owner();
select is(private.offer_block_reason(tests.id('rf2_teen'), tests.id('rf2_beer'), tests.id('branch_a'), now()), 'age_restricted',
          'RF2: the 18+ gate still refuses the under-18 student');

-- ---------- #2 get_offer_detail applies the D60 gate ----------
select tests.as_user(tests.id('rf2_teen'));
select throws_ok(format('select public.get_offer_detail(%L)', tests.id('rf2_beer')), 'P0001', 'not_found',
                 'RF2: an under-18 student gets not_found for an 18+ deal page');
select tests.as_user(tests.id('student'));
select is(public.get_offer_detail(tests.id('rf2_beer')) -> 'offer' ->> 'age_18_plus', 'true',
          'RF2: an adult student still gets the 18+ deal page');
select tests.as_owner();

-- ---------- #3/#7 stock:offer is private and receive-only ----------
insert into realtime.messages (topic, extension, payload, event, private)
values ('stock:offer:' || tests.id('rf2_beer'), 'broadcast', '{}', 'rf2_test', true);
select set_config('realtime.topic', 'stock:offer:' || tests.id('rf2_beer'), true);
select tests.as_anon();
select is((select count(*)::int from realtime.messages where event = 'rf2_test' and topic = (select realtime.topic())), 1,
          'RF2: a guest can receive stock:offer:{id}');
select throws_ok($q$insert into realtime.messages (topic, extension, payload, event, private)
                    values ((select realtime.topic()), 'broadcast', '{"left_shared":0}', 'stock', true)$q$,
                 '42501', null, 'RF2: a guest cannot send on stock:offer:{id}');
select tests.as_user(tests.id('student'));
select throws_ok($q$insert into realtime.messages (topic, extension, payload, event, private)
                    values ((select realtime.topic()), 'broadcast', '{"status":"ended"}', 'status', true)$q$,
                 '42501', null, 'RF2: a signed-in user cannot send on stock:offer:{id} either');
select tests.as_owner();
select set_config('realtime.topic', '', true);
select is((select string_agg((regexp_match(p.prosrc, $r$'stock:offer:' \|\| [a-z_.]+, 'event', 'stock', 'private', (true|false)$r$))[1], ','
                             order by p.proname)
           from pg_proc p where p.oid in ('public.redeem_offer'::regproc, 'public.undo_action'::regproc)),
          'true,true', 'RF2: redeem_offer and undo_action describe stock:offer broadcasts as private');

-- ---------- #4 A revoked device's history survives the Auth delete ----------
select tests.make_student('rf2_scan_s');
select tests.make_offer('rf2_dev_o', p_business => 'rd_biz', p_branches => array['rd_br_a']);
select tests.put('rf2_dev_auth', tests.new_user(null));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('rf2_dev_auth'), tests.id('rd_biz'), tests.id('rd_br_a'), 'RF2 Till') returning id)
select tests.put('rf2_dev', id) from x;
insert into rf_r values ('rf2_scan', public.redeem_offer(tests.id('rf2_scan_s'), tests.id('rf2_dev_o'), tests.id('rd_br_a'), 'id_scan',
  'rf2-scan-key-00000001', 'not_applicable', null, null, tests.id('rf2_dev')));
select public.svc_revoke_device(tests.id('rd_owner'), tests.id('rf2_dev'));
delete from auth.users where id = tests.id('rf2_dev_auth');
select is((select (sd.revoked_at is not null)::text || ':' || coalesce(sd.auth_user_id::text, 'null') || ':' || sd.name
           from public.staff_devices sd where sd.id = tests.id('rf2_dev')), 'true:null:RF2 Till',
          'RF2: deleting a revoked device''s Auth user keeps the device row (auth_user_id cleared)');
select is((select coalesce(r.device_id::text, 'null') from public.redemptions r, rf_r
           where rf_r.k = 'rf2_scan' and r.id = (rf_r.v ->> 'redemption_id')::uuid), tests.id('rf2_dev')::text,
          'RF2: the device''s redemptions stay attributable to it');
select tests.put('rf2_dev2_auth', tests.new_user(null));
with x as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('rf2_dev2_auth'), tests.id('rd_biz'), tests.id('rd_br_a'), 'RF2 Till 2') returning id)
select tests.put('rf2_dev2', id) from x;
delete from auth.users where id = tests.id('rf2_dev2_auth');
select is((select (sd.revoked_at is not null)::text from public.staff_devices sd where sd.id = tests.id('rf2_dev2')), 'true',
          'RF2: a device whose Auth user goes is revoked at the same moment (never an active device with no user)');

-- ---------- #5 A deactivated branch's open claim never hides a live branch ----------
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, home_city_id)
           values ('RF2 Deli', 'rf2-deli', 'approved', 'founding_partner', true, tests.id('city')) returning id)
select tests.put('rf2_biz', id) from b;
insert into public.subscriptions (business_id, plan, loyalty, extra_locations, status, discount_pct, year1_start_at, year1_end_at)
values (tests.id('rf2_biz'), 'founding_partner', false, 0, 'active', 30, now() - interval '30 days', now() + interval '335 days');
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf2_biz'), 'RF2 M', 'rf2-m', '1 RF2 St', 'Bath', 'BA1 8AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3594 51.3815)', 'active') returning id)
select tests.put('rf2_br_m', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf2_biz'), 'RF2 A', 'rf2-a', '2 RF2 St', 'Bath', 'BA1 8BB', tests.id('city'),
                   'SRID=4326;POINT(-2.3595 51.3816)', 'active') returning id)
select tests.put('rf2_br_a', id) from x;
select is(public.svc_branch_billing_quote(tests.id('rf2_br_a')) ->> 'action', 'fp_year1_charge', 'RF2: a second location is claimed');
update public.branches set status = 'deactivated' where id = tests.id('rf2_br_a');   -- claim stays open
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf2_biz'), 'RF2 B', 'rf2-b', '3 RF2 St', 'Bath', 'BA1 8CC', tests.id('city'),
                   'SRID=4326;POINT(-2.3596 51.3817)', 'active') returning id)
select tests.put('rf2_br_b', id) from x;
select is(public.svc_branch_billing_quote(tests.id('rf2_br_b')) ->> 'action', 'fp_year1_charge',
          'RF2: a new live branch is claimed even while a deactivated branch has an open claim');

-- ---------- Review 2: each re-opened claim has its own number (Stripe keys per claim) ----------
select is((select claim_no from private.branch_billing_charges where branch_id = tests.id('rf2_br_b')), 1,
          'RF2: a first claim is claim_no 1');
update private.branch_billing_charges set settled_at = now(), outcome = 'failed' where branch_id = tests.id('rf2_br_b');
select is((select (x ->> 'action') || ':' || (x ->> 'claim_no') from (select public.svc_branch_billing_quote(tests.id('rf2_br_b')) x) y),
          'fp_year1_charge:2', 'RF2: re-claiming after a failed claim returns claim_no 2 (fresh Stripe keys)');
select is((select (x ->> 'action') || ':' || coalesce(x ->> 'claim_no', 'null') from (select public.svc_branch_billing_quote(tests.id('rf2_br_m')) x) y),
          'none:null', 'RF2: a quote that opens no claim returns claim_no null');
select is((select claim_no from private.branch_billing_charges where branch_id = tests.id('rf_br_b')), 2,
          'RF2: re-claiming a paid branch on reactivation is a new claim (claim_no 2), never a replay of the first charge');

-- ---------- Review 2: a schedule move is leased just before its Stripe write ----------
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.svc_begin_schedule_shift(bigint,integer)', 'execute')::text, ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
          'anon:false,authenticated:false,service_role:true', 'RF2: svc_begin_schedule_shift is service_role only');
select private.queue_schedule_check((select id from public.subscriptions where business_id = tests.id('rf_biz')),
                                    tests.id('rf_biz'), 'sub_sched_RF1');   -- generation 2, pending
create temp table rf2_shift as select id from private.billing_schedule_shifts where business_id = tests.id('rf_biz');
select is(public.svc_begin_schedule_shift((select id from rf2_shift), 1), null,
          'RF2: begin refuses an older generation (a stale listing writes nothing)');
select is((select (x ->> 'generation') || ':' || (x ->> 'lease_seconds') || ':'
                  || ((x ->> 'target_start_at')::timestamptz = (select year1_end_at from public.subscriptions where business_id = tests.id('rf_biz')))::text
           from (select public.svc_begin_schedule_shift((select id from rf2_shift), 2) x) y),
          '2:300:true', 'RF2: begin leases the row and returns the target re-read from year1_end_at');
select is((select count(*)::int from public.svc_pending_schedule_shifts(null, 200) x where x.business_id = tests.id('rf_biz')), 0,
          'RF2: a leased row is not listed');
select is(public.svc_begin_schedule_shift((select id from rf2_shift), 2), null, 'RF2: a leased row cannot be begun twice');
select private.queue_schedule_check((select id from public.subscriptions where business_id = tests.id('rf_biz')),
                                    tests.id('rf_biz'), 'sub_sched_RF1');   -- moved again meanwhile: generation 3
select is(public.svc_begin_schedule_shift((select id from rf2_shift), 3), null,
          'RF2: a newer move is not processed while an older write holds the lease');
select is((select public.svc_finish_schedule_shift((select id from rf2_shift), 'done', null, 2) || ':'
                  || (q.leased_until is null)::text from private.billing_schedule_shifts q where q.id = (select id from rf2_shift)),
          'pending:false', 'RF2: the stale outcome is ignored');
select is((select q.status || ':' || (q.leased_until is null)::text from private.billing_schedule_shifts q where q.id = (select id from rf2_shift)),
          'pending:true', 'RF2: the stale outcome ends the lease, leaving the newer move pending');
select is((select string_agg(x.generation::text, ',') from public.svc_pending_schedule_shifts(null, 200) x where x.business_id = tests.id('rf_biz')),
          '3', 'RF2: the newer move is listed again for the next run');
select public.svc_begin_schedule_shift((select id from rf2_shift), 3);
select is(public.svc_finish_schedule_shift((select id from rf2_shift), 'done', null, 3), 'done',
          'RF2: the newer move is recorded done by its own pass');

-- ---------- #8 A waived branch is covered and never makes a paid branch be re-claimed ----------
with b as (insert into public.businesses (display_name, slug, status, plan, founding_partner, home_city_id)
           values ('RF2 Grocer', 'rf2-grocer', 'approved', 'founding_partner', true, tests.id('city')) returning id)
select tests.put('rf2_wbiz', id) from b;
insert into public.subscriptions (business_id, plan, loyalty, extra_locations, status, discount_pct, year1_start_at, year1_end_at)
values (tests.id('rf2_wbiz'), 'founding_partner', false, 1, 'active', 30, now() - interval '30 days', now() + interval '335 days');
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf2_wbiz'), 'RF2 WM', 'rf2-wm', '1 RF2W St', 'Bath', 'BA1 7AA', tests.id('city'),
                   'SRID=4326;POINT(-2.3597 51.3818)', 'active') returning id)
select tests.put('rf2_w_m', id) from x;
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf2_wbiz'), 'RF2 WA', 'rf2-wa', '2 RF2W St', 'Bath', 'BA1 7BB', tests.id('city'),
                   'SRID=4326;POINT(-2.3598 51.3819)', 'active') returning id)
select tests.put('rf2_w_a', id) from x;
insert into private.branch_billing_charges (branch_id, business_id, action, amount_minor, settled_at, outcome)
values (tests.id('rf2_w_a'), tests.id('rf2_wbiz'), 'fp_year1_charge', 4900, now(), 'paid');
with x as (insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
           values (tests.id('rf2_wbiz'), 'RF2 WC', 'rf2-wc', '3 RF2W St', 'Bath', 'BA1 7CC', tests.id('city'),
                   'SRID=4326;POINT(-2.3599 51.3820)', 'active') returning id)
select tests.put('rf2_w_c', id) from x;
select public.svc_queue_branch_billing_manual(tests.id('rf2_w_c'));
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_settle_branch_billing(tests.id('rf2_w_c'), 'waived', 'Goodwill: launch partner');
select tests.as_owner();
select is((select outcome from private.branch_billing_charges where branch_id = tests.id('rf2_w_c')), 'waived',
          'RF2: a waiver is recorded as waived');
select is((select (x ->> 'action') || ':' || (x ->> 'reason') from (select public.svc_branch_billing_quote(tests.id('rf2_w_a')) x) y),
          'none:already_paid', 'RF2: after a waiver, a later quote (reactivation replay) never re-claims the paid branch');
select is((select (x ->> 'action') || ':' || (x ->> 'reason') from (select public.svc_branch_billing_quote(tests.id('rf2_w_c')) x) y),
          'none:already_paid', 'RF2: the waived branch itself is never re-claimed');

-- ---------- #9 First-ever bookkeeping is serialised per student ----------
select tests.make_student('rf2_fe1');
select tests.make_offer('rf2_fe_o');
select tests.swipe(tests.id('rf2_fe1'), tests.id('rf2_fe_o'));
select ok(tests.rf2_holds_lock(tests.id('rf2_fe1')::text || ':first_ever'),
          'RF2: redeem_offer takes the per-student first_ever lock');
select tests.make_student('rf2_fe2');
with x as (insert into public.redemptions (user_id, offer_id, business_id, branch_id, method, local_date, first_ever)
           values (tests.id('rf2_fe2'), tests.id('rf2_fe_o'), tests.id('biz'), tests.id('branch_a'), 'swipe', current_date, true)
           returning id)
select tests.put('rf2_fe2_r', id) from x;
select ok(not tests.rf2_holds_lock(tests.id('rf2_fe2')::text || ':first_ever')
          and private.reverse_redemption(tests.id('rf2_fe2_r'), tests.id('owner'), 'rf2_test')
          and tests.rf2_holds_lock(tests.id('rf2_fe2')::text || ':first_ever'),
          'RF2: reverse_redemption takes the same per-student first_ever lock');

-- ---------- #10 Stamp undo locks the cards before its checks ----------
select ok((select strpos(p.prosrc, 'order by c.id for update') between 1 and strpos(p.prosrc, '''reward_already_redeemed''')
           from pg_proc p where p.oid = 'public.undo_action'::regproc),
          'RF2: undo_action locks the affected punch cards before the reward_already_redeemed check');

-- ---------- #11 An export finished after account deletion is never kept or handed out ----------
select tests.make_student('rf2_exp');
update public.profiles set status = 'pending_deletion', deletion_requested_at = now() - interval '8 days' where id = tests.id('rf2_exp');
insert into rf_r values ('rf2_exp_start', public.svc_admin_start_data_export(tests.id('admin'), tests.id('rf2_exp'), 'SAR ticket 42'));
select public.svc_prepare_account_deletion(tests.id('rf2_exp'));
update private.storage_deletions set deleted_at = now()                     -- cron removed the not-yet-uploaded object
 where bucket = 'exports' and path = (select v ->> 'path' from rf_r where k = 'rf2_exp_start');
insert into rf_r values ('rf2_exp_finish', public.svc_finish_data_export(tests.id('admin'),
  (select (v ->> 'export_id')::uuid from rf_r where k = 'rf2_exp_start'), true, 'SAR ticket 42'));
select is((select (v ->> 'cancelled') from rf_r where k = 'rf2_exp_finish') || ':'
          || (select coalesce((d.deleted_at is null)::text, 'missing') from private.storage_deletions d
              where d.bucket = 'exports' and d.path = (select v ->> 'path' from rf_r where k = 'rf2_exp_start')) || ':'
          || (select count(*) from private.data_exports e where e.user_id = tests.id('rf2_exp'))::text,
          'true:true:0', 'RF2: an export landing after account deletion is cancelled and its file re-queued');
select throws_ok(format('select public.svc_admin_start_data_export(%L, %L, %L)', tests.id('admin'), tests.id('rf2_exp'), 'SAR ticket 43'),
                 'P0001', 'not_found', 'RF2: no new export for a person whose deletion was prepared');
insert into private.data_exports (user_id, path, requested_by, ready_at, expires_at)
values (tests.id('student'), 'data/' || tests.id('student') || '/bbbbbbbb-0000-4000-8000-000000000002.json', tests.id('admin'),
        now() - interval '2 days', now() - interval '1 day');
insert into private.storage_deletions (bucket, path, reason, subject_hash, deleted_at)
values ('exports', 'data/' || tests.id('student') || '/bbbbbbbb-0000-4000-8000-000000000002.json', 'account_deletion',
        private.subject_hash(tests.id('student')), now() - interval '3 days');
select public.svc_queue_retention_storage(500);
select is((select (d.deleted_at is null)::text || ':' || d.reason from private.storage_deletions d
           where d.path = 'data/' || tests.id('student') || '/bbbbbbbb-0000-4000-8000-000000000002.json'), 'true:export_expiry',
          'RF2: retention re-arms an export path already confirmed deleted, so a late file is removed');

-- ---------- #12 Guest waitlist entries under the person's own login email ----------
select tests.make_student('rf2_wl');
insert into rf_r values ('rf2_wl_guest', public.svc_waitlist_join(null, 'RF2_WL@example.test', null, 'Bristol', true, 'wl-1.0', 'web'));
insert into rf_r values ('rf2_wl_other', public.svc_waitlist_join(null, 'rf2-other@example.test', null, 'Bristol', true, 'wl-1.0', 'web'));
insert into rf_r values ('rf2_wl_exp', public.svc_export_user_data(tests.id('rf2_wl')));
select ok((select (v -> 'waitlist') @> '[{"city_name": "Bristol"}]'
                  and exists (select 1 from jsonb_array_elements(v -> 'consents') c where c ->> 'document' = 'waitlist')
           from rf_r where k = 'rf2_wl_exp'),
          'RF2: the export includes a guest waitlist entry (and its consent) under the person''s login email');
update public.profiles set status = 'pending_deletion', deletion_requested_at = now() - interval '8 days' where id = tests.id('rf2_wl');
select public.svc_prepare_account_deletion(tests.id('rf2_wl'));
select is((select count(*)::int from public.waitlist w
           where w.id = (select (v ->> 'waitlist_id')::uuid from rf_r where k = 'rf2_wl_guest'))
          + (select count(*)::int from public.consent_records c
             where c.waitlist_id = (select (v ->> 'waitlist_id')::uuid from rf_r where k = 'rf2_wl_guest')), 0,
          'RF2: account deletion removes that guest entry and its consent row');
select is((select count(*)::int from public.waitlist w
           where w.id = (select (v ->> 'waitlist_id')::uuid from rf_r where k = 'rf2_wl_other')), 1,
          'RF2: another address''s guest entry is untouched');

-- ---------- #13 Launch-alert consent is checked per waitlist entry ----------
select tests.make_student('rf2_wl2');
insert into rf_r values ('rf2_ex', public.svc_waitlist_join(tests.id('rf2_wl2'), null, null, 'Exeter', true, 'wl-1.0', 'student_app'));
insert into rf_r values ('rf2_tr', public.svc_waitlist_join(tests.id('rf2_wl2'), null, null, 'Truro', true, 'wl-1.0', 'student_app'));
-- Backdate the grants: rows written in one test transaction share now().
update public.consent_records set created_at = created_at - interval '1 minute'
 where waitlist_id in (select (v ->> 'waitlist_id')::uuid from rf_r where k in ('rf2_ex', 'rf2_tr'));
select public.svc_waitlist_alert_withdraw(tests.id('rf2_wl2'), (select (v ->> 'waitlist_id')::uuid from rf_r where k = 'rf2_tr'), 'student_app');
select is(public.svc_check_message(tests.id('rf2_wl2'), 'waitlist.launch_alert', null,
                                   (select (v ->> 'waitlist_id')::uuid from rf_r where k = 'rf2_tr')) ->> 'reason', 'pref_off',
          'RF2: a withdrawn entry''s alert is not sent although another entry is opted in');
select is(public.svc_check_message(tests.id('rf2_wl2'), 'waitlist.launch_alert', null,
                                   (select (v ->> 'waitlist_id')::uuid from rf_r where k = 'rf2_ex')) ->> 'allowed', 'true',
          'RF2: the opted-in entry''s alert is still allowed');
select is(public.svc_check_message(null, 'waitlist.launch_alert', null,
                                   (select (v ->> 'waitlist_id')::uuid from rf_r where k = 'rf2_wl_other')) ->> 'allowed', 'true',
          'RF2: a guest alert is allowed while that guest entry is opted in');
select is(public.svc_check_message(null, 'waitlist.launch_alert') ->> 'reason', 'pref_off',
          'RF2: a guest alert without its waitlist entry is refused');
insert into rf_r values ('rf2_live', public.svc_waitlist_join(null, 'rf2-live@example.test', tests.id('city'), null, true, 'wl-1.0', 'web'));
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_send_waitlist_launch_alert(tests.id('city'), 'City is live');
select tests.as_owner();
select is((select q.payload ->> 'waitlist_id' from private.message_queue q
           where q.dedupe_key = 'waitlist_alert:' || (select v ->> 'waitlist_id' from rf_r where k = 'rf2_live')),
          (select v ->> 'waitlist_id' from rf_r where k = 'rf2_live'),
          'RF2: the queued launch alert carries its waitlist_id for the send-time check');

-- ---------- #6 Owners cannot set a Google place id by PATCH ----------
select tests.as_user(tests.id('owner'));
select throws_ok(format($q$update public.branches set google_place_id = 'ChIJ_VICTIM_PLACE_123' where id = %L$q$, tests.id('branch_a')),
                 '42501', null, 'RF2: an owner cannot PATCH branches.google_place_id (protected column)');
select lives_ok(format($q$update public.branches set phone = '01225 000000' where id = %L$q$, tests.id('branch_a')),
                'RF2: other owner-editable branch fields stay writable');
select tests.as_owner();

-- ==== 19_gates ====
-- section: 19_gates tests: 6
-- ============================================================
-- Integration gates (integration design §3.4, G-A … G-F): global security invariants that hold
-- for every function and table 0022 creates or replaces.
-- ============================================================
create temp table g_fns (schema_name text, name text);
insert into g_fns values
  -- replaced
  ('public','redeem_offer'), ('private','offer_block_reason'), ('private','reverse_redemption'),
  ('public','add_stamps'), ('public','redeem_reward'), ('public','undo_action'), ('public','correct_stamps'),
  ('public','quick_create_offer'), ('private','quick_create_payload'), ('private','editable_columns'),
  ('public','svc_confirm_uni_code'), ('public','svc_start_uni_verification'), ('private','insert_branch'),
  ('public','svc_create_invite'), ('public','svc_accept_invite'), ('public','svc_add_branch'),
  ('public','set_offer_paused'), ('public','submit_live_edit'),
  ('private','tg_audit'), ('private','job_partner_budget_expiry'), ('private','job_guarantee_check'),
  ('private','job_fraud_flags'), ('public','admin_restore_version'), ('public','svc_export_user_data'),
  ('public','svc_queue_retention_storage'), ('public','svc_submit_appeal'), ('public','svc_profile_bootstrap'),
  ('private','job_case_deadlines'), ('private','job_offers_go_live'), ('private','job_privacy_complaint_alerts'),
  ('public','svc_geofence_result'), ('public','svc_affiliate_click'), ('public','svc_set_partner_payout_details'),
  -- new: redemption
  ('private','default_redemption_mode'), ('private','tg_sync_redemption_mode'),
  ('private','tg_sync_default_redemption_mode'), ('public','svc_undo'), ('public','svc_correct_stamps'),
  ('public','svc_revoke_student_device'), ('public','get_device_today'), ('private','training_badge'),
  ('private','training_scanner'), ('private','training_cards'), ('private','training_options'),
  ('public','svc_open_training_session'), ('public','svc_training_session_replay'), ('public','svc_training_action'),
  -- new: business-team
  ('private','tg_template_paused_by'), ('private','slugify'), ('private','unique_business_slug'),
  ('private','unique_branch_slug'), ('private','valid_slots_ok'), ('private','offer_stock'),
  ('private','page_offer_cards'), ('private','page_punch_cards'), ('public','svc_remove_team_member'),
  ('public','svc_queue_branch_billing_manual'), ('public','admin_settle_branch_billing'),
  ('public','svc_set_branch_status'), ('public','svc_admin_create_business'), ('public','svc_admin_import_businesses'),
  ('public','set_template_paused'), ('public','duplicate_offer'), ('public','get_brand_page'),
  ('public','get_branch_page'), ('public','get_offer_detail'), ('public','admin_mark_owner_verified'),
  -- new: admin-city-ops
  ('private','current_request_id'), ('private','tg_guard_city_launch_at'), ('public','admin_set_city_launch_date'),
  ('public','svc_pending_schedule_shifts'), ('public','svc_finish_schedule_shift'), ('public','svc_begin_schedule_shift'),
  ('private','job_billing_schedule_shift'), ('private','revalidate_tags'), ('public','svc_revalidate_tags'),
  ('public','svc_recover_owner'), ('public','svc_admin_start_data_export'), ('public','svc_finish_data_export'),
  -- new: student-cases-consent
  ('private','page_cursor_encode'), ('private','page_cursor_decode'), ('public','svc_waitlist_join'),
  ('public','svc_waitlist_alert_withdraw'), ('public','svc_suggest_business'), ('public','svc_attach_referral'),
  ('public','get_my_reports'), ('public','get_business_cases'), ('private','business_case_json'),
  ('private','appeal_decision_at'), ('private','actor_can_appeal'), ('private','appeal_info'),
  ('public','get_business_decisions'), ('private','tg_consent_columns_server_only'),
  ('public','set_analytics_consent'), ('public','svc_analytics_identity'), ('public','admin_send_waitlist_launch_alert'),
  -- new: cron-infra
  ('private','relay_broadcasts'), ('private','relay_message'), ('private','staff_user_deletable'),
  ('private','job_staff_user_cleanup'), ('public','svc_staff_user_cleanup_check'),
  -- new: integrations
  ('public','svc_online_offer_click'), ('public','svc_media_access'), ('public','get_partner_payout_details'),
  ('public','svc_claim_resend_event'), ('public','svc_finish_resend_event'), ('public','svc_apply_resend_event'),
  -- review fixes
  ('public','svc_branch_billing_quote'), ('public','svc_check_message'), ('private','payload_blank_on_final'),
  ('public','svc_finish_message'), ('public','svc_reclaim_stale_messages'), ('public','svc_prepare_account_deletion'),
  ('private','queue_schedule_check'), ('public','svc_set_fp_schedule'), ('public','svc_sync_fp_schedule'),
  ('private','tg_guard_owner_approval'), ('public','svc_revoke_device'), ('private','tg_staff_device_user_gone');

create temp table g_tables (schema_name text, name text);
insert into g_tables values
  ('private','training_sessions'), ('private','business_import_jobs'), ('public','fp_refund_eligibility'),
  ('private','billing_schedule_shifts'), ('private','data_exports'), ('public','lead_suggestions'),
  ('private','resend_events'), ('realtime','messages');

-- G-A
select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private') and p.prosecdef
      and not coalesce(p.proconfig @> array['search_path=""'], false)),
  0, 'G-A: every SECURITY DEFINER function in public/private sets search_path to empty');

-- G-B
select is(
  (select coalesce(string_agg(distinct n.nspname || '.' || p.proname, ', '), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     join g_fns g on g.schema_name = n.nspname and g.name = p.proname
    where p.prosrc ~ 'private\.broadcast|realtime\.send'),
  '', 'G-B: no function created or replaced in 0022 broadcasts from SQL');

-- G-C
select is(
  (select coalesce(string_agg(distinct n.nspname || '.' || p.proname, ', '), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public','private')
      and (pg_catalog.strpos(p.prosrc, '''email_in_use''') > 0
           or pg_catalog.strpos(p.prosrc, '''swipe_disabled''') > 0)),
  '', 'G-C: no live function raises the retired codes email_in_use or swipe_disabled');

-- G-D
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity)
  + (select count(*)::int from pg_policy pol join pg_class c on c.oid = pol.polrelid
       join pg_namespace n on n.oid = c.relnamespace
       join g_tables g on g.schema_name = n.nspname and g.name = c.relname
      where pol.polcmd = '*'),
  0, 'G-D: every public table has RLS and no 0022 table has a FOR ALL policy');

-- G-E
select is(
  (select count(*)::int from g_tables g
     join pg_namespace n on n.nspname = g.schema_name
     join pg_class c on c.relnamespace = n.oid and c.relname = g.name
    where g.schema_name = 'private'
      and (has_table_privilege('anon', c.oid, 'select,insert,update,delete')
           or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete')))
  + (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       join g_fns g on g.schema_name = n.nspname and g.name = p.proname
      where n.nspname = 'private'
        and (has_function_privilege('anon', p.oid, 'execute')
             or has_function_privilege('authenticated', p.oid, 'execute'))),
  0, 'G-E: no private table or function from 0022 is granted to anon or authenticated');

-- G-F
select is(
  (select coalesce(string_agg(distinct p.proname, ', '), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     join g_fns g on g.schema_name = n.nspname and g.name = p.proname
    where n.nspname = 'public' and p.proname like 'svc\_%'
      and (has_function_privilege('authenticated', p.oid, 'execute')
           or has_function_privilege('anon', p.oid, 'execute'))),
  '', 'G-F: no svc_* function created or replaced in 0022 is executable by clients');

select tests.as_owner();

select * from finish();
rollback;
