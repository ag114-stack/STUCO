// `appeal-decide` (API Appendix A §A9; API Part 3 §11.0, §11.10; D38, D47; BP-104, PTR-15,
// ADM-74).
//
// An admin upholds or overturns an appeal with a reasoned written reply. Overturning reverses
// the subject (strike revoked, automatic pause lifted, case outcome changed, earning hold or
// rejection re-evaluated, suspension lifted).
//
//   POST /functions/v1/appeal-decide   (Idempotency-Key required)
//   AppealDecideReq → 200 AppealDecideRes { status, decided_at, reversed, within_sla }
//
// In order:
//   1. requireAdmin(ctx, ["super_admin", "moderator", "support", "sales"]) (Appendix A9
//      "Roles"): verified session (401), active `admin_users` row (403 `forbidden`), `aal2`
//      (403 `mfa_required`, Part 3 §11.0; Stage F security correction 3.1), role (403
//      `forbidden`), then the shared admin rate limit of 120 per minute (§1.10).
//   2. withIdempotency (§1.6): a retried decision never sends the reply twice.
//   3. Validate the body (422 `validation_failed`).
//   4. `public.svc_decide_appeal(p_actor, …)` (0021_api_support.sql §13) through the service
//      client. SQL re-checks the admin role from the table, refuses an appeal that is not
//      `submitted` / `in_review` (`not_allowed`, "already decided") or does not exist
//      (`not_found`), reverses the subject, stores `written_reply`, recomputes the business's
//      standing, writes the audit row `appeal.decide` (including `same_admin` and
//      `within_sla`) and queues `appeal.decided` for `notify` (ids only; the reply is read
//      from the appeal row). This function never sends email itself.
//   5. The result is validated and trimmed to the Appendix A9 response: `same_admin` is
//      recorded in the audit entry, not returned.
//
// The written reply is free text: never logged (the log line carries the appeal id only).

import { z } from "zod";
import { IsoDateTime, Uuid } from "@stuco/core/schemas/shared.ts";
import { requireAdmin } from "../_shared/admin.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "appeal-decide",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Appendix A9 "Roles". */
export const APPEAL_DECIDE_ROLES = ["super_admin", "moderator", "support", "sales"] as const;

const APPEAL_OUTCOMES = ["upheld", "overturned"] as const;

/** Appendix A9 request. Not in @stuco/core yet (reported); mirrors the spec exactly. */
export const AppealDecideReq = z.object({
  appeal_id: Uuid,
  outcome: z.enum(APPEAL_OUTCOMES),
  written_reply: z.string().trim().min(20).max(5000), // reasoned reply sent to the appellant
});
export type AppealDecideReq = z.infer<typeof AppealDecideReq>;

/** Appendix A9 response. `decided_at` is normalised to UTC `…Z` (Part 1 §1.8). */
export const AppealDecideRes = z.object({
  status: z.enum(APPEAL_OUTCOMES),
  decided_at: IsoDateTime,
  reversed: z.array(z.string()), // e.g. ["strike"], ["auto_pause"], ["earning_hold"]
  within_sla: z.boolean(),
});
export type AppealDecideRes = z.infer<typeof AppealDecideRes>;

export const handler: Handler = async (ctx) => {
  const admin = await requireAdmin(ctx, APPEAL_DECIDE_ROLES);

  return withIdempotency(ctx, { userId: admin.id }, async () => {
    const body = await parseBody(ctx, AppealDecideReq);
    ctx.log.entityId = body.appeal_id;
    const raw = await rpc(serviceClient(ctx), "svc_decide_appeal", {
      p_actor: admin.id,
      p_appeal: body.appeal_id,
      p_outcome: body.outcome,
      p_written_reply: body.written_reply,
    });
    const parsed = AppealDecideRes.safeParse(raw);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_decide_appeal shape" });
    const data: AppealDecideRes = {
      status: parsed.data.status,
      decided_at: new Date(parsed.data.decided_at).toISOString(),
      reversed: parsed.data.reversed,
      within_sla: parsed.data.within_sla,
    };
    return ok(data);
  });
};
