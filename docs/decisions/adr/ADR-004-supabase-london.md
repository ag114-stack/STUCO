# ADR-004: Use Supabase in the London region as the backend

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

The backend needs to be cheap, managed and SQL-first, fit a lean team, and be hosted in the UK (§16; principles P1 and P3 in §1.2).

## Decision

We will use **Supabase** (Postgres + Auth + RLS + Edge Functions + Realtime + Storage) in the London region (§16). The backend container also uses PostGIS, pg_trgm and pg_cron (§1.1).

## Consequences

Vendor dependence, mitigated by plain Postgres and our own nightly exports (§16). The nightly export is an encrypted `pg_dump` to a separate storage account and covers loss of the Supabase project or account (§12.4; see `docs/architecture/devops-observability.md`).

Some Supabase features this design relies on (Custom Access Token Hook, MFA, anonymous sign-in, Realtime Authorization, branching) must be confirmed on the chosen plan (open question OQ-ARCH-01 in `docs/decisions/open-questions.md`).

Revisit before P3: India data residency may require a separate Supabase project in an Asian region; this is listed as an ADR to write later (§14.4, §16).

## Alternatives Rejected

Not recorded in the source document.
