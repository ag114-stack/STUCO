## Summary

<!-- What changes and why, in two or three sentences. -->

## PRQ IDs

<!-- Every requirement this PR touches, e.g. STU-49, INF-43. Use n/a for pure chores. -->

-

## Checklist

- [ ] **PRQ linked.** Every affected PRQ ID is listed above, and no existing ID has been renumbered.
- [ ] **PRQ `Status` updated** in `docs/prq/` for anything this PR implements.
- [ ] **Docs updated if behaviour changed** — `docs/decisions/`, `docs/features/`, `docs/flows/` as applicable.
- [ ] **Scope checked** against `docs/product/bath-lite-scope.md` (P1b / P2 work has an explicit decision behind it).
- [ ] **RLS:** every new or altered `public.*` table has RLS enabled with explicit policies.
- [ ] **pgTAP tests pass** (`supabase/tests/`) and cover the new RLS and RPC behaviour.
- [ ] **`supabase db lint` run clean** after any migration edit.
- [ ] **Generated DB types up to date** — `packages/api/supabase/types.ts` regenerated and committed.
- [ ] **Server decides:** no limit, quantity, cooldown, window, or permission is enforced only on the client.
- [ ] **Idempotency:** every new state-changing endpoint requires and honours an `Idempotency-Key`.
- [ ] **Zero secrets and zero PII added** — nothing in logs, Sentry, or PostHog; no service-role key in `apps/web`; no direct Resend or Expo Push calls outside `supabase/functions/notify`.
- [ ] **No GPS coordinates** stored outside `private.location_samples`.

## Testing

<!-- How this was verified: commands run, environments, manual steps. -->

## Risk and rollback

<!-- What could break, and how to undo it. Migrations are forward-only — name the compensating migration if one is needed. -->
