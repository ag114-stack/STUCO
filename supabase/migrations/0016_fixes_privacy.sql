-- Imported from STUCO P1 database design, Part 5b.
-- ============================================================
-- 0016 · Fixes C17–C20, account deletion prep, data export, deletion ledger,
--        business user clean-up
-- ============================================================

-- ---------- C19: card history survives account deletion ----------
alter table public.punch_cards drop constraint if exists punch_cards_user_id_fkey;
alter table public.punch_cards alter column user_id drop not null;
alter table public.punch_cards
  add constraint punch_cards_user_id_fkey foreign key (user_id) references public.profiles(id) on delete set null;

-- ---------- C17 + C18: undo_action rewritten ----------
create or replace function public.undo_action(p_action_id uuid, p_actor uuid, p_device uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_first   timestamptz;
  v_biz     uuid;
  v_branch  uuid;
  v_dev     uuid;
  v_all_rev boolean;
  v_window  int;
  v_user    uuid;
  v_tpl     uuid;
  v_card    record;
  r         public.redemptions;
begin
  -- ---------------- Stamp action ----------------
  select min(st.created_at), (array_agg(st.business_id))[1], (array_agg(st.branch_id))[1],
         (array_agg(st.device_id))[1], bool_and(st.reversed_at is not null)
    into v_first, v_biz, v_branch, v_dev, v_all_rev
  from public.stamps st where st.action_id = p_action_id and st.kind = 'scan';

  if v_first is not null then
    if v_all_rev then return jsonb_build_object('replayed', true); end if;

    select b.undo_window_minutes into v_window from public.businesses b where b.id = v_biz;
    if v_first < now() - make_interval(mins => v_window) then perform private.fail('undo_window_passed'); end if;
    -- Same device, or an owner/manager of that branch. Window 0 = undo switched off.
    if not ((p_device is not null and p_device = v_dev)
            or private.actor_can_manage_branch(p_actor, v_branch, 'any')) then
      perform private.fail('not_allowed');
    end if;

    select c.user_id, c.template_id into v_user, v_tpl
    from public.stamps st join public.punch_cards c on c.id = st.card_id
    where st.action_id = p_action_id limit 1;
    perform pg_advisory_xact_lock(hashtextextended(v_user::text || ':card:' || v_tpl::text, 42));

    if exists (select 1 from public.stamps st join public.punch_cards c on c.id = st.card_id
               where st.action_id = p_action_id and c.status = 'completed') then
      perform private.fail('reward_already_redeemed');
    end if;
    -- C18: a later action built on these stamps → undo that one first.
    if exists (select 1 from public.stamps st join public.punch_cards c on c.id = st.card_id
               where c.user_id = v_user and c.template_id = v_tpl
                 and st.action_id <> p_action_id and st.reversed_at is null
                 and st.created_at > v_first) then
      perform private.fail('undo_after_newer_stamps');
    end if;

    update public.stamps set reversed_at = now(), reversed_by = p_actor
    where action_id = p_action_id and reversed_at is null;

    -- Pass 1: delete overflow cards created by this action (no stamps from any other action).
    for v_card in
      select c.id from public.punch_cards c
      where c.id in (select card_id from public.stamps where action_id = p_action_id)
        and not exists (select 1 from public.stamps s where s.card_id = c.id and s.action_id <> p_action_id)
    loop
      insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, reason)
      values (p_actor, 'business_user', 'card.removed_by_undo', 'public.punch_cards', v_card.id::text, 'undo');
      delete from public.punch_cards where id = v_card.id;
    end loop;

    -- Pass 2: recount the remaining cards; a full card drops back to active if needed.
    for v_card in
      select c.id, t.stamps_required,
             (select coalesce(sum(s.delta), 0) from public.stamps s
              where s.card_id = c.id and s.reversed_at is null) as n
      from public.punch_cards c join public.punch_card_templates t on t.id = c.template_id
      where c.id in (select card_id from public.stamps where action_id = p_action_id)
    loop
      update public.punch_cards
         set stamps_count = v_card.n,
             status = case when status = 'reward_ready' and v_card.n < v_card.stamps_required
                           then 'active'::public.punch_card_status else status end,
             reward_ready_at = case when v_card.n < v_card.stamps_required then null else reward_ready_at end
       where id = v_card.id;
    end loop;

    perform private.broadcast('wallet:user:' || v_user, 'stamp_added',
      jsonb_build_object('template_id', v_tpl, 'cards', private.cards_payload(v_user, v_tpl)));
    return jsonb_build_object('replayed', false, 'type', 'stamps', 'cards', private.cards_payload(v_user, v_tpl));
  end if;

  -- ---------------- Redemption (C16: shared reversal) ----------------
  select * into r from public.redemptions where id = p_action_id;
  if not found then perform private.fail('not_found'); end if;
  if r.reversed_at is not null then return jsonb_build_object('replayed', true); end if;
  if r.method not in ('swipe', 'offer_scan', 'id_scan') then perform private.fail('cannot_undo_reveal'); end if;

  select b.undo_window_minutes into v_window from public.businesses b where b.id = r.business_id;
  if r.created_at < now() - make_interval(mins => v_window) then perform private.fail('undo_window_passed'); end if;
  if not ((p_device is not null and p_device = r.device_id)
          or private.actor_can_manage_branch(p_actor, r.branch_id, 'any')) then
    perform private.fail('not_allowed');
  end if;

  perform private.reverse_redemption(r.id, p_actor, 'staff_undo');
  return jsonb_build_object('replayed', false, 'type', 'redemption', 'redemption_id', r.id);
