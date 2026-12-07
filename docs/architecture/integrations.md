# Integrations

> Source: STUCO Technical Architecture Document v1.0 — §10.

## 10. Integrations

### 10.1 Stripe

**Account setup:** UK account in the company's name. Stripe Tax turned on, and VAT registration added once registered (⚠️ the UK VAT threshold applies; check with an accountant). Customer portal set up to allow card updates, invoice download and cancel at period end. Switching plans is **not** done in the portal (we control it).

**Products and prices** (create with `lookup_key` so code never hard-codes price IDs):

| Product | lookup_key | Price | Notes |
| ----- | ----- | ----- | ----- |
| STUCO Founding Partner | `fp_first_location_gbp_year` | £99 / year | Quantity 1 |
| STUCO Founding Partner (extra location) | `fp_extra_location_gbp_year` | £49 / year | Quantity = locations − 1 |
| STUCO Pro | `pro_first_location_gbp_year` | £129 / year |  |
| STUCO Pro (extra location) | `pro_extra_location_gbp_year` | £79 / year |  |
| STUCO Loyalty add-on | `loyalty_gbp_year` | £70 / year | Whole business |
| City Freshers package | `freshers_package` | Custom, one-off | Invoiced via Stripe Invoicing |
| Coupon | `fp_lifetime_30` | 30% off, duration forever | Applied to phase 2 of FP schedules |
| Coupon | `guarantee_6_months` | 100% off for 6 months, or a schedule phase shift | ⚠️ Decide: extending `trial_end` or adding a free phase is cleaner than a coupon. Test both in test mode |

