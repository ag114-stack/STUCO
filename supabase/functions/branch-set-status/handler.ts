// `branch-set-status` (API Appendix A3 `branch-set-status`; Part 2 §9.6 "Deactivate /
// reactivate"; Part 3 §11.5 Flow 22 note; D27, D63, D65; BP-106 flag). PRQ: BP-21, BP-106 ·
// F35. Stage G (0022). Second-AI-review item (admin callers, staff device revocation, billing).
//
// POST `{ branch_id, active, reason? }` → 200 `{ branch_id, status, offers_paused,
// devices_revoked, billing_pending }`.
// Callers: an owner of the branch's business, or an aal2 `super_admin` / `sales` admin acting
// for it (Flow 22 workaround). Managers are refused by SQL (`not_allowed`): deactivation changes
// the location count and revokes devices, which D63 keeps with owners (OQ-GAP-85; Appendix A3's
// "manager with content permission" is not built); since the Stage G review they are refused at
// step 4 already, before the rate limit, and SQL refuses them again. Staff devices are refused here.
//
// Server steps, in order:
//   1. requireUser (401). An anonymous session (a staff device) → 403 `forbidden`.
//   2. Validate the body (422; `reason` at most 200 characters, never logged).
//   3. The branch's business is read with the service client: no live branch → 404 `not_found`.
//   4. Caller path (_shared/business-caller.ts), BEFORE withIdempotency so a refusal is never
//      stored: an owner takes the owner path; another active admin goes through requireAdmin
//      (403 `mfa_required` / `forbidden`, admin limit) and takes the admin path; anyone else
//      (a manager, a student who knows the public branch id) → 403 `not_allowed`, so only an
//      authorised caller can use up the business's quota at step 6.
//   5. withIdempotency (key required): a same-key retry returns the stored result with
//      meta.replayed and never reaches SQL, Auth or Realtime again.
//   6. Rate limit: 20 per hour per business (RATE_LIMITS["branch-set-status"], Appendix A3).
//   7. `svc_set_branch_status(p_actor, p_branch, p_active, p_reason, p_as_admin)` (0022) decides
//      under business → branch locks: `not_found`, `not_allowed`, `not_editable` (moved),
//      `last_branch` (the only live branch of a Founding Partner or Pro business),
//      `plan_limit_locations` (Free reactivation over the limit). Deactivation pauses the offers
//      that run only here (`paused_by` business, or `stuco` on the admin path), revokes every
//      staff device of the branch and expires open device-link tokens; offers that also run at
//      another branch keep running there. Reactivation returns the branch to `active` when its
//      address was checked before, otherwise to `pending` (OQ-GAP-87); paused offers stay
//      paused. Asking for the state the branch is already in is an SQL replay (zero counts).
//   8. Staff device clean-up (_shared/staff-devices.ts): each revoked device's auth user is
//      signed out in SQL (`svc_sign_out_all`), then deleted with the Auth admin API only when
//      Auth confirms it is anonymous. On an SQL replay of a deactivation the auth users are
//      re-read from `staff_devices` (revoked devices of this branch whose auth user still
//      exists), so a retry after a failed clean-up finishes it.
//   9. Reactivation of a Founding Partner / Pro branch (`billing_update_required`): BP-106 flag
//      `location_billing_auto` on → `syncBranchBilling` (Stripe); off (default) →
//      `queueManualBranchBilling` (no Stripe call; the branch waits in the admin queue).
//      Deactivation bills nothing in P1 (no refund; the renewal is rebuilt from state, §10.3).
//      This also runs on an SQL replay of a reactivation (SQL still reports
//      `billing_update_required` for a live FP / Pro branch), so a retry after a 5xx that came
//      after the commit still bills; the quote's claim makes a second run a no-op.
//  10. Only when SQL changed the status now: broadcasts after the RPC has committed (D75):
//      `device:{id}` `revoked` `{ reason: "branch_deactivated" }` per revoked device,
//      `biz:{business_id}` `branch_status_changed` `{ branch_id, status }`, and `admin:queue`
//      `billing_pending` when the branch is left pending; then the public pages are revalidated
//      (`svc_revalidate_tags('branch', id)` → revalidate-web, best effort). On an SQL replay
//      only `admin:queue` `billing_pending` is sent, and only when step 9 left billing pending.
//  11. A clean-up failure (Auth unreachable or refusing) → 503 `dependency_unavailable`, never
//      stored: the client retries with the same key, SQL replays and step 8 finishes the work.
//      The revocation itself has already taken effect (every RLS helper reads `revoked_at`).
// Logging: the entity id is the branch id. Auth user ids, the reason and payloads are never logged.

import { z } from "zod";
import { BranchSetStatusReq, BranchSetStatusRes } from "@stuco/core/schemas/business.ts";
import { requireUser } from "../_shared/auth.ts";
import { queueManualBranchBilling, syncBranchBilling } from "../_shared/billing-sync.ts";
import { businessCallerPath } from "../_shared/business-caller.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest, isServerError, toApiError } from "../_shared/errors.ts";
import { isFlagOn } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts, type BroadcastMessage } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { revalidateTags } from "../_shared/revalidate.ts";
import { cleanUpStaffDeviceUsers } from "../_shared/staff-devices.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "branch-set-status",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Admin roles that may change a branch's status for a business (Part 3 §11.5, Flow 22). */
export const BRANCH_STATUS_ADMIN_ROLES = ["super_admin", "sales"] as const;

