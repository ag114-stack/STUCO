// `scan-action` (API Part 2 §7.2, §8.1, §8.2; Part 1 §1.6, §1.10; BA-10, BA-11, BA-12, BA-13,
// BA-18, BA-31; D14, D17, D31, D75; Stage F security corrections 2.4 and 5.3; Stage G 0022).
//
// POST, the scanner that opened the session with `scan` (staff device or owner/manager phone).
// Request `ScanActionReq` { session_id, action: redeem | stamp | redeem_reward, training };
// response `ScanActionRes`, discriminated by `type` (`training: true` on practice results).
//
// Server steps, in order:
//   1. requireUser (401).
//   2. Idempotency (§1.6): double taps on a slow signal return the stored result. Only after a
//      replay miss: 60 per minute per scanner (the scanner's auth user: a staff device's own
//      anonymous user, or the owner/manager; correction 2.4), so a replay never costs quota.
//   3. Validate the body (422).
//   3b. Training mode (BA-18; `training: true`, a session opened with the test QR):
//      `svc_training_action(session, scanner, action)` only. It applies the same session rules
//      (`session_expired`, `session_exhausted`, `not_allowed`, `device_not_linked`) and the
//      action checks that make sense in practice (`not_found`, `loyalty_off`,
//      `too_many_stamps`, `no_reward`), and writes only `private.training_sessions`: no
//      redemption, stamp, card, counter, partner earning, audit row, broadcast or analytics.
//      Training and real sessions live in separate tables, so a real session id with
//      `training: true` (or a training id without it) is `session_expired`. The practice result
//      (a made-up badge and code, `undo_until: null`) holds no personal data and is stored as it
//      is. No undo-window read, no broadcast.
//   4. The action, decided entirely in SQL; each wrapper first uses one action of the session
//      (`private.use_scan_session`: `session_expired`, `session_exhausted` after 10 actions,
//      `not_allowed` for another scanner, `device_not_linked` if the device was revoked
//      mid-session):
//      - redeem → `svc_scan_redeem(session, scanner, offer, key)`: an Offer QR session must
//        match (`offer_mismatch`); method `offer_scan` / `id_scan`, `geo_result = confirmed`;
//        then every redeem_offer rule (§2.5). The key is redeem_offer's per-student key.
//      - stamp → `svc_scan_stamp(session, scanner, template, count, action_id)`: ID QR or backup
//        code only (`use_id_qr`); the `Idempotency-Key` IS the `action_id`, so it must be a UUID
//        (422 `validation_failed` otherwise, correction 5.3); add_stamps rules (§2.6:
//        `loyalty_off`, `too_many_stamps`, `stamp_cooldown`, `daily_limit`, `tier_locked`…).
//      - redeem_reward → `svc_scan_reward(session, scanner, card)`: the card must be the
//        scanned student's (`not_found`); `redeem_reward` also honours full cards frozen by
//        Loyalty OFF until `reward_grace_until` (D31, BA-13; `business_inactive` if the business
//        has closed), and a double tap is a replay.
//   5. `undo_until` = action time + `businesses.undo_window_minutes`, null when the window is 0
//      (§7.2 "created_at + undo_window_minutes"): a redemption's `redeemed_at`; for stamps the
//      first stamp's `created_at` when the action id was already used (an SQL-level replay),
//      otherwise the time just before the call (never later than the real deadline).
//   6. Broadcasts (D75; ruling R4; 0022): each RPC returns `_broadcasts`, which is taken off the
//      raw result before any parse, response or store, then sent from here after the RPC has
//      committed (inside the idempotent action, so never on a same-key replay; never for an
//      SQL-level replay): `wallet:user:{id}` `redemption_confirmed` (the full payload, private)
//      and `stock:offer:{id}` `stock`; `stamp_added`; `reward_redeemed`. SQL never broadcasts.
//      Best effort: a Realtime failure never fails the action.
//
// Retry safety (review finding redeem-spec-1): everything that can fail is read BEFORE the
// action RPC (the undo window, an earlier stamp time). Each `svc_scan_*` wrapper uses a session
// action before redeem_offer / add_stamps reach their own replay, so a 5xx after the commit
// (never stored by withIdempotency) would make the retry burn another action and could end in
// a stored `session_expired` for an action that happened. After the RPC only the result's
// shape is checked; the full response is built outside the idempotent action.
//
// Privacy (Stage F correction 2.5; review finding redeem-security-1): the redemption payload
// carries the student's first name and tier (D04) and the one-time code. The idempotency store
// (48 h, keyed by the SCANNER) keeps only `{ type, redemption_id, undo_until }`; a replay
// rebuilds the payload with a read-only service read of that redemption, so the badge is never
// copied and a deleted account (`redemptions.user_id` set null) shows no name. Stamp and reward
// results hold card ids and counts only and are stored as they are. Nothing about the student is
// logged.

