// `cron-dispatch` job `billing_reconcile` (API Appendix A1; Part 3 §10.3 "Monthly
// reconciliation", nightly; risks.md "Stripe schedule complexity"; QA test plan 3 G5, SC-12;
// OQ-GAP-05). PRQ: INF-27.
//
// Caller: `private.job_billing_reconcile` (`stuco_billing_reconcile`, 02:40 UTC) while any
// subscription is active or past due.
//
// Compares Stripe with the database and writes every difference to `audit_log` (action
// `billing.reconcile_mismatch`, actor `system`) for the admin queue. It NEVER fixes anything
// (§10.3: "Differences are written to the admin queue, not fixed automatically"). Read-only on
// Stripe, so no Stripe idempotency keys are needed.
//
// Per live subscription row (`subscriptions.status in (active, past_due)`):
//   - Database consistency: `subscriptions.plan` vs `businesses.plan`, `subscriptions.loyalty`
//     vs `businesses.loyalty_enabled`, `extra_locations` vs active + pending branches − 1, and a
//     live subscription on a deleted business.
//   - Stripe subscription (Pro): status, Pro items present (→ plan `pro`), the Loyalty item vs
//     `loyalty_enabled`, the extra-location quantity vs `extra_locations`, and
//     `metadata.business_id`. Prices are identified by `lookup_key` (§10.0), never by id.
//   - Founding Partner Year 1 (no Stripe subscription): the renewal Subscription Schedule must
//     exist (flows: "a paid Founding Partner with no schedule"), be `not_started` or `active`,
//     start on `year1_end_at` (± 1 day), and carry the same Loyalty and extra-location items.
// Then, globally: Stripe subscriptions that are active or past due but unknown to the database,
// and businesses on a paid plan with no live subscription row.
// Businesses with `plan_exception = true` (an admin-granted plan, Appendix A6) are skipped.
//
// Counters: `processed` = rows compared, `failed` = rows (or Stripe list pages) Stripe could not
// answer for, `skipped` = plan exceptions. Audit rows hold ids, codes and counts only: no names,
// emails or amounts linked to a person (database.md "Never copy names or emails into audit_log").

import { z } from "zod";
import { mapStripeStatus } from "../_shared/billing-sync.ts";
import type { RequestContext } from "../_shared/context.ts";
import { serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import { type Stripe, stripeCall } from "../_shared/stripe.ts";
import { emptyCounts, isUuid, type JobCounts, UuidLike } from "./common.ts";

/** Stripe price lookup keys (Part 3 §10.0). */
export const LOOKUP_KEYS = {
  proFirst: "pro_first_location_gbp_year",
  proExtra: "pro_extra_location_gbp_year",
  loyalty: "loyalty_gbp_year",
} as const;

export const AUDIT_ACTION = "billing.reconcile_mismatch";
const PAGE = 1000;
const DATE_TOLERANCE_S = 24 * 60 * 60;

const BusinessEmbed = z.object({
  id: UuidLike,
  plan: z.string(),
  loyalty_enabled: z.boolean(),
  plan_exception: z.boolean(),
  deleted_at: z.string().nullable(),
});

export const SubscriptionRow = z.object({
  id: UuidLike,
  business_id: UuidLike,
  stripe_subscription_id: z.string().nullable(),
  stripe_schedule_id: z.string().nullable(),
  plan: z.string(),
  loyalty: z.boolean(),
  extra_locations: z.number().int(),
  status: z.string(),
  year1_end_at: z.string().nullable(),
  businesses: BusinessEmbed.nullable(),
});
type SubscriptionRow = z.output<typeof SubscriptionRow>;

const BranchRow = z.object({ business_id: UuidLike, status: z.string(), deleted_at: z.string().nullable() });
const PaidBusinessRow = z.object({
  id: UuidLike,
  plan: z.string(),
  plan_exception: z.boolean(),
  deleted_at: z.string().nullable(),
});

interface Mismatch {
  readonly businessId: string | null;
  readonly issues: readonly string[];
  readonly details: Readonly<Record<string, string | number | boolean | null>>;
}

/** Reads every row of a query in pages of 1000 (PostgREST `max_rows`). */
async function selectAll<S extends z.ZodType>(
  label: string,
  row: S,
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<z.output<S>[]> {
  const out: z.output<S>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw apiErrorFromPostgrest(error as Parameters<typeof apiErrorFromPostgrest>[0]);
    const parsed = z.array(row).safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: `${label} shape` });
    out.push(...parsed.data);
    if (parsed.data.length < PAGE) return out;
  }
}

/** Re-exported for tests; the single mapping lives in _shared/billing-sync.ts. */
export { mapStripeStatus };

