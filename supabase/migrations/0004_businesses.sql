-- Imported from STUCO P1 database design, Part 1 (reissued).
-- ============================================================
-- 0004 · Businesses, branches, team, staff devices, invites
-- ============================================================

create table public.businesses (
  id                             uuid primary key default gen_random_uuid(),
  display_name                   text not null check (char_length(display_name) between 2 and 60),
  slug                           extensions.citext not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  legal_name                     text,
  vat_number                     text,
  type                           public.business_type not null default 'independent',
  category_id                    uuid references public.categories(id) on delete set null,
  tags                           uuid[] not null default '{}' check (cardinality(tags) <= 5),
  description                    text check (description is null or char_length(description) between 20 and 500),
  logo_url                       text,          -- Cloudinary 1:1
  banner_url                     text,          -- Cloudinary 16:9
  website                        text,
  instagram                      text,
  tiktok                         text,
  phone                          text,
  home_city_id                   uuid references public.cities(id) on delete set null,
  status                         public.business_status not null default 'pending',
  owner_confirmed                boolean not null default true,  -- false for acting-owner sign-ups (F37)
  -- Plan and billing (Stripe webhooks update these through RPCs).
  plan                           public.plan_code not null default 'free',
  loyalty_enabled                boolean not null default false,
  founding_partner               boolean not null default false,
  founding_partner_discount_pct  smallint not null default 0 check (founding_partner_discount_pct between 0 and 100),
  plan_exception                 boolean not null default false,  -- admin override of plan limits
  -- Redemption defaults (BP-99, D11, D13).
  default_check_method           public.check_method not null default 'swipe',
  allow_unconfirmed_location     boolean not null default true,
  -- Punch card defaults (BP-94, D14–D16).
  stamp_gap_minutes              smallint not null default 0 check (stamp_gap_minutes between 0 and 240),
  stamps_per_scan_max            smallint not null default 3 check (stamps_per_scan_max between 1 and 10),
  undo_window_minutes            smallint not null default 2 check (undo_window_minutes between 0 and 30),
  stamp_daily_limit              smallint check (stamp_daily_limit is null or stamp_daily_limit > 0),
  owner_approval_required        boolean not null default false,  -- D35
  quality_standing               public.quality_standing not null default 'good',
  trusted                        boolean not null default false,
  google_place_id                text,
  stripe_customer_id             text unique,
  -- BP-103: business opted out of STUCO promotional kits / marketing features.
  marketing_opt_out              boolean not null default false,
  marketing_opt_out_at           timestamptz,
  created_by                     uuid references auth.users(id),
  version                        integer not null default 1,
  deleted_at                     timestamptz,
  created_at                     timestamptz not null default now(),
  updated_at                     timestamptz not null default now()
);
select private.attach_updated_at('public.businesses');
-- C10: workflow and billing changes don't count as content edits.
create trigger bump_version before update on public.businesses for each row
  execute function private.tg_bump_version(
    'status', 'owner_confirmed', 'plan', 'loyalty_enabled', 'founding_partner',
    'founding_partner_discount_pct', 'plan_exception', 'quality_standing', 'trusted',
    'stripe_customer_id');
create index on public.businesses (status) where deleted_at is null;
-- C5: typo-tolerant, accent-insensitive name search. Queries must use the same expression.
create index businesses_name_trgm on public.businesses
  using gin ((private.f_unaccent(lower(display_name))) extensions.gin_trgm_ops);

-- Brands can't take reserved or city slugs.
create or replace function private.tg_check_business_slug()
returns trigger language plpgsql as $$
begin
  if exists (select 1 from public.reserved_slugs r where r.slug = new.slug)
     or exists (select 1 from public.cities c where c.slug = new.slug) then
    raise exception 'slug_reserved' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger check_slug before insert or update of slug on public.businesses
  for each row execute function private.tg_check_business_slug();

