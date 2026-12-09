# Bath Lite scope — v2

> **Status: Agreed (v2, 2026-12-08).** Written from §1 of the [founder decisions of 2026-12-08](../decisions/2026-12-08-founder-decisions.md), which win over earlier specs, PRQ text and open-question proposals where they conflict. This page is the **only scope authority for P1** (the scope gate, Rule 0 in `CLAUDE.md`). It replaces v1, the draft derived from the user flows, the feature-specification phase labels and the test plan (OQ-SCOPE-01 and OQ-MISS-04, closed).
>
> PRQ version: **v11.3** (424 rows, [../prq/README.md](../prq/README.md)). Decisions: D01–D82 + D38a ([../decisions/product-decisions.md](../decisions/product-decisions.md)). Engineering decisions behind Stage G: [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md).

## Rule

- **IN** = built and tested for the Bath launch.
- **P1b** = built after launch. It may have schema stubs, but its feature flag defaults **OFF** and it never appears in production UI. A manual workaround covers it at launch.
- **OUT** = not in P1.
- **Time-box:** anything not working **6 weeks before beta** moves to P1b with its flag off.
- The old "fixed-budget build" boundary no longer applies: the founder builds with AI, so scope is limited by **time and risk** (OQ-SCOPE-02, closed).

Build the money-and-trust core first: auth, offers, redemption methods, punch cards, moderation, Founding Partner checkout. Never build P2 or P3 features, and never add a feature that is not in the PRQ without asking.

## What changed from v1

### Moved into launch (IN)

| Item | PRQ / Flow |
| --- | --- |
| Manager role (owner, manager, staff); manager invite kind; `team-remove` | BP-24, 25, 78, 81 · Flow 19 |
| Pause / resume / end offers in the Business app (owner: any branch; manager: own branches; staff: never) | BA-20 |
| Issues inbox in the Business app | BA-22 · Flow 20 |
| My reports list (student) | STU-60 |
| Case deadline reminders (24 h / 44 h / escalate at 48 h) running at launch | BP-45 |
| Waitlist and suggest a business in the app, with an explicit opt-in for the launch email | STU-36, 37 · ADM-29, 33 · Flow 27 |
| Per-branch limits (total and daily) | BP-32 (supersedes "per-branch limits LATER" in Flow 17) |
| Restore an earlier version | ADM-07 |
| "Appeal this decision" link for businesses (D47) | BP-104 |
| Staff training mode (test QR, never counted) | BA-18 |
| First-run tips, app rating prompt | STU-69, 70 |
| Business and partner analytics opt-in | BA-32 (new) |
| Error catalogue, `_shared/` harness, health endpoint | INF-49 (new) |
| Locked-out owner recovery runbook and admin action | ADM-76 (new) |

### Moved out of launch (P1b, manual at launch)

| Item | PRQ | Launch workaround |
| --- | --- | --- |
| Acting owner, join brand, owner handover | BP-96, 97, 98 · ADM-72 · OQ-GAP-14, 57 | The founder creates businesses and sends claim invites (Flow 14) |
| Move / merge branches | ADM-70 · Flow 22 | The admin deactivates the duplicate branch and recreates it under the right business; the history loss is accepted. **No manual SQL merges in production** |
| Mid-term billing for added locations and Loyalty | BP-100 (billing part), BP-106 | The admin changes the plan (ADM-41) and invoices by hand in Stripe. The Loyalty switch still freezes and unfreezes cards at launch. The Year 1 extra-location charge already built in `billing-sync` is not reverted (OQ-SCOPE-24) |
| Delayed-launch refund tool | ADM-75 · BP-105 | The founder refunds from the Stripe dashboard and logs it, under the same window rule (D28) |
| Budget-queue expiry job | INF-48 | Nothing can expire until about 12.5 months after launch. The job is already scheduled (OQ-SCOPE-23) |
| Student Guarantee automation | ADM-47 | Calculated by hand at the Guarantee Date. The `guarantee_check` job is already scheduled (OQ-SCOPE-23) |
| ADM-74 appeals admin screen | ADM-74 | Email workflow with a written checklist in `audit_log` (D47) |

### Stays IN (unchanged)

Flows 1, 2, 3, 5–11, 12, 14, 15, 16, 17 (simplified), 18, 21, **23 (Checkout Session + `fp_reservations`, as built in Stage F — never a static Payment Link)**, 25 (CSV statements) and 26.

All v3.1 legal items: consent records and the analytics opt-in (STU-83), the cookie banner (INF-17), the privacy complaints form and log (INF-46, ADM-73), the referral decoupling job (INF-47), the last-owner deletion block (INF-20), the "not reserved" and affiliate labels (STU-84), the 30-day reward honour period (STU-52, STU-53, BA-13), and the partner 18+ gate and "#ad" (PTR-14).

### Stays P1b or OUT (unchanged)

- **P1b:** yearly re-check and Alumni (Flow 4); Events; the partner dashboard; renewal and conversion automation (Flow 24, which must be live before September 2028); drafts and copying; manager permission switches (BP-79); owner approval of manager content (BP-80); self-service data export; `ownership-transfer`, `billing-choose-free`, `billing-resume`, `stripe-portal`, `admin-refund-delayed-launch`, `svc_redemption_replay`; the chain hint at sign-up.
- **OUT:** push and business notifications, the weekly email, Boost, the brand console and API, unique codes, barcodes, student ID photo verification, international markets.

## Flow-level scope

