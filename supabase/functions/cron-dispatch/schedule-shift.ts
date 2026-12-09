// `cron-dispatch` job `billing_schedule_shift` (API Appendix A1; Part 3 §10.4 billing-sync
// "Launch date moved"; ADM-31, D28).
//
// Caller: `private.job_billing_schedule_shift()` (pg_cron `25 * * * *`, 0022), only when a row
// in `private.billing_schedule_shifts` is pending. Retries the Stripe renewal-schedule moves that
// `admin-city-launch-date` could not finish straight away (time box, Stripe outage): each row is
// re-read with its target from `subscriptions.year1_end_at` (never from the body) and moved by
// processScheduleShifts (_shared/billing-sync.ts); SQL parks a row as `failed` (admin queue,
// audit `billing.schedule_shift_failed`) after 5 failed attempts.
// Counts: processed = moved (or already moved), failed, skipped (schedule already started);
// heartbeat details add `pending` (rows left for the next run). A list failure throws so the
// heartbeat says `error`.

import { processScheduleShifts } from "../_shared/billing-sync.ts";
import type { RequestContext } from "../_shared/context.ts";
import { ApiError } from "../_shared/errors.ts";
import type { JobCounts } from "./common.ts";

/** Rows handled per hourly run. */
export const SCHEDULE_SHIFT_BATCH = 100;

export async function runScheduleShiftJob(ctx: RequestContext): Promise<JobCounts> {
  const counts = await processScheduleShifts(ctx, { limit: SCHEDULE_SHIFT_BATCH });
  if (!counts.listed) throw new ApiError("internal_error", { cause: "svc_pending_schedule_shifts" });
  return {
    processed: counts.shifted,
    failed: counts.failed,
    skipped: counts.skipped,
    details: { pending: counts.pending },
  };
}
