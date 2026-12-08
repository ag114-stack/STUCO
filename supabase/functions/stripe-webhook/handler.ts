// `stripe-webhook` (API Part 3 §10.2; decisions C; D28, D30, D31; BP-63–67, BP-101, INF-27;
// Stage F security corrections 4.3, 5.1, 5.2, 6.1–6.4). POST, called by Stripe only.
//
// Processing (every event):
//   1. The `Stripe-Signature` header is verified with `constructEventAsync` against the exact
//      raw body text (read with STRIPE_WEBHOOK_MAX_BYTES, 1 MiB), BEFORE any JSON parse or
//      database call → 400 `webhook_signature_invalid`. A missing secret is a 500.
//   2. Event types we do not handle are answered 200 at once, with no database write.
//   3. `svc_claim_stripe_event(id, type)` (0021 §15): `claimed` → process; `done` → already
//      processed, 200; `busy` → another delivery is processing it right now, 409 so Stripe
//      retries later. A failed or crashed earlier attempt is claimable again (correction 6.1).
//   4. Objects are re-fetched from Stripe rather than trusted from the event body (§10.2
//      step 3), so out-of-order deliveries do not matter. Each handler can run twice safely:
//      SQL replays, and every Stripe write carries a deterministic idempotency key.
//   5. Success → `svc_finish_stripe_event(id)` and 200 `{ "received": true }`. An event that
//      needs a person rather than a retry (a VAT number SQL refuses as malformed) is
//      finished with a `finance_*` code and 200: the row stays out of the "done" state and
//      shows on the billing webhook-failures view (devops-observability.md "Billing"). Failure →
//      `svc_finish_stripe_event(id, code)` with a scrubbed code only (never a Stripe message,
//      correction 4.3) and 500, so Stripe retries.
// Not wrapped in withIdempotency (Stripe sends no Idempotency-Key; documented exception, P1
// §1.6) and skips maintenance (a 503 would make Stripe back off for days).
//
// Events:
//   checkout.session.completed / .async_payment_succeeded
//     Re-fetch the session; act only on our `mode = 'payment'` sessions with
//     `metadata.reservation_id` and `payment_status = 'paid'` in GBP. svc_apply_founding_partner
//     checks the session is the reservation's own and the pre-tax amount equals the server
//     price (correction 6.3). `refund_required` → refund the PaymentIntent (key
//     `fp-refund:{reservation}`), no schedule, 200. A replay for a business closed since (a
//     Stripe retry of an earlier attempt whose schedule step failed) answers `applied: false,
//     reason: business_closed` (0021 fn_integ #12): no schedule, 200. Applied → the business
//     and its live FP subscription are read: a business closed since or one with no live FP
//     subscription gets NO renewal schedule (D30: closure ends the discount; billing-spec-06). Otherwise the saved card becomes the Customer's
//     default (`fp-default-pm:{reservation}`), then the renewal Subscription Schedule starts
//     at year1_end_at, its items built from CURRENT state, not the reservation (billing-spec-07):
//     Pro first + Pro extra × `subscriptions.extra_locations` + Loyalty only when
//     `businesses.loyalty_enabled`, coupon fp_lifetime_30. The recorded `stripe_schedule_id` is
//     checked first, then the customer's schedules for one carrying this reservation id, and
//     only then is one created with key `fp-schedule:{reservation}`; `svc_set_fp_schedule`
//     records it (correction 5.2). A close that lands between the read and the record makes
//     `svc_set_fp_schedule` answer `not_found` (fn_integ #12): the schedule just created is
//     cancelled (key `fp-schedule-cancel:{id}`, no proration) so it can never bill, then 200.
//   invoice.paid       Re-fetch; sync the subscription first (clears past_due, sets plan and
//                      Loyalty), then `svc_upsert_invoice` (receipt queued in SQL), then any
//                      refund Stripe already made on the invoice's payments is recorded with
//                      `svc_record_refund` (Stage F review money-03: a refund_required Founding
//                      Partner Checkout also has an invoice, because stripe-checkout turns on
//                      `invoice_creation`, and its charge.refunded can be handled before this
//                      event stored the invoice; that refund found `no_invoice` and is caught
//                      up here. Stripe's amount_refunded is cumulative, so this is safe to repeat).
//   invoice.payment_failed  Re-fetch; an unpaid subscription invoice syncs the subscription as
//                      past_due (SQL queues `billing.payment_failed` once).
//   customer.subscription.created / .updated / .deleted
//                      Re-fetch; `svc_sync_subscription` (deleted → cancelled → downgrade to
//                      Free, discount zeroed for good, cards frozen, content over the limit
//                      paused: private.downgrade_to_free).
//   subscription_schedule.updated / .released / .completed / .canceled
//                      Re-fetch; `svc_sync_fp_schedule(business, id, status)`. No match is a
//                      no-op, never an error.
//   charge.refunded    Re-fetch; the invoice is found through Invoice Payments; then
//                      `svc_record_refund`. No invoice (`no_invoice`) is answered 200: a charge
//                      with no Stripe invoice has nothing to record, and one whose invoice is
//                      not stored yet is recorded by invoice.paid (above).
//   charge.dispute.created  Re-fetch the dispute (and its charge, for the business);
//                      `svc_flag_dispute(charge, business, amount, reason)` (0021 §20A,
//                      fn_integ #11) writes one `billing.dispute` audit row per charge and
//                      broadcasts `billing_dispute` on `admin:queue` (§10.2 "Flag for finance,
//                      audit log, admin queue broadcast"); a redelivery is a no-op. A metadata
//                      business id SQL does not know is retried once as "no business" (every
//                      charge on the account is STUCO's, so a dispute is always flagged).
//   customer.tax_id.created / .updated  Re-fetch the tax id; a VAT number (`gb_vat`, `eu_vat`)
//                      is stored on the business by `svc_set_business_vat(customer, value)`
//                      (0021 §20A, fn_integ #11; matched by Stripe customer, normalised in SQL;
//                      no match is a plain 200). Other tax id types are not VAT numbers and are
//                      ignored. A value SQL refuses as malformed is finished with
//                      `finance_vat_number_invalid` (a person must look, a retry cannot help).
//                      The VAT number is never logged.
// The business is found from our own metadata (`business_id`, set on every object we create),
// falling back to `businesses.stripe_customer_id`.

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import {
  FP_COUPON_ID,
  mapStripeStatus,
  isoFromUnix,
  PLAN_CURRENCY,
  type PlanPrices,
  planPrices,
  planSettings,
  renewalItems,
  type RenewalState,
  stripeId,
  stripeMetadata,
  unixSeconds,
} from "../_shared/billing-sync.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest, isServerError, toApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import {
  type Stripe,
  STRIPE_WEBHOOK_MAX_BYTES,
  stripeCall,
  stripeErrorCode,
  stripeRequestOptions,
  verifyStripeWebhook,
} from "../_shared/stripe.ts";
import { readBodyText } from "../_shared/validate.ts";

