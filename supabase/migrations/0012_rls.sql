-- Imported from STUCO P1 database design, Part 3.
-- ============================================================
-- 0012 · Grants hardening + RLS policies for every public table
-- ============================================================

-- ---------- 1. Turn RLS on for every table in public ----------
-- (Not FORCE: SECURITY DEFINER functions owned by the table owner must bypass RLS.)
do $$
declare t regclass;
begin
  for t in
    select c.oid::regclass from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('alter table %s enable row level security', t);
  end loop;
end $$;

-- ---------- 2. Grants hardening (defence in depth on top of RLS) ----------
-- anon starts with nothing; only reference tables and the public views (0011).
revoke all on all tables in schema public from anon;
grant select on public.app_config, public.cities, public.categories, public.campuses,
                public.universities, public.university_domains, public.reserved_slugs,
                public.feature_flags
to anon;
-- "all tables" above includes views, so re-grant the 0011 public views to anon.
grant select on public.v_public_cities, public.v_public_businesses, public.v_public_branches,
                public.v_public_offers, public.v_public_offer_branches, public.v_public_events,
                public.v_public_affiliate_offers
to anon;

-- Server-owned tables: clients may read (subject to RLS) but never write.
revoke insert, update, delete on
  public.redemptions, public.stamps, public.punch_cards, public.partner_earnings,
  public.referrals, public.partner_payouts, public.subscriptions, public.invoices,
  public.audit_log, public.content_versions, public.offer_daily_counters,
  public.offer_views_daily, public.affiliate_clicks, public.strikes, public.cases,
  public.reports, public.case_messages, public.staff_devices, public.student_devices,
  public.verifications, public.push_tokens, public.admin_users
from authenticated;

revoke all on public.mv_offer_popularity_7d from anon, authenticated;

-- Future tables: don't auto-grant to anon or authenticated (OQ-IMP-02). Any new public
-- table must grant client privileges explicitly in its own migration, next to its RLS
-- policies. ⚠️ Verify the creating role in your project (migrations normally run as 'postgres').
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;

-- ============================================================
-- 3. Policies
-- Convention: <table>_<who>_<action>. Admin role lists as text arrays.
-- No catch-all (all-command) policies (OQ-IMP-01): every write policy is split per command
-- (<name>_select / _insert / _update / _delete) so each command's rule is explicit.
-- SELECT and DELETE use USING, INSERT uses WITH CHECK, UPDATE uses both.
-- ============================================================

-- ---------- Reference data ----------
create policy settings_admin_read  on public.settings for select to authenticated using (private.is_admin());
create policy settings_super_write_select on public.settings for select to authenticated
  using (private.is_admin('{super_admin}'));
create policy settings_super_write_insert on public.settings for insert to authenticated
  with check (private.is_admin('{super_admin}'));
create policy settings_super_write_update on public.settings for update to authenticated
  using (private.is_admin('{super_admin}'))
  with check (private.is_admin('{super_admin}'));
create policy settings_super_write_delete on public.settings for delete to authenticated
  using (private.is_admin('{super_admin}'));

create policy app_config_read  on public.app_config for select to anon, authenticated using (true);
create policy app_config_write_select on public.app_config for select to authenticated
  using (private.is_admin('{super_admin}'));
create policy app_config_write_insert on public.app_config for insert to authenticated
  with check (private.is_admin('{super_admin}'));
create policy app_config_write_update on public.app_config for update to authenticated
  using (private.is_admin('{super_admin}'))
  with check (private.is_admin('{super_admin}'));
create policy app_config_write_delete on public.app_config for delete to authenticated
  using (private.is_admin('{super_admin}'));

create policy cities_read  on public.cities for select to anon, authenticated using (true);
create policy cities_write_select on public.cities for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy cities_write_insert on public.cities for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy cities_write_update on public.cities for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy cities_write_delete on public.cities for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

create policy universities_read  on public.universities for select to anon, authenticated using (true);
create policy universities_write_select on public.universities for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy universities_write_insert on public.universities for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy universities_write_update on public.universities for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy universities_write_delete on public.universities for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

create policy uni_domains_read  on public.university_domains for select to anon, authenticated using (true);
create policy uni_domains_write_select on public.university_domains for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy uni_domains_write_insert on public.university_domains for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy uni_domains_write_update on public.university_domains for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy uni_domains_write_delete on public.university_domains for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

