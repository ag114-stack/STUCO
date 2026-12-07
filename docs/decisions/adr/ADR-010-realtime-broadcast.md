# ADR-010: Use Realtime Broadcast from RPCs instead of Postgres Changes

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Broadcast is cheaper and more scalable, with no per-subscriber RLS checks per change (§16, §6.6).

## Decision

Live updates use **Realtime Broadcast** sent from RPCs instead of Postgres Changes (§16). Access to private channels is controlled with `realtime.messages` policies (Realtime Authorization) (§6.6; see `docs/architecture/backend-supabase.md`).

## Consequences

We must remember to send broadcasts; this is wrapped in shared helpers (§16).

To verify: whether `realtime.send` from SQL sends only after commit; if not, broadcasts are sent from the Edge Function after the RPC returns (§6.6; OQ-ARCH-02). The risk register lists Postgres Changes for low-volume channels as a fallback if Realtime Authorization is not available on our plan (§17.1).

## Alternatives Rejected

### Postgres Changes

Rejected because Postgres Changes runs RLS checks per subscriber per change, which gets expensive at scale (§6.6). Kept only as a documented fallback for low-volume channels (§17.1).
