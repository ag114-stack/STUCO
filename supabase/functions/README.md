# Edge Functions

Deno Edge Functions for STUCO. The contract for every endpoint (request, response, errors,
idempotency, rate limit) is in `docs/api/` (Parts 1–3 and Appendix A). The guardrails are in
[`supabase/CLAUDE.md`](../CLAUDE.md) and the root `CLAUDE.md`. This file explains how to build
one function on the shared harness in `_shared/`.

## How to write a function

### Layout

```text
supabase/functions/<name>/
  handler.ts        # options + handler (everything testable)
  index.ts          # two lines: serve(options, handler)
  handler.test.ts   # Deno tests using _shared/testing
```

`index.ts` only starts the server, so tests can import `handler.ts` without opening a port:

```ts
// index.ts
import { serve } from "../_shared/http.ts";
import { handler, options } from "./handler.ts";

serve(options, handler);
```

Register the function in `supabase/config.jsonc` with `"import_map": "./functions/deno.json"`
and a commented, deliberate `verify_jwt`. The comment names the caller, the spec section and how
the caller is verified inside the function.

**`verify_jwt` rule.** Stage F entries keep their setting: `true` for JWT callers, `false` only
where the caller cannot hold a JWT (guest forms, providers, internal secrets, pg_cron). **Every
Stage G function is registered with `verify_jwt: false`** (decided for Stage G): the gateway JWT
check is off for compatibility with the new publishable (`sb_publishable_…`) and secret
(`sb_secret_…`) API keys, which are not JWTs. The caller is still verified inside every function
(`requireUser`, `requireAdmin`, `optionalUser`, the `x-revalidate-secret` shared secret or the Svix
signature), so turning the gateway check off never makes a function public by accident. A new
function follows the Stage G rule.

### Functions

One folder per function. Each `handler.ts` header comment lists the spec section, the PRQ IDs and
the server steps in order; the built-endpoint index is API Part 3 §16.1.

| Area | Stage E–F | Stage G |
| --- | --- | --- |
| Student and account | `profile-bootstrap`, `verify-uni-start`, `verify-uni-confirm`, `device-register`, `account-delete`, `account-delete-cancel` | `student-device-revoke`, `referral-attach`, `waitlist-join` (guests and students), `data-export` (admin mode; self-service is P1b and answers 403 `feature_disabled`) |
| Redemption and stamps | `redeem-swipe`, `reveal-code`, `scan`, `scan-action` | `undo`, `stamp-correct`, `affiliate-click` |
| Business | `business-signup`, `business-submit`, `invite-send`, `invite-accept`, `branch-create`, `device-link-create`, `device-link-claim`, `device-revoke`, `report-create` | `team-remove`, `branch-set-status`, `offer-live-edit`, `places-proxy`, `media-sign` |
| Billing | `stripe-checkout`, `stripe-webhook`, `billing-loyalty-toggle`, `business-close` | (the launch-date schedule shift runs in `admin-city-launch-date` and `cron-dispatch`) |
| Admin | `appeal-decide` | `admin-business-create`, `admin-business-import`, `admin-city-launch-date`, `admin-restore`, `admin-owner-recovery`; backend sign-off: `admin-user-signout` |
| Partner and trust | `partner-apply`, `appeal-submit`, `privacy-complaint-submit` | `partner-payout-details` |
| Internal and providers | `health`, `notify`, `cron-dispatch` | `revalidate-web` (shared secret), `resend-webhook` (Svix) |

`cron-dispatch` keeps one file per job: `deletion.ts`, `reconcile.ts`, `guarantee.ts`,
`storage.ts`, and from Stage G `staff-cleanup.ts` (weekly `staff_user_cleanup`), `relay.ts`
(`broadcast_relay`, the Realtime messages of pg_cron jobs) and `schedule-shift.ts` (hourly
`billing_schedule_shift`). `deleteAuthUser` lives in `common.ts`, shared by the deletion and
clean-up jobs.

### The handler, in order

```ts
// handler.ts — `redeem-swipe` (API Part 2 §7.1)
import { RedeemSwipeReq } from "@stuco/core/schemas/redemption.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { requireNotKilled } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = { name: "redeem-swipe", methods: ["POST"], clientVersion: true } as const satisfies ServeOptions;

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx); //                  1. who (401)
  await requireNotKilled(ctx, "kill_swipe_redemption"); // 2. feature switch (403 feature_disabled)
  return withIdempotency(ctx, { userId: user.id }, async () => { // 3. claim the key or replay
    await enforceRateLimit(ctx, "redeem-swipe", user.id); // 4. rate limit (429), after a replay miss
    const body = await parseBody(ctx, RedeemSwipeReq); //  5. validate (422)
    const result = await rpc(serviceClient(ctx), "redeem_offer", { p_user: user.id /* … */ }); // 6. SQL decides
    ctx.log.entityId = body.offer_id; //                   7. one UUID for the log line
    return ok(result); //                                  8. validate RPC output with zod before returning
  });
};
```

