# Mobile architecture (Expo)

> Source: STUCO Technical Architecture Document v1.0 — §4.

## 4. Frontend architecture (mobile)

### 4.1 Student app: Expo Router navigation tree

```
app/
├─ _layout.tsx                    # providers: QueryClient, session, theme, i18n, Sentry, flags, app_config check; PostHog only after analytics opt-in (D59)
├─ index.tsx                      # redirect: has profile? → (tabs) : (auth)/welcome
├─ (auth)/                        # stack, no tabs
│  ├─ welcome.tsx                 # Apple · Google · Email · "Got a code?"
│  ├─ email.tsx                   # enter email
│  ├─ code.tsx                    # 6-digit code
│  ├─ about-you.tsx               # name, date of birth, terms, marketing opt-in, app analytics opt-in (both unticked)
│  ├─ student-intent.tsx          # "Are you a student?"
│  ├─ location.tsx                # explain → permission / choose city
│  └─ verify-prompt.tsx           # verify now / later (only if intent = yes)
├─ (tabs)/                        # bottom tabs: Discover · Browse · ID & Wallet · Events
│  ├─ _layout.tsx
│  ├─ discover/index.tsx          # You're here, Going fast, Starting soon, First visits, Top picks...
│  ├─ browse/index.tsx            # map + bottom-sheet list + filters
│  ├─ wallet/
│  │  ├─ index.tsx                # ID QR + backup code, punch cards
│  │  └─ history.tsx
│  └─ events/index.tsx            # "Coming soon" in P1, list/map in P1b
├─ offer/[offerId]/
│  ├─ index.tsx                   # deal page
│  ├─ redeem-swipe.tsx            # method A swipe (modal)
│  ├─ redeem-qr.tsx               # method B Offer QR (modal)
│  ├─ code.tsx                    # method C code reveal (modal)
│  └─ confirmed.tsx               # live confirmation screen (full-screen modal)
├─ b/[brandSlug]/
│  ├─ index.tsx                   # brand page, or combined single-location page
│  └─ [branchSlug].tsx            # branch page
├─ search.tsx                     # modal
├─ filters.tsx                    # modal
├─ verify/
│  ├─ index.tsx                   # enter university email
│  ├─ code.tsx
│  ├─ unknown-domain.tsx
│  └─ started-studying.tsx        # entry from Settings
├─ report/
│  ├─ new.tsx                     # modal; params: offerId, branchId, redemptionId, reason
│  ├─ refused.tsx                 # "Store wouldn't accept this" fast path + explainer card
│  └─ [caseId].tsx                # my report detail
├─ settings/
│  ├─ index.tsx
│  ├─ profile.tsx
│  ├─ logins.tsx                  # link/unlink Apple, Google, email
│  ├─ student-status.tsx          # verify / "I've started studying" / show student offers toggle
│  ├─ devices.tsx                 # active devices (max 2 while verified)
│  ├─ email-prefs.tsx             # only types the registry marks as user-controllable
│  ├─ privacy.tsx                 # App analytics toggle, default Off (STU-83, D59); privacy complaint link (D58)
│  ├─ reports.tsx                 # My reports list
│  ├─ legal.tsx
│  └─ delete-account.tsx
├─ inbox.tsx                      # in-app inbox (essential messages)
├─ waitlist.tsx
├─ suggest-business.tsx
├─ update-required.tsx            # blocking screen from app_config
└─ +not-found.tsx
```

**Deep link aliases** (Expo Router and universal links):

| Link | Opens |
| ----- | ----- |
| `stuco.app/o/{offerId}` | `offer/[offerId]` |
| `stuco.app/{brand}` | `b/[brandSlug]` |
| `stuco.app/{brand}/{branch}` | `b/[brandSlug]/[branchSlug]` |
| `stuco.app/r/{code}` | Opens `(auth)/welcome?ref=code`; the code is held in memory for sign-up only (no persistent storage, D57) |

