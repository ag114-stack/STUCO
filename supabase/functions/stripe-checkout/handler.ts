// `stripe-checkout` (API Part 3 §10.1; decision C; D28, B4; BP-56, BP-57, BP-60, BP-69,
// BP-105, ADM-45, ADM-75). POST. Owner or acting owner of the business.
//
// Starts Founding Partner checkout with a 30-minute place reservation so two businesses can
// never buy the last place:
//   1. requireUser (401).
//   2. Body: CheckoutReq (422). The return paths must stay under `/business/` on WEB_URL; they
//      are resolved against WEB_URL and refused if they would leave it (no open redirect).
//   3. withIdempotency (required): a replay with the same key returns the stored response, so
//      the same `checkout_url` (§10.1 "Idempotency").
//   4. `svc_reserve_fp_place(p_actor, p_business)` (0021 §15) decides everything: ownership
//      (`not_allowed`), `not_found`, `business_inactive`, `fp_already`, `city_required`,
//      `city_not_open` (published launch_at + locked HESA population, D29) and `fp_sold_out`
//      under the city lock. An unexpired reservation is returned again (`replayed`).
//   5. Rate limit: 10 per hour per business (§1.10), counted only after step 4 has proved the
//      caller owns the business, so nobody can use up another business's allowance.
//   6. Price: `plan.fp_first_location_minor` + `plan.fp_extra_location_minor` × (locations − 1)
//      from public.settings (the same sum svc_apply_founding_partner checks), and the Stripe
//      prices (by lookup key) must charge exactly that, otherwise 500 (configuration drift).
//   7. Stripe Customer: reused, or created with idempotency key `customer:{business_id}`.
//   8. Checkout Session, `mode = 'payment'` (Year 1 is one-off), `setup_future_usage =
//      'off_session'` (card saved for the renewal schedule), FP first × 1 + FP extra ×
//      (locations − 1), automatic tax, tax id collection, invoice creation, metadata
//      (business_id, city_id, env, stuco_plan, reservation_id, published_launch_at).
//      Idempotency key `fp-checkout:{reservation_id}`: every call for the same reservation gets
//      the same session, so the reservation can never have two payable sessions.
//      `expires_at` = reservation expiry + 31 minutes: Stripe refuses an expiry less than 30
//      minutes away, and the value must be deterministic per reservation for the key to
//      replay. A payment after the reservation lapsed is re-checked against First-N by
//      svc_apply_founding_partner and refunded when the city is sold out (recorded as an open
//      question against §10.1 "expires_at = reservation expiry").
//   9. `svc_attach_checkout(p_reservation, p_session, p_customer)` records the session id (the
//      webhook refuses any other session for the reservation) and the customer id.
// Nothing changes on the business until stripe-webhook receives `checkout.session.completed`.
//
// Errors: fp_already, fp_sold_out, city_not_open, city_required, business_inactive, not_found,
// not_allowed, stripe_error (502), dependency_unavailable (503), conflict (a different
// success/cancel path for a reservation that already has a session), rate_limited.

import { z } from "zod";
import { IsoDateTime, Money, Uuid } from "@stuco/core/schemas/shared.ts";
import { requireUser } from "../_shared/auth.ts";
import {
  assertPriceAmount,
  fpYear1AmountMinor,
  PLAN_CURRENCY,
  planPrices,
  planSettings,
  stripeMetadata,
  unixSeconds,
} from "../_shared/billing-sync.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { webUrl } from "../_shared/env.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { type Stripe, stripeCall, stripeRequestOptions } from "../_shared/stripe.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "stripe-checkout",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** A path on the web app under `/business/`: no scheme, host, backslash, whitespace or `..`. */
const BusinessPath = z
  .string()
  .max(300)
  .startsWith("/business/")
  .regex(/^\/business\/[A-Za-z0-9\-._~/?=&%]*$/, "Invalid path.")
  .refine((path) => !path.includes("..") && !path.includes("//"), "Invalid path.");

export const CheckoutReq = z.object({
  business_id: Uuid,
  success_path: BusinessPath.default("/business/billing?fp=success"),
  cancel_path: BusinessPath.default("/business/billing?fp=cancelled"),
});

export const CheckoutRes = z.object({
  checkout_url: z.url({ protocol: /^https$/ }),
  reservation_expires_at: IsoDateTime,
  amount_due: Money,
  locations: z.number().int(),
  year1_start_at: IsoDateTime,
  year1_end_at: IsoDateTime,
});
export type CheckoutRes = z.output<typeof CheckoutRes>;

