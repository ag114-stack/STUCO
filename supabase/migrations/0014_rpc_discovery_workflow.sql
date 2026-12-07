-- Imported from STUCO P1 database design, Part 4b (named 0013b in the design docs; paused_by made "if not exists").
-- ============================================================
-- 0013b · Discovery, search, views, stats, offer workflow, moderation,
--         admin editing, reports/cases, launch schedule
-- ============================================================

-- ---------- C14: who paused an offer ----------
alter table public.offers add column if not exists paused_by text
  check (paused_by in ('business', 'stuco', 'system'));

drop trigger if exists protect_columns on public.offers;
create trigger protect_columns before update on public.offers for each row
  execute function private.tg_protect_columns(
    'business_id', 'status', 'submitted_at', 'approved_at', 'approved_by', 'rejection_reason',
    'change_request_note', 'pending_changes', 'pending_submitted_at', 'redeemed_count',
    'featured_weight', 'editors_pick', 'edited_by_stuco', 'created_by', 'deleted_at', 'paused_by');

drop trigger if exists bump_version on public.offers;
create trigger bump_version before update on public.offers for each row
  execute function private.tg_bump_version(
    'redeemed_count', 'search_tsv', 'status', 'submitted_at', 'approved_at', 'approved_by',
    'rejection_reason', 'change_request_note', 'pending_changes', 'pending_submitted_at',
    'featured_weight', 'editors_pick', 'edited_by_stuco', 'last_edited_by', 'paused_by');

-- ============================================================
-- 1. Shared helpers
-- ============================================================

-- Who is looking? Works for guests (uid null).
create or replace function private.viewer_ctx()
returns table (uid uuid, verified boolean, show_student boolean, adult boolean,
               interests uuid[], home_city uuid)
language sql stable security definer set search_path = '' as $$
  select u.uid,
         private.user_is_verified(u.uid),
         -- Guests preview student offers (shown locked). Non-students hide them unless
         -- they switched the toggle on (D09). Verified students always see them.
         case when u.uid is null then true
              else coalesce(p.show_student_offers, false) or private.user_is_verified(u.uid) end,
         -- Unknown age (guests) counts as under 18 → 18+ offers hidden.
         coalesce(p.date_of_birth <= ((now() at time zone 'Europe/London')::date - interval '18 years'), false),
         coalesce(p.interests, '{}'::uuid[]),
         p.home_city_id
  from (select (select auth.uid()) as uid) u
  left join public.profiles p on p.id = u.uid and p.status = 'active'
$$;

-- Hide people-counts between 1 and 9 (F23 privacy rule). 0 is safe to show.
create or replace function private.k_anon(n bigint)
returns bigint language sql immutable as $$
  select case when n between 1 and 9 then null else n end
$$;

create or replace function private.business_owner_ids(p_business uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(tm.user_id), '{}'::uuid[]) from public.team_members tm
  where tm.business_id = p_business and tm.role = 'owner'
    and tm.removed_at is null and tm.accepted_at is not null
$$;

-- Owners + managers with the Issues permission covering the case's branch.
create or replace function private.case_recipients(p_case uuid)
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct tm.user_id), '{}'::uuid[])
  from public.cases c
  join public.team_members tm on tm.business_id = c.business_id
   and tm.removed_at is null and tm.accepted_at is not null
  where c.id = p_case
    and (tm.role = 'owner'
         or (tm.can_reply_issues and c.branch_id is not null
             and (tm.all_branches or exists (select 1 from public.team_member_branches t
                                             where t.team_member_id = tm.id and t.branch_id = c.branch_id))))
$$;

-- Queue the same message for several recipients.
create or replace function private.enqueue_many(
  p_type text, p_recipients uuid[], p_business uuid, p_payload jsonb, p_dedupe_prefix text default null)
returns void language sql security definer set search_path = '' as $$
  select private.enqueue(p_type, r, p_business, p_payload,
                         case when p_dedupe_prefix is not null then p_dedupe_prefix || ':' || r end)
  from unnest(p_recipients) r
$$;

-- Table behind each moderated entity.
create or replace function private.entity_table(p_entity text)
returns text language sql immutable as $$
  select case p_entity
    when 'offer' then 'offers' when 'punch_card_template' then 'punch_card_templates'
    when 'event' then 'events' when 'business' then 'businesses' when 'branch' then 'branches' end
$$;

-- Columns admins may edit (and restore) per entity. Workflow/billing columns never.
create or replace function private.editable_columns(p_entity text)
returns text[] language sql immutable as $$
  select case p_entity
    when 'offer' then array['title','description','image_url','terms','category_id','audience',
      'age_18_plus','check_method','allow_swipe','till_code','reveal_only_at_branch','url',
      'quantity_mode','total_quantity','frequency','cooldown_minutes','total_limit','daily_limit',
      'starts_at','ends_at','valid_slots','featured_weight','editors_pick']
    when 'punch_card_template' then array['title','stamps_required','reward_text','audience',
      'all_branches','stamp_gap_minutes','stamps_per_scan_max','stamp_daily_limit','stamp_expiry_days']
    when 'event' then array['title','description','image_url','terms','badge','audience',
      'starts_at','ends_at','address','location','url','linked_offer_id']
    when 'business' then array['display_name','legal_name','vat_number','category_id','tags',
      'description','logo_url','banner_url','website','instagram','tiktok','phone',
      'default_check_method','allow_unconfirmed_location']
    when 'branch' then array['name','address_line1','address_line2','town','postcode',
      'country_code','location','radius_m','timezone','opening_hours','holiday_closures',
      'phone','instagram','banner_url','short_description']
  end
$$;

-- Keep only the keys in p_keys.
create or replace function private.jsonb_pick(p_obj jsonb, p_keys text[])
returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb)
  from jsonb_each(coalesce(p_obj, '{}'::jsonb)) e where e.key = any (p_keys)
$$;

-- Dynamic, whitelisted update. Values are cast by jsonb_populate_record, so a bad
-- value raises a normal type error. Geography accepts 'SRID=4326;POINT(lng lat)'.
create or replace function private.update_from_json(
  p_entity text, p_id uuid, p_changes jsonb, p_extra_set text default null)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tbl  text := private.entity_table(p_entity);
  v_keys text[] := array(select jsonb_object_keys(p_changes));
  v_set  text;
  v_ver  int;
begin
  if not v_keys <@ private.editable_columns(p_entity) then perform private.fail('field_not_editable'); end if;
  select string_agg(format('%I = r.%I', k, k), ', ') into v_set from unnest(v_keys) k;
  if p_extra_set is not null then v_set := concat_ws(', ', v_set, p_extra_set); end if;
  execute format(
    'update public.%I t set %s from jsonb_populate_record(null::public.%I, $1) r where t.id = $2 returning t.version',
    v_tbl, v_set, v_tbl)
  into v_ver using p_changes, p_id;
  return v_ver;
end $$;

-- C16: reverse a redemption and give the unit back. Used by undo_action and give-back.
-- Lock order matches redeem_offer: offers → offer_branches → daily counters.
create or replace function private.reverse_redemption(p_id uuid, p_actor uuid, p_reason text)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  c_all constant uuid := '00000000-0000-0000-0000-000000000000';
  r public.redemptions;
begin
  select * into r from public.redemptions where id = p_id for update;
  if not found or r.reversed_at is not null then return false; end if;

  update public.redemptions
     set reversed_at = now(), reversed_by = p_actor, reverse_reason = p_reason
   where id = p_id;

  update public.offers
     set redeemed_count = greatest(redeemed_count - 1, 0),
         status = case when status = 'sold_out' and (ends_at is null or ends_at > now())
                       then 'live'::public.content_status else status end
   where id = r.offer_id;
  if r.branch_id is not null then
    update public.offer_branches
       set redeemed_count = greatest(redeemed_count - 1, 0), sold_out_at = null
     where offer_id = r.offer_id and branch_id = r.branch_id;
  end if;
  update public.offer_daily_counters set count = greatest(count - 1, 0)
   where offer_id = r.offer_id and local_date = r.local_date
     and branch_id in (c_all, coalesce(r.branch_id, c_all));

  -- First-ever redemption reversed → withdraw the unpaid partner half.
  if r.first_ever and r.user_id is not null then
    update public.referrals set first_redemption_at = null where user_id = r.user_id;
    update public.partner_earnings pe set status = 'rejected'
      from public.referrals rf
     where rf.user_id = r.user_id and pe.referral_id = rf.id
       and pe.kind = 'first_redemption' and pe.status in ('pending', 'held');
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, reason)
  values (p_actor, private.current_actor_type(), 'redemption.reverse', 'public.redemptions', p_id::text, p_reason);
  perform private.broadcast('stock:offer:' || r.offer_id, 'stock', jsonb_build_object('branch_id', r.branch_id), false);
  return true;
end $$;

-- ============================================================
-- 2. Discovery
-- ============================================================

-- Discover tab in ONE call (§6.10). Score = 0.40 distance + 0.20 interests
-- + 0.20 popularity + 0.10 freshness + 0.10 featured − 0.30 if locked.
-- p_filters: {"categories":[uuid], "open_now":bool, "limited":bool,
--             "first_visit":bool, "students_only":bool}
create or replace function public.compute_feed(
  p_lat      double precision default null,
  p_lng      double precision default null,
  p_city     uuid default null,
  p_radius_m int default 5000,
  p_filters  jsonb default '{}'::jsonb,
  p_limit    int default 120)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v       record;
  v_now   timestamptz := now();
  v_rad   int := least(greatest(coalesce(p_radius_m, 5000), 500), 25000);
  v_lim   int := least(greatest(coalesce(p_limit, 120), 10), 200);
  v_pt    extensions.geography;
  v_cats  uuid[];
  v_out   jsonb;
