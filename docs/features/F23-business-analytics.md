# F23: Business analytics

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F23.

**PRQ:** BP-49–54, 82, 86 · BA-23, 32 · INF-08
**Decisions:** D59, D68

| Measure | How it's counted |
| ----- | ----- |
| Views | Once per person per hour |
| Saves, follows | Unique students |
| **Redemptions** | **Confirmed only:** completed swipes, offer scans, or ID scans. Swipes where location wasn't confirmed are counted separately |
| Code reveals | Method C codes shown, and online clicks |
| First-time vs repeat customers | First redemption at this business vs 2 or more in 30 days |
| Limited-quantity offers | Redeemed, how many left, time until sold out (per branch) |
| Punch cards | Active cards, stamps, completed cards, rewards claimed |
| Feedback (P1b) | % thumbs up, number of reports, reply time |

**Rules**

* Filter by date, branch and offer. Managers only see their own branches.
* Individual students are never shown. **Small-group hiding applies to people-counts only (D68):** any count of people (for example unique students, first-time vs repeat customers, saves and follows) below 10 is hidden. **Redemption and stamp totals are always shown**, whatever their size (BP-49).
* **Product analytics for business users (D59, BA-32):** the stats in this feature come from STUCO's own records, not PostHog. Server events about business and partner users are sent to PostHog only if that person has opted in (`analytics_opt_in`, default Off): owners and managers switch it on in the Business app, and on the web consent comes from the cookie banner (INF-17). **Staff devices never send analytics.**
* A weekly summary email starts in P1b. Data export and an audience breakdown come in P2.
