-- Stage F: API support (0021). Scanner check, device secret status, location samples, replay
-- fixes, Quick Create, business submit and checklist, branch billing, consent stamps, Loyalty
-- wrapper, appeals, privacy complaints, Stripe event reclaim and Founding Partner Year 1,
-- refunds, account deletion ledger, university code queueing, notify, partner codes, auth email
-- sync, guarantee lock, kill switches, cron, daylight-saving date maths, scan session replay,
-- Founding Partner reservation checks and renewal schedule sync.
begin;
select plan(421);
select tests.make_world();

-- ============================================================
-- Structure and privileges
-- ============================================================
create temp table svc_fns (name text) on commit drop;
insert into svc_fns values ('svc_assert_scanner'), ('svc_scan_session_replay'), ('svc_device_secret_status'),
  ('svc_register_device'), ('svc_reserve_fp_place'), ('svc_sync_fp_schedule'),
  ('svc_record_location_sample'), ('svc_business_submit'), ('svc_branch_billing_quote'), ('svc_set_branch_billing'),
  ('svc_set_loyalty_state'), ('svc_submit_appeal'), ('svc_decide_appeal'), ('svc_submit_privacy_complaint'),
  ('svc_claim_stripe_event'), ('svc_finish_stripe_event'), ('svc_apply_founding_partner'), ('svc_set_fp_schedule'),
  ('svc_sync_subscription'), ('svc_close_business'), ('svc_record_refund'), ('svc_guarantee_targets'),
  ('svc_mark_guarantee_extended'), ('svc_prepare_account_deletion'), ('svc_request_account_deletion'),
  ('svc_cancel_account_deletion'), ('svc_pending_analytics_deletions'), ('svc_confirm_analytics_deletion'),
  ('svc_start_uni_verification'), ('svc_claim_messages'), ('svc_finish_message'), ('svc_reclaim_stale_messages'),
  ('svc_email_suppressed'), ('svc_add_email_suppression'), ('svc_partner_apply'),
  ('svc_attach_location_sample'), ('redeem_offer'), ('reveal_code'), ('undo_action'), ('redeem_reward'),
  -- §20A (Stage F integration amendments)
  ('svc_business_signup'), ('svc_add_branch'), ('svc_create_invite'), ('svc_accept_invite'), ('svc_create_device_link'),
  ('create_report'), ('svc_sign_out_all'), ('svc_flag_dispute'), ('svc_set_business_vat'), ('svc_job_heartbeat'),
  ('svc_queue_retention_storage'), ('svc_pending_storage_deletions'), ('svc_confirm_storage_deletion'),
  -- §20B (Stage F review amendments)
  ('svc_idempotency_claim'), ('svc_idempotency_put'), ('svc_idempotency_release');
grant select on svc_fns to public;

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from svc_fns)), 56,
          'Every new or re-created service function exists exactly once (old overloads dropped)');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from svc_fns)
             and p.prosecdef and p.proconfig @> array['search_path=""']), 56,
          'Service functions are SECURITY DEFINER with search_path = ''''');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from svc_fns)
             and (has_function_privilege('anon', p.oid, 'execute')
                  or has_function_privilege('authenticated', p.oid, 'execute'))), 0,
          'anon and authenticated cannot execute the service functions');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (select name from svc_fns)
             and has_function_privilege('service_role', p.oid, 'execute')), 56,
          'service_role can execute the service functions');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname in ('quick_create_offer', 'get_go_live_checklist', 'set_marketing_consent',
                               'set_business_marketing_opt_out', 'admin_revoke_strike')
             and p.prosecdef and p.proconfig @> array['search_path=""']
             and has_function_privilege('authenticated', p.oid, 'execute')
             and not has_function_privilege('anon', p.oid, 'execute')), 5,
          'The five client RPCs are definer, executable by authenticated (and service_role) but not anon');
-- Every private function created or re-created by 0021 (the §21 revoke list); definer = the
-- SECURITY DEFINER ones. The count of 24 makes a renamed or misspelt name fail, not pass.
create temp table priv_fns (name text, definer boolean) on commit drop;
insert into priv_fns values
  ('tg_stamp_marketing_opt_in', false), ('tg_stamp_marketing_opt_out', false), ('tg_business_user_analytics_id', false),
  ('tg_stamp_earning_decision', false), ('tg_stamp_partner_suspension', false), ('tg_sync_login_email', true),
  ('tg_lock_student_population', false), ('add_local_days', false), ('add_working_days', false), ('scrub_code', false),
  ('set_loyalty_state', true), ('business_user_deletable', true), ('recompute_quality_standing', true),
  ('revoke_strike', true), ('submit_offer_for', true), ('quick_create_payload', true),
  ('job_privacy_complaint_alerts', true), ('downgrade_to_free', true), ('city_partner_budget_left', true),
  ('job_billing_reconcile', true), ('job_business_user_cleanup', true), ('job_account_deletion_finalise', true),
  ('city_for_point', true), ('branch_with_server_city', true);
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in (select name from priv_fns)), 24,
          'Every new or re-created private function exists exactly once');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in (select name from priv_fns)
             and (has_function_privilege('anon', p.oid, 'execute')
                  or has_function_privilege('authenticated', p.oid, 'execute'))), 0,
          'New and re-created private functions are not executable by clients');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.proname in (select name from priv_fns)
             and p.proconfig @> array['search_path=""']), 24,
          'New and re-created private functions pin search_path = ''''');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           join priv_fns f on f.name = p.proname
           where n.nspname = 'private' and f.definer and p.prosecdef), 15,
          'The private definer functions (including tg_sync_login_email) are SECURITY DEFINER');
select is(has_table_privilege('authenticated', 'private.analytics_deletions', 'select'), false,
          'The analytics deletion ledger is not readable by clients');
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity), 0,
          'RLS is still enabled on every public table');
select has_column('public', 'offers', 'client_ref', 'offers.client_ref exists');
select has_index('public', 'offers', 'offers_business_client_ref_uq', 'client_ref is unique per business');
select has_column('public', 'branches', 'billing_pending', 'branches.billing_pending exists');
select has_index('public', 'appeals', 'appeals_one_open_per_subject_uq', 'One open appeal per subject');
select col_is_unique('public', 'partner_users', 'analytics_id', 'partner_users.analytics_id is unique (OQ-GAP-47)');
select has_column('public', 'invoices', 'amount_refunded_minor', 'invoices record refunds');

-- ============================================================
-- Reference data: setting, kill switches, notification type
-- ============================================================
select is((select value #>> '{}' from public.settings where key = 'redeem.location_max_age_s'), '60',
          'redeem.location_max_age_s = 60 (G8)');
select is((select count(*)::int from public.feature_flags
           where key in ('kill_swipe_redemption', 'kill_code_reveal', 'kill_affiliate') and not enabled), 3,
          'The three Mirror kill switches are seeded off (decision F)');
select ok(exists (select 1 from public.notification_types where key = 'admin.privacy_complaint_ack_due' and enabled),
          'Day-21 admin alert notification type is seeded');

-- ============================================================
-- Daylight-saving date maths (OQ-GAP-07)
-- ============================================================
select is(private.add_local_days('2027-03-10 12:00 Europe/London', 30), '2027-04-09 12:00+01'::timestamptz,
          '30 local days across the spring change keep 12:00 London time');
select is(private.add_local_days('2027-10-20 12:00+01', 30), '2027-11-19 12:00+00'::timestamptz,
          '30 local days across the autumn change keep 12:00 London time');
select is(private.add_working_days('2027-03-26 10:00 Europe/London', 10), '2027-04-09 10:00+01'::timestamptz,
          '10 working days from a Friday before the spring change land on the Friday two weeks later at 10:00 BST');
select is(private.add_working_days('2027-10-30 09:00+01', 1), '2027-11-01 09:00+00'::timestamptz,
          'One working day from a Saturday is Monday, across the autumn change');

-- ============================================================
-- Scanning: scanner check first, device secret status, register
-- ============================================================
select is(public.svc_assert_scanner(tests.id('staff_auth'), tests.id('staff_device'), tests.id('branch_a')) ->> 'scanner_type',
          'staff_device', 'A staff device linked to this branch may scan');
select throws_ok(format('select public.svc_assert_scanner(%L, %L, %L)', tests.id('staff_auth'), tests.id('staff_device'),
                        tests.id('branch_b')), 'P0001', 'device_not_linked', 'A staff device on another branch is refused');
select is(public.svc_assert_scanner(tests.id('owner'), null, tests.id('branch_b')) ->> 'scanner_type',
          'business_user', 'An owner may scan at any branch of the business');
select throws_ok(format('select public.svc_assert_scanner(%L, null, %L)', tests.id('student'), tests.id('branch_a')),
                 'P0001', 'not_allowed', 'A student JWT is refused before any token is read');
select throws_ok(format('select public.svc_assert_scanner(%L, %L, %L)', tests.id('owner'), tests.id('staff_device'),
                        tests.id('branch_a')), 'P0001', 'device_not_linked', 'Claiming someone else''s staff device is refused');
select throws_ok(format('select public.svc_assert_scanner(%L, null, %L)', tests.id('manager'), tests.id('branch_b')),
                 'P0001', 'not_allowed', 'A manager outside their branch scope is refused');
select is(public.svc_assert_scanner(tests.id('staff_auth'), null, tests.id('branch_a')) ->> 'staff_device_id',
          tests.id('staff_device')::text, 'A staff device JWT without p_staff_device resolves its own linked device');
update public.branches set status = 'deactivated' where id = tests.id('branch_b');
select throws_ok(format('select public.svc_assert_scanner(%L, null, %L)', tests.id('owner'), tests.id('branch_b')),
                 'P0001', 'not_at_branch', 'A deactivated branch is not_at_branch, even for the owner');
update public.branches set status = 'active' where id = tests.id('branch_b');
update public.staff_devices set revoked_at = now() where id = tests.id('staff_device');
select throws_ok(format('select public.svc_assert_scanner(%L, %L, %L)', tests.id('staff_auth'), tests.id('staff_device'),
                        tests.id('branch_a')), 'P0001', 'device_not_linked', 'A revoked staff device claiming its old id is refused');
update public.staff_devices set revoked_at = null where id = tests.id('staff_device');

-- svc_open_scan_session (re-created in 0021 §5): the result carries the row's own expires_at,
-- so scan's first response uses the database clock (CLAUDE.md rule 1). Grants are unchanged.
select is((select string_agg(r || ':' || has_function_privilege(r, 'public.svc_open_scan_session(uuid,uuid,uuid,character,uuid)', 'execute')::text, ',' order by r)
           from unnest(array['anon', 'authenticated', 'service_role']) r),
          'anon:false,authenticated:false,service_role:true', 'svc_open_scan_session keeps its service_role-only grant');
create temp table scan_open (r jsonb) on commit drop;
insert into scan_open select public.svc_open_scan_session(tests.id('owner'), tests.id('branch_a'), tests.id('student'), 'I');
select tests.put('scan_s1', (select (r ->> 'session_id')::uuid from scan_open));
select is((select array_agg(k order by k) from scan_open, jsonb_object_keys(r) k),
          array['expires_at', 'options', 'session_id', 'student'], 'Opening a scan session returns session_id, student, options and expires_at');
select is((select (o.r ->> 'expires_at')::timestamptz from scan_open o), (select s.expires_at from private.scan_sessions s where s.id = tests.id('scan_s1')),
          'The expires_at returned is the session row''s own expiry');
select is((select (r ->> 'expires_at')::timestamptz from scan_open), now() + interval '2 minutes',
          'The session expires scan.session_minutes (2) after it opens, on the database clock');
update public.settings set value = '5'::jsonb where key = 'scan.session_minutes';
select is((public.svc_open_scan_session(tests.id('owner'), tests.id('branch_a'), tests.id('student'), 'I') ->> 'expires_at')::timestamptz,
          now() + interval '5 minutes', 'expires_at follows the scan.session_minutes setting');
update public.settings set value = '2'::jsonb where key = 'scan.session_minutes';
delete from private.scan_sessions where scanner_auth_id = tests.id('owner') and id <> tests.id('scan_s1');

-- scan Idempotency-Key replay: the stored session is rebuilt, never reopened.
create temp table scan_rep (r jsonb) on commit drop;
insert into scan_rep select public.svc_scan_session_replay(tests.id('scan_s1'), tests.id('owner'));
select is((select r ->> 'expires_at' from scan_rep), (select r ->> 'expires_at' from scan_open),
          'A scan replay returns exactly the expires_at the session opened with');
select is((select (r ->> 'session_id') || ':' || (r ->> 'replayed') || ':' || (r -> 'student' ->> 'first_name' is not null)::text
                  || ':' || jsonb_typeof(r -> 'options') from scan_rep),
          tests.id('scan_s1')::text || ':true:true:object',
          'A scan replay returns the same session with the StudentBadge and options');
select is((select count(*)::int || ':' || max(actions_used)::text from private.scan_sessions
           where scanner_auth_id = tests.id('owner')), '1:0', 'A scan replay opens no session and uses no action');
select throws_ok(format('select public.svc_scan_session_replay(%L, %L)', tests.id('scan_s1'), tests.id('manager')),
                 'P0001', 'not_allowed', 'Another scanner cannot replay the session');
select throws_ok(format('select public.svc_scan_session_replay(%L, %L)', gen_random_uuid(), tests.id('owner')),
                 'P0001', 'session_expired', 'An unknown or purged session is session_expired');
update private.scan_sessions set expires_at = now() - interval '1 second' where id = tests.id('scan_s1');
select throws_ok(format('select public.svc_scan_session_replay(%L, %L)', tests.id('scan_s1'), tests.id('owner')),
                 'P0001', 'session_expired', 'A replay after expiry is session_expired');

select tests.put('dev1', (public.svc_register_device(tests.id('student'), 'install-aaa', 'ios') ->> 'device_id')::uuid);
select is((public.svc_register_device(tests.id('student'), 'install-aaa', 'ios') -> 'key_version')::int, 1,
          'device-register returns key_version (OQ-GAP-24)');
select is(public.svc_register_device(tests.id('student'), 'install-aaa', 'ios') ->> 'member_code',
          (select member_code::text from public.profiles where id = tests.id('student')),
          'device-register returns the member code for backup codes');
select is((select device_status || ':' || (user_id = tests.id('student'))::text || ':' || (secret is not null)::text
           from public.svc_device_secret_status(tests.id('dev1'))), 'active:true:true',
          'Secret status returns secret, owner and active status in one row');
-- The real revocation path: device-limit eviction (verified student, devices.verified_max = 2).
update public.student_devices set last_seen_at = now() - interval '1 day' where id = tests.id('dev1');
select public.svc_register_device(tests.id('student'), 'install-bbb', 'ios');
select is(public.svc_register_device(tests.id('student'), 'install-ccc', 'ios') -> 'revoked_device_ids',
          jsonb_build_array(tests.id('dev1')), 'A third device on a verified account evicts the oldest');
select is((select device_status || ':' || (secret is null)::text from public.svc_device_secret_status(tests.id('dev1'))),
          'revoked:true', 'An evicted device is revoked with its secret deleted, so scan answers qr_invalid (no MAC can match)');
select is((select count(*)::int from public.svc_device_secret_status(gen_random_uuid())), 0,
          'An unknown device returns no row (qr_invalid)');

-- ============================================================
-- Location samples
-- ============================================================
create temp table smp (k text primary key, id bigint) on commit drop;
insert into smp values
  ('far', public.svc_record_location_sample(tests.id('student'), tests.id('branch_a'), 51.3811, -2.3590, 8, false, 'too_far')),
  ('ok',  public.svc_record_location_sample(tests.id('student'), tests.id('branch_a'), 51.3811, -2.3590, 8.26, false, 'confirmed'));
select is((select string_agg(ls.outcome || ':' || ls.accuracy_m::text, ',' order by smp.k)
           from smp join private.location_samples ls on ls.id = smp.id), 'too_far:8.0,confirmed:8.3',
          'Refused and confirmed swipe samples are stored with their outcome and accuracy rounded to 0.1 m');
select throws_ok(format('select public.svc_record_location_sample(%L, %L, 91, 0, 5, false, %L)', tests.id('student'),
                        tests.id('branch_a'), 'confirmed'), 'P0001', 'validation_failed', 'Impossible coordinates are refused');
select throws_ok(format('select public.svc_record_location_sample(%L, %L, 51.38, -2.35, 5, false, null)', tests.id('student'),
                        tests.id('branch_a')), 'P0001', 'validation_failed', 'A null outcome is refused');
select throws_ok(format('select public.svc_record_location_sample(%L, %L, 51.38, -2.35, 5, false, %L)', tests.id('student'),
                        tests.id('branch_a'), 'teleported'), 'P0001', 'validation_failed', 'An unknown outcome is refused');
select throws_ok(format('select public.svc_record_location_sample(%L, null, 51.38, -2.35, 5, false, %L)', tests.id('student'),
                        'confirmed'), 'P0001', 'validation_failed', 'A null branch is refused');
select is((select count(*)::int from private.location_samples where user_id = tests.id('student')), 2,
          'Only the two valid samples are stored');

-- ============================================================
-- redeem_offer, undo_action, redeem_reward replays
-- ============================================================
select tests.swipe(tests.id('student'), tests.id('offer'), 'branch_a', 'idem-key-conflict-0001');
select tests.make_offer('offer2');
select throws_ok(format('select public.redeem_offer(%L, %L, %L, %L, %L, %L, 5, 10)', tests.id('student'), tests.id('offer2'),
                        tests.id('branch_a'), 'swipe', 'idem-key-conflict-0001', 'confirmed'),
                 'P0001', 'idempotency_conflict', 'The same key for a different offer is idempotency_conflict');
select is((tests.swipe(tests.id('student'), tests.id('offer'), 'branch_a', 'idem-key-conflict-0001') ->> 'replayed')::boolean,
          true, 'The same key for the same offer still replays');

-- The first action creates the card; the second is undone (an undone card-creating action
-- deletes its card, so it could not replay at all).
select public.add_stamps(tests.id('student'), tests.id('card_tpl'), 1, tests.id('branch_a'),
         tests.id('staff_device'), tests.id('staff_auth'), '55555555-5555-5555-5555-555555555554');
select public.add_stamps(tests.id('student'), tests.id('card_tpl'), 1, tests.id('branch_a'),
         tests.id('staff_device'), tests.id('staff_auth'), '55555555-5555-5555-5555-555555555555');
select public.undo_action('55555555-5555-5555-5555-555555555555', tests.id('staff_auth'), tests.id('staff_device'));
select throws_ok(format('select public.undo_action(%L, %L, null)', '55555555-5555-5555-5555-555555555555', tests.id('student')),
                 'P0001', 'not_allowed', 'undo_action checks authorisation before replaying an undone action');
select is((public.undo_action('55555555-5555-5555-5555-555555555555', tests.id('staff_auth'), tests.id('staff_device'))
           ->> 'replayed')::boolean, true, 'The authorised device still gets the replay');
-- Redemption branch of undo_action: authorisation before the replay too.
select tests.put('red2', (tests.swipe(tests.id('student'), tests.id('offer2'), 'branch_a', 'idem-key-undo-red-0001')
                          ->> 'redemption_id')::uuid);
select ok(public.svc_attach_location_sample((select id from smp where k = 'ok'), tests.id('student'), tests.id('red2')),
          'A successful swipe links its location sample to the redemption');
select is((select redemption_id from private.location_samples where id = (select id from smp where k = 'ok')), tests.id('red2'),
          'location_samples.redemption_id is set for fraud review (D50)');
select is((select position('51.381' in to_jsonb(r)::text) + position('-2.359' in to_jsonb(r)::text)
           from public.redemptions r where r.id = tests.id('red2')), 0,
          'The redemption row carries no coordinates (they live only in private.location_samples)');
select public.svc_attach_location_sample((select id from smp where k = 'far'), tests.id('student'), null, 'location_unconfirmed');
select is((select outcome from private.location_samples where id = (select id from smp where k = 'far')), 'location_unconfirmed',
          'A refusal from redeem_offer replaces the geofence outcome');
select throws_ok(format('select public.svc_attach_location_sample(%s, %L, %L)', (select id from smp where k = 'ok'),
                        tests.id('member'), tests.id('red2')), 'P0001', 'not_found', 'Another student''s sample cannot be attached');
select is(public.undo_action(tests.id('red2'), tests.id('owner'), null) ->> 'replayed', 'false', 'The owner undoes a swipe');
select throws_ok(format('select public.undo_action(%L, %L, null)', tests.id('red2'), tests.id('student')),
                 'P0001', 'not_allowed', 'undo_action checks authorisation before replaying an undone redemption');
select is(public.undo_action(tests.id('red2'), tests.id('owner'), null) ->> 'replayed', 'true',
          'The owner''s second undo replays');

-- reveal_code takes the (student, key) lock before the (student, business) lock, like redeem_offer.
select throws_ok(format('select public.reveal_code(%L, %L, %L, %L)', tests.id('student'), tests.id('offer'), tests.id('branch_a'),
                        'short'), 'P0001', 'idempotency_key_required', 'reveal_code checks the key before anything else');
select ok((select strpos(d, ':idem:') between 1 and strpos(d, '|| '':'' || o.business_id')
           from pg_get_functiondef('public.reveal_code(uuid, uuid, uuid, text, text, numeric, numeric)'::regprocedure) d),
          'reveal_code locks the key before the business (no lock-order deadlock with redeem-swipe)');

with c as (insert into public.punch_cards (template_id, business_id, user_id, stamps_count, status, completed_at)
           values (tests.id('card_tpl'), tests.id('biz'), tests.id('member'), 5, 'completed', now()) returning id)
select tests.put('done_card', id) from c;
select throws_ok(format('select public.redeem_reward(%L, %L, null, %L)', tests.id('done_card'), tests.id('branch_a'),
                        tests.id('student')), 'P0001', 'not_allowed', 'redeem_reward checks the scanner before replaying');
select is(public.redeem_reward(tests.id('done_card'), tests.id('branch_a'), tests.id('staff_device'), tests.id('staff_auth'))
          ->> 'replayed', 'true', 'The authorised staff device still gets the completed-card replay');
select throws_ok(format('select public.redeem_reward(%L, %L, null, %L)', tests.id('done_card'), tests.id('branch_other'),
                        tests.id('owner2')), 'P0001', 'not_at_branch', 'A branch outside the template is refused before the replay');

-- ============================================================
-- Quick Create (authenticated owner / manager)
-- ============================================================
create temp table qc_first (r jsonb) on commit drop;
grant all on qc_first to public;
select tests.as_user(tests.id('owner'));
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"hot drinks"}',
                        'students_only', 'https://img.test/q.jpg')$$, tests.id('biz')),
                 'P0001', 'idempotency_key_required', 'Quick Create without client_ref is refused');
