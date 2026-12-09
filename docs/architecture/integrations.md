# Integrations

> Source: STUCO Technical Architecture Document v1.0 — §10.

## 10. Integrations

### 10.1 Stripe

**Account setup:** UK account in the company's name. **Stripe Tax is turned on before live Founding Partner payments**; no VAT is shown until STUCO is VAT-registered, and the VAT registration is added then (founder decisions 2026-12-08 §8; the UK VAT threshold itself stays with the accountant, OQ-LEG-02). Customer portal set up to allow card updates, invoice download and cancel at period end. Switching plans is **not** done in the portal (we control it).

**Products and prices** (create with `lookup_key` so code never hard-codes price IDs):

| Product | lookup_key | Price | Notes |
| ----- | ----- | ----- | ----- |
| STUCO Founding Partner | `fp_first_location_gbp_year` | £99, **one-time price** (Year 1) | Quantity 1. Paid in Checkout `mode: 'payment'` (D28) |
| STUCO Founding Partner (extra location) | `fp_extra_location_gbp_year` | £49, **one-time price** (Year 1) | Quantity = locations − 1. Added mid-Year 1 at £49 pro rata (D31) |
| STUCO Pro | `pro_first_location_gbp_year` | £129 / year |  |
| STUCO Pro (extra location) | `pro_extra_location_gbp_year` | £79 / year |  |
| STUCO Loyalty add-on | `loyalty_gbp_year` | £70 / year | Whole business |
| City Freshers package | `freshers_package` | Custom, one-off | Invoiced via Stripe Invoicing |
| Coupon | `fp_lifetime_30` | 30% off, duration forever | Applied to the FP renewal Subscription Schedule (Pro + extra locations + Loyalty). Removed permanently on downgrade to Free, closure or non-payment (D30) |
| — | (no Guarantee coupon) | — | The Student Guarantee moves the renewal schedule's start date back 6 months instead (B3, D29). ⚠️ Test with Stripe test clocks |

