# Supabase — backend and database guardrails

These rules are non-negotiable. A migration or Edge Function that breaks one of them
does not ship, regardless of how small or urgent the change looks.

Region: **London (eu-west-2)**. Extensions in use: PostGIS, pg_trgm, pg_cron.

---

## 1. Row Level Security

- **Every `public.*` table MUST have RLS enabled before it is deployed.** No exceptions,
  including lookup, join, and "internal-only" tables. A table created in a migration and
  left without `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` is a release blocker.
- A table with RLS enabled and no policies denies everything. That is the correct default
  for tables written only through `SECURITY DEFINER` RPCs — leave it that way deliberately
  rather than adding a permissive policy to quieten a tool.
- Write one policy per operation (`select`, `insert`, `update`, `delete`) with an explicit
  `to authenticated` / `to anon` role. **Never write a `for all` policy** (OQ-IMP-01): the
  27 that were imported were split in Stage C, and `tests/database/10_policies.test.sql`
  fails if any policy with `cmd = 'ALL'` appears.
- Future `public` tables get **no default grants** for `anon` or `authenticated`
  (OQ-IMP-02, `0012`). A migration that creates one grants exactly what clients need, in
  the same file.

## 2. RLS helper functions

- **Helper functions MUST check database tables. Never trust JWT claims for
  authorisation.** A claim is a snapshot from login time: a revoked staff membership, a
  suspended business, or a downgraded role is still present in an old token.
- Use `auth.uid()` to identify the caller, then look the caller's rights up in the
  relevant table (membership, staff, ownership). `auth.jwt()` is acceptable only for
  non-authorisation metadata.

## 3. SECURITY DEFINER

- **Every `SECURITY DEFINER` function MUST set `search_path = ''`.**

  ```sql
  create function private.do_thing(...) returns ...
  language plpgsql
  security definer
  set search_path = ''
  as $$ ... $$;
  ```

- With an empty `search_path`, every identifier must be schema-qualified
  (`public.redemptions`, `private.location_samples`, `pg_catalog.now()`). That is the point:
  it stops a caller-controlled path from resolving a table or operator to something else.
- Keep definer functions small and single-purpose, validate every argument, and
  `revoke execute ... from public` then grant only to the roles that need it.

## 4. Protected writes

Protected columns are blocked by trigger. The following are written **only** via an Edge
Function calling a `SECURITY DEFINER` RPC — never by a direct client insert or update:

- redemptions
- stamps
- punch cards
- earnings
- cases
- billing

If a feature appears to need a client write to one of these, the feature is wrong, not the
rule. Add or extend an RPC instead.

## 5. Schema exposure

- **Never expose the `private` schema to PostgREST.** It stays out of the API's exposed
  schemas setting. No table, view or sequence in it is granted to `anon` or
  `authenticated`. By design (correction C7, `0001`) those roles get `USAGE` on the
  schema and `EXECUTE` on specific `SECURITY DEFINER` RLS helpers only, because policies
  run as the caller. Grant nothing more without an ADR.
- `private` holds raw location samples, internal audit material, and the bodies of
  privileged RPCs.

## 6. Location data

- **Raw swipe GPS coordinates live only in `private.location_samples`** and are purged
  after **≤ 24 hours** (pg_cron job every 5 minutes). The 24 h ceiling is enforced in SQL
  by a CHECK on `retention.location_hours` and `least(…, 24)` in the job (OQ-IMP-03); never
  relax either.
- **Never store coordinates on profiles, redemptions, analytics rows, or reports.** Those
  tables may record a venue reference or a coarse area — never a user's position.
- Geofence checks happen server-side against the sample at verification time; the result
  (pass/fail, venue id) is what persists, not the point.

## 7. After any migration edit

Run both, every time, before committing:

```bash
supabase db lint
pnpm --filter @stuco/api gen:types   # regenerates packages/api/supabase/types.ts
```

A PR touching `supabase/migrations/` with stale generated types will be rejected.

## Migration conventions

- Numbered, forward-only, immutable once merged: `0007_add_stamp_expiry.sql`. Fix a
  mistake with a new migration, never by editing a merged one.
- **Pre-deploy exception (Stages C and D only):** `0001`–`0019` were patched in place in
  Stage C and Stage D (both 2026-12-07), before any migration had been applied to any
  deployed environment. Every in-place edit is listed in `migrations/README.md` §5a (Stage C)
  and §5b (Stage D, the first local execution). It is not a standing licence: **from the
  first deploy onwards migrations are immutable**, with no exceptions.
- One logical change per migration; include the RLS enable + policies for a new table in
  the same file that creates it.
- pgTAP tests for RLS and RPC behaviour live in `supabase/tests/` and must pass in CI.
- Reference data every environment needs (settings D01–D62 + D38a, cities, categories,
  flags) is a migration (`0019_seed_reference.sql`); change it with a new migration, never
  by editing `0019` (Stage C's in-place seed additions were the pre-deploy exception above).
  Files in `supabase/seed/` are for local and preview environments only and must contain
  no real personal data or real secrets.
- The RLS loop in `0012_rls.sql` only covered tables that existed when it ran. Every
  later migration that creates a `public` table must enable RLS in the same file.
- `supabase/migrations/README.md` maps design-doc migration names to repo files.
