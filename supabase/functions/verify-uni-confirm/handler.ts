// `verify-uni-confirm` (API Part 1 §4.6; F02, F14 · STU-11, 15 · PTR-04 · D02, D36). POST,
// signed-in student.
//
// Order:
//   1. requireUser (401).
//   2. withIdempotency (§4.6 "Required. A replay after success returns the same ok: true").
//   3. Body: VerifyUniConfirmReq (`verification_id` UUID, 6-digit `code`).
//   4. `svc_confirm_uni_code` (0013_rpc_core.sql:904, service role) decides everything: the
//      verification must be this student's pending university-email row (`not_found`), the code
//      unexpired (`code_expired`), fewer than `verify.max_attempts` wrong tries
//      (`too_many_attempts`; this is the §1.10 "5 attempts per code" rule, counted in SQL),
//      and the email not verified elsewhere (`university_email_in_use`). A wrong code is RETURNED as
//      `{ ok: false, attempts_left }` (200), so the attempt counter commits [§4.6].
//      On success it upgrades the tier, sets the university, records partner earning #1 and
//      queues `verify.result`.
//   5. `first_visit_offers_nearby` (for the welcome screen) is not returned by the RPC. It is
//      counted from `compute_feed` (0014, called with the caller's own client so RLS and the
//      viewer context apply) with the `first_visit` filter, centred on the university's city
//      (falling back to the student's home city inside compute_feed): first-visit offers that
//      have started, are not sold out and are not used yet. It is best effort: the
//      verification has already committed, so a failed count gives 0 rather than an error.
//
// The code is never logged or stored by this function; the log line carries the verification
// id only.

import { z } from "zod";
import { VerifyUniConfirmReq, VerifyUniConfirmRes } from "@stuco/core/schemas/auth.ts";
import { type AuthedUser, requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "verify-uni-confirm",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `svc_confirm_uni_code` result (0013_rpc_core.sql:923, 946). */
const ConfirmResult = z.discriminatedUnion("ok", [
  VerifyUniConfirmRes.options[0].omit({ first_visit_offers_nearby: true }),
  VerifyUniConfirmRes.options[1],
]);

const ProfileCity = z.object({
  home_city_id: z.uuid().nullable(),
  universities: z.object({ city_id: z.uuid().nullable() }).nullable(),
});

const FeedOffer = z.object({
  frequency: z.string(),
  first_visit_used: z.boolean().nullable().optional(),
  sold_out: z.boolean().nullable().optional(),
  starts_at: z.string().nullable().optional(),
});
const Feed = z.object({ offers: z.array(z.unknown()) });

/** Upper bound on offers compute_feed considers (its own maximum is 200). */
const FEED_LIMIT = 200;

/** Counts usable first-visit offers near the student's university. Never throws. */
export async function firstVisitOffersNearby(user: AuthedUser): Promise<number> {
  try {
    const { data: row, error } = await user.client
      .from("profiles")
      .select("home_city_id, universities(city_id)")
      .eq("id", user.id)
      .limit(1)
      .maybeSingle();
    if (error) return 0;
    const profile = ProfileCity.safeParse(row);
    const city = profile.success ? (profile.data.universities?.city_id ?? null) : null;

    const feed = Feed.safeParse(
      await rpc(user.client, "compute_feed", {
        p_city: city,
        p_filters: { first_visit: true },
        p_limit: FEED_LIMIT,
      }),
    );
    if (!feed.success) return 0;
    const now = Date.now();
    let count = 0;
    for (const item of feed.data.offers) {
      const offer = FeedOffer.safeParse(item);
      if (!offer.success || offer.data.frequency !== "first_visit") continue;
      if (offer.data.first_visit_used === true || offer.data.sold_out === true) continue;
      const starts = offer.data.starts_at ? Date.parse(offer.data.starts_at) : Number.NaN;
      if (Number.isFinite(starts) && starts > now) continue;
      count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, VerifyUniConfirmReq);
    ctx.log.entityId = body.verification_id;
    const raw = await rpc(serviceClient(ctx), "svc_confirm_uni_code", {
      p_user: user.id,
      p_verification: body.verification_id,
      p_code: body.code,
    });
    const result = ConfirmResult.safeParse(raw);
    if (!result.success) throw new ApiError("internal_error", { cause: "svc_confirm_uni_code shape" });
    if (!result.data.ok) return ok(VerifyUniConfirmRes.parse(result.data));

    const nearby = await firstVisitOffersNearby(user);
    return ok(VerifyUniConfirmRes.parse({ ...result.data, first_visit_offers_nearby: nearby }));
  });
};
