# Monthly cost estimates

> Source: STUCO Technical Architecture Document v1.0 — §15 (with the pricing caveat from Part 3).

⚠️ **About prices:** every price in §15 is approximate, and **must be checked against each vendor's current pricing page**. Vendors change free tiers often.

## 15. Monthly cost estimates

⚠️ **Verify current pricing for every line.** Figures are approximate, in USD unless stated, and vendors change tiers often. Fixed yearly fees are shown as a monthly equivalent.

**Assumptions:** users = verified students plus about 30% unverified members. About 1 business per 100 students. Emails ≈ 3 per user per month at launch (codes, verification, reminders). Analytics ≈ 100 events per active user per month. Images mostly served by Cloudinary.

| Service | Beta (~100 students, 15 businesses) | Bath launch (3k users) | 5 cities (15k) | 30 cities (150k) |
| ----- | ----- | ----- | ----- | ----- |
| **Supabase** | Pro ~\$25 (staging; prod can wait) | Pro ~\$25 + small compute add-on ≈ \$25–60 | Pro + medium compute ≈ \$60–150 | Pro/Team + large compute + egress ≈ \$400–1,000 |
| Supabase staging project | (above) | ~\$10–25 (smallest compute) | ~\$10–25 | ~\$25–50 |
| **Vercel** | Hobby is not for commercial use → Pro ~\$20/seat | ~\$20 | ~\$20–40 | ~\$40–150 (bandwidth, functions) |
| **Expo EAS** | Free tier (limited builds) | Free or lowest paid plan (~\$19) | ~\$19–99 | ~\$99–199 (OTA update users count) |
| **Apple Developer** | ~\$8/month equivalent (\$99/yr) | \$8 | \$8 | \$8 |
| **Google Play** | One-off ~\$25 | — | — | — |
| **Resend** | Free tier (≈3k emails/month) | Free → ~\$20 | ~\$20 | ~\$90+ |
| **Cloudinary** | Free tier | Free tier | Free → ~\$90+ | ~\$90–250 |
| **Google Maps / Places** | Free usage caps | Mostly within free caps (Places only at sign-up) | Low (\$0–50) | \$50–300 (Android map loads, Places) |
| **PostHog (EU)** | Free tier (≈1M events) | Free tier | Free → low (\$0–50) | ~\$100–400 |
| **Sentry** | Free developer tier | Free / Team ~\$26 | ~\$26 | ~\$26–80 |
| **Uptime monitor** | Free | Free | Free | ~\$0–25 |
| **Backup storage (R2/B2)** | \<\$1 | \<\$1 | ~\$1 | ~\$5 |
| **Domain(s)** | ~\$2–4/month equivalent | ~\$3 | ~\$3 | ~\$3 |
| **GitHub** | Free | Free | Free | ~\$4/seat |
| **Stripe** | No fixed fee. Per transaction (UK cards roughly 1.5% + 20p, Billing ~0.7%, Tax ~0.5%, verify) | Per transaction | Per transaction | Per transaction |
| **Approx. fixed total** | **~\$55–80** | **~\$90–200** | **~\$250–550** | **~\$1,000–2,700** |

**Biggest cost risks:** Supabase compute if RPCs are inefficient, PostHog event volume, Google Maps on Android, EAS OTA user counts.

**Ways to save:** run production on Supabase Pro only from the closed beta onwards. Use Apple Maps on iOS. Limit PostHog events to the dictionary. Use named Cloudinary transformations. Build in EAS's free queue during quiet periods.
