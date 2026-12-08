# ADR-019: Apply the founder decisions of 2026-12-08 to redemption methods, refunds, appeals, analytics consent and the API conventions for Stage G

> Source: [founder decisions of 2026-12-08](../2026-12-08-founder-decisions.md) §2.1, §2.5, §2.6, §2.8, §3.2 and §3.3, approved by the founder. Recorded in the decisions register as D11 (replaced), D28, D38, D47, D59, D68, D69, D75 and D76 ([product-decisions.md](../product-decisions.md)). Phase 1 (this change) updates the documentation, the PRQ and the open questions only; migration `0022` and the code changes follow in Phase 2 and Stage G. Builds on ADR-005 (the server decides), ADR-015 (PostHog and Sentry), ADR-016 (QR token and backup code), ADR-017 (error envelope) and ADR-018 (Stage F contracts), none of which it supersedes.

## Status

Accepted

## Date

2026-12-08

## Context

Stage F left a set of questions that blocked Stage G: which redemption methods an offer accepts (OQ-DEC-01), when a delayed-launch refund may be claimed (OQ-GAP-16), how appeals are reviewed while the founder is the only admin (OQ-DEC-13), whether businesses, partners and staff devices may send analytics and what a personless system event may carry (OQ-GAP-56, OQ-DEC-26), and a list of API conventions the code had chosen provisionally: idempotent replay status, in-flight waits, guest idempotency scope, timestamp format and the rate limits marked `provisional` in `@stuco/core` (OQ-DEC-15 to OQ-DEC-18, OQ-GAP-62, OQ-GAP-81). The founder settled them on 2026-12-08, together with the launch scope ([bath-lite-scope.md v2](../../product/bath-lite-scope.md)).

Two constraints shape how the decisions land:

- **Do not revert Stages E–F.** In particular `stripe-checkout` with `fp_reservations` stays as built (ADR-018 decision C).
- **Drift tests tie some documents to code.** API Part 1 §2 is compared with `packages/core/src/constants/errors.ts`, analytics-events.md §3 with the typed catalogue, mobile.md §4.3 with `packages/api` query keys, and the rate-limit sections with `rate-limits.ts`. Phase 1 changes no code, so those parts of the decisions are recorded as decided-but-pending next to the tables they will change (OQ-GAP-83).

## Decision

We will apply the following rules.

### 1. Redemption methods (§2.1, D11)

The method is set per business (the default) and can be overridden per offer: **`swipe`** (A) · **`staff_scan`** (B) · **`both`** (A+B, default and recommended) · **`code`** (C, till or online). For `staff_scan` and `both`, staff can scan the ID QR (and pick the offer), scan the Offer QR (offer pre-selected) or type the member code (D10, ADR-016). An offer set to `staff_scan` refuses a swipe with **`swipe_not_allowed`**. The portal suggests `staff_scan` only for high-value offers.

The stored enum uses other names, so the decided names map to it as follows. Migration `0022` adds `both` and makes it the default; the open points are tracked in OQ-GAP-82.

| Decided name | Letter | Stored today (`public.check_method`, `offers.allow_swipe`) | Behaviour today (`redeem_offer`, rule R1) | Target (Phase 2, `0022`) |
| --- | --- | --- | --- | --- |
| `swipe` | A | `swipe` with `allow_swipe = true` | Swipe accepted, **and staff scans are also accepted** | Whether A refuses staff scans is open (OQ-GAP-82 a) |
| `staff_scan` | B | `offer_scan`, or `swipe` with `allow_swipe = false` | Staff scans accepted; swipe refused with `swipe_disabled` | Swipe refused with `swipe_not_allowed` (OQ-GAP-82 b) |
| `both` | A+B | `swipe` with `allow_swipe = true` (the current default) | Swipe and staff scans accepted | New value `both`, the default for businesses and the `redeem.default_check_method` setting |
| `code` | C | `till_code` in store; `online_link` and `online_code` online; `unique_code` P2 | Code reveal or link only | Unchanged |

`allow_swipe` overlaps with `both` and `staff_scan` once `both` exists (OQ-GAP-82 c). Analytics and the redemption record keep the per-redemption `redemption_method` values (`swipe`, `offer_scan`, `id_scan`, `till_code_reveal`, `online_click`, `online_code_reveal`). The letters A, B and C in `@stuco/core` (`CHECK_METHOD_LETTERS`) and the glossary keep their current meaning.

### 2. Delayed-launch refund window (§2.5, D28)

