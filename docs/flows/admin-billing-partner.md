# Admin, billing, partner and account flows (21–27)

> Source: STUCO User Flows v1.0 — Batch 3.

Batch 3 covers the admin, money, partner and account flows. For each flow you get what it's for, where it starts, a Mermaid diagram, how it succeeds or fails, edge cases, and links to the specs. They are based on the API spec, the database design and [Bath Lite scope v2](../product/bath-lite-scope.md) (founder decisions 2026-12-08 §1).

**Labels used:**

* 🟢 **Bath Lite:** built for launch.
* ⏩ **P1b** (was "LATER"): built after launch, with its feature flag off and no production UI until then; the flow notes the manual workaround.

**Error codes** in the diagrams come from the API spec §2.

---

## Flow 21: Admin moderation (approve with edits, request changes, reject)

**What it's for:** keeping content quality high by fixing problems rather than rejecting them. Rejection is only for policy breaches. 🟢
**Who:** admin, signed in with two-step login completed. At launch that's only the founder (super admin).
**Starts from:** the admin review queue (`admin_get_queue`), the link in a case, or the business detail page.

```mermaid
flowchart TD
  A["Admin opens review queue (oldest first)"] --> B{"Two-step login done?"}
  B -- No --> B1["Error mfa_required → admin MFA screen"]
  B -- Yes --> C["Open item: offer / punch card / business / branch / pending live edit"]
  C --> D["Check: content, image, terms, audience, 18+ or alcohol flag, check method, automatic flags"]
  D --> E{"Decision"}

  E -- "All fine" --> F["Approve"]
  E -- "Fixable by admin (typo, crop, unclear title)" --> G["Approve with edits: edit fields, pick reason, minor or major"]
  E -- "Missing info only business can give" --> H["Request changes: write note"]
  E -- "Breaks policy (illegal, misleading, offensive, fake)" --> I["Reject: choose policy reason"]
  E -- "Problem with live content" --> J["Pause (paused_by = stuco) or Archive"]

  G --> K{"Version still the same?"}
  K -- No --> K1["version_conflict → reload, see who edited"] --> D
  K -- Yes --> L["Save new version + audit log"]
  L --> F

  F --> M{"Is it a pending edit to live content?"}
  M -- Yes --> M1["Apply pending changes, offer stays live"]
  M -- No --> N{"Start time in the future?"}
  N -- Yes --> N1["Status: Scheduled (countdown)"]
  N -- No --> N2["Status: Live"]

  H --> O{"Pending edit to live content?"}
  O -- Yes --> O1["Only the edit is declined, live version keeps running"]
  O -- No --> O2["Status: Changes requested"]
  I --> P{"Pending edit to live content?"}
  P -- Yes --> P1["Only the edit is declined"]
  P -- No --> P2["Status: Rejected + reason"]

  M1 & N1 & N2 & O1 & O2 & P1 & P2 & J --> Q["Notify business: inbox + email (major edit now, minor in daily summary)"]
  Q --> R["Revalidate public web pages, broadcast to business app"]
```

**How it ends:**