export const options = {
  name: "stripe-webhook",
  methods: ["POST"],
  maintenance: "skip",
} as const satisfies ServeOptions;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Event types this function processes; anything else is acknowledged without a write. */
export const HANDLED_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "invoice.paid",
  "invoice.payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "subscription_schedule.updated",
  "subscription_schedule.released",
  "subscription_schedule.completed",
  "subscription_schedule.canceled",
  "charge.refunded",
  "charge.dispute.created",
  "customer.tax_id.created",
  "customer.tax_id.updated",
] as const;
type HandledEvent = (typeof HANDLED_EVENTS)[number];

function isHandled(type: string): type is HandledEvent {
  return (HANDLED_EVENTS as readonly string[]).includes(type);
}

/** `svc_apply_founding_partner` result (0021 §15). */
export const ApplyResult = z.object({
  replayed: z.boolean(),
  applied: z.boolean(),
  refund_required: z.boolean(),
  reason: z.string().optional(),
  business_id: z.uuid(),
  subscription_id: z.uuid().nullable().optional(),
  locations: z.number().int().min(1),
  stripe_customer_id: z.string().nullable(),
  stripe_schedule_id: z.string().nullable().optional(),
  year1_start_at: z.string().nullable().optional(),
  year1_end_at: z.string().nullable().optional(),
});

