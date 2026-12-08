// Billing helpers shared by the billing Edge Functions, and the internal `billing-sync` module
// (API Part 3 §10.0, §10.4 "billing-sync"; decisions B and C; D28, D31; BP-106, BP-100).
//
// Two parts:
//
// 1. Plan prices and the renewal schedule (used by stripe-checkout, stripe-webhook,
//    billing-loyalty-toggle and billing-sync):
//    - Prices are looked up in Stripe by `lookup_key` (§10.0: "Code never hard-codes price
//      IDs"), cached for 10 minutes per worker.
//    - Amounts come from `public.settings` (`plan.*`), read with the service client. A missing
//      row falls back to the seeded value, exactly like `private.setting_num(key, default)`.
//      The server computes every amount; the client only shows it (CLAUDE.md rule 1).
//    - The renewal schedule's items are always rebuilt from state: Pro first × 1, Pro extra ×
//      (locations − 1), Loyalty when on (§10.3 "Safety net"). updateRenewalSchedule() changes
//      Stripe only when the items differ, so every caller can run twice safely.
//
// 2. syncBranchBilling(): what `branch-create` (and later `branch-set-status`) calls after a
//    location is added (§10.4 billing-sync table):
//    - Reads `svc_branch_billing_quote(branch)` (0021 §10), which decides the action and amount.
//    - A closed business (`deleted_at` set) is never billed: the quote answers `none` with
//      `reason: business_closed` (fn_integ #9), and a last `deleted_at` read just before any
//      Stripe write covers a close that lands between the quote and the charge
//      (svc_close_business leaves the subscription row `active`). In that case the claim the
//      quote opened is settled with `svc_set_branch_billing(branch, false, null, 'cancelled')`
//      (no location counted, branch no longer flagged; Stage F review money-07).
//    - Invoices for the one-off charge are recorded by stripe-webhook with
//      `invoices.kind = 'location_change'` (0021 §1, fn_integ #15).
//    - `fp_year1_charge`: a one-off pro-rata invoice for THIS location only (Stripe metadata
//      `stuco_kind = location_change`), then the renewal schedule's extra-location quantity is
//      raised (never lowered: a slower, older request cannot undo a newer one).
//      Since the 0021 integration amendments (fn_integ #9) the quote prices exactly one location,
//      for this branch, and claims the charge in `private.branch_billing_charges` under the branch
//      row lock: a branch already paid, or with a charge in progress, is quoted `none` with a
//      `reason`, and open claims of other branches are not counted again, so concurrent
//      branch-creates are each charged for their own location exactly once. The claim keeps the
//      branch `billing_pending` until `svc_set_branch_billing` settles it, so a crash between the
//      Stripe charge and the record shows in the admin queue and is never charged twice.
//      The paid count sent with the record (the quote's `paid_locations`) is only a floor: SQL adds
//      exactly one paid extra location per settled FP charge, so two concurrent records both count.
//    - `subscription_quantity` (Pro, P1b in practice): the extra-location quantity is raised
//      with `proration_behavior: 'always_invoice'` (D31).
//    - Success → `svc_set_branch_billing(branch, false, extra, 'paid')`. Any failure flags the
//      branch `billing_pending` for the admin queue, with an explicit outcome (Stage F review
//      correctness-1, security-billing-01/02), because only `failed` lets SQL charge it again:
//        · `paid`: Stripe took the money but the renewal edit or the first record failed: the
//          paid count is still recorded (the fallback after a failed record says `paid` too);
//        · `failed`: Stripe definitely took nothing: no quote, no saved customer, a failure
//          before payment was attempted, a declined card at payment, or a Pro quantity change
//          (re-checked against Stripe's own quantity, so a retry can never charge twice);
//        · `unknown`: FP payment was attempted and the result is unclear (timeout, connection
//          drop, 5xx, an invoice left unpaid): the claim stays open (`charge_in_progress`), so
//          nothing re-charges it after the 24 h Stripe idempotency window; an admin settles it.
//      It NEVER throws: the branch already
//      exists, and a Stripe outage must never block a business (§10.4) or turn a created
//      branch into a retried, duplicated one.
//    - Every Stripe write carries a deterministic idempotency key on the branch id, so a
//      retried request can never charge the same location twice (integrations.md; Stage F
//      security correction 5.2).

