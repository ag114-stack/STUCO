# Incident response, communications and fraud rules

> Source: STUCO Security, Incident Response & Fraud Playbook v1.0 — Part 2 (§9–13).

**Runbooks, communication templates, post-incident review, fraud detection rules and the quarterly checklist.**

⚠️ **Not legal advice.** The breach steps follow the standard UK GDPR rules: report to the ICO within 72 hours of becoming aware unless the breach is unlikely to risk people's rights, tell affected people without undue delay if the risk is high, and record every breach. Check the ICO's current reporting form and guidance, and have a solicitor review §9.2 and the templates once before launch.

---

## 9. Runbooks

Every runbook starts with §8.4 from Part 1 (open the incident entry, set severity, start the clock if personal data may be involved, contain, preserve evidence).

### 9.1 Outage (app, web, redemption or backend down)

**Triggers:** uptime alert on `/api/healthz` or the `health` function, redemption error rate over 5%, crash-free sessions below 99.5%, `offers_go_live` heartbeat missed, reports from staff or students.

| Step | Action | Who |
| ----- | ----- | ----- |
| 1 | Confirm it's real: open the app, the web, and check `/api/healthz`. Note what's broken (everything, redemption only, one city, one platform) | Founder |
| 2 | Set severity: platform or redemption down during opening hours = **SEV1**. One feature or platform = SEV2 | Founder |
| 3 | Check vendor status pages: Supabase, Vercel, Expo, Stripe, Resend, Cloudflare (Turnstile), Apple and Google | Developer |
| 4 | Check what changed: last deploy, last migration, last OTA update, last flag or setting change (audit log) | Developer |
| 5 | **Recent release caused it?** Roll back: Vercel "promote previous deployment", republish the previous EAS Update, revert the Edge Function. **Never roll back a migration by hand**; write a forward fix | Developer |
| 6 | **Vendor outage?** Turn on maintenance mode if more than half the app is broken, otherwise post a status message. Nothing else to fix: wait and monitor | Founder |
| 7 | **Database overloaded?** Check `pg_stat_statements` and active connections. Kill runaway queries. Pause heavy jobs (popularity refresh, fraud flags). Temporarily scale compute if needed (⚠️ check the cost) | Developer |
| 8 | **Redemption only?** Turn on `kill_swipe_redemption` if swipe is the problem. Staff scan (method B) and till codes keep working. Message affected businesses (template T4) | Founder |
| 9 | **Launch drop at risk?** Move the drop in the launch schedule (re-apply with a later time) rather than releasing into an outage | Founder |
| 10 | Data loss suspected? Go to §9.1a | Developer |
| 11 | When fixed: turn off maintenance mode and kill switches, watch for 1 hour, confirm heartbeats, send the "resolved" update | Both |
| 12 | Post-incident review within 5 working days for SEV1 and SEV2 (§11) | Founder |

**9.1a Restoring data (RTO 4 h, RPO 24 h)**

1. Decide what to restore from: Supabase backup (⚠️ check retention on the plan), or STUCO's own nightly encrypted dump.
2. Restore into a **new** project first, never over production.
3. Check row counts and recent activity against Stripe (payments are the source of truth for billing).
4. **Re-apply the deletion ledger** (`svc_ledger_ids_to_redelete()`) so accounts deleted after the backup are deleted again.
5. Switch the apps and web to the restored project (environment variables, EAS Update for the URL if needed), or copy missing rows back.
6. Rebuild `subscriptions` and `invoices` from Stripe for anything after the backup.
7. Record what was lost (time window) in the incident log. If personal data was lost or changed, it's also a **data breach** (§9.2).

### 9.2 Personal data breach (including ICO 72-hour notification)

**Examples:** an RLS hole exposed other users' data; a database dump, export file or backup leaked; a service key leaked; personal data sent to the wrong business; a vendor reports a breach affecting STUCO data; a laptop with exports stolen; data deleted or changed by mistake.

**Clock:** 72 hours from when STUCO becomes **aware** (reasonably certain a breach has happened). Write the exact time in the incident log.

