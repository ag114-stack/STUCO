# ADR-017: Use one error envelope, one error catalogue and one SQL → HTTP mapping for every API surface

> Source: Stage E (monorepo foundation). Adopts `docs/api/edge-functions-part-1.md` §1.4, §1.5 and §2 as the error contract, extended by API Part 2 (G8, §9.15), API Part 3 §12.1, `docs/api/appendix-a.md` and every error raised in `supabase/migrations/`. Implemented in `packages/core/src/constants/` (`errors.ts`, `api.ts`, `settings.ts`, `rate-limits.ts`).

## Status

Accepted

## Date

2026-12-07

## Context

STUCO has three call types (API Part 1 §1.1, decision A1): PostgREST table reads and writes, RPCs, and Edge Functions. The rule that the server decides (ADR-005, CLAUDE.md rule 1) means most refusals start life in Postgres as `private.fail('code')` (`0013_rpc_core.sql:19-23`: SQLSTATE `P0001`, message = code, DETAIL = JSON or `''`). The apps need one error handler (decision A4), staff and students need the right copy (F04, F11), and the Edge harness needs one way to turn a Postgres error into an HTTP response.

Before this ADR the codes lived in four places that had drifted apart:

- API Part 1 §2 (the catalogue with HTTP statuses and copy), written **before** the Stage C decisions D01–D62 + D38a and before migrations 0017–0020;
- API Parts 2–3 and Appendix A, which add codes (`location_stale`, `invalid_range`, `age_confirmation_required`, `last_branch`, `deletion_window_passed`, `refund_not_eligible`, `already_refunded`, `confirmation_mismatch`, `already_closed`, `undo_expired`, `undo_conflict`, `no_changes`, `appeal_window_closed`);
- the migrations, which raise more than 100 distinct codes (including the dynamic `private.offer_block_reason` results and the raw raises `population_locked` 0002:80, `last_owner` 0016:157 and `slug_reserved` 0004:71), some under different names from the spec;
- `supabase/migrations/README.md` §7, which has its own copy table.

Related requirements: INF-32 (forced upgrade), STU-49 (method A refusals), BA-07–BA-10 (scan), PTR-14 (Partner 18+ gate).

## Decision

We will treat API Part 1 §1.5 and §2 as the single error contract for RPCs and Edge Functions, encoded once in `packages/core/src/constants/errors.ts` and imported by the apps, `packages/api` and the Edge harness.

1. **Envelope (§1.5).** Errors are `{ "error": { code, message, details?, request_id, retry_after } }`; Edge successes are `{ "data", "meta": { request_id, server_time, replayed? } }`. Types: `ApiErrorBody`, `ApiErrorEnvelope`, `ApiSuccess<T>`; builder: `toErrorEnvelope()`.
2. **Catalogue.** Every code has `{ http, message, student?, staff?, presentation?, group, source }`. API Part 1 §2.1–2.9 is authoritative for code, HTTP status and copy. Codes from Parts 2–3, Appendix A and SQL are added with a source citation. A code with no documented copy has `message: null` and shows the `internal_error` message. Copy keeps `{n}`, `{time}`, `{days}`, `{from}`, `{to}`, `{date}`, `{branch}`, `{max}`, `{city}` as tokens, which `formatMessage(code, audience, params)` fills.
3. **HTTP for undocumented codes.** A code that §2 does not list gets **422**, by the §1.5 rule ("P0001 with message X → code X, HTTP 422 unless §2 says otherwise"). This also applies to the Appendix A codes marked "new", whose statuses are not documented.
4. **SQL → API mapping (`fromPostgrestError`).**
   - `P0001` with message X → X after the alias map below, with its catalogue status. DETAIL is parsed as a JSON object, and omitted when it is `''` or null. A `P0001` whose message is not a catalogue code (for example a plain `raise exception 'text'`) → 500 `internal_error`, so internal text never reaches a client.
   - `42501` → 403 `forbidden` (RLS denials and the protected-column triggers in 0011).
   - `23505` → 409 `conflict`.
   - `23514` with message `slug_reserved` → 409 `slug_reserved`. Any other `23514` (CHECK constraint) → 422 `validation_failed`, following API Part 2 §8.6 ("out-of-range values return `validation_failed`").
   - Anything else → 500 `internal_error`.
   - Only `P0001` details are passed on. Postgres DETAIL text for other errors can echo row values (for example `Key (email)=(…)`), so it is dropped (CLAUDE.md rule 3).
5. **Unknown codes (§1.4).** Clients treat any code they do not know as `internal_error`, but show the server's `message`. `normaliseErrorCode()` does this.
6. **SQL alias map.** Where SQL raises a different name for the **same** documented condition, the API exposes the documented name. We checked each pair against its SQL context:

   | SQL code | API code | SQL context | Spec |
   | ----- | ----- | ----- | ----- |
   | `under_age` | `under_minimum_age` | `svc_profile_bootstrap`, DOB below `account.min_age` (0017:193-194) | Part 1 §2.2, §4.2; D01 |
   | `invalid_partner_code` | `partner_code_invalid` | `svc_profile_bootstrap`, no active partner with that code (0017:207-210) | Part 1 §2.2, §4.2 |
   | `device_signup_limit` | `install_signup_limit` | `svc_profile_bootstrap`, per-installation cap from `devices.new_accounts_per_install` / `_window_days` (0017:199-203) | Part 1 §2.2, §1.10; D06 |
   | `already_founding_partner` | `fp_already` | `svc_reserve_fp_place`, business already Founding Partner (0017:758) | Part 1 §2.8; Part 3 §10 |
   | `code_taken` | `partner_code_taken` | `svc_partner_apply`, unique violation on `partners.code`, the table's only unique column (0017:1070-1071; 0008) | Part 1 §2.9; Part 3 §12.1 |

   **Not aliased**, because the meanings differ or the spec's code would carry the wrong copy or status. They stay as their own catalogue entries (422, no copy yet):

   | SQL code | Nearest spec code | Why not |
   | ----- | ----- | ----- |
   | `slug_taken` (0017:81, :373) | `slug_reserved` | A unique-slug race on insert, not a reserved or city slug |
   | `link_expired` (0017:615) | `invite_expired` / `invite_invalid` | One SQL code covers unknown, used and expired link tokens; Part 2 §9.8 splits them across two codes |
   | `invite_used` (0017:472) | `invite_invalid` | More specific than the spec code; Part 2 §9.5 only says "single use" |
   | `invite_email_mismatch` (0017:475) | `forbidden` | Part 2 §9.5 lists email mismatch under `forbidden` (403); aliasing would change the status and lose the reason |
   | `plan_limit_devices` (0017:622), `plan_limit_locations` (0017:399) | `plan_limit` | Part 2 §9.6 and §9.8 use `plan_limit`, but its §2.7 copy is about live offers |