/** `svc_set_branch_status` result (0022 business-team BT6). */
const SvcStatusResult = z.object({
  branch_id: z.uuid(),
  business_id: z.uuid(),
  status: z.enum(["active", "pending", "deactivated"]),
  offers_paused: z.number().int().min(0),
  offer_ids: z.array(z.uuid()),
  devices_revoked: z.number().int().min(0),
  device_ids: z.array(z.uuid()),
  device_auth_user_ids: z.array(z.uuid().nullable()),
  billing_update_required: z.boolean(),
  replayed: z.boolean(),
});

const BranchRows = z.array(z.object({ business_id: z.uuid() }));
const DeviceRows = z.array(z.object({ auth_user_id: z.uuid().nullable() }));

/** The live branch's business id, or null. */
async function branchBusiness(ctx: RequestContext, branchId: string): Promise<string | null> {
  const { data, error } = await serviceClient(ctx)
    .from("branches")
    .select("business_id")
    .eq("id", branchId)
    .is("deleted_at", null)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = BranchRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "branches shape" });
  return rows.data[0]?.business_id ?? null;
}

/** Replay: auth users of this branch's revoked staff devices that still exist (step 8). */
async function leftoverDeviceUsers(ctx: RequestContext, branchId: string): Promise<string[]> {
  const { data, error } = await serviceClient(ctx)
    .from("staff_devices")
    .select("auth_user_id")
    .eq("branch_id", branchId)
    .not("revoked_at", "is", null);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = DeviceRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "staff_devices shape" });
  return rows.data.flatMap((r) => (r.auth_user_id === null ? [] : [r.auth_user_id]));
}

/** Best effort: the branch's public pages (Appendix A2 tags from `svc_revalidate_tags`). */
async function revalidateBranch(ctx: RequestContext, branchId: string): Promise<void> {
  try {
    const tags = await rpc(serviceClient(ctx), "svc_revalidate_tags", { p_entity: "branch", p_id: branchId });
    if (Array.isArray(tags)) await revalidateTags(ctx, tags);
  } catch {
    // Never fails the caller (Appendix A2); pages refresh through ISR within 5 minutes.
  }
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");
  const body = await parseBody(ctx, BranchSetStatusReq);
  ctx.log.entityId = body.branch_id;

  const businessId = await branchBusiness(ctx, body.branch_id);
  if (businessId === null) throw new ApiError("not_found");
  const { asAdmin } = await businessCallerPath(ctx, user, businessId, BRANCH_STATUS_ADMIN_ROLES);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "branch-set-status", businessId);

    const raw = await rpc(serviceClient(ctx), "svc_set_branch_status", {
      p_actor: user.id,
      p_branch: body.branch_id,
      p_active: body.active,
      p_reason: body.reason ?? null,
      p_as_admin: asAdmin,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = SvcStatusResult.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_set_branch_status shape" });
    const result = parsed.data;

    // Step 8: staff device clean-up (first run: SQL's ids; replayed deactivation: the tables).
    const deviceUsers = result.replayed
      ? result.status === "deactivated"
        ? await leftoverDeviceUsers(ctx, body.branch_id)
        : []
      : result.device_auth_user_ids.filter((id): id is string => id !== null);
    const failures = await cleanUpStaffDeviceUsers(ctx, deviceUsers, { anonymousOnly: true });

    // Step 9: reactivation billing (BP-106). Also on an SQL replay: the reactivation may have
    // committed on a first try that then failed with a 5xx, and the quote is idempotent
    // (already_paid / charge_in_progress / none), as in branch-create.
    const billing = result.billing_update_required
      ? (await isFlagOn(ctx, "location_billing_auto"))
        ? await syncBranchBilling(ctx, result.branch_id)
        : await queueManualBranchBilling(ctx, result.branch_id)
      : { billing_pending: false };

    // Step 10: announcements and revalidation, only for a change made now.
    if (!result.replayed) {
      const own: BroadcastMessage[] = [
        ...result.device_ids.map((id) => ({
          topic: `device:${id}`,
          event: "revoked",
          payload: { reason: "branch_deactivated" },
          private: true,
        })),
        {
          topic: `biz:${result.business_id}`,
          event: "branch_status_changed",
          payload: { branch_id: result.branch_id, status: result.status },
          private: true,
        },
        ...(billing.billing_pending
          ? [
              {
                topic: "admin:queue",
                event: "billing_pending",
                payload: { branch_id: result.branch_id },
                private: true,
              },
            ]
          : []),
      ];
      await sendBroadcasts(ctx, [...messages, ...own]);
      await revalidateBranch(ctx, result.branch_id);
    } else if (billing.billing_pending) {
      // A replay that left billing pending is still announced (the first try may have died first).
      await sendBroadcasts(ctx, [
        {
          topic: "admin:queue",
          event: "billing_pending",
          payload: { branch_id: result.branch_id },
          private: true,
        },
      ]);
    }

    // Step 11: report the first clean-up failure as a 5xx (never stored; the retry finishes it).
    if (failures.length > 0) {
      const error = toApiError(failures[0]);
      throw isServerError(error) ? error : new ApiError("internal_error", { cause: error.code });
    }

    return ok(
      BranchSetStatusRes.parse({
        branch_id: result.branch_id,
        status: result.status,
        offers_paused: result.offers_paused,
        devices_revoked: result.devices_revoked,
        billing_pending: billing.billing_pending,
      }),
    );
  });
};
