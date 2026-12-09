-- Stage C (legal and product update): geofence boundaries (OQ-IMP-05), D31 reward honour
-- window (BA-13), account closure, last-owner guard, D36 partner 18+ gate (PTR-14),
-- D38a referral decoupling (INF-47), D39 budget queue expiry (INF-48) and the D29 population lock.
begin;
select plan(44);
select tests.make_world();

-- ============================================================
-- Geofence (SC-2-2a/b/c against svc_geofence_result; Branch A radius 15 m)
-- Rule: confirmed if accuracy <= 50 m, not mocked and distance <= radius + min(accuracy, 20 m);
-- otherwise unconfirmed if distance <= radius + min(accuracy, 200 m); else too_far.
-- Points are projected due north on the spheroid. 2a sits 1 mm inside the inclusive 25 m
-- limit so floating-point noise in the projection round trip cannot flip the result.
-- ============================================================
select is((select g.result || ':' || g.distance_m
           from (select extensions.st_project(b.location, 24.999::float8, 0::float8) as p
                 from public.branches b where b.id = tests.id('branch_a')) x
           cross join lateral public.svc_geofence_result(tests.id('branch_a'),
                        extensions.st_y(x.p::extensions.geometry), extensions.st_x(x.p::extensions.geometry), 10, false) g),
          'confirmed:25.0', 'SC-2-2a: 25 m at 10 m accuracy, 15 m radius → confirmed (limit 25 m, inclusive)');
select is((select g.result || ':' || g.distance_m
           from (select extensions.st_project(b.location, 26::float8, 0::float8) as p
                 from public.branches b where b.id = tests.id('branch_a')) x
           cross join lateral public.svc_geofence_result(tests.id('branch_a'),
                        extensions.st_y(x.p::extensions.geometry), extensions.st_x(x.p::extensions.geometry), 10, false) g),
          'too_far:26.0', 'SC-2-2b: 26 m at 10 m accuracy → too far (unconfirmed limit is also 25 m)');
select is((select g.result || ':' || g.distance_m
           from (select extensions.st_project(b.location, 36::float8, 0::float8) as p
                 from public.branches b where b.id = tests.id('branch_a')) x
           cross join lateral public.svc_geofence_result(tests.id('branch_a'),
                        extensions.st_y(x.p::extensions.geometry), extensions.st_x(x.p::extensions.geometry), 25, false) g),
          'unconfirmed:36.0', 'SC-2-2c: 36 m at 25 m accuracy → unconfirmed (36 > 35 confirmed limit, <= 40)');

-- ============================================================
-- D31 / BA-13: Loyalty OFF freezes cards; full cards are honoured for 30 days
-- ============================================================
with c as (insert into public.punch_cards (template_id, business_id, user_id, stamps_count, status, reward_ready_at)
           values (tests.id('card_tpl'), tests.id('biz'), tests.id('student'), 5, 'reward_ready', now()) returning id)
select tests.put('c1', id) from c;
with c as (insert into public.punch_cards (template_id, business_id, user_id, stamps_count, status, reward_ready_at)
           values (tests.id('card_tpl'), tests.id('biz'), tests.id('member'), 5, 'reward_ready', now()) returning id)
select tests.put('c2', id) from c;
with c as (insert into public.punch_cards (template_id, business_id, user_id, stamps_count, status, reward_ready_at)
           values (tests.id('card_tpl'), tests.id('biz'), tests.id('student'), 5, 'reward_ready', now()) returning id)
select tests.put('c3', id) from c;
with c as (insert into public.punch_cards (template_id, business_id, user_id, stamps_count)
           values (tests.id('card_tpl'), tests.id('biz'), tests.id('member'), 2) returning id)
select tests.put('c_active', id) from c;

update public.businesses set loyalty_enabled = false where id = tests.id('biz');
select private.freeze_cards(tests.id('biz'));

select is((select reward_grace_until from public.punch_cards where id = tests.id('c1')), now() + interval '30 days',
          'Freezing a reward_ready card sets a 30-day honour window');
select is((select status::text || ':' || coalesce(reward_grace_until::text, 'none')
           from public.punch_cards where id = tests.id('c_active')),
          'frozen:none', 'An incomplete card freezes without an honour window');
select is(jsonb_array_length(private.scan_options(tests.id('student'), tests.id('branch_a'), null) -> 'grace_rewards'), 2,
          'Staff scan screen lists the frozen rewards still to be honoured');

