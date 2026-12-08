# Security: threat model, controls and access

> Source: STUCO Security, Incident Response & Fraud Playbook v1.0 — Part 1 (§0–8).

**Scope, decisions, threat model, controls, access, admin 2FA, logging, vulnerability handling and incident severity levels.**

This builds on the Technical Architecture §8 and §12, the database design (RLS, fraud jobs, retention, deletion ledger) and the Test Plan security section.

⚠️ **Not legal advice.** The UK GDPR points (72-hour ICO notification, telling affected people, keeping a breach record) are the standard rules, but check the exact steps, the ICO's current reporting channel and whether you must register with the ICO before launch. A solicitor should review the breach procedure and templates once.

---

## 0. Decisions and gaps

### Decisions

S1–S7 are **confirmed** (D72, founder decisions 2026-12-08 §2.10; OQ-DEC-08 closed).

| # | Decision | Why |
| ----- | ----- | ----- |
| S1 | **The founder is the incident lead** for every SEV1 and SEV2 until a second person is trained. The developer is the technical lead | Someone has to own decisions and the 72-hour clock |
| S2 | **The developer has no standing access to production data.** They deploy through GitHub Actions with founder approval, and get time-limited production access only during an incident | Least privilege; production access is time-limited and approved by the founder |
| S3 | **Fraud flags only trigger review in P1, never automatic bans**, except partner earnings, which are held automatically | False positives would hurt students and businesses at launch. Money is the only thing held automatically |
| S4 | The **breach register and incident log live in a private company document** (not in the app database) | They must survive a database incident and be readable by a lawyer |
| S5 | A **second super admin** (break-glass) account is created for the founder on a separate device, with its recovery codes stored offline | One lost phone shouldn't lock STUCO out of its own admin |
| S6 | Security reports go to **security@stuco.app**, advertised in `/.well-known/security.txt`. No paid bug bounty in P1, just thanks and credit | Cheap and expected |
| S7 | **Payment card data never touches STUCO.** Stripe Checkout and the customer portal handle all card entry | Keeps STUCO's card-security scope very small (⚠️ confirm the Stripe PCI self-assessment type) |

### Gaps found (to action)

| # | Gap | Fix | Owner |
| ----- | ----- | ----- | ----- |
| SG1 | Fraud flags are written to `audit_log`, but there's **no admin screen to review and close them** | **Decided (OQ-GAP-09 closed):** a **read-only** fraud-flags view over `audit_log` for admins (`0022`) and a read-only list in admin (Stage G). Review only, never automatic bans (S3). Notes on what was done go in `internal_notes` | Developer |
| SG2 | **No account recovery procedure for business owners** who lose access to their email (risk of social engineering) | **Decided:** locked-out owner recovery (D66, ADM-76; OQ-GAP-10 closed). Runbook and admin action in §5.6 | Founder |
| SG3 | **Unused anonymous staff-device users** pile up in Auth (abandoned "Join as staff" attempts) | **Decided (OQ-GAP-11 closed):** weekly clean-up in `cron-dispatch` (Stage G): delete anonymous users with no `staff_devices` row older than 24 h | Developer |
| SG4 | **Supabase log retention** on the Pro plan may be short | ⚠️ Check. If short, ship Edge Function logs to the backup bucket nightly, or accept and rely on `audit_log` | Developer |
| SG5 | **No security.txt or security mailbox** yet | Create before launch (§7.1) | Founder |
| SG6 | The **ICO data protection fee / registration** hasn't been checked | ⚠️ Check whether STUCO must pay it before processing personal data at launch | Founder |
| SG7 | **No written record of processing (ROPA) or DPIA** yet. The breach runbook needs them to judge risk quickly | Legal pack (data protection documents) | Founder |
| SG8 | `fraud.*` thresholds are in `settings` but **some rules in §12 aren't built yet** (e.g. reveal spikes, swipe unconfirmed rate per branch) | Add to `job_fraud_flags` before launch, or mark as manual weekly checks (OQ-GAP-12 closed 2026-12-08). A mocked location is a fraud signal only, never a block (D75) | Developer |

---

## 1. Scope and assets

### 1.1 What this playbook covers

