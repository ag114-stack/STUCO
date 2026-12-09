// `device-revoke` (API Part 2 §9.8; ADR-007; D63). PRQ: BA-03, BP-81 · F11. Bath Lite Flow 15
// ("owners, and managers for their own branches"; managers are IN since Stage G, Flow 19).
//
// POST `{ staff_device_id }` → `{ staff_device_id, revoked: true, session_ended }`.
//
// Order:
//   1. requireUser (401); an anonymous session (a staff device) → 403 `forbidden` (D63, scan
//      only); validation (422), withIdempotency (§1.6).
//   2. The device is read with the service client, then who may revoke, from the tables:
//      - an accepted, not removed `owner` of the device's business;
//      - an accepted, not removed `manager` of that business: SQL decides whether their
//        `devices` permission covers the device's branch (`private.actor_can_manage_branch`
//        inside `svc_revoke_device`); a manager outside it gets 404 `not_found` (SQL's
//        `not_allowed` is mapped), the same answer as an unknown id. A manager who is also a
//        `super_admin` or `support` admin must pass requireAdmin first (403 `mfa_required` at
//        `aal1`): `svc_revoke_device` also accepts those admins anywhere, so without it the
//        manager path would be an MFA-free admin revocation outside the branch scope; or
//      - an admin with role `super_admin` or `support` (the roles `svc_revoke_device` accepts,
//        with p_as_admin), via requireAdmin: `aal2` is required (403 `mfa_required`,
//        Stage F security correction 3.1, because `private.actor_is_admin` leaves MFA to us);
//        another admin role → 403 `forbidden`. Only a caller who passes requireAdmin learns
//        that an id is unknown (404 `not_found`);
//      - anyone else → 404 `not_found`, the same answer as an unknown id, so nobody outside
//        the business can tell whether a staff device id exists (Part 1 §1.5: 404 is "not
//        found or not visible to you").
//   4. `public.svc_revoke_device(p_actor, p_device, p_as_admin)` (0022 37_review_fixes)
//      re-checks and sets `revoked_at`; a second call is a no-op that still returns the device's
//      auth user id. `p_as_admin` is true only after requireAdmin passed (admin path, or a
//      manager who is also a super_admin / support admin): only then does SQL accept the admin
//      roles; otherwise it checks `private.actor_can_manage_branch(…, 'devices')` alone, so the
//      database itself keeps the manager scope and the admin MFA rule apart. The `device:{id}`
//      `revoked` broadcast comes back in `_broadcasts` (only when revoked now) and is sent after
//      commit (D75, _shared/realtime.ts).
//   5. The device's anonymous auth user is deleted with the Auth admin API so its refresh token
//      stops working (ADR-007). Safety: it is deleted only when Auth confirms the user is
//      anonymous; a non-anonymous user is left alone (`session_ended: false`). Already gone →
//      `session_ended: true`. Deleting the auth user keeps the `staff_devices` row with
//      `auth_user_id` null (0022 RF-S7: redemptions, stamps and rewards keep their device), so
//      a retry after the delete gets `auth_user_id: null` from SQL and answers
//      `session_ended: true` without calling Auth. Since 0021
//      (fn_integ #2) `private.device_link_tokens.used_by_device` is `ON DELETE SET NULL`, so a
//      device linked less than an hour ago (its link token not yet purged) is deleted too
//      instead of failing on the foreign key. Auth unreachable or refusing → 503 `dependency_unavailable`,
//      which the idempotency layer does not store, so the app's retry runs steps 4–5 again;
//      the revocation itself has already taken effect, because every RLS helper reads
//      `staff_devices.revoked_at`.
// No rate limit is specified for owners (rate-limits.ts header); admins count against the shared
// admin limit inside requireAdmin.

import { z } from "zod";
import { adminRoleOf, requireAdmin, type AdminRole } from "../_shared/admin.ts";
import { requireUser } from "../_shared/auth.ts";
import { activeMemberRole } from "../_shared/business-caller.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "device-revoke",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Admin roles `svc_revoke_device` accepts when `p_as_admin` is true. */
export const REVOKE_ADMIN_ROLES = ["super_admin", "support"] as const;

function isRevokeAdminRole(role: AdminRole | null): boolean {
  return role !== null && (REVOKE_ADMIN_ROLES as readonly AdminRole[]).includes(role);
}