insert into qc_first select public.quick_create_offer(tests.id('biz'), 'percent_off', '{"amount":20,"item":"hot drinks"}',
  'students_only', 'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000001"}');
select is((select r ->> 'title' from qc_first), '20% off hot drinks', 'Quick Create renders the title from the template');
select is((select r2 ->> 'replayed' || ':' || (r2 ->> 'offer_id' = (select r ->> 'offer_id' from qc_first))::text
           from (select public.quick_create_offer(tests.id('biz'), 'percent_off', '{"amount":20,"item":"hot drinks"}',
                   'students_only', 'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000001"}') as r2) x),
          'true:true', 'A retry with the same client_ref returns the same offer');
select throws_ok(format($$select public.quick_create_offer(%L, 'punch_card', '{}', 'everyone', 'https://img.test/q.jpg', null,
                        '{"client_ref":"qc-ref-000000000011"}', false)$$, tests.id('biz')),
                 'P0001', 'validation_failed', 'The punch_card template is refused (punch cards are templates, not offers)');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000012","check_method":"online_link"}', false)$$,
                        tests.id('biz')),
                 'P0001', 'validation_failed', 'An online check method is refused (online offers use the full form)');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000013","check_method":"till_code"}', false)$$,
                        tests.id('biz')),
                 'P0001', 'validation_failed', 'till_code without a till code is refused');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000014","allow_swipe":"banana"}', false)$$,
                        tests.id('biz')),
                 'P0001', 'validation_failed', 'A non-boolean option is validation_failed, never a raw 22P02');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":200,"item":"tea"}',
                        'students_only', 'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000002"}')$$, tests.id('biz')),
                 'P0001', 'validation_failed', 'A field outside the template range is refused');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null,
                        '{"client_ref":"qc-ref-000000000003","starts_at":"2030-01-02T00:00:00Z","ends_at":"2030-01-01T00:00:00Z"}')$$,
                        tests.id('biz')),
                 'P0001', 'ends_before_start', 'An end before the start is ends_before_start (OQ-GAP-38)');
select is(public.quick_create_offer(tests.id('biz'), 'limited', '{"reward":"Free bubble tea","quantity":50}', 'everyone',
            null, null, '{"client_ref":"qc-ref-000000000004"}', false) ->> 'status',
          'draft', 'p_submit = false saves a draft');
select tests.as_owner();
select is((select status::text || ':' || (select count(*) from public.offer_branches ob where ob.offer_id = o.id)::text
           from public.offers o where o.client_ref = 'qc-ref-000000000001'),
          'pending_review:2', 'Submitted Quick Create offer covers the owner''s branches and is in review');
select is((select total_quantity::text || ':' || frequency::text from public.offers where client_ref = 'qc-ref-000000000004'),
          '50:first_visit', 'The limited template maps quantity to total_quantity and applies template defaults');
select tests.as_user(tests.id('manager'));
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"hot drinks"}',
                        'students_only', 'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000001"}')$$, tests.id('biz')),
                 'P0001', 'idempotency_conflict', 'Another user reusing a client_ref gets idempotency_conflict');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', array[%L]::uuid[], '{"client_ref":"qc-ref-000000000005"}')$$,
                        tests.id('biz'), tests.id('branch_b')),
                 'P0001', 'not_allowed', 'A manager cannot target a branch outside their scope');
select tests.as_user(tests.id('owner'));
select throws_ok(format($$update public.offers set client_ref = 'qc-ref-999999999999' where client_ref = %L$$,
                        'qc-ref-000000000004'), '42501', null, 'Clients cannot change client_ref');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null,
                        '{"client_ref":"qc-ref-000000000007","valid_slots":[{"days":["mon","funday"],"from":"09:00","to":"12:00"}]}',
                        false)$$, tests.id('biz')),
                 'P0001', 'validation_failed', 'A valid_slots day outside mon..sun is refused');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null,
                        '{"client_ref":"qc-ref-000000000008","valid_slots":[{"days":["mon"],"from":"29:59","to":"12:00"}]}',
                        false)$$, tests.id('biz')),
                 'P0001', 'validation_failed', 'A valid_slots time that is not a real time is refused');
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null,
                        '{"client_ref":"qc-ref-000000000009","branch_quantities":{"%s":"lots"}}', false)$$,
                        tests.id('biz'), tests.id('branch_a')),
                 'P0001', 'validation_failed', 'A non-numeric branch quantity is validation_failed, not a raw cast error');
select is(public.quick_create_offer(tests.id('biz'), 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
            'https://img.test/q.jpg', null,
            format('{"client_ref":"qc-ref-000000000010","valid_slots":[{"days":["mon","fri"],"from":"09:00","to":"23:59"}],"branch_quantities":{"%s":5}}',
                   tests.id('branch_a'))::jsonb, false) ->> 'status',
          'draft', 'Valid slots and branch quantities are accepted');
select tests.as_owner();
select is((select ob.quantity from public.offer_branches ob join public.offers o on o.id = ob.offer_id
           where o.client_ref = 'qc-ref-000000000010' and ob.branch_id = tests.id('branch_a')), 5,
          'The branch quantity is stored');

-- Authorisation before the replay (security review): a removed member cannot read a draft back.
select tests.as_user(tests.id('manager'));
select is(public.quick_create_offer(tests.id('biz'), 'percent_off', '{"amount":10,"item":"cake"}', 'everyone',
            'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000006"}', false) ->> 'status',
          'draft', 'A manager saves a Quick Create draft');
select tests.as_owner();
update public.team_members set removed_at = now() where user_id = tests.id('manager') and business_id = tests.id('biz');
select tests.as_user(tests.id('manager'));
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":10,"item":"cake"}', 'everyone',
                        'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000006"}', false)$$, tests.id('biz')),
                 'P0001', 'not_allowed', 'A removed member cannot replay a client_ref');
select tests.as_owner();
update public.team_members set removed_at = null where user_id = tests.id('manager') and business_id = tests.id('biz');

-- No JWT (auth.uid() null), a suspended business, and the 30-per-hour limit.
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000015"}', false)$$, tests.id('biz')),
                 'P0001', 'not_allowed', 'Quick Create without a signed-in user is refused');
update public.businesses set status = 'suspended' where id = tests.id('biz2');
select tests.as_user(tests.id('owner2'));
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000016"}', false)$$, tests.id('biz2')),
                 'P0001', 'business_inactive', 'A suspended business cannot Quick Create');
select tests.as_owner();
update public.businesses set status = 'approved' where id = tests.id('biz2');
select public.svc_hit_rate_limit('quick_create:user:' || tests.id('owner2'), 30, 3600) from generate_series(1, 30);
select tests.as_user(tests.id('owner2'));
select throws_ok(format($$select public.quick_create_offer(%L, 'percent_off', '{"amount":20,"item":"tea"}', 'everyone',
                        'https://img.test/q.jpg', null, '{"client_ref":"qc-ref-000000000017"}', false)$$, tests.id('biz2')),
                 'P0001', 'rate_limited', 'The 31st new Quick Create offer in an hour is rate_limited');
select tests.as_owner();

-- ============================================================
-- Business submit and go-live checklist (Business 2)
-- ============================================================
select tests.make_offer('draft2', p_status => 'draft', p_branches => array['branch_other'], p_business => 'biz2');
select tests.make_offer('draft3', p_status => 'draft', p_branches => array['branch_other'], p_business => 'biz2');
update public.offers set image_url = null where id = tests.id('draft3');
select throws_ok(format('select public.svc_business_submit(%L, %L)', tests.id('manager'), tests.id('biz')),
                 'P0001', 'not_allowed', 'Only an owner can submit the business');
select throws_ok(format('select public.svc_business_submit(%L, %L)', tests.id('owner2'), tests.id('biz2')),
                 'P0001', 'validation_failed', 'Missing email confirmation, terms and logo are refused');
update auth.users set email_confirmed_at = now() where id = tests.id('owner2');
insert into public.consent_records (user_id, document, version) values (tests.id('owner2'), 'business_terms', 'v1');
select throws_ok(format('select public.svc_business_submit(%L, %L)', tests.id('owner2'), tests.id('biz2')),
                 'P0001', 'image_required', 'Only the logo missing is image_required');
update public.businesses set logo_url = 'https://img.test/logo.png' where id = tests.id('biz2');
create temp table sub_res (r jsonb) on commit drop;
insert into sub_res select public.svc_business_submit(tests.id('owner2'), tests.id('biz2'));
select is((select (r -> 'offers_submitted')::int from sub_res), 1, 'Submit moves the valid held draft into review');
select is((select r -> 'offers_skipped' from sub_res),
          jsonb_build_array(jsonb_build_object('offer_id', tests.id('draft3'), 'reason', 'image_required')),
          'A draft that fails its checks is skipped and reported, never blocking the business');
