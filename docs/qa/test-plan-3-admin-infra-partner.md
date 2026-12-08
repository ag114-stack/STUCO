# Test plan 3: admin, infrastructure, partner, notifications, integrations and special cases

> Source: STUCO P1 Test Plan and QA Pack v1.0, Part 3 of 4.

**Test cases for admin (ADM), infrastructure (INF), partners (PTR), notifications (NTF) and integrations (INT), then the special cases.**

Same codes as before: **U** unit, **DB** pgTAP (**DB✓** = already covered by an existing test file), **I** Edge Function integration, **W** Playwright, **M** Maestro, **X** manual, **L** load. **T0** money and trust, **T1** core journeys, **T2** the rest.

## More gaps found while writing this part

| # | Gap | Affects | Suggested fix |
| ----- | ----- | ----- | ----- |
| G5 | The architecture mentions a **nightly check comparing Stripe with `businesses.plan`**, but no database job or Edge Function exists for it | SC-12, SC-13 | Add a `billing_reconcile` job to `cron-dispatch`: lists active Stripe subscriptions, compares with `subscriptions` and `businesses`, writes mismatches to `audit_log` and alerts |
| G6 | **How the Student Guarantee is applied in Stripe** is decided: push the renewal Subscription Schedule's start date back 6 months (B3, ADR-012), only for Founding Partners eligible under D29. Only verification with Stripe test clocks remains (OQ-ARCH-05) | TC-ADM-31-3, TC-ADM-31-3a, SC-13 | Verify in week 1 using Stripe test clocks |
| G7 | There's no **admin screen or function to change a city's status** beyond direct table edits through RLS (`cities_write`) | TC-ADM-31-1 | Fine for P1 (RLS allows `super_admin` and `sales`). Make sure the change goes through the audit trigger, which it does (0010) |
| G8 | **Daylight saving changes:** cron runs in UTC, and offer valid times use the branch time zone. Nothing tests the October and March switch | SC-16 | Added as a special case below |

---

## 10. Admin (ADM, P1 Must)

### 10.1 Access and security (F31)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-ADM-64-1 | Ada logs in to `admin.stuco.app` with password only | Redirected to `/admin/mfa`. No admin data loads | W | T0 |
| TC-ADM-64-2 | Ada completes TOTP | Admin pages load (`aal2`) | W | T0 |
| TC-ADM-64-3 | With an `aal1` session, call admin functions and read admin tables through the API directly | All refused or empty | DB✓ + I | T0 |
| TC-ADM-64-4 | Open admin from a student session on the same browser | Separate host, separate cookie. Not logged into admin | W | T0 |
| TC-ADM-63-1 | Run each admin role (super admin, moderator, support, sales, finance) through the permissions table in the architecture §6.3.2 | Each action allowed or refused as listed | DB + W | T0 |
| TC-ADM-63-2 | Moderator tries to change settings, flags or admin users | Refused | DB✓ | T0 |
| TC-ADM-63-3 | Any admin action, then open `/admin/audit` | Entry shows who, what, when, before and after | DB + W | T0 |
| TC-ADM-63-4 | Try to delete or edit an `audit_log` row as any role, including super admin | Refused (append-only) | DB✓ | T0 |
| TC-ADM-63-5 | Super admin creates a moderator with `admin_set_admin`, then tries to deactivate themself | Moderator created and audited. Deactivating yourself refused | DB | T1 |
| TC-ADM-63-6 | Admin session older than 12 hours | Asked to sign in again | W | T1 |

### 10.2 Moderation and editing (F12)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-ADM-02-1 | Open the queue with seed data (Pending Shop and its offers) | Oldest first, filters by city and type work. Count matches the database | W | T1 |
| TC-ADM-03-1 | **Approve** a pending offer | Status `live` (or `scheduled` if it starts later). Business notified. Appears in the feed | DB✓ + W | T1 |
| TC-ADM-03-2 | **Approve with edits:** fix the title and crop, then approve | Live with the edited values. `edited_by_stuco = true`. New version saved. Business sees before and after | DB✓ + W | T1 |
| TC-ADM-03-3 | **Request changes** without a note | Refused (`note_required`) | DB | T1 |
| TC-ADM-03-4 | **Reject** without a reason | Refused (`reason_required`) | DB | T1 |
| TC-ADM-03-5 | **Pause** a live offer | Hidden from students immediately. `paused_by = stuco`. Business can't resume it | DB✓ | T0 |
| TC-ADM-03-6 | **Archive** | Removed from everything. Still visible in admin | DB | T2 |
| TC-ADM-03-7 | Live offer with pending business edit → "Request changes" | Only the pending edit is declined. **Live version keeps running** | DB | T1 |
| TC-ADM-03-8 | Live offer with pending edit → Approve | Pending changes applied, still live, version goes up | DB | T1 |
| TC-ADM-04-1 | Edit any field of an offer, business and branch at different statuses | Saved. Each edit creates a version with reason | DB✓ + W | T1 |
| TC-ADM-04-2 | Edit with an outdated version number (two admins at once) | Second admin gets "Edited by someone else" | DB✓ | T1 |
| TC-ADM-04-3 | Try to edit `redeemed_count`, `plan` or `status` through `admin_edit_content` | Refused (`field_not_editable`). Those change only through their own functions | DB | T0 |
| TC-ADM-04-4 | After editing a branch, open its public web page | Updated within a few seconds (on-demand revalidation) | W | T2 |
| TC-ADM-05-1 | Crop a logo to 1:1, rotate a banner, replace an offer image with a stock image | Saved. Original kept, can be re-cropped | W | T2 |
| TC-ADM-07-1 | Open version history, restore version 2 of an offer that's on version 5 | Creates **version 6** with version 2's content. History untouched | DB + W | T1 |
| TC-ADM-08-1 | Major edit, then 3 minor edits | One immediate message, then one daily summary | DB | T2 |
| TC-ADM-09-1 | Reject with a standard reason, business resubmits | Resubmission linked to the original, reason shown | W | T2 |
| TC-ADM-16-1 | Add a Quick Create template for the barber category | Shows up in Quick Create for barbers only | W + M | T2 |