const ClaimResult = z.enum(["claimed", "done", "busy"]);

/**
 * Codes stored in `stripe_events.error` for events finished with 200 that still need a person
 * (module comment, step 5). `[a-z0-9_]` only, so svc_finish_stripe_event keeps them as they are.
 */
export const FINANCE_FLAGS = {
  vatNumberInvalid: "finance_vat_number_invalid",
} as const;
type FinanceFlag = (typeof FINANCE_FLAGS)[keyof typeof FINANCE_FLAGS];

/** `svc_record_refund` result (0021 §15). */
const RefundResult = z.object({ recorded: z.boolean(), reason: z.string().optional() });

function received(): Response {
  return new Response(JSON.stringify({ received: true }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

/**
 * The code stored in `stripe_events.error`: a catalogue code, or the Stripe error type and code
 * folded to `[a-z0-9_]` (svc_finish_stripe_event scrubs anything else to `provider_error`).
 */
export function failureCode(error: unknown): string {
  if (error instanceof ApiError) {
    const cause = error.options.cause;
    if (typeof cause === "string" && /^Stripe[A-Za-z]*Error/.test(cause)) {
      return cause
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
        .replace(/([a-z])([A-Z])/g, "$1_$2")
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .slice(0, 64);
    }
    return error.code;
  }
  return stripeErrorCode(error)
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .slice(0, 64);
}

// ---------- Lookups ----------

const BusinessRow = z.object({ id: z.uuid() });

/** Business for a Stripe object: our metadata first, then the customer id. Null if neither. */
async function resolveBusiness(
  ctx: RequestContext,
  metadata: Stripe.Metadata | null | undefined,
  customer: string | { id: string } | null | undefined,
): Promise<string | null> {
  const fromMeta = metadata?.["business_id"];
  if (typeof fromMeta === "string" && UUID.test(fromMeta)) return fromMeta.toLowerCase();
  const customerId = stripeId(customer);
  if (customerId === null) return null;
  const { data, error } = await serviceClient(ctx)
    .from("businesses")
    .select("id")
    .eq("stripe_customer_id", customerId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = z.array(BusinessRow).safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "businesses shape" });
  return rows.data[0]?.id ?? null;
}

// ---------- checkout.session.completed ----------

async function onCheckoutCompleted(ctx: RequestContext, sessionId: string): Promise<void> {
  const session = await stripeCall((stripe) =>
    stripe.checkout.sessions.retrieve(sessionId, { expand: ["payment_intent"] }),
  );
  const reservationId = session.metadata?.["reservation_id"];
  if (session.mode !== "payment" || typeof reservationId !== "string" || !UUID.test(reservationId)) return; // not ours
  if (session.payment_status !== "paid") return; // async methods: .async_payment_succeeded follows
  if ((session.currency ?? "").toUpperCase() !== PLAN_CURRENCY) {
    throw new ApiError("checkout_amount_mismatch", { cause: "currency" });
  }
  ctx.log.entityId = reservationId;

  const parsed = ApplyResult.safeParse(
    await rpc(serviceClient(ctx), "svc_apply_founding_partner", {
      p_reservation: reservationId,
      p_stripe_session: session.id,
      p_amount_subtotal_minor: session.amount_subtotal,
    }),
  );
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_apply_founding_partner shape" });
  const result = parsed.data;

  const intent = session.payment_intent;
  const intentId = stripeId(intent as string | { id: string } | null);
  if (result.refund_required) {
    if (intentId === null) throw new ApiError("internal_error", { cause: "payment_intent_missing" });
    await stripeCall((stripe) =>
      stripe.refunds.create(
        {
          payment_intent: intentId,
          metadata: {
            business_id: result.business_id,
            reservation_id: reservationId,
            stuco_reason: result.reason ?? "refund_required",
          },
        },
        stripeRequestOptions("fp-refund", reservationId),
      ),
    );
    return;
  }
  if (!result.applied) return;

  // billing-spec-06/07: never a renewal for a closed business; items from current state.
  const renewal = await renewalStateFor(ctx, result.business_id);
  if (renewal === null) return;

  const customer = stripeId(session.customer as string | { id: string } | null) ?? result.stripe_customer_id;
  if (customer === null) throw new ApiError("internal_error", { cause: "stripe_customer_missing" });
  const paymentMethod =
    intent !== null && typeof intent === "object"
      ? stripeId(intent.payment_method as string | { id: string } | null)
      : null;
  if (paymentMethod !== null) {
    await stripeCall((stripe) =>
      stripe.customers.update(
        customer,
        { invoice_settings: { default_payment_method: paymentMethod } },
        stripeRequestOptions("fp-default-pm", reservationId),
      ),
    );
  }

  if (result.stripe_schedule_id || renewal.scheduleId !== null) return; // already created and recorded (replay)
  if (!result.year1_end_at) throw new ApiError("internal_error", { cause: "year1_end_at missing" });

  const prices = await planPrices();
  const scheduleId = await findOrCreateSchedule({
    customer,
    reservationId,
    businessId: result.business_id,
    cityId: session.metadata?.["city_id"] ?? null,
    renewal,
    startDate: unixSeconds(result.year1_end_at),
    paymentMethod,
    prices,
  });
  try {
    await rpc(serviceClient(ctx), "svc_set_fp_schedule", {
      p_business: result.business_id,
      p_stripe_schedule: scheduleId,
    });
  } catch (thrown) {
    // The business closed after renewalStateFor read it (fn_integ #12): never leave a live
    // schedule nobody records, or it would bill a closed business.
    if (!(thrown instanceof ApiError) || thrown.code !== "not_found") throw thrown;
    await stripeCall((stripe) =>
      stripe.subscriptionSchedules.cancel(
        scheduleId,
        { invoice_now: false, prorate: false },
        stripeRequestOptions("fp-schedule-cancel", scheduleId),
      ),
    );
  }
}

const BusinessStateRow = z.object({ deleted_at: z.string().nullable(), loyalty_enabled: z.boolean() });
const FpSubscriptionRow = z.object({
  plan: z.string(),
  status: z.string(),
  extra_locations: z.number().int().min(0),
  stripe_schedule_id: z.string().nullable(),
});
const LIVE_SUBSCRIPTION = new Set(["active", "past_due"]);

interface CurrentRenewal extends RenewalState {
  /** The schedule already recorded on the live FP row, if any. */
  readonly scheduleId: string | null;
}

/**
 * Renewal state of a Founding Partner business from the tables, or null when it must get no
 * renewal schedule: the business is missing or closed, or it has no live FP subscription.
 */
async function renewalStateFor(ctx: RequestContext, businessId: string): Promise<CurrentRenewal | null> {
  const client = serviceClient(ctx);
  const [biz, subs] = await Promise.all([
    client.from("businesses").select("deleted_at, loyalty_enabled").eq("id", businessId).limit(1),
    client
      .from("subscriptions")
      .select("plan, status, extra_locations, stripe_schedule_id")
      .eq("business_id", businessId)
      .eq("plan", "founding_partner")
      .in("status", [...LIVE_SUBSCRIPTION]),
  ]);
  if (biz.error) throw apiErrorFromPostgrest(biz.error);
  if (subs.error) throw apiErrorFromPostgrest(subs.error);
  const bizRows = z.array(BusinessStateRow).safeParse(biz.data);
  const subRows = z.array(FpSubscriptionRow).safeParse(subs.data);
  if (!bizRows.success || !subRows.success)
    throw new ApiError("internal_error", { cause: "renewal state shape" });
  const business = bizRows.data[0];
  const sub = subRows.data.find((r) => r.plan === "founding_partner" && LIVE_SUBSCRIPTION.has(r.status));
  if (business === undefined || business.deleted_at !== null || sub === undefined) return null;
  return {
    extraLocations: sub.extra_locations,
    loyalty: business.loyalty_enabled,
    scheduleId: sub.stripe_schedule_id,
  };
}

interface ScheduleInput {
  readonly customer: string;
  readonly reservationId: string;
  readonly businessId: string;
  readonly cityId: string | null;
  readonly renewal: RenewalState;
  readonly startDate: number;
  readonly paymentMethod: string | null;
  readonly prices: PlanPrices;
}

const LIVE_SCHEDULE = new Set(["not_started", "active"]);

/**
 * The renewal schedule for this reservation: an existing live one carrying the reservation id
 * (a retry more than 24 h later, when Stripe has forgotten the idempotency key), or a new one.
 */
async function findOrCreateSchedule(input: ScheduleInput): Promise<string> {
  const existing = await stripeCall((stripe) =>
    stripe.subscriptionSchedules.list({ customer: input.customer, limit: 100 }),
  );
  const match = existing.data.find(
    (s) => s.metadata?.["reservation_id"] === input.reservationId && LIVE_SCHEDULE.has(s.status),
  );
  if (match !== undefined) return match.id;

  const metadata = stripeMetadata({
    businessId: input.businessId,
    cityId: input.cityId,
    plan: "pro",
    extra: { reservation_id: input.reservationId },
  });
  const schedule = await stripeCall((stripe) =>
    stripe.subscriptionSchedules.create(
      {
        customer: input.customer,
        start_date: input.startDate,
        end_behavior: "release",
        metadata,
        default_settings: {
          collection_method: "charge_automatically",
          automatic_tax: { enabled: true },
          ...(input.paymentMethod === null ? {} : { default_payment_method: input.paymentMethod }),
        },
        phases: [
          {
            items: renewalItems(input.prices, {
              extraLocations: input.renewal.extraLocations,
              loyalty: input.renewal.loyalty,
            }),
            discounts: [{ coupon: FP_COUPON_ID }],
            duration: { interval: "year", interval_count: 1 },
            metadata,
          },
        ],
      },
      stripeRequestOptions("fp-schedule", input.reservationId),
    ),
  );
  return schedule.id;
}

// ---------- Subscriptions ----------

async function discountPct(ctx: RequestContext, subscription: Stripe.Subscription): Promise<number> {
  for (const discount of subscription.discounts) {
    if (typeof discount === "string") continue;
    const coupon = discount.source?.coupon ?? null;
    if (coupon !== null && typeof coupon === "object" && typeof coupon.percent_off === "number") {
      return Math.round(coupon.percent_off);
    }
    if (coupon === FP_COUPON_ID) return (await planSettings(ctx)).fpDiscountPct;
  }
  return 0;
}

/** Re-fetches a subscription and calls svc_sync_subscription (§10.2). */
async function syncSubscription(
  ctx: RequestContext,
  subscriptionId: string,
  override?: { readonly unpaidInvoice: boolean },
): Promise<void> {
  const subscription = await stripeCall((stripe) =>
    stripe.subscriptions.retrieve(subscriptionId, { expand: ["discounts"] }),
  );
  const business = await resolveBusiness(
    ctx,
    subscription.metadata,
    subscription.customer as string | { id: string },
  );
  if (business === null) return; // not a STUCO customer: nothing to sync
  ctx.log.entityId = business;
  const prices = await planPrices();
  const items = subscription.items.data;
  const extra = items
    .filter((i) => i.price.id === prices.proExtra.id)
    .reduce((n, i) => n + (i.quantity ?? 0), 0);
  const starts = items.map((i) => i.current_period_start);
  const ends = items.map((i) => i.current_period_end);
  let status = mapStripeStatus(subscription.status);
  if (override?.unpaidInvoice && status === "active") status = "past_due";

  await rpc(serviceClient(ctx), "svc_sync_subscription", {
    p_business: business,
    p_stripe_subscription: subscription.id,
    p_plan: "pro",
    p_status: status,
    p_loyalty: items.some((i) => i.price.id === prices.loyalty.id),
    p_extra_locations: extra,
    p_discount_pct: await discountPct(ctx, subscription),
    p_period_start: isoFromUnix(starts.length ? Math.min(...starts) : null),
    p_period_end: isoFromUnix(ends.length ? Math.max(...ends) : null),
    p_cancel_at_period_end: subscription.cancel_at_period_end,
    p_schedule: stripeId(subscription.schedule as string | { id: string } | null),
  });
}

function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const details = invoice.parent?.subscription_details;
  return details ? stripeId(details.subscription as string | { id: string }) : null;
}

async function onInvoicePaid(ctx: RequestContext, invoiceId: string): Promise<void> {
  const invoice = await stripeCall((stripe) => stripe.invoices.retrieve(invoiceId));
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (subscriptionId !== null) await syncSubscription(ctx, subscriptionId);
  const business = await resolveBusiness(
    ctx,
    invoice.metadata?.["business_id"] ? invoice.metadata : invoice.parent?.subscription_details?.metadata,
    invoice.customer as string | { id: string } | null,
  );
  if (business === null || invoice.id === undefined) return;
  ctx.log.entityId = business;
  const tax = (invoice.total_taxes ?? []).reduce((n, t) => n + t.amount, 0);
  await rpc(serviceClient(ctx), "svc_upsert_invoice", {
    p_stripe_invoice: invoice.id,
    p_business: business,
    p_stripe_subscription: subscriptionId,
    // invoices.kind (0021 §1 adds 'location_change'): a mid-term extra-location one-off is
    // `location_change`, so finance reconciles it apart from plan payments; Year 1 and renewals
    // are `subscription`.
    p_kind: invoice.metadata?.["stuco_kind"] === "location_change" ? "location_change" : "subscription",
    p_status: invoice.status ?? "paid",
    p_number: invoice.number,
    p_amount_due: invoice.amount_due,
    p_amount_paid: invoice.amount_paid,
    p_tax: tax,
    p_currency: invoice.currency,
    p_hosted_url: invoice.hosted_invoice_url ?? null,
    p_pdf_url: invoice.invoice_pdf ?? null,
    p_period_start: isoFromUnix(invoice.period_start),
    p_period_end: isoFromUnix(invoice.period_end),
    p_issued_at: isoFromUnix(invoice.created),
    p_paid_at: isoFromUnix(invoice.status_transitions.paid_at),
  });

  // money-03: a refund handled before the invoice row existed answered `no_invoice`; record it now.
  if (invoice.amount_paid > 0) {
    const refunded = await invoiceRefundedMinor(invoice.id);
    if (refunded > 0) await recordRefund(ctx, invoice.id, Math.min(refunded, invoice.amount_paid));
  }
}

/** Total Stripe has refunded on an invoice's payments (each charge's cumulative amount_refunded). */
async function invoiceRefundedMinor(invoiceId: string): Promise<number> {
  const payments = await stripeCall((stripe) =>
    stripe.invoicePayments.list({ invoice: invoiceId, limit: 10 }),
  );
  let total = 0;
  for (const payment of payments.data) {
    const intentId = stripeId(payment.payment?.payment_intent as string | { id: string } | null | undefined);
    if (intentId === null) continue;
    const charges = await stripeCall((stripe) =>
      stripe.charges.list({ payment_intent: intentId, limit: 10 }),
    );
    total += charges.data.reduce((n, charge) => n + charge.amount_refunded, 0);
  }
  return total;
}

async function recordRefund(ctx: RequestContext, invoiceId: string, amountRefunded: number): Promise<void> {
  const parsed = RefundResult.safeParse(
    await rpc(serviceClient(ctx), "svc_record_refund", {
      p_stripe_invoice: invoiceId,
      p_amount_refunded_minor: amountRefunded,
    }),
  );
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_record_refund shape" });
}

async function onInvoiceFailed(ctx: RequestContext, invoiceId: string): Promise<void> {
  const invoice = await stripeCall((stripe) => stripe.invoices.retrieve(invoiceId));
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (subscriptionId === null) return; // one-off invoices (location_change) were flagged at the time
  await syncSubscription(ctx, subscriptionId, { unpaidInvoice: invoice.status !== "paid" });
}

// ---------- Schedules, refunds ----------

const SCHEDULE_STATUSES = new Set(["not_started", "active", "completed", "released", "canceled"]);

async function onScheduleChanged(ctx: RequestContext, scheduleId: string): Promise<void> {
  const schedule = await stripeCall((stripe) => stripe.subscriptionSchedules.retrieve(scheduleId));
  if (!SCHEDULE_STATUSES.has(schedule.status)) return;
  const business = await resolveBusiness(
    ctx,
    schedule.metadata,
    schedule.customer as string | { id: string },
  );
  if (business === null) return;
  ctx.log.entityId = business;
  await rpc(serviceClient(ctx), "svc_sync_fp_schedule", {
    p_business: business,
    p_stripe_schedule: schedule.id,
    p_status: schedule.status,
  });
}

async function onChargeRefunded(ctx: RequestContext, chargeId: string): Promise<void> {
  const charge = await stripeCall((stripe) => stripe.charges.retrieve(chargeId));
  const intentId = stripeId(charge.payment_intent as string | { id: string } | null);
  if (intentId === null) return; // no invoice can match: `no_invoice`
  const payments = await stripeCall((stripe) =>
    stripe.invoicePayments.list({ payment: { type: "payment_intent", payment_intent: intentId }, limit: 1 }),
  );
  const invoiceId = stripeId(payments.data[0]?.invoice as string | { id: string } | undefined);
  if (invoiceId === null) return; // no Stripe invoice: nothing to record, answered 200
  // An invoice not stored yet answers `no_invoice` (200); invoice.paid records the refund then.
  await recordRefund(ctx, invoiceId, charge.amount_refunded);
}

// ---------- Finance flags: disputes, VAT numbers ----------

/** `svc_flag_dispute` result (0021 §20A). */
const DisputeResult = z.object({ flagged: z.boolean(), replayed: z.boolean() });

/** `svc_set_business_vat` result (0021 §20A). */
const VatResult = z.object({
  matched: z.boolean(),
  changed: z.boolean(),
  business_id: z.uuid().optional(),
});

/** Stripe tax id types that are VAT numbers (the only ones stored on the business). */
const VAT_TAX_ID_TYPES = new Set(["gb_vat", "eu_vat"]);

async function flagDispute(
  ctx: RequestContext,
  charge: string,
  business: string | null,
  amountMinor: number,
  reason: string,
): Promise<void> {
  const parsed = DisputeResult.safeParse(
    await rpc(serviceClient(ctx), "svc_flag_dispute", {
      p_charge: charge,
      p_business: business,
      p_amount_minor: amountMinor,
      p_reason: reason,
    }),
  );
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_flag_dispute shape" });
  if (parsed.data.replayed) ctx.log.replayed = true;
}

async function onDisputeCreated(ctx: RequestContext, disputeId: string): Promise<null> {
  const dispute = await stripeCall((stripe) => stripe.disputes.retrieve(disputeId, { expand: ["charge"] }));
  const charge = typeof dispute.charge === "object" ? dispute.charge : null;
  const chargeId = stripeId(dispute.charge as string | { id: string } | null);
  if (chargeId === null) throw new ApiError("validation_failed", { cause: "dispute charge" });
  const business = await resolveBusiness(
    ctx,
    charge?.metadata,
    charge?.customer as string | { id: string } | null | undefined,
  );
  if (business !== null) ctx.log.entityId = business;
  const reason = typeof dispute.reason === "string" ? dispute.reason : "unknown";
  try {
    await flagDispute(ctx, chargeId, business, dispute.amount, reason);
  } catch (thrown) {
    // Our metadata named a business SQL does not have: still flag the dispute, without one.
    if (business === null || !(thrown instanceof ApiError) || thrown.code !== "not_found") throw thrown;
    await flagDispute(ctx, chargeId, null, dispute.amount, reason);
  }
  return null;
}

async function onTaxIdChanged(ctx: RequestContext, taxIdId: string): Promise<FinanceFlag | null> {
  const taxId = await stripeCall((stripe) => stripe.taxIds.retrieve(taxIdId));
  if (!VAT_TAX_ID_TYPES.has(String(taxId.type))) return null; // not a VAT number
  const customer =
    stripeId(taxId.customer as string | { id: string } | null) ??
    stripeId(taxId.owner?.customer as string | { id: string } | undefined);
  if (customer === null) return null; // not a customer's tax id (an account's own)
  let raw: unknown;
  try {
    raw = await rpc(serviceClient(ctx), "svc_set_business_vat", {
      p_stripe_customer: customer,
      p_vat_number: taxId.value,
    });
  } catch (thrown) {
    if (thrown instanceof ApiError && thrown.code === "validation_failed") {
      return FINANCE_FLAGS.vatNumberInvalid;
    }
    throw thrown;
  }
  const parsed = VatResult.safeParse(raw);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_set_business_vat shape" });
  if (parsed.data.business_id !== undefined) ctx.log.entityId = parsed.data.business_id;
  return null; // no match: not a STUCO business customer
}

// ---------- Dispatch ----------

function objectId(event: Stripe.Event): string {
  const id = (event.data.object as { id?: unknown }).id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_]{1,255}$/.test(id)) {
    throw new ApiError("validation_failed", { cause: "event object id" });
  }
  return id;
}