| # | Flow | Spec / PRQ | Scope | Launch note or workaround |
| --- | --- | --- | --- | --- |
| 1 | Student sign-up | F01 · STU-05, STU-83 | IN | Unticked app analytics opt-in at "About you" (D59). The partner link passes `?ref={code}` straight into sign-up with no cookie (D57). An invalid code never blocks sign-up; a code can be added once within 7 days if none is recorded, never changed (D38a) |
| 2 | "I've started studying" | F02 | IN | — |
| 3 | University email verification (incl. unknown domain) | F02 | IN | — |
| 4 | Yearly re-check and Alumni | F02 · STU-17, 18 | P1b | First verifications expire in September 2028 |
| 5 | Discovery: feed → deal → redeem | F03, F04, F16 · STU-84 | IN | D61 live-count copy and the affiliate disclosure are IN |
| 6 | Method A: swipe | F05 | IN | Offers set to `swipe` or `both` (D11) |
| 7 | Method B: staff scan | F05, F11 | IN | Offers set to `staff_scan` or `both`: ID QR, Offer QR or typed member code (D10, D11). A `staff_scan` offer refuses a swipe (`swipe_not_allowed`) |
| 8 | Method C: till code reveal | F05 | IN | Offers set to `code` |
| 9 | First-visit and limited offer sold-out paths | F06 · STU-84 | IN | "Live count — not reserved; first N to redeem in store" next to every limited count (D61) |
| 10 | Scheduled offer countdown | F06 · STU-84 | IN | The same D61 line next to the countdown of a limited offer |
| 11 | Punch card stamp and reward | F07 · BA-13 | IN | Frozen "Reward ready" cards are honoured until `reward_grace_until` (D31) |
| 12 | Report: "Store wouldn't accept this" | F08 · STU-60 | IN | Includes the My reports list (moved IN) |
| 13 | Business sign-up wizard | F09, F37 · BP-96, 97, 98, ADM-72 | IN owner path · P1b acting owner and join brand | Workaround: the founder creates these businesses and sends a claim invite (Flow 14). Business marketing opt-out (BP-103) is IN |
| 14 | Claim invite (profile set up by STUCO) | F09 · BP-13, ADM-26 | IN | Link `stuco.app/business/claim/{token}`; `business.stuco.app` short links redirect. Channel recorded; a `whatsapp_link` claim may use another email and is flagged for the ADM-27 ownership check (D64). Workaround for flows 13 and 22 |
| 15 | Staff device linking | F11 | IN | Owners, and managers for their own branches (D63) |
| 16 | Quick Create | F36 | IN | Managers create content for their own branches (BP-78) |
| 17 | Full offer form ("More options") | F10 · BP-27, BP-32 | IN (simplified) | Per-branch limits, total and daily, are IN (BP-32). Method field per D11. Drafts, copying and scheduling stay P1b (BP-37) |
| 18 | Live edit → changes pending | F10 | IN | — |
| 19 | Manager vs owner permissions | F18 · BP-24, 25, 78, 81 | IN | Owner, manager and staff at launch, with the manager invite and `team-remove` (D63). Staff mode is scan only. BP-79 and BP-80 stay P1b. The v1 conflict between the flow index and Batch 2 is settled (OQ-SCOPE-03, closed) |
| 20 | Issues inbox reply | F08 · BA-22 · BP-45 · BP-104 · ADM-74 | IN (portal and app) · P1b ADM-74 screen | Deadline reminders run at launch (BP-45). Appeals through the "Appeal this decision" link; the founder is emailed and reviews against the D47 checklist; second reviewer for permanent bans and partner earning rejections over £20. Strike automation (ADM-22) stays P1b: the founder applies strikes by hand |
| 21 | Admin moderation (approve with edits, request changes, reject) | F12 · ADM-07 | IN | Includes restoring an earlier version (moved IN) |
| 22 | Admin move or merge a branch | F37 · ADM-70 | P1b | The admin deactivates the duplicate and recreates it under the right business; history loss accepted; no manual SQL merges in production. D67 sets the Founding Partner rule for the P1b design |
| 23 | Founding Partner checkout | F13 · BP-57 · BP-105 · ADM-75 · ADM-47 | IN · P1b refund tool and Guarantee automation | `stripe-checkout` reserves a place in `fp_reservations` under the city lock and opens a Stripe **Checkout Session** (API Part 3 §10.1), as built in Stage F; Year 1 is a one-off payment anchored to `cities.launch_at` with a renewal Subscription Schedule (D28). Delayed-launch refunds: window from `published_launch_at_purchase` + 60 days to `cities.launch_at` + 14 days, refunded by the founder from Stripe at launch (D28). Student Guarantee calculated by hand at the Guarantee Date (D29) |
| 24 | Renewal and Loyalty toggle | F24 · BP-100, BP-101, BP-106 | P1b · IN Loyalty switch | The Loyalty switch freezes and unfreezes cards at launch (BP-100, D31). Renewal (BP-101) must be live before September 2028. Mid-term billing (BP-106, the billing part of BP-100) is manual at launch (OQ-SCOPE-24) |
| 25 | Partner apply → earnings → payout | F14 · PTR-14, 15 · INF-47, 48 | IN (CSV statements) | Application with 18+ confirmation, codes, earning rules, partner appeals (D38, D47), the referral decoupling job (INF-47) and the monthly CSV statement. Budget-queue expiry (INF-48) and the partner dashboard are P1b |
| 26 | Account deletion | F21, F30 · PTR-16 | IN | "Download your data" is admin-run on request; self-service export is P1b. Last-owner block (`last_owner`) IN. Partner-only accounts are deleted by hand from an email request (D79); self-service partner deletion is P1b |
| 27 | Waitlist and suggest a business | F29 · STU-36, 37 · ADM-29, 33 | IN | In the app, with an explicit unticked launch-email opt-in logged in `consent_records` (OQ-LEG-09, OQ-GAP-18), and an optional unticked general-updates opt-in (OQ-GAP-115). `waitlist-join` is built in Stage G |

## PRQ row scope

Every PRQ v11.1 row whose phase is P1, P1b or split across P1 and a later phase. Rows in P2, P3 or P4 (and the three rows with phase "—") are **OUT**. "IN · P1b part" and "IN · OUT part" rows are in the launch build except for the part named in the note. Status is unchanged by this scope: see the CSVs and [../prq/README.md](../prq/README.md).

