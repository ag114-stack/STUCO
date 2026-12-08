# API and Edge Functions specification — Part 3 (billing, admin, partner, notifications, Brand API)

> Source: STUCO API & Edge Functions Specification v1.0, Part 3 of 3. Parts 1 and 2 were imported in Stage E as [Part 1](edge-functions-part-1.md) and [Part 2](edge-functions-part-2.md).
> **Stage F amendments (2026-12-08, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):** the billing functions (§10.1, §10.2, §10.4, §10.7), the Guarantee target lock (§10.7, §11.6), the notification type names (§13.3), the build status of every §14 item (`0021_api_support.sql`) and of the §16.1 index. Deviations still open are in [open-questions.md](../decisions/open-questions.md) §6, "Stage F".
> **Founder decisions (2026-12-08, [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)):** §10.1–§10.4 and §10.7–§10.8 (Checkout Session kept; mid-term billing, Guarantee automation and the refund tool are P1b; the D28 refund window), §11.0, §11.2, §11.5, §11.6, §11.10 (appeals procedure, D47), §12.1, §13.5, §14 (migration `0022`) and §16 (Bath Lite tier and Stage G list) are amended. [`docs/decisions/2026-12-08-founder-decisions.md`](../decisions/2026-12-08-founder-decisions.md) wins where they disagree; tiers are in [bath-lite-scope.md](../product/bath-lite-scope.md) v2.

**Sections 10–16: billing and Stripe, admin, partner, notifications core, migration 0017, outbound brand webhooks (P2), OpenAPI 3.1 skeleton, endpoint index and developer checklist.**

---

## Decisions (to confirm)

| # | Decision | Why |
| ----- | ----- | ----- |
| B1 | ~~Switching Loyalty on while on Pro is added at the next renewal~~ **Superseded by D31:** switching Loyalty ON mid-term on Pro activates punch cards straight away **and is billed immediately pro rata** (`proration_behavior: 'always_invoice'`). Switching it OFF gives no refund and reduces billing at the next renewal (`proration_behavior: 'none'`) | D31 (amended in Stage C) |
| B2 | **Decided (D31, BP-106).** **Adding an extra location mid-term** (Founding Partner or Pro) **is charged pro rata straight away**: on Pro via Stripe proration invoiced immediately (`always_invoice`); in FP Year 1 as a one-off £49 pro rata charge. Removing a location gives no refund (`proration_behavior: 'none'`), lowers the price at the next renewal, and the slot can be reassigned until renewal | Otherwise a business could add 10 locations for free until renewal ⚠️ verify Stripe proration settings in test mode |
| B3 | **Student Guarantee** is applied by **pushing the renewal Subscription Schedule's start date back 6 months** (Year 1 is a one-off payment, so there is no phase 1 to extend), not with a coupon | Matches "6 extra months free" exactly and doesn't touch the 30% lifetime coupon ⚠️ test with Stripe test clocks |
| B4 | **P1b with the acting-owner path; superseded for launch by D62:** acting-owner accounts cannot publish, bill or invite (capability checks on `owner_confirmed`, `owner_unconfirmed`). As written: **Acting owners can buy Founding Partner.** The invoice goes to the business, not the person. If ownership changes, the subscription stays with the business | Blocking payment until the real owner turns up would lose early sales |
| B5 | **Partners must sign in** (email code) before applying, so every partner has an auth user | Simpler than creating accounts after approval |
| B6 | **Help articles and legal document versions** get their own tables in migration 0017 | ADM-61 and ADM-62 need them and the DB design doesn't have them yet |

**Status (2026-12-08):** B1–B3 are settled by D31 and ADR-012; B5 and B6 stand as written (OQ-DEC-06 closed). B4 applies only once the acting-owner path is built (P1b, D62).

---

## 10. Billing (F13, F24)

### 10.0 Stripe set-up the code relies on

| Item | lookup_key | Price (UK) |
| ----- | ----- | ----- |
| Founding Partner, first location | `fp_first_location_gbp_year` | £99, one-time price (Year 1) |
| Founding Partner, extra location | `fp_extra_location_gbp_year` | £49, one-time price (Year 1) |
| Pro, first location | `pro_first_location_gbp_year` | £129 / year |
| Pro, extra location | `pro_extra_location_gbp_year` | £79 / year |
| Loyalty add-on | `loyalty_gbp_year` | £70 / year |
| Coupon | `fp_lifetime_30` | 30% off, duration forever |

**Code never hard-codes price IDs.** It looks them up by `lookup_key` (cached 10 min). Every Customer, Subscription, Subscription Schedule and Checkout Session carries metadata: `business_id`, `city_id`, `env`, `stuco_plan`, and `reservation_id` on checkout.

**Billing model (D28, D30, D31):** Founding Partner Year 1 is a **one-off payment** anchored to the city's published launch date (`cities.launch_at` → `launch_at + 12 months`). Renewal is a **Subscription Schedule** created at activation to start at `launch_at + 12 months` (Pro + extra locations + Loyalty, coupon `fp_lifetime_30`), updated if the launch date moves. Full detail in [integrations.md](../architecture/integrations.md) §10.1.

---

### 10.1 `stripe-checkout` (Edge Function)

| Field | Value |
| ----- | ----- |
| **Purpose** | Start Founding Partner checkout with a 30-minute place reservation so two businesses can't buy the last place. A Stripe **Checkout Session**, never a Payment Link (ADR-018 decision C). **IN for launch as built in Stage F** (Checkout Session + `private.fp_reservations`; founder decisions 2026-12-08 §1, Flow 23): do not revert to a static Payment Link |
| **Caller / auth** | Owner (billing is owner only, D63). Acting owner only once the P1b acting-owner path exists (B4, D62) |
| **Environments (D70)** | Live Founding Partner payments run in **production** while Bath is `pre_launch`; beta uses the staging project with Stripe in test mode. Stripe Tax is switched on before live payments; no VAT is shown until STUCO is VAT-registered (OQ-LEG-02) |
| **Links** | F13 · BP-56, 57, 60, 69, 105 · ADM-45, 75 · D28 |

```ts
export const CheckoutReq = z.object({
  business_id: Uuid,
  success_path: z.string().startsWith("/business/").default("/business/billing?fp=success"),
  cancel_path: z.string().startsWith("/business/").default("/business/billing?fp=cancelled"),
});
export const CheckoutRes = z.object({
  checkout_url: z.string().url(),
  reservation_expires_at: z.string().datetime(),
  amount_due: Money,                         // £99 + £49 × extra locations, before VAT (one-off Year 1)
  locations: z.number().int(),
  year1_start_at: z.string().datetime(),     // = cities.launch_at, shown so the owner sees what Year 1 covers
  year1_end_at: z.string().datetime(),       // launch_at + 12 months; renewal schedule starts here
});
```

**Server steps:**

1. Caller is owner or acting owner. Business not deleted (`not_found`) or suspended or rejected (`business_inactive`).
2. Business already Founding Partner → `fp_already`.
3. City `status` must be `pre_launch` or `live`, places must be on sale, the city must have a published `launch_at`, and the HESA student population must be locked (`student_population_locked_at` set, D29) → otherwise `city_not_open`.
4. Lock the city row. `places_left = founding_partner_places − paid FP businesses − unexpired reservations`. Zero → `fp_sold_out`.
5. Insert `private.fp_reservations` (30 min, `locations` = active branch count).
6. Create or reuse the Stripe Customer (`stripe_customer_id`).
7. Create a Checkout Session: **`mode = 'payment'`** (one-off Year 1), `payment_intent_data.setup_future_usage = 'off_session'` (card saved for the renewal schedule), line items FP first ×1 and FP extra × (locations − 1), `automatic_tax`, `tax_id_collection`, invoice creation on (⚠️ verify for payment mode), metadata as above plus `published_launch_at` (the `launch_at` shown at payment), `expires_at` = reservation expiry **plus 31 minutes** (Stripe refuses an expiry under 30 minutes; a session paid after its reservation lapsed is refunded by the webhook when the places have run out; confirmed 2026-12-08, OQ-GAP-75 closed).
8. Save `stripe_session_id` on the reservation.

|  |  |
| ----- | ----- |
| **Errors** | `fp_already`, `fp_sold_out`, `city_not_open`, `city_required` (the business has no home city; `svc_reserve_fp_place`), `business_inactive`, `not_found`, `forbidden`, `conflict` (a reservation that already has a session is asked for with a different success or cancel path: Stripe idempotency clash), `rate_limited` (10 per hour per business), `stripe_error`, `dependency_unavailable` |
| **Side effects** | Reservation row. Nothing changes on the business until the webhook arrives |
| **Idempotency** | Required. A replay within 30 min returns the same `checkout_url`. Stripe calls also use the idempotency key |
| **Rate limit** | 10 per hour per business |

**Public count:** `v_public_cities.founding_places_left` already subtracts active reservations, so the launch page counter stays honest.

---

### 10.2 `stripe-webhook` (Edge Function, inbound)

| Field | Value |
| ----- | ----- |
| **Purpose** | Keep plans, subscriptions, invoices and Loyalty in step with Stripe |
| **Caller / auth** | Stripe only. Checked with the `Stripe-Signature` header against the raw body |
| **Links** | F13, F24 · BP-63–67, 101 · INF-27 |

**Processing rules (every event):**

1. Verify the signature on the **raw body** → `webhook_signature_invalid` (400).
2. `insert into private.stripe_events (id, type) on conflict do nothing`. Already processed → return 200 straight away.
3. **Re-fetch the object from Stripe** (subscription, invoice) rather than trusting the event body, so events arriving out of order don't matter.
4. Apply changes in **one database transaction**, with `stuco.actor_type = 'system'` set for the audit log.
5. Success → set `processed_at`, return 200. Failure → store `error`, return 500 so Stripe retries.
6. Every handler can run twice safely.

