# ADR-015: Use PostHog EU for analytics and flags, Sentry for errors, with strict no-PII rules

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table). Amended 2026-12-07 (Stage C) for D57 and D59.

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16). Amended 2026-12-07: strict opt-in, identified by `analytics_id` (D59)

## Date

Not recorded (Technical Architecture Document v1.0). Amended 2026-12-07

## Context

Generous free tiers, EU hosting, and feature flags included (§16). Principle P3 (Privacy first) says analytics contain no personal data (§1.2).

## Decision

We use **PostHog EU** for analytics and feature flags and **Sentry** for errors, with strict no-PII rules (§16). PostHog session replay is off for P1; Sentry uses `sendDefaultPii: false` and a `beforeSend` that removes emails, tokens, QR strings and coordinates (§10.5, §10.6; see `docs/architecture/integrations.md` and `docs/architecture/analytics-events.md`).

**Strict opt-in (D59).** PostHog analytics is off by default on web and mobile and only initialises after explicit consent: the App analytics toggle in the student app's privacy settings (`settings/privacy.tsx`, STU-83) and the Analytics category of the cookie banner on web (D57). Turning it off stops capture immediately. Consent is stored server-side (`profiles.analytics_opt_in`, `analytics_opt_in_at`, and a `consent_records` row with document `analytics`).

**Identity.** PostHog identifies people only by the random `analytics_id` (decision A1, migration `0018_analytics_ids.sql`), never the Supabase user ID.

## Consequences

Two vendors to configure. The event dictionary must be maintained (§16).

Analytics will under-count people who never opt in; product decisions must allow for that. PostHog also serves feature flags and kill switches, so how flags are evaluated for people who have not opted in (for example without initialising capture) must be confirmed (OQ-VER-33). D59 covers PostHog; Sentry stays PII-free under the rules above.

Resolved 2026-12-07: the Supabase user ID wording in §10.5 is superseded by `analytics_id` (OQ-IMP-06), and analytics consent is strict opt-in (OQ-ARCH-12, closed; D59).

## Alternatives Rejected

### Legitimate interest with opt-out

Considered for app analytics (OQ-ARCH-12) and rejected on 2026-12-07 in favour of strict opt-in (D59).

### Identifying PostHog users by Supabase user ID

Rejected: it links analytics directly to the account (OQ-IMP-06). `analytics_id` is used instead.