| Area | Included |
| ----- | ----- |
| Apps | Student app, Business app (owner, manager, staff mode), web (public, portal, admin, partner) |
| Backend | Supabase (Postgres, Auth, Edge Functions, Storage, Realtime, cron, Vault) |
| Third parties | Stripe, Resend, Cloudinary, Google Places/Maps, PostHog, Sentry, Vercel, Expo EAS, GitHub, Apple, Google Play, domain registrar, backup storage, affiliate networks |
| People | Founder, developer, UI/UX lead, future admins, partners, business owners and staff |
| Not covered | Systems unrelated to STUCO. STUCO must stay completely separate from them |

### 1.2 What we're protecting

| Asset | Why it matters | Where |
| ----- | ----- | ----- |
| Student personal data (name, email, date of birth, university, redemption history) | Privacy law, trust | `profiles`, `verifications`, `redemptions` |
| University email and verification status | Stops student-only offers being abused | `verifications`, `private.verification_codes` |
| Location (swipe coordinates) | Sensitive. Kept 24 h at most (hard cap in SQL), purged every 5 minutes | `private.location_samples` |
| Privacy complaints and appeals | Personal data and free text; legal deadlines (s. 164A DPA 2018, D47, D38) | `privacy_complaints`, `appeals` (admin-only write) |
| Device QR secrets | Forge these and you can redeem as anyone | `private.device_secrets`, Vault `qr_master_key` |
| Business accounts and offers | A hijacked café account can publish fake offers | `businesses`, `team_members`, `offers` |
| Offer quantities and punch cards | Real money for the business | `offers`, `offer_branches`, `punch_cards`, `stamps` |
| Payments and plans | Revenue | Stripe, `subscriptions`, `invoices` |
| Partner payout details | Bank details | `private.partner_payout_details` |
| Admin access | Can edit anything | `admin_users`, admin MFA |
| Signing keys and vendor accounts | Total compromise if lost | Apple, Google, EAS, GitHub, Supabase, Stripe, registrar |
| Reputation | A launch-week incident in Bath spreads fast | — |

---

## 2. Threat model (STRIDE)

**STRIDE:** **S**poofing (pretending to be someone), **T**ampering (changing data), **R**epudiation (denying an action), **I**nformation disclosure (leaking data), **D**enial of service (making it unavailable), **E**levation of privilege (getting more rights).

Likelihood (L) and impact (I): **H**igh, **M**edium, **L**ow. "Residual" is the risk left after controls.

### 2.1 Student app

