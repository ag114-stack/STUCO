# STUCO

Location-first student commerce platform. Launching in **Bath, UK — September 2027**.

Students discover nearby offers, swipe to redeem in person, and collect stamps; local
businesses publish offers, scan redemptions, and manage their pitch from a separate app.

Use **British English** in all documentation, code comments, UI copy, and commit messages.

---

## Stack

| Layer | Technology |
| --- | --- |
| Monorepo | Turborepo + pnpm workspaces, TypeScript strict mode everywhere |
| Student app | Expo React Native + Expo Router — `apps/student` |
| Business app | Expo React Native + Expo Router — `apps/business` |
| Web | Next.js App Router — `apps/web` (marketing, legal, admin surfaces) |
| Shared code | `packages/core` (domain logic), `packages/api` (clients + generated DB types), `packages/ui`, `packages/config` |
| Backend | Supabase (London region): Postgres, PostGIS, pg_trgm, Auth, RLS, Edge Functions, Realtime Broadcast, pg_cron |
| Payments | Stripe |
| Email | Resend |
| Media | Cloudinary |
| Places data | Google Places |
| Analytics | PostHog (EU) |
| Errors | Sentry |
| Hosting / builds | Vercel (web), EAS (mobile) |

---

## Scope gate (rule 1)
- docs/product/bath-lite-scope.md v2 is the only scope authority for P1.
- Build only rows marked IN. Rows marked P1b may have schema stubs but their
  feature flag must default OFF and must not appear in production UI.
- Never build P2/P3 features. Never add features not in the PRQ without asking.
- Staff mode is scan-only. Never give staff pause/edit/billing access.
- Any change touching auth, RLS, QR signing, redemption counting, Stripe webhooks,
  consent or deletion must ship with tests and be flagged for a second AI review.
- Error codes come only from the catalogue (INF-49). Analytics events come only
  from @stuco/core's dictionary.

---

## Non-negotiable engineering rules

### 1. The server decides

Every limit, quantity, cooldown, time window, radius, price, and permission is computed
and enforced in Postgres or an Edge Function. **Never** trust a value sent by the client,
and never let the client's copy of a rule be the one that matters. The client may *display*
a limit; it may never *apply* one.

### 2. Safe to retry

Every state-changing endpoint requires an `Idempotency-Key` header. Duplicate keys return
the original result rather than performing the action twice. A dropped connection must
never cost a student a redemption or charge a business twice.

### 3. Privacy and security

- **Zero PII** in logs, Sentry events, or PostHog events — no names, emails, phone
  numbers, precise coordinates, or free-text user content.
- **Analytics is strict opt-in** (D57, D59): PostHog and non-essential cookies stay off
  until consent, and PostHog identifies people only by `analytics_id`, never the user ID.
- **No secrets in apps.** Mobile and web bundles ship publishable keys only.
- **No service-role key in `apps/web`**, ever. Privileged work happens in Edge Functions.
- **No direct Resend or Expo Push calls** outside `supabase/functions/notify`.
- Raw swipe GPS lives only in `private.location_samples`, purged within 24 hours.

See `supabase/CLAUDE.md` for the full database and Edge Function guardrails.

### 4. Scope discipline

Check `docs/product/bath-lite-scope.md` (v2, the scope gate above) **before** building anything marked P1b or P2.
Bath Lite is deliberately small; new surface area needs an explicit decision, not a
convenient moment. If a requirement is out of scope, say so and record it in
`docs/decisions/open-questions.md` rather than quietly building it.

### 5. PRQ discipline

- **Never renumber an existing PRQ ID.** IDs are permanent; retired requirements are
  marked, not removed or reused.
- Update a requirement's `Status` **inside the PR that implements it**, not before and
  not in a separate tidy-up PR.
- New IDs continue the sequence of their prefix (`STU`, `BP`, `BA`, `ADM`, `INF`, `PTR`,
  `NTF`, `INT`) in `docs/prq/`.

### 6. Single source of truth

This file stays short. It points at the specs; it does not restate them. Start from
**`docs/INDEX.md`**, which maps every folder in `docs/` and `supabase/` to what it owns.
When detail here and detail in `docs/` disagree, `docs/` wins — and fix this file.

Never duplicate SQL into Markdown. Migrations live in `supabase/migrations/`;
`docs/architecture/database.md` holds the ERD, design notes, and retention summary only.

---

## Working agreements

- Read `docs/INDEX.md` before answering a question about how something works.
- Changing behaviour means updating `docs/decisions/`, `docs/features/`, and `docs/prq/`
  in the same PR.
- After editing any migration: run `supabase db lint`, then regenerate
  `packages/api/supabase/types.ts`.
- Prefer extending `packages/core` over duplicating logic across the two mobile apps.

## Commands

```bash
pnpm install              # install the workspace
pnpm turbo dev            # run app dev servers
pnpm turbo build          # build everything
pnpm turbo lint           # lint everything
pnpm turbo typecheck      # TypeScript, strict
pnpm turbo test           # unit and integration tests
supabase db lint          # lint migrations before committing
```

## Commit format

```
type(scope): summary [PRQ-ID]
```

Examples:

```
feat(redeem): method A geofence [STU-49, INF-43]
fix(scan): reject expired QR payloads [BP-12]
docs(decisions): record ADR-007 on stamp expiry [ADM-04]
```

Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `perf`, `ci`.
Scope is the feature area or package. Include every PRQ ID the change touches; use
`[n/a]` only for pure chores with no requirement behind them.
