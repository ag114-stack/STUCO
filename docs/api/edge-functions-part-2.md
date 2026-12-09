# API and Edge Functions specification — Part 2 (redemption, punch cards, business)

> Source: STUCO API & Edge Functions Specification v1.0, Part 2 of 3, imported in Stage E (2026-12-07) from `_import/`. Chat-tool footers and the "Say \"continue\"" prompts in the parts table removed; content otherwise as supplied.
> **Precedence:** this part was written before the Stage C decisions (D01–D62 + D38a) and before migrations 0017–0020.
> Where it disagrees with [product-decisions.md](../decisions/product-decisions.md) or `supabase/migrations/`, those win;
> known differences are logged in [open-questions.md](../decisions/open-questions.md).
> **Stage F amendments (2026-12-08, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):** §8.4 (Loyalty wrapper), §9.5 (`team.invite`, invite token format, the built `claim_business` errors), §9.6 (`branch-create`: client place ids, SQL idempotency). Deviations still open are in open-questions.md §6, "Stage F".
> **Founder decisions (2026-12-08, [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)):** §7.0–§7.2 (redemption methods `swipe` / `staff_scan` / `both` / `code`, D11), §7.6 (broadcasts from the Edge Function), §9.1, §9.3, §9.5–§9.8 (SQL error codes, no aliases; manager role IN; acting owner, join brand and handover P1b; WhatsApp claim channel; admin `branch-create`), §9.10 (pause, resume and end by role), §9.12 (per-branch limits), §9.14 (Issues inbox in the Business app) and §9.15 (small-group hiding) are amended. [`docs/decisions/2026-12-08-founder-decisions.md`](../decisions/2026-12-08-founder-decisions.md) wins where they disagree; the Bath Lite tier of every endpoint is in [bath-lite-scope.md](../product/bath-lite-scope.md) v2.

> **Stage G (2026-12-09, migration `0022`):** §7.0–§7.6, §8.3, §9.2, §9.5–§9.9 and §9.11–§9.14 now describe the built Stage G functions and RPCs. Each built function's `handler.ts` header lists its server steps in order; the request and response schemas live in `@stuco/core` (`schemas/redemption.ts`, `business.ts`, `discovery.ts`, `cases.ts`, `integrations.ts`). Every Stage G function has `verify_jwt: false` and verifies its caller inside the function (Part 1 §1.2).

**Sections 7–9: redemption, punch cards, business.** Part 1 (§0–6: conventions, error catalogue, shared schemas, auth, discovery, QR) is the previous reply.

| Part | Sections | Status |
|---|---|---|
| 1 | §0–6 | ✅ [Part 1](edge-functions-part-1.md) |
| **2** | **§7 Redemption · §8 Punch cards · §9 Business** | **This reply** |
| 3 | §10–15: billing and Stripe, admin, partner, notifications core, outbound webhooks (P2), OpenAPI skeleton, gaps against the DB design (migration 0017), checklist | [Part 3](edge-functions-part-3.md) |

**How each endpoint is described:** a header table (purpose, caller, auth, links), the zod request and response, then errors, side effects, idempotency and rate limit. Error codes refer to the §2 catalogue in Part 1.

---

## Gaps I found while writing this part

These go into migration `0017` (listed in full in Part 3 §14). I've written the endpoints as if they exist.

**Status (2026-12-09):** G3, G4, G6, G7 and G8 are built (`0017`, `0021`). G1 (`get_business_cases`), G2 (`get_device_today`) and G5 (`duplicate_offer`) are built in Stage G (`0022`) with `set_template_paused`, the page loaders, `get_my_reports`, `get_business_decisions` and the student device revoke RPC (founder decisions §4 and §6; OQ-GAP-37 closed).

| # | Gap in the DB design | Fix |
|---|---|---|
| G1 | Businesses can't read `reports` or `profiles` (RLS), so the Issues inbox can't show the student's first name (F08 says it should) | New RPC `get_business_cases()` returning cases with reasons and reporter first names only |
| G2 | Staff "Today" list can't show first names for the same reason | New RPC `get_device_today()` |
| G3 | `submit_offer` only handles offers. Punch card templates have no submit path | New RPC `submit_punch_card_template()` (same rules, no plan limit on Founding Partner) |
| G4 | Quick Create would need 3–4 separate calls (insert, branches, submit), which can leave half-made drafts on bad signal | New RPC `quick_create_offer()` doing it in one transaction |
| G5 | No server-side "run again / copy to branches" | New RPC `duplicate_offer()` |
| G6 | Freezing and restoring cards when Loyalty is switched has no function | New `private.set_loyalty_state()` (built in `0021`, called through the service wrapper `public.svc_set_loyalty_state`) |
| G7 | Wizard resume and the go-live checklist have no single read | New RPC `get_go_live_checklist()` |
| G8 | Stale GPS fixes aren't rejected anywhere | New error code `location_stale` (add to §2.5): *"Your location is out of date. Try again."* |

---

## 7. Redemption (F05, F06, F16)

### 7.0 Overview

**Redemption methods (D11, decided 2026-12-08).** Each business picks a default and can override it per offer: **`swipe`** (A) · **`staff_scan`** (B) · **`both`** (A+B, the default and the recommended choice) · **`code`** (C, till or online). For `staff_scan` and `both`, the ID QR (staff pick the offer), the Offer QR (offer pre-selected) and the typed member code all work. An offer set to `staff_scan` only refuses a swipe with **`swipe_not_allowed`**. The portal suggests `staff_scan` only for high-value offers (BP-99). Kill switches (`kill_swipe_redemption`, `kill_code_reveal`, `kill_affiliate`) come from `public.feature_flags`.

**Mapping to the schema (built in `0022`; the full table is in [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md), OQ-GAP-82 closed):** `offers.redemption_mode` and `businesses.default_redemption_mode` (enum `redemption_mode`, default `both`) are the source of truth. `check_method` keeps the detail and a CHECK keeps the two consistent: `swipe` and `both` → `check_method = 'swipe'` with `allow_swipe = true` (staff scans also accepted; the two differ only in the apps); `staff_scan` → `check_method = 'offer_scan'`, `allow_swipe = false`, and a swipe is refused with `swipe_not_allowed`; `code` → `till_code` in store, or `online_link` / `online_code` online (`unique_code` is P2). `allow_swipe` is deprecated and kept in sync by trigger; a legacy write of `check_method = 'swipe'` with `allow_swipe = false` means `staff_scan` (fails closed). `swipe_disabled` is retired.

