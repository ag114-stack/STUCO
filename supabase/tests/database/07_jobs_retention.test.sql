-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(13);
select tests.make_world();

-- Go live / end.
select tests.make_offer('sched', p_status => 'scheduled', p_starts => now() - interval '2 minutes');
select private.job_offers_go_live();
select is((select status::text from public.offers where id = tests.id('sched')), 'live', 'Scheduled offer goes live');
update public.offers set ends_at = now() - interval '1 minute' where id = tests.id('sched');
select private.job_offers_end();
select is((select status::text from public.offers where id = tests.id('sched')), 'ended', 'Offer ends after its end date');

-- Location samples purged after 24 h.
insert into private.location_samples (lat, lng, created_at) values (51.38, -2.36, now() - interval '25 hours');
select private.job_purge_ephemeral();
select is((select count(*)::int from private.location_samples), 0, 'Raw coordinates older than 24 h are deleted');

-- Verification expiry → Alumni.
update public.verifications set expires_at = now() - interval '1 day' where user_id = tests.id('student');
select private.job_verification_expiry();
select is((select tier::text from public.profiles where id = tests.id('student')), 'alumni', 'Expired student becomes Alumni');

-- Partner budget: held with no revenue, released once revenue exists.
insert into public.partner_earnings (partner_id, city_id, kind, amount_minor, hold_until)
values (tests.id('partner'), tests.id('city'), 'verification', 5, now() - interval '1 day');
select private.job_partner_hold_release();
select is((select held_reason from public.partner_earnings where kind = 'verification'), 'budget',
          'Earning held when the city has no partner budget');
insert into public.invoices (business_id, stripe_invoice_id, kind, status, amount_paid_minor, city_id, paid_at)
values (tests.id('biz'), 'in_test_1', 'subscription', 'paid', 9900, tests.id('city'), now());
select private.job_partner_hold_release();
select is((select status::text from public.partner_earnings where kind = 'verification'), 'available',
          'Earning released once 30% of city revenue covers it');

-- Partner sees own earnings only.
select tests.as_user(tests.id('partner_user'));
select is((select count(*)::int from public.partner_earnings), 1, 'Partner sees their own earnings');
select is_empty(format('select 1 from public.partners where id = %L', tests.id('partner2')), 'Partner cannot see another partner');
select tests.as_owner();

-- Anonymisation at 36 months.
insert into public.redemptions (user_id, offer_id, business_id, branch_id, method, local_date, created_at)
values (tests.id('member'), tests.id('offer'), tests.id('biz'), tests.id('branch_a'), 'swipe',
        current_date - 1200, now() - interval '37 months');
select private.job_retention();
select is((select count(*)::int from public.redemptions where created_at < now() - interval '36 months' and user_id is not null),
          0, 'Old redemptions are unlinked from the person');

-- Audit log is append-only.
select throws_ok('delete from public.audit_log', '42501', null, 'Audit log cannot be deleted outside the retention job');

-- Account deletion prep and cascade (C19).
select tests.swipe(tests.id('member'), tests.id('offer'));
insert into public.punch_cards (template_id, business_id, user_id) values (tests.id('card_tpl'), tests.id('biz'), tests.id('member'));
-- 0021: preparation re-checks state (AA:29), so the account must be pending deletion past the grace.
update public.profiles set status = 'pending_deletion', deletion_requested_at = now() - interval '8 days'
 where id = tests.id('member');
select public.svc_prepare_account_deletion(tests.id('member'));
delete from auth.users where id = tests.id('member');
select is((select count(*)::int from public.redemptions where user_id is null and created_at > now() - interval '1 day'), 1,
          'Redemption kept but unlinked after account deletion');
select is((select count(*)::int from public.punch_cards where user_id is null), 1, 'Punch card kept but unlinked (C19)');
select is((select count(*)::int from private.deletion_ledger), 1, 'Deletion recorded in the ledger');

select * from finish();
rollback;
