-- Stage E: Edge harness (0020). Idempotency store helpers, health check, and idempotent
-- replay scoped to the student in redeem_offer and add_stamps.
begin;
select plan(35);
select tests.make_world();
select tests.make_student('s2');

-- ---------- Structure and privileges ----------
select has_function('public', 'svc_idempotency_get', array['text', 'text', 'uuid'], 'svc_idempotency_get exists');
select has_function('public', 'svc_idempotency_put', array['text', 'text', 'uuid', 'text', 'integer', 'jsonb'],
                    'svc_idempotency_put exists');
select has_function('public', 'svc_health', array[]::text[], 'svc_health exists');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname in ('svc_idempotency_get', 'svc_idempotency_put', 'svc_health', 'redeem_offer', 'add_stamps')
             and p.prosecdef and p.proconfig @> array['search_path=""']),
          5, 'New and re-created functions are SECURITY DEFINER with search_path = ''''');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname in ('svc_idempotency_get', 'svc_idempotency_put', 'svc_health', 'redeem_offer', 'add_stamps')
             and (has_function_privilege('anon', p.oid, 'execute')
                  or has_function_privilege('authenticated', p.oid, 'execute'))),
          0, 'Clients cannot execute the new or re-created functions');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname in ('svc_idempotency_get', 'svc_idempotency_put', 'svc_health', 'redeem_offer', 'add_stamps')
             and has_function_privilege('service_role', p.oid, 'execute')),
          5, 'service_role can execute the new and re-created functions');
select has_column('private', 'idempotency_keys', 'request_hash', 'idempotency_keys has request_hash');
select hasnt_index('public', 'redemptions', 'redemptions_idem_uq', 'Global idempotency index on redemptions is gone');
select has_index('public', 'redemptions', 'redemptions_user_idem_uq', array['user_id', 'idempotency_key'],
                 'Redemption idempotency keys are unique per student');

-- ---------- Idempotency store: round trip ----------
select is(public.svc_idempotency_get('edge-key-000000000001', 'redeem-swipe', tests.id('student')), null,
          'Unknown key returns null');
select is(public.svc_idempotency_put('edge-key-000000000001', 'redeem-swipe', tests.id('student'),
                                     repeat('a', 64), 200, '{"data":{"redemption_id":"r1"}}'),
          true, 'First put stores the response');
select is(public.svc_idempotency_put('edge-key-000000000001', 'redeem-swipe', tests.id('student'),
                                     repeat('b', 64), 200, '{"data":{"redemption_id":"r2"}}'),
          false, 'Second put with the same key does not overwrite');
select is(public.svc_idempotency_get('edge-key-000000000001', 'redeem-swipe', tests.id('student'))
            - 'created_at',
          jsonb_build_object('user_matches', true, 'status_code', 200,
                             'response', '{"data":{"redemption_id":"r1"}}'::jsonb, 'request_hash', repeat('a', 64)),
          'Same user gets the first stored response, status and body hash');
select is(public.svc_idempotency_get('edge-key-000000000001', 'scan-action', tests.id('student')), null,
          'Keys are per endpoint');

-- ---------- Idempotency store: foreign user ----------
select is(public.svc_idempotency_get('edge-key-000000000001', 'redeem-swipe', tests.id('s2')) - 'created_at',
          jsonb_build_object('user_matches', false, 'status_code', null, 'response', null, 'request_hash', null),
          'A key stored by another user never returns their response');
select is(public.svc_idempotency_put('edge-key-000000000001', 'redeem-swipe', tests.id('s2'),
                                     repeat('c', 64), 200, '{}'),
          false, 'Another user cannot store over an existing key');

-- ---------- Idempotency store: 48 h window ----------
update private.idempotency_keys set created_at = now() - interval '49 hours'
 where key = 'edge-key-000000000001' and endpoint = 'redeem-swipe';
select is(public.svc_idempotency_get('edge-key-000000000001', 'redeem-swipe', tests.id('student')), null,
          'A key older than 48 h is ignored');
select is(public.svc_idempotency_put('edge-key-000000000001', 'redeem-swipe', tests.id('student'),
                                     repeat('d', 64), 201, '{"data":{}}'),
          true, 'An expired key can be stored again');
select is(public.svc_idempotency_get('edge-key-000000000001', 'redeem-swipe', tests.id('student')) ->> 'request_hash',
          repeat('d', 64), 'The re-stored key returns the new body hash');

-- ---------- Idempotency store: key length (Part 1 §1.3: 16–128) ----------
select throws_ok(format('select public.svc_idempotency_get(%L, %L, %L)', repeat('k', 15), 'redeem-swipe', tests.id('student')),
                 'P0001', 'idempotency_key_required', 'A 15-character key is refused');
select throws_ok(format('select public.svc_idempotency_put(%L, %L, %L, null, 200, %L)', repeat('k', 129), 'redeem-swipe',
                        tests.id('student'), '{}'),
                 'P0001', 'idempotency_key_required', 'A 129-character key is refused');
select lives_ok(format('select public.svc_idempotency_put(%L, %L, %L, null, 200, %L)', repeat('k', 128), 'redeem-swipe',
                       tests.id('student'), '{}'),
                'A 128-character key is accepted');

-- ---------- Health ----------
select is(public.svc_health() -> 'vault',
          jsonb_build_object('qr_master_key', true, 'partner_details_key', true, 'verification_pepper', true,
                             'view_salt', true, 'edge_base_url', true, 'cron_shared_secret', true),
          'Health reports all six Vault secrets present (dummy local values)');
select ok((public.svc_health() ->> 'db')::boolean and public.svc_health() ? 'server_time',
          'Health reports db and server_time');
select ok(public.svc_health()::text not like '%local-dummy%', 'Health never returns a secret value');
select is(public.svc_health() -> 'maintenance',
          jsonb_build_object('active', false, 'apps', '[]'::jsonb, 'message', null),
          'No maintenance by default');
update public.app_config set maintenance_mode = true, maintenance_message = 'Back at 10:00' where app = 'student';
select is(public.svc_health() -> 'maintenance',
          jsonb_build_object('active', true, 'apps', '["student"]'::jsonb, 'message', 'Back at 10:00'),
          'Maintenance mode and its message are reported');
update public.app_config set maintenance_mode = false, maintenance_message = null where app = 'student';

-- ---------- Redemption replay is per student ----------
select tests.put('r_student', (tests.swipe(tests.id('student'), tests.id('offer'), 'branch_a', 'shared-key-00000001')
                               ->> 'redemption_id')::uuid);
select is((tests.swipe(tests.id('s2'), tests.id('offer'), 'branch_a', 'shared-key-00000001') ->> 'first_name'),
          'S2', 'A second student with the same key gets their own redemption, never the first student''s payload');
select is((select count(*)::int from public.redemptions where idempotency_key = 'shared-key-00000001'), 2,
          'Two students with the same key make two separate redemptions');
select isnt((select id from public.redemptions where idempotency_key = 'shared-key-00000001' and user_id = tests.id('s2')),
            tests.id('r_student'), 'The second student''s redemption is a different row');
select is(tests.swipe(tests.id('student'), tests.id('offer'), 'branch_a', 'shared-key-00000001')
            - 'server_time' - 'left_shared' - 'left_branch',
          private.redemption_payload(tests.id('r_student'), true) - 'server_time' - 'left_shared' - 'left_branch',
          'The same student retrying gets their own redemption back with replayed = true');

-- ---------- Stamp replay is per student and template ----------
select public.add_stamps(tests.id('student'), tests.id('card_tpl'), 1, tests.id('branch_a'),
         tests.id('staff_device'), tests.id('staff_auth'), '44444444-4444-4444-4444-444444444444');
select is((public.add_stamps(tests.id('student'), tests.id('card_tpl'), 1, tests.id('branch_a'),
            tests.id('staff_device'), tests.id('staff_auth'), '44444444-4444-4444-4444-444444444444') ->> 'replayed')::boolean,
          true, 'The same student and action id still replays');
select throws_ok(format('select public.add_stamps(%L, %L, 1, %L, %L, %L, %L)', tests.id('s2'), tests.id('card_tpl'),
                        tests.id('branch_a'), tests.id('staff_device'), tests.id('staff_auth'),
                        '44444444-4444-4444-4444-444444444444'),
                 'P0001', 'idempotency_conflict', 'Another student''s action id is refused, never replayed or reused');
select is((select count(*)::int from public.punch_cards where user_id = tests.id('s2')), 0,
          'The refused action creates no card for the second student');
-- Concurrency guard: add_stamps holds a transaction lock on the action id itself, not only on
-- (student, template), so a parallel call for another student waits and then sees the stamps.
select ok(exists (select 1 from pg_catalog.pg_locks l
                  where l.locktype = 'advisory' and l.pid = pg_catalog.pg_backend_pid() and l.objsubid = 1
                    and ((l.classid::bigint << 32) | l.objid::bigint)
                        = hashtextextended('stamp-action:44444444-4444-4444-4444-444444444444', 42)),
          'add_stamps locks the action id so concurrent calls for other students cannot reuse it');

select * from finish();
rollback;