begin
  select * into v from private.viewer_ctx();
  select coalesce(array_agg(x::uuid), '{}') into v_cats
  from jsonb_array_elements_text(coalesce(p_filters -> 'categories', '[]'::jsonb)) x;

  -- Device location, else chosen city centre (location refused, STU-23).
  if p_lat is not null and p_lng is not null then
    v_pt := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  else
    select c.centre into v_pt from public.cities c where c.id = coalesce(p_city, v.home_city);
  end if;
  if v_pt is null then
    return jsonb_build_object('offers', '[]'::jsonb, 'rows', '{}'::jsonb, 'reason', 'location_required');
  end if;

  with near as (                         -- GIST index on branches.location
    select br.id as branch_id, br.timezone, br.opening_hours, br.holiday_closures,
           extensions.st_distance(br.location, v_pt) as distance_m
    from public.branches br
    where br.status = 'active' and br.deleted_at is null
      and extensions.st_dwithin(br.location, v_pt, v_rad)
  ), cand as (
    select distinct on (o.id)                -- nearest valid branch per offer
      o.id, o.business_id, b.display_name as business_name, b.slug::text as business_slug, b.logo_url,
      o.title, o.image_url, o.audience, o.check_method, o.frequency, o.starts_at, o.ends_at,
      o.status, o.featured_weight, o.editors_pick, o.category_id, o.valid_slots,
      o.quantity_mode, o.total_quantity, o.redeemed_count,
      n.branch_id, n.distance_m, n.timezone, n.opening_hours, n.holiday_closures,
      ob.quantity as b_qty, ob.redeemed_count as b_red, ob.sold_out_at
    from near n
    join public.offer_branches ob on ob.branch_id = n.branch_id
    join public.offers o on o.id = ob.offer_id
    join public.businesses b on b.id = o.business_id and b.status = 'approved' and b.deleted_at is null
    where o.deleted_at is null and o.status in ('scheduled', 'live', 'sold_out')
      and (o.ends_at is null or o.ends_at > v_now)
      and (not o.age_18_plus or v.adult)
      and (o.audience = 'everyone' or v.show_student)
      and (cardinality(v_cats) = 0 or o.category_id = any (v_cats))
    order by o.id, n.distance_m
  ), scored as (
    select c.*,
      case when c.quantity_mode = 'shared' and c.total_quantity is not null
             then greatest(c.total_quantity - c.redeemed_count, 0)
           when c.quantity_mode = 'per_branch' and c.b_qty is not null
             then greatest(c.b_qty - c.b_red, 0) end                        as left_n,
      (c.audience = 'students_only' and not v.verified)                    as locked,
      (c.status = 'sold_out' or c.sold_out_at is not null)                 as sold_out,
      (c.starts_at > v_now)                                                as upcoming,
      private.offer_valid_at(c.valid_slots, c.opening_hours, c.holiday_closures,
                             v_now at time zone c.timezone)                as open_now,
      (c.frequency = 'first_visit' and v.uid is not null and exists (
         select 1 from public.redemptions r
         where r.user_id = v.uid and r.business_id = c.business_id and r.reversed_at is null)) as first_visit_used,
      ( 0.40 * greatest(0, 1 - c.distance_m / v_rad)
      + 0.20 * (case when c.category_id = any (v.interests) then 1 else 0 end)
      + 0.20 * coalesce(pop.popularity, 0)
        -- halves every 7 days; future starts count as brand new
      + 0.10 * power(0.5, greatest(extract(epoch from v_now - c.starts_at), 0) / 604800.0)
      + 0.10 * c.featured_weight / 10.0
      - case when c.audience = 'students_only' and not v.verified then 0.30 else 0 end ) as score
    from cand c
    left join public.mv_offer_popularity_7d pop on pop.offer_id = c.id
  ), filtered as (
    select * from scored s
    where (not coalesce((p_filters ->> 'open_now')::boolean, false)      or s.open_now)
      and (not coalesce((p_filters ->> 'limited')::boolean, false)       or s.left_n is not null)
      and (not coalesce((p_filters ->> 'first_visit')::boolean, false)   or s.frequency = 'first_visit')
      and (not coalesce((p_filters ->> 'students_only')::boolean, false) or s.audience = 'students_only')
  ), ranked as (
    select f.*, row_number() over (order by f.score desc, f.id) as rn from filtered f
  ), rows_raw as (       -- each row type numbered separately, top 15 kept
    select 'going_fast'::text as r, id, row_number() over (order by left_n, distance_m) as o
      from ranked where left_n > 0 and not upcoming and not sold_out and not locked
    union all select 'starting_soon', id, row_number() over (order by starts_at)
      from ranked where upcoming and starts_at <= v_now + interval '7 days'
    union all select 'first_visits', id, row_number() over (order by score desc)
      from ranked where frequency = 'first_visit' and not first_visit_used and not upcoming and not sold_out
    union all select 'top_picks', id, row_number() over (order by score desc)
      from ranked where not upcoming and not sold_out
    union all select 'open_now', id, row_number() over (order by distance_m)
      from ranked where open_now and not upcoming and not sold_out
    union all select 'ending_soon', id, row_number() over (order by ends_at)
      from ranked where ends_at <= v_now + interval '72 hours' and not upcoming and not sold_out
    union all select 'favourites', k.id, row_number() over (order by f.created_at desc)
      from ranked k join public.favourites f on f.offer_id = k.id and f.user_id = v.uid
  ), rws as (select * from rows_raw where o <= 15)
  select jsonb_build_object(
    'generated_at', v_now,
    'radius_m', v_rad,
    -- every offer referenced by a row is included, plus the top v_lim by score
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', k.id, 'business_id', k.business_id, 'business_name', k.business_name,
               'business_slug', k.business_slug, 'logo_url', k.logo_url, 'branch_id', k.branch_id,
               'title', k.title, 'image_url', k.image_url, 'audience', k.audience,
               'check_method', k.check_method, 'frequency', k.frequency,
               'starts_at', k.starts_at, 'ends_at', k.ends_at, 'left', k.left_n,
               'sold_out', k.sold_out, 'locked', k.locked, 'open_now', k.open_now,
               'first_visit_used', k.first_visit_used, 'distance_m', round(k.distance_m::numeric),
               'editors_pick', k.editors_pick) order by k.score desc)
      from ranked k
      where k.rn <= v_lim or k.id in (select id from rws)), '[]'::jsonb),
    'rows', coalesce((
      select jsonb_object_agg(g.r, g.ids)
      from (select r, jsonb_agg(id order by o) as ids from rws group by r) g), '{}'::jsonb),
    'brands_online', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', a.id, 'brand_name', a.brand_name, 'title', a.title, 'image_url', a.image_url,
               'audience', a.audience, 'has_code', a.has_code,
               'locked', a.audience = 'students_only' and not v.verified))
      from (select * from public.v_public_affiliate_offers x
            where x.audience = 'everyone' or v.show_student
            order by x.featured_weight desc, x.starts_at desc limit 15) a), '[]'::jsonb))
  into v_out;

  return v_out;
end $$;

-- Branches near a point, nearest first. "inside" is a UI hint only (+20 m);
-- redemption re-checks with svc_geofence_result.
create or replace function public.nearby_branches(
  p_lat double precision, p_lng double precision, p_radius_m int default 1000, p_limit int default 30)
returns table (branch_id uuid, business_id uuid, business_name text, business_slug text,
               branch_name text, branch_slug text, logo_url text, distance_m numeric,
               radius_m smallint, inside boolean)
language sql stable security definer set search_path = '' as $$
  select br.id, br.business_id, b.display_name, b.slug::text, br.name, br.slug::text, b.logo_url,
         round(extensions.st_distance(br.location, pt.g)::numeric, 1),
         br.radius_m,
         extensions.st_distance(br.location, pt.g) <= br.radius_m + 20
  from (select extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography as g) pt
  join public.branches br
    on extensions.st_dwithin(br.location, pt.g, least(greatest(p_radius_m, 10), 25000))
  join public.businesses b on b.id = br.business_id and b.status = 'approved' and b.deleted_at is null
  where br.status = 'active' and br.deleted_at is null
  order by br.location operator(extensions.<->) pt.g          -- KNN ordering
  limit least(greatest(p_limit, 1), 50)
$$;

