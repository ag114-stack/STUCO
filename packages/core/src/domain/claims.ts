import { z } from "zod";
import { ADMIN_ROLE_VALUES, type AdminRole } from "./enums.ts";

/**
 * The `stuco` custom claim added to every Supabase access token by
 * `private.custom_access_token_hook` (supabase/migrations/0011_helpers.sql:274-303):
 *
 * ```json
 * { "roles": ["student", "business_user", "staff_device"],
 *   "admin_role": "support" | null,
 *   "staff": { "device_id": "…", "business_id": "…", "branch_id": "…" } | null,
 *   "partner_ids": ["…"] }
 * ```
 *
 * **Routing and UX only. Never use a claim for authorisation.** A claim is a snapshot taken
 * when the token was minted: a revoked staff device, a removed team member, a deactivated
 * admin or a banned student can still carry an old token for up to an hour. Every permission
 * check reads the tables on the server (supabase/CLAUDE.md §2; API Part 1 §1.2; ADR-006).
 * Use the claim to pick a home screen or hide a menu item, nothing more.
 */

/** Role strings the hook can emit (0011_helpers.sql:285, 289, 294). */
export const STUCO_CLAIM_ROLE_VALUES = ["student", "business_user", "staff_device"] as const;
export type StucoClaimRole = (typeof STUCO_CLAIM_ROLE_VALUES)[number];

export interface StucoStaffClaim {
  device_id: string;
  business_id: string;
  branch_id: string;
}

export interface StucoClaim {
  roles: StucoClaimRole[];
  admin_role: AdminRole | null;
  staff: StucoStaffClaim | null;
  partner_ids: string[];
}

const isRole = (value: unknown): value is StucoClaimRole =>
  typeof value === "string" && (STUCO_CLAIM_ROLE_VALUES as readonly string[]).includes(value);

const isAdminRole = (value: unknown): value is AdminRole =>
  typeof value === "string" && (ADMIN_ROLE_VALUES as readonly string[]).includes(value);

/**
 * Zod schema for the `stuco` claim object.
 *
 * Tolerant by design, because the claim only drives UX (Part 1 §1.4: ignore what you don't
 * know): unknown roles are dropped, an unknown admin role becomes `null`, and missing keys
 * default to empty. Structurally wrong data (not an object, malformed UUIDs) is rejected.
 */
export const StucoClaimSchema = z.object({
  roles: z
    .array(z.unknown())
    .optional()
    .transform((roles): StucoClaimRole[] => [...new Set((roles ?? []).filter(isRole))]),
  admin_role: z
    .unknown()
    .optional()
    .transform((role): AdminRole | null => (isAdminRole(role) ? role : null)),
  staff: z
    .object({ device_id: z.uuid(), business_id: z.uuid(), branch_id: z.uuid() })
    .nullable()
    .optional()
    .transform((staff): StucoStaffClaim | null => staff ?? null),
  partner_ids: z
    .array(z.uuid())
    .optional()
    .transform((ids): string[] => ids ?? []),
});

/**
 * Parses the `stuco` claim object. Returns `null` when it is missing or malformed, which
 * callers should treat as "no special roles" (route to the default screen).
 *
 * For routing/UX only: never for authorisation (see the module comment).
 */
export function parseStucoClaim(input: unknown): StucoClaim | null {
  const result = StucoClaimSchema.safeParse(input);
  return result.success ? result.data : null;
}

/**
 * Reads the `stuco` claim from a decoded JWT payload (`{ sub, aal, …, stuco: {…} }`).
 * Returns `null` if the payload has no valid `stuco` claim. Routing/UX only.
 */
export function stucoClaimFromJwtPayload(payload: unknown): StucoClaim | null {
  if (typeof payload !== "object" || payload === null || !("stuco" in payload)) return null;
  return parseStucoClaim((payload as { stuco: unknown }).stuco);
}

/** Convenience for UX routing: does the claim list this role? Never use for authorisation. */
export function claimHasRole(claim: StucoClaim | null, role: StucoClaimRole): boolean {
  return claim?.roles.includes(role) ?? false;
}
