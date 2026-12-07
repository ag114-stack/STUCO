# ADR-003: Use one Next.js app for the public site, portal, admin and partner areas

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

The main reason recorded is that one app means less to deploy and maintain (§16). Principle P1 (Lean) calls for one web app (§1.2).

## Decision

We will run **one Next.js app** (App Router) for the public site, business portal, admin and partner areas, separated by routes and hosts (§16). `admin.stuco.app` serves `/admin/*` through a host rewrite in middleware, with separate cookies and MFA enforced (§5.1, §5.3; see `docs/architecture/web.md`).

## Consequences

Admin is isolated by host, middleware and RLS, not by a separate deployment (§16). Middleware checks are for UX only; RLS is the real guard (§5.3, principle P7).

## Alternatives Rejected

Not recorded in the source document.
