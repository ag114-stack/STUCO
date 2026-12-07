# F21: Student profile, settings and history

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F21.

**PRQ:** STU-08, 21, 22, 55, 56, 66, 69, 79, 82, 83

**Settings sections:**

* Profile: name, emails, hometown, interests
* **Linked logins:** Apple, Google, email
* **Student status:** verify, or "I've started studying"
* **Show student-only offers** (toggle)
* Email preferences
* **Privacy → App analytics** (toggle, **Off by default**, D59, STU-83): PostHog only starts once the student turns it on. Turning it off stops capture straight away. Each change is saved in `consent_records` (`analytics`)
* **Devices:** see active devices and sign out of any
* My reports · Help · Legal · Log out · Delete account

**Other:**

* **History:** every redemption and stamp, each with a "Report a problem" link.
* **Quick 👍/👎 after a redemption** (P1b). The server only accepts a rating from the student who made a **verified, non-reversed redemption**, and only **one rating per redemption**.
* **App store rating prompt:** after the 3rd redemption, at most once every 90 days.
* **Deleting an account:** see D05. If the student is also the **last confirmed owner of a STUCO business**, deletion is refused until they transfer ownership or close the business (F18). The server checks this.

**Track:** settings_changed, analytics_opt_in_changed (sent only when switched on; switching off is recorded in `consent_records` only, because capture stops immediately), redemption_feedback_given (rating), account_deletion_requested
