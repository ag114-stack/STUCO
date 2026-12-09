import { z } from "zod";
import { BUSINESS_TYPE_VALUES, QUANTITY_MODE_VALUES } from "../domain/enums.ts";
import { ValidSlot } from "./business.ts";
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
 * Page loaders (API Part 1 §5.6; Part 3 §14.1; STU-39, STU-40, STU-71; F35; OQ-GAP-37):
 * read-only RPCs `get_brand_page`, `get_branch_page` and `get_offer_detail` (0022), callable by
 * guests and signed-in users. They are built on the public views only, so a response never
 * carries `till_code`, `url`, `pending_changes` or `url_template`. Hidden or missing content is
 * `not_found`. Everything here is display data: the server decides who may redeem.
 */

/** `branches.opening_hours` as stored (day key → `[open, close]` pairs, branch local time). */
const StoredOpeningHours = z.record(z.string(), z.array(z.tuple([z.string(), z.string()])));

/** An offer card on a brand or branch page: OfferCard plus where the offer runs. */
export const PageOfferCard = OfferCard.extend({
  /** Null on the brand page (no single branch to check opening times against). */
  open_now: z.boolean().nullable().optional(),
  branch_ids: z.array(Uuid),
  all_branches: z.boolean(),
});
export type PageOfferCard = z.infer<typeof PageOfferCard>;

/** A punch card valid at the page's branch (or at every branch on the brand page). */
export const PagePunchCard = z.object({
  template_id: Uuid,
  title: z.string(),
  stamps_required: z.number().int(),
  reward_text: z.string(),
  audience: Audience,
  /** The signed-in student's current card for this template, if any. */
  my_card: z.object({ card_id: Uuid, stamps: z.number().int(), status: z.string() }).nullable(),
});
export type PagePunchCard = z.infer<typeof PagePunchCard>;

export const BrandPageBranch = z.object({
  id: Uuid,
  name: z.string(),
  slug: z.string(),
  address_line1: z.string(),
  address_line2: z.string().nullable(),
  town: z.string(),
  postcode: z.string(),
  city_id: Uuid.nullable(),
  lat: z.number(),
  lng: z.number(),
  phone: z.string().nullable(),
  opening_hours: StoredOpeningHours,
  short_description: z.string().nullable(),
  open_now: z.boolean().nullable(),
});
export type BrandPageBranch = z.infer<typeof BrandPageBranch>;

/** RPC `get_brand_page(p_brand_slug)` (slug compared case-insensitively). */
export const BrandPage = z.object({
  brand: z.object({
    id: Uuid,
    display_name: z.string(),
    slug: z.string(),
    type: z.enum(BUSINESS_TYPE_VALUES),
    category_id: Uuid.nullable(),
    tags: z.array(z.string()).nullable(),
    description: z.string().nullable(),
    logo_url: HttpUrl.nullable(),
    banner_url: HttpUrl.nullable(),
    website: z.string().nullable(),
    instagram: z.string().nullable(),
    tiktok: z.string().nullable(),
    phone: z.string().nullable(),
    home_city_id: Uuid.nullable(),
  }),
  single_location: z.boolean(),
  branches: z.array(BrandPageBranch),
  offers: z.array(PageOfferCard),
  punch_cards: z.array(PagePunchCard),
  follow: z.object({ brand: z.boolean(), branch_ids: z.array(Uuid) }),
});
export type BrandPage = z.infer<typeof BrandPage>;

export const PageEvent = z.object({
  id: Uuid,
  title: z.string(),
  image_url: HttpUrl.nullable(),
  badge: z.string().nullable(),
  starts_at: IsoDateTime,
  ends_at: IsoDateTime.nullable(),
});
export type PageEvent = z.infer<typeof PageEvent>;

/** RPC `get_branch_page(p_brand_slug, p_branch_slug)`. `events` is `[]` while `events_tab` is off. */
export const BranchPage = z.object({
  brand: z.object({
    id: Uuid,
    display_name: z.string(),
    slug: z.string(),
    logo_url: HttpUrl.nullable(),
    description: z.string().nullable(),
    website: z.string().nullable(),
    category_id: Uuid.nullable(),
    single_location: z.boolean(),
  }),
  branch: z.object({
    id: Uuid,
    name: z.string(),
    slug: z.string(),
    address_line1: z.string(),
    address_line2: z.string().nullable(),
    town: z.string(),
    postcode: z.string(),
    city_id: Uuid.nullable(),
    lat: z.number(),
    lng: z.number(),
    radius_m: z.number().int(),
    timezone: z.string(),
    opening_hours: StoredOpeningHours,
    holiday_closures: z.unknown(),
    phone: z.string().nullable(),
    instagram: z.string().nullable(),
    banner_url: HttpUrl.nullable(),
    short_description: z.string().nullable(),
    open_now: z.boolean().nullable(),
  }),
  offers: z.array(PageOfferCard),
  punch_cards: z.array(PagePunchCard),
  events: z.array(PageEvent),
  follow: z.object({ brand: z.boolean(), branch: z.boolean() }),
});
export type BranchPage = z.infer<typeof BranchPage>;

export const OfferDetailBranch = z.object({
  branch_id: Uuid,
  name: z.string(),
  slug: z.string(),
  address_line1: z.string(),
  town: z.string(),
  postcode: z.string(),
  lat: z.number(),
  lng: z.number(),
  left: z.number().int().nullable(),
  sold_out: z.boolean().nullable(),
  open_now: z.boolean().nullable(),
});
export type OfferDetailBranch = z.infer<typeof OfferDetailBranch>;

/**
 * RPC `get_offer_detail(p_offer_id, p_branch_id?)`: the deal page. An 18+ or students-only offer
 * is still returned, with `locked` and `state` telling the app why the student cannot redeem
 * (STU-39). `state` is `get_offer_state` for signed-in users, `{ blocked_reason:
 * "sign_in_required" }` for guests.
 */
export const OfferDetail = z.object({
  offer: z.object({
    id: Uuid,
    business_id: Uuid,
    title: z.string(),
    description: z.string(),
    image_url: HttpUrl.nullable(),
    terms: z.string(),
    category_id: Uuid.nullable(),
    audience: Audience,
    age_18_plus: z.boolean(),
    check_method: CheckMethod,
    redemption_mode: RedemptionMode.nullable(),
    reveal_only_at_branch: z.boolean(),
    is_online: z.boolean(),
    has_code: z.boolean(),
    quantity_mode: z.enum(QUANTITY_MODE_VALUES),
    total_quantity: z.number().int().nullable(),
    left: z.number().int().nullable(),
    sold_out: z.boolean(),
    frequency: Frequency,
    cooldown_minutes: z.number().int().nullable(),
    starts_at: IsoDateTime,
    ends_at: IsoDateTime.nullable(),
    valid_slots: z.array(ValidSlot).nullable(),
    status: ContentStatus,
    editors_pick: z.boolean(),
    locked: z.boolean(),
  }),
  branches: z.array(OfferDetailBranch),
  business: z.object({
    id: Uuid,
    display_name: z.string(),
    slug: z.string(),
    logo_url: HttpUrl.nullable(),
    category_id: Uuid.nullable(),
    single_location: z.boolean(),
  }),
  branch_id: Uuid.nullable(),
  state: z.looseObject({ blocked_reason: z.string().nullable().optional() }),
  saved: z.boolean(),
});
export type OfferDetail = z.infer<typeof OfferDetail>;