import { z } from "zod";
import { ScanActionReq, ScanActionRes } from "@stuco/core/schemas/redemption.ts";
import { IsoDateTime, RedemptionResult, Uuid } from "@stuco/core/schemas/shared.ts";
import { PUNCH_CARD_STATUS_VALUES } from "@stuco/core/domain/enums.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok, type Ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "scan-action",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

type ScanActionResult = z.output<typeof ScanActionRes>;

const Card = z.object({
  card_id: z.uuid(),
  status: z.enum(PUNCH_CARD_STATUS_VALUES),
  stamps: z.number().int(),
  required: z.number().int(),
});

/** `add_stamps` (0020 §3): `{ replayed, action_id?, cards }`; a replay omits `action_id`. */
const StampResult = z.object({
  replayed: z.boolean(),
  action_id: z.uuid().optional(),
  cards: z.array(Card),
});

/** `redeem_reward` (0021 §7): `{ replayed, card_id, cards? }`; a replay omits `cards`. */
const RewardResult = z.object({
  replayed: z.boolean(),
  card_id: z.uuid(),
  cards: z.array(Card).optional(),
});

/** Embedded `businesses` row (many-to-one through `business_id`). */
const UndoWindowRow = z
  .object({ business: z.object({ undo_window_minutes: z.number().int().min(0) }) })
  .nullable();

/**
 * `businesses.undo_window_minutes` for the offer's or template's business, read BEFORE the
 * action. Null when the offer or template does not exist: the action RPC then refuses with
 * `not_found` (SQL decides), so the value is never used.
 */
async function undoWindowMinutes(
  ctx: RequestContext,
  table: "offers" | "punch_card_templates",
  id: string,
): Promise<number | null> {
  const { data, error } = await serviceClient(ctx)
    .from(table)
    .select("business:businesses(undo_window_minutes)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = UndoWindowRow.safeParse(data);
  if (!row.success) throw new ApiError("internal_error", { cause: "undo window shape" });
  return row.data === null ? null : row.data.business.undo_window_minutes;
}

/**
 * When this action id has stamps already (an SQL-level replay), the first one's `created_at`;
 * otherwise null. Read BEFORE svc_scan_stamp.
 */
async function earlierStampTime(ctx: RequestContext, actionId: string): Promise<number | null> {
  const { data, error } = await serviceClient(ctx)
    .from("stamps")
    .select("created_at")
    .eq("action_id", actionId)
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = z
    .array(z.object({ created_at: IsoDateTime }))
    .max(1)
    .safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "stamps shape" });
  const first = rows.data[0];
  return first === undefined ? null : Date.parse(first.created_at);
}

/** `null` when undo is switched off for staff (window 0, Part 2 §7.2) or unknown. */
function undoUntil(fromMs: number, minutes: number | null): string | null {
  return minutes === null || minutes === 0 ? null : new Date(fromMs + minutes * 60_000).toISOString();
}

const UUID = z.uuid();

/** The parts of redeem_offer's payload the stored record needs (checked after the commit). */
const RedeemCore = z.object({
  redemption_id: Uuid,
  redeemed_at: IsoDateTime,
  replayed: z.boolean().optional(),
});

/** What the idempotency store keeps for a redemption: no student details (correction 2.5). */
const StoredRedeem = z.object({
  type: z.literal("redeem"),
  redemption_id: Uuid,
  undo_until: IsoDateTime.nullable(),
});
type StoredRedeem = z.output<typeof StoredRedeem>;

