-- Stage C privacy fixes: redacted audit of privacy complaints (D50 / D58, ADM-73),
-- guest and signed-in waitlist launch-alert consent (F29, PECR), server-stamped profile columns
-- (D38a, D59) and privacy complaints in the subject access export (INF-20, INF-46).
begin;
select plan(18);
select tests.make_world();

-- ============================================================
-- D50 / D58: audit_log keeps ids, status and dates, never complaint text or contact details
-- ============================================================
with pc as (insert into public.privacy_complaints (user_id, email, subject, body)
            values (tests.id('student'), 'complainant@example.test', 'Subject text', 'secret-body-text')
            returning id)
select tests.put('pc1', id) from pc;

select is((select after ->> 'body' from public.audit_log
           where entity = 'public.privacy_complaints' and entity_id = tests.id('pc1')::text and action = 'insert'),
          '[redacted]', 'Complaint body is redacted in the insert audit row');
select is((select after ->> 'email' from public.audit_log
           where entity = 'public.privacy_complaints' and entity_id = tests.id('pc1')::text and action = 'insert'),
          '[redacted]', 'Complainant email is redacted in the insert audit row');
select is((select after ->> 'status' from public.audit_log
           where entity = 'public.privacy_complaints' and entity_id = tests.id('pc1')::text and action = 'insert'),
          'received', 'Complaint status is still audited');

update public.privacy_complaints
   set status = 'resolved', outcome = 'secret-outcome-text', resolved_at = now()
 where id = tests.id('pc1');
select is((select after ->> 'outcome' from public.audit_log
           where entity = 'public.privacy_complaints' and entity_id = tests.id('pc1')::text and action = 'update'),
          '[redacted]', 'Written outcome is redacted in the update audit row');

delete from public.privacy_complaints where id = tests.id('pc1');
select is((select count(*)::int from public.audit_log
           where entity = 'public.privacy_complaints'
             and (coalesce(before::text, '') ~ 'secret-|complainant@' or coalesce(after::text, '') ~ 'secret-|complainant@')),
          0, 'No audit row (insert, update or delete) holds complaint text or the email');

-- ============================================================
-- F29 / Flow 27: guest (email-only) launch-alert opt-ins are logged in consent_records
-- ============================================================
with w as (insert into public.waitlist (email, city_name) values ('guest@example.test', 'Exeter') returning id)
select tests.put('wl_guest', id) from w;

select is(private.waitlist_alert_opted_in(tests.id('wl_guest')), false,
          'Joining the waitlist without ticking the box is not an opt-in');
select lives_ok(format($$insert into public.consent_records (user_id, waitlist_id, document, version, granted, source)
                         values (null, %L, 'waitlist', 'v1', true, 'web')$$, tests.id('wl_guest')),
                'A guest waitlist opt-in can be recorded without a user');
select is(private.waitlist_alert_opted_in(tests.id('wl_guest')), true, 'Guest opt-in enables the launch alert');
insert into public.consent_records (user_id, waitlist_id, document, version, granted, source, created_at)
values (null, tests.id('wl_guest'), 'waitlist', 'v1', false, 'web', now() + interval '1 second');
select is(private.waitlist_alert_opted_in(tests.id('wl_guest')), false, 'A later withdrawal stops the launch alert');
select throws_ok($$insert into public.consent_records (user_id, document, version) values (null, 'marketing', 'v1')$$,
                 '23514', null, 'A consent record needs a user or a waitlist entry');
select throws_ok(format($$insert into public.consent_records (user_id, document, version) values (%L, 'waitlist', 'v1')$$,
                        tests.id('student')),
                 '23514', null, 'A waitlist consent must name its waitlist entry');

-- A signed-in entry cannot carry someone else's email, so a student cannot opt a
-- stranger's address in to the launch alert or take its (email, city) slot.
select tests.as_user(tests.id('student'));
select throws_ok($$insert into public.waitlist (user_id, email, city_name)
                   values ((select auth.uid()), 'victim@example.test', 'Bristol')$$,
                 '42501', null, 'A signed-in waitlist entry cannot name an email address');
select lives_ok($$insert into public.waitlist (user_id, city_name) values ((select auth.uid()), 'Bristol')$$,
                'A signed-in student can join the waitlist through their account');
select lives_ok($$insert into public.consent_records (user_id, waitlist_id, document, version, granted, source)
                  select (select auth.uid()), w.id, 'waitlist', 'v1', true, 'student_app'
                    from public.waitlist w where w.user_id = (select auth.uid()) and w.city_name = 'Bristol'$$,
                'A signed-in student can opt their own waitlist entry in to the launch alert');
select tests.as_owner();

-- ============================================================
-- D38a / D59: clients cannot set the server-stamped profile columns
-- ============================================================
select tests.as_user(tests.id('student'));
select throws_ok($$update public.profiles set referral_recorded_at = now() where id = (select auth.uid())$$,
                 '42501', null, 'A student cannot set referral_recorded_at');
select throws_ok($$update public.profiles set analytics_opt_in_at = now() - interval '1 year' where id = (select auth.uid())$$,
                 '42501', null, 'A student cannot backdate analytics_opt_in_at');
-- 0022 (STU-83, OQ-SCC-6): the toggle goes through set_analytics_consent, which logs consent.
select public.set_analytics_consent('student', true, 'privacy-1.0');
select tests.as_owner();
select isnt((select analytics_opt_in_at from public.profiles where id = tests.id('student')), null,
            'Opting in to analytics stamps analytics_opt_in_at server-side');

-- ============================================================
-- INF-20 / INF-46: the subject access export includes the requester's own complaints
-- ============================================================
insert into public.privacy_complaints (user_id, email, subject, body)
values (tests.id('student'), 'complainant@example.test', 'Second', 'Another complaint');
select is(jsonb_array_length(public.svc_export_user_data(tests.id('student')) -> 'privacy_complaints'), 1,
          'SAR export lists the requester''s privacy complaints');

select * from finish();
rollback;
