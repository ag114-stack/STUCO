# ADR-018: Build the P1 Edge Functions to the spec names, with the Stage F billing, privacy, scan and idempotency rules

> Source: Stage F (P1 Edge Functions and migration `0021_api_support.sql`), decisions A–G and the security corrections adopted with them, approved on 2026-12-08. Implemented in `supabase/migrations/0021_api_support.sql` and the 29 Stage F functions under `supabase/functions/`. Builds on ADR-005 (the server decides), ADR-012 (Stripe Subscription Schedules), ADR-013 (central `notify`), ADR-015 (PostHog and Sentry), ADR-016 (QR token and backup code) and ADR-017 (error envelope).

## Status

Accepted

## Date

2026-12-08

## Context

Stage F built the Bath Lite P1 Edge Functions and the SQL they need. The request listed functions under working names that differ from the API spec. The spec itself (API Parts 1–3 and Appendix A) left several questions open, or answered them in ways the Stage C decisions and the migrations have since overtaken:

- **Names.** Several requested names (for example a combined verification endpoint, `offer-create`, `offer-submit`, `set-loyalty`, `marketing-opt-out`) have no spec section, while the spec already names the same work differently.
- **Founding Partner checkout.** `docs/product/bath-lite-scope.md` Flow 23 said "Stripe Payment Link", while API Part 3 §10.1 specifies a payment-mode Checkout Session backed by `fp_reservations`, so that sold-out places can never be oversold (D28, D29, BP-100, INF-27).
- **Loyalty toggle.** BP-100 covers both Founding Partner Year 1 and Pro, but no Pro subscription can exist before Year 1 ends in September 2028 (D28, ADR-012).
- **Student Guarantee target.** Part 3 §10.7 says the target is "never edited afterwards" once the HESA population is locked, while §11.6 lists the target and deadline as editable on `cities` (D28, D29).
- **PostHog deletion.** Appendix A1 deletes the PostHog person in `account_delete_finalise`, but nothing recorded whether that had worked, and a deletion cancelled during the 7-day grace (D05) must not lose analytics history that was never deleted (D57, D59).
- **Kill switches.** The analytics dictionary §7 proposed three Mirror kill switches (`kill_swipe_redemption`, `kill_code_reveal`, `kill_affiliate`), which were not seeded (OQ-GAP-08), and the meaning of `enabled` for a kill switch was not written down.
- **Public forms and IP limits.** API Part 1 §1.10 has IP-keyed limits and CAPTCHA on public forms, but no salt for hashing IP addresses (OQ-GAP-44) and no server-side CAPTCHA secret.
- **Scan order.** Part 1 §6.3 checked the device before the MAC, never consumed backup codes and capped backup lookups per staff device only (OQ-GAP-20, OQ-GAP-21, OQ-GAP-22; ADR-016 Consequences).
- **Idempotency.** CLAUDE.md rule 2 requires an `Idempotency-Key` on every state-changing endpoint, but some callers cannot send one (pg_cron, Stripe) and `device-register` returns a raw secret that must never be stored.

## Decision

We will build the P1 Edge Functions to the following rules.