### 10.3 Reports and cases (F08)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-ADM-18-1 | Seed a high-priority and a normal case | High priority at the top. Timers shown | W | T1 |
| TC-ADM-18-2 | High-priority case with no admin for 4 hours | Flagged as an SLA breach in the queue | DB | T1 |
| TC-ADM-19-1 | Open a case | Reports, redemption history, the business's past cases, internal notes, assignee | W | T1 |
| TC-ADM-20-1 | Send messages to student, business, both, and an internal note | Each party sees only their messages. Internal notes visible to admins only | DB✓ + W | T0 |
| TC-ADM-21-1 | Resolve with "Business fixed", upheld, strike, give the offer back | Strike recorded, redemption reversed (unit returned if limited), student and business notified (GP-10) | DB✓ | T0 |
| TC-ADM-21-2 | Try to give back a redemption from a different student or business | Refused (`give_back_not_allowed`) | DB | T0 |
| TC-ADM-21-3 | Third upheld strike on the same offer within 30 days | Offer paused by the system, business standing "At risk" | DB✓ | T0 |
| TC-ADM-21-4 | Second automatic pause within 90 days | Standing "Restricted", account review note created | DB | T1 |
| TC-ADM-21-5 | Support tries to suspend a business | Refused (moderator or super admin only) | DB | T0 |
| TC-ADM-74-1 | Open the appeals queue after TC-BP-104-1 and TC-PTR-15-1 | Business and partner appeals listed together, oldest first, with type, subject, decision date and a "reply due" timer (10 working days, `appeals.reply_working_days`) (D38, D47) | W + DB | T1 · **Deferred** (P1b screen, scope v2) |
| TC-ADM-74-2 | The admin who made the original decision opens the appeal | Warning that a different reviewer should take it where possible. Another admin can assign it to themself. Reviewer recorded in `reviewer_id` | W | T1 · **Deferred** (P1b screen, scope v2) |
| TC-ADM-74-3 | Reviewer overturns a business strike appeal | Strike removed, standing recalculated, any auto-pause it caused lifted. Written reply required and sent to the business. Status `overturned`, `decided_at` set. Audited | DB + W | T0 |
| TC-ADM-74-4 | Reviewer upholds an appeal without writing a reply | Refused: reasoned written reply required | DB | T1 |
| TC-ADM-74-5 | Overturn a partner's rejected earning, and separately a partner suspension | Earning goes back into the normal hold and payout flow. Partner reactivated. Written reply sent to the partner lead | DB + W | T0 |
| TC-ADM-74-6 | Leave an appeal undecided past `reply_due_at` | Flagged as overdue in the queue and on the admin dashboard | DB + W | T1 · **Deferred** (P1b screen, scope v2) |
| TC-ADM-74-7 | Finance or another role outside the appeals permission reads or decides appeals | Allowed or refused as listed in the role table. Record the result | DB | T0 |

### 10.4 Users and businesses (F17, F09, F37)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-ADM-24-1 | Search for Sam by email | Found. Profile, tier, verification history, redemptions, reports shown | W | T1 |
| TC-ADM-24-2 | Suspend Sam | Sam can't redeem (`account_inactive`). Feed still loads read-only | DB + M | T0 |
| TC-ADM-24-3 | "Log out all devices" | All of Sam's devices signed out | I | T0 |
| TC-ADM-24-4 | Export Sam's data | File contains everything in `svc_export_user_data`. No other student's data. Download link expires in 24 h | I | T0 |
| TC-ADM-25-1 | Open Test Café | Team, branches, plan, standing, cases visible | W | T2 |
| TC-ADM-26-1 | Create a business with 2 branches and 2 offers, send the claim invite | Invite email sent, owner can claim (links to TC-BP-13-1) | I + W | T1 |
| TC-ADM-26-2 | Bulk import 20 businesses from a spreadsheet | 20 created. Duplicate Google place IDs reported, not created | W | T1 |
| TC-ADM-27-1 | Ownership check on an acting-owner business (call the listed number, mark checked) | Recorded with an internal note | W | T2 |
| TC-ADM-69-1 | Add a branch to an existing owner's business | Owner notified | I | T1 |

### 10.5 Markets, cities, universities (F17, F13)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-ADM-30-1 | Change a market setting (Founding Partner extra-location price) | Used by the next checkout. Change in audit log | DB + W | T0 |
| TC-ADM-31-1 | Set Test City from pre-launch to live | Audited. City page updates | DB | T1 |
| TC-ADM-31-2 | Set Founding Partner places to 2 | "Places left" shows the new number | DB | T0 |
| TC-ADM-31-3 | Guarantee deadline passed, verified students below target → run `guarantee_check` | City marked checked. For each Founding Partner that is active, paid-up and in Good Standing on the Guarantee Date, `cron-dispatch` pushes the renewal schedule start back 6 months in Stripe (B3, D29) and sets `guarantee_extended_at`. Owners notified. Running again does nothing | DB + I | T0 · **Deferred** (P1b ADM-47 automation, scope v2) |
| TC-ADM-31-3a | Same as TC-ADM-31-3, with one Founding Partner `past_due`, one suspended and one moved to Free on the Guarantee Date | Those three are not extended: schedule start unchanged, no `guarantee_extended_at`, no cash refund. Eligible Founding Partners are extended as in TC-ADM-31-3 | DB + I | T0 · **Deferred** (P1b ADM-47 automation, scope v2) |
| TC-ADM-31-4 | Same, but target met | City marked checked, no extension | DB | T0 |
| TC-ADM-35-1 | Add a university with two domains and a campus | Students with either domain verify into it | DB | T1 |
| TC-ADM-36-1 | Mark a staff-only domain (`is_student = false`) | Addresses on it rejected for verification | DB | T0 |
| TC-ADM-38-1 | Move a campus point | Fallback location for students who chose that campus changes | M | T2 |
| TC-ADM-65-1 | Build a launch schedule: 5 offers, one release a day at 12:00 → apply | Each offer's start time set. Approved ones become scheduled with countdowns. Unapproved ones stay in review | DB + W | T1 |
| TC-ADM-65-2 | Apply again | No changes the second time | DB | T2 |

