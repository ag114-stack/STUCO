# API and Edge Functions specification — Part 2 (redemption, punch cards, business)

> Source: STUCO API & Edge Functions Specification v1.0, Part 2 of 3, imported in Stage E (2026-12-07) from `_import/`. Chat-tool footers and the "Say \"continue\"" prompts in the parts table removed; content otherwise as supplied.
> **Precedence:** this part was written before the Stage C decisions (D01–D62 + D38a) and before migrations 0017–0020.
> Where it disagrees with [product-decisions.md](../decisions/product-decisions.md) or `supabase/migrations/`, those win;
> known differences are logged in [open-questions.md](../decisions/open-questions.md).
> **Stage F amendments (2026-12-08, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):** §8.4 (Loyalty wrapper), §9.5 (`team.invite`, invite token format, the built `claim_business` errors), §9.6 (`branch-create`: client place ids, SQL idempotency). Deviations still open are in open-questions.md §6, "Stage F".
> **Founder decisions (2026-12-08, [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)):** §7.0–§7.2 (redemption methods `swipe` / `staff_scan` / `both` / `code`, D11), §7.6 (broadcasts from the Edge Function), §9.1, §9.3, §9.5–§9.8 (SQL error codes, no aliases; manager role IN; acting owner, join brand and handover P1b; WhatsApp claim channel; admin `branch-create`), §9.10 (pause, resume and end by role), §9.12 (per-branch limits), §9.14 (Issues inbox in the Business app) and §9.15 (small-group hiding) are amended. [`docs/decisions/2026-12-08-founder-decisions.md`](../decisions/2026-12-08-founder-decisions.md) wins where they disagree; the Bath Lite tier of every endpoint is in [bath-lite-scope.md](../product/bath-lite-scope.md) v2.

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

**Status (2026-12-08):** G3, G4, G6, G7 and G8 are built (`0017`, `0021`). G1 (`get_business_cases`), G2 (`get_device_today`) and G5 (`duplicate_offer`) are scheduled for Stage G with `set_template_paused`, the page loaders and the student device revoke RPC (founder decisions §4 and §6; OQ-GAP-37 closed). The Business app Issues inbox (BA-22) and "My reports" (STU-60) are IN at launch, so G1 is a launch dependency.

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

**Mapping to the schema today** (the full table and the open points are in [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md) and OQ-GAP-82): `both` is stored as `check_method = 'swipe'` with `allow_swipe = true` (the current default, which already accepts swipes and staff scans); `staff_scan` is `check_method = 'offer_scan'` (or `swipe` with `allow_swipe = false`); `code` is `till_code` in store, or `online_link` / `online_code` online (`unique_code` is P2). `0022` adds `both` as the default and the `staff_scan`-only refusal; until then SQL refuses that swipe with `swipe_disabled`. Whether a `swipe`-only offer refuses staff scans is open (OQ-GAP-82): today `redeem_offer` rule R1 accepts a scan on any `swipe` or `offer_scan` offer.

