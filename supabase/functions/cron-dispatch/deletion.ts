// `cron-dispatch` jobs `account_delete_finalise` and `business_user_delete` (API Appendix A1;
// D05, C20/C20b; Stage F decision E; security corrections 3.5 and 3.6; database.md "Account
// deletion, step by step"). PRQ: STU-22, INF-20.
//
// Callers: `private.job_account_deletion_finalise` (daily 03:45, students past the 7-day grace,
// or an empty list while PostHog deletions are still unconfirmed) and
// `private.job_business_user_cleanup` (daily 03:50, C20b). Both pass at most 200 user ids.
//
// The ids in the body are NEVER trusted (Appendix A1 "re-reads state before acting"):
//   1. svc_prepare_account_deletion(user) re-checks, in SQL and under a row lock, that the user
//      is `pending_deletion` past the grace period (students) or meets C20b (business users),
//      and is not the last owner of a live business. Otherwise `deletion_not_due`,
//      `last_owner` or `not_found` → the user is skipped. It anonymises the user's rows, writes
//      the deletion ledger, queues every analytics_id in `private.analytics_deletions` and
//      returns the storage paths to remove.
//   2. Storage (storage.ts): every object SQL returns (`storage_objects`, bucket-qualified, from
//      `private.storage_deletions`; 0021 fn_integ #20) is removed from its bucket and confirmed
//      with `svc_confirm_storage_deletion`. SQL records the objects BEFORE it clears
//      `reports.photo_path` / `verifications.id_image_path`, and returns every object of this
//      person still pending, so a removal that failed on an earlier run is retried here, and by
//      the daily `retention_storage` sweep, instead of being orphaned. A Storage failure is
//      counted (`failed`) and left pending in the ledger; it no longer holds back the account
//      deletion, because the ledger, not the auth user, is what keeps the retry alive. (The old
//      `account.storage_orphaned` audit count is gone.)
//   3. PostHog (decision E): every unconfirmed analytics_id from
//      svc_pending_analytics_deletions (this run's and any earlier failures) is deleted with one
//      bulk call (_shared/posthog.ts, EU host), then confirmed with
//      svc_confirm_analytics_deletion(ok | scrubbed error code). The ids live in the private
//      ledger, so a PostHog failure never blocks step 4 and is retried on the next daily run.
//      Sentry: nothing to delete, because Edge and app events never carry a user id or other
//      personal data (CLAUDE.md rule 3). Resend: no contacts or lists are used at launch.
//   4. Auth: `auth.admin.deleteUser(id)`; the foreign keys cascade the rest. A user Auth no
//      longer has (404) was already deleted, which counts as done.
//
// Counters: `processed` = users deleted, `skipped` = users not (or no longer) due, `failed` =
// users whose prepare or auth step failed, plus Storage objects left pending and analytics ids
// whose PostHog deletion failed.

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import { deletePosthogPersons, POSTHOG_BULK_DELETE_MAX } from "../_shared/posthog.ts";
import { emptyCounts, errorCode, type JobCounts, parseRpc, UuidLike } from "./common.ts";
import { deleteStorageObjects, StorageObject } from "./storage.ts";

/** Analytics ids handled per run (svc_pending_analytics_deletions default). */
export const ANALYTICS_BATCH = 200;
/** Refusals from svc_prepare_account_deletion that mean "not due": skip, never fail. */
const NOT_DUE = new Set(["deletion_not_due", "last_owner", "not_found"]);

/** `svc_prepare_account_deletion` result (0021 §16; `storage_objects` since fn_integ #20). */
export const PrepareResult = z.object({
  storage_paths: z.array(z.string()),
  storage_objects: z.array(StorageObject),
  kind: z.enum(["student", "business_user"]),
  analytics_ids: z.array(UuidLike).optional(),
});

export const PendingAnalytics = z.array(
  z.object({ analytics_id: UuidLike, subject_kind: z.string(), attempts: z.number().int() }),
);

/** Deletes the auth user. A user Auth no longer has counts as deleted. */
async function deleteAuthUser(ctx: RequestContext, userId: string): Promise<boolean> {
  const { error } = await serviceClient(ctx).auth.admin.deleteUser(userId);
  if (!error) return true;
  const status = (error as { status?: unknown }).status;
  const code = (error as { code?: unknown }).code;
  return status === 404 || code === "user_not_found";
}

/**
 * PostHog step (decision E): deletes every unconfirmed analytics id and records the result in
 * the ledger. Returns the number of ids that could not be deleted or confirmed.
 */
export async function sweepAnalyticsDeletions(ctx: RequestContext): Promise<number> {
  const service = serviceClient(ctx);
  const pending = parseRpc(
    PendingAnalytics,
    await rpc(service, "svc_pending_analytics_deletions", { p_limit: ANALYTICS_BATCH }),
    "svc_pending_analytics_deletions",
  );
  const ids = [...new Set(pending.map((row) => row.analytics_id.toLowerCase()))];
  if (ids.length === 0) return 0;

  let failed = 0;
  for (let i = 0; i < ids.length; i += POSTHOG_BULK_DELETE_MAX) {
    const chunk = ids.slice(i, i + POSTHOG_BULK_DELETE_MAX);
    let ok = true;
    let code: string | null = null;
    try {
      await deletePosthogPersons(chunk);
    } catch (error) {
      ok = false;
      code = errorCode(error);
    }
    for (const id of chunk) {
      try {
        await rpc(service, "svc_confirm_analytics_deletion", {
          p_analytics_id: id,
          p_ok: ok,
          p_error_code: code,
        });
        if (!ok) failed += 1;
      } catch {
        failed += 1;
      }
    }
  }
  return failed;
}

/** Runs `account_delete_finalise` or `business_user_delete` for the given ids. */
export async function runDeletionJob(ctx: RequestContext, userIds: readonly string[]): Promise<JobCounts> {
  const counts = emptyCounts();
  const service = serviceClient(ctx);
  const ready: string[] = [];

  for (const userId of [...new Set(userIds.map((id) => id.toLowerCase()))]) {
    let prepared: z.output<typeof PrepareResult>;
    try {
      prepared = parseRpc(
        PrepareResult,
        await rpc(service, "svc_prepare_account_deletion", { p_user: userId }),
        "svc_prepare_account_deletion",
      );
    } catch (error) {
      if (error instanceof ApiError && NOT_DUE.has(error.code)) counts.skipped += 1;
      else counts.failed += 1;
      continue;
    }
    // Failures stay pending in the ledger and are retried (header step 2): never a blocker.
    counts.failed += (await deleteStorageObjects(ctx, prepared.storage_objects)).failed;
    ready.push(userId);
  }

  // PostHog before the auth deletion (Appendix A1 order). The ledger already holds the ids,
  // so a failure here is retried later and never blocks the account deletion.
  try {
    counts.failed += await sweepAnalyticsDeletions(ctx);
  } catch {
    counts.failed += 1;
  }

  for (const userId of ready) {
    let deleted: boolean;
    try {
      deleted = await deleteAuthUser(ctx, userId);
    } catch {
      deleted = false;
    }
    if (deleted) counts.processed += 1;
    else counts.failed += 1;
  }
  return counts;
}