/** A redemption read back for a replay (redemptions → offers, businesses, branches, profiles). */
const RedemptionRow = z
  .object({
    id: Uuid,
    one_time_code: z.string().nullable(),
    created_at: IsoDateTime,
    method: z.string(),
    geo_result: z.string(),
    offer_id: Uuid,
    branch_id: Uuid.nullable(),
    offer: z.object({
      title: z.string(),
      quantity_mode: z.string(),
      total_quantity: z.number().int().nullable(),
      redeemed_count: z.number().int(),
    }),
    business: z.object({ display_name: z.string() }),
    branch: z.object({ name: z.string() }).nullable(),
    student: z.object({ first_name: z.string(), tier: z.string() }).nullable(),
  })
  .nullable();

const BranchStockRows = z
  .array(z.object({ quantity: z.number().int().nullable(), redeemed_count: z.number().int() }))
  .max(1);

/**
 * Rebuilds `private.redemption_payload(id, replayed = true)` (0013 §4) for a replayed redeem
 * action from the stored redemption id. Read-only; `left_*` are current values, as in SQL.
 */
async function replayRedemption(ctx: RequestContext, stored: StoredRedeem): Promise<Ok<ScanActionResult>> {
  const db = serviceClient(ctx);
  const { data, error } = await db
    .from("redemptions")
    .select(
      "id, one_time_code, created_at, method, geo_result, offer_id, branch_id, " +
        "offer:offers(title, quantity_mode, total_quantity, redeemed_count), " +
        "business:businesses(display_name), branch:branches(name), student:profiles(first_name, tier)",
    )
    .eq("id", stored.redemption_id)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = RedemptionRow.safeParse(data);
  if (!row.success || row.data === null) throw new ApiError("internal_error", { cause: "redemption replay" });
  const r = row.data;

  let leftBranch: number | null = null;
  if (r.offer.quantity_mode === "per_branch" && r.branch_id !== null) {
    const stock = await db
      .from("offer_branches")
      .select("quantity, redeemed_count")
      .eq("offer_id", r.offer_id)
      .eq("branch_id", r.branch_id)
      .limit(1);
    if (stock.error) throw apiErrorFromPostgrest(stock.error);
    const rows = BranchStockRows.safeParse(stock.data);
    if (!rows.success) throw new ApiError("internal_error", { cause: "offer_branches shape" });
    const ob = rows.data[0];
    leftBranch =
      ob === undefined || ob.quantity === null ? null : Math.max(ob.quantity - ob.redeemed_count, 0);
  }
  const leftShared =
    r.offer.quantity_mode === "shared" && r.offer.total_quantity !== null
      ? Math.max(r.offer.total_quantity - r.offer.redeemed_count, 0)
      : null;

  const rebuilt = response({
    type: "redeem",
    redemption: {
      redemption_id: r.id,
      one_time_code: r.one_time_code,
      server_time: new Date().toISOString(),
      redeemed_at: r.created_at,
      method: r.method as RedemptionResult["method"],
      geo_result: r.geo_result as RedemptionResult["geo_result"],
      offer_id: r.offer_id,
      offer_title: r.offer.title,
      business_name: r.business.display_name,
      branch_name: r.branch?.name ?? null,
      first_name: r.student?.first_name ?? null,
      tier: (r.student?.tier ?? null) as RedemptionResult["tier"],
      left_shared: leftShared,
      left_branch: leftBranch,
      replayed: true,
    },
    undo_until: stored.undo_until,
  });
  return { ...ok(rebuilt), replayed: true };
}

