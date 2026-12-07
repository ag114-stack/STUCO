# ADR-012: Use Stripe Subscription Schedules for Founding Partner year 1 → Pro (+ Loyalty)

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Founding Partner year 1 must convert automatically to Pro (+ Loyalty), with reminders and no custom billing engine (§16).

## Decision

We use **Stripe Subscription Schedules** for Founding Partner year 1 → Pro (+ Loyalty) with a forever 30% coupon (§16). On `checkout.session.completed`, `stripe-webhook` activates Founding Partner and creates the schedule, with phase 2 = Pro + Loyalty with the `fp_lifetime_30` coupon (§10.1; see `docs/architecture/integrations.md`).

## Consequences

Schedules are more complex to debug. Test thoroughly in test mode with test clocks (§16). The risk register adds a nightly reconciliation job comparing Stripe with `businesses.plan` (§17.1).

Still to confirm: Subscription Schedules + forever coupon behaviour, how to model the Student Guarantee (extend the period or add a free phase), and Smart Retries settings for about 14 days (§10.1, §17.2; OQ-ARCH-05).

## Alternatives Rejected

Not recorded in the source document.
