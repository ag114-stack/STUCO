import { z } from "zod";
import { PUNCH_CARD_STATUS_VALUES } from "../domain/enums.ts";
import { SCAN_TOKEN_TYPE_VALUES } from "../domain/checks.ts";
import { IsoDateTime, LocationFix, RedemptionResult, StudentBadge, Uuid } from "./shared.ts";

/**
 * Redemption and scan schemas: API Part 2 §7.1 (redeem-swipe), Part 1 §6.3 (scan),
 * Part 2 §7.2 (scan-action) and §7.3 (reveal-code).
 *
 * Eligibility, quantities, cooldowns, geofence and limits are all decided in SQL
 * (`redeem_offer`, 0013_rpc_core.sql:405). Nothing here applies a business rule.
 */

// ---------- Part 2 §7.1 redeem-swipe (method A) ----------

export const RedeemSwipeReq = z.object({
  offer_id: Uuid,
  branch_id: Uuid,
  location: LocationFix, // captured when the deal page opened, refreshed on swipe start
  source: z.enum(["deal_page", "youre_here"]).default("deal_page"), // analytics only
});
export type RedeemSwipeReq = z.infer<typeof RedeemSwipeReq>;

export const RedeemSwipeRes = RedemptionResult;
export type RedeemSwipeRes = z.infer<typeof RedeemSwipeRes>;

// ---------- Part 1 §6.3 scan ----------

/** Crockford base32 (no I, L, O, U): 5-char member code + optional dash + 3-char window code. */
export const BackupCode = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{5}-?[0-9A-HJKMNP-TV-Z]{3}$/i);

export const ScanReq = z.object({
  branch_id: Uuid, // staff devices: must equal their linked branch (0013_rpc_core.sql:1094)
  input: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("qr"), token: z.string().max(200) }),
    z.object({ kind: z.literal("backup"), code: BackupCode }),
  ]),
});
export type ScanReq = z.infer<typeof ScanReq>;

/** One offer the staff screen lists (`private.scan_options`, 0013_rpc_core.sql:1044-1080). */
export const ScanOptionOffer = z.object({
  offer_id: Uuid,
  title: z.string(),
  // A BlockReason (domain/block-reason.ts) or null; kept a string so new codes don't break
  // older apps (Part 1 §1.4).
  blocked_reason: z.string().nullable(),
});

/** `private.cards_payload` (0013_rpc_core.sql:676-683); status from `public.punch_card_status`. */
export const ScanOptionCard = z.object({
  template_id: Uuid,
  title: z.string(),
  reward: z.string(),
  required: z.number().int(),
  eligible: z.boolean(),
  cards: z.array(
    z.object({ card_id: Uuid, status: z.enum(PUNCH_CARD_STATUS_VALUES), stamps: z.number().int() }),
  ),
});

/**
 * D31 / BA-13: full cards frozen by Loyalty OFF that staff must still honour until
 * `reward_grace_until` (0013_rpc_core.sql:1067-1079). Not in Part 1 §6.3 (it predates D31);
 * defaults to `[]` so a server that omits it still parses.
 */
export const ScanGraceReward = z.object({
  card_id: Uuid,
  template_id: Uuid,
  title: z.string(),
  reward: z.string(),
  reward_grace_until: IsoDateTime,
});

export const ScanRes = z.object({
  session_id: Uuid,
  expires_at: IsoDateTime, // session row expiry from svc_open_scan_session (database clock, 2 min)
  token_type: z.enum(SCAN_TOKEN_TYPE_VALUES),
  student: StudentBadge, // first name, tier, university. No photo (D04)
  options: z.object({
    offers: z.array(ScanOptionOffer),
    cards: z.array(ScanOptionCard),
    grace_rewards: z.array(ScanGraceReward).default([]),
  }),
  preselected_offer_id: Uuid.nullable(), // Offer QR → one-tap confirm
  max_stamps_per_scan: z.number().int(),
});
export type ScanRes = z.infer<typeof ScanRes>;

// ---------- Part 2 §7.2 scan-action ----------

/**
 * Stamp `count` 1–10 matches the `stamps_per_scan_max` CHECK range
 * (0006_loyalty_redemptions.sql:17; D14). The business's own maximum is applied by
 * `add_stamps` on the server (`too_many_stamps`, 0013_rpc_core.sql:768).
 */
export const ScanActionReq = z.object({
  session_id: Uuid,
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("redeem"), offer_id: Uuid }),
    z.object({ type: z.literal("stamp"), template_id: Uuid, count: z.number().int().min(1).max(10) }),
    z.object({ type: z.literal("redeem_reward"), card_id: Uuid }),
  ]),
});
export type ScanActionReq = z.infer<typeof ScanActionReq>;

export const ScanActionRes = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("redeem"),
    redemption: RedemptionResult,
    undo_until: IsoDateTime.nullable(),
  }),
  z.object({
    type: z.literal("stamp"),
    action_id: Uuid,
    cards: z.array(
      z.object({
        card_id: Uuid,
        status: z.enum(PUNCH_CARD_STATUS_VALUES),
        stamps: z.number().int(),
        required: z.number().int(),
      }),
    ),
    reward_ready: z.boolean(),
    undo_until: IsoDateTime.nullable(),
  }),
  z.object({
    type: z.literal("redeem_reward"),
    card_id: Uuid,
    new_card: z.object({ card_id: Uuid, stamps: z.number().int() }).nullable(),
  }),
]);
export type ScanActionRes = z.infer<typeof ScanActionRes>;

// ---------- Part 2 §7.3 reveal-code (method C and online codes) ----------

/**
 * `branch_id` is required for till codes and null for online codes; `location` is required
 * when the offer has `reveal_only_at_branch`. Both depend on the offer, so the server checks
 * them (`branch_required`, `reveal_code`, 0013_rpc_core.sql:609).
 */
export const RevealCodeReq = z.object({
  offer_id: Uuid,
  branch_id: Uuid.nullable(),
  location: LocationFix.optional(),
});
export type RevealCodeReq = z.infer<typeof RevealCodeReq>;

export const RevealCodeRes = z.object({
  code: z.string(),
  counted: z.boolean(), // false = re-showing an earlier reveal
  redemption_id: Uuid,
  branch_name: z.string().nullable(),
  valid_times: z.string().nullable(), // human text, e.g. "Mon–Thu 14:00–17:00"
  copy_hint: z.enum(["till", "online"]),
});
export type RevealCodeRes = z.infer<typeof RevealCodeRes>;