Later markets get CHF and INR prices on the same products (India uses Razorpay in P3, so INR prices aren't needed in Stripe).

**Metadata on every Customer, Subscription and Checkout Session:** `business_id`, `city_id`, `env`, `reservation_id` (checkout only), `stuco_plan`.

**Webhooks handled by `stripe-webhook`:**

| Event | Action |
| ----- | ----- |
| `checkout.session.completed` | Activate Founding Partner, create the schedule (phase 2 = Pro + Loyalty with coupon), consume the reservation |
| `invoice.paid` | Insert or update `invoices`. Set plan from line items. Clear `past_due` |
| `invoice.payment_failed` | `past_due`, queue `billing.payment_failed` |
| `invoice.upcoming` | Optional backup for renewal reminders (we already run our own cron) |
| `customer.subscription.updated` | Sync status, period end, items → `loyalty_enabled`, location count |
| `customer.subscription.deleted` | Move to Free, pause content over the Free limit, freeze punch cards |
| `subscription_schedule.updated` / `.completed` / `.released` | Keep `subscriptions.schedule_id` in sync |
| `charge.dispute.created` | Flag for finance, audit log |
| `customer.tax_id.created` / `.updated` | Store VAT number |

**Rules:** check the signature. Store `event.id` in `private.stripe_events` once, and skip duplicates. Handlers must work regardless of the order events arrive in (always re-fetch the Subscription from Stripe rather than trusting the event body). Use Stripe idempotency keys on every API call we make.

### 10.2 Resend

* Sending domain `mail.stuco.app` with SPF, DKIM and DMARC (start with `p=none`, move to `quarantine` once reports look clean). ⚠️ Verify the DNS records in the Resend dashboard.
* **Supabase Auth emails** (login codes, password reset) go through **custom SMTP via Resend**, so they share the branded domain and deliverability.
* Templates written in **React Email** inside `packages/core/emails`, rendered in `notify`. Every template has a plain-text version.
* **University mail filters can be strict.** Keep verification emails short, text-heavy, with no tracking pixels and no link shorteners. Test against `bath.ac.uk` and `bathspa.ac.uk` addresses during the beta.
* Bounce and complaint webhooks → `private.email_suppressions`. A bounce on a university address during the yearly re-check feeds the graduation flow (STU-17).

### 10.3 Cloudinary

| Item | Setting |
| ----- | ----- |
| Upload | **Signed uploads only**, via `media-sign`. Folder fixed by entity: `businesses/{id}/logo`, `/banner`, `offers/{id}`, `branches/{id}` |
| Upload presets | `logo_1x1` (min 400×400), `banner_16x9` (min 1200×675), `offer_16x9` (min 1200×675). Max 10 MB, JPEG/PNG/WebP/HEIC only |
| Delivery | `f_auto,q_auto`, width variants (400, 800, 1200) via URL transformations. Cached by Cloudinary's CDN |
| Originals | Kept so admins can re-crop (ADM-05). Crop stored as `c_crop,g_custom` coordinates on our side |
| Moderation | P1 manual review only. Cloudinary's paid moderation add-ons aren't needed |
| Cost control | Limit transformations to a fixed set (named transformations), so random URL variants can't run up usage |

### 10.4 Google Places

* Used only at **business sign-up and branch creation**, through `places-proxy` (server key, never in apps).
* Use **Autocomplete session tokens** and **field masks** (only the fields we store: name, address components, location, phone, website, opening hours, place ID, one photo reference) to keep costs down. ⚠️ Google changed its pricing and free usage in 2025. Check the current SKU prices and free caps.
* Store `google_place_id` permanently (allowed). Other Places data we copy becomes **our own business record once the owner confirms it**. ⚠️ Check the Places API terms on caching and storing other fields.
* **Maps display:** react-native-maps uses Apple Maps on iOS (no cost) and Google Maps on Android (Maps SDK for Android; check current pricing, as mobile SDK map loads have historically been free or cheap). Web portal uses the Maps JavaScript API only on branch screens.

### 10.5 PostHog (EU)

* EU cloud host. **Product analytics + feature flags.** Session replay is **off** for P1 (privacy, and it isn't needed).
* **Identify** with the Supabase user ID, never email or name. Person properties limited to tier, city, student intent, app version.
* Event names and properties typed in `packages/core/analytics` (from [analytics-events.md](analytics-events.md)). A lint rule rejects ad hoc event names.
* **Consent:** on web, analytics only start after cookie consent. In the apps, product analytics run under legitimate interest with an opt-out in Settings. ⚠️ Confirm this approach in the DPIA and privacy notice.
* **Feature flags:** evaluated on the server for security-relevant switches (Edge Functions read flags with a short cache, or from `public.feature_flags` as a fallback). Client flags only control UI.

### 10.6 Sentry

* One project per app (student, business, web, edge). Source maps uploaded by EAS and Vercel builds.
* **Scrubbing:** `sendDefaultPii: false`, a `beforeSend` that removes emails, tokens, QR strings and coordinates. Server-side data scrubbing rules turned on.
* Performance tracing at 10% sampling in production (adjust to stay within the plan).
* Release health tracks crash-free sessions per app version and feeds the go/no-go for staged rollouts.

### 10.7 Affiliate links and click IDs

* **Click ID format:** `stc_` + 20 random base32 characters, e.g. `stc_k7p42xq9mz3h8rd2vn6a`. It contains no personal data. The mapping to user and offer is kept in `affiliate_clicks`.
* **Tracked URL:** the admin stores a template per offer, e.g. `https://www.awin1.com/cread.php?awinmid={mid}&awinaffid={affid}&clickref={click_id}&ued={dest}`. Each network has its own sub-ID parameter name (Awin `clickref`, Impact `subId1`, Rakuten `u1`, CJ `sid`). ⚠️ Confirm the parameter names in each network's documentation when approved.
* `affiliate-click` creates the click row and returns the URL. The app opens it in the **system browser** (not an in-app WebView), so the brand's cookies and the network's tracking work.
* `affiliate-import` (admin, monthly) reads the network's commission CSV, matches on the click ID, and records pending, approved or reversed commission per offer and city. This feeds the city partner budget (§7.10) and the finance dashboard.
