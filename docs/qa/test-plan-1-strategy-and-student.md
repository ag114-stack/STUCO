# Test plan 1: scope, strategy, environments and student app cases

> Source: STUCO P1 Test Plan and QA Pack v1.0, Part 1 of 4.

**Based on:** Feature Specification v3.0, PRQ v11 and the plan report, the Technical Architecture document, and the database design with its pgTAP tests.
**Who it's for:** the developer (automated tests), the UI/UX lead (manual QA and the beta) and the founder (go/no-go decision).

---

## 1. Scope

**Scope authority:** [bath-lite-scope.md](../product/bath-lite-scope.md) **v2** (founder decisions, 2026-12-08) is the Bath Lite scope agreement (OQ-SCOPE-01 closed). This pack tests **every PRQ v11.1 row marked P1 and Must** that v2 marks **IN**: **225 of the 423 rows** across the eight sheets (Phase exactly `P1`, Priority `Must`, counted from `docs/prq/*.csv` after the v11.1 phase moves; a further 4 Must rows with split phases, `P1 / P2` and `P1 / P3`, are tested for their P1 part). Each test case is labelled with its PRQ ID. A case whose PRQ row is not IN (P1b or OUT) is **kept and marked "Deferred"** in its Tier cell, never deleted (see the scope note in §6).

**Included:** P1 Must rows. P1 Should rows only when they sit on the redemption or payment path.
**Not included:** P1b, P2 and later features. These are behind feature flags, so the only check is that **each flag is off** in production (Part 3, INF-31).

**What matters most.** One developer, part-time, can't automate everything. Tests are prioritised by risk:

| Tier | Area | Why | Automation target |
| ----- | ----- | ----- | ----- |
| **T0: money and trust** | Redemption (methods A, B, C), QR tokens, stamps, limits and quantities, RLS, Stripe billing, account deletion | Fraud, lost money, data leaks, legal exposure | **Automated and required in CI.** Most of the database side already exists as pgTAP files 01–09 |
| **T1: core journeys** | Sign-up, verification, feed, deal page, business sign-up, Quick Create, moderation, reports | If these break, nobody can use STUCO | Automated end-to-end on the main path, manual for the edges |
| **T2: everything else** | Settings, help, static pages, marketing kit | Low risk | Manual checklist before each release |

---

## 2. Test strategy

### 2.1 Test layers

| Layer | Code | Tool | What it covers | Where it runs | Who writes it |
| ----- | ----- | ----- | ----- | ----- | ----- |
| Unit | **U** | Vitest | `packages/core`: QR encoding and HMAC, eligibility previews, countdowns, zod schemas, distance bands, analytics catalogue | CI on every PR | Developer |
| Database | **DB** | pgTAP (`supabase test db`) | RLS for each role, RPCs (`redeem_offer`, `add_stamps`, `undo_action`…), cron jobs, retention. **Files 00000–09 already exist**; Stage C adds `11_stage_c.test.sql` (geofence boundaries, reward grace, last-owner block, referral decoupling, budget expiry) | CI on PRs that touch `supabase/` | Developer |
| Integration | **I** | Vitest + local Supabase + Stripe CLI | Edge Functions called over HTTP: validation, idempotency, rate limits, error codes, webhooks | CI (Stripe parts nightly) | Developer |
| Web end-to-end | **W** | Playwright | Portal, admin, public pages, Stripe Checkout (test mode) | PR to `main` and nightly, against the preview build and the staging database | Developer |
| Mobile end-to-end | **M** | Maestro | Student and Business app journeys on emulators, including mocked location | Nightly, plus before each release | Developer, with UI/UX lead help |
| Manual | **X** | Checklists in this pack + exploratory sessions | Real devices, real GPS, real shops, how it looks and feels, accessibility | Before each release, during the beta | UI/UX lead and founder |
| Load | **L** | k6 | "First N" race, Freshers traffic, scan latency | Staging, before launch and after big changes | Developer |

### 2.2 Coverage targets (realistic for one developer)

| Area | Target |
| ----- | ----- |
| `packages/core/qr`, `rules`, `schemas` | ≥90% line coverage |
| Every RPC in 0013a/b and 0017 | At least one success test and one test per error code |
| RLS | Every table, every role (anon, student, member, owner, scoped manager, staff device, revoked device, admin aal1 and aal2, partner) |
| Edge Functions on T0 paths | Success, idempotent replay, each error code, rate limit |
| End-to-end | The 12 "golden paths" in §2.4 |
| Everything else | Manual checklist |

### 2.3 What counts as done, from a testing point of view

A PRQ row is **done** when:

1. Its test case(s) in this pack pass in the layer shown.
2. Automated tests run in CI and are green.
3. Manual cases are ticked on **one iPhone and one low-end Android phone** (§4).
4. Any analytics event the feature should send appears correctly in the **staging** PostHog project, as defined in the Analytics Event Dictionary, **after** the tester has opted in to analytics. With analytics left at its default (Off), the same journey sends nothing (D59).

### 2.4 The 12 golden paths (end to end, must pass before every release)

| # | Path | Layer |
| ----- | ----- | ----- |
| GP-1 | Student signs up with email → says they're a student → verifies with a university email → sees student-only offers unlocked | M |
| GP-2 | Student signs up with Apple, and also with Google, using the same email → ends up with one account | M + X |
| GP-3 | Verified student swipes to redeem at a branch (method A) → staff see the live confirmation screen | M (mocked GPS) + X (real shop) |
| GP-4 | Staff scan a student's Offer QR (method B) → one-tap confirm → student's phone shows the confirmation | M + X |
| GP-5 | Student reveals a till code (method C) → showing it again doesn't count twice | M |
| GP-6 | Staff add 2 stamps → undo → add stamps until the card is full → redeem the reward | M |
| GP-7 | Owner signs up the business → Quick Create offer → admin approves → offer appears in the feed | W + M |
| GP-8 | Owner links a staff phone with the 60 s QR → staff phone is locked to scanning only | M + X |
| GP-9 | Owner buys Founding Partner through Stripe Checkout → plan and badge applied → invoice emailed | W (Stripe test mode) |
| GP-10 | Student reports "Store wouldn't accept this" → business replies in the Issues inbox → admin resolves and gives the offer back | M + W |
| GP-11 | Student deletes their account → hidden immediately → cancels within 7 days → deletes again → fully removed after day 7 | I + X |
| GP-12 | A 50-item limited offer receives 300 attempts at once → exactly 50 redemptions | L (`concurrency_first_n.sh`) |

---

## 3. Environments and test data

### 3.1 Environments

| Environment | Used for | Database | Payments | Notes |
| ----- | ----- | ----- | ----- | ----- |
| **Local** | Unit, database and integration tests | Supabase CLI (Docker), reset for every run | Stripe CLI (`stripe listen`) in test mode | `supabase db reset` → seed → tests |
| **Preview** | Playwright on each PR | Points at staging (or a Supabase branch, if branching is on your plan, ⚠️ verify) | Test mode | Protected by Vercel authentication |
| **Staging** | Maestro, manual QA, load tests, beta, App Review | `stuco-staging` (London), seed data + fake businesses | Test mode + **test clocks** | **Separate PostHog project.** No production data, ever |
| **Production** | Smoke tests after each release only | `stuco-prod` | Live mode | Smoke tests use internal accounts tagged `is_internal = true` |

### 3.2 Test data (staging seed)

Built on top of the normal seed (`0019_seed_reference.sql`; "0015" in the design docs), in a separate `seed_staging.sql`. **Never load it into production.** The normal seed holds the settings for decisions D01–D62 + D38a, including the Stage C keys (appeal window and reply time, terms notice period, cookie re-prompt, privacy-complaint acknowledgement and alert days, delayed-launch refund threshold, reward honour days, partner minimum age, referral decoupling and budget-queue limits, install-hash retention, privacy-complaint retention). Tests read those values from `public.settings` rather than hard-coding them.

**Places**

| Item | Details |
| ----- | ----- |
| City | Bath (real seed), plus **"Test City"** at the same coordinates for automated tests |
| Universities | University of Bath, Bath Spa, plus **"Test University"** with domain `test.ac.uk` (codes go to a test inbox, e.g. a Resend test address or Mailpit locally) |
| Businesses | 6 fake businesses that together cover every feature (table below) |

| Business | Plan | Branches | Set-up | Used for |
| ----- | ----- | ----- | ----- | ----- |
| **Test Café** | Founding Partner, Loyalty on | 2 (A and B, about 300 m apart) | Method A default, swipe radius 15 m | Redemption, stamps, branch scope |
| **Test Barber** | Free | 1 | Method B (offer scan) | Free plan limits, method B |
| **Test Takeaway** | Free | 1 | Method C (till code), "reveal only at branch" on | Method C |
| **Test Gym** | Founding Partner | 3 | Per-branch quantities and daily limits | Branch limits |
| **App Review Café** | Founding Partner | 1 | **Swipe radius set to the admin maximum, and a test location** so Apple and Google reviewers can redeem from anywhere in staging | App Store review |
| **Pending Shop** | Free | 1 | Status `pending`, offers in the review queue | Moderation |

**Offers (on Test Café unless stated)**

