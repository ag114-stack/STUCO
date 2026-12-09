// Caller selection for business endpoints that an aal2 admin may also call on a business's
// behalf (D65, OQ-GAP-60, ADM-69; API Part 2 §9.6, Part 3 §11.5 "branch-create with admin
// rights", Appendix A3 `branch-set-status`). Used by `branch-create` and `branch-set-status`;
// activeMemberRole() is also used by the staff device functions (D63, Flow 15: owners, and
// managers for their own branches).
//
//   const path = await businessCallerPath(ctx, user, businessId, ["super_admin", "sales"]);
//   …rpc(serviceClient(ctx), "svc_add_branch", { …, p_as_admin: path.asAdmin })
//
// In order:
//   1. An accepted, not removed `owner` of the business (service read of `team_members`) takes
//      the owner path, even if they are also an admin (no silent elevation).
//   2. Otherwise an active admin (`admin_users`) goes through requireAdmin(ctx, roles): aal2
//      (403 `mfa_required`), one of `roles` (403 `forbidden`), the shared admin limit.
//   3. Anyone else → 403 `not_allowed` here, before any per-business rate limit is counted, so
//      a stranger (branch and business ids are public) or a manager cannot use up the
//      business's quota and lock its owners out (Stage G review, auth #1).
// Call it BEFORE withIdempotency, so a refusal (`not_allowed`, `mfa_required`, `forbidden`) is
// never stored and the same key works after stepping up (business-close pattern). SQL re-checks everything
// (`private.actor_is_owner` / `private.actor_is_admin`); this only picks the path and adds the
// aal2 requirement the svc_* admin paths leave to the Edge layer.

import { z } from "zod";
import { adminRoleOf, requireAdmin, type AdminRole } from "./admin.ts";
import type { AuthedUser } from "./auth.ts";
import type { RequestContext } from "./context.ts";
import { serviceClient } from "./db.ts";
import { ApiError, apiErrorFromPostgrest } from "./errors.ts";

const OwnerRows = z.array(
  z.object({
    role: z.string(),
    removed_at: z.string().nullable().optional(),
    accepted_at: z.string().nullable().optional(),
  }),
);

/** True when `userId` is an accepted, not removed owner of the business (from the table). */
export async function isActiveOwner(
  ctx: RequestContext,
  userId: string,
  businessId: string,
): Promise<boolean> {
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

const MemberRows = z.array(
  z.object({
    role: z.enum(["owner", "manager"]),
    removed_at: z.string().nullable().optional(),
    accepted_at: z.string().nullable().optional(),
  }),
);

/**
 * The caller's role in the business when they are an accepted, not removed team member, else
 * null. Only for choosing a path or a quota subject: the scope of a manager (which branches,
 * which permissions) is always decided in SQL (`private.actor_can_manage_branch`).
 */
export async function activeMemberRole(
  ctx: RequestContext,
  userId: string,
  businessId: string,
): Promise<"owner" | "manager" | null> {
  const { data, error } = await serviceClient(ctx)
    .from("team_members")
    .select("role, removed_at, accepted_at")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .is("removed_at", null)
    .limit(5);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = MemberRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "team_members shape" });
  const active = rows.data.filter((r) => (r.removed_at ?? null) === null && (r.accepted_at ?? null) !== null);
  if (active.some((r) => r.role === "owner")) return "owner";
  return active.some((r) => r.role === "manager") ? "manager" : null;
}

export interface BusinessCallerPath {
  /** True for the admin path (`p_as_admin`); false for the owner path. */
  readonly asAdmin: boolean;
}

/**
 * Picks the owner or admin path (see the module comment). Throws 403 `not_allowed` for a caller
 * who is neither an active owner nor an active admin, and 403 on the admin path's checks.
 */
export async function businessCallerPath(
  ctx: RequestContext,
  user: AuthedUser,
  businessId: string,
  adminRoles: readonly AdminRole[],
): Promise<BusinessCallerPath> {
  if (await isActiveOwner(ctx, user.id, businessId)) return { asAdmin: false };
  if ((await adminRoleOf(ctx, user.id)) === null) throw new ApiError("not_allowed");
  await requireAdmin(ctx, adminRoles);
  return { asAdmin: true };
}
