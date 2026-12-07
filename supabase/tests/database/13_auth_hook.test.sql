-- Stage D: custom access-token hook (0011). Adds the "stuco" claim; RLS never trusts it.
begin;
select plan(9);
select tests.make_world();

-- Location and privileges.
select hasnt_function('public', 'custom_access_token_hook', array['jsonb'],
                      'Hook is not in public (PostgREST must never expose it)');
select ok(has_function_privilege('supabase_auth_admin', 'private.custom_access_token_hook(jsonb)', 'execute'),
          'supabase_auth_admin can execute the hook');
select ok(not has_function_privilege('authenticated', 'private.custom_access_token_hook(jsonb)', 'execute')
          and not has_function_privilege('anon', 'private.custom_access_token_hook(jsonb)', 'execute'),
          'Clients cannot execute the hook');

-- Claims per role.
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('student'), 'claims', '{}'::jsonb))
            #> '{claims,stuco,roles}',
          '["student"]'::jsonb, 'Student gets the student role');
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('owner'), 'claims', '{}'::jsonb))
            #> '{claims,stuco,roles}',
          '["business_user"]'::jsonb, 'Business owner gets the business_user role');
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('staff_auth'), 'claims', '{}'::jsonb))
            #>> '{claims,stuco,staff,device_id}',
          tests.id('staff_device')::text, 'Staff device claim carries its device id');
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('admin'), 'claims', '{}'::jsonb))
            #>> '{claims,stuco,admin_role}',
          'super_admin', 'Admin claim carries the admin role');
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('partner_user'), 'claims', '{}'::jsonb))
            #> '{claims,stuco,partner_ids}',
          jsonb_build_array(tests.id('partner')), 'Partner user claim lists their partner');

-- Existing claims are kept.
select is(private.custom_access_token_hook(jsonb_build_object('user_id', tests.id('student'),
            'claims', '{"role":"authenticated"}'::jsonb)) #>> '{claims,role}',
          'authenticated', 'Hook keeps the claims it was given');

select * from finish();
rollback;