| Offer | Settings | Used for |
| ----- | ----- | ----- |
| Everyday | Everyone, unlimited, once a day | Basic redemption, daily frequency |
| Students only | Students only, unlimited | Tier locking |
| First visit | First visit only | First-visit rule |
| Limited 3 | First 3 to redeem, shared | Sell-out |
| Limited per branch | 2 per branch | Per-branch sell-out |
| Weekday afternoons | Valid Mon–Thu 14:00–17:00 | Valid-times rule |
| Scheduled | Starts tomorrow at 12:00 | Countdown |
| 18+ | Age restricted | Age rule |
| Online code (Brands & Online) | Affiliate offer with a test tracked link | Affiliate click |

**Accounts (personas).** Passwords and login codes are kept in the team password manager, never in the repository.

| Persona | Role | Details |
| ----- | ----- | ----- |
| **Sam** | Verified student | Test University, referred by partner BATHSKI |
| **Mia** | Member | Said "not a student" |
| **Jo** | Unverified intender | Said "student", hasn't verified |
| **Alex** | Alumni | Verification expired |
| **Teen** | Member, aged 17 | For 18+ checks |
| **Olive** | Owner | Test Café, Test Gym |
| **Mo** | Manager | Test Café **Branch A only** |
| **Max** | Acting owner | Business with `owner_confirmed = false` |
| Staff device 1 | Staff | Linked to Test Café Branch A |
| Staff device 2 | Staff | Linked to Test Barber |
| **Ada** | Super admin | MFA set up |
| **Mod** | Moderator | MFA set up |
| **Pip** | Partner lead | Society BATHSKI |

**Tools for faking conditions**

| Need | Tool |
| ----- | ----- |
| Location | iOS Simulator → Features → Location; Android emulator extended controls; Maestro `setLocation`; on real phones, walk to the shop |
| Mocked GPS (fraud checks) | Android developer options → mock location app |
| Poor accuracy | Indoors, in a basement, or with the emulator accuracy setting |
| Clock skew | Turn off automatic date and time on the phone and move it ±2 minutes |
| No signal | Airplane mode; Android emulator network settings; Charles or Proxyman throttling |
| Time travel (renewals, expiry) | **Stripe test clocks**; in SQL, adjust `created_at` / `expires_at` in staging; run job functions by hand (`select private.job_…()`) |
| Concurrency | `scripts/concurrency_first_n.sh`, k6 |

### 3.3 Resetting staging

* A GitHub Action, `staging-reset` (manual trigger), restores the staging seed.
* **Don't run it during the beta.** Beta testers' data lives on staging (§ beta plan in Part 4).

---

## 4. Device and browser matrix

⚠️ **Check the minimum OS versions** supported by the Expo SDK version you build with. They change with each SDK. The values below are planning assumptions.

### 4.1 Phones

| Tier | iOS | Android | Why |
| ----- | ----- | ----- | ----- |
| **Must test every release** | iPhone SE (2nd or 3rd gen): small screen, **oldest supported iOS** · one recent iPhone on the **latest iOS** | **Low-end Android:** e.g. Samsung Galaxy A05/A14 or Motorola Moto G (2–3 GB RAM), Android 11–13 · one mid-range on the **latest Android** (e.g. Pixel or Galaxy A5x) | Most UK students; low-end phones show performance and GPS problems first |
| **Should test before launch** | A mid-age iPhone (11–13) | Xiaomi/Redmi and OnePlus (aggressive battery saving can kill background tasks and camera permission) | Popular with students; different camera and GPS hardware |
| **Spot check** | Largest iPhone (Pro Max) for layout | Android 10 phone, if Expo still supports it | Edge cases |
| **Not supported in P1** | iPad (app runs, but not optimised) | Tablets, foldables (spot check only) | — |

**Lean approach:** borrow phones from the beta group and friends, and use the emulators. Real-device cloud services (e.g. Firebase Test Lab, BrowserStack) have free or trial tiers (⚠️ check current limits) and are worth it only for crash checks on Android phones nobody has.

### 4.2 What to check on each phone

| Check | Why it differs per phone |
| ----- | ----- |
| Camera QR scanning speed in normal shop lighting, and on a cracked or dim student screen | Camera quality varies widely |
| GPS accuracy indoors at a real Bath shop | Chipsets differ |
| Screen brightness raised on the QR and confirmation screens | Brightness APIs differ |
| Secure storage keeps the QR secret after closing and reopening the app | Keystore behaviour varies by manufacturer |
| Large text (accessibility font size) doesn't break layouts | Default font sizes differ |
| Low-end phone: feed loads within the target, confirmation animation runs smoothly | Weak CPU |

### 4.3 Web browsers

| Area | Browsers |
| ----- | ----- |
| Public site, city pages, brand and branch pages | Chrome, Safari, Firefox, Edge (latest), **Safari on iPhone**, **Chrome on Android** |
| Business portal | Chrome, Safari, Edge (latest), plus Safari on iPad (owners often use tablets) |
| Admin | Chrome (latest). Internal tool, one browser is enough |
| Screen sizes | 360 px (small Android), 390 px (iPhone), 768 px (tablet), 1280 px+ (desktop) |