create table public.branches (
  id                      uuid primary key default gen_random_uuid(),
  business_id             uuid not null references public.businesses(id) on delete cascade,
  name                    text not null,           -- 'Milsom Street'; single location = business name
  slug                    extensions.citext not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  address_line1           text not null,
  address_line2           text,
  town                    text not null,
  postcode                text not null,
  country_code            char(2) not null default 'GB',
  city_id                 uuid references public.cities(id) on delete set null,
  location                extensions.geography(Point,4326) not null,
  radius_m                smallint not null default 15 check (radius_m between 10 and 50),  -- D12
  timezone                text not null default 'Europe/London',
  -- {"mon":[["08:00","14:00"],["17:00","22:00"]], ...} local time, 24 h.
  opening_hours           jsonb not null default '{}'::jsonb,
  holiday_closures        date[] not null default '{}',
  phone                   text,
  instagram               text,
  banner_url              text,
  short_description       varchar(200),
  google_place_id         text,
  status                  public.branch_status not null default 'pending',
  address_verified        boolean not null default false,   -- manual entries flagged for admin (BP-07)
  moved_from_business_id  uuid references public.businesses(id),
  moved_at                timestamptz,
  version                 integer not null default 1,
  deleted_at              timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  unique (business_id, slug)
);
select private.attach_updated_at('public.branches');
create trigger bump_version before update on public.branches for each row
  execute function private.tg_bump_version('status', 'address_verified', 'moved_from_business_id', 'moved_at');
create index branches_location_gix on public.branches using gist (location);               -- distance / radius / KNN
create index branches_location_geom_gix on public.branches
  using gist ((location::extensions.geometry));                                            -- C4: map bounding box
create index on public.branches (business_id) where deleted_at is null;
create index on public.branches (city_id, status);
create unique index branches_google_place_uq on public.branches (google_place_id)
  where google_place_id is not null and deleted_at is null;                               -- duplicate detection (BP-12)

create table public.team_members (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid not null references public.businesses(id) on delete cascade,
  user_id             uuid references public.business_users(user_id) on delete cascade,  -- null until invite accepted
  role                public.team_role not null,
  acting_owner        boolean not null default false,   -- F37 scenario B
  all_branches        boolean not null default false,   -- owners always true; managers optional
  -- Manager permission switches (BP-79), defaults per F18.
  can_edit_content    boolean not null default true,
  can_reply_issues    boolean not null default true,
  can_view_stats      boolean not null default true,
  can_manage_devices  boolean not null default true,
  can_promote         boolean not null default false,   -- P2: Boost / notifications
  invited_email       extensions.citext,
  invited_by          uuid references auth.users(id),
  accepted_at         timestamptz,     -- business-signup sets this for the founding owner
  removed_at          timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint owner_all_branches check (role <> 'owner' or all_branches)
);
select private.attach_updated_at('public.team_members');
create unique index team_members_active_uq on public.team_members (business_id, user_id)
  where removed_at is null and user_id is not null;
create index on public.team_members (user_id) where removed_at is null;

-- Manager → branch scope (used when all_branches = false).
create table public.team_member_branches (
  team_member_id  uuid not null references public.team_members(id) on delete cascade,
  branch_id       uuid not null references public.branches(id) on delete cascade,
  primary key (team_member_id, branch_id)
);
create index on public.team_member_branches (branch_id);

-- Staff devices: anonymous auth users bound to one branch (BA-02).
create table public.staff_devices (
  id            uuid primary key default gen_random_uuid(),
  auth_user_id  uuid not null unique references auth.users(id) on delete cascade,
  business_id   uuid not null references public.businesses(id) on delete cascade,
  branch_id     uuid not null references public.branches(id) on delete cascade,
  name          text not null default 'Staff device',
  linked_by     uuid references auth.users(id),
  linked_at     timestamptz not null default now(),
  last_seen_at  timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid references auth.users(id)
);
create index on public.staff_devices (branch_id) where revoked_at is null;

-- One-time 60 s device-link tokens (QR on the owner's or manager's phone).
create table private.device_link_tokens (
  nonce           text primary key,          -- random 32 bytes, base64url
  business_id     uuid not null references public.businesses(id) on delete cascade,
  branch_id       uuid not null references public.branches(id) on delete cascade,
  device_name     text not null,
  created_by      uuid not null references auth.users(id),
  expires_at      timestamptz not null,      -- now() + 60 s
  used_at         timestamptz,
  used_by_device  uuid references public.staff_devices(id)
);
create index on private.device_link_tokens (expires_at);

-- Invites: claim profile (14 d), manager (7 d), owner handover and join-brand requests (F37).
create table private.invites (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('claim_business','manager','owner_handover','join_brand')),
  token_hash   text not null unique,         -- sha256(token); the raw token is only in the email link
  business_id  uuid not null references public.businesses(id) on delete cascade,
  branch_ids   uuid[] not null default '{}',
  email        extensions.citext,
  payload      jsonb not null default '{}',  -- e.g. requested branch details for join_brand
  created_by   uuid references auth.users(id),
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users(id),
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index on private.invites (business_id, kind) where accepted_at is null and revoked_at is null;
