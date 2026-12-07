---
description: Apply a product, legal, or technical decision consistently across every affected doc, migration, and PRQ file
argument-hint: <the decision, or a path to the file describing it>
---

# Apply a decision across the repo

A decision has been made. Propagate it everywhere it lands, in one pass, without
renumbering anything.

**The decision:** $ARGUMENTS

---

## 1. Orient

Read `docs/INDEX.md` first. It maps every folder in `docs/` and `supabase/` to what that
folder owns. Then read `CLAUDE.md` and `supabase/CLAUDE.md` so the changes you make obey
the engineering rules rather than quietly breaking them.

If the decision was given as a file path or a pasted document, read it in full before
touching anything.

## 2. Find everything the decision touches

Search the whole repo — do not work from memory or from this list alone. Expect impact in:

| Area | Look for |
| --- | --- |
| `docs/decisions/` | The decision log entry (D-number) or ADR; contradicted earlier decisions; resolved entries in `open-questions.md` |
| `docs/product/` | Overview, glossary terms, lifecycle states, and `bath-lite-scope.md` tiering |
| `docs/features/` | Every `F01`–`F37` file whose rules, limits, copy, or edge cases change |
| `docs/flows/` | Student, business, and admin/billing/partner flows — including the Mermaid diagrams, not just the prose around them |
| `docs/architecture/` | Affected topic files; `database.md` ERD, design notes, and retention summary |
| `docs/prq/` | Every `*.csv` row whose requirement text, status, priority, or notes change |
| `docs/runbooks/` | Operational steps that assumed the old behaviour |
| `supabase/migrations/` | Schema, constraints, RLS policies, triggers, cron jobs |
| `supabase/functions/` | Server-side enforcement of any changed limit, window, or permission |
| `supabase/tests/` | pgTAP expectations that encode the old rule |
| `apps/web/content/legal/` | Published legal copy, if the decision is legal or policy |
| `packages/` | Shared domain logic and generated types |

Grep for the old value, the old term, and the old number — a changed limit usually appears
in prose, a diagram, a CSV cell, a constraint, and a test.

## 3. Report before you edit

Produce a plain list of every file you intend to change, each with a one-line note on what
changes in it. Flag separately:

- **Contradictions** — places where the new decision conflicts with an existing decision,
  ADR, or PRQ row. Name both and say which should win; do not silently overwrite.
- **Gaps** — things the decision implies but does not state. Ask rather than invent.

Pause here if the decision is ambiguous in a way that would change the edits materially.

## 4. Apply the changes

- **Never renumber an existing PRQ ID or decision number.** Amend text in place. A
  requirement that no longer applies is marked superseded or withdrawn in its `Status`,
  never deleted and never reused.
- New PRQ rows continue the sequence of their own prefix (`STU`, `BP`, `BA`, `ADM`, `INF`,
  `PTR`, `NTF`, `INT`).
- Update CSVs as CSVs: preserve the header, column order, and quoting; change only the
  cells that the decision affects.
- Keep Mermaid diagrams valid, and update them when the flow they draw has changed.
- **Never duplicate SQL into Markdown.** Schema changes go in a new numbered migration in
  `supabase/migrations/` — never by editing a merged one. `docs/architecture/database.md`
  gets the ERD and notes only.
- Enforce changed rules server-side. A limit that only moved in the client is not applied.
- Keep British English throughout.

## 5. Finish

Run, if migrations changed:

```bash
supabase db lint
```

and regenerate `packages/api/supabase/types.ts`.

Then output a concise summary:

- **Changed files** — grouped by area, one line each on what changed.
- **PRQ IDs touched** — and their new statuses.
- **New records created** — ADR number, D-number, or migration filename.
- **Follow-ups** — anything deferred, any open question raised, any contradiction left for
  a human to settle.
- **Suggested commit message** in `type(scope): summary [PRQ-ID]` form.