| STRIDE | Threat | L / I | Controls | Residual |
| ----- | ----- | ----- | ----- | ----- |
| S | Non-student uses a friend's verified account | M / M | Max 2 devices per verified account (D07), oldest revoked; account-sharing flag (two cities within 60 min) | M. Friends sharing in the same city isn't detectable. Accepted |
| S | Someone creates many accounts on one phone to farm first-visit offers or partner money | M / M | Max 2 new accounts per phone in 30 days (D06), salted installation hash survives reinstall on iOS and is purged after 31 days; partner earnings only after verification; one referral code per student, ever (D38a) | L |
| S | Fake university verification (someone else's university inbox) | L / M | Code sent to the university address, 10 min expiry, 5 attempts; one account per university email | L |
| T | Fake GPS to swipe from home | M / M | Mock-location flag → never "confirmed", at best "unconfirmed" + fraud flag (OQ-IMP-05 rule); staff must see the live confirmation screen; business can disallow unconfirmed swipes | M. Staff checking the screen is the real control |
| T | Screenshot of the confirmation screen shown later | M / L | Live ticking clock, one-time 4-digit code, animation; redemption already counted | L |
| T | Forged or replayed QR token | L / H | HMAC per device secret, 30 s windows (±1), single use (`used_qr_tokens`) | L. ~90 s screenshot window accepted |
| R | Student claims "I never redeemed that" | L / L | Redemption row with method, branch, device, time, location result | L |
| I | Phone stolen, QR used by the thief | L / M | Secret only usable when phone is unlocked; user signs out device from another device or support revokes | L |
| I | QR secret extracted from a rooted phone | L / M | Secret is per device and rotates; rooted devices flagged | L |
| D | Bot hammering redemption or search | L / M | Rate limits per user and IP; Supabase limits | L |
| E | Member gets student-only offers | L / M | Tier checked on the server in `redeem_offer`; tier column protected by trigger | L |

### 2.2 Business app and staff devices

| STRIDE | Threat | L / I | Controls | Residual |
| ----- | ----- | ----- | ----- | ----- |
| S | Ex-employee keeps using a staff phone | M / M | Owner or manager revokes instantly; Realtime sign-out; anonymous auth user deleted | L if owners act. Remind them in help articles |
| S | Device-link QR photographed and reused | L / M | 60 s, single use, creator's permission re-checked at claim | L |
| T | Staff stamp their own or friends' cards without a purchase | **H / M** | Stamp gap, max per scan, daily limit (owner settings); fraud flags (stamps per device per hour, outside opening hours); undo and corrections logged | **M. Biggest everyday fraud risk.** Owners see per-device activity |
| T | Staff confirm redemptions for people who aren't there (method B with screenshots) | L / L | Token single use; staff see first name and tier | L |
| T | Manager edits offers at branches they don't run | L / M | RLS `can_manage_branch`; "Managed by owner" read-only | L |
| R | Staff deny adding stamps | L / L | Every stamp has device, branch, time, action ID | L |
| I | Staff device sees student personal data | L / M | Staff see first name, tier, university only (D04); no photos | L |
| E | Staff device used to reach owner functions | L / H | Staff mode routes only; RLS gives staff devices no write access; every action through Edge Functions with branch checks | L |
| S | Social engineering: someone calls support pretending to be the owner | M / H | Ownership checks (phone on Google listing, website email domain) before any access change; never by email request alone (§5.6) | M. Train every admin |

### 2.3 Backend (Supabase, Edge Functions)

| STRIDE | Threat | L / I | Controls | Residual |
| ----- | ----- | ----- | ----- | ----- |
| E | RLS mistake exposes another business's or student's data | M / H | RLS on every table (migration fails otherwise); no `for all` policies, one policy per command (OQ-IMP-01); default privileges revoked from `anon` and `authenticated` (OQ-IMP-02); helpers check tables, not claims; pgTAP role tests in CI; Security Advisor before release | M. Biggest technical risk; tests are the main defence |
| E | `SECURITY DEFINER` function abused through search_path tricks | L / H | `search_path = ''` on every function; service-only functions revoked from clients | L |
| T | Race condition oversells limited offers | M / M | Atomic conditional updates, consistent lock order, load test SC-1 | L |
| T | Webhook forgery (fake "paid" event) | L / H | Stripe signature check; event stored once; re-fetch subscription from Stripe | L |
| T | Cron endpoint called by an outsider | L / M | `x-cron-secret` header checked | L |
| I | Service key leaked (repo, logs, chat) | L / H | Secrets only in Edge Function env and GitHub secrets; `gitleaks`; rotation runbook | L |
| I | Logs contain personal data | M / M | Structured logs without emails, tokens or coordinates; Sentry scrubbing | L |
| D | Database overloaded at a launch drop | M / M | Indexed queries, single RPC per action, load tests, compute sizing | L |
| D | Supabase region outage | L / H | Nightly own backup to separate storage; restore drill; kill switches | M. Accepted (managed service) |

### 2.4 Admin

| STRIDE | Threat | L / I | Controls | Residual |
| ----- | ----- | ----- | ----- | ----- |
| S | Admin password phished | M / H | TOTP MFA required (`aal2`) for every admin read and write; separate host and cookies | L |
| S | Stolen admin session cookie | L / H | Short admin sessions (12 h); HTTPS-only cookies; revoke sessions runbook | L |
| T | Admin edits content maliciously | L / M | Full version history, restore, audit log append-only | L |
| R | Admin denies a change | L / M | Audit log with actor and before/after | L |
| I | Over-broad admin access (support sees billing details) | M / M | Role table (super admin, moderator, support, sales, finance) | L |
| E | Admin creates another super admin | L / H | Only super admin can; audited; quarterly access review | L |

### 2.5 Web and public pages

| STRIDE | Threat | L / I | Controls | Residual |
| ----- | ----- | ----- | ----- | ----- |
| T | Stored XSS through offer text or business name | M / H | React escaping, no `dangerouslySetInnerHTML` for user content, CSP | L |
| T | Clickjacking the admin | L / M | `frame-ancestors 'none'` | L |
| I | Draft or private content indexed | L / L | Public views only show live content; `noindex` on portal and admin | L |
| D | Sign-up spam | M / L | Turnstile CAPTCHA, rate limits | L |

### 2.6 Third parties and supply chain

| Threat | L / I | Controls | Residual |
| ----- | ----- | ----- | ----- |
| Malicious or compromised npm package | M / H | Lockfile, `pnpm audit`, Renovate/Dependabot, minimal dependencies, review new packages | M |
| Vendor account takeover (Stripe, Apple, registrar, GitHub) | L / H | Company email, 2FA on all, password manager, no shared logins | L |
| Domain hijack or expiry | L / H | Registrar lock, auto-renew, 2FA | L |
| Vendor breach (e.g. email provider) | L / M | Data processing agreements, minimal data sent to each vendor | M. Out of our control |

---

## 3. Controls mapping

Where each control lives, so anyone can check it's really there.

| Control | Threats addressed | Implementation | Requirement | Tested by |
| ----- | ----- | ----- | ----- | ----- |
| RLS on every table | E, I | `0012_rls.sql`, safety-net check fails migration if any table lacks RLS | BP-16, INF-01 | pgTAP `01_structure`, `02_rls` |
| Helpers check tables, not claims | E | `private.*` helpers | ADR-006 | SEC-A01-4 |
| Protected columns | T, E | `tg_protect_columns` | — | `02_rls` |
| Server-only writes for money and trust tables | T | No client write grants; `SECURITY DEFINER` RPCs | ADR-005 | `01_structure` |
| Signed rotating QR + replay table | S, T | `packages/core/qr`, `svc_consume_qr_token` | INF-02 | SC-4 |
| Device limits | S | `svc_register_device`, `svc_profile_bootstrap` | D06, D07, STU-82 | SC-6 |
| Geofence + unconfirmed label | T | `svc_geofence_result` | D12, D13, INF-43 | SC-2 |
| Atomic quantities | T | `redeem_offer` | ADR-009 | SC-1 |
| Idempotency keys | T | `private.idempotency_keys`, unique keys on redemptions and stamps | — | `03_redeem` |
| Rate limits | D, S | `svc_hit_rate_limit` | INF-03 | TC-INF-03-1 |
| CAPTCHA | D, S | Turnstile | INF-03 | TC-INF-03-2 |
| Admin MFA | S, E | `private.is_admin()` requires `aal2`; middleware | ADM-64 | TC-ADM-64-\* |
| Admin roles | E, I | `admin_users.role` + policies | ADM-63 | TC-ADM-63-1 |
| Audit log (append-only) | R | `audit_log` + immutability trigger | ADM-63, INF-13 | `07_jobs_retention` |
| Content versions | R, T | `content_versions` | ADM-07 | `05_workflow` |
| Encryption of secrets | I | Vault + `pgp_sym_encrypt` | INF-22 | SEC-A02-2 |
| No `for all` policies | E | Split policies in `0012_rls.sql`; pgTAP asserts zero `pg_policies` rows with `cmd = 'ALL'` | OQ-IMP-01 | pgTAP `10_policies` |
| Location purge | I | `job_purge_ephemeral` every 5 min; `retention.location_hours` capped at 24 by a CHECK and in the job | INF-19, D50, OQ-IMP-03/04 | TC-INF-19-1 |
| Referral decoupling | I | `job_partner_referral_decouple` (daily 04:15) | INF-47, D38a | pgTAP `11_stage_c` |
| Partner 18+ gate | S | `partners.age_18_confirmed` CHECK; `partner-apply` returns `age_confirmation_required` | PTR-14, D36 | Contract test |
| Appeals and complaint deadlines | R | `appeals` 14-day window CHECK; `privacy_complaint_alerts` day-21 alert | BP-104, PTR-15, ADM-73/74, INF-46 | pgTAP `11_stage_c` |
| Retention and deletion | I | `job_retention`, deletion ledger | INF-20, INF-23, D05 | SC-14 |
| Webhook verification | T, S | `stripe-webhook` | INF-27 | SC-12 |
| Fraud flags | T, S | `job_fraud_flags` | INF-35, INF-44 | §12 rules |
| Kill switches | D | Feature flags | INF-31 | TC-INF-31-2 |
| Security headers, CSP | T, I | Next.js middleware | INF-04 | SEC-A05-1 |
| Secret scanning | I | `gitleaks` in CI | INF-05 | CI |
| Backups and restore drill | D | Nightly `pg_dump` to separate storage | INF-28, D55 | TC-INF-28-1 |

---

## 4. Secrets and access management

### 4.1 Rules for everyone

1. **Company accounts only.** Every vendor account is registered to a STUCO company email (not personal Gmail, never a personal or non-STUCO address).
2. **2FA on every account**, using an authenticator app or passkey. SMS only if nothing else is offered.
3. **One password manager** (e.g. Bitwarden or 1Password, ⚠️ check plan pricing) holds every shared credential. No passwords in WhatsApp, email, tickets or code.
4. **Personal seats, never shared logins.** If a vendor charges per seat and that's unaffordable, the developer gets the lowest role that works.
5. **Least privilege:** start with no access and add only what's needed for the current task.
6. **Remove access the same day** someone stops working on STUCO.

### 4.2 Who has access to what (P1)

✅ full · 🔧 deploy or edit, no data access · 👁 read-only · ⏱ time-limited during incidents only · — none

| System | Founder | Developer | UI/UX lead | Future admins | Partners |
| ----- | ----- | ----- | ----- | ----- | ----- |
| Password manager vault | ✅ owner | Shared folder for dev tools only | Design tools folder only | — | — |
| GitHub organisation | ✅ owner | 🔧 write (no admin, can't change branch protection) | 👁 or write on UI folders | — | — |
| GitHub production environment approval | ✅ (required approver) | — | — | — | — |
| Supabase production project | ✅ owner | ⏱ (dashboard read-only by default ⚠️ check available org roles) | — | — | — |
| Supabase staging project | ✅ | ✅ | 👁 | — | — |
| Supabase Vault secrets (production) | ✅ | — | — | — | — |
| Production database service key | Stored only in Edge Function env and GitHub secrets. **No person keeps a copy** | — | — | — | — |
| Vercel | ✅ owner | 🔧 member | 👁 (preview links) | — | — |
| Expo EAS | ✅ owner | 🔧 developer role | — | — | — |
| Apple Developer (App Store Connect) | ✅ account holder | 🔧 developer role (no access to agreements or payments) | App Store Connect "Marketing" or none | — | — |
| Google Play Console | ✅ owner | 🔧 release manager | — | — | — |
| Stripe | ✅ owner | 🔧 developer (test mode), 👁 live | — | Finance admin: 👁 live | — |
| Resend | ✅ | 🔧 | — | — | — |
| Cloudinary | ✅ | 🔧 | 👁 media library | — | — |
| Google Cloud (Maps, Places keys) | ✅ owner | 🔧 (key restrictions only) | — | — | — |
| PostHog | ✅ | 🔧 | 👁 dashboards | 👁 (later) | — |
| Sentry | ✅ | ✅ | 👁 | — | — |
| Domain registrar and DNS | ✅ only | — | — | — | — |
| Backup storage (R2/B2) | ✅ only | Write-only key used by the GitHub Action | — | — | — |
| STUCO admin dashboard | ✅ super admin (+ break-glass account) | Staging admin only. **No production admin account** | Staging moderator for design review | Role-based (§6.3.2 in the Technical Architecture) | — |
| Partner portal | — | — | — | — | Own partner only |
| Support inbox and WhatsApp business numbers | ✅ | — | — | Support admins | — |
| Company bank and accounting | ✅ only | — | — | Finance admin (later) | — |

### 4.3 Secrets inventory

| Secret | Stored in | Used by | Rotate | Rotate immediately if… |
| ----- | ----- | ----- | ----- | ----- |
| `qr_master_key` | Supabase Vault (prod, staging separate) | `svc_register_device`, `svc_device_secret` | Yearly (`key_version`) | Database dump or Vault exposed |
| `verification_pepper` | Vault | Code hashing, deletion ledger | Only if exposed (changing it breaks ledger matching, so plan carefully) | Exposed |
| `partner_details_key` | Vault | Payout details encryption | Yearly | Exposed |
| `view_salt` | Vault | View counting | Any time | — |
| `cron_shared_secret` | Vault + Edge Function secret | Cron → Edge Functions | Yearly | Logged or leaked |
| Supabase service/secret key | Edge env (automatic), GitHub Actions | Migrations, Edge Functions | On any team change | Leaked |
| Stripe secret key + webhook secret | Edge Function secrets | Billing | Yearly | Leaked, or developer leaves |
| Resend, Cloudinary, Google server key, PostHog personal key | Edge Function secrets | Integrations | Yearly | Leaked |
| `REVALIDATE_SECRET` | Edge secret + Vercel | Cache refresh | Yearly | Leaked |
| Apple/Google signing keys | EAS managed | App builds | Per store rules | Account compromise |
| Backup encryption key (`age`) | Password manager + offline copy | Nightly backup | Yearly | Leaked |
| Public keys (anon/publishable, PostHog project key, Sentry DSN, Maps keys) | App config | Apps | When changed | Maps key abused → tighten restrictions |

### 4.4 Joiners, movers, leavers

| Event | Steps |
| ----- | ----- |
| **Someone joins** | Company email → password manager seat → vendor seats from §4.2 only → 2FA confirmed → note in the access register (date, systems, role) |
| **Role changes** | Remove access not needed any more before adding new access |
| **Someone leaves** (including the developer after the build) | Same day: remove from GitHub, Vercel, EAS, Supabase, Stripe, Apple, Google, Sentry, PostHog, Cloudinary, Resend, password manager. Rotate any secret they could have seen (Stripe keys, service key, cron secret). Revoke their staging admin account. Record in the access register |
| **Quarterly** | Access review against §4.2 (§13 checklist) |

### 4.5 Break-glass access

| Item | How |
| ----- | ----- |
| Founder's main phone lost | Break-glass super admin account (S5) on a second device. Vendor accounts recovered with recovery codes |
| Recovery codes | Printed, sealed, kept somewhere safe offline. Also in the password manager's emergency kit |
| Founder unreachable for a long time | **Decided (D71, OQ-DEC-11 closed).** The founder holds the main kit. A **deputy** (chosen by the founder) holds a **sealed, containment-only envelope**: they may switch on maintenance mode, rotate keys and revoke sessions, and nothing else: no data export and no customer contact. Every use is logged, and keys are rotated afterwards |

---

## 5. Admin two-factor authentication

### 5.1 Rules

| Rule | Detail |
| ----- | ----- |
| MFA is required | Every admin must enrol **TOTP** (authenticator app) before any admin access. All admin reads and writes require `aal = 'aal2'` |
| No SMS | Supabase TOTP only |
| Session length | Re-authenticate every 12 h (middleware) |
| Separate host | `admin.stuco.app`, separate cookies |
| No self sign-up | Only a super admin can create admins (`admin_set_admin`), and it's audited |
| Business owners | MFA not offered at launch; **optional TOTP MFA for business owners comes in P1b** (D72, OQ-DEC-12 closed). Strongly encouraged in help articles once available. Admins always need MFA |

### 5.2 Enrolling an admin

1. The person signs up on `admin.stuco.app` with their company email.
2. They enrol TOTP and save the recovery method offered.
3. Super admin adds them with the right role (`admin_set_admin`).
4. Super admin checks their first sign-in reaches `aal2`.
5. Entry in the access register.

### 5.3 Lost authenticator

| Step | Action |
| ----- | ----- |
| 1 | Admin tells the founder by a channel already known (phone call, not a new email address) |
| 2 | Founder deactivates the admin (`admin_set_admin(..., active => false)`) |
| 3 | Founder removes their MFA factor in Supabase Auth and signs out all their sessions |
| 4 | Admin re-enrols TOTP, founder reactivates |
| 5 | Audit log note with the reason |

If **the founder** loses theirs: use the break-glass account (§4.5).

### 5.4 Revoking an admin

Deactivate in `admin_users` → remove MFA factors → sign out all sessions → remove vendor seats → note in register. Takes effect immediately because RLS checks `admin_users` every time.

### 5.5 What admins must never do

* Share accounts or approve each other's MFA.
* Export student data except for a recorded data request.
* Send personal data over WhatsApp.
* Change ownership of a business without the verification in §5.6.

### 5.6 Business account recovery and ownership changes (SG2)

These are the most likely target for social engineering.

| Request | Verification required before acting |
| ----- | ----- |
| "I've lost access to my email" / owner locked out (ADM-76, D66) | Verify **any two** of: (1) **photo ID** of the owner; (2) a **callback to the phone number on the Google listing or the STUCO profile** (never a number given in the request); (3) the **Companies House record** or **proof of trading** (bank statement or utility bill in the business name). Then the admin action resets the owner's login methods and revokes all their sessions. Logged in `audit_log` |
| "Make me owner instead of X" | Current owner confirms, **or** the ownership check above plus a 48-hour notice email to the current owner |
| "Remove this manager" from someone who isn't the owner | Refuse. Only the owner can, in the app |
| Any request with urgency or pressure ("we're losing money right now") | Slow down. Pressure is a warning sign |

Every recovery action is logged in `audit_log` (ADM-76) with an `internal_notes` entry describing the evidence (never copies of the documents themselves). The runbook steps are in [incident-response-and-fraud.md](../runbooks/incident-response-and-fraud.md#98-locked-out-owner-recovery-adm-76).

---

## 6. Logging and audit

### 6.1 What's logged where

| Log | Contents | Where | Retention | Who can read |
| ----- | ----- | ----- | ----- | ----- |
| **Audit log** | Admin actions, settings and flag changes, plan changes, moderation, edits, ownership and device changes, stamp corrections, exports, deletions, case outcomes, payouts, fraud flags | `public.audit_log` (append-only) | 24 months (D50) | Super admin, finance; moderators and support see their own actions |
| Content versions | Full before/after of offers, businesses, branches, templates, events | `content_versions` | While the content exists | Business members (own), admins |
| Edge Function logs | Request ID, function, user type, entity, outcome, duration, error code. **No emails, tokens, coordinates** | Supabase logs | ⚠️ Plan-dependent (SG4) | Founder, developer |
| Database logs | Slow queries, errors | Supabase | Plan-dependent | Founder, developer |
| Auth logs | Sign-ins, failed sign-ins, MFA events | Supabase Auth | Plan-dependent | Founder |
| Message log | Every notification sent or held back, with reason | `private.message_log` | 24 months | Service role (admin view later) |
| Privacy complaints register | s. 164A complaints, acknowledgement, written outcome | `public.privacy_complaints` | 24 months after closure (D50) | Super admin, support |
| Cron heartbeats | Last run and status per job | `private.job_heartbeats` | Current only | Founder, developer |
| Stripe events | Event ID, type, processed, error | `private.stripe_events` + Stripe dashboard | Indefinite (small) | Founder, finance |
| Errors | App and Edge Function errors, scrubbed | Sentry | Plan-dependent | Founder, developer |
| Vendor audit logs | GitHub, Vercel, Stripe, Apple, Google account activity | Each vendor | Vendor-defined | Founder |
| Incident log and breach register | Every incident and every personal data breach, even ones not reported to the ICO | Private company document (S4) | Keep permanently ⚠️ confirm | Founder (+ solicitor when needed) |
| Access register | Who has which access, when granted and removed | Private company document | Permanently | Founder |

### 6.2 Privacy rules for logs

1. IDs, never names or emails, in technical logs and the audit log.
2. No QR tokens, codes, passwords or secrets anywhere, ever.
3. No coordinates outside `private.location_samples` (24 h at most).
4. IP addresses hashed where kept.
5. Sentry scrubbing on; spot-check 20 random events each quarter.

### 6.3 What to review, and how often

| Review | Frequency | Who |
| ----- | ----- | ----- |
| Fraud flags (`fraud.*` in audit log, SG1 view) | Daily in launch week, then 3 times a week | Founder or moderator |
| Failed admin sign-ins and new admin accounts | Weekly | Founder |
| Audit log sample (admin actions) | Monthly | Founder |
| Vendor account activity (new logins, new API keys) | Monthly | Founder |
| Full access review | Quarterly | Founder |

---

## 7. Vulnerability handling

### 7.1 How issues reach us

| Source | Channel |
| ----- | ----- |
| External researchers or users | **security@stuco.app**, listed in `https://stuco.app/.well-known/security.txt` (contact, preferred language English, policy link, expiry date) |
| Dependencies | Dependabot or Renovate alerts, `pnpm audit` in CI |
| Our own testing | Test plan §18, quarterly checklist |
| Platform advisors | Supabase Security Advisor, GitHub secret scanning |
| Vendor notices | Expo, Supabase, Stripe, Apple and Google security emails (founder subscribed) |

**security.txt example:**

```
Contact: mailto:security@stuco.app
Expires: 2028-06-30T00:00:00Z
Preferred-Languages: en
Policy: https://stuco.app/legal/security
```

### 7.2 Triage

| Rating | Meaning | Examples | Fix target |
| ----- | ----- | ----- | ----- |
| **Critical** | Data of other users or money exposed, easy to exploit | RLS hole exposing redemptions, forged QR accepted, service key leaked | Mitigate within **24 h** (kill switch, revoke, hotfix). Treat as an incident (§8) |
| **High** | Serious, but needs effort or conditions | Stored XSS in admin, rate limit bypass enabling farming | **7 days** |
| **Medium** | Limited impact | Missing security header, information leak of non-personal data | **30 days** |
| **Low** | Minor or theoretical | Version disclosure, best-practice gap | Next suitable release |

Dependency advisories: apply the same ratings, adjusted for whether STUCO actually uses the affected code.

### 7.3 Process

1. **Acknowledge** external reports within **3 working days**.
2. **Reproduce** on staging, never with real user data.
3. **Rate** using §7.2. If critical → open an incident (§8).
4. **Fix** on a branch. Security fixes still go through review (founder reviews anything touching RLS, QR, redemption, payments).
5. **Deploy:** database fix first, then Edge Functions, then apps. Use a store release for app-side security fixes (OTA isn't allowed for QR or redemption logic).
6. **Check** whether it was exploited (audit log, logs, Stripe). If personal data was exposed, it's a **data breach** → runbook in Part 2.
7. **Tell the reporter** when it's fixed and credit them if they want.
8. **Record** in the incident log with root cause.

### 7.4 Disclosure

STUCO asks reporters not to publish before a fix (90 days at most) and not to access more data than needed to show the problem. STUCO won't take legal action against good-faith research that follows these rules. ⚠️ Have the security policy page wording checked.

---

## 8. Incident severity levels

An **incident** is anything that harms, or could soon harm, users, businesses, data, money or service availability.

### 8.1 Levels

| Level | Definition | Examples | Response starts | Who | Updates |
| ----- | ----- | ----- | ----- | ----- | ----- |
| **SEV1, critical** | Personal data exposed or likely exposed; money being lost; redemption or the whole platform down during opening hours; admin or vendor account compromised | RLS hole exploited, database dump leaked, admin account taken over, stuco.app down at a launch drop, mass forged redemptions | **Within 1 hour**, any time | Founder (lead) + developer | Every 2 hours internally; users and businesses as needed |
| **SEV2, high** | Major feature broken or serious fraud, no confirmed data exposure | Swipe failing for most users, Stripe webhooks failing, partner fraud spike draining budget, staff stamp fraud at a business | **Within 4 hours** during 08:00–22:00 UK | Founder + developer | Twice a day |
| **SEV3, medium** | Partial impact, workaround exists | One branch's geofence wrong, emails delayed, a cron job missed once, abusive content live | Next working day | Founder or moderator | When resolved |
| **SEV4, low** | Minor, no user impact | Cosmetic bug, single false fraud flag | Normal backlog | Developer | — |

**If in doubt, pick the higher level.** You can always downgrade.

### 8.2 Personal data breach: always at least SEV2

Any **personal data breach** (accidental or unlawful destruction, loss, change, unauthorised disclosure of, or access to, personal data) starts the **72-hour ICO clock from when STUCO becomes aware**. Even a small one goes in the breach register. The breach runbook (Part 2) decides whether it must be reported.

### 8.3 Roles during an incident

| Role | Who (P1) | Does |
| ----- | ----- | ----- |
| Incident lead | Founder | Decides, owns the clock, approves communications, decides on ICO notification |
| Technical lead | Developer (gets ⏱ production access) | Investigates, contains, fixes |
| Communications | Founder | Students, businesses, partners, ICO, Stripe, stores |
| Scribe | Whoever is free (or the founder, by voice notes) | Timeline in the incident log as it happens |

### 8.4 First 15 minutes (any SEV1 or SEV2)

1. **Open an incident entry** in the incident log: time noticed, who noticed, what's seen.
2. **Set the severity.**
3. **Start the clock** if personal data may be involved (note the exact time of awareness).
4. **Contain** using the fastest safe control:

| Control | How | Effect |
| ----- | ----- | ----- |
| Kill swipe redemption | Flag `kill_swipe_redemption` | Staff scan still works |
| Pause an offer or business | Admin moderation, or set business `suspended` | Hidden immediately |
| Emergency off for notifications | `notifications.kill_switch = true` | Only essential messages |
| Maintenance mode | `app_config.maintenance_mode = true` | Apps show message, Edge Functions return 503 |
| Revoke a device | `svc_revoke_device` / admin action | Signed out at once |
| Deactivate an admin | `admin_set_admin(active => false)` | Loses access at once |
| Hold partner earnings | Set `partner.budget_pct` to 0 for the city, or flag referrals | No releases |
| Rotate a secret | See §4.3 and the runbook in Part 2 | Old key stops working |

5. **Preserve evidence:** don't delete logs or rows. Export relevant audit log entries and Sentry events before they expire.
6. **Tell the right people** (§8.3), then follow the matching runbook in Part 2.
