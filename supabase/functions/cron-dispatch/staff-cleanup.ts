// `cron-dispatch` job `staff_user_cleanup { user_ids }` (API Appendix A1 "Weekly: deletes unused
// anonymous staff-device auth users (never linked, or linked and revoked)"; OQ-GAP-11; security
// threat model SG3; ADR-007). PRQ: BA-02, BA-03 (security hygiene of staff-device sign-in).
//
// Caller: `private.job_staff_user_cleanup` (pg_cron `stuco_staff_user_cleanup`, Sunday 04:45 UTC,
// migration 0022 §CRON), which sends at most 1000 eligible ids, oldest first, in batches of 200.
// The anonymous users come from `device-link-claim` (staff phones) and the `business-signup`
// `mode: "check"` wizard; both sign in anonymously with CAPTCHA.
//
// The ids in the body are NEVER trusted (Appendix A1 "re-reads state before acting"). In order,
// for each distinct id (lower-cased):
//   1. `svc_staff_user_cleanup_check(p_user)` (0022, service role only) locks the user's device
//      row and re-checks `private.staff_user_deletable` in SQL: anonymous, idle for
//      `staff_devices.cleanup_idle_hours` (24 h), no recent Auth session, never linked or linked
//      and revoked more than the idle time ago, no person rows (profile, business user, admin,
//      partner, team member, consent record) and no NO ACTION reference that would make the
//      delete fail. `deletion_not_due` (no longer eligible) or `not_found` (no such Auth user) →
//      skipped; any other refusal → failed. Returns `{ user_id, linked }`.
//   2. `auth.admin.deleteUser(id)` (common.ts deleteAuthUser): a 404 counts as done. Since the
//      Stage G review fix (0022 RF-S7) a linked device's `staff_devices` row is kept with
//      `auth_user_id` set to null, so redemptions, stamps and rewards keep their `device_id`
//      (the same behaviour as device-revoke). Auth's delete removes the user's sessions and refresh tokens, so no
//      `svc_sign_out_all` call is needed (an eligible user has no recent session anyway).
//
// Accepted race (design §2.2): a user idle for 24 h that claims a device link in the gap between
// step 1 and step 2 would lose the new link. Claiming needs an access-token refresh first, which
// makes the user ineligible in SQL, so the window is only the RPC-to-delete gap.
//
// Counters: `processed` = users deleted, `skipped` = not (or no longer) eligible, `failed` =
// re-check or Auth failures. Heartbeat details: `linked_revoked` = deleted users that had a
// revoked device row (numbers only). Ids are never logged (`ctx.log.entityId` stays null).
// Broadcasts: none (a user with an active linked device is never eligible).

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import { deleteAuthUser, emptyCounts, type JobCounts, parseRpc, UuidLike } from "./common.ts";

/** Refusals from svc_staff_user_cleanup_check that mean "not eligible": skip, never fail. */
const NOT_ELIGIBLE: ReadonlySet<string> = new Set(["deletion_not_due", "not_found"]);

/** `svc_staff_user_cleanup_check` result (0022 §CRON). */
export const StaffCleanupCheck = z.object({ user_id: UuidLike, linked: z.boolean() });

/** Runs `staff_user_cleanup` for the given ids (design cron-infra §2.2). */
export async function runStaffUserCleanup(
  ctx: RequestContext,
  userIds: readonly string[],
): Promise<JobCounts> {
  const counts = emptyCounts();
  const service = serviceClient(ctx);
  let linkedRevoked = 0;

  for (const userId of [...new Set(userIds.map((id) => id.toLowerCase()))]) {
    let checked: z.output<typeof StaffCleanupCheck>;
    try {
      checked = parseRpc(
        StaffCleanupCheck,
        await rpc(service, "svc_staff_user_cleanup_check", { p_user: userId }),
        "svc_staff_user_cleanup_check",
      );
    } catch (error) {
      if (error instanceof ApiError && NOT_ELIGIBLE.has(error.code)) counts.skipped += 1;
      else counts.failed += 1;
      continue;
    }
    if (checked.user_id.toLowerCase() !== userId) {
      // SQL answered for another user: never delete on a mismatched answer.
      counts.failed += 1;
      continue;
    }

    let deleted: boolean;
    try {
      deleted = await deleteAuthUser(ctx, userId);
    } catch {
      deleted = false;
    }
    if (!deleted) {
      counts.failed += 1;
      continue;
    }
    counts.processed += 1;
    if (checked.linked) linkedRevoked += 1;
  }

  return { ...counts, details: { linked_revoked: linkedRevoked } };
}
