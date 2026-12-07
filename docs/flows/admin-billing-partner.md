# Admin, billing, partner and account flows (21–27)

> Source: STUCO User Flows v1.0 — Batch 3.

Batch 3 covers the admin, money, partner and account flows. For each flow you get what it's for, where it starts, a Mermaid diagram, how it succeeds or fails, edge cases, and links to the specs. They are based on the API spec, the database design and the Bath Lite scope agreement.

**Labels used:**

* 🟢 **Bath Lite:** built for launch.
* ⏩ **LATER:** comes after launch, and the diagram notes the manual workaround.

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
  C --> D["Check: content, image, terms, audience, check method, automatic flags"]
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
* **Restoring an old version:** this creates a new version and never rewrites history. ⏩ The restore button comes later. Until then, the admin copies the old values back in using the edit tool.

**Links:** F12 · ADM-01–05, 07–09 · BP-38–40, 43 · API §11.1–11.2

---

## Flow 22: Admin move or merge a branch

**What it's for:** fixing a branch that signed up on its own when it belongs to an existing brand, or merging duplicate profiles. ⏩ This is LATER (ADM-70, P1b). At Bath's scale the founder handles these cases one by one using "add branch" and claim invites.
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
* **Founding Partner place:** if both businesses had one, the extra place is credited and returned to the city's count. ⚠️ Decide the rule for this before P1b.
* **Undo after new redemptions at the branch:** the undo keeps those new redemptions and only reverses the ownership change.

**Links:** F37 · ADM-69, 70 · API §11.5 · migration 0017 `branch_moves`

---

## Flow 23: Founding Partner checkout (detailed)

**What it's for:** selling the 50 Founding Partner places per city before launch, without ever overselling. 🟢 At launch this uses a Stripe Payment Link plus a webhook. The 30-minute place reservation and the conversion schedule for year 2 are added when the full checkout is built.
**Who:** the owner, or the acting owner (decision B4: the invoice goes to the business).
**Starts from:** the city launch page (`/bath`), step 7 of the sign-up wizard, or the portal's billing page.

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
  F -- Yes --> G["Create 30-min reservation, show price: £99 + £49 × extra locations (+VAT)"]
  G --> H["Stripe Checkout (card saved, VAT number optional, session expires with reservation)"]
  H --> I{"Outcome"}
  I -- "Pays" --> J["Redirect to success page: 'Activating…' (polls plan)"]
  I -- "Cancels / closes" --> K["Back to billing page, reservation lapses after 30 min"]
  I -- "Card declined / 3-D Secure fails" --> L["Stays in Stripe, retry or cancel"]
  L --> I

  J --> M["Webhook checkout.session.completed (signature checked, event stored once)"]
  M --> N["Reservation consumed · plan = Founding Partner · Loyalty on · 30% lifetime discount recorded"]
  N --> O["Create year-2 schedule: Pro + extra locations + Loyalty with 30% coupon"]
  O --> P["Badge on profile · punch cards unlocked · inbox + email 'Welcome, Founding Partner'"]
  P --> Q["Webhook invoice.paid → invoice with VAT saved, PDF available"]
  Q --> R["City counter 'X of 50 left' updates"]
```

**How it ends:**

* **Success:** Founding Partner is active within seconds, with the badge, punch cards and invoice in place.
* **Failure:** the place is never lost on the business's side. They either haven't paid, or the reservation runs out and the place goes back into the pool.

**Edge cases:**

* **Two businesses competing for the last place:** the city row is locked, so only one gets the reservation. The other sees `fp_sold_out`.
* **The webhook arrives after the redirect:** the success page shows "Activating…" and checks for up to 30 s, then says "Payment received – we'll email you when it's active." The webhook is always the source of truth.
* **The webhook fails:** Stripe retries it. Nightly reconciliation flags any mismatch.
* **A location is added after purchase:** £49 is charged pro rata straight away (decision B2).
* **The acting owner pays and the real owner takes over later:** the subscription stays with the business.
* **Student Guarantee missed:** year 1 is extended by 6 months (decision B3). Never a refund.
* ⏩ **Bath Lite note:** there's no reservation with a Payment Link, so the founder watches the place count by hand near 50. A script creates the year-2 schedules before September 2028.

**Links:** F13 · BP-56, 57, 60, 66, 69 · ADM-45 · D28, D29 · API §10.1–10.2

---

## Flow 24: Renewal and Loyalty toggle

**What it's for:** moving Founding Partners to Pro after year 1 (plus Loyalty if they use punch cards), and letting owners switch punch cards on or off at any time. ⏩ LATER (BP-100, BP-101). This must be live **before the first renewals in September 2028**.
**Who:** the owner, Stripe, and cron jobs.

### 24a: Renewal

```mermaid
flowchart TD
  A["Founding Partner year 1 running"] --> B["30 days before: inbox + email with new price (e.g. Pro + Loyalty £139.30 after 30% off)"]
  B --> C["7 days before: second reminder"]
  B & C --> D{"Owner action?"}
  D -- "Choose Free" --> E["billing-choose-free: cancel at period end, keeps everything until then"]
  E --> E1{"Changes mind before end?"}
  E1 -- Yes --> E2["billing-resume: year-2 schedule restored"] --> F
  E1 -- No --> X["Period ends → Free plan"]
  D -- "Nothing / toggles Loyalty / adds locations" --> F["8 days before: billing_phase_sync rebuilds year-2 items (Pro + extras + Loyalty if on)"]
  F --> G["Renewal day: Stripe invoices year 2"]
  G --> H{"Payment"}
  H -- Paid --> I["invoice.paid → plan = Pro (Loyalty from invoice items), reminders reset"]
  H -- Failed --> J["Past due · emails day 0, 3, 7, 14 · Stripe retries ~14 days"]
  J --> K{"Paid during retries?"}
  K -- Yes --> I
  K -- No --> L["subscription deleted → Free"]
  X & L --> M["Content over Free limit paused (never deleted), owner chooses which offer stays live"]
  M --> N["Punch cards frozen, stamps kept 12 months"]
