import { z } from "zod";
import { PUNCH_CARD_STATUS_VALUES } from "../domain/enums.ts";
import { SCAN_TOKEN_TYPE_VALUES } from "../domain/checks.ts";
import { MemberCode } from "./auth.ts";
import {
  IsoDate,
  IsoDateTime,
  LocationFix,
  RedemptionMethod,
  RedemptionResult,
  StudentBadge,
  Uuid,
} from "./shared.ts";

/**
 * Redemption and scan schemas: API Part 2 §7.1 (redeem-swipe), Part 1 §6.3 (scan),
 * Part 2 §7.2 (scan-action, with BA-18 training mode), §7.3 (reveal-code), §7.5 (undo),
 * §8.3 (stamp-correct) and §9.8 (get_device_today).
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
  /**
   * BA-18 training mode (0022): true when the scanned code was the fixed test QR
   * (`TRAINING_QR_TOKEN`). The session has a practice student and nothing it does is counted.
   */
  training: z.boolean().default(false),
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
  /** BA-18: act on a training session opened with the test QR (never counted). */
  training: z.boolean().default(false),
});
export type ScanActionReq = z.infer<typeof ScanActionReq>;

export const ScanActionRes = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("redeem"),
    redemption: RedemptionResult,
    undo_until: IsoDateTime.nullable(),
    training: z.literal(true).optional(), // BA-18: a practice result, nothing was recorded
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
    training: z.literal(true).optional(),
  }),
  z.object({
    type: z.literal("redeem_reward"),
    card_id: Uuid,
    new_card: z.object({ card_id: Uuid, stamps: z.number().int() }).nullable(),
    training: z.literal(true).optional(),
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

// ---------- Part 2 §7.5 undo (BA-14; D16) ----------

/** A punch card after an undo or a correction (`private.cards_payload`, 0013_rpc_core.sql:676). */
const StampCardState = z.object({
  card_id: Uuid,
  status: z.enum(PUNCH_CARD_STATUS_VALUES),
  stamps: z.number().int(),
});

/** `action_id` is a stamp action id OR a redemption id. The scanner's device is never sent. */
export const UndoReq = z.object({ action_id: Uuid });
export type UndoReq = z.infer<typeof UndoReq>;

/** `replayed: true` when the action had already been undone (Part 2 §7.5). */
export const UndoRes = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stamps"), cards: z.array(StampCardState), replayed: z.boolean() }),
  z.object({ type: z.literal("redemption"), redemption_id: Uuid, replayed: z.boolean() }),
]);
export type UndoRes = z.infer<typeof UndoRes>;

// ---------- Part 2 §8.3 stamp-correct (BP-95, BA-29) ----------

/**
 * The student is identified by the caller's own scan session (ID QR or backup code) or by the
 * member code they show; there is no student search. `branch_id` is required for managers
 * (SQL decides, `svc_correct_stamps`). The member code is upper-cased and checked against the
 * Crockford format; SQL checks it again. The `Idempotency-Key` (a UUID) is the action id.
 */
export const StampCorrectReq = z.object({
  template_id: Uuid,
  branch_id: Uuid.nullable().default(null),
  student: z.discriminatedUnion("by", [
    z.object({ by: z.literal("scan_session"), session_id: Uuid }),
    z.object({ by: z.literal("member_code"), member_code: z.string().trim().toUpperCase().pipe(MemberCode) }),
  ]),
  delta: z
    .number()
    .int()
    .refine((n) => n !== 0 && Math.abs(n) <= 20, { message: "Between -20 and 20, and not 0." }),
  reason: z.string().trim().min(3).max(300),
});
export type StampCorrectReq = z.infer<typeof StampCorrectReq>;

export const StampCorrectRes = z.object({ action_id: Uuid, cards: z.array(StampCardState) });
export type StampCorrectRes = z.infer<typeof StampCorrectRes>;

// ---------- Part 2 §9.8 get_device_today (BA-16; G2) — PostgREST RPC, no Edge Function ----------

/**
 * One row of the staff "Today" list: a redemption, a stamp action or a reward. First name only
 * (D04; null once the account is deleted). `undo_until` is null when undo is off (window 0),
 * the item was reversed, or it cannot be undone (rewards, code reveals).
 */
export const DeviceTodayItem = z.object({
  id: Uuid, // redemption id, stamp action id or card id: what `undo` takes for the first two
  kind: z.enum(["redemption", "stamps", "reward"]),
  at: IsoDateTime,
  title: z.string(),
  method: RedemptionMethod.nullable(),
  stamps: z.number().int().nullable(),
  first_name: z.string().nullable(),
  reversed: z.boolean(),
  undo_until: IsoDateTime.nullable(),
});
export type DeviceTodayItem = z.infer<typeof DeviceTodayItem>;

export const DeviceTodayRes = z.object({
  branch_id: Uuid,
  local_date: IsoDate, // the branch's local day
  server_time: IsoDateTime,
  items: z.array(DeviceTodayItem), // newest first, at most 200
  totals: z.object({ redemptions: z.number().int(), stamps: z.number().int(), rewards: z.number().int() }),
});
export type DeviceTodayRes = z.infer<typeof DeviceTodayRes>;
