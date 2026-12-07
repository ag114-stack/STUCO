# Test plan 4: accessibility, performance, security, beta and release

> Source: STUCO P1 Test Plan and QA Pack v1.0, Part 4 of 4.

**Accessibility, performance, security, the beta programme, and the release go/no-go checklist.**

## Correction to Part 3

This replaces the **SC-2-2** boundary cases in [test plan 3](test-plan-3-admin-infra-partner.md). An earlier version of this table expected **Too far** for 36 m at 25 m accuracy; that was wrong. The SQL rule is authoritative (OQ-IMP-05, closed in Stage C):

* **Confirmed** if accuracy ≤ 50 m, the location isn't mocked, and distance ≤ radius + min(accuracy, 20 m).
* Otherwise **Unconfirmed** if distance ≤ radius + min(accuracy, 200 m). A missing (null) accuracy counts as 200 m.
* Otherwise **Too far**.

All boundaries are inclusive. Every row below uses a branch with a **15 m radius** and a real (not mocked) location.

| TC | Distance | Accuracy | `svc_geofence_result` | Why | What the student sees |
| ----- | ----- | ----- | ----- | ----- | ----- |
| SC-2-2a | 25 m | 10 m | `confirmed` | 15 + min(10, 20) = 25 m, inclusive | Confirmation screen |
| SC-2-2b | 26 m | 10 m | `too_far` | Over 25 m, and the unconfirmed limit is also 15 + 10 = 25 m | Refused: "You need to be at …" |
| SC-2-2c | 36 m | 25 m | `unconfirmed` | Confirmed limit 15 + min(25, 20) = 35 m, so 36 m misses it; unconfirmed limit 15 + 25 = 40 m, so it's inside | Business allows unconfirmed: confirmation with the amber "Location not confirmed" label. Doesn't allow: refused with "Ask staff to scan your ID". **Never "Too far"** |
| SC-2-2d | 35 m | 25 m | `confirmed` | Exactly on the capped 35 m limit | Confirmation screen |
| SC-2-2e | 40 m | 25 m | `unconfirmed` | Exactly on the 40 m unconfirmed limit | As SC-2-2c |
| SC-2-2f | 41 m | 25 m | `too_far` | Over 15 + 25 = 40 m | Refused: "You need to be at …" |
| SC-2-2g | 215 m | none (null) | `unconfirmed` | Null accuracy counts as 200 m: 15 + 200 = 215 m | As SC-2-2c |
| SC-2-2h | 216 m | none (null) | `too_far` | Over 215 m | Refused: "You need to be at …" |

Write every row as an exact boundary test in pgTAP against `svc_geofence_result` (Stage C file `11_stage_c.test.sql`). The pgTAP test checks the database result only; the app columns are checked in Maestro with mocked GPS.

---

## 16. Accessibility (WCAG 2.2 AA, D54)

**Approach:** automated checks catch roughly a third of issues, so most of this is manual. Test with real assistive technology on real devices.

### 16.1 Tools

| Platform | Automated | Manual |
| ----- | ----- | ----- |
| Web (portal, admin, public pages) | axe-core inside Playwright (fail the build on serious or critical issues), Lighthouse accessibility score | Keyboard only, NVDA on Windows, VoiceOver on macOS |
| iOS apps | Xcode Accessibility Inspector | VoiceOver, Dynamic Type at the largest size, Reduce Motion, Increase Contrast |
| Android apps | Accessibility Scanner | TalkBack, font size at maximum, display size large, Remove animations |
| Design (Figma) | Contrast plugin on every colour pair in the token set | UI/UX lead review against the checklist below |

### 16.2 Checklist (every P1 screen)

