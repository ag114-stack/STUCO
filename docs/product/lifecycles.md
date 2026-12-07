# Status lifecycles

> Source: STUCO Feature Specification v3.0 / PRQ v10 — §0.6.

## 0.6 Status lifecycles

* **Tier:** Member → Verified Student → Alumni. Alumni or Members can become Verified Students again by re-verifying.
* **Verification:** Pending → Verified → Expired. Or Pending → Rejected → Pending (if they try again).
* **Offers, punch cards and events:**
  * Draft → (Awaiting owner, if owner approval is on) → Pending review → **Scheduled** (start time in the future) → Live → Ended
  * Live can also become **Sold out** (quantity reached), Paused, or move back to Pending review.
  * Changes requested → resubmit. Rejected (policy breaches only) → resubmit. Any status → Archived.
  * "Edited by STUCO" is a label, not a status. Changes to text or images on live content wait for review while the current version stays live.
* **Punch card:** Active → Reward ready → Completed (and a new card starts) · Active → Expired · Active → Frozen (Loyalty switched off) → Active
* **Case:** Received → Investigating → Waiting for the business or student → Resolved → Closed
* **Business account:** Pending → Approved ↔ Suspended · Pending → Rejected · plus an "Owner not confirmed" flag where relevant
* **Branch:** Pending → Active ↔ Deactivated · Active → Moved (to another business)
* **City:** Pre-launch → Live
* **Subscription:** Free ↔ Founding Partner (year 1) → Pro (± Loyalty) → Past due → Free