| Method | Endpoint | Student does | Counts when |
|---|---|---|---|
| **A** swipe (`swipe`, `both`) | `redeem-swipe` | Swipes at the branch | Server confirms (geofence passes or unconfirmed-location allowed) |
| **B** offer QR (`staff_scan`, `both`) | `scan` → `scan-action` (`redeem`) | Shows Offer QR | Staff tap Confirm |
| ID QR or typed member code (`staff_scan`, `both`) | `scan` → `scan-action` (`redeem`) | Shows ID QR, or reads out `K7P4Q-42X` | Staff pick the offer and confirm |
| **C** till code (`code`) | `reveal-code` | Taps "Show code" | Code revealed (re-showing in the same window doesn't count again) |
| Online code | `reveal-code` (no branch) | Taps "Get code" | Code revealed |
| Online link / affiliate | `affiliate-click` | Taps "Go to site" | Link opened (click recorded) |

**Every path ends in `redeem_offer`** (service-only SQL function) [2]. It checks audience, tier, age, status, timing, valid times, frequency, cooldown, overall, per-branch and daily limits, and first-N quantity, with row locks in a fixed order. The Edge Functions only add what SQL can't do: authenticate the device, check location, decrypt QR secrets, and broadcast. Per-branch limits (total and daily, BP-32) are IN at launch and enforced in `redeem_offer`; `0022` adds any check still missing there.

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
8. Broadcast `stock:offer:{id}` (if limited) **from the Edge Function after the RPC returns**, never from SQL (D75). Partner earning #2 happens inside `redeem_offer` on the student's first ever redemption.

| | |
|---|---|
| **Errors** | All §2.5 codes, plus `location_stale`, `too_far`, `location_unconfirmed`, `swipe_disabled` (becomes `swipe_not_allowed` for a `staff_scan`-only offer in `0022`, D74; OQ-GAP-82), `device_revoked`, `account_inactive` |
| **Refusal UX** | For `too_far` / `location_unconfirmed`, `details.fallback = "offer_qr"` so the app offers "Ask staff to scan your offer QR" (method B fallback, rule R1 [2]). For `swipe_not_allowed` the app shows the Offer QR and ID QR straight away |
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
| **Side effects** | As in `redeem_offer` / `add_stamps` / `redeem_reward`. Broadcasts `wallet:user:{id}` (`redemption_confirmed`, `stamp_added`, `reward_redeemed`) from the Edge Function after the RPC returns (D75), so the student's phone updates instantly |
| **Training mode (BA-18, IN)** | Staff training mode uses a test QR that is never counted: no `redemptions` or `stamps` row, no counters, no partner earning. Built in Stage G |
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
| **Affiliate source** | Offer must be live and in date. Students-only → verified only. Generate `click_id = "stc_" + 20 base32 chars` (no personal data). Insert `affiliate_clicks (click_id, offer, user, city, platform)`. Build URL by replacing `{click_id}` (and `{dest}` if present) in `url_template` |
| **Business source** | `redeem_offer(p_user, offer, null, 'online_click', idem)` (frequency and limits apply). Return the offer's `url` |
| **Errors** | `not_found`, `ended`, `tier_locked`, §2.5 codes (business source) |
| **Side effects** | Click row or redemption row. Matched to commission later by `affiliate-import` (Part 3) |
| **Idempotency** | Required (a retry returns the same `click_id`) |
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
| **SQL** | `undo_action(p_action_id, p_actor, p_device)` (rewritten in 0016) [2] |
| **Errors** | `undo_window_passed`, `not_allowed`, `cannot_undo_reveal`, `reward_already_redeemed`, `undo_after_newer_stamps`, `not_found` |
| **Side effects** | Stamps: marked reversed, empty overflow card removed (audited), card recounted. Redemption: `private.reverse_redemption()` gives the unit back, re-opens sold-out offers, withdraws the unpaid partner half if it was the first ever redemption. Broadcasts to `wallet:user:{id}` and `stock:offer:{id}` |
| **Idempotency** | Required. Undoing twice returns `replayed: true` |
| **Rate limit** | 60 per minute per scanner |

---

### 7.6 Realtime events from redemption

| Channel | Event | Payload | Consumer |
|---|---|---|---|
| `stock:offer:{offerId}` (public) | `stock` | `{ branch_id, left_shared, left_branch }` (at most 1 per second) | Deal page "X left" |
| `stock:offer:{offerId}` | `status` | `{ status }` | Countdown → live, sold out |
| `wallet:user:{uid}` (private) | `redemption_confirmed` | `RedemptionResult` | Student shows the confirmation screen after a method B scan |
| `biz:{businessId}` (private) | `offer_sold_out`, `offer_status_changed` | `{ id, status, branch_id? }` | Business app Offers tab |

**Decided (D75, 2026-12-08; OQ-ARCH-02 closed):** these broadcasts are sent **from the Edge Function after the RPC returns, never from SQL**, so a rolled-back transaction can never announce a redemption.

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
| **Privacy** | The business identifies the student by scanning or by the member code they show. **There's no student search** for businesses |
| **Errors** | `reason_required`, `invalid_delta`, `cannot_remove` (removals only from the active card), `not_allowed`, `not_found` |
| **Side effects** | `stamps` rows with `kind = correction_add/remove` and `reason`, card recount, audit log entry `stamps.correct`, broadcast to the student |
| **Idempotency** | Required |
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
| **Caller / auth** | Signed-in business user (sign-up, branch creation) |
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
| **Cost control** | One `session_token` per search session. Field masks limited to the fields above. Results cached per `place_id` within what Google's terms allow ⚠️ verify caching and storage terms [1] |
| **Errors** | `places_unavailable` (the app falls back to manual entry), `rate_limited` |
| **Rate limit** | 60 per hour per user |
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

**Bath Lite (scope v2, 2026-12-08):** `claim_business` (built) and `manager` (Stage G, with `team-remove`) are **IN**. `owner_handover`, the acting-owner path and join brand are **P1b**, flag off (BP-96, BP-97, BP-98, ADM-72). **Join brand is not an invite kind in SQL:** it is a request and decide pair, `svc_request_join_brand` (raises `request_pending`) and `svc_decide_join_brand`; the `join_brand` row below describes the product flow (OQ-GAP-35 closed). **Claim link host (D64):** `https://stuco.app/business/claim/{token}` (`{WEB_URL}/business/claim/{token}`, web route `/business/claim/[token]`); `business.stuco.app` short links redirect to it (OQ-GAP-73 closed).

| Kind | Created by | Accepted by | Expiry | Result |
|---|---|---|---|---|
| `claim_business` | Admin (profile created for the business, ADM-26) | The real owner | 14 days | Becomes owner, `owner_confirmed = true`, business live if already approved |
| `manager` (IN) | Owner | Invitee | 7 days | Manager with chosen branches (D63: content, branch profile, issues, stats and staff devices for those branches only) |
| `owner_handover` (P1b) | Acting owner | Real owner | 14 days | Ownership moves. Acting owner becomes manager of their branch (F37 B) |
| `join_brand` (P1b; request/decide pair, not an invite) | New branch's manager (request) | **An owner approves** | 7 days, then admin decides | Branch added under the brand, requester becomes manager (F37 C) |

#### `invite-send` (Edge Function)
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
| **Errors** | `forbidden`, `mfa_required` (admin without `aal2`), `feature_disabled` (`owner_handover` and `join_brand`: P1b; `manager` until it is built in Stage G), `owner_not_confirmed`, `already_claimed` (`claim_business`: the business already has an accepted owner; 409 once §2.10 lands), `mismatched_business` (`svc_create_invite`: a branch from another business), `invalid_kind`, `not_found` (`claim_business`: the business is missing or closed), `validation_failed`, `rate_limited`. An open invite of the same kind for the same email is **not** a `conflict`: it is revoked and replaced by the new one (a re-send; `svc_create_invite`, `0021`) |
| **Side effects** | Invite row, essential email (`team.invite`, via `notify`; the seeded and used type name, `0017`). The invite token travels in the message payload for the link and is blanked once the message is final (`0021`). `join_brand` also notifies every owner of the target business (inbox + email). Stage F built the admin-only `claim_business` kind; Stage G adds `manager` (scope v2, OQ-SCOPE-16 closed). **WhatsApp channel (D64):** `0022` records the invite channel (`email` / `whatsapp_link`) |
| **Idempotency** | Required |
| **Rate limit** | 20 per hour per business |

#### `invite-accept` (Edge Function)
`{ token }` (48 lower-case hex characters, from `private.random_token(24)`; was `string(43)`) → `{ kind, business_id, role, branch_ids }`. Caller must be signed in, and the email must match the invite. **Exception (D64, OQ-GAP-58 closed):** a `claim_business` invite sent as a `whatsapp_link` may be accepted with a different email; the claim is then flagged for the admin ownership check (ADM-27). Until `0022` records the channel, SQL refuses every mismatch. Errors (the SQL codes, unaliased, D74): `invite_invalid`, `invite_expired`, `invite_email_mismatch`, `invite_used`, `already_claimed`, `already_member`, `invalid_kind`. Single use. Audit logged. Links: BP-13, 25, 98.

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
| **Create** | `branch-create` (Edge Function) | Owner; **admins** (`super_admin`, `sales`, aal2) once `svc_add_branch` accepts admin callers in `0022` (D65, OQ-GAP-60) | Plan limit: Free = 1 location (`plan_limit_locations`, the SQL code, D74). A branch without coordinates → `location_required` today, `branch_location_required` once §2.10 lands (OQ-GAP-33). Google place dedupe (`duplicate_place`, with no business id): a client `google_place_id` is used only to refuse a place a live branch already has and is never stored, so every owner-added branch gets the admin address check (BP-07) until `places-proxy` resolves place ids (Stage F review). Slug unique per business. Status `pending`. Idempotent in SQL too: `svc_add_branch` takes a hash of the caller and Idempotency-Key (`branches.client_ref`) and returns the branch already created for it, so a retry can never create or bill a second branch. Founding Partner: extra-location price change goes through Stripe (Part 3 §10.4). Returns 201 with **`billing_pending`** in the body: a Stripe failure never blocks the branch, which stays flagged for the admin queue (OQ-GAP-77). Mid-term location billing is **P1b** in scope v2 (BP-106); whether the built Year 1 charge stays live at launch is OQ-SCOPE-24 |
| Edit hours, phone, banner, Instagram, short description | `PATCH /rest/v1/branches?id=eq.X` | Owner, or manager with content permission for that branch | RLS `branches_manage_update` |
| Edit name, address, map location | Same PATCH | **Owner only** (trigger `branch_owner_fields`) | Address changes → `address_verified = false` and an admin check |
| Change radius | Admin only (`ADM-71`) | Admin | 10–50 m. Protected column |
| **Deactivate / reactivate** | `branch-set-status` (Edge Function, new; Stage G) `{ branch_id, active }` | Owner | Offers that only cover this branch are paused. Staff devices on it are revoked. Students' stamps are kept. At launch an admin also uses deactivation instead of a move or merge: deactivate the duplicate and recreate it under the right business (history loss accepted; no manual SQL merges in production; Flow 22, ADM-70 P1b) |

```ts
export const BranchCreateReq = z.object({ business_id: Uuid, branch: BranchInput,
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60).optional() });
export const BranchCreateRes = z.object({ branch_id: Uuid, slug: z.string(), status: z.literal("pending"),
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
| Remove member | `team-remove` (Edge Function, new; **IN**, Stage G; Appendix A3) `{ team_member_id }` | Owner | Sets `removed_at`. Access ends immediately (helpers read tables). Their content stays and belongs to the business. Can't remove the last owner (`last_owner`) |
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
| **Caller** | Owner, or manager with the devices permission for that branch |
| **Rules** | Nonce = 32 random bytes, **expires in 60 s, single use** (D10). The app requests a new one every 55 s while the screen is open. Free plan: 1 staff device per business (`plan_limit_devices`, raised when the link is claimed) |
| **Refresh (built; OQ-GAP-70 closed)** | Each refresh sends its **own** Idempotency-Key and `refresh_of` (the opening's first key). A refresh skips the per-business count only within the refresh cap of **13 per 10-minute opening** (confirmed, D76) |
| **Errors** | `not_allowed`, `rate_limited` |
| **Rate limit** | 10 per hour per business; refreshes 13 per 10-minute screen opening (`refresh_of`, D76) |

#### `device-link-claim` (Edge Function)
`{ nonce }` → `{ staff_device_id, business_id, branch_id, branch_name, business_name }`. Caller: **anonymous** session created with CAPTCHA on the new phone. Locks the token, checks it's unused and unexpired, and that the creator still has permission. Inserts `staff_devices`, marks the token used. The phone then calls `auth.refreshSession()` so the `stuco.staff` claim appears and the app opens staff mode. Errors (the SQL codes, unaliased, D74; OQ-GAP-35 closed): `link_expired` (unknown, used or expired code), `already_linked` (409 once §2.10 lands), `plan_limit_devices` (Free plan), `not_allowed`. Idempotent. Links: BA-02.

#### `device-revoke` (Edge Function)
`{ staff_device_id }`. Owner, or manager (devices permission). Sets `revoked_at`, broadcasts `device:{id}` `revoked`, and **deletes the anonymous auth user** so its refresh token stops working. Audit logged. An unknown device id and a caller outside the business both get **404 `not_found`**, so nobody can probe for device ids (confirmed, OQ-GAP-74). Links: BA-03.

**Clean-up:** unused anonymous staff-device users are removed weekly by `cron-dispatch` (Stage G; OQ-GAP-11 closed).

#### Reads
| Call | Purpose |
|---|---|
| `GET /rest/v1/staff_devices?branch_id=eq.X&revoked_at=is.null` | Device list (RLS: managers of the branch) |
| RPC `get_device_today()` (new G2) | Staff "Today" screen: time, offer or stamps, student **first name only**, method, reversed flag. Own device, current branch local day |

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

**Shortcuts:** RPC `duplicate_offer(p_offer_id, p_branch_ids)` (new G5) → new draft copying content and settings, reset counters, status `draft`. Used for "Run this again" and "Copy to other branches" (only branches in scope). Links: BP-91.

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
| Pause / resume | RPC `set_offer_paused(p_offer, p_paused)` | Can't resume a STUCO or system pause (`paused_by_stuco`). Also in the Business app (BA-20, IN): owner any branch, manager own branches, staff never. Punch card templates: `set_template_paused` (Stage G) |
| Versions | `GET /rest/v1/offer_versions?offer_id=eq.X&order=version.desc` | Business members of that business (RLS on `content_versions`). Shows before/after for "STUCO improved your offer" |
| Edits by STUCO | Inbox message `content.edited_by_stuco` (major: immediately, minor: daily digest) | §13 in Part 3 |

**Concurrency:** the edit form keeps the loaded `version`. PostgREST updates send `If-Match`-style filtering: `PATCH …?id=eq.X&version=eq.{v}`. **Zero rows updated → `version_conflict`** (*"Edited by someone else a moment ago"*). Links: F10, F18 · BP-26–43, 81.

---

### 9.13 Live edit rules: `offer-live-edit` (Edge Function → `submit_live_edit`)

The Edge wrapper exists only so it can call `revalidate-web` afterwards, because instant edits change public pages.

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
| Checks | `below_redeemed` (quantity below what's already used), `ends_in_past`, `not_allowed` (branch outside scope), `version_conflict` |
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
"Store wouldn't accept this" = `reason: "store_refused"` with offer and branch filled in → **high priority**. Coordinates are stripped from `context` on the server. Same offer and branch within 24 h → added to the existing case. Rate limit 10 per day per user. Idempotent. Student reads: `GET /rest/v1/cases` (RLS: own reports) and `case_messages` (`visible_to in (student, both)`), reply with RPC `case_student_reply`. **"My reports" (STU-60) is IN** at launch (Stage G data). Links: F08 · STU-58–60.

#### Business side
| Action | Call | Who |
|---|---|---|
| List cases | RPC `get_business_cases(p_business_id, p_status?, cursor)` (new G1) | Owner (all), manager with Issues permission (own branches) |
| Case detail | Same RPC with `p_case_id`, plus `GET /rest/v1/case_messages?case_id=eq.X` (RLS shows `business`/`both` only) | Same |
| Reply / mark fixed | RPC `case_business_reply(p_case, p_body ≤ 2000, p_mark_fixed)` | Same |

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
Report photos are **not** shown to businesses unless an admin shares them in a message. Errors: `case_closed`, `body_required`, `not_allowed`. Reminders at 24 h and 44 h, escalation at 48 h are cron jobs (Part 3) and **run at launch** (BP-45 IN; `private.job_case_deadlines`, `0015`, delivered by `notify`). The **Issues inbox is IN in the Business app** too (BA-22): `get_business_cases` is built in Stage G. Upheld cases, strikes and automatic pauses carry an **"Appeal this decision"** link to `appeal-submit` (or a pre-filled support form, category Appeal) that shows the 14-day window (BP-104, D47; Appendix A9). Links: F08 · BP-44, 45, 104 · BA-22.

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