select is((select status::text from public.offers where id = tests.id('draft3')), 'draft', 'The skipped draft stays a draft');
select is((select status::text from public.offers where id = tests.id('draft2')), 'pending_review', 'The held draft is pending review');
select is(public.svc_business_submit(tests.id('owner2'), tests.id('biz2')) ->> 'replayed', 'true', 'Submitting twice is idempotent');
-- A business with everything but a branch: 'branch' is the missing item.
create or replace function tests.err_detail(p_sql text) returns text language plpgsql as $f$
declare v_msg text; v_det text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics v_msg = message_text, v_det = pg_exception_detail;
  return v_msg || ' ' || v_det;
end $f$;
select tests.put('owner_nb', tests.new_user('nobranch@example.test'));
update auth.users set email_confirmed_at = now() where id = tests.id('owner_nb');
insert into public.business_users (user_id, full_name, email) values (tests.id('owner_nb'), 'Nia Nobranch', 'nobranch@example.test');
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id, logo_url)
           values ('No Branch', 'no-branch', 'pending', 'free', tests.id('city'), 'https://img.test/nb.png') returning id)
select tests.put('biz_nb', id) from b;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('biz_nb'), tests.id('owner_nb'), 'owner', true, now());
insert into public.consent_records (user_id, document, version) values (tests.id('owner_nb'), 'business_terms', 'v1');
select is(tests.err_detail(format('select public.svc_business_submit(%L, %L)', tests.id('owner_nb'), tests.id('biz_nb'))),
          'validation_failed {"missing": ["branch"]}', 'A business without a branch is refused with missing branch');
update public.businesses set status = 'suspended' where id = tests.id('biz_nb');
select throws_ok(format('select public.svc_business_submit(%L, %L)', tests.id('owner_nb'), tests.id('biz_nb')),
                 'P0001', 'business_inactive', 'A suspended business cannot be submitted');
select tests.as_user(tests.id('owner2'));
select is(public.get_go_live_checklist(tests.id('biz2')) -> 'steps' ->> 'branding', 'true', 'Checklist reads the logo');
select is((public.get_go_live_checklist(tests.id('biz2')) ->> 'percent')::int, 88, 'Checklist percent (7 of 8 tracked steps)');
select throws_ok(format($$update public.businesses set submitted_at = null where id = %L$$, tests.id('biz2')),
                 '42501', null, 'Clients cannot change submitted_at');
select tests.as_user(tests.id('owner'));
select throws_ok(format('select public.get_go_live_checklist(%L)', tests.id('biz2')),
                 'P0001', 'not_allowed', 'Non-members cannot read another business''s checklist');
select tests.as_owner();

-- ============================================================
-- Branch billing (Business 1, FP Year 1)
-- ============================================================
insert into public.subscriptions (business_id, plan, loyalty, extra_locations, status, discount_pct, year1_start_at, year1_end_at)
values (tests.id('biz'), 'founding_partner', true, 0, 'active', 30, now() - interval '182 days', now() + interval '183 days');
-- fn_integ #9: one location per branch, claimed under the branch lock and settled once.
create temp table q (k text primary key, v jsonb) on commit drop;
insert into q values ('b1', public.svc_branch_billing_quote(tests.id('branch_b')));
select ok((select (v ->> 'amount_minor')::int between 2400 and 2500 and v ->> 'action' = 'fp_year1_charge' from q where k = 'b1'),
          'Mid-term extra location in FP Year 1 is charged pro rata (about half of £49)');
select is((select billing_pending from public.branches where id = tests.id('branch_b')), true,
          'A claimed charge flags the branch until billing-sync records it');
select is(public.svc_branch_billing_quote(tests.id('branch_b')) ->> 'reason', 'charge_in_progress',
          'A second quote while the charge is open is not charged again');
select is((public.svc_set_branch_billing(tests.id('branch_b'), true) ->> 'billing_pending')::boolean, true,
          'A Stripe failure flags the branch billing_pending');
-- correctness-1, security-billing-01/02: 'failed' is only ever recorded on purpose.
select is((select settled_at is null from private.branch_billing_charges where branch_id = tests.id('branch_b')), true,
          'A failure with no stated outcome leaves the claim open (it may have been charged)');
select is(public.svc_branch_billing_quote(tests.id('branch_b')) ->> 'reason', 'charge_in_progress',
          'An unclear charge is never quoted again');
select throws_ok(format('select public.svc_set_branch_billing(%L, false, null, %L)', tests.id('branch_b'), 'failed'),
                 'P0001', 'validation_failed', 'A failed charge cannot clear the billing flag');
select throws_ok(format('select public.svc_set_branch_billing(%L, true, 1, %L)', tests.id('branch_b'), 'unknown'),
                 'P0001', 'validation_failed', 'An unclear charge carries no paid count');
select throws_ok(format('select public.svc_set_branch_billing(%L, true, null, %L)', tests.id('branch_b'), 'maybe'),
                 'P0001', 'validation_failed', 'An unknown outcome is refused');
select public.svc_set_branch_billing(tests.id('branch_b'), true, null, 'failed');
select is((select outcome from private.branch_billing_charges where branch_id = tests.id('branch_b')), 'failed',
          'A definite refusal settles the claim as failed');
update public.subscriptions set year1_start_at = now() + interval '10 days', year1_end_at = now() + interval '375 days'
 where business_id = tests.id('biz');
select is((public.svc_branch_billing_quote(tests.id('branch_b')) ->> 'amount_minor')::int, 4900,
          'Before launch the extra location costs the full £49 (a failed charge can be claimed again)');
select public.svc_set_branch_billing(tests.id('branch_b'), true, 1, 'paid');
select is((select outcome || ':' || (select billing_pending::text from public.branches where id = tests.id('branch_b'))
           from private.branch_billing_charges where branch_id = tests.id('branch_b')), 'paid:true',
          'A charge whose first record failed is still settled paid, the branch kept flagged');
select is((select extra_locations::int from public.subscriptions where business_id = tests.id('biz')), 1,
          'Billing success records the extra location');
select public.svc_set_branch_billing(tests.id('branch_b'), false, 1);
select is((select billing_pending from public.branches where id = tests.id('branch_b')), false,
          'Recording the paid branch again clears the flag');
select is((select (x ->> 'action') || ':' || (x ->> 'reason') from (select public.svc_branch_billing_quote(tests.id('branch_b')) x) y),
          'none:already_paid',
          'A paid branch is never charged again');
select public.svc_set_branch_billing(tests.id('branch_b'), false, 1);
select is((select extra_locations::int from public.subscriptions where business_id = tests.id('biz')), 1,
          'Recording the same branch again changes no count');
-- Two branches added at once: each is charged for itself, the covered branches never are, and
-- both records count (each passes the paid count it read).
insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
values (tests.id('biz'), 'Branch C', 'branch-c', '3 Test St', 'Bath', 'BA1 3CC', tests.id('city'),
        'SRID=4326;POINT(-2.3570 51.3820)', 'pending'),
       (tests.id('biz'), 'Branch D', 'branch-d', '4 Test St', 'Bath', 'BA1 4DD', tests.id('city'),
        'SRID=4326;POINT(-2.3560 51.3825)', 'pending');
insert into q values ('c', public.svc_branch_billing_quote((select id from public.branches where slug = 'branch-c' and business_id = tests.id('biz'))));
insert into q values ('d', public.svc_branch_billing_quote((select id from public.branches where slug = 'branch-d' and business_id = tests.id('biz'))));
select is((select string_agg(v ->> 'action' || ':' || (v ->> 'amount_minor'), ',' order by k) from q where k in ('c', 'd')),
          'fp_year1_charge:4900,fp_year1_charge:4900', 'Concurrent new branches are each charged one location');
select is(public.svc_branch_billing_quote(tests.id('branch_a')) ->> 'action', 'none',
          'A branch already covered is not charged while other branches are being charged');
select public.svc_set_branch_billing((select id from public.branches where slug = 'branch-c' and business_id = tests.id('biz')), false, 2);
select public.svc_set_branch_billing((select id from public.branches where slug = 'branch-d' and business_id = tests.id('biz')), false, 2);
select is((select extra_locations::int from public.subscriptions where business_id = tests.id('biz')), 3,
          'Both concurrent charges are counted (no under-count)');
select is(has_table_privilege('authenticated', 'private.branch_billing_charges', 'select'), false,
          'The branch charge ledger is not readable by clients');
-- money-07: a business closed between the quote and the charge settles the claim as cancelled.
insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
values (tests.id('biz'), 'Branch E', 'branch-e', '5 Test St', 'Bath', 'BA1 5EE', tests.id('city'),
        'SRID=4326;POINT(-2.3550 51.3830)', 'pending');
insert into q values ('e', public.svc_branch_billing_quote((select id from public.branches where slug = 'branch-e' and business_id = tests.id('biz'))));
select throws_ok(format('select public.svc_set_branch_billing(%L, true, null, %L)',
                        (select id from public.branches where slug = 'branch-e' and business_id = tests.id('biz')), 'cancelled'),
                 'P0001', 'validation_failed', 'A cancelled charge cannot keep the branch flagged');
select public.svc_set_branch_billing((select id from public.branches where slug = 'branch-e' and business_id = tests.id('biz')),
                                     false, null, 'cancelled');
select is((select c.outcome || ':' || b.billing_pending::text || ':' || (select extra_locations from public.subscriptions where business_id = tests.id('biz'))
           from private.branch_billing_charges c join public.branches b on b.id = c.branch_id where b.slug = 'branch-e' and b.business_id = tests.id('biz')),
          'cancelled:false:3', 'A cancelled claim is settled, unflags the branch and counts no location');
delete from public.branches where business_id = tests.id('biz') and slug in ('branch-c', 'branch-d', 'branch-e');
update public.subscriptions set extra_locations = 1 where business_id = tests.id('biz');
select tests.as_user(tests.id('owner'));
select throws_ok(format($$update public.branches set billing_pending = true where id = %L$$, tests.id('branch_b')),
                 '42501', null, 'Clients cannot change billing_pending');
select tests.as_owner();

-- ============================================================
-- Consent and protected analytics ids
-- ============================================================
select tests.as_user(tests.id('student'));
select is(public.set_marketing_consent(true) ->> 'changed', 'true', 'Marketing consent is granted');
select is(public.set_marketing_consent(true) ->> 'changed', 'false', 'Setting the same state is a no-op');
select throws_ok(format($$update public.profiles set marketing_opt_in_at = now() - interval '1 year' where id = %L$$,
                        tests.id('student')), '42501', null, 'Clients cannot write marketing_opt_in_at');
select throws_ok(format($$update public.profiles set analytics_id = gen_random_uuid() where id = %L$$, tests.id('student')),
                 '42501', null, 'Clients cannot change profiles.analytics_id');
select throws_ok(format($$update public.profiles set marketing_opt_in = false where id = %L$$, tests.id('student')),
                 '42501', null, 'A direct PATCH of marketing_opt_in is refused, so the flag and consent_records never drift (PECR)');
select tests.as_owner();
select is((select count(*)::int || ':' || bool_and(granted)::text from public.consent_records
           where user_id = tests.id('student') and document = 'marketing'), '1:true',
          'Exactly one granted consent record for one change');
select ok((select marketing_opt_in and marketing_opt_in_at between now() - interval '5 seconds' and now() + interval '5 seconds'
           from public.profiles where id = tests.id('student')),
          'Granting consent server-stamps marketing_opt_in_at');
select tests.as_user(tests.id('student'));
select is(public.set_marketing_consent(false) ->> 'changed', 'true', 'Marketing consent is withdrawn');
select tests.as_owner();
select is((select string_agg(granted::text, ',' order by granted) from public.consent_records
           where user_id = tests.id('student') and document = 'marketing'), 'false,true',
          'Withdrawal writes a granted = false consent record');
select is((select marketing_opt_in_at from public.profiles where id = tests.id('student')), null,
          'Withdrawal clears the server-stamped timestamp');
select tests.as_user(tests.id('owner'));
select ok((public.set_business_marketing_opt_out(tests.id('biz'), true) ->> 'marketing_opt_out_at') is not null,
          'Business opt-out is server-stamped');
select throws_ok(format($$update public.business_users set analytics_id = gen_random_uuid() where user_id = %L$$, tests.id('owner')),
                 '42501', null, 'Clients cannot change business_users.analytics_id');
select tests.as_user(tests.id('manager'));
select throws_ok(format('select public.set_business_marketing_opt_out(%L, false)', tests.id('biz')),
                 'P0001', 'not_allowed', 'Only the owner can change the business opt-out');
select tests.as_owner();
select tests.put('bu_new', tests.new_user('newbiz@example.test'));
select tests.as_user(tests.id('bu_new'));
insert into public.business_users (user_id, full_name, email, analytics_id)
values (tests.id('bu_new'), 'New Person', 'newbiz@example.test', '00000000-0000-0000-0000-00000000abcd');
select tests.as_owner();
select isnt((select analytics_id from public.business_users where user_id = tests.id('bu_new')),
            '00000000-0000-0000-0000-00000000abcd'::uuid, 'A client cannot choose its analytics_id on insert');

-- ============================================================
-- Loyalty wrapper (D31, BA-13)
-- ============================================================
with c as (insert into public.punch_cards (template_id, business_id, user_id, stamps_count, status, reward_ready_at)
           values (tests.id('card_tpl'), tests.id('biz'), tests.id('member'), 5, 'reward_ready', now()) returning id)
select tests.put('rr_card', id) from c;
select throws_ok(format('select public.svc_set_loyalty_state(%L, false, %L)', tests.id('biz'), tests.id('manager')),
                 'P0001', 'not_allowed', 'The toggle path needs the owner');
select is(public.svc_set_loyalty_state(tests.id('biz'), false, tests.id('owner')) ->> 'changed', 'true', 'Loyalty switched off');
select is((select actor_type || ':' || actor_id::text from public.audit_log
           where action = 'billing.loyalty_toggled' and entity_id = tests.id('biz')::text order by at desc, id desc limit 1),
          'business_user:' || tests.id('owner')::text, 'The owner''s toggle is audited with the owner as actor');
select ok((select status = 'frozen' and reward_grace_until between now() + interval '29 days' and now() + interval '31 days'
           from public.punch_cards where id = tests.id('rr_card')),
          'Reward-ready cards freeze with a 30-day honour window');
select throws_ok(format('select public.svc_set_loyalty_state(%L, true)', tests.id('biz2')),
                 'P0001', 'plan_required', 'Free businesses cannot switch Loyalty on');
select public.svc_set_loyalty_state(tests.id('biz'), true);
select is((select status::text from public.punch_cards where id = tests.id('rr_card')), 'reward_ready', 'Switching on restores cards');
select is((select actor_type || ':' || coalesce(actor_id::text, 'none') from public.audit_log
           where action = 'billing.loyalty_toggled' and entity_id = tests.id('biz')::text and (after ->> 'enabled')::boolean
           order by at desc, id desc limit 1),
          'system:none', 'A webhook call (no actor) is audited as system');

-- ============================================================
-- Appeals (Appendix A §A9)
-- ============================================================
with s as (insert into public.strikes (business_id, reason, issued_by) values (tests.id('biz'), 'Test', tests.id('admin')) returning id)
select tests.put('strike1', id) from s;
with s as (insert into public.strikes (business_id, reason, issued_at) values (tests.id('biz'), 'Old', now() - interval '15 days') returning id)
select tests.put('strike_old', id) from s;
select is((public.svc_submit_appeal(tests.id('owner'), 'business', tests.id('biz'), 'strike', tests.id('strike1'),
             'Please reconsider this strike.') ->> 'reply_due_at')::timestamptz,
          private.add_working_days(now(), 10), 'Appeal reply is due in 10 working days');