Totals: **278 IN**, **2 IN with a P1b part**, **4 IN with an OUT part**, **53 P1b**.

### Student app (STU)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| STU-01 | Short sign-up flow | Must | P1 | **IN** |  |
| STU-02 | Email login with a one-time code | Must | P1 | **IN** |  |
| STU-03 | Code security | Must | P1 | **IN** |  |
| STU-04 | Name and date of birth | Must | P1 | **IN** |  |
| STU-05 | Referral code | Must | P1 | **IN** | Invalid code never blocks sign-up; add once within 7 days if none recorded (D38a, `referral-attach` Stage G) |
| STU-06 | Location permission screen | Must | P1 | **IN** |  |
| STU-07 | Terms, marketing and analytics opt-in | Must | P1 | **IN** |  |
| STU-08 | Choose interests | Should | P1b | **P1b** |  |
| STU-09 | Stay logged in, log out | Must | P1 | **IN** |  |
| STU-10 | Tiers | Must | P1 | **IN** |  |
| STU-11 | Verify with a university email | Must | P1 | **IN** |  |
| STU-12 | Request an unknown university domain | Should | P1 | **IN** |  |
| STU-15 | Verification expiry | Must | P1 | **IN** |  |
| STU-17 | Yearly re-check | Must | P1b | **P1b** | Flow 4; first expiries September 2028 |
| STU-18 | Graduation flow | Must | P1b | **P1b** | Flow 4 (Alumni) |
| STU-19 | Backup personal email | Must | P1 | **IN** |  |
| STU-20 | Hometown question | Must | P1b | **P1b** |  |
| STU-21 | Change login email | Should | P1b | **P1b** |  |
| STU-22 | Delete account | Must | P1 | **IN** |  |
| STU-23 | Location fallback | Must | P1 | **IN** |  |
| STU-24 | Browse as a guest | Must | P1 | **IN** |  |
| STU-25 | Browse nearby | Must | P1 | **IN** |  |
| STU-26 | Search | Must | P1 | **IN** |  |
| STU-27 | Map | Must | P1 | **IN** |  |
| STU-28 | Filters | Must | P1 | **IN** |  |
| STU-29 | Open now | Must | P1 | **IN** |  |
| STU-30 | Offers shown by tier | Must | P1 | **IN** |  |
| STU-31 | Ranking | Should | P1 | **IN** |  |
| STU-32 | Discover rows | Must | P1 | **IN** |  |
| STU-34 | 18+ offers | Must | P1 | **IN** |  |
| STU-36 | Waitlist | Should | P1 | **IN** | Moved IN: in-app waitlist with explicit unticked launch-email opt-in (Flow 27) |
| STU-37 | Suggest a business | Should | P1 | **IN** | Moved IN: in-app suggest a business (Flow 27) |
| STU-38 | Brands & Online | Must | P1 | **IN** |  |
| STU-39 | Deal page | Must | P1 | **IN** |  |
| STU-40 | Brand page, or combined page for one location | Must | P1 | **IN** |  |
| STU-41 | Favourites | Should | P1 | **IN** |  |
| STU-42 | Follow | Should | P1 | **IN** |  |
| STU-43 | "Online" badge | Should | P1 | **IN** |  |
| STU-44 | Share | Should | P1 | **IN** |  |
| STU-45 | First-visit offers | Must | P1 | **IN** |  |
| STU-46 | Limited quantity (first N to redeem) | Must | P1 | **IN** |  |
| STU-47 | Digital ID (ID QR) | Must | P1 | **IN** |  |
| STU-48 | ID works offline | Should | P1 | **IN** |  |
| STU-49 | In-store redemption | Must | P1 | **IN** | Uses the offer's method: swipe / staff_scan / both / code (D11) |
| STU-50 | Till codes and barcodes | Must | P1 / P2 | **IN · OUT part** | Till code IN; unique codes and barcodes OUT (P2) |
| STU-51 | Confirmation screen | Must | P1 | **IN** |  |
| STU-52 | Punch card wallet | Must | P1 | **IN** | v3.1 legal item; 30-day reward honour period (D31) |
| STU-53 | Claim a punch card reward | Must | P1 | **IN** | v3.1 legal item; 30-day reward honour period (D31) |
| STU-55 | History | Should | P1 | **IN** |  |
| STU-56 | Quick feedback | Should | P1b | **P1b** |  |
| STU-58 | Report an issue | Must | P1 | **IN** |  |
| STU-59 | "Store wouldn't accept this" | Must | P1 | **IN** |  |
| STU-60 | My reports | Must | P1 | **IN** | Moved IN: My reports list (Flow 12) |
| STU-61 | Help centre | Should | P1 | **IN** |  |
| STU-62 | Contact support | Should | P1 | **IN** |  |
| STU-63 | Events tab | Must | P1b | **P1b** | Events |
| STU-64 | Event page | Must | P1b | **P1b** | Events |
| STU-65 | Bottom menu | Must | P1 | **IN** |  |
| STU-66 | Settings | Must | P1 | **IN** |  |
| STU-67 | About page | Could | P1 | **IN** |  |
| STU-68 | Link to business sign-up | Should | P1 | **IN** |  |
| STU-69 | App store rating prompt | Could | P1 | **IN** | Moved IN (was P1b) |
| STU-70 | First-run tips | Could | P1 | **IN** | Moved IN (was P1b) |
| STU-71 | Branch page | Must | P1 | **IN** |  |
| STU-72 | "You're here" card | Must | P1 | **IN** |  |
| STU-73 | Follow one branch or all | Should | P1 | **IN** |  |
| STU-76 | Scheduled offer countdown | Must | P1 | **IN** |  |
| STU-77 | Sign in with Apple and Google | Must | P1 | **IN** |  |
| STU-78 | "Are you a student?" step | Must | P1 | **IN** |  |
| STU-79 | "I've started studying" | Must | P1 | **IN** |  |
| STU-80 | Offer QR | Must | P1 | **IN** |  |
| STU-81 | ID as proof of student status | Should | P1 | **IN** |  |
| STU-82 | Max 2 devices per verified account | Must | P1 | **IN** |  |
| STU-83 | In-app analytics opt-in control | Must | P1 | **IN** | v3.1 legal item; consent records + analytics opt-in |
| STU-84 | Consumer law & affiliate disclosures | Must | P1 | **IN** | v3.1 legal item; "not reserved" and affiliate labels (D61) |