### 10.6 Billing, partners, affiliate, settings (F13, F14, F16, F17)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-ADM-41-1 | Change Test Barber to Founding Partner manually as an exception | Plan changed, Stripe updated, audited | DB + I | T0 |
| TC-ADM-41-2 | Sales tries to change a plan | Allowed or refused as per the role table. Record the decision | DB | T0 |
| TC-ADM-45-1 | Change the Founding Partner discount for one business | Used at that business's renewal | DB | T0 |
| TC-ADM-75-1 | Open a refund request from TC-BP-105-1 → "Refund Year 1" | Server re-checks eligibility (launch more than 60 days after `published_launch_at_purchase`). Full Year 1 payment refunded through Stripe, including extra locations and VAT. Subscription Schedule cancelled. Business notified. Audited (D28) | I + W | T0 · **Deferred** (P1b, scope v2) |
| TC-ADM-75-2 | Try the tool on a business whose launch slipped 60 days or less | Refused by the server, whatever the admin screen shows | I | T0 · **Deferred** (P1b, scope v2) |
| TC-ADM-75-3 | Click "Refund" twice, or replay the request with the same idempotency key | One refund in Stripe | I | T0 · **Deferred** (P1b, scope v2) |
| TC-ADM-75-4 | Moderator or support tries to issue the refund | Refused (billing roles only, per the role table) | DB + I | T0 · **Deferred** (P1b, scope v2) |
| TC-ADM-46-1 | Create a Freshers package invoice (£500) in Stripe Invoicing, mark paid | Invoice row created with the city. Counts towards the city's partner budget once paid (J2) | I | T0 |
| TC-ADM-48-1 | Approve Pip's partner application | Partner active, code works at sign-up | W + DB | T1 |
| TC-ADM-49-1 | Set a campaign rate of 20p for 2 weeks | Earnings in that window use 20p (split 10p + 10p). After the end date, back to 10p | DB | T0 |
| TC-ADM-50-1 | Run the monthly payout job, export, mark paid with a reference | Only partners owed ≥ £10 listed. Export includes payout details for finance only. Earnings marked paid | DB + W | T0 |
| TC-ADM-50-2 | Support tries to export payouts | Refused | DB | T0 |
| TC-ADM-51-1 | Open partner performance | Sign-ups, verification rate, first-redemption rate, cost per verified student, fraud flags | W | T1 |
| TC-ADM-52-1 | City with no paid revenue, earnings past their hold | Earnings held for "budget", not released | DB✓ | T0 |
| TC-ADM-52-2 | Add a paid £99 invoice in the city | Up to £29.70 of earnings released, oldest first | DB✓ | T0 |
| TC-ADM-66-1 | Add an affiliate offer with a tracked link template | Must contain `{click_id}` or it's refused | DB | T1 |
| TC-ADM-66-2 | Import a commission file with 3 matching click IDs and 1 unknown | 3 matched, 1 reported as unmatched | DB | T1 |
| TC-ADM-67-1 | Change the swipe radius default and the minimum cooldown in Settings | Saved, audited, used by new data. Apps get only client-visible settings | DB + I | T0 |
| TC-ADM-67-2 | Read `get_client_settings()` as a guest | Only client-visible keys returned (no partner budget, no pricing internals) | DB | T0 |
| TC-ADM-57-1 | Open platform statistics | Verified students, businesses, redemptions, active users match a manual SQL count | W + X | T1 |
| TC-ADM-62-1 | Publish a new privacy policy version | Students and businesses asked to accept it at next login. Acceptance recorded | W + M | T0 |
| TC-ADM-73-1 | Open the privacy complaints register after TC-INF-46-1 | Complaint listed with status `received`, submitted date and acknowledgement deadline (30 days, `privacy_complaints.ack_days`) (D58) | W + DB | T0 |
| TC-ADM-73-2 | Move time to day 21 with the complaint still unacknowledged, run `job_privacy_complaint_alerts` | One admin alert raised. Running the job again the next day doesn't raise a second alert for the same complaint | DB | T0 |
| TC-ADM-73-3 | Acknowledge the complaint | `acknowledged_at` set, status `acknowledged`. Complainant gets the acknowledgement. No further day-21 alert | DB + I | T0 |
| TC-ADM-73-4 | Move to investigating, then resolve with a written outcome, then close | Outcome text required. `resolved_at` and `handled_by` set. Complainant receives the written outcome. Each step audited | DB + W | T0 |
| TC-ADM-73-5 | Moderator, sales and finance try to read the register through the API | Refused or empty (super admin and support only) | DB | T0 |
| TC-ADM-73-6 | Record a complaint that arrived by email | Admin can add it to the register with the same deadlines | W | T1 |
| TC-ADM-73-7 | Closed complaint 24 months after closure, and an open complaint older than that; run the retention job | Closed one deleted. Open one kept (D50, `retention.privacy_complaints_months`) | DB | T0 |

---