function response(value: ScanActionResult): ScanActionResult {
  const parsed = ScanActionRes.safeParse(value);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "scan-action response shape" });
  return parsed.data;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  // The first run's full redemption payload; never stored (correction 2.5).
  let fullRedeem: unknown = null;
  const result = await withIdempotency(ctx, { userId: user.id }, async (): Promise<Ok<unknown>> => {
    await enforceRateLimit(ctx, "scan-action", user.id);
    const key = requireIdempotencyKey(ctx);
    const body = await parseBody(ctx, ScanActionReq);
    ctx.log.entityId = body.session_id;
    const action = body.action;

    if (body.training) {
      const raw = await rpc(serviceClient(ctx), "svc_training_action", {
        p_session: body.session_id,
        p_scanner: user.id,
        p_action: action,
      });
      const practice = ScanActionRes.safeParse(raw);
      if (!practice.success || practice.data.training !== true || practice.data.type !== action.type) {
        throw new ApiError("internal_error", { cause: "svc_training_action shape" });
      }
      return ok(practice.data);
    }

    switch (action.type) {
      case "redeem": {
        const minutes = await undoWindowMinutes(ctx, "offers", action.offer_id);
        const raw = await rpc(serviceClient(ctx), "svc_scan_redeem", {
          p_session: body.session_id,
          p_scanner: user.id,
          p_offer: action.offer_id,
          p_idem: key,
        });
        // Committed: from here on nothing but the result's shape is checked. The broadcasts are
        // stripped first (they carry the student's wallet topic and full payload).
        const { data: redeemed, messages } = takeBroadcasts(raw);
        const core = RedeemCore.safeParse(redeemed);
        if (!core.success) throw new ApiError("internal_error", { cause: "svc_scan_redeem shape" });
        const stored: StoredRedeem = {
          type: "redeem",
          redemption_id: core.data.redemption_id,
          undo_until: undoUntil(Date.parse(core.data.redeemed_at), minutes),
        };
        fullRedeem = redeemed;
        if (core.data.replayed !== true) await sendBroadcasts(ctx, messages);
        return ok(stored);
      }
      case "stamp": {
        if (!UUID.safeParse(key).success) {
          throw new ApiError("validation_failed", {
            details: { fields: { "headers.Idempotency-Key": "Must be a UUID for stamp actions." } },
          });
        }
        const minutes = await undoWindowMinutes(ctx, "punch_card_templates", action.template_id);
        const earlier = await earlierStampTime(ctx, key);
        const startedAt = Date.now();
        const raw = await rpc(serviceClient(ctx), "svc_scan_stamp", {
          p_session: body.session_id,
          p_scanner: user.id,
          p_template: action.template_id,
          p_count: action.count,
          p_action_id: key,
        });
        // Committed: from here on nothing but the result's shape is checked.
        const { data: stampedRaw, messages } = takeBroadcasts(raw);
        const stamped = StampResult.safeParse(stampedRaw);
        if (!stamped.success) throw new ApiError("internal_error", { cause: "svc_scan_stamp shape" });
        const cards = stamped.data.cards;
        const data: ScanActionResult = {
          type: "stamp",
          action_id: stamped.data.action_id ?? key.toLowerCase(),
          cards: cards.map(({ card_id, status, stamps, required }) => ({
            card_id,
            status,
            stamps,
            required,
          })),
          reward_ready: cards.some((c) => c.status === "reward_ready"),
          undo_until: undoUntil(earlier ?? startedAt, minutes),
        };
        if (!stamped.data.replayed) await sendBroadcasts(ctx, messages);
        return ok(data);
      }
      case "redeem_reward": {
        const raw = await rpc(serviceClient(ctx), "svc_scan_reward", {
          p_session: body.session_id,
          p_scanner: user.id,
          p_card: action.card_id,
        });
        const { data: rewardRaw, messages } = takeBroadcasts(raw);
        const reward = RewardResult.safeParse(rewardRaw);
        if (!reward.success) throw new ApiError("internal_error", { cause: "svc_scan_reward shape" });
        const next = (reward.data.cards ?? []).find((c) => c.status === "active") ?? null;
        const data: ScanActionResult = {
          type: "redeem_reward",
          card_id: reward.data.card_id,
          new_card: next === null ? null : { card_id: next.card_id, stamps: next.stamps },
        };
        if (!reward.data.replayed) await sendBroadcasts(ctx, messages);
        return ok(data);
      }
    }
  });

  const stored = StoredRedeem.safeParse(result.data);
  if (!stored.success) return { ...result, data: response(result.data as ScanActionResult) };
  if (result.replayed) return replayRedemption(ctx, stored.data);
  const redemption = RedemptionResult.safeParse(fullRedeem);
  // A first-run payload that fails the contract is a 500; the retry replays the stored record.
  if (!redemption.success) throw new ApiError("internal_error", { cause: "svc_scan_redeem shape" });
  return ok(response({ type: "redeem", redemption: redemption.data, undo_until: stored.data.undo_until }));
};
