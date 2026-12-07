---
status: draft
publishable: false
---

# Privacy Notice

> Source: STUCO legal pack v1.0 (updated draft). DRAFT — not for publication until solicitor sign-off.

**Status:** Solicitor-ready starting draft (incorporates November 2026 UK legal audit, DUAA 2025 updates, Patch v0.2 and Patch v0.3) · **Version:** privacy-notice-1.0 [DRAFT] · **Effective date:** [PLACEHOLDER]

**Markers:** [PLACEHOLDER] factual detail to insert before launch · ⚠️ Lawyer: legal confirmation required · ⚠️ Verify: technical, vendor or regulatory check before publishing.

**Drafting note (layered sign-up summary):** Display this plain-English summary at sign-up (written clearly for users aged 16+) with a link to the full notice, and keep the full notice permanently reachable in Settings and every web footer:
*"We use your name, date of birth and email to run your account and check age limits (16+ to join; 18+ for age-restricted offers). We use your university email only to verify you are a student. We check your phone's location only at the moment you swipe to redeem and delete raw coordinates within 24 hours. Optional app analytics and marketing are switched off by default. If you sign up using a society or ambassador referral code, we unlink your account from that code once their referral reward settles (and never keep the link past 12 months). We never sell your data. You can delete your account or make a privacy complaint at any time."*
⚠️ Lawyer: confirm age-appropriate wording for 16–17-year-old users under Article 25(1A)–(1B) UK GDPR and the ICO Children's Code.

## 1. Who we are and how to contact us

1.1 **Data controller.** **STUCO Ltd** [PLACEHOLDER: company number, registered office] ("STUCO", "we", "us") is the data controller responsible for the personal data described in this notice, unless we state otherwise.

1.2 **Privacy contact.** For any privacy question, rights request or data protection complaint, email [PLACEHOLDER: privacy@stuco.app] or use our online form at [PLACEHOLDER: stuco.app/legal/privacy-complaint].

1.3 **ICO registration.** STUCO Ltd is registered with the UK Information Commissioner's Office under registration number [PLACEHOLDER: ICO registration number].
⚠️ Verify: Register STUCO Ltd with the ICO before processing live personal data (Tier 1 micro-organisation fee is £52/year, or £47/year by Direct Debit). ⚠️ Lawyer: confirm that no statutory Data Protection Officer (DPO) is required at launch.

## 2. Who this notice covers

This notice applies to:

* **Students, Members, Alumni and Guests** using the STUCO app or website;
* **Business Owners, Managers and linked Staff** using the STUCO Business app or Business Portal;
* **Partners** (university societies, student ambassadors and individuals aged 18+) in the STUCO Partner Programme; and
* **Website visitors** browsing stuco.app, city launch pages or help articles.

## 3. What personal data we collect, why, our lawful basis and how long we keep it

### 3.1 Students and Members

