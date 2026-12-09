// `verify-uni-start` (API Part 1 §4.5; F02 · STU-11, 12, 19 · D02). POST, signed-in student.
//
// Order:
//   1. requireUser (401).
//   2. withIdempotency (§4.5 "Required").
//   3. Rate limits (§1.10), counted inside the action, after a replay miss, as every Edge limit
//      is (supabase/functions/README.md), so a retry of a stored result never costs quota:
//      5 per hour per user (`verify-uni-start.user`), then 20 per hour per IP
//      (`verify-uni-start.ip`, keyed by the salted ipHash, never the address; OQ-GAP-44). The IP is the `X-Forwarded-For` entry TRUSTED_PROXY_HOPS places from the right
//      (`_shared/crypto.ts` clientIp()), so a forged prefix cannot change the bucket (Stage F
//      review auth-security-2). Until the hop count is confirmed against the deployed gateway,
//      the per-user limit and the 60 s `verification_pending` rule in SQL are the limits relied on.
//   4. Body: VerifyUniStartReq (trimmed, lower-cased, ≤ 254 characters, an email).
//   5. `svc_start_uni_verification` (0021_api_support.sql §17, service role) decides: the best
//      domain match (`dept.bath.ac.uk` → `bath.ac.uk`), `staff_domain`, `university_email_in_use`,
//      `verification_pending` (a pending code under 60 s old), `account_inactive`,
//      `invalid_email`. It stores only the peppered hash of the code and queues the
//      `verify.code` email for `notify` inside the same transaction (security correction 4.1).
//   6. The RPC result is validated with VerifyUniStartRes, which strips anything else: the
//      response (and so the idempotency store) can never carry the code, even if a future RPC
//      returned it. `unknown_domain` is a 200 result, not an error (§4.5 "Unknown domain").
//
// The university email is never logged; the log line carries the verification id only.

import { VerifyUniStartReq, VerifyUniStartRes } from "@stuco/core/schemas/auth.ts";
import { requireUser } from "../_shared/auth.ts";
import { ipHash } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "verify-uni-start",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "verify-uni-start.user", user.id);
    await enforceRateLimit(ctx, "verify-uni-start.ip", await ipHash(ctx));
    const body = await parseBody(ctx, VerifyUniStartReq);
    const raw = await rpc(serviceClient(ctx), "svc_start_uni_verification", {
      p_user: user.id,
      p_email: body.uni_email,
    });
    const result = VerifyUniStartRes.safeParse(raw);
    if (!result.success) throw new ApiError("internal_error", { cause: "svc_start_uni_verification shape" });
    if (result.data.result === "code_sent") ctx.log.entityId = result.data.verification_id;
    return ok(result.data);
  });
};