---

## 5. Bug severity and priority

### 5.1 Severity (how bad is it?)

| Severity | Definition | Examples | Release impact |
| ----- | ----- | ----- | ----- |
| **S1: Blocker** | Data leak, money lost or charged wrongly, fraud possible, core journey impossible, crash on launch, legal breach | Another business can see your redemptions · a limited offer gives out 51 of 50 · Founding Partner charged twice · swipe works from 2 km away · deleted account still visible · QR screenshot can be reused | **Blocks release.** Fix within 24 h. Hotfix in production |
| **S2: Major** | A main feature is broken or wrong with no reasonable workaround, or affects many users | Verification codes not arriving at bath.ac.uk · stamps not appearing on the student's phone · moderation queue won't load · undo doesn't work | **Blocks release** unless the founder signs it off with a workaround |
| **S3: Minor** | Feature works, but wrong in a small way, or there's an easy workaround | Countdown off by a minute · wrong error message text · layout breaks with very large text | Fix in a following release |
| **S4: Trivial** | Cosmetic | Typo, slightly misaligned icon | Backlog |

**Always S1, whatever it looks like:** anything that touches RLS, QR tokens, redemption counters, Stripe, personal data in logs or analytics, or account deletion.

### 5.2 Priority (how soon?)

| Priority | Meaning |
| ----- | ----- |
| **P-now** | Drop other work |
| **P-next** | Next sprint |
| **P-later** | Backlog |

Severity is about impact. Priority is about timing. A trivial typo on the Freshers launch page can be S4 but P-now.

### 5.3 Bug report template (GitHub issue)

```
Title: [Area] Short description
Severity: S1 / S2 / S3 / S4      Priority: P-now / P-next / P-later
PRQ / test case: e.g. STU-49 / TC-STU-49-2
Environment: staging / production · App version + OTA id · Device + OS
Account / persona: e.g. Sam (verified) — never paste real student data
Steps to reproduce: 1. … 2. … 3. …
Expected: …
Actual: …
Evidence: screenshot / video / Sentry link / request_id
Frequency: always / sometimes (x of y) / once
```

---

## 6. Test case format

| Column | Meaning |
| ----- | ----- |
| **TC** | Test case ID, e.g. `TC-STU-49-2` (PRQ ID + number) |
| **Steps** | What to do (personas and data from §3.2) |
| **Expected** | What must happen. Decision numbers (D01–D76 + D38a) refer to the Feature Spec decisions register |
| **Layer** | U, DB, I, W, M, X, L (§2.1). `DB✓` = already covered by an existing pgTAP file |
| **Tier** | T0, T1, T2 (§1) |

**Scope note:** the Bath Lite scope agreement is [bath-lite-scope.md](../product/bath-lite-scope.md) v2 (2026-12-08). Every case whose PRQ row is not IN is marked **Deferred** in its Tier cell (for example `T1 · **Deferred** (P1b, scope v2)`) and kept, never deleted. Marked on 2026-12-08: TC-BP-96-\*, TC-BP-97-\*, TC-BP-98-\* (acting owner, join brand, handover), TC-BP-105-\* and TC-ADM-75-\* (delayed-launch refund request and tool), TC-BP-106-\* (mid-term location billing; OQ-SCOPE-24), TC-INF-48-\* (budget queue expiry; OQ-SCOPE-23), TC-BP-100-6 and 100-7 (Pro mid-term Loyalty billing), TC-ADM-31-3 and 31-3a (ADM-47 Guarantee automation; OQ-SCOPE-23), TC-ADM-74-1, 74-2 and 74-6 (the ADM-74 appeals screen; the email workflow is IN) and special case SC-13 (renewal, Flow 24). Run Deferred cases before their feature flag is switched on.

---

## 7. Test cases: Student app (STU, P1 Must)