| Hour | Step | Detail |
| ----- | ----- | ----- |
| 0 | Open incident, **SEV1** (or SEV2 if clearly small) | Note time of awareness |
| 0–2 | **Contain** | Close the hole: kill switch, revoke key (§9.2a), deactivate the account, take a file down, fix the RLS policy. Ask anyone who received data by mistake to delete it and confirm in writing |
| 0–2 | **Preserve evidence** | Export audit log rows, Edge Function logs, Sentry events, vendor logs. Don't delete anything |
| 2–24 | **Assess** using the table below | What data, how many people, how sensitive, for how long, who could access it, is it already contained |
| 2–24 | **Record** in the breach register | Even if you decide not to report |
| By 24 h | **Decide on ICO notification** | Founder decides, ideally with a quick call to a solicitor. Use the ICO's online self-assessment tool if unsure (⚠️ check it's still available) |
| By 72 h | **Report to the ICO** if required (template T7) | If not all facts are known, report what you know and say more will follow. A late report must explain the delay |
| As soon as possible | **Tell affected people** if the risk to them is **high** (template T1) | Plain language, what happened, what it means, what to do |
| As needed | Tell businesses (T3), Stripe, app stores, partners | Only what they need to know |
| Within 5 working days | Post-incident review (§11) | Root cause and prevention |

**Assessment guide** (helps decide; not a legal test):

| Data involved | Risk to people | Likely action |
| ----- | ----- | ----- |
| IDs only, no way to identify people | Low | Record, no ICO report |
| Names, emails, universities of a few people, seen by one trusted party who deleted it | Low to medium | Record. Probably no ICO report, but write down why |
| Names, emails, dates of birth of many people, exposed publicly or to unknown parties | Medium to high | **Report to ICO.** Consider telling people |
| Redemption history linked to people (where they go, when) | High (shows patterns of movement) | **Report to ICO. Tell people** |
| Swipe coordinates linked to people | High | **Report to ICO. Tell people** |
| Partner bank details | High | **Report to ICO. Tell the partners immediately** so they can watch their accounts |
| ID photos (P2) | High | **Report to ICO. Tell people** |
| Passwords or login codes | High | Force sign-out, reset, tell people |
| Data of under-18s (16–17-year-olds) | Treat one level higher | — |

**9.2a Leaked secret (common cause)**

| Secret | Do now |
| ----- | ----- |
| Supabase service/secret key | Rotate in Supabase. Update Edge Function env and GitHub secrets. Redeploy. Check database logs for unknown access since the leak |
| Stripe secret key | Roll the key in Stripe. Update Edge secret. Check Stripe logs for API calls you didn't make |
| Stripe webhook secret | Roll it, update the secret, check for unexpected events processed |
| `cron_shared_secret` | Create a new Vault secret and Edge secret, check logs for unexpected cron calls |
| `qr_master_key` | Treat as SEV1. Create a new key version, re-encrypt device secrets, force every student device to re-register (new secrets). Old QR tokens stop working |
| `partner_details_key` | Rotate and re-encrypt. Treat the payout details as exposed if the database was also accessible |
| Resend, Cloudinary, Google, PostHog keys | Rotate and update. Check usage for spikes |
| Apple or Google signing credentials | Contact the store. Revoke via EAS |

Search Git history for the secret. If it was committed, rewriting history doesn't help once pushed: **rotate regardless**.

### 9.3 Compromised admin account

**Signs:** admin actions nobody recognises in the audit log, a new admin account, sign-in from an unusual place, an admin reports phishing, MFA changed.

| Step | Action |
| ----- | ----- |
| 1 | **SEV1.** Deactivate the admin immediately (`admin_set_admin(..., active => false)`) using another super admin or the break-glass account |
| 2 | In Supabase Auth: remove their MFA factors, sign out all their sessions, reset the password |
| 3 | Check `admin_users` for any admin created or role changed recently. Deactivate anything unexpected |
| 4 | Pull the audit log for that admin from **before** the earliest suspicious action. List every change: content edits, plan changes, branch moves, payouts, exports, settings, flags |
| 5 | **Undo changes:** restore content versions, reverse plan changes (and in Stripe), revert settings and flags, cancel unpaid payouts |
| 6 | **Exports or student lookups?** If personal data was viewed or downloaded, it's a breach → §9.2 |
| 7 | **Payout details viewed or payouts marked paid?** Check the bank. Tell finance and affected partners |
| 8 | If the founder's own account: also check vendor accounts (Supabase, Stripe, GitHub, registrar) for new logins, keys or members, and rotate secrets (§9.2a) |
| 9 | Re-enrol the admin with a new authenticator only after the cause is known (e.g. phishing, reused password, malware) |
| 10 | Post-incident review |

### 9.4 Stripe fraud and chargebacks

**Types to expect:**

