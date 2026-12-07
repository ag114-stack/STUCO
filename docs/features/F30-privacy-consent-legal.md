# F30: Privacy, consent and legal

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F30.

**PRQ:** STU-07, 16, 22, 83 · BP-04, 23 · ADM-62, 73 · INF-17–23, 41, 46, 47 · PTR-14

* **Documents, each with a version number:** student terms, privacy policy, business terms, partner terms, cookie policy. If a document changes significantly, people are asked to accept it again.
* **Terms changes (D56):** material or adverse changes to the Student, Business and Partner terms get **30 days' advance notice** by email and in the in-app or portal inbox. Minor clarifications and urgent legal or security updates may apply immediately.
* **Consent records:** who accepted which version, and when. App analytics (`analytics`) and waitlist launch alerts (`waitlist`) are recorded there too.
* **Cookies (D57, strict opt-in):** only Strictly Necessary cookies load before consent. Preferences and Analytics are **Off by default**. The banner gives equal weight to **Accept all / Reject all / Customise**. There are **no marketing cookies and no persistent referral cookie**: partner links pass the code in the page address straight into web sign-up (F01). People are asked again every **12 months**, and a footer **"Cookie settings"** link lets them withdraw at any time.
* **App analytics (D59, STU-83):** PostHog EU is **strict opt-in, Off by default**, on web and mobile. It only starts after explicit consent (the unticked box at sign-up, Settings → Privacy → App analytics, or the cookie banner on the web). Turning it off stops capture immediately. PostHog only sees the random `analytics_id`, never the account ID.
* **Privacy complaints (D58, INF-46, ADM-73):** an accessible online form at `/legal/privacy-complaint`, plus a privacy email address, under s. 164A of the Data Protection Act 2018. Complaints are **acknowledged within 30 days** (admins get an alert on day 21), investigated without undue delay, and answered with a **written outcome**. Every complaint is logged in the admin register (F17). The wording is written for anyone aged 16 or over.
* **Referral decoupling (D38a, INF-47):** the link between a student and their referring partner is cleared automatically once both rewards have settled, or after 12 months at most (F14).
* **Partners (PTR-14):** every partner is 18 or over, and partner promotion must carry a prominent `Ad` / `#ad` label (F14).
* **Data export** within 30 days. **Deletion** as in D05. **Retention** as in D50 (including raw swipe GPS hard-capped at 24 h, the sign-up device hash at 31 days, privacy complaints 24 months after closure, and 6 years for billing and payout records).
* **Logins:** Apple and Google logins only share basic profile information.
* **Paperwork:** privacy impact assessments (DPIAs) for verification, location and partner tracking. Data processing agreements with every supplier.

**Track:** analytics_opt_in_changed (sent only when switched on), privacy_complaint_submitted and privacy_complaint_acknowledged (personless server events: no person, subject or text)