### Business portal (BP)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| BP-01 | Business landing page | Must | P1 | **IN** |  |
| BP-02 | Brand enquiry form | Should | P1 | **IN** |  |
| BP-03 | Guidelines | Must | P1 | **IN** |  |
| BP-04 | Business terms | Must | P1 | **IN** |  |
| BP-05 | Sign-up wizard | Must | P1 | **IN** |  |
| BP-06 | Find on Google Maps | Must | P1 | **IN** |  |
| BP-07 | Enter details by hand | Must | P1 | **IN** |  |
| BP-08 | Account details | Must | P1 | **IN** |  |
| BP-09 | Confirm email | Must | P1 | **IN** |  |
| BP-10 | Business type | Should | P1 | **IN** |  |
| BP-11 | First offer with Quick Create | Must | P1 | **IN** |  |
| BP-12 | Duplicate detection | Must | P1 | **IN** |  |
| BP-13 | Claim a profile STUCO created | Must | P1 | **IN** | Claim invites are the launch workaround for acting owner and join brand (Flow 14, D64) |
| BP-14 | Go-live checklist | Must | P1 | **IN** |  |
| BP-15 | Log in and reset password | Must | P1 | **IN** |  |
| BP-16 | Each business sees only its own data | Must | P1 | **IN** |  |
| BP-17 | Profile filled in from Google | Must | P1 | **IN** |  |
| BP-18 | Brand profile editor | Must | P1 | **IN** |  |
| BP-19 | Business details | Must | P1 | **IN** |  |
| BP-20 | Preview and edit in place | Could | P1b | **P1b** |  |
| BP-21 | Manage branches | Must | P1 | **IN** | Edit and deactivate through `branch-set-status` (Stage G) |
| BP-22 | Business email preferences | Could | P1b | **P1b** |  |
| BP-23 | Close the account | Must | P1 | **IN** |  |
| BP-24 | Roles and which tool each uses | Must | P1 | **IN** | Moved IN: owner, manager, staff (D63) |
| BP-25 | Invite managers | Must | P1 | **IN** | Moved IN: manager invite kind (Stage G) |
| BP-26 | Content types | Must | P1 | **IN** |  |
| BP-27 | How staff check it | Must | P1 | **IN** | swipe / staff_scan / both (default) / code (D11) |
| BP-28 | Audience | Must | P1 | **IN** |  |
| BP-29 | Dates | Must | P1 | **IN** |  |
| BP-30 | Valid days and times | Must | P1 | **IN** |  |
| BP-31 | How often per person | Must | P1 | **IN** |  |
| BP-32 | Overall and per-branch limits | Must | P1 | **IN** | Moved IN: per-branch total and daily limits (supersedes "per-branch limits LATER" in Flow 17) |
| BP-33 | Event form | Must | P1b | **P1b** |  |
| BP-34 | Punch card builder | Must | P1 | **IN** |  |
| BP-35 | "First visit only" setting | Must | P1 | **IN** |  |
| BP-36 | Scheduled start | Must | P1 | **IN** |  |
| BP-37 | Drafts, copying, scheduling | Should | P1b | **P1b** | Drafts and copying |
| BP-38 | Statuses | Must | P1 | **IN** |  |
| BP-39 | Editing a live offer | Must | P1 | **IN** |  |
| BP-40 | Notice when STUCO edits | Must | P1 | **IN** |  |
| BP-41 | Till code (barcode in P2) | Must | P1 / P2 | **IN · OUT part** | Till code IN; barcodes OUT (P2) |
| BP-43 | Fix and resubmit | Must | P1 | **IN** |  |
| BP-44 | Issues inbox | Must | P1 | **IN** |  |
| BP-45 | 48-hour reply deadline | Must | P1 | **IN** | Moved IN: 24 h / 44 h reminders, escalation at 48 h, running at launch |
| BP-46 | Quality standing | Should | P1b | **P1b** |  |
| BP-49 | Dashboard | Must | P1 | **IN** | People-counts under 10 hidden; totals always shown (D68) |
| BP-50 | Punch card analytics | Must | P1 | **IN** |  |
| BP-51 | Limited and first-visit analytics | Should | P1 | **IN** |  |
| BP-52 | Feedback | Should | P1b | **P1b** |  |
| BP-55 | Free and Founding Partner plans | Must | P1 | **IN** |  |
| BP-56 | City launch page | Must | P1 | **IN** |  |
| BP-57 | Founding Partner checkout | Must | P1 | **IN** | Stripe Checkout Session + `fp_reservations`, as built in Stage F (Flow 23; never a static Payment Link) |
| BP-58 | Student Guarantee tracker | Should | P1 | **IN** | HESA figure per D29 |
| BP-60 | Card and digital wallet payments | Must | P1 | **IN** |  |
| BP-63 | Subscription status | Must | P1b | **P1b** |  |
| BP-64 | Manage and cancel | Must | P1b | **P1b** | `stripe-portal` |
| BP-65 | Content over the plan limit | Must | P1 | **IN** |  |
| BP-66 | Invoices | Must | P1 | **IN** |  |
| BP-67 | Failed payments | Must | P1b | **P1b** |  |
| BP-69 | Founding Partner badge and lifetime discount | Must | P1 | **IN** |  |
| BP-72 | Help centre | Must | P1 | **IN** |  |
| BP-73 | Video guides | Should | P1b | **P1b** |  |
| BP-74 | Help links in the app and portal | Should | P1b | **P1b** |  |
| BP-75 | Support form | Must | P1 | **IN** |  |
| BP-76 | WhatsApp | Should | P1 | **IN** |  |
| BP-77 | Marketing kit | Must | P1 | **IN** |  |
| BP-78 | Managers create content for their branches | Must | P1 | **IN** | Moved IN: managers create content for their branches |
| BP-79 | Manager permission switches | Should | P1b | **P1b** | Manager permission switches |
| BP-80 | Owner approval of manager content | Should | P1b | **P1b** | Owner approval of manager content (D35) |
| BP-81 | Created by and edited by | Must | P1 | **IN** | Moved IN |
| BP-82 | Manager's branch view | Should | P1b | **P1b** |  |
| BP-83 | Transfer ownership | Should | P1b | **P1b** | `ownership-transfer` |
| BP-86 | Weekly performance email | Should | P1b | **P1b** |  |
| BP-87 | Business and branch structure | Must | P1 | **IN** |  |
| BP-88 | Branch profile fields | Must | P1 | **IN** |  |
| BP-89 | Quick Create | Must | P1 | **IN** |  |
| BP-90 | Defaults and "More options" | Must | P1 | **IN** |  |
| BP-91 | Reuse and copy to other branches | Should | P1 | **IN** |  |
| BP-92 | Limited quantity (first N to redeem) | Must | P1 | **IN** |  |
| BP-94 | Punch card defaults | Must | P1 | **IN** |  |
| BP-95 | Manual stamp corrections | Should | P1 | **IN** |  |
| BP-96 | Acting-owner sign-up | Must | P1b | **P1b** | Moved OUT. Launch: founder creates the business and sends a claim invite (Flow 14) |
| BP-97 | Request to join a brand | Must | P1b | **P1b** | Moved OUT. Launch: founder creates the branch and sends a claim invite (Flow 14) |
| BP-98 | Invite the owner and hand over | Must | P1b | **P1b** | Moved OUT. Launch: founder sends a claim invite to the real owner (Flow 14) |
| BP-99 | Default check method and sharing warning | Must | P1 | **IN** | "Both" is the recommended default; staff_scan suggested for high-value offers (D11) |
| BP-100 | Loyalty switch | Must | P1 | **IN · P1b part** | Switch freezes and unfreezes cards at launch (IN); Pro / mid-term billing part P1b |
| BP-101 | Founding Partner renewal and conversion | Must | P1b | **P1b** | Flow 24; must be live before September 2028 |
| BP-102 | Google and Apple login for businesses | Must | P1 | **IN** |  |
| BP-103 | Marketing opt-out | Must | P1 | **IN** |  |
| BP-104 | Appeal a decision | Must | P1 | **IN** | Moved IN: appeal link on upheld cases, strikes and auto-pauses; D47 email workflow |
| BP-105 | Delayed-launch refund request | Must | P1b | **P1b** | Moved OUT. Launch: founder refunds from the Stripe dashboard under the D28 window and logs it |
| BP-106 | Mid-term location changes | Must | P1b | **P1b** | Moved OUT. Launch: admin changes plan (ADM-41) and invoices by hand. Status stays In Progress: the Stage F Year 1 charge in `billing-sync` is not reverted (OQ-SCOPE-24) |

