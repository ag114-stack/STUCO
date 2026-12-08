# F01: Student sign-up and login

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F01.

**Purpose:** Get students into the app in under 60 seconds.
**PRQ:** STU-01–07, 09, 70, 77, 78, 83 · INF-16, 45

**Flow**

1. **Welcome screen** with three buttons: **Continue with Apple · Continue with Google · Continue with email**. A "Got a referral code?" link sits underneath. If the student arrived through a partner's link, the code is filled in automatically:
   * **Web:** `stuco.app/r/{code}` takes the student straight into web sign-up, passing `?ref={code}` in the page address/session. **No persistent referral cookie is ever set** (D57), so there is no cookie fallback.
   * **App:** Play Install Referrer on Android; on iOS the landing page offers "Copy code & get the app" and first launch offers "Paste referral code" (ADR-014). Otherwise the student types the code into **"Got a referral code?"**.
   * Whenever a code is attached, a short **attribution notice** is shown before the account is created (e.g. "You're joining through BATHSKI's link. They may earn a small reward when you verify and first redeem.").
2. **Email only:** the student enters their email and gets a 6-digit code (can be resent after 60 s). Apple and Google skip this step.
3. **About you:** first name, last name and date of birth (filled in from Apple or Google where possible). Three checkboxes: accept the terms and privacy policy (required), marketing emails (unticked by default), and **"Help improve STUCO with app analytics"** (unticked by default, D59, STU-83).
4. **"Are you a student?"**
   * **"Yes, at university or college"** → step 6
   * **"No, not a student"** → step 5, then straight into the app
5. **Location:** a short explanation of why location helps, then **Allow** or **Choose my city instead**.
6. **Unlock student deals:** **Verify with your university email** or **Later**.
7. The **Discover** tab opens.

**Rules**

* Accounts with the same email are merged automatically. Users can link or unlink Apple and Google in Settings.
* If someone signs in with Apple's "Hide my email", the hidden address works for login. Their university email is collected separately when they verify.
* A student can only ever have **one** referral (D38a). An invalid code **never blocks sign-up**: the account is created with `partner_applied: false`. A student who signed up without a code can **add one later, once, within 7 days of sign-up**, and only while no referral is recorded (`referral_recorded_at` is empty), through `referral-attach` (Stage G). Once a code is recorded it can **never be changed**. The server decides, not the app.
* **App analytics are Off by default.** PostHog only starts after the student ticks the analytics box (or later turns on Settings → Privacy → App analytics, F21). The choice is saved in `consent_records` (`analytics`). PostHog only ever sees the random `analytics_id`, never the account ID (D59).
* Sign-up resumes from the last completed step if the app is closed.
* Under 16: no account is created, and the app explains why.

**Edge cases**

* The email already has an account → they're simply logged in.
* The code email doesn't arrive → "Check your spam folder" + Resend + "Use a different email".
* Invalid referral code → shown as an error, but sign-up continues without it (`partner_applied: false`); the student can add a valid code within 7 days.
* The `?ref=` page address is lost (e.g. the student opens the link in a different browser) → they can still type the code into "Got a referral code?" before the account is created.
* Apple or Google login fails → offer the email code instead.

**Track:** signup_started (method), code_verified, student_intent (yes/no), profile_completed, location_granted/denied, signup_completed, partner_code_applied (source: link/install_referrer/paste/manual), analytics_opt_in_changed (sent only once the student has opted in; nothing is captured before consent)