| Personal data | Why we use it | Lawful basis (UK GDPR) | How long we keep it |
| :---- | :---- | :---- | :---- |
| **Account details:** first and last name, date of birth, login email, personal backup email (where login email is a university address), login method (Apple, Google or email code) | Create and run your account, verify minimum age (16+), hide 18+ offers from under-18s, and prevent lock-out after graduation | **Contract** (Art. 6(1)(b)) | While your account exists (then deleted per section 7) |
| **Student status settings:** "Are you a student?" answer, student-only offer toggle | Tailor your feed so non-students are not pushed to verify | **Contract** (Art. 6(1)(b)) | While your account exists |
| **University verification:** university email address, matched university, status, verified date, expiry date, hashed 6-digit code | Verify student status to unlock Students-only offers and prevent misuse (one verified account per university email). We never use your university email for marketing | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f) — stopping misuse; see LIA-01) | Verification record kept while account exists (valid 12 months before re-check). Code hashes deleted on use or within 24 hours |
| **Devices and offline QR security:** random installation ID, device label, platform, app version, last seen, Vault-encrypted per-device QR secret | Generate offline rotating QR codes, enforce the 2-device limit for Verified Students, and stop account sharing | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f) — security & anti-sharing; see LIA-02) | While device is active; secrets deleted immediately on sign-out or revocation |
| **Sign-up abuse check:** salted one-way hash of installation ID | Enforce the limit of max 2 new student accounts per phone in any rolling 30-day window | **Legitimate interests** (Art. 6(1)(f) — preventing fake account farming; see LIA-03) | Rolling 30-day limit; salted hash automatically purged after **31 days** |
| **Location while browsing:** foreground coordinates sent during a request | Show nearby offers and "You're here" venue cards | **Contract** (Art. 6(1)(b)) | **Not stored** on your profile or logs |
| **Location at redemption:** foreground latitude, longitude, accuracy, timestamp and mock-GPS flag (for Method A swipes and branch-only Method C codes) | Confirm physical presence at the branch and detect GPS spoofing or redemption fraud | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f) — fraud review; see LIA-04) | Raw coordinates stored in a private table for **up to 24 hours**, then permanently deleted. Distance/accuracy result stays on the redemption record until anonymised at 36 months |
| **Redemptions:** offer, business, branch, check method, timestamp, 4-digit one-time code, geo confirmation result | Deliver offers, stop double-counting, enforce first-visit/daily/quantity limits, and give businesses anonymised stats | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f) — anti-fraud; see LIA-05) | Linked to your account until deletion or **36 months**, whichever is first; then permanently anonymised |
| **Punch cards and stamps:** card progress, stamp ledger, branch, staff device, reward claim | Operate digital loyalty cards and handle the 12-month freeze / 30-day completed-reward grace rules | **Contract** (Art. 6(1)(b)) | While account exists; unlinked from your account on deletion |
| **Favourites, follows, mutes, optional hometown & interests** | Personalise your app and (in later phases) show holiday deals back home | **Contract** (Art. 6(1)(b)) *(optional hometown/interests: **Consent** or **Contract** —* ⚠️ Lawyer: *confirm)* | While you keep them (editable or removable at any time in Settings) |
| **Reports and cases:** reason, comment, optional photo, offer, branch, last redemption attempt, app version *(never GPS coordinates)* | Investigate refused offers ("Store wouldn't accept this") and enforce merchant quality standards | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f) — dispute resolution; see LIA-06) | Closed cases kept for **24 months**. If you delete your account, your comments, photos and messages are stripped immediately |
| **Referral code used at sign-up:** short-term link between your account and referring Partner | Credit and pay the society, ambassador or individual who referred you, and detect referral fraud (Partners never see who you are) | **Legitimate interests** (Art. 6(1)(f) — referral attribution & fraud checks; see LIA-07) | Automatically **unlinked** once both 5p milestones settle past the 14-day hold (and any fraud review), or after **12 months** max from sign-up — whichever comes first. Only one referral code can ever be recorded per account. Aggregate counts and the Partner's payout records are kept without your identity |
| **Essential messages:** login/verification codes, report updates, device alerts, in-app inbox | Deliver core service communications | **Contract** (Art. 6(1)(b)) | In-app inbox: **12 months**; delivery logs: **24 months** |
| **Terms & consent records:** document version accepted, timestamp, cookie/analytics/marketing choices | Demonstrate compliance and contract acceptance | **Legal obligation** (Art. 6(1)(c)); **Legitimate interests** (Art. 6(1)(f) — accountability; see LIA-11) | While account exists *(plus statutory proof period post-deletion —* ⚠️ Lawyer: *confirm 6 years vs deletion)* |
| **Optional product analytics (PostHog EU):** random analytics ID (never your account ID), screens viewed, funnel steps, app version, city, tier *(no name or email; session replay off)* | Identify broken UX and improve STUCO | **Consent** (Art. 6(1)(a) — **strictly opt-in**, off by default across web and app; analytics only start after you opt in) | Until you withdraw consent in Settings/Cookie settings, or [PLACEHOLDER: e.g. 12 months] |
| **Crash and error telemetry (Sentry):** technical stack traces, OS/app version *(personal details, tokens, emails and GPS scrubbed before send)* | Find and fix app crashes and bugs quickly | **Legitimate interests** (Art. 6(1)(f) — service reliability; see LIA-08) | [PLACEHOLDER: Sentry retention setting, e.g. 90 days] |
| **Affiliate clicks:** random click ID (stc_...), offer, city, platform *(no personal data shared with brands)* | Measure affiliate commissions on Brands & Online offers | **Legitimate interests** (Art. 6(1)(f) — funding free student app; see LIA-09) | Unlinked from your account at **36 months** (or on account deletion) |
| **Support enquiries & business suggestions** | Help you with issues and plan expansion | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f); see LIA-12) | [PLACEHOLDER: e.g. 24 months after closure] |
| **Waitlist & optional marketing preferences** *(marketing off at launch)* | Notify you once when your city launches, or send future opted-in marketing | **Consent** (Art. 6(1)(a) + PECR opt-in — an unticked box you must actively tick; your consent is logged) | Until launch email sent / consent withdrawn |
| **Data protection complaints** | Handle and log complaints under s. 164A DPA 2018 | **Legal obligation** (Art. 6(1)(c)) | **24 months** after the complaint is closed ⚠️ Lawyer: confirm |

