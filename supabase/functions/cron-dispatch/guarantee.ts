// `cron-dispatch` job `guarantee_extend { city_id }` (API Appendix A1; Part 3 §10.7; B3, D29;
// ADR-012). PRQ: ADM-47.
//
// Caller: `private.job_guarantee_check` (daily 03:10) for each live city past its Guarantee Date
// that missed its student target. Remedy: push each eligible Founding Partner's renewal back by
// 6 months, once per subscription. Never a cash refund.
//
// State is re-read, never taken from the body:
//   - The city must actually have missed its Guarantee (cityQualifies): `cities.status = live`,
//     `guarantee_deadline <= now()`, `guarantee_applied_at` set, and the latest
//     `guarantee.checked` audit row for the city (written by job_guarantee_check in the same
//     transaction) has `after.met = false`. Otherwise the job does nothing (skipped: 1) and
//     makes no Stripe call, so a manual or mistaken dispatch, or a leaked secret, can never
//     extend a city that met its target or has not reached its Guarantee Date. (DB follow-up
//     reported: svc_guarantee_targets should enforce the same check in SQL.)
//   - svc_guarantee_targets(city) returns only eligible businesses (§10.7 Good Standing: FP plan,
//     approved, not deleted, subscription `active` — not past_due, not on Free) that have not
//     been extended yet (`guarantee_extended_at is null`).
//   - The new renewal start is computed from OUR stored date, not Stripe's: FP Year 1
//     (`stripe_subscription_id` null) uses `year1_end_at`, otherwise `current_period_end`, plus
//     6 calendar months. A retry after a partial failure therefore asks for the same date.
//   - FP Year 1 with a renewal Subscription Schedule (`not_started`): every phase boundary moves
//     by 6 calendar months; items, discounts (the `fp_lifetime_30` coupon), metadata and
//     automatic tax are carried over and `proration_behavior` is `none`. When the schedule
//     already starts on the new date (an earlier run updated Stripe but not the database), only
//     the database is updated. A schedule whose start matches neither date, or that is not
//     `not_started`, is left alone and counted as failed for the admin to review (billing
//     reconciliation reports it too).
//   - A Stripe subscription (Pro renewal running): `trial_end` is set to the new date with
//     `proration_behavior: none`, which moves the next charge back without a refund.
//   - FP Year 1 with no schedule recorded: only the database is updated (svc_mark_guarantee_
//     extended moves `year1_end_at`), so the schedule created later starts on the extended date
//     (Part 3 §10.3 checks "launch_at + 12 months, plus any Guarantee extension").
//   - Every Stripe write carries a deterministic idempotency key on the business id.
//   - svc_mark_guarantee_extended(business, new_end) records it, moves the dates and queues
//     `billing.guarantee_extended` (inbox + email through notify).
//
// `job_guarantee_check` marks the city as applied before calling us, so a failed business is
// not dispatched again automatically: re-running the job for the same city is safe (already
// extended subscriptions are no longer targets) and is the documented manual retry.

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import { type Stripe, stripeCall, stripeRequestOptions } from "../_shared/stripe.ts";
import { addMonthsUtc, emptyCounts, type JobCounts, parseRpc, UuidLike } from "./common.ts";

export const GUARANTEE_MONTHS = 6;
/** Tolerance when comparing Stripe's schedule start with our stored date. */
const DATE_TOLERANCE_S = 24 * 60 * 60;

export const GuaranteeTargets = z.array(
  z.object({
    business_id: UuidLike,
    stripe_subscription_id: z.string().nullable(),
    stripe_schedule_id: z.string().nullable(),
    current_period_end: z.string().nullable(),
    year1_end_at: z.string().nullable(),
  }),
);
type Target = z.output<typeof GuaranteeTargets>[number];

const toUnix = (date: Date) => Math.floor(date.getTime() / 1000);
const fromUnix = (s: number) => new Date(s * 1000);
const near = (a: number, b: number) => Math.abs(a - b) <= DATE_TOLERANCE_S;

function idOf(value: string | { id: string } | null | undefined): string | undefined {
  if (value === null || value === undefined) return undefined;
  return typeof value === "string" ? value : value.id;
}

/** Rebuilds the schedule's phases with every boundary moved by `months`. */
export function shiftedPhases(
  schedule: Stripe.SubscriptionSchedule,
  months: number,
): Stripe.SubscriptionScheduleUpdateParams.Phase[] {
  const shift = (s: number) => toUnix(addMonthsUtc(fromUnix(s), months));
  return schedule.phases.map((phase, index) => {
    const discounts = (phase.discounts ?? []).flatMap(
      (d): Stripe.SubscriptionScheduleUpdateParams.Phase.Discount[] => {
        const coupon = idOf(d.coupon);
        if (coupon !== undefined) return [{ coupon }];
        const discount = idOf(d.discount);
        return discount !== undefined ? [{ discount }] : [];
      },
    );
    return {
      items: phase.items.map((item) => {
        const price = idOf(item.price);
        return { ...(price === undefined ? {} : { price }), quantity: item.quantity ?? 1 };
      }),
      ...(index === 0 ? { start_date: shift(phase.start_date) } : {}),
      end_date: shift(phase.end_date),
      ...(discounts.length > 0 ? { discounts } : {}),
      ...(phase.metadata && Object.keys(phase.metadata).length > 0 ? { metadata: phase.metadata } : {}),
      ...(phase.automatic_tax ? { automatic_tax: { enabled: phase.automatic_tax.enabled } } : {}),
      proration_behavior: "none" as const,
    };
  });
}

type StepResult = "extended" | "failed";

