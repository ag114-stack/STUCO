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

## Build status (Stage F, 2026-12-08)

Built (NTF-03).

* **`notify`** is the only caller of Resend and Expo Push; ESLint blocks any other import.
  * It claims queued rows without overlap and reclaims rows left by a crashed run.
  * It applies the kill switch, type, feature-flag, preference, marketing-consent, quiet-hours and limit checks (`svc_check_message`), and skips suppressed email addresses.
  * It sends the email, then the inbox row, then push (P2, best effort).
  * It blanks the payloads of `verify.code` and `team.invite` once they are final.
* **New types:** `0021` seeds `business.closed` and `admin.privacy_complaint_ack_due`. Invites use `team.invite`, the seeded name for the spec's `business.invite`.
* **Scheduled work:** `cron-dispatch` runs the jobs that need Stripe, Auth, Storage or PostHog, and writes a heartbeat for each run.
* **Not built yet (Stage G):** `resend-webhook` (bounces and complaints), `mark_all_notifications_read`.
