# Student flows (1–12)

> Source: STUCO User Flows v1.0 — Part 1.

## Flow 1: Student sign-up

**What it does:** gets a new student into the app in under 60 seconds and records whether they're a student, without forcing them to verify.
**Spec / PRQ:** F01 · STU-01–07, 77, 78, 83 · INF-34 · D01, D06, D08, D09, D38a, D57, D59
**Entry points:** first app launch · partner link (`stuco.app/r/{code}`, which passes `?ref={code}` straight into sign-up through the URL or session; no cookie) · "Sign up to redeem" from a deal page as a guest · student web sign-up
**Screens:** `(auth)/welcome` → `email` → `code` → `about-you` → `student-intent` → `location` → `verify-prompt` → Discover

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;
  classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;

  A([Open app or partner link]) --> B{Came from a partner link?}
  B -->|Yes| B1["Referral code pre-filled: ?ref= from the link URL or session on web, install referrer or paste in the app. No cookie"]
  B -->|No| C
  B1 --> B2["Attribution notice: 'You're joining through {partner}'"]
  B2 --> C["Welcome: Apple, Google, Email, 'Got a code?'"]
  C -->|Apple or Google| D{Provider login succeeded?}
  D -->|No| D1["Login didn't work. Try email instead"]:::fail
  D1 --> E
  D -->|Yes| F{Account with this email already exists?}
  C -->|Email| E[Enter email]
  E --> E1[Enter 6-digit code]
  E1 --> E2{Code check}
  E2 -->|Wrong, attempts left| E1
  E2 -->|Expired| E3["Code expired. Resend after 60 s"] --> E1
  E2 -->|5 wrong| E4["Too many attempts. Try again in 15 min"]:::fail
  E2 -->|Correct| F
  F -->|Yes, profile exists| Z([Discover tab]):::ok
  F -->|No profile yet| G["About you: first name, last name, date of birth, accept terms, marketing box unticked, app analytics box unticked"]
  G --> H{Age 16 or over?}
  H -->|No| H1(["You need to be 16 or over. No account created"]):::fail
  H -->|Yes| I{"Are you a student?"}
  I -->|Yes| I1[student_intent = yes]
  I -->|No| I2["student_intent = no, student-only offers hidden"]
  I1 --> P["Create profile, save consents: terms, marketing, analytics"]
  I2 --> P
  P --> P0{"App analytics box ticked?"}
  P0 -->|"No, the default"| P0a["PostHog never starts. Nothing captured"]
  P0 -->|Yes| P0b["PostHog starts, identified only by analytics_id"]
  P0a --> P1
  P0b --> P1{"Phone limit: max 2 new student accounts in 30 days"}
  P1 -->|Over limit| P2["Too many new accounts on this phone. Contact support"]:::fail
  P1 -->|OK| P3{Referral code valid?}
  P3 -->|No| P4["Code not recognised. Carrying on without it"]:::warn
  P3 -->|Yes or none| J
  P4 --> J["Location: why it helps, then Allow or Choose my city"]
  J -->|Allow| K{System permission granted?}
  K -->|Yes| L
  K -->|No| J1[City or campus picker]
  J -->|Choose my city| J1
  J1 --> L{Said they're a student?}
  L -->|No| Z
  L -->|Yes| M["Unlock student deals: Verify now or Later"]
  M -->|Later| Z
  M -->|Verify now| V[[Flow 3: University verification]]:::jump
```

**Success:** profile created, consents saved (terms, marketing, app analytics, each in `consent_records`), Discover opens. Students who chose "Later" see student-only offers locked with "Verify to unlock".
**Failures:** under 16 · phone sign-up limit · repeated wrong codes.
**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Apple "Hide my email" | Works for login. The university email is collected separately at verification |
| Email already has an account | Logs straight in. No error, no duplicate account |
| App closed halfway | Re-opening resumes at the last unfinished step |
| Name and date of birth from Apple or Google | Pre-filled where provided. The student can still edit them |
| Partner code typed wrong | Shown as a warning. Sign-up never blocks on it |
| Partner link opened in a browser | `stuco.app/r/{code}` passes `?ref={code}` straight into web sign-up through the URL or session. No referral cookie is ever set (D57). The attribution notice tells the student which partner they're joining through |
| Partner link, app path | Android reads the Play Install Referrer and iOS offers to paste the code. If neither works, the student types the code under "Got a code?". There is no web cookie fallback |
| Student already has a referral | A student only ever has one referral. A recorded code can never be changed (D38a, `referral_recorded_at`) |
| Invalid code typed at sign-up | Never blocks sign-up: the profile is created with `partner_applied: false` (D38a) |
| Student signed up without a code | They may add one **once, within 7 days of sign-up**, only while `referral_recorded_at` is null (`referral-attach`, D38a) |
| App analytics box | Unticked by default. PostHog only initialises after the box is ticked, and identifies the student by the random `analytics_id`, never their user ID (D59). They can change it at any time in Settings → Privacy → App analytics (STU-83); switching it off stops capture immediately |
| Phone limit check | Uses a salted installation hash, deleted after 31 days (D06) |
| Location refused at system level | City picker. The app works fully. Never ask again in the same session |

---

## Flow 2: "I've started studying"

**What it does:** lets someone who said "not a student" switch to student mode whenever they enrol. They're never nagged to do this.
**Spec / PRQ:** F02 · STU-30, 79 · D09
**Entry points:** Settings → Student status · a locked student-only offer (only visible if they turned on "Show student-only offers")
**Screens:** `settings/student-status` → `verify/started-studying` → Flow 3

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;

  A([Member opens Settings, Student status]) --> B{What do they choose?}
  B -->|"Show student-only offers" toggle| C["Student offers appear in feed, shown locked"]
  C --> C1([Back to Settings]):::ok
  B -->|"I've started studying"| D["Short explainer: verify with your university email"]
  A2([Taps a locked offer, 'Verify to unlock']) --> D
  D --> E{Continue?}
  E -->|Not now| F([Nothing changes]):::ok
  E -->|Yes| G["Set student_intent = yes and show student offers = yes"]
  G --> H[[Flow 3: University verification]]:::jump
  H --> I{Verified?}
  I -->|Yes| J([Verified Student. Student offers unlocked]):::ok
  I -->|"No, gave up or unknown domain"| K(["Stays Member, student offers still shown locked"]):::fail
```

**Edge cases:** if the student leaves verification part-way, their intent stays "yes", so the "Verify to unlock" prompt keeps showing. That's fine. Switching intent back to "no" in Settings hides student-only offers again. There's no extra endpoint for this flow: it's a profile update followed by Flow 3.

---

## Flow 3: University email verification (incl. unknown domain)

**What it does:** confirms a real student with a code sent to their university email, and upgrades them to Verified Student straight away.
**Spec / PRQ:** F02 · STU-11, 12, 15, 19, 82 · D02, D07 · API `verify-uni-start`, `verify-uni-confirm`
**Entry points:** end of sign-up (Flow 1) · Flow 2 · "Verify to unlock" on any locked offer · Settings → Student status
**Screens:** `verify/index` → `verify/code` → (`verify/unknown-domain`) → welcome screen

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;

  A([Verify screen]) --> B[Enter university email]
  B --> C{Domain check}
  C -->|Staff-only domain| C1["That looks like a staff email. Use your student email"]:::fail
  C1 --> B
  C -->|Unknown domain| U["We don't recognise this university yet. Pick or type your university"]
  U --> U1[Request sent to STUCO]
  U1 --> U2(["Stays Member. 'We'll let you know'"]):::warn
  U2 -.->|Admin approves domain| U3["Inbox: 'You can verify now'"]
  U3 -.-> B
  C -->|Known student domain| D{Email already verified on another account?}
  D -->|Yes| D1["Already verified on another account. Contact support"]:::fail
  D -->|No| E{Code sent less than 60 s ago?}
  E -->|Yes| E1["We've already sent a code. Check your inbox"]:::warn
  E -->|No| F[6-digit code sent to university email]
  E1 --> G
  F --> G[Enter code]
  G --> H{Code check}
  H -->|Wrong, attempts left| H1["Wrong code. X attempts left"] --> G
  H -->|Expired| H2["Code expired. We'll send a new one"] --> F
  H -->|5 wrong| H3["Too many wrong codes. Request a new one"]:::fail
  H -->|Correct| I["Tier = Verified Student, valid 12 months"]
  I --> J{Login email is the university email?}
  J -->|Yes| J1["Add a personal email as backup"]
  J -->|No| K
  J1 --> K[Re-register device]
  K --> L{More than 2 active devices?}
  L -->|Yes| L1["Oldest device signed out"]:::warn
  L -->|No| M
  L1 --> M(["Welcome screen: student offers unlocked, first visits nearby"]):::ok
```

**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Code email lands in junk | The code screen says "Check your junk folder". University filters can be strict, so emails are plain text |
| Subdomain (e.g. `dept.bath.ac.uk`) | Matched to the parent domain automatically |
| Domain approved later | The student gets an inbox message but **still has to confirm by code**. Nobody is verified without proof |
| Partner referral | Verification triggers the partner's first 5p earning in the background. Nothing to show the student |
| Signed out on another phone | That phone shows "You've been signed out on this phone" and returns to login |
| Rate limits | 5 attempts an hour per user. Shown as "Too many attempts. Try again in a minute" |

---

## Flow 4: Yearly re-check and Alumni ⛔ P1b

**What it does:** catches graduation without anyone having to report it. If a student's university email stops working, they choose to re-verify or continue as Alumni.
**Spec / PRQ:** F02 · STU-17, 18 · D02
**Entry points:** reminder in inbox/email 30, 7 and 1 day before expiry · prompt on app open after expiry
**Note:** first verifications expire in September 2028, so this only needs to be built during P1b.

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;
  classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;

  A(["Reminder: verification ends in 30, 7 or 1 days"]) --> B{Student taps 'Confirm now'?}
  B -->|Yes| C[One-tap: code sent to same university email]
  C --> D{Email delivered?}
  D -->|Bounced| G
  D -->|Delivered| E[Enter code]
  E --> F{Correct?}
  F -->|Yes| F1([Verified for another 12 months]):::ok
  F -->|No or ignored| X
  B -->|Ignored| X{Expiry date passed?}
  X -->|Not yet| A
  X -->|Yes| X1["Tier set to Alumni automatically"]
  X1 --> G["Graduation prompt on next app open"]
  G --> H{Choice}
  H -->|"Re-verify, e.g. postgraduate"| H1[[Flow 3 with new or same email]]:::jump
  H -->|Continue as Alumni| I(["Alumni: wallet, stamps and history kept. Student-only offers locked"]):::warn
```

**Edge cases:** Alumni still see all "Everyone" offers and keep their punch cards. If the login email was the university email and they never added a backup, the prompt asks for a personal email first, so they don't lose access.

---

## Flow 5: Discovery (feed → deal → redeem)

**What it does:** shows what's worth it nearby without searching, then sends the student to the right redemption method.
**Spec / PRQ:** F03, F04, F16, F35 · STU-23–32, 34, 38, 39, 40, 71, 72, 84 · D60, D61
**Entry points:** Discover tab · Browse map · search · shared link · "You're here" card
**Screens:** `discover` · `browse` · `search` · `b/[brand]/[branch]` · `offer/[id]`

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;
  classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;

  A([Open Discover]) --> B{Location available?}
  B -->|Yes| C[Feed for current position]
  B -->|No| B1[Feed for chosen city or campus]
  B1 --> C
  C --> D{Fewer than 5 live offers within 10 km?}
  D -->|Yes| D1[[Flow 27: Waitlist and suggest a business]]:::jump
  D -->|No| E{Inside a branch area?}
  E -->|Yes| E1["'You're here' card at top: offers and card progress"]
  E -->|No| F
  E1 --> F["Rows: Going fast, Starting soon, First visits, Top picks, Brands and Online, Your punch cards"]
  F -.-> F0["Limited counts and countdowns show 'Live count — not reserved; first N to redeem in store'. Brands and Online header shows the affiliate disclosure"]
  F --> G{How do they browse?}
  G -->|Tap offer card| J
  G -->|Map pin| H[Branch page] --> J
  G -->|Search| S[Search results] --> J
  G -->|Swipe on You're here card| R6[[Flow 6: Method A]]:::jump
  J[Deal page] --> K{Button state}
  K -->|Guest| K1["Sign up to redeem"] --> K1a[[Flow 1]]:::jump
  K -->|Student-only, not verified| K2["Verify to unlock"] --> K2a[[Flow 3]]:::jump
  K -->|Scheduled| K3[[Flow 10: Countdown]]:::jump
  K -->|"Outside valid times, cooldown, used, all gone"| K4[Greyed button with reason]:::fail
  K -->|Can redeem| L{Business's check method}
  L -->|A Swipe| R6
  L -->|B Offer QR| R7[[Flow 7]]:::jump
  L -->|C Till code| R8[[Flow 8]]:::jump
  L -->|Online| R8a["'Online' badge, and above the button: 'Ad · Affiliate link — STUCO may earn a commission at no extra cost to you'"]
  R8a --> R9["Go to site: tracked link opens in system browser"]:::ok
```

**Greyed button wording** (from F04): "Available Mon–Thu from 14:00" · "Available again in 4 min" · "Used ✓" · "All gone today" · "All gone at this branch".

**Mandatory upfront copy** (D61, STU-84). It is always visible on the card or page itself, never hidden behind a tap:

* Next to every limited count or countdown: **"Live count — not reserved; first N to redeem in store"**. The count comes from real server data, never a client-side or invented number.
* In the Brands and Online row header and above every online offer button: **"Ad · Affiliate link — STUCO may earn a commission at no extra cost to you"**. The existing "Online" badge stays on the offer alongside it.
**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Non-student | Student-only offers aren't in the feed at all, unless they've turned the toggle on |
| Under 18 | 18+ offers (including alcohol) hidden everywhere, gated on date of birth (D60) |
| No signal | Cached feed shown with "Last updated 10:42" |
| Student moves more than 300 m | Feed refreshes when the app comes back to the foreground |
| Single-location business | Brand page and branch page are combined. The word "branch" never appears |
| Affiliate offer, students only, not verified | "Verify to unlock" instead of "Go to site" |

---

## Flow 6: Method A, swipe (incl. location not confirmed, too far, offline)

**What it does:** the default way to redeem. The student swipes at the branch and staff simply look at a live confirmation screen.
**Spec / PRQ:** F05 · STU-49, 51, 72 · INF-43 · D11–D13 · API `redeem-swipe`
**Entry points:** "Redeem" on a deal page · swipe on the "You're here" card
**Screens:** `offer/[id]/redeem-swipe` → `offer/[id]/confirmed`

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;
  classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;

  A([Deal page opens]) --> A1[Location fetched quietly in background]
  A1 --> B[Student taps Redeem and swipes slider]
  B --> C{Internet connection?}
  C -->|No| C1["No connection. Ask staff to scan your offer QR"]:::fail
  C1 --> C2[[Flow 7: Method B]]:::jump
  C -->|Yes| D{Location fix less than 60 s old?}
  D -->|No| D1["Your location is out of date. Try again"]:::warn --> B
  D -->|Yes| E{Distance to branch}
  E -->|"too_far: beyond radius + min(accuracy, 200 m)"| E1["You need to be at the branch to redeem"]:::fail
  E -->|"confirmed: accuracy ≤ 50 m, not mocked, within radius + min(accuracy, 20 m)"| G
  E -->|"unconfirmed: otherwise within radius + min(accuracy, 200 m)"| F{Business allows unconfirmed location?}
  F -->|No| F1["We can't confirm your location. Ask staff to scan your offer QR"]:::fail
  F1 --> C2
  F -->|Yes| G{"Offer rules: tier, valid times, frequency, cooldown, limits, quantity"}
  G -->|Blocked| G1["Reason shown, e.g. Used, Available again in 4 min, All gone"]:::fail
  G -->|Passes| H{Location confirmed?}
  H -->|Yes| I(["Confirmation: animation, live clock with seconds, first name, tier, 4-digit code"]):::ok
  H -->|No| I2(["Same confirmation with amber 'Location not confirmed' label"]):::warn
  I --> J{Staff accept it?}
  I2 --> J
  J -->|Yes| K([Student gets the offer]):::ok
  J -->|No| L[[Flow 12: Store wouldn't accept this]]:::jump
```

**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Connection drops after swiping | The app retries automatically and shows **the same** confirmation and code. Never a second redemption |
| Screenshot shown to staff | The clock is frozen and the code is old. The live clock is the visual proof |
| Phone clock wrong | The clock uses server time, so it's still correct |
| Offer set to staff scan only (`staff_scan`, D11) | The deal page shows the Offer QR (method B) instead of the slider. A swipe sent anyway is refused on the server with `swipe_not_allowed` |
| Indoors, e.g. shopping centre | This is when the amber label or the method B fallback appears most. Design the fallback button prominently |
| Worked example of the server rule | Radius 15 m, student 36 m away at 25 m accuracy: not `confirmed` (36 m is more than 15 + 20 = 35 m) but `unconfirmed` (36 m is within 15 + 25 = 40 m). No accuracy reported counts as 200 m |
| Raw GPS | Stored only in `private.location_samples` and purged within 24 hours (the purge runs every 5 minutes, and the 24-hour cap is enforced in SQL) |

**Design note:** keep the confirmation screen readable from about 1 m away by a busy barista. Big tick, big time, big code, brightness raised.

---

## Flow 7: Method B, offer QR scan

**What it does:** the student shows a personal QR code for one offer. Staff scan it, the offer is already selected, and one tap confirms.
**Spec / PRQ:** F05, F11 · STU-80 · BA-07–11, 17 · D10 · API `scan`, `scan-action`
**Entry points:** "Redeem" on an offer using method B · fallback from Flow 6
**Screens:** student `offer/[id]/redeem-qr` · business `(staff)/scan` → `(staff)/result`

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;

  subgraph STU [Student app]
    A([Taps Redeem]) --> B["Offer QR shown, refreshes every 30 s, works offline"]
    R2(["Phone shows confirmation screen"]):::ok
  end
  subgraph BIZ [Business app]
    C[Staff open camera] --> D{QR scans within 4 s?}
    D -->|No| D1["Type member code instead (K7P4Q-42X, D10)"]
    D -->|Yes| E
    D1 --> E[Send to server]
    G["Result: offer pre-selected, first name, tier, university"] --> H[Staff tap Confirm]
    J(["Full-screen green tick, undo available"]):::ok
  end
  B --> C
  E --> F{Code checks}
  F -->|Not a STUCO code| F1["That's not a STUCO code"]:::fail
  F -->|Older than about 90 s| F2["Code expired. Ask the customer to reopen it"]:::fail
  F -->|Already used| F3["This code has already been used. Ask for a fresh one"]:::fail
  F -->|Customer's phone signed out| F4["This customer's phone was signed out"]:::fail
  F -->|Device not linked to branch| F5["This device has been removed. Ask your manager"]:::fail
  F -->|Valid| G
  H --> I{Offer rules pass?}
  I -->|No| I1["Staff reason, e.g. Already used on date, All gone at this branch"]:::fail
  I -->|Yes| J
  J --> R2
```

**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Student has no signal | The QR still works: it's made on the phone. The staff device needs signal |
| Scanned an Offer QR for a different offer than staff expected | The result shows the offer from the QR. If staff try another offer: "This code is for a different offer" |
| Staff wait more than 2 minutes before confirming | "Scan again" (the scan session has expired) |
| Owner or manager scanning on their own phone | Same flow, as long as they manage that branch |
| Mistake | Undo within the owner's undo window (default 2 min) |

---

## Flow 8: Method C, till code reveal

**What it does:** shows the business's own code for staff to type into their till. Each reveal counts as a redemption.
**Spec / PRQ:** F05 · STU-50 · BP-41, 99 · API `reveal-code`
**Entry points:** "Show code" on an offer using method C · online offers with a code ("Get code")
**Screens:** `offer/[id]/code`

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;

  A([Taps Show code]) --> B{Student-only offer and not verified?}
  B -->|Yes| B1["Verify to unlock"]:::fail
  B -->|No| C{Already revealed in this frequency window?}
  C -->|Yes| C1(["Same code shown again, not counted again"]):::ok
  C -->|No| D{Business set 'reveal only at branch'?}
  D -->|Yes| E{Location check}
  E -->|Too far| E1["You need to be at the branch"]:::fail
  E -->|Unconfirmed and not allowed| E2["We can't confirm your location"]:::fail
  E -->|OK| F
  D -->|No| F{"Offer rules: limits, quantity, cooldown"}
  F -->|Blocked| F1[Reason shown]:::fail
  F -->|Passes| G(["Code shown large with Copy button, branch and valid times"]):::ok
  G --> H{Staff accept the code?}
  H -->|No| H1["Store wouldn't accept this"]:::warn
```

**Edge cases:** reveals **can't be undone**, because the code has been seen. Re-showing within the same day (or week, or cooldown, depending on frequency) is free, so a student who closes the app and re-opens it in the queue isn't penalised. On the business side, choosing method C for a student-only offer shows the warning: "Codes can be shared with non-students. We recommend Swipe."

---

## Flow 9: First-visit and limited offer sold-out paths

**What it does:** shows how "first visit only" and "first N to redeem" behave, including when they've run out. There's no claiming or reserving.
**Spec / PRQ:** F06 · STU-45, 46, 84 · BP-35, 92 · D20, D21, D24, D61
**Entry points:** "Going fast" and "First visits" rows · any deal page · staff scan results

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;

  A([Deal page]) --> B{Offer type}
  B -->|First visit only| C{"Has this person redeemed anything at this business before?"}
  C -->|Yes| C1["Used ✓. Staff see: Already used their first-visit offer"]:::fail
  C -->|No| R
  B -->|Limited: first N| D["Badge: 'X left at this branch' with 'Live count — not reserved; first N to redeem in store' next to it"]
  D --> D1{20% or less left?}
  D1 -->|Yes| D2["Running low"]:::warn --> E
  D1 -->|No| E{Units left at this branch?}
  E -->|0| F["All gone at this branch"]:::fail
  F --> F1{Other branches still have some?}
  F1 -->|Yes| F2[List of nearby branches with stock]
  F1 -->|No| F3(["All gone. Saving doesn't reserve anything"]):::fail
  E -->|Yes| R[Student redeems by business's method]
  R --> S{Last unit taken by two people at the same moment?}
  S -->|Lost the race| S1["All gone at this branch"]:::fail
  S -->|Got it| T(["Redeemed. Count updates for everyone"]):::ok
```

**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Sold out while the student walks to the shop | Live count shows the risk, and the upfront "not reserved" copy makes it clear. This urgency is intended |
| Where the count comes from | Always the real server count for that branch or offer. Never a client-side estimate, a rounded-down figure or a fake "only a few left" |
| Offer ends before quantity runs out | It simply ends. Nothing is left "claimed but unused" |
| Shared quantity across branches | One number for the whole business. Running out anywhere means "All gone" everywhere |
| Business raises the quantity later | The offer re-opens automatically |
| Undo by staff | The unit goes back and the count rises again |

**Design note:** never use wording like "Claim" or "Reserve". Use "X left" and "Redeem in store". The D61 line **"Live count — not reserved; first N to redeem in store"** sits next to every limited count or countdown and is never hidden behind a tap (STU-84).

---

## Flow 10: Scheduled offer countdown

**What it does:** shows a future offer with a countdown so launch-week offers build excitement. It goes live automatically.
**Spec / PRQ:** F06 · STU-76, 84 · BP-36 · ADM-65 · D23, D61
**Entry points:** "Starting soon" row · shared link · admin launch schedule

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;
  classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;

  A([Business sets a future start, or admin applies launch schedule]) --> B[STUCO approves the offer]
  B --> C[Status: Scheduled]
  C --> D["Appears in 'Starting soon' with countdown"]
  D --> E[Student opens deal page]
  E --> F["Button greyed: Starts at 12:00, countdown ticking"]
  F --> G{Student saves it?}
  G -->|Yes| G1["Saved. Note: saving doesn't reserve one"]:::warn
  G -->|No| H
  G1 --> H{Start time reached?}
  H -->|No| F
  H -->|Yes| I[Goes live automatically, page updates live]
  I --> J[Button becomes Redeem]
  J --> K[[Flow 5: redeem by business's method]]:::jump
  K --> L([Redeemed]):::ok
```

**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Student taps Redeem the second it goes live | Allowed even if the background job hasn't flipped the status yet |
| Phone clock wrong | Countdown uses server time |
| Admin moves the start time | Countdown updates the next time the page loads |
| Limited and scheduled together | Countdown first, then "X left". Both carry "Live count — not reserved; first N to redeem in store" next to them (D61). Expect a rush at the start time |
| Notifications | None at launch. Awareness comes from the "Starting soon" row, posters and societies |

---

## Flow 11: Punch card stamp and reward

**What it does:** staff add stamps by scanning the student's ID QR. The student's card updates instantly. Rewards are only claimed by staff scan.
**Spec / PRQ:** F07 · STU-52, 53 · BA-12–14, 31 · BP-100 · D14–D17, D31
**Entry points:** student shows ID QR from the ID & Wallet tab · staff scan screen
**Screens:** student `wallet` · business `(staff)/scan` → `(staff)/result`

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;

  A([Student shows ID QR or backup code]) --> B[Staff scan]
  B --> C{Scan valid and device linked to this branch?}
  C -->|No| C1["Code expired, or device removed"]:::fail
  C -->|Yes| D{Business has punch cards on?}
  D -->|"No, Loyalty switched off"| D2{"Card was 'Reward ready' when frozen and still inside its 30-day grace?"}
  D2 -->|No| D1["Punch cards are switched off"]:::fail
  D2 -->|Yes| D3["Result shows the frozen 'Reward ready' card only. No stamps can be added"]
  D3 --> N2(["Staff tap Redeem reward: reward given, card completed. No new card while punch cards are off"]):::ok
  D -->|Yes| E["Result: first name, tier, cards valid here with progress"]
  E --> F{What do staff do?}
  F -->|Add stamps| G["Tap +1, +2 or +3"]
  G --> H{"Checks: max per scan, time since last stamp, daily limit"}
  H -->|Too many| H1["Max 3 stamps per scan"]:::fail
  H -->|Too soon| H2["Next stamp available in X min"]:::fail
  H -->|OK| I["Stamps added. Student phone updates within a second"]
  I --> J{Card full?}
  J -->|No| K(["Card shows e.g. 5 of 10"]):::ok
  J -->|Yes| L(["Reward ready. Extra stamps start a new card"]):::ok
  F -->|Redeem reward| M{Card reward ready?}
  M -->|No| M1["This card isn't full yet"]:::fail
  M -->|Yes| N(["Reward given, new card starts"]):::ok
  K --> U{Mistake?}
  L --> U
  U -->|Yes, within undo window| U1["Undo: stamps removed, card recounted"]:::warn
  U -->|Window passed| U2["Too late to undo. Ask your manager to correct it"]:::fail
```

**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Student tries to add a stamp themselves | Not possible. No self-stamping anywhere in the student app |
| Offer QR scanned instead of ID QR | "Stamps need the customer's ID QR, not an offer code" |
| Redeem an offer and add a stamp in one visit | Both from one scan, within the 2-minute session |
| Back-to-back coffees | Allowed by default (0 min gap). The owner can set a gap |
| Manager corrects stamps | Done in the portal with a reason (in-app corrections come later) |
| Business switches punch cards off | Incomplete cards show greyed: "Paused by the business. Your stamps are kept for 12 months". They're restored if Loyalty comes back on within 12 months (D31) |
| Card already "Reward ready" when punch cards are switched off | The reward must be honoured for 30 days. Staff can still redeem it by scan until `reward_grace_until`; no new stamps can be added. The student sees "Reward still available until {date}". After that date it stays frozen with the others, and comes back as "Reward ready" if Loyalty is switched on again within 12 months (BA-13) |
| Business closes its STUCO account | All stamps and unclaimed rewards expire immediately (D31). Cards show "Expired: this business has left STUCO" and staff can no longer redeem them |
| Undo after newer stamps | "Undo the newer stamps first" |

---

## Flow 12: Report "Store wouldn't accept this"

**What it does:** lets a student report a refused offer in 2 taps while still in the shop, and makes sure the business and STUCO resolve it.
**Spec / PRQ:** F08 · STU-58–60 · BP-44, 45, 104 · ADM-18–21, 74 · D47, D48
**Entry points:** button on the deal page · on any redemption error · on the confirmation screen · history entry (later)

```mermaid
flowchart TD
  classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
  classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
  classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;
  classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;

  A([Taps 'Store wouldn't accept this']) --> B["Explainer card: 'How STUCO works', to show staff"]
  B --> C{Staff accept after seeing the card?}
  C -->|Yes| C1([No report needed]):::ok
  C -->|No| D["Tap 2: Send report. Optional comment and photo"]
  D --> E{Open case for same offer and branch in last 24 h?}
  E -->|Yes| E1[Report added to that case]
  E -->|No| E2[New case, high priority]
  E1 --> F
  E2 --> F["Business notified: inbox and email, 48 h to reply"]
  F --> G{Business replies within 48 h?}
  G -->|"No, reminders at 24 h and 44 h"| G1[Escalated to STUCO admin]:::warn
  G -->|Yes| H[STUCO reviews case]
  G1 --> H
  H --> I{Outcome}
  I -->|Upheld| I1["Strike given. Option to give the student the offer back"]
  I1 --> I2{3 upheld in 30 days?}
  I2 -->|Yes| I3[Offer paused automatically]:::fail
  I -->|Not upheld| J
  I2 -->|No| J
  I3 --> J(["Student told the outcome in inbox"]):::ok
  I1 -.-> AP[[Flow 20: business may appeal within 14 days]]:::jump
  I3 -.-> AP
```

**Edge cases**

| Situation | What happens |
| ----- | ----- |
| Student wants to follow progress | Updates arrive in the inbox and by email, and the "My reports" list (STU-60) shows each report's status and outcome. Both are IN at launch (scope v2) |
| Several students report the same refusal | Grouped into one case, so the business sees one issue with a count |
| Business sees the report | Student's first name and time only. **Never** their email or phone |
| Location data | Never attached to the report |
| Rate limit | 10 reports a day per student |
| Offer given back | The student can redeem again, even if it was first-visit only |
| Business appeals the outcome | The business has 14 days to appeal an upheld report, strike or automatic pause (D47, BP-104). If the appeal succeeds the strike or pause is reversed. The student isn't asked to do anything, and the offer given back stays theirs |