create policy domain_requests_own_insert on public.domain_requests for insert to authenticated
  with check (requested_by = (select auth.uid()) and status = 'pending'
              and resolved_by is null and resolved_at is null);
create policy domain_requests_read on public.domain_requests for select to authenticated
  using (requested_by = (select auth.uid()) or private.is_admin('{super_admin,sales,support,moderator}'));
create policy domain_requests_admin_update on public.domain_requests for update to authenticated
  using (private.is_admin('{super_admin,sales}')) with check (private.is_admin('{super_admin,sales}'));

create policy campuses_read  on public.campuses for select to anon, authenticated using (true);
create policy campuses_write_select on public.campuses for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy campuses_write_insert on public.campuses for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy campuses_write_update on public.campuses for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy campuses_write_delete on public.campuses for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

create policy categories_read  on public.categories for select to anon, authenticated using (true);
create policy categories_write_select on public.categories for select to authenticated
  using (private.is_admin('{super_admin,moderator}'));
create policy categories_write_insert on public.categories for insert to authenticated
  with check (private.is_admin('{super_admin,moderator}'));
create policy categories_write_update on public.categories for update to authenticated
  using (private.is_admin('{super_admin,moderator}'))
  with check (private.is_admin('{super_admin,moderator}'));
create policy categories_write_delete on public.categories for delete to authenticated
  using (private.is_admin('{super_admin,moderator}'));

create policy qc_templates_read  on public.quick_create_templates for select to authenticated using (active or private.is_admin());
create policy qc_templates_write_select on public.quick_create_templates for select to authenticated
  using (private.is_admin('{super_admin,moderator}'));
create policy qc_templates_write_insert on public.quick_create_templates for insert to authenticated
  with check (private.is_admin('{super_admin,moderator}'));
create policy qc_templates_write_update on public.quick_create_templates for update to authenticated
  using (private.is_admin('{super_admin,moderator}'))
  with check (private.is_admin('{super_admin,moderator}'));
create policy qc_templates_write_delete on public.quick_create_templates for delete to authenticated
  using (private.is_admin('{super_admin,moderator}'));

create policy reserved_slugs_read  on public.reserved_slugs for select to anon, authenticated using (true);
create policy reserved_slugs_write_select on public.reserved_slugs for select to authenticated
  using (private.is_admin('{super_admin}'));
create policy reserved_slugs_write_insert on public.reserved_slugs for insert to authenticated
  with check (private.is_admin('{super_admin}'));
create policy reserved_slugs_write_update on public.reserved_slugs for update to authenticated
  using (private.is_admin('{super_admin}'))
  with check (private.is_admin('{super_admin}'));
create policy reserved_slugs_write_delete on public.reserved_slugs for delete to authenticated
  using (private.is_admin('{super_admin}'));

create policy internal_notes_admin_select on public.internal_notes for select to authenticated
  using (private.is_admin('{super_admin,sales,support,moderator}'));
create policy internal_notes_admin_insert on public.internal_notes for insert to authenticated
  with check (private.is_admin('{super_admin,sales,support,moderator}') and author_id = (select auth.uid()));
create policy internal_notes_admin_update on public.internal_notes for update to authenticated
  using (private.is_admin('{super_admin,sales,support,moderator}'))
  with check (private.is_admin('{super_admin,sales,support,moderator}') and author_id = (select auth.uid()));
create policy internal_notes_admin_delete on public.internal_notes for delete to authenticated
  using (private.is_admin('{super_admin,sales,support,moderator}'));

-- ---------- People ----------
create policy profiles_own_read on public.profiles for select to authenticated
  using (id = (select auth.uid()) or private.is_admin('{super_admin,support,moderator}'));
-- Own updates allowed; protected columns blocked by trigger. Insert/delete via Edge Functions.
create policy profiles_own_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy profiles_admin_update on public.profiles for update to authenticated
  using (private.is_admin('{super_admin,support}')) with check (private.is_admin('{super_admin,support}'));

create policy admin_users_read on public.admin_users for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin('{super_admin}'));
-- Writes only via the super-admin RPC (client grants revoked above).

-- Business users: self, owners who share a business (team page), admins.
create policy business_users_read on public.business_users for select to authenticated
  using (
    user_id = (select auth.uid())
    or exists (select 1 from public.team_members tm
               where tm.user_id = business_users.user_id and tm.removed_at is null
                 and private.is_business_owner(tm.business_id))
    or private.is_admin());