### 4.2 Business app: Expo Router navigation tree

```
app/
├─ _layout.tsx                    # providers; resolves mode from stuco.roles (see below)
├─ index.tsx                      # redirect by mode
├─ (auth)/
│  ├─ welcome.tsx                 # Google · Apple · Email+password · "Join as staff"
│  ├─ login.tsx
│  ├─ forgot-password.tsx
│  └─ join-staff.tsx              # anonymous sign-in (CAPTCHA) → camera → scan device-link QR
├─ (staff)/                       # staff mode: single stack, no tabs
│  ├─ scan.tsx                    # camera; backup-code entry after 4 s
│  ├─ result.tsx                  # Offer QR confirm, or ID scan options (+1/+2/+3, redeem reward; BA-13)
│  ├─ today.tsx
│  ├─ training.tsx
│  └─ help.tsx
├─ (manage)/                      # owner/manager tabs: Scan · Offers · Issues · Stats · More
│  ├─ _layout.tsx                 # tab bar + branch switcher (only if >1 accessible branch)
│  ├─ scan/
│  │  ├─ index.tsx
│  │  └─ result.tsx
│  ├─ offers/
│  │  ├─ index.tsx                # list by status; "+ Create"
│  │  ├─ quick-create/
│  │  │  ├─ template.tsx          # step 1
│  │  │  ├─ details.tsx           # step 2: 1–2 fields, audience, photo
│  │  │  └─ preview.tsx           # step 3
│  │  ├─ [offerId].tsx            # pause/resume, run again, copy to branches
│  │  └─ punch-cards/[id].tsx
│  ├─ issues/
│  │  ├─ index.tsx
│  │  └─ [caseId].tsx             # reply, mark fixed, appeal an upheld outcome within 14 days (BP-104)
│  ├─ stats/index.tsx             # today / week / month
│  └─ more/
│     ├─ index.tsx
│     ├─ branch-profile.tsx
│     ├─ team.tsx                 # staff devices; managers handled in the portal
│     ├─ add-device.tsx           # rotating 60 s link QR
│     ├─ punch-settings.tsx       # owner only; Loyalty off freezes cards, Reward ready honoured 30 days (D31)
│     ├─ stamp-correction.tsx     # owner/manager, reason required
│     ├─ inbox.tsx
│     ├─ help.tsx
│     └─ billing.tsx              # owner only: opens the portal in the browser
├─ update-required.tsx
└─ +not-found.tsx
```

**How the app chooses a mode (C1).** After login, the app reads the `stuco` claim that the access-token hook adds (see §6.2):

| `stuco` claim | Mode |
| ----- | ----- |
| `roles` includes `staff_device` | `(staff)`, locked to `stuco.staff.branch_id` |
| `roles` includes `business_user` | `(manage)`. Owner or manager rights, and the branch list, come from `get_my_business_context()`, which reads the tables |
| Neither (e.g. a student who opened the business app) | "No business on this account" screen with links to sign up or join a business |

The claim is only for routing. Permissions are always checked by RLS against the tables, so someone removed as a manager loses access immediately, even if their token is up to an hour old. A person with both `student` and `business_user` roles uses the same login in both apps.

### 4.3 State management

| Kind of state | Tool | Examples |
| ----- | ----- | ----- |
| **Server data** | **TanStack Query v5** | Feed, offer, branch, wallet, punch cards, cases, stats |
| **UI and session state** | **Zustand** (small stores) | Selected city or campus, filters, active branch (business), Quick Create draft, onboarding progress |
| **Saved cache** | **TanStack Query persister → MMKV** (`react-native-mmkv`) | Last feed, viewed offers, branch pages, punch card balances (labelled "last synced") |
| **Secrets** | **expo-secure-store** (Keychain / Keystore), `WHEN_UNLOCKED_THIS_DEVICE_ONLY` | **Per-device QR secret** (C3), refresh token, installation ID |
| **Forms** | react-hook-form + zod schemas from `packages/core` | Sign-up, Quick Create, reports |

