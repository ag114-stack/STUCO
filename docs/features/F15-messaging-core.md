# F15: Messaging core (built ready for notifications)

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F15.

**Purpose:** Send nothing unnecessary at launch, but build the system so notifications can be switched on later without redoing work.
**PRQ:** NTF-01–12, 19, 27, 39–41

**Sent at launch (D40):**

| Message | Channel |
| ----- | ----- |
| Login codes, verification result, report updates | Email + in-app inbox |
| Punch card "Reward ready", receipts, renewal reminders | In-app inbox (plus email for billing) |

**Built now, but switched off with feature switches:**

* The **central notification service**: every message passes through eligibility → audience → limits → priority → delivery → log
* The list of notification types
* Settings for each type
* Push device registration (only starts once push permission is introduced)
* Limits and quiet hours
* The emergency off switch

**Rules:**

* No push permission prompt at launch.
* The Settings screen shows account emails and the marketing opt-in now. Marketing notification types appear when they're switched on in P2 (F25).