## 11. Infrastructure (INF, P1 Must)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-INF-01-1 | Inspect tokens and cookies | Short-lived access tokens, refresh works, HTTPS only, cookies `Secure`, `HttpOnly`, `SameSite` | X | T0 |
| TC-INF-02-1 | Unit-test QR encode, decode and HMAC in Node, Deno and React Native | Same token valid in all three runtimes | U | T0 |
| TC-INF-02-2 | Token for a window 2 steps old | Rejected. 1 step old accepted | U + I | T0 |
| TC-INF-03-1 | Hit each rate-limited function above its limit (table in arch §8.3) | 429 with `retry_after`. Logged | I | T0 |
| TC-INF-03-2 | Submit business sign-up and partner application without Turnstile | Refused | I | T0 |
| TC-INF-04-1 | Pre-launch security test | See Part 4, OWASP checklist | — | T0 |
| TC-INF-05-1 | Search the repo, app bundles and web build output for keys | Only public keys found. `gitleaks` green | X + CI | T0 |
| TC-INF-05-2 | Staging app pointed at production by mistake | Impossible: bundle IDs, URLs and keys differ per environment | X | T0 |
| TC-INF-07-1 | Redemption row contents | Branch, offer, method, device, time, location result, distance. **No coordinates** | DB | T0 |
| TC-INF-08-1 | View an offer 5 times in an hour as the same person | Counted once | DB | T2 |
| TC-INF-10-1 | Affiliate click → check the redirect URL | Contains a `stc_` click ID, no personal data | I | T1 |
| TC-INF-11-1 | Scroll a list of 100 offers | Loads 30 at a time | M | T2 |
| TC-INF-12-1 | Complete GP-1 **with App analytics switched on**, check the staging project. Repeat with it left Off | On: events and properties match the Analytics Event Dictionary, identified by `analytics_id` only, privacy checklist passes. Off (default): no events at all (D59) | X | T0 |
| TC-INF-13-1 | Change an offer 3 times | 3 versions saved | DB✓ | T1 |
| TC-INF-15-1 | Check `private.job_heartbeats` after 24 h on staging | Every job ran at its schedule with status ok | DB + X | T1 |
| TC-INF-15-2 | Break one job on purpose | Heartbeat shows error. Other jobs carry on. Alert fires | DB + X | T1 |
| TC-INF-16-1 | Tap a shared offer link with the app installed, and without | Opens the app / opens the web page with store badges | X | T1 |
| TC-INF-17-1 | Visit `stuco.app` fresh and **don't touch the banner**, then browse three pages | Only Strictly Necessary cookies set. PostHog never initialised: **no PostHog requests at all** before a choice is made (D57, D59) | W | T0 |
| TC-INF-17-2 | Choose "Reject all" | Still no PostHog requests. Preferences and Analytics stay Off | W | T0 |
| TC-INF-17-3 | Choose "Customise" | Preferences and Analytics shown **Off by default**. Turning Analytics on starts capture. Turning it off again from the footer "Cookie settings" link stops capture immediately | W | T0 |
| TC-INF-17-4 | Check the banner | Accept all, Reject all and Customise have equal weight (same size, style and level). No pre-ticked boxes | W + X | T0 |
| TC-INF-17-5 | List every cookie and storage entry after Accept all | No marketing cookies and **no referral cookie**, even after visiting `stuco.app/r/BATHSKI` (TC-STU-05-5) | W | T0 |
| TC-INF-17-6 | Accept, then move the clock forward 12 months | Banner shown again (`cookies.reprompt_months`) | W | T1 |
| TC-INF-18-1 | Find the privacy policy from every app and web screen footer or Settings | Always reachable within 2 taps or clicks | X | T1 |
| TC-INF-19-1 | Do 3 swipes, then check `private.location_samples` 25 h later (or adjust times and run the purge) | Rows deleted | DB✓ | T0 |
| TC-INF-19-2 | Super admin sets `retention.location_hours` to 48, then to 0 | Both refused by the database (allowed range 1–24 h, `location_hours_cap`) | DB | T0 |
| TC-INF-19-3 | Set `retention.location_hours` to 2, add a sample 3 h old, run `job_purge_ephemeral` | Deleted. With the setting at 24, a 25 h old sample is deleted. The job never keeps samples longer than 24 h whatever the setting holds | DB | T0 |
| TC-INF-19-4 | Check the cron schedule for the purge job | Runs every 5 minutes (not hourly). Heartbeat green | DB + X | T1 |
| TC-INF-20-1 | Data export request | Delivered within the target. Contents as TC-ADM-24-4 | I | T0 |
| TC-INF-21-1 | Check the UK GDPR items in the legal pack (privacy notice, ROPA, DPIA) exist and match what the app does | Signed off by the founder (legal review is outside QA) | X | T0 |
| TC-INF-24-1 | Upload a HEIC photo from an iPhone | Converted and served as WebP or JPEG via the CDN | X | T2 |
| TC-INF-26-1 / 27-1 | See SC-12 (Stripe webhooks) | — | — | T0 |
| TC-INF-28-1 | Restore drill: restore the latest nightly backup into a new staging project | Done within 4 hours. Smoke tests pass. Re-apply the deletion ledger (see SC-14) | X | T0 |
| TC-INF-31-1 | List all flags in production before launch | Every P1b and P2 flag **off**. Kill switches off | X | T0 |
| TC-INF-31-2 | Turn on `kill_swipe_redemption` | Swipe button hidden in the app. `redeem-swipe` refuses. Staff scan still works | I + M | T0 |
| TC-INF-32-1 | Set `min_supported_version` above the installed version | Blocking "Update required" screen | M | T1 |
| TC-INF-32-2 | Turn on maintenance mode | Full-screen message in apps. Edge Functions return 503 | M + I | T1 |
| TC-INF-33-1 | Tag a release, run the mobile build workflow | TestFlight and Play internal builds appear. Source maps uploaded to Sentry | X | T1 |
| TC-INF-34-1 | Student signs up with BATHSKI | One referral row. `profiles.referral_recorded_at` set. Partner earns nothing until verification. The link to the student is cleared later by the decoupling job (TC-INF-47-\*, D38a) | DB✓ | T0 |
| TC-INF-35-1 | 60 referral sign-ups for one partner within an hour | Flagged. Their earnings held for fraud review | DB | T0 |
| TC-INF-36-1 | See Part 4, accessibility | — | — | T1 |
| TC-INF-38-1 | See TC-STU-26-\* | — | — | T1 |
| TC-INF-42-1 | Lint: call `track()` with an event name not in the catalogue | Build fails | U | T1 |
| TC-INF-43-1 | See SC-2 (geofence) | — | — | T0 |
| TC-INF-45-1 | See TC-STU-77-\* | — | — | T0 |
| TC-INF-46-1 | Logged out, open `/legal/privacy-complaint` from the privacy notice, the cookie policy and the app's Settings → Privacy | Form reachable from all three. Wording plain enough for a 16-year-old. Email route also shown. Accessible (A11Y-20) (D58) | W + M + X | T0 |
| TC-INF-46-2 | Submit a complaint | `privacy_complaints` row: status `received`, `ack_due_at` 30 days after `submitted_at`. Confirmation shown and emailed. Appears in the register (TC-ADM-73-1) | I + DB | T0 |
| TC-INF-46-3 | Submit an empty body and a body over 10,000 characters | Both refused with a clear message | DB + W | T1 |
| TC-INF-46-4 | Read `privacy_complaints` as a student, a business owner and a guest through the API | Nothing returned, including the complainant's own row (admins only) | DB | T0 |
| TC-INF-46-5 | Check logs, Sentry and PostHog after TC-INF-46-2 | No complaint text, name or email anywhere | X | T0 |
| TC-INF-47-1 | Referred student whose verification and first-redemption earnings are both past the 14-day hold (`available` or `paid`), no fraud flag. Run `job_partner_referral_decouple` | `referrals.user_id` cleared, `decoupled_at` set, `profiles.partner_id` cleared. Partner's sign-up counts, bonuses and payout records unchanged (D38a) | DB | T0 |
| TC-INF-47-2 | Same, but the first-redemption earning is still `held` | Not decoupled yet | DB | T0 |
| TC-INF-47-3 | Referral with a fraud flag, both earnings settled, signed up 6 months ago | Not decoupled. Decoupled once 12 months after sign-up have passed (`partner.decouple_max_months`) | DB | T0 |
| TC-INF-47-4 | Student signed up 12 months and 1 day ago, never redeemed | Decoupled | DB | T0 |
| TC-INF-47-5 | Student signed up 13 months ago redeems for the first time (before or after decoupling) | **No** second 5p earning created | DB | T0 |
| TC-INF-47-6 | Run the job twice | Second run changes nothing | DB | T1 |
| TC-INF-47-7 | Check the cron schedule | `partner_referral_decouple` scheduled nightly at 04:15 UTC. Heartbeat green | DB + X | T1 |
| TC-INF-48-1 | Earning held for `budget` with `hold_until` 12 months and 1 day ago. Run `job_partner_budget_expiry` | Status `expired_converted`, `converted_at` set. Partner's `priority_noncash_reward = true`. No cash payout created (D39) | DB | T0 · **Deferred** (P1b, scope v2) |
| TC-INF-48-2 | Budget-held earning with `hold_until` 12 months minus 1 day ago | Still `held` | DB | T0 · **Deferred** (P1b, scope v2) |
| TC-INF-48-3 | Earning held for fraud review for over 12 months | Not touched by this job | DB | T0 · **Deferred** (P1b, scope v2) |
| TC-INF-48-4 | Monthly statement after TC-INF-48-1 | Shows whether the city budget is funded, and the converted earnings as non-cash eligibility | I + X | T1 · **Deferred** (P1b, scope v2) |
| TC-INF-48-5 | Run the job twice; check the cron schedule | Second run changes nothing. `partner_budget_expiry` scheduled nightly at 04:30 UTC | DB | T1 · **Deferred** (P1b, scope v2) |