interface ItemSummary {
  readonly proFirst: boolean;
  readonly extraQuantity: number;
  readonly loyalty: boolean;
}

function lookupKeyOf(price: unknown): string | null {
  return typeof price === "object" &&
    price !== null &&
    typeof (price as { lookup_key?: unknown }).lookup_key === "string"
    ? (price as { lookup_key: string }).lookup_key
    : null;
}

export function summariseItems(
  items: ReadonlyArray<{ price: unknown; quantity?: number | null }>,
): ItemSummary {
  let proFirst = false;
  let extraQuantity = 0;
  let loyalty = false;
  for (const item of items) {
    const key = lookupKeyOf(item.price);
    if (key === LOOKUP_KEYS.proFirst) proFirst = true;
    else if (key === LOOKUP_KEYS.proExtra) extraQuantity += item.quantity ?? 1;
    else if (key === LOOKUP_KEYS.loyalty) loyalty = true;
  }
  return { proFirst, extraQuantity, loyalty };
}

function compareDatabase(row: SubscriptionRow, locations: number): string[] {
  const b = row.businesses;
  const issues: string[] = [];
  if (b === null) return ["business_missing"];
  if (b.deleted_at !== null) issues.push("business_deleted");
  if (row.plan !== b.plan) issues.push("plan_mismatch_db");
  if (row.loyalty !== b.loyalty_enabled) issues.push("loyalty_mismatch_db");
  if (row.extra_locations !== Math.max(locations - 1, 0)) issues.push("locations_mismatch_db");
  return issues;
}

async function compareStripeSubscription(
  row: SubscriptionRow,
  id: string,
): Promise<{ issues: string[]; status: string }> {
  const sub = await stripeCall((s) => s.subscriptions.retrieve(id, { expand: ["items.data.price"] }));
  const issues: string[] = [];
  const status = mapStripeStatus(sub.status);
  if (status !== row.status) issues.push("status_mismatch_stripe");
  const items = summariseItems(sub.items.data);
  if (!items.proFirst) issues.push("pro_item_missing_stripe");
  else if (row.businesses !== null && row.businesses.plan !== "pro") issues.push("plan_mismatch_stripe");
  if (row.businesses !== null && items.loyalty !== row.businesses.loyalty_enabled)
    issues.push("loyalty_mismatch_stripe");
  if (items.extraQuantity !== row.extra_locations) issues.push("locations_mismatch_stripe");
  const metaBusiness = sub.metadata?.["business_id"];
  if (metaBusiness !== undefined && metaBusiness.toLowerCase() !== row.business_id.toLowerCase()) {
    issues.push("business_mismatch_stripe");
  }
  return { issues, status: sub.status };
}

async function compareSchedule(
  row: SubscriptionRow,
  id: string,
): Promise<{ issues: string[]; status: string }> {
  const schedule: Stripe.SubscriptionSchedule = await stripeCall((s) =>
    s.subscriptionSchedules.retrieve(id, { expand: ["phases.items.price"] }),
  );
  const issues: string[] = [];
  if (schedule.status !== "not_started" && schedule.status !== "active") issues.push("schedule_status");
  const first = schedule.phases[0];
  if (first === undefined) return { issues: [...issues, "schedule_empty"], status: schedule.status };
  const items = summariseItems(first.items);
  if (!items.proFirst) issues.push("pro_item_missing_schedule");
  if (row.businesses !== null && items.loyalty !== row.businesses.loyalty_enabled) {
    issues.push("loyalty_mismatch_schedule");
  }
  if (items.extraQuantity !== row.extra_locations) issues.push("locations_mismatch_schedule");
  const year1End = row.year1_end_at === null ? Number.NaN : Date.parse(row.year1_end_at) / 1000;
  if (Number.isNaN(year1End) || Math.abs(first.start_date - year1End) > DATE_TOLERANCE_S) {
    issues.push("schedule_start_mismatch");
  }
  return { issues, status: schedule.status };
}

/** Lists Stripe subscriptions with one status, all pages. */
async function listStripeSubscriptions(status: "active" | "past_due"): Promise<Stripe.Subscription[]> {
  const out: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripeCall((s) =>
      s.subscriptions.list({
        status,
        limit: 100,
        ...(startingAfter === undefined ? {} : { starting_after: startingAfter }),
      }),
    );
    out.push(...page.data);
    const last = page.data[page.data.length - 1];
    if (!page.has_more || last === undefined) return out;
    startingAfter = last.id;
  }
}

