# ADR-015: Use PostHog EU for analytics and flags, Sentry for errors, with strict no-PII rules

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Generous free tiers, EU hosting, and feature flags included (§16). Principle P3 (Privacy first) says analytics contain no personal data (§1.2).

## Decision

We use **PostHog EU** for analytics and feature flags and **Sentry** for errors, with strict no-PII rules (§16). PostHog session replay is off for P1; Sentry uses `sendDefaultPii: false` and a `beforeSend` that removes emails, tokens, QR strings and coordinates (§10.5, §10.6; see `docs/architecture/integrations.md` and `docs/architecture/analytics-events.md`).

## Consequences

Two vendors to configure. The event dictionary must be maintained (§16).

Note: §10.5 says PostHog identifies with the Supabase user ID, but the analytics dictionary (decision A1, migration `0018_analytics_ids.sql`) uses a separate random `analytics_id` as the PostHog `distinct_id`. The analytics dictionary is the later decision.

Still open: analytics consent in the apps (legitimate interest with opt-out, or opt-in), to be decided in the DPIA (§10.5, §17.2; OQ-ARCH-12).

## Alternatives Rejected

Not recorded in the source document.