async function extendSchedule(target: Target, scheduleId: string, from: Date, to: Date): Promise<StepResult> {
  const schedule = await stripeCall((s) => s.subscriptionSchedules.retrieve(scheduleId));
  const first = schedule.phases[0];
  if (schedule.status !== "not_started" || first === undefined) return "failed";
  if (near(first.start_date, toUnix(to))) return "extended"; // Stripe already moved.
  if (!near(first.start_date, toUnix(from))) return "failed"; // Out of step: admin review.
  await stripeCall((s) =>
    s.subscriptionSchedules.update(
      scheduleId,
      { phases: shiftedPhases(schedule, GUARANTEE_MONTHS), proration_behavior: "none" },
      stripeRequestOptions("guarantee-extend", target.business_id),
    ),
  );
  return "extended";
}

async function extendSubscription(target: Target, subscriptionId: string, to: Date): Promise<StepResult> {
  const sub = await stripeCall((s) => s.subscriptions.retrieve(subscriptionId));
  if (sub.status !== "active") return "failed";
  if (typeof sub.trial_end === "number" && sub.trial_end >= toUnix(to) - DATE_TOLERANCE_S) return "extended";
  await stripeCall((s) =>
    s.subscriptions.update(
      subscriptionId,
      { trial_end: toUnix(to), proration_behavior: "none" },
      stripeRequestOptions("guarantee-extend", target.business_id),
    ),
  );
  return "extended";
}

/** Audit action written by `private.job_guarantee_check` (0015) for every checked city. */
export const GUARANTEE_CHECKED_ACTION = "guarantee.checked";
/** Audit rows read when looking for the latest check (normally exactly one per city). */
const AUDIT_LOOKBACK = 20;

const CityRow = z.object({
  id: UuidLike,
  status: z.string(),
  guarantee_deadline: z.string().nullable(),
  guarantee_applied_at: z.string().nullable(),
});

const CheckedRow = z.object({
  action: z.string(),
  entity: z.string(),
  entity_id: z.string().nullable(),
  at: z.string(),
  after: z.unknown(),
});

/**
 * True only when the city has really missed its Student Guarantee (see the header). Re-read
 * with the service client; rows are filtered again here, so a filter the query did not apply
 * can never let a city through.
 */
export async function cityQualifies(ctx: RequestContext, cityId: string, now = Date.now()): Promise<boolean> {
  const service = serviceClient(ctx);
  const city = await service
    .from("cities")
    .select("id, status, guarantee_deadline, guarantee_applied_at")
    .eq("id", cityId)
    .limit(1);
  if (city.error) throw apiErrorFromPostgrest(city.error);
  const cities = z.array(CityRow).safeParse(city.data);
  if (!cities.success) throw new ApiError("internal_error", { cause: "cities shape" });
  const row = cities.data.find((c) => c.id.toLowerCase() === cityId.toLowerCase());
  if (row === undefined || row.status !== "live") return false;
  const deadline = Date.parse(row.guarantee_deadline ?? "");
  if (Number.isNaN(deadline) || deadline > now) return false;
  if (row.guarantee_applied_at === null || Number.isNaN(Date.parse(row.guarantee_applied_at))) return false;

  const audit = await service
    .from("audit_log")
    .select("action, entity, entity_id, at, after")
    .eq("action", GUARANTEE_CHECKED_ACTION)
    .eq("entity", "public.cities")
    .eq("entity_id", cityId)
    .order("at", { ascending: false })
    .limit(AUDIT_LOOKBACK);
  if (audit.error) throw apiErrorFromPostgrest(audit.error);
  const checks = z.array(CheckedRow).safeParse(audit.data);
  if (!checks.success) throw new ApiError("internal_error", { cause: "audit_log shape" });
  const latest = checks.data
    .filter(
      (r) =>
        r.action === GUARANTEE_CHECKED_ACTION &&
        r.entity === "public.cities" &&
        r.entity_id?.toLowerCase() === cityId.toLowerCase() &&
        !Number.isNaN(Date.parse(r.at)),
    )
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  const met = (latest?.after as { met?: unknown } | null | undefined)?.met;
  return met === false;
}

/** Runs `guarantee_extend` for one city. */
export async function runGuaranteeJob(ctx: RequestContext, cityId: string): Promise<JobCounts> {
  const counts = emptyCounts();
  if (!(await cityQualifies(ctx, cityId))) {
    counts.skipped += 1; // Not due: nothing is read from Stripe or written anywhere.
    return counts;
  }
  const service = serviceClient(ctx);
  const targets = parseRpc(
    GuaranteeTargets,
    await rpc(service, "svc_guarantee_targets", { p_city: cityId }),
    "svc_guarantee_targets",
  );

  for (const target of targets) {
    const base = target.stripe_subscription_id === null ? target.year1_end_at : target.current_period_end;
    const fromMs = base === null ? Number.NaN : Date.parse(base);
    if (Number.isNaN(fromMs)) {
      counts.skipped += 1; // No renewal date yet: nothing to move.
      continue;
    }
    const from = new Date(fromMs);
    const to = addMonthsUtc(from, GUARANTEE_MONTHS);
    try {
      let step: StepResult = "extended";
      if (target.stripe_subscription_id !== null) {
        step = await extendSubscription(target, target.stripe_subscription_id, to);
      } else if (target.stripe_schedule_id !== null) {
        step = await extendSchedule(target, target.stripe_schedule_id, from, to);
      }
      if (step === "failed") {
        counts.failed += 1;
        continue;
      }
      await rpc(service, "svc_mark_guarantee_extended", {
        p_business: target.business_id,
        p_new_period_end: to.toISOString(),
      });
      counts.processed += 1;
    } catch {
      counts.failed += 1;
    }
  }
  return counts;
}