-- "You're here" card (F05). Null when not inside a branch or the fix is poor.
create or replace function public.you_are_here(
  p_lat double precision, p_lng double precision, p_accuracy_m numeric default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v record;
  n record;
begin
  -- A 100 m+ fix would claim "you're at X" when you're next door.
  if coalesce(p_accuracy_m, 999) > private.setting_num('feed.here_accuracy_max_m', 100) then return null; end if;
  select * into v from private.viewer_ctx();
  select * into n from public.nearby_branches(p_lat, p_lng, 60, 5) nb where nb.inside limit 1;
  if not found then return null; end if;

  return jsonb_build_object(
    'branch', to_jsonb(n),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'title', o.title, 'audience', o.audience, 'check_method', o.check_method,
               'blocked_reason', case when v.uid is null then 'sign_in_required'
                                      else private.offer_block_reason(v.uid, o.id, n.branch_id) end)
             order by o.featured_weight desc, o.title)
      from public.offers o
      join public.offer_branches ob on ob.offer_id = o.id and ob.branch_id = n.branch_id
      where o.deleted_at is null and o.status in ('live', 'scheduled', 'sold_out')
        and (o.ends_at is null or o.ends_at > now())
        and (not o.age_18_plus or v.adult)
        and (o.audience = 'everyone' or v.show_student)), '[]'::jsonb),
    'cards', case when v.uid is not null and private.loyalty_active(n.business_id) then coalesce((
      select jsonb_agg(jsonb_build_object('template_id', t.id, 'title', t.title, 'reward', t.reward_text,
                                          'required', t.stamps_required,
                                          'cards', private.cards_payload(v.uid, t.id)))
      from public.punch_card_templates t
      where t.status = 'live' and t.deleted_at is null
        and n.branch_id = any (private.template_branch_ids(t.id))), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;

-- Map viewport (Browse tab). Points normally; grid clusters when too many pins
-- (§6.8). Cell ≈ 64 px at the given zoom (256 px tiles).
create or replace function public.map_branches(
  p_west double precision, p_south double precision, p_east double precision, p_north double precision,
  p_zoom int default null, p_filters jsonb default '{}'::jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v      record;
  v_env  extensions.geometry;
  v_max  int := private.setting_num('map.cluster_threshold', 2000)::int;
  v_cell double precision := case when p_zoom is not null then 360.0 / power(2, p_zoom) / 4 end;
  v_cats uuid[];
  v_out  jsonb;
begin
  if p_east <= p_west or p_north <= p_south then perform private.fail('invalid_bounds'); end if;
  select * into v from private.viewer_ctx();
  select coalesce(array_agg(x::uuid), '{}') into v_cats
  from jsonb_array_elements_text(coalesce(p_filters -> 'categories', '[]'::jsonb)) x;
  v_env := extensions.st_makeenvelope(p_west, p_south, p_east, p_north, 4326);

  with pins as (
    select br.id as branch_id, br.business_id, b.display_name as business_name,
           b.slug::text as business_slug, br.slug::text as branch_slug, b.logo_url, b.category_id,
           extensions.st_y(br.location::extensions.geometry) as lat,
           extensions.st_x(br.location::extensions.geometry) as lng,
           count(*) filter (where o.status = 'live' and o.starts_at <= now()) as live_offers,
           bool_or(o.total_quantity is not null or ob.quantity is not null) as has_limited,
           bool_or(o.frequency = 'first_visit') as has_first_visit,
           bool_or(o.audience = 'students_only') as has_students_only
    from public.branches br
    join public.businesses b on b.id = br.business_id and b.status = 'approved' and b.deleted_at is null
    join public.offer_branches ob on ob.branch_id = br.id
    join public.offers o on o.id = ob.offer_id
    where br.location::extensions.geometry operator(extensions.&&) v_env   -- geometry GIST (C4)
      and br.status = 'active' and br.deleted_at is null
      and o.deleted_at is null and o.status in ('scheduled', 'live', 'sold_out')
      and (o.ends_at is null or o.ends_at > now())
      and (not o.age_18_plus or v.adult)
      and (o.audience = 'everyone' or v.show_student)
      and (cardinality(v_cats) = 0 or b.category_id = any (v_cats))
    group by br.id, b.id
    having (not coalesce((p_filters ->> 'limited')::boolean, false)       or bool_or(o.total_quantity is not null or ob.quantity is not null))
       and (not coalesce((p_filters ->> 'first_visit')::boolean, false)   or bool_or(o.frequency = 'first_visit'))
       and (not coalesce((p_filters ->> 'students_only')::boolean, false) or bool_or(o.audience = 'students_only'))
  ), meta as (select count(*) as n from pins)
  select case
    when (select n from meta) > v_max and v_cell is not null then jsonb_build_object(
      'mode', 'clusters',
      'items', (select jsonb_agg(jsonb_build_object('count', g.n, 'lat', g.lat, 'lng', g.lng))
                from (select count(*) as n, avg(lat) as lat, avg(lng) as lng
                      from pins group by floor(lat / v_cell), floor(lng / v_cell)) g))
    else jsonb_build_object(
      'mode', 'points',
      'truncated', (select n from meta) > v_max,
      'items', coalesce((select jsonb_agg(to_jsonb(p)) from (select * from pins limit v_max) p), '[]'::jsonb))
  end into v_out;
  return v_out;
end $$;

-- Search (§6.9): full-text + word trigram on title and business name, accent-insensitive.
-- Score = 0.5 text rank + 0.3 similarity + 0.2 distance − 0.3 if locked. Offset paging, 30 max.
create or replace function public.search_offers(
  p_q text, p_lat double precision default null, p_lng double precision default null,
  p_city uuid default null, p_radius_m int default 25000, p_offset int default 0, p_limit int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v     record;
  v_q   text := private.f_unaccent(lower(trim(coalesce(p_q, ''))));
  v_ts  tsquery;
  v_pt  extensions.geography;
  v_rad int := least(greatest(coalesce(p_radius_m, 25000), 1000), 50000);
  v_lim int := least(greatest(coalesce(p_limit, 30), 1), 30);
  v_off int := greatest(coalesce(p_offset, 0), 0);
  v_out jsonb;
begin
  if char_length(v_q) < 2 then return jsonb_build_object('results', '[]'::jsonb, 'next_offset', null); end if;
  v_ts := websearch_to_tsquery('simple', v_q);
  select * into v from private.viewer_ctx();
  if p_lat is not null and p_lng is not null then
    v_pt := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
  else
    select c.centre into v_pt from public.cities c where c.id = coalesce(p_city, v.home_city);
  end if;
  if v_pt is null then
    return jsonb_build_object('results', '[]'::jsonb, 'next_offset', null, 'reason', 'location_required');
  end if;

  with near as (
    select br.id as branch_id, extensions.st_distance(br.location, v_pt) as distance_m
    from public.branches br
    where br.status = 'active' and br.deleted_at is null
      and extensions.st_dwithin(br.location, v_pt, v_rad)
  ), cand as (
    select distinct on (o.id)
      o.id, o.business_id, b.display_name as business_name, b.slug::text as business_slug, b.logo_url,
      o.title, o.image_url, o.audience, o.check_method, o.status, o.search_tsv,
      private.f_unaccent(lower(o.title)) as title_n,
      private.f_unaccent(lower(b.display_name)) as biz_n,
      n.branch_id, n.distance_m
    from near n
    join public.offer_branches ob on ob.branch_id = n.branch_id
    join public.offers o on o.id = ob.offer_id
    join public.businesses b on b.id = o.business_id and b.status = 'approved' and b.deleted_at is null
    where o.deleted_at is null and o.status in ('scheduled', 'live', 'sold_out')
      and (o.ends_at is null or o.ends_at > now())
      and (not o.age_18_plus or v.adult)
      and (o.audience = 'everyone' or v.show_student)
      and (o.search_tsv @@ v_ts
           -- word similarity suits short queries inside longer titles ("bubbl" → "Bubble tea")
           or v_q operator(extensions.<%) private.f_unaccent(lower(o.title))
           or v_q operator(extensions.<%) private.f_unaccent(lower(b.display_name)))
    order by o.id, n.distance_m
  ), scored as (
    select c.*,
      ( 0.5 * ts_rank(c.search_tsv, v_ts)
      + 0.3 * greatest(extensions.word_similarity(v_q, c.title_n), extensions.word_similarity(v_q, c.biz_n))
      + 0.2 * greatest(0, 1 - c.distance_m / v_rad)
      - case when c.audience = 'students_only' and not v.verified then 0.3 else 0 end) as score
    from cand c
  ), page as (
    select * from scored order by score desc, id offset v_off limit v_lim + 1   -- +1 → is there a next page?
  )
  select jsonb_build_object(
    'results', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'business_id', x.business_id, 'business_name', x.business_name,
               'business_slug', x.business_slug, 'logo_url', x.logo_url, 'branch_id', x.branch_id,
               'title', x.title, 'image_url', x.image_url, 'audience', x.audience,
               'check_method', x.check_method, 'status', x.status,
               'locked', x.audience = 'students_only' and not v.verified,
               'distance_m', round(x.distance_m::numeric)) order by x.score desc, x.id)
      from (select * from page order by score desc, id limit v_lim) x), '[]'::jsonb),
    'next_offset', case when (select count(*) from page) > v_lim then v_off + v_lim end)
  into v_out;
  return v_out;
end $$;

-- View counting (INF-08): once per viewer per offer per hour.
-- Guests pass a random session id from the app. Views are an estimate (they can be
-- inflated by a determined guest); never use them for billing.
create or replace function public.record_offer_view(p_offer uuid, p_session text default null)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_key  text := coalesce((select auth.uid())::text, nullif(p_session, ''));
  v_hash text;
  v_n    int;
begin
  if v_key is null then return; end if;
  -- Daily rotating salt: hashes can't be linked across days.
  v_hash := encode(extensions.digest(v_key || ':' || current_date::text || ':' ||
                   coalesce(private.vault_secret('view_salt'), ''), 'sha256'), 'hex');
  insert into private.view_dedupe (viewer_hash, offer_id, hour_bucket)
  values (v_hash, p_offer, date_trunc('hour', now()))
  on conflict do nothing;
  get diagnostics v_n = row_count;
  if v_n = 1 and exists (select 1 from public.offers o where o.id = p_offer and o.deleted_at is null) then
    insert into public.offer_views_daily (offer_id, day, views) values (p_offer, current_date, 1)
    on conflict (offer_id, day) do update set views = public.offer_views_daily.views + 1;
  end if;