| Type | What it looks like |
| ----- | ----- |
| Card testing | Many small failed payments or checkout sessions from new accounts in a short time |
| Stolen card for Founding Partner | Payment succeeds, then a dispute weeks later |
| "Friendly" chargeback | A real business disputes the renewal ("I didn't agree to this") |
| Business disputes a Freshers package | Brand says it didn't get what was promised |

**Card testing (SEV2)**

1. Check Stripe Radar and recent failed payments.
2. Turn on stricter Radar rules if available on your plan (⚠️ check Radar settings and pricing), or require CAPTCHA before starting checkout.
3. Lower the `stripe-checkout` rate limit temporarily. Block the accounts or IPs involved.
4. Cancel reservations created by those accounts so Founding Partner places aren't held.

**Chargeback / dispute (SEV3, SEV2 if several)**

| Step | Action |
| ----- | ----- |
| 1 | Stripe sends `charge.dispute.created` → audit entry for finance (SC-12-8) |
| 2 | Look up the business: plan, sign-up date, accepted terms version, renewal reminders sent (dates from `message_log`), usage (offers live, redemptions, stamps) |
| 3 | **Renewal dispute from a real business:** contact them first (T5). Often a refund or downgrade to Free is cheaper and kinder than fighting. Decide case by case |
| 4 | **Stolen card:** don't contest. Refund if not already disputed. Downgrade the business to Free, review the account, suspend if fake |
| 5 | **Contesting:** submit evidence in Stripe before the deadline (⚠️ the deadline is shown on the dispute; it varies by card network): accepted terms with timestamp, renewal reminder emails, invoices, usage summary, correspondence |
| 6 | Outcome lost → business moves to Free (webhook handles it). Won → no change |
| 7 | More than two disputes in a month, or a rising dispute rate → review the renewal emails and checkout wording; high dispute rates can put the Stripe account at risk |

**Prevention:** clear price and auto-renewal text at checkout, reminders at 30 and 7 days (already built), invoices emailed, easy "choose Free instead" link. ⚠️ Check the UK subscription rules (Digital Markets, Competition and Consumers Act) with a solicitor; requirements for reminders and easy cancellation may change.

### 9.5 Partner fraud spike

**Signs:** rule F-P1 to F-P6 fire (§12), a partner suddenly has many referrals who never verify or never redeem, sign-ups from one device or network, earnings jump.

| Step | Action |
| ----- | ----- |
| 1 | **SEV2** if earnings are being released or payouts are due soon. Otherwise SEV3 |
| 2 | Check the automatic hold has happened: `referrals.fraud_flag = true`, matching earnings `held` with reason `fraud_review` |
| 3 | If the spike is ongoing: pause the partner (`status = paused`) so the code stops working for new sign-ups |
| 4 | Review: sign-up times, installation hashes (many accounts per phone), verification rate, first redemptions, universities. Fake patterns: bursts at night, same device, verification never attempted, redemptions all at one business |
| 5 | **Genuine** (e.g. a society event): clear the flags, release earnings, note why in `internal_notes` |
| 6 | **Fraud:** reject the earnings (`status = rejected`), suspend the partner, cancel any unpaid payout. Contact the partner (T6). If fake student accounts were created, suspend them |
| 7 | Already paid? Decide whether to ask for it back (usually small amounts; record the decision) |
| 8 | Tune thresholds in settings if the rule was too sensitive or too loose |

### 9.6 Stamp and redemption fraud

**Signs:** rules F-S1 to F-S5 and F-R1 to F-R6 fire, a business reports odd stamp activity, "Store wouldn't accept this" reports cluster, many unconfirmed swipes at one branch.

| Pattern | Likely cause | Response |
| ----- | ----- | ----- |
| One staff device adds far more stamps than others, or outside opening hours | Staff stamping friends' or their own cards | Tell the owner privately (T4) with the per-device numbers. Suggest: raise the stamp gap, lower max per scan, set a daily limit, revoke the device. **The owner decides about the employee** |
| Rewards redeemed far faster than normal at one branch | Same as above | Same. Optionally correct stamps on affected cards (owner) |
| One student account redeeming in two cities within an hour | Account sharing | Review. First time: warning in the inbox. Repeated: sign out all devices, then suspend |
| Many unconfirmed swipes at one branch, staff say people aren't there | Fake GPS or swipes from nearby | Ask the business to switch off unconfirmed swipes or use method B. Review accounts with mocked location flags |
| Same student, many redemptions of a till code at different branches | Code shared, or student abusing reveals | Suggest "reveal only at branch", or switch to swipe. Code sharing is an accepted risk of method C |
| Burst of new accounts redeeming first-visit offers at one business | Farming with new accounts | Check the device signup limit worked (D06). Suspend linked accounts. Consider switching that offer to verified students only |

