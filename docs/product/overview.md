# STUCO product overview

> Source: STUCO Feature Specification v3.0 / PRQ v10 — §0.1 (how to read), §0.4 (feature index), §0.5 (data model). Data model amended 2026-12-07 (Stage C, PRQ v11) for D28–D31, D36, D38a, D39, D47, D58 and D59.

## 0.1 How to read this document

**Each feature section covers:** Purpose · PRQ (the linked requirement rows) · Flow · Rules · Edge cases · Track (what the analytics should record, with no personal data).

**Phases:**

* **P1:** Bath launch
* **P1b:** first term after launch
* **P2:** UK scale and money-making features
* **P3:** international
* **P4:** future

**Priority:** Must · Should · Could

**One rule for the whole product:** the server checks every limit, quantity, cooldown and time window. The app only displays them.

## 0.4 Feature index

| Spec | Name | Phase |
| ----- | ----- | ----- |
| F01 | Student sign-up and login | P1 |
| F02 | Student status, verification and graduation | P1 / P1b / P2 |
| F03 | Discovery: feed, map, search | P1 |
| F04 | Deal page | P1 |
| F05 | Digital ID, check methods and redemption | P1 |
| F06 | Limited-quantity, first-visit and scheduled offers | P1 |
| F07 | Punch cards | P1 |
| F08 | Reports and resolution | P1 |
| F09 | Business sign-up and profile | P1 |
| F10 | Creating and editing offers (full form) | P1 |
| F11 | Business app and scanning | P1 |
| F12 | Moderation and admin editing | P1 |
| F13 | Plans: Free and Founding Partner | P1 |
| F14 | Partner programme | P1 |
| F15 | Messaging core (built ready for notifications) | P1 |
| F16 | Brands & Online (affiliate offers) | P1 |
| F17 | Admin: cities, universities, users, settings | P1 |
| F18 | Team, roles, branch permissions | P1 / P1b |
| F19 | Events | P1b |
| F20 | Favourites, following, sharing | P1 |
| F21 | Student profile, settings, history | P1 / P1b |
| F22 | Help, support, marketing kit | P1 |
| F23 | Business analytics | P1 / P1b / P2 |
| F24 | Billing, renewal and conversion | P1 / P1b / P2 |
| F25 | Push notifications and business messaging | P2 |
| F26 | Weekly email and offer value score | P2 |
| F27 | Boost and sponsored placement | P2 |
| F28 | Brand console, codes, till integrations | P2 / P3 |
| F29 | Growth tools | P1 |
| F30 | Privacy, consent, legal | P1 |
| F31 | Security and fraud prevention | P1 |
| F32 | Operations and quality | P1 |
| F33 | International markets | P3 |
| F34 | Admin dashboards | P1 / P1b |
| F35 | Business structure and branch pages | P1 |
| F36 | Quick Create | P1 |
| F37 | Branch-first sign-up and merging businesses | P1 / P1b |

## 0.5 Data model

**User:** id · first and last name · date of birth · login email · personal email · **login identities** (Apple / Google / email) · **says they're a student** (yes/no) · tier (Member / Verified Student / Alumni) · university · hometown (city, country) · interests (up to 5) · partner who referred them (recorded once; the link is cleared once both 5p milestones settle or after 12 months, D38a) · marketing opt-in (with date and time) · **app analytics opt-in** (default No, with date and time; D59) · terms version accepted · **active devices (max 2 while verified)** · status (Active / Suspended / Banned / Pending deletion) · **show student-only offers** (yes/no; default No for people who said they're not a student)

**Verification:** user · method (university email / student ID photo) · university email · university · ID photo (encrypted, P2) · status (Pending / Verified / Rejected / Expired) · reason · verified date · expiry date

**University, campus and city:**

* University: name · email domains · city · status
* Campus: university · location (coordinates) · radius
* City: status (Pre-launch / Live) · launch date (with a history of published launch dates) · number of Founding Partner places (50) · student population (latest published HESA figure, with source, locked before Founding Partner sales open) · Student Guarantee target and Guarantee Date · partner budget % (30)

**Business:** display name · legal name · type · category and tags · description · logo · banner · links · status · owner confirmed (yes/no) · **plan (Free / Founding Partner / Pro)** · **Loyalty switched on (yes/no)** · Founding Partner details (dates, 30% discount) · **default check method (A/B/C)** · **allow swipe when location can't be confirmed (yes/no)** · punch card defaults (time between stamps, stamps per scan, undo window, daily limit) · quality standing · trusted (yes/no) · **opted out of STUCO promotional kits** (yes/no, with date) · closed date

**Branch:** business · name · address · coordinates · swipe radius (10–50 m) · opening hours · closures · phone, Instagram, banner, short description (all optional; use the brand's if empty) · active (yes/no)

**Team:**

* Team member: email · role · branches they can access · permission switches
* Staff device: branch · device name · date linked · last seen · revoked (yes/no)

**Offer:**

* business · branches · title · description · image · terms
* **audience (Students only / Everyone)** · 18+ (yes/no)
* **check method (A screen / B scan / C till code / online link / online code / unique code in P2)** · till code · **show code only at the branch** (yes/no) · web address (can be an affiliate link)
* **quantity (blank = unlimited) · quantity mode (shared / per branch) · quantity per branch · number redeemed so far**
* **how often each person can use it (first visit / day / week / unlimited)** · cooldown (minimum 5 min)
* overall total and daily limits · branch total and daily limits
* **scheduled start** · end date · valid days and times
* status · created by · last edited by · edited by STUCO (yes/no) · featured weight · version number

**Punch cards:**

* Card template: title · stamps needed (5–20) · reward · audience · branches · overrides of the business defaults · expiry · status
* Student card: template · user · number of stamps · status (Active / Reward ready / Completed / Expired / Frozen) · reward grace end (a frozen "Reward ready" card can be redeemed until then; D31)
* Stamp: card · branch · device · staff member · time · reversed (yes/no) · reason

**Redemption:** user · offer · business · branch · device · **method (swipe / offer scan / ID scan / till code shown / link / code)** · **location confirmed (yes/no)** · one-time code · duplicate-check key · time · reversed (yes/no)

**Report or case:** reporter · business · offer · branch · reason · comment and photo · context · priority · status · outcome · assigned admin · business deadline

**Partners:**

* Partner: name · type · university · city · code · status · custom rate · payout details · confirmed 18+ (required; D36) · priority non-cash reward (yes/no; D39)
* Referral: partner · user (cleared on decoupling; D38a) · signed up · verified · first redemption · earning · earning status (Pending / Held / Available / Paid / Rejected / Expired, converted) · fraud flag · decoupled date
* Payout: partner · amount · period · status · reference

**Other:**

* Subscription: business · plan · Loyalty add-on · price · discount · billing period dates · **Year 1 start and end** (anchored to the city launch date) · launch date published at purchase · status (Active / Past due / Cancelled / Free) · Stripe reference
* Content version: before and after · changed by · reason
* Message: type · channel · sender · audience · status · held back (with reason)
* Notification type: name · switched on (yes/no) · counts towards limits (yes/no) · priority
* Event (P1b)
* Consent record (including app analytics and waitlist launch alerts)
* Appeal: who is appealing (business or partner) · what is appealed (case, strike, automatic pause, earning, partner suspension) · decision date · submitted (within 14 days) · reviewer · status (Submitted / In review / Upheld / Overturned / Withdrawn) · written reply and reply due date
* Privacy complaint: user (optional) · email · subject · details · submitted · acknowledgement due (30 days) · acknowledged · status (Received / Acknowledged / Investigating / Resolved / Closed) · outcome · handled by
* Audit log