end $$;

-- Per-student state for the deal page button (F04).
create or replace function public.get_offer_state(p_offer uuid, p_branch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  o        public.offers;
  v_reason text;
  v_last   timestamptz;
  v_tz     text := 'Europe/London';
  v_again  timestamptz;
begin
  if v_uid is null then return jsonb_build_object('blocked_reason', 'sign_in_required'); end if;
  select * into o from public.offers where id = p_offer and deleted_at is null;
  if not found then return jsonb_build_object('blocked_reason', 'not_found'); end if;
  v_reason := private.offer_block_reason(v_uid, p_offer, p_branch);
  if p_branch is not null then select b.timezone into v_tz from public.branches b where b.id = p_branch; end if;

  if v_reason in ('cooldown', 'already_used') then
    select max(r.created_at) into v_last from public.redemptions r
    where r.user_id = v_uid and r.offer_id = p_offer and r.reversed_at is null;
    v_again := case
      when v_reason = 'cooldown' then v_last + make_interval(mins => o.cooldown_minutes)
      when o.frequency = 'daily' then ((date_trunc('day', now() at time zone v_tz) + interval '1 day') at time zone v_tz)
      when o.frequency = 'weekly' then v_last + interval '7 days'
    end;   -- first visit: never again (null)
  end if;
  return jsonb_build_object('blocked_reason', v_reason, 'available_again_at', v_again,
                            'last_redeemed_at', v_last);
end $$;

-- C15: wallet with template titles and business names.
create or replace function public.get_my_wallet()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'member_code', (select p.member_code from public.profiles p where p.id = (select auth.uid())),
    'cards', coalesce((
      select jsonb_agg(jsonb_build_object(
               'card_id', c.id, 'status', c.status, 'stamps', c.stamps_count,
               'required', t.stamps_required, 'title', t.title, 'reward', t.reward_text,
               'business_id', b.id, 'business_name', b.display_name, 'business_slug', b.slug,
               'logo_url', b.logo_url, 'last_stamp_at', c.last_stamp_at)
             order by (c.status = 'reward_ready') desc, c.last_stamp_at desc nulls last)
      from public.punch_cards c
      join public.punch_card_templates t on t.id = c.template_id
      join public.businesses b on b.id = c.business_id
      where c.user_id = (select auth.uid()) and c.status in ('active', 'reward_ready', 'frozen')), '[]'::jsonb))
$$;

-- C15: history (redemptions + stamp actions), cursor = created_at of the last item.
create or replace function public.get_my_history(p_before timestamptz default null, p_limit int default 30)
returns jsonb language sql stable security definer set search_path = '' as $$
  with items as (
    select 'redemption' as type, r.id, r.created_at, o.title, b.display_name as business_name,
           br.name as branch_name, r.method::text as detail, 1 as count, r.reversed_at is not null as reversed,
           r.offer_id, r.branch_id
    from public.redemptions r
    join public.offers o on o.id = r.offer_id
    join public.businesses b on b.id = r.business_id
    left join public.branches br on br.id = r.branch_id
    where r.user_id = (select auth.uid())
    union all
    select 'stamps', min(st.action_id::text)::uuid, min(st.created_at), min(t.title), min(b.display_name),
           min(br.name), min(st.kind), count(*)::int, bool_and(st.reversed_at is not null),
           null::uuid, min(st.branch_id::text)::uuid
    from public.stamps st
    join public.punch_cards c on c.id = st.card_id
    join public.punch_card_templates t on t.id = c.template_id
    join public.businesses b on b.id = st.business_id
    left join public.branches br on br.id = st.branch_id
    where c.user_id = (select auth.uid()) and st.kind = 'scan'
    group by st.action_id
  )
  select coalesce(jsonb_agg(to_jsonb(i) order by i.created_at desc), '[]'::jsonb)
  from (select * from items
        where p_before is null or created_at < p_before
        order by created_at desc
        limit least(greatest(coalesce(p_limit, 30), 1), 50)) i
$$;

-- ============================================================
-- 3. Business stats (F23). People-counts below 10 return null.
-- ============================================================
create or replace function public.business_stats(
  p_business uuid, p_from timestamptz, p_to timestamptz, p_branch uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_admin boolean := private.is_admin();
  v_owner boolean := private.is_business_owner(p_business);
  v_br    uuid[];
  v_out   jsonb;
begin
  if p_to <= p_from or p_to - p_from > interval '400 days' then perform private.fail('invalid_range'); end if;
  v_br := case when v_admin
               then (select coalesce(array_agg(b.id), '{}') from public.branches b where b.business_id = p_business)
               else private.managed_branch_ids(p_business, 'stats') end;
  if cardinality(v_br) = 0 then perform private.fail('not_allowed'); end if;
  if p_branch is not null then
    if not p_branch = any (v_br) then perform private.fail('not_allowed'); end if;
    v_br := array[p_branch];
  end if;

  with r as (
    select * from public.redemptions x
    where x.business_id = p_business and x.reversed_at is null
      and x.created_at >= p_from and x.created_at < p_to
      -- online redemptions have no branch → owners/admins only, whole-business view only
      and (x.branch_id = any (v_br) or (x.branch_id is null and (v_owner or v_admin) and p_branch is null))
  ), offers_in_scope as (
    select distinct ob.offer_id from public.offer_branches ob where ob.branch_id = any (v_br)
  ), st as (
    select * from public.stamps s
    where s.business_id = p_business and s.kind = 'scan' and s.reversed_at is null
      and s.branch_id = any (v_br) and s.created_at >= p_from and s.created_at < p_to
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'branch_ids', to_jsonb(v_br), 'suppressed_below', 10,
    'redemptions', jsonb_build_object(
      'confirmed',    (select count(*) from r where method in ('swipe', 'offer_scan', 'id_scan')),
      'location_unconfirmed', (select count(*) from r where geo_result = 'unconfirmed'),
      'code_reveals', (select count(*) from r where method in ('till_code_reveal', 'online_code_reveal')),
      'online_clicks',(select count(*) from r where method = 'online_click'),
      'by_method',    (select coalesce(jsonb_object_agg(method, n), '{}') from (select method, count(*) n from r group by method) m),
      'daily',        (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'n', n) order by d), '[]')
                       from (select local_date d, count(*) n from r group by local_date) dd)),
    'people', jsonb_build_object(
      'unique_students', private.k_anon((select count(distinct user_id) from r)),
      -- first ever redemption at this business falls inside the period
      'first_time', private.k_anon((select count(distinct r.user_id) from r
                     where not exists (select 1 from public.redemptions x
                                       where x.user_id = r.user_id and x.business_id = p_business
                                         and x.reversed_at is null and x.created_at < r.created_at))),
      'repeat_30d', private.k_anon((select count(*) from (
                     select user_id from r where created_at >= p_to - interval '30 days'
                     group by user_id having count(*) >= 2) rep)),
      'followers', private.k_anon((select count(*) from public.follows f
                     where f.business_id = p_business and (f.branch_id is null or f.branch_id = any (v_br)))),
      'saves', private.k_anon((select count(*) from public.favourites f
                     where f.offer_id in (select offer_id from offers_in_scope)))),
    'views', (select coalesce(sum(v.views), 0) from public.offer_views_daily v
              where v.offer_id in (select offer_id from offers_in_scope)
                and v.day >= p_from::date and v.day < p_to::date),
    'punch_cards', jsonb_build_object(
      'stamps_given', (select count(*) from st),
      'rewards_redeemed', (select count(*) from public.punch_cards c
                           where c.business_id = p_business and c.completed_at >= p_from and c.completed_at < p_to
                             and c.reward_redeemed_branch_id = any (v_br)),
      -- cards aren't branch-specific → owners/admins only
      'active_cards', case when v_owner or v_admin then private.k_anon((
                        select count(*) from public.punch_cards c
                        where c.business_id = p_business and c.status in ('active', 'reward_ready'))) end),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'offer_id', o.id, 'title', o.title, 'status', o.status, 'frequency', o.frequency,
               'redemptions', (select count(*) from r where r.offer_id = o.id),
               'left', case when o.quantity_mode = 'shared' and o.total_quantity is not null
                            then greatest(o.total_quantity - o.redeemed_count, 0) end,
               'branches', (select jsonb_agg(jsonb_build_object(
                              'branch_id', ob.branch_id,
                              'left', case when ob.quantity is not null then greatest(ob.quantity - ob.redeemed_count, 0) end,
                              'sold_out_after', ob.sold_out_at - greatest(o.starts_at, o.approved_at)))
                            from public.offer_branches ob where ob.offer_id = o.id and ob.branch_id = any (v_br)))
             order by o.created_at desc)
      from public.offers o
      where o.id in (select offer_id from offers_in_scope) and o.deleted_at is null), '[]'::jsonb))
  into v_out;
  return v_out;
end $$;

-- ============================================================
-- 4. Offer workflow (business side)
-- ============================================================

