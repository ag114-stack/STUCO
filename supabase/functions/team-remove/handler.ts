// `team-remove` (API Appendix A3 `team-remove`; Part 2 §9.7 "Team and permissions"; Bath Lite
// Flow 19; D63; founder decisions 2026-12-08 §1, A3). PRQ: BP-24, BP-78 · F18. Stage G (0022).
// Second-AI-review item: team membership (auth-adjacent).
//
// POST `{ team_member_id, reason? }` → 200 `{ removed: true, content_kept }`. Owner only (team
// management is owner only, D63): removes a manager or a co-owner; their access ends at once,
// and the offers and punch cards they created stay with the business.
//
// Server steps, in order:
//   1. requireUser (401). An anonymous session (a staff device) → 403 `forbidden`.
//   2. Validate the body (422 `validation_failed`; `reason` at most 200 characters).
//   3. withIdempotency (key required, §1.6): a retry with the same key returns the stored result
//      with meta.replayed and never reaches SQL or Realtime again.
//   4. The member's business is read with the service client to choose the rate-limit
//      subject: no such member → 404 `not_found` (before the limit, so it costs no quota). The
//      caller must be an active owner of that business (service read of `team_members`,
//      _shared/business-caller.ts) → otherwise 403 `not_allowed`, also before the limit, so a
//      manager (who can read their own team_member_id) or a stranger cannot use up the owners'
//      quota and block their own removal (Stage G review, auth #1). Checked inside the
//      idempotency layer, after the replay lookup, so an owner who removed themselves still
//      gets their stored result on a same-key retry. SQL re-checks ownership at step 6.
//   5. Rate limit: 30 per hour per business (RATE_LIMITS["team-remove"], Appendix A3) → 429.
//   6. `svc_remove_team_member(p_actor, p_team_member, p_reason)` (0022) decides: caller must be
//      an active owner (`not_allowed`); unknown member or closed business (`not_found`); removing
//      the last owner (`last_owner`, which also covers "cannot remove yourself unless another
//      owner exists"); sets `removed_at`; audit `team.remove` (reason only, no email); queues
//      `team.removed` to the removed person (unless they removed themselves) and
//      `team.member_removed` to the other owners. A member already removed is an SQL replay
//      (`replayed: true`, `content_kept: 0`).
//   7. Only when SQL removed the member now: `biz:{business_id}` `team_changed`
//      `{ team_member_id, removed: true }`, sent after the RPC has committed (D75). Best effort.
//   8. 200 `{ removed: true, content_kept }`.
// Logging: the entity id is the business id; the reason is never logged.
// No external calls; no flag (IN at launch).

import { z } from "zod";
import { TEAM_ROLE_VALUES } from "@stuco/core/domain/enums.ts";
import { TeamRemoveReq, TeamRemoveRes } from "@stuco/core/schemas/business.ts";
import { requireUser } from "../_shared/auth.ts";
import { isActiveOwner } from "../_shared/business-caller.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts, type BroadcastMessage } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "team-remove",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `svc_remove_team_member` result (0022 business-team BT5). */
const SvcRemoveResult = z.object({
  removed: z.literal(true),
  content_kept: z.number().int().min(0),
  replayed: z.boolean(),
  business_id: z.uuid(),
  user_id: z.uuid().nullable(),
  role: z.enum(TEAM_ROLE_VALUES),
});

const MemberRows = z.array(z.object({ business_id: z.uuid() }));

/** The member's business id, or null when there is no such team member. */
async function memberBusiness(ctx: RequestContext, teamMemberId: string): Promise<string | null> {
  const { data, error } = await serviceClient(ctx)
    .from("team_members")
    .select("business_id")
    .eq("id", teamMemberId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = MemberRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "team_members shape" });
  return rows.data[0]?.business_id ?? null;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");
  const body = await parseBody(ctx, TeamRemoveReq);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const businessId = await memberBusiness(ctx, body.team_member_id);
    if (businessId === null) throw new ApiError("not_found");
    ctx.log.entityId = businessId;
    if (!(await isActiveOwner(ctx, user.id, businessId))) throw new ApiError("not_allowed");
    await enforceRateLimit(ctx, "team-remove", businessId);

    const raw = await rpc(serviceClient(ctx), "svc_remove_team_member", {
      p_actor: user.id,
      p_team_member: body.team_member_id,
      p_reason: body.reason ?? null,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = SvcRemoveResult.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_remove_team_member shape" });
    const removed = parsed.data;

    if (!removed.replayed) {
      const own: BroadcastMessage = {
        topic: `biz:${removed.business_id}`,
        event: "team_changed",
        payload: { team_member_id: body.team_member_id, removed: true },
        private: true,
      };
      await sendBroadcasts(ctx, [...messages, own]);
    }
    return ok(TeamRemoveRes.parse({ removed: true, content_kept: removed.content_kept }));
  });
};