| Event | Action |
| ----- | ----- |
| `checkout.session.completed` | (`mode = 'payment'`.) Find the reservation by `metadata.reservation_id`. Set `consumed_at`. Business: `plan = founding_partner`, `founding_partner = true`, `founding_partner_discount_pct = 30`, `loyalty_enabled = true`. Insert `subscriptions` with `year1_start_at = cities.launch_at`, `year1_end_at = launch_at + 12 months`, `published_launch_at_purchase = launch_at`, `discount_pct = 30`. Set the saved payment method as the Customer's default. **Create a Subscription Schedule** with `start_date = year1_end_at`: Pro first + Pro extra × (locations − 1) + Loyalty, with coupon `fp_lifetime_30`. Record the Year 1 invoice. Inbox + email "Welcome, Founding Partner". Audit `billing.fp_activated`. When `svc_apply_founding_partner` returns `refund_required` (reason `already_founding_partner`, `fp_sold_out`, `business_inactive` or `city_not_open`), refund the payment (Stripe idempotency key on the reservation), create no schedule and answer 200. The refund decision is stored on the reservation (`refunded_at`, `refund_reason`) in the same transaction, so a redelivered event gets the same answer and is never applied after its payment was refunded. The First-N re-check for an expired reservation ignores the same business's other reservations, and applying ends them (Stage F review money-04, money-05) |
| `invoice.paid` | Upsert `invoices` (Stripe refs, amounts, VAT, PDF URL, `city_id` from metadata, needed for the partner budget). Clear `past_due`. If this invoice starts a new period: set `plan` from line items (Pro if Pro prices present), `loyalty_enabled` from the Loyalty item, reset `renewal_reminded_30d_at` / `7d_at`. Queue `billing.receipt`. Then re-read the invoice's payments and their charges from Stripe and, when anything was refunded, call `svc_record_refund` (Stage F review money-03: a `refund_required` Checkout has an invoice too, and its `charge.refunded` can arrive before the invoice is stored) |
| `invoice.payment_failed` | Subscription `past_due`. Queue `billing.payment_failed` (dunning emails days 0, 3, 7, 14 come from the cron, D33) |
| `customer.subscription.updated` | Sync `status`, `current_period_*`, `cancel_at_period_end`, item quantities (extra locations), Loyalty item presence |
| `customer.subscription.deleted` | `subscriptions.status = cancelled`, **`discount_pct = 0` permanently** (D30: downgrade, closure or non-payment ends 30% for life). Business `plan = free`, `loyalty_enabled = false`, `founding_partner_discount_pct = 0`. Cards are frozen inside `svc_sync_subscription` by `private.downgrade_to_free` (`private.freeze_cards`; audit `billing.downgrade_to_free`; restorable for 12 months), not through the `svc_set_loyalty_state` wrapper. **Pause content over the Free limit**, keeping the most recently redeemed offer live unless the owner had chosen another. Inbox + email explaining what happened |
| `subscription_schedule.updated` / `.released` / `.completed` / `.canceled` | Keep `subscriptions.stripe_schedule_id` in sync (Stage F decision C adds `.canceled`). Re-fetch the schedule and call `svc_sync_fp_schedule(business, schedule_id, schedule.status)`: `not_started` / `active` record the id on the live Founding Partner row when none is recorded; `released`, `completed` and `canceled` clear it, so the Guarantee, `business-close` and `billing_phase_sync` never act on a dead schedule. A schedule matching no row is a no-op (200), never an error |
| `charge.refunded` | Record the refund against the invoice (`svc_record_refund`). At launch a delayed-launch refund is made by the founder from the Stripe dashboard under the D28 window (§10.8) and arrives here like any other refund. A charge whose invoice is not recorded yet returns `{recorded: false, reason: "no_invoice"}` and is answered 200, never retried; `invoice.paid` records the refund when it stores the invoice. A charge with no Stripe invoice at all records nothing. For a delayed-launch refund (ADM-75) confirm the schedule is cancelled and the business is on Free. Audit `billing.refunded` |
| `charge.dispute.created` | Flag for finance (`svc_flag_dispute`), audit log, admin queue broadcast |
| `customer.tax_id.created` / `.updated` | Store the VAT number on the business. Only `gb_vat` and `eu_vat` tax ids are stored (`svc_set_business_vat`). A VAT number SQL rejects is recorded on the event row as `finance_vat_number_invalid` and answered 200, so Stripe does not retry (OQ-GAP-78, closed 2026-12-08) |

**Response:** always `{ "received": true }` with 200 when processed or already processed.

---

### 10.3 Renewal and conversion to Pro / Loyalty

| Step | Who | Mechanism |
| ----- | ----- | ----- |
| Reminders 30 and 7 days before | cron `renewal_reminders` | Inbox + email showing the new price (e.g. "From 20 Sep 2028: Pro with Loyalty £139.30/yr after your 30% discount") |
| Safety net 8 days before | cron `billing_phase_sync` → `cron-dispatch` job `billing_phase_sync` | For each renewing subscription or schedule, rebuild the renewal items from the current state: Pro first + Pro extra × (locations − 1) + Loyalty if `loyalty_enabled`, coupon only if Founding Partner **and** `discount_pct = 30`. Check the start date is `cities.launch_at + 12 months` (plus any Guarantee extension). Update the schedule only if it differs |
| Launch date moves | Admin RPC **`admin_set_city_launch_date`** (`0022`, Stage G; OQ-GAP-16 closed) → queues `billing-sync` | Updates `cities.launch_at`, appends to `cities.published_launch_history`, shifts Year 1 (`subscriptions.year1_*`) and the Guarantee Date, queues `billing-sync` to move every FP schedule's start to the new `launch_at + 12 months`, and flags businesses that become refund-eligible under the D28 window (§10.8). Audited. A direct `PATCH cities.launch_at` is not the path |
| Renewal | Stripe | The schedule starts (FP) or the Pro period renews, invoice is created and paid → `invoice.paid` sets `plan = pro` |
| Payment fails | Stripe Smart Retries (~14 days) | `invoice.payment_failed` → dunning. After retries, `customer.subscription.deleted` → Free |

#### `billing-choose-free` (Edge Function, **P1b**)

Renewal and conversion automation (Flow 24, BP-101) is P1b and must be live before the first renewals in September 2028. `billing-choose-free` and `billing-resume` are P1b with it.

`{ business_id }` → `{ ends_at }`. Owner only. In FP Year 1 it cancels the not-yet-started renewal schedule; on Pro it sets `cancel_at_period_end = true`. The business keeps everything until the paid period ends and then moves to Free, and the 30% discount ends permanently at that point (D30). Can be undone before the period ends with `billing-resume` `{ business_id }` (recreates the renewal schedule with the discount, because the business never left a paid plan). Idempotent. Links: BP-64, 101.

#### Monthly reconciliation (cron-dispatch job `billing_reconcile`, nightly)

Compares every active Stripe subscription with `businesses.plan`, `loyalty_enabled` and location count. Differences are written to the admin queue, not fixed automatically. This is the mitigation for "Stripe schedule complexity" in the risk list.

---

### 10.4 Loyalty switch and location changes

#### `billing-loyalty-toggle` (Edge Function)

```ts
export const LoyaltyToggleReq = z.object({ business_id: Uuid, enabled: z.boolean() });
export const LoyaltyToggleRes = z.object({
  loyalty_enabled: z.boolean(),
  cards_affected: z.number().int(),                 // frozen or restored
  price_change: z.object({ from: Money, to: Money, effective_from: z.string().datetime() }).nullable(),
});
```

| Plan | Switch on | Switch off |
| ----- | ----- | ----- |
| **Free** | `plan_limit` ("Punch cards come with Founding Partner or Loyalty") | — |
| **Founding Partner (year 1)** | Included. Cards restored at once. The renewal schedule gets the Loyalty item | Cards frozen at once (12 months); Reward ready cards honoured for 30 days (`reward_grace_until`). The renewal schedule loses the Loyalty item (renewal price drops) |
| **Pro** | Cards active at once. Loyalty item added **and billed immediately pro rata** (`proration_behavior: 'always_invoice'`, D31) | Cards frozen at once (12 months); Reward ready cards honoured for 30 days. Item removed at renewal (`proration_behavior: 'none'`). No refund |

**Bath Lite (ADR-018 decision B; scope v2):** only the Founding Partner Year 1 row is built. The Pro path answers 403 `feature_disabled`; no Pro subscription can exist before Year 1 ends in September 2028. The Loyalty switch itself is **IN**: it still freezes and unfreezes cards at launch. Its Pro billing part is P1b. **Owner only** (D63). On Free, SQL raises `plan_required` (the SQL code, D74; copy in Part 1 §2.10).

Calls `public.svc_set_loyalty_state` (the service wrapper of `private.set_loyalty_state`, Part 2 §8.4; freezing sets `reward_grace_until` on Reward ready cards) and then updates Stripe. Owner only. Idempotent: a retry with the same Idempotency-Key after a Stripe failure returns the original `cards_affected`; a new request for the state Loyalty is already in returns `cards_affected: 0`. Audit `billing.loyalty_toggled` (carries a hash of the Idempotency-Key, never the key). Links: BP-100, BA-13 · D31.

#### `billing-sync` (internal, called by `branch-create` and `branch-set-status`)

