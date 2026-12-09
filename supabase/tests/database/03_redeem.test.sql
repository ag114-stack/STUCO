-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(24);
select tests.make_world();
select tests.make_student('s2'); select tests.make_student('s3');

-- ---------- Success and idempotency ----------
select is((tests.swipe(tests.id('student'), tests.id('offer'), 'branch_a', 'idem-key-0000000001') ->> 'replayed')::boolean,
          false, 'First swipe succeeds');
select is((tests.swipe(tests.id('student'), tests.id('offer'), 'branch_a', 'idem-key-0000000001') ->> 'replayed')::boolean,
          true, 'Same idempotency key replays the same redemption');
select is((select count(*)::int from public.redemptions where user_id = tests.id('student')), 1,
          'Replay does not create a second redemption');
select is((select length(one_time_code) from public.redemptions where user_id = tests.id('student')), 4,
          'A 4-digit one-time code is issued');
select is((select count(*)::int from public.partner_earnings where kind = 'first_redemption'), 1,
          'First ever redemption by a referred, verified student earns the partner 5p');

-- ---------- Frequency and cooldown ----------
select throws_ok(format('select tests.swipe(%L, %L)', tests.id('student'), tests.id('offer')),
                 'P0001', 'cooldown', 'Second swipe within 5 minutes hits the cooldown');
select tests.make_offer('fv', p_frequency => 'first_visit');
select throws_ok(format('select tests.swipe(%L, %L)', tests.id('student'), tests.id('fv')),
                 'P0001', 'already_used', 'First-visit offer blocked after any earlier redemption at the business');

-- ---------- Audience and method ----------
select tests.make_offer('so', p_audience => 'students_only');
select throws_ok(format('select tests.swipe(%L, %L)', tests.id('member'), tests.id('so')),
                 'P0001', 'tier_locked', 'Member cannot redeem a students-only offer');
select tests.make_offer('scan_only', p_method => 'offer_scan');
select throws_ok(format('select tests.swipe(%L, %L)', tests.id('s2'), tests.id('scan_only')),
                 'P0001', 'swipe_not_allowed', 'Swipe refused on a staff_scan offer (rule R1, D11; 0022)');
select throws_ok(format('select tests.swipe(%L, %L, %L)', tests.id('s2'), tests.id('offer'), 'branch_other'),
                 'P0001', 'not_at_branch', 'Cannot redeem at a branch the offer is not valid at');

-- ---------- Location ----------
select throws_ok(format('select tests.swipe(%L, %L, %L, null, %L)', tests.id('s2'), tests.id('offer'), 'branch_a', 'too_far'),
                 'P0001', 'too_far', 'Too far from the branch');
update public.businesses set allow_unconfirmed_location = false where id = tests.id('biz');
select throws_ok(format('select tests.swipe(%L, %L, %L, null, %L)', tests.id('s2'), tests.id('offer'), 'branch_a', 'unconfirmed'),
                 'P0001', 'location_unconfirmed', 'Unconfirmed location refused when the business disallows it');
update public.businesses set allow_unconfirmed_location = true where id = tests.id('biz');
select is(tests.swipe(tests.id('s2'), tests.id('offer'), 'branch_a', null, 'unconfirmed') ->> 'geo_result',
          'unconfirmed', 'Unconfirmed location allowed and labelled when the business allows it');

-- ---------- Valid times ----------
select tests.make_offer('never');
update public.offers set valid_slots = '[{"days":[],"from":"00:00","to":"00:01"}]' where id = tests.id('never');
select throws_ok(format('select tests.swipe(%L, %L)', tests.id('s3'), tests.id('never')),
                 'P0001', 'outside_valid_times', 'Outside valid times');

-- ---------- First N (shared) and rollback on failure ----------
select tests.make_offer('lim2', p_qty => 2);
select tests.swipe(tests.id('student'), tests.id('lim2'));
select tests.swipe(tests.id('s2'), tests.id('lim2'));
select is((select status::text from public.offers where id = tests.id('lim2')), 'sold_out', 'Offer becomes sold out at N');
select throws_ok(format('select tests.swipe(%L, %L)', tests.id('s3'), tests.id('lim2')),
                 'P0001', 'sold_out', 'The (N+1)th student is refused');
select is((select redeemed_count from public.offers where id = tests.id('lim2')), 2,
          'A refused redemption leaves the counter unchanged');

-- ---------- Per-branch quantity ----------
select tests.make_offer('perbr', p_mode => 'per_branch', p_branch_qty => 1);
select tests.swipe(tests.id('student'), tests.id('perbr'), 'branch_a');
select throws_ok(format('select tests.swipe(%L, %L, %L)', tests.id('s2'), tests.id('perbr'), 'branch_a'),
                 'P0001', 'sold_out_branch', 'Branch A sold out after its quantity');
select lives_ok(format('select tests.swipe(%L, %L, %L)', tests.id('s2'), tests.id('perbr'), 'branch_b'),
                'Branch B still has stock');

-- ---------- Daily limit ----------
select tests.make_offer('daily1', p_daily => 1);
select tests.swipe(tests.id('student'), tests.id('daily1'));
select throws_ok(format('select tests.swipe(%L, %L)', tests.id('s2'), tests.id('daily1')),
                 'P0001', 'daily_limit', 'Whole-offer daily limit enforced');

-- ---------- reveal_code (method C) ----------
select tests.make_offer('till', p_method => 'till_code', p_frequency => 'daily');
select is((public.reveal_code(tests.id('s3'), tests.id('till'), tests.id('branch_a'), 'reveal-key-00000001') ->> 'counted')::boolean,
          true, 'First code reveal counts as a redemption');
select is((public.reveal_code(tests.id('s3'), tests.id('till'), tests.id('branch_a'), 'reveal-key-00000002') ->> 'counted')::boolean,
          false, 'Showing the code again the same day does not count again');
select is(public.reveal_code(tests.id('s3'), tests.id('till'), tests.id('branch_a'), 'reveal-key-00000003') ->> 'code',
          'STUCO10', 'The till code is returned');

-- ---------- Grants ----------
select tests.as_user(tests.id('student'));
select throws_ok(format('select public.redeem_offer(%L, %L, %L, %L, %L)', tests.id('student'), tests.id('offer'),
                        tests.id('branch_a'), 'swipe', 'client-direct-call-001'),
                 '42501', null, 'Clients cannot call redeem_offer directly');

select * from finish();
rollback;
