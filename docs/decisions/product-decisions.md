# Product decisions register (D01–D62 + D38a)

> Source: STUCO Feature Specification v3.0 / PRQ v10 — §0.3, amended by the Stage C legal and product update (PRQ v11, 2026-12-07). Every value is editable in admin settings (ADM-67). Decision numbers are permanent.
>
> **Stage C amendments (2026-12-07):** D06, D28, D29, D30, D31, D36, D38, D39, D47 and D50 amended in place; D38a inserted directly after D38 (so no existing number moves); D56–D62 added. The closed questions these settle are listed in [open-questions.md](open-questions.md#closed).

## 0.3 Decisions register

Every value below can be changed in the admin settings page (ADM-67).

**Students and accounts**

| # | Decision |
| ----- | ----- |
| D01 | Minimum age **16**. Offers marked 18+ are hidden from under-18s |
| D02 | Student verification lasts **12 months**, then the student re-confirms with one tap |
| D03 | UK launch: **university email only**. Student ID photo: P2 in the UK, required in India |
| D04 | When staff scan, they see **first name, tier badge and university only. No photo** |
| D05 | Account deletion: hidden immediately. Can cancel within **7 days**. Fully deleted within **30 days** |
| D06 | Max **2 new student accounts per phone in 30 days**. The salted installation hash used for this check is purged after **31 days** |
| D07 | A Verified Student account can be logged in on max **2 devices**. A third login signs out the oldest |
| D08 | **Login.** Students: Apple, Google or email code. Businesses: Google, Apple or email and password. Accounts with the same email are merged automatically |
| D09 | Sign-up asks **"Are you a student?"** Non-students never see a verification prompt, and student-only offers are hidden from them by default (they can switch that off). They can verify at any time |

**Redemption and stamps**

| # | Decision |
| ----- | ----- |
| D10 | Personal QR codes (ID and offer) change every **30 s**. The code for linking a staff device lasts **60 s** and works **once** |
| D11 | Each business picks a check method: **A** (default, recommended), **B** or **C**. It can also be set per offer. Online offers use a link or code. Unique single-use codes come in P2 |
| D12 | Swipe works within **15 m** of the branch by default (adjustable **10–50 m** per branch). The phone's location must be accurate to **≤50 m** |
| D13 | If the location can't be confirmed, the confirmation screen still appears with an amber **"Location not confirmed"** label, and staff decide whether to accept it. On by default. Businesses can switch it off |
| D14 | Stamps: **staff only**, by scanning the ID QR or typing the backup code. Up to **3 per scan** (owner can set 1–10) |
| D15 | Time between stamps: **0 min** by default, set per business (0–240). Each punch card can override it |
| D16 | Undo window: **2 min** (owner can set 0–30). Owners and managers can correct stamps manually, with a reason |
| D17 | Punch card rewards can only be claimed by **staff scan** |
| D18 | Minimum gap between uses of an unlimited offer: **5 min** |

**Offers**

| # | Decision |
| ----- | ----- |
| D19 | **One offer type.** Audience: **Students only / Everyone**. Members and Alumni see Everyone offers |
| D20 | Quantity: **unlimited** or **first N to redeem** (any number from 1), either shared across branches or set per branch. **No claiming or reserving.** The offer ends when it sells out or reaches its end date |
| D21 | How often each person can use it: **First visit only** (once per business) / once a day / once a week / unlimited |
| D22 | Limits can be set for the whole offer and per branch, as a total and/or per day |
| D23 | Scheduled start times show a countdown. Admins plan the **launch schedule** for a city's opening week |
| D24 | "Running low" shows at **≤20%** of the quantity left. "All gone" at 0 (per branch) |
| D25 | City launch target: **≥30 businesses**, **≥15 offering a limited-quantity or first-visit free item**, **≥300 limited items in total**, and **a first-visit offer from every business** |

**Plans and billing**

| # | Decision |
| ----- | ----- |
| D26 | **Launch plans: Free or Founding Partner only** |
| D27 | Free: **1 location, 1 live offer, 1 staff device, basic analytics, no punch cards, 1 upcoming event (from P1b)** |
| D28 | Founding Partner: **£99 for the first location + £49 for each extra location**, for Year 1. Includes everything, including punch cards. **50 places per city**. Year 1 runs **12 months from the city's published launch date**; set-up before launch is free. Launch delays shift Year 1 and the Guarantee Date. A delay of **more than 60 days** past the launch date published at the time of payment entitles the business to a **full pre-launch refund** |
| D29 | Student Guarantee: if a city doesn't reach **2,000 verified students** (or **8%** of its students, whichever is lower) within **6 months** of launch (the **Guarantee Date**), Founding Partners get **6 extra months free**. "Its students" means the **latest published HESA student population**, fixed and locked on the city launch page **before Founding Partner sales open**. The Guarantee applies automatically, and only to **active, paid-up Founding Partners in Good Standing on the Guarantee Date**. It is the **sole remedy**: never a cash refund |
| D30 | After year 1, Founding Partners move automatically to **Pro (£129 a year + £79 per extra location)**, plus **Loyalty (£70 a year)** if punch cards are switched on. They keep **30% off for life**: 30% off the prevailing UK standard list prices (Pro, extra locations, Loyalty) for as long as they stay **continuously on a paid plan** (including the 14-day payment retry window). The discount **ends permanently** on downgrade to Free, account closure, or non-payment after the retries. Reminders go out **30 and 7 days** before renewal. They can choose Free instead at any time |
| D31 | Owners can switch Loyalty (punch cards) on or off. **Adding a location, or switching Loyalty ON (on Pro), mid-term is billed immediately pro rata** (an extra location in Founding Partner Year 1 is £49 pro rata). **Removing a location or switching Loyalty OFF gives no cash refund** and reduces billing at the next renewal; a removed location slot can be reassigned until renewal. When Loyalty is switched off while the business stays on STUCO, cards are hidden, incomplete stamps are **frozen for 12 months** (restored if Loyalty is switched back on within that time), and completed "Reward ready" cards must be **honoured for 30 days**. **Closing the account expires stamps and unclaimed rewards immediately** |
| D32 | Plan limits apply to the whole business. On downgrade, content over the limit is **paused, never deleted** |
| D33 | Failed payments: Stripe retries for **14 days**, with emails on days 0, 3, 7 and 14. If still unpaid, the business moves to Free |
| D34 | No free trial or monthly billing at launch (both P2). Admins can change plans by hand |
| D35 | Owner approval of content created by managers: **off by default** |

**Partners**

| # | Decision |
| ----- | ----- |
| D36 | **10p per verified student:** 5p when the student verifies, 5p at their first redemption **within 12 months of sign-up**. Minimum age for **all Partner accounts** (cash and non-cash) is **18+** |
| D37 | Bonuses: **£5 at 100** verified students, **£20 at 500** |
| D38 | Earnings are held for **14 days**, then paid monthly once they reach **£10**. Partners have **14 days to appeal** held or rejected earnings or a suspension (human review, reasoned written reply within **10 working days**) |
| D38a | Referral link decoupling: a nightly job clears the link between a student and their referring partner (`referrals.user_id` and `profiles.partner_id`) once **both 5p milestones have settled past the 14-day hold** (and there is no fraud flag), or **12 months after sign-up**, whichever comes first. Aggregate counts, bonuses and 6-year payout records stay intact. First redemptions **more than 12 months after sign-up** do not earn the second 5p. A student can only ever have one referral: a second referral code can never be added (`referral_recorded_at`) |
| D39 | The partner budget is up to **30% of the city's revenue**. The founder adds **£0** to it. Cash earnings queued because the budget is exhausted stay queued for up to **12 months after `hold_until`**; if still unpaid, cash eligibility expires (`expired_converted`) and converts to **priority non-cash reward eligibility**. Partner statements show whether the budget is funded |

**Notifications**

| # | Decision |
| ----- | ----- |
| D40 | **At launch:** no push notifications, no marketing messages, and no push permission prompt. Only essential email and in-app inbox messages are sent |
| D41 | When switched on (P2): max **1 a day / 3 a week**, at least **4 h** apart. None between **22:00 and 08:00**. Max **1 per business per student per week** |
| D42 | Which businesses can send (P2): on Pro or above, live **≥30 days**, Good standing, no upheld report in the last 30 days, ownership verified. **Pro 2 a month, Pro + Loyalty 4.** Audience must be **≥50** students. The **first 3 are approved manually**. Sending only between **10:00 and 20:00** |
| D43 | If **more than 1%** of recipients opt out after a send, that business is paused automatically |
| D44 | Sponsored offers in the feed (P2): max **1 in every 6 cards**, **1 per row**, **never the first card** |
| D45 | Weekly email (P2): **Thursday 17:00**, up to **8 deals**, max **2 sponsored**, only offers with a value score of **60+** |
| D46 | Boost (P2): from **£2 a day**, radius **1–5 km**, running **3–14 days** |

**Quality and data**

| # | Decision |
| ----- | ----- |
| D47 | Strikes: **3 upheld reports in 30 days** pause the offer and set the business to "At risk". **2 automatic pauses in 90 days** trigger an account review. Strikes expire after 90 days. Businesses have **14 days to appeal** an upheld report, strike or automatic pause (human review, reasoned written reply within **10 working days**) |
| D48 | Response times: content review **24 h**. "Store refused" reports **4 working hours**. Other reports **48 h**. Businesses must reply within **48 h** |
| D49 | Support replies: businesses **24 h**, students **48 h**. WhatsApp **Mon–Fri 9:00–18:00 UK time** |
| D50 | Data retention: closed cases **24 months** · admin audit logs **24 months** · privacy complaints **24 months after closure** · in-app inbox **12 months** · redemptions and affiliate clicks anonymised after **36 months** · rejected ID photos **30 days** · raw swipe GPS **≤24 h** (hard-capped) · sign-up device hash **31 days** · referral `user_id` link cleared per D38a · billing, accounting and partner payout records **6 years** · accounts inactive for **24 months** get a warning and are deleted 30 days later. The 6-year financial records have a documented retention period; there is no automatic deletion job for them |
| D51 | Waitlist shown when there are **fewer than 5 live offers within 10 km** |
| D52 | Holiday periods: **15 Dec–7 Jan**, **±10 days around Easter**, **15 Jun–15 Sep**. Can be adjusted per university |
| D53 | Languages: **English** at launch. India: English, then Hindi. Switzerland: English and German, then French |
| D54 | Quality: accessibility to **WCAG 2.2 AA**. Feed loads in **under 2 s** on 4G. Scan result in **under 1 s** |
| D55 | If something fails: lose no more than **24 h** of data, and be back online within **4 h** |

**Legal, privacy and consumer**

| # | Decision |
| ----- | ----- |
| D56 | Terms changes: **30 days' advance notice** (email + in-app or portal inbox) for material or adverse changes to the Student, Business and Partner terms. Minor clarifications and urgent legal or security updates may apply immediately |
| D57 | Cookies: **strict opt-in** (Option B). Only Strictly Necessary cookies load before consent. Preferences and Analytics default **Off**. Equal-weight **Accept all / Reject all / Customise**. **No persistent referral cookie** and no marketing cookies. Re-prompt every **12 months**. A footer "Cookie settings" link lets people withdraw consent |
| D58 | Privacy complaints (s. 164A DPA 2018): an accessible online form (`/legal/privacy-complaint`) plus email, acknowledgement within **30 days** (internal alert at **day 21**), investigation without undue delay, a written outcome, an internal log, and age-appropriate wording (16+) |
| D59 | App analytics: PostHog EU is **strict opt-in (default Off)** on web and mobile and only initialises after explicit consent; turning it off stops capture immediately. PostHog identifies people only by the random **`analytics_id`** (migration `0018`), never the Supabase user ID |
| D60 | Alcohol and 18+ offers (CAP Code s. 18): **date-of-birth gated** in the app, and never included in untargeted print posters, campus flyers, partner templates, or organic social posts where **more than 25%** of the audience may be under 18 |
| D61 | Mandatory upfront copy: **"Live count — not reserved; first N to redeem in store"** next to every limited count or countdown (never hidden behind a tap); **"Ad · Affiliate link — STUCO may earn a commission at no extra cost to you"** in the Brands & Online header and above every online offer button. The existing "Online" badge stays on online offers alongside this disclosure |

**Business accounts**

| # | Decision |
| ----- | ----- |
| D62 | Acting owners: an **owner-invite reminder at 60 days**. If ownership is still unconfirmed, an admin may restrict features or suspend the account after review |