### Business app (BA)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| BA-01 | Owner and manager login | Must | P1 | **IN** |  |
| BA-02 | Staff join by QR code | Must | P1 | **IN** |  |
| BA-03 | Manage devices | Must | P1 | **IN** |  |
| BA-05 | Staff mode | Must | P1 | **IN** | Scan only: scan, stamp, today's activity, training mode, help (D63) |
| BA-06 | Branch switcher | Should | P1 | **IN** |  |
| BA-07 | Scan offer QR and ID QR | Must | P1 | **IN** | Includes the typed member code (D10) |
| BA-08 | Check the code is genuine | Must | P1 | **IN** |  |
| BA-09 | Show who it is | Must | P1 | **IN** |  |
| BA-10 | Choose what to redeem (ID QR) | Must | P1 | **IN** |  |
| BA-11 | Record the redemption | Must | P1 | **IN** |  |
| BA-12 | Add stamps | Must | P1 | **IN** |  |
| BA-13 | Redeem a reward | Must | P1 | **IN** |  |
| BA-14 | Undo | Should | P1 | **IN** |  |
| BA-16 | Today's activity | Should | P1 | **IN** |  |
| BA-17 | Error messages | Must | P1 | **IN** |  |
| BA-18 | Training mode | Should | P1 | **IN** | Moved IN: test QR, never counted |
| BA-20 | Quick changes | Should | P1 | **IN** | Moved IN: pause / resume / end; owner any branch, manager own branches, staff never |
| BA-21 | Business inbox | Must | P1 | **IN** |  |
| BA-22 | Issues inbox | Must | P1 | **IN** | Moved IN: Issues inbox in the Business app (Flow 20) |
| BA-23 | Stats | Should | P1 | **IN** |  |
| BA-26 | Help | Should | P1 | **IN** |  |
| BA-27 | Quick Create in the app | Must | P1 | **IN** |  |
| BA-28 | Tabs by role | Must | P1 | **IN** |  |
| BA-29 | Correct stamps | Should | P1 | **IN** |  |
| BA-30 | Edit branch profile | Must | P1 | **IN** |  |
| BA-31 | Several stamps per scan | Must | P1 | **IN** |  |
| BA-32 | Business app analytics opt-in | Must | P1 | **IN** | New: Business app analytics opt-in (D59) |

