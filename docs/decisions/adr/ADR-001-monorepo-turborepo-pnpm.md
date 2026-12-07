# ADR-001: Use a Turborepo monorepo with pnpm and strict TypeScript

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

One developer builds the student app, the business app, the web app and the Edge Functions, which need shared types and rules (§16). Architecture principle P1 (Lean) calls for one code repository (§1.2). The monorepo layout and package responsibilities are in `docs/architecture/overview.md` §3.

## Decision

We will use a Turborepo monorepo with pnpm workspaces and TypeScript `strict` everywhere (§16), with ESLint, Prettier and Node LTS (§3). Each package has a defined responsibility and a list of things it must not do (§3.1); for example `packages/core` must not import React or Supabase, and `apps/web` must not hold the service-role key.

## Consequences

Shared types and rules across the apps and Edge Functions. Needs discipline on package boundaries (§16); the boundaries are listed in §3.1 of `docs/architecture/overview.md`.

## Alternatives Rejected

Not recorded in the source document.
