# Founder decisions — 2026-12-08

**Status:** Approved by founder. Source of truth for applying decisions before and during Stage G.
**Precedence:** This file wins over earlier specs, PRQ text and open-question proposals where they conflict.
Where a concept already has a D-number in `docs/decisions/product-decisions.md`, update that entry;
otherwise add it at the next free D-number. Never reuse or renumber IDs. British English.
**Open questions** live in `docs/decisions/open-questions.md`. ADRs live in `docs/decisions/adr/`.
**If the code/schema contradicts this file:** do not guess — add a new open question (next free ID) and continue with the rest.
**Do not revert work already built in Stages E–F** (in particular `stripe-checkout` with `fp_reservations`).

---

## 1. Scope — `docs/product/bath-lite-scope.md` v2

### Rule
- **IN** = built and tested for the Bath launch.
- **P1b** = built after launch; may have schema stubs; feature flag defaults **OFF** and never appears in production UI. Manual workaround at launch.
- **OUT** = not in P1.
- **Time-box:** anything not working 6 weeks before beta moves to P1b with its flag off.
- The old "fixed-budget build" boundary no longer applies (founder builds with AI). Scope is limited by time and risk.

### Moved INTO launch (IN)
| Item | PRQ / Flow |
|---|---|
| Manager role (owner, manager, staff); manager invite kind; `team-remove` | BP-24, 25, 78, 81 · Flow 19 |
| Pause / resume / end offers in Business app (owner: any branch; manager: own branches; staff: never) | BA-20 |
| Issues inbox in Business app | BA-22 · Flow 20 |
| My reports list (student) | STU-60 |
| Case deadline reminders (24 h / 44 h / escalate 48 h) running at launch | BP-45 |
| Waitlist + suggest a business in app, with explicit opt-in for launch email | STU-36, 37 · ADM-29, 33 · Flow 27 |
| Per-branch limits (total + daily) | BP-32 (supersedes "per-branch limits LATER" in Flow 17) |
| Restore an earlier version | ADM-07 |
| "Appeal this decision" link for businesses (see §2.6) | BP-104 |
| Staff training mode (test QR, never counted) | BA-18 |
| First-run tips, app rating prompt | STU-69, 70 |
| Business/partner analytics opt-in | BA-32 (new) |
| Error catalogue, `_shared/` harness, health endpoint | INF-49 (new) |
| Locked-out owner recovery runbook + admin action | ADM-76 (new) |

### Moved OUT of launch (P1b / manual)
| Item | PRQ | Launch workaround |
|---|---|---|
| Acting owner, join brand, owner handover | BP-96, 97, 98 · ADM-72 · OQ-GAP-14, 57 | Founder creates businesses and sends claim invites (Flow 14) |
| Move / merge branches | ADM-70 · Flow 22 | Admin deactivates the duplicate branch and recreates it under the right business; history loss accepted. No manual SQL merges in production |
| Mid-term billing for added locations / Loyalty | BP-100 (billing part), BP-106 | Admin changes plan (ADM-41), invoices by hand in Stripe. Loyalty switch still freezes/unfreezes cards at launch |
| Delayed-launch refund tool | ADM-75 · BP-105 | Founder refunds from Stripe dashboard and logs it (same window rule, §2.5) |
| Budget-queue expiry job | INF-48 | Nothing can expire until ~12.5 months after launch |
| Student Guarantee automation | ADM-47 | Calculated by hand at the Guarantee date |
| ADM-74 appeals admin screen | ADM-74 | Email workflow (§2.6) |

### Stays IN (unchanged)
Flows 1, 2, 3, 5–11, 12, 14, 15, 16, 17 (simplified), 18, 21,
**23 (Checkout Session + `fp_reservations`, as built in Stage F — do not revert to a static Payment Link)**,
25 (CSV statements), 26.
All v3.1 legal items: consent records + analytics opt-in (STU-83), cookie banner (INF-17), privacy complaints form + log (INF-46, ADM-73), referral decoupling job (INF-47), last-owner deletion block (INF-20), "not reserved" + affiliate labels (STU-84), 30-day reward honour period (STU-52/53, BA-13), partner 18+ and "#ad" (PTR-14).

