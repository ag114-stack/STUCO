# Changelog

All notable changes to the STUCO repository. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Releases are named by stage until the
first deployed version. Detail lives in the files linked; this log only points at it.

## [Unreleased]

Nothing yet.

## [Stage C] – 2026-12-07: legal and product update

### Added

- **PRQ v11** ([prq/README.md](prq/README.md), [prq/CHANGES-v11.md](prq/CHANGES-v11.md)): 14 rows
  appended (STU-83–84, BP-103–106, ADM-73–75, INF-46–48, PTR-14–15), 76 updated; 420 rows in total.
- **Decisions D56–D62 and D38a** ([product-decisions.md](decisions/product-decisions.md)): terms
  notice, strict opt-in cookies and analytics, s. 164A privacy complaints, alcohol/18+ offers,
  mandatory live-count and affiliate copy, acting owners, referral link decoupling.
- **SQL (patched in place under the pre-deploy exception;** full list in
  [migrations README §5a](../supabase/migrations/README.md)**):**
  - Tables `public.privacy_complaints` and `public.appeals` with RLS and policies.
  - New columns for analytics opt-in, one referral per student, reward grace, marketing opt-out,
    partner 18+ confirmation, Year 1 anchoring and the HESA figure.
  - Functions `svc_close_business`, `is_last_owner` / `assert_not_last_owner` (`last_owner`),
    `expire_business_cards`; the 18+ gate in `svc_partner_apply` (`age_confirmation_required`).
  - Jobs `partner_referral_decouple`, `partner_budget_expiry`, `privacy_complaint_alerts`.
  - 14 settings keys and 5 notification types in `0019`.
  - pgTAP files `10_policies.test.sql` and `11_stage_c.test.sql`.
- This changelog.

### Changed

- **Decisions D06, D28–D31, D36, D38, D39, D47 and D50 amended in place** (no renumbering).
- Feature, flow, architecture, API, QA and ADR-012/014/015 docs updated to match: Founding Partner
  Year 1 as a one-off payment anchored to the launch date, no referral cookie, strict opt-in
  PostHog keyed on `analytics_id`, appeals, the 30-day reward honour window, account closure.
- All 27 `for all` RLS policies split into per-operation policies; future default table
  privileges revoked from `authenticated` as well as `anon`.
- `retention.location_hours` hard-capped at 24 h in SQL; `events.location` uses
  `extensions.geography`.
- `redeem_reward` honours frozen "Reward ready" cards until `reward_grace_until`; the second 5p
  is not paid more than 12 months after sign-up.
- Legal drafts in `apps/web/content/legal/` patched (still `publishable: false`): complaint form
  path, Art. 22C appeal safeguards, PostHog opt-in, privacy complaint retention, three cookie
  categories.
- `supabase/CLAUDE.md`: no `for all` policies, the pre-deploy exception, and settings
  D01–D62 + D38a.

### Fixed

- `0019_seed_reference.sql`: an unescaped apostrophe in the `limited` Quick Create template
  label (`What's the offer?`) ended the string literal early; found by the pglast syntax check
  and doubled to `''` (commit `e758db4`).

### Closed

- OQ-IMP-01 … 07, OQ-ARCH-12, OQ-MISS-01, OQ-GAP-02, OQ-GAP-03, OQ-GAP-18, OQ-LEG-09
  ([open-questions.md](decisions/open-questions.md#closed)). New follow-ups are listed there.

## [Stage B] – 2026-12-07: documentation import

### Added

- STUCO documentation split from `_import/` into `docs/` (product, decisions, features, flows,
  architecture, API, QA, runbooks), legal drafts in `apps/web/content/legal/`, and
  [INDEX.md](INDEX.md).
- Migrations `0001`–`0019` and pgTAP tests `00000`–`09`, renumbered for the Supabase CLI (file
  map in the [migrations README §2](../supabase/migrations/README.md)).
- `supabase/seed/local_vault.sql`: dummy Vault secrets for local pgTAP runs only.
- PRQ v10 exported from the workbook to eight CSVs (406 rows).

### Removed (import audit)

- `undo_action` from `0013`: it could not be created (record in a multi-item `INTO`); `0016`
  defines it in full.
- `partners.notes` from `0008`: partner members could have read admin notes on their own row;
  notes use `public.internal_notes`.

## [Stage A] – 2026-12-07: scaffold and governance

### Added

- Turborepo + pnpm workspace layout (`apps/`, `packages/`, `e2e/`, `supabase/`).
- Root and `supabase/` `CLAUDE.md` guardrails, `.github/CODEOWNERS` (`@OWNER` placeholder), PR
  template, the `/apply-decision` command and the ADR template.
