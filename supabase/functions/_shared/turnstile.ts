// Server-side Cloudflare Turnstile check (security.md §8; API Part 1 §1.10 "+ CAPTCHA";
// Part 2 §9.3 business-signup; Part 3 §12.1 partner-apply; Appendix A10 privacy-complaint-submit).
//
//   await verifyTurnstile(ctx, body.captcha_token);
//
// - The token from the web/app widget is sent to Cloudflare's siteverify endpoint with
//   TURNSTILE_SECRET_KEY (env.ts, fails closed). The client's IP is NOT sent (`remoteip` is
//   optional and would hand a raw address to a third party, CLAUDE.md rule 3).
// - Missing, malformed, expired, already-spent or failed tokens → 422 `validation_failed` with
//   `details.fields.captcha_token` (Appendix A10 Errors: "the CAPTCHA check failed"; no
//   dedicated catalogue code yet).
// - Cloudflare unreachable or answering 5xx → 503 `dependency_unavailable`: fail closed, the
//   protected action does not run without a verified token.
// - Turnstile tokens are single use. The optional `idempotencyKey` (a UUID) is forwarded as
//   siteverify's `idempotency_key`, which lets the same token pass again under that key for its
//   whole lifetime. No Edge Function passes it (business-signup, partner-apply and
//   privacy-complaint-submit all verify the token as single use, Stage F review): a completed
//   request is replayed by withIdempotency without re-verifying, and only a retry after a 5xx
//   needs a fresh widget token.
//
// Local and test runs use Cloudflare's documented test secrets (any token passes/fails):
//   1x0000000000000000000000000000000AA  always passes
//   2x0000000000000000000000000000000AA  always fails
//   3x0000000000000000000000000000000AA  "token already spent"
// (and the test site key 1x00000000000000000000AA in the web widget).

import { z } from "zod";
import type { RequestContext } from "./context.ts";
import { turnstileSecretKey } from "./env.ts";
import { ApiError } from "./errors.ts";

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare documents a 2048-character maximum token length. */
const MAX_TOKEN_LENGTH = 2048;
const TIMEOUT_MS = 8_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SiteverifyResponse = z.object({
  success: z.boolean(),
  "error-codes": z.array(z.string()).optional(),
  action: z.string().optional(),
  hostname: z.string().optional(),
});

export interface VerifyTurnstileOptions {
  /** The request's Idempotency-Key; forwarded only when it is a UUID (see the module comment). */
  readonly idempotencyKey?: string;
  /** When the widget sets `action`, the server requires the same value. */
  readonly expectedAction?: string;
}

function captchaFailed(): ApiError {
  return new ApiError("validation_failed", {
    details: { fields: { captcha_token: "Please complete the security check again." } },
  });
}

/**
 * Verifies a Turnstile token server-side; resolves when it passed, throws otherwise (see the
 * module comment for the error mapping). `ctx` is used for the request id only.
 */
export async function verifyTurnstile(
  ctx: RequestContext,
  token: string | null | undefined,
  options: VerifyTurnstileOptions = {},
): Promise<void> {
  const secret = turnstileSecretKey();
  if (typeof token !== "string" || token.trim() === "" || token.length > MAX_TOKEN_LENGTH) {
    throw captchaFailed();
  }
  const form = new URLSearchParams({ secret, response: token.trim() });
  if (options.idempotencyKey !== undefined && UUID.test(options.idempotencyKey)) {
    form.set("idempotency_key", options.idempotencyKey.toLowerCase());
  }

  let response: Response;
  try {
    response = await fetch(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Request-Id": ctx.requestId },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new ApiError("dependency_unavailable", { cause: error instanceof Error ? error.name : "fetch" });
  }
  if (response.status >= 500 || response.status === 429) {
    await response.body?.cancel();
    throw new ApiError("dependency_unavailable", { cause: `turnstile http ${response.status}` });
  }
  let parsed: z.output<typeof SiteverifyResponse>;
  try {
    const result = SiteverifyResponse.safeParse(await response.json());
    if (!result.success) throw new Error("shape");
    parsed = result.data;
  } catch {
    throw new ApiError("dependency_unavailable", { cause: "turnstile response shape" });
  }
  const codes = parsed["error-codes"] ?? [];
  // Our own misconfiguration (bad secret, malformed request) is a server error, not the user's.
  if (
    codes.some((c) => c === "missing-input-secret" || c === "invalid-input-secret" || c === "bad-request")
  ) {
    throw new ApiError("internal_error", { cause: "turnstile configuration" });
  }
  if (!parsed.success) throw captchaFailed();
  if (options.expectedAction !== undefined && parsed.action !== options.expectedAction) throw captchaFailed();
}
