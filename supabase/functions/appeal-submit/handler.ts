// `appeal-submit` (API Appendix A §A9; API Part 3 §11.10, §12.3a; D38, D47; BP-104, PTR-15,
// ADM-74; Bath Lite flows 20 and 25).
//
// A business appeals an upheld case, a strike or an automatic pause; a partner appeals a held or
// rejected earning, or a suspension. Human review and a written reply follow (appeal-decide).
//
//   POST /functions/v1/appeal-submit   (Idempotency-Key required)
//   AppealSubmitReq → 201 AppealSubmitRes { appeal_id, status: "submitted", reply_due_at }
//
// In order:
//   1. requireUser (401 `unauthenticated`).
//   2. withIdempotency (§1.6). A replay of a request that already ran returns the stored result
//      here, before the rate limit, so a retry after a dropped connection is never refused with
//      429 and never spends quota (CLAUDE.md rule 2).
//   3. Rate limit `appeal-submit` per user (RATE_LIMITS: 3 per day, D76) → 429 `rate_limited`. A 429 is never stored as the
//      idempotent result, so the same key can be retried once the window has passed.
//   4. Validate the body (422 `validation_failed`).
//   5. `public.svc_submit_appeal(p_actor, …)` (0022 [SCC-5e], replacing 0021 §13) through the
//      service client, with the verified user id as the actor. SQL decides:
//        - who may appeal: business owner, or an Issues manager for a subject on their own
//          branches (founder §2.3; a branch-less case or a strike without an offer is
//          owner-only); partner lead (`not_allowed`; Appendix A9 lists `forbidden`. Not aliased here,
//          ADR-017: the spec/SQL mismatch awaits a recorded decision, OQ-GAP-76). `appeal_exists`
//          is now listed in Appendix A9;
//        - business subjects for business appellants only, partner subjects for partners only
//          (`validation_failed`);
//        - `decision_at` is read from the subject row, never sent by the client (`not_found`
//          when the subject does not exist, is not the appellant's or is not appealable);
//        - the 14-day window (`appeals.window_days`, capped at 14) → `appeal_window_closed`;
//        - one open appeal per subject → `appeal_exists`;
//        - `reply_due_at` = 10 working days (`appeals.reply_working_days`).
//      It writes the audit row (`appeal.submit`) and queues `appeal.received`. It no longer
//      broadcasts from SQL (D75; integration rulings R4/R5, SCC-C2): it returns
//      `_broadcasts` (`admin:queue` / `queue_changed` / `{ entity: "appeal", id }`).
//   6. `_broadcasts` is stripped (takeBroadcasts) before anything parses or stores the result,
//      then sent from here after the RPC has committed (sendBroadcasts; best effort, never
//      fails the request). A replay never re-enters this action, so it never re-broadcasts.
//   7. The result is validated and trimmed to the Appendix A9 response (the RPC also returns
//      `decision_at`, which is not part of the contract).
//
// The appeal body is free text: it is never logged (the log line carries the appeal id only).

import { AppealSubmitReq, AppealSubmitRes } from "@stuco/core/schemas/cases.ts";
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
  name: "appeal-submit",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

// Appendix A9 schemas live in @stuco/core (schemas/cases.ts); re-exported for existing imports.
export { AppealSubmitReq, AppealSubmitRes };

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "appeal-submit", user.id);
    const body = await parseBody(ctx, AppealSubmitReq);
    const { data: raw, messages } = takeBroadcasts(
      await rpc(serviceClient(ctx), "svc_submit_appeal", {
        p_actor: user.id,
        p_appellant_type: body.appellant_type,
        p_appellant_id: body.appellant_id,
        p_subject_type: body.subject_type,
        p_subject_id: body.subject_id,
        p_body: body.body,
      }),
    );
    const parsed = AppealSubmitRes.safeParse(raw);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_submit_appeal shape" });
    ctx.log.entityId = parsed.data.appeal_id;
    await sendBroadcasts(ctx, messages);
    const data: AppealSubmitRes = {
      appeal_id: parsed.data.appeal_id,
      status: parsed.data.status,
      reply_due_at: new Date(parsed.data.reply_due_at).toISOString(),
    };
    return ok(data, { status: 201 });
  });
};