Rules the harness relies on:

- **Rate limits come after the replay** (CLAUDE.md rule 2): every Edge limit of an idempotent
  endpoint is counted inside the `withIdempotency` action, after the lookup has missed and
  before validation, so a retry of a completed request gets its stored result and is never
  refused with 429 or charged quota. Exceptions: the shared admin limit inside `requireAdmin`
  (counted with the admin check, before the lookup), a `scan` caller refused by
  `svc_assert_scanner` (counted so non-scanners are limited too), and `business-signup`
  `mode: "check"` (not idempotent).

- **Callers**: `requireUser` (any session), `optionalUser` (public + signed in),
  `requireAdmin(ctx, roles)` (admin table row + `aal2`, else `mfa_required`; also counts the
  admin rate limit), `requireCronSecret` (pg_cron callers). Authorisation itself stays in SQL.
  `_shared/business-caller.ts` picks the owner or admin path for `branch-create` and
  `branch-set-status` (anyone else gets 403 `not_allowed` before the business's quota is
  counted) and gives the device functions an `activeMemberRole()` pre-check; SQL still decides.
- **Idempotency**: every state-changing endpoint wraps its action in `withIdempotency`, which
  claims the key before the action runs (0021 §20B): an overlapping same-key request waits for
  the first one's stored result (up to 8 s, then 409 `idempotency_conflict` with
  `details.in_progress`, not stored: retry with the same key), so no action ever runs twice in
  parallel for one key. A 5xx or a transport refusal releases the claim; a claim left by a
  crashed worker goes stale after 5 minutes. The
  exceptions are `cron-dispatch`, `notify`, `stripe-webhook` and `resend-webhook` (callers
  cannot send the header; they rely on SQL-level idempotency: claimed queue rows,
  `svc_claim_stripe_event`, `svc_claim_resend_event`), `revalidate-web` (internal, secret-gated,
  changes no STUCO state), `media-sign` (signs an upload, changes no server state),
  `places-proxy` (read only), and `device-register` (P1 §4.7: its response carries the raw
  device secret, which must never sit in the 48-hour store). `scan` accepts the header but does
  not require it (a scan without one runs once and a retry gets `qr_replayed`).
  `business-signup` `mode: "check"` only reads. `unauthenticated`, `mfa_required`,
  `reauth_required` and `payload_too_large` are never stored, so a retry after signing in,
  stepping up or trimming the body works.
  - **Replays** keep the stored status and add `meta: { request_id, server_time, replayed: true }`,
    for stored errors too.
  - **Guest scope**: signed-out callers use `withIdempotency(ctx, { guest: true }, …)`
    (`waitlist-join`, signed-out `privacy-complaint-submit`). The scope is an HMAC under
    `RATE_LIMIT_IP_SALT` of a valid `X-Stuco-Installation` value (`[A-Za-z0-9._:-]{8,128}`) or,
    without one, of the salted IP hash; the stored key is `g1.` + SHA-256 of scope and key, with
    `p_user` null. Two guests never share or replay each other's result, and the raw
    installation id or IP is never stored or logged.
- **Timestamps**: success data and error `details` are normalised to UTC `Z` by `@stuco/core/time`
  (`normaliseTimestamps`, microseconds kept) in `http.ts`, and stored responses are normalised
  before they enter the 48 h store, so a replay looks the same as the first answer (D75).
- **Broadcasts** (`_shared/realtime.ts`, D75): 0022 code never broadcasts from SQL. An RPC that
  announces something returns a top-level `_broadcasts` array; the handler calls
  `takeBroadcasts(raw)` before any zod parse, response or store, then `sendBroadcasts(ctx,
  messages)` after the RPC has committed, inside the idempotent action, only when neither the
  harness nor SQL reports a replay. Best effort: 2 s timeout, chunks of 100, never throws, a
  failure is reported to Sentry as `broadcast_failed`. pg_cron jobs hand their messages to
  `private.relay_broadcasts`, which reaches `cron-dispatch` `broadcast_relay`.
- **Revalidation** (`_shared/revalidate.ts`): after a change to a public page, call
  `svc_revalidate_tags(entity, id)` then `revalidateTags(ctx, tags)` (Appendix A2 tags only:
  `offer:{id}`, `branch:{id}`, `business:{slug}`, `city:{slug}`). It never fails the request:
  one background retry after 30 s, then Sentry issue `revalidate_failed`.
- **Training mode** (BA-18): `scan` recognises the test QR (`TRAINING_QR_TOKEN`) before
  `svc_assert_scanner` and opens a `private.training_sessions` row; `scan-action` with
  `training: true` calls only `svc_training_action`. Nothing is counted, broadcast or captured.