* **Apple "Hide my email" and personal backup emails:** If you sign in with Apple's "Hide my email", your private relay address works for login and essential messages, and your university email is collected separately when you verify (it is never used for marketing). If you instead sign up using your university email as your login email, we ask for a personal backup email because university mailboxes usually close after graduation.
* **No student ID photos at UK launch:** We verify UK students strictly by university email at launch. If we introduce ID photo verification in a later phase (P2 UK / India), we will update this notice and complete a new DPIA first.

### 3.2 Guests and website visitors

When you browse STUCO without an account, our web host and backend process your IP address in the normal course of delivering web pages and security protection (such as bot checks) and may estimate your city to preview nearby offers without storing that estimate against you. Optional cookies (Preferences and Analytics) are blocked until you opt in — see our **Cookie Policy** (Document 5). ⚠️ Verify: confirm Vercel and Supabase edge log IP retention settings match this statement.

### 3.3 Business Owners and Managers

| Personal data | Why we use it | Lawful basis (UK GDPR) | How long we keep it |
| :---- | :---- | :---- | :---- |
| **Account and contact details:** full name, work email, phone number, role, branch permissions, login method | Create and manage your Business Account, verify ownership, and contact you about Offers and reports | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f)) | While the business is active, then deleted within **30 days** of account closure |
| **Business profile, offers and marketing opt-out preference** | Publish your listings and respect any opt-out from future STUCO promotional campaigns | **Contract** (Art. 6(1)(b)) | Removed from live display immediately on closure |
| **Billing, VAT and invoices** *(card numbers handled solely by Stripe)* | Collect Founding Partner / Pro / Loyalty fees, issue VAT invoices and meet UK tax/accounting law | **Contract** (Art. 6(1)(b)); **Legal obligation** (Art. 6(1)(c)) | **6 years** from the end of the relevant financial year (HMRC / Limitation Act 1980) |
| **Activity, moderation and audit logs:** edits, approvals, device links, stamp corrections, appeals | Maintain quality, security, version history and dispute accountability | **Legitimate interests** (Art. 6(1)(f); see LIA-06) | **24 months** |
| **Issues inbox messages** | Resolve student reports within 48 hours | **Contract** (Art. 6(1)(b)); **Legitimate interests** (Art. 6(1)(f)) | **24 months** after case closure  |

### 3.4 Linked Staff Devices

Staff devices do not require a personal staff account or email address. An Owner or Manager links a device to one branch via a 60-second single-use QR code using an anonymous authentication session. We store only the device label chosen by the business (e.g. "Till iPad"), branch ID, link/last-used timestamps, and scan/stamp activity until the device is revoked. Staff never see student photos, emails, phone numbers or GPS coordinates.

### 3.5 Partners (18+ Societies, Ambassadors and Individuals)

We collect your name or society name, contact email, university, city, social links, Partner Code, age (18+) and committee authority confirmations, Partner Terms acceptance, encrypted bank/PayPal/Students' Union payout details (encrypted with a Vault key; only the last 4 characters are ever displayed), earnings, fraud review/appeal records, and payout history.