select throws_ok(format('select public.svc_submit_appeal(%L, %L, %L, %L, %L, %L)', tests.id('owner'), 'business', tests.id('biz'),
                        'strike', tests.id('strike1'), 'Again'), 'P0001', 'appeal_exists', 'One appeal per subject');
select throws_ok(format($$insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id, decision_at, body)
                          values ('business', %L, 'strike', %L, now(), 'Direct')$$, tests.id('biz'), tests.id('strike1')),
                 '23505', null, 'The unique index itself refuses a second open appeal for the subject');
select throws_ok(format('select public.svc_submit_appeal(%L, %L, %L, %L, %L, %L)', tests.id('owner'), 'business', tests.id('biz'),
                        'strike', tests.id('strike_old'), 'Late'), 'P0001', 'appeal_window_closed', 'Appeals close after 14 days');
select throws_ok(format('select public.svc_submit_appeal(%L, %L, %L, %L, %L, %L)', tests.id('student'), 'business', tests.id('biz'),
                        'strike', tests.id('strike_old'), 'x'), 'P0001', 'not_allowed', 'Only the business may appeal');
select throws_ok(format('select public.svc_submit_appeal(%L, %L, %L, %L, %L, %L)', tests.id('owner'), 'business', tests.id('biz'),
                        'earning', tests.id('strike1'), 'x'), 'P0001', 'validation_failed', 'Business appellants cannot appeal partner subjects');
select throws_ok(format('select public.svc_submit_appeal(%L, %L, %L, %L, %L, %L)', tests.id('owner'), 'business', tests.id('biz'),
                        'strike', gen_random_uuid(), 'x'), 'P0001', 'not_found', 'Unknown subjects are not found');
select throws_ok(format('select public.svc_decide_appeal(%L, %L, %L, %L)', tests.id('owner'),
                        (select id from public.appeals where subject_id = tests.id('strike1')), 'overturned', repeat('r', 30)),
                 'P0001', 'not_allowed', 'Only admins decide appeals');
select throws_ok(format('select public.svc_decide_appeal(%L, %L, %L, %L)', tests.id('admin'),
                        (select id from public.appeals where subject_id = tests.id('strike1')), 'overturned', 'Too short'),
                 'P0001', 'validation_failed', 'The written reply needs at least 20 characters');
select is(public.svc_decide_appeal(tests.id('admin'), (select id from public.appeals where subject_id = tests.id('strike1')),
            'overturned', 'Strike issued in error; revoked after review.') -> 'reversed', '["strike"]'::jsonb,
          'Overturning a strike appeal revokes the strike');
select isnt((select revoked_at from public.strikes where id = tests.id('strike1')), null, 'The strike is revoked');
select lives_ok(format($$insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id, decision_at, body, status)
                         values ('business', %L, 'strike', %L, now(), 'Closed copy', 'withdrawn')$$, tests.id('biz'), tests.id('strike1')),
                'The index covers only open appeals (a decided subject accepts another closed row)');
select lives_ok(format($$insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id, decision_at, body)
                         values ('business', %L, 'strike', %L, now(), 'Reopened')$$, tests.id('biz'), tests.id('strike1')),
                'Once decided, a new open appeal row for the subject is allowed at index level');
delete from public.appeals where subject_id = tests.id('strike1') and body in ('Closed copy', 'Reopened');
select throws_ok(format('select public.svc_decide_appeal(%L, %L, %L, %L)', tests.id('admin'),
                        (select id from public.appeals where subject_id = tests.id('strike1')), 'upheld', repeat('r', 30)),
                 'P0001', 'not_allowed', 'A decided appeal cannot be decided again');
update public.partner_users set role = 'lead' where user_id = tests.id('partner_user');
with e as (insert into public.partner_earnings (partner_id, kind, amount_minor, status, held_reason)
           values (tests.id('partner'), 'adjustment', 5, 'held', 'manual') returning id)
select tests.put('earning1', id) from e;
select isnt((select decided_at from public.partner_earnings where id = tests.id('earning1')), null,
            'A held earning gets a server-stamped decision time');
select public.svc_submit_appeal(tests.id('partner_user'), 'partner', tests.id('partner'), 'earning', tests.id('earning1'), 'Not fraud.');
select public.svc_decide_appeal(tests.id('admin'), (select id from public.appeals where subject_id = tests.id('earning1')),
         'overturned', 'Hold lifted after checking the referrals.');
select is((select status::text from public.partner_earnings where id = tests.id('earning1')), 'pending',
          'An overturned earning hold is re-evaluated');
update public.partners set status = 'suspended' where id = tests.id('partner2');
select isnt((select suspended_at from public.partners where id = tests.id('partner2')), null, 'Suspension time is stamped');
select tests.as_user(tests.id('admin'), 'aal1');
select throws_ok(format('select public.admin_revoke_strike(%L, %L)', tests.id('strike_old'), 'Old strike'),
                 'P0001', 'not_allowed', 'admin_revoke_strike needs aal2');
select tests.as_user(tests.id('admin'), 'aal2');
select is(public.admin_revoke_strike(tests.id('strike_old'), 'Old strike') ->> 'replayed', 'false', 'Admin revokes a strike');
select tests.as_owner();

-- Standing recompute (Part 3 §11.3) and the auto_pause subject.
select tests.make_offer('offer_strike');
insert into public.strikes (business_id, offer_id, reason, issued_by)
select tests.id('biz'), tests.id('offer_strike'), 'Refused ' || g, tests.id('moderator') from generate_series(1, 3) g;
select private.apply_strike_rules(tests.id('biz'), tests.id('offer_strike'));
select is((select b.quality_standing::text || ':' || o.status::text || ':' || o.paused_by::text
           from public.businesses b, public.offers o where b.id = tests.id('biz') and o.id = tests.id('offer_strike')),
          'at_risk:paused:system', 'Three strikes on an offer auto-pause it and put the business at risk');
select is(public.svc_submit_appeal(tests.id('owner'), 'business', tests.id('biz'), 'auto_pause', tests.id('offer_strike'),
            'The pause came from mistaken reports.') ->> 'status', 'submitted', 'An automatic pause can be appealed');
select tests.as_user(tests.id('admin'), 'aal2');
select public.admin_revoke_strike((select id from public.strikes where offer_id = tests.id('offer_strike') order by reason limit 1),
                                  'Issued in error');
select tests.as_owner();
select is((select quality_standing::text from public.businesses where id = tests.id('biz')), 'good',
          'Revoking the strike that caused at_risk restores good standing');
select is(public.svc_decide_appeal(tests.id('admin'), (select id from public.appeals where subject_id = tests.id('offer_strike')),
            'overturned', 'The pause is lifted after reviewing the reports.') -> 'reversed', '["auto_pause"]'::jsonb,
          'Overturning an automatic pause reverses it');
select is((select status::text || ':' || coalesce(paused_by::text, 'none') from public.offers where id = tests.id('offer_strike')),
          'live:none', 'The offer is live again');

-- 'restricted': two automatic pauses inside strikes.review_window_days, until one is overturned.
select tests.make_offer('pause_a'); select tests.make_offer('pause_b');
insert into public.audit_log (actor_type, action, entity, entity_id, after)
values ('system', 'offer.auto_paused', 'public.offers', tests.id('pause_a')::text, jsonb_build_object('business_id', tests.id('biz'))),
       ('system', 'offer.auto_paused', 'public.offers', tests.id('pause_b')::text, jsonb_build_object('business_id', tests.id('biz')));
update public.businesses set quality_standing = 'restricted' where id = tests.id('biz');
select is(private.recompute_quality_standing(tests.id('biz'))::text, 'restricted',
          'Two standing automatic pauses keep the business restricted');
insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id, decision_at, body, status, decided_at)
values ('business', tests.id('biz'), 'auto_pause', tests.id('pause_a'), now(), 'Overturned pause', 'overturned', now());
select is(private.recompute_quality_standing(tests.id('biz'))::text, 'good',
          'An overturned automatic pause no longer counts, so the standing drops');

-- Case subject: overturned (case and its strike reversed) and upheld (nothing changes).
with c as (insert into public.cases (business_id, reason, status, outcome, upheld, resolved_at, resolved_by)
           values (tests.id('biz'), 'store_refused', 'resolved', 'business_fixed', true, now() - interval '1 day',
                   tests.id('moderator')) returning id)
select tests.put('case1', id) from c;
with c as (insert into public.cases (business_id, reason, status, outcome, upheld, resolved_at, resolved_by)
           values (tests.id('biz'), 'store_refused', 'resolved', 'business_fixed', true, now() - interval '1 day',
                   tests.id('moderator')) returning id)
select tests.put('case2', id) from c;
insert into public.strikes (business_id, case_id, reason, issued_by)
values (tests.id('biz'), tests.id('case1'), 'Case one', tests.id('moderator')),
       (tests.id('biz'), tests.id('case2'), 'Case two', tests.id('moderator'));
select is((public.svc_submit_appeal(tests.id('owner'), 'business', tests.id('biz'), 'case', tests.id('case1'),
             'We honoured the offer.') ->> 'decision_at')::timestamptz,
          (select resolved_at from public.cases where id = tests.id('case1')), 'A case appeal reads decision_at from resolved_at');
select public.svc_submit_appeal(tests.id('owner'), 'business', tests.id('biz'), 'case', tests.id('case2'), 'Please look again.');
select is(public.svc_decide_appeal(tests.id('admin'), (select id from public.appeals where subject_id = tests.id('case1')),
            'overturned', 'Report not upheld after checking the evidence.') -> 'reversed', '["case", "strike"]'::jsonb,
          'Overturning a case reverses it and revokes its strike');
select is((select upheld::text || ':' || outcome::text from public.cases where id = tests.id('case1')), 'false:not_upheld',
          'The overturned case is no longer upheld');
select isnt((select revoked_at from public.strikes where case_id = tests.id('case1')), null, 'The case strike is revoked');
select is(public.svc_decide_appeal(tests.id('admin'), (select id from public.appeals where subject_id = tests.id('case2')),
            'upheld', 'The original decision stands after review.') -> 'reversed', '[]'::jsonb,
          'An upheld appeal reverses nothing');
select is((select c.upheld::text || ':' || (s.revoked_at is null)::text
           from public.cases c join public.strikes s on s.case_id = c.id where c.id = tests.id('case2')), 'true:true',
          'An upheld appeal leaves the case and its strike unchanged');

-- Partner suspension subject.
select tests.put('p2lead', tests.new_user('p2lead@example.test'));
insert into public.partner_users (partner_id, user_id, role) values (tests.id('partner2'), tests.id('p2lead'), 'lead');
select public.svc_submit_appeal(tests.id('p2lead'), 'partner', tests.id('partner2'), 'partner_suspension', tests.id('partner2'),
         'We did not break the rules.');
select is(public.svc_decide_appeal(tests.id('admin'), (select id from public.appeals where subject_id = tests.id('partner2')),
            'overturned', 'Suspension lifted after reviewing the evidence.') -> 'reversed', '["partner_suspension"]'::jsonb,
          'Overturning a partner suspension reverses it');
select is((select status::text || ':' || (suspended_at is null)::text from public.partners where id = tests.id('partner2')),
          'active:true', 'The partner is active again and the suspension time is cleared');

-- ============================================================
-- Privacy complaints (Appendix A §A10)
-- ============================================================
select throws_ok($$select public.svc_submit_privacy_complaint(null, 'My data', 'Body text', null)$$,
                 'P0001', 'validation_failed', 'Signed out without an email is refused');
select throws_ok($$select public.svc_submit_privacy_complaint(null, 'Hi', 'Body text', 'a@example.test')$$,
                 'P0001', 'validation_failed', 'A subject under 3 characters is refused');
select is((public.svc_submit_privacy_complaint(null, 'My data', 'Body text', 'a@example.test') ->> 'ack_due_at')::timestamptz,
          private.add_local_days(now(), 30), 'ack_due_at is 30 local days from privacy_complaints.ack_days');
select tests.put('pc1', (public.svc_submit_privacy_complaint(tests.id('student'), 'Marketing', 'Body', null) ->> 'complaint_id')::uuid);
select is((select email::text from public.privacy_complaints where id = tests.id('pc1')), 'student@example.test',
          'A signed-in complaint defaults to the account email');
select throws_ok($$insert into public.privacy_complaints (email, subject, body) values ('b@example.test', 'ab', 'x')$$,
                 '23514', null, 'The subject CHECK holds 3–200 characters (OQ-GAP-46)');
update public.privacy_complaints set submitted_at = now() - interval '22 days' where id = tests.id('pc1');
select private.job_privacy_complaint_alerts();
select is((select count(*)::int from private.message_queue
           where type_key = 'admin.privacy_complaint_ack_due' and dedupe_key like 'pc_ack21:' || tests.id('pc1') || ':%'), 1,
          'The day-21 alert is queued for the super admin');

-- ============================================================
-- Stripe: event claim, Founding Partner Year 1, subscription sync, refunds, guarantee, closure
-- ============================================================
select is(public.svc_claim_stripe_event('evt_test_1', 'invoice.paid'), 'claimed', 'A new event is claimed');
select is(public.svc_claim_stripe_event('evt_test_1', 'invoice.paid'), 'busy',
          'An event being processed is busy (stripe-webhook answers 409 so Stripe retries)');
select public.svc_finish_stripe_event('evt_test_1', 'Card for someone@example.test declined');
select is((select error from private.stripe_events where id = 'evt_test_1'), 'provider_error', 'Event errors are scrubbed');
select is(public.svc_claim_stripe_event('evt_test_1', 'invoice.paid'), 'claimed', 'A failed event is claimed again on retry');
select public.svc_finish_stripe_event('evt_test_1');
select is(public.svc_claim_stripe_event('evt_test_1', 'invoice.paid'), 'done', 'A processed event is done, never claimed again');
select public.svc_claim_stripe_event('evt_test_2', 'checkout.session.completed');
update private.stripe_events set claimed_at = now() - interval '6 minutes' where id = 'evt_test_2';
select is(public.svc_claim_stripe_event('evt_test_2', 'checkout.session.completed'), 'claimed',
          'A claim that never finished within 5 minutes is claimed again (crash recovery)');
select is((select attempts::int from private.stripe_events where id = 'evt_test_2'), 2, 'Each claim counts an attempt');
select throws_ok($$select public.svc_claim_stripe_event('not_an_event', 'x')$$, 'P0001', 'validation_failed',
                 'A malformed event id is refused');

-- svc_reserve_fp_place (Part 3 §10.1 steps 1 and 3).
select throws_ok(format('select public.svc_reserve_fp_place(%L, %L)', tests.id('owner2'), gen_random_uuid()),
                 'P0001', 'not_found', 'Reserving for a missing business is not_found');
update public.businesses set status = 'suspended' where id = tests.id('biz2');
select throws_ok(format('select public.svc_reserve_fp_place(%L, %L)', tests.id('owner2'), tests.id('biz2')),
                 'P0001', 'business_inactive', 'A suspended business cannot reserve a Founding Partner place');
update public.businesses set status = 'approved' where id = tests.id('biz2');
select throws_ok(format('select public.svc_reserve_fp_place(%L, %L)', tests.id('owner'), tests.id('biz2')),
                 'P0001', 'not_allowed', 'Only the business owner can reserve');
select throws_ok(format('select public.svc_reserve_fp_place(%L, %L)', tests.id('owner2'), tests.id('biz2')),
                 'P0001', 'city_not_open', 'Places are not on sale until the HESA population is locked (D29)');

