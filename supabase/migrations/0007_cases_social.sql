-- Imported from STUCO P1 database design, Part 2.
-- ============================================================
-- 0007 · Reports, cases, messages, strikes, favourites, follows, mutes
-- ============================================================

-- A case groups one or more student reports about the same offer/branch (F08).
create table public.cases (
  id                        uuid primary key default gen_random_uuid(),
  business_id               uuid not null references public.businesses(id) on delete cascade,
  branch_id                 uuid references public.branches(id) on delete set null,
  offer_id                  uuid references public.offers(id) on delete set null,
  reason                    public.case_reason not null,   -- reason of the first report
  priority                  public.case_priority not null default 'normal',
  status                    public.case_status not null default 'received',
  outcome                   public.case_outcome,
  upheld                    boolean,                      -- true → may count as a strike
  report_count              integer not null default 1 check (report_count >= 1),
  assigned_admin            uuid references auth.users(id) on delete set null,
  business_notified_at      timestamptz,
  business_deadline_at      timestamptz,                  -- notified + 48 h (D48)
  business_reminded_24h_at  timestamptz,                  -- prevents duplicate reminders
  business_reminded_44h_at  timestamptz,
  business_replied_at       timestamptz,
  business_marked_fixed_at  timestamptz,
  escalated_at              timestamptz,
  resolved_at               timestamptz,
  resolved_by               uuid references auth.users(id) on delete set null,
  closed_at                 timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  constraint outcome_when_resolved check (status not in ('resolved', 'closed') or outcome is not null)
);
create index on public.cases (status, priority, created_at) where status not in ('resolved', 'closed');
create index on public.cases (business_id, created_at desc);
create index on public.cases (branch_id) where branch_id is not null;
-- Finds an open case to attach a duplicate report to (same offer + branch in last 24 h).
create index on public.cases (offer_id, branch_id, created_at desc) where status not in ('resolved', 'closed');

-- Individual student submissions.
create table public.reports (
  id             uuid primary key default gen_random_uuid(),
  case_id        uuid not null references public.cases(id) on delete cascade,
  reporter_id    uuid references public.profiles(id) on delete set null,
  business_id    uuid not null references public.businesses(id) on delete cascade,
  branch_id      uuid references public.branches(id) on delete set null,
  offer_id       uuid references public.offers(id) on delete set null,
  redemption_id  uuid references public.redemptions(id) on delete set null,
  reason         public.case_reason not null,
  comment        varchar(500),
  photo_path     text,                -- Storage: case-attachments/{case_id}/...
  context        jsonb not null default '{}',   -- app version, last redemption attempt error, etc. (no coordinates)
  created_at     timestamptz not null default now()
);
create index on public.reports (case_id);
create index on public.reports (reporter_id, created_at desc);

create table public.case_messages (
  id               uuid primary key default gen_random_uuid(),
  case_id          uuid not null references public.cases(id) on delete cascade,
  author_id        uuid references auth.users(id) on delete set null,
  author_type      text not null check (author_type in ('student', 'business', 'admin', 'system')),
  -- Who can read it. Admin→student and admin→business threads are kept separate;
  -- 'internal' = admin notes. The business NEVER sees student contact details.
  visible_to       text not null check (visible_to in ('student', 'business', 'both', 'internal')),
  body             text not null check (char_length(body) between 1 and 2000),
  attachment_path  text,
  created_at       timestamptz not null default now()
);
create index on public.case_messages (case_id, created_at);

-- Strikes (D47). Counted with expires_at > now() and revoked_at is null.
create table public.strikes (
  id           uuid primary key default gen_random_uuid(),
  business_id  uuid not null references public.businesses(id) on delete cascade,
  offer_id     uuid references public.offers(id) on delete set null,
  case_id      uuid references public.cases(id) on delete set null,
  reason       text not null,
  issued_by    uuid references auth.users(id) on delete set null,
  issued_at    timestamptz not null default now(),
  expires_at   timestamptz not null default (now() + interval '90 days'),
  revoked_at   timestamptz,
  revoked_by   uuid references auth.users(id) on delete set null
);
create index on public.strikes (business_id, issued_at desc) where revoked_at is null;
create index on public.strikes (offer_id, issued_at desc) where revoked_at is null;

-- Favourites: offers now, events from P1b (FK added in 0010). Saving never reserves.
create table public.favourites (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  offer_id    uuid references public.offers(id) on delete cascade,
  event_id    uuid,
  created_at  timestamptz not null default now(),
  constraint fav_exactly_one check (num_nonnulls(offer_id, event_id) = 1)
);
create unique index favourites_offer_uq on public.favourites (user_id, offer_id) where offer_id is not null;
create unique index favourites_event_uq on public.favourites (user_id, event_id) where event_id is not null;

-- Follows: a branch (default) or all locations (branch_id IS NULL).
create table public.follows (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  business_id  uuid not null references public.businesses(id) on delete cascade,
  branch_id    uuid references public.branches(id) on delete cascade,
  created_at   timestamptz not null default now()
);
-- coalesce() makes "all locations" (NULL) participate in uniqueness.
create unique index follows_uq on public.follows
  (user_id, business_id, coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index on public.follows (business_id);   -- follower counts (businesses see counts only)

-- Mutes (used by notifications in P2; built now).
create table public.business_mutes (
  user_id      uuid not null references public.profiles(id) on delete cascade,
  business_id  uuid not null references public.businesses(id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (user_id, business_id)
);
