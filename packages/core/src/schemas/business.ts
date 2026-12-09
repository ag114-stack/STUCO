import { z } from "zod";
import {
  BUSINESS_TYPE_VALUES,
  CASE_PRIORITY_VALUES,
  CASE_REASON_VALUES,
  QUANTITY_MODE_VALUES,
  TEAM_ROLE_VALUES,
} from "../domain/enums.ts";
import { WEEKDAY_VALUES } from "../domain/checks.ts";
import {
  Audience,
  CheckMethod,
  ContentStatus,
  Frequency,
  HttpUrl,
  IsoDateTime,
  OfferCard,
  RedemptionMode,
  Uuid,
} from "./shared.ts";

/**
 * Business-side and report schemas: API Part 2 §9.3, §9.5–§9.7 (branches, invites, team),
 * §9.11 (Quick Create, copy), §9.13 (live edit), §9.14 (report-create), Appendix A3
 * (`branch-set-status`, `team-remove`) and A6 (`admin-business-create`, `admin-business-import`).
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

// ---------- §9.3 / §9.6 Branches: branch-create ----------

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A URL slug: lower-case ASCII words joined by single hyphens, at most 60 characters. */
export const Slug = z.string().max(60).regex(SLUG);

/** One day's opening hours: up to six `[open, close]` pairs in branch local time. */
export const OpeningHours = z.partialRecord(
  z.enum(WEEKDAY_VALUES),
  z.array(z.tuple([LocalTime, LocalTime])).max(6),
);
export type OpeningHours = z.infer<typeof OpeningHours>;

/**
 * Part 2 §9.3 BranchInput (hardened: coordinate ranges, day keys, HH:MM times). The branch's
 * city and time zone come from its location on the server (`private.city_for_point`); the client
 * never sends a city. A client `google_place_id` is only used to refuse a duplicate on the owner
 * path (OQ-GAP-72); the admin path keeps it (D65, Q-9).
 */
export const BranchInput = z.object({
  name: z.string().trim().min(2).max(60),
  address_line1: z.string().trim().min(1).max(120),
  address_line2: z.string().trim().max(120).optional(),
  town: z.string().trim().min(1).max(60),
  postcode: z.string().trim().min(2).max(12),
  country_code: z
    .string()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .transform((c) => c.toUpperCase()),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  google_place_id: z.string().trim().min(1).max(300).optional(),
  opening_hours: OpeningHours.default({}),
  phone: z.string().trim().max(20).optional(),
});
export type BranchInput = z.infer<typeof BranchInput>;

export const BranchCreateReq = z.object({
  business_id: Uuid,
  branch: BranchInput,
  slug: Slug.optional(),
});
export type BranchCreateReq = z.infer<typeof BranchCreateReq>;

/** `active` only when an admin added the branch (ADM-69, D65); owners' branches start `pending`. */
export const BranchCreateRes = z.object({
  branch_id: Uuid,
  slug: z.string(),
  status: z.enum(["pending", "active"]),
  billing_pending: z.boolean(),
});
export type BranchCreateRes = z.infer<typeof BranchCreateRes>;

// ---------- Appendix A3 branch-set-status ----------

/** Owner, or an aal2 `super_admin` / `sales` admin (OQ-GAP-85). Managers are refused in SQL. */
export const BranchSetStatusReq = z.object({
  branch_id: Uuid,
  active: z.boolean(),
  reason: z.string().trim().max(200).optional(),
});
export type BranchSetStatusReq = z.infer<typeof BranchSetStatusReq>;

/**
 * A reactivated branch that was never address-checked goes back to `pending` (OQ-GAP-87), so
 * `pending` is added to Appendix A3's two statuses.
 */
export const BranchSetStatusRes = z.object({
  branch_id: Uuid,
  status: z.enum(["active", "pending", "deactivated"]),
  offers_paused: z.number().int().min(0),
  devices_revoked: z.number().int().min(0),
  billing_pending: z.boolean(),
});
export type BranchSetStatusRes = z.infer<typeof BranchSetStatusRes>;

// ---------- §9.5 Invites: invite-send / invite-accept ----------

/** The four kinds of Part 2 §9.5. `owner_handover` and `join_brand` are P1b (403 `feature_disabled`). */
export const INVITE_KIND_VALUES = ["manager", "owner_handover", "join_brand", "claim_business"] as const;
export const InviteKind = z.enum(INVITE_KIND_VALUES);
export type InviteKind = z.infer<typeof InviteKind>;

/** `email` (default) or a link the admin hands over by WhatsApp (claim invites only, D64). */
export const INVITE_CHANNEL_VALUES = ["email", "whatsapp_link"] as const;
export const InviteChannel = z.enum(INVITE_CHANNEL_VALUES);
export type InviteChannel = z.infer<typeof InviteChannel>;

const InviteEmail = z
  .email()
  .max(254)
  .transform((e) => e.trim().toLowerCase());