```

### 24b: Loyalty toggle (owner, Settings → Punch cards)

```mermaid
flowchart TD
  A["Owner switches Loyalty on/off"] --> B{"Current plan"}
  B -- Free --> B1["plan_limit: 'Punch cards come with Founding Partner or Loyalty'"]
  B -- "Founding Partner (year 1)" --> C{"On or off?"}
  C -- On --> C1["Cards restored now · year-2 price includes Loyalty"]
  C -- Off --> C2["Cards frozen now · year-2 price drops (no Loyalty)"]
  B -- Pro --> D{"On or off?"}
  D -- On --> D1["Cards active now · £70 added from next renewal"]
  D -- Off --> D2["Cards frozen now · Loyalty removed at renewal, no refund"]
  C1 & C2 & D1 & D2 --> E["Show price change + date it applies · audit log"]
  E --> F["Students: frozen cards greyed out 'Paused by {business} – stamps kept 12 months'"]
  F --> G{"Switched back on within 12 months?"}
  G -- Yes --> G1["Cards restored to previous state"]
  G -- No --> G2["Frozen cards expire"]
```

**Edge cases:**

* **Toggling on and off repeatedly:** each action is idempotent. The card state follows the latest switch, and Stripe only reads the state at the 8-day sync.
* **Stripe is down when toggling:** cards change straight away. The Stripe update is retried by the nightly sync.
* **Free plan with several locations after downgrading:** extra branches stay listed, but their offers are paused. Only 1 live offer is allowed.
* ⚠️ **Auto-renewal notices** must meet UK subscription rules (DMCC Act 2024). Have a solicitor check them before September 2028.

**Links:** F24 · BP-63–67, 100, 101 · D30, D31, D33 · API §10.3–10.4

---

## Flow 25: Partner applies → earnings → payout

**What it's for:** societies and ambassadors bring in verified students and are paid only from city revenue. 🟢 Application, codes, earning rules and the monthly CSV statement are built for launch. The partner dashboard is ⏩ P1b.
**Who:** partner, student, admin (finance or super admin), and cron jobs.

```mermaid
flowchart TD
  A["Partner signs in (email code) → /partner/apply"] --> B["Form: name, type, university, requested code, reach, partner terms, CAPTCHA"]
  B --> C["Status: Applied"]
  C --> D{"Admin decision"}
  D -- Reject --> D1["Email with reason"]
  D -- "Approve (code taken?)" --> E{"Code free?"}
  E -- No --> E1["partner_code_taken → admin sets another"] --> E
  E -- Yes --> F["Active: code BATHSKI, link stuco.app/r/bathski, QR"]

  F --> G["Student signs up via link or types code"]
  G --> H["Referral saved permanently (one partner per student)"]
  H --> I{"Student verifies?"}
  I -- No --> I1["No earning (members never earn)"]
  I -- Yes --> J["5p pending (hold 14 days) + check bonus at 100 (£5) / 500 (£20)"]
  J --> K{"First redemption?"}
  K -- "Yes (before or after verifying)" --> L["5p pending"]
  K -- "Undone by staff" --> L1["Unpaid 5p withdrawn"]

  J & L --> M["Daily hold release after 14 days"]
  M --> N{"Checks"}
  N -- "Fraud flag" --> N1["Held: fraud review (admin)"]
  N -- "City budget left (30% of revenue)" --> N2["Available"]
  N -- "Budget used up" --> N3["Held: budget → retried daily, non-cash rewards continue"]

  N2 --> O["1st of month: total ≥ £10 → payout Due"]
  O --> P["Admin exports CSV (finance only, audited) → pays by bank/PayPal/SU"]
  P --> Q["Mark paid with reference → earnings Paid"]
  Q --> R["Statement email to partner (monthly CSV)"]
