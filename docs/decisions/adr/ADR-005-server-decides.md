# ADR-005: The server decides: money and trust writes only through SECURITY DEFINER RPCs

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Fraud resistance and consistency (§16). Principle P2 (The server decides) says the apps never decide whether a redemption, stamp, limit, quantity, cooldown or permission is allowed; every check happens in Postgres functions or Edge Functions (§1.2).

## Decision

Redemptions, stamps, quantities and billing state are written **only** via `SECURITY DEFINER` RPCs called by Edge Functions (§16).

## Consequences

More backend code. The apps can't work fully offline for redemption (§16).

## Alternatives Rejected

Not recorded in the source document.