**Query keys:** `['feed', cityId, filtersHash]`, `['offer', offerId]`, `['branch', branchId]`, `['brand', brandId]`, `['wallet', userId]`, `['punch', userId]`, `['cases', 'mine']`, `['biz', businessId, 'offers', status]`, plus `['settings']`, `['flags']` and `['app_config']` for the cache rules below.

Both apps build keys only through the factory `queryKeys` in `@stuco/api/queries` (`packages/api/queries/keys.ts`), never as inline arrays. Keys are plain readonly tuples (no dependency on `@tanstack/*`) and are hierarchical: each `all` key is a prefix of the narrower keys in its family, so `invalidateQueries({ queryKey: queryKeys.feed.all })` invalidates every feed.

| Factory call | Key | Notes |
| ----- | ----- | ----- |
| `queryKeys.feed.all` | `['feed']` | Every feed |
| `queryKeys.feed.city(cityId)` | `['feed', cityId]` | Every filter set for one city |
| `queryKeys.feed.list(cityId, filtersHash)` | `['feed', cityId, filtersHash]` | `filtersHash = hashFilters(filters)`: 16 hex characters of SHA-256 over the filters as canonical JSON (sorted keys and array values; `undefined` and empty arrays dropped) |
| `queryKeys.offer.all` / `.detail(offerId)` | `['offer']` / `['offer', offerId]` |  |
| `queryKeys.branch.all` / `.detail(branchId)` | `['branch']` / `['branch', branchId]` |  |
| `queryKeys.brand.all` / `.detail(brandId)` | `['brand']` / `['brand', brandId]` | Brand page (`get_brand_page`); `brandId` is the business id |
| `queryKeys.wallet.all` / `.user(userId)` | `['wallet']` / `['wallet', userId]` |  |
| `queryKeys.punch.all` / `.user(userId)` | `['punch']` / `['punch', userId]` |  |
| `queryKeys.cases.all` / `.mine()` | `['cases']` / `['cases', 'mine']` |  |
| `queryKeys.biz.all` / `.business(businessId)` / `.offers(businessId)` | `['biz']` / `['biz', businessId]` / `['biz', businessId, 'offers']` | Prefixes for invalidation |
| `queryKeys.biz.offersByStatus(businessId, status)` | `['biz', businessId, 'offers', status]` | `status` is a `content_status` value (`offers.status`) |
| `queryKeys.settings.all` | `['settings']` | Client-visible settings from `get_client_settings()` |
| `queryKeys.flags.all` | `['flags']` | UI flags only; the server still enforces every flag (API Part 1 §1.12) |
| `queryKeys.appConfig.all` | `['app_config']` | Minimum and recommended versions, maintenance mode |

Keys hold IDs and the filters hash only, never coordinates, names or free text, because the persisted cache (MMKV) and developer tooling can expose them.

**Cache rules:** `STALE_TIME_MS` in `@stuco/api/queries` holds the values below, one row per factory family key (a drift test compares this table with the code). `FEED_REFETCH_DISTANCE_M = 300` is the movement trigger for the feed. Values decided on 2026-12-08 (D75, OQ-DEC-25 closed): cases 30 s, business offer lists 30 s, brand page 5 min.

