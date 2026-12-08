# Bath Lite scope

> **Status: DRAFT, derived.** The formal Bath Lite scope agreement has not been written yet (OQ-SCOPE-01; the test plan §1 and the DB design document list it as still to write). This page reconstructs the scope from the "Bath Lite" status recorded against each user flow, the feature-specification phase labels and the test plan. Replace it with the signed agreement when it exists, and keep it as the scope gate referenced in `CLAUDE.md`.
>
> Source: `_import/STUCO Documentation.md` — User Flows v1.0 §0.2–0.3 (flow index), Batch 2 scope table, Batch 3 summary and per-flow "Bath Lite workaround" notes; Technical Architecture Document v1.0 §17.1; Feature Specification v3.0 phase labels; Test Plan §1 and the scope note on deferred cases.

## Rule of thumb

Build the **money-and-trust core** first: auth, offers, redemption methods A/B/C, punch cards, moderation, Founding Partner checkout. Everything else sits behind feature flags or in P1b (Architecture §17.1, "Scope" risk).

Legend (User Flows §0.2): ✅ **IN** (in the launch build) · ⏩ **LATER** (comes after launch, with a manual workaround; designed now at lower priority) · ⛔ **Out of P1** (P1b or later).

## Flow-level scope

Column "From" gives where the row came from: **FI** = flow index (User Flows §0.3), **B2** = Batch 2 scope table, **B3** = Batch 3 summary, **Fn** = the text of flow *n*.