---

## 12. Partner programme (PTR, P1 Must)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-PTR-01-1 | Apply on `/partner/apply` with a code that's already taken | Refused (`code_taken`). With a free code and the 18+ confirmation ticked: application created as `applied` | I + W | T1 |
| TC-PTR-02-1 | Pip accepts partner terms and enters bank details | Consent recorded. Details stored encrypted. **No API path returns them** except the finance export | DB + I | T0 |
| TC-PTR-03-1 | Admin pauses BATHSKI, a student tries the code | Rejected as invalid | DB | T1 |
| TC-PTR-04-1 | Referred student verifies | One 5p earning, held 14 days | DB✓ | T0 |
| TC-PTR-04-2 | Same student's first redemption | Second 5p earning. Not created twice on a second redemption | DB✓ | T0 |
| TC-PTR-04-3 | Student redeems before verifying, then verifies | Both halves created at verification | DB | T0 |
| TC-PTR-04-4 | First redemption undone within the window | Unpaid first-redemption earning cancelled | DB | T0 |
| TC-PTR-04-5 | 100th verified referral | £5 bonus created once. 500th: £20 bonus once | DB | T0 |
| TC-PTR-04-6 | Partner tries to see student names or emails | Only opaque IDs and counts visible | DB✓ | T0 |
| TC-PTR-12-1 | Admin records a non-cash reward (featured event) | Shown on the partner record | W | T2 |
| TC-PTR-13-1 | Month end | Statement email sent to each partner lead with sign-ups, earnings and status | I + X | T1 |
| TC-PTR-14-1 | Apply without ticking "I'm 18 or over" | Form can't be submitted. Calling `svc_partner_apply` directly without the confirmation is refused with the under-18 error code listed in the migrations README error catalogue (D36) | I + W | T0 |
| TC-PTR-14-2 | Insert a `partners` row with `age_18_confirmed = false` as the service role | Refused by the check constraint | DB | T0 |
| TC-PTR-14-3 | Apply as a non-cash partner (society choosing rewards only) without the 18+ confirmation | Refused: 18+ applies to every Partner account, cash or non-cash | I | T0 |
| TC-PTR-14-4 | Open every partner template and kit asset | Prominent "Ad" or "#ad" **at the start** of each post. "Partner of STUCO" on its own is never the only label | X | T0 |
| TC-PTR-14-5 | Check the partner kit and templates for alcohol or other 18+ offers | None included (D60) | X | T0 |
| TC-PTR-15-1 | Pip's earning has been held past 14 days for fraud review. Pip appeals in writing within 14 days | `appeals` row: `appellant_type = partner`, `subject_type = earning`, `reply_due_at` 10 working days later. Acknowledgement sent (D38) | I + DB | T0 |
| TC-PTR-15-2 | Appeal a rejected earning, and separately a suspension (`partner_suspension`) | Both accepted within 14 days | I + DB | T0 |
| TC-PTR-15-3 | Appeal on day 15 after the decision | Refused (window closed; database `within_window` check) | DB + I | T0 |
| TC-PTR-15-4 | Pip reads appeals through the API; another partner reads them | Pip sees only BATHSKI's appeals and outcomes. The other partner sees none | DB | T0 |
| TC-PTR-15-5 | Decision made (TC-ADM-74-5) | Human reviewer recorded. Reasoned written reply sent to the partner lead within 10 working days | W + I | T1 |

---

