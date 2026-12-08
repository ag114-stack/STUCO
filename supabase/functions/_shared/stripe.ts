// Stripe for Edge Functions (API Part 3 §10; integrations.md; Stage F security corrections 5.2, 6.1–6.3).
//
//   const session = await stripeCall((stripe) =>
//     stripe.checkout.sessions.create(params, stripeRequestOptions("fp-checkout", reservationId)),
//   );
//
//   const event = await verifyStripeWebhook(await readBodyText(ctx, STRIPE_WEBHOOK_MAX_BYTES),
//                                           ctx.req.headers.get("Stripe-Signature"));
//
// - One client per worker, built from STRIPE_SECRET_KEY (fails closed, env.ts), using Deno's
//   `fetch` (Stripe's fetch HTTP client) and Web Crypto (SubtleCrypto provider): no Node APIs.
//   Telemetry is off, the SDK's own network retries are on (they reuse the idempotency key).
// - EVERY Stripe write carries an idempotency key built with stripeIdempotencyKey(): a
//   deterministic key from our own ids (reservation id, branch id, invoice id), so a retried
//   request or webhook delivery can never create a second schedule, charge or refund
//   (integrations.md; correction 5.2). Code review checks every create/update/cancel/refund
//   call passes stripeRequestOptions(...) as its last argument.
// - Stripe failures become scrubbed ApiErrors: connection/5xx/rate-limit → 503
//   `dependency_unavailable`; any other Stripe error → 502 `stripe_error`. Stripe's message
//   (which can contain customer emails or card details) never reaches the client, a log or a
//   table; stripeErrorCode() gives the short, safe code to store (`stripe_events.error`).
// - Webhooks: verifyStripeWebhook() checks `Stripe-Signature` with `constructEventAsync`
//   against the exact raw body text, before any JSON parse or database call → 400
//   `webhook_signature_invalid` (§10.2 step 1; correction 6.2).

import Stripe from "stripe";
import { ConfigError, stripeSecretKey, stripeWebhookSecret } from "./env.ts";
import { ApiError } from "./errors.ts";

export { Stripe };

/**
 * Stripe events can exceed the harness's 64 KiB default body limit (invoices with many lines);
 * a 422 there would turn into a failed delivery. 1 MiB is far above any event we subscribe to.
 */
export const STRIPE_WEBHOOK_MAX_BYTES = 1024 * 1024;

/** Default tolerance for the signature timestamp (Stripe's recommended 5 minutes). */
export const STRIPE_WEBHOOK_TOLERANCE_S = 300;

/** Per-request timeout. The Edge wall-clock limit is far longer, but a hung call must fail fast. */
const STRIPE_TIMEOUT_MS = 20_000;

let cached: { key: string; client: Stripe } | null = null;
let cryptoProvider: ReturnType<typeof Stripe.createSubtleCryptoProvider> | null = null;

/**
 * The Stripe client for this worker (cached per key). Throws ConfigError (500) when
 * STRIPE_SECRET_KEY is missing or not a secret key. `fetch` is looked up on every call, so
 * the test fetch stub (testing/fetch.ts) intercepts it.
 */
export function stripeClient(): Stripe {
  const key = stripeSecretKey();
  if (cached !== null && cached.key === key) return cached.client;
  const client = new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient((input, init) => fetch(input, init)),
    maxNetworkRetries: 2,
    timeout: STRIPE_TIMEOUT_MS,
    telemetry: false,
    appInfo: { name: "stuco-edge" },
  });
  cached = { key, client };
  return client;
}

/** Test hook: forget the cached client. */
export function resetStripeClient(): void {
  cached = null;
}

const KEY_PART = /^[0-9A-Za-z_-]{1,100}$/;

/**
 * Deterministic Stripe idempotency key: `stuco:{purpose}:{part}:{part}…`, e.g.
 * `stripeIdempotencyKey("fp-schedule", reservationId)`. Parts must be our own opaque ids
 * (UUIDs, Stripe ids), never personal data: Stripe stores the key. Max 255 characters.
 */
export function stripeIdempotencyKey(purpose: string, ...parts: readonly string[]): string {
  if (
    !/^[a-z][a-z0-9-]{1,40}$/.test(purpose) ||
    parts.length === 0 ||
    !parts.every((p) => KEY_PART.test(p))
  ) {
    throw new ApiError("internal_error", { cause: "stripe idempotency key parts" });
  }
  const key = ["stuco", purpose, ...parts].join(":");
  if (key.length > 255) throw new ApiError("internal_error", { cause: "stripe idempotency key length" });
  return key;
}

