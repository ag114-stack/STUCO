import { describe, expect, it } from "vitest";
import { BrandPage, OfferDetail, PageOfferCard } from "../../src/schemas/discovery.ts";
import { OFFER_CARD, U1, U2 } from "./fixtures.ts";

describe("Page loaders (Part 1 §5.6)", () => {
  it("page offer cards add branch_ids / all_branches and allow open_now null", () => {
    const card = { ...OFFER_CARD, open_now: null, branch_ids: [U2], all_branches: true };
    expect(PageOfferCard.safeParse(card).success).toBe(true);
    expect(PageOfferCard.safeParse({ ...OFFER_CARD, open_now: null }).success).toBe(false);
  });

  it("brand page with no branches, offers or cards", () => {
    const page = {
      brand: {
        id: U1,
        display_name: "Bath Beans",
        slug: "bath-beans",
        type: "independent",
        category_id: null,
        tags: null,
        description: null,
        logo_url: null,
        banner_url: null,
        website: null,
        instagram: null,
        tiktok: null,
        phone: null,
        home_city_id: null,
      },
      single_location: false,
      branches: [],
      offers: [],
      punch_cards: [],
      follow: { brand: false, branch_ids: [] },
    };
    expect(BrandPage.safeParse(page).success).toBe(true);
  });

  it("offer detail keeps the guest state open-ended", () => {
    const detail = {
      offer: {
        id: U1,
        business_id: U2,
        title: "20% off",
        description: "Twenty per cent off any drink.",
        image_url: null,
        terms: "",
        category_id: null,
        audience: "everyone",
        age_18_plus: true,
        check_method: "swipe",
        redemption_mode: "both",
        reveal_only_at_branch: false,
        is_online: false,
        has_code: false,
        quantity_mode: "shared",
        total_quantity: null,
        left: null,
        sold_out: false,
        frequency: "daily",
        cooldown_minutes: null,
        starts_at: "2027-09-20T11:02:07Z",
        ends_at: null,
        valid_slots: [],
        status: "live",
        editors_pick: false,
        locked: false,
      },
      branches: [],
      business: {
        id: U2,
        display_name: "Bath Beans",
        slug: "bath-beans",
        logo_url: null,
        category_id: null,
        single_location: true,
      },
      branch_id: null,
      state: { blocked_reason: "sign_in_required" },
      saved: false,
    };
    expect(OfferDetail.safeParse(detail).success).toBe(true);
    expect(
      OfferDetail.safeParse({ ...detail, state: { blocked_reason: "sign_in_required", extra: 1 } }).success,
    ).toBe(true);
  });
});