```

**How it ends:**

* **Success:** the partner receives monthly payouts with a statement.
* **Failure:** earnings stay held, for fraud review or because the city budget has run out. They're never lost. Rejected earnings are shown with the reason.

**Edge cases:**

* **A student redeems before verifying:** both 5p halves are paid when they verify.
* **Payout details missing:** the payout stays Due, and the partner is asked to add bank, PayPal or Students' Union details. These are stored encrypted, and only the last 4 digits are ever shown.
* **Spike in sign-ups (more than 50 an hour):** that hour's referrals are flagged and their earnings held.
* **A society that has to be paid through its Students' Union:** use the `students_union` payout method. ⚠️ Check each union's rules first.
* **Partner suspended:** pending earnings are reviewed. Fraud means they're rejected. Otherwise they're paid at the next run.

**Links:** F14 · PTR-01–04, 12, 13 · ADM-48–52 · INF-34, 35 · D36–D39 · API §12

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
  K --> L["Delete person in PostHog / Sentry · delete auth user"]
  L --> M["Cascade: profile, devices, verifications, favourites, inbox deleted · redemptions and punch cards kept but unlinked"]
  M --> N["All copies gone within 30 days (backups rotate)"]
```

**How it ends:**

* **Success:** the account is gone after 7 days. Businesses' statistics stay correct because redemptions are kept but no longer linked to the person.
* **Cancelled:** everything is restored exactly as it was, including tier, stamps and verification.

**Edge cases:**

* **The user also owns a business (same login):** this is a **gap in the DB design**. Deleting the auth user would cascade through `business_users` and `team_members` and could leave the business with no owner. The flow above blocks deletion with `last_owner`. ⚠️ Add this check to `account-delete` and to the finalise job.
* **Open case as reporter:** the case continues. The student's comments are blanked, and the business never had their contact details anyway.
* **Partner referral:** the student's link to the partner is removed. Earnings already made stay with the partner.
* **Restored from backup later:** the deletion ledger re-deletes the account (runbook step).
* **Request by email:** an admin checks identity, then triggers the same flow (admin variant of `account-delete`).
* **Data export wanted first:** offer "Download your data" on the explanation screen. ⏩ This is admin-run on request at launch.

**Links:** F21, F30 · STU-22 · INF-20 · D05, D50 · API §4.9 · migration 0016

---

## Flow 27: Waitlist and suggest a business

**What it's for:** capturing demand in cities STUCO hasn't launched in, and gathering leads for businesses. ⏩ LATER (STU-36, STU-37, ADM-29, ADM-33). **Bath Lite workaround:** both buttons open a simple web form, and the founder keeps a spreadsheet. The full flow is below so the screens can be designed now.
**Who:** guests and signed-in users. Admin handles the leads.
**Starts from:** the empty Discover or map state (fewer than 5 live offers within 10 km), the city picker, or the Settings menu.

```mermaid
flowchart TD
  A["Feed or map: < 5 live offers within 10 km"] --> B["'STUCO is coming to {city}' card"]
  B --> C{"User choice"}

  C -- "Join waitlist" --> D{"Signed in?"}
  D -- Yes --> E["Save waitlist: user + city name (no coordinates)"]
  D -- No --> F["Enter email + CAPTCHA (edge function)"]
  F --> E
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
  N --> O["Email everyone on that city's waitlist (once), mark notified"]
```

**How it ends:**

* **Success:** the user is on the waitlist or has suggested a business, and the leads list grows.
* **Failure:** duplicates get a friendly message. If Places is unavailable, they type the name by hand.

**Edge cases:**

* **Many people suggest the same business:** match on the Google place ID and increase a count on one lead, rather than creating duplicates.
* **City name typed differently** ("bath", "Bath, UK"): the city picker suggests known cities first, and unmatched names are cleaned up by an admin.
* **Guest gives an email, signs up later with the same email:** link the waitlist entry to the new account.
* **Launch email:** treated as a service the user asked for, so it's sent once, with no marketing included. ⚠️ Check the consent wording against PECR before sending.
* **Coordinates:** never stored. Only the city name.

**Links:** F29 · STU-36, 37 · ADM-29, 33 · D51

---

## Batch 3 summary

| # | Flow | Bath Lite | Gaps found |
| ----- | ----- | ----- | ----- |
| 21 | Admin moderation | 🟢 IN | Restore button LATER (edit tool workaround) |
| 22 | Move or merge a branch | ⏩ LATER (manual at launch) | Founding Partner place rule when both businesses had one: to decide |
| 23 | Founding Partner checkout | 🟢 IN (Payment Link version) | Bath Lite has no reservation, so the founder watches places near 50 |
| 24 | Renewal and Loyalty toggle | ⏩ LATER (before Sept 2028) | DMCC Act renewal notices: solicitor check |
| 25 | Partner → earnings → payout | 🟢 IN (CSV statements) | Students' Union payment rules: verify |
| 26 | Account deletion | 🟢 IN | **Block deletion if the user is the last owner (`last_owner`), not in the DB design yet** |
| 27 | Waitlist and suggest a business | ⏩ LATER (web form at launch) | Duplicate suggestions should merge by place ID |