with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz2'), tests.id('city'), 1, 'cs_test_1', now() + interval '30 minutes') returning id)
select tests.put('res1', id) from r;
select throws_ok(format('select public.svc_apply_founding_partner(%L, %L, 9900)', tests.id('res1'), 'cs_wrong'),
                 'P0001', 'checkout_session_mismatch', 'A session that is not the reservation''s is refused');
select throws_ok(format('select public.svc_apply_founding_partner(%L, %L, 100)', tests.id('res1'), 'cs_test_1'),
                 'P0001', 'checkout_amount_mismatch', 'An amount that is not the server price is refused');
select is((public.svc_apply_founding_partner(tests.id('res1'), 'cs_test_1', 9900) ->> 'year1_end_at')::timestamptz,
          (select launch_at + interval '12 months' from public.cities where id = tests.id('city')),
          'Year 1 ends 12 months after the city launch');
select is((select discount_pct::text from public.subscriptions
           where business_id = tests.id('biz2') and plan = 'founding_partner'), '30', 'The FP row carries the 30% discount');
select is((select (s.year1_start_at = c.launch_at and s.published_launch_at_purchase = c.launch_at
                   and s.current_period_start = c.launch_at and s.current_period_end = c.launch_at + interval '12 months')::text
           from public.subscriptions s, public.cities c
           where s.business_id = tests.id('biz2') and s.plan = 'founding_partner' and c.id = tests.id('city')), 'true',
          'Year 1 starts at launch_at, the purchase snapshot is launch_at and the period matches Year 1');
select is(public.svc_apply_founding_partner(tests.id('res1'), 'cs_test_1', 9900) ->> 'replayed', 'true', 'Applying twice replays');

-- A paid session that can no longer be honoured is refunded, never applied twice.
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz'), tests.id('city'), 1, 'cs_test_2', now() + interval '30 minutes') returning id)
select tests.put('res2', id) from r;
select is(public.svc_apply_founding_partner(tests.id('res2'), 'cs_test_2', 9900) ->> 'reason', 'already_founding_partner',
          'A second paid session for a Founding Partner returns refund_required, not a second plan');
select is((select count(*)::int from public.subscriptions where business_id = tests.id('biz')), 1,
          'No second subscription row is created');
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('Third Shop', 'third-shop', 'approved', 'free', tests.id('city')) returning id)
select tests.put('biz3', id) from b;
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz3'), tests.id('city'), 1, 'cs_test_3', now() - interval '1 hour') returning id)
select tests.put('res3', id) from r;
update public.cities
   set founding_partner_places =
         (select count(*) from public.businesses where home_city_id = tests.id('city') and founding_partner and deleted_at is null)
       + (select count(*) from private.fp_reservations
          where city_id = tests.id('city') and consumed_at is null and expires_at > now())
 where id = tests.id('city');
select is(public.svc_apply_founding_partner(tests.id('res3'), 'cs_test_3', 9900) ->> 'reason', 'fp_sold_out',
          'A reservation that expired before payment never exceeds First-N');
-- money-04: the refund decision is stored, so a redelivery after a place was freed still refunds.
update public.cities set founding_partner_places = founding_partner_places + 1 where id = tests.id('city');
select is((select (x ->> 'refund_required') || ':' || (x ->> 'replayed') || ':' || (x ->> 'reason')
           from public.svc_apply_founding_partner(tests.id('res3'), 'cs_test_3', 9900) x), 'true:true:fp_sold_out',
          'A redelivered refunded session is refunded again, never applied after a place was freed');
select is((select refund_reason || ':' || (expires_at <= now())::text || ':' || (consumed_at is null)::text
           from private.fp_reservations where id = tests.id('res3')), 'fp_sold_out:true:true',
          'The refund decision is stored and the refunded reservation holds no place');
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz3'), tests.id('city'), 1, 'cs_test_3b', now() - interval '1 hour') returning id)
select tests.put('res3b', id) from r;
select is(public.svc_apply_founding_partner(tests.id('res3b'), 'cs_test_3b', 9900) ->> 'applied', 'true',
          'An expired reservation is honoured while a place is still free');
-- money-05: the business's own newer reservation never counts against its older paid one, and
-- applying ends it.
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('Retry Shop', 'retry-shop', 'approved', 'free', tests.id('city')) returning id)
select tests.put('biz6', id) from b;
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz6'), tests.id('city'), 1, 'cs_test_6a', now() - interval '1 hour') returning id)
select tests.put('res6a', id) from r;
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz6'), tests.id('city'), 1, 'cs_test_6b', now() + interval '20 minutes') returning id)
select tests.put('res6b', id) from r;
update public.cities
   set founding_partner_places =
         (select count(*) from public.businesses where home_city_id = tests.id('city') and founding_partner and deleted_at is null)
       + (select count(*) from private.fp_reservations
          where city_id = tests.id('city') and consumed_at is null and expires_at > now())
 where id = tests.id('city');
select is(public.svc_apply_founding_partner(tests.id('res6a'), 'cs_test_6a', 9900) ->> 'applied', 'true',
          'A paid expired reservation is not refused because of the same business''s newer reservation');
select is((select (expires_at <= now())::text from private.fp_reservations where id = tests.id('res6b')), 'true',
          'Applying ends the business''s other open reservation, so it blocks no place');
select public.svc_set_fp_schedule(tests.id('biz3'), 'sub_sched_test3');

-- Closed, or city launch date withdrawn, while the reservation was open: refunded, never applied.
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('Closing Shop', 'closing-shop', 'approved', 'free', tests.id('city')) returning id)
select tests.put('biz4', id) from b;
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz4'), tests.id('city'), 1, 'cs_test_4', now() + interval '30 minutes') returning id)
select tests.put('res4', id) from r;
update public.businesses set deleted_at = now() where id = tests.id('biz4');
select is((select (x ->> 'applied') || ':' || (x ->> 'refund_required') || ':' || (x ->> 'reason')
           from public.svc_apply_founding_partner(tests.id('res4'), 'cs_test_4', 9900) x),
          'false:true:business_inactive', 'A business closed during the reservation is refunded, not made Founding Partner');
select is((select (r.consumed_at is null)::text || ':' || (select count(*) from public.subscriptions s where s.business_id = r.business_id)::text
                  || ':' || (select founding_partner::text from public.businesses where id = r.business_id)
           from private.fp_reservations r where r.id = tests.id('res4')), 'true:0:false',
          'The reservation is not consumed and no subscription is created');
select is((select refund_reason from private.fp_reservations where id = tests.id('res4')), 'business_inactive',
          'The refund decision is stored on the reservation');
with c as (insert into public.cities (slug, name, status) values ('nolaunch', 'No Launch', 'pre_launch') returning id)
select tests.put('city_nl', id) from c;
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('Early Shop', 'early-shop', 'approved', 'free', tests.id('city_nl')) returning id)
select tests.put('biz5', id) from b;
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz5'), tests.id('city_nl'), 1, 'cs_test_5', now() + interval '30 minutes') returning id)
select tests.put('res5', id) from r;
select is(public.svc_apply_founding_partner(tests.id('res5'), 'cs_test_5', 9900) ->> 'reason', 'city_not_open',
          'A city without a published launch date returns refund_required, never a retrying error');

select is(public.svc_set_fp_schedule(tests.id('biz2'), 'sub_sched_test1') ->> 'stripe_schedule_id', 'sub_sched_test1',
          'The renewal schedule id is recorded');
select is(public.svc_set_fp_schedule(tests.id('biz2'), 'sub_sched_test1') ->> 'replayed', 'true',
          'Recording the same schedule id again replays');
select throws_ok(format('select public.svc_set_fp_schedule(%L, %L)', tests.id('biz2'), 'sub_sched_other'),
                 'P0001', 'conflict', 'A different schedule id is a conflict (a retry never records a second schedule)');
select throws_ok(format('select public.svc_set_fp_schedule(%L, %L)', tests.id('biz2'), 'bad'),
                 'P0001', 'validation_failed', 'A malformed schedule id is refused');
select throws_ok(format('select public.svc_set_fp_schedule(%L, %L)', tests.id('biz4'), 'sub_sched_test4'),
                 'P0001', 'not_found', 'No live Founding Partner row is not_found');
-- A stale subscription id on the FP row: neither the id lookup nor the null-id fallback can match,
-- so only the stripe_schedule_id lookup finds it.
update public.subscriptions set stripe_subscription_id = 'sub_stale_1'
 where business_id = tests.id('biz2') and plan = 'founding_partner';
select public.svc_sync_subscription(tests.id('biz2'), 'sub_pro_1', 'pro', 'active', true, 0, 30, now(), now() + interval '1 year',
                                    false, 'sub_sched_test1');
select is((select count(*)::int || ':' || max(stripe_subscription_id) from public.subscriptions
           where business_id = tests.id('biz2') and status in ('active', 'past_due')), '1:sub_pro_1',
          'The Pro subscription created by the schedule is matched on stripe_schedule_id and updates the FP row');
select public.svc_sync_subscription(tests.id('biz2'), 'sub_pro_1', 'pro', 'cancelled', false, 0, 30, now(), now(), false);
select is((select founding_partner_discount_pct::int from public.businesses where id = tests.id('biz2'))
          + (select max(discount_pct)::int from public.subscriptions where business_id = tests.id('biz2')), 0,
          'A downgrade ends the lifetime discount permanently (D30)');

insert into public.invoices (business_id, stripe_invoice_id, kind, status, amount_paid_minor, city_id, paid_at)
values (tests.id('biz2'), 'in_test_1', 'subscription', 'paid', 9900, tests.id('city'), now());
create temp table budget (v int) on commit drop;
insert into budget select private.city_partner_budget_left(tests.id('city'));
select is(public.svc_record_refund('in_test_1', 9900) ->> 'fully_refunded', 'true', 'A full refund is recorded');
select is((select v from budget) - private.city_partner_budget_left(tests.id('city')), 2970,
          'Refunded money no longer counts towards the partner budget');
select is(public.svc_record_refund('in_test_1', 9900) ->> 'replayed', 'true', 'Recording the same refund again changes nothing');
select throws_ok($$select public.svc_record_refund('in_test_1', 10000)$$, 'P0001', 'validation_failed',
                 'A refund above the amount paid is refused');
select is(public.svc_record_refund(null, 9900) ->> 'reason', 'no_invoice',
          'A refund of a payment with no invoice (refund_required paths) is a no-op, never a retrying error');
select is(public.svc_record_refund('in_unknown_1', 9900) ->> 'recorded', 'false', 'An unknown invoice records nothing');

-- fn_integ #21: the Guarantee Date check is in SQL. Nothing before the date, or before it is checked.
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city'))), 0,
          'No guarantee targets before the Guarantee Date has been checked');
update public.cities set guarantee_deadline = now(), guarantee_applied_at = now() where id = tests.id('city');
insert into public.audit_log (actor_type, action, entity, entity_id, after)
values ('system', 'guarantee.checked', 'public.cities', tests.id('city')::text, '{"target":10,"verified":20,"met":true}');
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city'))), 0,
          'No guarantee targets when the target was met');
insert into public.audit_log (actor_type, action, entity, entity_id, after)
values ('system', 'guarantee.checked', 'public.cities', tests.id('city')::text, '{"target":10,"verified":5,"met":false}');
update public.cities set guarantee_deadline = now() - interval '1 day' where id = tests.id('city');
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city'))), 0,
          'A Founding Partner who paid after the Guarantee Date is not a target');
update public.cities set guarantee_deadline = now() where id = tests.id('city');
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city')) t where t.business_id = tests.id('biz')), 1,
          'An active FP in Good Standing is a guarantee target');
select is((select t.stripe_schedule_id || ':' || (t.year1_end_at = c.launch_at + interval '12 months')::text
           from public.svc_guarantee_targets(tests.id('city')) t, public.cities c
           where t.business_id = tests.id('biz3') and c.id = tests.id('city')), 'sub_sched_test3:true',
          'Guarantee targets return the renewal schedule id and year1_end_at');
update public.businesses set plan = 'free' where id = tests.id('biz3');
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city')) t where t.business_id = tests.id('biz3')), 0,
          'A Founding Partner now on Free is not a guarantee target');
update public.businesses set plan = 'founding_partner' where id = tests.id('biz3');
update public.subscriptions set status = 'past_due' where business_id = tests.id('biz');
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city')) t where t.business_id = tests.id('biz')), 0,
          'A past_due FP is not a guarantee target');
update public.subscriptions set status = 'active' where business_id = tests.id('biz');
update public.businesses set status = 'suspended' where id = tests.id('biz');
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city')) t where t.business_id = tests.id('biz')), 0,
          'A suspended FP is not a guarantee target');
update public.businesses set status = 'approved' where id = tests.id('biz');
select public.svc_mark_guarantee_extended(tests.id('biz'), '2029-03-20 00:00+00');
select is((select count(*)::int from public.svc_guarantee_targets(tests.id('city')) t where t.business_id = tests.id('biz')), 0,
          'An already extended subscription is no longer a guarantee target');
select is((select year1_end_at from public.subscriptions where business_id = tests.id('biz')), '2029-03-20 00:00+00'::timestamptz,
          'In FP Year 1 the guarantee moves year1_end_at with the schedule');
select public.svc_mark_guarantee_extended(tests.id('biz'), '2030-01-01 00:00+00');
select is((select year1_end_at::text || '|' || current_period_end::text from public.subscriptions where business_id = tests.id('biz')),
          '2029-03-20 00:00:00+00|2029-03-20 00:00:00+00', 'The guarantee extends a subscription only once');
select is((select count(*)::int from private.message_queue where type_key = 'billing.guarantee_extended'), 1,
          'Only one guarantee email is queued');
select is(public.svc_close_business(tests.id('admin'), tests.id('biz3')) -> 'stripe_schedule_ids', '["sub_sched_test3"]'::jsonb,
          'business-close returns the FP Year 1 renewal schedule to cancel');

-- subscription_schedule.* (Part 3 §10.2): keep stripe_schedule_id in step with Stripe.
select is(public.svc_sync_fp_schedule(tests.id('biz'), 'sub_sched_biz1', 'not_started') ->> 'changed', 'true',
          'A new schedule is recorded on the live FP row that has none');
select is(public.svc_sync_fp_schedule(tests.id('biz'), 'sub_sched_biz1', 'active') ->> 'changed', 'false',
          'An updated schedule that is already recorded changes nothing');
select is(public.svc_sync_fp_schedule(tests.id('biz'), 'sub_sched_other', 'active') ->> 'matched', 'false',
          'A different schedule never replaces the recorded one');
select is(public.svc_sync_fp_schedule(tests.id('biz'), 'sub_sched_biz1', 'canceled') ->> 'changed', 'true',
          'A cancelled schedule is cleared');
select is((select stripe_schedule_id from public.subscriptions where business_id = tests.id('biz')), null,
          'The dead schedule id is gone, so guarantee and close never act on it');
select is(public.svc_sync_fp_schedule(tests.id('biz'), 'sub_sched_biz1', 'canceled') ->> 'matched', 'false',
          'A repeated cancellation is a no-op');
select throws_ok(format('select public.svc_sync_fp_schedule(%L, %L, %L)', tests.id('biz'), 'sub_sched_biz1', 'bogus'),
                 'P0001', 'validation_failed', 'An unknown schedule status is refused');

-- ============================================================
-- Account deletion (D05, decision E)
-- ============================================================
select throws_ok(format('select public.svc_prepare_account_deletion(%L)', tests.id('member')),
                 'P0001', 'deletion_not_due', 'An active account is never prepared for deletion');