* **Lawful bases:** **Contract** (Art. 6(1)(b)) to run the Partner Programme; **Legal obligation** (Art. 6(1)(c)) for tax and accounting records; **Legitimate interests** (Art. 6(1)(f)) for fraud checks (LIA-05).
* **Retention:** Payout and financial accounting records are kept for **6 years** from the end of the relevant financial year; general contact/account details are deleted within 30 days after participation ends where no statutory retention applies.

## 4. Important details about how we use your data

### 4.1 Who sees what (strict data minimisation)

| Recipient | What they see | What they NEVER see |
| :---- | :---- | :---- |
| **Shop staff** (during swipe or scan) | Your **first name**, account tier badge, university, and eligible Offers/punch cards | Photo, surname, email, phone number, DOB, GPS coordinates |
| **Businesses** (analytics & Issues inbox) | Aggregated stats (cohorts under **10 people** are hidden); on a report, your **first name and time only** | Email, phone number, GPS coordinates, individual profiles, unshared report photos |
| **Partners** (societies / ambassadors) | Aggregate counts and earning statuses only | Student names, emails, or who signed up |
| **Other students** | Nothing (there are no public student profiles) | Everything |
| **STUCO admins** | Strictly role-limited access (enforced by 2FA and append-only audit logs) | Unnecessary data outside role scope  |

### 4.2 University email verification

When you enter your university email, we check its domain against our university list and send a single 6-digit verification code. We never access or read your university mailbox.

### 4.3 Automated checks, fraud flags and human review (Articles 22A–22D UK GDPR)

We run automated checks to protect platform integrity — including geofence distance checks at swipe time, rapid redemption velocity, redemptions in two cities within an hour, abnormal stamping patterns, and partner sign-up spikes (\>50/hour).

* **Human review before adverse action:** Automated fraud flags only hold an earning or queue a case for inspection. **A human reviewer at STUCO always decides** before suspending an account, upholding a strike or rejecting a Partner earning.
* **Swipe geofence refusals:** An automatic "too far from branch" refusal uses a simple objective rule, and you can immediately ask staff to scan your QR code instead (Method B).
* **Your right to contest and appeal:** Businesses and Partners have a formal **14-day written appeal window** (with a reasoned human decision within 10 working days), and any user affected by an automated or fraud decision may request human intervention, share context and contest the outcome via [PLACEHOLDER: privacy@stuco.app]. ⚠️ Lawyer: confirm section 4.3 satisfies Articles 22A–22D UK GDPR (as amended by DUAA 2025, in force 5 February 2026).

### 4.4 Analytics in the apps (strictly opt-in)

Product analytics (PostHog, hosted in the EU) are **switched off by default** for every user. We only collect app usage analytics if you actively opt in during sign-up or in Settings. PostHog only starts after you give explicit consent. If you opt in, events are linked to a random analytics ID only (never your STUCO account ID, name or email), session recording is disabled, and data is never shared for third-party advertising. You can withdraw consent at any time in **Settings → Privacy → App analytics**, and collection stops immediately.

### 4.5 Children and young people (aged 16–17)

STUCO is open to users aged **16 and over** (under-16s cannot register). Because 16- and 17-year-olds are children under UK data protection law, we design our defaults around **children's higher protection matters** (Article 25(1A)–(1B) UK GDPR and the ICO Children's Code):

* optional analytics and web cookies are **off by default** (strict opt-in);
* marketing messages and push notifications are **off at launch**;
* location is foreground-only and raw swipe coordinates are deleted within 24 hours;
* 18+ offers (such as alcohol) are automatically hidden based on date of birth; and
* we do not build behavioural advertising profiles or sell personal data.

### 4.6 We never sell your data & how affiliate links work

We do not sell your personal data and do not use it for third-party behavioural advertising. When you tap an online offer in **Brands & Online**, STUCO generates a random click ID (e.g. stc_...) containing **no personal details** and opens the brand's website in your browser. The brand and its affiliate network then act as independent controllers under their own privacy and cookie notices.