select is(public.redeem_reward(tests.id('c1'), tests.id('branch_a'), tests.id('staff_device'), tests.id('staff_auth')) ->> 'replayed',
          'false', 'Staff can redeem a frozen full card during the honour window, with Loyalty off');
select is((select status::text || ':' || coalesce(reward_grace_until::text, 'none') || ':' || coalesce(status_before_freeze::text, 'none')
           from public.punch_cards where id = tests.id('c1')),
          'completed:none:none', 'Redeemed grace card is completed and leaves the frozen state');

update public.punch_cards set reward_grace_until = now() - interval '1 second' where id = tests.id('c2');
select throws_ok(format('select public.redeem_reward(%L, %L, %L, %L)', tests.id('c2'), tests.id('branch_a'),
                        tests.id('staff_device'), tests.id('staff_auth')),
                 'P0001', 'no_reward', 'A frozen reward cannot be redeemed after the honour window');

update public.businesses set deleted_at = now() where id = tests.id('biz');
select throws_ok(format('select public.redeem_reward(%L, %L, %L, %L)', tests.id('c3'), tests.id('branch_a'),
                        tests.id('staff_device'), tests.id('staff_auth')),
                 'P0001', 'business_inactive', 'The honour window does not survive business closure');
update public.businesses set deleted_at = null where id = tests.id('biz');

update public.businesses set loyalty_enabled = true where id = tests.id('biz');
select private.unfreeze_cards(tests.id('biz'));
select is((select status::text || ':' || coalesce(reward_grace_until::text, 'none') from public.punch_cards where id = tests.id('c3')),
          'reward_ready:none', 'Loyalty back on restores the full card and clears the honour window');

-- ============================================================
-- D38a: the second 5p only within 12 months of sign-up
-- ============================================================
update public.referrals set signed_up_at = now() - interval '13 months', first_redemption_at = now()
 where user_id = tests.id('student');
select private.accrue_partner_earning(tests.id('student'), 'first_redemption');
select is((select count(*)::int from public.partner_earnings e join public.referrals r on r.id = e.referral_id
           where r.user_id = tests.id('student') and e.kind = 'first_redemption'),
          0, 'First redemption more than 12 months after sign-up earns nothing');
update public.referrals set signed_up_at = now() - interval '11 months' where user_id = tests.id('student');
select private.accrue_partner_earning(tests.id('student'), 'first_redemption');
select is((select count(*)::int from public.partner_earnings e join public.referrals r on r.id = e.referral_id
           where r.user_id = tests.id('student') and e.kind = 'first_redemption'),
          1, 'First redemption within 12 months of sign-up earns the second 5p');

-- ============================================================
-- D38a: one referral per student, recorded once
-- ============================================================
select tests.put('ref_user', tests.new_user('ref@x.test'));
select public.svc_profile_bootstrap(tests.id('ref_user'), 'Rae', 'R', '2004-05-05', 'ref@x.test',
                                    true, 'v1', false, 'BATHSKI');
select isnt((select referral_recorded_at from public.profiles where id = tests.id('ref_user')), null,
            'Referral attach stamps referral_recorded_at');
select is(public.svc_profile_bootstrap(tests.id('ref_user'), 'Rae', 'R', '2004-05-05', 'ref@x.test',
                                       true, 'v1', false, 'OTHERSOC') ->> 'created',
          'false', 'Bootstrap is idempotent for an existing profile');
select is((select string_agg(pt.code::text, ',') from public.referrals r join public.partners pt on pt.id = r.partner_id
           where r.user_id = tests.id('ref_user')),
          'BATHSKI', 'A second referral code is never added');

-- ============================================================
-- INF-47: private.job_partner_referral_decouple()
-- ============================================================
select tests.make_student('d1', true);
select tests.make_student('d2', true);
select tests.make_student('d3', true);
update public.profiles set partner_id = tests.id('partner') where id in (tests.id('d1'), tests.id('d2'), tests.id('d3'));
with r as (insert into public.referrals (partner_id, user_id, city_id, signed_up_at, verified_at)
           values (tests.id('partner'), tests.id('d1'), tests.id('city'), now() - interval '13 months', now() - interval '13 months')
           returning id)
select tests.put('ref_d1', id) from r;
with r as (insert into public.referrals (partner_id, user_id, city_id, verified_at, first_redemption_at)
           values (tests.id('partner'), tests.id('d2'), tests.id('city'), now() - interval '2 months', now() - interval '2 months')
           returning id)