A Founding Partner's full Year 1 refund is available from **`subscriptions.published_launch_at_purchase` + 60 days** until **`cities.launch_at` + 14 days**. If the city has not launched, a window that has opened stays open. The errors are `refund_window_closed` and `refund_not_eligible` (D74), with `already_refunded` for a repeat; which of the first two applies before the window opens is settled when the tool is built. The window is computed on the server from stored dates, never from the request. The admin tool (`admin-refund-delayed-launch`, ADM-75, BP-105) is **P1b**; until then the founder refunds from the Stripe dashboard under the same rule and logs it in `audit_log`. A launch-date move goes through `admin_set_city_launch_date` (Stage G), which flags the businesses that become eligible.

### 3. Appeals with one admin (§2.6, D47, D38)

- Businesses appeal through an **"Appeal this decision"** link on upheld cases, strikes and automatic pauses (BP-104). It opens the existing `appeal-submit` (or a pre-filled support form, category Appeal) and shows the 14-day window.
- The founder is notified by email. The ADM-74 admin screen is **P1b**; `appeal-decide` (Stage F) records the outcome.
- Every appeal is reviewed fresh against a written checklist: the original evidence, any new evidence, the rule applied, and whether the outcome would be the same without the original decision. The review is recorded in `audit_log`, and the business or partner gets a written reply within **10 working days**.
- Permanent bans and partner earning rejections over **£20** need a second reviewer (the deputy).
- `appeal-submit` is limited to **3 a day per user** (rule 6).

### 4. Analytics consent and system counters (§2.8, D59, D68, D69)

- Server-side events about students, businesses and partners are sent **only with that person's opt-in**. Migration `0022` adds `analytics_opt_in boolean not null default false` and `analytics_opt_in_at` to `business_users` and `partner_users`. On the web the consent comes from the cookie banner (which covers the business portal and partner pages, INF-17); the Business app has a toggle for owners and managers (BA-32), logged in `consent_records`.
- **Staff devices never send analytics**, whatever the owner's choice.
- Anonymous **system counters** are allowed with `distinct_id = 'system'` and `$process_person_profile: false`. They carry **no user ID, business ID, email or other personal data**: counts and outcome labels only (closes OQ-DEC-26).
- No Group Analytics add-on; IP capture and GeoIP are off. Kill switches are read from `public.feature_flags`, never PostHog.
- F23 hides groups under 10 for **people-counts only**; redemption and stamp totals are always shown (D68).
- A2–A7 are confirmed. Inferred property types are acceptable for P1; every P2 flag stays off until its events have explicit types. The dictionary's event count is generated from the `@stuco/core` catalogue, and the naming fixes (API error codes as values, split paired rows, enums closed against the DB, one name per concept, past-tense renames, globals marked by surface, `distinct_id` typed `string`) land with the catalogue in Phase 2 (D69).

### 5. API conventions (§3.2, D75)

| Topic | Rule |
| --- | --- |
| Timestamps | Normalised to `Z` in the Edge layer by one helper; Part 1 §1.8 is unchanged (closes OQ-DEC-15) |
| Idempotent replays | Keep the stored status and add `meta.replayed = true`; Part 1 §1.5 says so (closes OQ-DEC-18) |
| Reused stamp action id | 409 `idempotency_conflict` when used on another card (confirms OQ-DEC-16) |
| Guest idempotency scope | An installation or session ID header, falling back to a hashed IP; the body-hash check stays (closes OQ-DEC-17) |
| In-flight duplicates | Wait **8 s**, then 409 `idempotency_conflict` with `details.in_progress`; a claim older than **5 min** is stale and taken over |
| Client retry | `invokeEdge` (`packages/api`) retries `in_progress` up to **3 times** (1 s, 2 s, 4 s) with the **same key**, then shows "Still working, check back in a moment" (closes OQ-GAP-81) |
| Broadcasts | Sent from the Edge Function after the RPC returns, never from SQL (closes OQ-ARCH-02) |
| Mocked location | A fraud signal only, never a block (closes OQ-ARCH-03) |
| Admin session | 12 h, enforced in middleware from `iat` (closes OQ-ARCH-09) |
| Supabase keys | New publishable and secret keys; `assertPublishableKey` accepts only `sb_publishable_…` and legacy anon JWTs (closes OQ-ARCH-08; OQ-VER-35 stays a staging check) |
| Random numbers | `expo-crypto` as the CSPRNG on Hermes (closes OQ-DEC-23) |
| Next.js sessions | `@supabase/ssr`; the session cookie cannot be httpOnly, so a strict CSP applies and admin runs on its own host (closes OQ-DEC-24) |
| Cache | `['cases','mine']` 30 s; `['biz', id, 'offers', status]` 30 s; new `['brand', brandId]` 5 min (closes OQ-DEC-25) |
| Maps and Places | Portal maps load on click; Google Places only through `places-proxy`, with a short in-function cache and no cache table; the place id is stored (closes OQ-ARCH-06, OQ-SCOPE-05) |

