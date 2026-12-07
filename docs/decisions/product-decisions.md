# Product decisions register (D01–D55)

> Source: STUCO Feature Specification v3.0 / PRQ v10 — §0.3. Every value is editable in admin settings (ADM-67). Decision numbers are permanent.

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
| D06 | Max **2 new student accounts per phone in 30 days** |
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
| D28 | Founding Partner: **£99 for the first location + £49 for each extra location**, for year 1. Includes everything, including punch cards. **50 places per city** |
| D29 | Student Guarantee: if a city doesn't reach **2,000 verified students** (or **8%** of its students, whichever is lower) within **6 months** of launch, Founding Partners get **6 extra months free** |
| D30 | After year 1, Founding Partners move automatically to **Pro (£129 a year + £79 per extra location)**, plus **Loyalty (£70 a year)** if punch cards are switched on. They keep **30% off for life**. Reminders go out **30 and 7 days** before renewal. They can choose Free instead at any time |
| D31 | Owners can switch Loyalty (punch cards) on or off. When off, cards are hidden and stamps are frozen, then restored if it's switched back on within **12 months**. Price changes are calculated pro rata from the next billing date |
| D32 | Plan limits apply to the whole business. On downgrade, content over the limit is **paused, never deleted** |
| D33 | Failed payments: Stripe retries for **14 days**, with emails on days 0, 3, 7 and 14. If still unpaid, the business moves to Free |
| D34 | No free trial or monthly billing at launch (both P2). Admins can change plans by hand |
| D35 | Owner approval of content created by managers: **off by default** |

**Partners**

| # | Decision |
| ----- | ----- |
| D36 | **10p per verified student:** 5p when the student verifies, 5p at their first redemption |
| D37 | Bonuses: **£5 at 100** verified students, **£20 at 500** |
| D38 | Earnings are held for **14 days**, then paid monthly once they reach **£10** |
| D39 | The partner budget is up to **30% of the city's revenue**. The founder adds **£0** to it. |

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
| D47 | Strikes: **3 upheld reports in 30 days** pause the offer and set the business to "At risk". **2 automatic pauses in 90 days** trigger an account review. Strikes expire after 90 days |
| D48 | Response times: content review **24 h**. "Store refused" reports **4 working hours**. Other reports **48 h**. Businesses must reply within **48 h** |
| D49 | Support replies: businesses **24 h**, students **48 h**. WhatsApp **Mon–Fri 9:00–18:00 UK time** |
| D50 | Data retention: closed cases **24 months**. Redemptions anonymised after **36 months**. Rejected ID photos deleted after **30 days**. Location kept **≤24 h**. Accounts inactive for 24 months get a warning and are deleted 30 days later |
| D51 | Waitlist shown when there are **fewer than 5 live offers within 10 km** |
| D52 | Holiday periods: **15 Dec–7 Jan**, **±10 days around Easter**, **15 Jun–15 Sep**. Can be adjusted per university |
| D53 | Languages: **English** at launch. India: English, then Hindi. Switzerland: English and German, then French |
| D54 | Quality: accessibility to **WCAG 2.2 AA**. Feed loads in **under 2 s** on 4G. Scan result in **under 1 s** |
| D55 | If something fails: lose no more than **24 h** of data, and be back online within **4 h** |
