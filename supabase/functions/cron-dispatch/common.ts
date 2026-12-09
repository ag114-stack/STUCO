// Shared pieces of the `cron-dispatch` jobs (API Appendix A1).

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";

/** Per-job counters: CronDispatchRes without the job name (Appendix A1). */
export interface JobCounts {
  processed: number;
  failed: number;
  skipped: number;
  /** Extra numeric counts for the job heartbeat only (never in the response, never ids). */
  details?: Record<string, number>;
}

export function emptyCounts(): JobCounts {
  return { processed: 0, failed: 0, skipped: 0 };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Database ids: any well-formed UUID (seeded rows are not always RFC 4122 versions). */
export const UuidLike = z.string().regex(UUID_RE);

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** The error code of anything a job step threw (scrubbed: a catalogue code, never a message). */
export function errorCode(error: unknown): string {
  return error instanceof ApiError ? error.code : "internal_error";
}

/**
 * Adds calendar months in UTC, keeping the time of day and clamping the day to the target
 * month (31 August + 6 months → 28/29 February). Used for the Student Guarantee's 6 months.
 */
export function addMonthsUtc(date: Date, months: number): Date {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + months;
  const target = new Date(Date.UTC(y, m, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(
    Date.UTC(
      target.getUTCFullYear(),
      target.getUTCMonth(),
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

/** Parses an RPC result or throws 500 (`cause` is a short label, never data). */
export function parseRpc<S extends z.ZodType>(schema: S, value: unknown, label: string): z.output<S> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiError("internal_error", { cause: `${label} shape` });
  return parsed.data;
}

/**
 * Deletes an Auth user through the Auth admin API (service role). A user Auth no longer has
 * (404 / `user_not_found`) was already deleted, which counts as done. Any other error → false.
 * Used by the deletion jobs and the staff-device user clean-up.
 */
export async function deleteAuthUser(ctx: RequestContext, userId: string): Promise<boolean> {
  const { error } = await serviceClient(ctx).auth.admin.deleteUser(userId);
  if (!error) return true;
  const status = (error as { status?: unknown }).status;
  const code = (error as { code?: unknown }).code;
  return status === 404 || code === "user_not_found";
}
