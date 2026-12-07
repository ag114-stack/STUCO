-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(14);
select tests.make_world();

-- Staff device adds 2 stamps.
select is(jsonb_array_length(public.add_stamps(tests.id('student'), tests.id('card_tpl'), 2, tests.id('branch_a'),
            tests.id('staff_device'), tests.id('staff_auth'), '11111111-1111-1111-1111-111111111111') -> 'cards'),
          1, 'Two stamps create one active card');
select is((select stamps_count from public.punch_cards where user_id = tests.id('student')), 2::smallint, 'Card has 2 stamps');

-- Replay with the same action id does nothing.
select is((public.add_stamps(tests.id('student'), tests.id('card_tpl'), 2, tests.id('branch_a'),
            tests.id('staff_device'), tests.id('staff_auth'), '11111111-1111-1111-1111-111111111111') ->> 'replayed')::boolean,
          true, 'Same action id is idempotent');

select throws_ok(format('select public.add_stamps(%L, %L, 4, %L, %L, %L, gen_random_uuid())', tests.id('student'),
                        tests.id('card_tpl'), tests.id('branch_a'), tests.id('staff_device'), tests.id('staff_auth')),
                 'P0001', 'too_many_stamps', 'More than 3 stamps per scan refused');
select throws_ok(format('select public.add_stamps(%L, %L, 1, %L, %L, %L, gen_random_uuid())', tests.id('student'),
                        tests.id('card_tpl'), tests.id('branch_b'), tests.id('staff_device'), tests.id('staff_auth')),
                 'P0001', 'device_not_linked', 'A device cannot stamp at a different branch');

-- Overflow: 2 + 3 = 5 → card 1 full, no overflow; then +2 → new active card.
select public.add_stamps(tests.id('student'), tests.id('card_tpl'), 3, tests.id('branch_a'),
         tests.id('staff_device'), tests.id('staff_auth'), '22222222-2222-2222-2222-222222222222');
select is((select status::text from public.punch_cards where user_id = tests.id('student') order by started_at limit 1),
          'reward_ready', 'Card becomes reward ready at 5 stamps');
select public.add_stamps(tests.id('student'), tests.id('card_tpl'), 2, tests.id('branch_a'),
         tests.id('staff_device'), tests.id('staff_auth'), '33333333-3333-3333-3333-333333333333');
select is((select count(*)::int from public.punch_cards where user_id = tests.id('student') and status = 'active'), 1,
          'Extra stamps start a new active card');

-- Undo the newest action (C18-safe): overflow card removed.
select public.undo_action('33333333-3333-3333-3333-333333333333', tests.id('staff_auth'), tests.id('staff_device'));
select is((select count(*)::int from public.punch_cards where user_id = tests.id('student')), 1,
          'Undo removes the overflow card it created');
-- Undo the action that filled the card: back to 2 stamps, active.
select public.undo_action('22222222-2222-2222-2222-222222222222', tests.id('staff_auth'), tests.id('staff_device'));
select is((select status::text || ':' || stamps_count from public.punch_cards where user_id = tests.id('student')),
          'active:2', 'Undo puts the card back to active with 2 stamps');

-- Undo window.
update public.stamps set created_at = now() - interval '10 minutes'
 where action_id = '11111111-1111-1111-1111-111111111111';
select throws_ok($$select public.undo_action('11111111-1111-1111-1111-111111111111', tests.id('staff_auth'), tests.id('staff_device'))$$,
                 'P0001', 'undo_window_passed', 'Undo refused after the window');

-- Reward redemption.
select public.add_stamps(tests.id('student'), tests.id('card_tpl'), 3, tests.id('branch_a'),
         tests.id('staff_device'), tests.id('staff_auth'), gen_random_uuid());
select is(public.redeem_reward((select id from public.punch_cards where user_id = tests.id('student') and status = 'reward_ready'),
            tests.id('branch_a'), tests.id('staff_device'), tests.id('staff_auth')) ->> 'replayed',
          'false', 'Staff can redeem a full card');

-- Undo a redemption gives the unit back (C16).
select tests.make_offer('lim1', p_qty => 1);
select public.undo_action(((tests.swipe(tests.id('student'), tests.id('lim1'))) ->> 'redemption_id')::uuid,
                          tests.id('owner'));
select is((select status::text || ':' || redeemed_count from public.offers where id = tests.id('lim1')), 'live:0',
          'Undoing the only redemption reopens a sold-out offer');

-- Loyalty off on the Free plan.
update public.businesses set plan = 'free', founding_partner = false where id = tests.id('biz');
select throws_ok(format('select public.add_stamps(%L, %L, 1, %L, %L, %L, gen_random_uuid())', tests.id('student'),
                        tests.id('card_tpl'), tests.id('branch_a'), tests.id('staff_device'), tests.id('staff_auth')),
                 'P0001', 'loyalty_off', 'No stamps without Founding Partner or Loyalty');

-- Revoked device.
update public.businesses set plan = 'founding_partner' where id = tests.id('biz');
update public.staff_devices set revoked_at = now() where id = tests.id('staff_device');
select throws_ok(format('select public.add_stamps(%L, %L, 1, %L, %L, %L, gen_random_uuid())', tests.id('student'),
                        tests.id('card_tpl'), tests.id('branch_a'), tests.id('staff_device'), tests.id('staff_auth')),
                 'P0001', 'device_not_linked', 'A revoked device cannot stamp');

select * from finish();
rollback;