- **Rate limits**: `RATE_LIMITS` in `@stuco/core/constants` is the only table of numbers. IP
  rules use `await ipHash(ctx)` as the subject, never the address. The address is the
  `X-Forwarded-For` entry `TRUSTED_PROXY_HOPS` places from the right (default 1), so a forged
  prefix cannot change the bucket. A rule with an `overLimitMessage` (the privacy-complaint
  limits) sends that copy with the 429 instead of the generic message.
- **Re-authentication**: destructive owner actions (`account-delete`, `business-close`) call
  `requireFreshReauth(ctx, user.id, body.reauth_token)` from `_shared/reauth.ts` (fresh `otp` /
  `magiclink` / `oauth` sign-in under 5 minutes old) before `withIdempotency`. A missing or stale
  token is 403 `reauth_required` (D74).
- **Body size**: `parseBody` and `readBodyText` refuse an oversized body (by `Content-Length` or
  while streaming) with 413 `payload_too_large`, never stored.
- **Settings and location**: `integerSetting(ctx, key)` (`_shared/settings.ts`, cached 15 s,
  falling back to the core seed) and the device and geofence steps in `_shared/location.ts`.
- **Caller email**: `AuthedUser.email` / `emailConfirmed` come from Supabase Auth; never take
  a login email from the request body.
- **Kill switches / flags**: `requireNotKilled(ctx, "kill_…")` (enabled = killed) and
  `requireFlag(ctx, key)` (enabled = on); both answer 403 `feature_disabled`.
- **CAPTCHA**: `verifyTurnstile(ctx, body.captcha_token)` on public forms, inside the
  `withIdempotency` action. Do not forward the Idempotency-Key to siteverify: it would let one
  solved token pass again under that key for its lifetime. A completed request is replayed
  without re-verifying; a retry after a 5xx needs a fresh widget token.
- **Stripe**: `stripeCall((s) => s.x.create(params, stripeRequestOptions("purpose", ourId)))`;
  every write carries a deterministic idempotency key. Webhooks:
  `verifyStripeWebhook(await readBodyText(ctx, STRIPE_WEBHOOK_MAX_BYTES), signature)` before
  anything parses the body. `_shared/billing-sync.ts` holds the internal billing steps:
  `syncBranchBilling` (Year 1 extra-location charge, Stage F), `queueManualBranchBilling` (BP-106
  flag `location_billing_auto` off: the branch waits in the admin queue, no Stripe call) and the
  launch-date schedule shift (`processScheduleShifts`, `shiftRenewalScheduleStart` with a
  per-move `generation` in the Stripe idempotency key and a read-back of the schedule).
- **Other providers** (Stage G, each behind a mocked `t.net` stub in tests): `_shared/places.ts`
  (Google Places API New for `places-proxy` only: field masks, session tokens, 3 s timeout,
  per-isolate details cache of 10 minutes and 500 places, no cache table), `_shared/cloudinary.ts`
  (local SHA-1 upload signing for `media-sign`: the server fixes folder, preset, public id and
  timestamp), `_shared/svix.ts` (`verifySvix` on the raw body for `resend-webhook`: ±5 minutes,
  constant-time compare of every `v1` entry, `webhook-*` header fallback).
- **Other Stage G helpers**: `_shared/staff-devices.ts` (sign out, then delete only anonymous
  Auth users of revoked staff devices; used by `business-close` and `branch-set-status`) and
  `_shared/csv.ts` (RFC 4180 reader for `admin-business-import`).
- **Maintenance**: enforced by default. Only non-app callers (`health`, `stripe-webhook`,
  `resend-webhook`, `revalidate-web`, `cron-dispatch`, `notify`) pass `maintenance: "skip"`.
- **Errors to Sentry** (`_shared/sentry.ts`): `http.ts` calls `captureServerError` for every 5xx.
  It is a zero-dependency envelope client over fetch (`SENTRY_DSN`; unset means off) with
  `sendDefaultPii: false`, no traces, no breadcrumbs and a `beforeSend` scrubber that keeps only
  the tags `fn`, `code`, `request_id` and `env`. Configured states (`maintenance`, and
  `places_unavailable` when the Places key is missing) are not reported. Use `captureIssue(ctx,
  code)` for a degraded path that still answered (for example `broadcast_failed`,
  `revalidate_failed`).
- **Logging**: never `console` (ESLint `no-console: error`); the harness writes the one
  allow-listed log line per request. Never put bodies, emails, codes or coordinates in an
  `ApiError` `cause` that is not a short code.
- **Environment**: read variables only through `_shared/env.ts` (fail closed). New variables
  go into `env.ts` and `docs/runbooks/environment-setup.md` in the same PR.