### 7.1 Sign-up and login (F01)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-01-1 | New user: Welcome → email → code → About you → "Yes, student" → allow location → "Verify later" | Discover opens. Whole flow takes under 60 s without verifying. `signup_completed` event sent **only if** the App analytics box was ticked at sign-up; with it left unticked (the default), no PostHog request is made (D59) | M | T1 |
| TC-STU-01-2 | Close the app at the "About you" step, then reopen | Resumes at "About you", not at the start | M | T1 |
| TC-STU-02-1 | Sign up with a non-university email (e.g. gmail.com) | Accepted. Account starts as **Member** | M | T1 |
| TC-STU-02-2 | Returning user enters their email and code | Logged straight in. No profile screens | M | T1 |
| TC-STU-02-3 | Sign up with an email that already has an account | Logs into the existing account, with no error shown | M | T1 |
| TC-STU-03-1 | Enter a wrong code 5 times | Locked out for 15 minutes with a clear message | I | T0 |
| TC-STU-03-2 | Wait 11 minutes, then enter the correct code | Rejected as expired. "Resend" works | I | T0 |
| TC-STU-03-3 | Tap "Resend" twice within 60 s | Second tap disabled until 60 s have passed | M | T1 |
| TC-STU-04-1 | Enter a date of birth making the user 15 | No account created. Message explains why (D01) | I + M | T0 |
| TC-STU-04-2 | Sign in with Apple or Google that provides a name | First and last name filled in automatically, still editable | M | T2 |
| TC-STU-05-1 | Open `stuco.app/r/BATHSKI` on Android, install, open the app | Code BATHSKI filled in automatically (Play Install Referrer) | X | T1 |
| TC-STU-05-2 | Same on iPhone → "Paste referral code" | Code pasted after the iOS paste prompt | X | T1 |
| TC-STU-05-3 | Type an invalid code | Error shown. Sign-up can continue without a code | M | T1 |
| TC-STU-05-4 | After sign-up, try to change the code in Settings | Not possible. Code fixed at sign-up | M + DB✓ | T0 |
| TC-STU-05-5 | Open `stuco.app/r/BATHSKI` in a desktop browser and sign up on the web | Sign-up form arrives with `?ref=BATHSKI` and the code filled in. Attribution notice shown at sign-up. **No referral cookie or local-storage entry** is set (check browser storage before and after) (D57) | W | T0 |
| TC-STU-05-6 | iPhone without the paste prompt (paste declined) | Manual "Enter referral code" field works as the fallback. No web cookie fallback exists | M | T1 |
| TC-STU-05-7 | Student who already has a referral tries to attach a second code by calling the sign-up or profile functions directly, before and after the link is decoupled (INF-47) | Refused both times. `profiles.referral_recorded_at` is set once and never cleared (D38a) | DB | T0 |
| TC-STU-06-1 | Location screen → "Allow" | System prompt appears only **after** the explanation screen | M | T1 |
| TC-STU-06-2 | Location screen → "Choose my city instead" | City list shown. Feed uses the chosen city | M | T1 |
| TC-STU-07-1 | Try to continue without ticking "Accept terms" | Can't continue | M | T1 |
| TC-STU-07-2 | Finish sign-up, then check the database | `consent_records` has terms, privacy and marketing rows with version numbers. **Marketing box was unticked by default** | I | T0 |
| TC-STU-09-1 | Close and reopen the app next day | Still logged in | M | T1 |
| TC-STU-09-2 | Settings → "Log out of all devices" | Other device is signed out within one token refresh | X | T1 |
| TC-STU-77-1 | Sign up with Google, log out, then sign in with Apple using the same email (not a private relay) | **Same account**, same profile (GP-2) | X | T0 |
| TC-STU-77-2 | Sign in with Apple choosing "Hide my email" | Account works. Settings shows the relay address. University email collected separately when verifying | X | T1 |
| TC-STU-77-3 | Settings → Linked logins → link Google, then unlink | Both work. Can't unlink the last remaining login | M | T1 |
| TC-STU-78-1 | Answer "No, not a student" | Member. Student-only offers **hidden** from feed and search. No verification prompt anywhere (D09) | M + DB✓ | T0 |
| TC-STU-78-2 | Answer "Yes, student" and skip verification | Student-only offers shown **locked** with "Verify to unlock" | M | T1 |

### 7.2 Verification and tiers (F02)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-10-1 | Check each persona's digital ID | Badge matches tier: Member, Student, Alumni | M | T1 |
| TC-STU-10-2 | Verify Jo, then check the audit log | Tier change logged with reason | DB✓ | T0 |
| TC-STU-11-1 | Jo enters `jo@test.ac.uk` → code from the test inbox | Becomes Verified Student. Expiry 12 months ahead (D02). Student offers unlock immediately | I + M | T0 |
| TC-STU-11-2 | Enter `jo@sub.test.ac.uk` (subdomain) | Recognised as Test University | DB✓ | T1 |
| TC-STU-11-3 | Mia tries to verify with the address Sam already used | Refused: "This email is already in use" | DB✓ | T0 |
| TC-STU-11-4 | Real check: send codes to a real bath.ac.uk and bathspa.ac.uk address during the beta | Arrive within 1 minute, not in spam | X | T0 |
| TC-STU-11-5 | Enter an unknown domain | "We don't recognise this university". Request form shown | M | T1 |
| TC-STU-15-1 | Set a verification's expiry to yesterday and run the expiry job | Tier becomes **Alumni**. Student offers lock. Wallet and history kept | DB✓ + M | T0 |
| TC-STU-15-2 | Look at the digital ID of a verified student | Expiry date shown | M | T2 |
| TC-STU-19-1 | Sign up with a university email as the login email, then verify | Asked for a personal backup email | M | T1 |
| TC-STU-22-1 | Settings → Delete account → confirm | Signed out. Account hidden immediately (redemptions no longer linked to a visible profile) | I + M | T0 |
| TC-STU-22-2 | Log back in within 7 days | Deletion cancelled. Account back to normal (D05) | I | T0 |
| TC-STU-22-3 | Full deletion path | See special case "Data deletion" in Part 3 | — | T0 |
| TC-STU-79-1 | Mia: Settings → "I've started studying" → verify | Becomes Verified Student. Student offers now visible | M | T1 |