1. **Spec names win.** Functions are named as in the API spec: `redeem-swipe` (method A) and `reveal-code` (method C); `verify-uni-start` and `verify-uni-confirm`; `invite-accept`; `privacy-complaint-submit`; `cron-dispatch`. Requested names with no spec section map to existing spec work: `offer-create` → the RPC `quick_create_offer` (`client_ref` required, Part 2 §9.11); `offer-submit` → the existing RPC `submit_offer`; `marketing-opt-out` → the RPCs `set_business_marketing_opt_out` (server-stamped) and `set_marketing_consent` for students; `set-loyalty` → the Edge Function `billing-loyalty-toggle`. `data-export` is the admin mode of `data-export` / `account-delete` (Part 3 §11.4) and is deferred to Stage G.
2. **Founding Partner checkout is a Checkout Session with a reservation (decision C).** `stripe-checkout` reserves a place in `fp_reservations` under the city lock, then creates a payment-mode Checkout Session with `setup_future_usage: 'off_session'` (Part 3 §10.1). The Checkout Session's `expires_at` is the reservation expiry plus 31 minutes, because Stripe needs at least 30 minutes. `stripe-webhook` applies Founding Partner only when `payment_status = paid`, the session id matches the reservation and the pre-tax `amount_subtotal` equals the server price (VAT is added on top by Stripe automatic tax, so `amount_total` would never match), and refunds instead of applying when SQL answers `refund_required`. It also handles `subscription_schedule.canceled`. A mid-term extra location in Year 1 is charged by the internal `billing-sync` module, called from `branch-create`. There is no Payment Link.
3. **`billing-loyalty-toggle` serves Founding Partner Year 1 only (decision B).** It freezes or restores cards through the service-role wrapper `public.svc_set_loyalty_state` (which calls `private.set_loyalty_state`) and edits the Loyalty item on the renewal Subscription Schedule. The Pro path answers 403 `feature_disabled`; it cannot be reached before September 2028.
4. **The Guarantee target locks with the population (decision D).** `cities.guarantee_target` can be edited until `student_population_locked_at` is set. After that it is locked, including a change from null to a value (trigger `private.tg_lock_student_population`). `guarantee_deadline` stays editable, because it follows `launch_at` (D28).
5. **PostHog deletion happens at finalise, with a ledger (decision E).** `account-delete` does not touch PostHog. When `cron-dispatch` runs `account_delete_finalise` after the 7-day grace, `svc_prepare_account_deletion` records each `analytics_id` in `private.analytics_deletions`, which holds only the pseudonymous id. The PostHog person is deleted after that, and the ledger row is confirmed. An unconfirmed row is retried daily (`job_account_deletion_finalise` dispatches with empty `user_ids`). `_shared/posthog.ts` is imported only by `cron-dispatch`.
6. **Kill switch semantics and the three Mirror flags (decision F).** `kill_swipe_redemption`, `kill_code_reveal` and `kill_affiliate` are seeded in `public.feature_flags` with `enabled = false`. For a kill switch, `enabled = true` means **killed**: the Edge Function answers 403 `feature_disabled` (`requireNotKilled`). A release flag keeps the opposite meaning (`enabled = true` means on, `requireFlag`). The five PostHog-only flags in analytics §7 are not Mirror flags and are not seeded.
7. **Turnstile and salted IP hashing (decision G).** Public forms (`business-signup`, `partner-apply`, `privacy-complaint-submit` when signed out) verify a Cloudflare Turnstile token on the server with `TURNSTILE_SECRET_KEY`. IP-keyed limits use `ipHash(ctx)`: an HMAC, keyed with `RATE_LIMIT_IP_SALT`, of the address bucket (the full IPv4 address, or the IPv6 /64), so no raw address reaches `private.rate_limits`. The address is the `X-Forwarded-For` entry `TRUSTED_PROXY_HOPS` places from the right (default 1, valid values 1–5). Both secrets fail closed when missing, and an invalid hop count fails closed too.
8. **Scan order (rewrites Part 1 §6.3, with ADR-016).**
   1. `requireUser`. The per-scanner `scan` limit (60 per minute) is counted for every scan that runs (after a same-key replay misses, rule 10) and for every caller `svc_assert_scanner` refuses.
   2. `svc_assert_scanner(scanner, null, branch)` runs **first**, before any token is parsed or consumed.
   3. QR tokens: parse; `svc_device_secret_status` (one row); an unknown device or a deleted secret gives `qr_invalid`; MAC in constant time; window ±1. Only **after** a valid MAC: `device_revoked`, then `account_inactive`. Then consume the nonce (`qr_replayed`).
   4. Backup codes: the per-scanner `scan.backup` counter (5 per minute, own key prefix) is hit before `svc_backup_devices`; the per-student `scan.backup.student` counter (10 per minute across all scanners) is keyed by the returned `user_id`, never the member code, and hit before any suffix check. A matched code is consumed as `"B." + suffix` at its `backupWindow`, so it is single use.
   5. `Idempotency-Key` is **optional** on `scan`. With a key, only `{session_id, expires_at, token_type, preselected_offer_id}` is stored, never student data. A replay rebuilds the badge and options with `svc_scan_session_replay`, and after the session expires the replay answers `session_expired`. Without a key, a retry gets `qr_replayed`.
   6. `scan-action` and `undo` are limited per scanner (staff device, or business user for owner and manager phones).