| Result | What the business sees |
| ----- | ----- |
| Approved | "Live" or "Scheduled", with "Live – edited by STUCO" if the admin changed anything |
| Approved with edits | A "STUCO improved your offer" notice showing before and after, the reason, and a "Discuss this change" button |
| Changes requested | The admin's note appears next to the relevant fields, and the business can resubmit |
| Rejected | The policy reason. The business can fix it and resubmit (it isn't a permanent ban) |

**Edge cases:**

* **Two admins working on the same item:** the second one gets `version_conflict`. This can't happen at launch, because only the founder is an admin.
* **Approve pressed with nothing waiting:** returns `nothing_to_approve`, for example when the business withdrew its edit.
* **Rejecting without a reason, or requesting changes without a note:** blocked with `reason_required` or `note_required`.
* **The admin pauses an offer:** the business can't resume it themselves (`paused_by_stuco`) and is pointed to their Issues inbox.
* **A manager's content while owner approval is on (P1b):** it only reaches the queue after the owner has approved it.
* **Alcohol and other 18+ offers:** must be marked 18+ so they're date-of-birth gated in the app, and are never used in untargeted posters, campus flyers, partner templates or organic social posts where more than 25% of the audience may be under 18 (D60).
* **Business that opted out of STUCO marketing (BP-103):** its offers can still be approved as normal, but they're left out of future STUCO promotional kits.
* **Restoring an old version:** this creates a new version and never rewrites history. The restore button (`admin-restore`, ADM-07) is **IN** at launch (scope v2; built in Stage G).

**Links:** F12 · ADM-01–05, 07–09 · BP-38–40, 43, 103 · D60 · API §11.1–11.2

---

## Flow 22: Admin move or merge a branch

**What it's for:** fixing a branch that signed up on its own when it belongs to an existing brand, or merging duplicate profiles. ⛔ This is **P1b** (ADM-70; scope v2 settles the old "⛔ P1b" / "⏩ LATER" conflict, OQ-SCOPE-03). The diagram below is the P1b design.

**Launch workaround (scope v2):** the admin **deactivates the duplicate branch** and **recreates it under the right business** (admin `branch-create`, D65, plus a claim invite where needed, Flow 14). The old branch's history (redemptions, stamps, devices) stays with the deactivated branch: that loss is accepted. **No manual SQL merges in production.**
**Who:** super admin or sales, with two-step login.
**Starts from:** the business detail page, the "unconfirmed owner" list, a case, or a duplicate flag.

```mermaid
flowchart TD
  A["Admin opens branch → 'Move or merge'"] --> B["Choose target business"]
  B --> C{"Mode"}
  C -- "Move" --> D["Branch joins target as new branch"]
  C -- "Merge into" --> E["Choose target branch it duplicates"]

  D --> F{"Branch slug already used in target?"}
  F -- Yes --> F1["move_conflict → admin picks new slug"] --> F
  F -- No --> G["Preview what moves"]
  E --> G

  G --> H["Preview shows: offers only valid here (move), offers shared with other branches (branch removed from them), punch cards + stamps, redemption history, staff devices, managers, billing change"]
  H --> I{"Is it the source business's last branch?"}
  I -- Yes --> I1["Admin chooses: archive source business, or cancel"]
  I -- No --> J["Enter reason → Confirm"]
  I1 --> J

  J --> K["One transaction: save snapshot (branch_moves), move rows, keep students' stamps, relink devices, managers become target managers"]
  K --> L["billing-sync: credit unused paid time to source, prorate target"]
  L --> M{"Stripe call worked?"}
  M -- No --> M1["Move still completes, flag billing_pending in admin queue"]
  M -- Yes --> N["Notify owners of both businesses + affected managers"]
  M1 --> N
  N --> O["Audit log + web pages revalidated"]
  O --> P{"Mistake found within 30 days?"}
  P -- Yes --> P1["Undo move from snapshot → everything returns"]
  P -- No --> P2["Done (undo expires after 30 days)"]
```

**How it ends:**

* **Success:** the branch shows under the target brand page with its history and students' stamps intact, and staff devices keep working without being re-linked.
* **Failure:** a slug conflict is fixed by renaming. A Stripe error doesn't block the move. It's flagged so finance can fix it by hand.

**Edge cases:**

* **Punch cards on a template that belongs to the source business:**
  * On a **merge**, the cards are mapped to the target's equivalent template if one exists. Otherwise the template is copied to the target.
  * Stamps are never lost.
* **Active limited-quantity offer that also covers other branches:** the redeemed counts stay with the offer, and the moved branch is simply removed from it.
* **The source owner is an "acting owner":** they become a manager of the moved branch in the target, unless the admin removes them.
* **Founding Partner place (D67):**
  * Two single-branch businesses merge and at least one is a Founding Partner: the survivor keeps **one** Founding Partner entitlement. The spare place is **not** released back to the city's count.
  * A Founding Partner business absorbed into a **non-Founding-Partner chain**: the chain's standard pricing applies; the Founding Partner discount ends at the chain's next renewal, and unused Year 1 becomes account credit, not a refund.
  * The chain is itself a Founding Partner: it keeps Founding Partner, and the absorbed branch becomes an extra location (£49 Year 1 / £79 Pro).
* **Undo after new redemptions at the branch:** the undo keeps those new redemptions and only reverses the ownership change.

**Links:** F37 · ADM-69, 70 · D65, D67 · API §11.5 · migration 0017 `branch_moves`

---

## Flow 23: Founding Partner checkout (detailed)

**What it's for:** selling the 50 Founding Partner places per city before launch, without ever overselling. 🟢 At launch this uses a Stripe Checkout Session with the 30-minute place reservation, plus a webhook (`stripe-checkout`, `stripe-webhook`; [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) decision C replaced the earlier Payment Link version).
**Who:** the owner (owner only: billing is never open to managers or staff, D63). Acting owners could buy under decision B4 (the invoice goes to the business), but the acting-owner path is P1b and its restrictions block billing for unconfirmed owners (D62).
**Starts from:** the city launch page (`/bath`), step 7 of the sign-up wizard, or the portal's billing page.

**How Year 1 is paid (D28):** Year 1 is a **one-off Stripe payment** (`mode: 'payment'`, with `setup_future_usage: 'off_session'` so the card is saved for later). It isn't a subscription. Year 1 runs **12 months from the city's published launch date** (`cities.launch_at`); set-up before launch is free. At payment STUCO also creates a **Stripe Subscription Schedule** that starts at `cities.launch_at + 12 months` (Pro + extra locations + Loyalty, with the 30% forever coupon, D30). If the launch date moves, the schedule start moves with it.

```mermaid
flowchart TD
  A["Business taps 'Become a Founding Partner – £99'"] --> B{"Owner or acting owner?"}
  B -- No --> B1["forbidden: 'Ask your owner'"]
  B -- Yes --> C{"Already Founding Partner?"}
  C -- Yes --> C1["fp_already"]
  C -- No --> D{"City places on sale?"}
  D -- No --> D1["city_not_open: show Free plan"]
  D -- Yes --> E["Lock city row, count places left (paid + active reservations)"]
  E --> F{"Places left > 0?"}
  F -- No --> F1["fp_sold_out: 'All places taken – start on Free'"]
  F -- Yes --> G["Create 30-min reservation, show price: £99 + £49 × extra locations (+VAT), published launch date, Year 1 = 12 months from launch, Student Guarantee terms"]
  G --> H["Stripe Checkout: one-off payment, card saved for later (off_session), VAT number optional, session expires with reservation"]
  H --> I{"Outcome"}
  I -- "Pays" --> J["Redirect to success page: 'Activating…' (polls plan)"]
  I -- "Cancels / closes" --> K["Back to billing page, reservation lapses after 30 min"]
  I -- "Card declined / 3-D Secure fails" --> L["Stays in Stripe, retry or cancel"]
  L --> I

  J --> M["Webhook checkout.session.completed (signature checked, event stored once)"]
  M --> N["Reservation consumed · plan = Founding Partner · Loyalty on · 30% lifetime discount recorded · launch date published at payment stored · Year 1 = launch_at to launch_at + 12 months"]
  N --> O["Create Subscription Schedule starting launch_at + 12 months: Pro + extra locations + Loyalty with 30% forever coupon"]
  O --> P["Badge on profile · punch cards unlocked · inbox + email 'Welcome, Founding Partner'"]
  P --> Q["Invoice with VAT saved, PDF available"]
  Q --> R["City counter 'X of 50 left' updates"]
```

### 23b: Launch date changes, delayed-launch refund and Student Guarantee

```mermaid
flowchart TD
  A["Founding Partner paid before launch"] --> B{"Admin moves the city launch date?"}
  B -- No --> E
  B -- Yes --> C["Year 1 and the Guarantee Date shift with it · schedule start updated to new launch_at + 12 months · Founding Partners told by inbox + email"]
  C --> D{"Today on or after published_launch_at_purchase + 60 days,<br/>and not later than cities.launch_at + 14 days?"}
  D -- "No, not yet" --> E["City launches · Year 1 starts"]
  D -- "No, window closed" --> D4["refund_window_closed"]
  D -- Yes --> D1["Owner asks for a full refund<br/>(BP-105 portal request is P1b; support at launch)"]
  D1 --> D2["Founder checks the D28 window and refunds<br/>from the Stripe dashboard, logs it<br/>(ADM-75 tool is P1b)"]
  D2 -- Eligible --> D3["Full refund · schedule cancelled · plan back to Free"]
  D2 -- "Not eligible" --> D5["refund_not_eligible, with the reason"]
  E --> F["Guarantee Date: 6 months after launch"]
  F --> G{"Student target met? (based on the HESA figure locked on the launch page)"}
  G -- Yes --> G1(["No change"])
  G -- No --> H{"Active, paid-up and in Good Standing on the Guarantee Date?"}
  H -- Yes --> H1(["6 extra months free: schedule start pushed back 6 months<br/>(calculated by hand at launch; ADM-47 automation P1b)"])
  H -- No --> H2(["Not eligible. Never a cash refund"])
```

**How it ends:**

* **Success:** Founding Partner is active within seconds, with the badge, punch cards, invoice and the year-2 schedule in place.
* **Failure:** the place is never lost on the business's side. They either haven't paid, or the reservation runs out and the place goes back into the pool.

**Edge cases:**

* **Two businesses competing for the last place:** the city row is locked, so only one gets the reservation. The other sees `fp_sold_out`.
* **The webhook arrives after the redirect:** the success page shows "Activating…" and checks for up to 30 s, then says "Payment received – we'll email you when it's active." The webhook is always the source of truth.
* **The webhook fails:** Stripe retries it. Nightly reconciliation flags any mismatch, including a paid Founding Partner with no schedule.
* **A location is added after purchase:** billed pro rata under D31 (£49 pro rata in Year 1; `proration_behavior: 'always_invoice'` on Pro). Mid-term location billing (BP-106) is **P1b**: at launch the admin changes the plan (ADM-41) and invoices by hand in Stripe. Stage F's `branch-create` already charges the Year 1 extra location through `billing-sync`; whether that stays live at launch is OQ-SCOPE-24.
* **A location is removed:** no cash refund. The price drops at the next renewal and the slot can be reassigned to another location until then (D31, BP-106, P1b).
* **The acting owner pays and the real owner takes over later (P1b path):** the payment and schedule stay with the business.
* **The admin moves the launch date:** `admin_set_city_launch_date` (D28, Stage G) updates the city, appends to `cities.published_launch_history`, shifts Year 1 and the Guarantee Date, queues `billing-sync` to move the Stripe schedules and flags the businesses that become refund-eligible.
* **Launch delayed:** a full pre-launch refund is available from **`published_launch_at_purchase` + 60 days** until **`cities.launch_at` + 14 days** (D28). If the city still hasn't launched, the window stays open once it has opened. Errors: `refund_window_closed`, `refund_not_eligible`. The portal request (BP-105) and the admin tool `admin-refund-delayed-launch` (ADM-75) are **P1b**; at launch the founder refunds from the Stripe dashboard using the same window rule and logs it. Smaller delays only shift Year 1 and the Guarantee Date.
* **Student Guarantee missed** (D29): the student target uses the latest published HESA figure (University of Bath and Bath Spa combined, all modes), locked on the city launch page with the academic year, a source link and the lock time before Founding Partner sales open. It applies only to active, paid-up Founding Partners in Good Standing on the Guarantee Date, by pushing the schedule start back 6 months. It's the sole remedy: never a cash refund. Automation (ADM-47) is **P1b**: the founder calculates it by hand at the Guarantee Date. The Stage F `guarantee_check` → `guarantee_extend` job is already scheduled (OQ-SCOPE-23).
* **Bath Lite note:** Flow 23 stays **Checkout Session + `fp_reservations`**, as built in Stage F ([ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) decision C); it does not go back to a static Payment Link. The reservation holds the place while the business pays, so the founder no longer watches the count by hand. A session paid after the places ran out is refunded by the webhook. Stripe Tax is switched on before live Founding Partner payments; no VAT is shown until STUCO is VAT-registered.

**Links:** F13 · BP-56, 57, 60, 66, 69, 105, 106 · ADM-45, 47, 75 · D28, D29, D30, D31 · API §10.1–10.2, §10.8

---

## Flow 24: Renewal and Loyalty toggle

**What it's for:** moving Founding Partners to Pro after year 1 (plus Loyalty if they use punch cards), and letting owners switch punch cards on or off at any time. ⏩ P1b for renewal and conversion (BP-101) and for the Loyalty billing part of BP-100; the Loyalty switch itself still freezes and unfreezes cards at launch (BP-100, D31). Renewal must be live **before the first renewals in September 2028**. Year 2 is the Subscription Schedule created at checkout (Flow 23), which starts at `cities.launch_at + 12 months`.
**Who:** the owner, Stripe, and cron jobs.

### 24a: Renewal

```mermaid
flowchart TD
  A["Founding Partner year 1 running"] --> B["30 days before: inbox + email with new price (e.g. Pro + Loyalty £139.30 after 30% off)"]
  B --> C["7 days before: second reminder"]
  B & C --> D{"Owner action?"}
  D -- "Choose Free" --> E["billing-choose-free: year-2 schedule cancelled, keeps everything until Year 1 ends"]
  E --> E1{"Changes mind before end?"}
  E1 -- Yes --> E2["billing-resume: year-2 schedule restored"] --> F
  E1 -- No --> X["Period ends → Free plan"]
  D -- "Nothing / toggles Loyalty / adds locations" --> F["8 days before: billing_phase_sync rebuilds year-2 items (Pro + extras + Loyalty if on)"]
  F --> G["Renewal day: Stripe invoices year 2"]
  G --> H{"Payment"}
  H -- Paid --> I["invoice.paid → plan = Pro (Loyalty from invoice items), reminders reset"]
  H -- Failed --> J["Past due · emails day 0, 3, 7, 14 · Stripe retries ~14 days · still counts as continuously paid, discount kept"]
  J --> K{"Paid during retries?"}
  K -- Yes --> I
  K -- No --> L["subscription deleted → Free"]
  X & L --> X1["30% lifetime discount ends permanently (discount set to 0)"]
  X1 --> M["Content over Free limit paused (never deleted), owner chooses which offer stays live"]
  M --> N["Punch cards frozen, stamps kept 12 months · 'Reward ready' cards still redeemable for 30 days"]
```

### 24b: Loyalty toggle (owner, Settings → Punch cards)

```mermaid
flowchart TD
  A["Owner switches Loyalty on/off"] --> B{"Current plan"}
  B -- Free --> B1["plan_limit: 'Punch cards come with Founding Partner or Loyalty'"]
  B -- "Founding Partner (year 1)" --> C{"On or off?"}
  C -- On --> C1["Cards restored now · year-2 price includes Loyalty"]
  C -- Off --> C2["Cards frozen now · 'Reward ready' cards redeemable for 30 days · year-2 price drops (no Loyalty), no refund"]
  B -- Pro --> D{"On or off?"}
  D -- On --> D1["Cards active now · Loyalty invoiced now, pro rata (always_invoice), 30% off if a former Founding Partner"]
  D -- Off --> D2["Cards frozen now · 'Reward ready' cards redeemable for 30 days · Loyalty removed at renewal, no refund (proration none)"]
  C1 & C2 & D1 & D2 --> E["Show price change + date it applies · audit log"]
  E --> F["Students: frozen cards greyed out 'Paused by {business} – stamps kept 12 months'"]
  E --> F2["Cards that were 'Reward ready': reward_grace_until = now + 30 days, staff can still redeem, no new stamps"]
  F2 --> F3{"Redeemed within 30 days?"}
  F3 -- Yes --> F4["Reward given, card completed"]
  F3 -- No --> F
  F --> G{"Switched back on within 12 months?"}
  G -- Yes --> G1["Cards restored to previous state, grace cleared"]
  G -- No --> G2["Frozen cards expire"]
  Z["Owner closes the business account"] --> Z1["All stamps and unclaimed rewards expire immediately, including cards in their 30-day grace · offers ended · staff devices revoked · discount ends"]
```

**Edge cases:**

* **Toggling on and off repeatedly:** each action is idempotent. The card state follows the latest switch, and Stripe only reads the state at the 8-day sync.
* **Stripe is down when toggling:** cards change straight away. The Stripe update is retried by the nightly sync.
* **Free plan with several locations after downgrading:** extra branches stay listed, but their offers are paused. Only 1 live offer is allowed.
* **Location added mid-term on Pro:** invoiced immediately, pro rata (`proration_behavior: 'always_invoice'`). **Location removed:** `proration_behavior: 'none'`, no cash refund, lower price at the next renewal, and the slot can be reassigned until then (D31, BP-106).
* **"Reward ready" grace:** a card that was "Reward ready" when Loyalty went off can still be redeemed by staff scan until `reward_grace_until` (30 days, `loyalty.reward_honour_days`). No new stamps can be added. The server checks the date (BA-13).
* **Business closes its account:** stamps and unclaimed rewards expire immediately, even if a 30-day grace was running (D31). The lifetime discount ends permanently (D30).
* **Lifetime discount:** 30% off the prevailing UK standard list prices (Pro, extra locations, Loyalty) for as long as the business stays continuously on a paid plan, including the 14-day retry window. Downgrade to Free, closure, or non-payment after the retries ends it for good (D30).
* ⚠️ **Auto-renewal notices** must meet UK subscription rules (DMCC Act 2024). Have a solicitor check them before September 2028.

**Links:** F24 · BP-63–67, 100, 101, 106 · BA-13 · D30, D31, D33 · API §10.3–10.4

---

## Flow 25: Partner applies → earnings → payout

**What it's for:** societies and ambassadors bring in verified students and are paid only from city revenue. 🟢 Application, codes, earning rules, appeals and the monthly CSV statement are built for launch. The partner dashboard is ⏩ P1b.
**Who:** partner (18 or over), student, admin (finance or super admin), and cron jobs.

```mermaid
flowchart TD
  A["Partner signs in (email code) → /partner/apply"] --> B["Form: name, type, university, requested code, reach, confirm 18 or over, partner terms, CAPTCHA"]
  B --> B0{"18+ confirmed?"}
  B0 -- No --> B1["Blocked: partners must be 18 or over (checked on the server)"]
  B0 -- Yes --> C["Status: Applied"]
  C --> D{"Admin decision"}
  D -- Reject --> D1["Email with reason"]
  D -- "Approve (code taken?)" --> E{"Code free?"}
  E -- No --> E1["partner_code_taken → admin sets another"] --> E
  E -- Yes --> F["Active: code BATHSKI, link stuco.app/r/bathski, QR · kit and terms require a prominent Ad label upfront"]

  F --> G["Student signs up via link (?ref=, no cookie) or types code<br/>invalid code never blocks sign-up (partner_applied: false)"]
  G --> G1["No code recorded? Student may add one once,<br/>within 7 days of sign-up (referral-attach)"]
  G --> H
  G1 --> H["Referral recorded once (referral_recorded_at)<br/>a recorded code can never be changed (D38a)"]
  H --> I{"Student verifies?"}
  I -- No --> I1["No earning (members never earn)"]
  I -- Yes --> J["5p pending (hold 14 days) + check bonus at 100 (£5) / 500 (£20)"]
  J --> K{"First redemption?"}
  K -- "Yes, within 12 months of sign-up (before or after verifying)" --> L["5p pending"]
  K -- "Only after 12 months" --> K1["No second 5p"]
  K -- "Undone by staff" --> L1["Unpaid 5p withdrawn"]

  J & L --> M["Daily hold release after 14 days"]
  M --> N{"Checks"}
  N -- "Fraud flag" --> N1["Held: fraud review (admin)"]
  N -- "City budget left (30% of revenue)" --> N2["Available"]
  N -- "Budget used up" --> N3["Held: budget → queued, retried daily, statement shows budget not funded"]
  N3 --> N4{"Paid within 12 months of hold_until?"}
  N4 -- Yes --> N2
  N4 -- No --> N5["Nightly 04:30 job (INF-48, P1b): expired_converted · cash eligibility ends · partner flagged for priority non-cash reward"]

  N1 --> AP{"Held, rejected or suspended: partner appeals within 14 days?"}
  AP -- Yes --> AP1["Fresh review against the D47 checklist, recorded in audit_log ·<br/>rejection over £20 needs a second reviewer · written reply within 10 working days"]
  AP1 -- Overturned --> N2
  AP1 -- "Not overturned" --> AP2["Decision stands"]

  N2 --> O["1st of month: total ≥ £10 → payout Due"]
  O --> P["Admin exports CSV (finance only, audited) → pays by bank/PayPal/SU"]
  P --> Q["Mark paid with reference → earnings Paid"]
  Q --> R["Statement email to partner (monthly CSV, shows whether the budget is funded)"]

  H -.-> DC["Nightly 04:15 job: once both 5p milestones settle past the hold with no fraud flag, or 12 months after sign-up, the student-partner link is cleared · counts, bonuses and payout records kept"]
```

**How it ends:**

* **Success:** the partner receives monthly payouts with a statement.
* **Failure:** earnings stay held, for fraud review or because the city budget has run out. Budget-queued cash earnings still unpaid 12 months after `hold_until` lose cash eligibility (`expired_converted`) and convert to priority non-cash reward eligibility (D39). Rejected earnings are shown with the reason, and the partner can appeal within 14 days (PTR-15).

**Edge cases:**

* **A student redeems before verifying:** both 5p halves are paid when they verify, as long as the first redemption was within 12 months of sign-up.
* **First redemption more than 12 months after sign-up:** no second 5p (D36, D38a).
* **Under 18:** can't become a partner of any kind, cash or non-cash (D36, PTR-14). The check happens on the server when the application is submitted.
* **Advertising disclosure:** the partner terms and kit require a prominent "Ad" or "#ad" at the start of every post. "Partner of STUCO" on its own isn't enough (PTR-14). Partner templates never include alcohol or other 18+ offers (D60).
* **Referral link decoupling** (D38a, INF-47): a nightly job (04:15 UTC) clears `referrals.user_id` and `profiles.partner_id` once both 5p milestones have settled past the 14-day hold with no fraud flag, or 12 months after sign-up, whichever comes first. Aggregate counts, bonuses and the 6-year payout records stay intact.
* **Budget queue expiry** (D39, INF-48, **P1b**): a nightly job (04:30 UTC) moves budget-held earnings still unpaid 12 months after `hold_until` to `expired_converted` and flags the partner for a priority non-cash reward. Nothing can expire until about 12.5 months after launch. The SQL job from Stage C is already scheduled; whether it stays scheduled or is gated by a flag is OQ-SCOPE-23.
* **Referral code added later** (D38a): an invalid code never blocks sign-up (`partner_applied: false`). A student with no recorded referral may add a code **once, within 7 days of sign-up**, only while `referral_recorded_at` is null (`referral-attach`, Stage G). A recorded code can never be changed.
* **Appeals** (D38, D47): held or rejected earnings and suspensions can be appealed within 14 days. With one admin at launch, the founder is notified by email and reviews each appeal fresh against the written checklist, recorded in `audit_log`; partner earning rejections over £20 need a second reviewer (the deputy). The ADM-74 screen is P1b.
* **Payout details missing:** the payout stays Due, and the partner is asked to add bank, PayPal or Students' Union details. These are stored encrypted, and only the last 4 digits are ever shown.
* **Spike in sign-ups (more than 50 an hour):** that hour's referrals are flagged and their earnings held.
* **A society that has to be paid through its Students' Union:** use the `students_union` payout method. ⚠️ Check each union's rules first.
* **Partner suspended:** pending earnings are reviewed. Fraud means they're rejected. Otherwise they're paid at the next run. The partner can appeal the suspension or rejection within 14 days (D38, PTR-15).

**Links:** F14 · STU-05 · PTR-01–04, 12–15 · ADM-48–52, 74 · INF-34, 35, 47, 48 · D36–D39, D38a, D47, D60 · API §12

---

## Flow 26: Account deletion

**What it's for:** meeting the App Store requirement and UK GDPR, with a 7-day window to change your mind. 🟢
**Who:** student or member. Admins handle requests that come in by email.
**Starts from:** Settings → Delete account (app or web), or an email to support.

```mermaid
flowchart TD
  A["Settings → Delete account"] --> B["Explain: what's deleted, what's kept anonymously, 7-day cancel window"]
  B --> C["Re-authenticate (fresh login < 5 min: Apple / Google / email code)"]
  C --> D{"Re-auth OK?"}
  D -- No --> D1["Stay on screen, retry"]
  D -- Yes --> E{"Last owner of an active business or partner lead?"}
  E -- Yes --> E1["Blocked: 'Transfer ownership or close the business first'"]
  E -- No --> F["Optional reason → Confirm"]
  F --> G["status = pending deletion · hidden at once · all devices signed out · QR secrets deleted"]
  G --> H["Email: 'Deletion scheduled – log in within 7 days to cancel'"]
  H --> I{"Logs in within 7 days?"}
  I -- Yes --> I1["'Cancel deletion?' → account restored (active)"]
  I -- No --> J["Day 7: finalise job"]
  J --> K["Blank report comments and student case messages · delete report photos · remove waitlist/leads/affiliate links · deletion ledger entry"]
  K --> L["Delete person in PostHog (by analytics_id) / Sentry · delete auth user"]
  L --> M["Cascade: profile, devices, verifications, favourites, inbox deleted · redemptions and punch cards kept but unlinked"]
  M --> N["All copies gone within 30 days (backups rotate)"]
```

**How it ends:**

* **Success:** the account is gone after 7 days. Businesses' statistics stay correct because redemptions are kept but no longer linked to the person.
* **Cancelled:** everything is restored exactly as it was, including tier, stamps and verification.

**Edge cases:**

* **The user also owns a business (same login):** deleting the auth user would cascade through `business_users` and `team_members` and could leave the business with no owner, so the request is blocked with `last_owner` ("Transfer ownership or close the business first"). The check runs when deletion is prepared and requested (`private.assert_not_last_owner`, migrations 0016 and 0017), and the day-7 finalise job skips anyone who has become the last owner in the meantime (`private.is_last_owner`, migration 0015).
* **Open case as reporter:** the case continues. The student's comments are blanked, and the business never had their contact details anyway.
* **Partner referral:** the student's link to the partner is removed (if the nightly D38a job hasn't already cleared it). Earnings already made stay with the partner.
* **Restored from backup later:** the deletion ledger re-deletes the account (runbook step).
* **Request by email:** an admin checks identity, then triggers the same flow (admin variant of `account-delete`).
* **Partner-only account** (a partner-portal user with no student profile or business): `account-delete` does not apply. In P1 the founder deletes it by hand from an email request after checking identity: `svc_erase_partner_account` removes the partner's personal data and bank details (refused while a payout is due), then the Auth user is deleted in the dashboard. Payout and earnings records stay for 6 years. Self-service partner deletion is **P1b** (D79; [runbook](../runbooks/partner-account-deletion.md)).
* **Data export wanted first:** offer "Download your data" on the explanation screen. This is admin-run on request at launch (`data-export` admin mode, Stage G); self-service export is P1b.

