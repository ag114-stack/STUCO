# Status lifecycles

> Source: STUCO Feature Specification v3.0 / PRQ v10 — §0.6. Amended 2026-12-07 (Stage C) for D28–D31, D38, D39, D47, D58 and D62.

## 0.6 Status lifecycles

* **Tier:** Member → Verified Student → Alumni. Alumni or Members can become Verified Students again by re-verifying.
* **Verification:** Pending → Verified → Expired. Or Pending → Rejected → Pending (if they try again).
* **Offers, punch cards and events:**
  * Draft → (Awaiting owner, if owner approval is on) → Pending review → **Scheduled** (start time in the future) → Live → Ended
  * Live can also become **Sold out** (quantity reached), Paused, or move back to Pending review.
  * Changes requested → resubmit. Rejected (policy breaches only) → resubmit. Any status → Archived.
  * "Edited by STUCO" is a label, not a status. Changes to text or images on live content wait for review while the current version stays live.
* **Punch card:**
  * Active → Reward ready → Completed (and a new card starts) · Active → Expired
  * Loyalty switched off while the business stays on STUCO: Active → Frozen → Active (if Loyalty is switched back on within 12 months) · Frozen → Expired (after 12 months)
  * Reward ready → Frozen with **reward grace**: staff can still redeem the reward until `reward_grace_until` (30 days) → Completed. No new stamps while frozen (D31)
  * Business account closed: every card that is not Completed → Expired immediately, including unclaimed rewards (D31)
* **Case:** Received → Investigating → Waiting for the business or student → Resolved → Closed
* **Appeal** (business: upheld report, strike or automatic pause; partner: held or rejected earnings, suspension): Submitted (within 14 days of the decision) → In review → Upheld or Overturned, with a reasoned written reply within 10 working days · Submitted or In review → Withdrawn (D38, D47)
* **Privacy complaint:** Received → Acknowledged (within 30 days; alert at day 21) → Investigating → Resolved (written outcome) → Closed (D58)
* **Business account:** Pending → Approved ↔ Suspended · Pending → Rejected · Approved → Closed (by the owner; stamps and unclaimed rewards expire immediately) · plus an "Owner not confirmed" flag where relevant: reminder at 60 days, then features may be restricted or the account suspended after admin review (D62)
* **Branch:** Pending → Active ↔ Deactivated · Active → Moved (to another business)
* **City:** Pre-launch → Live
* **Subscription:** Free ↔ Founding Partner (Year 1: 12 months from the city's published launch date) → Pro (± Loyalty) → Past due → Free
  * Founding Partner before launch → Refunded (launch delayed more than 60 days past the date published at payment; D28)
  * The 30% Founding Partner discount ends permanently on Free, account closure, or non-payment after the 14-day retries (D30)
* **Partner earning:** Pending → Held (14 days) → Available → Paid · Held or Pending → Rejected · Held (partner budget exhausted) → **Expired, converted** (`expired_converted`: still unpaid 12 months after `hold_until`, becomes priority non-cash reward eligibility; D39) · a partner can appeal Held or Rejected within 14 days (D38)