### Stays P1b / OUT (unchanged)
- **P1b:** yearly re-check and Alumni (Flow 4), Events, partner dashboard, renewal/conversion automation (Flow 24 — must be live before Sept 2028), drafts/copying, manager permission switches (BP-79), owner approval of manager content (BP-80), self-service data export, `ownership-transfer`, `billing-choose-free`, `billing-resume`, `stripe-portal`, `admin-refund-delayed-launch`, `svc_redemption_replay`, chain hint.
- **OUT:** push and business notifications, weekly email, Boost, brand console/API, unique codes, barcodes, student ID photo verification, international markets.

---

## 2. Product and business rules

### 2.1 Redemption methods (replaces the existing redemption-method decision)
- Per business (default) and overridable per offer: **`swipe` (A) · `staff_scan` (B) · `both` (A+B, default, recommended) · `code` (C, till/online)**.
- For B and A+B: ID QR (staff select offer), Offer QR (offer pre-selected) and typed member code all work.
- An offer set to `staff_scan` only rejects a swipe with **`swipe_not_allowed`**. Portal suggests B-only for high-value offers.
- Adapt to the existing enum if names differ; record the mapping in the ADR.

### 2.2 Member code
`K7P4Q-42X`: 5 Crockford base32 chars + 3-char suffix rotating every 60 s, no I/L/O/U, suffix accepted for current window ±1.
App runs `canonicalBackupCode`; server parses again (OQ-GAP-19).