### Admin (ADM)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| ADM-01 | Business account statuses | Must | P1 | **IN** |  |
| ADM-02 | Review queue | Must | P1 | **IN** |  |
| ADM-03 | Approve, edit or reject | Must | P1 | **IN** |  |
| ADM-04 | Edit any content | Must | P1 | **IN** |  |
| ADM-05 | Image tools | Must | P1 | **IN** |  |
| ADM-06 | Text tools | Should | P1b | **P1b** |  |
| ADM-07 | Version history | Must | P1 | **IN** | Moved IN: restore an earlier version (`admin-restore`, Stage G) |
| ADM-08 | Tell businesses about edits | Must | P1 | **IN** |  |
| ADM-09 | Rejection reasons | Must | P1 | **IN** |  |
| ADM-10 | Automatic checks | Should | P1b | **P1b** |  |
| ADM-11 | Bulk actions | Should | P1b | **P1b** |  |
| ADM-13 | Featured and Editor's Pick | Should | P1 | **IN** |  |
| ADM-15 | Stock image library | Should | P1 | **IN** |  |
| ADM-16 | Categories and Quick Create templates | Must | P1 | **IN** |  |
| ADM-18 | Case queue | Must | P1 | **IN** |  |
| ADM-19 | Case workspace | Must | P1 | **IN** |  |
| ADM-20 | Case messages | Must | P1 | **IN** |  |
| ADM-21 | Resolve cases | Must | P1 | **IN** |  |
| ADM-22 | Strikes | Should | P1b | **P1b** |  |
| ADM-23 | Give the offer again | Should | P1 | **IN** |  |
| ADM-24 | Student accounts | Must | P1 | **IN** |  |
| ADM-25 | Business accounts | Must | P1 | **IN** |  |
| ADM-26 | Create profiles and claim invites | Must | P1 | **IN** | Claim invites by email or WhatsApp link (D64) |
| ADM-27 | Ownership checks | Must | P1 | **IN** |  |
| ADM-28 | View as the user | Should | P1b | **P1b** |  |
| ADM-29 | Leads list | Should | P1 | **IN** | Moved IN (Flow 27) |
| ADM-30 | Market settings | Must | P1 | **IN** |  |
| ADM-31 | City status and Student Guarantee | Must | P1 | **IN** | Launch-date moves through `admin_set_city_launch_date` (D28) |
| ADM-32 | City progress | Should | P1 | **IN** |  |
| ADM-33 | Waitlists | Should | P1 | **IN** | Moved IN (Flow 27) |
| ADM-35 | Universities | Must | P1 | **IN** |  |
| ADM-36 | University email domains | Must | P1 | **IN** |  |
| ADM-37 | Domain requests | Should | P1 | **IN** | The "You can verify now" message is P1b: the founder emails requesters by hand at launch (OQ-GAP-114) |
| ADM-38 | Campus locations | Must | P1 | **IN** |  |
| ADM-39 | Campus status | Should | P1 | **IN** |  |
| ADM-40 | Internal notes | Could | P1 | **IN** |  |
| ADM-41 | Change plans by hand | Must | P1 | **IN** | Also the launch workaround for mid-term billing (BP-106) |
| ADM-42 | Extend a trial or renewal date | Should | P1b | **P1b** |  |
| ADM-44 | Billing problems | Should | P1b | **P1b** |  |
| ADM-45 | Founding Partner settings | Must | P1 | **IN** |  |
| ADM-46 | Brand invoices | Must | P1 | **IN** |  |
| ADM-47 | Apply the Student Guarantee | Should | P1b | **P1b** | Moved OUT. Launch: calculated by hand at the Guarantee Date (job already scheduled: OQ-SCOPE-23) |
| ADM-48 | Partner management | Must | P1 | **IN** |  |
| ADM-49 | Rates and bonuses | Must | P1 | **IN** |  |
| ADM-50 | Payouts | Must | P1 | **IN** |  |
| ADM-51 | Partner performance | Must | P1 | **IN** |  |
| ADM-52 | City partner budget | Must | P1 | **IN** |  |
| ADM-53 | Partner campaigns | Should | P1 | **IN** |  |
| ADM-55 | Brand accounts | Should | P1 | **IN** |  |
| ADM-57 | Platform statistics | Must | P1 | **IN** |  |
| ADM-58 | Filters | Should | P1 | **IN** |  |
| ADM-59 | Quality dashboard | Should | P1b | **P1b** |  |
| ADM-60 | Finance dashboard | Should | P1b | **P1b** |  |
| ADM-61 | Help centre editor | Should | P1 | **IN** |  |
| ADM-62 | Legal documents | Must | P1 | **IN** |  |
| ADM-63 | Admin roles and activity log | Must | P1 | **IN** |  |
| ADM-64 | Two-step login | Must | P1 | **IN** | MFA required for admins (D72) |
| ADM-65 | Launch schedule | Must | P1 | **IN** |  |
| ADM-66 | Online offer manager | Must | P1 | **IN** |  |
| ADM-67 | Settings page | Must | P1 | **IN** |  |
| ADM-68 | Ownership transfers | Should | P1b | **P1b** |  |
| ADM-69 | Add branches | Must | P1 | **IN** | Admins can call `branch-create` (D65) |
| ADM-70 | Move or merge branches | Must | P1b | **P1b** | Moved OUT (Flow 22). Launch: admin deactivates the duplicate branch and recreates it under the right business; history loss accepted; no manual SQL merges in production |
| ADM-71 | Branch swipe radius | Should | P1 | **IN** |  |
| ADM-72 | Accounts with unconfirmed owners | Should | P1b | **P1b** | Moved OUT with the acting-owner path |
| ADM-73 | Privacy complaints register & SLA tracking | Must | P1 | **IN** | v3.1 legal item |
| ADM-74 | Business strike & Partner earning appeals | Should | P1 / P1b | **IN · P1b part** | Email workflow + checklist in `audit_log` IN (D47); admin screen P1b |
| ADM-75 | Delayed-launch refund tool | Must | P1b | **P1b** | Moved OUT. Launch: founder refunds from the Stripe dashboard under the D28 window |
| ADM-76 | Locked-out owner recovery | Must | P1 | **IN** | New: locked-out owner recovery runbook and admin action (D66) |

