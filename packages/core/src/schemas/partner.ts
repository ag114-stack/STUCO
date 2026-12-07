import { z } from "zod";
import type { PartnerType } from "../domain/enums.ts";
import { HttpUrl, Uuid } from "./shared.ts";
import { PartnerCode } from "./auth.ts";

/**
 * Partner application: API Part 3 §12.1 (`partner-apply` → `svc_partner_apply`,
 * 0017_service_rpcs.sql:1053).
 */

/**
 * Types a person may apply as. `brand` (in `public.partner_type`, 0001) is the P2 brand
 * console, not a self-service application (§12.1).
 */
export const PARTNER_APPLY_TYPE_VALUES = [
  "society",
  "ambassador",
  "individual",
] as const satisfies readonly PartnerType[];

/**
 * D36 / PTR-14: every Partner account is 18+. `age_18_confirmed` is a plain boolean here, as in
 * API Part 3 §12.1: the form never pre-ticks it, and the server decides. `svc_partner_apply`
 * refuses anything other than `true` with `age_confirmation_required` and `details.min_age`
 * (0017_service_rpcs.sql:1060-1063; copy in supabase/migrations/README.md §7), and
 * `partners.age_18_confirmed` has `check (age_18_confirmed)` (0008_partners_billing.sql:23).
 * Narrowing this to `z.literal(true)` would turn that documented refusal into a generic
 * `validation_failed`. The minimum age is setting `partner.min_age` (18,
 * 0019_seed_reference.sql:190), applied on the server.
 */
export const PartnerApplyReq = z.object({
  name: z.string().trim().min(2).max(80), // society or person
  type: z.enum(PARTNER_APPLY_TYPE_VALUES),
  university_id: Uuid.optional(),
  city_id: Uuid,
  requested_code: PartnerCode.optional(), // partners.code CHECK (0008:13)
  contact_email: z.email(),
  social_links: z.record(z.string(), HttpUrl).default({}),
  expected_reach: z.string().max(200),
  terms_version: z.string().min(1),
  age_18_confirmed: z.boolean(), // false reaches svc_partner_apply → age_confirmation_required
  captcha_token: z.string().min(1),
});
export type PartnerApplyReq = z.infer<typeof PartnerApplyReq>;

export const PartnerApplyRes = z.object({ partner_id: Uuid, status: z.literal("applied") });
export type PartnerApplyRes = z.infer<typeof PartnerApplyRes>;
