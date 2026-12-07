# ADR-009: Implement "first N" quantity with atomic conditional UPDATEs and no claiming

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Limited-quantity offers must be correct under concurrency, and simple (§16).

## Decision

"First N" quantity is enforced with an **atomic conditional `UPDATE`** with a consistent lock order and no claiming (§16). Locks are always taken in the order offers → offer_branches → daily counters so two transactions can't deadlock (§7.13; see `docs/architecture/critical-flows.md`).

## Consequences

Hot rows for very popular offers, acceptable at P1–P2 volumes (§16). A popular Freshers offer might see a few hundred attempts in a minute, each holding the row lock for a few milliseconds (§7.13).

Revisit if a national brand runs a single offer with thousands of attempts per second (P2+): a queue would only be worth adding then (§7.13).

## Alternatives Rejected

Not recorded in the source document.