7. **Precedence on conflicts.** Product decisions (D01–D62 + D38a) and the migrations win over API Parts 1–3 wherever they disagree (Part 1 header). For **copy**, §2 wins over `supabase/migrations/README.md` §7 and the QA plans unless a decision says otherwise. Every conflict is listed below and in `docs/decisions/open-questions.md`, not silently resolved.
8. **Drift tests.** `packages/core/test/constants/` re-reads `supabase/migrations/*.sql` (every `private.fail` literal, raw raise and `offer_block_reason` result), the API Part 1 §2 tables (codes, statuses, copy) and the `0019` settings seed, and fails on any difference.

### Copy and meaning conflicts found

| Code | Conflict | Kept |
| ----- | ----- | ----- |
| `under_minimum_age` | Copy hard-codes "16 or over". That agrees with D01 and `account.min_age = 16`, but goes stale if the setting changes | §2.2 copy; follow-up to template it |
| `age_confirmation_required` | No copy in Part 3; README §7 gives "You must be 18 or over" (D36, `partner.min_age = 18`; DETAIL carries `min_age`) | README copy |
| `location_unconfirmed` | §2.5 says "Ask staff to scan your offer QR"; README §7 and QA plans (TC-STU-49-4, SC-2-2c) say "Ask staff to scan your ID". Part 2 §7.1 sets `details.fallback = "offer_qr"` | §2.5 |
| `not_allowed` | §2.4 staff copy is "You can't do that at this branch."; README §7 gives it the `device_not_linked` copy. SQL raises it for every permission refusal, not only at a branch | §2.4 |
| `too_many_stamps` | README §7 hard-codes "Max 3 per scan"; owners can set 1–10 (D14) | §2.6 with `{max}` |
| `plan_limit` | README §7 says "Pause or end another offer"; §2.7 says "Pause another one". Part 2 also uses `plan_limit` for locations and devices, where the copy does not fit | §2.7 |
| `version_conflict` | Part 2 §9.12 and README §7 say "Edited by someone else a moment ago"; §2.1 says "Someone else edited this a moment ago" | §2.1 |
| `business_inactive` | §2.7 has business-portal copy; README §7 adds staff copy for `redeem_reward` at a closed business | §2.7 message plus README staff copy |
| `email_in_use` | §2.2 copy is about a university email; `svc_profile_bootstrap` (0017:213-214) also raises it when the **login** email is on another profile | §2.2; open question |
| `location_required` | §2.3 is a silent discovery fallback; `private.insert_branch` (0017:66) raises it for a branch with no coordinates | §2.3; open question |
| `partner_code_invalid` | Part 1 §4.2 says the profile is still created (`partner_applied: false`); `svc_profile_bootstrap` raises and rolls back the whole sign-up | Code aliased; behaviour is an open question |

## Consequences

- Apps, `packages/api` and Edge Functions share one handler and one set of strings, so a new SQL code without a catalogue entry fails CI instead of reaching users as a bare code.
- 29 codes (SQL-only and Appendix A "new") have no copy yet and show the generic `internal_error` message. Product and design need to write copy for the ones users can actually hit.
- Several undocumented statuses default to 422 even where 409 reads more naturally (`slug_taken`, `already_member`, `already_linked`, `already_claimed`, `request_pending`, `already_refunded`, `already_closed`). Changing them later is additive for clients that branch on `code`, but not for clients that branch on status.
- The analytics dictionary uses SQL names as `reason` values (`already_founding_partner`, `code_taken` in `docs/architecture/analytics-events.md`), while the API exposes `fp_already` and `partner_code_taken`. Whoever owns the analytics catalogue has to pick one.
- `formatMessage` leaves an unfilled `{token}` visible rather than inventing text. Callers must pass the params the copy needs.

## Alternatives Rejected

### Rename the SQL codes to match the spec

This would be cleaner, but 0013–0017 are already applied locally and covered by pgTAP. Renaming would also break the analytics reasons that use the SQL names. An alias map at the boundary costs one lookup and keeps both sides stable. A future migration can still rename, and the drift test will show when the aliases are no longer needed.

### Map every `P0001` to 422 and ignore §2 statuses

This is simpler, but `not_found` (404), `not_allowed` (403), `too_many_attempts` (429) and `email_in_use` (409) would get the wrong status, and clients and monitoring branch on status.

### Pass Postgres DETAIL through for every error

This would help debugging, but unique-violation and check-constraint DETAIL can contain user data. Only our own `private.fail` DETAIL is passed on.

### Map unknown `23514` to `internal_error`

This was considered for the harness, but API Part 2 §8.6 documents CHECK-constraint failures as `validation_failed`. A 500 would also page on-call for user input errors.
