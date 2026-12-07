# Web architecture (Next.js)

> Source: STUCO Technical Architecture Document v1.0 — §5.

## 5. Web (Next.js)

### 5.1 Hostnames

| Host | Serves | Why |
| ----- | ----- | ----- |
| `stuco.app` | Public site, students on web, city pages, brand and branch pages, legal, help, `/business/*`, `/partner/*` | One app, good for SEO |
| `admin.stuco.app` | `/admin/*` via host rewrite in middleware | Separate cookies, MFA enforced, can later be restricted by IP or Vercel password |
| `business.stuco.app` | Short links for staff join and invites. Redirects to `stuco.app/business/...` on desktop | Stops student-app universal links capturing business links |
| `staging.stuco.app` | Staging environment | Protected with Vercel authentication |

⚠️ Vercel's Hobby plan doesn't allow commercial use. Production needs **Pro** (check current terms).

### 5.2 Route map

```
(public)
/                                   Student landing (SSG, SEO)
/how-it-works
/for-business                       Business landing + FAQ (BP-01)
/brands                             Brand / Freshers package enquiry (BP-02)
/[city]                             City launch page e.g. /bath: countdown, FP places left, Guarantee (BP-56)
/[city]/offers                      City offer list (indexable)
/o/[offerId]                        Public offer page (OG image, "Get the app")
/[brandSlug]                        Brand page or single-location page (STU-40)
/[brandSlug]/[branchSlug]           Branch page (STU-71)
/r/[code]                           Referral landing: sets cookie, copy code, store links
/waitlist, /suggest                 Waitlist and suggest a business
/help, /help/[slug]                 Help centre (student and business)
/legal/[doc]                        Terms, privacy, cookies, partner terms (versioned)
/login, /signup                     Student web auth
/account/...                        Student web: profile, verify, reports, delete

/business
/business/signup                    Wizard steps 1–6 (BP-05)
/business/claim/[token]             Claim invite (BP-13)
/business/join/[token]              Join-brand / owner handover acceptance (BP-97/98)
/business/login, /business/forgot
/business                           Dashboard + go-live checklist
/business/offers                    List, filters, statuses
/business/offers/new                Quick Create (default) or ?mode=full
/business/offers/[id]               Edit (live-edit rules), versions, analytics
/business/punch-cards[/id]
/business/branches[/id]             Owner adds/deactivates; managers edit their own
/business/team                      Managers, permissions, staff devices
/business/issues[/caseId]
/business/analytics
/business/settings                  Default check method, punch defaults, Loyalty toggle (owner)
/business/billing                   Plan, Founding Partner checkout, invoices, Stripe portal (owner)
/business/marketing-kit             Sticker, poster, social downloads per branch
/business/brand-profile             Owner only

admin.stuco.app (rewritten to /admin)
/admin                              Overview
/admin/mfa                          TOTP challenge (aal1 → aal2)
/admin/queue                        Moderation queue
/admin/content/[type]/[id]          Edit any field, versions, restore
/admin/cases[/id]
/admin/businesses[/id]              Accounts, plans, branches, move/merge, ownership
/admin/students[/id]
/admin/cities[/id]                  Status, FP places, Guarantee, launch schedule
/admin/universities[/id]            Domains, campuses, requests
/admin/partners[/id], /admin/payouts
/admin/affiliate                    Online offers, commission import
/admin/brands                       Brand accounts, Freshers packages, invoices
/admin/templates                    Categories, Quick Create templates, T&C snippets, stock images
/admin/settings                     D01–D55 with change history
/admin/flags                        Flag overview (links to PostHog)
/admin/finance, /admin/quality
/admin/audit
/admin/legal                        Document versions

/partner
/partner/apply                      P1
/partner/login, /partner            Dashboard (P1b)
/partner/earnings, /partner/kit     P1b

/api
/api/healthz                        DB check, version, commit (§12.5)
/api/revalidate                     On-demand ISR, called by revalidate-web with a shared secret
/api/og/...                         OG images
```

**Reserved slugs:** brands can't use `business`, `admin`, `partner`, `o`, `r`, `help`, `legal`, `login`, `signup`, `account`, `api`, `brands`, `for-business`, `how-it-works`, `waitlist`, `suggest`, or any city slug. Enforced by the `reserved_slugs` table and a database trigger.

### 5.3 Middleware and role-based access (C1)

```ts
// apps/web/middleware.ts (outline)
// 1. Host rewrite: admin.stuco.app/* → /admin/*
// 2. Refresh the Supabase session cookie (@supabase/ssr)
// 3. Coarse route guard using the stuco claim (UX only; RLS is the real guard):
//    /business/*  → stuco.roles includes 'business_user'     else /business/login
//                   (except /business/signup, /claim, /join, /login, /forgot)
//    /admin/*     → stuco.admin_role is set AND aal = 'aal2'  else /admin/login or /admin/mfa
//    /partner/*   → stuco.partner_ids non-empty               (except /partner/apply)
//    /account/*   → stuco.roles includes 'student'
// 4. Security headers: CSP, HSTS, Referrer-Policy; frame-ancestors 'none' and noindex for admin
```

* **Fine-grained checks** (owner or manager, which branches) happen in server components using `get_my_business_context()`, which reads the tables. RLS enforces the same rules at query time.
* **Admin sessions:** re-authentication every 12 h, enforced in middleware from the token's `iat` if Supabase can't set it per user type (open question 9).
* **Admin pages** use `dynamic = 'force-dynamic'`, are never cached and are never indexed.
* **CAPTCHA:** Cloudflare Turnstile on student web sign-up, business sign-up and the partner application (⚠️ verify Supabase Auth integration).

### 5.4 Rendering, SSR and SEO

| Page type | Rendering | Cache |
| ----- | ----- | ----- |
| Landing, for-business, legal, help | Static (SSG) | Rebuilt on deploy or revalidated on demand |
| City pages (`/bath`) | ISR, `revalidate: 300` | "Places left" fetched on the client |
| Brand and branch pages | ISR, `revalidate: 300` plus on-demand `revalidateTag('branch:{id}')` after edits (via `revalidate-web`) | Live offer counts on the client |
| Offer pages (`/o/[id]`) | ISR, 60 s | OG image via `next/og` |
| Portal, admin, partner, account | Dynamic SSR plus client queries | Never cached |

**SEO:**

* `sitemap.xml` built from live cities, brands, branches and offers. `robots.txt` blocks `/business`, `/admin`, `/partner`, `/account` and `/r`.
* **Structured data:** `LocalBusiness` on branch pages and `Offer` on offer pages. ⚠️ Verify Google's current structured-data guidelines.
* Canonical URLs, OG and Twitter cards, hreflang ready for future languages.
* Public pages read only the `v_public_*` views and never show individual students.

### 5.5 Web UI stack (C2)

* **Tailwind CSS** with the shared preset, plus **shadcn/ui (Radix)** for accessible tables, dialogs and forms in the portal and admin.
* **Admin tables:** TanStack Table with filtering and cursor pagination done in the database.
* **Image upload:** the browser asks the **`media-sign` Edge Function** for a signature. It checks the caller can edit the target business, branch or offer, then signs a Cloudinary upload with a fixed folder, preset and aspect ratio (1:1 logo, 16:9 banner and offer image). The browser uploads straight to Cloudinary. The mobile apps use exactly the same function, so there's one code path and no service-role key in the web app.
* **Maps in the portal:** Google Maps JS on branch screens, and Places Autocomplete during sign-up through `places-proxy` (server key never reaches the browser).