| # | Flow | Spec / PRQ | Bath Lite | Launch workaround or note | From |
| --- | --- | --- | --- | --- | --- |
| 1 | Student sign-up | F01 · STU-83 | ✅ | Includes the unticked app analytics opt-in at "About you" (STU-83, D59; PostHog only starts after consent) and the partner link passing `?ref={code}` straight into sign-up with no cookie (D57) | FI |
| 2 | "I've started studying" | F02 | ✅ | — | FI |
| 3 | University email verification (incl. unknown domain) | F02 | ✅ | — | FI |
| 4 | Yearly re-check and Alumni | F02 · STU-17, 18 | ⛔ P1b | First verifications expire in September 2028, so this only needs to be built during P1b | FI, F4 |
| 5 | Discovery: feed → deal → redeem | F03, F04, F16 · STU-84 | ✅ | D61 live-count copy and the affiliate disclosure in the Brands and Online header and above every online offer button are IN | FI |
| 6 | Method A: swipe | F05 | ✅ | — | FI |
| 7 | Method B: offer QR scan | F05, F11 | ✅ | — | FI |
| 8 | Method C: till code reveal | F05 | ✅ | — | FI |
| 9 | First-visit and limited offer sold-out paths | F06 · STU-84 | ✅ | "Live count — not reserved; first N to redeem in store" next to every limited count (D61), from real server data | FI |
| 10 | Scheduled offer countdown | F06 · STU-84 | ✅ | The same D61 line sits next to the countdown of a limited offer | FI |
| 11 | Punch card stamp and reward | F07 · BA-13 | ✅ | Staff can redeem a frozen "Reward ready" card until `reward_grace_until` (30 days after Loyalty goes off); closing the account expires stamps and rewards immediately (D31) | FI |
| 12 | Report: "Store wouldn't accept this" | F08 | ✅ (My reports list ⏩) | Business appeals against the outcome are handled in Flow 20 | FI |
| 13 | Business sign-up wizard (owner / acting owner / join brand) | F09, F37 | ✅ owner path · ⏩ acting owner and join brand | Founder creates these businesses with a claim invite (Flow 14). The owner-invite reminder at 60 days, admin list ADM-72 and the D62 review (admin may restrict features or suspend if ownership stays unconfirmed) are part of the LATER path. Business marketing opt-out (BP-103) is IN | FI, B2, F13 |
| 14 | Claim invite (profile set up by STUCO) | F09 | ✅ | Used as the workaround for flows 13 and 22 | FI, B2 |
| 15 | Staff device linking | F11 | ✅ | Linking by a manager is LATER (owner only at launch) | FI, B2, F15 |
| 16 | Quick Create | F36 | ✅ | Publishing by a manager within their branches is LATER | FI, B2, F16 |
| 17 | Full offer form ("More options") | F10 | ✅ simplified | Per-branch limits (and "per branch" quantity) are LATER. A manager editing an offer that covers other branches (read-only, "Managed by owner") is LATER | FI, B2, F17 |
| 18 | Live edit → changes pending | F10 | ✅ | — | FI, B2 |
| 19 | Manager vs owner permissions | F18 | ⏩ | Only **Owner** and **Staff** exist at launch; managers arrive after acceptance. *Conflict:* the flow index says "owner only at launch", Batch 2 and Flow 19 say "owner + staff only at launch"; the latter is used here | FI, B2, F19 |
| 20 | Issues inbox reply | F08 · BP-104 · ADM-74 | ✅ portal · ⏩ in the app | Deadline reminders (BP-45) are LATER: the founder chases unanswered cases by WhatsApp. Strikes automation is LATER: the founder applies it manually. **Appeals are IN at P1** (BP-104 Must, ADM-74 Should): 14 days to appeal an upheld case, strike or auto-pause, written reply within 10 working days. While the founder is the only admin, a different reviewer isn't possible | FI, B2, F20 |
| 21 | Admin moderation (approve with edits, request changes, reject) | F12 | ✅ | Restore button is LATER: the admin copies old values back in with the edit tool | FI, B3, F21 |
| 22 | Admin move or merge a branch | F37 · ADM-70 | ⛔ P1b (FI) / ⏩ LATER, manual at launch (B3) | The founder handles cases one by one using "add branch" and claim invites | FI, B3, F22 |
| 23 | Founding Partner checkout | F13 · BP-105 · ADM-75 | ✅ (Checkout Session with reservation; was "Payment Link version", changed by [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) decision C) | Year 1 is a **one-off payment** (`mode: 'payment'`, card saved off-session) anchored to `cities.launch_at`, plus a Subscription Schedule starting at `launch_at + 12 months` (D28). `stripe-checkout` reserves a place in `fp_reservations` under the city lock and opens a Stripe Checkout Session (API Part 3 §10.1), so two businesses can't buy the last place and the founder no longer watches the count by hand. `stripe-webhook` creates the renewal schedule and refunds a payment that arrives after the places ran out. The >60-day delayed-launch refund (BP-105, ADM-75) and the D29 Student Guarantee eligibility rules are IN; the admin refund tool (`admin-refund-delayed-launch`) is deferred to Stage G | FI, B3, F23 |
| 24 | Renewal and Loyalty toggle | F24 · BP-100, BP-101, BP-106 | ⏩ | Must be live before the first renewals in September 2028. *Conflict:* PRQ v11 marks BP-100 (Loyalty switch) and BP-106 (mid-term location changes) P1, and the D31 freeze with a 30-day "Reward ready" grace (BA-13) and closure expiry apply from launch; BP-101 (renewal) is P1b. | FI, B3, F24 |
| 25 | Partner apply → earnings → payout | F14 · PTR-14, 15 · INF-47, 48 | ✅ (manual / CSV statements) | Application with 18+ confirmation (PTR-14), codes, earning rules, partner appeals (PTR-15), the nightly referral decoupling (INF-47) and budget-queue expiry (INF-48) jobs, and the monthly CSV statement are built for launch. The partner dashboard is ⏩ P1b | FI, B3, F25 |
| 26 | Account deletion | F21, F30 | ✅ | "Download your data" is admin-run on request at launch. The last-owner block (`last_owner`) is IN | FI, B3, F26 |
| 27 | Waitlist and suggest a business | F29 · STU-36, 37 · ADM-29, 33 | ⏩ (web form at launch) | Both buttons open a simple web form, and the founder keeps a spreadsheet. The launch-alert email still needs an explicit unticked opt-in under PECR / Art. 6(1)(a), even in the web-form version. The web form isn't connected to the database, so the spreadsheet keeps the consent evidence for each row: whether the box was ticked, the timestamp, the consent wording version and any withdrawal; only ticked rows are emailed. The in-app flow logs every opt-in in `consent_records` (OQ-GAP-18, closed) | FI, B3, F27 |

