// Admin caller check (API Part 1 §1.2; Part 3 §11.0; Appendix A6; Stage F security correction 3.1).
//
//   const admin = await requireAdmin(ctx, ["super_admin", "moderator", "support", "sales"]);
//   …rpc(serviceClient(ctx), "svc_decide_appeal", { p_actor: admin.id, … })
//
// In order:
//   1. requireUser: the Bearer JWT is verified by Supabase Auth (401 `unauthenticated`).
//   2. Membership from the TABLE, not the claim: an active `public.admin_users` row for the
//      verified user id, read with the service client (`private.is_admin` cannot be called by
//      the Edge layer, and the `stuco.admin_role` claim is a login-time snapshot). No row, or an
//      inactive one → 403 `forbidden`.
//   3. Two-step login: the verified token's `aal` must be `aal2`, otherwise 403 `mfa_required`
//      ("Without MFA every admin call returns mfa_required", §1.2). auth.ts documents why `aal`
//      may be read here.
//   4. Role: when `roles` is given, the admin's role must be one of them → else 403 `forbidden`.
//   5. Rate limit: 120 per minute per admin across all admin functions (RATE_LIMITS.admin).
//
// The svc_* RPCs re-check membership with `private.actor_is_admin` (0017_service_rpcs.sql:41)
// and write the audit row; this helper is what adds the aal2 requirement they leave to us.

import { z } from "zod";
import { ADMIN_ROLE_VALUES, type AdminRole } from "@stuco/core/domain/enums.ts";
import type { AuthedUser } from "./auth.ts";
import { requireUser } from "./auth.ts";
import type { RequestContext } from "./context.ts";
import { serviceClient } from "./db.ts";
import { ApiError, apiErrorFromPostgrest } from "./errors.ts";
import { enforceRateLimit } from "./rate-limit.ts";

export type { AdminRole };

export interface AdminUser extends AuthedUser {
  /** The admin's role from `public.admin_users` (not from the claim). */
  readonly adminRole: AdminRole;
}

export interface RequireAdminOptions {
  /** Count the call against the shared admin rate limit (default true). */
  readonly rateLimit?: boolean;
}

const AdminRow = z.object({ role: z.enum(ADMIN_ROLE_VALUES), active: z.boolean() });

/** The caller's active admin role from `public.admin_users`, or null. */
export async function adminRoleOf(ctx: RequestContext, userId: string): Promise<AdminRole | null> {
  const { data, error } = await serviceClient(ctx)
    .from("admin_users")
    .select("role, active")
    .eq("user_id", userId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = z.array(AdminRow).safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "admin_users shape" });
  const row = rows.data[0];
  return row !== undefined && row.active ? row.role : null;
}

/**
 * Verifies an admin caller: valid session, active `admin_users` row, `aal2` token, and (when
 * given) one of `roles`. Throws 401 `unauthenticated`, 403 `forbidden` or 403 `mfa_required`.
 * Pass `roles` exactly as the spec's "Roles" row lists them; omit it only for endpoints open
 * to every admin role.
 */
export async function requireAdmin(
  ctx: RequestContext,
  roles?: readonly AdminRole[],
  options: RequireAdminOptions = {},
): Promise<AdminUser> {
  const user = await requireUser(ctx);
  const role = await adminRoleOf(ctx, user.id);
  if (role === null) throw new ApiError("forbidden");
  ctx.log.userType = "admin";
  if (user.aal !== "aal2") throw new ApiError("mfa_required");
  if (roles !== undefined && !roles.includes(role)) throw new ApiError("forbidden");
  if (options.rateLimit !== false) await enforceRateLimit(ctx, "admin", user.id);
  return { ...user, adminRole: role };
}
