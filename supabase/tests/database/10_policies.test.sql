-- Stage C: policy guardrails (OQ-IMP-01, OQ-IMP-02) and RLS on the appeals and
-- privacy-complaints tables (D38, D47, D58 · BP-104, PTR-15, ADM-73, ADM-74, INF-46).
begin;
select plan(16);
select tests.make_world();

-- ---------- Structure ----------
select is((select count(*)::int from pg_policies where schemaname = 'public' and cmd = 'ALL'),
          0, 'No public policy is a catch-all (every command has its own policy)');

select is((select c.relrowsecurity from pg_class c
           where c.oid = 'public.privacy_complaints'::regclass),
          true, 'RLS is enabled on public.privacy_complaints');

select is((select c.relrowsecurity from pg_class c
           where c.oid = 'public.appeals'::regclass),
          true, 'RLS is enabled on public.appeals');

select is((select count(*)::int
           from pg_default_acl d
           join pg_namespace n on n.oid = d.defaclnamespace
           cross join lateral aclexplode(d.defaclacl) a
           where n.nspname = 'public'
             and d.defaclobjtype = 'r'
             and d.defaclrole = to_regrole('postgres')
             and a.grantee in (to_regrole('anon'), to_regrole('authenticated'))),
          0, 'Future public tables are not auto-granted to anon or authenticated');

-- ---------- Fixtures (as the migration owner) ----------
with c as (
  insert into public.privacy_complaints (user_id, subject, body)
  values (tests.id('student'), 'Data request', 'Please explain how my data is used.')
  returning id)
select tests.put('complaint', c.id) from c;

insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id, decision_at, body)
values ('business', tests.id('biz'),      'strike',  gen_random_uuid(), now(), 'Strike was unfair.'),
       ('business', tests.id('biz2'),     'case',    gen_random_uuid(), now(), 'Report was mistaken.'),
       ('partner',  tests.id('partner'),  'earning', gen_random_uuid(), now(), 'Earning held in error.');

-- ---------- Student ----------
select tests.as_user(tests.id('student'));
select is_empty('select 1 from public.privacy_complaints',
                'Student cannot read the privacy complaints register directly');
select throws_ok($$insert into public.privacy_complaints (subject, body) values ('x', 'y')$$,
                 '42501', null, 'Student cannot insert a privacy complaint directly (Edge Function only)');
select throws_ok(format($$insert into public.appeals (appellant_type, appellant_id, subject_type, subject_id,
                                                      decision_at, body)
                          values ('business', %L, 'strike', gen_random_uuid(), now(), 'x')$$, tests.id('biz')),
                 '42501', null, 'Clients cannot insert appeals directly (Edge Function only)');

-- ---------- Business appellants ----------
select tests.as_user(tests.id('owner'));
select is((select count(*)::int from public.appeals), 1, 'Owner sees only their own business''s appeal');
update public.appeals set status = 'overturned' where appellant_id = tests.id('biz');

select tests.as_user(tests.id('manager'));
select is((select count(*)::int from public.appeals), 1, 'Manager with the issues switch sees their business''s appeal');

select tests.as_user(tests.id('owner2'));
select is((select count(*)::int from public.appeals where appellant_id = tests.id('biz')), 0,
          'Another business cannot see the appeal');

select tests.as_owner();
select is((select status from public.appeals where appellant_id = tests.id('biz')), 'submitted',
          'Owner cannot decide their own appeal');

-- ---------- Partner appellant ----------
select tests.as_user(tests.id('partner_user'));
select is((select count(*)::int from public.appeals), 1, 'Partner member sees only their partner''s appeal');

-- ---------- Admins ----------
select tests.as_user(tests.id('admin'), 'aal1');
select is_empty('select 1 from public.privacy_complaints', 'Admin without MFA (aal1) sees no privacy complaints');

select tests.as_user(tests.id('admin'), 'aal2');
select is((select count(*)::int from public.privacy_complaints where id = tests.id('complaint')), 1,
          'Super admin with MFA sees the privacy complaints register');

select tests.as_user(tests.id('moderator'), 'aal2');
select is_empty('select 1 from public.privacy_complaints', 'Moderator cannot read privacy complaints');
select is((select count(*)::int from public.appeals), 3, 'Moderator with MFA sees every appeal for review');

select * from finish();
rollback;