### Infrastructure (INF)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| INF-01 | Sessions | Must | P1 | **IN** |  |
| INF-02 | QR code service | Must | P1 | **IN** |  |
| INF-03 | CAPTCHA and rate limits | Must | P1 | **IN** |  |
| INF-04 | Security test | Must | P1 | **IN** |  |
| INF-05 | Separate environments and secrets | Must | P1 | **IN** |  |
| INF-06 | Device checks | Should | P1 | **IN** |  |
| INF-07 | Redemption records | Must | P1 | **IN** |  |
| INF-08 | View counts | Must | P1 | **IN** |  |
| INF-09 | Event interest | Should | P1b | **P1b** |  |
| INF-10 | Affiliate tracking | Must | P1 | **IN** |  |
| INF-11 | Results loaded in pages | Must | P1 | **IN** |  |
| INF-12 | Product analytics | Must | P1 | **IN** | Strict opt-in; businesses and partners too (D59) |
| INF-13 | Content version storage | Must | P1 | **IN** |  |
| INF-15 | Scheduled jobs | Must | P1 | **IN** |  |
| INF-16 | Deep links | Must | P1 | **IN** |  |
| INF-17 | Cookie banner | Must | P1 | **IN** | v3.1 legal item; covers the business portal and partner pages |
| INF-18 | Consent | Must | P1 | **IN** |  |
| INF-19 | Location kept only briefly | Must | P1 | **IN** |  |
| INF-20 | Deletion and export | Must | P1 | **IN** | v3.1 legal item (last-owner block). Export admin-run on request; self-service export P1b |
| INF-21 | Data protection laws | Must | P1 / P3 | **IN · OUT part** | UK IN; India and Switzerland OUT (P3) |
| INF-23 | Retention rules | Should | P1b | **P1b** |  |
| INF-24 | Images | Must | P1 | **IN** |  |
| INF-26 | Payment providers | Must | P1 / P3 | **IN · OUT part** | Stripe IN; other providers OUT (P3) |
| INF-27 | Keep in sync with Stripe | Must | P1 | **IN** |  |
| INF-28 | Monitoring and backups | Must | P1 | **IN** |  |
| INF-30 | Map costs | Should | P1 | **IN** |  |
| INF-31 | Feature switches | Must | P1 | **IN** |  |
| INF-32 | Forced update | Must | P1 | **IN** |  |
| INF-33 | Release process | Must | P1 | **IN** |  |
| INF-34 | Linking sign-ups to partners | Must | P1 | **IN** |  |
| INF-35 | Partner fraud checks | Must | P1 | **IN** |  |
| INF-36 | Accessibility | Must | P1 | **IN** |  |
| INF-37 | Performance | Should | P1 | **IN** |  |
| INF-38 | Search engine | Must | P1 | **IN** |  |
| INF-39 | Shared support inbox | Should | P1 | **IN** |  |
| INF-40 | VAT | Should | P1 | **IN** |  |
| INF-41 | Inactive accounts | Should | P1b | **P1b** |  |
| INF-42 | List of analytics events | Must | P1 | **IN** |  |
| INF-43 | Location check service | Must | P1 | **IN** |  |
| INF-44 | Stamp and redemption fraud flags | Should | P1b | **P1b** |  |
| INF-45 | Login identities and linking | Must | P1 | **IN** |  |
| INF-46 | Data protection complaints mechanism (s. 164A DPA 2018) | Must | P1 | **IN** | v3.1 legal item |
| INF-47 | Automated referral link decoupling | Must | P1 | **IN** | v3.1 legal item |
| INF-48 | Budget queue expiry | Must | P1b | **P1b** | Moved OUT. Nothing can expire until ~12.5 months after launch (job already scheduled: OQ-SCOPE-23) |
| INF-49 | Error catalogue, shared Edge harness and health check | Must | P1 | **IN** | New: error catalogue, `_shared/` harness, health endpoint (built Stages E–F; copy outstanding) |

### Partners (PTR)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| PTR-01 | Application | Must | P1 | **IN** |  |
| PTR-02 | Terms and payout details | Must | P1 | **IN** |  |
| PTR-03 | Code, link and QR | Must | P1 | **IN** |  |
| PTR-04 | Earning rules | Must | P1 | **IN** |  |
| PTR-05 | Partner dashboard | Must | P1b | **P1b** | Partner dashboard |
| PTR-06 | Payout history | Must | P1b | **P1b** |  |
| PTR-07 | Campaigns | Should | P1b | **P1b** |  |
| PTR-08 | Promotion kit | Should | P1 | **IN** |  |
| PTR-09 | Partner emails | Should | P1b | **P1b** |  |
| PTR-12 | Non-cash rewards | Must | P1 | **IN** |  |
| PTR-13 | Monthly statement | Must | P1 | **IN** |  |
| PTR-14 | Partner 18+ age gate & ASA ad disclosure | Must | P1 | **IN** | v3.1 legal item; 18+ and "#ad" |
| PTR-15 | Partner appeals | Must | P1 | **IN** | Appeals per D38 / D47 |
| PTR-16 | Partner account deletion | Should | P1 | **IN** (manual) · P1b self-service | Added 2026-12-09 (D79): the founder erases a partner-only account by hand from an email request; self-service deletion is P1b |

