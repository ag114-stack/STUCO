-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(7);
select tests.make_world();
select tests.make_student('s2');
select tests.put('red', ((tests.swipe(tests.id('student'), tests.id('offer'))) ->> 'redemption_id')::uuid);

select tests.put('case', (public.create_report(tests.id('student'), 'store_refused', tests.id('offer'),
                          tests.id('branch_a'), tests.id('red')) ->> 'case_id')::uuid);
select is((public.create_report(tests.id('s2'), 'store_refused', tests.id('offer'), tests.id('branch_a')) ->> 'attached')::boolean,
          true, 'A second report on the same offer and branch joins the case');
select is((select priority::text || ':' || report_count from public.cases where id = tests.id('case')), 'high:2',
          '"Store refused" is high priority; count is 2');

select tests.as_user(tests.id('owner2'));
select is_empty('select 1 from public.cases', 'Another business cannot see the case');
select tests.as_user(tests.id('manager'));
select is(public.case_business_reply(tests.id('case'), 'Sorry, staff retrained.', true) ->> 'ok', 'true',
          'Branch manager can reply in the Issues inbox');
select tests.as_user(tests.id('student'));
select is_empty($$select 1 from public.case_messages where author_type = 'business'$$,
                'Student does not see the business-only thread');

select tests.as_user(tests.id('moderator'), 'aal2');
select is((public.admin_resolve_case(tests.id('case'), 'business_fixed', true,
            jsonb_build_object('give_back', jsonb_build_array(tests.id('red')))) ->> 'given_back')::int,
          1, 'Resolving can give the offer back');
select tests.as_owner();
select isnt((select reversed_at from public.redemptions where id = tests.id('red')), null, 'Redemption reversed');

select * from finish();
rollback;