**Steps for any of these:**

1. SEV3 normally; SEV2 if a business is losing significant stock or many accounts are involved.
2. Look at the evidence (redemptions, stamps, devices, times) through admin, never by asking the student first.
3. Contain: revoke devices, pause the offer, suspend accounts if clearly abusive.
4. Contact the business (T4) and, if acting on a student, the student (T2).
5. Reverse redemptions only where a case justifies it (admin give-back), so business stats stay honest.
6. Record the outcome in `internal_notes` and close the fraud flag (SG1 view).

### 9.7 Abusive or illegal content

**Examples:** offensive images or text in an offer, a fake business, misleading claims, alcohol offers aimed at under-18s, harassment in report comments or case messages, illegal goods.

| Severity | Examples | Response time |
| ----- | ----- | ----- |
| SEV2 | Illegal content, threats, sexual content, hate speech, personal data published in an offer, scam business taking payments | Remove within **1 hour** of seeing it |
| SEV3 | Misleading offer, wrong 18+ setting, offensive but not illegal | Same working day |

| Step | Action |
| ----- | ----- |
| 1 | **Pause** the offer, event or business (admin moderation) so it's hidden immediately. Don't delete, so evidence is kept |
| 2 | Check whether other content from the same business or user is affected |
| 3 | Illegal content or a threat to someone's safety → consider reporting to the police. ⚠️ Child sexual abuse material: don't download or forward it; report to the police and the Internet Watch Foundation, and get advice |
| 4 | Fake business → suspend the account, refund any payment, check other accounts with the same email domain, phone or Google place |
| 5 | Misleading or wrong settings → "fix first": edit and tell the business (they see before and after) |
| 6 | Abuse in report comments or case messages → blank the message (admin), warn or suspend the student |
| 7 | Repeated or serious breach → suspend the business, record a strike, explain why (T3) |
| 8 | Record in the case or `internal_notes` |

⚠️ The UK Online Safety Act may apply to platforms with user-generated content. Check with a solicitor whether STUCO's business-posted offers and student comments bring it into scope, and what that requires.

### 9.8 Locked-out owner recovery (ADM-76)

