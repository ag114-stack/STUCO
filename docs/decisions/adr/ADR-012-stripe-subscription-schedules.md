# ADR-012: Founding Partner Year 1 as a one-off payment, then a Stripe Subscription Schedule to Pro (+ Loyalty)

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table). Amended 2026-12-07 (Stage C) for D28–D31.

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16). Amended 2026-12-07: Year 1 is a one-off payment anchored to the city launch date (D28)

## Date

Not recorded (Technical Architecture Document v1.0). Amended 2026-12-07

## Context

Founding Partner Year 1 must convert automatically to Pro (+ Loyalty), with reminders and no custom billing engine (§16).

Founding Partners pay before their city launches, but Year 1 runs **12 months from the city's published launch date**, not from the payment date, and launch delays shift Year 1 and the Guarantee Date (D28). A subscription that starts billing at checkout cannot express that, so the original "phase 1 = Year 1 inside the schedule" design no longer fits.

## Decision

1. **Year 1 is a one-off Stripe payment.** Founding Partner checkout uses `mode: 'payment'` with `setup_future_usage: 'off_session'`, so the card is saved for renewal. Year 1 is anchored to `cities.launch_at`: the server stores `subscriptions.year1_start_at`, `year1_end_at` and `published_launch_at_purchase` (the launch date published when the business paid). Set-up before launch is free.
2. **A Subscription Schedule starts at `cities.launch_at + 12 months`.** On `checkout.session.completed`, `stripe-webhook` activates Founding Partner and creates a schedule whose first phase is Pro + extra locations + Loyalty (if on), with the forever 30% coupon `fp_lifetime_30` (§10.1; see `docs/architecture/integrations.md`). Prices are the prevailing UK standard list prices (D30).
3. **Launch date moves.** If `cities.launch_at` moves, Year 1 and the Guarantee Date move with it, and the schedule start date is updated to the new `launch_at + 12 months`. If the launch is delayed **more than 60 days** past `published_launch_at_purchase`, the business is entitled to a full refund of the one-off payment: requested in the portal (BP-105), issued by an admin (ADM-75), and the schedule is cancelled.
4. **Student Guarantee.** Because Year 1 is not a Stripe subscription, the 6 extra months free (D29) are given by moving the schedule start date 6 months later for eligible Founding Partners (active, paid-up and in Good Standing on the Guarantee Date). No coupon, trial or cash refund is used.
5. **Mid-term changes (D31).** Adding a location, or switching Loyalty ON on Pro, is invoiced immediately pro rata (`proration_behavior: 'always_invoice'`); an extra location in Year 1 is £49 pro rata, charged as a one-off payment, with the schedule's future phase updated. Removing a location or switching Loyalty OFF uses `proration_behavior: 'none'` and reduces the price at the next renewal; no cash refund.
6. **Discount ends permanently (D30)** on downgrade to Free, account closure, or non-payment after the 14-day retries: the coupon is removed and `subscriptions.discount_pct` is set to 0. It is never restored.

## Consequences

Schedules are more complex to debug. Test thoroughly in test mode with test clocks (§16). The risk register adds a nightly reconciliation job comparing Stripe with `businesses.plan` (§17.1).

Year 1 lives in our database rather than in Stripe, so `year1_start_at` / `year1_end_at` and the schedule start date must be kept in step whenever the launch date moves or the Guarantee is applied (OQ-GAP-16). The `guarantee_6_months` coupon in `docs/architecture/integrations.md` §10.1 is no longer needed.

Still to verify with test clocks: creating a schedule from a `mode: 'payment'` checkout's saved payment method, the forever coupon on the schedule's first phase, moving the schedule start date, and Smart Retries settings for about 14 days (§10.1, §17.2; OQ-ARCH-05, partly resolved).

## Alternatives Rejected

### Year 1 as phase 1 of the schedule, starting at checkout

The original design. Rejected on 2026-12-07 because Year 1 must start at the city's launch date and move with it (D28), and the Guarantee would otherwise need a coupon or trial phase.
