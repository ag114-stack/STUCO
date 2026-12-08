# F11: Business app and scanning

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F11.

**PRQ:** BA-01–32

**Tabs:**

* **Owners and managers:** Scan · Offers (with ＋ Create) · Issues · Stats · More. The branch switcher only appears for people with access to more than one branch.
* **Staff:** **scan only** (D63): scan, stamp, today's activity, training mode and help. Staff never pause, edit or end offers and never see billing.

**Linking a staff device:**

1. Team → Add staff device → choose the branch → name the device.
2. A QR code appears. It changes every 60 s and can only be used once.
3. The staff member taps **"Join as staff"** on their device and scans it.
4. Devices can be removed instantly.

**Scanning:**

* **Offer QR (method B):** the screen shows the offer and the student's first name, tier and university. Staff tap **Confirm**, then see ✅.
* **ID QR:** shows the student's first name, tier and university (no photo, D04). It lists everything that student can use at this branch right now: offers and punch cards. Anything they can't use is greyed out with the reason. Staff tap **Redeem**, **+1/+2/+3 stamps** or **Redeem reward**, then see ✅.
* **Rewards after Loyalty is switched off:** a card that was already "Reward ready" can still be redeemed until its 30-day honour date (BA-13, D31). No stamps can be added. Rewards can't be redeemed at a closed business (F07).
* **Member code:** if the camera fails, a box for the typed member code (`K7P4Q-42X`) appears after 4 s. The app tidies the input (`canonicalBackupCode`) and the server parses it again; the suffix is accepted for the current 60 s window ±1 (D10, BA-07).
* **Offer QR codes** are accepted for the current 30 s window ±1 to allow for clock differences (about 90 s at most), and each code works once (BA-08).
* Undo is available within the owner's undo window.

**Error messages staff see:**

| Problem | Message |
| ----- | ----- |
| Code expired | "Code expired. Ask the customer to reopen it." |
| Already used | "Already used on [date] at [time]." |
| Cooldown | "Available again in 3 min." |
| Wrong tier | "This offer is for verified students only." |
| Outside valid times | "Valid Mon–Thu 14:00–17:00." |
| Sold out or limit reached | "All gone at this branch." |
| Not the first visit | "This customer has already used their first-visit offer." |
| Device removed | "This device has been removed. Ask your manager." |

**Training mode (BA-18, IN at launch):** a test QR code staff can practise on. Test scans are never counted.

**Quick changes (BA-20, IN at launch):** owners can pause, resume or end offers on any branch, managers on their own branches. Staff never can.

**Issues inbox (BA-22, IN at launch):** owners and managers read and reply to cases for their branches (F08).

**Analytics opt-in (BA-32):** owners and managers have an App analytics toggle, **Off by default**, logged in `consent_records`. **Staff devices never send analytics** (D59).

## Build status (Stage F, 2026-12-08)

The backend is built; the Business app screens are not.

* **Staff devices:** `device-link-create` (owner, QR code valid 60 s and single use, refresh capped per screen opening), `device-link-claim` (the new phone's anonymous session) and `device-revoke` (instant).
* **`scan`:** rewritten scan order (API Part 1 §6.3, ADR-016, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) rule 8):
  * the scanner is checked before any code is read;
  * a forged token gets `qr_invalid`, and `device_revoked` only after a valid MAC;
  * a typed backup code is single use and capped per scanner (5 per minute) and per student (10 per minute);
  * the badge shows first name, tier and university only (D04);
  * the session lists offers with their block reasons, cards, and the frozen Reward-ready cards still honoured (D31).
* **`scan-action`:** redeem, stamps (+1/+2/+3 up to the business maximum) and reward redemption. A double tap replays the stored result. The idempotency store keeps no student details.
* **Retries:** the Business app should send an `Idempotency-Key` with every scan, so a typed backup code survives a dropped connection.
* **Not built yet (Stage G):** `undo`, `stamp-correct` and the staff "Today" list (`get_device_today`).
