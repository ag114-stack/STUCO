-- Imported from STUCO P1 database design, Part 2. partners.notes removed during import (C12: internal
-- notes live in public.internal_notes; the drop was in the 0011 C11–C13 section that the reissue retired).
-- ============================================================
-- 0008 · Partner programme + billing (subscriptions, invoices, brand deals)
-- ============================================================

create table public.partners (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  type            public.partner_type not null,
  university_id   uuid references public.universities(id) on delete set null,
  city_id         uuid references public.cities(id) on delete set null,
  code            citext not null unique check (code ~* '^[A-Z0-9]{4,12}$'),  -- e.g. BATHSKI
  status          public.partner_status not null default 'applied',
  rate_override_minor  integer check (rate_override_minor >= 0),   -- per verified student, total (split 50/50)
  contact_email   citext not null,
  social_links    jsonb not null default '{}',
  expected_reach  text,
  payout_method   text check (payout_method in ('bank', 'paypal', 'students_union')),
  terms_version   text,
  -- D36 / PTR-14: every Partner account (cash and non-cash) is 18+. The
  -- applicant confirms this at application; the row cannot exist without it.
  age_18_confirmed         boolean not null check (age_18_confirmed),
  -- D39: set when budget-queued cash earnings expire (expired_converted);
  -- the partner gets priority for non-cash rewards instead.
  priority_noncash_reward  boolean not null default false,
  approved_by     uuid references auth.users(id) on delete set null,
  approved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index on public.partners (city_id, status);

-- Link partner rows to auth users who manage them (society committee etc.).
create table public.partner_users (
  partner_id  uuid not null references public.partners(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null default 'member' check (role in ('lead', 'member')),
  created_at  timestamptz not null default now(),
  primary key (partner_id, user_id)
);
create index on public.partner_users (user_id);

-- Bank / PayPal details: encrypted, never exposed through the API.
create table private.partner_payout_details (
  partner_id   uuid primary key references public.partners(id) on delete cascade,
  details_enc  bytea not null,         -- pgp_sym_encrypt(json, vault key)
  key_version  smallint not null default 1,
  updated_at   timestamptz not null default now()
);

-- Now that partners exist, attach the profile FK (declared without FK in 0003).
alter table public.profiles
  add constraint profiles_partner_fk foreign key (partner_id) references public.partners(id) on delete set null;

-- One referral per student (INF-34), recorded once via
-- profiles.referral_recorded_at, so a second code can never be added. The
-- user link (user_id, and profiles.partner_id) is cleared by the D38a job
-- private.job_partner_referral_decouple() once both 5p milestones settle past
-- the 14-day hold (no fraud flag) or 12 months after sign-up, whichever comes
-- first (INF-47). Aggregate counts and payout records stay intact.
create table public.referrals (
  id                   uuid primary key default gen_random_uuid(),
  partner_id           uuid not null references public.partners(id) on delete cascade,
  user_id              uuid unique references public.profiles(id) on delete set null,
  city_id              uuid references public.cities(id) on delete set null,   -- budget attribution
  signed_up_at         timestamptz not null default now(),
  verified_at          timestamptz,
  first_redemption_at  timestamptz,
  fraud_flag           boolean not null default false,
  fraud_reason         text,
  decoupled_at         timestamptz,       -- D38a: when user_id was cleared
  created_at           timestamptz not null default now()
);
create index on public.referrals (partner_id, verified_at);
-- D38a job scan: referrals still linked to a student.
create index on public.referrals (signed_up_at) where user_id is not null;

-- Time-boxed partner campaigns with their own rates (ADM-53).
create table public.partner_campaigns (
  id                 uuid primary key default gen_random_uuid(),
  city_id            uuid references public.cities(id) on delete cascade,   -- null = all cities
  name               text not null,
  rate_minor         integer not null check (rate_minor >= 0),               -- total per verified student
  starts_at          timestamptz not null,
  ends_at            timestamptz not null check (ends_at > starts_at),
  created_by         uuid references auth.users(id) on delete set null,
  created_at         timestamptz not null default now()
);

create table public.partner_payouts (
  id            uuid primary key default gen_random_uuid(),
  partner_id    uuid not null references public.partners(id) on delete cascade,
  period        date not null check (extract(day from period) = 1),   -- first day of month
  amount_minor  integer not null check (amount_minor > 0),
  currency      char(3) not null default 'GBP',
  status        public.payout_status not null default 'due',
  reference     text,
  paid_at       timestamptz,
  paid_by       uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (partner_id, period)
);

-- Earnings ledger: 5p verification + 5p first redemption + bonuses (D36–D39).
create table public.partner_earnings (
  id            uuid primary key default gen_random_uuid(),
  partner_id    uuid not null references public.partners(id) on delete cascade,
  referral_id   uuid references public.referrals(id) on delete set null,
  city_id       uuid references public.cities(id) on delete set null,
  campaign_id   uuid references public.partner_campaigns(id) on delete set null,
  kind          text not null check (kind in
                  ('verification', 'first_redemption', 'bonus_100', 'bonus_500', 'adjustment')),
  amount_minor  integer not null,                     -- negative allowed only for 'adjustment'
  currency      char(3) not null default 'GBP',
  status        public.earning_status not null default 'pending',
  hold_until    timestamptz not null default (now() + interval '14 days'),
  held_reason   text check (held_reason in ('fraud_review', 'budget', 'manual')),
  released_at   timestamptz,
  converted_at  timestamptz,      -- D39: when status became expired_converted
  payout_id     uuid references public.partner_payouts(id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint positive_unless_adjustment check (kind = 'adjustment' or amount_minor > 0)
);
-- One verification earning and one first-redemption earning per referral.
create unique index partner_earnings_referral_kind_uq on public.partner_earnings (referral_id, kind)
  where referral_id is not null and kind in ('verification', 'first_redemption');
-- Each milestone bonus paid once per partner.
create unique index partner_earnings_bonus_uq on public.partner_earnings (partner_id, kind)
  where kind in ('bonus_100', 'bonus_500');
create index on public.partner_earnings (status, hold_until);
create index on public.partner_earnings (city_id, status);

-- ---------- Billing ----------
create table public.subscriptions (
  id                       uuid primary key default gen_random_uuid(),
  business_id              uuid not null references public.businesses(id) on delete cascade,
  stripe_subscription_id   text unique,
  stripe_schedule_id       text unique,
  plan                     public.plan_code not null,
  loyalty                  boolean not null default false,
  extra_locations          smallint not null default 0 check (extra_locations >= 0),
  status                   public.subscription_status not null,
  discount_pct             smallint not null default 0 check (discount_pct between 0 and 100),
  currency                 char(3) not null default 'GBP',
  current_period_start     timestamptz,
  current_period_end       timestamptz,
  cancel_at_period_end     boolean not null default false,
  guarantee_extended_at    timestamptz,               -- Student Guarantee +6 months applied (D29)
  -- D28: Founding Partner Year 1 runs 12 months from the city's published
  -- launch date (cities.launch_at); a launch delay shifts both ends.
  year1_start_at           timestamptz,
  year1_end_at             timestamptz,
  -- D28: launch date published when the FP payment was taken. A delay of more
  -- than fp.launch_delay_refund_days past this entitles a full pre-launch refund.
  published_launch_at_purchase timestamptz,
  renewal_reminded_30d_at  timestamptz,
  renewal_reminded_7d_at   timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
-- At most one live subscription per business.
create unique index subscriptions_one_live on public.subscriptions (business_id)
  where status in ('active', 'past_due');
create index on public.subscriptions (current_period_end) where status in ('active', 'past_due');

-- Brand deals: City Freshers package, national partnerships, sponsored (sold by hand in P1).
create table public.brand_deals (
  id                   uuid primary key default gen_random_uuid(),
  business_id          uuid references public.businesses(id) on delete set null,
  brand_name           text not null,
  city_id              uuid references public.cities(id) on delete set null,  -- null = national
  kind                 text not null check (kind in ('freshers_package', 'national_partnership', 'sponsored', 'other')),
  value_minor          integer not null default 0 check (value_minor >= 0),   -- 0 if traded for free items
  currency             char(3) not null default 'GBP',
  in_kind_description  text,
  starts_at            timestamptz,
  ends_at              timestamptz,
  status               text not null default 'proposed'
                         check (status in ('proposed', 'signed', 'live', 'completed', 'cancelled')),
  notes                text,
  created_by           uuid references auth.users(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index on public.brand_deals (city_id, status);

create table public.invoices (
  id                  uuid primary key default gen_random_uuid(),
  business_id         uuid references public.businesses(id) on delete set null,
  subscription_id     uuid references public.subscriptions(id) on delete set null,
  brand_deal_id       uuid references public.brand_deals(id) on delete set null,
  stripe_invoice_id   text not null unique,
  number              text,
  kind                text not null check (kind in ('subscription', 'brand_deal', 'other')),
  status              text not null,                  -- Stripe status: draft/open/paid/void/uncollectible
  amount_due_minor    integer not null default 0,
  amount_paid_minor   integer not null default 0,
  tax_minor           integer not null default 0,
  currency            char(3) not null default 'GBP',
  city_id             uuid references public.cities(id) on delete set null,  -- partner budget attribution
  hosted_invoice_url  text,
  pdf_url             text,
  period_start        timestamptz,
  period_end          timestamptz,
  issued_at           timestamptz,
  paid_at             timestamptz,
  created_at          timestamptz not null default now()
);
create index on public.invoices (business_id, issued_at desc);
create index on public.invoices (city_id, paid_at) where status = 'paid';

-- Founding Partner place reservations (30 min) so two checkouts can't oversell 50 places.
create table private.fp_reservations (
  id                 uuid primary key default gen_random_uuid(),
  business_id        uuid not null references public.businesses(id) on delete cascade,
  city_id            uuid not null references public.cities(id) on delete cascade,
  locations          smallint not null default 1 check (locations >= 1),
  stripe_session_id  text unique,
  expires_at         timestamptz not null,
  consumed_at        timestamptz,
  created_at         timestamptz not null default now()
);
create index on private.fp_reservations (city_id, expires_at) where consumed_at is null;

-- Stripe webhook de-duplication (each event processed once).
create table private.stripe_events (
  id            text primary key,        -- evt_...
  type          text not null,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  error         text
);