/** Processes one event; resolves to a finance flag when it needs a person, else null. */
async function processEvent(
  ctx: RequestContext,
  type: HandledEvent,
  event: Stripe.Event,
): Promise<FinanceFlag | null> {
  const id = objectId(event);
  switch (type) {
    case "charge.dispute.created":
      return onDisputeCreated(ctx, id);
    case "customer.tax_id.created":
    case "customer.tax_id.updated":
      return onTaxIdChanged(ctx, id);
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      await onCheckoutCompleted(ctx, id);
      return null;
    case "invoice.paid":
      await onInvoicePaid(ctx, id);
      return null;
    case "invoice.payment_failed":
      await onInvoiceFailed(ctx, id);
      return null;
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(ctx, id);
      return null;
    case "subscription_schedule.updated":
    case "subscription_schedule.released":
    case "subscription_schedule.completed":
    case "subscription_schedule.canceled":
      await onScheduleChanged(ctx, id);
      return null;
    case "charge.refunded":
      await onChargeRefunded(ctx, id);
      return null;
  }
}

export const handler: Handler = async (ctx) => {
  // 1. Signature on the raw text, before anything parses it or touches the database.
  const raw = await readBodyText(ctx, STRIPE_WEBHOOK_MAX_BYTES);
  const event = await verifyStripeWebhook(raw, ctx.req.headers.get("Stripe-Signature"));
  ctx.log.userType = "service";

  // 2. Not ours to handle: acknowledge without a write.
  if (!isHandled(event.type)) return received();

  // 3. Claim.
  const claim = ClaimResult.safeParse(
    await rpc(serviceClient(ctx), "svc_claim_stripe_event", { p_event_id: event.id, p_type: event.type }),
  );
  if (!claim.success) throw new ApiError("internal_error", { cause: "svc_claim_stripe_event shape" });
  if (claim.data === "done") {
    ctx.log.replayed = true;
    return received();
  }
  if (claim.data === "busy") throw new ApiError("conflict");

  // 4–5. Process, then finish with a scrubbed code on failure.
  let flag: FinanceFlag | null;
  try {
    flag = await processEvent(ctx, event.type, event);
  } catch (thrown) {
    const error = toApiError(thrown);
    try {
      await rpc(serviceClient(ctx), "svc_finish_stripe_event", {
        p_id: event.id,
        p_error: failureCode(thrown),
      });
    } catch {
      // The claim expires after 5 minutes, so the retry can still take it.
    }
    throw isServerError(error) ? error : new ApiError("internal_error", { cause: error.code });
  }
  await rpc(serviceClient(ctx), "svc_finish_stripe_event", { p_id: event.id, p_error: flag });
  return received();
};
