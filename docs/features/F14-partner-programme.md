# F14: Partner programme

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F14.

**PRQ:** PTR-01–15 · ADM-48–53, 74 · INF-34, 35, 47, 48

**Flow:**

1. A society, ambassador or individual applies, or is invited. Every applicant confirms they are **18 or over**; the server refuses the application otherwise (D36, PTR-14).
2. Once approved, they get a code, a link and a QR poster.
3. Students sign up using the link or code (F01). There is no persistent referral cookie: the code only counts at the moment of sign-up.
4. The partner earns **5p when the student verifies + 5p at the student's first redemption within 12 months of sign-up**, plus bonuses (D36–37). A first redemption more than 12 months after sign-up doesn't earn the second 5p.
5. Earnings are held for 14 days, then paid monthly once they reach £10 (D38).

**How it's paid for:** from the city's partner budget, which is up to 30% of that city's revenue (D39). If the budget runs out, cash payouts pause, but non-cash rewards continue. Statements show whether the budget is currently funded.

**Budget queue expiry (D39, INF-48, P1b):** cash earnings queued because the budget ran out stay queued for up to **12 months after their hold ends**. If they're still unpaid, a nightly job marks them `expired_converted`: cash eligibility ends and the partner gets **priority for non-cash rewards** instead. Nothing can expire until about 12.5 months after launch, so INF-48 is P1b; the job is already built and scheduled (OQ-SCOPE-23).

**Referral link decoupling (D38a, INF-47):** a nightly job removes the link between a student and their partner once **both 5p milestones have settled past the 14-day hold** with no fraud flag, or **12 months after sign-up**, whichever comes first. Totals, bonuses and payout records (kept 6 years) stay intact. A student can only ever have one referral: a code can be added once within 7 days of sign-up if none is recorded, and a recorded code can never be changed (F01).

**Non-cash rewards:** promoting the society's events, offers just for their members, a partner badge, and a featured spot.

**Advertising disclosure (PTR-14):** partner posts, stories, videos, posters and messages promoting STUCO are advertising. They must carry a prominent **`Ad` or `#ad` label upfront**; "Partner of STUCO" on its own is not enough. Partner templates and kits never feature 18+ or alcohol offers where more than 25% of the audience may be under 18 (D60).

**Fraud checks:** sudden spikes in sign-ups · many accounts from one device or network · low verification rates · referred students who never use the app. Earnings linked to flags are held.

**Appeals (D38, PTR-15, ADM-74):** a partner has **14 days** to appeal held or rejected earnings or a suspension. A human reviews it fresh against the written appeals checklist (D47) and sends a **reasoned written reply within 10 working days**. Rejections of earnings **over £20** need a second reviewer (the deputy) (D38). At launch this is an email workflow; the ADM-74 admin screen is P1b. The window is enforced on the server. This is also the human review route for decisions made by automated fraud checks.

**Until the partner dashboard is built (P1b):** a monthly statement is sent by spreadsheet or email (CSV statements).

**Analytics (D59):** partner server events reach PostHog only if the partner has opted in (`analytics_opt_in` on `partner_users`, default Off; on the web through the cookie banner).

**Track:** partner_application_submitted, appeal_submitted (appellant_type: partner, subject_type), appeal_decided (outcome)

## Build status (Stage F, 2026-12-08)

Partly built.

* **`partner-apply`:**
  * the applicant must be signed in, confirm they are 18 or over (`age_confirmation_required`, D36) and pass Cloudflare Turnstile;
  * the limit is 3 per day per IP, counted on a salted hash;
  * a code is generated when none is requested;
  * unknown city or university ids → `validation_failed`.
* **Partner appeals:** through `appeal-submit` and `appeal-decide` (F08).
* **Not built:**
  * `partner-payout-details` (Stage G);
  * the partner dashboard and `partner-statement` (P1b; `cron-dispatch` refuses `partner_statements`).
