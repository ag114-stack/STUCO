# Security design

> Source: STUCO Technical Architecture Document v1.0 — §8.

## 8. Security design

### 8.1 Signed rotating QR tokens

**Secret provisioning:**

1. At login, `device-register` generates a random 32-byte secret for this installation.
2. It's stored **encrypted** in `private.device_secrets` (`pgp_sym_encrypt` with a master key kept in **Supabase Vault**, plus a `key_version` so the master key can be rotated).
3. It's returned **once** over TLS. The app stores it in **expo-secure-store** with `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, so it isn't included in iCloud or Android backups.
4. It's rotated on new login, when the device is revoked, and every 90 days.

**Token format** (`base64url`, about 68 characters for an ID QR and 90 for an Offer QR ([ADR-016](../decisions/adr/ADR-016-qr-token-and-backup-code.md)), which gives a QR that's easy to scan):

```
S1.{t}.{d}.{w}.{o}.{n}.{mac}
```

| Field | Meaning |
| ----- | ----- |
| `S1` | Format version |
| `t` | `I` = ID QR · `O` = Offer QR |
| `d` | Device ID (UUID as 22-character base64url). Tells the server which secret to use |
| `w` | Time window = `floor(unix_seconds / 30)` |
| `o` | Offer ID for `O` tokens. `-` for `I` tokens |
| `n` | 4 random bytes made on the phone (works offline). Lets a fresh token be shown within the same window |
| `mac` | `base64url(HMAC-SHA256(secret, "S1\|t\|d\|w\|o\|n")[0..16])`: the first 16 bytes of an HMAC-SHA256, keyed with the device secret, over the other fields joined with `\|` (definition: [API Part 1 §6.2](../api/edge-functions-part-1.md)) |

**Server checks, in order:**

1. Parse and check the version.
2. Look up the device: it must exist, not be revoked, and belong to an `active` profile.
3. Decrypt the secret (service role only, in a `SECURITY DEFINER` function).
4. Recompute the HMAC and compare in **constant time**.
5. `|server_window − w| ≤ 1`, so a token is valid for about 30–90 s depending on when it was made.
6. **Stop reuse:** insert `(device_id, w, n)` into `private.used_qr_tokens`, which has a unique constraint. If it's already there (`svc_consume_qr_token` returns false), return `qr_replayed`.
7. Open a **scan session** (2 min) so staff can do several things after one scan (e.g. redeem an offer and add a stamp) without scanning again.

**Member code** (also called the backup code; when the camera doesn't work): `K7P4Q-42X` (D10, founder decisions 2026-12-08 §2.2).

* `K7P4Q` = a stable 5-character member code, stored on the profile (`profiles.member_code`). It was 3 characters in the original design; correction C8 in [`supabase/migrations/README.md`](../../supabase/migrations/README.md) §4 raised it to 5 (about 33M combinations) because 3 characters isn't enough for 495k students. The 5-character code is decided (D10; OQ-DEC-02 closed). Crockford base32, so no I, L, O or U.
* `42X` = 3 Crockford base32 characters derived from `HMAC(secret, floor(unix/60))`. The exact derivation (top 15 bits of `HMAC-SHA256(secret, "B1|" + floor(unix/60))`) is fixed in [ADR-016](../decisions/adr/ADR-016-qr-token-and-backup-code.md). A 60 s window, because typing takes longer. The server accepts the current window ±1. The Business app runs `canonicalBackupCode` on the typed input before calling `scan`, and the server parses it again (OQ-GAP-19 closed).
* Lookup is limited to **5 attempts per minute per staff device** and is logged.

**Clock skew:** the app stores the offset from server time at each sync and uses it when building tokens. If the offset is more than 90 s, it shows "Check your phone's time settings".

**Residual risk (accepted):** a screenshot can be used by someone else within roughly 90 s **if the owner hasn't already used it**. This is reduced by the short window, single use, staff seeing the first name and tier, the 2-device limit, and fraud flags. The method A live screen protects itself differently: a screenshot shows a frozen clock and an old one-time code.

### 8.2 Device limits

| Rule | Implementation |
| ----- | ----- |
| Verified Student: max 2 active devices (D07) | `device-register` revokes the oldest active device, deletes its secret, and broadcasts `device:{id} revoked` so it signs out |
| Members | Soft limit of 5 devices (abuse prevention only) |
| Max 2 new student accounts per phone in 30 days (D06) | `installation_id` is stored in the **iOS Keychain**, which survives reinstalling. On Android, it's in secure storage plus `Settings.Secure.ANDROID_ID` hashed with a salt. Sign-ups are counted per hashed ID. The salted hash is purged after **31 days** (`device.install_hash_retention_days`, D06, D50) |
| Staff devices | One branch per device. Revoking takes effect instantly (row check + deleting the auth user) |
| Device attestation | **P1b option:** Apple App Attest and Google Play Integrity for `redeem-swipe` and `device-register` (⚠️ verify Expo module support and costs) |

### 8.3 Rate limiting

**P1 approach:** a Postgres fixed-window counter. `public.svc_hit_rate_limit(p_key text, p_max int, p_window_s int)` (migration `0013`, service role only) does an `insert … on conflict do update` on `private.rate_limits` and returns whether the caller is still under the limit. This means no extra vendor. If it ever becomes a hot spot, move to Upstash Redis (that would get its own ADR).

| Action | Limit |
| ----- | ----- |
| Login OTP send | Supabase Auth's built-in limits (configure: about 5 per hour per email) plus CAPTCHA on web |
| University code send / attempts | 5 per hour per user, 20 per hour per IP / 5 attempts per code |
| `redeem-swipe` | 10 per minute per user |
| `reveal-code` | 10 per minute per user |
| `scan` | 60 per minute per staff device |
| Backup code lookup | 5 per minute per staff device |
| `report-create` | 10 per day per user |
| `device-link-create` | 10 per hour per business |
| `business-signup` | 5 per hour per IP + CAPTCHA |
| `places-proxy` | 60 per hour per user |
| `affiliate-click` | 30 per minute per user |
| `privacy-complaint-submit` | 10 per day per signed-in user; 20 per hour per IP when signed out, with CAPTCHA (D76, confirmed 2026-12-08). Never silently blocked: over the limit the form says "Email privacy@stuco.app instead" (D58) |
| `appeal-submit` | 3 per day per user (D76, 2026-12-08; was a provisional 10) |
| Stage G functions | `stamp-correct` 30 per hour per user; `student-device-revoke` 20 per hour per user; `team-remove` 30 and `branch-set-status` 20 per hour per business; `media-sign` 60 per hour per user; `admin-business-import` 5 real imports per day per admin; `data-export` 1 per person per day (in SQL). Provisional, marked "⚠️ To set" until the founder confirms (OQ-GAP-94): `waitlist-join` (20 per hour per user; guests 30 per hour per IP and 10 per hour per installation), `referral-attach` 5 per hour, anonymous `places-proxy` 120 per hour per IP, `duplicate_offer` 30 per hour |

The full table, which `packages/core/src/constants/rate-limits.ts` is drift-tested against, is [API Part 1 §1.10](../api/edge-functions-part-1.md#110-rate-limits). On business-scoped limits (`team-remove`, `branch-set-status`, `invite-send` manager invites, `device-link-create`), the caller's right to act for the business is checked from the tables **before** the quota is counted, so a manager or stranger cannot use up an owner's quota (Stage G review).

Until `TRUSTED_PROXY_HOPS` is verified on staging (OQ-GAP-64), per-user and per-device limits stay in place alongside every IP limit (D76).

Going over a limit returns **429** with `retry_after`, and the event is logged so it can feed into fraud flags.

**CAPTCHA:** Cloudflare Turnstile (supported by Supabase Auth, ⚠️ verify) on web sign-up forms, the partner application, the privacy complaint form and anonymous sign-in for staff devices.

### 8.4 Secrets management

| Secret | Where it lives | Who can access | Rotation |
| ----- | ----- | ----- | ----- |
| QR master encryption key | Supabase **Vault** | Read only inside a `SECURITY DEFINER` function | Yearly. `key_version` lets old secrets be re-encrypted gradually |
| Supabase service role / secret key | Edge Function env (automatic), GitHub Actions (migrations only) | Founder, developer | On staff change |
| Stripe secret key and webhook secret | Edge Function secrets | Founder | Yearly, or straight away if leaked |
| Resend API key, Resend webhook secret (`RESEND_WEBHOOK_SECRET`), Cloudinary API secret, Google Places server key, PostHog personal key | Edge Function secrets | Founder, developer | Yearly |
| `CRON_SHARED_SECRET`, `REVALIDATE_SECRET` | Edge secrets + Vercel env | — | Yearly |
| EAS credentials, Apple and Google signing keys | EAS (managed) | Founder (account owner) | Per Apple and Google rules |
| Public keys (Supabase anon/publishable, PostHog project key, Sentry DSN, Maps keys) | App config; the Edge copies of the PostHog project key and the Sentry DSN (`POSTHOG_PROJECT_API_KEY`, `SENTRY_DSN`) are Edge Function secrets | Public | Maps keys **restricted** by bundle ID, SHA-1 and HTTP referrer |

**Decided (D75, OQ-ARCH-08 closed):** hosted projects use Supabase's new **publishable** (`sb_publishable_…`) and **secret** (`sb_secret_…`) API keys. `assertPublishableKey` in `@stuco/api` accepts only `sb_publishable_…` keys and legacy anon JWTs, so a secret key can never be shipped in an app bundle (tightened in Stage G; OQ-VER-35 verifies the shapes on staging).

**Gateway JWT check (Stage G).** Every Stage G Edge Function is registered with `verify_jwt: false` for compatibility with the new publishable and secret keys, which are not JWTs. Each one verifies its caller inside the function (`requireUser` / `requireAdmin` with `auth.getUser`, `optionalUser` plus CAPTCHA for guests, the `x-revalidate-secret` shared secret, or the Svix signature), and authorisation stays in SQL, so the gateway check was defence in depth only ([functions README](../../supabase/functions/README.md)).

**Account hygiene:** every vendor account is **owned by the company email**, with 2FA turned on. The developer gets their own seat, never shared logins. Secrets are never put in code, PRs, chat or tickets, and `gitleaks` runs in CI.

### 8.5 Admin access and 2FA

* Admins sign in on `admin.stuco.app` with email and password, Google or Apple, **and must then complete TOTP MFA** (Supabase Auth MFA). Every admin policy requires `aal = 'aal2'` through `private.is_admin()`. Next.js middleware also sends `aal1` sessions to `/admin/mfa`.
* Admin accounts can only be created by a `super_admin`, using an RPC that's written to the audit log. There's no self sign-up.
* Admin sessions are **shorter**: re-authenticate every **12 h**, enforced in the Next.js middleware from the token's `iat` (D75, OQ-ARCH-09 closed). The admin surface runs on its own host (`admin.stuco.app`).
* **Owners:** optional TOTP MFA for business owners comes in P1b; MFA stays required for every admin (D72).
* **"View as user"** (P1b) is read-only, shows a red banner, and is fully logged.

### 8.6 Audit logging

| What's logged | Fields |
| ----- | ----- |
| Every admin action, every change to settings and flags, plan and billing changes, moderation decisions, content edits, branch moves and merges, ownership transfers, device links and revocations, manual stamp corrections, data exports and deletions, case outcomes, partner payouts, appeal decisions, privacy complaint handling, delayed-launch refunds, business closures (`business.close`) | `id, at, actor_id, actor_type (student, business_user, staff_device, admin, system), action, entity, entity_id, before (jsonb, minimal), after (jsonb, minimal), reason, ip_hash, request_id` |

* **Append-only:** no update or delete grants for anyone except the retention job (service role). A trigger rejects updates.
* **Minimal personal data:** IDs rather than names, and hashed IPs.
* **Retention:** 24 months (**decided in D50**, setting `retention.audit_months`). Deleted only by `job_retention` with the retention flag set.
* Viewed in `/admin/audit`, filterable by entity and actor.

### 8.7 OWASP mapping

**OWASP Top 10 (2021):**

| Risk | Main controls |
| ----- | ----- |
| A01 Broken access control | RLS on every table, helper functions that check the tables (not claims), protected-column trigger, sensitive writes only through RPCs, pgTAP tests for each role, admins need aal2 |
| A02 Cryptographic failures | TLS everywhere, HSTS, device secrets encrypted with a Vault key, codes stored as hashes with a pepper, secure storage on phones, no secrets in app bundles |
| A03 Injection | Parameterised queries (PostgREST, supabase-js, SQL functions with typed arguments), zod validation at every Edge Function, no dynamic SQL from user input, `search_path = ''` on `SECURITY DEFINER` functions |
| A04 Insecure design | The server decides everything, idempotency keys, atomic quantity updates, threat model and fraud rules (playbook doc), feature flags for risky features |
| A05 Security misconfiguration | `private` schema not exposed, Storage buckets private by default, CSP and security headers, Supabase Security Advisor checked before each release (⚠️ verify name), infrastructure settings in `supabase/config.jsonc` under version control |
| A06 Vulnerable and outdated components | Dependabot or Renovate, `pnpm audit` in CI, Expo SDK upgraded at least yearly |
| A07 Identification and authentication failures | Supabase Auth, OTP rate limits, MFA for admins, device limits, anonymous staff devices that can be revoked |
| A08 Software and data integrity failures | Stripe webhook signatures, event IDs stored once, signed QR tokens, EAS code signing, protected `main` branch with required reviews, OTA limited to JS |
| A09 Logging and monitoring failures | Audit log, structured Edge Function logs, Sentry, alerts (Part 3, §12) |
| A10 Server-side request forgery | Edge Functions only call allow-listed hosts: Stripe (`api.stripe.com`), Resend (`api.resend.com`) and Expo Push (`exp.host`), both from `notify` only, PostHog EU (`eu.posthog.com`, person deletion from `cron-dispatch` only, D57, ADR-018 decision E; `eu.i.posthog.com`, consent-gated capture from `_shared/analytics.ts` only), Cloudflare Turnstile (`challenges.cloudflare.com`, server-side CAPTCHA check, ADR-018 decision G), Google Places (`places.googleapis.com`, `places-proxy` only), Sentry (the DSN's host), the web app's revalidation route (`{WEB_URL}/api/revalidate`), plus the project's own Supabase API (including Realtime broadcast and Storage). Cloudinary uploads are signed locally, so no call goes to Cloudinary. No user-supplied URLs are fetched. Affiliate URLs are stored, never fetched |

**Mobile (OWASP MASVS, summary):** secrets in Keychain or Keystore only. No personal data in logs, and Sentry scrubbing turned on. Certificate pinning is **not** used in P1 (it's operationally risky with managed vendors). Root and jailbreak and mock-location signals are recorded as fraud flags, never hard blocks (a mocked location is a fraud signal only, D75). Screens showing QR codes stay on with raised brightness and aren't cached in the app switcher (`expo-screen-capture` blurs them in the background, ⚠️ verify).
