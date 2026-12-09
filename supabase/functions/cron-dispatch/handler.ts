// `cron-dispatch` (API Appendix A1, internal; architecture §6.5; migrations 0015, 0016, 0021 §20).
// Runs the scheduled jobs that need Stripe, the Auth admin API, Storage or PostHog.
// PRQ: STU-22, INF-20 (account deletion), INF-27 (billing reconciliation), ADM-47 (Student
// Guarantee), BA-02/BA-03 (staff-device user clean-up, OQ-GAP-11), BP-45 and ADM-73 (relayed
// pg_cron broadcasts, D75). Stage F decisions A, E and the out-of-scope list; security
// corrections 3.5, 3.6, 5.1 and 7; Stage G (founder decisions 2026-12-08 §3.2, §4, §6).
//
// Caller: pg_cron → `private.call_edge('cron-dispatch', body)` (pg_net) only, never a client.
// Auth: `x-cron-secret`, compared in constant time with CRON_SHARED_SECRET → otherwise 401
// `unauthenticated` (checked before the body is read).
// Idempotency: no `Idempotency-Key` (pg_net cannot send one; documented exception, Part 1 §1.6).
// Each job is idempotent by design: it re-reads state in SQL before acting and marks each user
// or subscription as done (svc_prepare_account_deletion, svc_guarantee_targets /
// svc_mark_guarantee_extended), and every Stripe write carries a deterministic idempotency key.
// Rate limit: none (internal). Maintenance: skipped (pg_cron work continues during an app
// maintenance window).
//
// Request: the Appendix A1 discriminated union on `job` (unknown jobs and bad fields → 422
// `validation_failed`). Response (200): `{ job, processed, failed, skipped }`. One bad user or
// subscription never stops a job: it is counted in `failed`.
// Heartbeat (Appendix A1 "partial failures … written to job_heartbeats"): after every job that
// ran, `svc_job_heartbeat(job, status, counts)` (0021 §20A, fn_integ #21) writes
// `dispatch:<job>` (never overwriting the pg_cron heartbeat of the job that dispatched it):
// `ok` with no failures, `partial` when something was processed and something failed, `error`
// otherwise, or when the job threw. Counts only (SQL keeps numeric and boolean details only).
// Best effort: a heartbeat that cannot be written never changes the job's answer.
//
// Jobs in Bath Lite P1:
//   - account_delete_finalise, business_user_delete → deletion.ts
//   - billing_reconcile                             → reconcile.ts
//   - guarantee_extend                              → guarantee.ts
//   - retention_storage                             → storage.ts: `svc_queue_retention_storage`
//     moves report photos of cases closed more than `retention.closed_cases_months` ago into
//     `private.storage_deletions` (clearing `reports.photo_path`, a protected write done in SQL),
//     then every pending ledger object (retention and failed account-deletion removals) is
//     removed and confirmed. `processed` = objects removed, `failed` = objects left pending.
//     Rejected ID photos (P2) are not queued (README 0021 amendments).
//   - staff_user_cleanup                            → staff-cleanup.ts (weekly, Stage G): deletes
//     unused anonymous staff-device Auth users after an SQL re-check of every id.
//   - broadcast_relay                               → relay.ts (Stage G, D75): sends the Realtime
//     messages pg_cron jobs hand to `private.relay_broadcasts`, after their commit.
//   - billing_schedule_shift                        → schedule-shift.ts (Stage G, ADM-31): hourly
//     retry of the Stripe renewal-schedule moves queued by a launch-date change.
// Gated by a P1b feature flag (FLAG_GATED_JOBS; 403 `feature_disabled` while off, no heartbeat):
//   - guarantee_extend needs `guarantee_automation` (ADM-47, OQ-SCOPE-23; default off).
// Refused with 403 `feature_disabled` (nothing is done):
//   - billing_phase_sync: renewal and conversion (F24 / BP-101) is P1b; no renewal can start
//     before September 2028 (bath-lite-scope.md Flow 24).
//   - partner_statements: P1b (0021 §20 adds no wrapper or schedule).
//   - acting_owner_reminders: LATER (D62; Stage F out-of-scope list).

import { z } from "zod";
import { requireCronSecret } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import { type FlagKey, requireFlag } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";
import { type JobCounts, parseRpc, UuidLike } from "./common.ts";
import { runDeletionJob } from "./deletion.ts";
import { runGuaranteeJob } from "./guarantee.ts";
import { runReconcileJob } from "./reconcile.ts";
import { runScheduleShiftJob } from "./schedule-shift.ts";
import { BroadcastRelayJob, runBroadcastRelay } from "./relay.ts";
import { runStaffUserCleanup } from "./staff-cleanup.ts";
import { RETENTION_QUEUE_LIMIT, sweepStorageDeletions } from "./storage.ts";

export const options = {
  name: "cron-dispatch",
  methods: ["POST"],
  maintenance: "skip",
} as const satisfies ServeOptions;