end $$;

-- ---------- C20a: deletion ledger (re-applied after a backup restore) ----------
-- Stores a peppered hash, never the raw id, so the ledger itself isn't personal data.
create table private.deletion_ledger (
  subject_hash text primary key,
  kind         text not null check (kind in ('student', 'business_user', 'partner_user')),
  deleted_at   timestamptz not null default now()
);

create or replace function private.subject_hash(p_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select encode(extensions.digest(p_id::text || private.vault_secret('verification_pepper'), 'sha256'), 'hex')
$$;

-- After restoring ANY backup: returns auth user ids that were deleted before.
-- The restore runbook passes them to the Auth admin API for deletion again.
create or replace function public.svc_ledger_ids_to_redelete()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u
  join private.deletion_ledger l on l.subject_hash = private.subject_hash(u.id)
$$;

-- ---------- Last-owner guard (F37, BP-23) ----------
-- True when p_user is the only remaining owner of at least one open business.
-- Such an account must transfer ownership or close the business before it can be
-- deleted. private.job_account_deletion_finalise (0015) uses this helper to SKIP
-- those users; its plpgsql body resolves the call at run time, after 0016 exists.
create or replace function private.is_last_owner(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.team_members tm
      join public.businesses b on b.id = tm.business_id and b.deleted_at is null
     where tm.user_id = p_user and tm.role = 'owner' and tm.removed_at is null
       and not exists (
         select 1 from public.team_members t2
          where t2.business_id = tm.business_id and t2.role = 'owner'
            and t2.removed_at is null and t2.user_id is not null and t2.user_id <> p_user))
$$;

-- Raises the mapped error 'last_owner' (SQLSTATE P0001, same convention as private.fail).
create or replace function private.assert_not_last_owner(p_user uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if private.is_last_owner(p_user) then
    raise exception using message = 'last_owner', errcode = 'P0001',
      hint = 'Transfer ownership or close the business first';
  end if;
end $$;

revoke execute on function private.is_last_owner(uuid), private.assert_not_last_owner(uuid)
from public, anon, authenticated;

-- ---------- Account deletion preparation (D05) ----------
-- Called by account-delete / cron-dispatch BEFORE deleting the auth user.
-- Returns storage paths that the Edge Function must delete.
create or replace function public.svc_prepare_account_deletion(p_user uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_paths text[];
begin
  -- Never orphan a business: the last owner must transfer ownership or close it first.
  perform private.assert_not_last_owner(p_user);
  perform set_config('stuco.actor_type', 'system', true);

  -- Files to delete: report photos and ID photos (P2).
  select coalesce(array_agg(p), '{}') into v_paths from (
    select photo_path as p from public.reports where reporter_id = p_user and photo_path is not null
    union all
    select id_image_path from public.verifications where user_id = p_user and id_image_path is not null) x;

  -- Free text in reports may identify the student: blank it. The case keeps its reason.
  update public.reports set comment = null, photo_path = null,
         context = context - array['app_version', 'device']
   where reporter_id = p_user;
  update public.case_messages set body = '[removed: account deleted]'
   where author_id = p_user and author_type = 'student';

  delete from public.waitlist where user_id = p_user;
  update public.leads set suggested_by = null where suggested_by = p_user;
  update public.affiliate_clicks set user_id = null where user_id = p_user;
  delete from private.location_samples where user_id = p_user;

  insert into private.deletion_ledger (subject_hash, kind)
  values (private.subject_hash(p_user), 'student') on conflict do nothing;

  -- Everything else follows the foreign keys when auth.users is deleted:
  --   CASCADE: profiles, devices, secrets, verifications, consents, favourites, follows,
  --            mutes, notifications, preferences, event interests
  --   SET NULL: redemptions, punch_cards (C19), reports.reporter_id, referrals.user_id
  return jsonb_build_object('storage_paths', to_jsonb(v_paths));
end $$;

-- ---------- Data export (INF-20, UK GDPR access request) ----------
create or replace function public.svc_export_user_data(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'generated_at', now(),
    'profile', (select to_jsonb(p) - 'member_code' from public.profiles p where p.id = p_user),
    'logins', (select coalesce(jsonb_agg(jsonb_build_object('provider', i.provider, 'created_at', i.created_at)), '[]')
               from auth.identities i where i.user_id = p_user),
    'devices', (select coalesce(jsonb_agg(jsonb_build_object('label', d.label, 'platform', d.platform,
                       'last_seen_at', d.last_seen_at, 'revoked_at', d.revoked_at)), '[]')
                from public.student_devices d where d.user_id = p_user),
    'verifications', (select coalesce(jsonb_agg(jsonb_build_object('method', v.method, 'uni_email', v.uni_email,
                       'status', v.status, 'verified_at', v.verified_at, 'expires_at', v.expires_at)), '[]')
                      from public.verifications v where v.user_id = p_user),
    'consents', (select coalesce(jsonb_agg(to_jsonb(c) - 'id'), '[]') from public.consent_records c where c.user_id = p_user),
    'redemptions', (select coalesce(jsonb_agg(jsonb_build_object('at', r.created_at, 'offer', o.title,
                       'business', b.display_name, 'method', r.method, 'reversed', r.reversed_at is not null)), '[]')
                    from public.redemptions r join public.offers o on o.id = r.offer_id
                    join public.businesses b on b.id = r.business_id where r.user_id = p_user),
    'punch_cards', (select coalesce(jsonb_agg(jsonb_build_object('business', b.display_name, 'card', t.title,
                       'stamps', c.stamps_count, 'status', c.status)), '[]')
                    from public.punch_cards c join public.punch_card_templates t on t.id = c.template_id
                    join public.businesses b on b.id = c.business_id where c.user_id = p_user),
    'reports', (select coalesce(jsonb_agg(jsonb_build_object('at', r.created_at, 'reason', r.reason,
                   'comment', r.comment, 'case_status', cs.status, 'outcome', cs.outcome)), '[]')
                from public.reports r join public.cases cs on cs.id = r.case_id where r.reporter_id = p_user),
    'case_messages', (select coalesce(jsonb_agg(jsonb_build_object('at', m.created_at, 'from', m.author_type, 'body', m.body)), '[]')
                      from public.case_messages m
                      where m.visible_to in ('student', 'both')
                        and m.case_id in (select case_id from public.reports where reporter_id = p_user)),
    -- D58 / INF-46: the requester's own s. 164A privacy complaints (admin handler omitted).
    'privacy_complaints', (select coalesce(jsonb_agg(jsonb_build_object('submitted_at', pc.submitted_at, 'email', pc.email,
                       'subject', pc.subject, 'body', pc.body, 'status', pc.status,
                       'acknowledged_at', pc.acknowledged_at, 'outcome', pc.outcome,
                       'resolved_at', pc.resolved_at) order by pc.submitted_at), '[]')
                           from public.privacy_complaints pc where pc.user_id = p_user),
    'favourites', (select coalesce(jsonb_agg(jsonb_build_object('offer_id', f.offer_id, 'event_id', f.event_id, 'at', f.created_at)), '[]')
                   from public.favourites f where f.user_id = p_user),
    'follows', (select coalesce(jsonb_agg(jsonb_build_object('business', b.display_name, 'at', f.created_at)), '[]')
                from public.follows f join public.businesses b on b.id = f.business_id where f.user_id = p_user),
    'referral', (select jsonb_build_object('partner', pt.name, 'signed_up_at', r.signed_up_at)
                 from public.referrals r join public.partners pt on pt.id = r.partner_id where r.user_id = p_user),
    'notifications', (select coalesce(jsonb_agg(jsonb_build_object('at', n.created_at, 'title', n.title, 'body', n.body)), '[]')
                      from public.notifications n where n.recipient_id = p_user),
    'business_account', (select to_jsonb(bu) from public.business_users bu where bu.user_id = p_user)
  )
$$;

-- ---------- C20b: business user personal data after closure (BP-23) ----------
-- Business users with no active membership, whose last business was closed 30+ days ago,
-- and who aren't also students/admins/partners → deleted by cron-dispatch (Auth admin API).
create or replace function private.job_business_user_cleanup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[];
begin
  select coalesce(array_agg(bu.user_id), '{}') into v_ids
  from public.business_users bu
  where not exists (select 1 from public.team_members tm join public.businesses b on b.id = tm.business_id
                    where tm.user_id = bu.user_id and tm.removed_at is null and b.deleted_at is null)
    and exists (select 1 from public.team_members tm join public.businesses b on b.id = tm.business_id
                where tm.user_id = bu.user_id
                  and coalesce(b.deleted_at, tm.removed_at) < now() - make_interval(days =>
                      private.setting_num('account.deletion_final_days', 30)::int))
    and not exists (select 1 from public.profiles p where p.id = bu.user_id)
    and not exists (select 1 from public.admin_users a where a.user_id = bu.user_id)
    and not exists (select 1 from public.partner_users pu where pu.user_id = bu.user_id);

  if cardinality(v_ids) > 0 then
    insert into private.deletion_ledger (subject_hash, kind)
    select private.subject_hash(x), 'business_user' from unnest(v_ids) x on conflict do nothing;
    perform private.call_edge('cron-dispatch', jsonb_build_object('job', 'business_user_delete', 'user_ids', to_jsonb(v_ids)));
  end if;
  return jsonb_build_object('queued', cardinality(v_ids));
end $$;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'stuco_business_user_cleanup') then
    perform cron.unschedule('stuco_business_user_cleanup');
  end if;
  perform cron.schedule('stuco_business_user_cleanup', '50 3 * * *', $c$select private.run_job('business_user_cleanup')$c$);
end $$;

-- ---------- Grants ----------
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public'
             and p.proname in ('undo_action', 'svc_ledger_ids_to_redelete',
                               'svc_prepare_account_deletion', 'svc_export_user_data')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