**Links:** F21, F30 · STU-22 · INF-20 · PTR-16 · D05, D38a, D50, D79 · API §4.9 · migrations 0015, 0016, 0017

---

## Flow 27: Waitlist and suggest a business

**What it's for:** capturing demand in cities STUCO hasn't launched in, and gathering leads for businesses. 🟢 **IN** at launch (scope v2: STU-36, STU-37, ADM-29, ADM-33). Both buttons work in the app (and on the web) through the guest-capable `waitlist-join` Edge Function (Stage G). The launch-alert email needs an **explicit, unticked opt-in**, and every opt-in is logged in `consent_records`. The earlier web-form-and-spreadsheet workaround is no longer the launch plan.
**Who:** guests and signed-in users. Admin handles the leads.
**Starts from:** the empty Discover or map state (fewer than 5 live offers within 10 km), the city picker, or the Settings menu.

```mermaid
flowchart TD
  A["Feed or map: < 5 live offers within 10 km"] --> B["'STUCO is coming to {city}' card"]
  B --> C{"User choice"}

  C -- "Join waitlist" --> D{"Signed in?"}
  D -- Yes --> W
  D -- No --> F["Enter email + CAPTCHA (edge function)"]
  F --> W["Unticked box: 'Email me once when STUCO launches in {city}'"]
  W --> E["Save waitlist: user or email + city name (no coordinates)"]
  E --> W1{"Box ticked?"}
  W1 -- No --> W2["No launch-alert consent: saved, never emailed"]
  W1 -- Yes --> W3["Then log consent: consent_records row (document waitlist, waitlist_id), guests and signed-in users alike"]
  E --> G{"Already on list for this city?"}
  G -- Yes --> G1["'You're already on the list'"]
  G -- No --> G2["'We'll tell you when {city} launches'"]

  C -- "Suggest a business" --> H["Search business (Google Places) or type name"]
  H --> I["Optional: why you love it"]
  I --> J["Save lead: source = student suggestion, stage = New"]
  J --> K["'Thanks – we'll get in touch with them'"]

  J --> L["Admin leads list: New → Contacted → Interested → Signed → Live"]
  L --> M{"Business signs up?"}
  M -- Yes --> M1["Lead linked to business, stage Live"]
  M -- No --> M2["Stage Lost with note"]

  E --> N["City set to Live by admin"]
  N --> O["Email everyone on that city's waitlist with a logged waitlist consent (once), mark notified"]
```

