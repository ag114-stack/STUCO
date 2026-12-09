import type { CheckMethod, RedemptionMode } from "./enums.ts";

// Redemption modes (D11; founder decisions 2026-12-08 §2.1; ADR-019 "Redemption-method mapping").
//
// `public.redemption_mode` (0022) is the product setting: swipe (A), staff_scan (B), both (A+B,
// default) and code (C). `check_method` stays as the detail, and 0022's CHECK
// `offers_redemption_mode_consistent` keeps the two (and the deprecated `allow_swipe`) in step:
//   code       → check_method in (till_code, online_link, online_code, unique_code)
//   staff_scan → check_method = offer_scan
//   swipe/both → check_method = swipe
//   allow_swipe = redemption_mode in (swipe, both)
// Server behaviour: a swipe is accepted on swipe and both; staff scans (ID QR, Offer QR, typed
// member code) on swipe, staff_scan and both; code is reveal/link only. A swipe on staff_scan is
// refused with `swipe_not_allowed`.
//
// The server decides (CLAUDE.md rule 1): clients use these helpers to choose what to show, never
// to allow a redemption.

/** Product-doc letters for each mode. `CHECK_METHOD_LETTERS` keeps the check-method meaning. */
export const REDEMPTION_MODE_LETTERS = {
  swipe: "A",
  staff_scan: "B",
  both: "A+B",
  code: "C",
} as const satisfies Record<RedemptionMode, string>;

/** Display default only (setting `redeem.default_redemption_mode`); the server applies its own. */
export const DEFAULT_REDEMPTION_MODE: RedemptionMode = "both";

/** check_method values that mean mode `code` (mirrors `offers_redemption_mode_consistent`). */
export const CODE_CHECK_METHODS = [
  "till_code",
  "online_link",
  "online_code",
  "unique_code",
] as const satisfies readonly CheckMethod[];

/** check_method values used by the non-code modes (`swipe`/`both` → swipe, `staff_scan` → offer_scan). */
export const SCAN_CHECK_METHODS = ["swipe", "offer_scan"] as const satisfies readonly CheckMethod[];

/** True when the server accepts a student swipe in this mode (swipe, both). */
export function modeAllowsSwipe(mode: RedemptionMode): boolean {
  return mode === "swipe" || mode === "both";
}

/** True when the server accepts staff scans in this mode (swipe, staff_scan, both). */
export function modeAllowsStaffScan(mode: RedemptionMode): boolean {
  return mode !== "code";
}

export function isCodeMode(mode: RedemptionMode): boolean {
  return mode === "code";
}

function isCodeCheckMethod(method: CheckMethod): boolean {
  return (CODE_CHECK_METHODS as readonly CheckMethod[]).includes(method);
}

/**
 * Stored detail for a non-code mode: swipe and both → `swipe`, staff_scan → `offer_scan`. Code
 * modes need an explicit detail (till or online code).
 */
export function checkMethodForMode(mode: Exclude<RedemptionMode, "code">): CheckMethod {
  return mode === "staff_scan" ? "offer_scan" : "swipe";
}

/** Value 0022 keeps in the deprecated `offers.allow_swipe`. */
export function allowSwipeForMode(mode: RedemptionMode): boolean {
  return modeAllowsSwipe(mode);
}

/**
 * Mirrors the 0022 CHECK `offers_redemption_mode_consistent`: the check method fits the mode and,
 * when given, `allow_swipe` equals `allowSwipeForMode(mode)`.
 */
export function isModeConsistentWithCheckMethod(
  mode: RedemptionMode,
  method: CheckMethod,
  allowSwipe?: boolean,
): boolean {
  if (allowSwipe !== undefined && allowSwipe !== allowSwipeForMode(mode)) return false;
  return mode === "code" ? isCodeCheckMethod(method) : method === checkMethodForMode(mode);
}

/**
 * Mode for pre-0022 columns; the same mapping as the 0022 backfill: swipe + allow_swipe → both;
 * swipe without allow_swipe → staff_scan; offer_scan → staff_scan; till, online and unique codes
 * → code.
 */
export function redemptionModeFromLegacy(method: CheckMethod, allowSwipe: boolean): RedemptionMode {
  if (isCodeCheckMethod(method)) return "code";
  if (method === "swipe" && allowSwipe) return "both";
  return "staff_scan";
}