import { z } from "zod";
import { SETTINGS } from "@stuco/core/constants/settings.ts";
import type { RequestContext } from "./context.ts";
import { rpc, serviceClient } from "./db.ts";
import { stucoEnv } from "./env.ts";
import { ApiError, apiErrorFromPostgrest } from "./errors.ts";
import { type Stripe, stripeCall, stripeRequestOptions } from "./stripe.ts";

// ---------- Prices and settings ----------

/** Stripe price lookup keys (§10.0). */
export const PRICE_KEYS = {
  fpFirst: "fp_first_location_gbp_year",
  fpExtra: "fp_extra_location_gbp_year",
  proFirst: "pro_first_location_gbp_year",
  proExtra: "pro_extra_location_gbp_year",
  loyalty: "loyalty_gbp_year",
} as const;

export type PriceKey = keyof typeof PRICE_KEYS;

/** The lifetime Founding Partner coupon (§10.0, D30). */
export const FP_COUPON_ID = "fp_lifetime_30";

/** Plan currency (§10.0: UK prices). Stripe uses lower case, Postgres upper case. */
export const PLAN_CURRENCY = "GBP";

export const PRICE_CACHE_TTL_MS = 10 * 60_000;

export interface PlanPrice {
  readonly id: string;
  readonly lookupKey: string;
  readonly unitAmount: number | null;
  readonly currency: string;
  readonly type: string;
}

export type PlanPrices = Readonly<Record<PriceKey, PlanPrice>>;

let priceCache: { at: number; prices: PlanPrices } | null = null;

/** Test hook: forget the cached prices. */
export function resetBillingPriceCache(): void {
  priceCache = null;
}

/**
 * All plan prices by lookup key, cached for 10 minutes. A lookup key with no active price is a
 * configuration error (500), never a guess.
 */
export async function planPrices(now = Date.now()): Promise<PlanPrices> {
  if (priceCache !== null && now - priceCache.at < PRICE_CACHE_TTL_MS) return priceCache.prices;
  const list = await stripeCall((stripe) =>
    stripe.prices.list({ lookup_keys: Object.values(PRICE_KEYS), active: true, limit: 20 }),
  );
  const byKey = new Map<string, PlanPrice>();
  for (const price of list.data) {
    if (price.lookup_key === null) continue;
    byKey.set(price.lookup_key, {
      id: price.id,
      lookupKey: price.lookup_key,
      unitAmount: price.unit_amount,
      currency: price.currency.toUpperCase(),
      type: price.type,
    });
  }
  const entries = Object.entries(PRICE_KEYS).map(([name, key]) => {
    const price = byKey.get(key);
    if (price === undefined) throw new ApiError("internal_error", { cause: "stripe_price_missing" });
    return [name, price] as const;
  });
  const prices = Object.fromEntries(entries) as Record<PriceKey, PlanPrice>;
  priceCache = { at: Date.now(), prices };
  return prices;
}

/** The `public.settings` keys billing reads. */
const PLAN_SETTING_KEYS = {
  fpFirst: "plan.fp_first_location_minor",
  fpExtra: "plan.fp_extra_location_minor",
  proFirst: "plan.pro_first_location_minor",
  proExtra: "plan.pro_extra_location_minor",
  loyalty: "plan.loyalty_minor",
  fpDiscountPct: "plan.fp_lifetime_discount_pct",
} as const satisfies Record<string, keyof typeof SETTINGS>;

export type PlanSettings = Readonly<Record<keyof typeof PLAN_SETTING_KEYS, number>>;

const SettingRow = z.object({ key: z.string(), value: z.unknown() });