### Notifications (NTF)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| NTF-01 | List of notification types | Must | P1 | **IN** |  |
| NTF-02 | Channels | Must | P1 | **IN** | Email and inbox only; push built but off (D40) |
| NTF-03 | Central notification service | Must | P1 | **IN** |  |
| NTF-04 | Push device registration | Should | P1 | **IN** | Built, dormant: no push permission prompt at launch (D40) |
| NTF-06 | Preferences | Must | P1 | **IN** |  |
| NTF-07 | Quiet hours | Must | P1 | **IN** | Built, switched off |
| NTF-08 | In-app inbox | Must | P1 | **IN** |  |
| NTF-11 | Overall limits | Must | P1 | **IN** | Built, switched off |
| NTF-12 | Limits per type | Must | P1 | **IN** | Built, switched off |
| NTF-19 | Emergency off switch | Must | P1 | **IN** |  |
| NTF-27 | Essential messages | Must | P1 | **IN** |  |
| NTF-39 | Message log | Must | P1 | **IN** |  |
| NTF-40 | Limit settings | Must | P1 | **IN** |  |
| NTF-41 | Feature switch per notification type | Must | P1 | **IN** | Marketing, business and sponsored types off at launch |

### Integrations (INT)

| ID | Requirement | Priority | Phase | Scope | Note |
| --- | --- | --- | --- | --- | --- |
| INT-01 | List of redemption methods | Must | P1 | **IN** |  |
| INT-02 | Till codes and online codes | Must | P1 | **IN** |  |

## Stage F build status (backend, 2026-12-08)

Stage F built the P1 Edge Functions and migration `0021_api_support.sql` ([ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)). The apps and the web portal are not built yet, so every flow still needs its screens. API Part 3 §16.1 marks each built endpoint. Founder decisions §6 lists the Stage G backend.

| Flows | Backend built in Stage F | Still to build (Stage G unless marked) |
| --- | --- | --- |
| 1–3 | `profile-bootstrap`, `verify-uni-start`, `verify-uni-confirm`, `device-register` | `referral-attach` |
| 6–8, 11 | `redeem-swipe` (A), `scan` and `scan-action` (B, ID scan, stamps, rewards incl. the D31 grace), `reveal-code` (C) | `undo`, `affiliate-click`, `stamp-correct`, training mode (BA-18), `both` method in `0022` (OQ-GAP-82) |
| 12, 20 | `report-create`, `appeal-submit`, `appeal-decide` | Issues inbox data (`get_business_cases`, BA-22), My reports data (STU-60), appeal link wiring (BP-104), deadline reminders enabled (BP-45) |
| 13–15 | `business-signup` (owner path), `business-submit`, `invite-send` (`claim_business`), `invite-accept`, `device-link-create`, `device-link-claim`, `device-revoke`, `branch-create` (owner) | Manager invite kind and `team-remove`; admin `branch-create`; WhatsApp claim channel; `admin-business-create` / `admin-business-import`; `places-proxy`. Acting owner and join brand are P1b |
| 16–18 | RPC `quick_create_offer` | `media-sign`, `offer-live-edit`, offer pause / resume / end (BA-20), per-branch limits (BP-32) |
| 21 | — | `admin-restore` (ADM-07) |
| 23–24 | `stripe-checkout` (Checkout Session + `fp_reservations`), `stripe-webhook`, `billing-loyalty-toggle` (Founding Partner Year 1), `billing-sync` (Year 1 extra location), `business-close` | `admin_set_city_launch_date` + `billing-sync` schedule shift; `branch-set-status`. `admin-refund-delayed-launch` and Pro renewal are P1b |
| 25 | `partner-apply` | `partner-payout-details` |
| 26 | `account-delete`, `account-delete-cancel`, `cron-dispatch` `account_delete_finalise` | `data-export` (admin mode), `student-device-revoke` |
| 27 | — | `waitlist-join` (explicit opt-in) |
| All | `notify`, `cron-dispatch`, `privacy-complaint-submit`, `health` | `resend-webhook`, `revalidate-web`, `undo`, Sentry in `_shared`, read-only fraud-flags list, weekly staff-user clean-up, owner-recovery admin action (ADM-76) |

Third-party services (Stripe, Resend, Cloudinary, Places, affiliate networks) use local mocks in Stage G; no live accounts are needed for it.

## Feature flags off at launch

Seeded off in `supabase/migrations/0019_seed_reference.sql`: `events_tab`, `verify_reminders`, `partner_dashboard`, `owner_approval` (P1b); `id_photo_verification` (P2 UK, P3 India); `ntf_push_prompt`, `ntf_marketing`, `ntf_business`, `ntf_followed`, `ntf_events`, `ntf_weekly_email`, `ntf_sponsored`, `boost`, `brand_console` (P2). The three P1 kill switches `kill_swipe_redemption`, `kill_code_reveal` and `kill_affiliate` are seeded in `0021_api_support.sql` with `enabled = false`; `enabled = true` means killed. Kill switches are read from `public.feature_flags`, never PostHog (D59). The analytics dictionary's `onboarding_tips` and `app_rating_prompt` now serve P1 rows (STU-70, STU-69) and are PostHog-only, not seeded. Every P1b feature built with a schema stub gets a flag that defaults off (rule above); see OQ-SCOPE-23 for the two P1b jobs already scheduled without one.

## Other items outside launch

| Item | Status | Note |
| --- | --- | --- |
| Business app scanning without a connection | P2 (BA-15) | Needs a connection in P1 |
| Device attestation (App Attest, Play Integrity) | P1b option (OQ-ADR-03) | — |
| Admin "View as user" | P1b (ADM-28) | — |
| Optional TOTP MFA for business owners | P1b (D72) | Required for admins at launch |
| Point-in-time recovery | Not needed at P1 | Own nightly export; revisit at about 30 cities |
| Swiss and Indian prices | P3 (D73) | — |

## Test plan scope

The test pack covers every PRQ v11.1 row marked **IN** with priority Must, plus IN Should rows on the redemption or payment path. Test cases whose row is P1b or OUT are marked **Deferred** in `docs/qa/` and never deleted; for P1b and later features the only launch check is that they are **flagged off** in production (INF-31).

## Open scope questions

See [../decisions/open-questions.md](../decisions/open-questions.md), section "Scope and build": OQ-SCOPE-23 (P1b jobs already scheduled), OQ-SCOPE-24 (automatic Year 1 extra-location charge), and OQ-GAP-82 (redemption-method mapping) in §6.
