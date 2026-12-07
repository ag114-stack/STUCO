# F31: Security and fraud prevention

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F31.

**PRQ:** STU-03, 82 · BP-15, 16 · INF-01–06, 35, 44, 45 · ADM-63, 64

* **Sessions:** short-lived sessions that refresh automatically. Each business can only ever see its own data.
* **Codes:** QR codes are signed by the server and expire. Staff devices can be revoked.
* **Abuse limits:**
  * Login codes expire after 10 min. 5 wrong attempts lock login for 15 min.
  * CAPTCHA on public forms
  * Phone and device limits (D06, D07). The sign-up phone check uses a salted installation hash, deleted after 31 days (D50)
  * Flags for emulators and modified (rooted or jailbroken) phones
  * Flags for unusual partner, stamp and redemption activity
  * Flags for swipes where the location wasn't confirmed
* **Account linking:** only accounts with a verified email are linked.
* **Admins:** two-step login and a log of every action.
* **Before launch:** a security test against the OWASP Top 10, and all passwords and keys kept in a secrets manager.
