// Storage deletions for `cron-dispatch` (API Appendix A1 `account_delete_finalise` and
// `retention_storage`; D05, D50; database.md retention table). PRQ: STU-22, INF-20.
//
// Every personal file to remove is first recorded by SQL in `private.storage_deletions`
// (0021 §1, fn_integ #20/#21), bucket-qualified, before its path is cleared from the row that
// pointed at it:
//   - `svc_prepare_account_deletion` records a deleted account's report and ID photos and returns
//     every object of that person still pending (`storage_objects [{ id, bucket, path }]`);
//   - `svc_queue_retention_storage` records report photos of cases closed more than
//     `retention.closed_cases_months` ago;
//   - `svc_pending_storage_deletions` lists every object still pending, fewest attempts first and
//     then oldest, whatever queued it (so a delete that failed on an earlier run is retried, never
//     orphaned, and objects that keep failing never crowd newer ones out of the batch). Paths
//     recorded as `unsafe_path` are parked for operators and not listed again.
// This module removes the objects from Storage and confirms each one with
// `svc_confirm_storage_deletion(id, ok, error_code)`: a removed (or already missing) object is
// confirmed, a failure is recorded with a scrubbed code (`attempts` counts up) and stays pending
// for the next run. A path refused by safeStoragePath is never sent to Storage and is recorded
// as `unsafe_path`, so it stays visible to operators. No path, bucket or user id is logged.

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { errorCode, parseRpc } from "./common.ts";

/**
 * Buckets that hold personal files (database.md retention table; storage_deletions CHECK, widened
 * in 0022 for `exports`: admin data-export files, INF-20).
 */
export const PERSONAL_BUCKETS = ["case-attachments", "id-photos", "exports"] as const;
/** Pending objects handled per sweep (svc_pending_storage_deletions default). */
export const STORAGE_BATCH = 200;
/** Report photos queued per retention run (svc_queue_retention_storage default). */
export const RETENTION_QUEUE_LIMIT = 500;
/** Storage `remove` accepts up to 1000 paths per call. */
const STORAGE_CHUNK = 1000;

/** One object from the ledger (svc_prepare_account_deletion / svc_pending_storage_deletions). */
export const StorageObject = z.object({
  id: z.number().int().positive(),
  bucket: z.enum(PERSONAL_BUCKETS),
  path: z.string(),
});
export type StorageObject = z.output<typeof StorageObject>;

export const PendingStorage = z.array(
  StorageObject.extend({ reason: z.string(), attempts: z.number().int().min(0) }),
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

/** Outcome of removing a batch of ledger objects. */
export interface StorageOutcome {
  /** Objects removed (or already gone) and confirmed. */
  deleted: number;
  /** Objects refused, failed in Storage, or whose confirmation failed: still pending. */
  failed: number;
}

/**
 * Removes the objects from their buckets and confirms each one in the ledger. Never throws:
 * every failure is counted and left pending for the next run.
 */
export async function deleteStorageObjects(
  ctx: RequestContext,
  objects: readonly StorageObject[],
): Promise<StorageOutcome> {
  const service = serviceClient(ctx);
  const result = new Map<number, string | null>(); // id → null (ok) or an error code
  for (const bucket of PERSONAL_BUCKETS) {
    const inBucket = objects.filter((o) => o.bucket === bucket);
    for (const o of inBucket) if (!safeStoragePath(o.path)) result.set(o.id, "unsafe_path");
    const safe = inBucket.filter((o) => !result.has(o.id));
    for (let i = 0; i < safe.length; i += STORAGE_CHUNK) {
      const chunk = safe.slice(i, i + STORAGE_CHUNK);
      let code: string | null;
      try {
        const { error } = await service.storage.from(bucket).remove([...new Set(chunk.map((o) => o.path))]);
        code = !error || bucketMissing(error) ? null : "provider_error";
      } catch (error) {
        code = errorCode(error) === "internal_error" ? "provider_error" : errorCode(error);
      }
      for (const o of chunk) result.set(o.id, code);
    }
  }

  const outcome: StorageOutcome = { deleted: 0, failed: 0 };
  for (const [id, code] of result) {
    let confirmed: boolean;
    try {
      confirmed =
        (await rpc(service, "svc_confirm_storage_deletion", {
          p_id: id,
          p_ok: code === null,
          p_error_code: code,
        })) === true;
    } catch {
      confirmed = false;
    }
    if (code === null && confirmed) outcome.deleted += 1;
    else outcome.failed += 1;
  }
  return outcome;
}

/** Removes every object still pending in the ledger (one batch per run). */
export async function sweepStorageDeletions(ctx: RequestContext): Promise<StorageOutcome> {
  const pending = parseRpc(
    PendingStorage,
    await rpc(serviceClient(ctx), "svc_pending_storage_deletions", { p_limit: STORAGE_BATCH }),
    "svc_pending_storage_deletions",
  );
  return deleteStorageObjects(ctx, pending);
}