9. **Idempotency exceptions.** Every state-changing Edge Function requires `Idempotency-Key` except:
   - `device-register`: not idempotent by design (Part 1 §4.7). Every call rotates the secret, and the raw secret must never sit in the 48-hour store.
   - `cron-dispatch`, `notify` and `stripe-webhook` (later `resend-webhook`): the callers (pg_cron through `pg_net`, Stripe, Resend) cannot send the header. These rely on SQL-level idempotency instead: jobs re-read state before acting, queue rows are claimed, and `svc_claim_stripe_event` claims each event.
   - `scan`: accepts the header but does not require it (rule 8.5).

   `business-signup` `mode: "check"` only reads. `mfa_required` and `unauthenticated` are never stored, so a retry works after the caller steps up.
10. **Keys are claimed before the action; limits are counted after the replay (Stage F review).** `withIdempotency` claims the key with `svc_idempotency_claim` (`0021` §20B) before the action runs, so a same-key request that arrives while the first is in flight waits for its stored result (up to 8 s, then 409 `idempotency_conflict` with `details.in_progress`, never stored; the client retries with the same key) and never runs the action a second time. Most wrapped actions have no SQL-level key of their own (`svc_add_branch`, `svc_create_invite`, `svc_business_signup`), so this, not the SQL layer, is what stops a second branch, invite or business. A 5xx or a transport refusal releases the claim; a claim older than 5 minutes (a crashed worker) is taken over. `branch-create` also has a SQL key (`branches.client_ref`) because it charges money. Every Edge rate limit of an idempotent endpoint is counted inside the action, after the replay has missed, so a retry of a completed request is never refused with 429 (CLAUDE.md rule 2). Turnstile tokens are verified as single use: the Idempotency-Key is not forwarded to siteverify.

## Consequences

- **Easier.** The function names match the spec, the PRQ links and the test plan, so nobody has to translate. The Checkout Session can never oversell the city's places, and a paid session that arrives too late is refunded automatically. Kill switches fail safe: a missing row or `enabled = false` leaves the feature working.
- **Privacy.** PostHog deletion is retried until confirmed, and the ledger never holds the auth user id (D57, D59). No raw IP address is stored. A scan replay never copies a student's name into the idempotency store (CLAUDE.md rule 3).
- **Security.** A forged QR token can no longer learn whether a device is active. A typed backup code works once, and guessing is capped per scanner and per student, which bounds ADR-016's risk sizing.
- **Harder.**
  - Flow 23 and the test cases that assumed a Payment Link change wording.
  - BP-100's Pro path stays unbuilt until P1b.
  - `TRUSTED_PROXY_HOPS` must be confirmed against the deployed Supabase gateway before the IP limits count as binding. Until then the per-user limits are the ones relied on.
  - A typed backup code retried without an `Idempotency-Key` after a dropped connection gets `qr_replayed` until the next minute's code, so the Business app should always send a key.
  - Four provisional rate limits (`appeal-submit`, `privacy-complaint-submit` user and IP, the `business-signup` check, the device-link refresh cap) need a founder decision.
- **Follow-up.**
  - API Parts 1–3 and Appendix A are amended in place, citing this ADR.
  - Deferred items and spec deviations are recorded in `docs/decisions/open-questions.md` §6, "Stage F".

## Alternatives Rejected

### Keep the requested working names

New names would have split each endpoint across two vocabularies (spec and code). They would also have broken the PRQ, test-plan and analytics links that already use the spec names. Renaming the spec instead would have touched far more files than renaming the request.

### Stripe Payment Link for Founding Partner Year 1

A Payment Link cannot hold a place while the business pays, so the last places in a city could be sold twice. It also cannot carry the reservation id, and it cannot save the card for the renewal schedule. The Checkout Session with `fp_reservations` is what API Part 3 §10.1 and ADR-012 already assume.

### Build the Pro Loyalty path now

No Pro subscription can exist before Year 1 ends (D28), so the code could not be exercised against real data until September 2028. Answering `feature_disabled` keeps the surface honest and leaves BP-100's Pro criteria to P1b.

### Delete the PostHog person when deletion is requested

A deletion cancelled during the 7-day grace (D05), or by signing in again, would already have lost the person's analytics history. And without a ledger, a failed PostHog call would go unnoticed.

### Treat `enabled = true` as "feature on" for kill switches

That reading makes a missing or default row disable redemption. A kill switch has to fail open for the feature and closed only when an operator acts.

### Make `Idempotency-Key` required on `scan`

The Business app as specified (Part 1 §6.3, "Not needed") sends no key, and a replayed QR token is refused by design. Requiring the key would break that client for no safety gain. An optional key fixes the backup-code retry case without breaking it.