## 13. Notifications (NTF, built but switched off)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-NTF-01-1 | List notification types in production | Only essential and transactional types enabled. All marketing, business and sponsored types off | DB | T0 |
| TC-NTF-02-1 | Fresh install, use the app for a week of beta | **No push permission prompt** ever shown | X | T0 |
| TC-NTF-03-1 | Search the codebase for direct Resend or Expo Push calls outside `notify` | None (lint rule) | U | T1 |
| TC-NTF-03-2 | Roll back a transaction that queued a message | Nothing sent | DB | T0 |
| TC-NTF-06-1 | Student opts out of marketing email in Settings | Consent record with `granted = false` added | DB | T0 |
| TC-NTF-07-1 | Enable a marketing type on staging, queue one at 23:00 for a user | Deferred to 08:00, not dropped | I | T1 |
| TC-NTF-08-1 | Verification result, case update, reward ready | Each appears in the in-app inbox with the right link | M | T1 |
| TC-NTF-11-1 | On staging with a marketing type on, send 3 in one day | 1 sent, 2 held back with reason `daily_limit` in the log | I | T1 |
| TC-NTF-12-1 | Essential messages while limits are reached | Still sent (essential types skip limits) | I | T0 |
| TC-NTF-19-1 | Turn on the kill switch | Everything except essential messages stops. Login and verification codes still arrive | I | T0 |
| TC-NTF-27-1 | Trigger each essential message (codes, verification, reports, reward ready, receipts, renewal reminders, device revoked) | Each delivered on its listed channels, once | I + X | T1 |
| TC-NTF-39-1 | Check `private.message_log` after the above | Every send and hold-back logged with reason | DB | T1 |
| TC-NTF-40-1 / 41-1 | Change a limit and a type switch in admin | Saved, audited, applied to the next message | DB + W | T1 |
| TC-NTF-EMAIL-1 | Send verification codes to real Bath and Bath Spa addresses, Gmail, Outlook and iCloud | Arrive within 1 minute, not in spam. SPF, DKIM and DMARC pass in the headers | X | T0 |

---

## 14. Integrations (INT, P1 Must)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-INT-01-1 | Create one offer per supported method and check which redemption methods each accepts | Matches rule R1: swipe offers accept swipe and staff scan, scan offers accept scan only, till code offers accept reveals only, online offers accept clicks or code reveals only | DB✓ | T0 |
| TC-INT-01-2 | Try `unique_code_reveal` | Refused (`method_not_supported`, P2) | DB | T1 |
| TC-INT-02-1 | Online code reveal | Code returned, reveal recorded, showing again doesn't count | DB✓ | T1 |

---

## 15. Special cases

Each special case is a group of focused tests on the riskiest behaviour. **All are T0 and block release if they fail.**

### SC-1: Concurrency on the last unit

| TC | Steps | Expected | Layer |
| ----- | ----- | ----- | ----- |
| SC-1-1 | `concurrency_first_n.sh`: 300 parallel redemptions on a 50-item offer | Exactly 50 redemptions, counter 50, status sold out, **no deadlocks** in logs | L |
| SC-1-2 | Same with per-branch quantities (A = 25, B = 25), 150 attempts each | Exactly 25 at each branch | L |
| SC-1-3 | 2 students, offer with 1 left, both swipe at the same instant (two phones) | One confirmation, one "All gone" | X |
| SC-1-4 | Mix: 100 swipes, 50 staff scans, 50 code reveals on one 50-item offer | 50 total, counted across methods | L |
| SC-1-5 | Same student sends 5 parallel redemptions with different idempotency keys on a once-a-day offer | 1 succeeds, 4 refused | L |
| SC-1-6 | Undo one redemption while 20 others are trying for the freed unit | Exactly one gets it | L |
| SC-1-7 | Daily limit of 10, 50 parallel attempts | Exactly 10 | L |
| SC-1-8 | Last Founding Partner place, 5 owners start checkout together | One reservation, four "sold out" | L |

### SC-2: Geofence edges (method A)

Rule (from the SQL, OQ-IMP-05): **Confirmed** if accuracy ≤ 50 m, not mocked and distance ≤ radius + min(accuracy, 20 m). Otherwise **Unconfirmed** if distance ≤ radius + min(accuracy, 200 m), with a null accuracy counted as 200 m. Otherwise **Too far**. Whether an unconfirmed result is accepted (amber label) or refused ("ask staff to scan") depends on the business setting; it never turns into "Too far".

| TC | Location set to | Accuracy | Business allows unconfirmed? | Expected |
| ----- | ----- | ----- | ----- | ----- |
| SC-2-1 | 5 m from branch | 10 m | Either | Confirmed |
| SC-2-2 | 30 m (radius 15) | 10 m | Either | **Too far**: both the confirmed and the unconfirmed limit are 15 + 10 = 25 m. Exact boundaries, including 36 m at 25 m accuracy (**Unconfirmed**, not Too far) and 41 m at 25 m (**Too far**), are SC-2-2a to SC-2-2h in [test plan 4](test-plan-4-nonfunctional-and-release.md) |
| SC-2-3 | 15 m | 60 m (poor) | Yes | Unconfirmed, amber label |
| SC-2-4 | 15 m | 60 m | No | Refused, "ask staff to scan" |
| SC-2-5 | 150 m | 300 m (very poor) | Yes | Unconfirmed (within the 200 m cap) |
| SC-2-6 | 250 m | 300 m | Yes | Too far (beyond the cap) |
| SC-2-7 | 5 m | 10 m, **mocked location** on Android | Yes | Unconfirmed and flagged for fraud review |
| SC-2-8 | Branch radius set to 50 m, standing at 60 m with 10 m accuracy | — | Either | Confirmed |
| SC-2-9 | Branch inside a shopping centre, real phone indoors | Real | Yes | Record the result. If most attempts are unconfirmed, raise the radius or advise method B |
| SC-2-10 | Location permission denied, try to swipe | — | — | Prompt to allow location, or fall back to staff scan |
| SC-2-11 | Till code with "reveal only at branch", outside the radius | — | — | Refused |

Layer: DB (exact boundaries with `svc_geofence_result`), M (mocked GPS), X (real shops). Write SC-2-2a to SC-2-2h as exact boundary tests in pgTAP (`11_stage_c.test.sql`).

### SC-3: Offline QR

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-3-1 | Student phone in airplane mode for 2 hours, open ID QR, staff (online) scan | Valid |
| SC-3-2 | Student offline, opens an Offer QR for a method B offer | Valid. Eligibility checked by the server at scan time |
| SC-3-3 | Offline student whose device was revoked while offline | Scan refused (`account_inactive` or `invalid`) |
| SC-3-4 | Offline student whose verification expired while offline, scanning for a students-only offer | Scan succeeds, but offer shows "verified students only" |
| SC-3-5 | Staff device offline, tries to scan | Clear "No connection" message. Nothing recorded (P1 has no offline scanning) |
| SC-3-6 | Reinstall the student app, then open the ID offline | No QR until online (secret is per install). Message explains |