/** Owner invites a manager (D63). `all_branches: false` needs at least one branch. */
export const ManagerInviteReq = z
  .object({
    kind: z.literal("manager"),
    business_id: Uuid,
    email: InviteEmail,
    all_branches: z.boolean(),
    branch_ids: z.array(Uuid).max(200).default([]),
  })
  .refine((r) => r.all_branches || r.branch_ids.length > 0, {
    path: ["branch_ids"],
    message: "Choose at least one branch.",
  });
export type ManagerInviteReq = z.infer<typeof ManagerInviteReq>;

/** Admin claim invite (ADM-26). A WhatsApp link may be sent without an email (D64). */
export const ClaimInviteReq = z
  .object({
    kind: z.literal("claim_business"),
    business_id: Uuid,
    email: InviteEmail.optional(),
    channel: InviteChannel,
  })
  .refine((r) => r.channel === "whatsapp_link" || r.email !== undefined, {
    path: ["email"],
    message: "Enter an email address.",
  });
export type ClaimInviteReq = z.infer<typeof ClaimInviteReq>;

/** `link` is set only for `whatsapp_link`, and only on the first response (never stored). */
export const InviteSendRes = z.object({
  invite_id: Uuid,
  expires_at: IsoDateTime,
  link: HttpUrl.nullable(),
});
export type InviteSendRes = z.infer<typeof InviteSendRes>;

/** The raw token is `private.random_token(24)`: 48 lower-case hex characters (SQL wins over §9.5). */
export const InviteToken = z.string().regex(/^[0-9a-f]{48}$/, "This invite link isn't valid.");

export const InviteAcceptReq = z.object({
  token: InviteToken,
  full_name: z.string().trim().min(1).max(80).optional(),
});
export type InviteAcceptReq = z.infer<typeof InviteAcceptReq>;

/**
 * `ownership_check` is true when a WhatsApp claim was accepted with another (or no) email: the
 * business is flagged for STUCO's ownership check by phone (ADM-27, D64).
 */
export const InviteAcceptRes = z.object({
  kind: InviteKind,
  business_id: Uuid,
  role: z.enum(TEAM_ROLE_VALUES),
  branch_ids: z.array(Uuid),
  ownership_check: z.boolean(),
});
export type InviteAcceptRes = z.infer<typeof InviteAcceptRes>;

// ---------- Appendix A3 team-remove (§9.7) ----------

export const TeamRemoveReq = z.object({
  team_member_id: Uuid,
  reason: z.string().trim().max(200).optional(),
});
export type TeamRemoveReq = z.infer<typeof TeamRemoveReq>;

/** `content_kept`: offers and punch cards the removed person created, which stay with the business. */
export const TeamRemoveRes = z.object({ removed: z.literal(true), content_kept: z.number().int().min(0) });
export type TeamRemoveRes = z.infer<typeof TeamRemoveRes>;

// ---------- §9.11 Shortcuts: duplicate_offer (BP-91) ----------

/**
 * Parameters for RPC `duplicate_offer` (0022). `p_client_ref` is the Idempotency-Key, required
 * (OQ-GAP-86); `p_branch_ids` null = the source's branches within the caller's scope.
 */
export const DuplicateOfferReq = z.object({
  p_offer_id: Uuid,
  p_branch_ids: z.array(Uuid).min(1).max(200).nullable().default(null),
  p_client_ref: z.string().min(16).max(128),
});
export type DuplicateOfferReq = z.infer<typeof DuplicateOfferReq>;

/** The copy is a fresh `draft` (same shape as Quick Create). */
export const DuplicateOfferRes = QuickCreateRes;
export type DuplicateOfferRes = z.infer<typeof DuplicateOfferRes>;

// ---------- §9.13 offer-live-edit → submit_live_edit ----------

export const BranchLimitChange = z.object({
  branch_id: Uuid,
  quantity: z.number().int().min(1).nullable().optional(),
  total_limit: z.number().int().positive().nullable().optional(),
  daily_limit: z.number().int().positive().nullable().optional(),
});
export type BranchLimitChange = z.infer<typeof BranchLimitChange>;

/**
 * Part 2 §9.13 `changes`, with `valid_slots` typed (ValidSlot) and `redemption_mode` added as a
 * review field (D11, OQ-GAP-82). Instant fields apply at once; review fields wait in
 * `pending_changes` while the live version stays up (BP-39). `end_now: true` ends the offer
 * (BA-20, R14). The server re-checks everything (`below_redeemed`, `ends_in_past`, scope).
 */
export const LiveEditChanges = z.object({
  // Applied instantly
  ends_at: IsoDateTime.nullable().optional(),
  total_limit: z.number().int().positive().nullable().optional(),
  daily_limit: z.number().int().positive().nullable().optional(),
  valid_slots: z.array(ValidSlot).max(28).optional(),
  frequency: Frequency.optional(),
  cooldown_minutes: z.number().int().min(5).optional(),
  total_quantity: z.number().int().min(1).nullable().optional(),
  branch_limits: z.array(BranchLimitChange).max(200).optional(),
  end_now: z.boolean().optional(),
  // Go to review (the current version stays live)
  title: z.string().trim().min(5).max(60).optional(),
  description: z.string().trim().min(20).max(500).optional(),
  image_url: HttpUrl.optional(),
  terms: z.string().max(1000).optional(),
  category_id: Uuid.optional(),
  audience: Audience.optional(),
  age_18_plus: z.boolean().optional(),
  check_method: CheckMethod.optional(),
  allow_swipe: z.boolean().optional(),
  redemption_mode: RedemptionMode.optional(),
  till_code: TillCode.optional(),
  reveal_only_at_branch: z.boolean().optional(),
  url: HttpUrl.optional(),
});
export type LiveEditChanges = z.infer<typeof LiveEditChanges>;