### 4.7 Legitimate Interests Assessments (LIAs)

Whenever we rely on Legitimate Interests (Article 6(1)(f)), we balance our interests against your rights and expectations (including extra protections for 16–17-year-olds) in written Legitimate Interests Assessments (Document 6A). You have the right to object to any Legitimate Interests processing (section 8).

## 5. Who we share data with

We share personal data only with trusted service providers (processors) acting on our instructions under written data processing agreements, or independent controllers where necessary to deliver a feature you request. ⚠️ Verify: confirm exact data residency, DPA terms and sub-processor lists for every provider in Document 8 before launch.

| Provider | Role | What they process | Hosting / Region (Verify) |
| :---- | :---- | :---- | :---- |
| **Supabase** | Processor | Primary database, authentication, Edge Functions, private file storage | **UK (London region)** |
| **Stripe** | Processor / Independent controller *(payments & fraud)* | Business billing details, VAT numbers, invoices *(never student data)* | [PLACEHOLDER: Verify UK/EU/US] |
| **Resend** | Processor | Email addresses and transactional email content (codes, receipts, alerts) | [PLACEHOLDER: Verify EU/US] |
| **Cloudinary** | Processor | Business logos, banners and offer photos *(no student personal data or case photos)* | [PLACEHOLDER: Verify] |
| **PostHog (EU)** | Processor | Random analytics ID and analytics events *(opted-in users only; never your account ID)* | **EU** |
| **Sentry** | Processor | Scrubbed technical crash and error reports *(no PII, tokens or GPS)* | [PLACEHOLDER: Verify EU/US] |
| **Vercel** | Processor | Website hosting, request logs and IP addresses | [PLACEHOLDER: Verify UK/EU/US] |
| **Expo (EAS)** | Processor | App build delivery and OTA update version metadata | [PLACEHOLDER: Verify] |
| **Google (Maps & Places)** | Processor / Controller ⚠️ Lawyer | Business address lookup (Business Portal) and map display | [PLACEHOLDER: Verify] |
| **Cloudflare Turnstile** | Processor | Technical bot-protection signals on public forms | [PLACEHOLDER: Verify] |
| **Encrypted backup storage** *(Cloudflare R2 or Backblaze B2)* | Processor | Encrypted nightly database exports (retained ≤30 days) | [PLACEHOLDER: Verify EU/UK] |
| **Support inbox / WhatsApp Business** | Processor / Controller ⚠️ Lawyer | Support tickets and WhatsApp messages you send us | [PLACEHOLDER: Verify] |
| **Apple & Google ("Sign in with...")** | Independent controllers | Login authentication and basic profile fields you choose to share | — |
| **Affiliate networks & brands** *(Awin, Rakuten, Impact, CJ)* | Independent controllers | Random opaque click ID only *(no student PII)* | —  |

We may also disclose data to professional advisers (solicitors, accountants), to regulators or law enforcement where legally required, or to a buyer if STUCO Ltd or its assets are sold (we will notify you if your controller changes).

## 6. International transfers outside the UK

Our primary database is hosted in **London (UK)** and our optional analytics are hosted in the **EU** (covered by UK adequacy regulations). Where any other provider or its sub-processors process data outside the UK, we ensure a lawful transfer safeguard is in place under Chapter V UK GDPR — including UK adequacy regulations, the **UK International Data Transfer Agreement (IDTA)**, or the **UK Addendum to the EU Standard Contractual Clauses** (supported by a transfer risk assessment where required). ⚠️ Verify & Lawyer: populate exact transfer destinations and safeguard mechanisms per vendor from Document 8 before publishing.

## 7. Summary of retention periods

