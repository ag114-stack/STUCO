---
status: draft
publishable: false
---

# Cookie Policy and Banner Specification

> Source: STUCO legal pack v1.0 (updated draft). DRAFT — not for publication until solicitor sign-off.

**Status:** Solicitor-ready starting draft (incorporates November 2026 UK legal audit, DUAA 2025 / PECR updates, Patch v0.2 and Patch v0.3) · **Version:** cookie-policy-1.0 [DRAFT] · **Effective date:** [PLACEHOLDER]

**Markers:** [PLACEHOLDER] factual detail to insert before launch · ⚠️ Lawyer: legal confirmation required · ⚠️ Verify: production scan or technical check before publishing.

**Drafting note (DUAA 2025 / PECR posture):** Although the Data (Use and Access) Act 2025 (in force 5 February 2026; ICO guidance published 29 April 2026) introduced opt-out exceptions for first-party statistical analytics and appearance/functionality preferences, STUCO has deliberately adopted **Strict Opt-In (Option B)** across web and mobile for P1 launch. This ensures high privacy by default for 16–17-year-old users under Article 25(1A)–(1B) UK GDPR and the ICO Children's Code, removes the need for age-branched cookie logic, and reduces exposure under the elevated UK GDPR-level PECR penalty regime (up to £17.5m or 4% of global turnover). STUCO also sets **no persistent referral cookie** and **no marketing cookies** at launch.

## 1. About this policy

1.1 This Cookie Policy explains how **STUCO Ltd** [PLACEHOLDER: company number, registered office] ("STUCO", "we", "us") uses cookies and similar storage technologies across our websites (stuco.app, city launch pages, the Business Portal, the Partner Portal and admin.stuco.app) and our mobile apps (**STUCO** and **STUCO Business**).

1.2 Please read this policy alongside our **Privacy Notice** ([PLACEHOLDER: URL]), which explains how we process your personal data more broadly.

## 2. What cookies and similar technologies are

2.1 **Cookies** are small text files stored on your browser or device when you visit a website. **Similar technologies** include browser localStorage, sessionStorage, software development kits (SDKs) and device identifiers used in mobile apps.

2.2 Under UK law — the Privacy and Electronic Communications Regulations 2003 (PECR, as amended by the Data (Use and Access) Act 2025) and UK GDPR — we may store strictly necessary cookies and security identifiers on your device without consent, while optional cookies and analytics require your permission or applicable legal safeguards.

## 3. Cookie categories on our websites

At UK launch, STUCO uses **three** website cookie categories (we do not use advertising or cross-site marketing cookies, and we do not set a persistent partner referral cookie):

| Category | What it does | Legal basis & consent rule | Default setting |
| :---- | :---- | :---- | :---- |
| **Strictly Necessary** | Keeps you signed in (Supabase Auth), protects public forms from bots (Cloudflare Turnstile), prevents fraud, and remembers your cookie choices | **Exempt** under PECR Reg 6 & Schedule A1 (essential to deliver a requested service, authentication and security) | **Always on** (cannot be switched off) |
| **Preferences** | Remembers your chosen city, campus or language across visits | **Strict Opt-In** (PECR consent + UK GDPR Art. 6(1)(a) Consent — STUCO chooses opt-in for high privacy by default) | **Off until you opt in** |
| **Analytics** *(PostHog EU)* | Counts visits, measures page performance and helps us fix UX problems using a random analytics ID only (never your account ID; no name, no email, session recording off, no third-party sharing) | **Strict Opt-In** (PECR consent + UK GDPR Art. 6(1)(a) Consent) | **Off until you opt in** |

* **Partner referral links (**stuco.app/r/{code}**):** STUCO does **not** set a persistent referral cookie. Tapping a society or ambassador link passes ?ref={code} via the page address/session straight into the web sign-up screen so the referral is saved server-side when you create your account; if you install the app directly, you can enter the code manually at sign-up.

## 4. Specific cookies and browser storage

⚠️ Verify: Do not publish this table until the developer runs a live production cookie scan (via browser DevTools or a cookie scanner) across stuco.app, /business, /partner and admin.stuco.app and replaces every placeholder below.

