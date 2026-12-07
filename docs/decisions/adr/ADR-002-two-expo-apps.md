# ADR-002: Build two separate Expo (React Native) apps with Expo Router

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Students and businesses are different audiences, with different permissions and store listings. Staff phones only need the business app (§16).

## Decision

We will build two separate Expo (React Native) apps using Expo Router, one for students (`apps/student`) and one for businesses (`apps/business`), sharing packages (§16, §3).

## Consequences

Two store listings to maintain. The shared design system reduces the work (§16).

## Alternatives Rejected

Not recorded in the source document.
