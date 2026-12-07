// Public API of @stuco/api. Prefer the subpaths (`@stuco/api/supabase`, `/edge`, `/queries`,
// `/types`) so that bundles only pull in what they use; this barrel re-exports all of them.

export * from "./supabase/client.ts";
export * from "./edge/invoke.ts";
export * from "./queries/keys.ts";
export type { Database, Json, Tables, TablesInsert, TablesUpdate, Enums } from "./supabase/types.ts";