Decided on 2026-12-08 (D66; founder decisions §2.10; OQ-GAP-10 closed). For an owner who has lost access to their login email or sign-in method. Social engineering is the main risk, so never act on an email request alone ([security-threat-model.md §5.6](../architecture/security-threat-model.md#56-business-account-recovery-and-ownership-changes-sg2)).

| Step | Action |
| ----- | ----- |
| 1 | Open a support case. Note who asked, how, and which business. Slow down if there is pressure or urgency |
| 2 | Verify **any two** of: **photo ID** of the owner; a **callback to the phone number on the Google listing or the STUCO profile** (never a number given in the request); the **Companies House record** or **proof of trading** (bank statement or utility bill in the business name) |
| 3 | Fewer than two checks pass → refuse, explain what is needed, and leave the account unchanged |
| 4 | Two checks pass → use the owner-recovery admin action (Stage G): reset the owner's login methods and revoke all their sessions |
| 5 | Record the checks used in `audit_log` (the admin action writes the entry) and a short `internal_notes` description of the evidence. Never store copies of ID documents |
| 6 | Email the business's other owners or managers, if any, that access was recovered |

### 9.9 Six-year financial records purge (annual)

Decided on 2026-12-08 (D50; OQ-GAP-17 closed). Billing, accounting and partner payout records are kept **6 years** and there is **no automatic deletion job**.

| Step | Action |
| ----- | ----- |
| 1 | Once a year, run the read-only **"records due"** report (records older than 6 years) |
| 2 | The accountant signs off the list before anything is deleted |
| 3 | Delete in batches; write each batch's **counts** (never the records themselves) to `audit_log` |
| 4 | The first purge is **not before 2033** |

---

## 10. Communication templates

**Rules:** plain British English, no jargon, say what happened, what it means for them, what we've done, what they should do, and who to contact. Don't guess or blame. The founder approves every message in an incident. Keep a copy in the incident log.

### T1. Students: personal data breach (high risk)

**Subject: Important: a problem affecting your STUCO account**

Hi [first name],

On [date], we found a problem that meant some of your information could be seen by [who, e.g. "people who shouldn't have had access" / "another STUCO user"]. This was between [start] and [end].

**What was involved:** [e.g. your name, email address and the offers you redeemed]. **Not involved:** [e.g. your password, payment details (we never store these), your location].

**What we've done:** we fixed the problem on [date], [e.g. signed everyone out and changed our security keys], and reported it to the Information Commissioner's Office (ICO).

**What you can do:** [e.g. be careful with emails or messages that mention STUCO and ask you to click a link or share a code. We'll never ask for your login code.] [If relevant: sign in again to keep using STUCO.]

We're sorry this happened. If you have questions, reply to this email or contact privacy@stuco.app. You also have the right to complain to the ICO (ico.org.uk).

[Founder name], Founder, STUCO

### T2. Student: account action after fraud review

**Subject: About your STUCO account**

Hi [first name],

We've noticed activity on your account that goes against our terms: [e.g. your account was used to redeem offers in Bath and Bristol within the same hour]. STUCO accounts are personal and can be used on up to two of your own devices.

[Warning version:] No action is needed this time, but if it happens again we may suspend your account.
[Suspension version:] We've suspended your account. You can't redeem offers while it's suspended.

If you think we've got this wrong, reply within 14 days and tell us what happened. We'll look again.

STUCO Support

### T3. Businesses: incident or content action

**3a. Service problem affecting their customers**

**Subject: STUCO service issue on [date]**

Hi [name],

Between [time] and [time] on [date], [e.g. students couldn't redeem offers by swiping] at [business]. [Scanning with the STUCO Business app / your till code] kept working.

It's fixed now. Any redemptions in that time [were / weren't] recorded. If a student was turned away and you'd like to make it right, we're happy to help.

Sorry for the disruption. Questions? Reply here or message us on WhatsApp [number].

[Name], STUCO

**3b. Content paused or account suspended**

**Subject: We've paused [offer / your account] on STUCO**

Hi [name],

We've paused [your offer "[title]" / your STUCO account] because [plain reason, e.g. "the photo shows alcohol and the offer wasn't marked 18+" / "we received three upheld reports that staff refused the offer"].

**What happens now:** [e.g. update the offer and resubmit it; we'll review within 24 hours] / [we'll review your account within 2 working days].

You can see the details in your Issues inbox. [If the pause follows an upheld report, a strike or an automatic pause:] If you disagree, you can appeal within **14 days** from the case in your Issues inbox. A different reviewer will look at it where possible and reply in writing, with reasons, within 10 working days (D47).

STUCO Team

### T4. Business: possible staff stamp or redemption misuse

**Subject: Unusual activity on one of your staff devices**

Hi [owner name],

Our checks spotted something you may want to look at. On [dates], the staff device "[device name]" at [branch] added [number] stamps, compared with about [number] on your other devices. [Number] were added outside your opening hours.

This may have a simple explanation, so we haven't taken any action. If you're concerned, you can:

* change punch card settings (time between stamps, stamps per scan, a daily limit) in Settings
* remove the device in Team → Devices
* correct stamps on affected cards

We're happy to go through the details on a call.

STUCO Team

### T5. Business: chargeback or disputed renewal

**Subject: Your STUCO payment dispute**

Hi [name],

Your bank has told us you've disputed the payment of £[amount] on [date] for [Pro / Founding Partner renewal].

We sent renewal reminders on [date] and [date], and you can see the invoice here: [link]. If the renewal wasn't what you wanted, reply and we'll sort it out directly, for example [refund / move you to the Free plan]. That's usually quicker than the bank process.

STUCO Team

### T6. Partner: earnings held or programme suspension

**Subject: Your STUCO partner earnings**

Hi [name],

We've [held earnings of £[amount] while we review / suspended your partner code] because [e.g. "a large number of sign-ups came from a small number of phones and didn't go on to verify"].

[If review:] We'll finish the review within 14 days. If you can tell us more (for example an event where you shared your code), reply and it'll help.
[If suspended:] Under the partner terms, earnings linked to these sign-ups won't be paid.

If you disagree with [the hold / a rejection / the suspension], you can appeal in writing within **14 days** under clause 12.2A of the partner terms. A person at STUCO, a different reviewer where possible, will reply in writing, with reasons, within 10 working days (D38).

STUCO Partners

### T7. ICO breach report: content checklist

Use the ICO's current reporting form or phone line (⚠️ check the channel and fields on ico.org.uk before launch). Prepare these answers:

| Section | What to include |
| ----- | ----- |
| Organisation | STUCO company name, registration number, ICO registration number (if registered, SG6), contact name, email, phone |
| When | When the breach happened (or started), when STUCO became aware, how it was discovered |
| What happened | Plain description: cause, systems involved, whether it's contained |
| Data | Categories (e.g. names, emails, dates of birth, redemption history), whether any special category or children's data (16–17-year-olds) |
| People | Approximate number of people affected, and number of records |
| Likely consequences | What could happen to people (e.g. phishing, revealing their movements) |
| Actions taken | Containment, fixes, keys rotated, recipients asked to delete |
| Telling people | Whether affected people have been told, when and how; if not, why not |
| Others told | Police, Stripe, vendors, if any |
| Late report | If after 72 hours, why |
| Follow-up | What's still being investigated and when more information will come |

Keep a copy of what was submitted and the ICO's reference number in the breach register.

### T8. Status update (public or WhatsApp groups)

**[Time] update:** We're aware [what's broken]. [Workaround, e.g. "Staff can still scan your STUCO ID."] We're working on it and will update by [time].

**[Time] resolved:** [Feature] is working again. Thanks for your patience.

---

## 11. Post-incident review template

Hold within **5 working days** of every SEV1 and SEV2, and for any SEV3 that keeps happening. **Blameless:** focus on what allowed it to happen, not who.

```
# Post-incident review: [short title]

**Incident ID:** INC-YYYY-NNN    **Severity:** SEV[1–4]    **Status:** Resolved / Monitoring
**Lead:** [name]    **Review date:** [date]    **Attendees:** [names]

## Summary
Two or three sentences: what happened, impact, how it was fixed.

## Impact
- Duration: [start] to [end] ([n] hours)
- Users affected: [students n], [businesses n], [partners n]
- Data involved: [none / categories, count]
- Money: [refunds, lost revenue, partner earnings, stock given away]
- Reported to ICO: [yes, ref / no, reason recorded in breach register]

## Timeline (UK time)
| Time | Event |
|---|---|
| | First sign |
| | Detected / became aware |
| | Severity set |
| | Contained |
| | Fixed |
| | Users / businesses told |
| | Resolved |

## What went well

## What went badly

## Root cause
Why did it happen? Ask "why" until you reach something you can change (process, code, test, setting).

## Contributing factors

## Actions
| # | Action | Type (prevent / detect / respond) | Owner | Due | Status |
|---|---|---|---|---|---|

## Changes to this playbook
[Runbook steps, thresholds or templates to update]
```

**Follow-up:** actions go into the backlog with the incident ID. The founder checks them at the next quarterly review (§13).

---

## 12. Fraud detection rules

**Status column:** ✅ built (in `job_fraud_flags`, `svc_*` functions or database constraints) · 🔧 to build before launch (SG8) · 👁 manual weekly check in P1.

**Action column:** all flags go to the fraud review view (SG1). Per S3, only partner earnings are held automatically.

### 12.1 Accounts and devices (D06, D07)

| ID | Rule | Threshold (setting) | Status | Action |
| ----- | ----- | ----- | ----- | ----- |
| F-A1 | New student accounts per phone | \> 2 in 30 days (`devices.new_accounts_per_install`, `devices.new_accounts_window_days`, D06) | ✅ blocks sign-up | Refused with `device_signup_limit`. No review needed |
| F-A2 | Active devices on a verified account | \> 2 (`devices.verified_max`, D07) | ✅ oldest revoked | Automatic. Log only |
| F-A3 | Active devices on a member account | \> 5 (`devices.member_max`) | ✅ oldest revoked | Automatic |
| F-A4 | Device revocations on one account | ≥ 4 in 7 days (account bounced between phones) | 🔧 | Review for account sharing |
| F-A5 | Account sharing: in-store redemptions in two different cities | Within 60 min | ✅ `fraud.account_sharing` | Review. First time warning (T2) |
| F-A6 | Failed university code attempts | 5 per code (`verify.max_attempts`), plus \> 20 code requests per hour per IP | ✅ blocks | Automatic. Review IP if repeated |
| F-A7 | Same university email tried on different accounts | ≥ 2 accounts in 30 days | 👁 | Review (possible shared inbox) |
| F-A8 | Rooted, jailbroken or emulator device redeeming | Any | 🔧 (needs client signal) | Flag only |

### 12.2 Redemptions (INF-44)

| ID | Rule | Threshold | Status | Action |
| ----- | ----- | ----- | ----- | ----- |
| F-R1 | Mocked location on a swipe | Any | ✅ result "unconfirmed" + sample kept 24 h | Review if ≥ 3 per account in 7 days |
| F-R2 | Unconfirmed swipes at one branch | \> 30% of that branch's swipes over 7 days, at least 20 swipes | 🔧 | Tell the business, suggest a larger radius or method B |
| F-R3 | One account redeeming at many businesses | \> 15 redemptions in 1 hour | 🔧 | Review (possible scripted use) |
| F-R4 | First-visit offers redeemed by accounts less than 24 h old | \> 10 at one business in a day | 🔧 | Review for farming (§9.6) |
| F-R5 | Till code reveals by one account | \> 10 in 1 day across branches | 🔧 | Review (code sharing) |
| F-R6 | One staff device confirming scans | \> 120 per hour | 🔧 | Review with the owner |
| F-R7 | Redemption undo rate at a branch | \> 15% of redemptions undone in 7 days, at least 20 | 👁 | Ask the business (staff training or misuse) |
| F-R8 | "Store wouldn't accept this" reports | ≥ 3 at one branch in 7 days | ✅ via cases and strikes | Case handling (F08) |

### 12.3 Stamps and rewards (INF-44)

| ID | Rule | Threshold | Status | Action |
| ----- | ----- | ----- | ----- | ----- |
| F-S1 | Stamps from one staff device | \> 60 per hour (`fraud.stamps_per_device_hour`) | ✅ `fraud.stamps_device` | Tell owner (T4) |
| F-S2 | Stamps outside the branch's opening hours | Any in the last hour | ✅ `fraud.stamps_closed_hours` | Tell owner if repeated |
| F-S3 | Same student stamped at several branches of one business | ≥ 3 branches in 1 hour | 🔧 | Review |
| F-S4 | Rewards redeemed at one branch | \> 3× that branch's 4-week average in a week | 👁 | Tell owner |
| F-S5 | Manual stamp corrections by one user | \> 20 stamps added by correction in 7 days | 🔧 | Review with owner |
| F-S6 | Stamps per scan, gap and daily limit | Owner settings (D14–D16) | ✅ enforced | Blocked automatically |

### 12.4 Partners (INF-35)

| ID | Rule | Threshold | Status | Action |
| ----- | ----- | ----- | ----- | ----- |
| F-P1 | Referral sign-ups per partner | \> 50 per hour (`fraud.partner_signups_hour`) | ✅ referrals flagged, earnings held | Review (§9.5) |
| F-P2 | Referred accounts sharing installation hashes | ≥ 3 referrals from one phone hash | 🔧 | Flag those referrals, hold earnings |
| F-P3 | Partner verification rate | \< 20% of referrals verified after 14 days, at least 30 referrals | 🔧 | Review partner |
| F-P4 | Verified referrals that never redeem | \> 80% with no redemption after 30 days, at least 30 verified | 🔧 | Review before the next payout |
| F-P5 | Sign-up bursts at night | \> 20 referrals between 01:00 and 05:00 UK in one night | 👁 | Review |
| F-P6 | Payout amount for a partner | \> 3× their previous month and over £20 | 👁 | Finance checks before marking paid |
| F-P7 | City budget | Earnings released only within 30% of paid city revenue (D39) | ✅ | Automatic hold (`budget`) |

### 12.5 Billing and admin

| ID | Rule | Threshold | Status | Action |
| ----- | ----- | ----- | ----- | ----- |
| F-B1 | Failed checkout attempts from one account or IP | \> 5 in 1 hour | 🔧 (plus Stripe Radar) | Card testing runbook (§9.4) |
| F-B2 | Disputes | Any | ✅ audit entry | §9.4 |
| F-B3 | Stripe vs database plan mismatch | Any (G5 reconciliation) | 🔧 | Investigate |
| F-M1 | New admin account or role change | Any | ✅ audited | Founder reviews weekly |
| F-M2 | Admin data exports or student lookups | \> 20 student profiles viewed by one admin in a day | 🔧 | Founder reviews |
| F-M3 | Failed admin sign-ins | ≥ 5 for one account in 1 hour | 👁 (Auth logs) | Check for an attack, consider resetting |

**Tuning:** thresholds are starting points. After the beta, set them from real data (for example, a busy café's normal stamps per hour) and record changes in the decision log. Every threshold above that isn't already a setting should become one when it's built (`fraud.*` keys).

---

## 13. Quarterly security checklist

Allow about half a day. Record the date, who did it and any findings in the incident log or a security notes document.

### Access

| ✓ | Check |
| ----- | ----- |
| ☐ | Everyone in §4.2 still needs their access. Remove anything unused |
| ☐ | Admin list in `admin_users` matches the access register. No unexpected super admins |
| ☐ | Every admin and vendor account has 2FA (check vendor member lists) |
| ☐ | Break-glass account still works (sign in, then sign out) and recovery codes are where they should be |
| ☐ | No personal email addresses on vendor accounts |
| ☐ | Developer still has no production admin account |

### Secrets and keys

| ✓ | Check |
| ----- | ----- |
| ☐ | Rotate anything due (yearly items in §4.3, spread across the year) |
| ☐ | Google Maps keys still restricted to bundle IDs and domains |
| ☐ | `gitleaks` scan of the full repository history |
| ☐ | No secrets in Vercel preview environment variables that previews don't need |

### Platform

| ✓ | Check |
| ----- | ----- |
| ☐ | Supabase Security Advisor and Performance Advisor: no new warnings (except accepted ones in ADR-006) |
| ☐ | RLS still enabled on every table (`01_structure` test passes on production schema) |
| ☐ | Storage buckets: only `marketing-kit` public |
| ☐ | Auth settings unchanged: redirect URLs, OTP expiry, rate limits, anonymous sign-in with CAPTCHA |
| ☐ | Security headers and TLS checked with an online scanner |
| ☐ | `security.txt` present and not expired |
| ☐ | Unused anonymous staff users cleaned up (SG3) |

### Dependencies

| ✓ | Check |
| ----- | ----- |
| ☐ | `pnpm audit`: no high or critical issues |
| ☐ | Dependabot or Renovate PRs reviewed and merged or explained |
| ☐ | Expo SDK still supported. Plan the upgrade if support ends within 6 months |

### Data and privacy

| ✓ | Check |
| ----- | ----- |
| ☐ | Restore drill done (TC-INF-28-1), time recorded, deletion ledger re-applied |
| ☐ | Retention jobs running: location samples under 24 h old, old redemptions anonymised, old cases deleted |
| ☐ | Sentry: spot-check 20 events for personal data |
| ☐ | Logs: spot-check 50 Edge Function log lines for emails, tokens or coordinates |
| ☐ | Privacy notice still matches what the apps do (new features, new vendors) |
| ☐ | Data processing agreements in place for every vendor holding personal data |

### Fraud and incidents

| ✓ | Check |
| ----- | ----- |
| ☐ | Fraud flags reviewed and closed. Thresholds still sensible |
| ☐ | Post-incident actions from last quarter done |
| ☐ | Breach register up to date |
| ☐ | Run one tabletop exercise (30 minutes): pick a runbook from §9 and walk through it as if it were real. Fix anything unclear |

### Business continuity

| ✓ | Check |
| ----- | ----- |
| ☐ | Domain renewal date and auto-renew on. Registrar lock on |
| ☐ | Apple Developer membership and other renewals not due to lapse |
| ☐ | Contact numbers for the incident team up to date |

---

## Playbook complete

| Section | Use it for |
| ----- | ----- |
| Part 1 §2–3 | Understanding the risks and where each control lives |
| Part 1 §4–6 | Setting up accounts, access, admin MFA and logging before launch |
| Part 1 §7–8 | Handling vulnerability reports and starting any incident |
| §9 | Step-by-step response to the seven incident types |
| §10 | Approved message wording |
| §11 | Learning from incidents |
| §12 | Building and tuning fraud checks |
| §13 | Staying secure every quarter |

### Before launch

1. **Founder:** set up security@stuco.app and `security.txt` (SG5), check ICO registration and fee (SG6), create the break-glass admin (S5), create the private incident log, breach register and access register (S4).
2. **Developer:** build the fraud review view (SG1), the 🔧 rules in §12 or mark them as manual (SG8), the anonymous user clean-up (SG3), the Stripe reconciliation job (G5), and check log retention (SG4).
3. **Solicitor (once):** review §9.2, templates T1 and T7, the security policy page, and whether the Online Safety Act applies.
4. **Everyone:** one tabletop exercise on §9.1 (launch-day outage) and §9.2 (data breach) during the beta.