select throws_ok(format('select public.svc_prepare_account_deletion(%L)', tests.id('manager')),
                 'P0001', 'deletion_not_due', 'A business user with an active membership is not deletable');
select throws_ok(format('select public.svc_prepare_account_deletion(%L)', tests.new_user('nobody@example.test')),
                 'P0001', 'not_found', 'A user with no account rows is not found');
-- C20b: a business user removed more than 30 days ago, with no other role, is deletable.
select tests.put('bu_del', tests.new_user('former@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('bu_del'), 'Fern Former', 'former@example.test');
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at, removed_at)
values (tests.id('biz'), tests.id('bu_del'), 'manager', true, now() - interval '60 days', now() - interval '31 days');
create temp table bu_prep (r jsonb) on commit drop;
insert into bu_prep select public.svc_prepare_account_deletion(tests.id('bu_del'));
select is((select (r ->> 'kind') || ':' || (r -> 'analytics_ids' ? (select analytics_id::text from public.business_users
                                                                      where user_id = tests.id('bu_del')))::text from bu_prep),
          'business_user:true', 'An eligible business user is prepared with their analytics_id');
select ok(exists (select 1 from private.analytics_deletions d join public.business_users bu on bu.analytics_id = d.analytics_id
                  where bu.user_id = tests.id('bu_del') and d.subject_kind = 'business_user'),
          'The business user''s analytics_id is kept in the PostHog deletion ledger');
select tests.make_student('s3');
update public.profiles set status = 'suspended' where id = tests.id('s3');
select public.svc_request_account_deletion(tests.id('s3'));
select is((select status_before_deletion::text from public.profiles where id = tests.id('s3')), 'suspended',
          'The status before deletion is kept');
select is(public.svc_cancel_account_deletion(tests.id('s3')) ->> 'status', 'suspended',
          'Cancelling restores a suspension instead of lifting it');
select throws_ok(format('select public.svc_cancel_account_deletion(%L)', tests.id('s3')),
                 'P0001', 'not_found', 'Cancelling with nothing pending is not_found');
select public.svc_request_account_deletion(tests.id('s3'));
select throws_ok(format('select public.svc_prepare_account_deletion(%L)', tests.id('s3')),
                 'P0001', 'deletion_not_due', 'Preparation inside the 7-day cancel window is deletion_not_due');
update public.profiles set deletion_requested_at = now() - interval '8 days' where id = tests.id('s3');
select throws_ok(format('select public.svc_cancel_account_deletion(%L)', tests.id('s3')),
                 'P0001', 'deletion_window_passed', 'Cancelling after the grace is deletion_window_passed');
select is((public.svc_prepare_account_deletion(tests.id('s3')) ->> 'analytics_id')::uuid,
          (select analytics_id from public.profiles where id = tests.id('s3')),
          'Preparation returns the analytics_id for PostHog');
select tests.put('aid_s3', (select analytics_id from public.profiles where id = tests.id('s3')));
select ok(public.svc_confirm_analytics_deletion(tests.id('aid_s3'), false, 'PostHog said: user s3@example.test'),
          'A failed PostHog deletion is recorded');
select is((select last_error_code from private.analytics_deletions where analytics_id = tests.id('aid_s3')), 'provider_error',
          'PostHog errors are stored as scrubbed codes');
delete from auth.users where id = tests.id('s3');
select is((select count(*)::int from public.svc_pending_analytics_deletions() p where p.analytics_id = tests.id('aid_s3')), 1,
          'The analytics_id survives the auth user deletion until PostHog confirms');
select public.svc_confirm_analytics_deletion(tests.id('aid_s3'), true);
select is((select count(*)::int from public.svc_pending_analytics_deletions() p where p.analytics_id = tests.id('aid_s3')), 0,
          'A confirmed deletion leaves the pending list');

-- ============================================================
-- University code queueing and notify
-- ============================================================
insert into public.university_domains (domain, university_id, is_student) values ('staff.test.ac.uk', tests.id('uni'), false);
select throws_ok(format('select public.svc_start_uni_verification(%L, %L)', tests.id('member'), 'm@staff.test.ac.uk'),
                 'P0001', 'staff_domain', 'A staff domain is staff_domain (OQ-GAP-31)');
create temp table uni_res (r jsonb) on commit drop;
insert into uni_res select public.svc_start_uni_verification(tests.id('member'), 'm@test.ac.uk');
select ok(not ((select r from uni_res) ? 'code'), 'verify-uni-start no longer returns the raw code');
select is((select (r ->> 'result') || ':' || (r -> 'university' ->> 'name') || ':' || (r ->> 'needs_personal_email') from uni_res),
          'code_sent:Test University:false', 'The result matches VerifyUniStartRes (Part 1 §4.5)');
select is((select (r ->> 'expires_at')::timestamptz from uni_res),
          (select vc.expires_at from private.verification_codes vc
           where vc.verification_id = (select (r ->> 'verification_id')::uuid from uni_res)),
          'expires_at is the server''s code expiry');
select throws_ok(format('select public.svc_start_uni_verification(%L, %L)', tests.id('member'), 'm@test.ac.uk'),
                 'P0001', 'verification_pending', 'A second start within 60 s is verification_pending (no second email)');
select is((select payload ->> 'email' from private.message_queue where type_key = 'verify.code' and recipient_id = tests.id('member')),
          'm@test.ac.uk', 'The code is queued for notify inside SQL');
select ok((select payload ->> 'code' ~ '^[0-9]{6}$' from private.message_queue
           where type_key = 'verify.code' and recipient_id = tests.id('member')), 'The queued code has 6 digits');
select is((select private.sha256_hex((q.payload ->> 'code') || private.vault_secret('verification_pepper'))
           from private.message_queue q where q.type_key = 'verify.code' and q.recipient_id = tests.id('member')),
          (select vc.code_hash from private.verification_codes vc
           where vc.verification_id = (select (r ->> 'verification_id')::uuid from uni_res)),
          'The queued code is the one whose peppered hash is stored');
select ok((select count(*) from public.svc_claim_messages(500)) > 0, 'notify claims queued messages');
select ok((select bool_and(claimed_at is not null) from private.message_queue where status = 'processing'),
          'Claimed messages carry claimed_at');
select public.svc_finish_message((select id from private.message_queue where type_key = 'verify.code'
                                  and recipient_id = tests.id('member')), 'sent');
select is((select payload from private.message_queue where type_key = 'verify.code' and recipient_id = tests.id('member')),
          '{}'::jsonb, 'The verify.code payload is blanked once sent');
create temp table mq (k text primary key, id bigint) on commit drop;
insert into mq
select k, (select id from private.message_queue where status = 'processing' and type_key <> 'verify.code'
           order by id offset n limit 1)
from (values ('fail', 0), ('blank', 1), ('defer', 2)) v(k, n);
select public.svc_finish_message((select id from mq where k = 'fail'), 'failed', 'Mailbox bob@example.test full');
select is((select last_error || ':' || status from private.message_queue where id = (select id from mq where k = 'fail')),
          'provider_error:queued', 'Provider errors are stored as scrubbed codes and an early failure is retried');
select public.svc_finish_message((select id from mq where k = 'blank'), 'sent', null, null, true);
select is((select payload from private.message_queue where id = (select id from mq where k = 'blank')), '{}'::jsonb,
          'p_blank_payload blanks any message once finished');
select public.svc_finish_message((select id from mq where k = 'defer'), 'deferred', null, now() + interval '2 hours');
select is((select status || ':' || (not_before = now() + interval '2 hours')::text from private.message_queue
           where id = (select id from mq where k = 'defer')), 'queued:true', 'A deferred message is re-queued for later');
with q as (insert into private.message_queue (type_key, recipient_id, payload, status, attempts, claimed_at)
           values ('verify.code', tests.id('student'), '{"code":"123456"}', 'processing', 5, now()) returning id)
insert into mq select 'final', id from q;
select public.svc_finish_message((select id from mq where k = 'final'), 'failed', 'bounced');
select is((select status || ':' || payload::text from private.message_queue where id = (select id from mq where k = 'final')),
          'failed:{}', 'A verify.code message that fails for the last time is blanked');
select throws_ok(format('select public.svc_finish_message(%s, %L)', (select id from mq where k = 'final'), 'bogus'),
                 'P0001', 'validation_failed', 'An unknown finish status is refused');

-- Reclaim: only rows claimed longer ago than the cut-off; the fifth attempt fails for good.
with q as (insert into private.message_queue (type_key, recipient_id, payload, status, attempts, claimed_at)
           values ('verify.code', tests.id('student'), '{"code":"111111"}', 'processing', 1, now() - interval '1 hour'),
                  ('verify.code', tests.id('student'), '{"code":"222222"}', 'processing', 1, now() - interval '1 minute'),
                  ('verify.code', tests.id('student'), '{"code":"333333"}', 'processing', 5, now() - interval '1 hour')
           returning id, payload ->> 'code' as c)
insert into mq select 'r' || c, id from q;
select is(public.svc_reclaim_stale_messages(15), 2, 'Exactly the two stale processing rows are reclaimed');
select is((select status || ':' || (not_before = now())::text from private.message_queue where id = (select id from mq where k = 'r111111')),
          'queued:true', 'A stale row goes back to the queue, due now');
select is((select status from private.message_queue where id = (select id from mq where k = 'r222222')), 'processing',
          'A freshly claimed row is left alone');
select is((select status || ':' || last_error || ':' || payload::text from private.message_queue
           where id = (select id from mq where k = 'r333333')), 'failed:stale_claim:{}',
          'A stale row on its fifth attempt fails with stale_claim and a blanked verify.code payload');
select is(public.svc_add_email_suppression('Bounce@Example.test', 'bounce'), true, 'A bounce is suppressed');
select is(public.svc_add_email_suppression('bounce@example.test', 'complaint'), false, 'A duplicate suppression is ignored');
select is(public.svc_email_suppressed('BOUNCE@example.test'), true, 'Suppression lookups ignore case');
select throws_ok($$select public.svc_add_email_suppression('x@example.test', 'other')$$, 'P0001', 'validation_failed',
                 'Unknown suppression reasons are refused');

-- ============================================================
-- Partner apply (OQ-GAP-32, OQ-GAP-47)
-- ============================================================
select matches(public.svc_partner_apply(null, 'Rowing Club!', 'society', null, tests.id('city'), null, 'row@example.test',
                 p_age_18_confirmed => true) ->> 'code', '^ROWINGCL[0-9]{4}$', 'A code is generated when none is requested');
select throws_ok(format('select public.svc_partner_apply(null, %L, %L, null, %L, %L, %L, p_age_18_confirmed => true)',
                        'Ski Again', 'society', tests.id('city'), 'BATHSKI', 'ski2@example.test'),
                 'P0001', 'code_taken', 'A requested code that is taken is refused');
select throws_ok(format('insert into public.partner_users (partner_id, user_id, analytics_id) values (%L, %L, %L)',
                        tests.id('partner2'), tests.id('admin'),
                        (select analytics_id from public.partner_users where user_id = tests.id('partner_user'))),
                 '23505', null, 'Partner analytics ids are unique');

-- ============================================================
-- auth-email-sync
-- ============================================================
-- GoTrue updates auth.users as supabase_auth_admin, which has no rights on public.profiles, so
-- the trigger only works as SECURITY DEFINER owned by a role that can write profiles. The test
-- runner (postgres, not a superuser) cannot SET ROLE supabase_auth_admin, so those properties are
-- asserted directly and the behaviour is exercised as postgres.
select is((select has_table_privilege('supabase_auth_admin', 'public.profiles', 'update')::text || ':'
                  || p.prosecdef::text || ':' || (p.proconfig @> array['search_path=""'])::text || ':'
                  || has_table_privilege(p.proowner, 'public.profiles', 'update')::text
           from pg_proc p where p.oid = 'private.tg_sync_login_email()'::regprocedure), 'false:true:true:true',
          'tg_sync_login_email runs as a definer that can write profiles, which supabase_auth_admin cannot');
update auth.users set email = 'student.new@example.test' where id = tests.id('student');
select is((select login_email::text from public.profiles where id = tests.id('student')), 'student.new@example.test',
          'A login email change in Auth syncs to profiles.login_email');
update public.profiles set login_email = 'clash@example.test' where id = tests.id('member');
update auth.users set email = 'clash@example.test' where id = tests.id('student');
select is((select email::text from auth.users where id = tests.id('student')), 'clash@example.test',
          'A clashing email never breaks the Auth update');
select is((select string_agg(login_email::text, ',' order by login_email) from public.profiles
           where id in (tests.id('student'), tests.id('member'))), 'clash@example.test,student.new@example.test',
          'On a clash both login emails are left unchanged');

-- ============================================================
-- Guarantee lock (decision D)
-- ============================================================
select lives_ok(format('update public.cities set guarantee_target = 1500 where id = %L', tests.id('city')),
                'The guarantee target is editable before the lock');
update public.cities set student_population = 19000, student_population_source = 'HESA 2025/26',
                         student_population_locked_at = now() where id = tests.id('city');
select throws_ok(format('update public.cities set guarantee_target = 1600 where id = %L', tests.id('city')),
                 'P0001', 'population_locked', 'The guarantee target is locked with the population');
insert into public.cities (slug, name, status, student_population, student_population_source, student_population_locked_at)
values ('lockcity', 'Lock City', 'pre_launch', 20000, 'HESA 2025/26', now());
select throws_ok($$update public.cities set guarantee_target = 900 where slug = 'lockcity'$$,
                 'P0001', 'population_locked', 'null → value is blocked once locked');
select lives_ok(format($$update public.cities set guarantee_deadline = now() + interval '7 months' where id = %L$$, tests.id('city')),
                'guarantee_deadline stays editable (D28)');

-- With the population locked, places go on sale; the reservation carries Year 1 for CheckoutRes.
select tests.put('owner6', tests.new_user('owner6@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('owner6'), 'Sam Six', 'owner6@example.test');
with b as (insert into public.businesses (display_name, slug, status, plan, home_city_id)
           values ('Sixth Shop', 'sixth-shop', 'approved', 'free', tests.id('city')) returning id)
select tests.put('biz6', id) from b;
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('biz6'), tests.id('owner6'), 'owner', true, now());
update public.cities set founding_partner_places = 50 where id = tests.id('city');
select is((select (r ->> 'replayed') || ':' || ((r ->> 'year1_start_at')::timestamptz = c.launch_at)::text || ':'
                  || ((r ->> 'year1_end_at')::timestamptz = c.launch_at + interval '12 months')::text
           from public.cities c, lateral (select public.svc_reserve_fp_place(tests.id('owner6'), tests.id('biz6')) as r) x
           where c.id = tests.id('city')), 'false:true:true',
          'Once the population is locked a place is reserved, returning Year 1');

-- ============================================================
-- Cron
-- ============================================================
select ok(exists (select 1 from cron.job where jobname = 'stuco_billing_reconcile'), 'billing_reconcile is scheduled');
select ok(pg_get_functiondef('private.job_business_user_cleanup()'::regprocedure) like '%limit 200%',
          'business_user_cleanup is capped at 200 users');
-- Decision E retry: an unconfirmed PostHog deletion alone dispatches account_delete_finalise.
-- private.call_edge is replaced for this transaction only (rolled back) to record the calls.
create table tests.edge_calls (fn text, body jsonb);
create or replace function private.call_edge(p_function text, p_body jsonb default '{}'::jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
begin
  insert into tests.edge_calls values (p_function, p_body);
  return 1;
end $$;
update private.analytics_deletions set posthog_deleted_at = coalesce(posthog_deleted_at, now());
select is(private.job_account_deletion_finalise() ->> 'analytics_pending', '0', 'Nothing due and nothing pending');
select is((select count(*)::int from tests.edge_calls), 0, 'No dispatch when nothing is due or pending');
insert into private.analytics_deletions (analytics_id, subject_kind) values (gen_random_uuid(), 'student');
select is(private.job_account_deletion_finalise() ->> 'analytics_pending', '1', 'A pending PostHog deletion is counted');
select is((select body from tests.edge_calls where fn = 'cron-dispatch'), '{"job":"account_delete_finalise","user_ids":[]}'::jsonb,
          'An unconfirmed PostHog deletion alone dispatches account_delete_finalise for a retry');

-- C20b job: the eligible business user is dispatched for deletion.
delete from tests.edge_calls;
select ok((private.job_business_user_cleanup() ->> 'queued')::int >= 1, 'business_user_cleanup queues the eligible user');
select ok((select body ->> 'job' = 'business_user_delete' and body -> 'user_ids' ? tests.id('bu_del')::text
           from tests.edge_calls where fn = 'cron-dispatch'),
          'cron-dispatch is called with business_user_delete and the user id');

-- billing_reconcile runs only while a subscription is live.
delete from tests.edge_calls;
select is(private.job_billing_reconcile(), '{"dispatched":true}'::jsonb, 'billing_reconcile dispatches while a subscription is live');
select is((select body from tests.edge_calls where fn = 'cron-dispatch'), '{"job":"billing_reconcile"}'::jsonb,
          'cron-dispatch is called with the billing_reconcile job');
delete from tests.edge_calls;
update public.subscriptions set status = 'cancelled' where status in ('active', 'past_due');
select is(private.job_billing_reconcile(), '{"dispatched":false}'::jsonb, 'billing_reconcile does nothing with no live subscription');
select is((select count(*)::int from tests.edge_calls), 0, 'No dispatch without a live subscription');

-- ============================================================
-- Stage F integration amendments (0021 §20A and in-place changes; fn_integ list)
-- ============================================================
-- Fixtures: a Free business with one branch and its owner, a student for reveals.
insert into public.businesses (display_name, slug, status, plan, home_city_id)
values ('Integration Shop', 'integration-shop', 'approved', 'free', tests.id('city')) returning tests.put('biz15', id);
insert into public.branches (business_id, name, slug, address_line1, town, postcode, city_id, location, status)
values (tests.id('biz15'), 'Int Branch', 'int-branch', '7 Test St', 'Bath', 'BA1 7GG', tests.id('city'),
        'SRID=4326;POINT(-2.3591 51.3812)', 'active') returning tests.put('branch15', id);
select tests.put('owner15', tests.new_user('owner15@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('owner15'), 'Ivy Owner', 'owner15@example.test');
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('biz15'), tests.id('owner15'), 'owner', true, now());

-- #2 device_link_tokens.used_by_device lets go of a deleted device.
select is((select confdeltype::text from pg_constraint where conname = 'device_link_tokens_used_by_device_fkey'), 'n',
          'device_link_tokens.used_by_device is ON DELETE SET NULL');
-- #7 svc_create_device_link refuses past the Free device limit before a link is shown.
select ok(public.svc_create_device_link(tests.id('owner15'), tests.id('branch15'), 'Till 1') ? 'nonce',
          'A Free business with no device gets a link');
select tests.put('dev15_auth', tests.new_user(null));
select public.svc_claim_device_link(tests.id('dev15_auth'),
  (select nonce from private.device_link_tokens where branch_id = tests.id('branch15') order by expires_at desc limit 1));
select throws_ok(format('select public.svc_create_device_link(%L, %L, %L)', tests.id('owner15'), tests.id('branch15'), 'Till 2'),
                 'P0001', 'plan_limit_devices', 'A Free business at its device limit gets plan_limit_devices when creating a link');
delete from public.staff_devices where auth_user_id = tests.id('dev15_auth');
select is((select count(*)::int from private.device_link_tokens where branch_id = tests.id('branch15') and used_by_device is null
           and used_at is not null), 1, 'Deleting a recently linked device keeps the used token, unlinked');
select throws_ok(format('select public.svc_create_device_link(%L, %L, %L)', tests.id('owner15'), gen_random_uuid(), 'X'),
                 'P0001', 'not_allowed', 'An unknown branch is refused before anything else');

-- #1 the team.invite payload carries the token; it is blanked once the message is final.
create temp table inv (v jsonb) on commit drop;
insert into inv select public.svc_create_invite(tests.id('owner15'), 'manager', tests.id('biz15'), 'mgr15@example.test');
select is((select q.payload ->> 'token' from private.message_queue q
           where q.type_key = 'team.invite' and q.payload ->> 'invite_id' = (select v ->> 'invite_id' from inv)),
          (select v ->> 'token' from inv), 'The team.invite payload carries the invite token for the email link');
update private.message_queue set status = 'processing', attempts = 1
 where type_key = 'team.invite' and payload ->> 'invite_id' = (select v ->> 'invite_id' from inv);
select public.svc_finish_message((select id from private.message_queue where type_key = 'team.invite'
                                  and payload ->> 'invite_id' = (select v ->> 'invite_id' from inv)), 'failed', 'timeout');
select ok((select payload ? 'token' from private.message_queue where type_key = 'team.invite'
           and payload ->> 'invite_id' = (select v ->> 'invite_id' from inv)), 'A retryable failure keeps the token for the retry');
create temp table inv_msg (id bigint) on commit drop;
insert into inv_msg select id from private.message_queue where type_key = 'team.invite'
  and payload ->> 'invite_id' = (select v ->> 'invite_id' from inv);
select public.svc_finish_message((select id from inv_msg), 'sent');
select is((select payload from private.message_queue where id = (select id from inv_msg)), '{}'::jsonb,
          'A sent team.invite has its payload (and token) blanked even without p_blank_payload');

-- #4 svc_accept_invite returns kind on a replay.
select tests.put('mgr15', tests.new_user('mgr15@example.test'));
select is(public.svc_accept_invite(tests.id('mgr15'), (select v ->> 'token' from inv), 'Max Manager', 'mgr15@example.test') ->> 'kind',
          'manager', 'Accepting an invite returns its kind');
select is((select x ->> 'replayed' || ':' || (x ->> 'kind') from (select public.svc_accept_invite(tests.id('mgr15'),
           (select v ->> 'token' from inv), 'Max Manager', 'mgr15@example.test') x) y), 'true:manager',
          'A replay returns kind too');

-- #5 svc_business_signup: website, business phone, role_title and a server-side city.
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname = 'svc_business_signup'), 1, 'svc_business_signup has one overload');
select tests.put('signer15', tests.new_user('signer15@example.test'));
create temp table su (v jsonb) on commit drop;
insert into su select public.svc_business_signup(tests.id('signer15'), 'Sam Signer', 'signer15@example.test', '07700900111',
  'Signup Café', 'signup-cafe', 'independent', null, true,
  jsonb_build_object('name', 'Signup Branch', 'slug', 'signup-branch', 'address_line1', '8 Test St', 'town', 'Nowhere',
                     'postcode', 'BA1 8HH', 'lat', 51.3815, 'lng', -2.3585, 'city_id', tests.id('biz'), 'timezone', 'Asia/Tokyo'),
  'https://signup.example.test', '01225 000000', 'Owner');
select is((select v ->> 'city_id' from su), (select id::text from private.city_for_point(51.3815, -2.3585)),
          'The city comes from the branch location, never from the client');
select ok((select v ->> 'city_id' from su) is not null, 'A branch in a known city gets that city');
select is((select home_city_id::text || '|' || website || '|' || phone from public.businesses where id = (select (v ->> 'business_id')::uuid from su)),
          (select v ->> 'city_id' from su) || '|https://signup.example.test|01225 000000',
          'Website, business phone and home city are stored by the RPC');
select is((select city_id::text || '|' || timezone from public.branches where id = (select (v ->> 'branch_id')::uuid from su)),
          (select v ->> 'city_id' from su) || '|Europe/London', 'The branch gets the server city and its time zone');
select is((select role_title from public.team_members where business_id = (select (v ->> 'business_id')::uuid from su)), 'Owner',
          'role_title is stored on the owner''s membership');
select is((select id from private.city_for_point(0, 0)), null, 'A location far from every city has no city');
select throws_ok(format($$select public.svc_business_signup(%L, 'S', 's2@example.test', null, 'Bad Site', 'bad-site',
                   'independent', null, true, '{"name":"B","slug":"b","address_line1":"1","town":"T","postcode":"P","lat":51.38,"lng":-2.35}',
                   'not a url')$$, tests.id('signer15')),
                 'P0001', 'validation_failed', 'An invalid website is validation_failed');

-- #14 svc_add_branch: not_found for a missing or closed business, under the lock.
select throws_ok(format('select public.svc_add_branch(%L, %L, %L)', tests.id('owner15'), gen_random_uuid(), '{}'),
                 'P0001', 'not_found', 'svc_add_branch on a missing business is not_found');
-- Stage F review: a client place id is dropped (never address_verified, security-branch-create-
-- client-place-id) and the same client_ref returns the branch already created (money-01).
update public.businesses set plan_exception = true where id = tests.id('biz15');
create temp table ab (k text primary key, v jsonb) on commit drop;
grant select on ab to public;
insert into ab values ('first', public.svc_add_branch(tests.id('owner15'), tests.id('biz15'),
  '{"name":"Add B","slug":"add-b","address_line1":"8 Test St","town":"Bath","postcode":"BA1 8HH","lat":51.38,"lng":-2.36,"google_place_id":"ChIJ-client-place-15"}',
  repeat('ab', 32)));
select is((select address_verified::text || ':' || coalesce(google_place_id, 'none') from public.branches
           where id = (select (v ->> 'branch_id')::uuid from ab where k = 'first')), 'false:none',
          'A branch added through svc_add_branch is never address_verified and keeps no client place id');
insert into ab values ('again', public.svc_add_branch(tests.id('owner15'), tests.id('biz15'),
  '{"name":"Add B","slug":"add-b-2","address_line1":"8 Test St","town":"Bath","postcode":"BA1 8HH","lat":51.38,"lng":-2.36}',
  repeat('ab', 32)));
select is((select (v ->> 'branch_id') || ':' || (v ->> 'slug') || ':' || (v ->> 'replayed') from ab where k = 'again'),
          (select v ->> 'branch_id' from ab where k = 'first') || ':add-b:true',
          'The same client_ref returns the branch already created, with its own slug');
select is((select count(*)::int from public.branches where business_id = tests.id('biz15') and name = 'Add B'), 1,
          'A replayed client_ref never inserts a second branch');
select throws_ok(format('select public.svc_add_branch(%L, %L, %L, %L)', tests.id('owner15'), tests.id('biz15'), '{}', 'not-a-hash'),
                 'P0001', 'validation_failed', 'A malformed client_ref is refused');
select tests.as_user(tests.id('owner15'));
select throws_ok(format($$update public.branches set client_ref = %L where id = %L$$, repeat('cd', 32),
                        (select v ->> 'branch_id' from ab where k = 'first')),
                 '42501', null, 'Clients cannot change branches.client_ref');
select tests.as_owner();
delete from public.branches where business_id = tests.id('biz15') and name = 'Add B';
update public.businesses set plan_exception = false where id = tests.id('biz15');

-- #3 reveal_code re-show applies the location, account and tier rules and names the stored branch.
select tests.make_student('rs15', true);
select tests.make_offer('till15', p_method => 'till_code', p_audience => 'students_only');
update public.offers set reveal_only_at_branch = true where id = tests.id('till15');
select is((public.reveal_code(tests.id('rs15'), tests.id('till15'), tests.id('branch_a'), 'reveal15-key-0000001', 'confirmed') ->> 'counted')::boolean,
          true, 'A branch-only till code is revealed at the branch');
select throws_ok(format('select public.reveal_code(%L, %L, %L, %L, %L)', tests.id('rs15'), tests.id('till15'), tests.id('branch_a'),
                        'reveal15-key-0000002', 'too_far'), 'P0001', 'too_far', 'A re-show far from the branch is too_far');
select throws_ok(format('select public.reveal_code(%L, %L, %L, %L)', tests.id('rs15'), tests.id('till15'), tests.id('branch_a'),
                        'reveal15-key-0000003'), 'P0001', 'too_far', 'A re-show with no location is too_far');
select throws_ok(format('select public.reveal_code(%L, %L, %L, %L, %L)', tests.id('rs15'), tests.id('till15'), tests.id('branch_other'),
                        'reveal15-key-0000004', 'confirmed'), 'P0001', 'not_at_branch', 'A re-show at another business''s branch is refused');
select is((select x ->> 'counted' || ':' || (x ->> 'branch_name') from (select public.reveal_code(tests.id('rs15'), tests.id('till15'),
           tests.id('branch_b'), 'reveal15-key-0000005', 'confirmed') x) y), 'false:Branch A',
          'A re-show returns the branch stored on the earlier reveal');
update public.verifications set status = 'expired' where user_id = tests.id('rs15');
select throws_ok(format('select public.reveal_code(%L, %L, %L, %L, %L)', tests.id('rs15'), tests.id('till15'), tests.id('branch_a'),
                        'reveal15-key-0000006', 'confirmed'), 'P0001', 'tier_locked', 'A re-show needs a valid verification for students-only offers');
update public.profiles set status = 'suspended' where id = tests.id('rs15');
select throws_ok(format('select public.reveal_code(%L, %L, %L, %L, %L)', tests.id('rs15'), tests.id('till15'), tests.id('branch_a'),
                        'reveal15-key-0000007', 'confirmed'), 'P0001', 'account_inactive', 'A suspended student cannot re-show a code');

-- #13 svc_set_loyalty_state returns the original result on a replay.
create temp table loy (k text, v jsonb) on commit drop;
insert into loy values ('first', public.svc_set_loyalty_state(tests.id('biz'), false, tests.id('owner'), 'aaaaaaaaaaaaaaaa0001'));
insert into loy values ('again', public.svc_set_loyalty_state(tests.id('biz'), false, tests.id('owner'), 'aaaaaaaaaaaaaaaa0001'));
select is((select v ->> 'replayed' || ':' || (v ->> 'changed') || ':' || (v ->> 'cards_affected') from loy where k = 'again'),
          'true:false:' || (select v ->> 'cards_affected' from loy where k = 'first'),
          'A replayed Loyalty toggle returns the original cards_affected');
-- correctness-2: only a retry of the same request is a replay.
select is(public.svc_set_loyalty_state(tests.id('biz'), false, tests.id('owner'), 'aaaaaaaaaaaaaaaa0002')
            - 'loyalty_enabled',
          '{"changed": false, "replayed": false, "cards_affected": 0}'::jsonb,
          'A new request for the state Loyalty is already in changes nothing and reports no cards');
select is(public.svc_set_loyalty_state(tests.id('biz'), false, tests.id('owner')) ->> 'cards_affected', '0',
          'A request without a replay marker is never answered as a replay');
select is(public.svc_set_loyalty_state(tests.id('biz'), false, null, 'aaaaaaaaaaaaaaaa0001') ->> 'replayed', 'false',
          'Another actor (the webhook) with the same marker is not a replay');
select throws_ok(format('select public.svc_set_loyalty_state(%L, false, null, %L)', tests.id('biz'), 'Not A Hash!'),
                 'P0001', 'validation_failed', 'A malformed replay marker is refused');
select public.svc_set_loyalty_state(tests.id('biz'), true);

-- #10 svc_close_business queues business.closed for owners and managers and broadcasts biz:{id}.
select public.svc_close_business(tests.id('owner15'), tests.id('biz15'));
select is((select array_agg(recipient_id order by recipient_id) from private.message_queue
           where type_key = 'business.closed' and business_id = tests.id('biz15')),
          (select array_agg(x order by x) from unnest(array[tests.id('owner15'), tests.id('mgr15')]) x),
          'Closing a business emails every owner and manager');
select is((select count(*)::int from realtime.messages where topic = 'biz:' || tests.id('biz15') and event = 'business_closed'), 1,
          'Closing a business broadcasts business_closed on biz:{id}');
select public.svc_close_business(tests.id('owner15'), tests.id('biz15'));
select is((select count(*)::int from private.message_queue where type_key = 'business.closed' and business_id = tests.id('biz15')), 2,
          'A replayed close sends nothing new');
select throws_ok(format('select public.svc_add_branch(%L, %L, %L)', tests.id('owner15'), tests.id('biz15'), '{}'),
                 'P0001', 'not_found', 'svc_add_branch on a closed business is not_found');

-- #12 a replayed Founding Partner apply and svc_set_fp_schedule refuse a closed business.
insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at, consumed_at)
values (tests.id('biz15'), tests.id('city'), 1, 'cs_test_int15', now() + interval '30 minutes', now());
select is((select x ->> 'applied' || ':' || (x ->> 'refund_required') || ':' || (x ->> 'reason') from
           (select public.svc_apply_founding_partner((select id from private.fp_reservations where stripe_session_id = 'cs_test_int15'),
                                                     'cs_test_int15', 9900) x) y),
          'false:false:business_closed', 'A replay for a closed business is not applied (no renewal schedule)');
select throws_ok(format('select public.svc_set_fp_schedule(%L, %L)', tests.id('biz15'), 'sub_sched_int15'),
                 'P0001', 'not_found', 'svc_set_fp_schedule refuses a closed business');

-- #11 svc_flag_dispute and svc_set_business_vat.
select is(public.svc_flag_dispute('ch_int15', tests.id('biz'), 9900, 'fraudulent') ->> 'flagged', 'true', 'A dispute is flagged');
select is(public.svc_flag_dispute('ch_int15', tests.id('biz'), 9900, 'fraudulent') ->> 'replayed', 'true',
          'A redelivered dispute is not flagged twice');
select is((select count(*)::int from public.audit_log where action = 'billing.dispute' and entity_id = 'ch_int15'), 1,
          'One billing.dispute audit row per charge');
select is((select count(*)::int from realtime.messages where topic = 'admin:queue' and event = 'billing_dispute'), 1,
          'A dispute is broadcast on admin:queue');
select throws_ok($$select public.svc_flag_dispute('not-a-charge', null, 1, null)$$, 'P0001', 'validation_failed',
                 'A malformed charge id is refused');
update public.businesses set stripe_customer_id = 'cus_int15' where id = tests.id('biz');
select is(public.svc_set_business_vat('cus_int15', 'gb 123 4567 89') ->> 'changed', 'true', 'A VAT number is stored');
select is((select vat_number from public.businesses where id = tests.id('biz')), 'GB123456789', 'The VAT number is normalised');
select is(public.svc_set_business_vat('cus_int15', 'GB123456789') ->> 'changed', 'false', 'Storing the same VAT number is a no-op');
select is(public.svc_set_business_vat('cus_other15', 'GB123456789') ->> 'matched', 'false', 'An unknown customer matches nothing');
select throws_ok($$select public.svc_set_business_vat('cus_int15', '!!')$$, 'P0001', 'validation_failed', 'A malformed VAT number is refused');

-- #16 logging in cancels a pending deletion inside the auth hook (Appendix A §A4).
select tests.make_student('hook15', false);
update public.profiles set status = 'pending_deletion', status_before_deletion = 'active', deletion_requested_at = now() - interval '1 day'
 where id = tests.id('hook15');
select private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('hook15'), 'claims', '{}'::jsonb,
                                                           'authentication_method', 'token_refresh'));
