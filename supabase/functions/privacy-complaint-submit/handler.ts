// `privacy-complaint-submit` (API Appendix A §A10; API Part 3 §11.11; D58; INF-46, ADM-73).
//
// A s. 164A DPA 2018 complaint from `/legal/privacy-complaint` or the app. Anyone may submit:
// signed in (the complaint is linked to the user) or signed out (reply email and CAPTCHA
// required).
//
//   POST /functions/v1/privacy-complaint-submit   (Idempotency-Key required)
//   PrivacyComplaintSubmitReq → 201 { complaint_id, status: "received", ack_due_at }
//
// `verify_jwt` is false for this function (config.jsonc): signed-out callers send only the
// publishable key. The token, when one is sent, is verified here with optionalUser().
//
// In order:
//   1. Caller. optionalUser(): a verified, non-anonymous session counts as signed in. An
//      anonymous session (a staff device) or an invalid/expired token is treated exactly like a
//      signed-out caller: no user link, email and CAPTCHA required. Nothing is granted on the
//      strength of an unverified token.
//   2. withIdempotency (§1.6), keyed to the user (signed in) or, signed out, to the guest scope
//      (installation header or salted IP hash, D75; integration ruling R9), so two signed-out
//      callers who happen to send the same key never see each other's result. A
//      replay returns the stored result here, before the rate limit, so a retry after a dropped
//      connection never spends an attempt or re-verifies the single-use CAPTCHA token.
//   3. Rate limit (Appendix A10: "generous enough never to block a genuine complaint"; numbers
//      confirmed in RATE_LIMITS, D76), counted only after a replay miss:
//        - signed in: `privacy-complaint-submit.user`, per user;
//        - signed out: `privacy-complaint-submit.ip`, keyed by the salted IP hash (ipHash), so
//          no raw address is ever stored (CLAUDE.md rule 3; OQ-GAP-44).
//      Never silently blocked (D76): both rules carry `overLimitMessage`, so the 429 tells the
//      complainant to email privacy@stuco.app instead (_shared/rate-limit.ts).
//   4. Validate the body (422 `validation_failed`). Signed out, `email` is required
//      (PrivacyComplaintSubmitSignedOutReq). Which schema applies is decided here from the
//      verified session, never from the client.
//   5. Signed out: server-side Turnstile check of `captcha_token` for EVERY signed-out caller
//      (the client type header is not trusted). The Idempotency-Key is deliberately NOT
//      forwarded to Cloudflare: that would let the same token pass again under that key for
//      its whole lifetime (a request that runs again after a stale claim was taken over, or
//      after a 5xx, could file a second complaint with it). withIdempotency claims the key
//      before the action runs, so parallel same-key requests are serialised (0021 §20B). Each
//      token is therefore verified once; a retry after a later
//      5xx needs a fresh widget token (completed requests replay in step 2 without
//      re-verifying). Failure → 422 `validation_failed` on `captcha_token`; Cloudflare down →
//      503 `dependency_unavailable` (fails closed).
//   6. `public.svc_submit_privacy_complaint(p_user, p_subject, p_body, p_email)` (0021 §14)
//      through the service client: SQL re-checks the lengths, defaults a signed-in user's reply
//      address to the account email, computes `ack_due_at` (now + `privacy_complaints.ack_days`,
//      30 local days), writes the id-only audit row and broadcasts to the admin queue.
//   7. The result is validated; `ack_due_at` is normalised to UTC `…Z` (Part 1 §1.8).
//
// Zero PII: the subject, body and email are free text. They are never logged, never placed in
// an error `cause`, and never echoed back; the log line carries the complaint id only.

import type { z } from "zod";
import {
  PrivacyComplaintSubmitReq,
  PrivacyComplaintSubmitRes,
  PrivacyComplaintSubmitSignedOutReq,
} from "@stuco/core/schemas/privacy.ts";
import { optionalUser } from "../_shared/auth.ts";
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
  name: "privacy-complaint-submit",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const handler: Handler = async (ctx) => {
  const session = await optionalUser(ctx);
  const user = session !== null && !session.isAnonymous ? session : null;

  return withIdempotency(ctx, user === null ? { guest: true } : { userId: user.id }, async () => {
    if (user !== null) await enforceRateLimit(ctx, "privacy-complaint-submit.user", user.id);
    else await enforceRateLimit(ctx, "privacy-complaint-submit.ip", await ipHash(ctx));
    let body: z.output<typeof PrivacyComplaintSubmitReq>;
    if (user === null) {
      body = await parseBody(ctx, PrivacyComplaintSubmitSignedOutReq);
      await verifyTurnstile(ctx, body.captcha_token);
    } else {
      body = await parseBody(ctx, PrivacyComplaintSubmitReq);
    }

    const raw = await rpc(serviceClient(ctx), "svc_submit_privacy_complaint", {
      p_user: user?.id ?? null,
      p_subject: body.subject,
      p_body: body.body,
      p_email: body.email ?? null,
    });
    const parsed = PrivacyComplaintSubmitRes.safeParse(raw);
    if (!parsed.success) {
      throw new ApiError("internal_error", { cause: "svc_submit_privacy_complaint shape" });
    }
    ctx.log.entityId = parsed.data.complaint_id;
    return ok(
      {
        complaint_id: parsed.data.complaint_id,
        status: parsed.data.status,
        ack_due_at: new Date(parsed.data.ack_due_at).toISOString(),
      },
      { status: 201 },
    );
  });
};