/** Appendix A1 `CronDispatchReq`. */
export const CronDispatchReq = z.discriminatedUnion("job", [
  z.object({ job: z.literal("billing_phase_sync") }),
  z.object({ job: z.literal("billing_reconcile") }),
  z.object({ job: z.literal("guarantee_extend"), city_id: UuidLike }),
  z.object({ job: z.literal("retention_storage") }),
  z.object({ job: z.literal("account_delete_finalise"), user_ids: z.array(UuidLike).max(200) }),
  z.object({ job: z.literal("business_user_delete"), user_ids: z.array(UuidLike).max(200) }),
  z.object({ job: z.literal("partner_statements"), period: z.string().regex(/^\d{4}-\d{2}$/) }),
  z.object({ job: z.literal("acting_owner_reminders") }),
  z.object({ job: z.literal("staff_user_cleanup"), user_ids: z.array(UuidLike).max(200) }),
  BroadcastRelayJob,
  z.object({ job: z.literal("billing_schedule_shift") }),
]);
export type CronDispatchReq = z.output<typeof CronDispatchReq>;

/** Appendix A1 `CronDispatchRes`. */
export const CronDispatchRes = z.object({
  job: z.string(),
  processed: z.number().int(),
  failed: z.number().int(),
  skipped: z.number().int(),
});

/** Jobs that are not part of Bath Lite P1 (see the header). */
export const REFUSED_JOBS: ReadonlySet<CronDispatchReq["job"]> = new Set([
  "billing_phase_sync",
  "partner_statements",
  "acting_owner_reminders",
]);

/**
 * P1b jobs gated by a feature flag (OQ-SCOPE-23, integration ruling R1): while the flag is off
 * the job is refused with 403 `feature_disabled` before anything is read, and no heartbeat is
 * written (as for REFUSED_JOBS). ADM-47: `guarantee_extend` needs `guarantee_automation`.
 */
export const FLAG_GATED_JOBS = { guarantee_extend: "guarantee_automation" } as const satisfies Partial<
  Record<CronDispatchReq["job"], FlagKey>
>;

/** `retention_storage`: queue expired report photos, then sweep the Storage ledger. */
async function runRetentionStorageJob(ctx: RequestContext): Promise<JobCounts> {
  const queued = parseRpc(
    z.number().int().min(0),
    await rpc(serviceClient(ctx), "svc_queue_retention_storage", { p_limit: RETENTION_QUEUE_LIMIT }),
    "svc_queue_retention_storage",
  );
  const swept = await sweepStorageDeletions(ctx);
  return { processed: swept.deleted, failed: swept.failed, skipped: 0, details: { queued } };
}

/** Heartbeat status for a finished job (header). */
export function heartbeatStatus(counts: JobCounts): "ok" | "partial" | "error" {
  if (counts.failed === 0) return "ok";
  return counts.processed > 0 ? "partial" : "error";
}

/** Writes `dispatch:<job>`; best effort (header). */
async function writeHeartbeat(
  ctx: RequestContext,
  job: string,
  status: "ok" | "partial" | "error",
  details: Record<string, number>,
): Promise<void> {
  try {
    await rpc(serviceClient(ctx), "svc_job_heartbeat", { p_job: job, p_status: status, p_details: details });
  } catch {
    // Ignored on purpose: the job's own answer matters more than its heartbeat.
  }
}

async function runJob(ctx: Parameters<Handler>[0], body: CronDispatchReq): Promise<JobCounts> {
  switch (body.job) {
    case "account_delete_finalise":
    case "business_user_delete":
      return await runDeletionJob(ctx, body.user_ids);
    case "billing_reconcile":
      return await runReconcileJob(ctx);
    case "guarantee_extend":
      ctx.log.entityId = body.city_id;
      return await runGuaranteeJob(ctx, body.city_id);
    case "retention_storage":
      return await runRetentionStorageJob(ctx);
    case "staff_user_cleanup":
      return await runStaffUserCleanup(ctx, body.user_ids);
    case "broadcast_relay":
      return await runBroadcastRelay(ctx, body.messages);
    case "billing_schedule_shift":
      return await runScheduleShiftJob(ctx);
    default:
      throw new ApiError("feature_disabled");
  }
}

export const handler: Handler = async (ctx) => {
  await requireCronSecret(ctx);
  const body = await parseBody(ctx, CronDispatchReq);
  if (REFUSED_JOBS.has(body.job)) throw new ApiError("feature_disabled");
  const flag = FLAG_GATED_JOBS[body.job as keyof typeof FLAG_GATED_JOBS];
  if (flag !== undefined) await requireFlag(ctx, flag);
  let counts: JobCounts;
  try {
    counts = await runJob(ctx, body);
  } catch (thrown) {
    await writeHeartbeat(ctx, body.job, "error", {});
    throw thrown;
  }
  const { details, ...totals } = counts;
  await writeHeartbeat(ctx, body.job, heartbeatStatus(counts), { ...totals, ...details });
  const parsed = CronDispatchRes.safeParse({ job: body.job, ...totals });
  if (!parsed.success) throw new ApiError("internal_error", { cause: "cron-dispatch response shape" });
  return ok(parsed.data);
};