**Scope v2 (2026-12-08):** mid-term billing for added or removed locations (BP-106) is **P1b**; the launch workaround is that an admin changes the plan (`admin-set-plan`, ADM-41) and invoices by hand in Stripe. Stage F already built the Year 1 extra-location charge below and `branch-create` calls it; it is **not reverted**. Whether that automatic charge stays live at launch or is gated so the branch goes to the admin queue (`billing_pending`) is **OQ-SCOPE-24**. Launch-date moves come through `admin_set_city_launch_date` (§10.3).

| Change | Stripe |
| ----- | ----- |
| Location **added** on Pro | Extra-location quantity raised with `proration_behavior: 'always_invoice'` (pro-rata invoice now) and on the renewal items |
| Location **added** in FP Year 1 | One-off £49 pro rata charge on the saved card (no subscription exists yet), and the renewal schedule's extra-location quantity is raised |
| Location **removed** | `proration_behavior: 'none'`. No refund. Renewal quantity reduced; the slot can be reassigned to a new branch until renewal at no charge |
| Launch date moved | Schedule start moved to the new `launch_at + 12 months` |

The server computes every amount; the client only shows the preview. If Stripe fails, the branch is still created but flagged `billing_pending` in the admin queue, so a Stripe outage never blocks a business. A branch is charged for itself at most once: the result is recorded as `paid` whenever Stripe took the money (even if the renewal edit or the first record failed), `failed` only when Stripe definitely took nothing (no Stripe call, a failure before payment, a declined card), and `unknown` when payment was attempted with an unclear result (timeout, 5xx, invoice left unpaid). Only `failed` lets the branch be charged again; `unknown` leaves the charge open for an admin to settle after checking Stripe (`svc_set_branch_billing`, 0021). Links: BP-106 · D31.

---

### 10.5 `stripe-portal` (Edge Function, P1b; flag off at launch)

`{ business_id, return_path }` → `{ url }`. Owner only. Opens the Stripe customer portal for card changes and invoice downloads. **Plan switching is turned off in the portal**, because STUCO controls plans. Links: BP-64.

### 10.6 Billing reads

| Call | Returns | Who |
| ----- | ----- | ----- |
| `GET /rest/v1/subscriptions?business_id=eq.X` | Plan, status, period dates, discount, `cancel_at_period_end` | Owner |
| `GET /rest/v1/invoices?business_id=eq.X&order=issued_at.desc` | Invoices with hosted URL and PDF | Owner |
| RPC `get_billing_summary(p_business)` (new, §14) | Current plan, renewal date, **next renewal price broken down** (Pro, extra locations, Loyalty, discount), Guarantee status for the city | Owner |

### 10.7 Student Guarantee (cron)

`guarantee_check` (daily) finds cities past their Guarantee Date that missed the target and calls `cron-dispatch` job `guarantee_extend { city_id }`.

**Scope v2 (2026-12-08):** the automation (ADM-47) is **P1b**; at launch the founder calculates the Guarantee by hand at the Guarantee Date. Stage F already built `guarantee_extend` and `0015` schedules `guarantee_check` (03:10 UTC); neither is reverted. Whether they stay scheduled (they cannot act before the Guarantee Date) or are gated behind a flag in `0022` is **OQ-SCOPE-23**. **HESA figure (D29):** the latest published figure for the University of Bath and Bath Spa University combined, all modes of study; the city launch page shows the table, the academic year, a source link and the lock time.

| Rule | Detail |
| ----- | ----- |
| **Target** | Based on the latest published HESA student population (`cities.student_population`, source in `student_population_source`), fixed and locked (`student_population_locked_at`) on the city launch page **before** Founding Partner sales open. It is never edited afterwards: `cities.guarantee_target` can be edited until `student_population_locked_at` is set, then it is locked with the population, including a change from null to a value (trigger `private.tg_lock_student_population`, `0021`; ADR-018 decision D) |
| **Guarantee Date** | Derived from `cities.launch_at`, so it shifts when the launch date moves (D28) |
| **Eligibility** | Applies automatically only to Founding Partners that are **active, paid-up and in Good Standing on the Guarantee Date** (not `past_due`, not suspended, not closed, not on Free). Checked on the server per subscription |
| **Remedy** | Push the renewal schedule's start date back 6 months (B3), set `subscriptions.guarantee_extended_at`, queue `billing.guarantee_extended`. This is the **sole remedy; never a cash refund** |

Idempotent per subscription. Links: ADM-47 · D29.

### 10.8 Delayed-launch refund (D28)

| Field | Value |
| ----- | ----- |
| **Purpose** | Full refund of the Year 1 payment when the city's launch slips more than 60 days past the date published at payment |
| **Scope v2** | The request (BP-105) and the admin tool (ADM-75) are **P1b**, flag off. **At launch the founder refunds from the Stripe dashboard** and logs it, applying the same window rule; `stripe-webhook` records the refund (§10.2) |
| **Business side** | BP-105 (P1b): the billing page shows the request button only when `get_billing_summary` reports eligibility. Until then requests reach the founder through support |
| **Admin side** | `admin-refund-delayed-launch` (Edge Function, **P1b**, ADM-75), see [Appendix A](appendix-a.md) A5 |
| **Window (D28, decided 2026-12-08)** | Opens at **`subscriptions.published_launch_at_purchase` + 60 days** (`fp.launch_delay_refund_days`) and closes at **`cities.launch_at` + 14 days**. While the city has not launched yet, the window stays open once it has opened. Outside it: **`refund_window_closed`**; a payment that is not a Founding Partner Year 1 payment, is already refunded or belongs to a business whose launch was not delayed: **`refund_not_eligible`** (Part 1 §2.10). A request is still accepted after the delayed launch, until launch + 14 days |
| **Effect** | Refunds the Year 1 payment in full through Stripe, **cancels the renewal schedule**, sets `discount_pct = 0`, moves the business to Free (content over the limit paused, never deleted), audit `billing.delayed_launch_refund` |
| **Links** | F13 · BP-105 · ADM-75 · D28 |

---

## 11. Admin (F12, F17, F34)

### 11.0 Rules for every admin endpoint

| Rule | Detail |
| ----- | ----- |
| Host | Admin UI on `admin.stuco.app`. Same Supabase API |
| MFA | **Every** admin call requires `aal2`. Otherwise `mfa_required`. TOTP MFA is **required for admins** (D72) |
| Session | Admin sessions last at most **12 h**, enforced in the web middleware from the token's `iat` (D75); `@supabase/ssr` cookies (non-httpOnly by necessity), strict CSP, admin on its own host |
| Second reviewer | Permanent bans and partner earning rejections over £20 need a second reviewer (the deputy) before they take effect (D47, D38) |
| Roles | Checked with `private.is_admin(roles)` against `admin_users` |
| Audit | Every write records actor, action, entity, changed fields, `reason`, `request_id` |
| Revalidation | Anything that changes public pages calls `revalidate-web` with the affected tags (`offer:{id}`, `branch:{id}`, `city:{slug}`) |
| Rate limit | 120 per minute per admin |

**Role matrix (short form, full table in architecture §6.3.2):**

| Area | super_admin | moderator | support | sales | finance |
| ----- | ----- | ----- | ----- | ----- | ----- |
| Moderation, content edits | ✅ | ✅ | read | business/branch only | — |
| Cases | ✅ | ✅ | ✅ | read | — |
| Students | ✅ | read | ✅ | — | — |
| Businesses, move/merge | ✅ | edit content | read | ✅ | read |
| Plans, invoices, payouts | ✅ | — | read | read | ✅ |
| Cities, universities, launch schedule | ✅ | — | — | ✅ | — |
| Settings, flags, admin users, legal | ✅ | — | — | — | — |

---

### 11.1 Moderation queue and the six actions

#### RPC `admin_get_queue(p_type?, p_city?, p_cursor?)` (new)

Returns waiting items oldest first: new and resubmitted offers, punch card templates, events, businesses, branches (including addresses entered by hand), **live edits waiting** (`pending_changes`), automatic-check flags (P1b). Each item has `entity, id, business_name, submitted_at, waiting_hours, flags[], version`.

#### `admin-moderate` (Edge Function → `admin_moderate`)

```ts
export const ModerateReq = z.object({
  entity: z.enum(["offer", "punch_card_template", "event", "business", "branch"]),
  id: Uuid,
  action: z.enum(["approve", "approve_with_edits", "request_changes", "reject", "pause", "archive"]),
  reason: z.string().max(500).optional(),            // required for reject (policy reason)
  note: z.string().max(1000).optional(),             // required for request_changes
  changes: z.record(z.any()).optional(),             // approve_with_edits
  change_size: z.enum(["minor", "major"]).default("minor"),
  expected_version: z.number().int().optional(),
});
export const ModerateRes = z.object({ status: z.string(), live_edit: z.boolean(), version: z.number().int().optional() });
```

