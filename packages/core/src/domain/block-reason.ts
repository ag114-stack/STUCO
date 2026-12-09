/**
 * Why a student cannot use an offer right now, as RETURNED (not raised) by the eligibility
 * check `private.offer_block_reason` (latest definition: supabase/migrations/0022_stage_g_support.sql;
 * first 0013_rpc_core.sql:221-302).
 *
 * The same function feeds:
 *  - `private.scan_options` (0013:1044-1080): `offers[].blocked_reason` on the staff scan screen;
 *  - `you_are_here` in the feed (0014:367-368), which adds `sign_in_required` for guests;
 *  - `redeem_offer` (0013:470), which raises the code via `private.fail` instead.
 *
 * `null` means "eligible". Display only: the server re-checks everything at redemption time
 * (CLAUDE.md rule 1). Clients must treat an unknown string as "blocked" (Part 1 §1.4).
 */
export const BLOCK_REASON_VALUES = [
  "not_found",
  "not_live",
  "sold_out",
  "not_started",
  "ended",
  "account_inactive",
  "tier_locked",
  "age_restricted",
  "branch_required",
  "not_at_branch",
  "sold_out_branch",
  "outside_valid_times",
  "already_used",
  "cooldown",
  // 0022 (BP-32, redemption cluster): the redeem pre-check also reports the daily limits.
  "daily_limit",
  "daily_limit_branch",
] as const;
export type BlockReason = (typeof BLOCK_REASON_VALUES)[number];

/** Extra reason returned only by the feed's "you're here" block for guests (0014:367). */
export const FEED_ONLY_BLOCK_REASON_VALUES = ["sign_in_required"] as const;

/** Every reason the feed can return (`offer_block_reason` plus `sign_in_required`). */
export const FEED_BLOCK_REASON_VALUES = [...BLOCK_REASON_VALUES, ...FEED_ONLY_BLOCK_REASON_VALUES] as const;
export type FeedBlockReason = (typeof FEED_BLOCK_REASON_VALUES)[number];

export function isBlockReason(value: unknown): value is BlockReason {
  return typeof value === "string" && (BLOCK_REASON_VALUES as readonly string[]).includes(value);
}

export function isFeedBlockReason(value: unknown): value is FeedBlockReason {
  return typeof value === "string" && (FEED_BLOCK_REASON_VALUES as readonly string[]).includes(value);
}