- **Messaging and analytics**: only `notify` calls Resend or Expo Push (`resend-webhook` only
  receives Resend's events); only `cron-dispatch` imports `_shared/posthog.ts` (person
  deletion). Server-side event capture goes only through `_shared/analytics.ts`
  (`analyticsSubject` + `captureServerEvent`): consent-gated through `svc_analytics_identity`,
  identified by `analytics_id` only, `$ip: null` and GeoIP off, nothing sent for staff devices or
  without `POSTHOG_PROJECT_API_KEY`. ESLint enforces the Resend, Expo and `posthog.ts` rules.

## Testing

`pnpm test:functions` runs every `*.test.ts` here with **no permissions**: no network, no
environment, no database. `_shared/testing/mod.ts` provides:

| Helper | What it does |
| --- | --- |
| `createTestHarness({ env?, printLogs?, idempotencyWait? })` | Installs the test environment, the fetch stub and the Supabase fake, captures console output and resets module caches (the in-flight duplicate wait is 1 s unless `idempotencyWait` says otherwise). Use `using t = createTestHarness();` |
| `deferred()`, `until(condition)` | Hold an RPC open (`await gate.promise` in an `onRpc` handler) and wait for a condition, to test two overlapping same-key requests |
| `t.invoke(options, handler, request)` | Runs the handler through the full `serve()` pipeline; returns `{ status, data, error, meta, headers, logLine }` |
| `t.db` (`FakeSupabase`) | `addUser({ aal, isAnonymous, claim, adminRole })` → `{ id, jwt }`; `onRpc(name, fnOrValue)`; `sqlError("code", details)`; `setFlag`, `setMaintenance`, `setTable`, `addAdmin`; `rpcCalls(name)` records `args`, `role` (service/user) and `userId`; built-in idempotency store (claims, `status: null` while pending) and rate-limit counter; `unhandledRpcs` lists RPCs without a stub |
| `t.net` (`FetchStub`) | `on(method, urlOrPrefixOrRegExp, (req) => Response)`; `calls`, `callsTo(fragment)`, `unmatched`. Helpers: `jsonResponse`, `stripeErrorResponse`, `turnstileResponse`, `STRIPE_API`, `POSTHOG_EU_API`; Stage G: `TEST_SENTRY_DSN`, `SENTRY_ENVELOPE_URL`, `stubSentry()`, `sentryEnvelopes()`, `REALTIME_BROADCAST_URL`, `broadcastCalls()` |
| `t.db` Realtime | The fake serves the Realtime broadcast endpoint: `t.db.broadcasts`, `t.db.broadcastRequests`, `setBroadcastFailure(status \| "network")` to simulate an outage. `t.invoke` waits for background Sentry sends before returning |
| `t.logs` | Captured lines; `assertNotContains(email, code, …)` checks no PII reached a log |
| `t.context(name, request)` / `buildRequest(name, request)` | A `RequestContext` or `Request` for testing helpers directly |
| `stripeTestSignature(payload, TEST_STRIPE_WEBHOOK_SECRET)` | A valid `Stripe-Signature` header (from `_shared/stripe.ts`) |

```ts
import { assertEquals } from "@std/assert";
import { createTestHarness, sqlError } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

Deno.test("redeem-swipe maps sold_out", async () => {
  using t = createTestHarness();
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("sold_out");
  });
  const res = await t.invoke(options, handler, { body: { offer_id: "…" }, user: student });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "sold_out");
  assertEquals(t.db.rpcCalls("redeem_offer")[0]?.role, "service");
});
```

Resend and Expo Push stubs belong in `notify`'s own tests (their hosts may only appear under
`supabase/functions/notify`). `_shared/testing/harness.test.ts` has worked examples for every
shared module, and `_shared/conventions.test.ts` covers the Stage G conventions (Z timestamps,
replay `meta`, guest scope, 413, `reauth_required`, `overLimitMessage`). `FakeSupabase` does not
serve Storage or the Auth admin API: tests that need them (`media-sign`, `data-export`,
`admin-owner-recovery`) put a small fetch intercept in front of it (`cron-dispatch/test_helpers.ts`
`interceptSupabase`).

Integration against the real local stack (RLS, SQL errors) is covered by pgTAP in
`supabase/tests/`; Edge unit tests stub the RPCs.

## Running locally

Set the variables listed in
[`docs/runbooks/environment-setup.md`](../../docs/runbooks/environment-setup.md#edge-function-environment)
in an env file **outside the repo** and run:

```bash
pnpm exec supabase functions serve --env-file "$HOME/.config/stuco/functions.env"
```

Checks before a PR: `pnpm check:functions`, `pnpm test:functions`, `pnpm lint:functions`.
After adding an npm/jsr dependency to `deno.json`, run `deno install` once (without
`--frozen`) to update `deno.lock`, then confirm `pnpm check:functions` passes.
