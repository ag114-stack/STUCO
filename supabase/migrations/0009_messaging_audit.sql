-- Imported from STUCO P1 database design, Part 2.
-- ============================================================
-- 0009 · Notification framework (built, mostly off), audit log, content versions
-- ============================================================

create table public.notification_types (
  key                   text primary key,             -- 'verify.result', 'marketing.stuco_announcement'
  category              text not null check (category in ('essential', 'transactional', 'marketing', 'business', 'sponsored')),
  enabled               boolean not null default false,
  flag_key              text,                         -- PostHog / feature_flags key that must also be on
  channels_allowed      public.notification_channel[] not null default '{inbox}',
  default_on            boolean not null default true,
  counts_toward_limits  boolean not null default false,
  priority              smallint not null check (priority between 1 and 6),  -- 1 account … 6 sponsored
  legal_basis           text not null check (legal_basis in ('contract', 'consent', 'legitimate_interest')),
  user_controllable     boolean not null default false,
  template_key          text,
  description           text not null,
  updated_at            timestamptz not null default now()
);

create table public.notification_preferences (
  user_id     uuid not null references auth.users(id) on delete cascade,
  type_key    text not null references public.notification_types(key) on delete cascade,
  channel     public.notification_channel not null,
  enabled     boolean not null,
  updated_at  timestamptz not null default now(),
  primary key (user_id, type_key, channel)
);

-- In-app inbox: one row per recipient (students AND business users).
create table public.notifications (
  id            uuid primary key default gen_random_uuid(),
  recipient_id  uuid not null references auth.users(id) on delete cascade,
  type_key      text not null references public.notification_types(key),
  business_id   uuid references public.businesses(id) on delete cascade,  -- context for business inbox filtering
  title         varchar(120) not null,
  body          varchar(1000) not null,
  deep_link     text,                     -- e.g. 'stuco://report/{caseId}'
  data          jsonb not null default '{}',
  read_at       timestamptz,
  expires_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index on public.notifications (recipient_id, created_at desc);
create index on public.notifications (recipient_id) where read_at is null;   -- unread badge

-- Push tokens: table exists, stays empty until P2 (no permission prompt at launch).
create table public.push_tokens (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  device_id     uuid references public.student_devices(id) on delete cascade,
  token         text not null unique,
  platform      text not null check (platform in ('ios', 'android')),
  last_seen_at  timestamptz not null default now(),
  created_at    timestamptz not null default now()
);

-- Queue written inside callers' transactions; rolled-back transactions send nothing.
create table private.message_queue (
  id            bigint generated always as identity primary key,
  type_key      text not null references public.notification_types(key),
  recipient_id  uuid,                         -- single recipient, OR
  audience      jsonb,                        -- audience rule for bulk sends (P2)
  business_id   uuid,
  payload       jsonb not null default '{}',
  dedupe_key    text,                         -- e.g. 'case.reminder:{case}:24h'
  not_before    timestamptz not null default now(),  -- used for quiet-hours deferral
  status        text not null default 'queued'
                  check (status in ('queued', 'processing', 'sent', 'suppressed', 'failed')),
  attempts      smallint not null default 0,
  last_error    text,
  created_at    timestamptz not null default now(),
  processed_at  timestamptz
);
create unique index message_queue_dedupe_uq on private.message_queue (dedupe_key) where dedupe_key is not null;
-- notify worker: SELECT ... WHERE status='queued' AND not_before<=now() FOR UPDATE SKIP LOCKED
create index on private.message_queue (not_before) where status = 'queued';

-- Delivery log; also the source of truth for frequency limits (D41).
create table private.message_log (
  id                    bigint generated always as identity primary key,
  queue_id              bigint references private.message_queue(id) on delete set null,
  type_key              text not null,
  recipient_id          uuid,
  channel               public.notification_channel not null,
  business_id           uuid,
  status                text not null check (status in ('sent', 'suppressed', 'held_back', 'failed', 'bounced')),
  held_back_reason      text,     -- 'type_off','flag_off','pref_off','quiet_hours','daily_limit','weekly_limit','gap','per_business','kill_switch'
  counts_toward_limits  boolean not null default false,
  provider_id           text,     -- Resend message id / Expo ticket id
  sent_at               timestamptz not null default now()
);
create index on private.message_log (recipient_id, sent_at desc) where counts_toward_limits;
create index on private.message_log (sent_at);

create table private.email_suppressions (
  email       citext primary key,
  reason      text not null check (reason in ('bounce', 'complaint', 'manual')),
  created_at  timestamptz not null default now()
);

-- ---------- Audit log (append-only) ----------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid,                 -- no FK: must survive user deletion
  actor_type  text not null check (actor_type in
                ('student', 'business_user', 'staff_device', 'admin', 'partner', 'system', 'user')),
  action      text not null,        -- 'insert'/'update'/'delete' (triggers) or verbs from RPCs: 'moderate.approve'
  entity      text not null,        -- 'public.offers'
  entity_id   text,
  before      jsonb,                -- changed keys only (minimal personal data)
  after       jsonb,
  reason      text,
  ip_hash     text,
  request_id  text
);
create index on public.audit_log (entity, entity_id, at desc);
create index on public.audit_log (actor_id, at desc);
create index on public.audit_log (at);

