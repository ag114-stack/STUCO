-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(12);
select tests.make_world();

-- Owner creates a draft through RLS and submits it.
select tests.as_user(tests.id('owner'));
insert into public.offers (business_id, title, description, image_url, terms, check_method, created_by)
values (tests.id('biz'), 'Owner draft offer', 'Description that is long enough.', 'https://img.test/x.jpg',
        'Terms.', 'swipe', auth.uid());
select tests.as_owner();
select tests.put('new_offer', (select id from public.offers where title = 'Owner draft offer'));
insert into public.offer_branches (offer_id, branch_id) values (tests.id('new_offer'), tests.id('branch_a'));

select tests.as_user(tests.id('owner'));
select is(public.submit_offer(tests.id('new_offer')) ->> 'status', 'pending_review', 'Owner submission goes to STUCO review');

-- Free plan limit (world offer is already live).
select tests.as_owner();
update public.businesses set plan = 'free', founding_partner = false where id = tests.id('biz');
select tests.make_offer('second', p_status => 'draft');
select tests.as_user(tests.id('owner'));
select throws_ok(format('select public.submit_offer(%L)', tests.id('second')), 'P0001', 'plan_limit',
                 'Free plan allows one live offer');

-- Moderation needs aal2.
select tests.as_user(tests.id('moderator'), 'aal1');
select throws_ok(format($$select public.admin_moderate('offer', %L, 'approve')$$, tests.id('new_offer')),
                 'P0001', 'not_allowed', 'Moderator without MFA cannot moderate');
select tests.as_user(tests.id('moderator'), 'aal2');
select is(public.admin_moderate('offer', tests.id('new_offer'), 'approve') ->> 'status', 'live', 'Approve makes the offer live');

-- Admin edit creates a version and flags the business.
select is((public.admin_edit_content('offer', tests.id('new_offer'),
            (select version from public.offers where id = tests.id('new_offer')),
            '{"title":"Edited by STUCO admin"}', 'Typo fix', 'major') ->> 'version')::int > 1,
          true, 'Admin edit bumps the version');
select tests.as_owner();
select is((select source::text from public.content_versions where entity = 'offer' and entity_id = tests.id('new_offer')
           order by version desc limit 1), 'admin', 'Version recorded with source admin');
select is((select edited_by_stuco from public.offers where id = tests.id('new_offer')), true, 'Offer marked edited by STUCO');

select tests.as_user(tests.id('moderator'), 'aal2');
select throws_ok(format($$select public.admin_edit_content('offer', %L, 1, '{"title":"Stale edit attempt"}', 'x', 'minor')$$,
                        tests.id('new_offer')), 'P0001', 'version_conflict', 'Stale version is rejected');

-- Live edit: title goes to pending, live title unchanged.
select tests.as_user(tests.id('owner'));
select public.submit_live_edit(tests.id('new_offer'), '{"title":"Business wants a new title"}', null);
select tests.as_owner();
select is((select pending_changes ->> 'title' from public.offers where id = tests.id('new_offer')),
          'Business wants a new title', 'Live text edit waits in pending changes');

-- STUCO pause cannot be resumed by the business.
select tests.as_user(tests.id('moderator'), 'aal2');
select public.admin_moderate('offer', tests.id('new_offer'), 'pause', 'Investigating');
select tests.as_user(tests.id('owner'));
select throws_ok(format('select public.set_offer_paused(%L, false)', tests.id('new_offer')),
                 'P0001', 'paused_by_stuco', 'Business cannot resume a STUCO pause');

-- Strike rule: 3 upheld strikes in 30 days auto-pause the offer.
select tests.as_owner();
insert into public.strikes (business_id, offer_id, reason)
select tests.id('biz'), tests.id('offer'), 'test' from generate_series(1, 3);
select is((private.apply_strike_rules(tests.id('biz'), tests.id('offer')) ->> 'offer_paused')::boolean, true,
          'Three strikes pause the offer');
select is((select paused_by from public.offers where id = tests.id('offer')), 'system', 'Paused by the system');

select * from finish();
rollback;