## Stage F build status (backend, 2026-12-08)

Stage F built the P1 Edge Functions and migration `0021_api_support.sql` ([ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)). The apps and the web portal are not built yet, so every flow below still needs its screens. API Part 3 §16.1 marks each built endpoint; PRQ statuses are in [../prq/README.md](../prq/README.md).

| Flows | Backend built in Stage F | Not built (where it is tracked) |
| --- | --- | --- |
| 1–3 | `profile-bootstrap`, `verify-uni-start`, `verify-uni-confirm`, `device-register` | — |
| 6–8, 11 | `redeem-swipe` (A), `scan` and `scan-action` (B, ID scan, stamps, rewards incl. the D31 grace), `reveal-code` (C) | `undo`, `affiliate-click`, `stamp-correct` (Stage G, OQ-SCOPE-21) |
| 12, 20 | `report-create`, `appeal-submit`, `appeal-decide` | Issues inbox reads (`get_business_cases`, Stage G) |
| 13–15 | `business-signup` (owner path only, `i_am: owner`), `business-submit`, `invite-send` (`claim_business`, admin), `invite-accept`, `device-link-create`, `device-link-claim`, `device-revoke`, `branch-create` (owner) | Acting owner and join brand (LATER, OQ-SCOPE-16); admin branch-create (OQ-GAP-60); `places-proxy` (Stage G) |
| 16 | RPC `quick_create_offer` | `media-sign`, `offer-live-edit` (Stage G) |
| 23–24 | `stripe-checkout`, `stripe-webhook`, `billing-loyalty-toggle` (Founding Partner Year 1 only), `billing-sync` (Year 1 extra location), `business-close` | Pro Loyalty and renewal (P1b); `branch-set-status` and `admin-refund-delayed-launch` (Stage G) |
| 25 | `partner-apply` | `partner-payout-details` (Stage G) |
| 26 | `account-delete`, `account-delete-cancel`, `cron-dispatch` `account_delete_finalise` (PostHog deletion with a ledger) | Admin `data-export` (Stage G, OQ-SCOPE-20) |
| 27 | — | `waitlist-join` (LATER, OQ-SCOPE-19) |
| All | `notify` (the only Resend and Expo Push caller), `cron-dispatch` (`billing_reconcile`, `guarantee_extend`, `retention_storage`, deletions), `privacy-complaint-submit` | `resend-webhook`, `revalidate-web` (Stage G) |

## Stage C additions in scope for P1 (PRQ v11)

These came from the Stage C legal and product update (decisions D56–D62, D38a and the amended D06, D28–D31, D36, D38, D39, D47, D50). They're in the launch build unless marked otherwise.

| Item | PRQ | Decision | Bath Lite |
| --- | --- | --- | --- |
| In-app analytics opt-in (default Off, Settings → Privacy) | STU-83 | D59 | ✅ |
| Live-count and affiliate disclosures | STU-84 | D61 | ✅ |
| Cookie banner: strict opt-in, equal-weight buttons, 12-month re-prompt, no referral cookie | — (F30) | D57 | ✅ |
| 30 days' notice of material terms changes (email + inbox) | — (F30) | D56 | ✅ |
| Business marketing opt-out | BP-103 | — | ✅ |
| Business appeals | BP-104 | D47 | ✅ |
| Delayed-launch refund request and admin tool | BP-105, ADM-75 | D28 | ✅ |
| Mid-term location changes | BP-106 | D31 | ✅ in PRQ (see Flow 24 conflict) |
| Redeem a frozen "Reward ready" card during the 30-day grace | BA-13 | D31 | ✅ |
| Privacy complaints form (`/legal/privacy-complaint`) and admin register with 30-day acknowledgement and day-21 alert | INF-46, ADM-73 | D58 | ✅ |
| Appeals review in admin (different reviewer where possible) | ADM-74 (Should) | D38, D47 | ✅ (founder reviews at launch) |
| Partner 18+ gate and ASA "Ad" disclosure | PTR-14 | D36 | ✅ |
| Partner appeals | PTR-15 | D38 | ✅ |
| Referral link decoupling job | INF-47 | D38a | ✅ |
| Budget queue expiry job | INF-48 | D39 | ✅ |
| Alcohol and 18+ offer guardrail in promotion | — (F12, F22) | D60 | ✅ |
| Acting-owner reminder and restrict-or-suspend review | ADM-72 | D62 | ⏩ with the acting-owner path (Flow 13) |