### SC-4: QR replay and tampering

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-4-1 | Scan a valid token, then scan the same token again within 30 s | Second refused (`replay`) |
| SC-4-2 | Screenshot sent to a friend, friend shows it 2 minutes later | Refused (expired) |
| SC-4-3 | Screenshot used within 30 s **before** the owner uses it | Accepted once (known accepted risk). Owner's own scan then fails. Logged |
| SC-4-4 | Change the offer ID inside an Offer QR | Refused (signature) |
| SC-4-5 | Token signed with another device's secret | Refused |
| SC-4-6 | Backup code: 6 wrong guesses in a minute from one staff device | 6th refused by the rate limit |
| SC-4-7 | Offer QR scanned at a branch where the offer isn't valid | Refused (`not_at_branch`) |

### SC-5: Clock skew

| TC | Phone clock | Expected |
| ----- | ----- | ----- |
| SC-5-1 | +20 s, last sync recorded the offset | Valid (app corrects for it) |
| SC-5-2 | +45 s, no sync since | Valid (±1 window) |
| SC-5-3 | +2 min, offset recorded at sync | App warns "Check your phone's time settings". Token still valid because of the correction |
| SC-5-4 | +2 min, offline since install | Token rejected. Clear message to staff and student |
| SC-5-5 | Timezone set to New York on the student's phone | No effect on tokens (UTC windows) or on offer valid times (branch time zone) |

### SC-6: Device limit

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-6-1 | Verified student: phone 1, phone 2, phone 3 | Phone 1 revoked and signed out, message sent. 2 active (D07) |
| SC-6-2 | Member: 5 devices, then a 6th | Oldest revoked (soft cap) |
| SC-6-3 | Log in again on a revoked phone | Becomes active, now another phone is revoked |
| SC-6-4 | 3rd new account on the same phone within 30 days | Refused (`device_signup_limit`, D06) |
| SC-6-5 | Delete and reinstall the app on iOS, create a new account | Still counted (Keychain survives reinstall) |
| SC-6-6 | Sign out of a device from Settings → Devices | That device signed out immediately |

### SC-7: Cooldowns and frequency

| TC | Offer | Steps | Expected |
| ----- | ----- | ----- | ----- |
| SC-7-1 | Unlimited, cooldown 5 min | Redeem, wait 4:59, try; wait 5:01, try | Refused, then accepted |
| SC-7-2 | Once a day | Redeem at 23:55, try at 00:05 (branch time) | Accepted (new local day) |
| SC-7-3 | Once a week | Redeem Monday 10:00, try Sunday, then next Monday 10:01 | Refused, then accepted |
| SC-7-4 | First visit | Redeem at Branch A, try at Branch B | Refused |
| SC-7-5 | Once a day, with an undo of today's redemption | Try again after undo | Accepted |
| SC-7-6 | Till code once a day | Reveal, reveal again, next day reveal | Counted, not counted, counted |

### SC-8: Branch limits

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-8-1 | Branch A daily 2, overall daily 3: 2 at A, 1 at B, 1 at B | 4th refused at whole-offer level |
| SC-8-2 | Branch A total 5 reached | "All gone" at A only. B unaffected |
| SC-8-3 | Owner raises A's total to 10 | A reopens |
| SC-8-4 | Daily counters around midnight in the branch's time zone | Reset at local midnight |
| SC-8-5 | Branch deactivated while an offer is live there | Offer no longer redeemable at that branch |

### SC-9: Multi-stamp

| TC | Card needs | Has | Staff add | Expected |
| ----- | ----- | ----- | ----- | ----- |
| SC-9-1 | 10 | 0 | +3 | 3/10 |
| SC-9-2 | 5 | 4 | +3 | Card 1 reward ready (5/5), card 2 at 2/5 |
| SC-9-3 | 5 | 5 (reward ready, not redeemed) | +2 | New active card at 2/5. Reward still claimable |
| SC-9-4 | 5 | 0 | +3, daily limit 2 | Refused (`daily_limit`) |
| SC-9-5 | Any | Any | +1 at a branch not covered by the card | Refused (`not_at_branch`) |
| SC-9-6 | Students-only card, member scanned | — | +1 | Refused (`tier_locked`) |
| SC-9-7 | Any | Any | Same action ID sent twice | Added once |

### SC-10: Undo windows

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-10-1 | Window 2 min: undo at 1:59 and at 2:01 | Accepted, then refused |
| SC-10-2 | Window set to 30 min by owner | Undo at 29 min accepted |
| SC-10-3 | Window 0 | Staff can't undo. Owner or manager uses manual correction |
| SC-10-4 | Undo a +3 that created an overflow card | Overflow card removed, first card back to its earlier count |
| SC-10-5 | Undo after the reward was redeemed | Refused |
| SC-10-6 | Undo an older action when a newer one exists | Refused (C18) |
| SC-10-7 | Undo a first-ever redemption of a referred student | Partner's unpaid half cancelled |

### SC-11: Role permissions matrix

Run as one automated pgTAP file (extends `02_rls.test.sql`) plus one manual pass in the apps.

| Action | Guest | Member | Verified | Owner | Manager (A) | Staff (A) | Admin aal1 | Moderator aal2 | Partner |
| ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- |
| Read public offers | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Redeem students-only offer | ❌ | ❌ | ✅ | — | — | — | — | — | — |
| Read own redemptions | — | ✅ | ✅ | — | — | — | — | — | — |
| Read Branch A redemptions | ❌ | ❌ | ❌ | ✅ | ✅ | Own device only | ❌ | ✅ | ❌ |
| Read Branch B redemptions | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Edit brand profile | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ (via edit function) | ❌ |
| Edit Branch A hours | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ | ✅ | ❌ |
| Edit Branch A address | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Create offer for A / for A+B | ❌ | ❌ | ❌ | ✅ / ✅ | ✅ / ❌ | ❌ | ❌ | — | ❌ |
| Add stamps at A | ❌ | ❌ | ❌ | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ |
| Change plan | ❌ | ❌ | ❌ | ❌ (Stripe only) | ❌ | ❌ | ❌ | ❌ | ❌ |
| Link a staff device to A | ❌ | ❌ | ❌ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Invite manager | ❌ | ❌ | ❌ | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Moderate offers | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Change settings | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ (super admin only) | ❌ |
| Read partner earnings | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ | Own only |

