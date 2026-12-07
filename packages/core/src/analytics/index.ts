// Analytics: the typed PostHog event catalogue, consent gate and privacy guard.
// Source: docs/architecture/analytics-events.md; D57, D59; supabase/migrations/0018_analytics_ids.sql.

export * from "./capture.ts";
export * from "./events.ts";
export * from "./identity.ts";
export * from "./privacy.ts";
export * from "./properties.ts";
export type * from "./spec.ts";
