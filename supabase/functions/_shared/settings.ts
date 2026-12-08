// Server-side reads of `public.settings` for the redemption and scan functions (redeem-swipe,
// reveal-code, scan). The SQL helper `private.setting_num` (0013_rpc_core.sql:13-16) is not
// exposed to PostgREST, so the Edge layer reads the row itself with the service client.
//
// - The value is jsonb; like `private.setting_num` it accepts a JSON number or a numeric string
//   (`value #>> '{}'`).
// - A missing or malformed row falls back to the seed value in @stuco/core SETTINGS (the same
//   number the migration inserts), exactly as `private.setting_num(key, default)` does in SQL.
//   The client never supplies or applies any of these numbers (CLAUDE.md rule 1).
// - A failed read throws (500): we never guess.
// - Values are cached per worker for SETTING_CACHE_TTL_MS, so an admin change applies within
//   15 s, at one query per key per worker per window.

import { SETTINGS, type SettingKey } from "@stuco/core/constants/index.ts";
import type { RequestContext } from "./context.ts";
import { serviceClient } from "./db.ts";
import { ApiError, apiErrorFromPostgrest } from "./errors.ts";

export const SETTING_CACHE_TTL_MS = 15_000;

/** Setting keys whose catalogue type is integer. */
export type IntegerSettingKey = {
  [K in SettingKey]: (typeof SETTINGS)[K]["type"] extends "integer" ? K : never;
}[SettingKey];

const cache = new Map<string, { at: number; value: number }>();

/** Test hook: forget cached settings. */
export function resetSettingCache(): void {
  cache.clear();
}

function asInteger(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  return Number.isInteger(n) ? n : null;
}

/** An integer setting from `public.settings`, falling back to its seed value. */
export async function integerSetting(
  ctx: RequestContext,
  key: IntegerSettingKey,
  now = Date.now(),
): Promise<number> {
  const hit = cache.get(key);
  if (hit !== undefined && now - hit.at < SETTING_CACHE_TTL_MS) return hit.value;
  const { data, error } = await serviceClient(ctx)
    .from("settings")
    .select("key, value")
    .eq("key", key)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = data as { value?: unknown } | null;
  const seed = SETTINGS[key].seed as unknown;
  const value = asInteger(row?.value) ?? asInteger(seed);
  if (value === null) throw new ApiError("internal_error", { cause: "setting shape" });
  cache.set(key, { at: now, value });
  return value;
}