Add: **revoked staff device** (everything ❌) and **removed manager with an unexpired token** (everything ❌).

### SC-12: Stripe webhooks

Use the Stripe CLI (`stripe trigger`, `stripe events resend`) against staging.

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-12-1 | Webhook with a bad signature | 400. Nothing changes |
| SC-12-2 | Same `checkout.session.completed` sent 3 times | Plan applied once (event stored once) |
| SC-12-3 | `invoice.paid` arrives **before** `checkout.session.completed` | Both processed correctly in the end (handlers re-fetch from Stripe) |
| SC-12-4 | Webhook handler throws mid-way | Stripe retries. Second attempt succeeds. No double effects |
| SC-12-5 | `invoice.payment_failed` | Subscription past due. Owner notified once per day, not per retry |
| SC-12-6 | `customer.subscription.deleted` | Business on Free. Extra offers paused (not deleted). Cards frozen |
| SC-12-7 | `customer.subscription.updated` removing the Loyalty item | Loyalty off, cards frozen. Adding it back restores them |
| SC-12-8 | `charge.dispute.created` | Flagged for finance in the audit log |
| SC-12-9 | Webhook for an unknown business ID | Logged as an error, 200 returned so Stripe doesn't retry forever, alert sent |
| SC-12-10 | Nightly reconciliation (G5) with a deliberate mismatch | Mismatch reported |

### SC-13: Renewal and conversion

**Deferred** (P1b, scope v2): renewal and conversion (BP-101, Flow 24) and the Student Guarantee automation (ADM-47) are P1b. Run these cases before the first renewals in September 2028; at launch the Guarantee is calculated by hand.

Use **Stripe test clocks** to move a Founding Partner subscription through its first year.

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-13-1 | Move to 30 days before renewal | Reminder email and inbox, showing the new price (Pro £129 × 0.7 + Loyalty £70 × 0.7 if on) |
| SC-13-2 | Move to 7 days before | Second reminder. Not sent twice |
| SC-13-3 | Owner keeps Loyalty on, clock passes renewal | Invoice for Pro + Loyalty at 30% off. Plan `pro`, Loyalty on |
| SC-13-4 | Owner switched Loyalty off before renewal | Invoice for Pro only at 30% off. Cards frozen |
| SC-13-5 | 2 extra locations | Extra locations at £79 × 0.7 each |
| SC-13-6 | Owner chose Free before renewal | No invoice. Plan Free at period end. Offers above the limit paused. 30% discount ends permanently (`discount_pct` 0, D30) |
| SC-13-7 | Renewal payment fails, card updated on day 5 | Payment recovered, plan stays Pro |
| SC-13-8 | Payment never recovered (past the 14-day retry period) | Free plan, offers paused, cards frozen. Restoring within 12 months brings stamps back. 30% discount ends permanently and isn't restored on re-subscribing (D30) |
| SC-13-9 | Student Guarantee applied in year 1 | Renewal date moved 6 months later. Reminders follow the new date (G6) |
| SC-13-10 | After renewal, check reminders reset | Next year's 30 and 7-day reminders will fire again |

### SC-14: Data deletion

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-14-1 | Sam requests deletion | Status pending deletion. Can't redeem, profile hidden, signed out |
| SC-14-2 | Sam logs in on day 6 | Deletion cancelled, account back |
| SC-14-3 | Request again, move time past day 7, run the finalise job | Auth user, profile, devices, verifications, favourites, inbox deleted. Redemptions and punch cards kept with **no link to Sam**. Report comments blanked. Report photos deleted from storage. Deletion ledger entry added |
| SC-14-4 | Check PostHog and Sentry for Sam's analytics ID after deletion | Person deleted in PostHog. Nothing identifiable in Sentry |
| SC-14-5 | Business stats before and after | Redemption totals unchanged. Unique student counts may drop by one |
| SC-14-6 | Restore a backup taken before deletion into staging, run the ledger check | Sam's ID returned for re-deletion. Re-delete it |
| SC-14-7 | Account inactive for 24 months (adjust dates) | Warning email. Logs in → cleared. Doesn't log in for 30 days → deleted |
| SC-14-8 | Business closed, 31 days later (G1) | Owner's and managers' personal data deleted unless they're also students, admins or partners |
| SC-14-9 | Redemption older than 36 months | Anonymised (no user, no code, no distance) |
| SC-14-10 | Closed case older than 24 months | Deleted after its photos are gone |
| SC-14-11 | Olive is the only owner of Test Café (not closed) and requests account deletion (`svc_request_account_deletion`, `svc_prepare_account_deletion`) | Refused with `last_owner` and the hint "Transfer ownership or close the business first". Nothing marked for deletion |
| SC-14-12 | Test Café has a second owner with an accepted, non-removed membership. Olive requests deletion | Allowed |
| SC-14-13 | The only other owner row is removed (`removed_at` set) or an unaccepted invite (`user_id` null) | Still refused (`last_owner`) |
| SC-14-14 | Olive's business is already closed (`deleted_at` set) | Deletion allowed |
| SC-14-15 | Olive's deletion is pending, then she becomes the last owner (co-owner removed). Move past day 7 and run `job_account_deletion_finalise` | Olive **skipped**, not deleted, and the job doesn't fail. Other pending users in the same run are deleted. After she closes the business, the next run deletes her |

### SC-15: Feature flags and phase boundaries

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-15-1 | Production flags before launch | All P1b and P2 flags off (list in the Analytics Event Dictionary §7) |
| SC-15-2 | Turn `events_tab` on in staging only | Events tab appears in staging, still "Coming soon" in production |
| SC-15-3 | PostHog unreachable (block the domain) | Apps fall back to safe defaults (everything optional off). Server-side flags read from `public.feature_flags` |

### SC-16: Time zones and daylight saving (G8)

| TC | Steps | Expected |
| ----- | ----- | ----- |
| SC-16-1 | Offer valid 14:00–17:00, test on the last Sunday of October and March (move device and server clocks in staging) | Valid times follow UK local time on both days |
| SC-16-2 | Daily limit across the night clocks change | Counter resets once at local midnight |
| SC-16-3 | Renewal reminders and cron jobs in winter | Run one hour earlier in local time. Acceptable for P1. No missed runs |
