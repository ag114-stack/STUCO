// Staff device clean-up after a revocation in SQL (ADR-007; API Appendix A3 `branch-set-status`,
// Appendix A5 `business-close`; integration ruling R21). Extracted from business-close so both
// functions end a revoked device's sessions the same way.
//
// For each revoked device's auth user, in order:
//   1. `svc_sign_out_all(auth user)` (0021 §20A, fn_integ #17) deletes every session and refresh
//      token in SQL, so the device is signed out even while the Auth admin API is down;
//   2. the auth user is deleted with the Auth admin API (a user already gone counts as done;
//      the `staff_devices` row is kept, with
//      `auth_user_id` set to null since 0022 RF-S7, so the device's history stays attributable). With `anonymousOnly`, Auth is asked
//      first and a user that is not anonymous is left alone (it is not a staff device user).
// cleanUpStaffDeviceUsers never throws: it attempts every user and returns the failures, so one
// outage does not leave the others undone. The caller turns the first failure into a 5xx
// (never stored by withIdempotency), and the client's retry re-runs the clean-up.
// Auth user ids are never logged.

import { z } from "zod";
import type { RequestContext } from "./context.ts";
import { rpc, serviceClient } from "./db.ts";
import { ApiError } from "./errors.ts";

/** `svc_sign_out_all` result (0021 §20A). */
const SignOutAllResult = z.object({
  sessions_revoked: z.number().int().min(0),
  refresh_tokens_revoked: z.number().int().min(0),
});

export interface StaffCleanUpOptions {
  /** Delete the auth user only when Auth confirms it is anonymous (branch-set-status). */
  readonly anonymousOnly?: boolean;
}

function authStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/** Ends every session of a staff device's auth user in SQL (no Auth API dependency). */
export async function signOutStaffUser(ctx: RequestContext, authUserId: string): Promise<void> {
  const parsed = SignOutAllResult.safeParse(
    await rpc(serviceClient(ctx), "svc_sign_out_all", { p_user: authUserId }),
  );
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_sign_out_all shape" });
}

/**
 * Deletes a staff device's auth user. Returns false when it was left alone (not anonymous, with
 * `anonymousOnly`); throws 503 `dependency_unavailable` when Auth cannot be reached or refuses.
 */
export async function deleteStaffAuthUser(
  ctx: RequestContext,
  authUserId: string,
  options: StaffCleanUpOptions = {},
): Promise<boolean> {
  const admin = serviceClient(ctx).auth.admin;
  if (options.anonymousOnly === true) {
    const found = await admin.getUserById(authUserId);
    if (found.error) {
      if (authStatus(found.error) === 404) return true; // already gone
      throw new ApiError("dependency_unavailable", { cause: "auth_admin_get" });
    }
    if (found.data.user?.is_anonymous !== true) return false;
  }
  const { error } = await admin.deleteUser(authUserId);
  if (error === null) return true;
  if (authStatus(error) === 404) return true; // already deleted
  throw new ApiError("dependency_unavailable", { cause: "auth_admin_delete" });
}

/** Signs out and deletes each auth user (see the module comment). Returns the failures. */
export async function cleanUpStaffDeviceUsers(
  ctx: RequestContext,
  authUserIds: readonly string[],
  options: StaffCleanUpOptions = {},
): Promise<unknown[]> {
  const failures: unknown[] = [];
  for (const id of authUserIds) {
    await signOutStaffUser(ctx, id).catch((e: unknown) => failures.push(e));
    await deleteStaffAuthUser(ctx, id, options).catch((e: unknown) => failures.push(e));
  }
  return failures;
}
