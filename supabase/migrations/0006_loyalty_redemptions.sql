-- Imported from STUCO P1 database design, Part 2.
-- ============================================================
-- 0006 · Punch cards, stamps, redemptions + private operational tables
-- ============================================================

-- ---------- Punch card templates (defined by the business) ----------
create table public.punch_card_templates (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid not null references public.businesses(id) on delete cascade,
  title                text not null check (char_length(title) between 3 and 60),
  stamps_required      smallint not null check (stamps_required between 5 and 20),
  reward_text          text not null check (char_length(reward_text) between 3 and 120),
  audience             public.audience not null default 'everyone',
  all_branches         boolean not null default true,      -- false → see template_branches
  -- Per-card overrides of the business defaults (D15). NULL = use business setting.
  stamp_gap_minutes    smallint check (stamp_gap_minutes between 0 and 240),
  stamps_per_scan_max  smallint check (stamps_per_scan_max between 1 and 10),
  stamp_daily_limit    smallint check (stamp_daily_limit > 0),
  stamp_expiry_days    smallint check (stamp_expiry_days > 0),  -- optional per-stamp expiry
  status               public.content_status not null default 'draft',
  edited_by_stuco      boolean not null default false,
  created_by           uuid references auth.users(id),
  last_edited_by       uuid references auth.users(id),
  version              integer not null default 1,
  deleted_at           timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index on public.punch_card_templates (business_id, status) where deleted_at is null;

create table public.punch_card_template_branches (
  template_id  uuid not null references public.punch_card_templates(id) on delete cascade,
  branch_id    uuid not null references public.branches(id) on delete cascade,
  primary key (template_id, branch_id)
);
create index on public.punch_card_template_branches (branch_id);

-- ---------- A student's card (created at first stamp) ----------
create table public.punch_cards (
  id                         uuid primary key default gen_random_uuid(),
  template_id                uuid not null references public.punch_card_templates(id) on delete cascade,
  business_id                uuid not null references public.businesses(id) on delete cascade, -- denormalised for RLS/analytics
  user_id                    uuid not null references public.profiles(id) on delete cascade,
  stamps_count               smallint not null default 0 check (stamps_count >= 0),
  status                     public.punch_card_status not null default 'active',
  status_before_freeze       public.punch_card_status,      -- restored when Loyalty is switched back on (D31)
  started_at                 timestamptz not null default now(),
  last_stamp_at              timestamptz,
  reward_ready_at            timestamptz,
  completed_at               timestamptz,                   -- reward redeemed
  reward_redeemed_branch_id  uuid references public.branches(id) on delete set null,
  reward_redeemed_device_id  uuid references public.staff_devices(id) on delete set null,
  frozen_at                  timestamptz,
  -- D31 / BA-13: when Loyalty is switched off, a frozen card that was
  -- reward_ready stays redeemable until this time (now() + 30 days). Null
  -- otherwise; cleared on unfreeze, redemption or business closure.
  reward_grace_until         timestamptz,
  created_at                 timestamptz not null default now(),
  updated_at                 timestamptz not null default now()
);
-- At most one ACTIVE card per student per template. A full card (reward_ready) can coexist
-- with a new active card that holds overflow stamps from a multi-stamp scan.
create unique index punch_cards_one_active on public.punch_cards (user_id, template_id)
  where status = 'active';
create index on public.punch_cards (user_id, status);
create index on public.punch_cards (business_id, status);

-- ---------- Stamps (append-only ledger; staff/owner/manager only via RPC) ----------
create table public.stamps (
  id           uuid primary key default gen_random_uuid(),
  card_id      uuid not null references public.punch_cards(id) on delete cascade,
  business_id  uuid not null references public.businesses(id) on delete cascade,
  branch_id    uuid references public.branches(id) on delete set null,
  device_id    uuid references public.staff_devices(id) on delete set null,  -- null if owner/manager phone or portal correction
  added_by     uuid references auth.users(id) on delete set null,            -- auth user who performed the action
  action_id    uuid not null,         -- groups the +1/+2/+3 stamps from one tap; used by undo_action
  kind         text not null check (kind in ('scan', 'correction_add', 'correction_remove')),
  delta        smallint not null check (delta in (1, -1)),
  reason       text,                  -- required for manual corrections (BP-95)
  expires_at   timestamptz,           -- set when template has stamp_expiry_days
  reversed_at  timestamptz,           -- undo
  reversed_by  uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint correction_needs_reason check (kind = 'scan' or reason is not null)
);
create index on public.stamps (card_id, created_at);
create index on public.stamps (action_id);
create index on public.stamps (business_id, created_at);
create index on public.stamps (device_id, created_at) where device_id is not null;  -- fraud rules (INF-44)

-- ---------- Redemptions ----------
create table public.redemptions (
  id               uuid primary key default gen_random_uuid(),
  -- SET NULL so business analytics survive account deletion / anonymisation (D05, D50).
  user_id          uuid references public.profiles(id) on delete set null,
  offer_id         uuid not null references public.offers(id) on delete restrict,
  business_id      uuid not null references public.businesses(id) on delete cascade,
  branch_id        uuid references public.branches(id) on delete set null,      -- null for online offers
  device_id        uuid references public.staff_devices(id) on delete set null, -- method B/ID scan by staff device
  scanned_by       uuid references auth.users(id) on delete set null,           -- owner/manager phone scans
  method           public.redemption_method not null,
  geo_result       text not null default 'not_applicable'
                     check (geo_result in ('confirmed', 'unconfirmed', 'not_applicable')),
  distance_m       numeric(7,1),        -- distance to branch at swipe time (no coordinates stored here)
  accuracy_m       numeric(7,1),
  one_time_code    char(4),             -- shown on the live confirmation screen (method A/B)
  first_visit      boolean not null default false,   -- this redemption used a first-visit offer
  first_ever       boolean not null default false,   -- user's first redemption on STUCO (partner earning #2)
  local_date       date not null,       -- branch local date, for daily limits/analytics
  idempotency_key  text,
  reversed_at      timestamptz,
  reversed_by      uuid references auth.users(id) on delete set null,
  reverse_reason   text,
  anonymised_at    timestamptz,         -- set by retention job after 36 months
  created_at       timestamptz not null default now()
);
create unique index redemptions_idem_uq on public.redemptions (idempotency_key) where idempotency_key is not null;
-- Frequency / cooldown checks: latest redemptions of an offer by a user.
create index on public.redemptions (user_id, offer_id, created_at desc) where reversed_at is null;
-- "Hasn't redeemed at this business before" check for first-visit offers.
create index on public.redemptions (user_id, business_id) where reversed_at is null;
-- DB-level guarantee: at most ONE first-visit redemption per person per business (D21).
create unique index redemptions_first_visit_uq on public.redemptions (user_id, business_id)
  where first_visit and reversed_at is null and user_id is not null;
create index on public.redemptions (branch_id, created_at desc);
create index on public.redemptions (business_id, created_at desc);
create index on public.redemptions (offer_id, created_at desc);

-- ---------- Private operational tables ----------

-- Idempotency: the Edge Function stores the first response and replays it for retries.
create table private.idempotency_keys (
  key          text not null,
  endpoint     text not null,                 -- 'redeem-swipe', 'scan-action', ...
  user_id      uuid,
  status_code  smallint not null,
  response     jsonb not null,
  created_at   timestamptz not null default now(),
  primary key (key, endpoint)
);
create index on private.idempotency_keys (created_at);   -- hourly purge > 48 h

-- Fixed-window rate limiting (§8.3): key like 'redeem:user:{id}', window = floor(now/window_s).
create table private.rate_limits (
  key           text not null,
  window_start  timestamptz not null,
  count         integer not null default 0,
  primary key (key, window_start)
);
create index on private.rate_limits (window_start);

-- QR replay protection (§8.1): a (device, 30 s window, nonce) can be used once.
create table private.used_qr_tokens (
  device_id  uuid not null,       -- student device whose secret signed the token
  win        bigint not null,     -- floor(unix_seconds / 30)
  nonce      text not null,
  used_at    timestamptz not null default now(),
  primary key (device_id, win, nonce)
);
create index on private.used_qr_tokens (used_at);

-- Scan sessions: one successful scan lets staff do several actions for 2 minutes.
create table private.scan_sessions (
  id               uuid primary key default gen_random_uuid(),
  scanner_auth_id  uuid not null,                  -- staff device auth user or owner/manager
  staff_device_id  uuid references public.staff_devices(id) on delete cascade,
  business_id      uuid not null references public.businesses(id) on delete cascade,
  branch_id        uuid not null references public.branches(id) on delete cascade,
  student_id       uuid not null references public.profiles(id) on delete cascade,
  token_type       char(1) not null check (token_type in ('I', 'O', 'B')),  -- ID QR / Offer QR / Backup code
  offer_id         uuid references public.offers(id) on delete cascade,     -- set for Offer QR
  actions_used     smallint not null default 0,
  expires_at       timestamptz not null,           -- now() + 2 min
  created_at       timestamptz not null default now()
);
create index on private.scan_sessions (expires_at);

-- Raw swipe coordinates for fraud review ONLY. Deleted after 24 h (D50, cron).
create table private.location_samples (
  id             bigint generated always as identity primary key,
  redemption_id  uuid references public.redemptions(id) on delete cascade,
  user_id        uuid,
  branch_id      uuid,
  lat            double precision not null,
  lng            double precision not null,
  accuracy_m     numeric(7,1),
  is_mocked      boolean,
  outcome        text,               -- 'confirmed' | 'unconfirmed' | 'too_far'
  created_at     timestamptz not null default now()
);
create index on private.location_samples (created_at);