/** Plan amounts (minor units) and the FP discount from `public.settings`. */
export async function planSettings(ctx: RequestContext): Promise<PlanSettings> {
  const keys = Object.values(PLAN_SETTING_KEYS);
  const { data, error } = await serviceClient(ctx).from("settings").select("key, value").in("key", keys);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = z.array(SettingRow).safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "settings shape" });
  const live = new Map(rows.data.map((row) => [row.key, row.value]));
  const entries = Object.entries(PLAN_SETTING_KEYS).map(([name, key]) => {
    const value = live.has(key) ? live.get(key) : SETTINGS[key].seed;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new ApiError("internal_error", { cause: "plan setting value" });
    }
    return [name, value] as const;
  });
  return Object.fromEntries(entries) as Record<keyof typeof PLAN_SETTING_KEYS, number>;
}

/** Founding Partner Year 1 price: first location + extra × (locations − 1) (D28; svc_apply_founding_partner). */
export function fpYear1AmountMinor(settings: PlanSettings, locations: number): number {
  return settings.fpFirst + settings.fpExtra * Math.max(locations - 1, 0);
}

/**
 * Yearly renewal price after the discount: Pro first + Pro extra × extra + Loyalty, less
 * `discountPct` (e.g. Pro with Loyalty at 30% off = £139.30, Part 3 §10.3).
 */
export function renewalAmountMinor(
  settings: PlanSettings,
  extraLocations: number,
  loyalty: boolean,
  discountPct: number,
): number {
  const gross =
    settings.proFirst + settings.proExtra * Math.max(extraLocations, 0) + (loyalty ? settings.loyalty : 0);
  return Math.round((gross * (100 - Math.min(Math.max(discountPct, 0), 100))) / 100);
}

/**
 * The Stripe price must charge exactly what the server says (rule 1): a drifted price would
 * make `svc_apply_founding_partner` refuse the payment as `checkout_amount_mismatch`.
 */
export function assertPriceAmount(
  price: PlanPrice,
  expectedMinor: number,
  type: "one_time" | "recurring",
): void {
  if (price.unitAmount !== expectedMinor || price.currency !== PLAN_CURRENCY || price.type !== type) {
    throw new ApiError("internal_error", { cause: "stripe_price_drift" });
  }
}

/** Metadata on every Stripe object we create (§10.0). Opaque ids only, never personal data. */
export function stripeMetadata(fields: {
  readonly businessId: string;
  readonly cityId?: string | null;
  readonly plan: "founding_partner" | "pro";
  readonly extra?: Readonly<Record<string, string>>;
}): Record<string, string> {
  return {
    business_id: fields.businessId,
    ...(fields.cityId ? { city_id: fields.cityId } : {}),
    env: stucoEnv(),
    stuco_plan: fields.plan,
    ...(fields.extra ?? {}),
  };
}

/** Unix seconds from an ISO timestamp. */
export function unixSeconds(iso: string): number {
  return Math.floor(new Date(iso).getTime() / 1000);
}

/** ISO timestamp from Unix seconds (null stays null). */
export function isoFromUnix(seconds: number | null | undefined): string | null {
  return typeof seconds === "number" && Number.isFinite(seconds)
    ? new Date(seconds * 1000).toISOString()
    : null;
}

/** The id of a Stripe expandable field. */
export function stripeId(value: string | { id: string } | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : value.id;
}

// ---------- Renewal schedule items ----------

export interface RenewalState {
  readonly extraLocations: number;
  readonly loyalty: boolean;
}

/** Renewal items rebuilt from state (§10.3): Pro first, Pro extra × extra, Loyalty when on. */
export function renewalItems(prices: PlanPrices, state: RenewalState): { price: string; quantity: number }[] {
  return [
    { price: prices.proFirst.id, quantity: 1 },
    ...(state.extraLocations > 0 ? [{ price: prices.proExtra.id, quantity: state.extraLocations }] : []),
    ...(state.loyalty ? [{ price: prices.loyalty.id, quantity: 1 }] : []),
  ];
}

function itemsKey(items: readonly { price: string; quantity: number }[]): string {
  return items
    .filter((item) => item.quantity > 0)
    .map((item) => `${item.price}×${item.quantity}`)
    .sort()
    .join(",");
}

