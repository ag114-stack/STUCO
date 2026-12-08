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
and a commented, deliberate `verify_jwt` (every Stage F function is already registered).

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
- **Idempotency**: every state-changing endpoint wraps its action in `withIdempotency`, which
  claims the key before the action runs (0021 §20B): an overlapping same-key request waits for
  the first one's stored result (up to 8 s, then 409 `idempotency_conflict` with
  `details.in_progress`, not stored: retry with the same key), so no action ever runs twice in
  parallel for one key. A 5xx or a transport refusal releases the claim; a claim left by a
  crashed worker goes stale after 5 minutes. The
  exceptions are `cron-dispatch`, `notify` and `stripe-webhook` (callers cannot send the
  header; they rely on SQL-level idempotency: claimed queue rows, `svc_claim_stripe_event`),
  and `device-register` (P1 §4.7: its response carries the raw device secret, which must never
  sit in the 48-hour store). `scan` accepts the header but does not require it (a scan without
  one runs once and a retry gets `qr_replayed`). `business-signup` `mode: "check"` only reads.
  `mfa_required`, like `unauthenticated`, is never stored, so a retry after stepping up works.
- **Rate limits**: `RATE_LIMITS` in `@stuco/core/constants` is the only table of numbers. IP
  rules use `await ipHash(ctx)` as the subject, never the address. The address is the
  `X-Forwarded-For` entry `TRUSTED_PROXY_HOPS` places from the right (default 1), so a forged
  prefix cannot change the bucket.
- **Re-authentication**: destructive owner actions (`account-delete`, `business-close`) call
  `requireFreshReauth(ctx, user.id, body.reauth_token, message)` from `_shared/reauth.ts`
  (fresh `otp` / `magiclink` / `oauth` sign-in under 5 minutes old) before `withIdempotency`.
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
  anything parses the body.
- **Maintenance**: enforced by default. Only non-app callers (`health`, `stripe-webhook`,
  `cron-dispatch`, `notify`) pass `maintenance: "skip"`.
- **Logging**: never `console` (ESLint `no-console: error`); the harness writes the one
  allow-listed log line per request. Never put bodies, emails, codes or coordinates in an
  `ApiError` `cause` that is not a short code.
- **Environment**: read variables only through `_shared/env.ts` (fail closed). New variables
  go into `env.ts` and `docs/runbooks/environment-setup.md` in the same PR.
- **Messaging**: only `notify` calls Resend or Expo Push; only `cron-dispatch` imports
  `_shared/posthog.ts`. ESLint enforces both.

## Testing

`pnpm test:functions` runs every `*.test.ts` here with **no permissions**: no network, no
environment, no database. `_shared/testing/mod.ts` provides:

| Helper | What it does |
| --- | --- |
| `createTestHarness({ env?, printLogs?, idempotencyWait? })` | Installs the test environment, the fetch stub and the Supabase fake, captures console output and resets module caches (the in-flight duplicate wait is 1 s unless `idempotencyWait` says otherwise). Use `using t = createTestHarness();` |
| `deferred()`, `until(condition)` | Hold an RPC open (`await gate.promise` in an `onRpc` handler) and wait for a condition, to test two overlapping same-key requests |
| `t.invoke(options, handler, request)` | Runs the handler through the full `serve()` pipeline; returns `{ status, data, error, meta, headers, logLine }` |
| `t.db` (`FakeSupabase`) | `addUser({ aal, isAnonymous, claim, adminRole })` → `{ id, jwt }`; `onRpc(name, fnOrValue)`; `sqlError("code", details)`; `setFlag`, `setMaintenance`, `setTable`, `addAdmin`; `rpcCalls(name)` records `args`, `role` (service/user) and `userId`; built-in idempotency store (claims, `status: null` while pending) and rate-limit counter; `unhandledRpcs` lists RPCs without a stub |
| `t.net` (`FetchStub`) | `on(method, urlOrPrefixOrRegExp, (req) => Response)`; `calls`, `callsTo(fragment)`, `unmatched`. Helpers: `jsonResponse`, `stripeErrorResponse`, `turnstileResponse`, `STRIPE_API`, `POSTHOG_EU_API` |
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
shared module.

Integration against the real local stack (RLS, SQL errors) is covered by pgTAP in
`supabase/tests/`; Edge unit tests stub the RPCs.

## Running locally

Set the variables listed in
[`docs/runbooks/environment-setup.md`](../../docs/runbooks/environment-setup.md#edge-function-environment)
in an env file **outside the repo** and run:

```bash
pnpm exec supabase functions serve --env-file /tmp/stuco-functions.env
```

Checks before a PR: `pnpm check:functions`, `pnpm test:functions`, `pnpm lint:functions`.
After adding an npm/jsr dependency to `deno.json`, run `deno install` once (without
`--frozen`) to update `deno.lock`, then confirm `pnpm check:functions` passes.
