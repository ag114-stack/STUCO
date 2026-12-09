# F05: Digital ID, check methods and redemption

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F05.

**Purpose:** Fast, fraud-resistant redemption that also works for businesses that will never connect their tills to STUCO.
**PRQ:** STU-47–51, 72, 75, 80–82 · BP-27, 99 · BA-07, 08 · INF-02, 07, 43 · INT-01, 02
**Decisions:** D10, D11 (redemption methods, replaced by the founder decisions of 2026-12-08 §2.1), D12, D13, D75. Method mapping to the stored enum: [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md).

## The student's personal codes

| Code | What it contains | Used for |
| ----- | ----- | ----- |
| **ID QR + member code** (ID & Wallet tab) | The student only. The QR changes every 30 s. The typed **member code** looks like `K7P4Q-42X` (D10) | Punch cards · proving student status · staff scan where staff choose the offer |
| **Offer QR** (method B) | The student + the offer + the time. Changes every 30 s | One-tap staff scan for a specific offer |

Both are signed, so they can't be faked or reused. Both work offline. The screen brightness goes up automatically when a code is shown.

**Member code (D10):** 5 Crockford base32 characters, then a 3-character suffix that rotates every 60 s (`K7P4Q-42X`). The letters I, L, O and U are never used. The suffix is accepted for the current 60 s window ±1. Staff type it when the camera can't read a QR; the Business app tidies the input first (`canonicalBackupCode`) and the server parses it again (OQ-GAP-19, closed).

## How staff check an offer (the business chooses, D11)

Each business sets a default method, and each offer can override it (BP-27). The four settings are **`swipe`** (A), **`staff_scan`** (B), **`both`** (A+B, the **default and recommended** setting) and **`code`** (C, at the till or online).

| Setting | Student does | Staff do | Can it be shared? | Needs the Business app? |
| ----- | ----- | ----- | ----- | ----- |
| **A+B. Both** ⭐ default, recommended | Swipes at the branch, **or** shows a code for staff to scan | Look at the live confirmation screen, or scan as in B | ❌ No | Only for scans |
| **A. Swipe: staff look at the screen** | Swipes at the branch | Look at the **live confirmation screen** | ❌ No: personal, live, one use, location-checked | **No** |
| **B. Staff scan** | Taps Redeem, which shows the **Offer QR**; or shows the ID QR or reads out the member code | Scan the Offer QR (offer already selected, tap **Confirm**), or scan the ID QR or type the member code and pick the offer | ❌ No: personal, linked to the offer, changes every 30 s | Yes |
| **C. Code** (till) | Taps **Show code** | Type the business's own code into their till | ⚠️ **Yes**, it's the same for everyone | No |
| Online (C) | Taps **Go to site** or **Get code** | — | Depends on the brand | No |

* For **B** and **A+B**, all three staff routes work: the **ID QR** (staff select the offer), the **Offer QR** (offer pre-selected) and the typed **member code**.
* An offer set to **`staff_scan` only** refuses a swipe with **`swipe_not_allowed`**; the app then shows the student the staff-scan route.
* The portal suggests **staff scan only** for high-value offers (BP-99).
* Whether `swipe` only (A) also refuses staff scans, and how the four settings map onto the stored values, is open (OQ-GAP-82; [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)).

## The confirmation screen (swipe and staff scan)

* Animated tick, the offer name, the branch, the student's first name and tier badge
* A **live clock with the seconds ticking**
* A **4-digit one-time code** that staff can write down if they want a record
* It stays on screen until the student closes it

## Rules

* **Swipe (A, A+B):** only works within the branch's radius (D12). If the phone can't confirm its location, the screen shows **amber "Location not confirmed"**. That redemption is flagged, and staff decide whether to accept it (D13). Businesses can switch this off.
* **How the server decides the location result:** **confirmed** if the phone's accuracy is 50 m or better, the location isn't mocked, and the distance is within the radius plus the accuracy (allowance capped at 20 m). Otherwise **not confirmed** (amber) if the distance is within the radius plus the accuracy (allowance capped at 200 m; unknown accuracy counts as 200 m). Otherwise **too far**. Example: 15 m radius, 36 m away at 25 m accuracy → not confirmed (beyond 35 m, but within 40 m).
* **Mocked location (D75):** a mocked or simulated location is a **fraud signal only, never a block**. It can stop a result counting as confirmed, and it is flagged for review, but it never refuses the redemption by itself.
* **Online offers:** the affiliate disclosure sits directly above **Go to site** / **Get code** (D61, F16).
* **Method C:** the code is only shown to students who are allowed the offer (verified students for Students-only offers). The business can choose to show the code **only at the branch**. **Each time the code is shown, it counts as a redemption** for quantity limits and "how often" limits, because STUCO can't see whether the till actually used it.
* **If a business picks method C for a Students-only offer**, it sees a warning: *"Codes can be shared. We recommend Swipe."*
* **High-value offers:** the portal suggests **staff scan only** (B), so every redemption is scanned by staff (BP-99).
* **Proving student status:** businesses with their own student discount can just look at the live ID screen or scan the ID QR. No STUCO offer is needed.
* **Account sharing:** a verified account works on max 2 devices (D07). Unusual patterns are flagged, such as redemptions in two cities within an hour.
* **Every check happens on the server,** and each redemption is counted only once.

## The "You're here" card

When a student opens the app at a branch, the top of Discover shows **"You're at Costa · Milsom St"**, with that branch's offers and their punch card progress. They can swipe to redeem straight from this card.

**Later:** a home screen widget (P2). Alerts when near a branch the student follows (P3, off by default).

## Edge cases

* Too far from the branch → "You need to be at [branch]".
* No internet → the ID still works, and the app suggests showing the ID or using a code.
* Staff refuse the offer → **"Store wouldn't accept this"** (F08).

**Track:** id_opened, redeem_tapped, swipe_completed (location_confirmed), offer_qr_scanned, code_revealed, url_clicked, redemption_failed (reason)

## Build status (Stage F, 2026-12-08)

The backend is built ([ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)); the student app screens are not.

* **Digital ID:** `device-register` issues the per-device QR secret (D07 device limit enforced in SQL), and `@stuco/core/qr` builds the ID QR, Offer QR and backup code offline (ADR-016).
* **Swipe (A):** `redeem-swipe` (API Part 2 §7.1). It rejects a fix older than 60 s (`location_stale`), records the raw sample only in `private.location_samples`, and lets `redeem_offer` decide eligibility, the geofence (D12, D13) and first-N atomically. It returns the 4-digit code and server time, amber when the location is unconfirmed.
* **Method B and ID scans:** `scan` and `scan-action` (F11).
* **Method C:** `reveal-code` (§7.3). A code already revealed is shown again without counting, after the same account, tier, live and location checks.
* **Kill switches:** `kill_swipe_redemption` and `kill_code_reveal` are seeded off. Switching one on stops that method with `feature_disabled`, so staff fall back to method B.
* **Retries:** a retried swipe or reveal returns the original code. A key reused for another offer → `idempotency_conflict`.
* **Refusal code (Stage G, `0022`):** a swipe on a `staff_scan`-only offer is refused with `swipe_not_allowed` (D74; `swipe_disabled` is retired). `offers.redemption_mode` (`swipe`, `staff_scan`, `both`, `code`; default `both`) is the source of truth, and `check_method` keeps the detail (ADR-019, OQ-GAP-82). The broadcasts that follow a redemption are sent by the Edge Function after the RPC has committed, never from SQL (D75).
* **Built in Stage G:** `affiliate-click` (online links, `kill_affiliate`; API Part 2 §7.4) and `undo` (§7.5).