-- Draft / changes requested → awaiting owner or pending review (BP-38, D35, D27).
create or replace function public.submit_offer(p_offer uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  o        public.offers;
  b        public.businesses;
  v_active int;
  v_next   public.content_status;
begin
  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  select * into b from public.businesses where id = o.business_id;
  if not private.scope_editable(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_allowed');
  end if;
  if o.status not in ('draft', 'changes_requested') then perform private.fail('not_editable'); end if;
  if b.status in ('rejected', 'suspended') or b.deleted_at is not null then perform private.fail('business_inactive'); end if;
  if o.image_url is null then perform private.fail('image_required'); end if;
  if o.ends_at is not null and o.ends_at <= now() then perform private.fail('ended'); end if;
  if not o.is_online and not exists (select 1 from public.offer_branches ob where ob.offer_id = o.id) then
    perform private.fail('branch_required');
  end if;
  if o.quantity_mode = 'per_branch' and exists (
       select 1 from public.offer_branches ob where ob.offer_id = o.id and ob.quantity is null) then
    perform private.fail('branch_quantity_required');
  end if;

  -- Free plan: 1 live offer for the whole business, counting anything heading live or paused.
  if b.plan = 'free' and not b.plan_exception then
    select count(*) into v_active from public.offers x
    where x.business_id = b.id and x.id <> o.id and x.deleted_at is null
      and x.status in ('awaiting_owner', 'pending_review', 'scheduled', 'live', 'sold_out', 'paused');
    if v_active >= private.setting_num('plan.free_live_offers', 1) then perform private.fail('plan_limit'); end if;
  end if;

  v_next := case when private.business_role(b.id) = 'manager' and b.owner_approval_required
                 then 'awaiting_owner' else 'pending_review' end;

  perform set_config('stuco.actor_type', 'business_user', true);
  update public.offers
     set status = v_next, submitted_at = now(), change_request_note = null,
         rejection_reason = null, last_edited_by = v_uid
   where id = o.id;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', 'offer.submit', 'public.offers', o.id::text, jsonb_build_object('status', v_next));

  if v_next = 'awaiting_owner' then
    perform private.enqueue_many('content.status_changed', private.business_owner_ids(b.id), b.id,
      jsonb_build_object('entity', 'offer', 'id', o.id, 'status', v_next, 'title', o.title),
      'awaiting_owner:' || o.id || ':' || extract(epoch from now())::bigint);
  else
    perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'offer', 'id', o.id));
  end if;
  return jsonb_build_object('status', v_next);
end $$;

-- Owner approves (→ STUCO review) or sends back a manager's content (BP-80).
create or replace function public.owner_review_offer(p_offer uuid, p_approve boolean, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  o     public.offers;
  v_next public.content_status;
begin
  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if not private.is_business_owner(o.business_id) then perform private.fail('not_allowed'); end if;
  if o.status <> 'awaiting_owner' then perform private.fail('not_awaiting_owner'); end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then perform private.fail('note_required'); end if;

  v_next := case when p_approve then 'pending_review' else 'changes_requested' end;
  update public.offers
     set status = v_next, change_request_note = case when p_approve then null else p_note end
   where id = o.id;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (v_uid, 'business_user', 'offer.owner_review', 'public.offers', o.id::text,
          jsonb_build_object('status', v_next), p_note);
  if o.created_by is not null and o.created_by <> v_uid then
    perform private.enqueue('content.status_changed', o.created_by, o.business_id,
      jsonb_build_object('entity', 'offer', 'id', o.id, 'status', v_next, 'note', p_note), null);
  end if;
  if p_approve then
    perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'offer', 'id', o.id));
  end if;
  return jsonb_build_object('status', v_next);
end $$;

-- Editing live content (BP-39). Timing and limits apply instantly; content,
-- audience and redemption method go to pending_changes while the live version stays.
-- p_changes may include "branch_limits": [{"branch_id","quantity","total_limit","daily_limit"}]
-- and "end_now": true.
create or replace function public.submit_live_edit(p_offer uuid, p_changes jsonb, p_expected_version int)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  c_instant constant text[] := array['ends_at','total_limit','daily_limit','valid_slots',
                                     'frequency','cooldown_minutes','total_quantity'];
  c_review  constant text[] := array['title','description','image_url','terms','category_id','audience',
                                     'age_18_plus','check_method','allow_swipe','till_code',
                                     'reveal_only_at_branch','url'];
  o         public.offers;
  v_keys    text[];
  v_inst    jsonb;
  v_rev     jsonb;
  bl        jsonb;
  v_has_cap boolean;