| Cookie / storage key (Verify) | Set by | Category | Purpose | Lifetime (Verify) |
| :---- | :---- | :---- | :---- | :---- |
| sb-[project-ref]-auth-token | Supabase (1st party) | Strictly Necessary | Keeps authenticated users signed in across page loads | [PLACEHOLDER: session / refresh] |
| stuco_cookie_prefs *(cookie or localStorage)* | STUCO | Strictly Necessary | Records your cookie choices, policy version and date | 12 months |
| [Turnstile cookie / token, if any] | Cloudflare | Strictly Necessary | Protects public sign-up and partner forms against bots | [PLACEHOLDER] |
| stuco_city / stuco_lang | STUCO | Preferences | Remembers your chosen city/campus and display language | [PLACEHOLDER: e.g. 6 months] |
| ph_[project-key]_posthog | PostHog (EU, 1st party) | Analytics | Pseudonymous usage counts and feature flags (loaded only after opt-in; no name/email; session replay off) | [PLACEHOLDER: e.g. 12 months] |
| [Google Maps cookies, if any] | Google | [PLACEHOLDER: map to one of the three categories above, or click-to-load] | Address autocomplete and branch map display (**Business Portal only**) | [PLACEHOLDER] |

## 5. Third-party services and external links

5.1 **Google Maps and Places (Business Portal only):** Our Business Portal embeds Google Maps on branch management screens to help businesses verify branch pins and addresses. ⚠️ Lawyer & Verify: confirm via production scan whether Google Maps JS sets non-essential third-party cookies on Business Portal pages and whether a click-to-load wrapper or prior consent toggle is required.

5.2 **Stripe Checkout:** When a business pays for a Founding Partner or Pro plan, it is redirected to Stripe's hosted checkout (checkout.stripe.com). Stripe sets its own strictly necessary security and fraud-prevention cookies under Stripe's cookie notice.

5.3 **Affiliate brand websites:** When a student clicks an online offer in **Brands & Online**, STUCO opens the brand's website in the system browser using a tracked link containing a random click ID (no personal data). Any cookies set on the brand's or affiliate network's domain are controlled by those third parties under their own policies.

## 6. How to manage or withdraw your choices

6.1 **Cookie banner:** On your first visit to our websites, you can choose **Accept all**, **Reject all**, or **Customise** to select individual optional categories. Only Strictly Necessary cookies load before you make a choice; no Preferences cookies or analytics scripts load unless you opt in. The three buttons carry equal weight.

6.2 **Change your mind at any time:** Every web page includes a permanent **"Cookie settings"** link in the footer. Turning a category off stops further collection immediately and clears optional STUCO/PostHog cookies on your browser.

6.3 **Re-prompting and proof of consent:** We remember your choice for **12 months** (or until we add a new cookie category) and then ask you again. If you are signed in, we also record your choice, timestamp and policy version in our consent_records log.

6.4 **Browser settings:** You can also block or delete cookies through your browser settings (Chrome, Safari, Firefox, Edge). Blocking strictly necessary cookies will prevent you from staying signed in to STUCO.

## 7. Mobile apps (PECR storage and access)

Our iOS and Android apps do not use browser cookies, but PECR Regulation 6 still governs storing or reading identifiers on your phone:

