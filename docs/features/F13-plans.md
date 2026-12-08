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
* The Student Guarantee, with the **HESA student population** it is based on. This figure is **locked before Founding Partner sales open** and never changes afterwards (D29). It is the **latest published HESA figure for the University of Bath and Bath Spa University combined, all modes of study**; the page shows the table used, the academic year, a link to the source and the time it was locked
* A sign-up button

**When Year 1 runs (D28):**

* Year 1 lasts **12 months from the city's published launch date**, not from the day the business pays. Setting up before launch is free.
* If the launch date moves, Year 1 and the Guarantee Date move with it. An admin moves it with the RPC `admin_set_city_launch_date` (D28), which updates the city, appends the new date to the city's launch history, shifts every Founding Partner's Year 1 and the Guarantee Date, queues `billing-sync` to move the Stripe renewal schedules, and flags businesses that have become refund-eligible. Every published launch date is kept in the city's history, so the date shown at the time of payment can always be checked.
* **Delayed-launch refund (D28):** a business can get a **full pre-launch refund** of Year 1 when the launch is delayed by more than 60 days past the date published when it paid (`published_launch_at_purchase`). The **refund window opens** at `published_launch_at_purchase` + 60 days and **closes** at the actual launch (`cities.launch_at`) + 14 days. If the city still hasn't launched, the window stays open once it has opened. Outside the window → `refund_window_closed`; a payment that doesn't qualify → `refund_not_eligible`. The server works out eligibility; the business can't choose its own dates.
* **At launch the refund is manual:** the founder refunds from the Stripe dashboard, applying the same window rule, cancels the scheduled renewal and logs it. The portal request (BP-105) and the admin refund tool (ADM-75, `admin-refund-delayed-launch`) are **P1b**.

**"30% off for life" (D30):** 30% off the prevailing UK standard list prices (Pro, extra locations and Loyalty) for as long as the business stays **continuously on a paid plan**, including the 14-day payment retry window. It **ends permanently** if the business downgrades to Free, closes its account, or still hasn't paid after the retries.

**Becoming a Founding Partner:** they choose Founding Partner → the server **reserves a place** (`fp_reservations`, under the city lock) and opens a **Stripe Checkout Session**, which takes a **one-off Year 1 payment** (the card is saved for renewal) → the plan and badge are applied → an invoice is emailed → a renewal is scheduled to start when Year 1 ends (see F24). This is the Stage F build (BP-57) and stays at launch; it is never a static Payment Link.

**Rules**

* A business with more than one location must choose Founding Partner, unless an admin makes an exception.
* The Student Guarantee (D29) applies only to **active, paid-up Founding Partners in Good Standing on the Guarantee Date**. Its only remedy is the 6 extra free months: **never a cash refund**. At launch it is **calculated by hand** at the Guarantee Date; the automation (ADM-47) is **P1b** (whether the already-built job stays scheduled is OQ-SCOPE-23).
* **Adding a location or switching Loyalty on mid-term:** the automated pro-rata billing (BP-106, the billing part of BP-100) is **P1b**. At launch an admin changes the plan by hand (ADM-41) and invoices in Stripe; the Loyalty switch itself still freezes and unfreezes punch cards (D31). Stage F's automatic Year 1 extra-location charge is open (OQ-SCOPE-24).
* **Merging Founding Partner businesses (D67, P1b with ADM-70):** two single-branch businesses where at least one is a Founding Partner → the survivor keeps **one** Founding Partner entitlement and the spare place isn't released. A Founding Partner absorbed into a **non-Founding Partner chain** → the chain's standard pricing; the discount ends at the chain's next renewal and unused Year 1 becomes account credit, not a refund. A chain that is itself a Founding Partner keeps it, and the absorbed branch becomes an extra location (£49 in Year 1, £79 on Pro).
* **Other markets:** CHF and INR prices are deferred to P3 (D73).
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
* **Student Guarantee (ADM-47, P1b):** `cron-dispatch` `guarantee_extend` pushes the renewal start back 6 months for eligible Founding Partners after a missed target. The target locks with the HESA population once `student_population_locked_at` is set; the deadline stays editable (decision D).
* **Closing:** `business-close` closes the business with re-authentication and cancels billing with no refund (D30).
* **Not built yet:** `admin_set_city_launch_date` with the `billing-sync` schedule shift (Stage G, OQ-GAP-16 closed). The delayed-launch refund tool (`admin-refund-delayed-launch`, ADM-75) and its request (BP-105) are **P1b**.
