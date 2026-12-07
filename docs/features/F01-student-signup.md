# F01: Student sign-up and login

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F01.

**Purpose:** Get students into the app in under 60 seconds.
**PRQ:** STU-01–07, 09, 70, 77, 78 · INF-16, 45

**Flow**

1. **Welcome screen** with three buttons: **Continue with Apple · Continue with Google · Continue with email**. A "Got a referral code?" link sits underneath. If the student arrived through a partner's link, the code is filled in automatically.
2. **Email only:** the student enters their email and gets a 6-digit code (can be resent after 60 s). Apple and Google skip this step.
3. **About you:** first name, last name and date of birth (filled in from Apple or Google where possible). Two checkboxes: accept the terms and privacy policy (required), and marketing emails (unticked by default).
4. **"Are you a student?"**
   * **"Yes, at university or college"** → step 6
   * **"No, not a student"** → step 5, then straight into the app
5. **Location:** a short explanation of why location helps, then **Allow** or **Choose my city instead**.
6. **Unlock student deals:** **Verify with your university email** or **Later**.
7. The **Discover** tab opens.

**Rules**

* Accounts with the same email are merged automatically. Users can link or unlink Apple and Google in Settings.
* If someone signs in with Apple's "Hide my email", the hidden address works for login. Their university email is collected separately when they verify.
* A referral code can only be added at sign-up.
* Sign-up resumes from the last completed step if the app is closed.
* Under 16: no account is created, and the app explains why.

**Edge cases**

* The email already has an account → they're simply logged in.
* The code email doesn't arrive → "Check your spam folder" + Resend + "Use a different email".
* Invalid referral code → shown as an error, but sign-up can continue.
* Apple or Google login fails → offer the email code instead.

**Track:** signup_started (method), code_verified, student_intent (yes/no), profile_completed, location_granted/denied, signup_completed, partner_code_applied
