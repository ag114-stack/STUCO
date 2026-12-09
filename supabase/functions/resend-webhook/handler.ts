// `resend-webhook` (API Appendix A8; Part 3 §13.5; integration design §9.1.4; OQ-VER-17).
// PRQ: INF-17, STU-17. POST, called by Resend (through Svix) only.
//
// Processing:
//   1. The raw body is read once with a 256 KiB cap (413 `payload_too_large` above it).
//   2. The Svix signature is verified on that exact raw text BEFORE anything parses it or
//      touches the database (_shared/svix.ts): `svix-id` / `svix-timestamp` / `svix-signature`
//      (or the `webhook-*` names), HMAC-SHA-256 under RESEND_WEBHOOK_SECRET, timestamp within
//      ±5 minutes. Any failure → 400 `webhook_signature_invalid`, nothing written. A missing or
//      malformed secret → 500 (Resend retries once it is configured).
//   3. The JSON is parsed: `{ type, data: { to: string | string[], bounce?: { type? } } }`.
//      Anything else is acknowledged with 200 and ignored.
//   4. `svc_claim_resend_event(svix-id, type)` (ledger `private.resend_events`, ids and types
//      only): `done` → already processed, 200; `busy` → another delivery holds it, 409 so Resend
//      retries; `claimed` → process.
//   5. `email.bounced` → `svc_apply_resend_event(type, to[], bounce.type === "Permanent")`
//      (transient bounces change nothing in SQL); `email.complained` → the same (suppression
//      and marketing consent withdrawn in SQL); other types (delivery delayed, …) → nothing.
//   6. `svc_finish_resend_event(id, null)` and 200 `{ "received": true }`. On failure,
//      `svc_finish_resend_event(id, code)` with a scrubbed code only, then 500 (Resend retries;
//      an errored row is claimable again).
// No Idempotency-Key (provider caller; the ledger is the idempotency, Part 1 §1.6 exception),
// no rate limit, and maintenance is skipped (a 503 would make Resend back off). Resend's API is
// never called here (only `notify` calls Resend). Recipient addresses are never logged; the
// log line carries no entity id (the Svix id is not a UUID).
//
// University-email bounces do not start the graduation flow in P1 (STU-17 yearly re-check is
// P1b): they are suppressed like any other permanent bounce.

import { z } from "zod";
import { rpc, serviceClient } from "../_shared/db.ts";
import { resendWebhookSecret } from "../_shared/env.ts";
import { ApiError, isServerError, toApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { verifySvix } from "../_shared/svix.ts";
import { readBodyText } from "../_shared/validate.ts";

export const options = {
  name: "resend-webhook",
  methods: ["POST"],
  maintenance: "skip",
} as const satisfies ServeOptions;

/** Largest webhook body accepted (Appendix A8). */
export const RESEND_WEBHOOK_MAX_BYTES = 256 * 1024;
/** `svc_apply_resend_event` accepts 1–50 addresses (Resend's own recipient limit). */
export const RESEND_MAX_RECIPIENTS = 50;

/** Event types that change anything in SQL. */
export const APPLIED_TYPES = ["email.bounced", "email.complained"] as const;

const ResendEvent = z.object({
  type: z.string().min(1).max(64),
  data: z
    .object({
      to: z.union([z.string(), z.array(z.string())]).optional(),
      bounce: z.object({ type: z.string().optional() }).optional(),
    })
    .optional(),
});

const ClaimResult = z.enum(["claimed", "done", "busy"]);

function received(): Response {
  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

function recipients(to: string | string[] | undefined): string[] {
  const list = to === undefined ? [] : Array.isArray(to) ? to : [to];
  return list.slice(0, RESEND_MAX_RECIPIENTS);
}

export const handler: Handler = async (ctx) => {
  // 1–2. Raw body, then the signature, before any parse or database call.
  const raw = await readBodyText(ctx, RESEND_WEBHOOK_MAX_BYTES);
  const secret = resendWebhookSecret();
  const delivery = await verifySvix(ctx.req.headers, raw, secret);
  if (delivery === null) throw new ApiError("webhook_signature_invalid");
  ctx.log.userType = "service";

  // 3. Shape; anything unexpected is acknowledged and ignored.
  let json: unknown;
  try {
    json = JSON.parse(raw) as unknown;
  } catch {
    return received();
  }
  const event = ResendEvent.safeParse(json);
  if (!event.success) return received();
  const type = event.data.type;

  // 4. Claim.
  const claim = ClaimResult.safeParse(
    await rpc(serviceClient(ctx), "svc_claim_resend_event", { p_event_id: delivery.id, p_type: type }),
  );
  if (!claim.success) throw new ApiError("internal_error", { cause: "svc_claim_resend_event shape" });
  if (claim.data === "done") {
    ctx.log.replayed = true;
    return received();
  }
  if (claim.data === "busy") throw new ApiError("conflict");

  // 5–6. Apply, then finish (with a scrubbed code on failure).
  try {
    const to = recipients(event.data.data?.to);
    if ((APPLIED_TYPES as readonly string[]).includes(type) && to.length > 0) {
      await rpc(serviceClient(ctx), "svc_apply_resend_event", {
        p_type: type,
        p_emails: to,
        p_permanent: type === "email.bounced" && event.data.data?.bounce?.type === "Permanent",
      });
    }
  } catch (thrown) {
    const error = toApiError(thrown);
    try {
      await rpc(serviceClient(ctx), "svc_finish_resend_event", { p_id: delivery.id, p_error: error.code });
    } catch {
      // The claim expires after 5 minutes, so the retry can still take it.
    }
    throw isServerError(error) ? error : new ApiError("internal_error", { cause: error.code });
  }
  await rpc(serviceClient(ctx), "svc_finish_resend_event", { p_id: delivery.id, p_error: null });
  return received();
};