### 7.3 Discovery (F03, F04, F35)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-23-1 | Deny location, choose Bath | Feed shows Bath offers ranked from the city centre | M | T1 |
| TC-STU-23-2 | Open `stuco.app` on web without logging in | Approximate area from the IP address. Nothing stored | W | T1 |
| TC-STU-24-1 | Browse as a guest and tap "Redeem" | "Sign up to redeem" shown | M + W | T1 |
| TC-STU-24-2 | Guest feed | Student-only offers shown **locked** | DB✓ | T1 |
| TC-STU-25-1 | Change the radius to 1 km, then 25 km | Results change. Sorted by distance. Default is 5 km | M | T1 |
| TC-STU-26-1 | Search "cafe" | Finds "Test Café" (accents ignored) | DB✓ + M | T1 |
| TC-STU-26-2 | Search "bubbl" (typo, part word) | Finds "Bubble tea" offers | DB | T1 |
| TC-STU-26-3 | Search as Mia for a student-only offer title | Not returned | DB | T0 |
| TC-STU-27-1 | Open the map, zoom out | Pins group into numbered clusters | M | T1 |
| TC-STU-27-2 | Drag the map → "Search this area" | Pins for the new area load | M | T1 |
| TC-STU-27-3 | Tap a pin | Summary card, then the **branch** page | M | T1 |
| TC-STU-28-1 | Select two categories | Feed, list and map all filtered | M | T1 |
| TC-STU-29-1 | At 15:00 on a Tuesday, open "Weekday afternoons"; at 18:00, open it again | Redeemable at 15:00. "Available Mon–Thu from 14:00" at 18:00 | M (device clock) | T1 |
| TC-STU-29-2 | "Open now" filter | Only offers currently within valid times or opening hours | DB + M | T1 |
| TC-STU-30-1 | Jo opens "Students only" | Locked, "Verify to unlock", which leads to verification and back to the offer | M | T0 |
| TC-STU-32-1 | Open Discover with seed data | Rows appear in the F03 order. Empty rows hidden | M | T1 |
| TC-STU-34-1 | Teen (17) looks for the 18+ offer | Not shown in feed, map or search | DB + M | T0 |
| TC-STU-38-1 | Open Brands & Online → online offer → "Go to site" | Opens in the **system browser**. Tracked link has a click ID | M + I | T1 |
| TC-STU-38-2 | Look at the map | Online offers never appear on it | M | T2 |
| TC-STU-39-1 | Open each offer in §3.2 | Correct badges, valid times, expiry, "X left at this branch", and the right button state from F04 | M | T1 |
| TC-STU-40-1 | Open Test Café (2 branches) | Brand page lists both locations | M + W | T1 |
| TC-STU-40-2 | Open Test Barber (1 branch) | One combined page. **The word "branch" doesn't appear** | M | T1 |
| TC-STU-71-1 | Open `stuco.app/test-cafe/branch-a` on web | Branch page with its own details. App opens it if installed (universal link) | W + X | T1 |
| TC-STU-72-1 | Mock location inside Branch A's radius, open Discover | "You're at Test Café · Branch A" card with that branch's offers and the student's punch card | M | T1 |
| TC-STU-72-2 | Mock location 100 m away, or with poor accuracy (\>100 m) | No card | M | T1 |