/** The phases a schedule edit may change: those that have not ended yet. */
function openPhases(
  schedule: Stripe.SubscriptionSchedule,
  nowS: number,
): Stripe.SubscriptionSchedule.Phase[] {
  return schedule.phases.filter((phase) => phase.end_date > nowS);
}

function phaseItems(phase: Stripe.SubscriptionSchedule.Phase): { price: string; quantity: number }[] {
  return phase.items.flatMap((item) => {
    const price = stripeId(item.price as string | { id: string });
    return price === null ? [] : [{ price, quantity: item.quantity ?? 1 }];
  });
}

/** The renewal state recorded on a schedule's first open phase (null when none is open). */
export function scheduleState(
  schedule: Stripe.SubscriptionSchedule,
  prices: PlanPrices,
  nowS = Math.floor(Date.now() / 1000),
): RenewalState | null {
  const phase = openPhases(schedule, nowS)[0];
  if (phase === undefined) return null;
  const items = phaseItems(phase);
  return {
    extraLocations: items.filter((i) => i.price === prices.proExtra.id).reduce((n, i) => n + i.quantity, 0),
    loyalty: items.some((i) => i.price === prices.loyalty.id),
  };
}

/** Schedule statuses that can still be edited (a renewal that has not started). */
const EDITABLE_SCHEDULE = new Set(["not_started"]);

export interface ScheduleUpdateResult {
  /** True when Stripe was updated; false when the items already matched or nothing was open. */
  readonly changed: boolean;
  /** The renewal state Stripe held before this call; null when the schedule was not editable. */
  readonly before: RenewalState | null;
}

/**
 * Rebuilds the renewal items of a not-yet-started schedule from `desired` (a function of the
 * schedule's current state, so callers change only what they own). Only open phases are
 * rebuilt; dates, discounts and metadata are passed back unchanged (Stripe resets omitted phase
 * fields). `proration_behavior: 'none'`: the renewal has not started, so nothing is billed now.
 * The key parts must identify this exact change (a branch id, or a hash of the request's
 * Idempotency-Key) so a retry replays it and a later, different change is never swallowed.
 */
export async function updateRenewalSchedule(
  scheduleId: string,
  prices: PlanPrices,
  desired: (current: RenewalState) => RenewalState,
  keyPurpose: string,
  ...keyParts: string[]
): Promise<ScheduleUpdateResult> {
  const nowS = Math.floor(Date.now() / 1000);
  const schedule = await stripeCall((stripe) => stripe.subscriptionSchedules.retrieve(scheduleId));
  if (!EDITABLE_SCHEDULE.has(schedule.status)) return { changed: false, before: null };
  const current = scheduleState(schedule, prices, nowS);
  if (current === null) return { changed: false, before: null };
  const target = renewalItems(prices, desired(current));

  const open = new Set(openPhases(schedule, nowS));
  if ([...open].every((phase) => itemsKey(phaseItems(phase)) === itemsKey(target))) {
    return { changed: false, before: current };
  }

  const phases: Stripe.SubscriptionScheduleUpdateParams.Phase[] = schedule.phases.map((phase) => ({
    items: open.has(phase) ? target : phaseItems(phase),
    start_date: phase.start_date,
    end_date: phase.end_date,
    discounts: phase.discounts.flatMap((d): Stripe.SubscriptionScheduleUpdateParams.Phase.Discount[] => {
      const coupon = stripeId(d.coupon as string | { id: string } | null);
      const discount = stripeId(d.discount as string | { id: string } | null);
      const promotion = stripeId(d.promotion_code as string | { id: string } | null);
      if (coupon !== null) return [{ coupon }];
      if (discount !== null) return [{ discount }];
      if (promotion !== null) return [{ promotion_code: promotion }];
      return [];
    }),
    ...(phase.metadata ? { metadata: phase.metadata } : {}),
  }));
  await stripeCall((stripe) =>
    stripe.subscriptionSchedules.update(
      scheduleId,
      { phases, proration_behavior: "none" },
      stripeRequestOptions(keyPurpose, scheduleId, ...keyParts),
    ),
  );
  return { changed: true, before: current };
}