create policy business_users_own_insert on public.business_users for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy business_users_own_update on public.business_users for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy student_devices_read on public.student_devices for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin('{super_admin,support}'));

create policy verifications_read on public.verifications for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin('{super_admin,support,moderator}'));

create policy consent_read on public.consent_records for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin('{super_admin,support}'));
-- Append-only: insert own, never update/delete (no policies for those).
-- A waitlist launch-alert consent (F29) may only reference the student's own waitlist
-- entry; guest (email-only) opt-ins are written by the waitlist Edge Function.
create policy consent_own_insert on public.consent_records for insert to authenticated
  with check (user_id = (select auth.uid())
              and (waitlist_id is null
                   or exists (select 1 from public.waitlist w
                              where w.id = waitlist_id and w.user_id = (select auth.uid()))));

-- ---------- Businesses, branches, team ----------
create policy businesses_read on public.businesses for select to authenticated
  using (private.is_business_member(id) or id = private.staff_business_id() or private.is_admin());
-- Creation via business-signup Edge Function; soft delete via RPC.
create policy businesses_owner_update on public.businesses for update to authenticated
  using (private.is_business_owner(id)) with check (private.is_business_owner(id));
create policy businesses_admin_update on public.businesses for update to authenticated
  using (private.is_admin('{super_admin,moderator,sales}'))
  with check (private.is_admin('{super_admin,moderator,sales}'));

-- Members see all branches of their business (names/addresses); editing is scoped.
create policy branches_read on public.branches for select to authenticated
  using (private.is_business_member(business_id) or id = private.staff_branch_id() or private.is_admin());
create policy branches_manage_update on public.branches for update to authenticated
  using (private.can_manage_branch(id, 'content')) with check (private.can_manage_branch(id, 'content'));
create policy branches_admin_update on public.branches for update to authenticated
  using (private.is_admin('{super_admin,moderator,sales}'))
  with check (private.is_admin('{super_admin,moderator,sales}'));
-- Insert via Edge Function (plan location limits, Google dedupe, slug rules).

create policy team_members_read on public.team_members for select to authenticated
  using (user_id = (select auth.uid()) or private.is_business_owner(business_id) or private.is_admin());
-- Owners toggle permission switches / all_branches; membership changes via RPC (trigger).
create policy team_members_owner_update on public.team_members for update to authenticated
  using (private.is_business_owner(business_id)) with check (private.is_business_owner(business_id));

create policy tmb_read on public.team_member_branches for select to authenticated
  using (private.is_business_owner(private.team_member_business_id(team_member_id))
         or exists (select 1 from public.team_members tm
                    where tm.id = team_member_id and tm.user_id = (select auth.uid()))
         or private.is_admin());
create policy tmb_owner_write_select on public.team_member_branches for select to authenticated
  using (private.is_business_owner(private.team_member_business_id(team_member_id)));
create policy tmb_owner_write_insert on public.team_member_branches for insert to authenticated
  with check (private.is_business_owner(private.team_member_business_id(team_member_id))
              -- the branch must belong to the same business
              and exists (select 1 from public.branches b
                          where b.id = branch_id
                            and b.business_id = private.team_member_business_id(team_member_id)));
create policy tmb_owner_write_update on public.team_member_branches for update to authenticated
  using (private.is_business_owner(private.team_member_business_id(team_member_id)))
  with check (private.is_business_owner(private.team_member_business_id(team_member_id))
              -- the branch must belong to the same business
              and exists (select 1 from public.branches b
                          where b.id = branch_id
                            and b.business_id = private.team_member_business_id(team_member_id)));
create policy tmb_owner_write_delete on public.team_member_branches for delete to authenticated
  using (private.is_business_owner(private.team_member_business_id(team_member_id)));

create policy staff_devices_read on public.staff_devices for select to authenticated
  using (auth_user_id = (select auth.uid())
         or private.can_manage_branch(branch_id, 'devices')
         or private.is_admin());

-- ---------- Offers ----------
create policy offers_read on public.offers for select to authenticated
  using (private.scope_visible(business_id, private.offer_branch_ids(id), created_by)
         or private.is_admin());

