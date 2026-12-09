// `referral-attach` (API Appendix A §A11; founder decisions 2026-12-08 §2.4 and §4; API Part 1
// §4.2 "Referral rule"; Part 3 §16.1 · STU-05 · D38a · OQ-GAP-27).
//
//   POST /functions/v1/referral-attach   (Idempotency-Key required)
//   ReferralAttachReq → 200 ReferralAttachRes { partner_applied: true, already_attached, recorded_at }
//
// A signed-in student who gave no partner code at sign-up may add one, once, within
// `referral.attach_window_days` (7) of signing up. A recorded code is never changed.
//
// In order:
//   1. requireUser (401). Anonymous sessions (staff devices, ADR-007) → 403 `forbidden`, before
//      the idempotency layer so the refusal is never stored.
//   2. withIdempotency `{ userId }`; a replay returns here.
//   3. Rate limit `referral-attach` per user (5/hour, provisional, OQ-GAP-94): SQL allows one
//      attach, the limit stops partner-code probing. Counted after the replay miss.
//   4. parseBody(ReferralAttachReq) (422; the code shape is checked again in SQL).
//   5. `public.svc_attach_referral(p_user, p_partner_code)` (0022, service role) decides
//      everything: profile exists (`not_found`) and is active (`account_inactive`); already
//      recorded (`referral_already_recorded`, unless it is the same code: a safe retry,
//      `already_attached: true`); the window (`referral_window_closed`, `details.days`);
//      unknown, inactive or own partner's code (`partner_code_invalid`). It backfills the
//      partner earnings of a student who is already verified (D38a) and writes the audit row.
//   6. 200 (nothing the client addresses is created); `recorded_at` as UTC `Z` (the harness
//      normalises every timestamp, keeping microseconds; D75).
//   7. Log line: the user id only (never the code).
//   8. Analytics (S, consent-gated, best effort): `partner_code_applied` for a new attach.
// No broadcasts, no external calls (except the consent-gated PostHog capture).

import { z } from "zod";
import { PARTNER_TYPE_VALUES } from "@stuco/core/domain/enums.ts";
import { ReferralAttachReq, type ReferralAttachRes } from "@stuco/core/schemas/auth.ts";
import { IsoDateTime, Uuid } from "@stuco/core/schemas/shared.ts";
import { analyticsSubject, captureServerEvent } from "../_shared/analytics.ts";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "referral-attach",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** svc_attach_referral result (0022 [SCC-2b], SCC-C3). */
const AttachResult = z.object({
  attached: z.literal(true),
  already_attached: z.boolean(),
  partner_id: Uuid,
  partner_type: z.enum(PARTNER_TYPE_VALUES).nullable(),
  recorded_at: IsoDateTime,
});

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden", { cause: "anonymous session" });
  ctx.log.entityId = user.id;

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "referral-attach", user.id);
    const body = await parseBody(ctx, ReferralAttachReq);
    const parsed = AttachResult.safeParse(
      await rpc(serviceClient(ctx), "svc_attach_referral", {
        p_user: user.id,
        p_partner_code: body.partner_code,
      }),
    );
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_attach_referral shape" });
    const result = parsed.data;

    if (!result.already_attached && result.partner_type !== null) {
      await captureServerEvent(
        ctx,
        "partner_code_applied",
        { code_source: body.code_source, partner_id: result.partner_id, partner_type: result.partner_type },
        await analyticsSubject(ctx, user.id, "student"),
      );
    }

    const data: ReferralAttachRes = {
      partner_applied: true,
      already_attached: result.already_attached,
      recorded_at: result.recorded_at, // sent as UTC `Z` by the harness (D75)
    };
    return ok(data);
  });
};
