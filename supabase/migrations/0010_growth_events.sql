-- Imported from STUCO P1 database design, Part 2.
-- ============================================================
-- 0010 · Events (P1b), affiliate, launch schedule, waitlist, leads, flags,
--        view counts, popularity view, and trigger attachments
-- ============================================================

-- ---------- Events (P1b; tables built now) ----------
create table public.events (
  id               uuid primary key default gen_random_uuid(),
  business_id      uuid references public.businesses(id) on delete cascade,  -- null = society/STUCO event (P2)
  partner_id       uuid references public.partners(id) on delete set null,   -- society events (PTR-11, P2)
  title            text not null check (char_length(title) between 5 and 80),
  description      text not null check (char_length(description) between 20 and 1000),
  image_url        text,
  terms            text check (char_length(terms) <= 1000),
  badge            public.event_badge not null,
  audience         public.audience not null default 'everyone',
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  address          text not null,
  location         extensions.geography(Point, 4326) not null,  -- OQ-IMP-07
  url              text,
  linked_offer_id  uuid references public.offers(id) on delete set null,
  status           public.content_status not null default 'draft',
  edited_by_stuco  boolean not null default false,
  created_by       uuid references auth.users(id) on delete set null,
  last_edited_by   uuid references auth.users(id) on delete set null,
  version          integer not null default 1,
  deleted_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint event_ends_after_start check (ends_at > starts_at),
  constraint event_owner check (num_nonnulls(business_id, partner_id) >= 1)
);
create index events_location_gix on public.events using gist (location);
create index on public.events (status, starts_at) where deleted_at is null;

create table public.event_branches (
  event_id   uuid not null references public.events(id) on delete cascade,
  branch_id  uuid not null references public.branches(id) on delete cascade,
  primary key (event_id, branch_id)
);

