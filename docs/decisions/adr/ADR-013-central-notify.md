# ADR-013: Central notify service, type registry and limits engine, built but switched off

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Notifications must be able to be switched on in P2 without rework, and essential messages must be logged consistently (§16). At launch only essential emails and in-app inbox messages are sent (§9).

## Decision

We build a **central `notify` service + type registry + limits engine**, switched off at launch (§16). Every message, including essential ones, goes through the `notify` Edge Function; nothing else sends email or push directly, enforced by code review and a lint rule (§9.1; see `docs/architecture/notifications.md`).

## Consequences

Some unused code at launch (§16).

## Alternatives Rejected

Not recorded in the source document.
