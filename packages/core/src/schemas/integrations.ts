import { z } from "zod";
import { OpeningHours } from "./business.ts";
import { HttpUrl, IsoDateTime, Uuid } from "./shared.ts";

/**
 * Third-party integrations behind STUCO Edge Functions (Stage G cluster `integrations`,
 * integration design §9.1):
 *   - `places-proxy`            API Part 2 §9.2 (BP-06, BP-07, BP-17)
 *   - `media-sign`              API Part 2 §9.9 (BP-18, INF-24, STU-58; OQ-GAP-98)
 *   - `affiliate-click`         API Part 2 §7.4 (STU-38, STU-43, INF-10, ADM-66)
 *   - `partner-payout-details`  API Part 3 §12.3 (PTR-02, ADM-50)
 * `resend-webhook` is called by Resend only; its payload shape stays inside the function.
 */

// ---------- places-proxy (Part 2 §9.2) ----------

/**
 * A Google place id. The character set stops path injection into the Google URL
 * (`/v1/places/{place_id}`); 10–300 characters covers every id Google documents.
 */
export const PlaceId = z.string().regex(/^[A-Za-z0-9_-]{10,300}$/);

/** Optional location bias for autocomplete (never logged or stored). */
export const PlacesNear = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const PlacesAutocompleteReq = z.object({
  op: z.literal("autocomplete"),
  input: z.string().trim().min(2).max(100),
  session_token: Uuid,
  near: PlacesNear.optional(),
});

export const PlacesDetailsReq = z.object({
  op: z.literal("details"),
  place_id: PlaceId,
  session_token: Uuid,
});

export const PlacesReq = z.discriminatedUnion("op", [PlacesAutocompleteReq, PlacesDetailsReq]);
export type PlacesReq = z.infer<typeof PlacesReq>;

export const PlacePrediction = z.object({
  place_id: z.string(),
  main_text: z.string(),
  secondary_text: z.string(),
});
export type PlacePrediction = z.infer<typeof PlacePrediction>;

export const PlaceDetails = z.object({
  place_id: z.string(),
  name: z.string(),
  address_line1: z.string(),
  town: z.string(),
  postcode: z.string(),
  country_code: z.string().length(2),
  lat: z.number(),
  lng: z.number(),
  phone: z.string().nullable(),
  website: z.string().nullable(),
  /** Same shape as branch opening hours (business.ts): `{ mon: [["09:00", "17:00"]], … }`. */
  opening_hours: OpeningHours.nullable(),
  photo_ref: z.string().nullable(),
  /** Chain detection is P1b: always null in P1. */
  chain_hint: z.string().nullable(),
});
export type PlaceDetails = z.infer<typeof PlaceDetails>;

export const PlacesAutocompleteRes = z.object({ predictions: z.array(PlacePrediction).max(5) });
export const PlacesDetailsRes = z.object({ place: PlaceDetails });
export const PlacesRes = z.union([PlacesAutocompleteRes, PlacesDetailsRes]);
export type PlacesRes = z.infer<typeof PlacesRes>;

// ---------- media-sign (Part 2 §9.9; OQ-GAP-98) ----------

export const MEDIA_SIGN_TARGET_VALUES = [
  "business_logo",
  "business_banner",
  "branch_banner",
  "offer_image",
  "case_photo",
] as const;
export const MediaSignTarget = z.enum(MEDIA_SIGN_TARGET_VALUES);
export type MediaSignTarget = z.infer<typeof MediaSignTarget>;

/** Image types a case photo may be uploaded as (the `case-attachments` bucket allows these). */
export const CASE_PHOTO_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

export const MediaSignReq = z.object({
  target: MediaSignTarget,
  /** Business (logo, banner), branch, offer, or for `case_photo` the business being reported. */
  entity_id: Uuid,
  /** Used for `case_photo` only (the file extension of the signed path). */
  content_type: z.enum(CASE_PHOTO_CONTENT_TYPES).default("image/jpeg"),
});
export type MediaSignReq = z.infer<typeof MediaSignReq>;

