# F02: Student status, verification and graduation

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F02.

**Purpose:** Keep student offers for real students, without ever blocking anyone else.
**PRQ:** STU-10–20, 79 · ADM-17, 35–37

**Verifying (university email):**

1. The student enters their university email.
2. If the domain is recognised, a code is sent. Entering it makes them a **Verified Student** straight away.
3. If the domain isn't recognised, they pick or type their university. This goes to an admin, and the student is told when it's approved.
4. If their login email is their university email, they're asked for a personal email as a backup, because university emails stop working after graduation.

**People who said "not a student":**

* They become Members and are **never asked to verify**.
* Student-only offers are hidden from them. A toggle in Settings shows them (they appear locked).
* **Settings → "I've started studying"** starts verification whenever they're ready.

**Student ID photo (P2 in the UK, required in India):** the student takes or uploads a photo. An admin checks it and sets the university and expiry date.

**Hometown (P1b):** asked once, at a natural moment: after their first redemption, before a holiday period, or when the app notices they're in another city.

**Yearly re-check (P1b):**

* Reminders 30, 7 and 1 day before verification expires, each with a one-tap code to their university email.
* If the email bounces, or they don't respond, they're asked to choose: **Re-verify** or **Continue as Alumni**.

**What each type of user can do:**

|  | Guest | Member | Verified Student | Alumni |
| ----- | ----- | ----- | ----- | ----- |
| See Everyone offers | Preview only | ✅ | ✅ | ✅ |
| See Students-only offers | ❌ | 🔒 shown locked (or hidden if they said "not a student") | ✅ | 🔒 |
| Punch cards | ❌ | ✅ | ✅ | ✅ |
| ID badge | — | Member | Student | Alumni |

**Rules:** one account per university email. Verification lasts 12 months (D02). ID photos are encrypted and can't be deleted by the student.

**Track:** verify_started, uni_verified, domain_requested, started_studying, tier_changed, hometown_set, alumni_chosen
