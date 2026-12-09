# Analytics event dictionary (PostHog)

> Source: STUCO Analytics Event Dictionary v1.0.

## STUCO Analytics Event Dictionary v1.0 (PostHog)

**Based on:** Feature Specification v3.0 (F01–F37 "Track" lists) and PRQ v10, Technical Architecture §10.5, and the database design (seeded flags, account deletion). Updated for Stage C: strict opt-in (D57, D59), PRQ v11 (STU-83, BP-103–106, PTR-14/15, ADM-74/75). Updated for the founder decisions of 2026-12-08 (D59, D68, D69; PRQ v11.1 BA-32): business and partner opt-in, staff devices never send analytics, system counters, decided naming fixes (applied in Stage G, see [§9a](#9a-applied-dictionary-changes-d69)).
**Who it's for:** the developer (to implement it) and the founder (for dashboards and KPIs).
**Status:** draft v1.0. It becomes the typed catalogue in `packages/core/analytics`.

**Summary of what this sets up:** a naming convention, a global property set, the event catalogue (P1 and P1b; P2 events are marked as dormant), 7 funnels, 18 cohorts, a feature flag list and a privacy checklist. The decisions are listed straight below; A1–A8 are now all decided.

**Event count (D69):** generated from the `@stuco/core` dictionary (`pnpm --filter @stuco/core docs:event-count`; the drift test fails if it is stale): <!-- generated:event-count -->**180 custom events in §3.1–3.16 plus 2 PostHog built-ins, and 10 dormant P2 events in §3.17**<!-- /generated:event-count -->

---

### 0. Decisions in this document

| # | Decision | Why |
| ----- | ----- | ----- |
| A1 | **A separate random `analytics_id`** per person (migration 0018) is used as the PostHog `distinct_id`, never the Supabase user ID. **Decided** (D59, OQ-IMP-06) | The Supabase user ID is a database key. A random ID kept only for analytics can be deleted or rotated without touching the database. It's still **pseudonymous personal data** under UK GDPR, not anonymous, so deletion requests still apply (§8) |
| A2 | **Events that record outcomes are sent from the server, not the app** (redemptions, stamps, verification, billing, cases), and only for people who have opted in (A8). **Decided** (D69, founder decisions 2026-12-08 §2.8) | They're the source of truth. They can't be blocked by ad blockers or sent twice on retries. The redemption ID is used as `$insert_id` to remove duplicates |
| A3 | **PostHog measures behaviour. Postgres measures records.** Finance, partner earnings, fraud flags and audit stay in SQL dashboards (F34). **Decided** (D69) | Counts used for money or legal matters must come from the database |
| A4 | **The raw search query is never sent.** Only its length, the result count and the matched category. **Decided** (D69) | People type names and phone numbers into search boxes |
| A5 | **No coordinates of any kind.** Distance is sent as a band (e.g. `15_50m`), location as `city_slug`. IP capture and GeoIP enrichment are off. **Decided** (D59, D69) | D50, and "privacy first" (P3) |
| A6 | Spec events that only repeat another event become a **property filter** instead (e.g. `limited_redeemed` becomes `redemption_confirmed` where `is_limited = true`). **Decided** (D69) | Fewer events and one source of truth. A rename table is in §9 |
| A7 | Autocapture and session replay are **off**. Mobile screen names have IDs removed. **Decided** (D69) | Stops text and offer IDs leaking through URLs |
| A8 | **Strict opt-in everywhere. Decided** (D57, D59, closes OQ-ARCH-12). PostHog is only initialised after explicit consent: web Analytics cookie category, or the app's unticked sign-up opt-in / Settings → Privacy toggle (STU-83). Default Off. Turning it off stops capture immediately. Lawful basis: consent | UK GDPR and PECR. Consent is recorded in `consent_records` (`analytics`) and `profiles.analytics_opt_in`, which the server checks. **Business users and partners** opt in too (D59, founder decisions 2026-12-08 §2.8): `analytics_opt_in` (+ `analytics_opt_in_at`) on `business_users` and `partner_users`, default false (migration `0022`, Phase 2). On the web their consent comes from the cookie banner (INF-17 covers the business portal and partner pages); in the Business app owners and managers get a toggle, default Off (BA-32). **Staff devices never send analytics** |
| A9 | **Anonymous system counters** (`S∅`) are allowed whatever the opt-in: `distinct_id = 'system'`, `$process_person_profile: false`, and **no user ID, business ID, email or other personal data**, only counts and outcome labels. **Decided** (D59; closes OQ-DEC-26) | They describe how the system behaves, not a person, so they need no consent. `S∅` events carry no identifier (applied in Stage G, §9a P8) |
| A10 | **No Group Analytics add-on.** Business and city are plain properties (`business_id`, `city_slug`), not PostHog groups. **Decided** (D69) | Cost, and it would attach business identities to events that do not need them |
| A11 | **Inferred property types are acceptable for P1** (OQ-DEC-27 rules in `packages/core/src/analytics/events.ts`). **Every P2 flag stays off until its events have explicit types** written in this dictionary. **Decided** (D69) | The typed catalogue already resolves untyped shorthand safely; dormant P2 events have no real source yet |

---

## 1. Naming convention

| Rule | Example | Not allowed |
| ----- | ----- | ----- |
| `object_action`, snake_case, **past tense** action | `offer_viewed`, `stamp_added` | `ViewOffer`, `click_offer` |
| Object is a product noun from the glossary | `offer`, `branch`, `punch_card`, `case`, `business_signup` | `thing_clicked` |
| Properties are snake_case. IDs end in `_id`, durations in `_ms`/`_s`/`_hours`, money in `_minor` with a separate `currency` | `seconds_to_create`, `amount_minor` | `time`, `price` |
| Enums are lower snake_case strings from `packages/core` | `method: "swipe"` | `"Swipe"`, free text |
| Booleans start with `is_`/`has_` or are clear adjectives | `is_limited`, `has_photo`, `counted` | `limited: "yes"` |
| P2 events can be defined now but stay dormant behind flags | `push_opened` | — |
| **New events need a PR** that updates this document and the typed catalogue. A lint rule rejects event names that aren't in the catalogue | — | `posthog.capture("test")` |

**Sources:** `C` = sent from the app or web client. `S` = sent from an Edge Function after the RPC succeeds (posthog-node). `S∅` = personless system counter (`distinct_id = "system"`, `$process_person_profile: false`, no user ID, business ID, email or other personal data; counts and outcome labels only, A9).

**Consent gate (A8):** `C` events only exist once PostHog has been initialised after opt-in. `S` events are sent **only if the person has opted in** (the shared `_shared/analytics.ts` helper reads `profiles.analytics_opt_in` on the server and drops the event otherwise; it never trusts a client flag). Business users and partners opt in through `business_users.analytics_opt_in` / `partner_users.analytics_opt_in` (default false; migration `0022`, Phase 2; OQ-GAP-56 closed); until the columns exist their `S` events are dropped. **Staff devices never send analytics** (no `C` or `S` events from staff mode). `S∅` events carry no person. Because analytics are opt-in, PostHog sees a sample of users: KPIs that need full counts are cross-checked in Postgres (A3).

**Who the `distinct_id` is for business lifecycle server events:** the user who performed the action, only if that user has opted in. If there's no acting user (e.g. an admin approval), use the business's **primary owner's** `analytics_id`, with `actor: "stuco"` as a property, and only if that owner has opted in; otherwise the event is dropped (or, where only a count is needed, sent as an `S∅` counter with no business ID).

---

## 2. Global properties

These are set once as super properties in the client, or added by the shared `_shared/analytics.ts` helper on the server. **Not every event carries all of them**: the **Surface** column says where each one is required (D69; OQ-GAP-54 closed). `S∅` system counters carry only `app`, `platform`, `env`, `market`, `source` and, where relevant, `city_slug`.

| Property | Type | Example | Surface | Notes |
| ----- | ----- | ----- | ----- | ----- |
| `distinct_id` | str | `5f1c…` | all (identity) | Typed `string`, not uuid (D69): `analytics_id` (A1), PostHog's anonymous ID before login (only after consent), or `system` for `S∅` counters. Staff devices send no events, so the old `staff_{device_id}` form is no longer used |
| `app` | enum | `student` | all | `student` · `business` · `web_public` · `web_portal` · `admin` · `partner` · `edge` |
| `platform` | enum | `ios` | all | `ios` · `android` · `web` · `server` |
| `app_version` | str | `1.2.0` | native only | Native version |
| `ota_update_id` | str | `a1b2…` | native only | EAS Update ID, so OTA regressions can be found |
| `env` | enum | `production` | all | `development` · `staging` · `production`. Staging uses a **separate PostHog project** |
| `market` | enum | `GB` | all | `GB` (F33) |
| `city_slug` | str | `bath` | all where known | Home city or chosen city. **Never from GPS** |
| `tier` | enum | `verified_student` | student only | `guest` · `member` · `verified_student` · `alumni` (student app) |
| `student_intent` | bool | `true` | student only | Answer to "Are you a student?" |
| `role` | enum | `manager` | business only | `owner` · `manager` (business app and portal; staff devices send nothing) |
| `business_id` | uuid | `…` | business only | Active business (business app and portal). Never on `S∅` counters |
| `branch_id` | uuid | `…` | business only, where relevant | Active branch |
| `plan` | enum | `founding_partner` | business only | Business context only |
| `locale` | str | `en-GB` | client |  |
| `source` | enum | `client` | all | `client` · `server` |
| `is_internal` | bool | `false` | all | `true` for STUCO staff and test accounts. Filtered out of every dashboard |

**Person properties** (set with `$set`, limited to these): `tier`, `student_intent`, `home_city_slug`, `university_id`, `signup_month` (`2027-09`), `is_referred` (bool), `partner_type`, `is_18_plus`. Business users: `role_highest`, `business_count`. **Nothing else.**

**Groups:** none. **No Group Analytics add-on** (D69, A10): use the `business_id` and `city_slug` properties.

---

## 3. Event catalogue

Columns: **Event · Trigger · Properties** (`name:type=example`) · **Src** · **PII** (✅ = only `analytics_id`, ⚠️ = see note) · **KPI**. Spec references point to the feature specs.

### 3.1 Student sign-up and accounts (F01, F21)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `signup_started` | Welcome button tapped | `method:enum=apple\|google\|email`, `has_ref_link:bool=true` | C | ✅ | Sign-up conversion |
| `signup_code_requested` | Email code requested | `is_resend:bool=false` | C | ✅ | Sign-up conversion |
| `signup_code_verified` | Correct code entered | `attempts:int=1` | C | ✅ | Sign-up conversion |
| `signup_code_failed` | Wrong, expired or locked | `reason:enum=wrong\|expired\|locked` | C | ✅ | Auth health |
| `profile_completed` | "About you" submitted | `is_18_plus:bool=true`, `marketing_opt_in:bool=false` | C | ✅ (no date of birth) | Sign-up conversion |
| `student_intent_set` | "Are you a student?" answered | `intent:bool=true` | C | ✅ | Share of student sign-ups |
| `location_permission_responded` | Location screen finished | `result:enum=granted\|denied\|city_chosen` | C | ✅ | Location opt-in rate |
| `signup_completed` | Discover shown for the first time | `method:enum=apple\|google\|email`, `student_intent:bool`, `has_partner_code:bool`, `duration_s:int=48` | S | ✅ | **Sign-up conversion**, \<60 s target |
| `signup_blocked` | Under the minimum age, device limit or login email already used (API error codes, D69) | `reason:enum=under_minimum_age\|install_signup_limit\|login_email_in_use` | S | ✅ | D01, D06 |
| `partner_code_applied` | Valid code saved | `code_source:enum=link\|typed\|pasted\|install_referrer`, `partner_id:uuid`, `partner_type:enum=society\|ambassador\|individual\|brand` | S | ✅ (partner is an organisation) | Partner cost per verified student |
| `partner_code_rejected` | Invalid code, a code already recorded on the account, or the 7-day window closed (D38a; API error codes) | `code_source:enum=link\|typed\|pasted\|install_referrer`, `reason:enum=partner_code_invalid\|referral_already_recorded\|referral_window_closed` | C | ✅ | Referral attribution loss |
| `login_completed` | Returning user signed in | `method:enum=apple\|google\|email` | C | ✅ | Auth health |
| `identity_linked` | Settings → Linked logins: login added | `provider:enum=apple\|google\|email` | S | ✅ | — |
| `identity_unlinked` | Settings → Linked logins: login removed | `provider:enum=apple\|google\|email` | S | ✅ | — |
| `onboarding_tip_viewed` | First-run tip shown (P1b) | `tip_index:int=1`, `skipped:bool` | C | ✅ | Activation |
| `device_registered` | `device-register` | `is_new_device:bool`, `revoked_count:int=0` | S | ✅ | D07 device limit |
| `device_signed_out` | Removed in Settings or by the limit | `reason:enum=user\|device_limit` | S | ✅ | D07 |
| `account_deletion_requested` | `account-delete` | `days_since_signup:int` | S | ✅ | Churn |
| `account_deletion_cancelled` | `account-delete-cancel` | `days_since_signup:int` | S | ✅ | Churn |
| `data_export_requested` | Settings | — | S | ✅ | UK GDPR requests |
| `settings_changed` | A toggle changed | `setting:enum=show_student_offers\|marketing_opt_in\|interests`, `value:bool` (the analytics toggle itself is never an event: opt-in rate comes from `consent_records` in Postgres) | C | ✅ | — |
| `interests_set` | Interests picker saved (P1b) | `count:int=3`, `category_ids:uuid[]` | C | ✅ | Feed relevance |

### 3.2 Verification and tiers (F02)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `verification_started` | University email submitted | `entry:enum=signup\|settings\|locked_offer\|started_studying` | C | ✅ | **% verified** |
| `verification_code_sent` | Code emailed | `university_id:uuid` | S | ✅ | Verification funnel |
| `verification_completed` | Code accepted | `university_id:uuid`, `method:enum=uni_email\|student_id`, `days_since_signup:int=0`, `is_renewal:bool` | S | ✅ | **% verified**, verified students per city |
| `verification_failed` | Rejected | `reason:enum=wrong_code\|code_expired\|too_many_attempts\|university_email_in_use\|unknown_domain\|staff_domain` (API error codes; `wrong_code` is an outcome, not an error) | S | ✅ | Deliverability to university email |
| `domain_requested` | Unknown domain submitted | `domain:str=example.ac.uk` | S | ✅ (organisation domain, no local part) | Expansion leads |
| `started_studying_tapped` | Settings entry used | — | C | ✅ | Member → student conversion |
| `tier_changed` | Any tier change | `from:enum=member\|verified_student\|alumni`, `to:enum=member\|verified_student\|alumni`, `reason:enum=verified\|expired\|reverified\|admin` | S | ✅ | Alumni retention |
| `verification_reminder_sent` | 30 / 7 / 1 day (P1b) | `days_left:int=7` | S | ✅ | Re-verification rate |
| `alumni_chosen` | Graduation prompt (P1b) | — | C | ✅ | Alumni retention |
| `hometown_set` | Hometown saved (P1b) | `country:str=GB`, `prompt:enum=after_redemption\|holiday\|other_city\|settings` | C | ⚠️ country only, never the town | Hometown offers (P2) |

### 3.3 Discovery: feed, map, search, pages (F03, F04, F29, F35)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `feed_viewed` | Discover rendered | `rows_shown:str[]=["going_fast","top_picks"]`, `offer_count:int=42`, `location_source:enum=gps\|city\|ip`, `radius_m:int=5000`, `load_ms:int=1320`, `from_cache:bool` | C | ✅ | Feed \<2 s, weekly active users |
| `feed_row_scrolled` | Horizontal row scrolled | `row:enum=going_fast\|starting_soon\|first_visits\|top_picks\|open_now\|ending_soon\|favourites`, `max_index:int=6` | C | ✅ | Row usefulness |
| `offer_card_tapped` | Card opened from feed or map | `offer_id:uuid`, `row:enum\|null=going_fast\|starting_soon\|first_visits\|top_picks\|open_now\|ending_soon\|favourites`, `position:int=2`, `surface:enum=feed\|map\|search\|branch_page` | C | ✅ | Click-through |
| `youre_here_shown` | Card displayed | `branch_id:uuid`, `offers_count:int=3` | C | ✅ | In-store use |
| `youre_here_tapped` | Swipe or offer from card | `branch_id:uuid`, `offer_id:uuid` | C | ✅ | In-store use |
| `map_viewed` | Browse tab opened | `zoom:int=15`, `pins_count:int=84`, `mode:enum=points\|clusters` | C | ✅ | Map adoption |
| `map_pin_tapped` | Pin tapped | `branch_id:uuid` | C | ✅ | — |
| `map_area_searched` | "Search this area" | `pins_count:int` | C | ✅ | — |
| `filter_applied` | Filters changed | `filters:str[]=["open_now","limited"]`, `category_count:int=1` | C | ✅ | — |
| `search_performed` | Results returned (debounced) | `query_length:int=7`, `results_count:int=5`, `has_location:bool`, `matched_category_id:uuid\|null` | C | ✅ **no raw query** (A4) | Search success rate |
| `search_result_tapped` | Result opened | `offer_id:uuid`, `position:int=1` | C | ✅ | Search success rate |
| `search_returned_empty` | Zero results | `query_length:int` | C | ✅ | Coverage gaps |
| `offer_viewed` | Deal page opened | `offer_id`, `business_id`, `branch_id:uuid\|null`, `audience:enum=students_only\|everyone`, `check_method:enum=swipe\|offer_scan\|till_code\|online_link\|online_code\|unique_code`, `redemption_mode:enum=swipe\|staff_scan\|both\|code`, `frequency:enum=first_visit\|daily\|weekly\|unlimited`, `is_limited:bool`, `state:enum=redeemable\|locked\|scheduled\|cooldown\|used\|sold_out\|outside_times`, `distance_band:enum=15_50m` | C | ✅ | First-redemption funnel |
| `offer_locked_tapped` | "Verify to unlock" | `offer_id:uuid` | C | ✅ | Verification driver |
| `brand_page_viewed` | Brand page opened | `business_id:uuid`, `entry:enum=map\|deal\|link\|search\|qr_sticker` | C | ✅ | Sticker and QR effectiveness |
| `branch_page_viewed` | Branch page opened | `business_id`, `branch_id:uuid`, `entry:enum=map\|deal\|link\|search\|qr_sticker` | C | ✅ | Sticker and QR effectiveness |
| `waitlist_shown` | Fewer than 5 offers within 10 km (D51) | `city_slug:str` | C | ✅ | Expansion demand |
| `waitlist_joined` | Joined | `city_slug:str\|null`, `city_name_normalised:str=exeter` (canonical `public.cities` name, or `other` when the typed name matched no city: free text never reaches PostHog) | S | ✅ (city level) | Expansion demand |
| `business_suggested` | Suggest a business | `has_place_id:bool` | S | ✅ (no business name sent) | Lead generation |

**Distance bands:** `0_15m`, `15_50m`, `50_200m`, `200m_1km`, `1_5km`, `5km_plus`.

### 3.4 Digital ID and redemption (F05)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `digital_id_opened` | Wallet ID shown | `is_offline:bool`, `clock_offset_band:enum=lt_30s\|30_90s\|gt_90s` | C | ✅ (never the token) | In-store use |
| `redeem_tapped` | Redeem, Show code or Go to site | `offer_id:uuid`, `check_method:enum=swipe\|offer_scan\|till_code\|online_link\|online_code\|unique_code`, `redemption_mode:enum=swipe\|staff_scan\|both\|code` | C | ✅ | First-redemption funnel |
| `offer_qr_shown` | Method B QR displayed | `offer_id:uuid` | C | ✅ | Method mix |
| `redemption_confirmed` | `redeem_offer` succeeded. `$insert_id = redemption_id` | `offer_id`, `business_id`, `branch_id:uuid\|null`, `method:enum=swipe\|offer_scan\|id_scan\|till_code_reveal\|online_click\|online_code_reveal\|unique_code_reveal`, `geo_result:enum=confirmed\|unconfirmed\|not_applicable`, `distance_band:enum`, `audience:enum=students_only\|everyone`, `frequency:enum=first_visit\|daily\|weekly\|unlimited`, `is_first_visit:bool`, `is_first_ever:bool`, `is_limited:bool`, `latency_ms:int=640` | S | ✅ | **North Star: weekly redeeming students**, redemptions per active user |
| `redemption_failed` | `redeem_offer` refused | `offer_id:uuid`, `method:enum=swipe\|offer_scan\|id_scan\|till_code_reveal\|online_click\|online_code_reveal\|unique_code_reveal`, `reason:enum=not_found\|not_live\|not_started\|ended\|tier_locked\|age_restricted\|outside_valid_times\|already_used\|cooldown\|sold_out\|sold_out_branch\|daily_limit\|daily_limit_branch\|too_far\|location_unconfirmed\|location_stale\|swipe_not_allowed\|method_not_allowed\|method_not_supported\|branch_required\|not_at_branch\|account_inactive\|device_revoked\|business_inactive` (API error codes, `REDEMPTION_FAILURE_REASONS`), `geo_result:enum=confirmed\|unconfirmed\|not_applicable` | S | ✅ | Redemption error rate alert |
| `code_revealed` | `reveal_code` | `offer_id:uuid`, `kind:enum=till\|online`, `counted:bool` | S | ✅ (never the code) | Method C share, sharing risk |
| `confirmation_screen_closed` | Live screen dismissed | `method:enum=swipe\|offer_scan\|id_scan\|till_code_reveal\|online_click\|online_code_reveal\|unique_code_reveal`, `geo_result:enum=confirmed\|unconfirmed\|not_applicable`, `seconds_on_screen:int=14` | C | ✅ | Staff check UX |
| `redemption_undone` | `undo_action` (redemption) | `method:enum=swipe\|offer_scan\|id_scan\|till_code_reveal\|online_click\|online_code_reveal\|unique_code_reveal`, `seconds_since:int=40`, `actor_role:enum=staff_device\|owner\|manager` | S | ✅ | Staff error rate |
| `store_refused_explainer_shown` | Explainer card shown | `offer_id:uuid` | C | ✅ | Refusal rate |
| `clock_skew_warning_shown` | Offset \>90 s | `clock_offset_band:enum=lt_30s\|30_90s\|gt_90s` | C | ✅ | QR reliability |

### 3.5 Limited, first-visit and scheduled offers (F06)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `scheduled_offer_viewed` | Deal page with countdown | `offer_id:uuid`, `seconds_to_start_band:enum=lt_1h\|1_24h\|gt_24h`, `is_launch_schedule:bool` | C | ✅ | Launch-week anticipation |
| `offer_sold_out` | Shared or branch quantity reached | `scope:enum=shared\|per_branch`, `quantity:int=50`, `minutes_to_sell_out:int=38` (no offer or branch ID: a system counter, A9; per-offer detail stays in Postgres, A3) | S∅ | ✅ | Launch target D25, urgency |
| `sold_out_alternative_tapped` | "Other branches have some" | `offer_id`, `branch_id:uuid` | C | ✅ | — |

*Limited and first-visit redemptions are `redemption_confirmed` with `is_limited` or `is_first_visit` set to true (A6).*

### 3.6 Punch cards (F07)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `stamp_added` | `add_stamps` | `template_id`, `business_id`, `branch_id:uuid`, `count:int=2`, `card_progress:int=5`, `stamps_required:int=10`, `actor_role:enum=staff_device\|owner\|manager`, `is_card_filled:bool` | S | ✅ | **Punch card take-up**, repeat visits |
| `stamp_undone` | Undo on a stamp action | `count:int`, `seconds_since:int` | S | ✅ | Staff error rate |
| `stamp_corrected` | Manual correction | `delta:int=-1`, `actor_role:enum=owner\|manager`, `has_reason:bool=true` (reason text never sent) | S | ✅ | Fraud review |
| `punch_card_completed` | Card reaches reward_ready | `template_id:uuid`, `stamps_required:int`, `days_to_complete:int=19` | S | ✅ | Loyalty value to businesses |
| `reward_redeemed` | `redeem_reward` | `template_id:uuid`, `days_since_ready:int=2`, `in_grace:bool=false` (frozen Reward ready card within the 30-day grace, D31) | S | ✅ | Loyalty value |
| `punch_cards_viewed` | Wallet card list | `cards_count:int=3`, `is_offline:bool` | C | ✅ | — |
| `loyalty_toggled` | `set_loyalty` | `enabled:bool`, `cards_affected:int=40` | S | ✅ | Loyalty add-on uptake (D31) |

### 3.7 Reports and cases (F08)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `report_started` | Report entry tapped | `entry:enum=deal\|branch\|history\|error\|store_refused` | C | ✅ | — |
| `report_submitted` | `create_report` | `reason:enum=store_refused\|not_as_described\|closed_or_moved\|wrong_info\|inappropriate\|staff_behaviour\|other`, `priority:enum=high\|normal`, `attached_to_existing:bool`, `has_photo:bool`, `has_comment:bool` (no text) | S | ✅ | **Report rate per business** |
| `case_business_replied` | Business reply | `hours_to_reply:num=6.5`, `marked_fixed:bool`, `actor_role:enum=owner\|manager` | S | ✅ | Reply within 48 h (D48) |
| `case_student_replied` | Student reply | — | S | ✅ | — |
| `case_escalated` | 48 h passed | `case_priority:enum=high\|normal` | S∅ | ✅ | D48 |
| `case_resolved` | `admin_resolve_case` | `outcome:enum=business_fixed\|info_corrected\|not_upheld\|duplicate`, `upheld:bool`, `hours_to_resolve:num`, `given_back_count:int` | S | ✅ | Resolution time |
| `strike_issued` | Strike recorded | `business_id`, `offer_id:uuid`, `caused_pause:bool` | S | ✅ | Quality standing (D47) |
| `appeal_submitted` *new* | `appeal-submit` | `appellant_type:enum=business\|partner`, `subject_type:enum=case\|strike\|auto_pause\|earning\|partner_suspension`, `days_since_decision:int=3` (appeal text never sent) | S | ✅ | Appeal volume (BP-104, PTR-15) |
| `appeal_decided` *new* | `appeal-decide` | `appellant_type:enum=business\|partner`, `outcome:enum=upheld\|overturned`, `working_days_to_reply:int=6`, `within_sla:bool` | S∅ | ✅ | 10-working-day reply (ADM-74, D47) |

### 3.8 Social, inbox, profile, help (F20, F21, F22)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `offer_saved` | ♥ turned on | `offer_id:uuid`, `surface:enum=feed\|map\|search\|branch_page\|deal` | C | ✅ | Engagement |
| `offer_unsaved` | ♥ turned off | `offer_id:uuid`, `surface:enum=feed\|map\|search\|branch_page\|deal` | C | ✅ | Engagement |
| `business_followed` | Follow turned on | `business_id:uuid`, `scope:enum=branch\|all` | C | ✅ | Follower base (P2 messaging) |
| `business_unfollowed` | Follow turned off | `business_id:uuid`, `scope:enum=branch\|all` | C | ✅ | Follower base (P2 messaging) |
| `content_shared` | Share sheet opened | `object:enum=offer\|branch\|event`, `object_id:uuid` | C | ✅ | Viral loop |
| `share_link_opened` | Shared link landed | `object:enum=offer\|branch\|event`, `is_app_installed:bool` | C | ✅ | Viral loop |
| `history_viewed` | History screen | `items_count:int` | C | ✅ | — |
| `redemption_feedback_given` | 👍/👎 (P1b) | `offer_id:uuid`, `rating:enum=up\|down` | C | ✅ | Offer quality |
| `app_rating_prompt_shown` | After 3rd redemption | — | C | ✅ | Store rating |
| `app_rating_prompt_responded` | Prompt answered | `response:enum=rated\|dismissed` | C | ✅ | Store rating |
| `inbox_opened` | Inbox screen | `unread_count:int=2` | C | ✅ | — |
| `inbox_message_opened` | Item tapped | `type_key:str=case.update` | C | ✅ | Message usefulness |
| `help_article_viewed` | Article opened | `article_slug:str`, `audience:enum=student\|business`, `entry:enum=menu\|in_context\|error` | C | ✅ | Self-serve support |
| `support_contact_submitted` | Form or WhatsApp tapped | `channel:enum=form\|whatsapp`, `topic:enum` (open until the founder lists support topics, OQ-GAP-97), `audience:enum=student\|business\|partner` | C | ✅ (message never sent) | Support load |

### 3.9 Events (F19, P1b)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `events_tab_viewed` | Tab opened | `is_coming_soon:bool` | C | ✅ | Demand before P1b |
| `event_viewed` | Event page | `event_id:uuid`, `badge:enum=popup\|meetup\|social` | C | ✅ | — |
| `event_interest_marked` | "Interested" | `event_id:uuid`, `value:bool` | C | ✅ | Event value |
| `event_calendar_added` | Add to calendar | `event_id:uuid` | C | ✅ | — |

### 3.10 Brands & Online (F16)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `online_offer_viewed` | Card or page in Brands & Online | `affiliate_offer_id:uuid`, `brand_name:str=Brand`, `network:enum=awin\|rakuten\|impact\|cj\|other` | C | ✅ | Affiliate revenue per student |
| `affiliate_link_clicked` | `affiliate-click` succeeded | `affiliate_offer_id:uuid`, `network:enum=awin\|rakuten\|impact\|cj\|other`, `audience:enum=students_only\|everyone` (click ID **not** sent) | S | ✅ | Affiliate revenue per student |
| `online_code_revealed` | Code shown | `affiliate_offer_id:uuid` | S | ✅ | — |

*Commission amounts stay in Postgres (A3).*

### 3.11 Business sign-up, team and structure (F09, F18, F35, F37)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `business_signup_started` | Wizard step 1 opened | `entry:enum=landing\|claim\|join\|student_app_link`, `utm_source:str\|null` | C | ✅ | **Business onboarding** |
| `business_place_selected` | Google result or manual entry | `from_google:bool` | C | ✅ | Data quality |
| `business_duplicate_detected` | Place already on STUCO | `action:enum=request_access\|cancelled` | C | ✅ | — |
| `business_owner_question_answered` | "Are you the owner?" | `is_owner:bool` | C | ✅ | Acting-owner share |
| `business_signup_step_completed` | Each wizard step | `step:int=3`, `step_name:enum=find\|account\|branding\|check_method\|first_offer\|plan`, `duration_s:int` | C | ✅ | Wizard drop-off |
| `business_check_method_chosen` | Step 4 | `redemption_mode:enum=swipe\|staff_scan\|both\|code` (D11) | C | ✅ | Method mix |
| `business_signup_submitted` | `svc_business_signup` | `is_acting_owner:bool`, `plan_chosen:enum=free\|founding_partner\|pro`, `has_first_offer:bool`, `branch_count:int=1`, `duration_s:int=270` | S | ✅ | \<5 min target |
| `business_approved` | Admin approves | `actor:enum=business\|stuco\|system`, `hours_in_queue:num` | S | ✅ | Review time (D48) |
| `business_went_live` | First offer live after approval | `hours_signup_to_live:num`, `path:enum=self_serve\|claimed\|admin_created` | S | ✅ | **% onboarding without help**, time to live |
| `business_first_redemption_recorded` | First confirmed redemption at the business | `days_live_to_first:int` | S | ✅ | Activation |
| `go_live_checklist_item_completed` | Item ticked | `item:enum=logo\|first_offer\|first_visit_offer\|hours\|check_method\|staff\|sticker`, `percent:int=71` | C | ✅ | Onboarding quality |
| `claim_invite_opened` | Claim link opened | `days_since_invite:int` | C | ✅ | Admin-created → live |
| `claim_completed` | Claim accepted | `days_since_invite:int` | S | ✅ | Admin-created → live |
| `join_brand_requested` | F37 C: request sent | — | S | ✅ | — |
| `join_brand_decided` | F37 C: owner decides | `approved:bool`, `hours_to_decide:num` | S | ✅ | — |
| `owner_invite_sent` | F37 B: acting owner invites the owner | — | S | ✅ | Owner confirmation rate |
| `owner_handover_completed` | F37 B: owner confirms | `days_acting:int` | S | ✅ | Owner confirmation rate |
| `branch_added` | `svc_add_branch` | `branch_count:int`, `plan:enum=free\|founding_partner\|pro` | S | ✅ | Locations per business |
| `manager_invited` | Invite sent | `branch_scope:enum=all\|selected`, `branch_count:int` | S | ✅ | Team adoption |
| `manager_invite_accepted` | Invite accepted | `branch_scope:enum=all\|selected`, `branch_count:int` | S | ✅ | Team adoption |
| `manager_permissions_changed` | Switches toggled | `changed:str[]=["can_promote"]` | S | ✅ | — |
| `ownership_transferred` | Transfer done (P1b) | — | S | ✅ | — |
| `marketing_kit_downloaded` | Asset download | `asset:enum=sticker\|poster\|social`, `branch_id:uuid` | C | ✅ | Sticker → QR scans |
| `business_stats_viewed` | Stats screen | `range:enum=today\|week\|month\|custom`, `surface:enum=business_app\|portal` | C | ✅ | Perceived value |
| `issues_inbox_viewed` | Inbox opened | `open_count:int` | C | ✅ | — |
| `business_marketing_opt_out_set` *new* | Owner changes the marketing opt-out | `value:bool` | S | ✅ | Promotional kit reach (BP-103) |
| `business_closed` *new* | `business-close` | `cards_expired:int`, `offers_ended:int`, `plan:enum=free\|founding_partner\|pro` | S | ✅ | Churn (D31) |

### 3.12 Offer creation and workflow (F10, F12 business side, F36)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `offer_create_started` | ＋ tapped | `entry:enum=quick_create\|full\|run_again\|copy`, `surface:enum=business_app\|portal` | C | ✅ | Quick Create \<60 s |
| `quick_create_template_selected` | Step 1 | `template_key:str=first_visit` | C | ✅ | Template usefulness |
| `quick_create_step_completed` | Steps 2–3 | `step:int=2`, `duration_s:int` | C | ✅ | Drop-off |
| `offer_more_options_opened` | Advanced settings | — | C | ✅ | Simplicity check |
| `till_code_warning_shown` | Method C on a students-only offer | `proceeded:bool` | C | ✅ | Sharing risk |
| `offer_draft_saved` | Draft saved | `is_quick_create:bool` | C | ✅ | — |
| `offer_submitted` | `submit_offer` | `template_key:str\|null`, `audience:enum=students_only\|everyone`, `check_method:enum=swipe\|offer_scan\|till_code\|online_link\|online_code\|unique_code`, `redemption_mode:enum=swipe\|staff_scan\|both\|code`, `frequency:enum=first_visit\|daily\|weekly\|unlimited`, `is_limited:bool`, `quantity_mode:enum=shared\|per_branch`, `has_schedule:bool`, `actor_role:enum=owner\|manager`, `seconds_to_create:int=52`, `next_status:enum=pending_review\|awaiting_owner` | S | ✅ | Quick Create \<60 s, offers per business |
| `offer_owner_reviewed` | `owner_review_offer` | `approved:bool` | S | ✅ | — |
| `offer_moderated` | `admin_moderate` on business content | `entity:enum=offer\|punch_card_template\|business\|branch`, `action:enum=approve\|approve_with_edits\|request_changes\|reject\|pause\|archive`, `hours_in_queue:num`, `is_live_edit:bool` | S | ✅ | **% approved with edits**, review time |
| `offer_edited_by_stuco` | `admin_edit_content` | `change_size:enum=minor\|major`, `fields_count:int` | S | ✅ | Quality dashboard |
| `offer_live_edit_submitted` | `submit_live_edit` | `fields_applied:str[]`, `fields_pending:str[]` | S | ✅ | — |
| `offer_paused` | Pause | `actor:enum=business\|stuco\|system` | S | ✅ | — |
| `offer_resumed` | Resume | `actor:enum=business\|stuco\|system` | S | ✅ | — |
| `offer_copied_to_branches` | Copy | `branch_count:int=3` | C | ✅ | — |
| `plan_limit_hit` | `plan_limit*` error | `limit:enum=offers\|locations\|devices`, `plan:enum=free\|founding_partner\|pro` | S | ✅ | **Upsell signal → FP conversion** |
| `punch_card_template_submitted` | `submit_punch_card_template` | `stamps_required:int`, `audience:enum=students_only\|everyone` | S | ✅ | Punch card take-up |

### 3.13 Business app scanning and devices (F11)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `staff_device_link_created` | 60 s QR shown | `branch_id:uuid` | S | ✅ | Staff onboarding |
| `staff_device_linked` | `svc_claim_device_link` | `seconds_to_claim:int=22` | S | ✅ | Staff onboarding |
| `staff_device_revoked` | Revoke | `actor:enum=business\|stuco\|system`, `actor_role:enum\|null=owner\|manager` | S | ✅ | — |
| `scan_performed` | `scan` Edge Function | `token_type:enum=offer_qr\|id_qr\|backup_code`, `result:enum=ok\|qr_expired\|qr_invalid\|qr_replayed\|device_revoked\|device_not_linked\|account_inactive`, `latency_ms:int=310` | S | ✅ (no token) | **Scan \<1 s**, QR reliability |
| `scan_action_taken` | `scan-action` | `action:enum=redeem\|stamp\|reward`, `actions_in_session:int=2` | S | ✅ | Staff efficiency |
| `backup_code_entry_opened` | Typed-code fallback (owner and manager phones only; never from staff mode) | `after_seconds:int=4` | C | ✅ | Camera reliability |
| `scan_error_shown` | Plain-language error (owner and manager phones only; never from staff mode) | `error_code:str=cooldown` | C | ✅ | Staff UX |
| `training_scan_performed` | Training mode (owner and manager phones only; never from staff mode) | — | C | ✅ | Staff onboarding |
| `branch_switched` | Branch switcher (owner and manager phones only; never from staff mode) | — | C | ✅ | — |
| `today_activity_viewed` | Today screen (owner and manager phones only; never from staff mode) | `scans_today:int` | C | ✅ | — |

### 3.14 Founding Partner, plans and billing (F13, F24)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `city_launch_page_viewed` | `/bath` loaded (only with Analytics cookie consent, D57) | `city_slug:str`, `places_left:int=32`, `days_to_launch:int` | C | ✅ | **FP conversion** |
| `fp_checkout_started` | `svc_reserve_fp_place` OK | `city_slug`, `locations:int=1`, `places_left:int` | S | ✅ | FP conversion |
| `fp_checkout_blocked` | No places, wrong city, etc. | `reason:enum=fp_sold_out\|city_required\|city_not_open\|fp_already` | S | ✅ | Demand vs. supply |
| `founding_partner_activated` | Webhook applied | `locations:int`, `amount_minor:int=14800`, `currency:str=GBP`, `days_signup_to_fp:int` | S | ✅ | **FP sales per city (≥25 gate)** |
| `fp_reservation_expired` | Hold lapsed unpaid | `city_slug` | S∅ | ✅ | Checkout abandonment |
| `guarantee_progress_viewed` | Tracker opened | `percent:int=64` | C | ✅ | — |
| `renewal_reminder_sent` | 30 / 7 days | `days:int=30` | S | ✅ | Renewal rate |
| `renewal_choice_made` | Owner acts before renewal | `choice:enum=keep\|free\|loyalty_on\|loyalty_off` | S | ✅ | Renewal rate |
| `subscription_renewed` | `invoice.paid` on renewal | `plan:enum=free\|founding_partner\|pro`, `has_loyalty:bool`, `discount_pct:int=30`, `amount_minor:int` | S | ✅ | **FP → Pro renewal rate** |
| `subscription_payment_failed` | Becomes past due | `attempt:int` | S | ✅ | Failed payment recovery |
| `subscription_downgraded_to_free` | Cancelled or after retries | `offers_paused:int`, `cards_frozen:int` | S | ✅ | Churn |
| `guarantee_checked` | Daily job per city | `city_slug`, `met:bool`, `verified:int`, `target:int` | S∅ | ✅ | D29 |
| `billing_mid_term_changed` *new* | Location added/removed or Loyalty switched mid-term | `change:enum=location_added\|location_removed\|loyalty_on\|loyalty_off`, `invoiced_now:bool` | S | ✅ | Upsell, D31 (BP-106) |
| `fp_launch_date_moved` *new* | Admin moves `cities.launch_at` | `city_slug`, `days_moved:int=21` | S∅ | ✅ | D28 |
| `delayed_launch_refund_requested` *new* | Business requests the > 60-day refund | `days_delayed:int=75` | S | ✅ | BP-105 |
| `delayed_launch_refund_issued` *new* | Admin refund tool completes | `amount_minor:int`, `currency:str=GBP` | S∅ | ✅ | ADM-75 |
| `stripe_portal_opened` | Billing page: Stripe portal opened | — | C | ✅ | — |
| `invoice_downloaded` | Billing page: invoice downloaded | — | C | ✅ | — |

### 3.15 Partners (F14)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `partner_application_submitted` | `/partner/apply` | `partner_type:enum=society\|ambassador\|individual\|brand`, `has_university:bool` | S | ✅ (no names or emails) | Partner pipeline |
| `partner_application_blocked` *new* | Application refused | `reason:enum=age_confirmation_required\|partner_code_taken` | S∅ | ✅ (personless, so no profile is built about a minor) | PTR-14 |
| `partner_approved` | Admin approves | `partner_type:enum=society\|ambassador\|individual\|brand`, `days_to_approve:int` | S | ✅ | — |
| `partner_dashboard_viewed` | P1b | — | C | ✅ | Partner engagement |
| `partner_kit_downloaded` | Promo kit | `asset:enum=poster\|story\|post` | C | ✅ | — |

*Partner sign-ups come from `partner_code_applied` and `verification_completed` with `is_referred`. Earnings, budgets, budget expiry (`expired_converted`), referral decoupling (D38a) and payouts stay in Postgres (A3). Partner appeals use `appeal_submitted` with `appellant_type = partner`.*

### 3.16 Platform, admin and operations (F12 admin side, F17, F30–F32, F34)

| Event | Trigger | Properties | Src | PII | KPI |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `force_update_shown` | Below minimum version | `blocking:bool`, `min_version:str` | C | ✅ | Release health |
| `maintenance_screen_shown` | Maintenance mode | — | C | ✅ | Incidents |
| `$screen` | Screen change (apps) | `$screen_name:str=offer/[offerId]` **with parameters removed** (A7) | C | ✅ | Navigation |
| `$pageview` | Page change (web) | `$screen_name:str=offer/[offerId]` **with parameters removed** (A7) | C | ✅ | Navigation |
| `admin_queue_viewed` | Admin queue opened | `items:int`, `oldest_hours:num` | C | ✅ (`is_internal = true`) | Review backlog |

*Admin actions themselves are recorded in `audit_log`, not PostHog. Admin users are tagged `is_internal`. **Privacy complaints (D58) are never sent to PostHog**; the register and SLA tracking live only in `privacy_complaints` (ADM-73).*

### 3.17 P2 events (defined now, dormant behind flags)

`push_permission_prompted` · `push_permission_responded` (`result`) · `push_opened` (`type_key`) · `notification_held_back` (S, `reason`, aggregated daily) · `weekly_email_clicked` (from UTM `utm_campaign=weekly_digest`) · `boost_created` (`budget_minor`, `radius_km`, `days`) · `boost_results_viewed` · `sponsored_card_tapped` (`placement`) · `business_message_requested` · `unique_code_revealed`. **Boost impressions are counted in Postgres, not as events**, because of the volume.

---

## 4. KPI mapping

| KPI | Definition | Source |
| ----- | ----- | ----- |
| **North Star: weekly redeeming students** | Unique `distinct_id` with `redemption_confirmed` (or `stamp_added` as the student) per ISO week, `tier = verified_student` | PostHog trend |
| Sign-up conversion | `signup_completed` ÷ `signup_started` (24 h) | Funnel F-1 |
| % verified | Verified students ÷ students with `student_intent = true`, within 7 days of sign-up | Funnel F-2 |
| D30 / D90 retention | `signup_completed` → any `redemption_confirmed` / `feed_viewed` in week 4 / week 12 | PostHog retention |
| Redemptions per active user per month | `redemption_confirmed` count ÷ monthly active users | Trend formula |
| Punch card take-up | Students with ≥1 `stamp_added` ÷ students who redeemed at Loyalty businesses | Trend |
| % businesses onboarding without help | `business_went_live` where `path = self_serve` and no `support_contact_submitted` before going live ÷ all live | Funnel F-4 |
| % businesses with ≥10 redemptions a month | **Postgres** (`business_stats`). Cross-check with PostHog | SQL (A3) |
| FP conversion | `founding_partner_activated` ÷ `business_signup_submitted` per city | Funnel F-5 |
| FP → Pro renewal | `subscription_renewed` ÷ FP businesses reaching renewal | Funnel F-6 + Stripe |
| Report rate | `report_submitted` per 1,000 `redemption_confirmed`, per business | Trend |
| Unconfirmed-location rate | `redemption_confirmed` where `geo_result = unconfirmed` ÷ swipes, per branch | Trend → radius tuning |
| Partner cost per verified student | **Postgres** (earnings) ÷ referred `verification_completed` | SQL + PostHog |
| Feed \<2 s / Scan \<1 s | p95 of `feed_viewed.load_ms` / `scan_performed.latency_ms` | Trend (p95) + Sentry |

---

## 5. Funnels

| # | Funnel | Steps (in order) | Window | Breakdowns | Target |
| ----- | ----- | ----- | ----- | ----- | ----- |
| **F-1** | Sign-up | `signup_started` → `profile_completed` → `student_intent_set` → `location_permission_responded` → `signup_completed` | 1 day | `method`, `platform`, `has_ref_link` | Proposed ≥70% end to end. **Assumption, set after the beta** |
| **F-2** | Verification | `signup_completed` (`student_intent = true`) → `verification_started` → `verification_code_sent` → `verification_completed` | 7 days | `university_id`, `entry`, `is_referred` | Proposed ≥60% |
| F-2b | Member → student | `started_studying_tapped` or `offer_locked_tapped` → `verification_completed` | 14 days | `entry` | Monitor |
| **F-3** | First redemption | `signup_completed` → `offer_viewed` → `redeem_tapped` → `redemption_confirmed` (`is_first_ever = true`) | 14 days | `tier`, `city_slug`, `check_method`, `is_referred` | Proposed ≥50% of verified students |
| **F-4** | Business onboarding | `business_signup_started` → `business_signup_step_completed` (steps 1–6) → `business_signup_submitted` → `business_approved` → `business_went_live` → `business_first_redemption_recorded` | 14 days | `entry`, `is_owner`, `path`, `plan_chosen` | Live in under 5 min of work. 24 h review (D48) |
| **F-5** | Founding Partner conversion | `city_launch_page_viewed` *or* `business_signup_submitted` → `fp_checkout_started` → `founding_partner_activated` | 30 days | `city_slug`, `locations`, `entry` | ≥25 FPs before launch (go/no-go) |
| F-6 | Renewal | `renewal_reminder_sent` (30) → `renewal_choice_made` → `subscription_renewed` | 45 days | `has_loyalty`, `locations` | Measure from Sept 2028 |
| F-7 | Staff readiness | `staff_device_link_created` → `staff_device_linked` → `scan_performed` (`result = ok`) | 7 days | `plan`, `check_method` | Every B-method business has ≥1 working device |

**Set-up notes:** use "strict order" for F-1, F-3 and F-4 and "any order" for F-5 (the entry step varies). Exclude `is_internal = true`. For business funnels, aggregate by `business_id` group if it's available.

---

## 6. Cohorts

| Cohort | Definition | Used for |
| ----- | ----- | ----- |
| Verified students | Person `tier = verified_student` | Most dashboards |
| Members (non-students) | `tier = member` and `student_intent = false` | Member value, "Everyone" offers |
| Unverified intenders | `student_intent = true`, no `verification_completed` | Verification nudges (P2) |
| Alumni | `tier = alumni` | Alumni retention |
| New this week | `signup_completed` in the last 7 days | Onboarding health |
| Weekly redeemers | ≥1 `redemption_confirmed` in the last 7 days | North Star |
| Power users | ≥8 `redemption_confirmed` in the last 30 days | Feedback, beta testers |
| At risk | Redeemed before, none in the last 21 days | Win-back (P2) |
| Punch card collectors | ≥1 `stamp_added` in the last 30 days | Loyalty value |
| Referred students | Person `is_referred = true`, broken down by `partner_type` | Partner ROI |
| Launch-week cohort per city | `signup_completed` during the city's Freshers week | Retention by city |
| By university | Person `university_id` | Campus density |
| Free businesses | Business `plan = free` | Upsell |
| Founding Partners | `plan = founding_partner` | Renewal |
| Plan-limit hitters | `plan_limit_hit` in the last 30 days | Sales follow-up |
| Active businesses | ≥10 `redemption_confirmed` at `business_id` in 30 days (cross-check in SQL) | Business KPI |
| Unconfirmed-location branches | \>30% of swipes `geo_result = unconfirmed` in 14 days | Radius tuning, method B advice |
| Internal | `is_internal = true` | Excluded everywhere |

---

## 7. Feature flags

Flags marked **Mirror** live in `public.feature_flags`, so Edge Functions and SQL read them without calling PostHog. **Kill switches and every security- or money-relevant flag are read from `public.feature_flags`, never from PostHog** (D59, founder decisions 2026-12-08 §2.8; OQ-VER-33): PostHog is not initialised for people who have not opted in, so it cannot be the source of a switch that must work for everyone. PostHog-only flags (no Mirror) are limited to UI release flags and experiments for opted-in users, and the UI falls back to the safe default without them. The seeded list is from DB Part 5a; the three kill switches were seeded in `0021` and the three P1b gates in `0022`.

| Key | Type | Default | Phase | Mirror | Controls |
| ----- | ----- | ----- | ----- | ----- | ----- |
| `events_tab` | Release | off | P1b | ✅ | Events tab (P1 shows "Coming soon") |
| `verify_reminders` | Release | off | P1b | ✅ | Yearly re-check reminders (cron) |
| `partner_dashboard` | Release | off | P1b | ✅ | Partner portal dashboard |
| `owner_approval` | Release | off | P1b | ✅ | Owner approval of manager content |
| `id_photo_verification` | Release | off | P2 / P3 | ✅ | Student ID photo route |
| `ntf_push_prompt` | Release | off | P2 | ✅ | Push permission prompt |
| `ntf_marketing` · `ntf_business` · `ntf_followed` · `ntf_events` · `ntf_weekly_email` · `ntf_sponsored` | Release | off | P2 | ✅ | Notification types (checked in `notify`) |
| `boost` · `brand_console` | Release | off | P2 | ✅ | Paid promotion, brand tools |
| `kill_swipe_redemption` | Kill switch | off | P1 | ✅ | Forces method B fallback if swipe misbehaves (seeded in `0021`) |
| `kill_code_reveal` | Kill switch | off | P1 | ✅ | Stops method C reveals (seeded in `0021`) |
| `kill_affiliate` | Kill switch | off | P1 | ✅ | Hides Brands & Online (seeded in `0021`) |
| `location_billing_auto` | Release | off | P1b | ✅ | Automatic mid-term location billing from `branch-create` and `branch-set-status` (BP-106); off = manual invoice (seeded in `0022`) |
| `partner_budget_expiry` | Release | off | P1b | ✅ | Partner budget-queue expiry job (INF-48; seeded in `0022`) |
| `guarantee_automation` | Release | off | P1b | ✅ | Student Guarantee check and extension jobs (ADM-47; seeded in `0022`) |
| `onboarding_tips` *new* | Release | off | P1 | — | First-run tips (STU-70). STU-70 moved to P1 (IN) on 2026-12-08, so the tips ship at launch; this PostHog flag is only a rollout aid for opted-in users, and people without analytics consent see the tips by default |
| `app_rating_prompt` *new* | Release | off | P1 | — | Store rating prompt (STU-69). STU-69 moved to P1 (IN) on 2026-12-08; as above, the prompt does not depend on PostHog for people without consent |
| `redemption_feedback` *new* | Release | off | P1b | — | 👍/👎 after redemption |
| `exp_feed_row_order` *new* | Experiment | control | P1b | — | Test row order on Discover |
| `exp_quick_create_templates` *new* | Experiment | control | P1b | — | Test template order and wording |

**Flag rules:**

* Security-relevant flags and kill switches are always **checked on the server**, from `public.feature_flags`.
* P1b features keep their flag **off** and never appear in production UI (Bath Lite scope v2). **Every P2 flag stays off until its events have explicit types in this dictionary** (D69).
* Client flags are cached, and UI defaults to the safe "off" state if PostHog can't be reached.
* Experiments only use non-personal properties for targeting (`city_slug`, `tier`, `platform`).
* Every flag that's been fully rolled out for 30 days is removed from the code.

---

## 8. Privacy checklist (go-live gate)

| ✓ | Check |
| ----- | ----- |
| ☐ | **No emails, names, phone numbers, dates of birth, university email addresses or member codes** in any event or person property. CI test: the typed catalogue rejects property names matching `/email\|name\|phone\|dob\|address\|postcode/`, except the allow-list (`brand_name`, `step_name`, `$screen_name`, `city_name_normalised`) |
| ☐ | **No precise location.** No lat, lng, coordinates or postcode. Distance as bands only. City from settings, not GPS (A5) |
| ☐ | **No secrets or tokens:** QR tokens, backup codes, one-time codes, till codes, affiliate click IDs, invite tokens, Stripe IDs |
| ☐ | **No free text:** report comments, case messages, search queries, business descriptions, reasons for stamp corrections (A4) |
| ☐ | `distinct_id = analytics_id`. `identify()` is never called with the Supabase ID or an email (A1) |
| ☐ | PostHog **EU** host. Separate production and staging projects |
| ☐ | Project settings: **discard client IP**, **GeoIP enrichment off** (both decided, D59), autocapture off, session replay off, person profiles "identified only", no Group Analytics add-on (⚠️ verify the setting names in the current PostHog UI, OQ-VER-19) |
| ☐ | Mobile `$screen` names have route parameters removed. Web `$pageview` URLs have query strings and IDs removed (custom `sanitize_properties`) |
| ☐ | **Web:** PostHog is not initialised until the Analytics cookie category is accepted (D57, INF-17). Equal-weight Accept all / Reject all / Customise; Analytics default Off. Rejecting means no PostHog at all. "Cookie settings" in the footer withdraws consent and stops capture immediately |
| ☐ | **Apps:** strict opt-in (D59, STU-83). PostHog is not initialised until the user ticks the unticked sign-up box or turns on Settings → Privacy → App analytics (default Off). Turning it off calls `posthog.optOut()` and stops capture immediately |
| ☐ | **Business portal, partner pages and Business app:** business users and partners are opted out by default. Web consent comes from the cookie banner (INF-17 covers the portal and partner pages); the Business app has an owner/manager toggle, default Off, logged in `consent_records` (BA-32). Stored as `business_users.analytics_opt_in` / `partner_users.analytics_opt_in` (+ `_at`), default false (migration `0022`) |
| ☐ | **Server events:** `_shared/analytics.ts` drops every `S` event for a person who hasn't opted in (`profiles.analytics_opt_in`, `business_users.analytics_opt_in` or `partner_users.analytics_opt_in` false or missing). Tested in CI |
| ☐ | **System counters (`S∅`)** carry no user ID, business ID, email or other personal data: counts and outcome labels only (D59, A9) |
| ☐ | **Account deletion:** `cron-dispatch` deletes the PostHog person by `analytics_id` as part of the deletion steps. Data exports note that analytics are pseudonymous |
| ☐ | PostHog data retention set to match the privacy notice (proposed 24 months, ⚠️ verify plan options) |
| ☐ | Sentry and PostHog both scrub the same patterns. Server events never include request bodies |
| ☐ | **Staff devices never send analytics** (D59): no PostHog in staff mode and no event attributed to a staff device. Outcomes of a staff scan are recorded once on the server for the student (if opted in) or as an `S∅` counter |
| ☐ | Businesses never see per-student analytics. Dashboards shared with businesses come from Postgres. The "under 10 hidden" rule applies to **people-counts only**; redemption and stamp totals are always shown (D68, F23) |
| ☐ | PostHog listed as a processor in the privacy notice and ROPA, with a DPA signed (legal pack) |

---

## 9. Spec name → dictionary name (renames)

| Spec name | Dictionary |
| ----- | ----- |
| `student_intent` | `student_intent_set` |
| `location_granted` / `location_denied` | `location_permission_responded` (`result`) |
| `code_verified` | `signup_code_verified` |
| `uni_verified` / `uni_email_verified` | `verification_completed` |
| `started_studying` | `started_studying_tapped` |
| `search` | `search_performed` |
| `pin_tapped` | `map_pin_tapped` |
| `row_scrolled` | `feed_row_scrolled` |
| `no_results` | `search_returned_empty` |
| `id_opened` | `digital_id_opened` |
| `swipe_completed` / `offer_qr_scanned` / `redemption_confirmed` | `redemption_confirmed` (`method`) |
| `url_clicked` / `affiliate_click` | `affiliate_link_clicked` |
| `limited_redeemed` / `first_visit_redeemed` | `redemption_confirmed` filtered on `is_limited` / `is_first_visit` |
| `limited_viewed` | `offer_viewed` filtered on `is_limited` |
| `sold_out` | `offer_sold_out` |
| `scheduled_viewed` | `scheduled_offer_viewed` |
| `card_completed` | `punch_card_completed` |
| `business_response_time` | `case_business_replied.hours_to_reply` |
| `biz_signup_started` / `step_completed` / `biz_submitted` | `business_signup_*` |
| `time_to_live` | `business_went_live.hours_signup_to_live` |
| `saved` / `followed` / `shared` | `offer_saved` / `business_followed` / `content_shared` |
| `content_created` | `offer_submitted` / `punch_card_template_submitted` |
| `owner_approval_given` | `offer_owner_reviewed` |
| `welcome_unlocked`, `drop_*`, `claim_*` | **Removed** (no claiming, one offer type, D20) |

---

## 9a. Applied dictionary changes (D69)

Decided by the founder on 2026-12-08 (§2.8; D69) and **applied in Stage G** to §2, §3 and the typed catalogue together (`packages/core/src/analytics`; OQ-GAP-49 to OQ-GAP-55, OQ-DEC-26 and OQ-GAP-83 closed):

* **P1** API error codes everywhere in `reason` and `result` values (`signup_blocked`, `verification_failed`, `scan_performed`, `fp_checkout_blocked`, `partner_application_blocked`, `partner_code_rejected`, `redemption_failed`).
* **P2** Paired rows split: every row names one event and owns its properties.
* **P3** Enums closed against the DB enums (`method`, `audience`, `check_method`, `frequency`, `geo_result`, `reason`, `actor_role`, `plan`, `quantity_mode`, `partner_type`, `network`, feed `row`) and §2 `env`, `market`, `role`. `str[]` properties stay `string[]` (A11) but every item must be a lower snake_case token.
* **P4** One name per concept: `clock_offset_band`, `actor:enum=business|stuco|system`, `offer_viewed.branch_id:uuid|null`, `offer_sold_out.scope` uses `shared|per_branch`, `redemption_mode` (D11) on `business_check_method_chosen`, `offer_viewed`, `redeem_tapped` and `offer_submitted`.
* **P5** Past-tense renames: `business_first_redemption_recorded`, `search_returned_empty`, `billing_mid_term_changed`.
* **P6** §2 globals marked by surface; `distinct_id` typed `string`.
* **P7** Header event count generated from the dictionary (`pnpm --filter @stuco/core docs:event-count`).
* **P8** System counters carry no identifiers: `offer_sold_out` dropped `offer_id` and `branch_id`.
* **P9** Staff devices never send analytics: the `staff_` identity helper is gone and `buildEvent` returns nothing for a staff-device subject; §3.13 client rows are owner and manager phones only. Reclassifying `scan_performed`, `scan_action_taken` and `staff_device_linked` as `S∅` counters is not applied (OQ-GAP-95).

---

## 10. Implementation notes for the developer

```ts
// packages/core/analytics/events.ts — single source of truth (excerpt)
export const DistanceBand = ['0_15m','15_50m','50_200m','200m_1km','1_5km','5km_plus'] as const;

export type AnalyticsEvents = {
  signup_started: { method: 'apple' | 'google' | 'email'; has_ref_link: boolean };
  offer_viewed: {
    offer_id: string; business_id: string; branch_id: string | null;
    audience: 'students_only' | 'everyone'; check_method: CheckMethod; frequency: Frequency;
    is_limited: boolean; state: OfferState; distance_band: typeof DistanceBand[number];
  };
  redemption_confirmed: { /* … server only … */ };
  // …every event in §3
};

export function track<E extends keyof AnalyticsEvents>(event: E, props: AnalyticsEvents[E]) {
  posthog.capture(event, scrub(props));   // scrub() drops non-allow-listed keys and long strings
}
```

| Item | Note |
| ----- | ----- |
| Client wrapper | `track()` from `packages/core`. Direct `posthog.capture` is blocked by lint |
| Server wrapper | `_shared/analytics.ts` in Edge Functions. Sent **after** the RPC commits. Failures are logged, never thrown |
| Deduplication | `$insert_id`: `redemption_id`, `action_id` (stamps), Stripe event ID, case ID + action |
| Distance bands | Calculated on the server from `distance_m` in the RPC result, so client coordinates never reach analytics code |
| Testing | Vitest: every `track()` call matches the schema. Staging PostHog project used to check funnels before launch |
| Dashboards to build first | North Star · F-1 to F-5 · scan and feed latency · redemption errors by reason · unconfirmed-location by branch · launch-week live board per city |

---

**Next steps:**

1. A1–A11 are decided (D59, D69). The `analytics_id` columns exist (`0018`) and the three kill switches are seeded (`0021`); the business and partner opt-in columns come in `0022`. The §9a changes are applied.
2. The developer creates the typed catalogue from §3 during Sprint 0.
3. Lawful basis is decided: analytics are strict opt-in (consent) on web and in the apps (D59). Build the consent gate (A8) before any `track()` call ships.
