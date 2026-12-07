# ADR-007: Staff devices are anonymous Supabase auth users linked by a 60-second single-use QR

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

No staff accounts or emails should be needed, and revocation must be instant (§16).

## Decision

Staff devices are **anonymous Supabase auth users** linked to one branch by a 60 s single-use QR (§16). The owner or manager shows a QR with a nonce that expires after 60 s; the new phone signs in anonymously (with CAPTCHA) and claims the nonce. Revoking sets `revoked_at`, broadcasts `device:{id} revoked` and deletes the anonymous auth user so its refresh token stops working (§7.7).

## Consequences

No staff accounts or emails needed, and instant revocation. Anonymous sign-in must be protected (CAPTCHA, rate limit) and unused anonymous users cleaned up (§16). The security playbook assigns a weekly clean-up of anonymous users with no `staff_devices` row older than 24 h to the developer (SG3; see `docs/architecture/security-threat-model.md`).

Anonymous sign-in availability and the CAPTCHA recommendation must be verified on the Supabase plan (§7.7; OQ-ARCH-01).

## Alternatives Rejected

Not recorded in the source document.
