// `device-revoke` (API Part 2 §9.8; ADR-007). PRQ: BA-03 · F11. Bath Lite Flow 15 (owner only
// at launch; managers do not exist yet, Flow 19).
//
// POST `{ staff_device_id }` → `{ staff_device_id, revoked: true, session_ended }`.
//
// Order:
//   1. requireUser (401), validation (422), withIdempotency (§1.6).
//   2. The device is read with the service client, then who may revoke, from the tables:
//      - an accepted, not removed `owner` of the device's business; or
//      - an admin with role `super_admin` or `support` (the roles `svc_revoke_device` accepts,
//        0017_service_rpcs.sql:641), via requireAdmin: `aal2` is required (403 `mfa_required`,
//        Stage F security correction 3.1, because `private.actor_is_admin` leaves MFA to us);
//        another admin role → 403 `forbidden`. Only a caller who passes requireAdmin learns
//        that an id is unknown (404 `not_found`);
//      - anyone else → 404 `not_found`, the same answer as an unknown id, so nobody outside
//        the business can tell whether a staff device id exists (Part 1 §1.5: 404 is "not
//        found or not visible to you"). SQL would also accept a manager with the devices
//        permission; the Edge check narrows that to owners for Bath Lite.
//   4. `public.svc_revoke_device(p_actor, p_device)` (0017:634) re-checks, sets `revoked_at`,
//      broadcasts `device:{id}` `revoked` and writes the audit trail; a second call is a no-op
//      that still returns the device's auth user id.
//   5. The device's anonymous auth user is deleted with the Auth admin API so its refresh token
//      stops working (ADR-007). Safety: it is deleted only when Auth confirms the user is
//      anonymous; a non-anonymous user is left alone (`session_ended: false`). Already gone →
//      `session_ended: true`. Deleting the auth user cascades to `staff_devices`; since 0021
//      (fn_integ #2) `private.device_link_tokens.used_by_device` is `ON DELETE SET NULL`, so a
//      device linked less than an hour ago (its link token not yet purged) is deleted too
//      instead of failing on the foreign key. Auth unreachable or refusing → 503 `dependency_unavailable`,
//      which the idempotency layer does not store, so the app's retry runs steps 4–5 again;
//      the revocation itself has already taken effect, because every RLS helper reads
//      `staff_devices.revoked_at`.
// No rate limit is specified for owners (rate-limits.ts header); admins count against the shared
// admin limit inside requireAdmin.

import { z } from "zod";
import { adminRoleOf, requireAdmin } from "../_shared/admin.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "device-revoke",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Admin roles `svc_revoke_device` accepts (0017:641). */
export const REVOKE_ADMIN_ROLES = ["super_admin", "support"] as const;

export const DeviceRevokeReq = z.object({ staff_device_id: z.uuid() });

export const DeviceRevokeRes = z.object({
  staff_device_id: z.uuid(),
  revoked: z.literal(true),
  session_ended: z.boolean(),
});
export type DeviceRevokeRes = z.output<typeof DeviceRevokeRes>;

/** `svc_revoke_device` result (0017:648). */
const SvcRevokeResult = z.object({ auth_user_id: z.uuid() });

const DeviceRows = z.array(z.object({ id: z.uuid(), business_id: z.uuid() }));
const OwnerRows = z.array(
  z.object({
    role: z.string(),
    removed_at: z.string().nullable().optional(),
    accepted_at: z.string().nullable().optional(),
  }),
);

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

async function isOwner(ctx: RequestContext, userId: string, businessId: string): Promise<boolean> {
  const { data, error } = await serviceClient(ctx)
    .from("team_members")
    .select("role, removed_at, accepted_at")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .eq("role", "owner")
    .is("removed_at", null)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = OwnerRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "team_members shape" });
  return rows.data.some(
    (r) => r.role === "owner" && (r.removed_at ?? null) === null && (r.accepted_at ?? null) !== null,
  );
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
  const body = await parseBody(ctx, DeviceRevokeReq);
  ctx.log.entityId = body.staff_device_id;

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const businessId = await deviceBusiness(ctx, body.staff_device_id);
    if (businessId === null || !(await isOwner(ctx, user.id, businessId))) {
      // Unknown and not-yours look the same to everyone but a qualifying admin (header step 2).
      if ((await adminRoleOf(ctx, user.id)) === null) throw new ApiError("not_found");
      await requireAdmin(ctx, REVOKE_ADMIN_ROLES);
      if (businessId === null) throw new ApiError("not_found");
    }

    const revoked = SvcRevokeResult.safeParse(
      await rpc(serviceClient(ctx), "svc_revoke_device", {
        p_actor: user.id,
        p_device: body.staff_device_id,
      }),
    );
    if (!revoked.success) throw new ApiError("internal_error", { cause: "svc_revoke_device shape" });

    const sessionEnded = await endDeviceSession(ctx, revoked.data.auth_user_id);
    const result: DeviceRevokeRes = {
      staff_device_id: body.staff_device_id,
      revoked: true,
      session_ended: sessionEnded,
    };
    return ok(result);
  });
};