export const CLOUDINARY_UPLOAD_PRESETS = ["logo_1x1", "banner_16x9", "offer_16x9"] as const;

/** Signed Cloudinary upload: folder, preset and public_id are fixed by the server. */
export const CloudinaryUploadTicket = z.object({
  provider: z.literal("cloudinary"),
  upload_url: HttpUrl,
  api_key: z.string(),
  timestamp: z.number().int(),
  signature: z.string().regex(/^[0-9a-f]{40}$/),
  folder: z.string(),
  upload_preset: z.enum(CLOUDINARY_UPLOAD_PRESETS),
  public_id: z.string(),
});

/** Signed upload URL for the private `case-attachments` bucket (report photos). */
export const StorageUploadTicket = z.object({
  provider: z.literal("supabase"),
  bucket: z.literal("case-attachments"),
  path: z.string(),
  token: z.string(),
  signed_url: HttpUrl,
  expires_at: IsoDateTime,
});

export const MediaSignRes = z.discriminatedUnion("provider", [CloudinaryUploadTicket, StorageUploadTicket]);
export type MediaSignRes = z.infer<typeof MediaSignRes>;

// ---------- affiliate-click (Part 2 §7.4) ----------

export const AffiliatePlatform = z.enum(["ios", "android", "web"]);

/**
 * Part 2 §7.4 writes this as `discriminatedUnion(...).and({ platform })`; the same shape is
 * written here as one discriminated union so both branches carry `platform`.
 */
export const AffiliateClickReq = z.discriminatedUnion("source", [
  z.object({ source: z.literal("affiliate"), affiliate_offer_id: Uuid, platform: AffiliatePlatform }),
  z.object({ source: z.literal("offer"), offer_id: Uuid, platform: AffiliatePlatform }), // online_link offer
]);
export type AffiliateClickReq = z.infer<typeof AffiliateClickReq>;

export const AffiliateClickRes = z.object({
  /** Open in the system browser, never an in-app WebView. Always http(s). */
  url: HttpUrl,
  click_id: z
    .string()
    .regex(/^stc_[a-z2-7]{20}$/)
    .nullable(),
  /** Shown alongside when the offer has one. */
  code: z.string().nullable(),
  /** Business online offers only. */
  redemption_id: Uuid.nullable(),
});
export type AffiliateClickRes = z.infer<typeof AffiliateClickRes>;

// ---------- partner-payout-details (Part 3 §12.3) ----------

export const PAYOUT_METHOD_VALUES = ["bank", "paypal", "students_union"] as const;
export const PayoutMethod = z.enum(PAYOUT_METHOD_VALUES);

/** Formats (6-digit sort code, 8-digit account number) are re-checked and normalised in SQL. */
const BankDetails = z.strictObject({
  account_name: z.string().trim().min(2).max(70),
  sort_code: z.string().max(12),
  account_number: z.string().max(16),
});
const PaypalDetails = z.strictObject({ paypal_email: z.email().max(254) });
const SuDetails = z.strictObject({
  union_name: z.string().trim().min(2).max(100),
  su_reference: z.string().trim().min(2).max(60),
});

/** The details are never logged, stored in clear, or returned (only `last4`). */
export const PartnerPayoutDetailsReq = z.discriminatedUnion("method", [
  z.object({ partner_id: Uuid, method: z.literal("bank"), details: BankDetails }),
  z.object({ partner_id: Uuid, method: z.literal("paypal"), details: PaypalDetails }),
  z.object({ partner_id: Uuid, method: z.literal("students_union"), details: SuDetails }),
]);
export type PartnerPayoutDetailsReq = z.infer<typeof PartnerPayoutDetailsReq>;

export const PartnerPayoutDetailsRes = z.object({
  partner_id: Uuid,
  method: PayoutMethod,
  last4: z.string().min(1).max(4),
  updated_at: IsoDateTime,
});
export type PartnerPayoutDetailsRes = z.infer<typeof PartnerPayoutDetailsRes>;
