# F13: Plans: Free and Founding Partner

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F13.

**PRQ:** BP-55–58, 60, 65, 66, 69, 100, 101, 105 · ADM-31, 41, 45, 47, 75

|  | Free | Founding Partner (year 1) | After year 1 |
| ----- | ----- | ----- | ----- |
| Price (UK) | £0 | **£99 + £49 for each extra location** | **Pro £129 a year + £79 per extra location**, plus **Loyalty £70 a year** if punch cards are on. **30% off for life** (D30) |
| Locations | 1 | Unlimited | Unlimited |
| Live offers | 1 | Unlimited | Unlimited |
| Limited-quantity, first-visit and scheduled offers | ✅ (counts as the 1 live offer) | ✅ | ✅ |
| Punch cards | ❌ | ✅ | With Loyalty only |
| Staff devices | 1 | Unlimited | Unlimited |
| Events (P1b) | 1 upcoming | Unlimited | Unlimited |
| Analytics | Basic | Full | Full |

**City launch page** (e.g. stuco.app/bath):

* A countdown to the **published launch date**
* **"Founding Partner places: 32 of 50 left"** (the real number, from the server)
* The Student Guarantee, with the **HESA student population** it is based on and its source. This figure is **locked before Founding Partner sales open** and never changes afterwards (D29)
* A sign-up button

**When Year 1 runs (D28):**

* Year 1 lasts **12 months from the city's published launch date**, not from the day the business pays. Setting up before launch is free.
* If the launch date moves, Year 1 and the Guarantee Date move with it. Every published launch date is kept in the city's history, so the date shown at the time of payment can always be checked.
* **Launch delayed by more than 60 days** past the date published when the business paid → the business can request a **full pre-launch refund** from the portal (BP-105). An admin checks eligibility and refunds through Stripe with the refund tool (ADM-75), which also cancels the scheduled renewal. The server works out eligibility; the business can't choose its own dates.

**"30% off for life" (D30):** 30% off the prevailing UK standard list prices (Pro, extra locations and Loyalty) for as long as the business stays **continuously on a paid plan**, including the 14-day payment retry window. It **ends permanently** if the business downgrades to Free, closes its account, or still hasn't paid after the retries.

**Becoming a Founding Partner:** they choose Founding Partner → **Stripe Checkout** takes a **one-off Year 1 payment** (the card is saved for renewal) → the plan and badge are applied → an invoice is emailed → a renewal is scheduled to start when Year 1 ends (see F24).

**Rules**

* A business with more than one location must choose Founding Partner, unless an admin makes an exception.
* The Student Guarantee (D29) is applied automatically, and only to **active, paid-up Founding Partners in Good Standing on the Guarantee Date**. Its only remedy is the 6 extra free months: **never a cash refund**.
* If a business downgrades, content over its new limit is paused, and the owner chooses which offers stay live.

**Track:** launch_delay_refund_requested, launch_delay_refund_issued

## Build status (Stage F, 2026-12-08)

The Founding Partner backend is built ([ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) decision C); the portal billing screens are not.

* **`stripe-checkout`:** reserves a place under the city lock and opens a Stripe Checkout Session. It is a one-off Year 1 payment with the card saved for the renewal schedule, never a Payment Link.
* **`stripe-webhook`:**
  * verifies the signature and processes each event once;
  * checks the payment, the session and the amount before applying Founding Partner, and refunds a payment that arrives after the places ran out;
  * creates the renewal Subscription Schedule (`launch_at + 12 months`, 30% coupon);
  * handles schedule, invoice, refund, dispute and VAT events.
* **Student Guarantee:** `cron-dispatch` `guarantee_extend` pushes the renewal start back 6 months for eligible Founding Partners after a missed target. The target locks with the HESA population once `student_population_locked_at` is set; the deadline stays editable (decision D).
* **Closing:** `business-close` closes the business with re-authentication and cancels billing with no refund (D30).
* **Not built yet (Stage G):** the delayed-launch refund tool (`admin-refund-delayed-launch`, ADM-75) and its request (BP-105).