export const LiveEditReq = z.object({
  offer_id: Uuid,
  expected_version: z.number().int().min(1),
  changes: LiveEditChanges.refine((c) => Object.values(c).some((v) => v !== undefined), {
    message: "Nothing has changed.",
  }),
});
export type LiveEditReq = z.infer<typeof LiveEditReq>;

export const LiveEditRes = z.object({
  status: ContentStatus,
  applied: z.array(z.string()),
  pending_review: z.array(z.string()),
  version: z.number().int(),
});
export type LiveEditRes = z.infer<typeof LiveEditRes>;

// ---------- Appendix A6 admin-business-create ----------

/** An offer prepared by STUCO (Appendix A6, plus image, code, URL and redemption mode). */
export const AdminOfferInput = z.object({
  title: z.string().trim().min(5).max(60),
  description: z.string().trim().min(20).max(500),
  terms: z.string().max(1000),
  audience: Audience,
  check_method: CheckMethod,
  frequency: Frequency,
  total_quantity: z.number().int().min(1).nullable(),
  image_url: HttpUrl.optional(),
  till_code: TillCode.optional(),
  url: HttpUrl.optional(),
  redemption_mode: RedemptionMode.optional(),
});
export type AdminOfferInput = z.infer<typeof AdminOfferInput>;

export const AdminBusinessCreateReq = z.object({
  business: z.object({
    display_name: z.string().trim().min(2).max(60),
    category_id: Uuid,
    type: z.enum(BUSINESS_TYPE_VALUES),
    website: HttpUrl.max(300).optional(),
    description: z.string().trim().min(20).max(500).optional(),
  }),
  branches: z
    .array(BranchInput.extend({ slug: Slug.optional() }))
    .min(1)
    .max(50),
  offers: z.array(AdminOfferInput).max(5).default([]),
  claim: z
    .object({
      send: z.boolean(),
      email: InviteEmail.optional(),
      channel: InviteChannel.default("email"),
    })
    .refine((c) => !c.send || c.channel === "whatsapp_link" || c.email !== undefined, {
      path: ["email"],
      message: "Enter an email address.",
    }),
  pre_approve: z.boolean().default(false),
  reason: z.string().trim().max(300).optional(),
});
export type AdminBusinessCreateReq = z.infer<typeof AdminBusinessCreateReq>;

export const AdminBusinessCreateRes = z.object({
  business_id: Uuid,
  slug: z.string(),
  branch_ids: z.array(Uuid),
  offer_ids: z.array(Uuid),
  offers: z.array(z.object({ offer_id: Uuid, status: ContentStatus })),
  claim_link: HttpUrl.nullable(),
});
export type AdminBusinessCreateRes = z.infer<typeof AdminBusinessCreateRes>;

// ---------- Appendix A6 admin-business-import ----------

/** The 12 CSV columns of Appendix A6, in the documented order (any order is accepted). */
export const BUSINESS_IMPORT_COLUMNS = [
  "display_name",
  "category_slug",
  "type",
  "address_line1",
  "town",
  "postcode",
  "lat",
  "lng",
  "google_place_id",
  "phone",
  "website",
  "contact_email",
] as const;
export type BusinessImportColumn = (typeof BUSINESS_IMPORT_COLUMNS)[number];

/** Data rows per file (Appendix A6). */
export const BUSINESS_IMPORT_MAX_ROWS = 500;
/** Characters per CSV text (the request body is capped at 512 KiB). */
export const BUSINESS_IMPORT_MAX_CSV_CHARS = 400_000;

/**
 * Deviation from Appendix A6 `{ file_path }` (OQ-GAP-84): the CSV is sent inline, processed in
 * memory and never stored (it holds contact emails); only counts and `{ row, field, message }`
 * are kept.
 */
export const AdminBusinessImportReq = z.object({
  csv: z.string().min(1).max(BUSINESS_IMPORT_MAX_CSV_CHARS),
  dry_run: z.boolean(),
  send_claims: z.boolean().default(false),
});
export type AdminBusinessImportReq = z.infer<typeof AdminBusinessImportReq>;

export const BusinessImportError = z.object({
  row: z.number().int().min(1),
  field: z.string(),
  message: z.string(),
});
export type BusinessImportError = z.infer<typeof BusinessImportError>;

export const AdminBusinessImportRes = z.object({
  job_id: Uuid,
  dry_run: z.boolean(),
  rows: z.number().int().min(0),
  created: z.number().int().min(0),
  skipped_duplicates: z.number().int().min(0),
  errors: z.array(BusinessImportError),
});
export type AdminBusinessImportRes = z.infer<typeof AdminBusinessImportRes>;
