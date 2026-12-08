// `partner-apply` (API Part 3 §12.1; decision B5; D36; PTR-01, PTR-02, PTR-14; Bath Lite flow 25).
//
// A society, ambassador or individual applies to the partner programme.
//
//   POST /functions/v1/partner-apply   (Idempotency-Key required)
//   PartnerApplyReq → 201 PartnerApplyRes { partner_id, status: "applied" }
//
// In order:
//   1. requireUser (401 `unauthenticated`): "Caller: signed in (B5)" (Stage F security
//      correction 3.9). An anonymous session (a staff device) is not a signed-in person and
//      would leave a partner lead that is deleted with the device: 403 `forbidden`.
//   2. withIdempotency (§1.6). A replay of a request that already ran returns the stored result
//      here, before the rate limit, so a retry after a dropped connection never spends one of
//      the 3 daily attempts (and never re-verifies the single-use CAPTCHA token).
//      withIdempotency claims the key before the action runs (0021 §20B), so parallel requests
//      with one key are serialised; the CAPTCHA token is still verified as single use (step 6),
//      so a stale claim taken over after a crash cannot pass it twice either.
//   3. Rate limit `partner-apply`: 3 per day per IP (§1.10, §12.1), keyed by the salted IP hash
//      (ipHash; never the raw address, CLAUDE.md rule 3) → 429 `rate_limited` (never stored as
//      the idempotent result, so the same key can be retried later).
//   4. Validate the body with core's PartnerApplyReq (422 `validation_failed`).
//      `age_18_confirmed` is a plain boolean so that `false` reaches SQL and gets the
//      documented refusal rather than a generic validation error.
//   5. Server-side Turnstile check of `captcha_token` ("+ CAPTCHA", §12.1). The
//      Idempotency-Key is deliberately NOT forwarded to Cloudflare: doing so would let the
//      same token pass again under that key for its whole lifetime, and parallel requests
//      sharing one key would each pass. Each token is therefore verified once; a retry after a
//      later 5xx needs a fresh widget token (completed requests replay in step 2 without
//      re-verifying). Failure → 422 `validation_failed` on `captcha_token`; Cloudflare down →
//      503 `dependency_unavailable`.
//   6. `public.svc_partner_apply(p_user, …)` (0021_api_support.sql §19) through the service
//      client, with the verified user id. SQL decides:
//        - `city_id` and (when sent) `university_id` must name existing rows → 422
//          `validation_failed` with `details.fields.city_id` / `.university_id` (0021 fn_integ
//          #19; the Edge pre-read of `cities` / `universities` is gone). Both come from lists
//          in the app, so only a tampered or stale form reaches this, after its CAPTCHA token
//          is spent (the token must be verified before any write);
//        - the 18+ gate: anything other than `true` → `age_confirmation_required` with
//          `details.min_age` (D36, PTR-14; setting `partner.min_age`);
//        - the code: a requested code that is taken → `partner_code_taken` (SQL raises
//          `code_taken`, aliased in core); with no requested code one is generated
//          (OQ-GAP-32);
//        - creates `partners` (status `applied`), `partner_users` (lead) and the partner-terms
//          consent record, and broadcasts to the admin queue.
//   7. The response is the §12.1 contract: `partner_id` and `status: "applied"`.
//
// The contact email, name and links are personal data: never logged (the log line carries the
// partner id only).

import { PartnerApplyReq, type PartnerApplyRes } from "@stuco/core/schemas/partner.ts";
import { Uuid } from "@stuco/core/schemas/shared.ts";
import { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import { ipHash } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { verifyTurnstile } from "../_shared/turnstile.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "partner-apply",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `svc_partner_apply` result (0021 §19): `{ partner_id, code }`. */
const SvcPartnerApplyResult = z.object({ partner_id: Uuid, code: z.string() });

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "partner-apply", await ipHash(ctx));
    const body = await parseBody(ctx, PartnerApplyReq);
    await verifyTurnstile(ctx, body.captcha_token);

    const raw = await rpc(serviceClient(ctx), "svc_partner_apply", {
      p_user: user.id,
      p_name: body.name,
      p_type: body.type,
      p_university: body.university_id ?? null,
      p_city: body.city_id,
      p_code: body.requested_code ?? null,
      p_email: body.contact_email,
      p_social: body.social_links,
      p_reach: body.expected_reach,
      p_terms_version: body.terms_version,
      p_age_18_confirmed: body.age_18_confirmed,
    });
    const parsed = SvcPartnerApplyResult.safeParse(raw);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_partner_apply shape" });
    ctx.log.entityId = parsed.data.partner_id;
    const data: PartnerApplyRes = { partner_id: parsed.data.partner_id, status: "applied" };
    return ok(data, { status: 201 });
  });
};