### 7.4 Offers: first visit, limited, scheduled (F06)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-45-1 | Sam redeems "First visit" at Test Café | Works once | DB✓ + M | T0 |
| TC-STU-45-2 | Sam opens "First visit" again, or any first-visit offer at the same business, at either branch | "Used ✓". Redeem button disabled | DB✓ | T0 |
| TC-STU-45-3 | Sam has already redeemed "Everyday" at Test Café, then opens "First visit" | Not available (he isn't a first-time customer) | DB✓ | T0 |
| TC-STU-46-1 | "Limited 3": three personas redeem | Live count goes 3 → 2 → 1 → "All gone". "Running low" shown at 20% or less (D24) | M + DB✓ | T0 |
| TC-STU-46-2 | Keep the deal page open on another phone while the last unit goes | Count updates live (Realtime) | X | T1 |
| TC-STU-46-3 | Check for any "claim" or "reserve" button | None exists. Saving an offer doesn't reserve it | M | T1 |
| TC-STU-76-1 | Open "Scheduled" | Countdown to tomorrow 12:00. Button greyed out: "Starts at 12:00" | M | T1 |
| TC-STU-76-2 | Move the start to 1 minute from now, wait for the go-live job | Becomes redeemable automatically, without reopening the app (status change pushed live) | DB✓ + X | T1 |

### 7.5 Digital ID and redemption (F05)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-47-1 | Open ID & Wallet | Name, tier, university, expiry, QR and backup code (format `K7P4Q-42X`) | M | T1 |
| TC-STU-47-2 | Watch the QR for 60 s | Changes every 30 s | U + M | T0 |
| TC-STU-47-3 | Airplane mode → open the ID | QR still shown and **scannable by staff** (scanner has signal) | X | T0 |
| TC-STU-47-4 | Check brightness on the ID screen | Raised while open, back to normal after | X | T2 |
| TC-STU-49-1 | Method A: Sam at Branch A (mocked GPS, good accuracy) swipes "Everyday" | Confirmation screen within 1.5 s (GP-3) | M | T0 |
| TC-STU-49-2 | Method A from 300 m away | Refused: "You need to be at Test Café · Branch A" | M + DB✓ | T0 |
| TC-STU-49-3 | Method A with poor accuracy, business allows unconfirmed | Confirmation with amber "Location not confirmed" label (D13) | DB✓ + M | T0 |
| TC-STU-49-4 | Same, business doesn't allow it | Refused, suggests "Ask staff to scan your ID" | DB✓ | T0 |
| TC-STU-49-5 | Method B offer at Test Barber | Swipe not offered. Shows the Offer QR instead (rule R1) | M + DB✓ | T0 |
| TC-STU-49-6 | Redeem "Everyday" twice within 5 minutes | Second attempt: "Available again in 4 min" (D18) | DB✓ + M | T0 |
| TC-STU-49-7 | Swipe, then lose signal before the reply, then retry | Only **one** redemption recorded (idempotency key) | I | T0 |
| TC-STU-49-8 | Real check at a Bath shop: swipe inside, at the door and across the road | Confirmed inside, refused across the road. Record accuracy values per spot | X | T0 |
| TC-STU-50-1 | Method C at Test Takeaway, at the branch | Code shown with copy button. Counts as a redemption | DB✓ + M | T0 |
| TC-STU-50-2 | Reveal again the same day | Same code, **not counted again** | DB✓ | T0 |
| TC-STU-50-3 | "Reveal only at branch" on, try from home | Refused: need to be at the branch | I | T0 |
| TC-STU-50-4 | Mia tries to reveal a students-only till code | Refused (tier locked) | DB | T0 |
| TC-STU-51-1 | After a redemption, take a screenshot and watch the live screen | Live screen: animation, clock ticking with seconds, first name, tier, 4-digit code. Screenshot shows a frozen clock | X | T0 |
| TC-STU-51-2 | Confirmation screen stays until the student closes it | Doesn't time out by itself | M | T2 |
| TC-STU-80-1 | Open the Offer QR, compare with the ID QR | Different tokens. Offer QR contains the offer (staff see it pre-selected) | U + M | T0 |
| TC-STU-82-1 | Sam logs in on phone 1, phone 2, then phone 3 | Phone 1 signed out automatically with a message. Settings → Devices lists 2 (D07) | I + X | T0 |
| TC-STU-82-2 | Phone 1 (signed out) tries to show its old QR to staff | Scan rejected (device secret revoked) | I | T0 |

### 7.6 Punch cards (F07, student side)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-52-1 | Staff add 2 stamps to Sam at Test Café | Sam's phone shows "2/5" within a few seconds without refreshing | M + X | T0 |
| TC-STU-52-2 | Look for any way for Sam to add a stamp himself | None exists. Stamps added by staff only (D14) | X | T0 |
| TC-STU-52-3 | Airplane mode → open wallet | Last known balance with "last synced" label | M | T2 |
| TC-STU-53-1 | Card full → staff scan → "Redeem reward" | Reward redeemed. New empty card starts | DB✓ + M | T0 |
| TC-STU-53-2 | Look for a swipe or self-claim option on a full card | None. Staff scan only (D17) | X | T0 |

### 7.7 Reports (F08, student side)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-58-1 | Deal page → Report → "Wrong info" + comment + photo | Case created. Offer, branch, time and app version attached automatically. **No coordinates** in the report | I + M | T1 |
| TC-STU-58-2 | Two students report the same offer and branch within 24 h | Both reports grouped into one case | DB✓ | T1 |
| TC-STU-58-3 | Submit 11 reports in a day | 11th refused (rate limit) | I | T1 |
| TC-STU-59-1 | Deal page → "Store wouldn't accept this" | Done in 2 taps. Case marked high priority. Explainer card shown for staff | M | T1 |
| TC-STU-60-1 | Admin messages the student and resolves the case | My reports shows status and outcome. Inbox message received | M + W | T1 |
| TC-STU-60-2 | Student opens My reports | Business-only messages never visible | DB✓ | T0 |

### 7.8 Navigation and settings (F21)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-65-1 | Check the bottom menu | Discover, Browse, ID & Wallet, Events ("Coming soon" in P1, flag `events_tab` off) | M | T2 |
| TC-STU-66-1 | Open each Settings section | All sections from F21 open and work. Show-student-offers toggle changes the feed | M | T2 |
| TC-STU-66-2 | Settings → Privacy → App analytics | Toggle present and **Off by default**. Full opt-in cases in §7.9 (TC-STU-83-\*) | M | T0 |

### 7.9 Privacy, consent and upfront disclosures (F04, F06, F16, F21, F29, F30)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-STU-83-1 | Fresh install, complete sign-up without touching the analytics box, then use the app for 10 minutes with a network proxy running | Analytics box at sign-up was **unticked by default**. PostHog SDK **never initialised**: no request to the PostHog EU host at all, including before and during sign-up (D59) | M + X | T0 |
| TC-STU-83-2 | Settings → Privacy → App analytics | Toggle shown and Off. Explains what's collected and that it's optional | M | T1 |
| TC-STU-83-3 | Switch App analytics on | PostHog initialises only now. Events reach the staging project. `profiles.analytics_opt_in = true`, `analytics_opt_in_at` set, and a `consent_records` row with document `analytics`, `granted = true` and a version | M + DB | T0 |
| TC-STU-83-4 | Switch it off again, then keep using the app | Capture stops **immediately**: no further PostHog requests from this device. New `consent_records` row with `granted = false` | M + X | T0 |
| TC-STU-83-5 | With analytics on, inspect events in the staging project | Person identified only by the random `analytics_id`. **Never** the Supabase user ID, email or name. No coordinates or free text in properties | X | T0 |
| TC-STU-83-6 | Tick the analytics box at sign-up | Same result as TC-STU-83-3 from the first screen after sign-up. Consent row written once | M + DB | T1 |
| TC-STU-83-7 | Opt in on phone 1, log in on phone 2 | Phone 2 follows the server value (`analytics_opt_in`), not a local default | X | T1 |
| TC-STU-83-8 | Try to set `analytics_opt_in` for another student through the API | Refused | DB | T0 |
| TC-STU-84-1 | Open "Limited 3" on its deal page and as a feed card, map summary card and Brands & Online card where it appears | "Live count — not reserved; first N to redeem in store" shown **next to** every count and countdown, without a tap, on every surface (D61) | M + W | T0 |
| TC-STU-84-2 | Redeem one unit, compare the count shown with the database | Count comes from real server data (`redeemed_count` and quantities), never a hard-coded or client-calculated figure | DB + M | T0 |
| TC-STU-84-3 | Open "Scheduled" with a limited quantity | The D61 live-count label is shown next to the countdown before go-live too | M | T1 |
| TC-STU-84-4 | Open Brands & Online, then an online offer | "Ad · Affiliate link — STUCO may earn a commission at no extra cost to you" in the Brands & Online header **and** directly above every "Go to site" or code button. The "Online" badge is still shown | M + W | T0 |
| TC-STU-84-5 | Same checks on the web deal and Brands & Online pages | Same labels, visible without interaction, in the page source as text | W | T0 |
| TC-STU-84-6 | Offer with no quantity limit | No live-count label (only shown where there is a limited count or countdown) | M | T2 |
| TC-STU-36-1 | Open a city that isn't live yet → "Join the waitlist" | Launch-alert email box **unticked by default**. Joining without ticking it records the city interest but no launch-alert consent | M + W | T0 |
| TC-STU-36-2 | Tick the launch-alert box and join | `consent_records` row with document `waitlist`, `granted = true` and a version (PECR, Art. 6(1)(a)) | DB + W | T0 |
| TC-STU-36-3 | Admin marks the city live (ADM-33) | Launch alert sent only to people with a `waitlist` consent row that is still granted. Others get nothing | I + DB | T0 |
| TC-STU-36-4 | Withdraw the launch-alert consent from the email's unsubscribe link before launch | New `consent_records` row with `granted = false`. No launch alert sent | I + DB | T1 |