// ---------- Stripe subscription status ----------

/** Our `subscription_status` values (0002 enum). */
export type SubscriptionStatus = "active" | "past_due" | "cancelled";

/**
 * Stripe status → our `subscription_status`, used by stripe-webhook (writes) and cron-dispatch
 * reconcile (compares), so the two can never disagree: only `canceled` and `incomplete_expired`
 * are cancelled; `past_due`, `unpaid`, `incomplete`, `paused` (and any status Stripe adds later)
 * are past_due.
 */
export function mapStripeStatus(status: string): SubscriptionStatus {
  switch (status) {
    case "active":
    case "trialing":
      return "active";
    case "canceled":
    case "incomplete_expired":
      return "cancelled";
    default:
      return "past_due"; // past_due, unpaid, incomplete, paused
  }
}

// ---------- billing-sync: a location was added ----------

/** `svc_branch_billing_quote(p_branch)` result (0021 §10). */
export const BranchBillingQuote = z.object({
  business_id: z.uuid(),
  branch_id: z.uuid(),
  plan: z.enum(["free", "founding_partner", "pro"]),
  action: z.enum(["none", "fp_year1_charge", "subscription_quantity"]),
  /** Why the action is `none` when a charge was otherwise due (fn_integ #9). */
  reason: z.enum(["already_paid", "charge_in_progress", "business_closed"]).nullable().optional(),
  amount_minor: z.number().int().min(0),
  currency: z.string().length(3),
  locations: z.number().int().min(0),
  paid_locations: z.number().int().min(0),
  extra_locations_required: z.number().int().min(0),
  stripe_customer_id: z.string().nullable(),
  stripe_subscription_id: z.string().nullable(),
  stripe_schedule_id: z.string().nullable(),
  subscription_id: z.uuid().nullable(),
  year1_start_at: z.string().nullable(),
  year1_end_at: z.string().nullable(),
});
export type BranchBillingQuote = z.output<typeof BranchBillingQuote>;

export interface BranchBillingResult {
  /** True when the Stripe update failed and the branch is flagged for the admin queue. */
  readonly billing_pending: boolean;
  /** What was done: the quote's action, `business_closed` (never billed) or `unknown` (no quote). */
  readonly action: BranchBillingQuote["action"] | "business_closed" | "unknown";
  /** One-off amount charged now for this location (FP Year 1), in minor units; 0 otherwise. */
  readonly amount_minor: number;
}

const FP_LOCATION_DESCRIPTION = "Founding Partner: extra location for the rest of Year 1";

/**
 * The pro-rata price of the ONE location an `fp_year1_charge` quote is for. Since fn_integ #9 the
 * quote's `amount_minor` is already that price (0021 svc_branch_billing_quote); anything but a
 * whole, non-negative amount is a contract break (500, so the branch is flagged, never guessed).
 */
export function oneLocationAmountMinor(quote: BranchBillingQuote): number {
  if (!Number.isInteger(quote.amount_minor) || quote.amount_minor < 0) {
    throw new ApiError("internal_error", { cause: "svc_branch_billing_quote amount" });
  }
  return quote.amount_minor;
}

/** How far an FP Year 1 charge got: set just before `invoices.pay`, the only call that takes money. */
interface ChargeProgress {
  payAttempted: boolean;
}

/** True only for a definite refusal of the payment by Stripe (a declined card), never a timeout. */
function definitelyDeclined(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.code !== "stripe_error") return false;
  const cause = error.options.cause;
  return typeof cause === "string" && cause.startsWith("StripeCardError");
}

