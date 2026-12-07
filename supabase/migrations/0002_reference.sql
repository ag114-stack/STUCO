-- Imported from STUCO P1 database design, Part 1 (reissued).
-- ============================================================
-- 0002 · Reference data: settings, cities, universities, categories,
--        templates, reserved slugs, internal notes
-- ============================================================

-- All adjustable decisions (D01–D62 + D38a and operational keys). Read in SQL with
-- private.setting() / private.setting_num(); apps use get_client_settings().
create table public.settings (
  key             text primary key,               -- e.g. 'redeem.swipe_radius_default_m'
  value           jsonb not null,                 -- JSON number, boolean, string or object
  decision_ref    text,                           -- e.g. 'D12'
  client_visible  boolean not null default false, -- C13: returned to apps
  description     text not null,
  updated_by      uuid references auth.users(id),
  updated_at      timestamptz not null default now(),
  -- OQ-IMP-03 / D50: raw swipe GPS is hard-capped at 24 hours, whatever an
  -- admin sets. private.job_purge_ephemeral also clamps the value.
  constraint location_hours_cap check (
    key <> 'retention.location_hours'
    or ((value #>> '{}')::numeric between 1 and 24))
);
comment on table public.settings is 'Editable platform settings (Feature Spec D01–D62 + D38a). Changes are audited.';

-- Forced update / maintenance mode (INF-32). One row per app.
create table public.app_config (
  app                    text primary key check (app in ('student','business','web')),
  min_supported_version  text not null default '1.0.0',
  recommended_version    text not null default '1.0.0',
  maintenance_mode       boolean not null default false,
  maintenance_message    text,
  updated_at             timestamptz not null default now()
);

create table public.cities (
  id                       uuid primary key default gen_random_uuid(),
  slug                     extensions.citext not null unique,    -- 'bath' → stuco.app/bath
  name                     text not null,
  country_code             char(2) not null default 'GB',
  currency                 char(3) not null default 'GBP',
  timezone                 text not null default 'Europe/London',
  status                   public.city_status not null default 'pre_launch',
  launch_at                timestamptz,         -- D28: published launch date; FP Year 1 anchors here
  -- D28: every published launch date, oldest first, e.g.
  -- [{"launch_at":"2027-09-20T00:00:00Z","published_at":"..."}]. Used to test
  -- the >60-day delayed-launch refund against the date shown at payment.
  published_launch_history jsonb not null default '[]'::jsonb
                             check (jsonb_typeof(published_launch_history) = 'array'),
  -- D29: latest published HESA student population, fixed and locked on the
  -- city launch page before Founding Partner sales open (8% guarantee rule).
  student_population       integer check (student_population >= 0),
  student_population_source    text,         -- D29: e.g. 'HESA 2025/26' (citation shown on the launch page)
  student_population_locked_at timestamptz,  -- D29: locked before FP sales open; enforced by trigger lock_student_population
  founding_partner_places  integer not null default 50 check (founding_partner_places >= 0),
  guarantee_target         integer,            -- null → least(2000, 8% of population)
  guarantee_deadline       timestamptz,        -- normally launch + 6 months (set by admin)
  guarantee_applied_at     timestamptz,        -- when the guarantee was CHECKED (met or missed)
  partner_budget_pct       numeric(5,2) not null default 30.00 check (partner_budget_pct between 0 and 100),
  centre                   extensions.geography(Point,4326),  -- fallback when location is refused
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  -- D29: only a cited figure can be locked.
  constraint population_lock_needs_figure check (
    student_population_locked_at is null
    or (student_population is not null and student_population_source is not null))
);
select private.attach_updated_at('public.cities');

-- D29: once locked, the HESA figure and its citation drive the Student Guarantee target
-- (v_public_cities, job_guarantee_check) and are contractual, so nobody (admins and the
-- service role included) may change them or clear or move the lock. A genuine correction
-- needs a reviewed migration that disables this trigger explicitly.
create or replace function private.tg_lock_student_population()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.student_population_locked_at is not null
     and (new.student_population_locked_at is distinct from old.student_population_locked_at
          or new.student_population is distinct from old.student_population
          or new.student_population_source is distinct from old.student_population_source) then
    raise exception using message = 'population_locked', errcode = 'P0001',
      hint = 'The student population is locked for Founding Partner sales (D29)';
  end if;
  return new;
end $$;
create trigger lock_student_population before update on public.cities
  for each row execute function private.tg_lock_student_population();

-- C12: no "notes" column. Internal notes live in public.internal_notes.
create table public.universities (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  short_name    text,
  city_id       uuid references public.cities(id) on delete set null,
  country_code  char(2) not null default 'GB',
  status        public.campus_status not null default 'active',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (name, country_code)
);
select private.attach_updated_at('public.universities');

create table public.university_domains (
  domain         extensions.citext primary key,   -- 'bath.ac.uk'; subdomains matched in code
  university_id  uuid not null references public.universities(id) on delete cascade,
  is_student     boolean not null default true,   -- false = staff-only domain, reject for students
  created_at     timestamptz not null default now()
);
create index on public.university_domains (university_id);

-- Students whose domain isn't recognised (STU-12 / ADM-37).
create table public.domain_requests (
  id               uuid primary key default gen_random_uuid(),
  domain           extensions.citext not null,
  university_name  text not null,
  requested_by     uuid references auth.users(id) on delete set null,
  status           text not null default 'pending' check (status in ('pending','approved','rejected')),
  resolved_by      uuid references auth.users(id),
  resolved_at      timestamptz,
  created_at       timestamptz not null default now()
);
create index on public.domain_requests (status, created_at);

create table public.campuses (
  id             uuid primary key default gen_random_uuid(),
  university_id  uuid not null references public.universities(id) on delete cascade,
  name           text not null,
  location       extensions.geography(Point,4326) not null,
  radius_m       integer not null default 800 check (radius_m between 50 and 5000),
  status         public.campus_status not null default 'active',
  created_at     timestamptz not null default now()
);
create index campuses_location_gix on public.campuses using gist (location);

create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  slug        extensions.citext not null unique,   -- 'cafe', 'hair-barber'
  name        text not null,
  icon        text,
  sort_order  integer not null default 0,
  active      boolean not null default true
);

-- Quick Create templates (F36, ADM-16). "fields" drives the 1–2 inputs in step 2.
create table public.quick_create_templates (
  id             uuid primary key default gen_random_uuid(),
  key            text not null unique,           -- 'percent_off', 'first_visit', 'limited'...
  name           text not null,
  category_id    uuid references public.categories(id) on delete set null,  -- null = all categories
  title_pattern  text not null,                  -- '{amount}% off {item}'
  terms_pattern  text not null,
  fields         jsonb not null default '[]',    -- [{"key":"amount","type":"int","label":"How much?"}]
  defaults       jsonb not null default '{}',    -- {"frequency":"daily","audience":"students_only"}
  sort_order     integer not null default 0,
  active         boolean not null default true
);

-- Slugs brands cannot take (routes on stuco.app). City slugs are blocked by a trigger in 0004.
create table public.reserved_slugs ( slug extensions.citext primary key );

-- C12: admin-only notes on any entity (ADM-40). RLS in 0012 limits it to admins.
create table public.internal_notes (
  id          uuid primary key default gen_random_uuid(),
  entity      text not null check (entity in ('university','business','partner','city','lead','student')),
  entity_id   uuid not null,
  body        text not null check (char_length(body) between 1 and 4000),
  author_id   uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index on public.internal_notes (entity, entity_id, created_at desc);