**How it ends:**

* **Success:** the user is on the waitlist or has suggested a business, and the leads list grows.
* **Failure:** duplicates get a friendly message. If Places is unavailable, they type the name by hand.

**Edge cases:**

* **Many people suggest the same business:** match on the Google place ID and increase a count on one lead, rather than creating duplicates.
* **City name typed differently** ("bath", "Bath, UK"): the city picker suggests known cities first, and unmatched names are cleaned up by an admin.
* **Guest gives an email, signs up later with the same email:** link the waitlist entry to the new account.
* **Launch email:** needs explicit consent. The box is unticked by default and is not needed to join the waitlist. Ticking it is logged as consent under PECR and UK GDPR Art. 6(1)(a): every opt-in or withdrawal, for email-only guests and signed-in users alike, is a `consent_records` row with document `waitlist` and the `waitlist_id` of the entry, so the entry (new or existing) is saved first and the consent row written after it. The email is sent once, only to people with that consent, with no other marketing included, and every email has an unsubscribe link that withdraws the consent.
* **Coordinates:** never stored. Only the city name.
* **Retention (D78):** an unconverted guest entry is deleted **90 days after the city it asked for launches**, unless the guest explicitly opted in to general STUCO updates (then until they unsubscribe). A daily job applies it. An entry for a city we do not serve, or for a city with no launch date, is deleted 365 days after sign-up (OQ-LEG-14), with the same general-updates exception.

