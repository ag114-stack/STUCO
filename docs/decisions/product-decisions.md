# Product decisions register (D01–D82 + D38a)

> Source: STUCO Feature Specification v3.0 / PRQ v10 — §0.3, amended by the Stage C legal and product update (PRQ v11, 2026-12-07). Every value is editable in admin settings (ADM-67). Decision numbers are permanent.
>
> **Stage C amendments (2026-12-07):** D06, D28, D29, D30, D31, D36, D38, D39, D47 and D50 amended in place; D38a inserted directly after D38 (so no existing number moves); D56–D62 added. The closed questions these settle are listed in [open-questions.md](open-questions.md#closed).
>
> **Founder decisions (2026-12-08):** [2026-12-08-founder-decisions.md](2026-12-08-founder-decisions.md) §2–§3 amend D10, D11 (replaced), D28, D29, D38, D38a, D47, D50, D59 and D62 in place and add D63–D76. Where that file and an older entry disagree, that file wins. D74–D76 are API conventions rather than admin-editable values. The engineering decisions are summarised in [ADR-019](adr/ADR-019-stage-g-decisions.md); the questions they close are in [open-questions.md](open-questions.md#closed).
>
> **Stage G (2026-12-09):** D11 and D75 reworded to record what migration `0022` built (the stored `redemption_mode`; broadcasts after commit, with the pre-0022 SQL broadcasters still to move). No value changed. The Stage G implementation decisions are in [ADR-020](adr/ADR-020-stage-g-backend-contracts.md).

> **Backend sign-off (2026-12-09):** D77–D82 record the six Stage G founder decisions (OQ-GAP-112, OQ-LEG-13, OQ-GAP-111, OQ-GAP-113, OQ-SCOPE-25, OQ-GAP-94), built in migration `0023_backend_signoff.sql`. D05, D50 and D60 gain a short pointer to the decision that amends them; no value changed. The questions they close are in [open-questions.md](open-questions.md#closed).

## 0.3 Decisions register

Every value below can be changed in the admin settings page (ADM-67).

**Students and accounts**

| # | Decision |
| ----- | ----- |
| D01 | Minimum age **16**. Offers marked 18+ are hidden from under-18s |
| D02 | Student verification lasts **12 months**, then the student re-confirms with one tap |
| D03 | UK launch: **university email only**. Student ID photo: P2 in the UK, required in India |
| D04 | When staff scan, they see **first name, tier badge and university only. No photo** |
| D05 | Account deletion: hidden immediately. Can cancel within **7 days**. Fully deleted within **30 days**. A partner-only account (no student profile or business) is deleted by an admin from an email request in P1; self-serve is P1b (D79) |
| D06 | Max **2 new student accounts per phone in 30 days**. The salted installation hash used for this check is purged after **31 days** |
| D07 | A Verified Student account can be logged in on max **2 devices**. A third login signs out the oldest |
| D08 | **Login.** Students: Apple, Google or email code. Businesses: Google, Apple or email and password. Accounts with the same email are merged automatically |
| D09 | Sign-up asks **"Are you a student?"** Non-students never see a verification prompt, and student-only offers are hidden from them by default (they can switch that off). They can verify at any time |

**Redemption and stamps**

| # | Decision |
| ----- | ----- |
| D10 | Personal QR codes (ID and offer) change every **30 s**; a scanned code is accepted for its window **±1** for clock skew (so at most about **90 s** old) and **only once**. The **member code** staff can type instead has the form `K7P4Q-42X`: **5** Crockford base32 characters plus a **3-character suffix that rotates every 60 s** (no I, L, O or U), accepted for the current window **±1**. The Business app canonicalises what staff type and the server parses it again. The code for linking a staff device lasts **60 s** and works **once** |
| D11 | **Redemption method** (replaced 2026-12-08), set per business as the default and overridable per offer: **`swipe`** (A) · **`staff_scan`** (B) · **`both`** (A+B, **default, recommended**) · **`code`** (C, till code or online). For `staff_scan` and `both`, staff can scan the student's ID QR (and pick the offer), scan the Offer QR (offer pre-selected) or type the member code (D10). An offer set to `staff_scan` refuses a swipe with **`swipe_not_allowed`**. The portal suggests `staff_scan` only for high-value offers. Online offers use a link or code. Unique single-use codes come in P2. Since migration `0022` the names are stored as they are, in `offers.redemption_mode` and `businesses.default_redemption_mode` (enum `public.redemption_mode`), with `check_method` kept as the detail; the mapping is in [ADR-019](adr/ADR-019-stage-g-decisions.md) §1 and [ADR-020](adr/ADR-020-stage-g-backend-contracts.md) §1 |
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
| D28 | Founding Partner: **£99 for the first location + £49 for each extra location**, for Year 1. Includes everything, including punch cards. **50 places per city**. Year 1 runs **12 months from the city's published launch date**; set-up before launch is free. Launch delays shift Year 1 and the Guarantee Date. A delay of **more than 60 days** past the launch date published at the time of payment entitles the business to a **full pre-launch refund**. The refund window opens at **`published_launch_at_purchase` + 60 days** and closes at **`cities.launch_at` + 14 days**; while the city hasn't launched, an opened window stays open (`refund_window_closed`, `refund_not_eligible`). The refund tool is P1b: at launch the founder refunds from the Stripe dashboard under the same rule and logs it. A launch date is moved with the admin RPC **`admin_set_city_launch_date`** (built in Stage G), which updates the city, appends to its launch history, shifts Year 1 and the Guarantee Date, queues `billing-sync` to move the Stripe schedules and flags the businesses that become refund-eligible |
| D29 | Student Guarantee: if a city doesn't reach **2,000 verified students** (or **8%** of its students, whichever is lower) within **6 months** of launch (the **Guarantee Date**), Founding Partners get **6 extra months free**. "Its students" means the **latest published HESA student population** (for Bath: **University of Bath and Bath Spa University combined, all modes of study**), fixed and locked on the city launch page **before Founding Partner sales open**; the page shows the table, the academic year, a link to the source and the lock time. The Guarantee applies without the business asking (at launch the founder calculates it by hand at the Guarantee Date; the ADM-47 automation is P1b), and only to **active, paid-up Founding Partners in Good Standing on the Guarantee Date**. It is the **sole remedy**: never a cash refund |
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
| D38 | Earnings are held for **14 days**, then paid monthly once they reach **£10**. Partners have **14 days to appeal** held or rejected earnings or a suspension (human review, reasoned written reply within **10 working days**), following the D47 review procedure. Rejecting more than **£20** of earnings on appeal needs a second reviewer (the deputy) |
| D38a | Referral link decoupling: a nightly job clears the link between a student and their referring partner (`referrals.user_id` and `profiles.partner_id`) once **both 5p milestones have settled past the 14-day hold** (and there is no fraud flag), or **12 months after sign-up**, whichever comes first. Aggregate counts, bonuses and 6-year payout records stay intact. First redemptions **more than 12 months after sign-up** do not earn the second 5p. A student can only ever have one referral. An invalid code never blocks sign-up (the profile is created with `partner_applied: false`). A student who has no recorded code may **add one once, within 7 days of sign-up**, only while `referral_recorded_at` is null (`referral-attach`); a recorded code can **never be changed** |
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
| D47 | Strikes: **3 upheld reports in 30 days** pause the offer and set the business to "At risk". **2 automatic pauses in 90 days** trigger an account review. Strikes expire after 90 days. Businesses have **14 days to appeal** an upheld report, strike or automatic pause (human review, reasoned written reply within **10 working days**). **Appeals procedure (one admin at launch):** an "Appeal this decision" link on upheld cases, strikes and automatic pauses opens `appeal-submit` (or a pre-filled support form, category Appeal) and shows the 14-day window (BP-104). The founder is notified by email; the ADM-74 admin screen is P1b. Every appeal is reviewed fresh against a written checklist (original evidence, new evidence, rule applied, would the outcome be the same without the original decision?), recorded in `audit_log`, and answered in writing within 10 working days. Permanent bans and partner earning rejections over **£20** need a second reviewer (the deputy) |
| D48 | Response times: content review **24 h**. "Store refused" reports **4 working hours**. Other reports **48 h**. Businesses must reply within **48 h** |
| D49 | Support replies: businesses **24 h**, students **48 h**. WhatsApp **Mon–Fri 9:00–18:00 UK time** |
| D50 | Data retention: closed cases **24 months** · admin audit logs **24 months** · privacy complaints **24 months after closure** · in-app inbox **12 months** · redemptions and affiliate clicks anonymised after **36 months** · rejected ID photos **30 days** · raw swipe GPS **≤24 h** (hard-capped) · sign-up device hash **31 days** · referral `user_id` link cleared per D38a · unconverted guest waitlist entries **90 days after the requested city launches** unless opted in to general updates (D78) · billing, accounting and partner payout records **6 years** · accounts inactive for **24 months** get a warning and are deleted 30 days later. The 6-year financial records have a documented retention period; there is no automatic deletion job for them. They are purged by an **annual manual runbook** after the accountant signs off, using a read-only "records due" report, with batch counts in `audit_log`; the first purge is not before **2033** |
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
| D59 | App analytics: PostHog EU is **strict opt-in (default Off)** on web and mobile and only initialises after explicit consent; turning it off stops capture immediately. PostHog identifies people only by the random **`analytics_id`** (migration `0018`), never the Supabase user ID. Server-side events for students, businesses and partners are sent **only with that person's opt-in**: `business_users` and `partner_users` get `analytics_opt_in` (+ `analytics_opt_in_at`), default false. On the web the consent comes from the cookie banner, which covers the business portal and partner pages; the Business app has a toggle for owners and managers (BA-32). **Staff devices never send analytics.** Anonymous system counters are allowed with `distinct_id = 'system'` and `$process_person_profile: false`, carrying **no user ID, business ID, email or other personal data**, only counts and outcome labels. No Group Analytics add-on; IP capture and GeoIP are off. Kill switches are read from `public.feature_flags`, never from PostHog |
| D60 | Alcohol and 18+ offers (CAP Code s. 18): **date-of-birth gated** in the app (redemption is refused for an under-18 on the server-held date of birth; the public catalogue still lists them with their 18+ flag, D80), and never included in untargeted print posters, campus flyers, partner templates, or organic social posts where **more than 25%** of the audience may be under 18 |
| D61 | Mandatory upfront copy: **"Live count — not reserved; first N to redeem in store"** next to every limited count or countdown (never hidden behind a tap); **"Ad · Affiliate link — STUCO may earn a commission at no extra cost to you"** in the Brands & Online header and above every online offer button. The existing "Online" badge stays on online offers alongside this disclosure |

**Business accounts**

| # | Decision |
| ----- | ----- |
| D62 | Acting owners: an **owner-invite reminder at 60 days**. If ownership is still unconfirmed, an admin may restrict features or suspend the account after review. "Restrict features" means capability checks on `owner_confirmed`: no publishing, no billing and no team invites (`owner_unconfirmed`); no new status value. The acting-owner path, join brand and owner handover are **P1b** (Bath Lite v2); at launch the founder creates businesses and sends claim invites |
| D63 | **Roles: owner, manager and staff.** Owner: everything. Manager: content, branch profile, issues, stats and staff devices for **their own branches only**; can pause, resume or end offers on their branches. **Staff mode is scan only**: scan, stamp, today's activity, training mode and help; **never pause, edit or billing**. Billing, team management, the Loyalty switch and closing the account are **owner only**. Managers, the manager invite and `team-remove` are in the launch build; per-manager permission switches and owner approval of manager content (D35) are P1b |
| D64 | **Claim invites.** Claim links use **`stuco.app/business/claim/{token}`**; `business.stuco.app` short links redirect there. Each invite records its channel (**`email`** or **`whatsapp_link`**). A `whatsapp_link` claim may be accepted with a different email and is then flagged for the ADM-27 ownership check; an email invite must match |
| D65 | **Admins can add branches** to any business through `branch-create` (`super_admin` or `sales`, aal2 session). The owner is notified (ADM-69) |
| D66 | **Locked-out owner recovery** (ADM-76): an admin verifies **any two** of photo ID; a callback to the phone number on the Google listing or the STUCO profile; the Companies House record or proof of trading (bank statement or utility bill). The admin then resets the login methods, revokes every session and records it in `audit_log` |
| D67 | **Founding Partner places when businesses merge** (P1b, for the ADM-70 design). Two single-branch businesses merge and at least one is a Founding Partner: the survivor keeps **one** Founding Partner entitlement and the spare place is **not released**. A Founding Partner business absorbed into a **non-Founding-Partner chain**: the chain's standard pricing applies, the Founding Partner discount ends at the chain's next renewal, and unused Year 1 becomes **account credit, not a refund**. The chain is itself a Founding Partner: it keeps its status and the absorbed branch becomes an extra location (**£49** in Year 1, **£79** on Pro) |

**Analytics and reporting**

| # | Decision |
| ----- | ----- |
| D68 | Business analytics hide groups under **10** for **people-counts only** (for example unique or returning students). Redemption and stamp totals are **always shown** (F23, BP-49) |
| D69 | **Analytics dictionary rules.** Analytics decisions A2–A7 are confirmed (A1 by D59). Inferred property types are acceptable for P1; every P2 flag stays off until its events have explicit types. The event count in the dictionary header is generated from the `@stuco/core` catalogue. Naming: API error codes everywhere; paired rows split; enums closed against the DB enums; one canonical name per concept; past-tense names (`business_first_redemption_recorded`, `search_returned_empty`, `billing_mid_term_changed`); §2 global properties marked by surface; `distinct_id` typed `string` |

**Environments, security and markets**

| # | Decision |
| ----- | ----- |
| D70 | **Environments.** Beta runs on a **separate staging Supabase project** with Stripe in test mode. **Production is live before launch** with Bath in `pre_launch` for business onboarding, claim invites and live Founding Partner payments. No student sign-up in production until Bath is Live |
| D71 | **Break-glass access.** The founder holds the main kit. A deputy holds a sealed, **containment-only** envelope: maintenance mode, rotate keys, revoke sessions; no data export and no customer contact. Every use is logged and the keys are rotated afterwards |
| D72 | **Security governance.** Security decisions S1–S7 are confirmed (incident lead; no standing developer access to production data; fraud flags review-only in P1, through a read-only fraud-flags view over `audit_log`; breach register outside the app database; break-glass super admin, D71; security mailbox with no paid bounty; no card data). TOTP MFA is **required for admins** and **optional for business owners from P1b** |
| D73 | Swiss (CHF) and Indian (INR) prices are deferred to **P3** |

**API conventions** (engineering decisions; not admin settings. Summary and reasons in [ADR-019](adr/ADR-019-stage-g-decisions.md))

| # | Decision |
| ----- | ----- |
| D74 | **Error codes** come only from the catalogue (INF-49), each with user copy, and every SQL-raised code is listed in API Part 1 §2. Added: `reauth_required` ("For your security, please sign in again to continue."), `swipe_not_allowed`, `refund_window_closed`, `refund_not_eligible`, `branch_location_required`, `payload_too_large` (**413**), `university_email_in_use` and `login_email_in_use` (split from `email_in_use`), `plan_limit_locations`, `plan_limit_devices`, `plan_required`, `owner_unconfirmed` (P1b). **409** for `slug_taken`, `already_member`, `already_linked`, `already_claimed`, `request_pending`, `already_refunded` and `already_closed`. Copy uses placeholders: `{min_age}` (from `account.min_age` / `partner.min_age`) and `{max}` for `too_many_stamps`; `ends_before_start` keeps "The end date must be after the start date." Parts 2–3 use the SQL codes with no aliases. Claude drafts the copy for every reachable code and the founder reviews it before launch |
| D75 | **API conventions.** Timestamps are normalised to `Z` in the Edge layer by one helper. Idempotent replays keep the stored status and add `meta.replayed = true`. A stamp action id reused on another card gets 409 `idempotency_conflict`. Guest idempotency is scoped by an installation or session ID header, falling back to a hashed IP; the body-hash check stays. In-flight duplicates wait **8 s**; a claim older than **5 min** is stale. `invokeEdge` retries `in_progress` up to **3 times** (1 s, 2 s, 4 s) with the **same key**, then shows "Still working, check back in a moment". A broadcast never precedes the commit it announces: code from migration `0022` on sends broadcasts from the Edge Function after the RPC returns (pg_cron jobs through the `broadcast_relay` job), never from SQL; older SQL broadcasters move to their Edge callers when next replaced (ADR-020 §4, OQ-GAP-84). A mocked location is a fraud signal only, never a block. Admin sessions last **12 h**, enforced in middleware from `iat`. New Supabase publishable and secret keys; clients accept only `sb_publishable_…` keys and legacy anon JWTs. `expo-crypto` for random numbers. `@supabase/ssr` for Next.js sessions (cookies not httpOnly by necessity; strict CSP; admin on its own host). Cache: `['cases','mine']` 30 s, `['biz', id, 'offers', status]` 30 s, `['brand', brandId]` 5 min. Maps in the portal load on click; Google Places only through `places-proxy` (short in-function cache, no cache table; the place id is stored) |
| D76 | **Rate limits** (constants in `@stuco/core`): `appeal-submit` **3 a day per user**; `privacy-complaint-submit` **10 a day** signed in and **20 an hour** signed out, never silently blocked (over the limit the form says "Email privacy@stuco.app instead"); `business-signup` check **30 an hour** per IP and per user; `device-link-create` refresh **13 per 10-minute opening**. Until `TRUSTED_PROXY_HOPS` is verified on staging, per-user and per-device limits stay alongside the IP limits |

**Backend sign-off** (2026-12-09; engineering and product decisions applied in migration `0023_backend_signoff.sql`)

| # | Decision |
| ----- | ----- |
| D77 | **Verified branch addresses are locked** (OQ-GAP-112). Once a branch's business is `owner_confirmed`, or an admin has checked the branch's address (`address_verified`), owners and managers cannot change `address_line1`, `postcode` or `location` by direct update: the database refuses with **`branch_address_locked`** (403). A change goes through STUCO support or an admin edit (aal2), which keeps the BP-07 address check meaningful. An unconfirmed acting-owner business whose address has not been verified can still edit it; `google_place_id` was already protected in Stage G. Admins, Edge Functions and definer RPCs are unaffected |
| D78 | **Guest waitlist retention** (OQ-LEG-13). An unconverted guest waitlist entry (no signed-in user) is deleted **90 days after the city it asked for launches**, unless the guest explicitly opted in to general STUCO updates, in which case it is kept until they unsubscribe. A daily job (`waitlist_guest_purge`, 03:50 UTC) applies it; its consent rows go with the entry. The launch-alert tick is a different consent and does not keep an entry. Entries with no known city, or for a city that has not launched, are kept for now (OQ-LEG-14). No P1 screen or endpoint records the general-updates opt-in yet (OQ-GAP-115), so in practice every entry for a launched city ages out. The number is the setting `retention.waitlist_guest_days_after_launch` |
| D79 | **Partner-only account deletion** (OQ-GAP-111). A partner-portal user with no student profile or business cannot use `account-delete`. In P1 the founder deletes such an account by hand from an email request: `svc_erase_partner_account` removes the partner's name, contact email, social links, expected reach, payout method and bank details and pauses the partner (refused while a payout is due, because the details are needed to pay it), then the Auth user is deleted in the dashboard. **Payout and earnings records stay for 6 years (D50).** Self-service partner deletion stays **P1b**. Procedure: [partner-account-deletion runbook](../runbooks/partner-account-deletion.md) |
| D80 | **18+ offers in public browse** (OQ-GAP-113). `v_public_offers` keeps listing 18+ offers with their `age_18_plus` flag so the public catalogue is complete. Redemption is what enforces age: `redeem_offer` (so `scan`, `scan-action` and `redeem-swipe`) refuses an under-18 with **`age_restricted`**, using the date of birth the server holds and clients cannot write. The feed, search and the deal-page RPCs keep hiding 18+ offers from guests and under-18s (D01), so D80 changes only the public view. The age error is the catalogue's `age_restricted`; `under_minimum_age` is the account-level 16+ check and is not used for offers |
| D81 | **Remaining P1 admin endpoints** (OQ-SCOPE-25). Built in `0023`: RPCs `admin_get_queue` (ADM-02), `admin_get_cases` (ADM-18), `admin_search_students`, `admin_set_user_status`, `admin_set_verification` (ADM-24), `admin_resolve_domain_request` (ADM-37), `admin_platform_stats` (ADM-57), `admin_city_progress` (ADM-32), `admin_set_plan` (ADM-41), `get_billing_summary` and `mark_all_notifications_read`, and the Edge Function `admin-user-signout`. **`admin-set-plan` is an RPC**: at launch an admin can move a business to Free or switch `plan_exception`; Pro by hand, a Founding Partner grant and Stripe sync are P1b (`feature_disabled`), because the launch plans are Free and Founding Partner (D26) and a place is only granted by `stripe-checkout`. **P1b:** the Edge wrappers `admin-moderate`, `admin-edit`, `partner-payout-export`, `affiliate-import` and `admin-partner-decide` (P1 uses the aal2 RPCs `admin_moderate`, `admin_edit_content`, `admin_payout_export`, `admin_affiliate_import` and an audited PATCH of `partners`; public pages catch up by ISR within 5 minutes), `admin_finance_stats` (ADM-60) and `mark_alumni` in `admin_set_verification` (Alumni is P1b) |
| D82 | **Stage G rate limits confirmed and locked** (OQ-GAP-94), in `@stuco/core` `rate-limits.ts` and API Part 1 §1.10: `waitlist-join` **20 an hour** per signed-in user, **30 an hour** per IP (guests, plus CAPTCHA) and **10 an hour** per installation (valid `X-Stuco-Installation`); `referral-attach` **5 an hour** per user; `places-proxy` **120 an hour** per IP for anonymous callers (on top of 60 an hour per user); `duplicate_offer` **30 an hour** per user (counted in the RPC). None is provisional now. As in D76, per-user and per-installation limits stay alongside the IP limits until `TRUSTED_PROXY_HOPS` is verified on staging |