### 2.3 Staff and roles
- Staff mode is **scan only** (scan, stamp, today's activity, training mode, help). Never pause/edit/billing.
- Owner: everything. Manager: content, branch profile, issues, stats and staff devices for own branches only.
- Billing, team management, Loyalty switch, close account: owner only.

### 2.4 Referral codes
- Invalid code never blocks sign-up (`partner_applied: false`).
- A student may **add** a code later **once, within 7 days of sign-up, only if `referral_recorded_at` is null**. A recorded code can never be changed. New function `referral-attach`.

### 2.5 Delayed-launch refund window
Refund available from **`published_launch_at_purchase` + 60 days** until **`cities.launch_at` + 14 days**. If the city hasn't launched yet, the window stays open once opened.
Errors: `refund_window_closed`, `refund_not_eligible`. Tool itself is P1b; manual Stripe refund at launch uses the same rule.

### 2.6 Appeals (single admin at launch)
- BP-104: "Appeal this decision" link on upheld cases, strikes and auto-pauses → existing `appeal-submit` (or pre-filled support form, category Appeal). Shows the 14-day window.
- Founder is notified by email. ADM-74 screen is P1b.
- Every appeal reviewed fresh against a written checklist (original evidence, new evidence, rule applied, would outcome be the same without the original decision?), recorded in `audit_log`, written reply within 10 working days.
- Permanent bans and partner earning rejections > £20 need a second reviewer (deputy).

### 2.7 Founding Partner merger rule (P1b, for ADM-70 design)
- Two single-branch businesses merge, at least one FP → survivor keeps **one** FP entitlement; spare FP place not released.
- FP business absorbed into a **non-FP chain** → chain's standard pricing; FP discount ends at the chain's next renewal; unused Year 1 becomes account credit, not a refund.
- Chain is itself FP → keeps FP; absorbed branch becomes an extra location (£49 Year 1 / £79 Pro).

### 2.8 Analytics and privacy
- Student, business and partner server events only with opt-in. Add `analytics_opt_in` (+`_at`) to `business_users` and `partner_users` (default false). Web consent comes from the cookie banner; Business app toggle for owners/managers.
- **Staff devices never send analytics.**
- Anonymous system counters allowed: `distinct_id = 'system'`, `$process_person_profile: false`, **no user ID, business ID, email or PII** — counts and outcome labels only.
- F23 "hide groups under 10" applies to **people-counts only**; redemption and stamp totals always shown.
- Analytics rules A2–A7 confirmed. No Group Analytics add-on. IP capture and GeoIP off.
- Inferred property types OK for P1; every P2 flag stays off until its events have explicit types.
- Kill switches read from `public.feature_flags`, never PostHog.
- Event count in `analytics-events.md` header generated from the `@stuco/core` dictionary.
- Analytics naming: use API error codes everywhere; split paired rows; close enums against DB enums; one canonical name per concept; past-tense renames (`business_first_redemption_recorded`, `search_returned_empty`, `billing_mid_term_changed`); §2 globals marked by surface; `distinct_id` typed `string`.

### 2.9 Environments
- **Beta on a separate staging Supabase project** (Stripe test mode).
- **Production live before launch** with Bath `pre_launch` for business onboarding, claim invites and live Founding Partner payments. No student sign-up in production until Bath is Live.

### 2.10 Other rules
- City launch date can move: admin RPC `admin_set_city_launch_date` updates city, appends launch history, shifts Year 1 and Guarantee date, queues `billing-sync` to move Stripe schedules, flags refund-eligible businesses (OQ-GAP-16).
- WhatsApp claim invites: record invite channel; `whatsapp_link` allows email mismatch, flagged for ADM-27 ownership check (OQ-GAP-58).
- Admins can call `branch-create` (OQ-GAP-60).
- Claim link host: `stuco.app/business/claim/{token}`; `business.stuco.app` short links redirect (OQ-GAP-73).
- Locked-out owner recovery (ADM-76): verify any two of photo ID, callback to the phone on the Google listing or STUCO profile, Companies House record or proof of trading (bank statement / utility bill); reset login methods, revoke sessions, log in `audit_log`.
- 6-year financial purge: annual manual runbook after accountant sign-off; read-only "records due" report; batch counts in `audit_log`. First purge not before 2033.
- Acting-owner restrictions (P1b): capability checks on `owner_confirmed` (no publishing, billing or team invites) — no new status value.
- Break-glass: founder holds main kit; deputy holds sealed containment-only envelope (maintenance mode, rotate keys, revoke sessions; no export, no customer contact; logged; keys rotated afterwards).
- Security governance S1–S7 confirmed. Optional TOTP MFA for business owners in P1b; required for admins.
- HESA: latest published figure, University of Bath + Bath Spa combined, all modes; launch page shows table, academic year, source link and lock time.
- CHF/INR prices deferred to P3.

---

## 3. API conventions, error codes, limits

### 3.1 Error codes (add to catalogue, INF-49, with user copy)
`reauth_required` ("For your security, please sign in again to continue.") · `swipe_not_allowed` · `refund_window_closed` · `refund_not_eligible` · `branch_location_required` · `payload_too_large` (413) · `university_email_in_use` · `login_email_in_use` (split from `email_in_use`) · `plan_limit_locations` · `plan_limit_devices` · `plan_required` · `owner_unconfirmed` (P1b).
- Keep existing `ends_before_start` copy: "The end date must be after the start date."
- **409** for `slug_taken`, `already_member`, `already_linked`, `already_claimed`, `request_pending`, `already_refunded`, `already_closed`.
- Copy uses placeholders: `{min_age}` (from `account.min_age` / `partner.min_age`), `{max}` for `too_many_stamps`.
- Claude drafts copy for all reachable codes; founder reviews before launch. Sync every SQL-raised code into API Part 1 §2.
- Update Part 2 §9.5/§9.8 and Parts 2–3 to SQL codes (no aliases). Remove `already_closed` from Appendix A5 (replay returns 200).

### 3.2 Conventions
- Timestamps normalised to `Z` in the Edge layer (one helper); spec §1.8 unchanged.
- Idempotent replays keep stored status and add `meta.replayed = true`; update §1.5.
- Reused action id on another card → 409 `idempotency_conflict` (confirmed).
- Guest idempotency scope: installation/session ID header, hashed IP fallback; body hash check stays.
- Idempotency: **8 s** in-flight wait, **5 min** stale claim. `invokeEdge` retries `in_progress` up to **3 times** (1 s, 2 s, 4 s) with the **same key**, then shows "Still working, check back in a moment".
- Broadcasts sent from the Edge Function after the RPC returns, never from SQL.
- Mocked location = fraud signal only, never a block.
- Admin session 12 h, enforced in middleware from `iat`.
- New Supabase publishable/secret keys; tighten `assertPublishableKey` to `sb_publishable_…` + legacy anon JWTs.
- `expo-crypto` for CSPRNG. `@supabase/ssr` for Next.js sessions (non-httpOnly by necessity; strict CSP; admin on its own host).
- Cache: `['cases','mine']` 30 s; `['biz',id,'offers',status]` 30 s; add `['brand', brandId]` 5 min.
- Maps in portal: click-to-load wrapper; Places only via `places-proxy` (short in-function cache, no cache table; store place id).

### 3.3 Rate limits (in `@stuco/core` constants)
- `appeal-submit`: **3 / day / user** (was 10).
- `privacy-complaint-submit`: 10/day signed in, 20/hour signed out; **never silently blocked** — over limit shows "Email privacy@stuco.app instead".
- `business-signup` check: 30/hour per IP and per user. `device-link-create` refresh: 13 per 10-min opening. (Confirmed.)
- Until `TRUSTED_PROXY_HOPS` is verified on staging, keep per-user and per-device limits alongside IP limits.

---

## 4. Migration `0022` (schema changes — Phase 2, not Phase 1)
- `business_users`, `partner_users`: `analytics_opt_in boolean not null default false`, `analytics_opt_in_at timestamptz`.
- Redemption method: add `both` (and `staff_scan`-only swipe rejection) to the existing enum/logic; default `both`.
- `svc_profile_bootstrap`: add `p_privacy_version` so the privacy consent row records the right version.
- Lock `qr.window_seconds`, `qr.window_tolerance`, `qr.backup_window_seconds` with CHECKs (constants in `@stuco/core/qr` are the source of truth).
- Audit trigger keeps `x-request-id` only if it is a UUID.
- Invites: record channel (`email` / `whatsapp_link`); allow email mismatch only for `whatsapp_link`, flagged for ownership check.
- `svc_add_branch`: accept admin callers (`super_admin`, `sales`, aal2).
- `admin_set_city_launch_date` RPC (§2.10).
- `referral-attach` support: allow attach once within 7 days when `referral_recorded_at is null`.
- Per-branch limits enforced in the redeem RPC (if not already).
- RPCs from OQ-GAP-37: `get_business_cases`, `get_device_today`, `set_template_paused`, `duplicate_offer`, page loaders, student device revoke.
- Weekly clean-up of unused anonymous staff-device users (in `cron-dispatch`).
- Read-only fraud-flags view over `audit_log` for admins.
- pgTAP tests for every change. Run `supabase db reset` before `supabase test db`.

---

## 5. PRQ changes (`docs/prq/*.csv`)

**Status rule:** do not change the Status of existing rows except where stated. New rows start `Not Started` unless noted.

### New rows
| ID | Spec | Module | Requirement | Platform | Priority | Phase | Status | Acceptance criteria |
|---|---|---|---|---|---|---|---|---|
| INF-49 | F32 | Operations | Error catalogue, shared Edge harness and health check | Backend | Must | P1 | In Progress | • ADR-017 • Every SQL/Edge error code catalogued with user copy ({min_age}) • `_shared/` request, auth and error handling • `/health` for uptime monitoring • 426 forced-update check maps to INF-32 (harness, catalogue and health built in Stages E–F; full copy outstanding) |
| BA-32 | F11, F30 | Privacy | Business app analytics opt-in | Biz App | Must | P1 | Not Started | • Owners/managers: toggle, default Off • Staff devices never send analytics • Logged in consent_records |
| ADM-76 | F09, F31 | Users | Locked-out owner recovery | Admin | Must | P1 | Not Started | • Runbook: two of photo ID, callback to listed phone, Companies House / proof of trading • Reset login methods, revoke sessions • Logged in audit_log |

### Changed rows (acceptance text; keep existing Status)
| ID | Change |
|---|---|
| STU-05 | • URL/session on web sign-up (no persistent referral cookie) or typed manually • Invalid code never blocks sign-up (partner_applied: false) • Can be added once within 7 days if none recorded; never changed • Attribution notice shown • Decoupled per D38a |
| STU-49 | • Uses the offer's method (swipe, staff_scan, both, code) • ID QR, Offer QR and member code accepted for staff scan • Checked on the server |
| BA-07 | add: • Typed member code (K7P4Q-42X) accepted, suffix ±1 window • App canonicalises, server re-parses |
| BA-08 | • Signed code for current 30 s window, accepted ±1 window for clock skew (max ~90 s) • Single use (replay rejected) |
| BA-20 | • Pause, resume or end • Owner: any branch • Manager: own branches • Staff: never |
| BP-27 | • swipe / staff_scan / both (default) / code • Business default pre-selected, override per offer • staff_scan-only rejects swipe (swipe_not_allowed) |
| BP-99 | add: • "Both" recommended default • Suggest staff_scan-only for high-value offers |
| BP-49 | add: • Small-group hiding (<10) applies to people-counts only; redemption totals always shown |
| BP-104 | • Link on upheld cases/strikes/auto-pauses → appeal-submit or pre-filled support form • 14-day window shown • Reply within 10 working days |
| ADM-74 | • P1: email workflow + fresh-review checklist in audit_log; second reviewer for permanent bans / rejections > £20 • P1b: admin screen |
| BP-105, ADM-75 | add: • Window: published date + 60 days → actual launch + 14 days |
| BP-57 | add: • Implemented as Stripe Checkout Session with fp_reservations (Stage F) |
| INF-17 | add: • Covers business portal and partner pages (business/partner analytics consent on web) |
| PTR-01 | add: • Error copy uses {min_age} |
| INF-49 | add new error codes in §3.1 |

### Phase moves
- STU-69, STU-70: P1b → **P1**
- BP-96, BP-97, BP-98, ADM-72: P1 → **P1b**
- BP-105, BP-106, ADM-75, INF-48, ADM-47: → **P1b**
- ADM-74 screen: **P1b** (email workflow P1)
- BP-32, BA-18, BA-20, BA-22, STU-60, ADM-07, BP-45, STU-36, STU-37, ADM-29, ADM-33, BP-24, BP-25, BP-78, BP-81: confirm **P1 / IN**

### README
- Version: PRQ v11.1 · matches this decisions file
- Totals: **423 rows: STU 84 · BP 106 · BA 32 · ADM 76 · INF 49 · PTR 15 · NTF 41 · INT 20**
- Mark QA test cases for rows not IN as `Deferred` (never delete).

---

## 6. Stage G scope (reference for later phases — not Phase 1)

### Backend to build in Stage G
`waitlist-join` (explicit opt-in for launch email) · manager invite kind + `team-remove` · `admin-restore` · admin `branch-create` · `admin_set_city_launch_date` + `billing-sync` schedule shift · `places-proxy` · `media-sign` · `affiliate-click` · `undo` · `offer-live-edit` · `revalidate-web` · `stamp-correct` · `student-device-revoke` · `resend-webhook` (Svix signature on raw body) · `branch-set-status` · `admin-business-create` / `admin-business-import` · `partner-payout-details` · `data-export` (admin mode) · `referral-attach` · owner-recovery admin action (ADM-76) · offer pause/resume/end (BA-20) · per-branch limits (BP-32) · Business app issues data (BA-22) · My reports data (STU-60) · training mode (BA-18) · appeal link wiring (BP-104) · deadline reminders enabled (BP-45) · WhatsApp claim channel · Sentry in `_shared` (`sendDefaultPii: false`, scrubbing) · fraud-flags read-only list · weekly staff-user clean-up.
Third-party services (Stripe, Resend, Cloudinary, Places, affiliate networks) use **local mocks**; no live accounts required for Stage G.

### Frontend (later dedicated stages, after the API is locked)
Scaffold `apps/web` (Next.js) and `apps/student` / `apps/business` (Expo) as separate stages. Web rules already decided: `@supabase/ssr`, 12 h admin session in middleware, click-to-load Maps wrapper, cookie banner covering business/partner pages.

### Deferred to P1b (flag off)
`admin-refund-delayed-launch`, acting owner / `join-request-decide` / owner handover, `ownership-transfer`, `billing-choose-free`, `billing-resume`, `stripe-portal`, partner dashboard statement, `svc_redemption_replay`, chain hint (`svc_business_signup_check`), ADM-74 screen, ADM-47 job, INF-48 job, quick-feedback SQL (OQ-GAP-15), acting-owner reminders (OQ-GAP-14).

### CI / tooling
- Update devops §11.2 to match CI; add `packages/api/package.json` to the db-test paths filter.
- `turbo build` in CI for `apps/web` once it exists; native builds via EAS.
- Each app gets a `lint` task using the root config; CI fails if guardrails are dropped.
- Server-only secrets allowed only under `apps/web/src/server/**` via a narrow override.
- PostHog lint rule when apps add PostHog. Markdown table cell-count check in CI.
- Keep `gen:types --local`. Deploy workflow sets `STUCO_VERSION` and `STUCO_COMMIT`.

---

## 7. `CLAUDE.md` — add as rule 1
```md
## Scope gate (rule 1)
- docs/product/bath-lite-scope.md v2 is the only scope authority for P1.
- Build only rows marked IN. Rows marked P1b may have schema stubs but their
  feature flag must default OFF and must not appear in production UI.
- Never build P2/P3 features. Never add features not in the PRQ without asking.
- Staff mode is scan-only. Never give staff pause/edit/billing access.
- Any change touching auth, RLS, QR signing, redemption counting, Stripe webhooks,
  consent or deletion must ship with tests and be flagged for a second AI review.
- Error codes come only from the catalogue (INF-49). Analytics events come only
  from @stuco/core's dictionary.
```

---

## 8. Open-questions resolution map (`docs/decisions/open-questions.md`; close with date 2026-12-08 unless noted)
- **Closed by §1–§6:** OQ-ARCH-02, 03, 04, 06, 08, 09, 10 · OQ-DEC-01–04, 06–13, 15–20, 22–27 · OQ-SCOPE-01, 02, 03, 05–22 · OQ-GAP-04, 06, 07, 09, 10, 11, 12, 13, 16, 17, 19, 23, 25, 28, 30, 33, 35, 36, 37 (Stage G list), 39, 40, 41, 42, 43, 48, 49–56, 58, 60, 62, 63, 65, 70–81 · OQ-MISS-04.
- **Amend closed row OQ-GAP-27:** add "Code can be added once within 7 days if referral_recorded_at is null; never changed."
- **Moved to P1b (leave open, mark P1b):** OQ-ARCH-05 test-clock verification (do before live FP sales) · OQ-GAP-14, 15, 57, 59 · OQ-SCOPE-04 · OQ-DEC-14 (rule decided, build P1b) · OQ-DEC-09 (rule decided, build with ADM-70).
- **Later phases:** OQ-ARCH-11, OQ-ADR-01–05, OQ-DEC-05 (P3), OQ-GAP-61 (P2), OQ-VER-06 (P3).
- **Verify on staging (leave open as verification tasks):** OQ-ARCH-01, OQ-VER-01–05, 07, 08, 10–13, 15–17, 21–25, 27–31, 33 (decided: server-side flags), 34, 35 (decided: tighten), 36 (decided: keep --local), OQ-GAP-64.
- **Founder tasks (do not action in code):** OQ-ARCH-07, OQ-VER-14, OQ-VER-18, OQ-VER-19 settings, OQ-VER-26, OQ-VER-32, OQ-LEG-04, OQ-LEG-06, OQ-LEG-10.
- **Parked (no action now):** OQ-LEG-01, 02 (except: Stripe Tax on before live FP payments; no VAT shown until VAT-registered), 03, 05, 07, 08, 11, 12 · OQ-MISS-03 (publish AI-drafted terms with a `[PENDING REVIEW]` banner).

---

## 9. Founder actions (for reference — not for Claude Code)
Trademark search + domain · confirm Bath email domains and campus pins · register with the ICO before beta · set up `security@stuco.app` · publish AI-drafted terms and privacy notice before beta · Stripe Tax before live FP payments · lock HESA figure · update cost sheet · choose break-glass deputy · review error-message copy before launch.