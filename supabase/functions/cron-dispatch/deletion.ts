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
//   2. Storage: each returned path is removed from the `case-attachments` (report photos) and
//      `id-photos` (ID photos, P2) buckets (database.md retention table). The paths are not
//      bucket-qualified, so both buckets are tried; a missing object or bucket is "nothing to
//      delete". Every safe path is removed even when another path is refused by
//      safeStoragePath; only the refused or failed paths are left behind. A storage failure
//      keeps the auth user for this run (counted as failed).
//      KNOWN GAP (reported as a DB change): svc_prepare_account_deletion clears
//      `reports.photo_path` and `verifications.id_image_path` in the same transaction that
//      returns them, so a later run CANNOT retry a failed removal: it gets an empty list and
//      deletes the auth user, and the files stay in Storage. Until SQL keeps the paths in a
//      pending ledger (with a confirm RPC, like `analytics_deletions`), each run that leaves
//      paths behind writes one `audit_log` row (action `account.storage_orphaned`, entity
//      `storage.objects`, no entity id) holding only the count, so operators can find these
//      cases. No path, user id or bucket name is written.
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
// users whose storage or auth step failed, plus analytics ids whose PostHog deletion failed.

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import { deletePosthogPersons, POSTHOG_BULK_DELETE_MAX } from "../_shared/posthog.ts";
import { emptyCounts, errorCode, type JobCounts, parseRpc, UuidLike } from "./common.ts";

/** Buckets that hold personal files (database.md retention table). */
export const PERSONAL_BUCKETS = ["case-attachments", "id-photos"] as const;
/** Analytics ids handled per run (svc_pending_analytics_deletions default). */
export const ANALYTICS_BATCH = 200;
/** Storage `remove` accepts up to 1000 paths per call. */
const STORAGE_CHUNK = 1000;

/** Refusals from svc_prepare_account_deletion that mean "not due": skip, never fail. */
const NOT_DUE = new Set(["deletion_not_due", "last_owner", "not_found"]);

export const PrepareResult = z.object({
  storage_paths: z.array(z.string()),
  kind: z.enum(["student", "business_user"]),
  analytics_ids: z.array(UuidLike).optional(),
});

export const PendingAnalytics = z.array(
  z.object({ analytics_id: UuidLike, subject_kind: z.string(), attempts: z.number().int() }),
);

/** A storage object path we are willing to send to the Storage API. */
export function safeStoragePath(path: string): boolean {
  return (
    path.length > 0 &&
    path.length <= 1024 &&
    !path.startsWith("/") &&
    !path.split("/").some((segment) => segment === ".." || segment === "." || segment === "") &&
    ![...path].some((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code < 0x20 || code === 0x7f || ch === "\\";
    })
  );
}

function bucketMissing(error: unknown): boolean {
  const e = error as { status?: unknown; statusCode?: unknown; code?: unknown };
  return e.statusCode === "404" || e.status === 404 || e.code === "NoSuchBucket";
}

/** Outcome of the storage step for one user. */
export interface StorageRemoval {
  /** Paths refused by safeStoragePath (never sent to Storage). */
  readonly unsafe: number;
  /** Safe paths whose removal failed in at least one bucket. */
  readonly failed: number;
}

/** Action of the audit row that counts files a deletion run had to leave behind. */
export const STORAGE_ORPHAN_ACTION = "account.storage_orphaned";

/**
 * Removes the paths from every personal bucket. Safe paths are always removed, even when some
 * other path is refused; the result counts what was left behind.
 */
export async function removeStoragePaths(
  ctx: RequestContext,
  paths: readonly string[],
): Promise<StorageRemoval> {
  const accepted = paths.filter(safeStoragePath);
  const unsafe = paths.length - accepted.length;
  const safe = [...new Set(accepted)];
  if (safe.length === 0) return { unsafe, failed: 0 };
  const storage = serviceClient(ctx).storage;
  const failed = new Set<string>();
  for (const bucket of PERSONAL_BUCKETS) {
    for (let i = 0; i < safe.length; i += STORAGE_CHUNK) {
      const chunk = safe.slice(i, i + STORAGE_CHUNK);
      let removed: boolean;
      try {
        const { error } = await storage.from(bucket).remove(chunk);
        removed = !error || bucketMissing(error);
      } catch {
        removed = false;
      }
      if (!removed) for (const path of chunk) failed.add(path);
    }
  }
  return { unsafe, failed: failed.size };
}

/**
 * Records how many files this run left behind (see the header: SQL has already forgotten the
 * paths). Count only: no path, user id or bucket. Best effort, never changes the counters.
 */
async function recordStorageOrphans(ctx: RequestContext, orphaned: number): Promise<void> {
  if (orphaned <= 0) return;
  try {
    await serviceClient(ctx)
      .from("audit_log")
      .insert({
        actor_type: "system",
        action: STORAGE_ORPHAN_ACTION,
        entity: "storage.objects",
        entity_id: null,
        after: { storage_orphaned: orphaned },
        request_id: ctx.requestId,
      });
  } catch {
    // Ignored on purpose (best effort).
  }
}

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
  let orphaned = 0;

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
    let removal: StorageRemoval;
    try {
      removal = await removeStoragePaths(ctx, prepared.storage_paths);
    } catch {
      removal = { unsafe: 0, failed: prepared.storage_paths.length };
    }
    const left = removal.unsafe + removal.failed;
    if (left === 0) ready.push(userId);
    else {
      orphaned += left;
      counts.failed += 1;
    }
  }
  await recordStorageOrphans(ctx, orphaned);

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
