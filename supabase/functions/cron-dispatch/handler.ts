// `cron-dispatch` (API Appendix A1, internal; architecture §6.5; migrations 0015, 0016, 0021 §20).
// Runs the scheduled jobs that need Stripe, the Auth admin API, Storage or PostHog.
// PRQ: STU-22, INF-20 (account deletion), INF-27 (billing reconciliation), ADM-47 (Student
// Guarantee). Stage F decisions A, E and the out-of-scope list; security corrections 3.5, 3.6,
// 5.1 and 7.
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
// subscription never stops a job: it is counted in `failed`. (Appendix A1 also asks for
// `job_heartbeats`; 0021 has no service-role writer for it, so `private.run_job` keeps writing
// the dispatch heartbeat and these counts are in the pg_net response. Reported as a DB gap.)
//
// Jobs in Bath Lite P1:
//   - account_delete_finalise, business_user_delete → deletion.ts
//   - billing_reconcile                             → reconcile.ts
//   - guarantee_extend                              → guarantee.ts
// Refused with 403 `feature_disabled` (nothing is done):
//   - billing_phase_sync: renewal and conversion (F24 / BP-101) is P1b; no renewal can start
//     before September 2028 (bath-lite-scope.md Flow 24).
//   - partner_statements: P1b (0021 §20 adds no wrapper or schedule).
//   - acting_owner_reminders: LATER (D62; Stage F out-of-scope list).
//   - retention_storage: its Edge side needs a service-role RPC that lists expired report and ID
//     photo paths and clears them, which 0021 does not provide (`reports` is a protected write,
//     supabase/CLAUDE.md §4). Report photo uploads (media-sign) are Stage G, so nothing is stored
//     yet. Reported as a DB gap.

import { z } from "zod";
import { requireCronSecret } from "../_shared/auth.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";
import { type JobCounts, UuidLike } from "./common.ts";
import { runDeletionJob } from "./deletion.ts";
import { runGuaranteeJob } from "./guarantee.ts";
import { runReconcileJob } from "./reconcile.ts";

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
  "retention_storage",
]);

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
    default:
      throw new ApiError("feature_disabled");
  }
}

export const handler: Handler = async (ctx) => {
  await requireCronSecret(ctx);
  const body = await parseBody(ctx, CronDispatchReq);
  if (REFUSED_JOBS.has(body.job)) throw new ApiError("feature_disabled");
  const counts = await runJob(ctx, body);
  const parsed = CronDispatchRes.safeParse({ job: body.job, ...counts });
  if (!parsed.success) throw new ApiError("internal_error", { cause: "cron-dispatch response shape" });
  return ok(parsed.data);
};