| Data | staleTime | `STALE_TIME_MS` key | Notes |
| ----- | ----- | ----- | ----- |
| Feed / nearby | 60 s | `feed` | Refetch when the app returns to the foreground or the user moves more than 300 m |
| Offer detail | 30 s | `offer` | Live "X left" comes from the Realtime `stock:offer:{id}` channel, joined as a private channel (`{ config: { private: true } }`; public channels are switched off), and is always shown with the D61 label "Live count — not reserved; first N to redeem in store" (STU-84) |
| Wallet | 0 s (always revalidate) | `wallet` | Updated live via `wallet:user:{id}` after a stamp or method B redemption |
| Punch cards | 0 s (always revalidate) | `punch` | Updated live via `wallet:user:{id}` |
| Branch page | 5 min | `branch` |  |
| Brand page | 5 min | `brand` | `['brand', brandId]` |
| Reports and cases | 30 s | `cases` | `['cases', 'mine']` |
| Business offer lists | 30 s | `biz` | `['biz', businessId, 'offers', status]` |
| Settings | 10 min | `settings` |  |
| Flags | 10 min | `flags` |  |
| app_config | 1 h | `appConfig` |  |

**Optimistic updates** only for saves, follows and harmless settings. **Never** for redemptions, stamps, code reveals or anything involving money. Those always wait for the server.

**Note:** MMKV, camera and other native modules need an **Expo development build**, not Expo Go. Use EAS development builds from day one.

### 4.4 Offline behaviour

| Feature | Offline |
| ----- | ----- |
| ID QR and backup code | ✅ Generated on the phone from the **per-device secret** and the clock (§8.1) |
| Offer QR (method B) | ✅ Generated on the phone. The server checks eligibility when staff scan |
| Method A swipe | ❌ Needs the server. Shows "No connection. Ask staff to scan your ID or offer QR" |
| Method C code reveal | ❌ Needs the server, because each reveal counts as a redemption |
| Feed, offers, branch pages | 📦 Cached copy with a "last updated" label |
| Punch cards | 📦 Cached balance labelled "last synced" |
| Business app scanning | ❌ Needs a connection in P1. Offline stamps come in P2 (BA-15) |

**Randomness:** QR nonces and other secrets use `expo-crypto` as the CSPRNG on Hermes (D75, OQ-DEC-23 closed).

**Clock skew:** the app stores its offset from server time at each sync and applies it when building tokens. The server accepts the current, previous and next 30 s windows. If the offset is over 90 s, the app shows "Check your phone's time settings".

**Revoked devices:** if a third device logs in to a verified account, the oldest device gets a `revoked` message on `device:{id}`, deletes its secret and signs out.

### 4.5 Location

* **expo-location**, foreground only. No background location in P1–P2.
* **"You're here" card:** when Discover opens, the app calls `nearby_branches(lat, lng, accuracy)` and shows the card if the student is within a branch's radius plus 20 m (display only; the real check happens at redemption).
* Location is requested **when the deal page opens**, so a fix is ready by the time the student swipes.
* **Swipe payload:** `lat`, `lng`, `accuracy_m`, `timestamp`, `is_mocked`. A mocked location is a **fraud signal only, never a block** (D75; OQ-ARCH-03 closed): the server records it and the geofence result is `unconfirmed` at best, but the swipe is never refused for it alone.
* Precise location is **never** sent to analytics or Sentry.

### 4.6 Theming and design system

* **Design tokens** in `packages/ui/tokens/*.json`, compiled into TS objects for native and a Tailwind preset for web.
* Light mode at launch, tokens ready for **dark mode**.
* **Accessibility:** tap targets at least 44×44, font scaling supported, screen-reader labels on every icon button, contrast checked in CI (Storybook accessibility addon, optional).
* **Live confirmation screen:** Reanimated at 60 fps. The clock ticks every second from the device clock, and the server's redemption time is shown alongside. Screen brightness raised while it's open.
* Screens showing QR codes are blurred in the app switcher (⚠️ verify `expo-screen-capture` behaviour).

### 4.7 i18n readiness

* **i18next + react-i18next + expo-localization.** Strings in `packages/core/i18n/en.json`, grouped by feature.
* **No hard-coded strings in components** (lint rule).
* Dates, times and currency through `Intl`, using the market's locale (D53). All timestamps stored in UTC and shown in the **branch's time zone**.
* Layouts allow about 30% extra text length for German.

### 4.8 Deep links and universal links

