# Product requirements (PRQ)

> Source: STUCO - PRQ - README.csv.

**Version:** PRQ v10 · matches Feature Specification v3.0 · replaces all earlier versions.

## Status rule

Every row is Not Started, except rows marked Cancelled. Cancelled rows are kept so IDs don't change.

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

D01–D55. All editable in ADM-67.

## Totals

| Prefix | Rows |
| ----- | ----: |
| STU | 82 |
| BP | 102 |
| BA | 31 |
| ADM | 72 |
| INF | 45 |
| PTR | 13 |
| NTF | 41 |
| INT | 20 |
| **Total** | **406** |

## Repo rules

- **Never renumber an existing ID.** IDs are permanent; retired requirements are marked Cancelled, not removed or reused.
- **Update `Status` inside the PR that implements the requirement**, not before and not in a separate tidy-up PR.
- **New IDs continue the sequence of their prefix** (`STU`, `BP`, `BA`, `ADM`, `INF`, `PTR`, `NTF`, `INT`).
- **Remove malformed trailing rows** (empty or partial rows left by spreadsheet export) when importing or editing a CSV.

## Import status

**Pending.** The eight requirement CSVs (STU, BP, BA, ADM, INF, PTR, NTF, INT) were **not** included
in `_import` and have not yet been added to this folder. When they arrive, the row counts in the
[Totals](#totals) table above are the acceptance check: each file must match its prefix count, and
the total must be 406 rows (Cancelled rows included).
