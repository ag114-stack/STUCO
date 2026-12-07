# ADR-006: RLS helpers check tables, not JWT claims

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

A Custom Access Token Hook adds a `stuco` claim to each token, but claims can be up to an hour out of date. A manager who has just been removed still has the old claim (§6.2).

## Decision

RLS helper functions check **tables, not JWT claims**. Claims are used for UX routing only (§16). Every `private.*` helper reads `team_members`, `admin_users`, `staff_devices` and so on (§6.3.1; DB design notes).

The Supabase security linter's "security definer view" warnings on the `v_public_*` views are expected and are recorded here as accepted (DB design Part 3: comment in `0011_helpers.sql` and "Things to verify"; security checklist SEC-A01-3).

## Consequences

Role changes take effect immediately. Slightly more database work per query, mitigated by indexes and `(select …)` wrapping (§16, §6.3.1).

Release checklists treat the `v_public_*` security definer warnings as the only accepted Security Advisor warnings; any other warning blocks release.

## Alternatives Rejected

### Trusting JWT claims in RLS policies

Rejected because claims can be up to an hour out of date, so a removed manager would keep access until the token refreshes (§6.2).
