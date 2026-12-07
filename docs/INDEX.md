# STUCO documentation index

The one-page map of where each source of truth lives. Start here before answering a
question about how STUCO works, and update this file whenever a folder gains or loses a
responsibility.

Entries marked **[Missing]** were not in the Stage B import. They are tracked in
[decisions/open-questions.md](decisions/open-questions.md#missing-source-documents).

What changed in each stage (A scaffold, B documentation import, C legal and product update) is
in [CHANGELOG.md](CHANGELOG.md).

---

## `docs/product/` — what we are building and why

| File | Owns |
| --- | --- |
| [overview.md](product/overview.md) | How to read the spec, phases, feature index F01–F37, conceptual data model |
| [glossary.md](product/glossary.md) | Canonical vocabulary: business, branch, offer, check method, punch card, case… |
| [lifecycles.md](product/lifecycles.md) | Status lifecycles: tier, verification, offers, punch cards, cases, businesses, subscriptions |
| [bath-lite-scope.md](product/bath-lite-scope.md) | **Scope gate.** Provisional (derived from flow markers) until the formal Bath Lite scope agreement exists. Check before building |

## `docs/decisions/` — what we settled and what is still open

| File | Owns |
| --- | --- |
| [product-decisions.md](decisions/product-decisions.md) | Decisions register D01–D62 + D38a (all editable in ADM-67) |
| [open-questions.md](decisions/open-questions.md) | Unresolved questions, items to verify, missing source documents, and the Closed register |
| [adr/TEMPLATE.md](decisions/adr/TEMPLATE.md) | Template for new architecture decision records |
| `adr/ADR-001-*.md` … `adr/ADR-015-*.md` | Architecture decision records |

A decision that changes behaviour belongs here **and** in the affected feature, flow, and
PRQ files. Use `.claude/commands/apply-decision.md` to propagate one consistently.

## `docs/features/` — one file per feature

`F01-student-signup.md` … `F37-branch-first-signup.md`: purpose, PRQ IDs, flow, rules,
edge cases, tracking. Verbatim from Feature Specification v3.0.

## `docs/flows/` — end-to-end journeys (Mermaid)

| File | Owns |
| --- | --- |
| [README.md](flows/README.md) | Diagram conventions, flow index with Bath Lite status |
| [student-flows.md](flows/student-flows.md) | Flows 1–12: sign-up, verification, discovery, redemption methods A/B/C, limited and scheduled offers, punch cards, reports |
| [business-flows.md](flows/business-flows.md) | Flows 13–20: sign-up wizard, claim invite, staff devices, Quick Create, offer form, live edit, permissions, Issues inbox |
| [admin-billing-partner.md](flows/admin-billing-partner.md) | Flows 21–27: moderation, move/merge branch, Founding Partner checkout, renewal and Loyalty, partner payouts, account deletion, waitlist |

## `docs/architecture/` — how the system is built

| File | Owns |
| --- | --- |
| [overview.md](architecture/overview.md) | §1–3: principles, quality targets, system context, containers, monorepo structure |
| [mobile.md](architecture/mobile.md) | §4: Expo Router trees, state, offline, location, theming, i18n, deep links, OTA, env config |
| [web.md](architecture/web.md) | §5: hostnames, route map, middleware, rendering/SEO, web UI stack |
| [backend-supabase.md](architecture/backend-supabase.md) | §6: schemas, claims, RLS strategy, Edge Functions list, pg_cron, Realtime, storage, PostGIS, search, feed |
| [critical-flows.md](architecture/critical-flows.md) | §7: sequence diagrams for sign-up, verification, redemption, stamps, devices, billing, partners, cases, first-N |
| [security.md](architecture/security.md) | §8: rotating QR tokens, device limits, rate limiting, secrets, admin 2FA, audit, OWASP |
| [security-threat-model.md](architecture/security-threat-model.md) | Security playbook Part 1: STRIDE threat model, controls, access, admin MFA, logging, vulnerability handling, severity levels |
| [notifications.md](architecture/notifications.md) | §9: the `notify` pipeline, type registry, preferences, limits engine (built, switched off) |
| [integrations.md](architecture/integrations.md) | §10: Stripe, Resend, Cloudinary, Google Places, PostHog EU, Sentry, affiliate links |
| [devops-observability.md](architecture/devops-observability.md) | §11–12: environments, CI/CD, EAS, Vercel, releases, logging, metrics, alerts, backups |
| [performance-scale.md](architecture/performance-scale.md) | §13–14: performance targets, scalability stages, Supabase limits |
| [costs.md](architecture/costs.md) | §15: monthly infrastructure cost estimates (verify vendor prices) |
| [risks.md](architecture/risks.md) | §17.1: technical risks and mitigations |
| [analytics-events.md](architecture/analytics-events.md) | PostHog event dictionary: naming, properties, events, KPIs, funnels, flags, privacy gate |
| [database.md](architecture/database.md) | **ERD, design notes, access summary, retention — never SQL** |

## `docs/api/` — Edge Function and RPC contracts

| File | Owns |
| --- | --- |
| [edge-functions-part-3.md](api/edge-functions-part-3.md) | Billing, admin, partner, notifications core, Brand API placeholder, endpoint index |
| [appendix-a.md](api/appendix-a.md) | Internal functions, branches/team, devices/deletion, billing, admin, partner statements, Resend webhook |
| Parts 1–2 (auth, discovery, redemption, business endpoints, error codes) | **[Missing]** |

## `docs/qa/` — test plan (P1)

| File | Owns |
| --- | --- |
| [test-plan-1-strategy-and-student.md](qa/test-plan-1-strategy-and-student.md) | Scope, strategy, environments, device matrix, severity, case format, STU cases |
| [test-plan-2-business.md](qa/test-plan-2-business.md) | BP and BA cases |
| [test-plan-3-admin-infra-partner.md](qa/test-plan-3-admin-infra-partner.md) | ADM, INF, PTR, NTF, INT cases and special cases |
| [test-plan-4-nonfunctional-and-release.md](qa/test-plan-4-nonfunctional-and-release.md) | Accessibility, performance, security tests, beta, go/no-go checklist |

## `docs/prq/` — product requirements (CSV, permanent IDs)

| File | Owns |
| --- | --- |
| [README.md](prq/README.md) | PRQ v11: columns, status rule, phases, row totals, import log |
| `STU.csv`, `BP.csv`, `BA.csv`, `ADM.csv`, `INF.csv`, `PTR.csv`, `NTF.csv`, `INT.csv` | The requirements: 420 rows (STU 84 · BP 106 · BA 31 · ADM 75 · INF 48 · PTR 15 · NTF 41 · INT 20) |
| [CHANGES-v11.md](prq/CHANGES-v11.md) | What PRQ v11 changed against v10: 14 rows appended, 76 rows updated |

**Never renumber an existing ID.** Update `Status` in the PR that implements the
requirement.

## `docs/runbooks/` — operating the live service

| File | Owns |
| --- | --- |
| [environment-setup.md](runbooks/environment-setup.md) | One-off per-environment setup: Vault secrets, first super admin, apply order |
| [incident-response-and-fraud.md](runbooks/incident-response-and-fraud.md) | Incident runbooks, communication templates, post-incident review, fraud rules |

---

## `supabase/` — the backend is the spec

| Path | Owns |
| --- | --- |
| `CLAUDE.md` | **Backend guardrails — read before touching anything here** |
| [migrations/README.md](../supabase/migrations/README.md) | File map (design-doc names → repo files), apply order, corrections log, Stage C in-place edits (§5a), error codes, settings keys, notes to verify, items for `0020` |
| `migrations/0001`–`0019` | Numbered, forward-only SQL. The authoritative schema. Never executed yet; patched in place once, in Stage C, before any deploy |
| `functions/_shared/` | Shared Edge Function helpers: auth, idempotency, validation |
| `functions/notify/` | The **only** place Resend and Expo Push are called |
| `seed/` | Local and preview-only fixtures (reference data for every environment is migration `0019`) |
| `tests/database/` | pgTAP tests `00000_setup` and `01`–`11` (`10_policies`, `11_stage_c` added in Stage C) |
| `tests/load/` | `concurrency_first_n.sh` — run against local Supabase only |

## `apps/web/content/legal/` — published legal copy (drafts)

Student Terms, Partner Terms, Privacy Notice, Cookie Policy. All marked
`publishable: false` until solicitor sign-off; patched for Stage C (D56–D61). Business Terms
(Document 2): **[Missing]**; `business-terms.md` will be added after solicitor review (OQ-MISS-03).

## Code

| Path | Owns |
| --- | --- |
| `apps/student/` | Expo student app |
| `apps/business/` | Expo business app |
| `apps/web/` | Next.js site |
| `packages/core/` | Shared domain logic; `core/qr/` is owner-reviewed |
| `packages/api/` | API clients and generated `supabase/types.ts` |
| `packages/ui/` | Shared UI primitives |
| `packages/config/` | Shared TS, ESLint, and build configuration |
| `e2e/web/`, `e2e/mobile/` | End-to-end test suites |

## Root

| File | Owns |
| --- | --- |
| `CLAUDE.md` | Project summary, stack, non-negotiable rules, commit format |
| [docs/CHANGELOG.md](CHANGELOG.md) | Stage-by-stage change history (Keep a Changelog style) |
| `turbo.json`, `pnpm-workspace.yaml` | Workspace and task configuration |
| `.github/CODEOWNERS` | Paths requiring owner review |
| `.claude/commands/apply-decision.md` | Propagate a decision across every affected file |
