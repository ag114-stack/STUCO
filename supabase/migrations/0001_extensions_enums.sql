-- Imported from STUCO P1 database design, Part 1 (reissued).
-- ============================================================
-- 0001 · Extensions, schemas and privileges, enums, shared functions
-- ============================================================

-- Supabase installs most extensions into the "extensions" schema.
create extension if not exists postgis   with schema extensions;  -- geography, ST_DWithin, ST_Distance
create extension if not exists pg_trgm   with schema extensions;  -- typo-tolerant search
create extension if not exists pgcrypto  with schema extensions;  -- gen_random_bytes, digest, pgp_sym_*
create extension if not exists citext    with schema extensions;  -- case-insensitive emails and slugs
create extension if not exists unaccent  with schema extensions;  -- "café" matches "cafe"
create extension if not exists pg_net    with schema extensions;  -- HTTP calls from cron to Edge Functions
-- pg_cron must be enabled in the dashboard (Database → Extensions); it lives in schema "cron".
create extension if not exists pg_cron;

-- ---------- private schema (C7) ----------
-- Never listed in the API's exposed schemas. Clients get USAGE only, because RLS
-- policies and generated columns run as the caller and call helpers in here.
-- They get NO table access and only explicitly granted functions.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

-- Objects created later in "private" (by the migration role):
alter default privileges in schema private revoke all on tables    from public, anon, authenticated;
alter default privileges in schema private revoke all on sequences from public, anon, authenticated;
-- Note: this per-schema REVOKE cannot remove the global default that grants EXECUTE
-- on new functions to PUBLIC (per-schema defaults only add to the global ones). A
-- global revoke would also strip PUBLIC EXECUTE from extension and test functions,
-- so instead 0017 §12 revokes client EXECUTE from every private SECURITY DEFINER
-- function not explicitly granted, and 01_structure.test.sql checks it.
alter default privileges in schema private revoke execute on functions from public;
alter default privileges in schema private grant all on tables    to service_role;
alter default privileges in schema private grant all on sequences to service_role;
alter default privileges in schema private grant execute on functions to service_role;
-- ⚠️ Default privileges apply to objects created by the role running this file
--    (normally "postgres"). Check your migration role.

-- ---------- Enums ----------
-- Small, stable sets only. Lists admins may extend (categories, templates) are tables.
create type public.user_tier            as enum ('member','verified_student','alumni');
create type public.account_status       as enum ('active','suspended','banned','pending_deletion');
create type public.verification_method  as enum ('uni_email','student_id');
create type public.verification_status  as enum ('pending','verified','rejected','expired');
create type public.city_status          as enum ('pre_launch','live','paused');
create type public.campus_status        as enum ('active','onboarding','inactive');
create type public.business_type        as enum ('independent','chain');
create type public.business_status      as enum ('pending','approved','rejected','suspended');
create type public.quality_standing     as enum ('good','at_risk','restricted');
create type public.plan_code            as enum ('free','founding_partner','pro');
create type public.branch_status        as enum ('pending','active','deactivated','moved');
create type public.team_role            as enum ('owner','manager');
create type public.audience             as enum ('students_only','everyone');
create type public.check_method         as enum ('swipe','offer_scan','till_code','online_link','online_code','unique_code');
create type public.quantity_mode        as enum ('shared','per_branch');
create type public.use_frequency        as enum ('first_visit','daily','weekly','unlimited');
create type public.content_status       as enum (
  'draft','awaiting_owner','pending_review','changes_requested','rejected',
  'scheduled','live','sold_out','paused','ended','archived');
create type public.redemption_method    as enum (
  'swipe','offer_scan','id_scan','till_code_reveal','online_click','online_code_reveal','unique_code_reveal');
create type public.punch_card_status    as enum ('active','reward_ready','completed','expired','frozen');
create type public.case_reason          as enum (
  'store_refused','not_as_described','closed_or_moved','wrong_info','inappropriate','staff_behaviour','other');