### 6. Rate limits (§3.3, D76)

| Endpoint | Limit | Was |
| --- | --- | --- |
| `appeal-submit` | **3 a day per user** | 10 (provisional) |
| `privacy-complaint-submit` | **10 a day** signed in; **20 an hour** signed out. Never silently blocked: over the limit the form shows "Email privacy@stuco.app instead" | Same numbers, provisional |
| `business-signup` `mode: "check"` | **30 an hour** per IP and per user (own key prefix) | Confirmed |
| `device-link-create` refresh | **13 per 10-minute opening** (`refresh_of`) | Confirmed |

The constants live in `@stuco/core` (`rate-limits.ts`). Until `TRUSTED_PROXY_HOPS` is verified on staging (OQ-GAP-64), per-user and per-device limits stay alongside every IP limit.

## Consequences

- **Phase 2 and Stage G work this creates** (no new open question needed, the decision is explicit):
  - `0022`: `both` in the method enum and default; analytics opt-in columns; `p_privacy_version`; the CHECK-locked QR settings; UUID-only `x-request-id`; the invite channel; admin callers in `svc_add_branch`; `admin_set_city_launch_date`; `referral-attach` support; per-branch limits in the redeem RPC if missing; the OQ-GAP-37 RPCs; the weekly staff-user clean-up; the read-only fraud-flags view; pgTAP for each change.
  - Code: `rate-limits.ts` (appeal limit, drop `provisional` on the confirmed rules); `errors.ts` with the D74 codes, statuses and copy and API Part 1 §2 in the same change; the timestamp helper; guest idempotency scope; the `in_progress` retry in `invokeEdge`; the tighter `assertPublishableKey`; the cache values; the analytics catalogue renames with the dictionary; capture rules for business, partner and staff callers.
- **Held back by drift tests (OQ-GAP-83).** API Part 1 §2.10, the analytics dictionary's pending list and the "To set" markers on rate limits record decided changes that cannot be written into the parsed tables until the code changes with them. Anyone reading those tables before Phase 2 must read the pending notes too.
- **Behaviour already built that the scope moved to P1b.** The INF-48 and ADM-47 jobs and the automatic Year 1 extra-location charge stay as built; whether they run at launch is OQ-SCOPE-23 and OQ-SCOPE-24.
- **Single-admin appeals are slower and more manual.** The checklist and `audit_log` record make a fresh review auditable, but a second reviewer is only guaranteed for permanent bans and partner rejections over £20.
- **Analytics will be thinner.** Business and partner funnels (F-4 to F-7) depend on opt-in, and staff devices never contribute. System counters keep outcome totals visible without identifying anyone.
- **A `staff_scan` offer cannot be redeemed by swipe** even when staff are busy; that is the point for high-value offers, and the portal explains it.

## Alternatives Rejected

### Rename the stored `check_method` values to the decided names

Renaming `offer_scan` to `staff_scan` and folding the online methods into `code` would touch every migration, RPC, test and generated type built in Stages B–F, and the per-redemption `redemption_method` values would still differ. Mapping the product names to the stored values, and adding only `both`, gives the same behaviour with a small migration.

### Keep `appeal-submit` at 10 a day

Ten appeals a day from one user is far more than any genuine case needs, and every appeal now lands in the founder's inbox for a manual review. Three a day still lets a business appeal a case, a strike and a pause on the same day.

### Let personless system events carry a business ID

A business ID would make the system counters far more useful for F23 and the admin dashboards, but it identifies a business owner as surely as their own ID, which strict opt-in (D57, D59) forbids. Postgres already holds the per-business records; PostHog only needs anonymous totals.

### Always answer 200 for replayed successes

A replayed 201 answered as 200 would hide whether the first request created something, and a stored 4xx answered as 200 would be wrong. Keeping the stored status with `meta.replayed = true` tells the client both facts.

### Delay the Stage G docs until the code exists

Writing the decisions into the specs only when the code changes would leave Stage G building against superseded text. Recording them now, with the drift-tested parts marked pending, keeps one source of truth.