## Other LATER items found in the source

| Item | Status | Workaround / note | From |
| --- | --- | --- | --- |
| Business app scanning without a connection | Needs a connection in P1. Offline stamps come in P2 (BA-15) | — | Architecture §4.4 |
| Device attestation (Apple App Attest, Play Integrity) | P1b option | — | Architecture §8.2, §17.2 |
| Admin "View as user" | P1b | — | Architecture §8.5 |
| Point-in-time recovery | Not needed at P1. Revisit at about 30 cities | Own nightly export | Architecture §12.4 |

## Feature flags off at launch

Seeded off in `supabase/migrations/0019_seed_reference.sql`: `events_tab`, `verify_reminders`, `partner_dashboard`, `owner_approval` (P1b); `id_photo_verification` (P2 UK, P3 India); `ntf_push_prompt`, `ntf_marketing`, `ntf_business`, `ntf_followed`, `ntf_events`, `ntf_weekly_email`, `ntf_sponsored`, `boost`, `brand_console` (P2). The analytics dictionary also proposes `onboarding_tips` and `app_rating_prompt` (P1b, PostHog-only, not seeded). The three P1 kill switches `kill_swipe_redemption`, `kill_code_reveal` and `kill_affiliate` are seeded in `0021_api_support.sql` with `enabled = false`; `enabled = true` means killed ([ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md) decision F). See [../architecture/analytics-events.md](../architecture/analytics-events.md) §7.

## P1b / P2 features (check before building)

From the Feature Specification v3.0 phase labels (P1b = first term after launch; P2 = UK scale and money-making features):

- **P1b:** Events (F19); yearly re-check and Alumni (F02); hometown prompt (F02); automatic moderation checks (F12); quick 👍/👎 after a redemption and feedback analytics (F21, F23; server-gated to verified, non-reversed redeemers, one rating per redemption); partner dashboard (F14); drafts, copying and scheduling in the offer form (F10); per-manager permission switches (F18); owner approval of manager content (flag `owner_approval`); admin move/merge (F37); weekly business summary email (F23); renewal and conversion (F24); Stripe customer portal (F24).
- **P2:** push notifications and business messaging (F25); weekly email and offer value score (F26); Boost and sponsored placement (F27); brand console, unique single-use codes, barcodes and brand API (F28, P2/P3); student ID photo verification in the UK (F02, D03); free trial, monthly billing, self-service plan changes, promo codes and Boost credit (F24, D34); business data export and audience breakdown (F23); home screen widget (F05); hometown offers (D52); offline stamps (BA-15).
- **P3:** international markets (F33); alerts near followed branches (F05, off by default).

## Test plan scope

Until the scope agreement exists, the test pack covers **every PRQ v11 row marked P1 and Must** (229 of 420 rows, including the Stage C additions), plus P1 Should rows only on the redemption or payment path. P1b, P2 and later features are only checked to be **flagged off** in production (INF-31). When the scope agreement is written, mark any test case whose PRQ row has moved to P1b as **"Deferred"**; don't delete it (Test Plan §1 and the scope note; see `docs/qa/test-plan-1-strategy-and-student.md`).

## Open scope questions

See [../decisions/open-questions.md](../decisions/open-questions.md), section "Scope and build".