/** One-off pro-rata charge for this one extra location in FP Year 1 (B2, D31). */
async function chargeFpYear1Location(
  quote: BranchBillingQuote,
  amountMinor: number,
  progress: ChargeProgress,
): Promise<void> {
  const customer = quote.stripe_customer_id;
  if (customer === null) throw new ApiError("internal_error", { cause: "stripe_customer_missing" });
  const currency = quote.currency.toLowerCase();
  const metadata = stripeMetadata({
    businessId: quote.business_id,
    plan: "founding_partner",
    extra: { branch_id: quote.branch_id, stuco_kind: "location_change" },
  });
  const branch = quote.branch_id;
  const invoice = await stripeCall((stripe) =>
    stripe.invoices.create(
      {
        customer,
        currency,
        collection_method: "charge_automatically",
        auto_advance: false,
        pending_invoice_items_behavior: "exclude",
        automatic_tax: { enabled: true },
        description: FP_LOCATION_DESCRIPTION,
        metadata,
      },
      stripeRequestOptions("loc-invoice", branch),
    ),
  );
  const invoiceId = invoice.id;
  if (invoiceId === undefined) throw new ApiError("internal_error", { cause: "stripe_invoice_id" });
  await stripeCall((stripe) =>
    stripe.invoiceItems.create(
      {
        customer,
        invoice: invoiceId,
        amount: amountMinor,
        currency,
        description: FP_LOCATION_DESCRIPTION,
        metadata,
      },
      stripeRequestOptions("loc-item", branch),
    ),
  );
  if (invoice.status === "draft") {
    await stripeCall((stripe) =>
      stripe.invoices.finalizeInvoice(
        invoiceId,
        { auto_advance: false },
        stripeRequestOptions("loc-finalize", branch),
      ),
    );
  }
  progress.payAttempted = true;
  const paid = await stripeCall((stripe) =>
    stripe.invoices.pay(invoiceId, {}, stripeRequestOptions("loc-pay", branch)),
  );
  if (paid.status !== "paid") throw new ApiError("stripe_error", { cause: "location_invoice_unpaid" });
}

/** Pro (or a renewed FP business): raise the extra-location quantity, billed now (D31). */
async function raiseSubscriptionQuantity(quote: BranchBillingQuote, prices: PlanPrices): Promise<void> {
  const subscriptionId = quote.stripe_subscription_id;
  if (subscriptionId === null) throw new ApiError("internal_error", { cause: "stripe_subscription_missing" });
  const subscription = await stripeCall((stripe) => stripe.subscriptions.retrieve(subscriptionId));
  const extraItem = subscription.items.data.find((item) => item.price.id === prices.proExtra.id);
  const quantity = quote.extra_locations_required;
  if (extraItem !== undefined) {
    if ((extraItem.quantity ?? 0) >= quantity) return;
    await stripeCall((stripe) =>
      stripe.subscriptionItems.update(
        extraItem.id,
        { quantity, proration_behavior: "always_invoice" },
        stripeRequestOptions("loc-sub-item", quote.branch_id),
      ),
    );
    return;
  }
  if (quantity === 0) return;
  await stripeCall((stripe) =>
    stripe.subscriptionItems.create(
      {
        subscription: subscriptionId,
        price: prices.proExtra.id,
        quantity,
        proration_behavior: "always_invoice",
      },
      stripeRequestOptions("loc-sub-item", quote.branch_id),
    ),
  );
}

const BusinessOpenRow = z.object({ deleted_at: z.string().nullable() });

/** True when the business exists and is not closed (read with the service client). */
async function businessOpen(ctx: RequestContext, businessId: string): Promise<boolean> {
  const { data, error } = await serviceClient(ctx)
    .from("businesses")
    .select("deleted_at")
    .eq("id", businessId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = z.array(BusinessOpenRow).safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "businesses shape" });
  const row = rows.data[0];
  return row !== undefined && row.deleted_at === null;
}

/** What Stripe did with the charge, as `svc_set_branch_billing` records it (0021 §10). */
type ChargeOutcome = "paid" | "failed" | "unknown" | "cancelled";