export const DeviceRevokeReq = z.object({ staff_device_id: z.uuid() });

export const DeviceRevokeRes = z.object({
  staff_device_id: z.uuid(),
  revoked: z.literal(true),
  session_ended: z.boolean(),
});
export type DeviceRevokeRes = z.output<typeof DeviceRevokeRes>;

/** `svc_revoke_device` result, after takeBroadcasts. */
const SvcRevokeResult = z.object({ auth_user_id: z.uuid().nullable() });

const DeviceRows = z.array(z.object({ id: z.uuid(), business_id: z.uuid() }));

/** The device's business id, or null when no such device exists. */
async function deviceBusiness(ctx: RequestContext, deviceId: string): Promise<string | null> {
  const { data, error } = await serviceClient(ctx)
    .from("staff_devices")
    .select("id, business_id")
    .eq("id", deviceId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = DeviceRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "staff_devices shape" });
  return rows.data[0]?.business_id ?? null;
}

function authStatus(error: unknown): number | null {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
}

/**
 * Deletes the staff device's anonymous auth user (kills its refresh token). Returns whether the
 * session is gone; throws 503 when Auth cannot be reached or refuses.
 */
async function endDeviceSession(ctx: RequestContext, authUserId: string): Promise<boolean> {
  const admin = serviceClient(ctx).auth.admin;
  const found = await admin.getUserById(authUserId);
  if (found.error) {
    if (authStatus(found.error) === 404) return true;
    throw new ApiError("dependency_unavailable", { cause: "auth get user" });
  }
  if (found.data.user?.is_anonymous !== true) return false;
  const deleted = await admin.deleteUser(authUserId);
  if (deleted.error) {
    if (authStatus(deleted.error) === 404) return true;
    throw new ApiError("dependency_unavailable", { cause: "auth delete user" });
  }
  return true;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  // Staff devices are scan-only (D63): an anonymous session never revokes.
  if (user.isAnonymous) throw new ApiError("forbidden");
  const body = await parseBody(ctx, DeviceRevokeReq);
  ctx.log.entityId = body.staff_device_id;

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const businessId = await deviceBusiness(ctx, body.staff_device_id);
    const role = businessId === null ? null : await activeMemberRole(ctx, user.id, businessId);
    let asAdmin = false;
    if (role === null) {
      // Unknown and not-yours look the same to everyone but a qualifying admin (header step 2).
      if ((await adminRoleOf(ctx, user.id)) === null) throw new ApiError("not_found");
      await requireAdmin(ctx, REVOKE_ADMIN_ROLES);
      if (businessId === null) throw new ApiError("not_found");
      asAdmin = true;
    } else if (role === "manager" && isRevokeAdminRole(await adminRoleOf(ctx, user.id))) {
      // A manager who is also a super_admin or support admin would pass svc_revoke_device's
      // admin branch (`private.actor_is_admin`) for a device outside their branch scope, and
      // that branch leaves MFA to us. Hold them to the admin rule (aal2, Stage F correction
      // 3.1) so the manager path can never be an MFA-free admin revocation.
      await requireAdmin(ctx, REVOKE_ADMIN_ROLES);
      asAdmin = true;
    }

    let raw: unknown;
    try {
      raw = await rpc(serviceClient(ctx), "svc_revoke_device", {
        p_actor: user.id,
        p_device: body.staff_device_id,
        p_as_admin: asAdmin,
      });
    } catch (thrown) {
      // A manager whose devices scope does not cover this branch: same answer as an unknown id.
      if (role === "manager" && thrown instanceof ApiError && thrown.code === "not_allowed") {
        throw new ApiError("not_found");
      }
      throw thrown;
    }
    // Committed. Strip the broadcasts before anything is parsed, returned or stored.
    const { data, messages } = takeBroadcasts(raw);
    const revoked = SvcRevokeResult.safeParse(data);
    if (!revoked.success) throw new ApiError("internal_error", { cause: "svc_revoke_device shape" });
    await sendBroadcasts(ctx, messages);

    // null: the auth user was already deleted (a retry after step 5), so the session is gone.
    const authUserId = revoked.data.auth_user_id;
    const sessionEnded = authUserId === null ? true : await endDeviceSession(ctx, authUserId);
    const result: DeviceRevokeRes = {
      staff_device_id: body.staff_device_id,
      revoked: true,
      session_ended: sessionEnded,
    };
    return ok(result);
  });
};
