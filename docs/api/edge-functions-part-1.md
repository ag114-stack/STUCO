# API and Edge Functions specification — Part 1 (conventions, errors, shared schemas, auth, discovery, QR)

> Source: STUCO API & Edge Functions Specification v1.0, Part 1 of 3, imported in Stage E (2026-12-07) from `_import/`. Chat-tool footers and the "Say \"continue\"" prompts in the parts table removed; content otherwise as supplied.
> **Precedence:** this part was written before the Stage C decisions (D01–D62 + D38a) and before migrations 0017–0020.
> Where it disagrees with [product-decisions.md](../decisions/product-decisions.md) or `supabase/migrations/`, those win;
> known differences are logged in [open-questions.md](../decisions/open-questions.md).
> **Stage F amendments (2026-12-08, [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):** §1.6 (idempotency exceptions, in-flight claims), §1.10 (scan counters, provisional rows, counting after the replay), §4.5, §4.7, §4.9, §6.2 and §6.3 now describe the built Edge Functions and `0021_api_support.sql`.
> **Founder decisions (2026-12-08, [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md); D74–D76):** §1.1, §1.2, §1.5, §1.6, §1.8, §1.10–§1.12, §2 (the decided codes and the SQL codes added to §2.1–§2.9; §2.10 records what moved), §4.2, §4.9 and §6.3 are amended. [`docs/decisions/2026-12-08-founder-decisions.md`](../decisions/2026-12-08-founder-decisions.md) wins over this part where they disagree. The catalogue changes landed in §2.1–§2.9 and `packages/core/src/constants/errors.ts` together in Stage G (OQ-GAP-83 closed).

> **Stage G (2026-12-09, migration `0022`):** §0 A7, §1.1, §1.5, §1.6, §1.11, §1.12, §4.2, §4.8, §4.9, §5.6 and §6.3 now describe the built Stage G functions and `0022_stage_g_support.sql`. Every Stage G function is registered with `verify_jwt: false` and verifies its caller inside the function (§1.2). Where code and an earlier spec row differ, the built behaviour is described and the difference is logged in [open-questions.md](../decisions/open-questions.md).

**For:** the developer · **Based on:** Feature Spec v3.0, PRQ v10, Technical Architecture v1.0 (§6.4 function list) and the P1 database design (migrations 0001–0016, RPC names from 0013a/0013b/0016) [1][2]
**Status:** draft for developer review

| Part | Sections | Status |
|---|---|---|
| **1** | **§0–6:** conventions, error catalogue, shared schemas, auth helpers, discovery, QR | **This reply** |
| 2 | §7–9: redemption, punch cards, business (sign-up, Places, claim, join, handover, branches, team, devices, Quick Create, offers, live edits, Issues, analytics) | [Part 2](edge-functions-part-2.md) |
| 3 | §10–15: billing and Stripe webhooks, admin, partner, notifications core, outbound webhooks (P2), OpenAPI 3.1 skeleton, gaps against the DB design, checklist | [Part 3](edge-functions-part-3.md) |

> ⚠️ **Verify** marks anything that depends on current Supabase, Stripe or Apple/Google behaviour. Check those against the official docs before relying on them.

---

## 0. Decisions I made while writing this (please check)

| # | Decision | Why |
|---|---|---|
| A1 | **Three call types:** direct table reads (PostgREST), RPCs (Postgres functions), and Edge Functions. Each endpoint below says which it is | This matches the architecture's "who talks to what" rule [1] |
| A2 | Edge Functions that call user-callable RPCs **pass the user's JWT through**, so `auth.uid()` and RLS still apply. Only `svc_*` and the redemption/stamp RPCs run as the service role | The checks stay in SQL and aren't copied into TypeScript |
| A3 | **The Offer QR has no "issue" endpoint.** The phone builds it offline from the device secret (`packages/core/qr`). The server only checks it at scan time | That's how offline works (D10). It matches §8.1 of the architecture |
| A4 | **One error format** across RPCs and Edge Functions. SQL raises `P0001` with a code, and the Edge layer maps it to HTTP status + user message (§2) | The apps only need one error handler |
| A5 | **Versioning by header** (`X-Stuco-Api: 2026-05`) for internal calls. Hard breaks use `app_config.min_supported_version`. URL versioning (`/v1`) only for the P2 Brand API | One team ships all the clients, so a URL version adds nothing internally |
| A6 | Search keeps offset paging inside the SQL, **wrapped in the standard opaque cursor**, so clients see one pagination style | The DB function already uses offsets [2] |
| A7 | I've added **seven small RPCs/functions** the DB design doesn't have yet (page loaders, Loyalty toggle, self-service device revoke, deletion cancel). They're listed in Part 3 §14 as migration `0017` | Each saves round trips or fills a gap I found |

**Status (2026-12-08).** A1–A6 are the contract the Stage E–F code is built to. A7: the Loyalty toggle and deletion cancel are built (`0017`, `0021`); the page loaders and the student device revoke RPC are built in Stage G (`0022`; OQ-GAP-37). The founder decisions of 2026-12-08 add the conventions in §1.5, §1.6, §1.8 and §1.10 (D75, D76) and the catalogue changes in §2.1–§2.9 (D74; summary in §2.10).

---

## 1. Conventions

### 1.1 Call types and base URLs

| Type | Path | Used for |
|---|---|---|
| **Table/view read** | `GET {SUPABASE_URL}/rest/v1/{table}?select=…` | Simple reads covered by RLS (own profile, favourites, public views) |
| **Table write** | `POST/PATCH/DELETE {SUPABASE_URL}/rest/v1/{table}` | Only where an RLS write policy exists (profile fields, favourites, follows, drafts). Protected columns are blocked by a trigger |
| **RPC** | `POST {SUPABASE_URL}/rest/v1/rpc/{function}` | Computed reads and user-level workflow actions |
| **Edge Function** | `POST {SUPABASE_URL}/functions/v1/{name}` (GET where noted) | Secrets, money, QR, redemptions, stamps, uploads, anything touching several systems |
| **Inbound webhook** | `POST {SUPABASE_URL}/functions/v1/stripe-webhook`, `…/resend-webhook` | Stripe (signature on the raw body) and Resend (Svix signature on the raw body, Stage G) |
| **Cron → function** | pg_net → `cron-dispatch`, `notify` with `x-cron-secret` | Never called by clients. `revalidate-web` (Stage G) is internal too, behind `x-revalidate-secret` |
| **Brand API (P2)** | `https://api.stuco.app/v1/…` | Public, key-authenticated (§15) |

| Environment | Supabase project | Web |
|---|---|---|
| Local | `http://127.0.0.1:54321` | `localhost:3000` |
| Staging | `stuco-staging` (London) | `staging.stuco.app` |
| Production | `stuco-prod` (London) | `stuco.app`, `admin.stuco.app` |

**Environments (D70).** Beta runs on the separate **staging** project with Stripe in test mode. **Production** goes live before launch with Bath in `pre_launch`, for business onboarding, claim invites and live Founding Partner payments; there is no student sign-up in production until Bath is Live. The admin web app runs on its own host (`admin.stuco.app`).

### 1.2 Authentication

| Caller | How they authenticate | What the server checks |
|---|---|---|
| **Guest (anon)** | Publishable/anon key only | Only `v_public_*` views and the public RPCs (`compute_feed`, `search_offers`, `nearby_branches`, `map_branches`, `record_offer_view`) |
| **Student / Member** | Supabase session JWT (Apple, Google or email OTP) | Profile row exists and `status = 'active'` |
| **Owner / Manager** | Supabase session JWT (Google, Apple or email + password) | Active `team_members` row. Branch scope from `managed_branch_ids()` |
| **Staff device** | Anonymous Supabase session, linked via `device-link-claim` | Active `staff_devices` row (`private.staff_device_id()`). Staff mode is **scan only**: scan, stamp, today's activity, training mode and help; never pause, edit or billing (D63) |
| **Admin** | Session JWT with **`aal = 'aal2'`** (TOTP done) | `private.is_admin(roles)`. Without MFA every admin call returns `mfa_required`. Admin sessions last at most **12 h**, enforced in the web middleware from the token's `iat` (D75, OQ-ARCH-09) |
| **Partner** | Session JWT | `partner_users` row |
| **Service** | Service-role key (Edge Functions, cron only) | Never shipped in any app |

**Rule:** the `stuco` claim in the token is only used for routing and UX. **Every permission check reads the tables** (ADR-006) [1].

**Gateway JWT check (Stage G).** Every Stage G Edge Function is registered in `supabase/config.jsonc` with `verify_jwt: false`, for compatibility with the new publishable and secret API keys, which are not JWTs. The function verifies its caller itself: `requireUser` or `requireAdmin` (`auth.getUser`, plus the `admin_users` row and `aal2`), `optionalUser` plus CAPTCHA for guests (`waitlist-join`), the `x-revalidate-secret` shared secret (`revalidate-web`) or the Svix signature (`resend-webhook`). Stage F functions keep their existing setting ([functions README](../../supabase/functions/README.md)).

### 1.3 Standard headers

| Header | Required on | Notes |
|---|---|---|
| `Authorization: Bearer <jwt>` | All authenticated calls | |
| `apikey: <publishable key>` | All Supabase calls | Added by supabase-js |
| `X-Request-Id` | All (client generates a UUID if missing; Edge Function generates one otherwise) | Returned in every response and every log line |
| `Idempotency-Key` | **Every state-changing Edge Function** (§1.6) | UUID v4, 16–128 chars |
| `X-Stuco-Client` | All app calls | `student-ios/1.0.3`, `business-android/1.0.0`, `web/2026.05.1` |
| `X-Stuco-Api` | All Edge Function calls | `2026-05` for v1.0 (§1.4) |
| `X-Stuco-Installation` | `device-register`, `redeem-swipe`, `reveal-code`, `affiliate-click`; guest endpoints (`waitlist-join`) | Installation ID from secure storage (never a hardware ID). On guest endpoints it also scopes the `Idempotency-Key`; the web sends a session ID in the same header (D75, §1.6) |

### 1.4 Versioning

| Rule | Detail |
|---|---|
| Header version | `X-Stuco-Api: YYYY-MM`. Missing header = oldest supported version |
| **Additive changes** (new optional fields, new endpoints, new error codes) | No version bump. **Clients must ignore unknown fields and treat unknown error codes as `internal_error` with the server's message** |
| **Breaking changes** | New header version. Old one supported for **at least 90 days** or until `min_supported_version` excludes all old apps |
| Forced upgrade | Server returns **426 `upgrade_required`** when the client version is below `app_config.min_supported_version`. The app shows the blocking screen (INF-32) |
| Database RPC changes | Never rename a parameter in place. Add `_v2` and keep the old one until no supported client calls it |
| Brand API (P2) | URL version `/v1`. Deprecation via `Sunset` header plus 6 months' notice |

### 1.5 Response format and HTTP status

**Success (Edge Functions):**
```json
{ "data": { }, "meta": { "request_id": "8b1f…", "server_time": "2027-09-20T11:02:07.412Z" } }
```
RPCs return their JSON directly (PostgREST format). `packages/api` wraps both into the same TypeScript `Result<T>`.

**Replayed error (Stage G):** a stored 4xx replays with its stored status and the same envelope plus a top-level `meta`:
```json
{ "error": { "code": "sold_out", "message": "All gone", "details": null, "request_id": "8b1f…", "retry_after": null },
  "meta": { "request_id": "8b1f…", "server_time": "2027-09-20T11:02:07.412Z", "replayed": true } }
```

**Error (everywhere):**
```json
{
  "error": {
    "code": "cooldown",
    "message": "Available again in 4 min",
    "details": { "available_again_at": "2027-09-20T11:06:00Z" },
    "request_id": "8b1f…",
    "retry_after": null
  }
}
```

| HTTP | Used for |
|---|---|
| 200 | Success. An **idempotent replay keeps the stored status** (a stored 201 replays as 201; a stored 4xx keeps its status) and adds `meta.replayed = true` (D75, OQ-DEC-18 closed) |
| 201 | Created (business sign-up, offer draft) |
| 400 | Malformed request, missing `Idempotency-Key` |
| 401 | No session or expired session |
| 403 | Logged in but not allowed (`forbidden`, `mfa_required`, `feature_disabled`, `device_not_linked`, `reauth_required`; `owner_unconfirmed` with the P1b acting-owner path). `reauth_required` and `owner_unconfirmed` are refusals of an authenticated caller, so 403 rather than 422 (ADR-019 §5) |
| 404 | Not found **or not visible to you** (never reveal that something exists) |
| 409 | `version_conflict`, `idempotency_conflict`, duplicates, including `slug_taken`, `already_member`, `already_linked`, `already_claimed`, `request_pending`, `already_refunded`, `already_closed`, `university_email_in_use`, `login_email_in_use` and `referral_already_recorded` (D74) |
| 413 | `payload_too_large`: body over the size limit, by `Content-Length` or while streaming (D74) |
| 422 | Validation failed, or a **business rule** blocked it (`sold_out`, `cooldown`, `too_far` …) |
| 426 | `upgrade_required` |
| 429 | `rate_limited` with `Retry-After` |
| 500 / 502 / 503 | `internal_error`, `dependency_unavailable` (Stripe, Places, Resend down), `maintenance` |

**SQL → API mapping:** an RPC raising `P0001` with message `X` becomes API error code `X` with HTTP 422, unless the catalogue (§2) says otherwise. SQL codes pass through unaliased: Parts 2–3 use the SQL names (D74; OQ-GAP-35, OQ-GAP-36, OQ-GAP-76 closed). A Postgres RLS denial (`42501`) becomes 403 `forbidden`. Unique violations (`23505`) become 409 `conflict` unless mapped to a specific code.

### 1.6 Idempotency

| Rule | Detail |
|---|---|
| Where | Every state-changing Edge Function: redemptions, stamps, undo, reveals, device link, checkout, invites, reports, admin actions |
| Exceptions (ADR-018; Stage G) | **`device-register`**: not idempotent by design (§4.7); every call rotates the secret, and the raw secret must never sit in the 48 h store. **`cron-dispatch`, `notify`, `stripe-webhook`, `resend-webhook`**: the callers (pg_cron through `pg_net`, Stripe, Resend) cannot send the header, so they rely on SQL-level idempotency (jobs re-read state, claimed queue rows, `svc_claim_stripe_event`, `svc_claim_resend_event` on the Svix message id). **`revalidate-web`**: internal, secret-gated, and changes no STUCO state (repeatable by nature). **`media-sign`**: signs an upload and changes no server state. **`places-proxy`**: read only. **`scan`**: the key is optional (§6.3). `business-signup` `mode: "check"` only reads. `unauthenticated`, `mfa_required`, `reauth_required`, `rate_limited` and `payload_too_large` are never stored, so a retry works after signing in, stepping up or trimming the body |
| Storage | `private.idempotency_keys (key, endpoint) → status_code, response` for **48 h** [2] |
| Same key, same body | Stored response returned **with its stored status** and `meta.replayed = true` (D75), for stored errors too (§1.5). No side effects repeated: broadcasts, revalidation and analytics run only on the first answer. Timestamps are normalised to `Z` before the response is stored, so a replay matches the first answer |
| Key scope (D75, OQ-DEC-17) | The key is stored against the **caller** (student, business user or staff-device user), never a user named in the body. **Guest** endpoints (`waitlist-join`, signed-out `privacy-complaint-submit`; built in Stage G) scope it by the installation or session ID header (`X-Stuco-Installation`, when it matches `[A-Za-z0-9._:-]{8,128}`), falling back to the salted IP hash (`ipHash`): the scope is an HMAC of that value under `RATE_LIMIT_IP_SALT`, and the stored key is `g1.` + SHA-256 of the scope and the client key, with `user_id = null`. Two guests sending the same key both run, and a raw installation id or IP is never stored. The body-hash check stays. Webhooks keep `user_id = null` and SQL-level idempotency |
| Same key, different body | **409 `idempotency_conflict`** (compare a SHA-256 of the normalised body) |
| In-flight duplicate | The key is **claimed before the action runs** (`svc_idempotency_claim`, `0021` §20B; ADR-018 rule 10), so the action never runs twice in parallel for one key. A same-key, same-body request that finds the claim pending waits (up to 8 s) for the first request's stored result and replays it; still pending after that → **409 `idempotency_conflict`** with `details.in_progress = true` and `Retry-After`, never stored: retry with the **same** key. A 5xx or a transport refusal (auth, rate limit, upgrade, maintenance) releases the claim; a claim older than 5 minutes (a crashed worker) is taken over by the next request. **Confirmed 2026-12-08 (D75, OQ-GAP-81 closed):** 8 s in-flight wait, 5 min stale claim |
| Where idempotency also lives in SQL | `redemptions.idempotency_key` (unique per `(user_id, idempotency_key)` since `0020`; a key reused for another offer → `idempotency_conflict`, `0021`), `stamps.action_id` (an action id already used on another student's or template's card → 409 `idempotency_conflict`, confirmed by D75, OQ-DEC-16), `offers.client_ref` (Quick Create, `0021`), `branches.client_ref` (branch-create, a hash of caller and key, `0021`), Stripe `event.id`. Two layers on purpose |
| Client rule | Generate the key **when the user acts** (tap/swipe), keep it across retries of that action, discard it after a final success or a final business error. `idempotency_conflict` with `details.in_progress` is not final: `invokeEdge` (`packages/api`) retries it **up to 3 times, after 1 s, 2 s and 4 s, with the same key**, then shows "Still working, check back in a moment" (D75; client change in Stage G) |

### 1.7 Pagination

| Rule | Detail |
|---|---|
| Style | **Cursor-based.** Request `cursor` (opaque string) and `limit`. Response `next_cursor` (`null` = last page) |
| Page size | Default **30**, maximum **30** (INF-11). Admin tables may ask for up to 100 |
| Cursor content | Base64url of `{ sort_key, id }` (or `{ offset }` for search, A6). **Clients must not parse it** |
| Stable sort | Always ends with `id` as a tie-breaker |
| PostgREST tables | `packages/api` turns the cursor into `?created_at=lt.X&order=created_at.desc,id.desc&limit=31` (one extra row tells us if there's a next page) |

```ts
// packages/core/schemas/common.ts
export const PageRequest = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.number().int().min(1).max(30).default(30),
});
export const page = <T extends z.ZodTypeAny>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.string().nullable() });
```

### 1.8 Data conventions

| Kind | Convention |
|---|---|
| IDs | UUID strings |
| Time | ISO 8601 UTC (`…Z`). Display in the **branch's time zone** (`branch.timezone`). RPC results serialise `timestamptz` as `+00:00`; the Edge layer normalises every timestamp to `Z` with one shared helper, so this rule is unchanged (D75, OQ-DEC-15 closed). Direct PostgREST and RPC reads can still carry `+00:00`, so the shared schemas accept offsets |
| Local dates | `YYYY-MM-DD` in the branch's zone (daily limits) |
| Money | `{ amount_minor: 9900, currency: "GBP" }`. Never floats |
| Location in | `{ lat, lng, accuracy_m, captured_at, is_mocked }`. **Raw coordinates are sent only when needed** (feed, map, swipe) and are never logged. `is_mocked` is a **fraud signal only, never a block** (D75, OQ-ARCH-03 closed) |
| Location out | Branch coordinates only. Never another user's |
| Enums | snake_case strings matching the Postgres enums [2] |
| Text | UTF-8. Trimmed on the server. Lengths match the DB check constraints |

### 1.9 Validation

- **All request bodies are validated with zod** schemas from `packages/core/schemas`. The same files are imported by the apps and by Edge Functions (Deno import map), so client and server never disagree.
- Unknown fields in requests are **stripped**, not rejected (`.strip()`), so newer apps still work with older servers.
- Validation failure → **422 `validation_failed`** with `details.fields: { path: message }`.
- **No NUL characters** (Stage G review 2): the harness rejects any body value, object key or query value containing U+0000 with 422 `validation_failed` ("Text must not contain control characters.", reported at the value's path, or at the parent's path for a key) before the idempotency claim, the rate limit and the RPC. Postgres text cannot hold U+0000, and SQLSTATE `22P05` / `22021` map to `validation_failed` as a fallback, so such input is never a 500 or a Sentry event.

### 1.10 Rate limits

Enforced in Edge Functions with `svc_hit_rate_limit(key, max, window_s)` (fixed window). Supabase Auth limits are configured separately in the dashboard (⚠️ verify the current settings names). The numbers live once in `packages/core/src/constants/rate-limits.ts`. IP keys are a salted hash (`ipHash`, keyed with `RATE_LIMIT_IP_SALT`; the address is taken `TRUSTED_PROXY_HOPS` from the right of `X-Forwarded-For`, OQ-GAP-64), never the address (ADR-018 decision G). The provisional Stage F numbers were confirmed or replaced on 2026-12-08 (**D76**, OQ-GAP-62 closed); the rows below and `rate-limits.ts` agree (drift-tested, OQ-GAP-83 closed). **Until `TRUSTED_PROXY_HOPS` is verified on staging (OQ-GAP-64), every IP limit is kept alongside the per-user and per-device limits, never instead of them** (D76).

| Action | Key | Limit |
|---|---|---|
| Email OTP send (Supabase Auth) | per email / per IP | ~5 per hour per email (dashboard setting) + CAPTCHA on web |
| `verify-uni-start` | user / IP | 5 per hour / 20 per hour |
| `verify-uni-confirm` | per verification | 5 attempts per code (D02 support) |
| `profile-bootstrap` | installation hash | 2 new accounts per 30 days (D06) |
| `device-register` | user | 10 per hour |
| `redeem-swipe` | user | 10 per minute |
| `reveal-code` | user | 10 per minute |
| `affiliate-click` | user | 30 per minute |
| `scan` | staff device / scanner user | 60 per minute |
| Backup code lookup (inside `scan`) | scanner (staff device, or business user for owner and manager phones) | 5 per minute, counted before the member code is looked up (ADR-018) |
| Backup code per student (inside `scan`) | student user id returned by the lookup, across all scanners (never the member code) | 10 per minute, counted before any suffix check (ADR-018) |
| `scan-action`, `undo` | scanner (staff device, or business user for owner and manager phones) | 60 per minute |
| `stamp-correct` (Part 2 §8.3) | user | 30 per hour |
| `student-device-revoke` (Appendix A4) | user | 20 per hour |
| `report-create` | user | 10 per day |
| `device-link-create` | business | 10 per hour |
| `branch-set-status` (Appendix A3) | business | 20 per hour |
| `team-remove` (Appendix A3) | business | 30 per hour |
| `device-link-create` refresh (`refresh_of`) | one screen opening | 13 per 10 minutes, confirmed (D76; a refresh skips the per-business count only within this cap) |
| `business-signup` | IP | 5 per hour + CAPTCHA |
| `business-signup` `mode: "check"` | IP / user (own counter) | 30 per hour / 30 per hour, confirmed (D76); anonymous callers also need CAPTCHA (OQ-GAP-71) |
| `places-proxy` | user | 60 per hour |
| `places-proxy` anonymous callers (sign-up wizard step 1) | IP | 120 per hour, on top of the per-user limit (confirmed, D82) |
| `media-sign` | user | 60 per hour |
| `stripe-checkout` | business | 10 per hour |
| `partner-apply` | IP | 3 per day + CAPTCHA |
| `appeal-submit` (Appendix A9) | user | **3 per day** (D76) |
| `privacy-complaint-submit` (Appendix A10) | user / IP | 10 per day signed in / 20 per hour signed out + CAPTCHA, confirmed (D76). **Never silently blocked:** over the limit the 429 carries the rule's `overLimitMessage` (`rate-limits.ts`): "You've sent several complaints recently. Email privacy@stuco.app instead." |
| `waitlist-join` (Appendix A11) | user / IP / installation | 20 per hour per signed-in user; guests 30 per hour per IP + CAPTCHA and, when `X-Stuco-Installation` is valid, 10 per hour per hashed installation ID (confirmed, D82) |
| `referral-attach` (Appendix A11) | user | 5 per hour (confirmed, D82) |
| `duplicate_offer` (RPC, Part 2 §9.11) | user | 30 per hour, counted inside the RPC (confirmed, D82) |
| `data-export` (§4.9, admin mode) | subject user | 1 per day, counted inside `svc_admin_start_data_export`; the admin caller also counts against the admin limit |
| Public RPCs (feed, search, map) | IP (Vercel/Supabase edge) | ⚠️ Rely on Supabase's platform limits in P1. Add a gateway limit if abuse appears |
| Admin functions | admin user | 120 per minute |
| `admin-business-import` (Appendix A6) | admin user | 5 real imports per day, on top of the admin limit |

Over the limit → **429 `rate_limited`**, `Retry-After` header, `error.retry_after` in seconds. The event is logged and feeds fraud flags.

**Order (ADR-018 rule 10).** On an idempotent endpoint every limit is counted inside the idempotent action, after the key lookup has missed, so a retry of a completed request gets its stored result and never spends quota or gets 429 (CLAUDE.md rule 2). Exceptions: the shared admin limit (counted with the admin check) and a `scan` caller refused by `svc_assert_scanner` (counted, so non-scanners are limited too).

### 1.11 Logging and audit

| Layer | Rule |
|---|---|
| **Edge Function logs** | One structured JSON line per request: `request_id, function, api_version, client, user_type, entity_id, outcome (ok / error code), duration_ms, replayed`. **Never** emails, names, phone numbers, coordinates, QR tokens, codes, secrets or full request bodies |
| **Sentry** | `sendDefaultPii: false`. `beforeSend` strips tokens, emails, coordinates and `Authorization` headers. Edge Functions report through `_shared/sentry.ts` (built in Stage G; OQ-SCOPE-13 closed): a fetch envelope client with the same scrubbing, every 5xx except configured states (`maintenance`, `places_unavailable` without a Places key), only the tags `fn`, `code`, `request_id` and `env`, and never a user id ([integrations §10.6](../architecture/integrations.md#106-sentry)) |
| **Audit log** (`public.audit_log`) | Written by DB triggers and by RPCs. Required for: every admin action, settings and flag changes, plan/billing changes, moderation, content edits, branch move/merge, ownership changes, device link/revoke, manual stamp corrections, data exports and deletions, case outcomes, payouts [2] |
| Audit content | IDs and changed fields only. `actor_type`, `reason`, `request_id`. No names |
| Fraud-relevant events | Rate-limit hits, QR replays, unconfirmed-location swipes, rejected scans: logged with entity IDs so the hourly `fraud_flags` job can use them |
| Analytics | PostHog events from the typed catalogue only (INF-42). Never the same payloads as the API |

### 1.12 Feature flags and maintenance

- Endpoints for switched-off features return **403 `feature_disabled`** (e.g. business messaging, Boost, ID-photo verification in the UK at launch).
- Server-side flags are read from `public.feature_flags` (mirror of PostHog for security-relevant switches). Client flags only change the UI [1]. **Kill switches are read from `public.feature_flags`, never from PostHog** (D59, OQ-VER-33), so they work whatever the analytics consent.
- P1b features may have schema stubs, but their flags default **off** and they never appear in production UI (scope v2, [bath-lite-scope.md](../product/bath-lite-scope.md)).
- `app_config.maintenance_mode = true` → every app-facing Edge Function returns **503 `maintenance`** with the configured message. Non-app callers skip it: `health` (`?time=1`), `stripe-webhook`, `resend-webhook`, `revalidate-web`, `cron-dispatch` and `notify`.

---

## 2. Error code catalogue

**How to use it:** the app shows `error.message` unless the screen has its own copy for that code (e.g. F04 button states). Staff messages are what the Business app shows (F11). Messages use British English and the student-friendly tone from the spec.

**Catalogue rule (D74, INF-49).** Error codes come only from this catalogue and `packages/core/src/constants/errors.ts`, which a drift test keeps identical to §2.1–§2.9 **in both directions** (every row has an entry, every entry has a row). Every code raised in `supabase/migrations/` is listed here. Copy is drafted for every reachable code and **the founder reviews it before launch**. The SQL aliases (`under_age` → `under_minimum_age`, `invalid_partner_code` → `partner_code_invalid`, `device_signup_limit` → `install_signup_limit`, `already_founding_partner` → `fp_already`, `code_taken` → `partner_code_taken`) are the only aliases (ADR-017); everything else passes through with its SQL name.

**Placeholders.** `{name}` tokens are filled by the server from the error's `details` (for example `details.min_age`, `details.max`, `details.days`) or from values the Edge Function supplies. Allowed tokens: `{n}`, `{time}`, `{days}`, `{from}`, `{to}`, `{date}`, `{branch}`, `{max}`, `{city}`, `{min_age}`.

**Retired codes.** `email_in_use` (→ `university_email_in_use` / `login_email_in_use`) and `swipe_disabled` (→ `swipe_not_allowed`) were retired in `0022`; older migrations still contain them in superseded function bodies, the live schema never raises them (`RETIRED_SQL_ERROR_CODES` in `errors.ts`, pgTAP gate).

### 2.1 Generic
| Code | HTTP | Student / user message | Notes |
|---|---|---|---|
| `unauthenticated` | 401 | "Please log in again." | Session expired |
| `forbidden` | 403 | "You don't have access to this." | Also RLS denials |
| `mfa_required` | 403 | "Finish two-step login to continue." | Admins with `aal1` |
| `not_found` | 404 | "We couldn't find that." | Also "exists but not visible" |
| `validation_failed` | 422 | "Please check the highlighted fields." | `details.fields` |
| `conflict` | 409 | "That already exists." | Generic unique violation |
| `version_conflict` | 409 | "Someone else edited this a moment ago. Reload to see the latest version." | `details.current_version` |
| `idempotency_key_required` | 400 | (developer error) | |
| `idempotency_conflict` | 409 | (developer error) | Same key, different body; or `details.in_progress`: the first request with the key is still running. `invokeEdge` retries 3 times (1 s, 2 s, 4 s) with the same key, then shows `STILL_WORKING_MESSAGE` (§1.6) |
| `rate_limited` | 429 | "Too many attempts. Try again in a minute." | `retry_after`. `privacy-complaint-submit` sends its `overLimitMessage` instead (D76) |
| `feature_disabled` | 403 | "This isn't available yet." | |
| `reauth_required` | 403 | "For your security, please sign in again to continue." | `account-delete`, `business-close` without a fresh re-authentication (D74, OQ-GAP-63) |
| `upgrade_required` | 426 | "Please update STUCO to continue." | |
| `payload_too_large` | 413 | "That's too much to send in one go. Try a smaller file or shorter text." | Body over the size limit (`Content-Length` or streamed; D74, OQ-GAP-43). Unsupported methods stay 404 `not_found` with `Allow` |
| `maintenance` | 503 | (configured message) | |
| `dependency_unavailable` | 503 | "Something on our side is busy. Please try again shortly." | Stripe/Places/Resend down |
| `internal_error` | 500 | "Something went wrong. Please try again." | Always has `request_id` |

### 2.2 Accounts and verification
| Code | HTTP | Message |
|---|---|---|
| `account_inactive` | 403 | "Your account isn't active. Contact support." |
| `account_pending_deletion` | 403 | "Your account is scheduled for deletion. Log in to cancel it." |
| `under_minimum_age` | 422 | "You need to be {min_age} or over to use STUCO." |
| `profile_exists` | 409 | (silent: app continues) |
| `partner_code_invalid` | 422 | "We don't recognise that code. You can carry on without it." |
| `install_signup_limit` | 429 | "Too many new accounts on this phone recently. Contact support if this is a mistake." |
| `identity_already_linked` | 409 | "That login is already linked to another STUCO account." |
| `cannot_unlink_last_identity` | 422 | "You need at least one way to log in." |
| `unknown_domain` | 422 | "We don't recognise that university email yet. Tell us your university and we'll check it." |
| `staff_domain` | 422 | "That looks like a staff email. Please use your student email." |
| `university_email_in_use` | 409 | "This university email is already verified on another account. Contact support if that's not you." |
| `login_email_in_use` | 409 | "This email is already used to sign in to another STUCO account. Sign in with it instead." |
| `code_expired` | 422 | "That code has expired. We'll send a new one." |
| `too_many_attempts` | 429 | "Too many wrong codes. Request a new one." |
| `verification_pending` | 409 | "We've already sent you a code. Check your inbox." |
| `invalid_email` | 422 | "That doesn't look like an email address." |
| `deletion_window_passed` | 422 | "Your account has been deleted. You can sign up again." |
| `deletion_not_due` | 409 | (developer error: deletion finalise only) |
| `referral_already_recorded` | 409 | "You've already added a code to your account, and it can't be changed." |
| `referral_window_closed` | 422 | "Codes can only be added within {days} days of signing up." |

### 2.3 Discovery
| Code | HTTP | Message |
|---|---|---|
| `location_required` | 422 | (silent: app shows city picker; discovery only, branches use `branch_location_required`) |
| `invalid_bounds` | 422 | (silent: app re-requests) |
| `query_too_short` | 422 | (silent: no search under 2 characters) |

### 2.4 QR and scanning
| Code | HTTP | Staff message (Business app) | Student message |
|---|---|---|---|
| `qr_invalid` | 422 | "That's not a STUCO code." | — |
| `qr_expired` | 422 | "Code expired. Ask the customer to reopen it." | "Code refreshed, show the new one." |
| `qr_replayed` | 422 | "This code has already been used. Ask for a fresh one." | — |
| `device_revoked` | 403 | "This customer's phone was signed out. Ask them to log in again." | "You've been signed out on this phone." |
| `session_expired` | 422 | "Scan again." | — |
| `session_exhausted` | 422 | "Scan again." | — |
| `offer_mismatch` | 422 | "This code is for a different offer." | — |
| `use_id_qr` | 422 | "Stamps need the customer's ID QR, not an offer code." | — |
| `device_not_linked` | 403 | "This device has been removed. Ask your manager." | — |
| `not_allowed` | 403 | "You can't do that at this branch." | — |

### 2.5 Redemption and offers
| Code | HTTP | Student (F04) | Staff (F11) |
|---|---|---|---|
| `not_live` | 422 | "This offer isn't available." | "Offer not available." |
| `not_started` | 422 | "Starts at {time}" | "Not started yet." |
| `ended` | 422 | "This offer has ended." | "This offer has ended." |
| `tier_locked` | 422 | "🔒 Verify to unlock" | "This offer is for verified students only." |
| `age_restricted` | 422 | (hidden) | "18+ only." |
| `outside_valid_times` | 422 | "Available {days} from {time}" | "Valid {days} {from}–{to}." |
| `already_used` | 422 | "Used ✓" | "Already used on {date}" / "Already used their first-visit offer." |
| `cooldown` | 422 | "Available again in {n} min" | "Available again in {n} min." |
| `sold_out` | 422 | "All gone" | "All gone." |
| `sold_out_branch` | 422 | "All gone at this branch" | "All gone at this branch." |
| `daily_limit` / `daily_limit_branch` | 422 | "All gone today" | "Today's limit has been reached." |
| `too_far` | 422 | "You need to be at {branch} to redeem." | — |
| `location_unconfirmed` | 422 | "We can't confirm your location. Ask staff to scan your offer QR." | — |
| `location_stale` | 422 | "Your location is out of date. Try again." | — |
| `swipe_not_allowed` | 422 | "This offer needs staff to scan your code. Show your ID QR at the till." | — |
| `method_not_allowed` | 422 | (app shows the correct method) | — |
| `method_not_supported` | 422 | (developer error) | — |
| `branch_required` / `not_at_branch` | 422 | "Choose the branch you're at." | "Not valid at this branch." |
| `scanner_required` | 422 | (developer error) | — |
| `undo_window_passed` | 422 | — | "Too late to undo. Ask your manager to correct it." |
| `cannot_undo_reveal` | 422 | — | "Code reveals can't be undone." |
| `undo_after_newer_stamps` | 422 | — | "Undo the newer stamps first." |

### 2.6 Punch cards
| Code | HTTP | Message |
|---|---|---|
| `loyalty_off` | 422 | Student: "This card is paused by the business." · Staff: "Punch cards are switched off." |
| `stamp_cooldown` | 422 | Staff: "Next stamp available in {n} min." |
| `too_many_stamps` | 422 | Staff: "Max {max} stamps per scan." |
| `no_reward` | 422 | Staff: "This card isn't full yet." |
| `reward_already_redeemed` | 422 | Staff: "Reward already given." |
| `reason_required` | 422 | "Please add a reason." |
| `invalid_delta` | 422 | "Choose between 1 and 20 stamps." |
| `cannot_remove` | 422 | "This card doesn't have that many stamps." |

### 2.7 Business, content and team
| Code | HTTP | Message |
|---|---|---|
| `slug_reserved` | 409 | "That web address isn't available. Try another." |
| `duplicate_place` | 409 | "This business is already on STUCO. Request access instead." |
| `brand_match` | 200 (in `data`) | Not an error: sign-up offers "Is this part of {brand}?" |
| `invite_invalid` / `invite_expired` | 404 / 422 | "This invite link isn't valid any more. Ask for a new one." |
| `last_owner` | 422 | "A business needs at least one owner." |
| `owner_not_confirmed` | 403 | "Only a confirmed owner can do this." |
| `owner_unconfirmed` | 403 | "The owner needs to confirm this account first. Invite them from Team." |
| `branch_address_locked` | 403 | "This address has been verified by STUCO. Contact support to change it." |
| `plan_limit` | 422 | "The Free plan allows 1 live offer. Pause another one or become a Founding Partner." |
| `image_required` | 422 | "Add a photo before submitting." |
| `branch_quantity_required` | 422 | "Set a quantity for each branch." |
| `not_editable` | 422 | "This can't be edited in its current status." |
| `not_paused` | 422 | "This offer isn't paused." |
| `paused_by_stuco` | 422 | "STUCO paused this offer. Check your Issues inbox." |
| `field_not_editable` | 422 | "That field can't be changed here." |
| `ends_in_past` | 422 | "The end date must be in the future." |
| `below_redeemed` | 422 | "You can't set the quantity below what's already been redeemed." |
| `business_inactive` | 403 | "Your business account isn't active." |
| `places_unavailable` | 503 | "Business search is busy. Enter your details by hand." |
| `case_closed` | 422 | "This case is closed." |
| `body_required` | 422 | "Write a message first." |
| `ends_before_start` | 422 | "The end date must be after the start date." |
| `invite_email_mismatch` | 422 | "This invite was sent to a different email. Sign in with that email, or ask for a new invite." |
| `invite_used` | 422 | "This invite has already been used. Ask for a new one." |
| `invalid_kind` | 422 | (developer error: unknown invite kind) |
| `mismatched_business` | 422 | (developer error: branch or invite from another business) |
| `link_expired` | 422 | "This link has expired. Ask your manager to show a new code." |
| `business_required` | 422 | (developer error: report without a business) |
| `not_awaiting_owner` | 422 | "This doesn't need your approval any more." |
| `invalid_range` | 422 | (silent: the dashboard falls back to the default range) |
| `last_branch` | 422 | "Deactivate the business instead, or change your plan first." |
| `confirmation_mismatch` | 422 | "The name you typed doesn't match your business name." |
| `already_closed` | 409 | "This account is already closed." |
| `already_claimed` | 409 | "This business has already been claimed." |
| `already_linked` | 409 | "This device is already linked." |
| `already_member` | 409 | "You're already a member of this business." |
| `request_pending` | 409 | "You've already asked to join. We'll tell you when the owner replies." |
| `slug_taken` | 409 | "That web address is taken. Try another." |
| `branch_location_required` | 422 | "Add the branch's location on the map before you continue." |
| `plan_limit_locations` | 422 | "The Free plan includes 1 location. Become a Founding Partner to add more." |
| `plan_limit_devices` | 422 | "The Free plan includes 1 staff device. Remove one or become a Founding Partner." |
| `plan_required` | 422 | "Punch cards are part of the Founding Partner plan." |

### 2.8 Billing
| Code | HTTP | Message |
|---|---|---|
| `fp_sold_out` | 422 | "All Founding Partner places in {city} are taken. You can start on Free." |
| `fp_already` | 409 | "You're already a Founding Partner." |
| `city_not_open` | 422 | "Founding Partner places for {city} aren't on sale yet." |
| `stripe_error` | 502 | "Payment provider error. Please try again." |
| `webhook_signature_invalid` | 400 | (developer error: Stripe and Resend webhooks only) |
| `subscription_not_found` | 404 | "No subscription found." |
| `city_required` | 422 | "Choose your city first." |
| `refund_not_eligible` | 422 | "This payment isn't eligible for a delayed-launch refund." |
| `refund_window_closed` | 422 | "The delayed-launch refund window has closed." |
| `already_refunded` | 409 | "This payment has already been refunded." |
| `population_locked` | 422 | "Locked for Founding Partner sales" |
| `checkout_amount_mismatch` / `checkout_session_mismatch` | 409 | (developer error: Stripe webhook only) |

### 2.9 Admin, partner, notifications
| Code | HTTP | Message (admin/partner UI) |
|---|---|---|
| `invalid_action` / `invalid_entity` | 422 | Developer error |
| `nothing_to_approve` | 422 | "Nothing waiting for approval." |
| `note_required` | 422 | "Add a note for the business." |
| `version_not_found` | 404 | "That version doesn't exist." |
| `already_resolved` / `use_resolve` | 422 | "Use Resolve to close this case." |
| `give_back_not_allowed` | 422 | "That redemption isn't part of this case." |
| `move_conflict` | 409 | "That branch slug already exists in the target business." |
| `partner_code_taken` | 409 | "That code is taken. Try another." |
| `partner_not_active` | 403 | "Your partner account isn't active yet." |
| `type_disabled` / `flag_off` / `kill_switch` | (internal) | Logged as `held_back_reason`, never shown |
| `appeal_exists` | 409 | "This decision has already been appealed." |
| `appeal_window_closed` | 422 | "The time to appeal this decision has passed." |
| `invalid_method` | 422 | (developer error: partner payout method) |
| `cannot_deactivate_self` | 422 | "You can't remove your own admin access." |
| `invalid_change_size` / `invalid_visibility` | 422 | (developer error: admin edit and case messages) |
| `no_changes` | 422 | "Nothing has changed." |
| `age_confirmation_required` | 422 | "You must be {min_age} or over to become a STUCO partner." |
| `undo_expired` | 422 | "The time to undo this has passed." |
| `undo_conflict` | 422 | "This can't be undone because something has changed since." |

### 2.10 Applied changes (2026-12-08 decisions)

The catalogue changes decided by the founder on 2026-12-08 (§3.1 of the decisions file; [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)) landed in §2.1–§2.9 and `errors.ts` together in Stage G (OQ-GAP-83 closed). New codes: `reauth_required` (403) and `payload_too_large` (413) in §2.1; `university_email_in_use` and `login_email_in_use` (both 409, split from the retired `email_in_use`), `referral_already_recorded` (409) and `referral_window_closed` (422, `{days}`) in §2.2; `swipe_not_allowed` in §2.5 (replaces the retired `swipe_disabled`; staff never receive it, because staff scans are accepted on `staff_scan` offers, so it has no staff copy); `owner_unconfirmed` (403, P1b, not raised at launch) and `branch_location_required` in §2.7; `refund_window_closed` (P1b tool) in §2.8. The backend sign-off added `branch_address_locked` (403, §2.7; D77, raised by the `0023` trigger on direct address edits of a verified branch). Status changes to 409: `slug_taken`, `already_member`, `already_linked`, `already_claimed`, `request_pending`, `already_refunded`, `already_closed`. Copy added for every code that had none, and `{min_age}` replaces the hard-coded ages in `under_minimum_age` and `age_confirmation_required`. `ends_before_start` keeps "The end date must be after the start date."; `too_many_stamps` already uses `{max}`. Over the `privacy-complaint-submit` limit the 429 carries the rule's `overLimitMessage` ("You've sent several complaints recently. Email privacy@stuco.app instead.") rather than the generic copy (D76; Appendix A10).

---

## 3. Shared schemas

```ts
// packages/core/schemas/shared.ts  (imported by apps and Edge Functions)
import { z } from "zod";

export const Uuid = z.string().uuid();
export const Tier = z.enum(["member", "verified_student", "alumni"]);
export const Audience = z.enum(["students_only", "everyone"]);
export const CheckMethod = z.enum(["swipe", "offer_scan", "till_code", "online_link", "online_code", "unique_code"]);
export const Frequency = z.enum(["first_visit", "daily", "weekly", "unlimited"]);
export const ContentStatus = z.enum(["draft","awaiting_owner","pending_review","changes_requested",
  "rejected","scheduled","live","sold_out","paused","ended","archived"]);
export const RedemptionMethod = z.enum(["swipe","offer_scan","id_scan","till_code_reveal",
  "online_click","online_code_reveal","unique_code_reveal"]);

export const Money = z.object({ amount_minor: z.number().int(), currency: z.string().length(3) });

// Sent only by the endpoints that need it (feed, map, you're here, swipe, branch-only reveal).
export const LocationFix = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy_m: z.number().min(0).max(5000),
  captured_at: z.string().datetime(),     // rejected if older than 60 s (stale fix)
  is_mocked: z.boolean().default(false),  // expo-location mocked flag ⚠️ verify per platform
});

export const OfferCard = z.object({
  id: Uuid, business_id: Uuid, business_name: z.string(), business_slug: z.string(),
  logo_url: z.string().url().nullable(), branch_id: Uuid.nullable(),
  title: z.string(), image_url: z.string().url().nullable(),
  audience: Audience, check_method: CheckMethod, frequency: Frequency,
  starts_at: z.string().datetime(), ends_at: z.string().datetime().nullable(),
  left: z.number().int().nullable(),      // null = unlimited
  sold_out: z.boolean(), locked: z.boolean(), open_now: z.boolean().optional(),
  first_visit_used: z.boolean().optional(), distance_m: z.number().nullable(),
  editors_pick: z.boolean().optional(),
});

export const StudentBadge = z.object({           // what staff may see (D04)
  first_name: z.string(), tier: Tier, university: z.string().nullable(),
});

export const RedemptionResult = z.object({       // confirmation screen payload (F05)
  redemption_id: Uuid, one_time_code: z.string().length(4).nullable(),
  server_time: z.string().datetime(), redeemed_at: z.string().datetime(),
  method: RedemptionMethod, geo_result: z.enum(["confirmed","unconfirmed","not_applicable"]),
  offer_id: Uuid, offer_title: z.string(), business_name: z.string(), branch_name: z.string().nullable(),
  first_name: z.string().nullable(), tier: Tier.nullable(),
  left_shared: z.number().int().nullable(), left_branch: z.number().int().nullable(),
  replayed: z.boolean(),
});

export const ApiError = z.object({
  code: z.string(), message: z.string(), details: z.record(z.any()).optional(),
  request_id: z.string(), retry_after: z.number().int().nullable().optional(),
});
```

---

## 4. Auth helpers (F01, F02, F21, F31)

### 4.1 Provided by Supabase Auth (configured, not built)
| Action | Client call | Our configuration |
|---|---|---|
| Student email code | `auth.signInWithOtp({ email })` → `auth.verifyOtp({ email, token, type: 'email' })` | 6-digit code, 10 min expiry, custom SMTP via Resend, CAPTCHA on web (Turnstile) |
| Apple / Google | `auth.signInWithIdToken({ provider, token, nonce })` (native) / OAuth (web) | Automatic linking of **verified** emails ⚠️ verify current linking behaviour |
| Business password | `auth.signInWithPassword`, `auth.resetPasswordForEmail` | Reset link valid 1 h (BP-15) |
| Staff device | `auth.signInAnonymously({ options: { captchaToken } })` | CAPTCHA required ⚠️ verify the recommended setup |
| Admin MFA | `auth.mfa.enroll / challenge / verify` (TOTP) | Required for admins (ADM-64) |
| Session refresh | Automatic in supabase-js | Access token ~1 h. The `stuco` claim is added by `custom_access_token_hook` [2] |

---

### 4.2 `profile-bootstrap` (Edge Function)
| Field | Value |
|---|---|
| **Purpose** | Creates the student profile after first sign-in: details, student intent, consents, referral, sign-up limit per phone |
| **Caller / auth** | Student app or web, authenticated, **no profile yet** |
| **Links** | F01 · STU-01, 04, 05, 07, 77, 78 · INF-34, D01, D06, D09 |

```ts
export const ProfileBootstrapReq = z.object({
  first_name: z.string().trim().min(1).max(50),
  last_name: z.string().trim().min(1).max(50),
  date_of_birth: z.string().date(),                 // YYYY-MM-DD
  student_intent: z.boolean(),                       // "Are you a student?"
  home_city_id: Uuid.optional(),                     // when location was refused
  partner_code: z.string().regex(/^[A-Za-z0-9]{4,12}$/).optional(),
  consents: z.object({
    terms_version: z.string(),                       // e.g. "student-terms-1.0"
    privacy_version: z.string(),
    marketing_opt_in: z.boolean(),                   // unticked by default
  }),
  installation_hash: z.string().length(64),          // salted SHA-256 of installation id (D06)
});
export const ProfileBootstrapRes = z.object({
  profile: z.object({ id: Uuid, tier: Tier, member_code: z.string().length(5),
                      show_student_offers: z.boolean() }),
  partner_applied: z.boolean(),
});
```
| | |
|---|---|
| **Errors** | `under_minimum_age` (`details.min_age` from `account.min_age`; the copy fills `{min_age}`), `profile_exists` (409, app just continues), `login_email_in_use` (409: the login email already signs in to another account; `0022`, replaces the retired `email_in_use`), `partner_code_invalid` (profile still created, `partner_applied: false`), `install_signup_limit`, `validation_failed` |
| **Referral rule (D38a, 2026-12-08)** | An invalid code **never blocks sign-up**: the profile is created with `partner_applied: false` (OQ-GAP-27). That includes a code in the wrong format: `profile-bootstrap` trims and upper-cases `partner_code` and drops one that still does not match `^[A-Z0-9]{4,12}$` before calling SQL, never answering 422 for it (`referral-attach` keeps the strict format). The code comes from the URL or session on web sign-up (no persistent referral cookie, D57) or is typed by hand. A student with no recorded code may **add one once, within 7 days of sign-up**, through the new `referral-attach` function (Stage G; `0022` support), only while `referral_recorded_at` is null. A recorded code is never changed |
| **Privacy version** | `consents.privacy_version` is recorded on the `privacy` consent row: `profile-bootstrap` sends it as `p_privacy_version` to `svc_profile_bootstrap` (`0022`; OQ-GAP-30 closed), on the retry without a code too. When a guest's waitlist entry is linked at sign-up, its consent rows move to the new account |
| **Side effects** | Inserts `profiles` (`show_student_offers = student_intent`), `consent_records` (terms, privacy, marketing), `referrals` (if valid code, `city_id` from home city or partner's city), `private.installation_signups`. Member code retried on the rare clash |
| **Idempotency** | Required. Replays return the existing profile |
| **Rate limit** | 2 new accounts per installation hash per 30 days |

---

### 4.3 Student intent and profile fields (PostgREST write)
| Field | Value |
|---|---|
| **Purpose** | Change student intent, the "show student-only offers" toggle, hometown, interests, personal email, names |
| **Call** | `PATCH /rest/v1/profiles?id=eq.{uid}` with RLS policy `profiles_own_update` |
| **Allowed fields** | `first_name, last_name, personal_email, student_intent, show_student_offers, home_city_id, hometown_city, hometown_country, interests, marketing_opt_in` |
| **Blocked fields** | `tier, status, university_id, partner_id, login_email, member_code, deletion_requested_at, terms_version`, and since Stage G review 2 `date_of_birth, last_active_at, inactive_warned_at` (protected-column trigger → 403 `forbidden`) [2]. The date of birth is set once at sign-up (`profile-bootstrap`) and drives the D60 18+ gate, so a correction goes through support; activity columns are written only by `touch_activity` and the retention job |
| **Links** | F02, F21 · STU-08, 19, 20, 30, 79 |
| **Note** | Changing `marketing_opt_in` must **also insert a `consent_records` row** (`document = 'marketing'`). `packages/api` does both in one call via RPC `set_marketing_consent(p_granted boolean)` (new, §14) |

"**I've started studying**" (STU-79) = set `student_intent = true`, `show_student_offers = true`, then open the verification flow (§4.5). No separate endpoint.

---

### 4.4 Link and unlink login identities
| Field | Value |
|---|---|
| **Purpose** | Add or remove Apple, Google or email from Settings → Linked logins |
| **Call** | Supabase SDK: `auth.getUserIdentities()`, `auth.linkIdentity({ provider })`, `auth.unlinkIdentity(identity)` |
| **Caller** | Student or business user, authenticated |
| **Errors** | `identity_already_linked` (the provider account belongs to another STUCO user), `cannot_unlink_last_identity` |
| **Side effects** | Supabase updates `auth.identities`. If the user's **login email** changes because of linking, the `auth-email-sync` database trigger (new, §14) updates `profiles.login_email` |
| **Links** | F01, F21 · STU-77, INF-45 |
| ⚠️ **Verify** | That manual linking is enabled in Auth settings, and whether Supabase itself blocks unlinking the last identity. If it doesn't, the app must check `identities.length > 1` before calling unlink |

---

### 4.5 `verify-uni-start` (Edge Function)
| Field | Value |
|---|---|
| **Purpose** | Starts university email verification: checks the domain and sends a 6-digit code to the university address |
| **Caller / auth** | Student (any tier except already-verified with time left), authenticated |
| **Links** | F02 · STU-11, 12, 19 · D02 |

```ts
export const VerifyUniStartReq = z.object({
  uni_email: z.string().email().max(254).transform((s) => s.toLowerCase()),
});
export const VerifyUniStartRes = z.discriminatedUnion("result", [
  z.object({ result: z.literal("code_sent"), verification_id: Uuid,
             university: z.object({ id: Uuid, name: z.string() }), expires_at: z.string().datetime(),
             needs_personal_email: z.boolean() }),     // true when login email is the uni email (STU-19)
  z.object({ result: z.literal("unknown_domain"), domain: z.string() }),
]);
```
| | |
|---|---|
| **Logic** | Match the domain or a parent domain in `university_domains` (`dept.bath.ac.uk` → `bath.ac.uk`). `is_student = false` → `staff_domain`. Already verified on another account → `university_email_in_use`. A pending code less than 60 s old → `verification_pending` |
| **Errors** | `staff_domain`, `university_email_in_use`, `verification_pending`, `invalid_email`, `account_inactive`, `rate_limited` |
| **Side effects** | Inserts `verifications (pending)` and `private.verification_codes` (hash = SHA-256 of code + Vault pepper, expiry 10 min). `svc_start_uni_verification` enqueues the `verify.code` email for `notify` (essential type, no limits) **inside the same transaction** and does **not** return the code (Stage F, `0021`): the code never reaches the Edge Function, its response or the idempotency store. `notify` blanks the message payload once it is final |
| **Unknown domain** | Not an error. The app then calls `POST /rest/v1/domain_requests` (`domain`, `university_name`) using the RLS insert policy |
| **Idempotency** | Required |
| **Rate limit** | 5 per hour per user, 20 per hour per IP |

---

### 4.6 `verify-uni-confirm` (Edge Function → `svc_confirm_uni_code`)
```ts
export const VerifyUniConfirmReq = z.object({
  verification_id: Uuid,
  code: z.string().regex(/^\d{6}$/),
});
export const VerifyUniConfirmRes = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), tier: z.literal("verified_student"), expires_at: z.string().datetime(),
             first_visit_offers_nearby: z.number().int() }),   // for the welcome screen
  z.object({ ok: z.literal(false), attempts_left: z.number().int() }),
]);
```
| | |
|---|---|
| **Purpose** | Confirms the code and upgrades the student |
| **Errors** | `code_expired`, `too_many_attempts`, `university_email_in_use`, `not_found` |
| **Wrong code** | **Returned, not raised** (`ok: false`), so the attempt counter is committed [2] |
| **Side effects** | `verifications → verified` (+12 months), older verified rows → expired, `profiles.tier = verified_student`, university set, `student_intent = true`, referral `verified_at` set, **partner earning #1 (5p, pending)**, inbox message `verify.result`. After success the app calls `device-register` again so the 2-device limit applies (D07) |
| **Idempotency** | Required. A replay after success returns the same `ok: true` |
| **Links** | F02, F14 · STU-11, 15 · PTR-04 · D02, D36 |

---

### 4.7 `device-register` (Edge Function → `svc_register_device`)
| Field | Value |
|---|---|
| **Purpose** | Registers this installation, **issues the per-device QR secret** (once), enforces the device limit |
| **Caller / auth** | Student, authenticated. Called after login, after verification, and every 90 days (secret rotation) |
| **Links** | F05, F31 · STU-47, 82 · INF-02, 06 · D07, D10 |

```ts
export const DeviceRegisterReq = z.object({
  platform: z.enum(["ios", "android", "web"]),
  label: z.string().max(60).optional(),           // "Sam's iPhone"
  app_version: z.string().max(20),
});   // installation id comes from the X-Stuco-Installation header
export const DeviceRegisterRes = z.object({
  device_id: Uuid,
  secret: z.string(),                             // base64, 32 bytes — store in SecureStore immediately
  key_version: z.number().int(),
  member_code: z.string().length(5),              // for the backup code
  server_time: z.string().datetime(),             // clock offset (§6.4)
  revoked_device_ids: z.array(Uuid),              // other devices signed out by the limit
  qr: z.object({ window_s: z.literal(30), tolerance: z.literal(1) }),
});
```
| | |
|---|---|
| **Rules** | Verified Student: max 2 active devices. Member: soft cap 5. The oldest devices are revoked, their secrets deleted, and `device:{id}` gets a `revoked` broadcast |
| **Errors** | `account_inactive`, `rate_limited` |
| **Side effects** | Upserts `student_devices`, replaces `private.device_secrets` (encrypted with the Vault key), queues `account.device_revoked` if anything was revoked |
| **Security** | Response sent **once over TLS**. The app stores the secret with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. **Never logged** |
| **Idempotency** | Not idempotent by design: every call rotates the secret. The app must not retry blindly. On timeout it calls again and uses the newest secret. Listed as an exception in §1.6 (ADR-018): no `Idempotency-Key` is read and nothing is stored |
| **Rate limit** | 10 per hour per user |

### 4.8 Device list and sign-out of a device
| Call | Purpose |
|---|---|
| `GET /rest/v1/student_devices?select=id,platform,label,last_seen_at,revoked_at&revoked_at=is.null` | Settings → Devices (RLS: own rows) |
| `POST functions/v1/student-device-revoke` `{ device_id }` (built in Stage G; [Appendix A4](appendix-a.md#student-device-revoke)) | Signs out one of your own devices. Clears its secret and broadcasts `revoked`. There's no client update policy on `student_devices`, so this needs an Edge Function |

**`student-device-revoke` as built (`0022`, STU-82).** Request `StudentDeviceRevokeReq { device_id }`; response `StudentDeviceRevokeRes { device_id, revoked_at }` (`@stuco/core` `schemas/auth.ts`). `svc_revoke_student_device(p_user = caller, p_device)` takes the same per-account lock as `device-register`, sets `revoked_at`, deletes the QR secret and writes the audit row (ids only). Another user's device, or an unknown id, is **404 `not_found`**; any other caller (staff device, business user) only ever gets `not_found`. A device already revoked is an SQL replay that returns **200 with the original `revoked_at`**, not an error. After the commit, and only for a new revocation, `device:{id}` `revoked` `{ reason: "signed_out" }` is sent so the phone wipes its secret and signs out; revoking the current device signs it out too. Its ID QR is then `qr_invalid` in `scan`, and `redeem-swipe` / `reveal-code` answer `device_revoked`. Idempotency required; 20 per hour per user, counted after the replay lookup. The Auth session's refresh token is not revoked yet (OQ-GAP-85).

### 4.9 Account deletion and data export
| Function | Request | Behaviour |
|---|---|---|
| `account-delete` | `{ reason?: string(≤500), reauth_token: string }` | Re-authentication required (fresh OTP or provider login less than 5 min old). Missing or stale → 403 `reauth_required` (D74; ADR-019 §5). Sets `status = pending_deletion`, `deletion_requested_at = now()`, signs out all devices, queues `account.deletion` email. Final deletion after 7 days by cron (D05) |
| `account-delete-cancel` (new, §14) | `{}` | Allowed only within 7 days. Restores the status held before the request (`active`, or `suspended` for a suspended student; `0021`, Appendix A4). Signing in again inside the 7 days does the same (access-token hook) |
| `data-export` | Admin mode (built in Stage G): `DataExportReq { user_id, reason }` → `DataExportRes { export_id, url, expires_at }`. Self-service is **P1b**: any non-admin caller, or an admin call without `user_id`, gets 403 `feature_disabled` | aal2 `super_admin` or `support` (`mfa_required`, `forbidden`; shared admin limit). `svc_admin_start_data_export` re-checks the admin (`not_allowed`), the reason (`reason_required`, at least 3 characters) and the subject (`not_found`), allows **one finished export per person per 24 h** (`rate_limited` → 429 with `Retry-After`, never stored) and returns the `svc_export_user_data` JSON. The function uploads it to the private `exports` bucket at `data/{user_id}/{export_id}.json`, creates a **24 h signed link** and calls `svc_finish_data_export` (audit `privacy.data_export`). A Storage failure → 503 `dependency_unavailable` (not stored; retry with the same key). **The link is returned to the admin, not emailed** (OQ-GAP-101); it is kept in the 48 h idempotency store so a retry returns the same link. The file is deleted by `retention_storage` after expiry, or at once on account deletion. Stage G review 2: no export starts for a person whose account deletion has been prepared (`not_found`), and an export whose upload lands after that is cancelled by `svc_finish_data_export` (`cancelled: true`, the file queued for deletion) → 404 `not_found`, with no link. Guest waitlist entries under the person's proven login email are included in the export and deleted with the account |
| **Links** | F21, F30 · STU-22 · INF-20 · D05, D50 | Stage F: `account-delete` and `account-delete-cancel` are built; Stage G: `data-export` (admin mode) is built, self-service stays P1b (OQ-SCOPE-20) |

---

## 5. Discovery (F03, F04, F20, F35)

All discovery calls work for **guests** (anon key) unless noted. They return offers that pass audience and age filtering for the viewer, using `private.viewer_ctx()` [2].

### 5.1 `compute_feed` (RPC, anon + authenticated)
```ts
export const FeedReq = z.object({
  p_lat: z.number().nullable(), p_lng: z.number().nullable(),
  p_city: Uuid.nullable(),                          // used when location refused
  p_radius_m: z.number().int().min(500).max(25000).default(5000),
  p_filters: z.object({
    categories: z.array(Uuid).max(10).optional(),
    open_now: z.boolean().optional(), limited: z.boolean().optional(),
    first_visit: z.boolean().optional(), students_only: z.boolean().optional(),
  }).default({}),
  p_limit: z.number().int().min(10).max(200).default(120),
});
export const FeedRes = z.object({
  generated_at: z.string().datetime(), radius_m: z.number().int(),
  offers: z.array(OfferCard),
  rows: z.record(z.enum(["going_fast","starting_soon","first_visits","top_picks","open_now",
                         "ending_soon","favourites"]), z.array(Uuid)),
  brands_online: z.array(z.object({ id: Uuid, brand_name: z.string(), title: z.string(),
                    image_url: z.string().nullable(), audience: Audience, has_code: z.boolean(),
                    locked: z.boolean() })),
  reason: z.literal("location_required").optional(),
});
```
| | |
|---|---|
| **Purpose** | The whole Discover tab in **one round trip** (target < 2 s on 4G, D54) |
| **Ranking** | Distance 0.40 · interests 0.20 · popularity (7-day materialised view) 0.20 · freshness 0.10 · featured 0.10 · locked −0.30 |
| **Not included** | "You're here" (§5.5) and "Your punch cards" (from `get_my_wallet`, §6.5) are fetched in parallel by the app |
| **Caching** | TanStack Query `staleTime` 60 s. Refetch on app foreground or moving > 300 m [1] |
| **Errors** | `location_required` returned in `reason` (not an error), `validation_failed` |
| **Privacy** | Coordinates are request parameters only. Not stored, not logged |
| **Links** | F03 · STU-25, 28, 29, 30, 31, 32, 34, 38 |

### 5.2 `map_branches` (RPC, anon + authenticated)
```ts
export const MapReq = z.object({
  p_west: z.number(), p_south: z.number(), p_east: z.number(), p_north: z.number(),
  p_zoom: z.number().int().min(1).max(22).optional(),
  p_filters: FeedReq.shape.p_filters,
});
export const MapRes = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("points"), truncated: z.boolean(), items: z.array(z.object({
    branch_id: Uuid, business_id: Uuid, business_name: z.string(), business_slug: z.string(),
    branch_slug: z.string(), logo_url: z.string().nullable(), category_id: Uuid.nullable(),
    lat: z.number(), lng: z.number(), live_offers: z.number().int(),
    has_limited: z.boolean(), has_first_visit: z.boolean(), has_students_only: z.boolean() })) }),
  z.object({ mode: z.literal("clusters"), items: z.array(z.object({
    count: z.number().int(), lat: z.number(), lng: z.number() })) }),
]);
```
| | |
|---|---|
| **Purpose** | Browse map pins for the visible area. Client-side clustering below 2,000 pins, server grid clusters above (setting `map.cluster_threshold`) |
| **Client rule** | Debounce 300 ms after panning. Only call after "Search this area" or a zoom/pan settles |
| **Errors** | `invalid_bounds` |
| **Links** | F03 · STU-27 · §6.8 PostGIS [1] |

### 5.3 `nearby_branches` (RPC, anon + authenticated)
`{ p_lat, p_lng, p_radius_m (10–25000, default 1000), p_limit (1–50, default 30) }` → array of `{ branch_id, business_id, business_name, business_slug, branch_name, branch_slug, logo_url, distance_m, radius_m, inside }`. **`inside` is a UI hint** (radius + 20 m). The real check happens at redemption. Used for the list view under the map and the "Valid at → other branches" fallback when sold out. Links: F03, F06.

### 5.4 `search_offers` (RPC, anon + authenticated)
```ts
export const SearchReq = z.object({
  p_q: z.string().trim().min(2).max(80),
  p_lat: z.number().nullable(), p_lng: z.number().nullable(), p_city: Uuid.nullable(),
  p_radius_m: z.number().int().min(1000).max(50000).default(25000),
  cursor: z.string().optional(),                   // packages/api maps to p_offset (A6)
});
export const SearchRes = z.object({
  results: z.array(OfferCard.pick({ id: true, business_id: true, business_name: true,
    business_slug: true, logo_url: true, branch_id: true, title: true, image_url: true,
    audience: true, check_method: true, locked: true, distance_m: true })
    .extend({ status: ContentStatus })),
  next_cursor: z.string().nullable(),
});
```
Accent-insensitive full-text plus trigram word similarity ("cafe" finds "Café", "bubbl" finds "Bubble tea"). Client debounce 250 ms. Recent searches are kept on the phone only. Errors: `query_too_short` (handled silently), `location_required`. Links: F03 · STU-26 · INF-38.

### 5.5 `you_are_here` (RPC, authenticated; guests get `null`)
`{ p_lat, p_lng, p_accuracy_m }` → `null` or:
```ts
export const YoureHereRes = z.object({
  branch: z.object({ branch_id: Uuid, business_id: Uuid, business_name: z.string(),
                     branch_name: z.string(), distance_m: z.number(), radius_m: z.number(), inside: z.literal(true) }),
  offers: z.array(z.object({ id: Uuid, title: z.string(), audience: Audience,
                             check_method: CheckMethod, blocked_reason: z.string().nullable() })),
  cards: z.array(z.object({ template_id: Uuid, title: z.string(), reward: z.string(),
                            required: z.number().int(), cards: z.array(z.any()) })),
});
```
Returns `null` when accuracy is worse than 100 m (setting `feed.here_accuracy_max_m`) so we never claim "You're at X" from next door. Called when Discover opens and on significant location change (≥ 50 m) while open. `blocked_reason` uses the §2.5 codes so the card shows the right button. Links: F05 · STU-72.

### 5.6 Page loaders (new RPCs, §14)

These replace 3–5 separate view reads with one call each (helps the < 2 s target).

| RPC | Request | Returns | Links |
|---|---|---|---|
| `get_brand_page(p_brand_slug)` | slug | Brand fields from `v_public_businesses`, branches (from `v_public_branches`, with `lat/lng`), brand-wide live offers, punch cards valid everywhere, follower state for the caller, `single_location` flag (if true, the app renders the combined page) | F35 · STU-40 |
| `get_branch_page(p_brand_slug, p_branch_slug)` | slugs | Branch fields with brand fallbacks, `open_now`, offers valid here (with per-branch `left`), punch cards valid here (+ caller's progress), events (P1b), follow state | F35 · STU-71 |
| `get_offer_detail(p_offer_id, p_branch_id?)` | IDs | An 18+ offer answers `not_found` unless the caller is a signed-in adult (D60; Stage G review 2), like the feed, search and page loaders. Offer fields from `v_public_offers`, branches where valid (with `left_branch`, `sold_out`), business summary, **`state`** = `get_offer_state()` result for the caller (`blocked_reason`, `available_again_at`), `save` state | F04 · STU-39, 76 |

**Errors:** `not_found` (also for draft, paused, rejected or deleted content: never reveal it exists). **Never returned:** `till_code`, `url`, `pending_changes`, affiliate `url_template` [2].

**Built in Stage G (`0022`).** The three loaders exist with these names, granted to `anon` and `authenticated`; their result shapes are `BrandPage`, `BranchPage` and `OfferDetail` in `@stuco/core` `schemas/discovery.ts` (offer cards are `PageOfferCard` with `redemption_mode`, punch cards `PagePunchCard`). Events stay out while `events_tab` is off (P1b).

### 5.7 Other discovery reads
| Call | Type | Purpose | Links |
|---|---|---|---|
| `get_offer_state(p_offer, p_branch?)` | RPC, authenticated | Button state only (cheap refresh after a cooldown or on returning to the page) | F04 |
| `record_offer_view(p_offer, p_session?)` | RPC, anon + auth | Counts a view once per viewer per offer per hour. Guests pass a random session ID. **Estimate only, never billing** | F23 · INF-08 |
| `GET /rest/v1/v_public_affiliate_offers?category_id=eq.X` | View | Brands & Online list | F16 · STU-38 |
| `GET /rest/v1/v_public_cities` | View | City picker, launch pages, places left | F13 · STU-23 |
| Realtime `stock:offer:{id}` | Broadcast (private, receive-only; subscribe with `{ config: { private: true } }`) | Live "X left" while the deal page is open. Unsubscribe on leave or background | F06 · STU-46 |

### 5.8 Favourites and follows (PostgREST, own rows)
| Action | Call |
|---|---|
| Save / unsave offer | `POST /rest/v1/favourites { offer_id }` · `DELETE /rest/v1/favourites?offer_id=eq.X` |
| Follow branch / all locations | `POST /rest/v1/follows { business_id, branch_id \| null }` · `DELETE …` |
| List | `GET /rest/v1/favourites?select=offer_id,created_at` (details come from the feed or `get_offer_detail`) |

Duplicates return 409 `conflict`, which the app treats as success. **Saving never reserves** a limited offer (F20). Links: STU-41, 42, 73.

---

## 6. QR codes (F05, F07, F11, F31)

### 6.1 Issue the ID QR secret
This is **`device-register`** (§4.7). There's no separate endpoint. The secret is per device, not per user (correction C3) [1].

### 6.2 Build the ID QR and Offer QR (client-side, `packages/core/qr`)
```ts
// packages/core/qr/token.ts — runs in React Native, Deno and Node
export type TokenType = "I" | "O";   // ID QR | Offer QR

export interface BuildTokenInput {
  type: TokenType;
  deviceId: string;          // UUID → 22-char base64url
  secret: Uint8Array;        // from SecureStore
  offerId?: string;          // required for "O"
  nowMs: number;             // Date.now() + serverOffsetMs (§6.4)
}
/** Returns "S1.{t}.{d}.{w}.{o}.{n}.{mac}": about 68 chars for an ID QR, 89 for an Offer QR (ADR-016).
 *  w   = floor(unix_seconds / 30)
 *  o   = offer id (22-char base64url) or "-"
 *  n   = 4 random bytes base64url (new nonce each render, even within a window)
 *  mac = base64url(HMAC-SHA256(secret, "S1|t|d|w|o|n")[0..16]) */
export function buildToken(input: BuildTokenInput): string;

/** Member code (backup code) shown under the ID QR: "K7P4Q-42X" (D10, decided 2026-12-08)
 *  member_code (5 Crockford base32 chars, no I/L/O/U) + 3-char suffix from
 *  HMAC(secret, floor(unix/60)), so the suffix rotates every 60 s. */
export function buildBackupCode(memberCode: string, secret: Uint8Array, nowMs: number): string;
```
| Rule | Detail |
|---|---|
| Refresh | Re-render every 30 s at the window boundary, with a small progress ring |
| Offline | Works with no signal. Nothing is sent to the server |
| Offer QR | Used for staff scan (B, and A+B `both`). It **does not prove eligibility** (that's checked at scan time) |
| Staff scan inputs (D11) | For `staff_scan` and `both` offers the ID QR (staff pick the offer), the Offer QR (offer pre-selected) and the typed member code all work |
| Screen | Brightness up while shown. Blurred in the app switcher ⚠️ verify `expo-screen-capture` |
| Links | STU-47, 48, 80 · INF-02 · D10 |

### 6.3 `scan` (Edge Function): verify a QR token or backup code
| Field | Value |
|---|---|
| **Purpose** | Business app scans an ID QR, Offer QR, or typed member (backup) code `K7P4Q-42X`. Checks it and opens a **2-minute scan session** listing what the student can use here |
| **Caller / auth** | Staff device, or owner/manager phone (must manage the branch) |
| **Links** | F11 · BA-07, 08, 09, 10 · INF-02 · D04, D10 |

```ts
export const ScanReq = z.object({
  branch_id: Uuid,                                       // staff devices: must equal their linked branch
  input: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("qr"), token: z.string().max(200) }),
    z.object({ kind: z.literal("backup"), code: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{5}-?[0-9A-HJKMNP-TV-Z]{3}$/i) }),
  ]),
});
export const ScanRes = z.object({
  session_id: Uuid,
  expires_at: z.string().datetime(),                     // now + 2 min
  token_type: z.enum(["I", "O", "B"]),
  student: StudentBadge,                                 // first name, tier, university — no photo
  options: z.object({
    offers: z.array(z.object({ offer_id: Uuid, title: z.string(),
                               blocked_reason: z.string().nullable() })),   // §2.5 codes
    cards: z.array(z.object({ template_id: Uuid, title: z.string(), reward: z.string(),
                              required: z.number().int(), eligible: z.boolean(),
                              cards: z.array(z.object({ card_id: Uuid, status: z.string(),
                                                        stamps: z.number().int() })) })),
    grace_rewards: z.array(z.object({ card_id: Uuid, template_id: Uuid, title: z.string(),
                                      reward: z.string(),
                                      reward_grace_until: z.string().datetime() })),  // D31, BA-13: frozen Reward-ready cards still honoured
  }),
  preselected_offer_id: Uuid.nullable(),                 // Offer QR → one-tap confirm
  max_stamps_per_scan: z.number().int(),
});
```
**Member code typed by staff (D10, OQ-GAP-19 closed).** 5 Crockford base32 characters (no I, L, O or U) plus a 3-character suffix that rotates every 60 s; the suffix is accepted for the current window ±1. The Business app passes what was typed through `canonicalBackupCode` (`@stuco/core/qr`) before calling `scan`, so spaces, a missing dash and the Crockford aliases are fixed on the phone and a `null` result shows an inline input error with no network call; the server parses again with `parseBackupCode`. `ScanReq.input.code` keeps the strict pattern above.

**Server checks, in order** (architecture §8.1, rewritten in Stage F per ADR-016 and [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) rule 8) [1]:
1. `requireUser`. The `scan` limit (60 per minute per scanner: the staff device's own anonymous user, or the owner or manager) is counted for every scan that runs, after a same-key replay has missed (§1.10 order), and for every caller step 2 refuses.
2. Validate the request shape. The token is not parsed yet.
3. **Scanner first:** `svc_assert_scanner(scanner, null, branch)`. Staff device linked to another branch → `device_not_linked`; not an owner or manager of the branch → `not_allowed`; inactive branch → `not_at_branch`. Nothing about the code is looked at, consumed or revealed before this passes.
4. Idempotency is **optional** (step 8 below).
5. **QR token:** parse and check version `S1` (`qr_invalid`). `svc_device_secret_status(device)` returns one row (secret, owner, device and profile status); no row or no secret (unknown device; a revoked device's secret is deleted) → `qr_invalid`, never `device_revoked`. Compare the MAC in constant time (`qr_invalid`), then `|server_window − w| ≤ 1` (`qr_expired`). **Only after a valid MAC:** revoked device → `device_revoked`, inactive profile → `account_inactive`. Then `svc_consume_qr_token(device, w, nonce)` false → `qr_replayed`.
6. **Backup code:** the per-scanner counter (5 per minute) is hit **before** anything is looked up, so unknown member codes count too. Parse again on the server (`parseBackupCode`, `qr_invalid`). `svc_backup_devices(member_code)`; none → `qr_invalid`. The per-student counter (10 per minute across all scanners, keyed by the returned user id, never the member code) is hit before any suffix check. Try every active device secret for windows −1/0/+1 (all compared every time); no match → `qr_invalid`; then the same post-MAC status checks as a token. **Single use:** `svc_consume_qr_token(device, backupWindow, 'B.' + suffix)` false → `qr_replayed`.
7. `svc_open_scan_session(scanner, branch, student, type, offer)` (2-minute session; SQL re-checks the scanner and `account_inactive`). `expires_at` is the session row's own expiry, returned by this RPC (database clock, never the Edge Function's); a replay returns the same value from `svc_scan_session_replay`. `options.grace_rewards` lists frozen Reward-ready cards still honoured until `reward_grace_until` (D31).
8. **With an `Idempotency-Key`**, the §1.3/§1.6 rules apply, and only `{ session_id, expires_at, token_type, preselected_offer_id }` is stored, never student data. A replay rebuilds the badge and options with `svc_scan_session_replay` without opening a new session; once the session has expired the replay is `session_expired`. **Without a key** the scan runs once and a retry gets `qr_replayed`.

| | |
|---|---|
| **Errors** | `qr_invalid`, `qr_expired`, `qr_replayed`, `device_revoked`, `device_not_linked`, `not_allowed`, `not_at_branch`, `account_inactive`, `session_expired` (keyed replay only), `idempotency_conflict`, `rate_limited` |
| **Side effects** | Inserts `private.used_qr_tokens` (`B.`-prefixed nonce for backup codes) and `private.scan_sessions`. Logs the session id or branch id only (no token, code or student details) |
| **Idempotency** | Optional (ADR-018). A replayed token is rejected by design, so the app shows "Ask for a fresh code"; the Business app should send a key so a typed backup code survives a dropped connection |
| **Performance** | Four short service RPCs (scanner check, secret status, consume, open session with options); target < 300 ms server, < 1 s p95 end to end (D54) |
| **Rate limit** | 60 per minute per scanner; backup codes also 5 per minute per scanner and 10 per minute per student (§1.10) |

The actions after a scan (`redeem`, `stamp`, `redeem_reward`) are `scan-action`, specified in Part 2 §7.2 and §8.

**Training mode (BA-18, built in Stage G).** The practice card encodes the fixed token `TRAINING_QR_TOKEN` (`STUCO-TRAINING-1`, `@stuco/core/qr`). `scan` recognises it **before** `svc_assert_scanner` and any QR parsing, counts the normal `scan` limit, and calls `svc_open_training_session(scanner, branch)`, which opens a row in `private.training_sessions` (a staff device or an owner/manager of the branch; pending branches allowed; OQ-GAP-104) with a practice badge and options. `ScanRes` gains `training: boolean` (default `false`; `true` here). A keyed replay goes through `svc_training_session_replay`. Nothing a training session does reaches redemptions, stamps, cards, counters, partner earnings, audit, broadcasts or analytics; rows purge themselves an hour after expiry.

### 6.4 Server time (clock offset)
| Call | Response | Use |
|---|---|---|
| `GET functions/v1/health?time=1` (no auth) | `{ server_time, version }` | The app stores `offset = server_time − local_time` at start-up and every sync. **If the offset is over 90 s**, the ID screen warns "Check your phone's time settings" (§4.4 of the architecture) [1] |

`device-register` and every Edge Function response (`meta.server_time`) also refresh the offset, so this endpoint is only a fallback.

### 6.5 Wallet reads (used with QR screens)
| RPC | Returns | Links |
|---|---|---|
| `get_my_wallet()` | `member_code` and all cards (`active`, `reward_ready`, `frozen`) with title, reward, business name and logo, last stamp time | F07 · STU-52 · correction C15 [2] |
| `get_my_history(p_before?, p_limit ≤ 50)` | Redemptions and stamp actions merged, newest first, each with `reversed` | F21 · STU-55 |
| Realtime `wallet:user:{uid}` (private) | `redemption_confirmed`, `stamp_added`, `reward_redeemed`, `card_frozen` | F07 · BA-12 |
| Realtime `device:{deviceId}` (private) | `revoked` → wipe secret, sign out | D07 |

### 6.6 Brand till status check (P2 placeholder)
`POST https://api.stuco.app/v1/student-status` with a brand API key: `{ id_token | backup_code }` → `{ valid, tier, expires_at }` only, no name (INT-11). It reuses the §6.3 checks without opening a scan session. Specified in the OpenAPI skeleton (Part 3 §15).