| Data category | Retention period |
| :---- | :---- |
| **Raw swipe GPS coordinates** | Up to **24 hours**, then permanently deleted |
| **Short-lived security records** *(QR replay nonces, scan sessions, rate limits, link tokens, idempotency keys)* | **Minutes to 48 hours** |
| **Sign-up abuse prevention hash** *(D06)* | **31 days** (enforces rolling 30-day phone limit) |
| **Referral link** (user_id ↔ partner_id, D38a) | Cleared on settlement of both 5p milestones (past 14-day hold & fraud review), or **12 months** max from sign-up |
| **In-app inbox messages** | **12 months** |
| **Optional product analytics** *(PostHog EU)* | Until consent withdrawn or [PLACEHOLDER: e.g. 12 months] |
| **Closed reports/cases, email delivery logs & audit logs** | **24 months** *(student comments/photos stripped immediately on account deletion)* |
| **Redemptions & affiliate clicks** | Linked to your account up to **36 months** (or account deletion), then permanently anonymised |
| **Rejected student ID photos** *(P2 only)* | **30 days** |
| **Inactive accounts** | Warning sent after **24 months** of inactivity; deleted **30 days** later unless you log in |
| **Deleted accounts** | Hidden immediately; **7-day** window to cancel by logging back in; personal data deleted within **30 days** *(one-way hash kept in deletion ledger so backup restores never resurrect deleted accounts)* |
| **Encrypted database backups** | Up to **30 days** |
| **Billing invoices, VAT records & Partner payout records** | **6 years** from the end of the relevant financial year (UK tax & accounting law); these records never identify which student a Partner referred (D38a) |
| **Privacy complaint records** *(s. 164A DPA 2018)* | **24 months** after the complaint is closed ⚠️ Lawyer: confirm |

## 8. Your data protection rights and how to complain

### 8.1 Your UK GDPR rights

Under UK data protection law, you have the right to:

* **Access** a copy of the personal data we hold about you (Subject Access Request — you can also request an export via support or in-app once self-service export launches). Under Article 12A UK GDPR, we carry out reasonable and proportionate searches and reply within **1 month** (we may pause the clock if we need to verify your identity or clarify a broad request, or extend by up to 2 months for complex requests);
* **Rectify** inaccurate or incomplete personal data (many fields can be edited directly in Settings);
* **Erase** your personal data (**Settings → Delete account**, with a 7-day cancel window and removal within 30 days; if you are the sole owner of an active STUCO business on the same login, you must transfer ownership or close the business first);
* **Restrict** processing in certain circumstances;
* **Object** to processing based on Legitimate Interests (section 3 & Document 6A);
* **Data portability** for data you provided to us under contract or consent in a machine-readable format;
* **Withdraw consent** at any time (for example, turning off App analytics in Settings or changing Cookie settings) without affecting the lawfulness of prior processing; and
* **Challenge automated decisions** and request human intervention (section 4.3).

To exercise any right, email [PLACEHOLDER: privacy@stuco.app].

### 8.2 Making a data protection complaint (Section 164A DPA 2018)

If you are unhappy with how STUCO handles your personal data, you have the statutory right to complain to us directly:

1. Submit a complaint using our accessible online form at [PLACEHOLDER: stuco.app/legal/privacy-complaint] or by emailing [PLACEHOLDER: privacy@stuco.app];
2. We will **acknowledge receipt of your complaint within 30 days**;
3. We will investigate your complaint without undue delay, keep you informed of progress, and write to you with the outcome and reasons.

You also have the right to complain to the **Information Commissioner's Office (ICO)** at ico.org.uk or on 0303 123 1113 at any time — though the ICO generally expects you to raise your concern with us first so we can try to resolve it.

## 9. Security and data breaches

We protect your data using TLS encryption in transit, database Row Level Security (isolating every business's data), Vault-encrypted per-device QR secrets and partner bank details, peppered verification code hashes, two-step authentication (MFA) for all admins, and append-only audit logs. No system can be guaranteed 100% secure. If a personal data breach occurs that is likely to result in a risk to your rights and freedoms, we will notify the ICO within 72 hours and inform affected individuals without undue delay where required by law.

## 10. Changes to this notice

We will update this Privacy Notice whenever our data practices or legal requirements change (including before introducing P2 features such as ID photo verification, push notifications or weekly emails). For any **material change**, we will give you at least **30 days' advance notice** in the app and/or by email. The effective date and version number appear at the top of this page.