/** Request options carrying the idempotency key, for the last argument of a Stripe write. */
export function stripeRequestOptions(purpose: string, ...parts: readonly string[]): Stripe.RequestOptions {
  return { idempotencyKey: stripeIdempotencyKey(purpose, ...parts) };
}

/**
 * Short, safe error code for storage (`svc_finish_stripe_event(p_error)`, logs): the Stripe
 * error type and code only (e.g. `StripeCardError:card_declined`), never the message.
 */
export function stripeErrorCode(error: unknown): string {
  if (error instanceof ApiError) return error.code;
  if (error instanceof Stripe.errors.StripeError) {
    const type = /^[A-Za-z]{1,40}$/.test(error.type) ? error.type : "StripeError";
    const code =
      typeof error.code === "string" && /^[a-z0-9_]{1,60}$/.test(error.code) ? `:${error.code}` : "";
    return `${type}${code}`;
  }
  if (error instanceof ConfigError) return "config_error";
  return "unexpected_error";
}

/** True for failures worth retrying later: Stripe unreachable, 5xx, rate limited, lock timeout. */
function isTransient(error: InstanceType<typeof Stripe.errors.StripeError>): boolean {
  return (
    error instanceof Stripe.errors.StripeConnectionError ||
    error instanceof Stripe.errors.StripeAPIError ||
    error instanceof Stripe.errors.StripeRateLimitError ||
    error.code === "lock_timeout" ||
    (typeof error.statusCode === "number" && error.statusCode >= 500)
  );
}

/** Maps anything a Stripe call threw to a scrubbed ApiError (see the module comment). */
export function toStripeApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof Stripe.errors.StripeError) {
    return new ApiError(isTransient(error) ? "dependency_unavailable" : "stripe_error", {
      cause: stripeErrorCode(error),
    });
  }
  return new ApiError("internal_error", { cause: error });
}

/**
 * Runs a Stripe call with the worker's client and maps failures to scrubbed ApiErrors.
 * Writes must pass `stripeRequestOptions(...)` as their request options. Re-fetch objects
 * from Stripe rather than trusting webhook bodies (§10.2 step 3).
 */
export async function stripeCall<T>(call: (stripe: Stripe) => Promise<T>): Promise<T> {
  const stripe = stripeClient();
  try {
    return await call(stripe);
  } catch (error) {
    throw toStripeApiError(error);
  }
}

/**
 * Verifies a Stripe webhook and returns the event. `rawText` must be the exact request body
 * text (readBodyText with STRIPE_WEBHOOK_MAX_BYTES), read before anything parses it. A
 * missing/invalid signature, a stale timestamp (> 5 min) or a body that is not the signed one
 * → 400 `webhook_signature_invalid`. A missing STRIPE_WEBHOOK_SECRET throws ConfigError (500)
 * so Stripe retries rather than us accepting unsigned events.
 */
export async function verifyStripeWebhook(
  rawText: string,
  signatureHeader: string | null,
  nowMs: number = Date.now(),
): Promise<Stripe.Event> {
  const secret = stripeWebhookSecret();
  if (signatureHeader === null || signatureHeader.trim() === "" || signatureHeader.length > 4096) {
    throw new ApiError("webhook_signature_invalid");
  }
  cryptoProvider ??= Stripe.createSubtleCryptoProvider();
  try {
    return await Stripe.webhooks.constructEventAsync(
      rawText,
      signatureHeader,
      secret,
      STRIPE_WEBHOOK_TOLERANCE_S,
      cryptoProvider,
      nowMs, // Stripe expects milliseconds here (it divides by 1000 itself)
    );
  } catch (error) {
    throw new ApiError("webhook_signature_invalid", { cause: stripeErrorCode(error) });
  }
}

/**
 * Builds a valid `Stripe-Signature` header for a payload, for tests (testing/stripe.ts uses
 * it). Uses the SubtleCrypto provider so it runs without Node APIs.
 */
export function stripeTestSignature(payload: string, secret: string, timestampS?: number): Promise<string> {
  cryptoProvider ??= Stripe.createSubtleCryptoProvider();
  return Stripe.webhooks.generateTestHeaderStringAsync({
    payload,
    secret,
    cryptoProvider,
    ...(timestampS === undefined ? {} : { timestamp: timestampS }),
  });
}