| Method | Endpoint | Student does | Counts when |
|---|---|---|---|
| **A** swipe (`swipe`, `both`) | `redeem-swipe` | Swipes at the branch | Server confirms (geofence passes or unconfirmed-location allowed) |
| **B** offer QR (`staff_scan`, `both`) | `scan` → `scan-action` (`redeem`) | Shows Offer QR | Staff tap Confirm |
| ID QR or typed member code (`staff_scan`, `both`) | `scan` → `scan-action` (`redeem`) | Shows ID QR, or reads out `K7P4Q-42X` | Staff pick the offer and confirm |
| **C** till code (`code`) | `reveal-code` | Taps "Show code" | Code revealed (re-showing in the same window doesn't count again) |
| Online code | `reveal-code` (no branch) | Taps "Get code" | Code revealed |
| Online link / affiliate | `affiliate-click` | Taps "Go to site" | Link opened (click recorded) |

**Every path ends in `redeem_offer`** (service-only SQL function) [2]. It checks audience, tier, age, status, timing, valid times, frequency, cooldown, overall, per-branch and daily limits, and first-N quantity, with row locks in a fixed order. The Edge Functions only add what SQL can't do: authenticate the device, check location, decrypt QR secrets, and broadcast. Per-branch limits (total and daily, BP-32) are IN at launch and enforced in `redeem_offer`; `0022` adds the pre-check to `private.offer_block_reason` (`daily_limit_branch`, `daily_limit`), so the button state shows before the attempt.

---

### 7.1 `redeem-swipe` (Edge Function, method A)

| Field | Value |
|---|---|
| **Purpose** | Redeem an offer by swiping at the branch. Returns the live confirmation screen payload |
| **Caller / auth** | Student (Member or Verified, depending on audience), authenticated. `X-Stuco-Installation` must match an **active** `student_devices` row |
| **Links** | F05, F06 · STU-49, 51, 72 · INF-07, 43 · D11, D12, D13 · Offer method `swipe` or `both` only |

```ts
export const RedeemSwipeReq = z.object({
  offer_id: Uuid,
  branch_id: Uuid,
  location: LocationFix,              // captured when the deal page opened, refreshed on swipe start
  source: z.enum(["deal_page", "youre_here"]).default("deal_page"),   // analytics only
});
export const RedeemSwipeRes = RedemptionResult;   // §3 (Part 1)
```

**Server steps:**
1. `svc_hit_rate_limit('redeem:user:{uid}', 10, 60)` → `rate_limited`.
2. Idempotency lookup (§1.6). A replay returns the stored confirmation with `replayed: true`. The app then shows the **same** confirmation screen, so a dropped connection never loses the code.
3. Installation header → active device for this user. Otherwise `device_revoked` (the app signs out).
4. `location.captured_at` older than 60 s → `location_stale`.
5. `svc_geofence_result(branch, lat, lng, accuracy, is_mocked)` → `confirmed | unconfirmed | too_far` plus `distance_m`. A mocked location is a **fraud signal only, never a block** (D75): it is stored with the sample and feeds `fraud_flags`.
6. `redeem_offer(p_user, offer, branch, 'swipe', idem_key, geo_result, distance, accuracy)`. SQL refuses `unconfirmed` if the business has `allow_unconfirmed_location = false` (`location_unconfirmed`), and refuses `too_far`.
7. Insert `private.location_samples` (raw coordinates, purged after 24 h) **for every attempt including refusals**, with `outcome`. This feeds fraud review (D50).
8. Broadcast `stock:offer:{id}` (if limited) **from the Edge Function after the RPC returns**, never from SQL (D75). Since `0022`, `redeem_offer` returns a top-level `_broadcasts` array that the function strips before parsing or storing and sends only when neither the harness nor SQL reports a replay; a Realtime outage never fails the swipe. Partner earning #2 happens inside `redeem_offer` on the student's first ever redemption.

| | |
|---|---|
| **Errors** | All §2.5 codes, plus `location_stale`, `too_far`, `location_unconfirmed`, `swipe_not_allowed` (a `staff_scan`-only offer; D11, D74), `device_revoked`, `account_inactive` |
| **Refusal UX** | For `too_far` / `location_unconfirmed`, `details.fallback = "offer_qr"` so the app offers "Ask staff to scan your offer QR" (method B fallback, rule R1 [2]). `swipe_not_allowed` carries no `fallback` detail: the app shows the Offer QR and ID QR straight away |
| **Side effects** | `redemptions` row (with `geo_result`, `distance_m`, `accuracy_m`, 4-digit `one_time_code`), counters, sold-out flags, audit row when sold out, location sample, partner earning, broadcast |
| **Idempotency** | Required. Key created **when the swipe completes**, reused on retries |
| **Rate limit** | 10 per minute per user |
| **Performance** | Target < 1.5 s p95. Location is requested when the deal page opens, so the fix is ready [1] |

**Confirmation screen rule:** the app shows `RedemptionResult` with a live clock from the phone (offset-corrected) **and** `redeemed_at` from the server. An amber "Location not confirmed" label shows when `geo_result = 'unconfirmed'`.

---

### 7.2 `scan-action` (Edge Function, method B confirm and ID-scan actions)

| Field | Value |
|---|---|
| **Purpose** | Act on a scan session from `scan` (Part 1 §6.3): redeem an offer, add stamps, or redeem a punch card reward |
| **Caller / auth** | The same scanner that opened the session (staff device, or owner/manager phone) |
| **Links** | F05, F07, F11 · BA-10, 11, 12, 13, 31 · D14, D17 |

```ts
export const ScanActionReq = z.object({
  session_id: Uuid,
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("redeem"), offer_id: Uuid }),
    z.object({ type: z.literal("stamp"), template_id: Uuid, count: z.number().int().min(1).max(10) }),
    z.object({ type: z.literal("redeem_reward"), card_id: Uuid }),
  ]),
});
export const ScanActionRes = z.discriminatedUnion("type", [
  z.object({ type: z.literal("redeem"), redemption: RedemptionResult,
             undo_until: z.string().datetime().nullable() }),
  z.object({ type: z.literal("stamp"), action_id: Uuid,
             cards: z.array(z.object({ card_id: Uuid, status: z.string(),
                                       stamps: z.number().int(), required: z.number().int() })),
             reward_ready: z.boolean(), undo_until: z.string().datetime().nullable() }),
  z.object({ type: z.literal("redeem_reward"), card_id: Uuid,
             new_card: z.object({ card_id: Uuid, stamps: z.number().int() }).nullable() }),
]);
```

| Action | SQL called | Notes |
|---|---|---|
| `redeem` | `svc_scan_redeem(session, scanner, offer, idem)` | Offer QR session: offer must match (`offer_mismatch`). Method recorded as `offer_scan` or `id_scan`. `geo_result = confirmed` (staff saw the student) |
| `stamp` | `svc_scan_stamp(session, scanner, template, count, action_id)` | **ID QR or member (backup) code only** (`use_id_qr` for Offer QR sessions). `action_id` = the `Idempotency-Key` (must be a UUID). An action id already used on another card → 409 `idempotency_conflict` (D75) |
| `redeem_reward` | `svc_scan_reward(session, scanner, card)` | Card must belong to the scanned student |

| | |
|---|---|
| **Errors** | `session_expired`, `session_exhausted` (max 10 actions), `offer_mismatch`, `use_id_qr`, `device_not_linked`, `not_allowed`, all §2.5 and §2.6 codes |
| **Side effects** | As in `redeem_offer` / `add_stamps` / `redeem_reward`. Broadcasts `wallet:user:{id}` (`redemption_confirmed`, `stamp_added`, `reward_redeemed`) and `stock:offer:{id}` from the Edge Function after the RPC returns (D75), so the student's phone updates instantly. Since `0022` the RPCs return `_broadcasts`, which the function strips before parsing and storing and sends only when SQL does not report a replay |
| **Training mode (BA-18, IN; built in Stage G)** | After `scan` opens a training session from the test QR (Part 1 §6.3), the app sends `ScanActionReq.training: true` (default `false`). `scan-action` then calls only `svc_training_action(session, scanner, action)` against `private.training_sessions` (a session that is not a training one, or belongs to another scanner, is `session_expired`): no `redemptions` or `stamps` row, no counters, no partner earning, no undo window, no broadcast, no analytics. Every `ScanActionRes` variant then carries `training: true`; the result must match the requested `type` (otherwise 500). The `Idempotency-Key` need not be a UUID for a training stamp, because no action id is stored |
| **Idempotency** | Required. Double taps on slow signal return the same result |
| **Rate limit** | 60 per minute per scanner |
| **`undo_until`** | `created_at + business.undo_window_minutes`. `null` when the window is 0 (undo switched off for staff) |

**Business app result screen:** full-screen ✅ with the offer name and student first name, or ❌ with the staff message from §2.4–2.6.

---

### 7.3 `reveal-code` (Edge Function, method C and online codes)

| Field | Value |
|---|---|
| **Purpose** | Show the business's till code (in store) or an online code. **Each reveal counts as a redemption**, but re-showing within the same frequency window doesn't count again |
| **Caller / auth** | Student, authenticated, active device |
| **Links** | F05, F16 · STU-50 · BP-41, 99 · INT-02 · D11 |

```ts
export const RevealCodeReq = z.object({
  offer_id: Uuid,
  branch_id: Uuid.nullable(),           // required for till codes, null for online codes
  location: LocationFix.optional(),     // required when the offer has reveal_only_at_branch
});
export const RevealCodeRes = z.object({
  code: z.string(),
  counted: z.boolean(),                 // false = re-showing an earlier reveal
  redemption_id: Uuid,
  branch_name: z.string().nullable(),
  valid_times: z.string().nullable(),   // human text, e.g. "Mon–Thu 14:00–17:00"
  copy_hint: z.enum(["till", "online"]),
});
```

| | |
|---|---|
| **Logic** | If `reveal_only_at_branch`: require `location`, run `svc_geofence_result` (same rules as method A). Then `reveal_code(p_user, offer, branch, idem, geo, distance, accuracy)` [2] |
| **Tier rule** | Students-only codes are never returned to unverified users (`tier_locked` from `redeem_offer`) |
| **Errors** | §2.5 codes, `branch_required`, `location_stale`, `too_far`, `location_unconfirmed`, `method_not_supported` |
| **Side effects** | Redemption row with method `till_code_reveal` / `online_code_reveal` (only when `counted`). Counts towards quantity, frequency and limits. Logged for fraud review |
| **Idempotency** | Required |
| **Rate limit** | 10 per minute per user |
| **Not allowed** | Undo (`cannot_undo_reveal`). The code has been seen |

---

### 7.4 `affiliate-click` (Edge Function, online links)

| Field | Value |
|---|---|
| **Purpose** | Record a click and return the tracked URL. Covers both **STUCO affiliate offers** (Brands & Online) and **business online-link offers** |
| **Caller / auth** | Student (authenticated). Guests are asked to sign up first |
| **Links** | F16 · STU-38, 43 · INF-10 · ADM-66 |

```ts
export const AffiliateClickReq = z.discriminatedUnion("source", [
  z.object({ source: z.literal("affiliate"), affiliate_offer_id: Uuid }),
  z.object({ source: z.literal("offer"), offer_id: Uuid }),     // business offer with check_method = online_link
]).and(z.object({ platform: z.enum(["ios", "android", "web"]) }));
export const AffiliateClickRes = z.object({
  url: z.string().url(),                 // open in the SYSTEM browser, never an in-app WebView
  click_id: z.string().regex(/^stc_[a-z2-7]{20}$/).nullable(),
  code: z.string().nullable(),           // shown alongside if the offer has one
  redemption_id: Uuid.nullable(),        // business online offers only
});
```

| | |
|---|---|
| **Affiliate source** | `svc_affiliate_click(p_user, p_offer, p_platform)` (`0022`). Offer must be live and in date. Students-only → verified only. Generate `click_id = "stc_" + 20 base32 chars` (no personal data). Insert `affiliate_clicks (click_id, offer, user, city, platform)`. Build URL by replacing `{click_id}` (and `{dest}` if present) in `url_template` |
| **Business source** | `svc_online_offer_click(p_user, p_offer, p_idem = Idempotency-Key)` (`0022`): one `redeem_offer(p_user, offer, null, 'online_click', idem)` (frequency and limits apply; a SQL-level retry returns the same redemption), then the offer's `url`. Its `_broadcasts` (stock) are stripped and sent after commit, never on a replay |
| **As built (Stage G)** | Signed-in student only: no session → 401; an anonymous session → 403 `forbidden`. Kill switch `kill_affiliate` → 403 `feature_disabled` before any RPC (SQL checks it again). Student-app callers (`platform` `ios`/`android`, or an `X-Stuco-Client` of the student app even with `platform: "web"`) need an active student device: the `X-Stuco-Installation` header is required (422 without it) and a revoked device is 403 `device_revoked`; web has no student device. The request schema is one discriminated union with `platform` in both branches (`@stuco/core` `schemas/integrations.ts`); the URL in the response must be http(s). The URL, click id and code are never logged |
| **Errors** | `unauthenticated`, `forbidden` (anonymous), `feature_disabled`, `device_revoked`, `not_found` (missing, deleted, not live or not started; replaces `not_live`), `ended`, `tier_locked`, `account_inactive`, `validation_failed`, `rate_limited`; §2.5 codes (business source) |
| **Side effects** | Click row or redemption row. Matched to commission later by `affiliate-import` (Part 3) |
| **Idempotency** | Required (a retry returns the same `click_id` or redemption) |
| **Rate limit** | 30 per minute per user |
| ⚠️ **Verify** | Each network's sub-ID parameter name (`clickref`, `subId1`, `u1`, `sid`) when approved [1] |

---

### 7.5 `undo` (Edge Function)

| Field | Value |
|---|---|
| **Purpose** | Reverse a stamp action or a swipe/scan redemption within the business's undo window |
| **Caller / auth** | The **same staff device** that did it, or an owner/manager of that branch |
| **Links** | F07, F11 · BA-14 · D16 |

```ts
export const UndoReq = z.object({ action_id: Uuid });   // stamp action_id OR redemption id
export const UndoRes = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stamps"), cards: z.array(z.object({ card_id: Uuid,
             status: z.string(), stamps: z.number().int() })), replayed: z.boolean() }),
  z.object({ type: z.literal("redemption"), redemption_id: Uuid, replayed: z.boolean() }),
]);
```

| | |
|---|---|
| **SQL** | `svc_undo(p_actor = caller, p_action_id)` (`0022`, service role): it derives the caller's staff device from `staff_devices.auth_user_id` (a client-sent device id is never used), then calls `undo_action(p_action_id, p_actor, p_device)` [2] |
| **Errors** | `undo_window_passed`, `not_allowed`, `device_not_linked` (403, revoked staff device), `cannot_undo_reveal`, `reward_already_redeemed`, `undo_after_newer_stamps`, `not_found`, `rate_limited` |
| **Side effects** | Stamps: marked reversed, empty overflow card removed (audited), card recounted. Redemption: `private.reverse_redemption()` gives the unit back, re-opens sold-out offers, and for the student's first-ever redemption either moves the first-redemption marker to another live redemption (keeping the partner earning) or deletes the unpaid earning so a later real first redemption earns it again (`0022`). Broadcasts `wallet:user:{id}` (`stamp_added` or `redemption_reversed`) and `stock:offer:{id}` `stock`, from the Edge Function after commit, only when SQL did the undo now |
| **Idempotency** | Required. Undoing twice returns `replayed: true` (an SQL-level replay keeps the `type`) |
| **Rate limit** | 60 per minute per scanner |

---

### 7.6 Realtime events from redemption

| Channel | Event | Payload | Consumer |
|---|---|---|---|
| `stock:offer:{offerId}` (private, receive-only for guests and signed-in users) | `stock` | `{ branch_id, left_shared, left_branch }` (at most 1 per second) | Deal page "X left" |
| `stock:offer:{offerId}` | `status` | `{ status }` | Countdown → live, sold out |
| `wallet:user:{uid}` (private) | `redemption_confirmed` | `RedemptionResult` | Student shows the confirmation screen after a method B scan |
| `wallet:user:{uid}` (private) | `stamp_added`, `reward_redeemed`, `redemption_reversed` (Stage G, undo) | Card or redemption ids and counts | Wallet updates after a stamp, reward, correction or undo |
| `device:{deviceId}` (private) | `revoked` | `{ reason }`: `signed_out` (student device sign-out), `branch_deactivated` (staff devices) | The phone wipes its secret and signs out |
| `biz:{businessId}` (private) | `offer_sold_out`, `offer_status_changed` | `{ id, status, branch_id? }` | Business app Offers tab |

**Decided (D75, 2026-12-08; OQ-ARCH-02 closed):** these broadcasts are sent **from the Edge Function after the RPC returns, never from SQL**, so a rolled-back transaction can never announce a redemption. Built in Stage G: every redemption and stamp RPC (re)created in `0022` returns `_broadcasts`, which the Edge Function strips (`takeBroadcasts`) before anything reads the result and sends (`sendBroadcasts`) after commit, never on a replay. Clients can join private topics only through the `0022` Realtime Authorization policies (architecture §6.6).

---

## 8. Punch cards (F07)

### 8.1 Add stamps
Via **`scan-action`** with `{ type: "stamp", template_id, count }` (§7.2). Rules enforced by `add_stamps` [2]:

| Rule | Source |
|---|---|
| Staff device linked to **this** branch, or owner/manager of it | D14 |
| Template live, valid at the branch, business has Loyalty (Founding Partner, Pro + Loyalty or admin exception) | D31 |
| `count ≤ stamps_per_scan_max` (template override, else business default) | D14 |
| Time since last stamp ≥ `stamp_gap_minutes` (default 0) | D15 |
| Optional daily limit (branch local day) | F07 |
| Students-only template → verified only | D19 |
| Card fills → `reward_ready`, extra stamps start a new active card | F07 |

### 8.2 Redeem reward
Via **`scan-action`** with `{ type: "redeem_reward", card_id }`. **Staff scan only** (D17). A double tap returns `replayed`.

### 8.3 `stamp-correct` (Edge Function → `correct_stamps`)

| Field | Value |
|---|---|
| **Purpose** | Manually add or remove stamps (e.g. the till was busy, or staff added too many) |
| **Caller / auth** | Owner (any branch) or manager (their branches, content permission). Business app or portal |
| **Links** | F07 · BP-95 · BA-29 |

```ts
export const StampCorrectReq = z.object({
  template_id: Uuid,
  branch_id: Uuid.nullable(),          // required for managers
  student: z.discriminatedUnion("by", [
    z.object({ by: z.literal("scan_session"), session_id: Uuid }),   // after scanning their ID QR
    z.object({ by: z.literal("member_code"), member_code: z.string().length(5) }),
  ]),
  delta: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= 20),
  reason: z.string().trim().min(3).max(300),
});
export const StampCorrectRes = z.object({ action_id: Uuid,
  cards: z.array(z.object({ card_id: Uuid, status: z.string(), stamps: z.number().int() })) });
```

| | |
|---|---|
| **Privacy** | The business identifies the student by scanning or by the member code they show. **There's no student search** for businesses. The reason and the member code are never logged |
| **As built (Stage G)** | `svc_correct_stamps(p_actor = caller, template, branch, session \| member code, delta, reason, action id)` (`0022`, service role) → `correct_stamps`. The **`Idempotency-Key` is the correction's action id**, so it must be a UUID (otherwise 422 on `headers.Idempotency-Key`). The member code is upper-cased and must be in the Crockford format (stricter than `length(5)`). A `scan_session` must be the caller's **own** session from an ID QR or backup code (an Offer QR session is `use_id_qr`). For a member code, authorisation is checked **before** the lookup, so a caller without rights cannot test member codes. Owner anywhere; manager with content permission on `branch_id`; staff devices never (`not_allowed`). The same action id for the same student and template is an SQL replay; anywhere else 409 `idempotency_conflict`. `wallet:user:{id}` `stamp_added` is sent after commit, only for a new correction. The stored response holds `{ action_id, cards }` only |
| **Errors** | `reason_required`, `invalid_delta`, `cannot_remove` (removals only from the active card), `not_allowed`, `not_found` (unknown member code, or another business's session), `use_id_qr`, `session_expired`, `session_exhausted`, `device_not_linked`, `not_at_branch`, `not_live`, `loyalty_off`, `account_inactive`, `tier_locked` (an addition to a students-only card), `idempotency_conflict`, `validation_failed`, `rate_limited` |
| **Side effects** | `stamps` rows with `kind = correction_add/remove` and `reason`, card recount, audit log entry `stamps.correct`, broadcast to the student |
| **Idempotency** | Required (UUID key, used as the action id) |
| **Rate limit** | 30 per hour per user |

### 8.4 Freeze and unfreeze on the Loyalty switch (`svc_set_loyalty_state` → `private.set_loyalty_state`, G6)

Edge Functions call the service-role wrapper **`public.svc_set_loyalty_state(p_business, p_enabled, p_actor?, p_request?)`** (`0021`), which runs `private.set_loyalty_state`. Callers: `billing-loyalty-toggle` (Part 3 §10.4; Founding Partner Year 1 only in Bath Lite, ADR-018 decision B) and later admin plan changes. When a subscription ends, `stripe-webhook` does **not** call the wrapper: `svc_sync_subscription` → `private.downgrade_to_free` freezes the cards with `private.freeze_cards` and writes a `billing.downgrade_to_free` audit row (not `billing.loyalty_toggled`). **Not called by clients directly.** `p_request` is a hash of the toggle's Idempotency-Key, so only a retry of the same request replays the original `cards_affected`; it returns `{ loyalty_enabled, changed, cards_affected, replayed }`.

| Switch | Effect |
|---|---|
| **Off** | All `active` and `reward_ready` cards of the business → `frozen`, with `status_before_freeze` and `frozen_at` saved; Reward-ready cards get `reward_grace_until` (30 days, D31) and staff can still redeem them until then (`scan-action` `redeem_reward`, BA-13). Templates stay but are hidden from students. Broadcast `card_frozen` to each holder. Stamping returns `loyalty_off` |
| **On** | Cards frozen **less than 12 months** ago → restored to `status_before_freeze`. Older frozen cards were already expired by the `frozen_cards_expiry` job (D31) |

Students see frozen cards greyed out: *"Paused by {business}. Your stamps are kept for 12 months."*

### 8.5 Punch card templates (business side)

| Action | Call | Rules |
|---|---|---|
| Create draft | `POST /rest/v1/punch_card_templates` (RLS `pct_insert_draft`) + `punch_card_template_branches` rows if not all branches | Owner, or manager within their branches. Status must be `draft` |
| Edit draft | `PATCH …?id=eq.X` (RLS `pct_update_draft`) | Only while `draft` / `changes_requested` |
| Submit | RPC `submit_punch_card_template(p_template)` (new G3) | Requires Loyalty. Owner approval rules as for offers. Goes to the review queue |
| Pause / end | RPC `set_template_paused(p_template, p_paused)` (new, mirrors `set_offer_paused`) | Stamps already given are kept |
| Analytics | Inside `business_stats` (§9.15) | |

### 8.6 Business punch card defaults (owner only)

`PATCH /rest/v1/businesses?id=eq.X` with any of `stamp_gap_minutes (0–240)`, `stamps_per_scan_max (1–10)`, `undo_window_minutes (0–30)`, `stamp_daily_limit`. RLS `businesses_owner_update`. The ranges are DB check constraints, so out-of-range values return `validation_failed`. Links: BP-94 · D15, D16.

---

## 9. Business (F09, F10, F18, F23, F35, F36, F37)

### 9.0 Business context (used on every screen)

**RPC `get_my_business_context()`** [2] returns, for each business the caller belongs to: `business_id, display_name, role, acting_owner, owner_confirmed, status, plan, loyalty_enabled, single_location, branch_ids, permissions { content, issues, stats, devices, promote }`.

- The Business app and portal call it after login and when switching business.
- `single_location = true` → the UI never shows the word "branch" or a branch picker (F35).
- It reads **tables, not claims**, so a removed manager loses access at once (ADR-006).

---

### 9.1 Sign-up wizard (map of calls)

| Step | What the user sees | Calls |
|---|---|---|
| 1 Find your business | Search box, "Can't find it?" | `places-proxy` (autocomplete, details) → `business-signup` with `mode: "check"` (duplicate and brand match) |
| 1b Owner? | "I own this business" / "I manage this location" / "This is part of {brand}" | Decides `role` in step 3, or sends a join request (§9.5). **Bath Lite: owner path only**; "I manage this location" (acting owner) and "Part of {brand}" (join brand) are **P1b**, flag off; at launch the founder creates those businesses and sends claim invites (Flow 14) |
| 2 Account | Google, Apple or email + password | Supabase Auth (§4.1), then confirm email |
| 3 Create | (automatic) | `business-signup` with `mode: "create"` → business, first branch, team member |
| 4 Branding | Logo and banner with cropper | `media-sign` → Cloudinary upload → `PATCH businesses` (`logo_url`, `banner_url`) |
| 5 How staff check offers | `swipe` / `staff_scan` / `both` / `code`, with **`both` pre-selected and recommended** (D11, BP-99) + punch card default gap | `PATCH businesses` (`default_check_method`, `allow_unconfirmed_location`, `stamp_gap_minutes`) |
| 6 First offer | Quick Create (first-visit suggested, limited freebie optional) | `quick_create_offer` (§9.11) with `submit: false` (held until the business is approved) |
| 7 Plan | Free or Founding Partner | Free: nothing. Founding Partner: `stripe-checkout` (Part 3) |
| 8 Terms and submit | Accept business terms → submit for review | `POST consent_records (business_terms)` → `business-submit` |

**Resume:** the wizard reads **`get_go_live_checklist(p_business)`** (new G7) → `{ steps: { found, account, branding, check_method, first_offer, plan, terms, staff_device, sticker }, percent }`, so a business that closes the browser continues where it stopped.

---

### 9.2 `places-proxy` (Edge Function)

| Field | Value |
|---|---|
| **Purpose** | Google Places search and details through the server key (never in the apps) |
| **Caller / auth** | Signed-in business user (sign-up, branch creation), or the **anonymous** sign-up wizard session (step 1 runs before an account exists; OQ-GAP-99). Staff devices are refused (403 `forbidden`, read from `staff_devices`, never the claim) |
| **Links** | F09 · BP-06, 07, 17 |

```ts
export const PlacesReq = z.discriminatedUnion("op", [
  z.object({ op: z.literal("autocomplete"), input: z.string().trim().min(2).max(100),
             session_token: Uuid, near: z.object({ lat: z.number(), lng: z.number() }).optional() }),
  z.object({ op: z.literal("details"), place_id: z.string().max(300), session_token: Uuid }),
]);
export const PlacesRes = z.union([
  z.object({ predictions: z.array(z.object({ place_id: z.string(), main_text: z.string(),
                                             secondary_text: z.string() })) }),
  z.object({ place: z.object({
    place_id: z.string(), name: z.string(), address_line1: z.string(), town: z.string(),
    postcode: z.string(), country_code: z.string().length(2), lat: z.number(), lng: z.number(),
    phone: z.string().nullable(), website: z.string().nullable(),
    opening_hours: z.record(z.array(z.tuple([z.string(), z.string()]))).nullable(),
    photo_ref: z.string().nullable(), chain_hint: z.string().nullable() }) }),
]);
```

| | |
|---|---|
| **Cost control** | One `session_token` per search session. Field masks limited to the fields above. Place details cached per isolate in memory (10 minutes, at most 500 places; autocomplete never cached); **no cache table**, STUCO stores only the place id the business picks (D75) ⚠️ verify caching and storage terms [1] |
| **As built (Stage G)** | Schemas `PlacesReq` / `PlacesRes` in `@stuco/core` `schemas/integrations.ts`. `place_id` must match `^[A-Za-z0-9_-]{10,300}$` (no path injection into the Google URL); `near` is range-checked (`lat` ±90, `lng` ±180). Autocomplete: Places API (New), UK only, `en-GB`, a 30 km bias around `near`, at most five predictions. Details: missing `address_line1`, `town` or `postcode` come back as `""` so the wizard can still pre-fill (a missing name, country or location is 503); `opening_hours` uses the branch opening-hours shape with all seven days (`[]` for a closed day) and at most six slots a day; a non-http(s) website becomes `null`; `chain_hint` is always `null` (P1b). No `GOOGLE_PLACES_API_KEY` → 503 `places_unavailable` without calling Google. Any Google failure, 3 s timeout or unexpected shape → 503 `places_unavailable`. The search text, coordinates and results are never logged |
| **Errors** | `unauthenticated`, `forbidden` (staff device), `validation_failed`, `payload_too_large`, `places_unavailable` (the app falls back to manual entry), `rate_limited` |
| **Rate limit** | 60 per hour per user. Anonymous callers also count 120 per hour per IP (salted IP hash; confirmed, D82) |
| **Idempotency** | Not needed (read only) |

---

### 9.3 `business-signup` (Edge Function)

| Field | Value |
|---|---|
| **Purpose** | `check`: spot duplicates and existing brands. `create`: create the business, first branch and team member in one transaction |
| **Caller / auth** | Signed-in user with a confirmed email (Supabase), CAPTCHA token on web |
| **Links** | F09, F37 · BP-05–12, 87, 96 |

```ts
const BranchInput = z.object({
  name: z.string().trim().min(2).max(60),
  address_line1: z.string().max(120), address_line2: z.string().max(120).optional(),
  town: z.string().max(60), postcode: z.string().max(12), country_code: z.string().length(2),
  lat: z.number(), lng: z.number(),
  google_place_id: z.string().max(300).optional(),     // absent = manual entry → address_verified = false
  opening_hours: z.record(z.array(z.tuple([z.string(), z.string()]))).default({}),
  phone: z.string().max(20).optional(),
});
export const BusinessSignupReq = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("check"), google_place_id: z.string().optional(),
             name: z.string(), website: z.string().optional() }),
  z.object({ mode: z.literal("create"),
    business: z.object({ display_name: z.string().trim().min(2).max(60),
                         type: z.enum(["independent", "chain"]), category_id: Uuid,
                         website: z.string().url().optional(), phone: z.string().optional() }),
    branch: BranchInput,
    contact: z.object({ full_name: z.string().max(80), role_title: z.string().max(60),
                        phone: z.string().max(20) }),
    i_am: z.enum(["owner", "manager"]),                // manager → acting owner (F37 B)
    partner_code: z.string().optional(),               // P2 business referral bonus (PTR-10)
    captcha_token: z.string().optional() }),
]);
export const BusinessSignupRes = z.union([
  z.object({ result: z.literal("clear") }),
  z.object({ result: z.literal("duplicate_place"), business_name: z.string() }),     // → "Request access"
  z.object({ result: z.literal("brand_match"), business_id: Uuid, brand_name: z.string(),
             logo_url: z.string().nullable() }),                                     // → "Part of {brand}?"
  z.object({ result: z.literal("created"), business_id: Uuid, branch_id: Uuid,
             slug: z.string(), owner_confirmed: z.boolean() }),
]);
```

| | |
|---|---|
| **Brand match** | Same Google chain hint, same website domain, or close name match within approved businesses (trigram ≥ 0.6). **P1b** (chain hint, `svc_business_signup_check`, OQ-GAP-57): at launch `check` reports only an exact `duplicate_place` |
| **`mode: "check"`** | Accepts an **anonymous session with CAPTCHA**, so the wizard can check before an account exists (confirmed 2026-12-08, OQ-GAP-71). For a rejected or suspended business, `duplicate_place` returns `business_name: ""`, so the check cannot list them (OQ-GAP-72). Client place ids are never trusted: every self-service branch gets the admin address check (BP-07) until `places-proxy` resolves place ids on the server (Stage G) |
| **Create** | Inserts `business_users` (if missing), `businesses (status pending, plan free, owner_confirmed = (i_am = owner))`, `branches (status pending)`, `team_members (role owner, acting_owner = (i_am = manager), all_branches true, accepted_at now())`. Slug from the name, made unique (`costa-2`), checked against reserved and city slugs |
| **Errors** | `duplicate_place` (also on `create` if raced), `slug_reserved` / `slug_taken` (the server retries with another slug, so rare), `validation_failed`, `rate_limited`. `i_am: manager` is refused at launch (acting owner, P1b) |
| **Side effects** | Audit log entries. Admin queue broadcast once submitted (§9.4) |
| **Idempotency** | Required for `create` |
| **Rate limit** | 5 per hour per IP + CAPTCHA. `mode: "check"`: 30 per hour per IP and 30 per hour per user, own counter (confirmed, D76) |

### 9.4 `business-submit` (Edge Function)
`{ business_id }` → `{ status: "pending" }`. Owner (or acting owner) only. Requires: confirmed email, business terms consent, logo, at least one branch. Moves the first branch and any held offers into the review queue (`submit_offer` for drafts created in step 6). Errors: `image_required`, `not_allowed`, `validation_failed` with `details.missing[]`. Idempotent. Links: BP-05, 14.

---

### 9.5 Invites: claim, manager, owner handover, join-brand

**One pair of functions for all invite kinds.** Tokens are random, sent only in the link, and stored as SHA-256 hashes in `private.invites` [2].

**Bath Lite (scope v2, 2026-12-08):** `claim_business` (built in Stage F) and `manager` (built in Stage G, with `team-remove`) are **IN**. `owner_handover`, the acting-owner path and join brand are **P1b**, flag off (BP-96, BP-97, BP-98, ADM-72). **Join brand is not an invite kind in SQL:** it is a request and decide pair, `svc_request_join_brand` (raises `request_pending`) and `svc_decide_join_brand`; the `join_brand` row below describes the product flow (OQ-GAP-35 closed). **Claim link host (D64):** `https://stuco.app/business/claim/{token}` (`{WEB_URL}/business/claim/{token}`, web route `/business/claim/[token]`); `business.stuco.app` short links redirect to it (OQ-GAP-73 closed).

| Kind | Created by | Accepted by | Expiry | Result |
|---|---|---|---|---|
| `claim_business` | Admin (profile created for the business, ADM-26) | The real owner | 14 days | Becomes owner, `owner_confirmed = true`, business live if already approved |
| `manager` (IN) | Owner | Invitee | 7 days | Manager with chosen branches (D63: content, branch profile, issues, stats and staff devices for those branches only) |
| `owner_handover` (P1b) | Acting owner | Real owner | 14 days | Ownership moves. Acting owner becomes manager of their branch (F37 B) |
| `join_brand` (P1b; request/decide pair, not an invite) | New branch's manager (request) | **An owner approves** | 7 days, then admin decides | Branch added under the brand, requester becomes manager (F37 C) |

#### `invite-send` (Edge Function)

**As built (Stage G).** The built request schemas are `ManagerInviteReq` and `ClaimInviteReq` in `@stuco/core` `schemas/business.ts`. `manager`: owner only, `{ business_id, email, all_branches, branch_ids }` (at least one branch unless `all_branches`); there is no `permissions` object at launch (a manager has the D63 set for their branches; the switches are P1b, BP-79). The owner check reads the tables before the idempotency layer, so a manager, a removed owner or a student gets 403 `not_allowed` without touching the business's quota. `claim_business`: aal2 `super_admin` / `sales`; a `whatsapp_link` claim may be sent without an email, and the link (`{WEB_URL}/business/claim/{token}`) is returned only on the first response, never stored. Anonymous sessions get 403 for every kind. `owner_handover` and `join_brand` stay 403 `feature_disabled` (P1b). The channel goes to SQL as `p_channel`; `already_claimed` and `already_member` (409) come from SQL.

```ts
export const InviteSendReq = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("manager"), business_id: Uuid, email: z.string().email(),
             all_branches: z.boolean(), branch_ids: z.array(Uuid).max(200),
             permissions: z.object({ content: z.boolean(), issues: z.boolean(), stats: z.boolean(),
                                     devices: z.boolean(), promote: z.boolean() }).partial() }),
  z.object({ kind: z.literal("owner_handover"), business_id: Uuid, email: z.string().email() }),
  z.object({ kind: z.literal("join_brand"), target_business_id: Uuid, branch: BranchInput,
             message: z.string().max(300).optional() }),
  z.object({ kind: z.literal("claim_business"), business_id: Uuid, email: z.string().email(),
             channel: z.enum(["email", "whatsapp_link"]) }),           // admin only
]);
export const InviteSendRes = z.object({ invite_id: Uuid, expires_at: z.string().datetime(),
                                        link: z.string().url().nullable() });   // link only for whatsapp_link
```
| | |
|---|---|
| **Permission** | `manager`: owner only. `owner_handover`: acting owner only. `join_brand`: any signed-in business user. `claim_business`: admin (`super_admin`, `sales`) |
| **Errors** | `forbidden`, `not_allowed` (`manager` kind from someone who is not an active owner), `mfa_required` (admin without `aal2`), `feature_disabled` (`owner_handover` and `join_brand`: P1b), `owner_not_confirmed`, `already_claimed` (409, `claim_business`: the business already has an accepted owner), `mismatched_business` (`svc_create_invite`: a branch from another business), `invalid_kind`, `not_found` (`claim_business`: the business is missing or closed), `validation_failed`, `rate_limited`. An open invite of the same kind for the same email is **not** a `conflict`: it is revoked and replaced by the new one (a re-send; `svc_create_invite`, `0021`) |
| **Side effects** | Invite row, essential email (`team.invite`, via `notify`; the seeded and used type name, `0017`). The invite token travels in the message payload for the link and is blanked once the message is final (`0021`). `join_brand` also notifies every owner of the target business (inbox + email). Stage F built the admin-only `claim_business` kind; Stage G adds `manager` (scope v2, OQ-SCOPE-16 closed). **WhatsApp channel (D64, built in `0022`):** `private.invites.channel` (`email` / `whatsapp_link`; only `claim_business` may use `whatsapp_link`) and `email_mismatch` |
| **Idempotency** | Required |
| **Rate limit** | 20 per hour per business |

#### `invite-accept` (Edge Function)
`{ token }` (48 lower-case hex characters, from `private.random_token(24)`; was `string(43)`) → `{ kind, business_id, role, branch_ids }`. Caller must be signed in, and the email must match the invite. **Exception (D64, OQ-GAP-58 closed; built in `0022`):** a `claim_business` invite sent as a `whatsapp_link` may be accepted with a different (or no stored) email; the business is then flagged for the admin ownership check (`businesses.ownership_check_required`, ADM-27), the response carries **`ownership_check: true`** (`InviteAcceptRes`), and `invite-accept` sends `admin:queue` after the commit. An admin clears the flag with `admin_mark_owner_verified` (Part 3 §11.5). An email-channel invite still refuses any mismatch. A manager or owner-handover invite whose sender is no longer an owner is `invite_invalid`, and removing a member revokes their unused invites (`0022`). Errors (the SQL codes, unaliased, D74): `invite_invalid`, `invite_expired`, `invite_email_mismatch`, `invite_used`, `already_claimed`, `already_member`, `invalid_kind`. Single use. Audit logged. Links: BP-13, 25, 98.

#### `join-request-decide` (Edge Function, new, **P1b**)
`{ invite_id, decision: "approve" | "decline", note? }` (calls `svc_decide_join_brand`; the request is `svc_request_join_brand`, which raises `request_pending` for a second open request). Owner of the target business. Approve → creates the branch under the brand (`branch-create` logic), team member as manager of that branch, notifies the requester. If no decision in 7 days, it appears in the admin queue (ADM-70 tools). Errors: `forbidden`, `invite_expired`. Links: BP-97.

#### Acting owner reminder
**P1b** with the acting-owner path. The admin list "Accounts with unconfirmed owner" (ADM-72) and a reminder email after 60 days are cron and admin features (Part 3; Appendix A1 `acting_owner_reminders`, OQ-GAP-14). Acting-owner restrictions are capability checks on `owner_confirmed` (no publishing, billing or team invites), raising `owner_unconfirmed`, with no new status value (D62).

#### `ownership-transfer` (Edge Function, P1b)
`{ business_id, to_user_id }` (must be an existing team member). Both sides confirm by email link. An admin approves in ADM-68. A business always keeps at least one owner (`last_owner`). Links: BP-83.

---

### 9.6 Branches

| Action | Call | Who | Rules |
|---|---|---|---|
| List | `GET /rest/v1/branches?business_id=eq.X` (RLS `branches_read`) | Team members, staff device (own branch) | |
| **Create** | `branch-create` (Edge Function) | Owner; **admins** (`super_admin`, `sales`, aal2; built in `0022`, D65, OQ-GAP-60). Anyone else (a manager, a student, a stranger) gets 403 `not_allowed` before the business's quota is counted (`_shared/business-caller.ts`) | Plan limit: Free = 1 location (`plan_limit_locations`, the SQL code, D74). A branch without coordinates → `branch_location_required` (`0022`; OQ-GAP-33). An admin-added branch starts **`active`** and its public pages are revalidated; the owner is told (`branch.added_by_stuco`). Google place dedupe (`duplicate_place`, with no business id): a client `google_place_id` is used only to refuse a place a live branch already has and is never stored, so every owner-added branch gets the admin address check (BP-07) until `places-proxy` resolves place ids (Stage F review). Slug unique per business. Status `pending`. Idempotent in SQL too: `svc_add_branch` takes a hash of the caller and Idempotency-Key (`branches.client_ref`) and returns the branch already created for it, so a retry can never create or bill a second branch. Founding Partner: extra-location price change goes through Stripe (Part 3 §10.4). Returns 201 with **`billing_pending`** in the body: a Stripe failure never blocks the branch, which stays flagged for the admin queue (OQ-GAP-77). Mid-term location billing is **P1b** in scope v2 (BP-106): with flag `location_billing_auto` off (default; OQ-SCOPE-24 closed) a paid location is queued for a **manual invoice** (`queueManualBranchBilling`, no Stripe call, `billing_pending: true`) and an admin settles it with `admin_settle_branch_billing`; with the flag on, the Stage F Stripe charge runs. A replayed branch whose status has since changed is reported as `pending` |
| Edit hours, phone, banner, Instagram, short description | `PATCH /rest/v1/branches?id=eq.X` | Owner, or manager with content permission for that branch | RLS `branches_manage_update` |
| Edit name, address, map location | Same PATCH | **Owner only** (trigger `branch_owner_fields`) | A verified address is **locked** (D77, `0023`): once the business is owner-confirmed, or an admin has checked the address, a direct PATCH of `location`, `address_line1` or `postcode` by an owner or manager is refused with 403 `branch_address_locked`; the change goes through STUCO support or an admin edit. An acting-owner business whose address is not yet verified can still edit it, and the address then goes to the admin check. `google_place_id` is server-only since Stage G review 2 (protected column → 403 `forbidden`), so no owner can claim another business's place |
| Change radius | Admin only (`ADM-71`) | Admin | 10–50 m. Protected column |
| **Deactivate / reactivate** | `branch-set-status` (Edge Function; built in Stage G, [Appendix A3](appendix-a.md#branch-set-status)) `{ branch_id, active, reason? }` | Owner, or aal2 `super_admin` / `sales`; **managers are refused** (OQ-GAP-87) | Offers that only cover this branch are paused. Staff devices on it are revoked and their anonymous Auth users deleted (the device rows are kept for attribution). Students' stamps are kept. Reactivation returns `active`, or `pending` for a branch never address-checked. At launch an admin also uses deactivation instead of a move or merge: deactivate the duplicate and recreate it under the right business (history loss accepted; no manual SQL merges in production; Flow 22, ADM-70 P1b) |

```ts
export const BranchCreateReq = z.object({ business_id: Uuid, branch: BranchInput,
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60).optional() });
export const BranchCreateRes = z.object({ branch_id: Uuid, slug: z.string(),
  status: z.enum(["pending", "active"]),           // active only when an admin added it (0022)
  billing_pending: z.boolean() });                 // OQ-GAP-77
```
Idempotency required on create and status changes. Links: BP-21, 87, 88 · BA-30 · F35.

---

### 9.7 Team and permissions

**Roles (D63, IN at launch).** Owner: everything. Manager: content, branch profile, issues, stats and staff devices for **their own branches only**. Staff mode (anonymous staff device) is **scan only**: scan, stamp, today's activity, training mode and help; never pause, edit or billing. **Billing, team management, the Loyalty switch and closing the account are owner only.** Manager permission switches (BP-79) and owner approval of manager content (BP-80, D35) are P1b.

| Action | Call | Who | Notes |
|---|---|---|---|
| List team | `GET /rest/v1/team_members?business_id=eq.X&select=*,team_member_branches(branch_id)` | Owner (all), member (self) | Names via `business_users` (RLS lets owners see team members) |
| Invite manager | `invite-send` (`manager`) | Owner | §9.5 |
| Change permissions / all-branches | `PATCH /rest/v1/team_members?id=eq.X` (`can_edit_content`, `can_reply_issues`, `can_view_stats`, `can_manage_devices`, `can_promote`, `all_branches`) | Owner | Membership columns are protected by trigger. The per-permission switches are **P1b** (BP-79); at launch a manager has the D63 set for their branches |
| Change branch scope | `POST/DELETE /rest/v1/team_member_branches` | Owner | Branch must belong to the same business |
| Remove member | `team-remove` (Edge Function; **IN**, built in Stage G; [Appendix A3](appendix-a.md#team-remove)) `{ team_member_id, reason? }` | Owner | Sets `removed_at`. Access ends immediately (helpers read tables). Their content stays and belongs to the business. Can't remove the last owner (`last_owner`). Their unused manager and handover invites are revoked. `biz:{id}` `team_changed` after commit |
| Owner approval switch | `PATCH businesses { owner_approval_required }` | Owner | P1b (D35) |

Links: F18 · BP-24, 25, 78–82 · BA-28.

---

### 9.8 Staff devices

#### `device-link-create` (Edge Function)
```ts
export const DeviceLinkCreateReq = z.object({ branch_id: Uuid, device_name: z.string().trim().min(1).max(40) });
export const DeviceLinkCreateRes = z.object({ nonce: z.string(), expires_at: z.string().datetime(),
                                               qr_payload: z.string() });   // "stuco-link:1:{nonce}"
```
| | |
|---|---|
| **Caller** | Owner, or manager with the devices permission for that branch (built for managers in Stage G). The Edge pre-check allows only an active owner, or an active manager with `can_manage_devices` whose scope covers the branch, before the per-business quota is counted; SQL (`svc_create_device_link`) still decides. An unknown branch stays 403 `not_allowed`, so branch ids cannot be probed |
| **Rules** | Nonce = 32 random bytes, **expires in 60 s, single use** (D10). The app requests a new one every 55 s while the screen is open. Free plan: 1 staff device per business (`plan_limit_devices`, raised when the link is claimed) |
| **Refresh (built; OQ-GAP-70 closed)** | Each refresh sends its **own** Idempotency-Key and `refresh_of` (the opening's first key). A refresh skips the per-business count only within the refresh cap of **13 per 10-minute opening** (confirmed, D76) |
| **Errors** | `not_allowed`, `rate_limited` |
| **Rate limit** | 10 per hour per business; refreshes 13 per 10-minute screen opening (`refresh_of`, D76) |

#### `device-link-claim` (Edge Function)
`{ nonce }` → `{ staff_device_id, business_id, branch_id, branch_name, business_name }`. Caller: **anonymous** session created with CAPTCHA on the new phone. Locks the token, checks it's unused and unexpired, and that the creator still has permission. Inserts `staff_devices`, marks the token used. The phone then calls `auth.refreshSession()` so the `stuco.staff` claim appears and the app opens staff mode. Errors (the SQL codes, unaliased, D74; OQ-GAP-35 closed): `link_expired` (unknown, used or expired code), `already_linked` (409), `plan_limit_devices` (Free plan), `not_allowed`. Idempotent. Links: BA-02.

#### `device-revoke` (Edge Function)
`{ staff_device_id }`. Owner, or manager (devices permission, own branches; built in Stage G). Sets `revoked_at`, broadcasts `device:{id}` `revoked` (returned as `_broadcasts` by `svc_revoke_device` and sent after commit since `0022`), and **deletes the anonymous auth user** so its refresh token stops working. The device row itself is kept (`auth_user_id` becomes null, `0022` Stage G review 2), so its redemptions and stamps stay attributable; a device whose Auth user is already gone is treated as signed out without an Auth call. Audit logged. An unknown device id, a caller outside the business and a manager outside their scope all get **404 `not_found`**, so nobody can probe for device ids (confirmed, OQ-GAP-74). A staff device calling it gets 403 `forbidden`. An admin who is not a member uses the admin path (aal2 `super_admin` / `support`, `p_as_admin = true`). **A manager who is also a `super_admin` or `support` admin must be at aal2** even for devices in their own branches (403 `mfa_required`, never stored), because the handler cannot tell which path SQL would take (Stage G review). Links: BA-03.

**Clean-up:** unused anonymous staff-device users are removed weekly by `cron-dispatch` (Stage G; OQ-GAP-11 closed).

#### Reads
| Call | Purpose |
|---|---|
| `GET /rest/v1/staff_devices?branch_id=eq.X&revoked_at=is.null` | Device list (RLS: managers of the branch) |
| RPC `get_device_today(p_branch?)` (built in Stage G, G2) | Staff "Today" screen: time, offer or stamps, student **first name only** (null once the account is deleted), method, reversed flag and `undo_until` (null when the window is 0, the item is reversed or it is a reward). A staff device sees its own actions at its branch for the branch's local day; an owner or manager phone passes `p_branch` (a branch they manage) and sees the scans it made there. Newest first, at most 200 items. Shape: `DeviceTodayRes` (`@stuco/core` `schemas/redemption.ts`). Without a session: `not_allowed` |

---

### 9.9 `media-sign` (Edge Function)

| Field | Value |
|---|---|
| **Purpose** | Sign a Cloudinary upload for a logo, banner, branch banner or offer image |
| **Caller / auth** | Any user allowed to edit the target entity (checked against the tables) |
| **Links** | F09, F12, F36 · BP-18 · INF-24 |

```ts
export const MediaSignReq = z.object({
  target: z.enum(["business_logo", "business_banner", "branch_banner", "offer_image", "case_photo"]),
  entity_id: Uuid,                               // business, branch, offer or case id
});
export const MediaSignRes = z.object({
  upload_url: z.string().url(), api_key: z.string(), timestamp: z.number().int(),
  signature: z.string(), folder: z.string(), upload_preset: z.string(),
  public_id: z.string(),                          // fixed by the server
});
```
Folder, preset (`logo_1x1`, `banner_16x9`, `offer_16x9`) and `public_id` are fixed by the server, so clients can't write elsewhere. Case photos go to the **private** Supabase bucket `case-attachments` instead (signed upload URL), not Cloudinary. Errors: `forbidden`. Rate limit 60 per hour per user. Links: §10.3 of the architecture [1].

**As built (Stage G; OQ-GAP-98).** The built schemas are `MediaSignReq` and `MediaSignRes` in `@stuco/core` `schemas/integrations.ts`, and they differ from the sketch above:

| | |
|---|---|
| **Request** | `{ target, entity_id, content_type? }`. For `case_photo`, `entity_id` is the **business being reported** (the case does not exist yet) and `content_type` is `image/jpeg` (default), `image/png` or `image/webp`. Unknown keys are stripped: folder, preset and public id are never taken from the client |
| **Response** | A union on `provider`. `cloudinary`: `{ upload_url, api_key, timestamp, signature, folder, upload_preset, public_id }` with folder `stuco/{env}/{business\|branch\|offer}/{entity_id}`, a random 20-character public id and the preset by target (`logo_1x1` for logos, `banner_16x9` for business and branch banners, `offer_16x9` for offer images). `supabase`: `{ bucket: "case-attachments", path, token, signed_url, expires_at }`, path `{user_id}/{uuid}.{jpg\|png\|webp}` (what `report-create` accepts as the caller's own photo), valid 2 hours |
| **Who** | Decided in SQL by `svc_media_access(p_actor, p_target, p_entity)`: logos and business banners, the owner; branch banners, a member with content rights on the branch; offer images, the owner or a manager whose content scope covers every branch of the offer (not ended or rejected); `case_photo`, an active student and a business that has not been closed; aal2 `super_admin` / `moderator` on the admin path (`requireAdmin`, which also counts the shared admin limit); staff devices never, revoked or not. Anonymous sessions → 403 `forbidden` |
| **Errors** | `unauthenticated`, `forbidden`, `mfa_required` (admin path at aal1), `validation_failed`, `payload_too_large`, `rate_limited`, `dependency_unavailable` (503: no Cloudinary configuration, or a Storage failure). `case_photo` works without Cloudinary credentials |
| **Idempotency** | None: signing changes no server state (Part 1 §1.6 exception list). The signature, token and signed URL are never logged |
| **Not offered** | An `event` target (Events are P1b). Saved image URLs are not yet checked against the Cloudinary host (OQ-GAP-98) |

---

### 9.10 Offers: statuses and who can change them

| From → to | Who | Call |
|---|---|---|
| (new) → `draft` | Owner, manager (own branches) | Quick Create or `POST offers` |
| `draft` / `changes_requested` → `pending_review` | Owner, or manager when owner approval is off | `submit_offer` |
| `draft` → `awaiting_owner` | Manager when owner approval is on | `submit_offer` |
| `awaiting_owner` → `pending_review` / `changes_requested` | Owner | `owner_review_offer` |
| `pending_review` → `scheduled` / `live` / `changes_requested` / `rejected` | Admin | `admin_moderate` (Part 3) |
| `scheduled` → `live` | System (every minute) | cron `offers_go_live` |
| `live` → `sold_out` | System (inside `redeem_offer`) | |
| `live` / `scheduled` / `sold_out` → `paused` → back | Business (own pauses only): **owner** any branch, **manager** own branches, **staff never** (D63, BA-20) | `set_offer_paused` |
| any → `paused` (`paused_by = stuco/system`) | Admin, strike rule | Part 3 |
| any live state → `ended` | Business ("End now"; owner any branch, manager own branches, staff never), system (end date) | `submit_live_edit { end_now }`, cron |
| `draft` → deleted | Owner, manager (in scope) | `DELETE offers` (RLS) |

The business sees **"Live – edited by STUCO"** when `edited_by_stuco = true` (a label, not a status).

---

### 9.11 Quick Create: RPC `quick_create_offer` (new G4)

| Field | Value |
|---|---|
| **Purpose** | Publish an offer in under 60 seconds: template → 1–2 fields → audience → photo → preview → submit, **in one transaction** |
| **Caller / auth** | Owner (any branch) or manager with content permission (own branches). Business app and portal |
| **Links** | F36 · BP-11, 89, 90 · BA-27 |

```ts
export const QuickCreateReq = z.object({
  p_business_id: Uuid,
  p_template_key: z.string(),                         // 'percent_off','first_visit','limited',...
  p_fields: z.record(z.union([z.string().max(60), z.number()])),   // validated against template.fields
  p_audience: Audience,                               // asked explicitly on step 2
  p_image_url: z.string().url().nullable(),           // Cloudinary URL from media-sign
  p_branch_ids: z.array(Uuid).max(200).nullable(),    // null = default (manager: their branch; owner: all)
  p_options: z.object({                               // only if "More options" was opened
    check_method: CheckMethod.optional(), allow_swipe: z.boolean().optional(),
    till_code: z.string().min(3).max(30).optional(), reveal_only_at_branch: z.boolean().optional(),
    frequency: Frequency.optional(), cooldown_minutes: z.number().int().min(5).optional(),
    total_quantity: z.number().int().min(1).optional(),
    quantity_mode: z.enum(["shared", "per_branch"]).optional(),
    branch_quantities: z.record(Uuid, z.number().int().min(1)).optional(),
    starts_at: z.string().datetime().optional(), ends_at: z.string().datetime().optional(),
    valid_slots: z.array(z.object({ days: z.array(z.enum(["mon","tue","wed","thu","fri","sat","sun"])),
                                    from: z.string(), to: z.string() })).optional(),
    daily_limit: z.number().int().positive().optional(),
    age_18_plus: z.boolean().optional(),
  }).default({}),
  p_submit: z.boolean().default(true),                // false = save as draft (wizard step 6)
});
export const QuickCreateRes = z.object({
  offer_id: Uuid, status: ContentStatus,               // pending_review | awaiting_owner | draft
  title: z.string(), terms: z.string(),                // rendered from the template
  preview_card: OfferCard,
});
```

| | |
|---|---|
| **Server logic** | Load template, validate `p_fields` against `template.fields`, render title and terms from the patterns (escape braces), apply `template.defaults`, then the business defaults (`default_check_method`), then `p_options`. Insert offer + `offer_branches` (scope check: every branch must be in `managed_branch_ids(..., 'content')`). If `p_submit`, call `submit_offer` |
| **Preview** | The app renders the preview **locally** from the same template patterns in `packages/core`, so there's no extra call. The server's rendered title is what's saved |
| **Errors** | `validation_failed` (field missing or out of range), `not_allowed` (branch outside scope), `plan_limit` (Free: 1 live offer), `image_required` (when submitting), `branch_quantity_required`, `slug_reserved` (n/a) |
| **Side effects** | Offer row, content version 1, audit entry `offer.submit`, admin queue broadcast |
| **Idempotency** | `packages/api` sends an idempotency key as `p_options.client_ref` (stored on the offer, unique per business, new column in 0017). A retry returns the same offer |
| **Rate limit** | 30 per hour per user (via the RPC calling `svc_hit_rate_limit`) |

**Redemption method in Quick Create (`0022`).** `quick_create_offer` accepts `p_options.redemption_mode` (`swipe`, `staff_scan`, `both`, `code`; anything else is `validation_failed`) and derives `check_method` from it (`code` uses `p_options.check_method` or `till_code`); without it, the pre-`0022` `check_method` / `allow_swipe` options are used and the trigger derives the mode; otherwise the business's `default_redemption_mode` (default `both`). Quick Create still supports `swipe`, `offer_scan` and `till_code` only. `QuickCreateOptions` in `@stuco/core` does not carry `redemption_mode` yet. `p_options.total_quantity` on a `per_branch` offer is refused, and a template's total is ignored for `per_branch` (CHECK `offers_total_quantity_shared_only`).

**Shortcuts:** RPC `duplicate_offer(p_offer_id, p_branch_ids, p_client_ref)` (G5, built in Stage G; BP-91, IN with no flag) → new draft copying content, settings and `redemption_mode`, with counters reset and no dates carried over, status `draft`. Used for "Run this again" and "Copy to other branches" (only branches in scope; `p_branch_ids` null = the source's branches within the caller's scope). **`p_client_ref` (the Idempotency-Key, 16–128 characters) is required** (`idempotency_key_required` otherwise), as for Quick Create: a retry returns the same draft, and the same key from another user is `idempotency_conflict` (OQ-GAP-88). Staff devices → `not_allowed`; a rejected, suspended or closed business → `business_inactive`. Response: the Quick Create result (`DuplicateOfferRes`). **Rate limit:** 30 per hour per user, counted inside the RPC (confirmed, D82).

---

### 9.12 Full offer form (portal) and drafts

| Action | Call | Rules |
|---|---|---|
| Create draft | `POST /rest/v1/offers` (RLS `offers_insert_draft`: `status = draft`, `created_by = auth.uid()`, counters at 0) | Owner, or manager with content permission |
| Attach branches and per-branch quantities/limits | `POST /rest/v1/offer_branches` `{ offer_id, branch_id, quantity?, total_limit?, daily_limit? }` | Parent must be `draft`/`changes_requested`. Branch in scope. **Per-branch limits (total and daily) are IN** at launch (BP-32, D22); "All gone" shows only at that branch |
| Edit draft | `PATCH /rest/v1/offers?id=eq.X` | Only `draft`/`changes_requested`. Managers only if **every** branch is in scope (otherwise read-only "Managed by owner") |
| Delete draft | `DELETE /rest/v1/offers?id=eq.X` | `draft` only |
| Submit | RPC `submit_offer(p_offer)` | Checks image, end date, branches, per-branch quantities, **Free plan limit**. Returns `{ status }` |
| Owner review (P1b) | RPC `owner_review_offer(p_offer, p_approve, p_note)` | Owner only. Note required when sending back. Drafts and copying (BP-37) are P1b too |
| Pause / resume | RPC `set_offer_paused(p_offer, p_paused)` → `{ offer_id, business_id, status, changed }` (`0022`) | Can't resume a STUCO or system pause (`paused_by_stuco`). Also in the Business app (BA-20, IN): owner any branch, manager own branches, staff never (refused explicitly). **Target-state idempotent:** pausing a paused offer, or resuming one already live, scheduled or sold out, returns its status with `changed: false`; resuming a per-branch offer sold out everywhere returns `sold_out`. Punch card templates: `set_template_paused(p_template, p_paused)` → `{ template_id, business_id, status, changed }` (built in Stage G; `templates.paused_by`; errors `not_paused`, `paused_by_stuco`, `loyalty_off`). Both are PostgREST RPCs, so they send no broadcast and do not revalidate pages (≤ 60 s page lag accepted, OQ-GAP-100) |
| Versions | `GET /rest/v1/offer_versions?offer_id=eq.X&order=version.desc` | Business members of that business (RLS on `content_versions`). Shows before/after for "STUCO improved your offer" |
| Edits by STUCO | Inbox message `content.edited_by_stuco` (major: immediately, minor: daily digest) | §13 in Part 3 |

**Concurrency:** the edit form keeps the loaded `version`. PostgREST updates send `If-Match`-style filtering: `PATCH …?id=eq.X&version=eq.{v}`. **Zero rows updated → `version_conflict`** (*"Edited by someone else a moment ago"*). Links: F10, F18 · BP-26–43, 81.

---

### 9.13 Live edit rules: `offer-live-edit` (Edge Function → `submit_live_edit`)

The Edge wrapper exists only so it can call `revalidate-web` afterwards, because instant edits change public pages.

**As built (Stage G).** `offer-live-edit` validates with `LiveEditReq` (`@stuco/core` `schemas/business.ts`: `expected_version` at least 1, at least one change, `valid_slots` typed and capped at 28 entries, review fields include `redemption_mode`) and calls `submit_live_edit(p_offer, p_changes, p_expected_version)` with the **caller's own client**, so `auth.uid()` and the team tables apply. Staff devices are refused before SQL (403 `forbidden`). The response is `LiveEditRes { status, applied, pending_review, version }`. `changes.end_now: true` is BA-20's "End" (target-state idempotent: an ended offer answers without a status change). `redemption_mode` is checked only when the edit or a pending change sets it. After the commit, best effort: `stock:offer:{id}` `stock` when counts or caps changed, `biz:{id}` `offer_status_changed` when the status changed, `admin:queue` `queue_changed` when review fields were queued, and page revalidation when instant changes applied. No rate limit is specified. `submit_live_edit` stays callable through PostgREST too (OQ-GAP-100).

```ts
export const LiveEditReq = z.object({
  offer_id: Uuid,
  expected_version: z.number().int(),
  changes: z.object({
    // Applied instantly
    ends_at: z.string().datetime().nullable().optional(),
    total_limit: z.number().int().positive().nullable().optional(),
    daily_limit: z.number().int().positive().nullable().optional(),
    valid_slots: z.array(z.any()).optional(),
    frequency: Frequency.optional(),
    cooldown_minutes: z.number().int().min(5).optional(),
    total_quantity: z.number().int().min(1).nullable().optional(),
    branch_limits: z.array(z.object({ branch_id: Uuid, quantity: z.number().int().min(1).nullable().optional(),
                     total_limit: z.number().int().positive().nullable().optional(),
                     daily_limit: z.number().int().positive().nullable().optional() })).optional(),
    end_now: z.boolean().optional(),
    // Go to review (current version stays live)
    title: z.string().min(5).max(60).optional(), description: z.string().min(20).max(500).optional(),
    image_url: z.string().url().optional(), terms: z.string().max(1000).optional(),
    category_id: Uuid.optional(), audience: Audience.optional(), age_18_plus: z.boolean().optional(),
    check_method: CheckMethod.optional(), allow_swipe: z.boolean().optional(),
    till_code: z.string().min(3).max(30).optional(), reveal_only_at_branch: z.boolean().optional(),
    url: z.string().url().optional(),
  }),
});
export const LiveEditRes = z.object({ status: ContentStatus,
  applied: z.array(z.string()), pending_review: z.array(z.string()) });
```

| Rule | Detail |
|---|---|
| Instant fields | Dates, limits, valid times, frequency, cooldown, quantities, branch limits, "End now". Raising a quantity re-opens a sold-out branch or offer |
| Review fields | Text, image, terms, category, audience, 18+, check method, codes, URL → stored in `pending_changes`. The current version stays live until approved (BP-39) |
| Checks | `below_redeemed` (quantity below what's already used), `ends_in_past`, `ends_before_start`, `not_allowed` (staff device, or a branch outside scope), `not_found` (not visible to the caller), `not_live`, `version_conflict` (409, `details.current_version`), `field_not_editable`, `not_at_branch`, `no_changes`, `validation_failed` (including `total_quantity: shared_only` on a per-branch offer) |
| Changing to method C on a Students-only offer | Allowed. The portal shows the sharing warning **before** sending (BP-99) |
| Side effects | Instant: content version, web revalidation, `stock` broadcast if counts changed. Review: admin queue broadcast |
| Idempotency | Required |

Links: F10 · BP-39, 40.

---

### 9.14 Reports and the Issues inbox

#### `report-create` (Edge Function → `create_report`), student side
```ts
export const ReportCreateReq = z.object({
  reason: z.enum(["store_refused","not_as_described","closed_or_moved","wrong_info",
                  "inappropriate","staff_behaviour","other"]),
  offer_id: Uuid.optional(), branch_id: Uuid.optional(), redemption_id: Uuid.optional(),
  business_id: Uuid.optional(),
  comment: z.string().trim().max(500).optional(),
  photo_path: z.string().max(200).optional(),       // from a signed upload to case-attachments
  context: z.object({ app_version: z.string(), last_error_code: z.string().optional(),
                      screen: z.string().max(40) }).partial().default({}),
});
export const ReportCreateRes = z.object({ case_id: Uuid, attached: z.boolean(),
                                           priority: z.enum(["high", "normal"]) });
```
"Store wouldn't accept this" = `reason: "store_refused"` with offer and branch filled in → **high priority**. Coordinates are stripped from `context` on the server. Same offer and branch within 24 h → added to the existing case. Rate limit 10 per day per user. Idempotent. Student reads: RPC **`get_my_reports(p_cursor?, p_limit?)`** (built in Stage G, STU-60) returns the caller's own reports as `MyReport` items (`@stuco/core` `schemas/cases.ts`: reason, comment, `has_photo`, offer, business and branch names, a student-facing status, outcome, last STUCO reply and `can_reply`) with the standard cursor; plus `case_messages` (`visible_to in (student, both)`); reply with RPC `case_student_reply`. Reporters can still read whole `cases` rows through RLS until the apps use `get_my_reports` (OQ-GAP-92). The photo for `photo_path` comes from `media-sign` with target `case_photo` (§9.9). Links: F08 · STU-58–60.

#### Business side
| Action | Call | Who |
|---|---|---|
| List cases | RPC `get_business_cases(p_business_id, p_status?, p_case_id?, p_cursor?, p_limit?)` (G1, built in Stage G) | Owner (all), manager with Issues permission (own branches) |
| Decisions that can be appealed | RPC `get_business_decisions(p_business_id)` (built in Stage G, BP-104) → `{ items: BusinessDecision[] }`: upheld cases, strikes and automatic pauses, each with `appeal` (`AppealInfo`: `appealable`, `can_appeal`, `decision_at`, `window_ends_at`, the latest open appeal) | Same |
| Case detail | Same RPC with `p_case_id`, plus `GET /rest/v1/case_messages?case_id=eq.X` (RLS shows `business`/`both` only) | Same |
| Reply / mark fixed | RPC `case_business_reply(p_case, p_body ≤ 2000, p_mark_fixed)` | Same |

The built shape is `BusinessCase` in `@stuco/core` `schemas/cases.ts`: the sketch below plus `business_marked_fixed_at`, `upheld`, `resolved_at`, `created_at`, `can_reply` and `appeal` (`AppealInfo`, upheld and resolved cases only), with a reporter's `first_name` nullable (null once the account is deleted).

```ts
export const BusinessCase = z.object({
  case_id: Uuid, branch_id: Uuid.nullable(), branch_name: z.string().nullable(),
  offer_id: Uuid.nullable(), offer_title: z.string().nullable(),
  reason: z.string(), priority: z.enum(["high", "normal"]), status: z.string(),
  report_count: z.number().int(),
  reporters: z.array(z.object({ first_name: z.string(), reported_at: z.string().datetime(),
                                reason: z.string(), comment: z.string().nullable() })),  // never email/phone
  business_deadline_at: z.string().datetime().nullable(),
  business_replied_at: z.string().datetime().nullable(),
  outcome: z.string().nullable(),
});
```
Report photos are **not** shown to businesses unless an admin shares them in a message. Errors: `case_closed`, `body_required`, `not_allowed`. Reminders at 24 h and 44 h, escalation at 48 h are cron jobs (Part 3) and **run at launch** (BP-45 IN; `private.job_case_deadlines`, `0015`, delivered by `notify`). The **Issues inbox is IN in the Business app** too (BA-22): `get_business_cases` is built in Stage G. Upheld cases, strikes and automatic pauses carry an **"Appeal this decision"** link to `appeal-submit` (or a pre-filled support form, category Appeal) that shows the 14-day window (BP-104, D47; Appendix A9); the data for the link is `appeal` on each case and `get_business_decisions`. Escalation at 48 h also writes an audit row and emails the admins (`admin.case_escalated`, `0022`). Links: F08 · BP-44, 45, 104 · BA-22.

---

### 9.15 Analytics

#### RPC `business_stats(p_business, p_from, p_to, p_branch?)` [2]
| Section | Contents |
|---|---|
| `redemptions` | confirmed (swipe and scans), location unconfirmed, code reveals, online clicks, by method, daily series |
| `people` | unique students, first-time, repeat (2+ in 30 days), followers, saves. **Any count from 1 to 9 is returned as `null`** (privacy, F23). Small-group hiding applies to **people-counts only**; redemption and stamp totals are always shown (D68, OQ-DEC-04 closed) |
| `views` | Sum of hourly-deduplicated views (estimate) |
| `punch_cards` | Stamps given, rewards redeemed, active cards (owners only) |
| `offers[]` | Per offer: redemptions, left, per-branch left and time to sell out |

| | |
|---|---|
| **Who** | Owner (all branches), manager with stats permission (own branches only; online redemptions hidden because they have no branch) |
| **Range** | Max 400 days (`invalid_range`) |
| **App presets** | Business app Stats tab calls it three times in parallel: today (branch local midnight), last 7 days, last 30 days |
| **Caching** | TanStack Query `staleTime` 5 min |
| **P2** | CSV export (BP-54) and audience breakdown (BP-53) |

Links: F23 · BP-49–51 · BA-23.

#### Business inbox
Business users read their in-app inbox from `notifications` (RLS: own rows) with `business_id` filtering. Covered with the notifications core in Part 3 §13.
