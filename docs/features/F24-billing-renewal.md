# F24: Billing, renewal and conversion

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F24.

**PRQ:** BP-59–68, 70, 100, 101, 106 · ADM-42–44 · INF-27, 40

**At launch:**

* Founding Partners pay for Year 1 through Stripe Checkout as a **one-off payment** (`mode: 'payment'`) that also saves their card for renewal (`setup_future_usage: 'off_session'`).
* Year 1 is anchored to the city's launch date (`cities.launch_at`), not the payment date (D28, F13).
* At the same time, a **Stripe Subscription Schedule** is created to start at **launch date + 12 months**, with Pro, any extra locations and Loyalty, and the **30% forever coupon**. If the launch date moves, the schedule moves with it. If the launch slips more than 60 days and the business takes the refund, the schedule is cancelled (BP-105, ADM-75).
* Invoices include the legal name, VAT number and correct VAT, as a PDF.

**Renewal (P1b, must be ready before the first anniversary):**

* Reminders 30 and 7 days before renewal.
* At renewal, the business moves to **Pro**, or **Pro + Loyalty** if punch cards are on, at 30% off for life (D30).
* They can switch to Free instead at any time.

**Mid-term changes (D31, BP-106):**

| Change | Billing |
| ----- | ----- |
| Add a location (including £49 pro rata in Founding Partner Year 1), or switch Loyalty **on** while on Pro | **Invoiced straight away, pro rata** (`proration_behavior: 'always_invoice'`) |
| Remove a location, or switch Loyalty **off** | **No cash refund** (`proration_behavior: 'none'`). The price drops at the next renewal. A removed location's slot can be reassigned to another location until renewal |

The server works out every amount; the portal only shows it.

**30% off for life ends permanently (D30):** on downgrade to Free, on account closure, or if a payment is still unpaid after the 14-day retries. The server sets the discount to 0 and it can't be restored.

**Loyalty switch:** see D31 and F07. **Failed payments:** see D33.

**Self-service:** the Stripe customer portal (P1b) lets businesses change their card, cancel, and download invoices.

**P2:** free trial, monthly billing, self-service upgrades and downgrades, promo codes, and Boost credit.

**Track:** mid_term_location_changed (added/removed), loyalty_toggled, renewal_choice_made

## Build status (Stage F, 2026-12-08)

Partly built ([ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) decision B).

* **`billing-loyalty-toggle`** works for Founding Partner Year 1 only:
  * switching off freezes cards (Reward-ready cards are honoured for 30 days) and removes the Loyalty item from the renewal schedule;
  * switching on restores them;
  * the Pro path answers `feature_disabled` until P1b.
* **Mid-term extra location in Year 1:** charged pro rata at once by the internal `billing-sync` module when `branch-create` adds a branch. A branch is never charged twice: an unclear Stripe result is left for the admin queue (`billing_pending`).
* **Reconciliation:** the nightly `billing_reconcile` job compares Stripe with each business and reports differences to the admin queue, never auto-fixing them.
* **Not built:**
  * renewal and conversion: `billing_phase_sync`, refused in Bath Lite, and `billing-choose-free` / `billing-resume` (P1b);
  * location removal (`branch-set-status`, Stage G);
  * the Stripe customer portal (P1b).