select is((select status::text from public.profiles where id = tests.id('hook15')), 'pending_deletion', 'A token refresh is not a login');
select private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('hook15'), 'claims', '{}'::jsonb));
select is((select status::text from public.profiles where id = tests.id('hook15')), 'pending_deletion',
          'No authentication method, no cancellation');
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('hook15'), 'claims', '{}'::jsonb,
            'authentication_method', 'otp')) #> '{claims,stuco,roles}', '["student"]'::jsonb, 'The hook still issues the claims');
select is((select status::text || ':' || (deletion_requested_at is null)::text from public.profiles where id = tests.id('hook15')),
          'active:true', 'Logging in cancels a pending deletion');
select is((select count(*)::int from private.message_queue where type_key = 'account.deletion' and recipient_id = tests.id('hook15')
           and payload ->> 'stage' = 'cancelled'), 1, 'The cancellation email is queued');
update public.profiles set status = 'pending_deletion', deletion_requested_at = now() - interval '8 days' where id = tests.id('hook15');
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('hook15'), 'claims', '{}'::jsonb,
            'authentication_method', 'otp')) #> '{claims,stuco,roles}', '["student"]'::jsonb,
          'After the grace period the token is still issued');
select is((select status::text from public.profiles where id = tests.id('hook15')), 'pending_deletion',
          'After the grace period logging in cancels nothing');