create table public.event_interests (
  event_id    uuid not null references public.events(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (event_id, user_id)          -- one per person (INF-09)
);

alter table public.favourites
  add constraint favourites_event_fk foreign key (event_id) references public.events(id) on delete cascade;

-- ---------- Affiliate (Brands & Online, F16) ----------
create table public.affiliate_offers (
  id                   uuid primary key default gen_random_uuid(),
  brand_name           text not null,
  network              text not null check (network in ('awin', 'rakuten', 'impact', 'cj', 'other')),
  network_merchant_id  text,
  title                text not null check (char_length(title) between 5 and 60),
  description          text check (char_length(description) <= 500),
  image_url            text,
  terms                text check (char_length(terms) <= 1000),
  category_id          uuid references public.categories(id) on delete set null,
  audience             public.audience not null default 'students_only',
  code                 text,                    -- online code shown on reveal (optional)
  -- e.g. 'https://www.awin1.com/cread.php?awinmid=123&awinaffid=456&clickref={click_id}&ued={dest}'
  url_template         text not null check (url_template like '%{click_id}%'),
  commission_note      text,                    -- internal
  starts_at            timestamptz not null default now(),
  ends_at              timestamptz,
  status               public.content_status not null default 'draft',
  featured_weight      smallint not null default 0 check (featured_weight between 0 and 10),
  created_by           uuid references auth.users(id) on delete set null,
  deleted_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index on public.affiliate_offers (status, ends_at) where deleted_at is null;

create table public.affiliate_clicks (
  id                  uuid primary key default gen_random_uuid(),
  click_id            text not null unique check (click_id ~ '^stc_[a-z2-7]{20}$'),  -- base32, no PII
  affiliate_offer_id  uuid not null references public.affiliate_offers(id) on delete cascade,
  user_id             uuid references public.profiles(id) on delete set null,
  city_id             uuid references public.cities(id) on delete set null,
  platform            text check (platform in ('ios', 'android', 'web')),
  commission_status   text not null default 'none'
                        check (commission_status in ('none', 'pending', 'approved', 'reversed')),
  commission_minor    integer,
  currency            char(3),
  network_ref         text,                 -- network transaction id from import
  matched_at          timestamptz,
  created_at          timestamptz not null default now()
);
create index on public.affiliate_clicks (affiliate_offer_id, created_at);
create index on public.affiliate_clicks (city_id, commission_status);

-- ---------- Launch schedule (ADM-65): staggered start times in launch week ----------
create table public.launch_schedule (
  id          uuid primary key default gen_random_uuid(),
  city_id     uuid not null references public.cities(id) on delete cascade,
  offer_id    uuid not null references public.offers(id) on delete cascade,
  release_at  timestamptz not null,       -- RPC copies this into offers.starts_at
  note        text,
  status      text not null default 'planned' check (status in ('planned', 'released', 'cancelled')),
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (city_id, offer_id)
);
create index on public.launch_schedule (city_id, release_at);

-- ---------- Waitlist & leads ----------
create table public.waitlist (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references public.profiles(id) on delete cascade,
  email        citext,
  city_name    text not null,              -- typed/selected city; NO coordinates stored
  city_id      uuid references public.cities(id) on delete set null,
  notified_at  timestamptz,
  created_at   timestamptz not null default now(),
  constraint waitlist_contact check (num_nonnulls(user_id, email) >= 1)
);
create unique index waitlist_user_city_uq  on public.waitlist (user_id, lower(city_name)) where user_id is not null;
create unique index waitlist_email_city_uq on public.waitlist (email, lower(city_name)) where email is not null;

-- F29 / Flow 27: the launch-alert email needs an explicit, unticked opt-in (PECR /
-- UK GDPR Art. 6(1)(a)). Every opt-in or withdrawal is a consent_records row with
-- document 'waitlist' tied to the waitlist entry, so guest (email-only) sign-ups
-- have a lawful-basis record too. Joining the waitlist without opting in records
-- nothing and sends nothing; senders must gate on private.waitlist_alert_opted_in().
alter table public.consent_records
  add column waitlist_id uuid references public.waitlist(id) on delete cascade,
  add constraint consent_subject check (num_nonnulls(user_id, waitlist_id) >= 1),
  add constraint consent_waitlist_link check ((document = 'waitlist') = (waitlist_id is not null));
create index on public.consent_records (waitlist_id, created_at desc) where waitlist_id is not null;

create table public.leads (
  id               uuid primary key default gen_random_uuid(),
  business_name    text not null,
  google_place_id  text,
  city_id          uuid references public.cities(id) on delete set null,
  source           text not null check (source in ('student_suggestion', 'partner', 'waitlist', 'admin', 'inbound')),
  suggested_by     uuid references auth.users(id) on delete set null,
  partner_id       uuid references public.partners(id) on delete set null,
  reason           text,
  stage            public.lead_stage not null default 'new',
  owner_admin_id   uuid references auth.users(id) on delete set null,
  notes            text,
  business_id      uuid references public.businesses(id) on delete set null,   -- once converted
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index on public.leads (stage, city_id);
create index on public.leads (google_place_id) where google_place_id is not null;

-- ---------- Server-side feature flag mirror ----------
-- PostHog is the primary flag tool; this table lets Edge Functions/SQL read critical
-- switches (e.g. notification types, swipe in a city) without an external call.
create table public.feature_flags (
  key          text primary key,
  enabled      boolean not null default false,
  rollout      jsonb not null default '{}',   -- {"cities":["bath"],"platforms":["ios","android"]}
  description  text not null,
  updated_by   uuid references auth.users(id) on delete set null,
  updated_at   timestamptz not null default now()
);

-- ---------- View counts (INF-08: once per viewer per offer per hour) ----------
create table public.offer_views_daily (
  offer_id  uuid not null references public.offers(id) on delete cascade,
  day       date not null,
  views     integer not null default 0 check (views >= 0),
  primary key (offer_id, day)
);
-- De-duplication keys; viewer_hash = sha256(user id or anon session + daily salt). Purged hourly.
create table private.view_dedupe (
  viewer_hash  text not null,
  offer_id     uuid not null,
  hour_bucket  timestamptz not null,
  primary key (viewer_hash, offer_id, hour_bucket)
);
create index on private.view_dedupe (hour_bucket);

-- ---------- 7-day popularity for feed ranking (refreshed every 15 min by cron) ----------
create materialized view public.mv_offer_popularity_7d as
with r as (
  select offer_id, count(*)::numeric as n
  from public.redemptions
  where created_at > now() - interval '7 days' and reversed_at is null
  group by offer_id
), v as (
  select offer_id, sum(views)::numeric as n
  from public.offer_views_daily
  where day > current_date - 7
  group by offer_id
), raw as (
  select o.id as offer_id, b.home_city_id as city_id,
         -- redemptions weigh 3× a view: they are the stronger signal
         coalesce(r.n, 0) * 3 + coalesce(v.n, 0) as raw_score
  from public.offers o
  join public.businesses b on b.id = o.business_id
  left join r on r.offer_id = o.id
  left join v on v.offer_id = o.id
  where o.status in ('live', 'sold_out') and o.deleted_at is null
)
select offer_id, city_id,
       -- normalise 0–1 within each city so small cities aren't swamped by big ones
       coalesce(raw_score / nullif(max(raw_score) over (partition by city_id), 0), 0)::numeric(5,4) as popularity
from raw;
create unique index mv_offer_popularity_7d_pk on public.mv_offer_popularity_7d (offer_id);  -- needed for CONCURRENTLY
revoke all on public.mv_offer_popularity_7d from anon, authenticated;  -- read only inside RPCs

-- ============================================================
-- Trigger attachments
-- ============================================================

-- updated_at on tables created in 0006–0010
select private.attach_updated_at(t) from unnest(array[
  'public.punch_card_templates', 'public.punch_cards', 'public.cases', 'public.partners',
  'public.subscriptions', 'public.brand_deals', 'public.notification_types',
  'public.events', 'public.affiliate_offers', 'public.leads', 'public.feature_flags',
  'public.privacy_complaints', 'public.appeals'
]::regclass[]) as t;

-- Version bumps for remaining content tables (ignore workflow columns, C10)
create trigger bump_version before update on public.punch_card_templates for each row
  execute function private.tg_bump_version('status', 'edited_by_stuco', 'last_edited_by');
create trigger bump_version before update on public.events for each row
  execute function private.tg_bump_version('status', 'edited_by_stuco', 'last_edited_by');

-- Content version snapshots (AFTER, so the bumped version is visible)
create trigger content_version after insert or update on public.offers
  for each row execute function private.tg_content_version('offer');
create trigger content_version after insert or update on public.businesses
  for each row execute function private.tg_content_version('business');
create trigger content_version after insert or update on public.branches
  for each row execute function private.tg_content_version('branch');
create trigger content_version after insert or update on public.punch_card_templates
  for each row execute function private.tg_content_version('punch_card_template');
create trigger content_version after insert or update on public.events
  for each row execute function private.tg_content_version('event');

-- Audit on sensitive tables (§8.6). Content tables are covered by content_versions;
-- their workflow/billing columns are covered here via businesses/offers status audits.
select private.attach_audit(t) from unnest(array[
  'public.settings', 'public.app_config', 'public.feature_flags', 'public.admin_users',
  'public.cities', 'public.team_members', 'public.staff_devices', 'public.subscriptions',
  'public.partners', 'public.partner_payouts', 'public.strikes', 'public.businesses',
  'public.notification_types', 'public.brand_deals', 'public.universities',
  'public.university_domains', 'public.launch_schedule'
]::regclass[]) as t;

-- Privacy complaints (ADM-73) and appeals (ADM-74) are audited for ids, status and
-- timestamps only. Contact details and free text are redacted: audit_log is readable
-- by finance (wider than either register's RLS) and outlives the complaint's own
-- 24-month retention (D50 / D58), so it must hold no copy of them.
select private.attach_audit('public.privacy_complaints',
                            array['user_id', 'email', 'subject', 'body', 'outcome']);
select private.attach_audit('public.appeals',
                            array['body', 'outcome', 'written_reply']);