select tests.put('ref_d2', id) from r;
with r as (insert into public.referrals (partner_id, user_id, city_id, verified_at)
           values (tests.id('partner'), tests.id('d3'), tests.id('city'), now()) returning id)
select tests.put('ref_d3', id) from r;
insert into public.partner_earnings (partner_id, referral_id, city_id, kind, amount_minor, status) values
  (tests.id('partner'), tests.id('ref_d2'), tests.id('city'), 'verification',     5, 'paid'),
  (tests.id('partner'), tests.id('ref_d2'), tests.id('city'), 'first_redemption', 5, 'available'),
  (tests.id('partner'), tests.id('ref_d3'), tests.id('city'), 'verification',     5, 'pending');

select private.job_partner_referral_decouple();
select is((select count(*)::int from public.referrals
           where id in (tests.id('ref_d1'), tests.id('ref_d2')) and user_id is null and decoupled_at is not null),
          2, 'Referrals past 12 months or with both milestones settled are decoupled');
select is((select count(*)::int from public.profiles
           where id in (tests.id('d1'), tests.id('d2')) and partner_id is null),
          2, 'Decoupled students lose their profiles.partner_id link');
select is((select user_id from public.referrals where id = tests.id('ref_d3')), tests.id('d3'),
          'A referral with an unsettled milestone stays linked');
select is((select count(*)::int from public.partner_earnings where referral_id = tests.id('ref_d2')), 2,
          'Payout records survive decoupling');

-- ============================================================
-- INF-48: private.job_partner_budget_expiry()
-- ============================================================
with e as (insert into public.partner_earnings (partner_id, city_id, kind, amount_minor, status, held_reason, hold_until)
           values (tests.id('partner2'), tests.id('city'), 'adjustment', 5, 'held', 'budget', now() - interval '13 months')
           returning id)
select tests.put('earn_old', id) from e;
with e as (insert into public.partner_earnings (partner_id, city_id, kind, amount_minor, status, held_reason, hold_until)
           values (tests.id('partner2'), tests.id('city'), 'adjustment', 5, 'held', 'budget', now() - interval '1 month')
           returning id)
select tests.put('earn_new', id) from e;

-- 0022: INF-48 is P1b and the job no-ops while its flag is off; switch it on for this
-- transaction (rolled back at the end) to keep asserting the conversion itself.
update public.feature_flags set enabled = true where key = 'partner_budget_expiry';
select private.job_partner_budget_expiry();
select is((select status::text || ':' || (converted_at is not null) from public.partner_earnings where id = tests.id('earn_old')),
          'expired_converted:true', 'Budget-queued cash older than 12 months expires and converts');
select is((select status::text from public.partner_earnings where id = tests.id('earn_new')), 'held',
          'Recently queued cash stays queued');
select is((select priority_noncash_reward from public.partners where id = tests.id('partner2')), true,
          'The partner gets priority non-cash reward eligibility');

-- ============================================================
-- D36 / PTR-14: partner 18+ confirmation
-- ============================================================
select throws_ok(format('select public.svc_partner_apply(null, %L, %L, null, %L, %L, %L)',
                        'Rowing Club', 'society', tests.id('city'), 'ROWING', 'row@example.test'),
                 'P0001', 'age_confirmation_required', 'Partner application without 18+ confirmation is refused');
select public.svc_partner_apply(null, 'Rowing Club', 'society', null, tests.id('city'), 'ROWING', 'row@example.test',
                                p_age_18_confirmed => true);
select is((select age_18_confirmed from public.partners where code = 'ROWING'), true,
          'Confirmed 18+ application is stored');

-- ============================================================
-- Last-owner guard (private.is_last_owner / assert_not_last_owner)
-- ============================================================
select throws_ok(format('select public.svc_prepare_account_deletion(%L)', tests.id('owner')),
                 'P0001', 'last_owner', 'The only owner cannot be deleted (prepare)');
select throws_ok(format('select public.svc_request_account_deletion(%L)', tests.id('owner2')),
                 'P0001', 'last_owner', 'The only owner cannot request deletion');
select ok(not private.is_last_owner(tests.id('manager')), 'A manager is never the last owner');
select tests.put('coowner', tests.new_user('co@example.test'));
insert into public.business_users (user_id, full_name, email) values (tests.id('coowner'), 'Cora Owner', 'co@example.test');
insert into public.team_members (business_id, user_id, role, all_branches, accepted_at)
values (tests.id('biz'), tests.id('coowner'), 'owner', true, now());
select ok(not private.is_last_owner(tests.id('owner')), 'With a second owner the first is no longer the last owner');

