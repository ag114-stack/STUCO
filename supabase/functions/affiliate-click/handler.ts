// `affiliate-click` (API Part 2 §7.4; Part 1 §1.3 installation header, §1.10 limit;
// integration design §9.1.3). PRQ: STU-38, STU-43, INF-10, ADM-66.
//
// Records a click and returns the tracked URL, for STUCO affiliate offers (Brands & Online)
// and for business online-link offers (one redemption per click, frequency and limits apply).
//
//   POST /functions/v1/affiliate-click   (Idempotency-Key required: a retry returns the same
//                                         click_id / redemption)
//   AffiliateClickReq → 200 AffiliateClickRes { url, click_id, code, redemption_id }
//
// In order:
//   1. requireUser (401). Anonymous sessions → 403 `forbidden` (guests sign up first).
//   2. Kill switch `kill_affiliate` → 403 `feature_disabled`, before any RPC (SQL checks it again).
//   3. withIdempotency({ userId }): a replay returns the stored result here, before the rate
//      limit; no second RPC, no second broadcast.
//   4. Rate limit `affiliate-click`: 30/minute per user (429), after the replay miss.
//   5. Validate the body with core's AffiliateClickReq (422).
//   6. Student app callers (platform ios/android, or an `X-Stuco-Client` of the student app)
//      need an active student device: requireActiveDevice (422 without the installation header,
//      403 `device_revoked`). Web has no student device.
//   7a. source "affiliate" → `svc_affiliate_click(p_user, p_offer, p_platform)` (service role):
//       live/in-date (`not_found`, `ended`), students-only (`tier_locked`), active profile
//       (`account_inactive`); returns click id, URL and code.
//   7b. source "offer" → `svc_online_offer_click(p_user, p_offer, p_idem = Idempotency-Key)`:
//       one `redeem_offer(..., 'online_click', key)`, so §2.5 codes apply (`already_used`,
//       `sold_out`, `method_not_allowed`, …) and a SQL-level retry returns the same redemption.
//       `_broadcasts` is stripped (takeBroadcasts) and the stock update is sent after the RPC
//       has committed (sendBroadcasts), never on a replay.
//   8. The result is validated with AffiliateClickRes (the URL must be http(s)) and returned.
// The URL, click id and code are never logged; the log line carries the offer id.

import { AffiliateClickReq, AffiliateClickRes } from "@stuco/core/schemas/integrations.ts";
import { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import { requireNotKilled } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { requireActiveDevice } from "../_shared/location.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "affiliate-click",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `svc_affiliate_click` result (36_integrations.sql). */
const AffiliateResult = z.object({ click_id: z.string(), url: z.string(), code: z.string().nullable() });
/** `svc_online_offer_click` result: redeem_offer's payload plus `url` (36_integrations.sql). */
const OnlineResult = z.object({ redemption_id: z.string(), url: z.string() });

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");
  await requireNotKilled(ctx, "kill_affiliate");

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "affiliate-click", user.id);
    const body = await parseBody(ctx, AffiliateClickReq);
    if (body.platform !== "web" || ctx.client?.app === "student") await requireActiveDevice(ctx, user.id);

    let result: unknown;
    if (body.source === "affiliate") {
      ctx.log.entityId = body.affiliate_offer_id;
      const raw = AffiliateResult.safeParse(
        await rpc(serviceClient(ctx), "svc_affiliate_click", {
          p_user: user.id,
          p_offer: body.affiliate_offer_id,
          p_platform: body.platform,
        }),
      );
      if (!raw.success) throw new ApiError("internal_error", { cause: "svc_affiliate_click shape" });
      result = { url: raw.data.url, click_id: raw.data.click_id, code: raw.data.code, redemption_id: null };
    } else {
      ctx.log.entityId = body.offer_id;
      const { data, messages } = takeBroadcasts(
        await rpc(serviceClient(ctx), "svc_online_offer_click", {
          p_user: user.id,
          p_offer: body.offer_id,
          p_idem: requireIdempotencyKey(ctx),
        }),
      );
      const raw = OnlineResult.safeParse(data);
      if (!raw.success) throw new ApiError("internal_error", { cause: "svc_online_offer_click shape" });
      result = { url: raw.data.url, click_id: null, code: null, redemption_id: raw.data.redemption_id };
      await sendBroadcasts(ctx, messages); // after commit; a replay never reaches this line
    }

    const parsed = AffiliateClickRes.safeParse(result);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "affiliate-click result shape" });
    return ok(parsed.data);
  });
};
