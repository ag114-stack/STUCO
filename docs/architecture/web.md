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
/o/[offerId]                        Public offer page (OG image, "Get the app", D61 live-count and affiliate labels upfront)
/[brandSlug]                        Brand page or single-location page (STU-40)
/[brandSlug]/[branchSlug]           Branch page (STU-71)
/r/[code]                           Referral landing: passes ?ref={code} to /signup via URL/session (no cookie, D57), copy code, store links
/waitlist, /suggest                 Waitlist and suggest a business
/help, /help/[slug]                 Help centre (student and business)
/legal/[doc]                        Terms, privacy, cookies, partner terms (versioned)
/legal/privacy-complaint            s. 164A privacy complaint form (D58, INF-46). Static route, wins over /legal/[doc]
/login, /signup                     Student web auth
/account/...                        Student web: profile, verify, reports, analytics opt-in, delete

/business
/business/signup                    Wizard steps 1–6 (BP-05)
/business/claim/[token]             Claim invite (BP-13): stuco.app/business/claim/{token}; business.stuco.app short links redirect here (D64)
/business/join/[token]              Join-brand / owner handover acceptance (BP-97/98, P1b)
/business/login, /business/forgot
/business                           Dashboard + go-live checklist
/business/offers                    List, filters, statuses
/business/offers/new                Quick Create (default) or ?mode=full
/business/offers/[id]               Edit (live-edit rules), versions, analytics
/business/punch-cards[/id]
/business/branches[/id]             Owner adds/deactivates; managers edit their own
/business/team                      Managers, permissions, staff devices
/business/issues[/caseId]           Includes "Appeal this decision" within 14 days (BP-104)
/business/appeals[/id]              Appeal status and written replies (BP-104, D47)
/business/analytics
/business/settings                  Default check method, punch defaults, Loyalty toggle, marketing opt-out (BP-103), close business (owner)
/business/billing                   Plan, Founding Partner checkout, invoices, Stripe portal, location changes (BP-106), delayed-launch refund request (BP-105) (owner)
/business/marketing-kit             Sticker, poster, social downloads per branch
/business/brand-profile             Owner only

admin.stuco.app (rewritten to /admin)
/admin                              Overview
/admin/mfa                          TOTP challenge (aal1 → aal2)
/admin/queue                        Moderation queue
/admin/content/[type]/[id]          Edit any field, versions, restore
/admin/cases[/id]
/admin/appeals[/id]                 Business and partner appeals (ADM-74 screen, P1b; email workflow with the D47 checklist at launch)
/admin/privacy-complaints[/id]      s. 164A register, 30-day acknowledgement SLA, day-21 alert (ADM-73)
/admin/businesses[/id]              Accounts, plans, branches, move/merge, ownership, delayed-launch refund (ADM-75)
/admin/students[/id]
/admin/cities[/id]                  Status, FP places, Guarantee, launch schedule
/admin/universities[/id]            Domains, campuses, requests
/admin/partners[/id], /admin/payouts
/admin/affiliate                    Online offers, commission import
/admin/brands                       Brand accounts, Freshers packages, invoices
/admin/templates                    Categories, Quick Create templates, T&C snippets, stock images
/admin/settings                     D01–D62 + D38a with change history
/admin/flags                        Flag overview (links to PostHog)
/admin/finance, /admin/quality
/admin/audit
/admin/legal                        Document versions

/partner
/partner/apply                      P1. 18+ confirmation required (PTR-14, D36)
/partner/login, /partner            Dashboard (P1b)
/partner/earnings, /partner/kit     P1b
/partner/appeals                    Appeal held/rejected earnings or suspension within 14 days (PTR-15)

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
* **Sessions (D75):** `@supabase/ssr` manages the Next.js session cookies (OQ-DEC-24 closed). The cookie is **not** `httpOnly`, because the browser client has to read it; this is offset by a **strict CSP** and by running admin on its own host (`admin.stuco.app`).
* **Admin sessions:** re-authentication every **12 h**, enforced in middleware from the token's `iat` (D75, OQ-ARCH-09 closed).
* **Admin pages** use `dynamic = 'force-dynamic'`, are never cached and are never indexed.
* **CAPTCHA:** Cloudflare Turnstile on student web sign-up, business sign-up, the partner application and the privacy complaint form (⚠️ verify Supabase Auth integration).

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
* **Maps in the portal (D75):** Google Maps loads only through a **click-to-load wrapper** (nothing is fetched from Google until the user asks for the map). Places search and details go **only through `places-proxy`** (server key never reaches the browser); STUCO stores the place id, not cached Places content.

### 5.6 Cookie consent (D57)

Strict opt-in ("Option B"). The banner and the consent state live in `apps/web`; nothing non-essential loads until the visitor chooses.

| Rule | Implementation |
| ----- | ----- |
| Before consent | Only **Strictly Necessary** cookies (Supabase session, CSRF, the consent choice itself). PostHog is **not initialised** |
| Categories | Strictly Necessary (always on) · Preferences (default Off) · Analytics (default Off). **No marketing cookies** exist |
| Banner | Equal-weight **Accept all / Reject all / Customise** buttons, same size and prominence. No pre-ticked boxes |
| Analytics | PostHog EU starts only after Analytics consent, identified by `analytics_id` when signed in (D59). Withdrawing consent stops capture immediately. The banner also covers the **business portal and partner pages**: it is where business users and partners give web analytics consent (INF-17, D59) |
| Re-prompt | Every 12 months (`cookies.reprompt_months`) |
| Withdrawal | Footer link **"Cookie settings"** on every page reopens the Customise panel |
| Referrals | **No persistent referral cookie.** `/r/[code]` passes `?ref={code}` in the URL (or session storage for the current tab) straight into `/signup`, which shows an attribution notice and a manual code field |

### 5.7 Privacy complaint form (D58)

`/legal/privacy-complaint` is an accessible, plain-language form (written for readers aged 16+) that posts to the `privacy-complaint-submit` Edge Function (planned, see [Appendix A](../api/appendix-a.md)). It works signed in or signed out, shows the email alternative, and confirms receipt on screen. The server records the complaint in `public.privacy_complaints` with a 30-day acknowledgement deadline; the web app never writes the table directly.
