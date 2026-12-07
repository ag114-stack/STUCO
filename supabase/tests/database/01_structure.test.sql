-- Imported from STUCO P1 database design, Part 5b.
begin;
select plan(8);

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity),
          0, 'RLS is enabled on every public table');

select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'private' and c.relkind = 'r'
             and (has_table_privilege('authenticated', c.oid, 'select')
                  or has_table_privilege('anon', c.oid, 'select'))),
          0, 'No private table is readable by clients');

select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and (p.proname like 'svc\_%' or p.proname in
                  ('redeem_offer', 'reveal_code', 'add_stamps', 'redeem_reward', 'correct_stamps',
                   'undo_action', 'create_report'))
             and (has_function_privilege('authenticated', p.oid, 'execute')
                  or has_function_privilege('anon', p.oid, 'execute'))),
          0, 'Service-only functions are not executable by clients');

-- C7: the only private SECURITY DEFINER functions clients may execute are the RLS
-- helpers granted in 0011 (0017 §12 revokes the PUBLIC default from the rest).
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'private' and p.prosecdef
             and p.proname not in
                 ('jwt_aal', 'is_admin', 'is_student', 'is_verified_student', 'business_role',
                  'is_business_owner', 'is_business_member', 'can_create_content',
                  'managed_branch_ids', 'can_manage_branch', 'staff_device_id', 'staff_branch_id',
                  'staff_business_id', 'is_partner_member', 'is_any_partner', 'offer_branch_ids',
                  'template_branch_ids', 'event_branch_ids', 'scope_visible', 'scope_editable',
                  'parent_ref', 'content_business_id', 'is_case_reporter', 'card_user_id',
                  'team_member_business_id', 'f_unaccent')
             and (has_function_privilege('authenticated', p.oid, 'execute')
                  or has_function_privilege('anon', p.oid, 'execute'))),
          0, 'No private SECURITY DEFINER job or helper outside the RLS helpers is executable by clients');

select is(has_function_privilege('authenticated', 'private.job_partner_referral_decouple()', 'execute'),
          false, 'Clients cannot run the D38a referral decoupling job');

select hasnt_column('public', 'v_public_offers', 'till_code', 'Public offers view never exposes till codes');
select hasnt_column('public', 'v_public_affiliate_offers', 'url_template', 'Public affiliate view never exposes URLs');

select is(has_function_privilege('anon', 'public.compute_feed(double precision,double precision,uuid,integer,jsonb,integer)', 'execute'),
          true, 'Guests can call compute_feed');

select * from finish();
rollback;