create type public.case_priority        as enum ('high','normal');
create type public.case_status          as enum (
  'received','investigating','waiting_business','waiting_student','resolved','closed');
create type public.case_outcome         as enum ('business_fixed','info_corrected','not_upheld','duplicate');
create type public.partner_type         as enum ('society','ambassador','individual','brand');
create type public.partner_status       as enum ('applied','active','paused','suspended','rejected');
create type public.earning_status       as enum ('pending','held','available','paid','rejected',
  'expired_converted');  -- D39: budget-queued cash expired after 12 months → priority non-cash reward
create type public.payout_status        as enum ('due','paid','failed');
create type public.subscription_status  as enum ('active','past_due','cancelled','free');
create type public.admin_role           as enum ('super_admin','moderator','support','sales','finance');
create type public.notification_channel as enum ('push','inbox','email');
create type public.event_badge          as enum ('popup','meetup','social');
create type public.lead_stage           as enum ('new','contacted','interested','signed','live','lost');
create type public.change_source        as enum ('business','admin','system');

-- ---------- Shared trigger functions ----------

-- Keeps updated_at current on every UPDATE.
create or replace function private.tg_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- C10: raise "version" only when CONTENT changes.
-- TG_ARGV = column names to ignore (counters, workflow, billing flags).
-- updated_at and version are always ignored.
create or replace function private.tg_bump_version()
returns trigger language plpgsql as $$
declare
  v_ignore text[] := coalesce(tg_argv::text[], '{}'::text[]) || array['updated_at', 'version'];
begin
  if (to_jsonb(old) - v_ignore) is distinct from (to_jsonb(new) - v_ignore) then
    new.version := coalesce(old.version, 0) + 1;
  end if;
  return new;
end $$;

-- Attach the updated_at trigger: select private.attach_updated_at('public.cities');
create or replace function private.attach_updated_at(tbl regclass)
returns void language plpgsql as $$
begin
  execute format(
    'create trigger set_updated_at before update on %s for each row execute function private.tg_set_updated_at()',
    tbl);
end $$;

-- Attach the generic audit trigger. private.tg_audit() is defined in 0009;
-- only call this helper from 0009 onwards. p_redact lists columns whose values
-- must never be copied into audit_log (personal data / free text); the audit
-- row records that they were set or changed, as '[redacted]', but not what to.
create or replace function private.attach_audit(tbl regclass, p_redact text[] default '{}')
returns void language plpgsql as $$
begin
  execute format(
    'create trigger audit after insert or update or delete on %s for each row execute function private.tg_audit(%s)',
    tbl, (select coalesce(string_agg(quote_literal(c), ', '), '') from unnest(p_redact) c));
end $$;

-- ---------- C5: accent-insensitive text ----------
-- unaccent() is STABLE (dictionary lookup), so it can't be used in indexes or
-- generated columns. Naming the dictionary explicitly makes the result
-- deterministic, so it is safe to mark IMMUTABLE.
create or replace function private.f_unaccent(text)
returns text language sql immutable parallel safe strict
as $$ select extensions.unaccent('extensions.unaccent'::regdictionary, $1) $$;
-- Called by generated columns and index expressions as the inserting user.
grant execute on function private.f_unaccent(text) to anon, authenticated, service_role;

-- ---------- C8: member code for backup codes (K7P4Q-42X) ----------
-- 5 characters of Crockford base32 (no I, L, O, U) ≈ 33.5M combinations.
-- On the rare unique violation the caller (profile-bootstrap) retries.
create or replace function private.gen_member_code()
returns char(5) language sql volatile as $$
  select string_agg(substr('0123456789ABCDEFGHJKMNPQRSTVWXYZ',
                           (get_byte(extensions.gen_random_bytes(1), 0) % 32) + 1, 1), '')
  from generate_series(1, 5)
$$;
