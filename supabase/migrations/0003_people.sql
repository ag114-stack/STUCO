-- Imported from STUCO P1 database design, Part 1 (reissued).
-- ============================================================
-- 0003 · People: profiles, admins, business users, devices,
--        verifications, consent
-- ============================================================

-- Student / member profile. 1:1 with auth.users (student app users only).
create table public.profiles (
  id                     uuid primary key references auth.users(id) on delete cascade,
  first_name             text not null check (char_length(first_name) between 1 and 50),
  last_name              text not null check (char_length(last_name) between 1 and 50),
  date_of_birth          date not null,
  login_email            extensions.citext not null,
  personal_email         extensions.citext,          -- backup when login email is a university address (STU-19)
  student_intent         boolean not null,           -- "Are you a student?" (STU-78)
  show_student_offers    boolean not null,           -- defaults to student_intent; toggle in Settings
  tier                   public.user_tier not null default 'member',
  university_id          uuid references public.universities(id) on delete set null,
  home_city_id           uuid references public.cities(id) on delete set null,
  hometown_city          text,
  hometown_country       char(2),
  interests              uuid[] not null default '{}' check (cardinality(interests) <= 5),  -- category ids
  partner_id             uuid,                       -- FK added in 0008 (partners defined later)
  -- C8: stable part of the staff-typed backup code (K7P4Q-42X).
  member_code            char(5) unique default private.gen_member_code()
                           check (member_code ~ '^[0-9A-HJKMNP-TV-Z]{5}$'),
  marketing_opt_in       boolean not null default false,
  marketing_opt_in_at    timestamptz,
  -- D59 / STU-83: PostHog app analytics are strict opt-in (default Off).
  analytics_opt_in       boolean not null default false,
  analytics_opt_in_at    timestamptz,
  -- D38a: set once when a referral is recorded; a second code can never be added.
  referral_recorded_at   timestamptz,
  terms_version          text not null,
  quiet_from             time not null default '22:00',   -- notifications (D41), local time
  quiet_to               time not null default '08:00',
  status                 public.account_status not null default 'active',
  deletion_requested_at  timestamptz,                     -- D05: hidden now, cancellable for 7 days
  inactive_warned_at     timestamptz,                     -- D50: inactive-account warning sent
  last_active_at         timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  -- D01: minimum age 16. Uses current_date, which only gets more permissive
  -- over time, so existing rows never start failing.
  constraint profiles_min_age check (date_of_birth <= (current_date - interval '16 years'))
);
select private.attach_updated_at('public.profiles');
create unique index profiles_login_email_uq on public.profiles (login_email);
create index on public.profiles (tier);
create index on public.profiles (university_id);
create index on public.profiles (status) where status <> 'active';

-- STUCO admins. MFA (aal2) is enforced by private.is_admin().
create table public.admin_users (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  role        public.admin_role not null,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- Owner / manager person. Separate from profiles: no date of birth or student fields.
create table public.business_users (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  full_name   text not null,
  email       extensions.citext not null,
  phone       text,                                -- E.164, validated in zod
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
select private.attach_updated_at('public.business_users');

-- Student devices (max 2 active while verified, D07).
create table public.student_devices (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.profiles(id) on delete cascade,
  installation_id  text not null,                  -- random id made at install, not a hardware id
  platform         text not null check (platform in ('ios','android','web')),
  label            text,
  app_version      text,
  last_seen_at     timestamptz not null default now(),
  revoked_at       timestamptz,                    -- set by the device limit or by the user
  created_at       timestamptz not null default now(),
  unique (user_id, installation_id)
);
create index on public.student_devices (user_id) where revoked_at is null;

-- Per-device QR secret (§8.1), encrypted with the Vault key 'qr_master_key'.
create table private.device_secrets (
  device_id    uuid primary key references public.student_devices(id) on delete cascade,
  secret_enc   bytea not null,                     -- pgp_sym_encrypt_bytea(secret, vault key)
  key_version  smallint not null default 1,        -- allows master key rotation
  created_at   timestamptz not null default now(),
  rotated_at   timestamptz
);

-- D06: max 2 new student accounts per phone in 30 days. Salted hash only.
create table private.installation_signups (
  installation_hash  text not null,
  user_id            uuid not null references auth.users(id) on delete cascade,
  created_at         timestamptz not null default now(),
  primary key (installation_hash, user_id)
);
create index on private.installation_signups (installation_hash, created_at);

-- C11: no code hash, expiry or attempts here. This row is readable by the student.
create table public.verifications (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles(id) on delete cascade,
  method            public.verification_method not null,
  uni_email         extensions.citext,
  university_id     uuid references public.universities(id) on delete set null,
  status            public.verification_status not null default 'pending',
  rejection_reason  text,
  id_image_path     text,                          -- private Storage path (P2)
  verified_at       timestamptz,
  expires_at        timestamptz,                   -- verified_at + 12 months (D02)
  reviewed_by       uuid references auth.users(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint verif_email_required check (method <> 'uni_email' or uni_email is not null),
  constraint verif_image_required check (method <> 'student_id' or id_image_path is not null or status = 'pending')
);
select private.attach_updated_at('public.verifications');
create index on public.verifications (user_id, created_at desc);
create index on public.verifications (status, expires_at) where status = 'verified';
-- STU-11: one account per university email (only one VERIFIED row per email).
create unique index verifications_one_account_per_uni_email
  on public.verifications (uni_email) where status = 'verified';

-- C11: the code itself lives here, never readable by the student.
-- A 6-digit code has only 1M values, so the hash must stay server-side.
create table private.verification_codes (
  verification_id  uuid primary key references public.verifications(id) on delete cascade,
  code_hash        text not null,          -- sha256(code || pepper); pepper in Vault
  expires_at       timestamptz not null,   -- now() + 10 min
  attempts         smallint not null default 0 check (attempts between 0 and 10),
  created_at       timestamptz not null default now()
);

-- Append-only consent history (versions of terms, privacy, marketing).
-- user_id is null only for guest (email-only) waitlist launch-alert opt-ins, which
-- are tied to their waitlist row instead (waitlist_id, added in 0010 with its checks).
create table public.consent_records (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references auth.users(id) on delete cascade,
  document    text not null check (document in
                ('student_terms','business_terms','partner_terms','privacy','cookies','marketing',
                 'analytics',   -- D59: app analytics opt-in / withdrawal
                 'waitlist')),  -- F29: launch-alert email opt-in (PECR / Art. 6(1)(a))
  version     text not null,
  granted     boolean not null default true,   -- false = withdrawal (e.g. marketing opt-out)
  source      text,                            -- 'student_app','web','portal'
  created_at  timestamptz not null default now()
);
create index on public.consent_records (user_id, document, created_at desc);
