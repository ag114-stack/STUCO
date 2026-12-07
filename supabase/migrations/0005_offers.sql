-- Imported from STUCO P1 database design, Part 1 (reissued).
-- ============================================================
-- 0005 · Offers (one offer type with settings), branch scoping and
--        quantities, daily counters
-- ============================================================

create table public.offers (
  id                     uuid primary key default gen_random_uuid(),
  business_id            uuid not null references public.businesses(id) on delete cascade,
  title                  text not null check (char_length(title) between 5 and 60),
  description            text not null check (char_length(description) between 20 and 500),
  image_url              text,                 -- Cloudinary 16:9 (required at submit, not at draft)
  terms                  text not null check (char_length(terms) <= 1000),
  category_id            uuid references public.categories(id) on delete set null,
  template_key           text,                 -- Quick Create template used (analytics)
  audience               public.audience not null default 'students_only',
  age_18_plus            boolean not null default false,
  check_method           public.check_method not null,   -- default copied from the business
  allow_swipe            boolean not null default true,  -- owner can switch swipe off (D11)
  till_code              text check (till_code is null or char_length(till_code) between 3 and 30),
  reveal_only_at_branch  boolean not null default false, -- method C option
  url                    text,                           -- online / affiliate link
  is_online              boolean generated always as (check_method in ('online_link','online_code')) stored,
  -- Quantity: null = unlimited; otherwise FIRST N TO REDEEM in store (D20). No claiming.
  quantity_mode          public.quantity_mode not null default 'shared',
  total_quantity         integer check (total_quantity is null or total_quantity >= 1),
  redeemed_count         integer not null default 0 check (redeemed_count >= 0),
  frequency              public.use_frequency not null default 'daily',              -- D21
  cooldown_minutes       smallint not null default 5 check (cooldown_minutes >= 5),  -- D18
  total_limit            integer check (total_limit is null or total_limit > 0),     -- D22
  daily_limit            integer check (daily_limit is null or daily_limit > 0),
  starts_at              timestamptz not null default now(),   -- future = scheduled, countdown shown
  ends_at                timestamptz,
  -- [{"days":["mon","tue"],"from":"14:00","to":"17:00"}] in branch local time; [] = opening hours.
  valid_slots            jsonb not null default '[]'::jsonb,
  -- Workflow (changed only by RPCs; protected by trigger in 0011).
  status                 public.content_status not null default 'draft',
  paused_by              text check (paused_by in ('business','stuco','system')),  -- C14
  submitted_at           timestamptz,
  approved_at            timestamptz,
  approved_by            uuid references auth.users(id),
  rejection_reason       text,
  change_request_note    text,
  edited_by_stuco        boolean not null default false,
  pending_changes        jsonb,            -- live text/image edits awaiting review (BP-39)
  pending_submitted_at   timestamptz,
  featured_weight        smallint not null default 0 check (featured_weight between 0 and 10),
  editors_pick           boolean not null default false,
  created_by             uuid references auth.users(id),
  last_edited_by         uuid references auth.users(id),
  version                integer not null default 1,
  deleted_at             timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  -- C5: accent-insensitive full-text vector (title weighted above description).
  search_tsv             tsvector generated always as (
    setweight(to_tsvector('simple'::regconfig, private.f_unaccent(lower(coalesce(title, '')))), 'A') ||
    setweight(to_tsvector('simple'::regconfig, private.f_unaccent(lower(coalesce(description, '')))), 'B')
  ) stored,
  constraint till_code_required   check (check_method <> 'till_code'   or till_code is not null),
  constraint online_url_required  check (check_method <> 'online_link' or url is not null),
  constraint online_code_required check (check_method <> 'online_code' or till_code is not null),
  constraint ends_after_start     check (ends_at is null or ends_at > starts_at),
  constraint quantity_consistency check (total_quantity is null or redeemed_count <= total_quantity)
);
select private.attach_updated_at('public.offers');
-- C10 + C14: only content edits bump the version. Counters and workflow go to audit_log.
create trigger bump_version before update on public.offers for each row
  execute function private.tg_bump_version(
    'redeemed_count', 'search_tsv', 'status', 'paused_by', 'submitted_at', 'approved_at',
    'approved_by', 'rejection_reason', 'change_request_note', 'pending_changes',
    'pending_submitted_at', 'featured_weight', 'editors_pick', 'edited_by_stuco', 'last_edited_by');

create index on public.offers (business_id, status) where deleted_at is null;
create index on public.offers (status, starts_at) where deleted_at is null;   -- go-live job
create index on public.offers (status, ends_at) where ends_at is not null;    -- ending job
create index offers_search_tsv on public.offers using gin (search_tsv);
-- C5: queries must use private.f_unaccent(lower(title)) to hit this index.
create index offers_title_trgm on public.offers
  using gin ((private.f_unaccent(lower(title))) extensions.gin_trgm_ops);

-- Where an offer is valid, plus per-branch quantity and limits ("offer_branch_quantities").
create table public.offer_branches (
  offer_id        uuid not null references public.offers(id) on delete cascade,
  branch_id       uuid not null references public.branches(id) on delete cascade,
  quantity        integer check (quantity is null or quantity >= 1),   -- used when quantity_mode = per_branch
  redeemed_count  integer not null default 0 check (redeemed_count >= 0),
  total_limit     integer check (total_limit is null or total_limit > 0),   -- branch limit (BP-32)
  daily_limit     integer check (daily_limit is null or daily_limit > 0),
  sold_out_at     timestamptz,
  primary key (offer_id, branch_id),
  constraint branch_qty_consistency check (quantity is null or redeemed_count <= quantity)
);
create index on public.offer_branches (branch_id);

-- C9: daily counters avoid COUNT(*) under load. No FK on branch_id on purpose:
-- the all-zero UUID is the whole-offer counter, and rows are purged after 3 days.
create table public.offer_daily_counters (
  offer_id    uuid not null references public.offers(id) on delete cascade,
  branch_id   uuid not null,
  local_date  date not null,          -- the BRANCH's local date (computed in redeem_offer)
  count       integer not null default 0 check (count >= 0),
  primary key (offer_id, branch_id, local_date)
);
comment on column public.offer_daily_counters.branch_id is
  '00000000-0000-0000-0000-000000000000 = whole-offer counter; otherwise branches.id';