/** `svc_reserve_fp_place` result (0021 §15). */
export const Reservation = z.object({
  reservation_id: Uuid,
  locations: z.number().int().min(1),
  city_id: Uuid,
  stripe_customer_id: z.string().nullable(),
  expires_at: IsoDateTime,
  year1_start_at: IsoDateTime,
  year1_end_at: IsoDateTime,
  replayed: z.boolean(),
});

/** Stripe needs an expiry at least 30 minutes after the session is created (see step 8). */
const SESSION_EXPIRY_MARGIN_S = 31 * 60;

function iso(value: string): string {
  return new Date(value).toISOString();
}

/** Resolves a validated path against WEB_URL and refuses anything that leaves its origin. */
function returnUrl(path: string): string {
  const base = new URL(webUrl());
  const url = new URL(path, base);
  if (url.origin !== base.origin || !url.pathname.startsWith("/business/")) {
    throw new ApiError("validation_failed", { details: { fields: { success_path: "Invalid path." } } });
  }
  return url.href;
}

/** A Stripe idempotency key reused with different parameters means "already started differently". */
function mapCheckoutError(error: unknown): never {
  if (error instanceof ApiError && typeof error.options.cause === "string") {
    const cause = error.options.cause;
    if (cause === "StripeIdempotencyError:idempotency_key_in_use")
      throw new ApiError("dependency_unavailable");
    if (cause.startsWith("StripeIdempotencyError")) throw new ApiError("conflict", { cause });
  }
  throw error;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, CheckoutReq);
    ctx.log.entityId = body.business_id;
    const successUrl = returnUrl(body.success_path);
    const cancelUrl = returnUrl(body.cancel_path);

    const parsed = Reservation.safeParse(
      await rpc(serviceClient(ctx), "svc_reserve_fp_place", {
        p_actor: user.id,
        p_business: body.business_id,
      }),
    );
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_reserve_fp_place shape" });
    const reservation = parsed.data;

    await enforceRateLimit(ctx, "stripe-checkout", body.business_id);

    const [settings, prices] = await Promise.all([planSettings(ctx), planPrices()]);
    assertPriceAmount(prices.fpFirst, settings.fpFirst, "one_time");
    assertPriceAmount(prices.fpExtra, settings.fpExtra, "one_time");
    const amountMinor = fpYear1AmountMinor(settings, reservation.locations);

    const metadata = stripeMetadata({
      businessId: body.business_id,
      cityId: reservation.city_id,
      plan: "founding_partner",
    });

    let customer = reservation.stripe_customer_id;
    if (customer === null) {
      const created = await stripeCall((stripe) =>
        stripe.customers.create({ metadata }, stripeRequestOptions("customer", body.business_id)),
      );
      customer = created.id;
    }
    const customerId = customer;

    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      { price: prices.fpFirst.id, quantity: 1 },
    ];
    if (reservation.locations > 1) {
      lineItems.push({ price: prices.fpExtra.id, quantity: reservation.locations - 1 });
    }
    const sessionMetadata = {
      ...metadata,
      reservation_id: reservation.reservation_id,
      published_launch_at: iso(reservation.year1_start_at),
    };
    const session = await stripeCall((stripe) =>
      stripe.checkout.sessions.create(
        {
          mode: "payment",
          customer: customerId,
          customer_update: { name: "auto", address: "auto" },
          line_items: lineItems,
          payment_intent_data: { setup_future_usage: "off_session", metadata: sessionMetadata },
          automatic_tax: { enabled: true },
          tax_id_collection: { enabled: true },
          invoice_creation: { enabled: true, invoice_data: { metadata: sessionMetadata } },
          metadata: sessionMetadata,
          client_reference_id: reservation.reservation_id,
          expires_at: unixSeconds(reservation.expires_at) + SESSION_EXPIRY_MARGIN_S,
          success_url: successUrl,
          cancel_url: cancelUrl,
        },
        stripeRequestOptions("fp-checkout", reservation.reservation_id),
      ),
    ).catch(mapCheckoutError);
    if (session.url === null || session.url === undefined) {
      throw new ApiError("internal_error", { cause: "checkout_session_url" });
    }

    await rpc(serviceClient(ctx), "svc_attach_checkout", {
      p_reservation: reservation.reservation_id,
      p_session: session.id,
      p_customer: customerId,
    });

    const res: CheckoutRes = CheckoutRes.parse({
      checkout_url: session.url,
      reservation_expires_at: iso(reservation.expires_at),
      amount_due: { amount_minor: amountMinor, currency: PLAN_CURRENCY },
      locations: reservation.locations,
      year1_start_at: iso(reservation.year1_start_at),
      year1_end_at: iso(reservation.year1_end_at),
    });
    return ok(res);
  });
};