| ID | Check | WCAG area | Tier |
| ----- | ----- | ----- | ----- |
| A11Y-01 | Every interactive element has a label read correctly by VoiceOver and TalkBack (icon buttons, map pins, badges, the swipe control) | 1.1.1, 4.1.2 | T1 |
| A11Y-02 | Text contrast at least 4.5:1, large text and UI components at least 3:1. **Includes the amber "Location not confirmed" label and the "X left" badge** | 1.4.3, 1.4.11 | T1 |
| A11Y-03 | Nothing relies on colour alone. Badges (Students only, Everyone, First visit, Sold out) have text or an icon as well as colour | 1.4.1 | T1 |
| A11Y-04 | Layouts work at 200% text size without cutting off text or overlapping. Long German strings later (allow about 30% extra) | 1.4.4, 1.4.10 | T1 |
| A11Y-05 | Tap targets at least 44×44 pt (WCAG 2.2 minimum is 24×24 CSS px; we use the stricter platform guidance) | 2.5.8 | T1 |
| A11Y-06 | **The swipe-to-redeem control has a non-swipe alternative**: a screen reader user can activate it with a double tap or a button, and the action is still confirmed | 2.5.1, 2.5.7 | T0 |
| A11Y-07 | Focus order follows the visual order. Modals trap focus and return it when closed | 2.4.3 | T1 |
| A11Y-08 | Web: every action possible by keyboard, with visible focus that isn't hidden by sticky headers | 2.1.1, 2.4.7, 2.4.11 | T1 |
| A11Y-09 | Live confirmation screen: animation respects Reduce Motion (still shows the ticking clock and code, without the movement) | 2.3.3 | T1 |
| A11Y-10 | Countdowns and "X left" updates are announced politely, not every second | 4.1.3 | T2 |
| A11Y-11 | Error messages say what went wrong and how to fix it, are linked to the field, and are announced | 3.3.1, 3.3.3 | T1 |
| A11Y-12 | One-time code fields support autofill and paste. No time limits that can't be extended, except codes, which can be resent | 2.2.1, 3.3.8 | T1 |
| A11Y-13 | Map has a list alternative (the bottom-sheet list) with the same information | 1.1.1 | T1 |
| A11Y-14 | QR screen: the backup code is shown as text and read aloud in groups | 1.1.1 | T1 |
| A11Y-15 | Business app scanner: success and failure are shown by icon, text and haptic, not only colour or sound | 1.4.1 | T1 |
| A11Y-16 | Web pages have a page title, headings in order, `lang="en-GB"`, and landmarks | 2.4.2, 1.3.1, 3.1.1 | T2 |
| A11Y-17 | Admin tables have header cells and are usable with a screen reader | 1.3.1 | T2 |
| A11Y-18 | Authentication doesn't need a memory test or puzzle beyond CAPTCHA, and Turnstile offers an accessible path | 3.3.8 | T1 |
| A11Y-19 | The D61 labels ("Live count — not reserved; first N to redeem in store" and "Ad · Affiliate link — …") are read by VoiceOver and TalkBack together with the count or button they belong to, meet contrast, and stay visible at 200% text size without truncation | 1.3.1, 1.4.3, 1.4.4 | T1 |
| A11Y-20 | The cookie banner (Accept all / Reject all / Customise) and the `/legal/privacy-complaint` form work by keyboard and screen reader. The three cookie buttons have equal visual weight and focus order (D57) | 2.1.1, 2.4.3, 3.3.2 | T1 |

**Exit criterion:** no open T0 or T1 accessibility issues. axe reports zero serious or critical issues on public and portal pages.

⚠️ This is an internal quality bar, not a legal compliance statement. If you ever need a formal accessibility statement (for example for a university partnership), get it reviewed.

---

## 17. Performance (D54)

### 17.1 Targets

| Measure | Target | Where measured |
| ----- | ----- | ----- |
| Feed first useful content on 4G | \< 2 s | Real phone, throttled to "Fast 4G", cold start with cache cleared, and warm start |
| `compute_feed` server time | p95 \< 400 ms | Supabase logs, k6 |
| Scan to result (`scan`) | p95 \< 1 s end to end, \< 300 ms on the server | k6 + real phone |
| Swipe to confirmation (`redeem-swipe`) | p95 \< 1.5 s | k6 + real phone |
| Search results | p95 \< 500 ms server, results shown \< 1 s after typing stops | k6 |
| Map viewport query | p95 \< 300 ms | k6 |
| App cold start to Discover (mid-range Android) | \< 3 s | Manual, 5 runs, median |
| Public web pages | Lighthouse performance ≥ 85 on mobile, LCP \< 2.5 s | Lighthouse CI |
| Crash-free sessions in beta | ≥ 99.5% | Sentry |

### 17.2 Test devices for performance

Use the low end of the device matrix from Part 1. At minimum: one Android phone around 3–4 years old with 4 GB RAM, one iPhone two generations old. Performance on a flagship phone doesn't count.

### 17.3 k6 scenarios (staging only)

