# Product requirements (PRQ)

> Source: STUCO - PRQ - README.csv, amended by the Stage C legal and product update (2026-12-07).

**Version:** PRQ v11 · matches Feature Specification v3.0 as amended by Stage C · replaces all earlier versions.

## Status rule

Every row is Not Started unless it is marked In Progress or Cancelled. Cancelled rows are kept so IDs don't change. A row moves to In Progress, and later Done, inside the PR that implements it.

In Progress (Stage E, 2026-12-07):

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

D01–D62 + D38a ([product-decisions.md](../decisions/product-decisions.md)). All editable in ADM-67.

## Totals

| Prefix | Rows |
| ----- | ----: |
| STU | 84 |
| BP | 106 |
| BA | 31 |
| ADM | 75 |
| INF | 48 |
| PTR | 15 |
| NTF | 41 |
| INT | 20 |
| **Total** | **420** |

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

New in v11: STU-83 analytics opt-in control · STU-84 live-count and affiliate disclosures ·
BP-103 business marketing opt-out · BP-104 business appeals · BP-105 delayed-launch refund request ·
BP-106 mid-term location changes · ADM-73 privacy complaints register · ADM-74 appeals review ·
ADM-75 delayed-launch refund tool · INF-46 s. 164A complaint mechanism · INF-47 referral
decoupling job · INF-48 budget queue expiry job · PTR-14 partner 18+ gate and ASA Ad disclosure ·
PTR-15 partner appeals. BA-13 (redeem reward) is updated, not new.