begin
  v_keys := array(select jsonb_object_keys(coalesce(p_changes, '{}'::jsonb) - 'branch_limits' - 'end_now'));
  if not v_keys <@ (c_instant || c_review) then perform private.fail('field_not_editable'); end if;

  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if o.status not in ('scheduled', 'live', 'sold_out', 'paused') then perform private.fail('not_live'); end if;
  if not private.scope_editable(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_allowed');
  end if;
  if p_expected_version is not null and o.version <> p_expected_version then
    perform private.fail('version_conflict', jsonb_build_object('current_version', o.version));
  end if;

  perform set_config('stuco.actor_type', 'business_user', true);
  perform set_config('stuco.change_source', 'business', true);

  -- End now
  if coalesce((p_changes ->> 'end_now')::boolean, false) then
    update public.offers set ends_at = now(), status = 'ended', last_edited_by = v_uid where id = o.id;
    return jsonb_build_object('status', 'ended');
  end if;

  v_inst := private.jsonb_pick(p_changes, c_instant);
  v_rev  := private.jsonb_pick(p_changes, c_review);

  if v_inst ? 'ends_at' and (v_inst ->> 'ends_at') is not null and (v_inst ->> 'ends_at')::timestamptz <= now() then
    perform private.fail('ends_in_past');
  end if;
  if v_inst ? 'total_quantity' and (v_inst ->> 'total_quantity') is not null
     and (v_inst ->> 'total_quantity')::int < o.redeemed_count then
    perform private.fail('below_redeemed');
  end if;

  if v_inst <> '{}'::jsonb then
    perform private.update_from_json('offer', o.id, v_inst, format('last_edited_by = %L', v_uid));
  end if;

  -- Per-branch quantities/limits, only for branches in the caller's scope.
  for bl in select * from jsonb_array_elements(coalesce(p_changes -> 'branch_limits', '[]'::jsonb)) loop
    if not private.can_manage_branch((bl ->> 'branch_id')::uuid, 'content') then perform private.fail('not_allowed'); end if;
    update public.offer_branches ob
       set quantity    = case when bl ? 'quantity' then (bl ->> 'quantity')::int else ob.quantity end,
           total_limit = case when bl ? 'total_limit' then (bl ->> 'total_limit')::int else ob.total_limit end,
           daily_limit = case when bl ? 'daily_limit' then (bl ->> 'daily_limit')::int else ob.daily_limit end
     where ob.offer_id = o.id and ob.branch_id = (bl ->> 'branch_id')::uuid;
    if not found then perform private.fail('not_at_branch'); end if;
    -- Re-open the branch if new caps leave room (CHECK constraint stops quantity < redeemed).
    update public.offer_branches ob
       set sold_out_at = null
     where ob.offer_id = o.id and ob.branch_id = (bl ->> 'branch_id')::uuid
       and (ob.quantity is null or ob.redeemed_count < ob.quantity)
       and (ob.total_limit is null or ob.redeemed_count < ob.total_limit);
  end loop;

  -- Sold out → live again if capacity was added.
  select (o2.quantity_mode = 'shared' and (o2.total_quantity is null or o2.redeemed_count < o2.total_quantity)
          and (o2.total_limit is null or o2.redeemed_count < o2.total_limit))
      or (o2.quantity_mode = 'per_branch' and exists (
            select 1 from public.offer_branches ob where ob.offer_id = o2.id and ob.sold_out_at is null))
    into v_has_cap from public.offers o2 where o2.id = o.id;
  if o.status = 'sold_out' and v_has_cap then
    update public.offers set status = 'live' where id = o.id;
  end if;

  if v_rev <> '{}'::jsonb then
    perform jsonb_populate_record(null::public.offers, v_rev);     -- type-check now, not at approval
    update public.offers
       set pending_changes = coalesce(pending_changes, '{}'::jsonb) || v_rev,
           pending_submitted_at = now(), last_edited_by = v_uid
     where id = o.id;
    perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', 'offer', 'id', o.id));
  end if;

  return jsonb_build_object(
    'status', (select status from public.offers where id = o.id),
    'applied', to_jsonb(array(select jsonb_object_keys(v_inst))),
    'pending_review', to_jsonb(array(select jsonb_object_keys(v_rev))));
end $$;

-- Pause / resume (owner or manager). Businesses can't resume STUCO or system pauses (C14).
create or replace function public.set_offer_paused(p_offer uuid, p_paused boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  o     public.offers;
  v_next public.content_status;
begin
  select * into o from public.offers where id = p_offer and deleted_at is null for update;
  if not found then perform private.fail('not_found'); end if;
  if not private.scope_editable(o.business_id, private.offer_branch_ids(o.id), o.created_by) then
    perform private.fail('not_allowed');
  end if;

  if p_paused then
    if o.status not in ('scheduled', 'live', 'sold_out') then perform private.fail('not_live'); end if;
    v_next := 'paused';
    update public.offers set status = 'paused', paused_by = 'business' where id = o.id;
  else
    if o.status <> 'paused' then perform private.fail('not_paused'); end if;
    if o.paused_by <> 'business' then perform private.fail('paused_by_stuco'); end if;
    if o.ends_at is not null and o.ends_at <= now() then perform private.fail('ended'); end if;
    v_next := case
      when o.starts_at > now() then 'scheduled'
      when o.quantity_mode = 'shared' and o.total_quantity is not null and o.redeemed_count >= o.total_quantity then 'sold_out'
      else 'live' end;
    update public.offers set status = v_next, paused_by = null where id = o.id;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'business_user', case when p_paused then 'offer.pause' else 'offer.resume' end,
          'public.offers', o.id::text, jsonb_build_object('status', v_next));
  return jsonb_build_object('status', v_next);
end $$;

-- ============================================================
-- 5. Admin editing and moderation (F12)
-- ============================================================

-- Core admin edit with optimistic locking and business notification.
create or replace function private.apply_admin_edit(
  p_entity text, p_id uuid, p_changes jsonb, p_reason text, p_size text, p_expected int)
returns int language plpgsql volatile security definer set search_path = '' as $$
declare
  v_tbl  text := private.entity_table(p_entity);
  v_ver  int;
  v_new  int;
  v_biz  uuid;
  v_keys text[] := array(select jsonb_object_keys(coalesce(p_changes, '{}'::jsonb)));
begin
  if v_tbl is null then perform private.fail('invalid_entity'); end if;
  if cardinality(v_keys) = 0 then perform private.fail('no_changes'); end if;
  if coalesce(trim(p_reason), '') = '' then perform private.fail('reason_required'); end if;
  if p_size not in ('minor', 'major') then perform private.fail('invalid_change_size'); end if;

  execute format('select version from public.%I where id = $1 for update', v_tbl) into v_ver using p_id;
  if v_ver is null then perform private.fail('not_found'); end if;
  if p_expected is not null and p_expected <> v_ver then
    perform private.fail('version_conflict', jsonb_build_object('current_version', v_ver));
  end if;

  -- Read by tg_content_version and tg_audit (0009).
  perform set_config('stuco.actor_type', 'admin', true);
  perform set_config('stuco.change_source', 'admin', true);
  perform set_config('stuco.change_size', p_size, true);
  perform set_config('stuco.change_reason', p_reason, true);

  v_new := private.update_from_json(p_entity, p_id, p_changes,
    case when p_entity in ('offer', 'punch_card_template', 'event')
         then format('edited_by_stuco = true, last_edited_by = %L', (select auth.uid())) end);

  -- Admin's value wins over a pending business edit of the same field.
  if p_entity = 'offer' then
    update public.offers
       set pending_changes = nullif(pending_changes - v_keys, '{}'::jsonb)
     where id = p_id and pending_changes is not null;
  end if;

  v_biz := private.content_business_id(p_entity, p_id);
  if p_size = 'major' then
    perform private.enqueue_many('content.edited_by_stuco', private.business_owner_ids(v_biz), v_biz,
      jsonb_build_object('entity', p_entity, 'id', p_id, 'version', v_new, 'reason', p_reason),
      'edit:' || p_entity || ':' || p_id || ':' || v_new);
  else
    -- One digest per business per day; notify builds it from content_versions.
    perform private.enqueue_many('content.edited_by_stuco', private.business_owner_ids(v_biz), v_biz,
      jsonb_build_object('digest', true, 'date', current_date),
      'edit_digest:' || v_biz || ':' || current_date);
  end if;
  return v_new;
end $$;

create or replace function public.admin_edit_content(
  p_entity text, p_id uuid, p_expected_version int, p_changes jsonb,
  p_reason text, p_change_size text default 'minor')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if not private.is_admin('{super_admin,moderator}')
     and not (p_entity in ('business', 'branch') and private.is_admin('{sales}')) then
    perform private.fail('not_allowed');
  end if;
  return jsonb_build_object('version',
    private.apply_admin_edit(p_entity, p_id, p_changes, p_reason, p_change_size, p_expected_version));
end $$;

-- Restore = a NEW version whose content is an old snapshot (history is never rewritten).
create or replace function public.admin_restore_version(
  p_entity text, p_id uuid, p_version int, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare v_snap jsonb;
begin
  if not private.is_admin('{super_admin,moderator}') then perform private.fail('not_allowed'); end if;
  select cv.snapshot into v_snap from public.content_versions cv
  where cv.entity = p_entity and cv.entity_id = p_id and cv.version = p_version;
  if not found then perform private.fail('version_not_found'); end if;
  return jsonb_build_object('version', private.apply_admin_edit(
    p_entity, p_id, private.jsonb_pick(v_snap, private.editable_columns(p_entity)),
    format('Restored version %s: %s', p_version, coalesce(p_reason, '')), 'major', null));
end $$;

-- Apply a business's pending live edit after approval.
create or replace function private.apply_offer_pending(p_offer uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare v_p jsonb;
begin
  select pending_changes into v_p from public.offers where id = p_offer for update;
  if v_p is null then return; end if;
  perform set_config('stuco.change_source', 'business', true);       -- content came from the business
  perform set_config('stuco.change_reason', 'Live edit approved', true);
  perform private.update_from_json('offer', p_offer,
    private.jsonb_pick(v_p, private.editable_columns('offer')),
    'pending_changes = null, pending_submitted_at = null');
end $$;

-- The six moderation actions: approve, approve_with_edits, request_changes,
-- reject (policy only), pause, archive.
create or replace function public.admin_moderate(
  p_entity text, p_id uuid, p_action text,
  p_reason text default null, p_note text default null,
  p_changes jsonb default null, p_expected_version int default null,
  p_change_size text default 'minor')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_tbl     text := private.entity_table(p_entity);
  v_status  text;
  v_starts  timestamptz;
  v_pending jsonb;
  v_live_edit boolean := false;
  v_new     text;
  v_biz     uuid;
  v_creator uuid;
begin
  if p_action not in ('approve', 'approve_with_edits', 'request_changes', 'reject', 'pause', 'archive') then
    perform private.fail('invalid_action');
  end if;
  if not private.is_admin('{super_admin,moderator}')
     and not (p_entity in ('business', 'branch') and private.is_admin('{sales}') and p_action in ('approve', 'request_changes')) then
    perform private.fail('not_allowed');
  end if;
  if p_action = 'reject' and coalesce(trim(p_reason), '') = '' then perform private.fail('reason_required'); end if;
  if p_action = 'request_changes' and coalesce(trim(p_note), '') = '' then perform private.fail('note_required'); end if;
  if v_tbl is null then perform private.fail('invalid_entity'); end if;

  perform set_config('stuco.actor_type', 'admin', true);
  perform set_config('stuco.change_source', 'admin', true);

  -- ---------- Businesses and branches ----------
  if p_entity in ('business', 'branch') then
    if p_action = 'approve_with_edits' then
      perform private.apply_admin_edit(p_entity, p_id, p_changes, coalesce(p_reason, 'Approved with edits'),
                                       p_change_size, p_expected_version);
    end if;
    if p_entity = 'business' then
      v_new := case p_action when 'approve' then 'approved' when 'approve_with_edits' then 'approved'
                             when 'reject' then 'rejected' when 'pause' then 'suspended'
                             when 'archive' then 'suspended' else null end;
      if v_new is not null then
        update public.businesses set status = v_new::public.business_status where id = p_id;
        if not found then perform private.fail('not_found'); end if;
      end if;
      v_biz := p_id;
    else
      v_new := case p_action when 'approve' then 'active' when 'approve_with_edits' then 'active'
                             when 'request_changes' then null else 'deactivated' end;
      if v_new is not null then
        update public.branches
           set status = v_new::public.branch_status,
               address_verified = address_verified or v_new = 'active'
         where id = p_id returning business_id into v_biz;
        if not found then perform private.fail('not_found'); end if;
      else
        select business_id into v_biz from public.branches where id = p_id;
      end if;
    end if;

  -- ---------- Content: offers, punch card templates, events ----------
  else
    execute format('select status::text, %s, created_by, business_id from public.%I where id = $1 and deleted_at is null for update',
                   case when p_entity = 'punch_card_template' then 'null::timestamptz' else 'starts_at' end, v_tbl)
      into v_status, v_starts, v_creator, v_biz using p_id;
    if v_status is null then perform private.fail('not_found'); end if;
    if p_entity = 'offer' then select pending_changes into v_pending from public.offers where id = p_id; end if;
    v_live_edit := v_pending is not null and v_status in ('scheduled', 'live', 'sold_out', 'paused');

    if p_action in ('approve', 'approve_with_edits') then
      if p_action = 'approve_with_edits' then
        perform private.apply_admin_edit(p_entity, p_id, p_changes, coalesce(p_reason, 'Approved with edits'),
                                         p_change_size, p_expected_version);
      end if;
      if v_live_edit then
        perform private.apply_offer_pending(p_id);
        v_new := v_status;                                        -- stays live
      elsif v_status in ('pending_review', 'awaiting_owner', 'changes_requested', 'rejected', 'draft') then
        v_new := case when v_starts is not null and v_starts > now() then 'scheduled' else 'live' end;
        execute format('update public.%I set status = $1::public.content_status where id = $2', v_tbl) using v_new, p_id;
        if p_entity = 'offer' then
          update public.offers set approved_at = now(), approved_by = v_uid, rejection_reason = null,
                                   change_request_note = null where id = p_id;
        end if;
      elsif p_action = 'approve' then
        perform private.fail('nothing_to_approve');
      else
        v_new := v_status;                                        -- edits on live content
      end if;

    elsif p_action in ('request_changes', 'reject') then
      if v_live_edit then
        -- Only the pending edit is declined; the live version keeps running.
        update public.offers set pending_changes = null, pending_submitted_at = null where id = p_id;
        v_new := v_status;
      else
        v_new := case p_action when 'request_changes' then 'changes_requested' else 'rejected' end;
        execute format('update public.%I set status = $1::public.content_status where id = $2', v_tbl) using v_new, p_id;
        if p_entity = 'offer' then
          update public.offers
             set change_request_note = case when p_action = 'request_changes' then p_note end,
                 rejection_reason    = case when p_action = 'reject' then p_reason end
           where id = p_id;
        end if;
      end if;

    elsif p_action = 'pause' then
      v_new := 'paused';
      execute format('update public.%I set status = $1::public.content_status where id = $2', v_tbl) using v_new, p_id;
      if p_entity = 'offer' then update public.offers set paused_by = 'stuco' where id = p_id; end if;

    else  -- archive
      v_new := 'archived';
      execute format('update public.%I set status = $1::public.content_status where id = $2', v_tbl) using v_new, p_id;
    end if;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after, reason)
  values (v_uid, 'admin', 'moderate.' || p_action, 'public.' || v_tbl, p_id::text,
          jsonb_build_object('status', v_new, 'live_edit', v_live_edit, 'note', p_note), p_reason);

  perform private.enqueue_many('content.status_changed',
    (select array(select distinct x from unnest(private.business_owner_ids(v_biz) || v_creator) x where x is not null)),
    v_biz,
    jsonb_build_object('entity', p_entity, 'id', p_id, 'action', p_action, 'status', v_new,
                       'reason', p_reason, 'note', p_note, 'live_edit', v_live_edit),
    'moderate:' || p_entity || ':' || p_id || ':' || p_action || ':' || extract(epoch from now())::bigint);

  perform private.broadcast('biz:' || v_biz, 'offer_status_changed',
    jsonb_build_object('entity', p_entity, 'id', p_id, 'status', v_new));
  perform private.broadcast('admin:queue', 'queue_changed', jsonb_build_object('entity', p_entity, 'id', p_id));
  return jsonb_build_object('status', v_new, 'live_edit', v_live_edit);
end $$;

-- ============================================================
-- 6. Reports, cases and strikes (F08)
-- ============================================================

-- Service-only: called by report-create after rate limiting and photo upload.
create or replace function public.create_report(
  p_reporter   uuid,
  p_reason     public.case_reason,
  p_offer      uuid default null,
  p_branch     uuid default null,
  p_redemption uuid default null,
  p_business   uuid default null,
  p_comment    text default null,
  p_photo_path text default null,
  p_context    jsonb default '{}'::jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_biz      uuid;
  v_case     uuid;
  v_attached boolean := false;
  v_prio     public.case_priority := case when p_reason = 'store_refused' then 'high' else 'normal' end;
begin
  if not exists (select 1 from public.profiles p where p.id = p_reporter and p.status = 'active') then
    perform private.fail('account_inactive');
  end if;
  if p_redemption is not null and not exists (
       select 1 from public.redemptions r where r.id = p_redemption and r.user_id = p_reporter) then
    perform private.fail('not_found');
  end if;

  v_biz := coalesce(p_business,
                    (select o.business_id from public.offers o where o.id = p_offer),
                    (select b.business_id from public.branches b where b.id = p_branch),
                    (select r.business_id from public.redemptions r where r.id = p_redemption));
  if v_biz is null then perform private.fail('business_required'); end if;
  if (p_offer is not null and not exists (select 1 from public.offers o where o.id = p_offer and o.business_id = v_biz))
     or (p_branch is not null and not exists (select 1 from public.branches b where b.id = p_branch and b.business_id = v_biz)) then
    perform private.fail('mismatched_business');
  end if;

  -- Never store coordinates in report context (privacy, D50).
  p_context := coalesce(p_context, '{}'::jsonb) - array['lat', 'lng', 'latitude', 'longitude', 'location', 'coords'];

  -- Same offer + branch reported in the last 24 h → add to that case.
  select c.id into v_case from public.cases c
  where c.business_id = v_biz and c.status not in ('resolved', 'closed')
    and c.offer_id is not distinct from p_offer and c.branch_id is not distinct from p_branch
    and c.created_at > now() - interval '24 hours'
  order by c.created_at desc limit 1
  for update;

  if found then
    v_attached := true;
    update public.cases
       set report_count = report_count + 1,
           priority = case when v_prio = 'high' then 'high'::public.case_priority else priority end
     where id = v_case;
  else
    insert into public.cases (business_id, branch_id, offer_id, reason, priority,
                              business_notified_at, business_deadline_at)
    values (v_biz, p_branch, p_offer, p_reason, v_prio, now(),
            now() + make_interval(hours => private.setting_num('cases.business_reply_hours', 48)::int))
    returning id into v_case;
  end if;

  insert into public.reports (case_id, reporter_id, business_id, branch_id, offer_id, redemption_id,
                              reason, comment, photo_path, context)
  values (v_case, p_reporter, v_biz, p_branch, p_offer, p_redemption, p_reason,
          left(p_comment, 500), p_photo_path, p_context);

  if not v_attached then
    perform private.enqueue_many('case.business_new', private.case_recipients(v_case), v_biz,
      jsonb_build_object('case_id', v_case, 'reason', p_reason, 'priority', v_prio), 'case_new:' || v_case);
    perform private.broadcast('biz:' || v_biz, 'case_new', jsonb_build_object('case_id', v_case, 'branch_id', p_branch));
  end if;
  perform private.broadcast('admin:queue', 'case_changed',
    jsonb_build_object('case_id', v_case, 'priority', v_prio, 'attached', v_attached));

  return jsonb_build_object('case_id', v_case, 'attached', v_attached, 'priority', v_prio);
end $$;

-- Business replies in its Issues inbox (BP-44). Admins see it; the student doesn't.
create or replace function public.case_business_reply(p_case uuid, p_body text, p_mark_fixed boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  c     public.cases;
begin
  select * into c from public.cases where id = p_case for update;
  if not found then perform private.fail('not_found'); end if;
  if not ((c.branch_id is not null and private.can_manage_branch(c.branch_id, 'issues'))
          or (c.branch_id is null and private.is_business_owner(c.business_id))) then
    perform private.fail('not_allowed');
  end if;
  if c.status in ('resolved', 'closed') then perform private.fail('case_closed'); end if;
  if char_length(coalesce(trim(p_body), '')) = 0 then perform private.fail('body_required'); end if;

  insert into public.case_messages (case_id, author_id, author_type, visible_to, body)
  values (p_case, v_uid, 'business', 'business', left(p_body, 2000));
  update public.cases
     set business_replied_at = coalesce(business_replied_at, now()),
         business_marked_fixed_at = case when p_mark_fixed then now() else business_marked_fixed_at end,
         status = case when status in ('received', 'waiting_business') then 'investigating'::public.case_status else status end
   where id = p_case;

  perform private.broadcast('admin:queue', 'case_changed', jsonb_build_object('case_id', p_case, 'business_replied', true));
  return jsonb_build_object('ok', true);
end $$;

-- Student replies when STUCO asks for more information.
create or replace function public.case_student_reply(p_case uuid, p_body text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  c     public.cases;
begin
  if not private.is_case_reporter(p_case) then perform private.fail('not_allowed'); end if;
  select * into c from public.cases where id = p_case for update;
  if c.status = 'closed' then perform private.fail('case_closed'); end if;
  if char_length(coalesce(trim(p_body), '')) = 0 then perform private.fail('body_required'); end if;

  insert into public.case_messages (case_id, author_id, author_type, visible_to, body)
  values (p_case, v_uid, 'student', 'student', left(p_body, 2000));
  update public.cases set status = 'investigating' where id = p_case and status = 'waiting_student';
  perform private.broadcast('admin:queue', 'case_changed', jsonb_build_object('case_id', p_case, 'student_replied', true));
  return jsonb_build_object('ok', true);
end $$;

-- Admin message to student, business, both, or an internal note; optional status change.
create or replace function public.admin_case_message(
  p_case uuid, p_body text, p_visible_to text, p_set_status public.case_status default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  c     public.cases;
  v_reporters uuid[];
begin
  if not private.is_admin('{super_admin,moderator,support}') then perform private.fail('not_allowed'); end if;
  if p_visible_to not in ('student', 'business', 'both', 'internal') then perform private.fail('invalid_visibility'); end if;
  if p_set_status in ('resolved', 'closed') then perform private.fail('use_resolve'); end if;
  select * into c from public.cases where id = p_case for update;
  if not found then perform private.fail('not_found'); end if;

  insert into public.case_messages (case_id, author_id, author_type, visible_to, body)
  values (p_case, v_uid, 'admin', p_visible_to, left(p_body, 2000));
  update public.cases
     set status = coalesce(p_set_status, status),
         assigned_admin = coalesce(assigned_admin, v_uid)
   where id = p_case;

  if p_visible_to in ('student', 'both') then
    select array_agg(distinct r.reporter_id) into v_reporters from public.reports r
    where r.case_id = p_case and r.reporter_id is not null;
    perform private.enqueue_many('case.update', coalesce(v_reporters, '{}'), null,
      jsonb_build_object('case_id', p_case), null);
  end if;
  if p_visible_to in ('business', 'both') then
    perform private.enqueue_many('case.update', private.case_recipients(p_case), c.business_id,
      jsonb_build_object('case_id', p_case), null);
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Strike rules (D47): 3 upheld in 30 days on an offer → auto-pause + "at risk";
-- 2 auto-pauses in 90 days → "restricted" + account review.
create or replace function private.apply_strike_rules(p_business uuid, p_offer uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_n      int;
  v_pauses int;
  v_paused boolean := false;
  v_review boolean := false;
begin
  if p_offer is not null then
    select count(*) into v_n from public.strikes s
    where s.offer_id = p_offer and s.revoked_at is null and s.expires_at > now()
      and s.issued_at > now() - make_interval(days => private.setting_num('strikes.window_days', 30)::int);
    if v_n >= private.setting_num('strikes.pause_threshold', 3) then
      update public.offers set status = 'paused', paused_by = 'system'
       where id = p_offer and status in ('scheduled', 'live', 'sold_out');
      if found then
        v_paused := true;
        insert into public.audit_log (actor_type, action, entity, entity_id, after)
        values ('system', 'offer.auto_paused', 'public.offers', p_offer::text,
                jsonb_build_object('business_id', p_business, 'strikes_30d', v_n));
        update public.businesses set quality_standing = 'at_risk'
         where id = p_business and quality_standing = 'good';
      end if;
    end if;
  end if;

  select count(*) into v_pauses from public.audit_log a
  where a.action = 'offer.auto_paused' and a.after ->> 'business_id' = p_business::text
    and a.at > now() - make_interval(days => private.setting_num('strikes.review_window_days', 90)::int);
  if v_pauses >= private.setting_num('strikes.review_threshold', 2) then
    update public.businesses set quality_standing = 'restricted'
     where id = p_business and quality_standing <> 'restricted';
    if found then
      v_review := true;
      insert into public.internal_notes (entity, entity_id, body)
      values ('business', p_business, format('Account review required: %s automatic pauses in 90 days.', v_pauses));
      perform private.broadcast('admin:queue', 'account_review', jsonb_build_object('business_id', p_business));
    end if;
  end if;
  return jsonb_build_object('offer_paused', v_paused, 'account_review', v_review);
end $$;

-- Resolve a case. p_actions: {"strike":bool, "pause_offer":bool, "suspend_business":bool,
--                             "give_back":[redemption_id, ...]}
create or replace function public.admin_resolve_case(
  p_case uuid, p_outcome public.case_outcome, p_upheld boolean,
  p_actions jsonb default '{}'::jsonb,
  p_student_message text default null, p_business_message text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid   uuid := (select auth.uid());
  c       public.cases;
  v_rules jsonb := '{}'::jsonb;
  v_given int := 0;
  v_rid   uuid;
  v_reporters uuid[];
begin
  if not private.is_admin('{super_admin,moderator,support}') then perform private.fail('not_allowed'); end if;
  select * into c from public.cases where id = p_case for update;
  if not found then perform private.fail('not_found'); end if;
  if c.status in ('resolved', 'closed') then perform private.fail('already_resolved'); end if;
  perform set_config('stuco.actor_type', 'admin', true);

  if p_upheld and coalesce((p_actions ->> 'strike')::boolean, false) then
    insert into public.strikes (business_id, offer_id, case_id, reason, issued_by)
    values (c.business_id, c.offer_id, c.id, 'Upheld report: ' || c.reason::text, v_uid);
    v_rules := private.apply_strike_rules(c.business_id, c.offer_id);
  end if;

  if coalesce((p_actions ->> 'pause_offer')::boolean, false) and c.offer_id is not null then
    update public.offers set status = 'paused', paused_by = 'stuco'
     where id = c.offer_id and status in ('scheduled', 'live', 'sold_out');
  end if;

  -- Suspension is a bigger step: moderators and super admins only.
  if coalesce((p_actions ->> 'suspend_business')::boolean, false) then
    if not private.is_admin('{super_admin,moderator}') then perform private.fail('not_allowed'); end if;
    update public.businesses set status = 'suspended' where id = c.business_id;
  end if;

  -- Give the offer back: only redemptions made by this case's reporters at this business.
  for v_rid in select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(p_actions -> 'give_back', '[]'::jsonb)) x loop
    if not exists (select 1 from public.redemptions r
                   join public.reports rp on rp.case_id = c.id and rp.reporter_id = r.user_id
                   where r.id = v_rid and r.business_id = c.business_id) then
      perform private.fail('give_back_not_allowed');
    end if;
    if private.reverse_redemption(v_rid, v_uid, 'admin_give_back') then v_given := v_given + 1; end if;
  end loop;

  update public.cases
     set status = 'resolved', outcome = p_outcome, upheld = p_upheld,
         resolved_at = now(), resolved_by = v_uid, assigned_admin = coalesce(assigned_admin, v_uid)
   where id = p_case;

  select array_agg(distinct r.reporter_id) into v_reporters from public.reports r
  where r.case_id = p_case and r.reporter_id is not null;
  if p_student_message is not null then
    insert into public.case_messages (case_id, author_id, author_type, visible_to, body)
    values (p_case, v_uid, 'admin', 'student', left(p_student_message, 2000));
  end if;
  perform private.enqueue_many('case.update', coalesce(v_reporters, '{}'), null,
    jsonb_build_object('case_id', p_case, 'outcome', p_outcome, 'resolved', true), 'case_resolved:' || p_case);
  if p_business_message is not null then
    insert into public.case_messages (case_id, author_id, author_type, visible_to, body)
    values (p_case, v_uid, 'admin', 'business', left(p_business_message, 2000));
  end if;
  perform private.enqueue_many('case.update', private.case_recipients(p_case), c.business_id,
    jsonb_build_object('case_id', p_case, 'outcome', p_outcome, 'upheld', p_upheld), 'case_resolved_biz:' || p_case);

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'admin', 'case.resolve', 'public.cases', p_case::text,
          jsonb_build_object('outcome', p_outcome, 'upheld', p_upheld, 'actions', p_actions,
                             'given_back', v_given, 'rules', v_rules));
  return jsonb_build_object('ok', true, 'given_back', v_given, 'rules', v_rules);
end $$;

-- ============================================================
-- 7. Launch schedule (ADM-65): copy planned release times into offers.starts_at
-- ============================================================
create or replace function public.admin_apply_launch_schedule(p_city uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s     record;
  v_n   int := 0;
begin
  if not private.is_admin('{super_admin,sales}') then perform private.fail('not_allowed'); end if;
  perform set_config('stuco.actor_type', 'admin', true);
  perform set_config('stuco.change_source', 'admin', true);
  perform set_config('stuco.change_reason', 'Launch schedule', true);

  for s in
    select ls.id, ls.offer_id, ls.release_at
    from public.launch_schedule ls
    join public.offers o on o.id = ls.offer_id and o.deleted_at is null
    where ls.city_id = p_city and ls.status = 'planned'
      and ls.release_at > now()
      and o.status in ('draft', 'awaiting_owner', 'pending_review', 'changes_requested', 'scheduled')  -- not yet live
      and exists (select 1 from public.offer_branches ob join public.branches br on br.id = ob.branch_id
                  where ob.offer_id = o.id and br.city_id = p_city)
    for update of ls
  loop
    update public.offers
       set starts_at = s.release_at,
           -- approved offers wait for their slot; unapproved ones stay in review
           status = case when status = 'scheduled' then 'scheduled'::public.content_status else status end,
           ends_at = case when ends_at is not null and ends_at <= s.release_at then null else ends_at end
     where id = s.offer_id;
    update public.launch_schedule set status = 'released' where id = s.id;   -- 'released' = applied to the offer
    v_n := v_n + 1;
  end loop;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, after)
  values (v_uid, 'admin', 'launch_schedule.apply', 'public.cities', p_city::text, jsonb_build_object('offers', v_n));
  return jsonb_build_object('applied', v_n);
end $$;

-- ============================================================
-- 8. Grants
-- Supabase gives anon/authenticated EXECUTE on new public functions by default,
-- so revoke everything here and grant explicitly.
-- ============================================================
do $$
declare
  f regprocedure;
  c_public constant text[] := array['compute_feed','search_offers','nearby_branches','map_branches','record_offer_view'];
  c_auth   constant text[] := array['you_are_here','get_offer_state','get_my_wallet','get_my_history',
    'business_stats','submit_offer','owner_review_offer','submit_live_edit','set_offer_paused',
    'case_business_reply','case_student_reply','admin_moderate','admin_edit_content',
    'admin_restore_version','admin_case_message','admin_resolve_case','admin_apply_launch_schedule'];
  c_svc    constant text[] := array['create_report'];
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = any (c_public || c_auth || c_svc)
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
    if (select proname from pg_proc where oid = f) = any (c_public) then
      execute format('grant execute on function %s to anon, authenticated', f);
    elsif (select proname from pg_proc where oid = f) = any (c_auth) then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end $$;

-- New private helpers stay private (no grants).
revoke execute on function private.reverse_redemption(uuid, uuid, text),
                           private.apply_admin_edit(text, uuid, jsonb, text, text, int),
                           private.update_from_json(text, uuid, jsonb, text),
                           private.apply_offer_pending(uuid),
                           private.apply_strike_rules(uuid, uuid)
from public, anon, authenticated;