create policy offers_insert_draft on public.offers for insert to authenticated
  with check (
    private.can_create_content(business_id)
    and status = 'draft'
    and created_by = (select auth.uid())
    and redeemed_count = 0 and featured_weight = 0 and not editors_pick
    and not edited_by_stuco and approved_by is null and pending_changes is null
    and deleted_at is null);

-- Drafts and changes-requested only; live edits go through offer-submit (pending_changes).
create policy offers_update_draft on public.offers for update to authenticated
  using (status in ('draft', 'changes_requested')
         and private.scope_editable(business_id, private.offer_branch_ids(id), created_by))
  with check (private.scope_editable(business_id, private.offer_branch_ids(id), created_by));

create policy offers_delete_draft on public.offers for delete to authenticated
  using (status = 'draft'
         and private.scope_editable(business_id, private.offer_branch_ids(id), created_by));

create policy offers_admin_update on public.offers for update to authenticated
  using (private.is_admin('{super_admin,moderator}')) with check (private.is_admin('{super_admin,moderator}'));

create policy offer_branches_read on public.offer_branches for select to authenticated
  using (private.is_business_owner((private.parent_ref('offer', offer_id)).business_id)
         or branch_id = any (private.managed_branch_ids((private.parent_ref('offer', offer_id)).business_id, 'any'))
         or private.is_admin());
