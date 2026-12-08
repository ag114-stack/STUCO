# Product requirements (PRQ)

> Source: STUCO - PRQ - README.csv, amended by the Stage C legal and product update (2026-12-07) and the [founder decisions of 2026-12-08](../decisions/2026-12-08-founder-decisions.md) (§5).

**Version:** PRQ v11.1 · matches the [founder decisions of 2026-12-08](../decisions/2026-12-08-founder-decisions.md) and Feature Specification v3.0 as amended by Stage C · replaces all earlier versions. Launch scope for every P1 row (IN, P1b or OUT) is set by [bath-lite-scope.md v2](../product/bath-lite-scope.md).

## Status rule

Every row is Not Started unless it is marked In Progress, Done or Cancelled. Cancelled rows are kept so IDs don't change. A row moves to In Progress, and later Done, inside the PR that implements it. **Done** is used only when every acceptance criterion is met by what is built and tested; a row whose backend is complete but whose app, portal or admin screen is not stays **In Progress**.

Founder decisions 2026-12-08 (PRQ v11.1; [ADR-019](../decisions/adr/ADR-019-stage-g-decisions.md)):

- **New rows:** INF-49 Error catalogue, shared Edge harness and health check (**In Progress**: the harness, catalogue and `health` were built in Stages E–F; full user copy is outstanding) · BA-32 Business app analytics opt-in · ADM-76 Locked-out owner recovery.
- **Acceptance text changed** (Status kept): STU-05, STU-49, BA-07, BA-08, BA-20, BP-27, BP-49, BP-57, BP-99, BP-104, BP-105, ADM-74, ADM-75, INF-17, PTR-01.
- **Phase moves:** STU-69, STU-70 P1b → **P1** · BP-96, BP-97, BP-98, ADM-72, BP-105, BP-106, ADM-75, INF-48 P1 → **P1b** (ADM-47 was already P1b) · ADM-74 → **P1 / P1b** (email workflow at launch, admin screen P1b). BP-106 keeps **In Progress**: the Year 1 extra-location charge built in Stage F is not reverted (OQ-SCOPE-24).
- **Confirmed P1 / IN** (no change to the CSV): BP-24, BP-25, BP-78, BP-81, BP-32, BA-18, BA-20, BA-22, STU-36, STU-37, STU-60, ADM-07, ADM-29, ADM-33, BP-45.
- QA test cases for rows that are not IN are marked **Deferred** in `docs/qa/`, never deleted.

Stage F (P1 Edge Functions and `0021_api_support.sql`, 2026-12-08; [ADR-018](../decisions/adr/ADR-018-stage-f-edge-function-contracts.md)):

**Done** (pure backend rows, fully built and tested):

| ID | Requirement | What is built |
| ----- | ----- | ----- |
| BA-08 | Check the code is genuine | `scan`: MAC, ±1 window (D10), single-use nonce and `B.` backup key. The criterion text still says "less than 30 s" (OQ-GAP-25) |
| BA-11 | Record the redemption | `scan-action` redeem through `redeem_offer`, idempotent per student |
| INF-02 | QR code service | `@stuco/core/qr` (Stage E), `scan`, and the 60 s single-use staff link code (`device-link-create`, `device-link-claim`) |
| INF-07 | Redemption records | Counted once (per-student key, `idempotency_conflict`), geofence result stored with the redemption |
| INF-43 | Location check service | `svc_geofence_result` with the `redeem.location_max_age_s` check (`location_stale`) in `redeem-swipe` and `reveal-code` |
| NTF-03 | Central notification service | `notify`, the only Resend and Expo Push caller (ESLint guardrail 2) |

**In Progress** (backend built and tested; screens or other parts still to build):