select is(provolatile::text, 'v', 'The auth hook is volatile (it can write)')
from pg_proc where oid = 'private.custom_access_token_hook(jsonb)'::regprocedure;
select ok(has_function_privilege('supabase_auth_admin', 'private.custom_access_token_hook(jsonb)', 'execute')
          and not has_function_privilege('authenticated', 'private.custom_access_token_hook(jsonb)', 'execute'),
          'The re-created hook keeps its grants');

-- #17 svc_sign_out_all deletes every session and refresh token of the user.
insert into auth.sessions (id, user_id) values (gen_random_uuid(), tests.id('hook15')), (gen_random_uuid(), tests.id('hook15'));
insert into auth.refresh_tokens (token, user_id, session_id)
select 'rt-' || s.id, tests.id('hook15')::text, s.id from auth.sessions s where s.user_id = tests.id('hook15');
insert into auth.sessions (id, user_id) values (gen_random_uuid(), tests.id('student'));
select is(public.svc_sign_out_all(tests.id('hook15')), '{"sessions_revoked":2,"refresh_tokens_revoked":2}'::jsonb,
          'Sign out all deletes every session and refresh token');
select is((select count(*)::int from auth.sessions where user_id in (tests.id('hook15'), tests.id('student'))), 1,
          'Other users keep their sessions');

-- #19 create_report checks the business; svc_partner_apply checks the city and university.
select throws_ok(format($$select public.create_report(%L, 'other', p_business => %L)$$, tests.id('student'), gen_random_uuid()),
                 'P0001', 'not_found', 'A report about an unknown business is not_found');
select throws_ok(format($$select public.svc_partner_apply(null, 'Bad City Soc', 'society', null, %L, null, 'b@example.test',
                          p_age_18_confirmed => true)$$, gen_random_uuid()),
                 'P0001', 'validation_failed', 'An unknown city is validation_failed');
select throws_ok(format($$select public.svc_partner_apply(null, 'Bad Uni Soc', 'society', %L, %L, null, 'b@example.test',
                          p_age_18_confirmed => true)$$, gen_random_uuid(), tests.id('city')),
                 'P0001', 'validation_failed', 'An unknown university is validation_failed');

-- #20 svc_prepare_account_deletion keeps Storage objects pending until confirmed.
select tests.make_student('del15', true);
select public.create_report(tests.id('del15'), 'other', p_business => tests.id('biz'), p_photo_path => 'case15/photo.jpg');
update public.profiles set status = 'pending_deletion', deletion_requested_at = now() - interval '8 days' where id = tests.id('del15');
create temp table prep (k text, v jsonb) on commit drop;
insert into prep values ('1', public.svc_prepare_account_deletion(tests.id('del15')));
select is((select v -> 'storage_paths' from prep where k = '1'), '["case15/photo.jpg"]'::jsonb, 'The photo path is returned');
select is((select v #>> '{storage_objects,0,bucket}' from prep where k = '1'), 'case-attachments', 'Storage objects are bucket-qualified');
select is((select count(*)::int from public.reports where photo_path = 'case15/photo.jpg'), 0, 'The path is cleared on the report');
insert into prep values ('2', public.svc_prepare_account_deletion(tests.id('del15')));
select is((select v -> 'storage_paths' from prep where k = '2'), '["case15/photo.jpg"]'::jsonb,
          'An object not yet confirmed deleted is returned again on the next run');
select ok(public.svc_confirm_storage_deletion((select (v #>> '{storage_objects,0,id}')::bigint from prep where k = '1'), false, 'storage_error')
          = true, 'A failed Storage delete is recorded');
select ok(public.svc_confirm_storage_deletion((select (v #>> '{storage_objects,0,id}')::bigint from prep where k = '1'), true),
          'A Storage delete is confirmed');
select is(public.svc_prepare_account_deletion(tests.id('del15')) -> 'storage_paths', '[]'::jsonb,
          'A confirmed object is not returned again');
select is(has_table_privilege('authenticated', 'private.storage_deletions', 'select'), false,
          'The Storage deletion ledger is not readable by clients');

-- #21 retention_storage queue, job heartbeat writer.
create temp table rep15 (r jsonb) on commit drop;
insert into rep15 select public.create_report(tests.id('student'), 'other', p_business => tests.id('biz2'), p_photo_path => 'old15/p.jpg');
update public.cases set status = 'closed', outcome = 'not_upheld' where id = (select (r ->> 'case_id')::uuid from rep15);
update public.cases set closed_at = now() - interval '25 months', resolved_at = now() - interval '25 months'
 where id = (select (r ->> 'case_id')::uuid from rep15);
select ok(public.svc_queue_retention_storage() >= 1, 'Report photos of long-closed cases are queued for deletion');
select is((select count(*)::int from public.reports where photo_path = 'old15/p.jpg'), 0, 'Their photo_path is cleared');
select is((select reason from public.svc_pending_storage_deletions(500) where path = 'old15/p.jpg'), 'retention',
          'The queued photo is listed for cron-dispatch');
-- correctness-5: rows that keep failing never crowd newer ones out; unsafe paths are parked.
insert into private.storage_deletions (bucket, path, reason, requested_at, attempts, last_error_code)
values ('id-photos', 'stuck15/a.jpg', 'retention', now() - interval '400 days', 40, 'provider_error'),
       ('id-photos', 'unsafe15/../b.jpg', 'retention', now() - interval '500 days', 1, 'unsafe_path');
select is((select path from public.svc_pending_storage_deletions(500) limit 1) <> 'stuck15/a.jpg', true,
          'An object that keeps failing is listed after objects with fewer attempts');
select is((select count(*)::int from public.svc_pending_storage_deletions(500) where path = 'unsafe15/../b.jpg'), 0,
          'A path refused as unsafe is parked for operators, not listed again');
select is((select count(*)::int from public.svc_pending_storage_deletions(500) where path = 'stuck15/a.jpg'), 1,
          'An object that keeps failing is still retried');
select public.svc_job_heartbeat('account_delete_finalise', 'partial', '{"processed":3,"failed":1,"user":"x","nested":{"a":1}}');
select is((select last_status || ':' || details::text from private.job_heartbeats where job = 'dispatch:account_delete_finalise'),
          'partial:{"failed": 1, "processed": 3}', 'The heartbeat keeps only numeric and boolean details');
select throws_ok($$select public.svc_job_heartbeat('Bad Job!', 'ok')$$, 'P0001', 'validation_failed', 'A malformed job name is refused');

-- ============================================================
-- §20B Edge idempotency claims (Stage F review: consistency-idem-inflight-duplicates)
-- ============================================================
select is(public.svc_idempotency_claim('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64)),
          '{"claimed": true}'::jsonb, 'The first claim of a key inserts a pending row');
select is(public.svc_idempotency_claim('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64)),
          jsonb_build_object('claimed', false, 'user_matches', true, 'pending', true, 'status_code', null,
                             'response', null, 'request_hash', repeat('a', 64)),
          'An in-flight duplicate sees the pending claim and never runs the action');
select is(public.svc_idempotency_claim('claim15-key-00000001', 'branch-create', tests.id('owner2'), repeat('a', 64)),
          jsonb_build_object('claimed', false, 'user_matches', false, 'pending', false, 'status_code', null,
                             'response', null, 'request_hash', null),
          'Another user''s claim returns nothing of theirs');
select is(public.svc_idempotency_get('claim15-key-00000001', 'branch-create', tests.id('owner')) ->> 'status_code', null,
          'svc_idempotency_get reads a pending claim as status_code null');
select is(public.svc_idempotency_release('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('b', 64)), false,
          'Only the claim''s own body hash can release it');
select is(public.svc_idempotency_release('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64)), true,
          'A claim is released after a result that must not be stored');
select is(public.svc_idempotency_claim('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64)) ->> 'claimed', 'true',
          'A released key can be claimed again');
select is(public.svc_idempotency_put('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64), 201,
                                     '{"data":{"branch_id":"b1"}}'), true, 'svc_idempotency_put completes the caller''s own claim');
select is(public.svc_idempotency_claim('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64)) - 'claimed'
            - 'user_matches' - 'request_hash',
          '{"pending": false, "status_code": 201, "response": {"data": {"branch_id": "b1"}}}'::jsonb,
          'A completed claim answers with the stored result');
select is(public.svc_idempotency_release('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64)), false,
          'A stored result is never released');
select is(public.svc_idempotency_put('claim15-key-00000001', 'branch-create', tests.id('owner'), repeat('a', 64), 200, '{"data":{}}'),
          false, 'A stored result is never overwritten');
insert into private.idempotency_keys (key, endpoint, user_id, request_hash, status_code, response, created_at)
values ('claim15-key-00000002', 'branch-create', tests.id('owner'), repeat('c', 64), null, null, now() - interval '6 minutes');
select is(public.svc_idempotency_claim('claim15-key-00000002', 'branch-create', tests.id('owner'), repeat('d', 64)) ->> 'claimed', 'true',
          'A claim older than 5 minutes (a crashed worker) is taken over');
select throws_ok($$select public.svc_idempotency_put('claim15-key-00000003', 'branch-create', null, null, 200, null)$$,
                 'P0001', 'validation_failed', 'A final result needs a status and a body');
select throws_ok($$select public.svc_idempotency_claim('claim15-key-00000003', 'branch-create', null, 'nothex')$$,
                 'P0001', 'validation_failed', 'A claim needs a body hash');

-- 20C: a refunded reservation survives the ephemeral purge so a Stripe redelivery replays the refund.
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at, refunded_at, refund_reason)
           values (tests.id('biz'), tests.id('city'), 1, 'cs_test_purge_keep', now() - interval '3 days', now() - interval '3 days', 'fp_sold_out') returning id)
select tests.put('res_keep', id) from r;
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at, refunded_at, refund_reason)
           values (tests.id('biz'), tests.id('city'), 1, 'cs_test_purge_old', now() - interval '40 days', now() - interval '40 days', 'fp_sold_out') returning id)
select tests.put('res_old', id) from r;
with r as (insert into private.fp_reservations (business_id, city_id, locations, stripe_session_id, expires_at)
           values (tests.id('biz'), tests.id('city'), 1, 'cs_test_purge_expired', now() - interval '3 days') returning id)
select tests.put('res_exp', id) from r;
select lives_ok($$select private.job_purge_ephemeral()$$, 'The ephemeral purge runs');
select is((select count(*)::int from private.fp_reservations where id = tests.id('res_keep')), 1,
          'A reservation refunded 3 days ago is kept for Stripe redeliveries');
select is((select count(*)::int from private.fp_reservations where id in (tests.id('res_old'), tests.id('res_exp'))), 0,
          'Refunds older than 30 days and expired unrefunded reservations are purged');

select * from finish();
rollback;
