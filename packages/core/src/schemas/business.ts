import { z } from "zod";
import { CASE_PRIORITY_VALUES, CASE_REASON_VALUES, QUANTITY_MODE_VALUES } from "../domain/enums.ts";
import { WEEKDAY_VALUES } from "../domain/checks.ts";
import {
  Audience,
  CheckMethod,
  ContentStatus,
  Frequency,
  HttpUrl,
  IsoDateTime,
  OfferCard,
  Uuid,
} from "./shared.ts";

/**
 * Business-side and report schemas: API Part 2 §9.11 (Quick Create) and §9.14 (report-create).
 */

// ---------- Offer fields shared with the offers table ----------

/** `HH:MM` (optionally `:SS`), 00:00–23:59, cast with `::time` by `offer_valid_at` (0013_rpc_core.sql:148). */
export const LocalTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/);

/**
 * One valid-times slot in branch local time (`offers.valid_slots`, 0005_offers.sql:34-35).
 * `from > to` wraps past midnight (0013:149-150).
 */
export const ValidSlot = z.object({
  days: z.array(z.enum(WEEKDAY_VALUES)).min(1),
  from: LocalTime,
  to: LocalTime,
});
export type ValidSlot = z.infer<typeof ValidSlot>;

/** `offers.till_code` CHECK 3–30 chars (0005_offers.sql:20). */
export const TillCode = z.string().min(3).max(30);

// ---------- §9.11 Quick Create: RPC quick_create_offer (G4) ----------

/**
 * "More options" in Quick Create. Bounds from the `offers` CHECKs:
 * cooldown ≥ 5 (0005:29, D18), total_quantity ≥ 1 (0005:26, D20), daily_limit > 0 (0005:31),
 * ends_at > starts_at (0005:63). The server re-checks all of them.
 */
export const QuickCreateOptions = z
  .object({
    check_method: CheckMethod.optional(),
    allow_swipe: z.boolean().optional(),
    till_code: TillCode.optional(),
    reveal_only_at_branch: z.boolean().optional(),
    frequency: Frequency.optional(),
    cooldown_minutes: z.number().int().min(5).optional(),
    total_quantity: z.number().int().min(1).optional(),
    quantity_mode: z.enum(QUANTITY_MODE_VALUES).optional(),
    branch_quantities: z.record(Uuid, z.number().int().min(1)).optional(),
    starts_at: IsoDateTime.optional(),
    ends_at: IsoDateTime.optional(),
    valid_slots: z.array(ValidSlot).optional(),
    daily_limit: z.number().int().positive().optional(),
    age_18_plus: z.boolean().optional(),
    // §9.11 Idempotency: packages/api sends the Idempotency-Key here (16–128 chars, Part 1
    // §1.3). Stored as `offers.client_ref`, planned for 0020 (OQ-GAP-01).
    client_ref: z.string().min(16).max(128).optional(),
  })
  // No custom copy: none is documented (README §7, API Parts 1–3). Clients map
  // `validation_failed` field paths to their own copy.
  .refine((o) => !o.starts_at || !o.ends_at || Date.parse(o.ends_at) > Date.parse(o.starts_at), {
    path: ["ends_at"],
  });
export type QuickCreateOptions = z.infer<typeof QuickCreateOptions>;

/**
 * Parameters for RPC `quick_create_offer` (Part 2 §9.11). The RPC is specified but not yet in
 * supabase/migrations (planned for 0021_api_support.sql, OQ-GAP-01), so names follow the spec.
 * `p_fields` is validated against `quick_create_templates.fields` on the server
 * (0002_reference.sql:151; seeded in 0019_seed_reference.sql:71).
 */
export const QuickCreateReq = z.object({
  p_business_id: Uuid,
  p_template_key: z.string().min(1), // 'percent_off', 'first_visit', 'limited', …
  p_fields: z.record(z.string(), z.union([z.string().max(60), z.number()])),
  p_audience: Audience, // asked explicitly on step 2
  p_image_url: HttpUrl.nullable(), // Cloudinary URL from media-sign
  p_branch_ids: z.array(Uuid).max(200).nullable(), // null = default (manager: their branch; owner: all)
  p_options: QuickCreateOptions.default({}),
  p_submit: z.boolean().default(true), // false = save as draft
});
export type QuickCreateReq = z.infer<typeof QuickCreateReq>;

export const QuickCreateRes = z.object({
  offer_id: Uuid,
  status: ContentStatus, // pending_review | awaiting_owner | draft
  title: z.string(),
  terms: z.string(), // rendered from the template
  preview_card: OfferCard,
});
export type QuickCreateRes = z.infer<typeof QuickCreateRes>;

// ---------- §9.14 report-create → create_report (0014_rpc_discovery_workflow.sql:1183) ----------

/**
 * `comment` ≤ 500 matches `reports.comment varchar(500)` (0007_cases_social.sql:49).
 * `context` keys not listed are stripped here, and the server strips coordinates again
 * (0014:1219). At least one of offer/branch/redemption/business is needed to find the
 * business; that is the server's `business_required` (0014:1212), not a validation error.
 */
export const ReportCreateReq = z.object({
  reason: z.enum(CASE_REASON_VALUES),
  offer_id: Uuid.optional(),
  branch_id: Uuid.optional(),
  redemption_id: Uuid.optional(),
  business_id: Uuid.optional(),
  comment: z.string().trim().max(500).optional(),
  photo_path: z.string().max(200).optional(), // from a signed upload to case-attachments
  context: z
    .object({
      app_version: z.string(),
      last_error_code: z.string().optional(),
      screen: z.string().max(40),
    })
    .partial()
    .default({}),
});
export type ReportCreateReq = z.infer<typeof ReportCreateReq>;

export const ReportCreateRes = z.object({
  case_id: Uuid,
  attached: z.boolean(),
  priority: z.enum(CASE_PRIORITY_VALUES),
});
export type ReportCreateRes = z.infer<typeof ReportCreateRes>;