| ID | Requirement | What is built | Still to do |
| ----- | ----- | ----- | ----- |
| STU-01 | Short sign-up flow | `profile-bootstrap` | Student app sign-up screens |
| STU-11 | Verify with a university email | `verify-uni-start`, `verify-uni-confirm` | App and web screens |
| STU-22 | Delete account | `account-delete` (fresh re-authentication, sign out everywhere), `account-delete-cancel`, finalise job | Settings screens; explain cancellation by signing in (OQ-GAP-79) |
| STU-47 | Digital ID (ID QR) | `device-register` and the QR library | ID screen |
| STU-49 | In-store redemption | `redeem-swipe`, `scan` / `scan-action`, `reveal-code` | Student app redemption flow |
| STU-51 | Confirmation screen | Code, server time and `geo_result` returned | The screen |
| STU-82 | Max 2 devices per verified account | `svc_register_device` limit and `revoked` broadcast | Settings device list; `student-device-revoke` (Stage G) |
| BA-02 | Staff join by QR code | `device-link-create`, `device-link-claim` | Business app screens |
| BA-03 | Manage devices | `device-revoke` | App and portal screens |
| BA-07 | Scan offer QR and ID QR | `scan` | Scanner screen, backup code box |
| BA-09 | Show who it is | Badge with first name, tier, university (D04) | Business app screen |
| BA-10 | Choose what to redeem (ID QR) | Scan options with block reasons | Business app screen |
| BA-12 | Add stamps | `scan-action` stamp (linked branch only) | Business app screen |
| BA-13 | Redeem a reward | `scan-action` `redeem_reward`, D31 grace, blocked on closure | Business app screen |
| BA-31 | Several stamps per scan | +n up to the business maximum | Business app screen |
| BP-05 | Sign-up wizard | `business-signup` (owner path), `business-submit`, `get_go_live_checklist` | Portal wizard; acting owner and join brand are LATER (OQ-SCOPE-16) |
| BP-13 | Claim a profile STUCO created | `invite-send` (`claim_business`), `invite-accept` | Claim page; admin business create (Stage G) |
| BP-14 | Go-live checklist | RPC `get_go_live_checklist` | Portal and app screens |
| BP-21 | Manage branches | `branch-create` (owner) with billing | Edit and deactivate (`branch-set-status`, Stage G); portal screens |
| BP-23 | Close the account | `business-close` (re-authentication, Stripe cancelled, email and broadcast) | Portal screen |
| BP-100 | Loyalty switch | `billing-loyalty-toggle` for Founding Partner Year 1 | Pro path (P1b); portal screen |
| BP-103 | Marketing opt-out | RPC `set_business_marketing_opt_out` | Portal toggle |
| BP-104 | Appeal a decision | `appeal-submit` | Portal and app screens |
| BP-106 | Mid-term location changes | Year 1 extra-location charge (`billing-sync`) | Removal (`branch-set-status`, Stage G); Pro proration (P1b) |
| ADM-73 | Privacy complaints register | `svc_submit_privacy_complaint`, day-21 alert | Admin register screens |
| ADM-74 | Appeals review | `appeal-decide` (aal2) | Admin screen |
| INF-06 | Device checks | D06 count in SQL, D07 limit in `svc_register_device` | Installation hash in the apps |
| INF-20 | Deletion and export | Deletion end to end, PostHog ledger, Storage ledger | Admin data export (Stage G, OQ-SCOPE-20) |
| INF-27 | Keep in sync with Stripe | `stripe-webhook` (each event once), schedules, Year 1 additions, Loyalty off, `billing_reconcile` | Removals at renewal and `billing_phase_sync` (P1b / Stage G) |
| INF-45 | Login identities and linking | `auth_email_sync` trigger, `amr` checks | Identity linking UI and Auth configuration (OQ-GAP-65) |
| INF-46 | s. 164A complaints mechanism | `privacy-complaint-submit` | `/legal/privacy-complaint` page |
| PTR-01 | Application | `partner-apply` (18+ gate, Turnstile) | Web form; admin approval (`admin-partner-decide`, Stage G) |
| PTR-14 | Partner 18+ age gate | `age_confirmation_required` in SQL | Web form and the Ad disclosure in the kit |
| PTR-15 | Partner appeals | `appeal-submit`, `appeal-decide` | Partner web and admin screens |

INF-47 and INF-48 (the nightly SQL jobs from Stage C, tested in pgTAP `11_stage_c`) are cited in the Stage F commits, but Stage F did not change them, so their status is unchanged.

