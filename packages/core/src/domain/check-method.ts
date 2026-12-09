import type { CheckMethod } from "./enums.ts";

/**
 * The in-store check methods by the letters used in the product docs and UI copy.
 *
 * Source: docs/product/glossary.md ("Check method": **A** swipe and look at the screen ·
 * **B** scan with the STUCO Business app · **C** type the business's own till code) and D11
 * in docs/decisions/product-decisions.md. Online methods (`online_link`, `online_code`) and
 * `unique_code` (P2) have no letter. Letters keep this check-method meaning (ADR-019); the
 * product-level modes (swipe A, staff_scan B, both A+B, code C) are in redemption-mode.ts.
 */
export const CHECK_METHOD_LETTERS = {
  A: "swipe",
  B: "offer_scan",
  C: "till_code",
} as const satisfies Record<string, CheckMethod>;

export type CheckMethodLetter = keyof typeof CHECK_METHOD_LETTERS;

/** In-store method by letter. */
export function checkMethodForLetter(letter: CheckMethodLetter): CheckMethod {
  return CHECK_METHOD_LETTERS[letter];
}

/** Letter for an in-store method, or `null` for online and unique-code methods. */
export function checkMethodLetter(method: CheckMethod): CheckMethodLetter | null {
  for (const [letter, value] of Object.entries(CHECK_METHOD_LETTERS)) {
    if (value === method) return letter as CheckMethodLetter;
  }
  return null;
}

/**
 * Methods whose offers are online (no branch). Mirrors the generated column
 * `offers.is_online` (supabase/migrations/0005_offers.sql:23).
 */
export const ONLINE_CHECK_METHODS = ["online_link", "online_code"] as const satisfies readonly CheckMethod[];

export function isOnlineCheckMethod(method: CheckMethod): boolean {
  return (ONLINE_CHECK_METHODS as readonly CheckMethod[]).includes(method);
}
