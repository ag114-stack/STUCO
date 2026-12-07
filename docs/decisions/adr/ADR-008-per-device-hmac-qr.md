# ADR-008: Use per-device HMAC rotating QR tokens generated offline

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

The QR codes must work without signal and stop screenshots being reused after use (§16). Shops often have weak signal, so principle P4 makes offline QR generation a design requirement (§1.2).

## Decision

QR tokens are **per-device HMAC rotating tokens** generated offline, with 30 s windows, single use (§16). The per-device secret is generated at login, stored encrypted on the server and in secure storage on the phone, and rotated on new login, revocation and every 90 days. The server accepts ±1 window and blocks reuse through `private.used_qr_tokens` (§8.1; see `docs/architecture/security.md`).

## Consequences

Per-device secrets to manage and rotate. About 90 s of residual screenshot risk is accepted (§16). The risk is reduced by the short window, single use, staff seeing the first name and tier, the 2-device limit and fraud flags (§8.1).

## Alternatives Rejected

Not recorded in the source document.