/** Runs `billing_reconcile`. */
export async function runReconcileJob(ctx: RequestContext): Promise<JobCounts> {
  const counts = emptyCounts();
  const service = serviceClient(ctx);
  const mismatches: Mismatch[] = [];

  const rows = await selectAll("subscriptions", SubscriptionRow, (from, to) =>
    service
      .from("subscriptions")
      .select(
        "id, business_id, stripe_subscription_id, stripe_schedule_id, plan, loyalty, extra_locations, status, " +
          "year1_end_at, businesses(id, plan, loyalty_enabled, plan_exception, deleted_at)",
      )
      .in("status", ["active", "past_due"])
      .order("id")
      .range(from, to),
  );
  const live = rows.filter((r) => r.status === "active" || r.status === "past_due");
  const businessIds = [...new Set(live.map((r) => r.business_id.toLowerCase()))];

  const locations = new Map<string, number>();
  for (let i = 0; i < businessIds.length; i += 100) {
    const part = businessIds.slice(i, i + 100);
    const branches = await selectAll("branches", BranchRow, (from, to) =>
      service
        .from("branches")
        .select("business_id, status, deleted_at")
        .in("business_id", part)
        .in("status", ["pending", "active"])
        .is("deleted_at", null)
        .order("id")
        .range(from, to),
    );
    for (const b of branches) {
      const id = b.business_id.toLowerCase();
      if (!part.includes(id) || b.deleted_at !== null || (b.status !== "pending" && b.status !== "active"))
        continue;
      locations.set(id, (locations.get(id) ?? 0) + 1);
    }
  }

  for (const row of live) {
    if (row.businesses?.plan_exception === true) {
      counts.skipped += 1;
      continue;
    }
    const locs = locations.get(row.business_id.toLowerCase()) ?? 0;
    const issues = compareDatabase(row, locs);
    let stripeStatus: string | null = null;
    try {
      if (row.stripe_subscription_id !== null) {
        const r = await compareStripeSubscription(row, row.stripe_subscription_id);
        issues.push(...r.issues);
        stripeStatus = r.status;
      } else if (row.plan === "founding_partner") {
        if (row.stripe_schedule_id === null) issues.push("fp_schedule_missing");
        else {
          const r = await compareSchedule(row, row.stripe_schedule_id);
          issues.push(...r.issues);
          stripeStatus = r.status;
        }
      } else {
        issues.push("stripe_subscription_missing");
      }
    } catch {
      counts.failed += 1;
      continue;
    }
    counts.processed += 1;
    if (issues.length > 0) {
      mismatches.push({
        businessId: row.business_id,
        issues,
        details: {
          subscription_id: row.id,
          db_status: row.status,
          db_plan: row.plan,
          stripe_status: stripeStatus,
          locations: locs,
          extra_locations: row.extra_locations,
        },
      });
    }
  }

  // Stripe subscriptions the database does not know.
  const known = new Set(
    live.flatMap((r) => (r.stripe_subscription_id === null ? [] : [r.stripe_subscription_id])),
  );
  for (const status of ["active", "past_due"] as const) {
    let subs: Stripe.Subscription[];
    try {
      subs = await listStripeSubscriptions(status);
    } catch {
      counts.failed += 1;
      continue;
    }
    for (const sub of subs) {
      if (known.has(sub.id)) continue;
      const meta = sub.metadata?.["business_id"];
      mismatches.push({
        businessId: isUuid(meta) ? meta : null,
        issues: ["unknown_stripe_subscription"],
        details: { stripe_subscription_id: sub.id, stripe_status: sub.status },
      });
    }
  }

  // Paid plans with no live subscription row.
  const withLive = new Set(businessIds);
  const paid = await selectAll("businesses", PaidBusinessRow, (from, to) =>
    service
      .from("businesses")
      .select("id, plan, plan_exception, deleted_at")
      .in("plan", ["founding_partner", "pro"])
      .is("deleted_at", null)
      .order("id")
      .range(from, to),
  );
  for (const b of paid) {
    if (b.plan_exception || b.deleted_at !== null || (b.plan !== "founding_partner" && b.plan !== "pro"))
      continue;
    if (withLive.has(b.id.toLowerCase())) continue;
    mismatches.push({
      businessId: b.id,
      issues: ["paid_plan_without_subscription"],
      details: { db_plan: b.plan },
    });
  }

  if (mismatches.length > 0) {
    const { error } = await service.from("audit_log").insert(
      mismatches.map((m) => ({
        actor_type: "system",
        action: AUDIT_ACTION,
        entity: "public.businesses",
        entity_id: m.businessId,
        after: { issues: m.issues, ...m.details },
        request_id: ctx.requestId,
      })),
    );
    if (error) throw apiErrorFromPostgrest(error);
  }
  return counts;
}
