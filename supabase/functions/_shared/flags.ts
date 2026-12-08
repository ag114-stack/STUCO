// Server-side feature flags and kill switches from `public.feature_flags` (0010_growth_events.sql:160;
// seeds in 0019 and 0021 §3; API Part 1 §1.12; Stage F decision F).
//
//   await requireNotKilled(ctx, "kill_swipe_redemption");   // redeem-swipe
//   await requireFlag(ctx, "id_photo_verification");        // a switched-off feature
//   if (await isFlagOn(ctx, "ntf_marketing")) { … }          // notify
//
// Semantics (the server decides, CLAUDE.md rule 1):
// - Feature flags: `enabled = true` means the feature is ON. requireFlag() throws 403
//   `feature_disabled` while it is off.
// - Kill switches (`kill_*`, phase P1) are inverted: `enabled = true` means the feature is
//   KILLED. requireNotKilled() throws 403 `feature_disabled` while the switch is on. Seeded off.
// - A key with no row reads as `enabled = false`, exactly like `private.flag_enabled`
//   (0015_cron.sql:20-24): an unknown feature flag is off, a missing kill switch is not killed.
// - A failed read throws (500): we never guess a flag's value.
// - `rollout` (cities/platforms) is not applied here; no P1 flag uses it.
//
// Rows are read with the service client and cached in module scope for FLAG_CACHE_TTL_MS, so
// a switch takes effect within 15 s on every warm worker, at one query per worker per window.

import { z } from "zod";
import { type FlagKey, isFlagKey } from "@stuco/core/flags/index.ts";
import type { RequestContext } from "./context.ts";
import { serviceClient } from "./db.ts";
import { ApiError, apiErrorFromPostgrest } from "./errors.ts";

export type { FlagKey };

/** Kill-switch keys (inverted flags). */
export type KillSwitchKey = Extract<FlagKey, `kill_${string}`>;

export const FLAG_CACHE_TTL_MS = 15_000;

const FlagRow = z.object({ key: z.string(), enabled: z.boolean() });

let cache: { at: number; values: ReadonlyMap<string, boolean> } | null = null;
let inflight: Promise<ReadonlyMap<string, boolean>> | null = null;

async function load(ctx: RequestContext): Promise<ReadonlyMap<string, boolean>> {
  const { data, error } = await serviceClient(ctx).from("feature_flags").select("key, enabled");
  if (error) throw apiErrorFromPostgrest(error);
  const parsed = z.array(FlagRow).safeParse(data);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "feature_flags shape" });
  return new Map(parsed.data.filter((row) => isFlagKey(row.key)).map((row) => [row.key, row.enabled]));
}

/** All flag values (`enabled` column), cached for FLAG_CACHE_TTL_MS. */
export async function flagValues(
  ctx: RequestContext,
  now = Date.now(),
): Promise<ReadonlyMap<string, boolean>> {
  if (cache !== null && now - cache.at < FLAG_CACHE_TTL_MS) return cache.values;
  inflight ??= load(ctx).finally(() => {
    inflight = null;
  });
  const values = await inflight;
  cache = { at: Date.now(), values };
  return values;
}

/** Test hook: forget the cached flags. */
export function resetFlagCache(): void {
  cache = null;
  inflight = null;
}

/** The raw `enabled` value (false when the row is missing). */
async function enabled(ctx: RequestContext, key: FlagKey): Promise<boolean> {
  return (await flagValues(ctx)).get(key) === true;
}

/** True when a feature flag is on. Do not use for kill switches: use isKilled(). */
export function isFlagOn(ctx: RequestContext, key: Exclude<FlagKey, KillSwitchKey>): Promise<boolean> {
  return enabled(ctx, key);
}

/** Throws 403 `feature_disabled` while a feature flag is off (§1.12). */
export async function requireFlag(ctx: RequestContext, key: Exclude<FlagKey, KillSwitchKey>): Promise<void> {
  if (!(await enabled(ctx, key))) throw new ApiError("feature_disabled");
}

/** True while a kill switch is ON (the feature is stopped). */
export function isKilled(ctx: RequestContext, key: KillSwitchKey): Promise<boolean> {
  return enabled(ctx, key);
}

/** Throws 403 `feature_disabled` while a kill switch is on (Stage F decision F). */
export async function requireNotKilled(ctx: RequestContext, key: KillSwitchKey): Promise<void> {
  if (await enabled(ctx, key)) throw new ApiError("feature_disabled");
}

/**
 * For `notify`: whether a message type gated by `message_types.flag_key` (0009) may be sent.
 * A null flag key means ungated (essential messages). A key that is not a known flag is
 * treated as off, so a typo can never switch a gated message type on.
 */
export async function messageFlagAllows(ctx: RequestContext, flagKey: string | null): Promise<boolean> {
  if (flagKey === null) return true;
  if (!isFlagKey(flagKey) || flagKey.startsWith("kill_")) return false;
  return enabled(ctx, flagKey);
}