| ID | Scenario | Load | Pass |
| ----- | ----- | ----- | ----- |
| PERF-1 | **Freshers browse:** feed, search, map, deal pages | Ramp to 500 virtual students over 5 min, hold 20 min | Targets in 17.1 met, error rate \< 1% |
| PERF-2 | **Launch drop:** a scheduled offer with 50 units goes live, 300 attempts in 60 s (swipes and scans mixed) | 300 attempts | Exactly 50 redemptions, p95 swipe \< 1.5 s, no deadlocks (SC-1) |
| PERF-3 | **Busy café:** 20 staff devices, 1 scan every 10 s each, half adding stamps | 30 min | Scan p95 \< 1 s, no stamp lost or doubled |
| PERF-4 | **Stock updates:** 300 phones subscribed to one offer's `stock:` channel during PERF-2 | 300 connections | Updates arrive within 2 s, at most 1 per second per offer |
| PERF-5 | **Mixed day:** PERF-1 at 200 users + PERF-3 + background cron jobs | 60 min | Database CPU \< 70%, no job misses its heartbeat |
| PERF-6 | **Soak:** PERF-1 at 100 users | 4 hours | No growth in memory, connections or response times |

**What to record each run:** p50, p95, p99 per endpoint; error codes; database CPU, connections, top queries from `pg_stat_statements`; Realtime connection count. Keep results in `docs/perf/` so you can compare before each release.

**Rules:** never run k6 against production. Use test-mode Stripe and seed data. Tell yourself and the developer before PERF-2, because it uses many fake accounts (clean up with `supabase db reset` on staging, or a cleanup script).

---

## 18. Security tests

### 18.1 OWASP Top 10 checklist

This maps to the controls in the architecture §8.7. Each row must pass before launch (T0).