| Action | Effect |
| ----- | ----- |
| Approve | `scheduled` if the start is in the future, otherwise `live`. A waiting live edit is applied |
| Approve with edits | Admin's changes applied and versioned, then approved. Business told what changed |
| Request changes | Back to the business with the note. **On live content only the pending edit is declined; the live version keeps running** |
| Reject | Policy breaches only. Reason required |
| Pause | Hidden at once, `paused_by = 'stuco'` (business can't resume) |
| Archive | Removed from view for good |

Errors: `invalid_action`, `reason_required`, `note_required`, `nothing_to_approve`, `version_conflict`, `forbidden`. Idempotent. Links: ADM-01–04, 09 · F12.

### 11.2 Edit any field and restore versions

| Function | Request | Notes |
| ----- | ----- | ----- |
| `admin-edit` → `admin_edit_content` | `{ entity, id, expected_version, changes, reason, change_size }` | Whitelisted fields per entity. Geography values as `'SRID=4326;POINT(lng lat)'`. Major edits notify the business at once; minor ones go into the daily digest |
| `admin-restore` → `admin_restore_version` | `{ entity, id, version, reason }` | Creates a **new** version with the old content. History is never rewritten. **IN at launch** (ADM-07, scope v2; built in Stage G) |
| Image re-crop | Admin UI uses `media-sign` with admin rights, then `admin-edit` with the new URL | ADM-05 |
| Versions list | `GET /rest/v1/content_versions?entity=eq.offer&entity_id=eq.X&order=version.desc` | Before/after and changed fields |

Links: ADM-04, 05, 07, 08.

### 11.3 Cases and strikes

| Call | Purpose |
| ----- | ----- |
| RPC `admin_get_cases(p_status?, p_priority?, p_city?, p_assigned?, p_cursor?)` (new) | Queue with timers (high priority: time since creation; others: business deadline) |
| `GET /rest/v1/reports?case_id=eq.X` + `case_messages` | Full detail including photos (signed 5-min URLs from `case-attachments`) |
| RPC `admin_case_message(p_case, p_body, p_visible_to, p_set_status?)` | Message student, business, both, or internal note |
| RPC `admin_resolve_case(p_case, p_outcome, p_upheld, p_actions, p_student_message?, p_business_message?)` | Actions: `strike`, `pause_offer`, `suspend_business`, `give_back[]` (redemptions reversed so the student can redeem again) |
| RPC `admin_revoke_strike(p_strike_id, p_reason)` (new) | Removes a strike given in error. Recomputes standing |
| `GET /rest/v1/strikes?business_id=eq.X` | Strike history |

Links: ADM-18–23 · D47, D48.

### 11.4 Students

| Call | Purpose | Roles |
| ----- | ----- | ----- |
| RPC `admin_search_students(p_q, p_cursor)` (new) | Search by email, member code or name. Returns minimal fields | super_admin, support |
| `GET` profile, verifications, devices, redemptions, cases (RLS for admins) | Student detail | super_admin, support (moderator read) |
| RPC `admin_set_user_status(p_user, p_status, p_reason)` (new) | Suspend, ban, reactivate | super_admin, support |
| RPC `admin_set_verification(p_user, p_action, p_expires_at?, p_reason)` (new) | Extend expiry, expire now, mark alumni | super_admin, support |
| `admin-user-signout` (Edge Function, new) `{ user_id }` | Revoke all devices and sessions | super_admin, support |
| `data-export` / `account-delete` with `{ user_id }` (admin variants) | Data requests received by email. Admin mode is the launch path (Stage G); self-service export is P1b | super_admin, support |
| `admin-view-as` (P1b) | Read-only session as the user, red banner, fully logged | super_admin, support |

Links: ADM-24, 28.

### 11.5 Businesses, plans and branches

| Function | Request | Purpose |
| ----- | ----- | ----- |
| `admin-business-create` (Edge Function, new) | business + branches + optional offers, `{ send_claim: boolean, email? }` | Profile set up for a business to claim (ADM-26). Status can be pre-approved |
| `admin-business-import` (Edge Function, new) | CSV upload (name, address, Google place ID, category, contact) | Bulk create for Bath. Returns a row-by-row report. Duplicates skipped |
| RPC `admin_mark_owner_verified(p_business, p_method, p_note)` (new) | method: `phone`, `email_domain`, `google_listing` | Ownership check (ADM-27). Sets `owner_confirmed = true` if it was an acting-owner account |
| `admin-set-plan` (Edge Function, new) | `{ business_id, plan, loyalty, plan_exception?, reason }` | Manual plan changes and exceptions. Updates Stripe where a subscription exists (ADM-41) |
| `admin-fp-settings` → table `cities` + business fields | places per city, discount, duration | ADM-45 |
| `branch-create` with admin rights | `{ business_id, branch }` | Add a branch to an owner's account (ADM-69). Owner notified. **Decided (D65):** admins (`super_admin`, `sales`, aal2) may call `branch-create`; `0022` lets `svc_add_branch` accept admin callers (OQ-GAP-60 closed) |
| Owner recovery (ADM-76, IN; Stage G admin action) | Schema written in Stage G | Locked-out owner recovery (D66): the admin verifies **any two** of photo ID, a callback to the phone on the Google listing or the STUCO profile, and a Companies House record or proof of trading (bank statement or utility bill); then resets the owner's login methods and revokes their sessions. Logged in `audit_log` (check types only, no document contents). Runbook: [incident-response-and-fraud.md §9.8](../runbooks/incident-response-and-fraud.md) |
| Fraud flags (read only) | `GET` the admin fraud-flags view over `audit_log` (`0022`) | Review only in P1 (S3, D72; OQ-GAP-09 closed) |
| `admin-branch-move` (Edge Function, **P1b**, ADM-70) | `{ branch_id, target_business_id, mode: "move" \| "merge_into", target_branch_id? , reason }` | Moves branch with offers (where only valid there), punch cards (stamps kept), history, devices, managers. Billing credit via `billing-sync`. **Reversible for 30 days** with `{ undo_move_id }`. Errors: `move_conflict` (slug clash), `forbidden` |
| `GET` accounts with `owner_confirmed = false` | List with days since sign-up | ADM-72 (**P1b** with the acting-owner path) |

**Move or merge at launch (Flow 22):** `admin-branch-move` is P1b. An admin deactivates the duplicate branch (`branch-set-status`) and recreates it under the right business; history loss is accepted and there are **no manual SQL merges in production**. The Founding Partner rule for merges (D67) is designed with ADM-70.

Links: ADM-25–27, 41, 45, 69, 70, 72 · F37.

### 11.6 Cities, launch schedule, universities

| Call | Purpose |
| ----- | ----- |
| `POST/PATCH /rest/v1/cities` | Status, launch date, places, Guarantee target (only until `student_population_locked_at` is set; locked with the population afterwards, ADR-018 decision D) and deadline (stays editable, D28), centre (super_admin, sales). Moving `launch_at` goes through the admin RPC **`admin_set_city_launch_date`** (`0022`, D28): it appends to `published_launch_history`, shifts Year 1 and the Guarantee Date, queues `billing-sync` for every FP schedule in the city and flags refund-eligible businesses (§10.3, §10.8). City status stays a direct table edit through RLS (OQ-GAP-06). `student_population` cannot change once `student_population_locked_at` is set (D29) |
| `POST/PATCH/DELETE /rest/v1/launch_schedule` | Plan offer release times per city |
| RPC `admin_apply_launch_schedule(p_city)` | Copies planned release times into `offers.starts_at` for offers not yet live |
| `POST/PATCH /rest/v1/universities`, `university_domains`, `campuses` | Reference data |
| RPC `admin_resolve_domain_request(p_request, p_approve, p_university_id?, p_domain?)` (new) | Approve adds the domain and sends an inbox message to everyone who requested it: "You can verify now". They still confirm by code (no auto-verify without proof) |

Links: ADM-30–39, 65.

### 11.7 Settings, flags, legal, help

| Call | Who | Notes |
| ----- | ----- | ----- |
| `GET/PATCH /rest/v1/settings` | super_admin (all read) | Audited. `client_visible` decides what apps receive via `get_client_settings()` |
| `GET/PATCH /rest/v1/feature_flags` | super_admin | Server-side mirror of security-relevant PostHog flags |
| `GET/PATCH /rest/v1/app_config` | super_admin | Min/recommended versions, maintenance mode |
| `legal_documents` table (new, B6) | super_admin | Publishing a **major** version sets `requires_reacceptance`; apps then show the accept screen and write `consent_records` |
| `help_articles` table (new, B6) | super_admin, support | Public read of published articles |
| `GET /rest/v1/audit_log` | super_admin, finance (all), others (own actions) | Filter by entity and actor |

Links: ADM-61, 62, 63, 67.

### 11.8 Partners, payouts, affiliate

| Function | Purpose |
| ----- | ----- |
| `admin-partner-decide` (Edge Function, new) `{ partner_id, decision: approve \| reject \| suspend \| reactivate, code?, rate_override_minor?, note? }` | Approve sets `status = active`, confirms the code (`partner_code_taken` if used), emails the partner |
| `PATCH /rest/v1/partners`, `partner_campaigns` | Rates and time-boxed campaigns |
| `partner-payout-export` (Edge Function) `{ period: "YYYY-MM" }` | CSV of due payouts (partner, amount, decrypted bank or PayPal details, reference) to Storage `exports/payouts/`, 24 h signed URL. **finance or super_admin only.** Download is audited |
| RPC `admin_mark_payout_paid(p_payout, p_reference)` (new) | Payout → `paid`, its earnings → `paid`. Queues `partner.statement` |
| `POST/PATCH /rest/v1/affiliate_offers` | Online offer manager (ADM-66) |
| `affiliate-import` (Edge Function) `{ network, csv }` | Matches commission rows to `click_id`, sets `commission_status` and amount. Returns matched, unmatched and duplicate counts |

### 11.9 Statistics

| RPC (new) | Returns | Roles |
| ----- | ----- | ----- |
| `admin_platform_stats(p_from, p_to, p_city?, p_university?, p_partner?)` | Verified students, members, businesses live, redemptions, weekly redeeming students (North Star), DAU/MAU, unconfirmed-location rate | All admins |
| `admin_city_progress(p_city)` | Guarantee progress, launch target (D25) status, places sold | All admins |
| `admin_finance_stats(p_from, p_to, p_city?)` | Revenue by type and city, FP sales, upcoming renewals (next 90 days) with expected value, affiliate commission (pending/approved), partner spend vs budget | super_admin, finance (sales read) |

Links: ADM-32, 57–60 · F34.

### 11.10 Appeals review (ADM-74, Should)

**Scope v2 (D47, D38; decided 2026-12-08):** with a single admin at launch, appeals run as an **email workflow** (P1); the ADM-74 admin **screen is P1b**. A new appeal (`appeal-submit`, or the pre-filled support form with category Appeal) emails the founder. Every appeal is **reviewed fresh against a written checklist**: the original evidence, any new evidence, the rule applied, and whether the outcome would be the same without the original decision. The review is recorded in `audit_log` and a **written reply goes out within 10 working days**. **Permanent bans and partner earning rejections over £20 need a second reviewer** (the deputy).

| Call | Purpose | Roles |
| ----- | ----- | ----- |
| `GET /rest/v1/appeals?status=in.(submitted,in_review)&order=reply_due_at` | Queue ordered by reply deadline (the P1b screen; at launch the founder works from the email and this read) | super_admin, moderator, support, sales |
| `appeal-decide` (Edge Function, built in Stage F) | Outcome `upheld` / `overturned` with a reasoned `written_reply`; overturning reverses the strike, auto-pause, hold or suspension | Same roles; the checklist above replaces "a different admin where possible" while there is one admin |

Rules: written reply within 10 working days (`appeals.reply_working_days`), sent through `notify` (`appeal.decided`). `appeal-submit` is limited to **3 per day per user** (D76). Schemas in [Appendix A](appendix-a.md) A9. Links: BP-104, PTR-15, ADM-74 · D38, D47.

### 11.11 Privacy complaints register (ADM-73)

| Call | Purpose | Roles |
| ----- | ----- | ----- |
| `GET /rest/v1/privacy_complaints?order=ack_due_at` | Register with acknowledgement deadlines; day-21 alerts come from `privacy_complaint_alerts` | super_admin, support |
| `PATCH /rest/v1/privacy_complaints?id=eq.X` | Acknowledge (`acknowledged_at`, `privacy_complaint.acknowledged`), move to `investigating`, record the written `outcome` (`privacy_complaint.outcome`), close | super_admin, support |

Complaints are submitted only through `privacy-complaint-submit` (built in Stage F, Appendix A A10), which is never silently blocked: over its limit the form shows "Email privacy@stuco.app instead" (D76). Closed complaints are deleted 24 months after closure (D50). Links: ADM-73, INF-46 · D58.

---

## 12. Partner (F14)

### 12.1 `partner-apply` (Edge Function)

```ts
export const PartnerApplyReq = z.object({
  name: z.string().trim().min(2).max(80),                   // society or person
  type: z.enum(["society", "ambassador", "individual"]),
  university_id: Uuid.optional(), city_id: Uuid,
  requested_code: z.string().regex(/^[A-Za-z0-9]{4,12}$/).optional(),
  contact_email: z.string().email(),
  social_links: z.record(z.string().url()).default({}),
  expected_reach: z.string().max(200),
  terms_version: z.string(),
  age_18_confirmed: z.boolean(),                            // D36: all partner accounts are 18+
  captcha_token: z.string(),
});
export const PartnerApplyRes = z.object({ partner_id: Uuid, status: z.literal("applied") });
```

Caller: signed in (B5). **18+ gate (D36, PTR-14):** the applicant must confirm they are 18 or over; anything other than `age_18_confirmed: true` is refused with `age_confirmation_required` by the server (copy with a `{min_age}` placeholder from `partner.min_age`, Part 1 §2.10; PTR-01) (`svc_partner_apply(..., p_age_18_confirmed)`), and `partners.age_18_confirmed` has a CHECK that it is true. The form never pre-ticks the box. Creates `partners (status applied)` and `partner_users (lead)`. Stores consent for partner terms (which require a prominent `Ad` / `#ad` label upfront). Errors: `partner_code_taken`, `age_confirmation_required`, `validation_failed`, `rate_limited`. Rate limit 3 per day per IP + CAPTCHA. Links: PTR-01, 02, 14.

### 12.2 Partner reads

| Call | Returns | Notes |
| ----- | ----- | ----- |
| RPC `get_partner_summary(p_partner)` (new) | Code, link (`stuco.app/r/{code}`), current rate and campaign, sign-ups, verified, first redemptions, earnings by status (pending, held, available, paid, `expired_converted`), next milestone, whether the city budget is funded (D39), priority non-cash reward flag | RLS: partner members only |
| `GET /rest/v1/referrals?partner_id=eq.X` | Dates and statuses only. **No names or emails.** Decoupled referrals (`decoupled_at` set, D38a) keep their counts but have no student link |  |
| `GET /rest/v1/partner_earnings`, `partner_payouts` | Ledger and payouts |  |
| QR code | Generated in the browser from the link | No endpoint needed |

### 12.3 `partner-payout-details` (Edge Function)

`{ partner_id, method: "bank" | "paypal" | "students_union", details: {...} }`. Lead only. Encrypted with the Vault key into `private.partner_payout_details`. **Never returned in full**: reads show the last 4 characters only. Audited. Links: PTR-02.

### 12.3a Partner appeals (PTR-15)

Partners can appeal a held or rejected earning, or a suspension, within 14 days through `appeal-submit` (built in Stage F, Appendix A A9) with `appellant_type = 'partner'`. Human review and a reasoned written reply within 10 working days (§11.10). Partners read their own appeals through RLS (`GET /rest/v1/appeals`). Links: PTR-15 · D38.

### 12.4 Statements

| Mechanism | Detail |
| ----- | ----- |
| Monthly (P1) | `cron-dispatch` job `partner_statements` on the 2nd of the month emails each active partner a summary and CSV (PTR-13) |
| On demand (P1b) | `partner-statement` `{ partner_id, period }` → 24 h signed URL to a CSV. The partner dashboard is P1b; at launch partners get the monthly CSV statement (Flow 25) |

Links: PTR-05–07, 09, 13 · D36–D39.

---

## 13. Notifications core (F15; built, switched off for marketing)

### 13.1 Enqueue (SQL, internal)

Callers never send email or push directly. They call **`private.enqueue(type, recipient, business_id, payload, dedupe_key)`** inside their own transaction. A rolled-back transaction sends nothing.

### 13.2 `notify` (Edge Function, internal only)

| Field | Value |
| ----- | ----- |
| **Caller** | `notify_kick` cron (every minute, only when the queue has work) or `pg_net` straight after commit. Requires `x-cron-secret` |
| **Batch** | Up to 200 queued rows, `FOR UPDATE SKIP LOCKED` |
| **Links** | NTF-01–04, 06, 07, 11, 12, 19, 27, 39–41 |

**Pipeline per message:**

| Step | Check | Held-back reason logged |
| ----- | ----- | ----- |
| 1 | Kill switch (`notifications.kill_switch`) on and type isn't `essential` | `kill_switch` |
| 2 | `notification_types.enabled` | `type_off` |
| 3 | Type's `flag_key` on in `feature_flags` | `flag_off` |
| 4 | Recipient active, not deleted, email not suppressed | `recipient_inactive` / `suppressed` |
| 5 | Preferences (`private.check_preferences`): explicit row, else `default_on`. Marketing also needs a current marketing consent record | `pref_off` |
| 6 | Limits (`private.check_limits`), **only if `counts_toward_limits`**: 1/day, 3/week, 4 h gap, 1 per business per week | `daily_limit`, `weekly_limit`, `gap`, `per_business` |
| 7 | Quiet hours (22:00–08:00 local): defer `not_before`, don't drop | `quiet_hours` (deferred) |
| 8 | Channels allowed ∩ user's channels | — |
| 9 | Render template (React Email for email, short text for inbox), send, log | `failed` on provider error (retry up to 3 times) |

**At launch** only `essential` and `transactional` types are enabled. None count towards limits, so steps 6–7 never trigger, but **they're unit-tested now** (architecture §9.6).

### 13.3 Types sent at launch

| Key | Channels | Trigger |
| ----- | ----- | ----- |
| `verify.code`, `verify.result` | email, inbox | Verification |
| `account.device_revoked`, `account.deletion`, `account.inactive_warning` | email (+ inbox) | Device limit, deletion, inactivity |
| `case.update`, `case.business_new`, `case.business_reminder` | inbox, email | Reports |
| `wallet.reward_ready` | inbox | Punch card full |
| `content.status_changed`, `content.edited_by_stuco` | inbox, email | Moderation, admin edits |
| `billing.receipt`, `billing.renewal_reminder`, `billing.payment_failed`, `billing.guarantee_extended` | email, inbox | Billing |
| `appeal.received`, `appeal.decided` | inbox, email | Appeals (D38, D47) |
| `privacy_complaint.acknowledged`, `privacy_complaint.outcome` | email | Privacy complaints (D58) |
| `team.invite` (seeded in `0017`; the spec's `business.invite`) | email | Invites. Carries the invite token for the link; the payload is blanked once the message is final (`0021`) |
| `business.closed` (seeded in `0021`) | email, inbox | Business closed (Appendix A5), to every owner and manager |
| `admin.privacy_complaint_ack_due` (seeded in `0021`) | email | Day-21 privacy complaint alert to admins (D58) |
| `partner.statement` | email | Monthly |

### 13.4 Inbox and preferences (clients)

| Call | Purpose |
| ----- | ----- |
| `GET /rest/v1/notifications?order=created_at.desc&limit=31` (cursor as §1.7) | Inbox list. Business users filter by `business_id` |
| `GET /rest/v1/notifications?read_at=is.null&select=count` | Unread badge |
| `PATCH /rest/v1/notifications?id=eq.X { read_at }` | Mark read (only `read_at` editable, trigger-protected) |
| RPC `mark_all_notifications_read(p_business_id?)` (new) | Mark all read |
| `DELETE /rest/v1/notifications?id=eq.X` | Remove from inbox |
| `GET /rest/v1/notification_types?user_controllable=eq.true&enabled=eq.true` | Which toggles to show. **At launch: account emails and marketing opt-in only** |
| `POST /rest/v1/notification_preferences` (upsert) | Change a toggle |
| `POST /rest/v1/business_mutes` / `DELETE` | Mute a business (ready for P2) |

### 13.5 `resend-webhook` (Edge Function, new)

Resend bounce and complaint events → `private.email_suppressions`. The **Svix signature is checked on the raw body** before anything is parsed (Stage G; founder decisions §6). A bounce on a **university** address during the yearly re-check marks the verification for the graduation flow (STU-17, P1b). ⚠️ Verify Resend's header names on staging (OQ-VER-17).

### 13.6 P2 additions (stubs return `feature_disabled` now)

`push-register` (Expo push token), `business-notification-request`, `admin-campaign-send`, weekly email job. Their schemas are written when P2 starts, using the D41–D45 rules.

---

## 14. Migration `0021_api_support.sql` (spec name `0017_api_support.sql`): gaps found while writing this spec

> **Repo note:** `0017` is already taken by `0017_service_rpcs.sql` and `0020` by `0020_edge_harness.sql` (Stage E), so this migration was written as **`supabase/migrations/0021_api_support.sql`** in Stage F (2026-12-08, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)). The **Status** columns below say what `0021` built and what is deferred; every object `0021` creates is listed in [migrations README §8 (0021)](../../supabase/migrations/README.md).

Everything below is referenced in Parts 1–3. **Re-run the grants block afterwards** (service-only for `svc_*`, authenticated for user RPCs, admin RPCs check `is_admin()` inside).

**Next migration: `0022` (Phase 2 of the founder decisions of 2026-12-08, Stage G).** Planned contents (founder decisions §4; [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)): `analytics_opt_in boolean not null default false` and `analytics_opt_in_at timestamptz` on `business_users` and `partner_users` (D59, BA-32); redemption method `both` and the `staff_scan`-only swipe refusal, default `both` (D11, OQ-GAP-82); `p_privacy_version` on `svc_profile_bootstrap` (OQ-GAP-30); CHECKs locking `qr.window_seconds`, `qr.window_tolerance` and `qr.backup_window_seconds` to the `@stuco/core/qr` constants (OQ-GAP-23); the audit trigger keeps `x-request-id` only if it is a UUID (OQ-GAP-48); invite channel (`email` / `whatsapp_link`) with the mismatch allowed only for `whatsapp_link`, flagged for ADM-27 (D64); `svc_add_branch` accepts admin callers (D65); `admin_set_city_launch_date` (D28, OQ-GAP-16); `referral-attach` support (once within 7 days while `referral_recorded_at` is null, D38a); per-branch limits in the redeem RPC if any check is missing (BP-32); the RPCs from §14.1 marked Stage G (`get_business_cases`, `get_device_today`, `set_template_paused`, `duplicate_offer`, page loaders, student device revoke); weekly clean-up of unused anonymous staff-device users (`cron-dispatch`, OQ-GAP-11); a read-only fraud-flags view over `audit_log` for admins (OQ-GAP-09). pgTAP tests for every change; run `supabase db reset` before `supabase test db`.

### 14.1 New RPCs

| Function | Caller | Part / § | Status |
| ----- | ----- | ----- | ----- |
| `set_marketing_consent(p_granted)` | authenticated | 1 §4.3 | Built (`0021`) |
| `get_brand_page(p_brand_slug)` | anon, authenticated | 1 §5.6 | Deferred (Stage G) |
| `get_branch_page(p_brand_slug, p_branch_slug)` | anon, authenticated | 1 §5.6 | Deferred (Stage G) |
| `get_offer_detail(p_offer_id, p_branch_id)` | anon, authenticated | 1 §5.6 | Deferred (Stage G) |
| `get_business_cases(p_business_id, p_status, p_case_id, p_cursor)` | authenticated (owner/manager) | 2 §9.14 | Deferred (Stage G) |
| `get_device_today()` | authenticated (staff device) | 2 §9.8 | Deferred (Stage G) |
| `submit_punch_card_template(p_template)` | authenticated | 2 §8.5 | Exists (`0017`); not changed |
| `set_template_paused(p_template, p_paused)` | authenticated | 2 §8.5 | Deferred (Stage G) |
| `quick_create_offer(...)` | authenticated | 2 §9.11 | Built (`0021`; `client_ref` required) |
| `duplicate_offer(p_offer_id, p_branch_ids)` | authenticated | 2 §9.11 | Deferred (Stage G) |
| `get_go_live_checklist(p_business)` | authenticated | 2 §9.1 | Built (`0021`) |
| `get_billing_summary(p_business)` | authenticated (owner) | 3 §10.6 | Deferred (Stage G) |
| `mark_all_notifications_read(p_business_id)` | authenticated | 3 §13.4 | Deferred (Stage G) |
| `get_partner_summary(p_partner)` | authenticated (partner) | 3 §12.2 | Deferred (P1b partner dashboard) |
| `admin_get_queue`, `admin_get_cases`, `admin_revoke_strike`, `admin_search_students`, `admin_set_user_status`, `admin_set_verification`, `admin_mark_owner_verified`, `admin_resolve_domain_request`, `admin_mark_payout_paid`, `admin_platform_stats`, `admin_city_progress`, `admin_finance_stats` | authenticated + `is_admin(roles)` | 3 §11 | `admin_revoke_strike` built (`0021`); `admin_mark_payout_paid` exists (`0017`); the others deferred (Stage G) |
| `private.set_loyalty_state(p_business, p_enabled)` | service only | 2 §8.4 | Built (`0021`) with the service wrapper `public.svc_set_loyalty_state` |

### 14.2 New Edge Functions (add to architecture §6.4)

`student-device-revoke`, `account-delete-cancel`, `business-submit`, `join-request-decide`, `ownership-transfer` (P1b), `branch-create`, `branch-set-status`, `team-remove`, `offer-live-edit`, `billing-choose-free`, `billing-resume`, `billing-loyalty-toggle`, `admin-moderate` (wrapper), `admin-business-create`, `admin-business-import`, `admin-set-plan`, `admin-user-signout`, `admin-partner-decide`, `partner-payout-details`, `partner-statement` (P1b), `resend-webhook`, `health`.

**Planned in Stage C** (schemas in Appendix A A5, A9 and A10): `appeal-submit`, `appeal-decide`, `privacy-complaint-submit`, `admin-refund-delayed-launch`, `business-close`.

**Stage F status** (ADR-018; the deferred Stage G list is OQ-SCOPE-21):

| Status | Functions |
| ----- | ----- |
| Built (Stage F) | `account-delete-cancel`, `business-submit`, `branch-create` (owner only; admin callers for ADM-69 deferred, OQ-GAP-60), `billing-loyalty-toggle` (Founding Partner Year 1 only), `appeal-submit`, `appeal-decide`, `privacy-complaint-submit`, `business-close` |
| Built (Stage E) | `health` |
| Deferred to Stage G | `student-device-revoke`, `branch-set-status`, `offer-live-edit`, `admin-moderate`, `admin-business-create`, `admin-business-import`, `admin-set-plan`, `admin-user-signout`, `admin-partner-decide`, `partner-payout-details`, `resend-webhook`, `admin-refund-delayed-launch` |
| IN, Stage G (scope v2, 2026-12-08; was LATER, OQ-SCOPE-16) | `team-remove` (with the `manager` invite kind) |
| P1b | `ownership-transfer`, `billing-choose-free`, `billing-resume`, `partner-statement`, `join-request-decide`, `admin-refund-delayed-launch` (moved from Stage G by scope v2), `stripe-portal` |

### 14.3 Schema changes

| Change | Why | Status |
| ----- | ----- | ----- |
| `offers.client_ref text`, unique per `(business_id, client_ref)` | Quick Create idempotency | Built (`0021`) |
| `profiles.login_email` sync trigger on `auth.users` email change (`auth-email-sync`) | Linked identities can change the login email | Built (`0021`, trigger `auth_email_sync`) |
| `branches.billing_pending boolean` | Stripe outage during branch creation (§10.4) | Built (`0021`) |
| `public.legal_documents (id, document, version, body_md, major, published_at, requires_reacceptance)` | ADM-62 (B6) | Deferred (Stage G) |
| `public.help_articles (id, audience, category, slug, title, body_md, status, sort_order, updated_at)` | ADM-61 (B6) | Deferred (Stage G) |
| `private.branch_moves (id, branch_id, from_business, to_business, snapshot jsonb, moved_at, undone_at)` | 30-day undo for `admin-branch-move` | Deferred (P1b, ADM-70) |
| Seed: notification type `business.invite` (the seeded name is `team.invite`); setting `redeem.location_max_age_s = 60` | §9.5, §7.1 | `team.invite` already seeded in `0017` and used instead; the setting is seeded in `0021` |
| Error code `location_stale` added to the catalogue (§2.5) | G8 | Catalogued (Stage E); enforced by `redeem-swipe` |

---

## 15. Outbound brand webhooks and Brand API (P2 placeholder)

### 15.1 Outbound webhooks

| Event | When |
| ----- | ----- |
| `offer.status_changed` | Approved, live, paused, sold out, ended |
| `code.revealed` | Student reveals a unique or shared brand code |
| `redemption.confirmed` | Swipe or scan confirmed at a brand branch |
| `redemption.reversed` | Undo or give-back |
| `code_pool.low_stock` / `code_pool.empty` | Unique codes running out |

**Envelope:**

```json
{
  "id": "evt_01J…", "type": "redemption.confirmed", "created_at": "2028-10-01T12:00:00Z",
  "api_version": "v1", "brand_id": "…",
  "data": { "offer_id": "…", "branch_id": "…", "redemption_id": "…",
            "method": "offer_scan", "tier": "verified_student", "local_date": "2028-10-01" }
}
```

**No student names, emails or IDs are sent to brands**, only tier and an opaque redemption ID.

| Rule | Detail |
| ----- | ----- |
| Signing | `X-Stuco-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + body)>`. Brands reject timestamps older than 5 min |
| Delivery | At least once. Brands de-duplicate on `id` |
| Retries | Exponential backoff for 24 h (1 min → 6 h). Endpoint disabled after 3 days of failures, brand emailed |
| Tables (P2) | `brand_api_keys`, `brand_webhook_endpoints`, `webhook_deliveries` |

### 15.2 OpenAPI 3.1 skeleton (Brand API, P2)

```
openapi: 3.1.0
info:
  title: STUCO Brand API
  version: "1.0.0"
  description: >
    Public API for brand partners (P2). Manage offers, branches and unique code pools,
    check student status at the till, and read redemption reports.
    No personal data about students is returned.
  contact: { name: STUCO Partnerships, email: partners@stuco.app }   # placeholder
servers:
  - url: https://api.stuco.app/v1
  - url: https://api.staging.stuco.app/v1
security:
  - BrandKey: []

tags:
  - { name: Offers }
  - { name: Branches }
  - { name: CodePools }
  - { name: StudentStatus }
  - { name: Reports }
  - { name: Webhooks }

paths:
  /offers:
    get:
      tags: [Offers]
      summary: List your offers
      parameters:
        - $ref: '#/components/parameters/Cursor'
        - $ref: '#/components/parameters/Limit'
        - { name: status, in: query, schema: { $ref: '#/components/schemas/ContentStatus' } }
      responses:
        '200':
          description: Page of offers
          content:
            application/json:
              schema:
                type: object
                properties:
                  items: { type: array, items: { $ref: '#/components/schemas/Offer' } }
                  next_cursor: { type: [string, 'null'] }
        default: { $ref: '#/components/responses/Error' }
    post:
      tags: [Offers]
      summary: Create an offer (goes to STUCO review)
      parameters: [ { $ref: '#/components/parameters/IdempotencyKey' } ]
      requestBody:
        required: true
        content: { application/json: { schema: { $ref: '#/components/schemas/OfferInput' } } }
      responses:
        '201': { description: Created, content: { application/json: { schema: { $ref: '#/components/schemas/Offer' } } } }
        default: { $ref: '#/components/responses/Error' }

  /offers/{offer_id}:
    parameters: [ { $ref: '#/components/parameters/OfferId' } ]
    get:
      tags: [Offers]
      summary: Get an offer
      responses:
        '200': { description: OK, content: { application/json: { schema: { $ref: '#/components/schemas/Offer' } } } }
        default: { $ref: '#/components/responses/Error' }
    patch:
      tags: [Offers]
      summary: Update an offer (content changes are reviewed; dates and limits apply at once)
      parameters: [ { $ref: '#/components/parameters/IdempotencyKey' } ]
      requestBody:
        content: { application/json: { schema: { $ref: '#/components/schemas/OfferPatch' } } }
      responses:
        '200': { description: Updated, content: { application/json: { schema: { $ref: '#/components/schemas/Offer' } } } }
        default: { $ref: '#/components/responses/Error' }

  /branches:
    get:
      tags: [Branches]
      summary: List your branches
      parameters: [ { $ref: '#/components/parameters/Cursor' }, { $ref: '#/components/parameters/Limit' } ]
      responses:
        '200': { description: OK }
        default: { $ref: '#/components/responses/Error' }
  /branches/bulk:
    post:
      tags: [Branches]
      summary: Create or update branches from your store locator (upsert by external_id)
      parameters: [ { $ref: '#/components/parameters/IdempotencyKey' } ]
      requestBody:
        content:
          application/json:
            schema: { type: object, properties: { branches: { type: array, maxItems: 500, items: { $ref: '#/components/schemas/BranchInput' } } } }
      responses:
        '202': { description: Accepted; results in the bulk job }
        default: { $ref: '#/components/responses/Error' }

  /code-pools/{pool_id}/codes:
    parameters: [ { name: pool_id, in: path, required: true, schema: { type: string, format: uuid } } ]
    post:
      tags: [CodePools]
      summary: Upload unique single-use codes
      parameters: [ { $ref: '#/components/parameters/IdempotencyKey' } ]
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                codes: { type: array, maxItems: 10000, items: { type: string, maxLength: 64 } }
                expires_at: { type: [string, 'null'], format: date-time }
      responses:
        '200':
          description: Upload result
          content:
            application/json:
              schema: { type: object, properties: { added: { type: integer }, duplicates: { type: integer }, stock: { type: integer } } }
        default: { $ref: '#/components/responses/Error' }

  /student-status:
    post:
      tags: [StudentStatus]
      summary: Check a STUCO ID at the till (no personal data returned)
      requestBody:
        required: true
        content:
          application/json:
            schema:
              oneOf:
                - { type: object, required: [id_token], properties: { id_token: { type: string, maxLength: 200 } } }
                - { type: object, required: [backup_code], properties: { backup_code: { type: string, pattern: '^[0-9A-HJKMNP-TV-Z]{5}-?[0-9A-HJKMNP-TV-Z]{3}$' } } }
      responses:
        '200':
          description: Status
          content:
            application/json:
              schema:
                type: object
                properties:
                  valid: { type: boolean }
                  tier: { type: [string, 'null'], enum: [member, verified_student, alumni, null] }
                  expires_at: { type: [string, 'null'], format: date }
        default: { $ref: '#/components/responses/Error' }

  /reports/redemptions:
    get:
      tags: [Reports]
      summary: Aggregated redemptions by day, branch and campus
      parameters:
        - { name: from, in: query, required: true, schema: { type: string, format: date } }
        - { name: to, in: query, required: true, schema: { type: string, format: date } }
        - { name: group_by, in: query, schema: { type: string, enum: [day, branch, campus, offer] } }
      responses:
        '200': { description: Rows; groups under 10 people are suppressed }
        default: { $ref: '#/components/responses/Error' }

  /webhook-endpoints:
    get:  { tags: [Webhooks], summary: List endpoints, responses: { '200': { description: OK } } }
    post:
      tags: [Webhooks]
      summary: Register an endpoint
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [url, events]
              properties:
                url: { type: string, format: uri }
                events: { type: array, items: { $ref: '#/components/schemas/WebhookEvent' } }
      responses:
        '201': { description: Created; response includes the signing secret once }

components:
  securitySchemes:
    BrandKey:
      type: http
      scheme: bearer
      description: Brand API key (sk_live_… / sk_test_…). Scoped per brand; rotate in the brand console.
  parameters:
    Cursor: { name: cursor, in: query, schema: { type: string } }
    Limit: { name: limit, in: query, schema: { type: integer, minimum: 1, maximum: 100, default: 30 } }
    OfferId: { name: offer_id, in: path, required: true, schema: { type: string, format: uuid } }
    IdempotencyKey: { name: Idempotency-Key, in: header, required: true, schema: { type: string, minLength: 16, maxLength: 128 } }
  responses:
    Error:
      description: Error
      content: { application/json: { schema: { $ref: '#/components/schemas/Error' } } }
  schemas:
    ContentStatus:
      type: string
      enum: [draft, pending_review, changes_requested, rejected, scheduled, live, sold_out, paused, ended, archived]
    Audience: { type: string, enum: [students_only, everyone] }
    Offer:
      type: object
      properties:
        id: { type: string, format: uuid }
        title: { type: string }
        description: { type: string }
        audience: { $ref: '#/components/schemas/Audience' }
        check_method: { type: string, enum: [swipe, offer_scan, till_code, online_link, online_code, unique_code] }
        status: { $ref: '#/components/schemas/ContentStatus' }
        branch_ids: { type: array, items: { type: string, format: uuid } }
        total_quantity: { type: [integer, 'null'] }
        redeemed_count: { type: integer }
        starts_at: { type: string, format: date-time }
        ends_at: { type: [string, 'null'], format: date-time }
    OfferInput:
      type: object
      required: [title, description, terms, audience, check_method]
      properties:
        title: { type: string, minLength: 5, maxLength: 60 }
        description: { type: string, minLength: 20, maxLength: 500 }
        terms: { type: string, maxLength: 1000 }
        audience: { $ref: '#/components/schemas/Audience' }
        check_method: { type: string }
        branch_ids: { type: array, items: { type: string, format: uuid } }
        code_pool_id: { type: [string, 'null'], format: uuid }
        total_quantity: { type: [integer, 'null'], minimum: 1 }
        frequency: { type: string, enum: [first_visit, daily, weekly, unlimited] }
        starts_at: { type: string, format: date-time }
        ends_at: { type: [string, 'null'], format: date-time }
    OfferPatch: { allOf: [ { $ref: '#/components/schemas/OfferInput' } ], description: All fields optional }
    BranchInput:
      type: object
      required: [external_id, name, address_line1, town, postcode, country_code, lat, lng]
      properties:
        external_id: { type: string, maxLength: 64 }
        name: { type: string }
        address_line1: { type: string }
        town: { type: string }
        postcode: { type: string }
        country_code: { type: string, minLength: 2, maxLength: 2 }
        lat: { type: number }
        lng: { type: number }
        opening_hours: { type: object }
    WebhookEvent:
      type: string
      enum: [offer.status_changed, code.revealed, redemption.confirmed, redemption.reversed, code_pool.low_stock, code_pool.empty]
    Error:
      type: object
      required: [error]
      properties:
        error:
          type: object
          required: [code, message, request_id]
          properties:
            code: { type: string }
            message: { type: string }
            details: { type: object }
            request_id: { type: string }
            retry_after: { type: [integer, 'null'] }
```

**Brand API rules (P2):** rate limit 600 requests per minute per key (⚠️ to confirm when built), `Sunset` header for deprecations with 6 months' notice, separate test keys against staging, every call audited with `actor_type = 'brand'`.

---

## 16. Endpoint index and developer checklist

### 16.1 Endpoint index (P1 unless marked)

✅ = built (Edge Functions in Stage F, `health` in Stage E; RPCs in `0021`). **(P1b)** = flag off at launch, never in production UI ([bath-lite-scope.md](../product/bath-lite-scope.md) v2). Unmarked P1 functions are **IN** and built in Stage G (founder decisions §6; ADR-019). RPCs and tables from earlier migrations are not marked.

**Stage G backend list (founder decisions §6):** `waitlist-join` (explicit opt-in for the launch email) · `manager` invite kind + `team-remove` · `admin-restore` · admin `branch-create` · `admin_set_city_launch_date` + `billing-sync` schedule shift · `places-proxy` · `media-sign` · `affiliate-click` · `undo` · `offer-live-edit` · `revalidate-web` · `stamp-correct` · `student-device-revoke` · `resend-webhook` (Svix signature on the raw body) · `branch-set-status` · `admin-business-create` / `admin-business-import` · `partner-payout-details` · `data-export` (admin mode) · `referral-attach` · owner recovery admin action (ADM-76) · offer pause, resume and end (BA-20) · per-branch limits (BP-32) · Business app Issues data (BA-22) · My reports data (STU-60) · training mode (BA-18) · appeal link wiring (BP-104) · deadline reminders enabled (BP-45) · WhatsApp claim channel · Sentry in `_shared` (`sendDefaultPii: false`, scrubbing) · read-only fraud-flags list · weekly staff-user clean-up. Stripe, Resend, Cloudinary, Places and the affiliate networks use **local mocks** in Stage G.

**Deferred to P1b (flag off):** `admin-refund-delayed-launch`, acting owner / `join-request-decide` / owner handover, `ownership-transfer`, `billing-choose-free`, `billing-resume`, `stripe-portal`, partner dashboard statement, `svc_redemption_replay` (OQ-GAP-59), chain hint (`svc_business_signup_check`, OQ-GAP-57), ADM-74 screen, ADM-47 job, INF-48 job, quick-feedback SQL (OQ-GAP-15), acting-owner reminders (OQ-GAP-14).

| Area | Edge Functions | RPCs / tables |
| ----- | ----- | ----- |
| Auth & account | `profile-bootstrap` ✅, `verify-uni-start` ✅, `verify-uni-confirm` ✅, `device-register` ✅, `student-device-revoke`, `account-delete` ✅, `account-delete-cancel` ✅, `data-export` (admin mode, Stage G; self-service P1b), `referral-attach` (new), `waitlist-join` | `profiles` (PATCH), `set_marketing_consent` ✅, `domain_requests` (POST), `student_devices` (GET) |
| Discovery | — | `compute_feed`, `map_branches`, `nearby_branches`, `search_offers`, `you_are_here`, `get_brand_page`, `get_branch_page`, `get_offer_detail`, `get_offer_state`, `record_offer_view`, `v_public_*`, `favourites`, `follows` |
| QR & wallet | `scan` ✅, `health` ✅ | `get_my_wallet`, `get_my_history` |
| Redemption | `redeem-swipe` ✅, `scan-action` ✅, `reveal-code` ✅, `affiliate-click`, `undo` | — |
| Punch cards | `scan-action` ✅, `stamp-correct` | `punch_card_templates`, `submit_punch_card_template`, `set_template_paused` |
| Business | `places-proxy`, `business-signup` ✅ (owner path; chain hint P1b), `business-submit` ✅, `invite-send` ✅ (`claim_business`; `manager` Stage G; `owner_handover` P1b), `invite-accept` ✅, `join-request-decide` (P1b), `ownership-transfer` (P1b), `branch-create` ✅ (owner; admin Stage G), `branch-set-status`, `team-remove`, `device-link-create` ✅, `device-link-claim` ✅, `device-revoke` ✅, `media-sign`, `offer-live-edit`, `report-create` ✅ | `get_my_business_context`, `get_go_live_checklist` ✅, `quick_create_offer` ✅, `duplicate_offer`, `offers`, `offer_branches`, `submit_offer`, `owner_review_offer` (P1b), `set_offer_paused`, `get_business_cases`, `case_business_reply`, `case_student_reply`, `business_stats`, `get_device_today` |
| Billing | `stripe-checkout` ✅, `stripe-webhook` ✅, `billing-choose-free` (P1b), `billing-resume` (P1b), `billing-loyalty-toggle` ✅ (FP Year 1), `billing-sync` (internal module `_shared/billing-sync.ts`) ✅, `stripe-portal` (P1b), `business-close` ✅ | `subscriptions`, `invoices`, `get_billing_summary` |
| Admin | `admin-moderate`, `admin-edit`, `admin-restore`, `admin-business-create`, `admin-business-import`, `admin-set-plan`, `admin-branch-move` (P1b), `admin-user-signout`, `admin-partner-decide`, `partner-payout-export`, `affiliate-import`, `revalidate-web`, `admin-refund-delayed-launch` (P1b), `appeal-decide` ✅, owner recovery action (ADM-76) | `admin_set_city_launch_date` (`0022`), fraud-flags view (`0022`), all `admin_*` RPCs, reference tables, `settings`, `feature_flags`, `app_config`, `legal_documents`, `help_articles`, `audit_log`, `appeals`, `privacy_complaints` |
| Partner | `partner-apply` ✅, `partner-payout-details`, `partner-statement` (P1b) | `get_partner_summary`, `referrals`, `partner_earnings`, `partner_payouts` |
| Appeals & complaints | `appeal-submit` ✅, `privacy-complaint-submit` ✅ | `appeals` (read own) |
| Notifications | `notify` (internal) ✅, `resend-webhook`, `cron-dispatch` (internal) ✅ | `notifications`, `mark_all_notifications_read`, `notification_types`, `notification_preferences`, `business_mutes` |

### 16.2 Checklist before building

| ✓ | Item |
| ----- | ----- |
| ☐ | Put all zod schemas from this spec into `packages/core/schemas/` and import them in Edge Functions (Deno import map) |
| ☑ | Build `_shared/` once: auth context, zod wrapper, error mapper (§1.5, §2), idempotency (§1.6), rate limiter, logger without PII (built in Stages E–F, INF-49). Still to add: Sentry (Stage G) and the timestamp `Z` helper (D75) |
| ☑ | Add migration `0021_api_support.sql` (§14; called 0017 in this spec) and re-run the function grants (done in Stage F) |
| ☐ | Create Stripe products and prices with the lookup keys in §10.0 **in test mode**, and test the full Founding Partner → year-2 renewal with **test clocks** (including a launch date move, the > 60-day refund, Guarantee extension, mid-term additions and removals, and failed payment) |
| ☐ | Write contract tests: each Edge Function returns the documented errors for its main refusal paths |
| ☐ | Generate typed clients in `packages/api/edge/` from the schemas |
| ☑ | Add `location_stale` and the new types (`team.invite`, the seeded name for the spec's `business.invite`) to the catalogue and seed (done: `location_stale` in Stage E, `team.invite` in `0017`) |
| ☐ | Run the concurrency test for "first N" against `redeem-swipe` end to end, not just the SQL (k6, 300 attempts on 50 units) |

### 16.3 ⚠️ Things to verify

1. Supabase manual identity linking and unlinking, and whether unlinking the last identity is blocked (§4.4).
2. Supabase anonymous sign-in with CAPTCHA for staff devices (§9.8).
3. ~~`realtime.send` timing relative to commit (§7.6).~~ Decided (D75): broadcasts are sent from the Edge Function after the RPC returns, never from SQL.
4. Stripe: payment-mode Checkout with `setup_future_usage: 'off_session'` and invoice creation; a Subscription Schedule created for a future start date (`launch_at + 12 months`) with a forever coupon, and moving that start date when the launch moves or for the Guarantee (B3); `always_invoice` vs `none` proration on schedule and subscription updates (D31); full refund plus schedule cancellation for delayed launches; Smart Retries roughly matching 14 days.
5. Google Places caching and storage terms, and current SKU pricing (§9.2). Decided (D75): `places-proxy` keeps only a short in-function cache, no cache table, and stores the place id; the portal loads Maps through a click-to-load wrapper.
6. Each affiliate network's sub-ID parameter name (§7.4).
7. Resend webhook header names (§13.5); the Svix signature on the raw body is decided.
8. Consumer law on auto-renewal notices (DMCC Act 2024 subscription rules) before the first renewals in September 2028. This needs a solicitor.
