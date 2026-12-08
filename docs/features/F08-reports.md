# F08: Reports and resolution

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F08.

**PRQ:** STU-58–60 · BP-44–46, 104 · BA-22 · ADM-18–23, 74

**Students:**

* Can report from a deal, branch page, history entry or error message. They choose a reason and can add a comment and a photo.
* The app attaches details automatically: offer, branch, time, the last redemption attempt, and the app version.
* **"Store wouldn't accept this"** takes 2 taps, is high priority, and shows a "How STUCO works" card the student can show to staff.
* Students follow their reports under **My reports**.

**STUCO admins:**

* Each report becomes a case. Similar reports are grouped together.
* Response targets are in D48.
* Admins can message both the student and the business.
* Actions available: edit the offer · pause it · warn the business · give a strike · suspend the business · give the student the offer again.
* The student sees the outcome.

**Businesses:**

* Reports arrive in an **Issues inbox**. Managers only see their own branches.
* The business sees the student's first name and the time, never their contact details.
* They must reply within 48 h. Reminders go out at 24 h and 44 h. If they don't reply, the case escalates to an admin.

**Strikes:** see D47. Strikes affect the business's quality standing.

**Appeals (D47, BP-104, ADM-74):**

* A business can appeal an **upheld report, a strike or an automatic pause** within **14 days** of the decision, from the case in the Issues inbox (portal or app). It explains its reasons in writing.
* The server enforces the 14-day window. After it, the **Appeal** button is replaced by "Appeal window closed".
* A human reviews every appeal, **a different admin from the one who made the original decision where possible**.
* The business gets a **reasoned written reply within 10 working days**. If the appeal succeeds, the strike is removed or the offer is unpaused, and the quality standing is recalculated.
* Partner appeals work the same way (F14, PTR-15).

**Track:** report_submitted, case_resolved (outcome), business_response_time, strike_issued, appeal_submitted (subject_type), appeal_decided (outcome)

## Build status (Stage F, 2026-12-08)

The backend is built; the app, portal and admin screens are not.

* **`report-create`:** creates or groups a case (10 per day per student). An unknown business → `not_found`.
* **`appeal-submit`:** a business appeals an upheld case, strike or auto-pause, or a partner appeals a held earning or suspension.
  * `decision_at` is read on the server, and the 14-day window is enforced in SQL (`appeal_window_closed`).
  * Only one appeal per subject can be open at a time (`appeal_exists`).
  * The reply is due 10 working days later, counted in Europe/London.
  * The rate limit is provisional (OQ-GAP-62).
* **`appeal-decide`** (admin, aal2): records the written reply. An overturned appeal reverses the strike or pause and recalculates the quality standing (`admin_revoke_strike`, `private.recompute_quality_standing`).
* **Deadline reminders (BP-45):** the SQL job already queues them, and `notify` now delivers them. Whether they run at launch is open (OQ-SCOPE-18).
* **Not built yet (Stage G):** the business Issues inbox read (`get_business_cases`).
