-- Imported from STUCO P1 database design, Part 6.
begin;
select plan(11);
select tests.make_world();
update public.businesses set loyalty_enabled = true where id = tests.id('biz');   -- C22 (also fix make_world)

-- Profile bootstrap and D06 (2 accounts per phone in 30 days).
select is((public.svc_profile_bootstrap(tests.new_user('a@x.test'), 'Ann', 'A', '2004-05-05', 'a@x.test',
           true, 'v1', false, 'BATHSKI', 'install-1') ->> 'created')::boolean, true, 'Bootstrap creates a profile');
select public.svc_profile_bootstrap(tests.new_user('b@x.test'), 'Ben', 'B', '2004-05-05', 'b@x.test', true, 'v1', false, null, 'install-1');
select throws_ok($$select public.svc_profile_bootstrap(tests.new_user('c@x.test'), 'Cat', 'C', '2004-05-05',
                  'c@x.test', true, 'v1', false, null, 'install-1')$$,
                 'P0001', 'device_signup_limit', 'Third account on the same phone is refused');
select is((select count(*)::int from public.referrals r join public.profiles p on p.id = r.user_id
           where p.login_email = 'a@x.test'), 1, 'Partner code creates a referral');

-- University verification start (0021: the field is `result`, Part 1 §4.5 / OQ-GAP-31).
select is(public.svc_start_uni_verification(tests.id('member'), 'm@sub.test.ac.uk') ->> 'result', 'code_sent',
          'Parent-domain match sends a code');
select is(public.svc_start_uni_verification(tests.id('member'), 'm@unknown.example') ->> 'result', 'unknown_domain',
          'Unknown domain is reported');

-- Staff devices: Free plan allows 1.
select public.svc_claim_device_link(tests.new_user(null),
         public.svc_create_device_link(tests.id('owner2'), tests.id('branch_other'), 'Till') ->> 'nonce');
select throws_ok(format($$select public.svc_claim_device_link(tests.new_user(null),
                   public.svc_create_device_link(%L, %L, 'Till 2') ->> 'nonce')$$, tests.id('owner2'), tests.id('branch_other')),
                 'P0001', 'plan_limit_devices', 'Free plan: second staff device refused');

-- Founding Partner places.
update public.cities set founding_partner_places = 1 where id = tests.id('city');   -- biz already uses it
-- 0021: places go on sale only once the HESA population is locked (Part 3 §10.1 step 3, D29).
update public.cities set student_population = 19000, student_population_source = 'HESA 2025/26',
                         student_population_locked_at = now() where id = tests.id('city');
select throws_ok(format('select public.svc_reserve_fp_place(%L, %L)', tests.id('owner2'), tests.id('biz2')),
                 'P0001', 'fp_sold_out', 'No place left → sold out');

-- Downgrade pauses all but one live offer and freezes cards.
select tests.make_offer('o2'); select tests.make_offer('o3');
insert into public.punch_cards (template_id, business_id, user_id) values (tests.id('card_tpl'), tests.id('biz'), tests.id('student'));
select private.downgrade_to_free(tests.id('biz'));
select is((select count(*)::int from public.offers where business_id = tests.id('biz') and status = 'live'), 1,
          'Downgrade keeps one live offer');
select is((select status::text from public.punch_cards where user_id = tests.id('student')), 'frozen', 'Cards frozen');

-- C22: FP with Loyalty off → no punch cards.
update public.businesses set plan = 'founding_partner', loyalty_enabled = false where id = tests.id('biz');
select is(private.loyalty_active(tests.id('biz')), false, 'Loyalty switch off disables punch cards for FP');

-- Affiliate click id format.
insert into public.affiliate_offers (brand_name, network, title, url_template, status, audience)
values ('Brand', 'awin', 'Online test offer', 'https://aff.test/?ref={click_id}', 'live', 'everyone');
select matches(public.svc_affiliate_click(tests.id('student'),
                 (select id from public.affiliate_offers limit 1), 'ios') ->> 'click_id',
               '^stc_[a-z2-7]{20}$', 'Click id has the expected format');

select * from finish();
rollback;