| ID | Risk | Test |
| ----- | ----- | ----- |
| SEC-A01-1 | Broken access control | Run the role matrix (SC-11) through the REST API directly with a tool like Postman or curl, not just through the apps. Try every table and function with each role's token |
| SEC-A01-2 |  | Change IDs in requests (another student's redemption, another business's offer, another partner's earnings). Everything refused or empty |
| SEC-A01-3 |  | Supabase Security Advisor shows no "RLS disabled" or "exposed private schema" warnings. Known accepted warnings (`v_public_*` security definer views) documented in ADR-006 |
| SEC-A01-4 |  | A removed manager with a still-valid token tries to read their old branch → refused immediately |
| SEC-A02-1 | Cryptographic failures | No HTTP endpoints. HSTS set. TLS checked with an online scanner (e.g. SSL Labs) |
| SEC-A02-2 |  | Device secrets, partner payout details and verification codes are never readable through any API. Confirm by querying as every role |
| SEC-A02-3 |  | QR secret stored with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. Not in device backups (check an iTunes/Finder backup and an Android backup) |
| SEC-A03-1 | Injection | Put SQL-like strings, emoji and very long text into every text field (offer title, report comment, search, partner name). Saved as plain text, no errors that reveal internals |
| SEC-A03-2 |  | All `SECURITY DEFINER` functions have `search_path = ''`. Check with a query over `pg_proc` |
| SEC-A03-3 |  | Web: put `<script>` into offer descriptions and business names. Shown as text on public pages and in admin |
| SEC-A04-1 | Insecure design | All special cases SC-1 to SC-10 pass |
| SEC-A05-1 | Misconfiguration | Security headers present (CSP, HSTS, Referrer-Policy, X-Content-Type-Options). Admin pages `noindex` and `frame-ancestors 'none'` |
| SEC-A05-2 |  | Storage buckets private except `marketing-kit`. Try listing and downloading another user's case photo → refused |
| SEC-A05-3 |  | Staging protected by Vercel authentication. Not indexed by search engines |
| SEC-A05-4 |  | Supabase Auth settings reviewed: sign-up rate limits, OTP expiry, allowed redirect URLs only for STUCO domains, anonymous sign-in protected by CAPTCHA |
| SEC-A06-1 | Outdated components | `pnpm audit` has no high or critical issues. Dependabot or Renovate turned on. Expo SDK still supported |
| SEC-A07-1 | Authentication | OTP brute force: 6 wrong codes → locked. Admin without MFA can't access anything (TC-ADM-64-\*) |
| SEC-A07-2 |  | Password reset links single use, expire, and don't reveal whether an email exists |
| SEC-A08-1 | Integrity | Stripe webhook signature checked (SC-12-1). `main` branch protected. OTA updates only from the CI workflow |
| SEC-A09-1 | Logging | A failed admin login, a refused RLS read and a fraud flag each show up in the logs or audit log. Logs contain no emails, tokens or coordinates (sample 100 log lines) |
| SEC-A10-1 | SSRF | No function fetches a URL supplied by a user. Affiliate URLs stored, never fetched. Places proxy only calls Google |

### 18.2 Mobile (OWASP MASVS, short version)

| ID | Test |
| ----- | ----- |
| SEC-M-1 | Decompile the release APK and inspect the iOS bundle: no secret keys, only public ones |
| SEC-M-2 | No personal data in device logs (`adb logcat`, Xcode console) during sign-up, verification and redemption |
| SEC-M-3 | QR screens blurred in the app switcher |
| SEC-M-4 | Rooted Android and jailbroken iPhone (if available): app works, but redemptions are flagged for review |
| SEC-M-5 | Mocked location on Android: swipe marked unconfirmed and flagged (SC-2-7) |
| SEC-M-6 | Deep links can't trigger actions on their own (e.g. a link can open an offer but never redeem it) |
| SEC-M-7 | Cleartext traffic disabled on Android. App Transport Security on iOS has no exceptions |

### 18.3 External testing

⚠️ A professional penetration test is worth having before handling money at scale, but probably isn't affordable for P1. **Practical P1 option:** the founder and developer run 18.1 and 18.2 themselves, record results in `docs/security/p1-checklist.md`, and book a proper external test before national partnerships (P2). If a free option comes up (university security society, incubator perk), take it.

---

## 19. Beta programme

### 19.1 Plan

| Item | Detail |
| ----- | ----- |
| When | Closed beta from April 2027 (dates to confirm with the sprint plan) |
| Who | About **100 students** (Bath and Bath Spa) and **15 businesses** in Bath |
| Environment | Production backend in "beta" mode, or staging with real-looking data. **Recommendation:** production with the city in `pre_launch` and beta users invited, so real Founding Partner sign-ups carry over to launch. Decide in the sprint plan |
| Apps | TestFlight (iOS), Play internal or closed testing track (Android) |
| Length | 4–6 weeks, two rounds: round 1 (weeks 1–3) with 30 students and 5 businesses, round 2 with everyone |
| Money | Founding Partner checkout in **Stripe test mode** for round 1. Live mode only once SC-12 and SC-13 pass |
| Support | WhatsApp group for students, a separate one for businesses, plus the in-app support form |

### 19.2 How to recruit

| Group | Source | Mix to aim for |
| ----- | ----- | ----- |
| Students | Founder's Bath network, 1–2 societies, course group chats | Both universities, first years and later years, iPhone and Android roughly 50/50, at least 10 who said "not a student" path testers (friends or local staff) |
| Businesses | Founder's network, cafés and barbers near campus and the centre | At least 3 using each redemption method (A, B, C), at least 2 with two or more branches, at least 3 with punch cards, at least 2 on the Free plan |

### 19.3 Tasks for testers

**Students (week 1):** sign up, verify, find three offers near you, redeem one with each method you come across, collect a stamp, save and share an offer, report something (a test report is fine), check your history.

**Businesses (week 1):** sign up or claim your profile, create an offer with Quick Create, link a staff phone, scan five students, add stamps, undo one, reply to a test report, look at your stats.

**Week 2 onwards:** normal use. Founder posts one "try this" task per week in the WhatsApp groups.

### 19.4 Feedback form questions

Short forms, sent at the end of week 1 and at the end of the beta. Use a free form tool. Don't collect more personal data than needed, and say how answers are used.

**Students**

| # | Question | Type |
| ----- | ----- | ----- |
| S1 | How easy was it to sign up? | 1–5 |
| S2 | Did verification with your university email work first time? | Yes / No / I didn't try |
| S3 | If not, what happened? | Text |
| S4 | How easy was it to find offers near you? | 1–5 |
| S5 | Which ways did you redeem? (swipe, staff scanned your code, typed a code at the till) | Multi-choice |
| S6 | Did anything go wrong at the till? | Yes / No + text |
| S7 | Did staff know what to do? | Yes / Mostly / No |
| S8 | How useful are punch cards to you? | 1–5 |
| S9 | How many times did you open STUCO in a typical week? | 0 / 1–2 / 3–5 / 6+ |
| S10 | How likely are you to recommend STUCO to a friend? | 0–10 |
| S11 | What's the one thing you'd change? | Text |
| S12 | Which shops near you should be on STUCO? | Text |

**Businesses**

| # | Question | Type |
| ----- | ----- | ----- |
| B1 | How long did it take to get your first offer live? | \< 5 min / 5–15 / 15–60 / longer |
| B2 | How easy was Quick Create? | 1–5 |
| B3 | Which redemption method did you use, and did it work for your staff? | Choice + text |
| B4 | How many staff used it, and did any struggle? | Number + text |
| B5 | Did you see any misuse (shared codes, screenshots, people not at the till)? | Yes / No + text |
| B6 | How useful are the stats? | 1–5 |
| B7 | Did punch cards work smoothly at a busy time? | Yes / Mostly / No / Didn't use |
| B8 | Would you pay £99 for the first year as a Founding Partner? | Yes / Maybe / No + why |
| B9 | What stopped you using it more? | Text |
| B10 | What's the one thing you'd change? | Text |

### 19.5 Beta success criteria

| Measure | Target |
| ----- | ----- |
| Sign-up completion (started → finished) | ≥ 80% |
| Verification success first time | ≥ 90% of those who try |
| Students redeeming at least once | ≥ 60% |
| Students redeeming in at least 3 of the last 4 weeks | ≥ 30% |
| Redemption failures not caused by business rules (sold out, cooldown, etc.) | \< 5% of attempts |
| Businesses with an offer live within 15 minutes | ≥ 70% |
| Businesses saying staff found it easy | ≥ 80% |
| Crash-free sessions | ≥ 99.5% |
| Open T0 bugs at the end | 0 |
| "Would pay £99" (yes or maybe) | ≥ 50% of beta businesses |

These are proposals. Adjust them once you've seen round 1.

### 19.6 Handling beta feedback

* Every bug goes into the tracker with severity (Part 1) and a PRQ ID.
* Weekly 30-minute triage: founder, UI/UX lead, developer. T0 and T1 fixed before the next build. Everything else goes to the backlog.
* Product feedback (not bugs) goes into the decision log with a yes, no or later.

---

## 20. Release go/no-go checklist

Run before **every store release**, and in full before the **Bath launch**. Every line needs a name and a date. Any ❌ on a "Block" line stops the release.

### 20.1 Quality

| # | Check | Block? |
| ----- | ----- | ----- |
| R1 | All CI workflows green on the release commit (lint, types, unit, pgTAP, Playwright) | Block |
| R2 | Maestro golden paths GP-1 to GP-12 pass on iOS and Android release builds | Block |
| R3 | Manual regression of all T0 test cases done on staging | Block |
| R4 | Special cases SC-1 to SC-16 passed in this release cycle (or unchanged areas confirmed by the developer) | Block |
| R5 | No open T0 bugs. T1 bugs each have an owner and a decision | Block |
| R6 | Performance targets in 17.1 met in the latest PERF-1 to PERF-3 runs | Block for launch, review for later releases |
| R7 | Accessibility: no open T0 or T1 issues | Block |
| R8 | Security checklist 18.1 and 18.2 complete for this release | Block for launch |

### 20.2 Data and backend

| # | Check | Block? |
| ----- | ----- | ----- |
| R9 | Migrations backwards compatible and already applied to production | Block |
| R10 | Generated types match production schema | Block |
| R11 | Restore drill done in the last 3 months (TC-INF-28-1) | Block for launch |
| R12 | All cron heartbeats green for 48 hours on production | Block |
| R13 | Vault secrets present in production. Cron secret matches the Edge Function secret | Block |
| R14 | Production feature flags reviewed: P1b and P2 off, kill switches off | Block |
| R15 | Seed data correct for the city: universities, domains, campus points checked on a map, settings. Every setting in `0019_seed_reference.sql` matches its decision (D01–D62 + D38a), including the Stage C keys for appeal windows, notice periods, privacy-complaint deadlines, partner budget and referral limits, and retention caps | Block for launch |

### 20.3 Money

| # | Check | Block? |
| ----- | ----- | ----- |
| R16 | Stripe live mode: products and prices match the pricing table, tax settings checked with an accountant | Block for launch |
| R17 | Live webhook endpoint registered, signing secret set, one real £ transaction tested and refunded | Block for launch |
| R18 | Stripe test-clock renewal (SC-13) passed in test mode | Block for launch |
| R19 | Founding Partner places set correctly for the city | Block for launch |

### 20.4 Legal and store

| # | Check | Block? |
| ----- | ----- | ----- |
| R20 | Student terms, business terms, partner terms, privacy notice and cookie policy published, with versions in the database | Block for launch |
| R21 | DPIA completed and signed off. Privacy notice matches what the app actually does | Block for launch |
| R22 | ICO registration / data protection fee checked ⚠️ (confirm whether it applies to STUCO) | Block for launch |
| R23 | App Store and Play listings: privacy labels and Data safety form match reality, demo accounts and the review test branch working | Block |
| R24 | Account deletion works inside the app (store requirement) | Block |
| R25 | Sign in with Apple present wherever Google sign-in is offered | Block |
| R26 | Brand name and trademark check done before listings go live (OQ-ARCH-07) | Block for launch |

### 20.5 Operations

| # | Check | Block? |
| ----- | ----- | ----- |
| R27 | Sentry alerts, uptime checks and Stripe failure alerts all firing to the shared channel (test each once) | Block |
| R28 | On-call plan for launch week: who watches alerts, phone numbers, how to turn on kill switches | Block for launch |
| R29 | Help centre articles published for the top 10 student and business questions | Review |
| R30 | Support inbox and WhatsApp numbers working, hours shown | Review |
| R31 | Rollout plan set: Play 10% → 50% → 100%, iOS phased release, with the crash-free threshold (≥ 99.5%) to continue | Block |
| R32 | Release notes and decision log updated | Review |

### 20.6 Sign-off

| Role | Name | Date | Decision |
| ----- | ----- | ----- | ----- |
| Founder (product, money, legal) |  |  | Go / No-go |
| Developer (technical) |  |  | Go / No-go |
| UI/UX lead (design, accessibility, beta feedback) |  |  | Go / No-go |

**Rule:** any single "No-go" with a reason stops the release until fixed or the founder records why it's accepted.

### 20.7 Launch-week watch (first 7 days)

| Check | How often | Action if bad |
| ----- | ----- | ----- |
| Redemption error rate and mix | Every 2 hours during opening hours | If unexpected errors \> 5%: investigate, consider turning off swipe (staff scan still works) |
| Unconfirmed-location rate per branch | Daily | Raise that branch's radius or advise method B |
| Crash-free sessions | Twice a day | Pause rollout below 99.5% |
| "Store wouldn't accept this" reports | Every 2 hours | Contact the business the same day |
| Cron heartbeats, especially `offers_go_live` | Before each scheduled launch drop | Fix before the drop time, or move the drop |
| Sign-ups and verification success | Daily | Check university email delivery if verification drops |
| Partner sign-up spikes | Daily | Review fraud flags |

---

## Test plan complete: how the parts fit

| Part | Use it for |
| ----- | ----- |
| 1 | Setting up environments, test data and devices. Severity definitions |
| 2–3 | Writing automated tests and running manual regression |
| 3 (special cases) | The release-blocking edge cases for money, fraud and privacy |
| 4 | Non-functional checks, the beta, and deciding whether to ship |

### Gaps found across all four parts (to action)

| # | Gap | Owner |
| ----- | ----- | ----- |
| G1 | Business user clean-up after closure: already covered by 0016 (`job_business_user_cleanup`). Test SC-14-8 | Developer |
| G5 | Nightly Stripe reconciliation job not yet built | Developer |
| G6 | Student Guarantee mechanism decided (B3, ADR-012: push the schedule start back 6 months). Verify with Stripe test clocks (OQ-ARCH-05) | Developer, week 1 |
| G7 | City status change is a direct table edit. Acceptable for P1 | — |
| G8 | Daylight saving tests added (SC-16) | Developer |
| (G2–G4 from Parts 1–2) | See those parts | — |

### Next steps

1. Developer turns T0 cases into automated tests first (pgTAP and Edge Function integration), then Maestro golden paths.
2. UI/UX lead runs the accessibility checklist against the Figma designs **before** build, which is much cheaper than fixing later.
3. Developer verifies G6 with Stripe test clocks (OQ-ARCH-05); founder books the beta dates when the sprint plan exists.
4. Store this pack in `docs/qa/` and update it each sprint.
