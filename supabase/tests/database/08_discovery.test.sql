-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(5);
select tests.make_world();
select tests.make_offer('so', p_audience => 'students_only');

select tests.as_anon();
select ok(public.compute_feed(51.3811, -2.3590) -> 'offers' @> jsonb_build_array(jsonb_build_object('id', tests.id('offer'))),
          'Guest feed near Branch A includes the live offer');
select ok(public.compute_feed(51.3811, -2.3590) -> 'offers' @> jsonb_build_array(jsonb_build_object('id', tests.id('so'), 'locked', true)),
          'Guests see student offers as locked');

select tests.as_user(tests.id('member'));     -- said "not a student"
select ok(not (public.compute_feed(51.3811, -2.3590) -> 'offers' @> jsonb_build_array(jsonb_build_object('id', tests.id('so')))),
          'Student-only offers are hidden from non-students by default');

select tests.as_anon();
select ok(public.search_offers('cafe', 51.3811, -2.3590) -> 'results' @> jsonb_build_array(jsonb_build_object('id', tests.id('offer'))),
          '"cafe" finds "Café Test" (accent-insensitive)');
select is(jsonb_array_length(public.compute_feed(10.0, 10.0) -> 'offers'), 0, 'Nothing returned far from any branch');

select * from finish();
rollback;