async function setBranchBilling(
  ctx: RequestContext,
  branchId: string,
  pending: boolean,
  extraLocations: number | null,
  outcome: ChargeOutcome,
): Promise<boolean> {
  try {
    await rpc(serviceClient(ctx), "svc_set_branch_billing", {
      p_branch: branchId,
      p_pending: pending,
      p_extra_locations: extraLocations,
      p_outcome: outcome,
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * billing-sync for a location that was just added (see the module comment). Never throws.
 * `billing_pending` is true whenever the Stripe side could not be completed and recorded.
 */
export async function syncBranchBilling(ctx: RequestContext, branchId: string): Promise<BranchBillingResult> {
  let quote: BranchBillingQuote;
  let open: boolean;
  try {
    const parsed = BranchBillingQuote.safeParse(
      await rpc(serviceClient(ctx), "svc_branch_billing_quote", { p_branch: branchId }),
    );
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_branch_billing_quote shape" });
    quote = parsed.data;
    open = quote.action === "none" ? true : await businessOpen(ctx, quote.business_id);
  } catch {
    await setBranchBilling(ctx, branchId, true, null, "failed"); // no Stripe call was made
    return { billing_pending: true, action: "unknown", amount_minor: 0 };
  }

  if (quote.reason === "business_closed") {
    return { billing_pending: false, action: "business_closed", amount_minor: 0 };
  }
  // A charge already in progress keeps the branch flagged in the database (0021 §10); say so.
  if (quote.action === "none") {
    return { billing_pending: quote.reason === "charge_in_progress", action: "none", amount_minor: 0 };
  }
  if (!open) {
    // Closed between the quote and the charge: settle the claim the quote opened without
    // counting a location, so the branch is not left flagged with a claim nothing settles
    // (Stage F review money-07). If even that fails, the admin queue shows it.
    const settled = await setBranchBilling(ctx, branchId, false, null, "cancelled");
    return { billing_pending: !settled, action: "business_closed", amount_minor: 0 };
  }

  const fp = quote.action === "fp_year1_charge";
  // FP Year 1: this location only, and the paid extra count the quote read plus this one.
  // Pro: Stripe's item quantity is the record (svc_sync_subscription overwrites it anyway).
  const paidExtra = fp ? quote.paid_locations : quote.extra_locations_required;
  let charged = false;
  let amount = 0;
  const progress: ChargeProgress = { payAttempted: false };
  try {
    const prices = await planPrices();
    if (fp) {
      amount = oneLocationAmountMinor(quote);
      if (amount > 0) await chargeFpYear1Location(quote, amount, progress);
      charged = true;
      const scheduleId = quote.stripe_schedule_id;
      if (scheduleId !== null) {
        await updateRenewalSchedule(
          scheduleId,
          prices,
          (current) => ({
            ...current,
            extraLocations: Math.max(current.extraLocations, quote.extra_locations_required),
          }),
          "loc-schedule",
          quote.branch_id,
        );
      }
    } else {
      await raiseSubscriptionQuantity(quote, prices);
      charged = true;
    }
  } catch (error) {
    if (charged) {
      // Charged but the renewal edit failed: record the paid count, still flag for the admin
      // queue (billing_phase_sync rebuilds the schedule before renewal anyway, §10.3).
      await setBranchBilling(ctx, branchId, true, paidExtra, "paid");
      return { billing_pending: true, action: quote.action, amount_minor: amount };
    }
    // Payment attempted with an unclear result: leave the claim open, never 'failed' (which
    // would let a later quote charge again once Stripe's 24 h idempotency window has passed).
    const unclear = progress.payAttempted && !definitelyDeclined(error);
    await setBranchBilling(ctx, branchId, true, null, unclear ? "unknown" : "failed");
    return { billing_pending: true, action: quote.action, amount_minor: 0 };
  }

  // The charge went through: even the fallback record says so, so the paid location is counted
  // and the claim can never be re-charged (Stage F review correctness-1, security-billing-01).
  const recorded = await setBranchBilling(ctx, branchId, false, paidExtra, "paid");
  if (!recorded) await setBranchBilling(ctx, branchId, true, paidExtra, "paid");
  return { billing_pending: !recorded, action: quote.action, amount_minor: amount };
}