-- ---------- Content versions (full snapshots; restore = new version) ----------
create table public.content_versions (
  id              bigint generated always as identity primary key,
  entity          text not null check (entity in ('offer', 'business', 'branch', 'punch_card_template', 'event')),
  entity_id       uuid not null,
  version         integer not null,
  source          public.change_source not null,
  changed_by      uuid,
  change_size     text check (change_size in ('minor', 'major')),   -- set by admin-edit (digest vs immediate)
  reason          text,
  snapshot        jsonb not null,    -- row after the change
  before          jsonb,             -- previous values of changed fields only
  changed_fields  text[],
  created_at      timestamptz not null default now(),
  unique (entity, entity_id, version)
);
create index on public.content_versions (entity, entity_id, version desc);

-- Convenience view requested in the brief ("offer_versions").
create view public.offer_versions with (security_invoker = true) as
  select id, entity_id as offer_id, version, source, changed_by, change_size,
         reason, snapshot, before, changed_fields, created_at
  from public.content_versions where entity = 'offer';

-- Cron heartbeats (alerting on missed jobs, §12.3).
create table private.job_heartbeats (
  job          text primary key,
  last_run_at  timestamptz not null,
  last_status  text not null,
  details      jsonb
);

-- ---------- Trigger functions ----------

-- Who is acting? RPCs set 'stuco.actor_type' (SET LOCAL); otherwise infer from JWT presence.
create or replace function private.current_actor_type()
returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('stuco.actor_type', true), ''),
    case when (select auth.uid()) is null then 'system' else 'user' end)
$$;

-- Generic audit trigger: stores only CHANGED keys for updates.
create or replace function private.tg_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_before jsonb;
  v_after  jsonb;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(e.key, v_old -> e.key), jsonb_object_agg(e.key, e.value)
      into v_before, v_after
    from jsonb_each(v_new) e
    where e.value is distinct from (v_old -> e.key)
      and e.key not in ('updated_at', 'version', 'search_tsv', 'last_seen_at');
    if v_after is null then return null; end if;      -- nothing meaningful changed
  else
    v_before := v_old; v_after := v_new;
  end if;

  insert into public.audit_log (actor_id, actor_type, action, entity, entity_id, before, after, reason, request_id)
  values (
    (select auth.uid()),
    private.current_actor_type(),
    lower(tg_op),
    tg_table_schema || '.' || tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id', v_new ->> 'key', v_old ->> 'key', v_new ->> 'user_id', v_old ->> 'user_id'),
    v_before, v_after,
    nullif(current_setting('stuco.change_reason', true), ''),
    -- PostgREST exposes request headers as JSON; Edge Functions send x-request-id.
    nullif(current_setting('request.headers', true), '')::json ->> 'x-request-id'
  );
  return null;   -- AFTER trigger
end $$;

-- audit_log is append-only. Only the retention job may delete (sets stuco.retention_job = 'on').
create or replace function private.tg_audit_immutable()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_setting('stuco.retention_job', true) = 'on' then
    return old;
  end if;
  raise exception 'audit_log is append-only' using errcode = '42501';
end $$;
create trigger audit_log_immutable before update or delete on public.audit_log
  for each row execute function private.tg_audit_immutable();

-- Content version trigger: fires AFTER the bump trigger has changed version.
-- TG_ARGV[0] = entity name for content_versions.entity.
create or replace function private.tg_content_version()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_after  jsonb := to_jsonb(new) - array['search_tsv', 'updated_at', 'redeemed_count'];
  v_old    jsonb;
  v_before jsonb;
  v_fields text[];
begin
  if tg_op = 'UPDATE' then
    if new.version = old.version then return null; end if;   -- workflow-only change (C10)
    v_old := to_jsonb(old);
    select array_agg(e.key), jsonb_object_agg(e.key, v_old -> e.key)
      into v_fields, v_before
    from jsonb_each(v_after) e
    where e.key <> 'version' and e.value is distinct from (v_old -> e.key);
  end if;

  insert into public.content_versions
    (entity, entity_id, version, source, changed_by, change_size, reason, snapshot, before, changed_fields)
  values (
    tg_argv[0], new.id, new.version,
    -- admin-edit sets 'admin'; system jobs run without a JWT.
    coalesce(nullif(current_setting('stuco.change_source', true), '')::public.change_source,
             (case when (select auth.uid()) is null then 'system' else 'business' end)::public.change_source),
    (select auth.uid()),
    nullif(current_setting('stuco.change_size', true), ''),
    nullif(current_setting('stuco.change_reason', true), ''),
    v_after, v_before, v_fields);
  return null;
end $$;
