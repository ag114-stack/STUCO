-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(22);
select tests.make_world();
select tests.make_offer('draft_both', p_status => 'draft');                 -- spans A and B
select tests.make_offer('draft_a', p_status => 'draft', p_branches => array['branch_a']);
select tests.swipe(tests.id('student'), tests.id('offer'));                 -- one redemption at A

-- ---------- Guest ----------
select tests.as_anon();
select isnt_empty('select 1 from public.v_public_offers', 'Guest sees live offers through the public view');
select throws_ok('select 1 from public.profiles', '42501', null, 'Guest cannot read profiles');
select throws_ok('select 1 from public.offers', '42501', null, 'Guest cannot read the offers table directly');

-- ---------- Student ----------
select tests.as_user(tests.id('student'));
select is((select count(*)::int from public.profiles), 1, 'Student sees only their own profile');
select throws_ok($$update public.profiles set tier = 'alumni' where id = auth.uid()$$,
                 '42501', null, 'Student cannot change their own tier');
select lives_ok($$update public.profiles set first_name = 'Sam' where id = auth.uid()$$,
                'Student can edit allowed profile fields');
select throws_ok(format($$insert into public.redemptions (offer_id, business_id, method, local_date)
                          values (%L, %L, 'swipe', current_date)$$, tests.id('offer'), tests.id('biz')),
                 '42501', null, 'Student cannot insert redemptions');
select is((select count(*)::int from public.redemptions), 1, 'Student sees their own redemption');
select is_empty('select 1 from public.offers', 'Student cannot read the offers table (uses views/RPCs)');

-- ---------- Member ----------
select tests.as_user(tests.id('member'));
select is_empty('select 1 from public.redemptions', 'Member does not see other people''s redemptions');

-- ---------- Owner ----------
select tests.as_user(tests.id('owner'));
select is((select count(*)::int from public.branches where business_id = tests.id('biz')), 2, 'Owner sees both branches');
select is_empty(format('select 1 from public.businesses where id = %L', tests.id('biz2')), 'Owner cannot see another business');
select throws_ok(format($$update public.businesses set plan = 'pro' where id = %L$$, tests.id('biz')),
                 '42501', null, 'Owner cannot change their own plan');

-- ---------- Manager (Branch A only) ----------
select tests.as_user(tests.id('manager'));
select isnt_empty(format('select 1 from public.offers where id = %L', tests.id('draft_both')),
                  'Manager can see an offer that touches their branch');
update public.offers set title = 'Changed by manager' where id = tests.id('draft_both');
select tests.as_owner();
select isnt((select title from public.offers where id = tests.id('draft_both')), 'Changed by manager',
            'Manager cannot edit an offer that also covers Branch B ("Managed by owner")');
select tests.as_user(tests.id('manager'));
select lives_ok(format($$update public.offers set title = 'Manager edit OK' where id = %L$$, tests.id('draft_a')),
                'Manager can edit a draft limited to their branch');
update public.branches set phone = '+440000' where id = tests.id('branch_b');
select tests.as_owner();
select is((select phone from public.branches where id = tests.id('branch_b')), null,
          'Manager cannot edit a branch outside their scope');

-- ---------- Staff device ----------
select tests.as_user(tests.id('staff_auth'));
select is((select count(*)::int from public.branches), 1, 'Staff device sees only its own branch');
select is((select count(*)::int from public.redemptions), 0, 'Staff device sees only its own scans (none yet)');

-- ---------- Admin: MFA required ----------
select tests.as_user(tests.id('admin'), 'aal1');
select is_empty('select 1 from public.settings', 'Admin without MFA (aal1) sees no settings');
select tests.as_user(tests.id('admin'), 'aal2');
select isnt_empty('select 1 from public.settings', 'Admin with MFA (aal2) can read settings');
select tests.as_user(tests.id('moderator'), 'aal2');
update public.settings set value = '99' where key = 'account.min_age';
select tests.as_owner();
select is((select value from public.settings where key = 'account.min_age'), '16'::jsonb,
          'Moderator cannot change settings');

select * from finish();
rollback;