| Mobile identifier / SDK | Purpose | PECR & UK GDPR basis | How STUCO handles it |
| :---- | :---- | :---- | :---- |
| **Auth tokens, offline QR device secret & salted installation ID hash** | Keeping you signed in, generating offline 30-second QR codes, enforcing the 2-device limit for Verified Students, and enforcing the 2-accounts-per-phone / 30-day abuse limit | **Exempt** (PECR Schedule A1 — strictly necessary, security & fraud prevention) · Contract / Legitimate Interests | Active by default; device secrets stored in hardware-backed Keychain / Keystore (expo-secure-store) and deleted on sign-out or revocation; installation hash purged after 31 days |
| **Sentry crash telemetry** | Detecting and fixing app crashes and scan errors | **Exempt / low risk** (PII, emails, tokens and GPS coordinates scrubbed before send) · Legitimate Interests (⚠️ Lawyer: confirm) | Active by default with pre-send PII scrubbing |
| **PostHog EU (mobile SDK)** | Pseudonymous product analytics (screens viewed, UX funnels, app version, city, tier — no name, no email, no session recording) | **Strict Opt-In** (PECR consent + UK GDPR Art. 6(1)(a) Consent) | **Switched off by default for all users.** Uses a random analytics ID only (never your account ID). Only initialises if you opt in during sign-up or under **Settings → Privacy → App analytics** (toggle off at any time to stop immediately) |
| **Apple App Tracking Transparency (ATT)** | Cross-app / cross-site tracking | **Not triggered** | STUCO does not track users across third-party apps or websites (⚠️ Verify: re-confirm against Apple's ATT policy before July 2027 store submission) |
| **Push notification tokens** | Sending push alerts | **Not collected at launch (D40)** | Zero push permission prompts or token registration until P2  |

## 8. Contact and data protection complaints

8.1 If you have questions about cookies or device storage, email [PLACEHOLDER: privacy@stuco.app].

8.2 If you are unhappy with how we use cookies or handle your data, you have the statutory right (section 164A, Data Protection Act 2018) to submit a complaint directly via [PLACEHOLDER: stuco.app/legal/privacy-complaint] or by emailing [PLACEHOLDER: privacy@stuco.app]. We will acknowledge your complaint within **30 days** and investigate without undue delay. You also have the right to complain to the **Information Commissioner's Office (ICO)** at ico.org.uk or on 0303 123 1113.

## 9. Changes to this policy

We will update this Cookie Policy if we add new tools, change categories or introduce P2 features. Where a change introduces a new optional cookie category, we will ask for your choice again. Material updates will be notified with at least **30 days' advance notice** where applicable.

## Appendix A: Cookie Banner Design, Behaviour and Finalised Copy

### Design and Compliance Rules

| Requirement | Implementation Specification |
| :---- | :---- |
| **Hard script gating** | PostHog EU and Preferences storage are blocked in code until consent is granted (not merely hidden visually). Incognito load must set **zero** non-essential cookies. |
| **Equal-weight first layer** | Three buttons with identical size, shape, font weight and visual prominence: Accept all · Reject all · Customise. No colour nudging or hidden reject links. |
| **No pre-ticked boxes** | Preferences and Analytics toggles both start **Off**. |
| **Granular choice & instant opt-out** | Customise panel toggles each optional category independently; footer **"Cookie settings"** link re-opens it on every page. Opting out immediately disables PostHog and deletes optional cookies. |
| **Re-prompt & audit log** | Store choice, date and policy version in stuco_cookie_prefs (12-month expiry). For signed-in users, write a row to public.consent_records (document = 'cookies'). |
| **Accessibility** | Full keyboard navigation, focus trap/return, ARIA labels and contrast meeting **WCAG 2.2 AA**. |

### Finalised Banner Copy

**First layer:**
"We use essential cookies to keep STUCO signed in and secure. With your permission, we'd also like to use optional cookies to remember your city and understand how our site is used (hosted in the EU; no names, emails or third-party ads)."
[Accept all] [Reject all] [Customise] · *Read our Cookie Policy*

**Customise screen:**

* **Strictly Necessary (always on):** "Keeps you signed in, protects forms from bots, and remembers your cookie settings."
* **Preferences (off):** "Remembers your chosen city and language."
* **Analytics (off):** "Helps us see which pages work and fix bugs. Hosted in the EU; no names, emails or third-party sharing."
* [Save my choices]

## Appendix B: Developer Implementation Checklist

* ☐ Build shared banner component in packages/ui/web with equal-weight Accept all / Reject all / Customise buttons meeting WCAG 2.2 AA.
* ☐ Gate PostHog EU initialisation and stuco_city/stuco_lang persistence behind explicit opt-in state on web; verify zero non-essential cookies load before click in incognito DevTools.
* ☐ Gate PostHog EU mobile SDK behind profiles.analytics_opt_in = true (default false); add unticked opt-in toggle on sign-up Step 3 and in **Settings → Privacy → App analytics**.
* ☐ Configure PostHog EU in strict processor mode (EU endpoint, session replay off, sensitive-input autocapture off, person-deletion API wired to account deletion).
* ☐ Ensure stuco.app/r/{code} passes ?ref={code} via URL/session into web sign-up without setting any persistent referral cookie.
* ☐ Add permanent **"Cookie settings"** and **"Privacy complaint"** links to every web footer; ensure revoking Analytics immediately stops PostHog capture and clears ph_\* cookies.
* ☐ Log signed-in web cookie choices and mobile analytics toggle changes to public.consent_records with document version and timestamp.
* ☐ Implement 12-month re-prompt check (or immediate re-prompt on cookie-policy version bump).
* ☐ Run a full production cookie scan across stuco.app, /business, /partner and admin.stuco.app, verify Cloudflare Turnstile and Google Maps cookies, and populate Section 4 before launch.
