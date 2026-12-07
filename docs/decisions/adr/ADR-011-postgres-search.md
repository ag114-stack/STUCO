# ADR-011: Search with Postgres full-text and pg_trgm, no external search service

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

One less vendor; Postgres search is good enough for city-scale data (§16).

## Decision

Search uses **Postgres full-text + pg_trgm**, with no external search service (§16). `search_offers` normalises the query with `lower(private.f_unaccent(q))` and matches on `search_tsv` or trigram similarity (§6.9; see `docs/architecture/backend-supabase.md`).

## Consequences

Revisit if search quality or load becomes a problem (Typesense/Algolia) (§16).

## Alternatives Rejected

### Typesense / Algolia

Not adopted for launch. Revisit if search quality or load becomes a problem (§16). The source records no further comparison.