| Need | Approach |
| ----- | ----- |
| Open offers, brands and branches from shared links | **Universal Links (iOS) / App Links (Android)** on `stuco.app`. Next.js serves `apple-app-site-association` and `assetlinks.json` from `/.well-known/` |
| App not installed | The web page renders the offer or branch (SSR) with "Get the app" and store badges |
| **Referral attribution** without a paid vendor (ADR-014) | **Android:** Play Install Referrer (`?referrer=ref%3DBATHSKI`), ⚠️ verify the Expo-compatible module. **iOS:** the landing page offers "Copy code & get the app", and first launch offers "Paste referral code" (iOS shows its own paste prompt). **Everywhere:** a manual "Got a code?" field. **No web cookie fallback** (D57): web sign-up only receives the code as `?ref={code}` through the URL or session from `stuco.app/r/{code}`. A student can only ever be attributed to one code (`profiles.referral_recorded_at`, D38a), and sign-up shows an attribution notice. An invalid code never blocks sign-up; a student with no recorded code may add one **once, within 7 days of sign-up** (`referral-attach`); a recorded code can never be changed (D38a) |
| Business links | `business.stuco.app` for staff join and invite links, so the student app never captures them |

Expect some iOS referrals to need the code typed in (there is no cookie to fall back on). If more than about 20% of attributions are lost in the beta, consider Branch.io in P1b (⚠️ verify pricing).

### 4.9 Over-the-air (OTA) updates and app versions

* **EAS Update** with `runtimeVersion: { policy: "fingerprint" }`, so native changes automatically require a store build.
* **Channels:** `development`, `staging` (internal and TestFlight), `production`.
* **OTA only for JS and asset fixes.** Native modules, permissions, Expo SDK upgrades and any **QR, redemption or stamping client logic** need a store release with a staged rollout (§11.6).
* **Forced update:** on start the app reads `public.app_config` without login (cached 1 h). Below `min_supported_version` → blocking "Update required" screen. Below `recommended_version` → dismissible banner. `maintenance_mode` → full-screen message (INF-32).

### 4.10 Environment configuration

* `app.config.ts` reads `APP_ENV` (development, staging, production) and sets the bundle ID suffix (`.dev`, `.staging`), app name, icon badge, Supabase URL and key, PostHog key, Sentry DSN and Maps keys.
* **Bundle IDs:** `app.stuco.student` and `app.stuco.business`, plus `.dev` and `.staging`. ⚠️ Don't create store listings until the brand and trademark check (OQ-ARCH-07) confirms the name.
* **Secrets** (Sentry auth token, EAS credentials) only in EAS secrets and GitHub Actions secrets.

### 4.11 App analytics consent (D59, STU-83)

* **Strict opt-in, default Off.** PostHog is **not initialised** until the user turns on "App analytics": either the unticked box on `(auth)/about-you.tsx` or the toggle in `settings/privacy.tsx`. Before that, no PostHog SDK call is made and nothing is queued for later.
* **Server is the record.** Changing the toggle writes `profiles.analytics_opt_in` / `analytics_opt_in_at` and a `consent_records` row (`document = 'analytics'`, `granted = true/false`). Edge Functions read `analytics_opt_in` before sending any server-side (`S`) event for that person, so the client's flag is never the one that matters.
* **Turning it off stops capture immediately:** the app calls `posthog.optOut()`, resets the PostHog instance and stops all capture in the same session.
* **Identity:** PostHog only ever sees the random `profiles.analytics_id` (migration 0018), never the Supabase user ID, email or name (OQ-IMP-06). See [analytics-events.md](analytics-events.md).
* **Business app (BA-32, D59):** owners and managers get an "App analytics" toggle, default Off, stored as `business_users.analytics_opt_in` (+ `_at`, migration `0022`) and logged in `consent_records`. **Staff devices never send analytics**: PostHog is never initialised in staff mode.
