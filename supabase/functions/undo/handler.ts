// `undo` (API Part 2 §7.5; Part 1 §1.6, §1.10; Part 2 §7.2 `undo_until`). PRQ: BA-14 (and the
// BA-11 / BA-12 undo windows) · F07, F11 · D16. Stage G (0022). Second-AI-review item:
// redemption and stamp counting.
//
// POST, the scanner: a staff device (its own anonymous session; its own actions only) or an
// owner/manager of the branch. Request `UndoReq` { action_id } (a stamp action id or a
// redemption id); response `UndoRes`, discriminated by `type` (`stamps` | `redemption`), with
// `replayed: true` when the action had already been undone.
//
// Server steps, in order:
//   1. requireUser (401 `unauthenticated`). No flag: BA-14 is IN.
//   2. withIdempotency (§1.6; key required): a retry returns the stored result with
//      meta.replayed and never reaches SQL or Realtime again.
//   3. Only after a replay miss: rate limit `undo`, 60 per minute per scanner (the caller's auth
//      user; Stage F security correction 2.4) → 429 `rate_limited`.
//   4. Validate the body (422 `validation_failed`). Only `action_id` is read: a device id sent
//      by the client is stripped and never used.
//   5. `svc_undo(p_actor = caller, p_action_id)` with the service client (0022). SQL derives the
//      caller's staff device from `staff_devices.auth_user_id` (a revoked device → 403
//      `device_not_linked`), then `undo_action` decides everything: same device or an
//      owner/manager of that branch (`not_allowed`), the business's undo window (0 = off;
//      `undo_window_passed`), `cannot_undo_reveal`, `reward_already_redeemed`,
//      `undo_after_newer_stamps`, `not_found`. A redemption undo gives the unit back
//      (`private.reverse_redemption`: counters, sold-out re-opened, unpaid partner half
//      withdrawn); a stamp undo reverses the stamps, removes an empty overflow card (audited)
//      and recounts. An action already undone is an SQL-level replay (`replayed: true`).
//   6. `_broadcasts` is taken off the RPC result before anything else reads it (D75; ruling R4),
//      so neither the response nor the 48 h idempotency store ever holds it (it names the
//      student's wallet topic).
//   7. The result is mapped to `UndoRes` (cards: card id, status and stamp count only) and
//      checked (500 `internal_error` on a shape mismatch).
//   8. Only when SQL did the undo now (`replayed: false`): the broadcasts are sent after the RPC
//      has committed (`wallet:user:{id}` `stamp_added` or `redemption_reversed`, and
//      `stock:offer:{id}` `stock`). Best effort: a Realtime failure never fails the undo.
//   9. 200 with the result.
//
// Logging: the entity id is the action id only; the student id never reaches a log line.

import { z } from "zod";
import { PUNCH_CARD_STATUS_VALUES } from "@stuco/core/domain/enums.ts";
import { UndoReq, UndoRes } from "@stuco/core/schemas/redemption.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "undo",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `private.cards_payload` rows (0013:676): more fields than UndoRes keeps. */
const SqlCard = z.object({
  card_id: z.uuid(),
  status: z.enum(PUNCH_CARD_STATUS_VALUES),
  stamps: z.number().int(),
});

/** `undo_action` (0022), `_broadcasts` already removed. */
const SqlUndo = z.discriminatedUnion("type", [
  z.object({ type: z.literal("stamps"), replayed: z.boolean(), cards: z.array(SqlCard) }),
  z.object({ type: z.literal("redemption"), replayed: z.boolean(), redemption_id: z.uuid() }),
]);

function toUndoRes(data: unknown): z.output<typeof UndoRes> {
  const sql = SqlUndo.safeParse(data);
  if (!sql.success) throw new ApiError("internal_error", { cause: "svc_undo shape" });
  const value =
    sql.data.type === "stamps"
      ? {
          type: "stamps" as const,
          cards: sql.data.cards.map(({ card_id, status, stamps }) => ({ card_id, status, stamps })),
          replayed: sql.data.replayed,
        }
      : { type: "redemption" as const, redemption_id: sql.data.redemption_id, replayed: sql.data.replayed };
  const parsed = UndoRes.safeParse(value);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "undo response shape" });
  return parsed.data;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "undo", user.id);
    const body = await parseBody(ctx, UndoReq);
    ctx.log.entityId = body.action_id;

    const raw = await rpc(serviceClient(ctx), "svc_undo", {
      p_actor: user.id,
      p_action_id: body.action_id,
    });
    // Committed. Strip the broadcasts before anything is parsed, returned or stored.
    const { data, messages } = takeBroadcasts(raw);
    const result = toUndoRes(data);
    if (!result.replayed) await sendBroadcasts(ctx, messages);
    return ok(result);
  });
};