**Links:** F29 · STU-36, 37 · ADM-29, 33 · D51, D78 · OQ-LEG-09, OQ-GAP-18, OQ-LEG-13 (closed)

---

## Batch 3 summary

| # | Flow | Bath Lite | Gaps found |
| ----- | ----- | ----- | ----- |
| 21 | Admin moderation | 🟢 IN | Restore button IN (ADM-07, scope v2) |
| 22 | Move or merge a branch | ⏩ P1b (manual at launch: deactivate and recreate) | Founding Partner place rule decided (D67) |
| 23 | Founding Partner checkout | 🟢 IN (Checkout Session + `fp_reservations`, ADR-018) | The reservation stops the last places being sold twice. Year 1 is a one-off payment anchored to `launch_at`; schedule starts at `launch_at + 12 months`. Refund window D28; refund tool (BP-105, ADM-75) P1b, manual Stripe refund at launch |
| 24 | Renewal and Loyalty toggle | ⏩ P1b (before Sept 2028) | DMCC Act renewal notices: solicitor check. 30-day "Reward ready" grace and closure expiry (D31, BA-13) |
| 25 | Partner → earnings → payout | 🟢 IN (CSV statements) | Students' Union payment rules: verify. 18+ gate, appeals and the decoupling job are IN (PTR-14, PTR-15, INF-47); budget-expiry job P1b (INF-48, OQ-SCOPE-23) |
| 26 | Account deletion | 🟢 IN | Last-owner block (`last_owner`) now in migrations 0015–0017 |
| 27 | Waitlist and suggest a business | 🟢 IN (in app) | Duplicate suggestions merge by place ID. Launch email needs an unticked opt-in logged as `waitlist` consent |
