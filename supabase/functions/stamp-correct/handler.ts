// `stamp-correct` (API Part 2 §8.3; Part 1 §1.6, §1.10, §1.11 "manual stamp corrections").
// PRQ: BP-95, BA-29 · F07 · founder decisions 2026-12-08 §2.3 (owner; manager on their own
// branches; staff never). Stage G (0022). Second-AI-review item: stamp counting.
//
// POST, an owner or a manager (Business app or portal). Request `StampCorrectReq`
// { template_id, branch_id | null, student: { by: "scan_session", session_id } |
// { by: "member_code", member_code }, delta, reason }; response `StampCorrectRes`
// { action_id, cards }.
//
// Server steps, in order:
//   1. requireUser (401 `unauthenticated`). No flag: BP-95 / BA-29 are IN.
//   2. withIdempotency (§1.6; key required): a retry returns the stored result with
//      meta.replayed and never reaches SQL or Realtime again.
//   3. Only after a replay miss: rate limit `stamp-correct`, 30 per hour per user → 429.
//   4. The `Idempotency-Key` is the correction's action id (as for `scan-action` stamps), so it
//      must be a UUID: otherwise 422 `validation_failed` on `headers.Idempotency-Key`.
//   5. Validate the body (422): delta a non-zero integer within ±20, reason 3–300 characters
//      after trimming, the member code upper-cased and in the Crockford format. These are
//      checked again in SQL, which is what counts.
//   6. `svc_correct_stamps(p_actor = caller, template, branch, session | member code, delta,
//      reason, action id)` with the service client (0022). SQL decides everything:
//      - the student comes from the caller's OWN scan session (ID QR or backup code; an Offer QR
//        session is `use_id_qr`; `session_expired`, `session_exhausted`, `not_allowed`,
//        `device_not_linked`; another business `not_found`; branch mismatch `not_at_branch`) or
//        from the member code (authorisation is checked BEFORE the lookup, so a caller without
//        rights cannot test member codes; unknown code `not_found`);
//      - `correct_stamps`: owner anywhere, manager with content permission on `branch_id`
//        (staff devices always `not_allowed`: staff mode is scan only), `reason_required`,
//        `invalid_delta`, `not_at_branch`, `not_live`, `loyalty_off`, `account_inactive`,
//        `tier_locked` for additions to a students-only card, `cannot_remove` (removals only
//        from the active card); the same action id for the same student and template is an
//        SQL-level replay, anywhere else 409 `idempotency_conflict`. Stamps rows
//        `correction_add` / `correction_remove` with the reason, card recount, audit
//        `stamps.correct`.
//   7. `_broadcasts` is taken off the RPC result before anything else reads it (D75; ruling R4).
//   8. The result is mapped to `StampCorrectRes` (card id, status, stamp count) and checked
//      (500 on a shape mismatch).
//   9. Only when SQL did the correction now (`replayed: false`): `wallet:user:{id}`
//      `stamp_added` is sent after the commit. Best effort.
//  10. 200 with the result.
//
// Privacy: the reason is free text and the member code identifies a student, so neither is
// ever logged (the log line carries the template id only); the idempotency store holds
// `{ action_id, cards }` only. There is no student search for businesses (§8.3).

import { z } from "zod";
import { PUNCH_CARD_STATUS_VALUES } from "@stuco/core/domain/enums.ts";
import { StampCorrectReq, StampCorrectRes } from "@stuco/core/schemas/redemption.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "stamp-correct",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

const UUID = z.uuid();

/** `correct_stamps` (0022), `_broadcasts` already removed. */
const SqlCorrection = z.object({
  replayed: z.boolean(),
  action_id: z.uuid(),
  cards: z.array(
    z.object({ card_id: z.uuid(), status: z.enum(PUNCH_CARD_STATUS_VALUES), stamps: z.number().int() }),
  ),
});

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "stamp-correct", user.id);
    const key = requireIdempotencyKey(ctx);
    if (!UUID.safeParse(key).success) {
      throw new ApiError("validation_failed", {
        details: { fields: { "headers.Idempotency-Key": "Must be a UUID for stamp corrections." } },
      });
    }
    const body = await parseBody(ctx, StampCorrectReq);
    ctx.log.entityId = body.template_id;

    const raw = await rpc(serviceClient(ctx), "svc_correct_stamps", {
      p_actor: user.id,
      p_template: body.template_id,
      p_branch: body.branch_id,
      p_session: body.student.by === "scan_session" ? body.student.session_id : null,
      p_member_code: body.student.by === "member_code" ? body.student.member_code : null,
      p_delta: body.delta,
      p_reason: body.reason,
      p_action_id: key,
    });
    // Committed. Strip the broadcasts before anything is parsed, returned or stored.
    const { data, messages } = takeBroadcasts(raw);
    const sql = SqlCorrection.safeParse(data);
    if (!sql.success) throw new ApiError("internal_error", { cause: "svc_correct_stamps shape" });
    const result = StampCorrectRes.safeParse({
      action_id: sql.data.action_id,
      cards: sql.data.cards.map(({ card_id, status, stamps }) => ({ card_id, status, stamps })),
    });
    if (!result.success) throw new ApiError("internal_error", { cause: "stamp-correct response shape" });
    if (!sql.data.replayed) await sendBroadcasts(ctx, messages);
    return ok(result.data);
  });
};