In Progress (Stage E, 2026-12-07; INF-02 is Done since Stage F):

| ID | Requirement | What is done | Still to do |
| ----- | ----- | ----- | ----- |
| INF-02 | QR code service | QR token and backup-code library in `packages/core/src/qr` (ADR-016) | The `scan` Edge Function and the staff link code |
| INF-33 | Release process | CI workflows `.github/workflows/ci.yml` and `db-test.yml` | Deploy workflows, EAS and Vercel releases, beta testing |
| INF-42 | List of analytics events | Typed event catalogue, consent gate and privacy guard in `packages/core/src/analytics` | Capture wired into the apps and Edge Functions |

## Phases

| Phase | Meaning |
| ----- | ----- |
| P1 | Bath launch |
| P1b | First term after launch |
| P2 | UK scale and money-making features |
| P3 | International |
| P4 | Future |

## Columns

ID · Spec · Module · Requirement · Platform · Priority · Phase · Status · Acceptance criteria

## Decisions

D01–D76 + D38a ([product-decisions.md](../decisions/product-decisions.md)). D01–D73 are editable in ADM-67 where they hold a value; D74–D76 are API conventions.

## Totals

| Prefix | Rows |
| ----- | ----: |
| STU | 84 |
| BP | 106 |
| BA | 32 |
| ADM | 76 |
| INF | 49 |
| PTR | 15 |
| NTF | 41 |
| INT | 20 |
| **Total** | **423** |

Cancelled rows are included. Each CSV's data-row count (header excluded) must match its prefix.

## Repo rules

- **Never renumber an existing ID.** IDs are permanent; retired requirements are marked Cancelled, not removed or reused.
- **Update `Status` inside the PR that implements the requirement**, not before and not in a separate tidy-up PR.
- **New IDs continue the sequence of their prefix** (`STU`, `BP`, `BA`, `ADM`, `INF`, `PTR`, `NTF`, `INT`).
- **Remove malformed trailing rows** (empty or partial rows left by spreadsheet export) when importing or editing a CSV.

## Import log

| Version | Date | What happened |
| ----- | ----- | ----- |
| v10 | 2026-12-07 | Exported from the PRQ workbook (`_import/STUCO - PRQ.xlsx`) to the eight CSVs: 406 rows. Three malformed trailing rows were dropped: a stray `S` in ADM, a stray `\` in PTR and a stray `S` in NTF |
| v11 | 2026-12-07 | Stage C legal and product update: **14 rows appended** (STU-83–84, BP-103–106, ADM-73–75, INF-46–48, PTR-14–15) and **76 existing rows updated** in place. No ID was renumbered or removed. Details: [CHANGES-v11.md](CHANGES-v11.md) |
| v11.1 | 2026-12-08 | Founder decisions 2026-12-08 §5: **3 rows appended** (INF-49, BA-32, ADM-76), **15 rows' acceptance criteria updated** in place and **11 phase moves** (STU-69, STU-70 to P1; BP-96, BP-97, BP-98, ADM-72, BP-105, BP-106, ADM-75, INF-48 to P1b; ADM-74 to P1 / P1b). No ID was renumbered or removed, and no Status changed except the new INF-49 row (In Progress). 423 rows |

New in v11: STU-83 analytics opt-in control · STU-84 live-count and affiliate disclosures ·
BP-103 business marketing opt-out · BP-104 business appeals · BP-105 delayed-launch refund request ·
BP-106 mid-term location changes · ADM-73 privacy complaints register · ADM-74 appeals review ·
ADM-75 delayed-launch refund tool · INF-46 s. 164A complaint mechanism · INF-47 referral
decoupling job · INF-48 budget queue expiry job · PTR-14 partner 18+ gate and ASA Ad disclosure ·
PTR-15 partner appeals. BA-13 (redeem reward) is updated, not new.

New in v11.1: INF-49 error catalogue, shared Edge harness and health check · BA-32 Business app
analytics opt-in · ADM-76 locked-out owner recovery.