-- Attach/detach branches only while the parent offer is editable, and only own branches.
create policy offer_branches_write_select on public.offer_branches for select to authenticated
  using ((private.parent_ref('offer', offer_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('offer', offer_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')));
create policy offer_branches_write_insert on public.offer_branches for insert to authenticated
  with check ((private.parent_ref('offer', offer_id)).status in ('draft', 'changes_requested')
              and redeemed_count = 0 and sold_out_at is null
              and exists (select 1 from public.branches b
                          where b.id = branch_id
                            and b.business_id = (private.parent_ref('offer', offer_id)).business_id)
              and (private.is_business_owner((private.parent_ref('offer', offer_id)).business_id)
                   or private.can_manage_branch(branch_id, 'content')));
create policy offer_branches_write_update on public.offer_branches for update to authenticated
  using ((private.parent_ref('offer', offer_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('offer', offer_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')))
  with check ((private.parent_ref('offer', offer_id)).status in ('draft', 'changes_requested')
              and redeemed_count = 0 and sold_out_at is null
              and exists (select 1 from public.branches b
                          where b.id = branch_id
                            and b.business_id = (private.parent_ref('offer', offer_id)).business_id)
              and (private.is_business_owner((private.parent_ref('offer', offer_id)).business_id)
                   or private.can_manage_branch(branch_id, 'content')));
create policy offer_branches_write_delete on public.offer_branches for delete to authenticated
  using ((private.parent_ref('offer', offer_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('offer', offer_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')));
create policy offer_branches_admin_select on public.offer_branches for select to authenticated
  using (private.is_admin('{super_admin,moderator}'));
create policy offer_branches_admin_insert on public.offer_branches for insert to authenticated
  with check (private.is_admin('{super_admin,moderator}'));
create policy offer_branches_admin_update on public.offer_branches for update to authenticated
  using (private.is_admin('{super_admin,moderator}'))
  with check (private.is_admin('{super_admin,moderator}'));
create policy offer_branches_admin_delete on public.offer_branches for delete to authenticated
  using (private.is_admin('{super_admin,moderator}'));

create policy offer_counters_admin_read on public.offer_daily_counters for select to authenticated
  using (private.is_admin());

-- ---------- Punch cards ----------
create policy pct_read on public.punch_card_templates for select to authenticated
  using (private.is_business_member(business_id) or private.is_admin());
create policy pct_insert_draft on public.punch_card_templates for insert to authenticated
  with check (private.can_create_content(business_id) and status = 'draft'
              and created_by = (select auth.uid()) and not edited_by_stuco and deleted_at is null
              -- managers without all-branch scope must use selected branches
              and (not all_branches or private.is_business_owner(business_id)
                   or private.managed_branch_ids(business_id, 'content') @>
                      (select coalesce(array_agg(b.id), '{}'::uuid[]) from public.branches b
                       where b.business_id = punch_card_templates.business_id and b.deleted_at is null)));
create policy pct_update_draft on public.punch_card_templates for update to authenticated
  using (status in ('draft', 'changes_requested')
         and private.scope_editable(business_id, private.template_branch_ids(id), created_by))
  with check (private.scope_editable(business_id, private.template_branch_ids(id), created_by));
create policy pct_admin_update on public.punch_card_templates for update to authenticated
  using (private.is_admin('{super_admin,moderator}')) with check (private.is_admin('{super_admin,moderator}'));

create policy pctb_read on public.punch_card_template_branches for select to authenticated
  using (private.is_business_member((private.parent_ref('template', template_id)).business_id)
         or private.is_admin());
create policy pctb_write_select on public.punch_card_template_branches for select to authenticated
  using ((private.parent_ref('template', template_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('template', template_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')));
create policy pctb_write_insert on public.punch_card_template_branches for insert to authenticated
  with check ((private.parent_ref('template', template_id)).status in ('draft', 'changes_requested')
              and exists (select 1 from public.branches b where b.id = branch_id
                            and b.business_id = (private.parent_ref('template', template_id)).business_id)
              and (private.is_business_owner((private.parent_ref('template', template_id)).business_id)
                   or private.can_manage_branch(branch_id, 'content')));
create policy pctb_write_update on public.punch_card_template_branches for update to authenticated
  using ((private.parent_ref('template', template_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('template', template_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')))
  with check ((private.parent_ref('template', template_id)).status in ('draft', 'changes_requested')
              and exists (select 1 from public.branches b where b.id = branch_id
                            and b.business_id = (private.parent_ref('template', template_id)).business_id)
              and (private.is_business_owner((private.parent_ref('template', template_id)).business_id)
                   or private.can_manage_branch(branch_id, 'content')));
create policy pctb_write_delete on public.punch_card_template_branches for delete to authenticated
  using ((private.parent_ref('template', template_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('template', template_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')));

-- Students see their own cards. Businesses get aggregate stats via RPC (privacy, F23).
create policy punch_cards_read on public.punch_cards for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin('{super_admin,support}'));

create policy stamps_read on public.stamps for select to authenticated
  using (private.card_user_id(card_id) = (select auth.uid())
         or (branch_id is not null and private.can_manage_branch(branch_id, 'stats'))
         or (branch_id is null and private.is_business_owner(business_id))
         or (device_id is not null and device_id = private.staff_device_id())
         or private.is_admin('{super_admin,support,moderator}'));

-- ---------- Redemptions ----------
create policy redemptions_read on public.redemptions for select to authenticated
  using (user_id = (select auth.uid())
         or (branch_id is not null and private.can_manage_branch(branch_id, 'stats'))
         or (branch_id is null and private.is_business_owner(business_id))   -- online offers
         or (device_id is not null and device_id = private.staff_device_id()) -- "today" list
         or private.is_admin());

-- ---------- Cases ----------
create policy cases_read on public.cases for select to authenticated
  using (private.is_case_reporter(id)
         or (branch_id is not null and private.can_manage_branch(branch_id, 'issues'))
         or (branch_id is null and private.is_business_owner(business_id))
         or private.is_admin('{super_admin,moderator,support,sales}'));

create policy reports_read on public.reports for select to authenticated
  using (reporter_id = (select auth.uid()) or private.is_admin('{super_admin,moderator,support}'));

-- Messages: internal notes admins only; students and businesses only see their threads.
create policy case_messages_read on public.case_messages for select to authenticated
  using (
    private.is_admin('{super_admin,moderator,support}')
    or (visible_to in ('student', 'both') and private.is_case_reporter(case_id))
    or (visible_to in ('business', 'both')
        and exists (select 1 from public.cases c
                    where c.id = case_messages.case_id
                      and ((c.branch_id is not null and private.can_manage_branch(c.branch_id, 'issues'))
                           or (c.branch_id is null and private.is_business_owner(c.business_id))))));

create policy strikes_read on public.strikes for select to authenticated
  using (private.is_business_owner(business_id) or private.is_admin());

-- ---------- Social (own rows only) ----------
create policy favourites_own_select on public.favourites for select to authenticated
  using (user_id = (select auth.uid()));
create policy favourites_own_insert on public.favourites for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy favourites_own_update on public.favourites for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy favourites_own_delete on public.favourites for delete to authenticated
  using (user_id = (select auth.uid()));
create policy follows_own_select on public.follows for select to authenticated
  using (user_id = (select auth.uid()));
create policy follows_own_insert on public.follows for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy follows_own_update on public.follows for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy follows_own_delete on public.follows for delete to authenticated
  using (user_id = (select auth.uid()));
create policy mutes_own_select on public.business_mutes for select to authenticated
  using (user_id = (select auth.uid()));
create policy mutes_own_insert on public.business_mutes for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy mutes_own_update on public.business_mutes for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy mutes_own_delete on public.business_mutes for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------- Partners ----------
create policy partners_read on public.partners for select to authenticated
  using (private.is_partner_member(id) or private.is_admin('{super_admin,sales,finance,support}'));
-- Applications via partner-apply Edge Function (CAPTCHA); contact edits via RPC.
create policy partners_admin_update on public.partners for update to authenticated
  using (private.is_admin('{super_admin,sales,finance}')) with check (private.is_admin('{super_admin,sales,finance}'));

create policy partner_users_read on public.partner_users for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin());
create policy partner_users_admin_write_select on public.partner_users for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy partner_users_admin_write_insert on public.partner_users for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy partner_users_admin_write_update on public.partner_users for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy partner_users_admin_write_delete on public.partner_users for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

-- Partners see referral status rows; user_id is an opaque uuid (no names/emails, F14).
create policy referrals_read on public.referrals for select to authenticated
  using (private.is_partner_member(partner_id) or private.is_admin('{super_admin,sales,finance}'));

create policy partner_campaigns_read on public.partner_campaigns for select to authenticated
  using (private.is_any_partner() or private.is_admin());
create policy partner_campaigns_write_select on public.partner_campaigns for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy partner_campaigns_write_insert on public.partner_campaigns for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy partner_campaigns_write_update on public.partner_campaigns for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy partner_campaigns_write_delete on public.partner_campaigns for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

create policy partner_payouts_read on public.partner_payouts for select to authenticated
  using (private.is_partner_member(partner_id) or private.is_admin('{super_admin,finance}'));

create policy partner_earnings_read on public.partner_earnings for select to authenticated
  using (private.is_partner_member(partner_id) or private.is_admin('{super_admin,finance,sales}'));

-- ---------- Billing ----------
create policy subscriptions_read on public.subscriptions for select to authenticated
  using (private.is_business_owner(business_id) or private.is_admin('{super_admin,finance,sales,support}'));

-- Brand deals contain internal notes → admins only.
create policy brand_deals_admin_select on public.brand_deals for select to authenticated
  using (private.is_admin('{super_admin,sales,finance}'));
create policy brand_deals_admin_insert on public.brand_deals for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy brand_deals_admin_update on public.brand_deals for update to authenticated
  using (private.is_admin('{super_admin,sales,finance}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy brand_deals_admin_delete on public.brand_deals for delete to authenticated
  using (private.is_admin('{super_admin,sales,finance}'));

create policy invoices_read on public.invoices for select to authenticated
  using ((business_id is not null and private.is_business_owner(business_id))
         or private.is_admin('{super_admin,finance,support}'));

-- ---------- Messaging ----------
create policy ntypes_read  on public.notification_types for select to authenticated using (true);
create policy ntypes_write on public.notification_types for update to authenticated
  using (private.is_admin('{super_admin}')) with check (private.is_admin('{super_admin}'));

create policy nprefs_own_select on public.notification_preferences for select to authenticated
  using (user_id = (select auth.uid()));
create policy nprefs_own_insert on public.notification_preferences for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy nprefs_own_update on public.notification_preferences for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy nprefs_own_delete on public.notification_preferences for delete to authenticated
  using (user_id = (select auth.uid()));

-- Inbox: read/mark read/delete own. Inserts only by the notify function.
create policy notifications_own_read   on public.notifications for select to authenticated
  using (recipient_id = (select auth.uid()));
create policy notifications_own_update on public.notifications for update to authenticated
  using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));
create policy notifications_own_delete on public.notifications for delete to authenticated
  using (recipient_id = (select auth.uid()));

create policy push_tokens_own_read on public.push_tokens for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------- Privacy complaints (s. 164A DPA 2018 · D58 · INF-46, ADM-73) ----------
-- Submitted only through the privacy-complaint Edge Function / service RPC (no client insert
-- policy). The register is read and worked by support and super admins only.
create policy privacy_complaints_admin_select on public.privacy_complaints for select to authenticated
  using (private.is_admin('{super_admin,support}'));
create policy privacy_complaints_admin_insert on public.privacy_complaints for insert to authenticated
  with check (private.is_admin('{super_admin,support}'));
create policy privacy_complaints_admin_update on public.privacy_complaints for update to authenticated
  using (private.is_admin('{super_admin,support}'))
  with check (private.is_admin('{super_admin,support}'));
create policy privacy_complaints_admin_delete on public.privacy_complaints for delete to authenticated
  using (private.is_admin('{super_admin,support}'));

-- ---------- Appeals (D38, D47 · BP-104, PTR-15, ADM-74) ----------
-- Lodged only through an Edge Function / service RPC, which enforces the 14-day window
-- (no client insert policy). Appellants can read their own appeals and the written reply:
-- business owners, or managers holding the "reply to issues" switch (BP-79), for business
-- appeals; members of the partner for partner appeals.
create policy appeals_read on public.appeals for select to authenticated
  using ((appellant_type = 'business'
          and (private.is_business_owner(appellant_id)
               or cardinality(private.managed_branch_ids(appellant_id, 'issues')) > 0))
         or (appellant_type = 'partner' and private.is_partner_member(appellant_id)));
create policy appeals_admin_select on public.appeals for select to authenticated
  using (private.is_admin('{super_admin,moderator,support,sales}'));
create policy appeals_admin_insert on public.appeals for insert to authenticated
  with check (private.is_admin('{super_admin,moderator,support,sales}'));
create policy appeals_admin_update on public.appeals for update to authenticated
  using (private.is_admin('{super_admin,moderator,support,sales}'))
  with check (private.is_admin('{super_admin,moderator,support,sales}'));
create policy appeals_admin_delete on public.appeals for delete to authenticated
  using (private.is_admin('{super_admin,moderator,support,sales}'));

-- ---------- Audit & versions ----------
create policy audit_read on public.audit_log for select to authenticated
  using (private.is_admin('{super_admin,finance}')
         or (private.is_admin('{moderator,support}') and actor_id = (select auth.uid())));

create policy content_versions_read on public.content_versions for select to authenticated
  using (private.is_business_member(private.content_business_id(entity, entity_id))
         or private.is_admin());

-- ---------- Events (P1b; policies ready) ----------
create policy events_read on public.events for select to authenticated
  using ((business_id is not null
          and private.scope_visible(business_id, private.event_branch_ids(id), created_by))
         or (partner_id is not null and private.is_partner_member(partner_id))
         or private.is_admin());
create policy events_insert_draft on public.events for insert to authenticated
  with check (business_id is not null and private.can_create_content(business_id)
              and status = 'draft' and created_by = (select auth.uid())
              and not edited_by_stuco and deleted_at is null);
create policy events_update_draft on public.events for update to authenticated
  using (status in ('draft', 'changes_requested') and business_id is not null
         and private.scope_editable(business_id, private.event_branch_ids(id), created_by))
  with check (private.scope_editable(business_id, private.event_branch_ids(id), created_by));
create policy events_admin_update on public.events for update to authenticated
  using (private.is_admin('{super_admin,moderator}')) with check (private.is_admin('{super_admin,moderator}'));

create policy event_branches_read on public.event_branches for select to authenticated
  using (private.is_business_member((private.parent_ref('event', event_id)).business_id) or private.is_admin());
create policy event_branches_write_select on public.event_branches for select to authenticated
  using ((private.parent_ref('event', event_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('event', event_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')));
create policy event_branches_write_insert on public.event_branches for insert to authenticated
  with check ((private.parent_ref('event', event_id)).status in ('draft', 'changes_requested')
              and exists (select 1 from public.branches b where b.id = branch_id
                            and b.business_id = (private.parent_ref('event', event_id)).business_id)
              and (private.is_business_owner((private.parent_ref('event', event_id)).business_id)
                   or private.can_manage_branch(branch_id, 'content')));
create policy event_branches_write_update on public.event_branches for update to authenticated
  using ((private.parent_ref('event', event_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('event', event_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')))
  with check ((private.parent_ref('event', event_id)).status in ('draft', 'changes_requested')
              and exists (select 1 from public.branches b where b.id = branch_id
                            and b.business_id = (private.parent_ref('event', event_id)).business_id)
              and (private.is_business_owner((private.parent_ref('event', event_id)).business_id)
                   or private.can_manage_branch(branch_id, 'content')));
create policy event_branches_write_delete on public.event_branches for delete to authenticated
  using ((private.parent_ref('event', event_id)).status in ('draft', 'changes_requested')
         and (private.is_business_owner((private.parent_ref('event', event_id)).business_id)
              or private.can_manage_branch(branch_id, 'content')));

create policy event_interests_own_select on public.event_interests for select to authenticated
  using (user_id = (select auth.uid()));
create policy event_interests_own_insert on public.event_interests for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy event_interests_own_update on public.event_interests for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy event_interests_own_delete on public.event_interests for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------- Affiliate ----------
-- Base table admin-only; students use v_public_affiliate_offers + affiliate-click/reveal functions.
create policy affiliate_offers_admin_select on public.affiliate_offers for select to authenticated
  using (private.is_admin('{super_admin,sales,finance}'));
create policy affiliate_offers_admin_insert on public.affiliate_offers for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy affiliate_offers_admin_update on public.affiliate_offers for update to authenticated
  using (private.is_admin('{super_admin,sales,finance}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy affiliate_offers_admin_delete on public.affiliate_offers for delete to authenticated
  using (private.is_admin('{super_admin,sales,finance}'));

create policy affiliate_clicks_read on public.affiliate_clicks for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin('{super_admin,finance}'));

-- ---------- Growth ----------
create policy launch_schedule_read on public.launch_schedule for select to authenticated
  using (private.is_business_owner((private.parent_ref('offer', offer_id)).business_id)
         or private.is_admin());
create policy launch_schedule_write_select on public.launch_schedule for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy launch_schedule_write_insert on public.launch_schedule for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy launch_schedule_write_update on public.launch_schedule for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy launch_schedule_write_delete on public.launch_schedule for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

-- Signed-in waitlist entries; email-only (guest) entries go through an Edge Function with CAPTCHA.
-- A signed-in entry is reached through user_id (and the account's login email), so it may not
-- carry an email of its own: otherwise a student could add someone else's address, attach a
-- 'waitlist' consent to it (consent_own_insert) and take that address's (email, city) slot (F29, PECR).
create policy waitlist_own_insert on public.waitlist for insert to authenticated
  with check (user_id = (select auth.uid()) and email is null and notified_at is null);
create policy waitlist_read on public.waitlist for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin('{super_admin,sales}'));
create policy waitlist_admin_update on public.waitlist for update to authenticated
  using (private.is_admin('{super_admin,sales}')) with check (private.is_admin('{super_admin,sales}'));

-- "Suggest a business" (STU-37): insert only, can't read others' suggestions.
create policy leads_suggest_insert on public.leads for insert to authenticated
  with check (suggested_by = (select auth.uid()) and source = 'student_suggestion'
              and stage = 'new' and owner_admin_id is null and business_id is null and notes is null);
create policy leads_admin_select on public.leads for select to authenticated
  using (private.is_admin('{super_admin,sales}'));
create policy leads_admin_insert on public.leads for insert to authenticated
  with check (private.is_admin('{super_admin,sales}'));
create policy leads_admin_update on public.leads for update to authenticated
  using (private.is_admin('{super_admin,sales}'))
  with check (private.is_admin('{super_admin,sales}'));
create policy leads_admin_delete on public.leads for delete to authenticated
  using (private.is_admin('{super_admin,sales}'));

create policy feature_flags_read  on public.feature_flags for select to anon, authenticated using (true);
create policy feature_flags_write_select on public.feature_flags for select to authenticated
  using (private.is_admin('{super_admin}'));
create policy feature_flags_write_insert on public.feature_flags for insert to authenticated
  with check (private.is_admin('{super_admin}'));
create policy feature_flags_write_update on public.feature_flags for update to authenticated
  using (private.is_admin('{super_admin}'))
  with check (private.is_admin('{super_admin}'));
create policy feature_flags_write_delete on public.feature_flags for delete to authenticated
  using (private.is_admin('{super_admin}'));

create policy offer_views_admin_read on public.offer_views_daily for select to authenticated
  using (private.is_admin());

-- ---------- 4. Safety net: fail the migration if any public table lacks RLS ----------
do $$
declare v_missing text;
begin
  select string_agg(c.relname, ', ') into v_missing
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  if v_missing is not null then
    raise exception 'RLS not enabled on: %', v_missing;
  end if;
end $$;