-- ============================================================
-- svc_close_business (Business 2)
-- ============================================================
with t as (insert into public.punch_card_templates (business_id, title, stamps_required, reward_text, audience, status)
           values (tests.id('biz2'), 'Tea card', 5, 'Free tea', 'everyone', 'live') returning id)
select tests.put('tpl2', id) from t;
with c as (insert into public.punch_cards (template_id, business_id, user_id, stamps_count, status, reward_ready_at)
           values (tests.id('tpl2'), tests.id('biz2'), tests.id('student'), 5, 'reward_ready', now()) returning id)
select tests.put('c_biz2', id) from c;
select tests.make_offer('o_biz2', p_branches => array['branch_other'], p_business => 'biz2');
select tests.put('staff2_auth', tests.new_user(null));
with d as (insert into public.staff_devices (auth_user_id, business_id, branch_id, name)
           values (tests.id('staff2_auth'), tests.id('biz2'), tests.id('branch_other'), 'Till') returning id)
select tests.put('staff2_device', id) from d;
insert into public.subscriptions (business_id, stripe_subscription_id, plan, status, discount_pct)
values (tests.id('biz2'), 'sub_test_close', 'pro', 'active', 30);

select throws_ok(format('select public.svc_close_business(%L, %L)', tests.id('manager'), tests.id('biz2')),
                 'P0001', 'not_allowed', 'Only an owner or admin can close a business');
select is((select (x.r ->> 'replayed') || ':' || (x.r -> 'stripe_subscription_ids' ->> 0)
           from (select public.svc_close_business(tests.id('owner2'), tests.id('biz2')) as r) x),
          'false:sub_test_close', 'Owner closes the business; live Stripe subscriptions returned for cancellation');
select is((select (deleted_at is not null)::text || ':' || founding_partner_discount_pct from public.businesses
           where id = tests.id('biz2')),
          'true:0', 'Closed business is soft-deleted with no lifetime discount');
select is((select status::text from public.offers where id = tests.id('o_biz2')), 'ended', 'Running offers end on closure');
select is((select status::text || ':' || coalesce(reward_grace_until::text, 'none') from public.punch_cards
           where id = tests.id('c_biz2')),
          'expired:none', 'Stamps and unclaimed rewards expire immediately on closure');
select isnt((select revoked_at from public.staff_devices where id = tests.id('staff2_device')), null,
            'Staff devices are revoked on closure');
select is((select discount_pct from public.subscriptions where stripe_subscription_id = 'sub_test_close'), 0::smallint,
          'Subscription discount ends permanently on closure');
select is((select count(*)::int from public.audit_log where action = 'business.close' and entity_id = tests.id('biz2')::text),
          1, 'Closure is audited');
select is(public.svc_close_business(tests.id('owner2'), tests.id('biz2')) ->> 'replayed', 'true',
          'Closing twice is idempotent');
select ok(not private.is_last_owner(tests.id('owner2')), 'An owner of a closed business is no longer a last owner');

-- ============================================================
-- D29: the HESA student population is locked before Founding Partner sales
-- ============================================================
select throws_ok(format($$update public.cities set student_population_locked_at = now() where id = %L$$, tests.id('city')),
                 '23514', null, 'Locking needs a figure and its HESA citation');
update public.cities
   set student_population = 19000, student_population_source = 'HESA 2025/26', student_population_locked_at = now()
 where id = tests.id('city');
select throws_ok(format($$update public.cities set student_population = 25000 where id = %L$$, tests.id('city')),
                 'P0001', 'population_locked', 'A locked student population cannot be changed');
select throws_ok(format($$update public.cities set student_population_source = 'HESA 2026/27' where id = %L$$, tests.id('city')),
                 'P0001', 'population_locked', 'A locked population citation cannot be changed');
select throws_ok(format($$update public.cities set student_population_locked_at = null where id = %L$$, tests.id('city')),
                 'P0001', 'population_locked', 'The population lock cannot be cleared');
select lives_ok(format($$update public.cities set guarantee_deadline = now() + interval '6 months' where id = %L$$, tests.id('city')),
                'Other city fields stay editable after the lock');

select * from finish();
rollback;