CHF and INR prices are **deferred to P3** (D73): later markets get them on the same products (India uses Razorpay in P3, so INR prices aren't needed in Stripe).

**Metadata on every Customer, Subscription, Subscription Schedule and Checkout Session:** `business_id`, `city_id`, `env`, `reservation_id` (checkout only), `stuco_plan`.

**Founding Partner billing model (D28, D30, D31).** The server computes every date and amount below; the portal only displays them.

| Rule | Stripe mechanism |
| ----- | ----- |
| **Year 1 is a one-off payment** | Checkout Session `mode: 'payment'` with `payment_intent_data.setup_future_usage: 'off_session'`, so the card is saved for renewal. Year 1 is anchored to the city's published launch date: `subscriptions.year1_start_at = cities.launch_at`, `year1_end_at = launch_at + 12 months`, and `published_launch_at_purchase` records the date shown at payment. Pre-launch set-up is free. ⚠️ Verify `invoice_creation` on payment-mode Checkout so Year 1 also produces a VAT invoice |
| **Renewal is pre-built** | On activation, a **Subscription Schedule** is created to start at `launch_at + 12 months`: Pro first location + Pro extra × (locations − 1) + Loyalty (if on), with coupon `fp_lifetime_30` |
| **Launch date moves** | Admin changes `cities.launch_at` (history kept in `cities.published_launch_history`). Year 1 and the Guarantee Date shift with it, and every FP schedule in the city is **updated** to start at the new `launch_at + 12 months` |
| **Launch delayed > 60 days** past `published_launch_at_purchase` (`fp.launch_delay_refund_days`) | Business may request a full pre-launch refund (BP-105); admin issues it with the delayed-launch refund tool (ADM-75): full refund of the Year 1 payment and **cancel the schedule**. Eligibility is checked on the server |
| **Mid-term additions** (extra location; Loyalty ON while on Pro) | On a live subscription (Pro): immediate pro-rata invoice, `proration_behavior: 'always_invoice'`. In FP Year 1 (no subscription yet) an extra location is a one-off £49 pro rata charge, and the schedule's renewal quantity is raised (BP-106) |
| **Mid-term removals** (location removed; Loyalty OFF) | `proration_behavior: 'none'`. No cash refund; the schedule's renewal items are reduced, so billing drops at the next renewal. A removed location slot can be reassigned until renewal |
| **30% for life ends** | On downgrade to Free, account closure, or non-payment after the 14-day retries (D33), the discount is set to 0 **permanently** (`subscriptions.discount_pct = 0`, coupon removed from the schedule). It is never re-applied |

**Webhooks handled by `stripe-webhook`:**

| Event | Action |
| ----- | ----- |
| `checkout.session.completed` | (`mode: 'payment'`.) Activate Founding Partner, set the Year 1 dates from `cities.launch_at`, store the saved payment method as the customer default, create the renewal Subscription Schedule (Pro + extra locations + Loyalty with coupon, starting `launch_at + 12 months`), consume the reservation |
| `invoice.paid` | Insert or update `invoices`. Set plan from line items. Clear `past_due` |
| `invoice.payment_failed` | `past_due`, queue `billing.payment_failed` |
| `invoice.upcoming` | Optional backup for renewal reminders (we already run our own cron) |
| `customer.subscription.updated` | Sync status, period end, items → `loyalty_enabled`, location count |
| `customer.subscription.deleted` | Move to Free, set the discount to 0 permanently, pause content over the Free limit, freeze punch cards |
| `subscription_schedule.updated` / `.completed` / `.released` | Keep `subscriptions.schedule_id` in sync |
| `charge.refunded` | Record the refund (e.g. delayed-launch refund, ADM-75) and audit it. The refund itself is only started by the admin tool |
| `charge.dispute.created` | Flag for finance, audit log |
| `customer.tax_id.created` / `.updated` | Store VAT number |

**Rules:** check the signature. Store `event.id` in `private.stripe_events` once, and skip duplicates. Handlers must work regardless of the order events arrive in (always re-fetch the Subscription from Stripe rather than trusting the event body). Use Stripe idempotency keys on every API call we make.

### 10.2 Resend

* Sending domain `mail.stuco.app` with SPF, DKIM and DMARC (start with `p=none`, move to `quarantine` once reports look clean). ⚠️ Verify the DNS records in the Resend dashboard.
* **Supabase Auth emails** (login codes, password reset) go through **custom SMTP via Resend**, so they share the branded domain and deliverability.
* Templates written in **React Email** inside `packages/core/emails`, rendered in `notify`. Every template has a plain-text version.
* **University mail filters can be strict.** Keep verification emails short, text-heavy, with no tracking pixels and no link shorteners. Test against `bath.ac.uk` and `bathspa.ac.uk` addresses during the beta.
* Bounce and complaint webhooks → `private.email_suppressions` through **`resend-webhook`** (built in Stage G; [Appendix A8](../api/appendix-a.md#a8-inbound-resend-webhook)). The **Svix signature is verified on the exact raw body** before anything is parsed (`_shared/svix.ts`: `svix-id` / `svix-timestamp` / `svix-signature`, with the Standard Webhooks `webhook-*` names as a fallback; HMAC-SHA-256 under `RESEND_WEBHOOK_SECRET`; timestamp within ±5 minutes; each `v1` entry compared in constant time). Each delivery is claimed once in `private.resend_events` (Svix id and event type only). A permanent bounce or a complaint suppresses the address; a complaint also withdraws marketing consent (`consent_records`). Transient bounces and `email.delivery_delayed` change nothing. Subscribe the endpoint to `email.bounced`, `email.complained` and `email.delivery_delayed`. ⚠️ Confirm the header names on staging (OQ-VER-17).
* A bounce on a university address does **not** start the graduation flow in P1: the yearly re-check (STU-17) is P1b, so it is suppressed like any other permanent bounce.
* `notify` is still the only code that calls Resend's API; `resend-webhook` only receives Resend's events.

### 10.3 Cloudinary

| Item | Setting |
| ----- | ----- |
| Upload | **Signed uploads only**, via `media-sign` (built in Stage G; API Part 2 §9.9). The server fixes every signed parameter: folder `stuco/{env}/{business\|branch\|offer}/{entity_id}`, a random 20-character `public_id`, the preset for the target and the timestamp. The signature (SHA-1 over the sorted parameters plus the API secret, Cloudinary's documented scheme) is computed inside the function (`_shared/cloudinary.ts`); the API secret never leaves it and no call is made to Cloudinary at signing time. Who may upload is decided in SQL (`svc_media_access`): owner or manager with content rights on the entity, or an aal2 `super_admin` / `moderator`; staff devices never |
| Upload presets | `logo_1x1` (business logo; min 400×400), `banner_16x9` (business and branch banners; min 1200×675), `offer_16x9` (offer images; min 1200×675). Max 10 MB, JPEG/PNG/WebP/HEIC only. **Configure all three as signed presets**, so Cloudinary itself refuses an unsigned upload to them |
| Report photos | Not Cloudinary: `media-sign` with target `case_photo` returns a 2-hour signed upload URL for the private Supabase bucket `case-attachments` (path `{user_id}/{uuid}.{jpg\|png\|webp}`), for an active student reporting a business that has not been closed. Works without Cloudinary credentials |
| Image hosts | Image URLs saved on businesses, branches and offers are not yet checked against the `res.cloudinary.com/<cloud>/` prefix (OQ-GAP-98) |
| Delivery | `f_auto,q_auto`, width variants (400, 800, 1200) via URL transformations. Cached by Cloudinary's CDN |
| Originals | Kept so admins can re-crop (ADM-05). Crop stored as `c_crop,g_custom` coordinates on our side |
| Moderation | P1 manual review only. Cloudinary's paid moderation add-ons aren't needed |
| Cost control | Limit transformations to a fixed set (named transformations), so random URL variants can't run up usage |

### 10.4 Google Places

* Used only at **business sign-up and branch creation**, through `places-proxy` (built in Stage G; API Part 2 §9.2). The server key `GOOGLE_PLACES_API_KEY` is sent in `X-Goog-Api-Key` from `_shared/places.ts` only and never reaches an app. Places API (New): `places:autocomplete` (UK only, `en-GB`, a 30 km bias around `near`, at most five predictions) and place details. Any Google failure, a 3 s timeout or an unexpected shape becomes 503 `places_unavailable`, and the wizard falls back to manual entry. The search text, coordinates and results are never logged.
* **Callers:** signed-in business users and the anonymous sign-up wizard session (step 1 runs before an account exists; OQ-GAP-99), never a staff device. Limits: 60 per hour per user, plus a provisional 120 per hour per IP for anonymous callers (OQ-GAP-94).
* Use **Autocomplete session tokens** (one `session_token` per search, sent on autocomplete and details) and **field masks** (autocomplete: place id and structured text; details: id, display name, address components, location, national phone number, website, regular opening hours, photo names) to keep costs down. ⚠️ Google changed its pricing and free usage in 2025. Check the current SKU prices and free caps.
* Store `google_place_id` permanently (allowed). Other Places data we copy becomes **our own business record once the owner confirms it**. **No Places cache table** (D75; OQ-ARCH-06 and OQ-SCOPE-05 closed): `places-proxy` keeps only a per-isolate in-memory cache of place details (10 minutes, at most 500 places; autocomplete is never cached), and STUCO stores the place id. Chain detection (`chain_hint`) is P1b and always `null`.
* **Maps display:** react-native-maps uses Apple Maps on iOS (no cost) and Google Maps on Android (Maps SDK for Android; check current pricing, as mobile SDK map loads have historically been free or cheap). Web portal uses the Maps JavaScript API only on branch screens, behind a **click-to-load wrapper** (D75).

### 10.5 PostHog (EU)

* EU cloud host. **Product analytics + feature flags.** Session replay is **off** for P1 (privacy, and it isn't needed).
* **Strict opt-in on web and mobile (D59).** PostHog is **only initialised after explicit consent**: on web, the Analytics cookie category (D57, default Off); in the apps, the unticked "App analytics" opt-in at sign-up or the Settings → Privacy toggle (STU-83, default Off). Turning it off stops capture immediately. Server-side events are only sent for people who have opted in (`profiles.analytics_opt_in` for students; `business_users.analytics_opt_in` and `partner_users.analytics_opt_in`, default false, for business users and partners, migration `0022`), checked on the server. **Staff devices never send analytics.** Anonymous system counters (`distinct_id = 'system'`, no person, no IDs) are allowed. IP capture and GeoIP are off; no Group Analytics add-on. Lawful basis: consent (D59).
* **Identify** only with the random `analytics_id` (migration 0018, OQ-IMP-06), never the Supabase user ID, email or name. Person properties limited to tier, city, student intent, app version.
* Event names and properties typed in `packages/core/analytics` (from [analytics-events.md](analytics-events.md)). A lint rule rejects ad hoc event names.
* **Server-side capture** (Stage G) goes only through `_shared/analytics.ts`: `svc_analytics_identity` returns the person's `analytics_id` and stored opt-in, and nothing is sent when they have not opted in, for a staff device, or when `POSTHOG_PROJECT_API_KEY` is unset. Events go to `https://eu.i.posthog.com` with `$ip: null` and `$geoip_disable: true`, a 3 s timeout, and never fail the request. Person deletion (`cron-dispatch`) is a separate path with the personal API key.
* **Feature flags:** kill switches and security-relevant flags are read from **`public.feature_flags`, never PostHog** (D59; OQ-VER-33), because PostHog does not run for people who have not opted in. PostHog flags only control UI for opted-in users.

### 10.6 Sentry

* One project per app (student, business, web, edge). Source maps uploaded by EAS and Vercel builds.
* **Scrubbing:** `sendDefaultPii: false`, a `beforeSend` that removes emails, tokens, QR strings and coordinates. Server-side data scrubbing rules turned on.
* **Edge Functions (built in Stage G):** `_shared/sentry.ts` is a small zero-dependency client, not the SDK: it builds the event, runs the scrubber, wraps it in a Sentry envelope and POSTs it with `fetch` to the envelope endpoint derived from `SENTRY_DSN` (unset or malformed: every call is a no-op). `SENTRY_OPTIONS` are `sendDefaultPii: false`, `tracesSampleRate: 0`, no breadcrumbs and no default integrations. The `beforeSend` scrubber deletes `user`, `request`, `extra`, `breadcrumbs`, `server_name`, `contexts` and frame variables, redacts emails, bearer tokens and JWTs, Supabase keys, QR tokens, backup and member codes, coordinates, phone numbers and long secrets from every message, keeps only the SQLSTATE of a PostgREST error, and keeps only the tags `fn`, `code`, `request_id` and `env`. `http.ts` reports every 5xx except configured states (`maintenance`; `places_unavailable` when the Places key is missing); `captureIssue` reports degraded paths that still answered (`broadcast_failed`, `revalidate_failed`). Sends run in the background with a 2 s timeout and never fail or delay the response. Edge events carry no user id, so account deletion never needs a Sentry call. ⚠️ Verify envelope ingestion from the Edge runtime on staging (OQ-VER-39).
* Performance tracing at 10% sampling in production (adjust to stay within the plan).
* Release health tracks crash-free sessions per app version and feeds the go/no-go for staged rollouts.

### 10.7 Affiliate links and click IDs

* **Click ID format:** `stc_` + 20 random base32 characters, e.g. `stc_k7p42xq9mz3h8rd2vn6a`. It contains no personal data. The mapping to user and offer is kept in `affiliate_clicks`.
* **Tracked URL:** the admin stores a template per offer, e.g. `https://www.awin1.com/cread.php?awinmid={mid}&awinaffid={affid}&clickref={click_id}&ued={dest}`. Each network has its own sub-ID parameter name (Awin `clickref`, Impact `subId1`, Rakuten `u1`, CJ `sid`). ⚠️ Confirm the parameter names in each network's documentation when approved.
* `affiliate-click` (built in Stage G) creates the click row through `svc_affiliate_click` and returns the URL. The app opens it in the **system browser** (not an in-app WebView), so the brand's cookies and the network's tracking work. Kill switch `kill_affiliate` (from `public.feature_flags`). A business online-link offer goes through `svc_online_offer_click` instead: one `redeem_offer(online_click)` per click, with frequency and limits applied.
* `affiliate-import` (admin, monthly) reads the network's commission CSV, matches on the click ID, and records pending, approved or reversed commission per offer and city. This feeds the city partner budget (§7.10) and the finance dashboard.
