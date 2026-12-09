import { describe, expect, it } from "vitest";
import {
  AffiliateClickReq,
  AffiliateClickRes,
  MediaSignReq,
  MediaSignRes,
  PartnerPayoutDetailsReq,
  PartnerPayoutDetailsRes,
  PlaceId,
  PlacesReq,
  PlacesRes,
} from "../../src/schemas/integrations.ts";
import * as schemas from "../../src/schemas/index.ts";
import { NOW_PG, NOW_Z, U1, U2 } from "./fixtures.ts";

describe("schemas index", () => {
  it("re-exports the integrations schemas", () => {
    expect(schemas.PlacesReq).toBe(PlacesReq);
    expect(schemas.MediaSignRes).toBe(MediaSignRes);
    expect(schemas.AffiliateClickReq).toBe(AffiliateClickReq);
    expect(schemas.PartnerPayoutDetailsReq).toBe(PartnerPayoutDetailsReq);
  });
});

describe("PlacesReq / PlacesRes (Part 2 §9.2)", () => {
  it("accepts autocomplete with an optional bias and trims the input", () => {
    const parsed = PlacesReq.parse({ op: "autocomplete", input: "  Society Cafe ", session_token: U1 });
    expect(parsed).toEqual({ op: "autocomplete", input: "Society Cafe", session_token: U1 });
    expect(
      PlacesReq.safeParse({
        op: "autocomplete",
        input: "ab",
        session_token: U1,
        near: { lat: 51.38, lng: -2.36 },
      }).success,
    ).toBe(true);
  });

  it("refuses short input, bad coordinates and unknown ops", () => {
    expect(PlacesReq.safeParse({ op: "autocomplete", input: "a", session_token: U1 }).success).toBe(false);
    expect(
      PlacesReq.safeParse({ op: "autocomplete", input: "abc", session_token: U1, near: { lat: 95, lng: 0 } })
        .success,
    ).toBe(false);
    expect(PlacesReq.safeParse({ op: "nearby", session_token: U1 }).success).toBe(false);
  });

  it("place ids cannot carry path or query characters", () => {
    expect(PlaceId.safeParse("ChIJdd4hrwug2EcRmSrV3Vo6llI").success).toBe(true);
    for (const bad of [
      "../places:autocomplete",
      "ChIJ?key=abcdef",
      "ChIJ/abcdefgh",
      "short",
      "x".repeat(301),
    ]) {
      expect(PlaceId.safeParse(bad).success).toBe(false);
    }
    expect(
      PlacesReq.safeParse({ op: "details", place_id: "ChIJdd4hrwug2EcR", session_token: U1 }).success,
    ).toBe(true);
  });

  it("accepts both result shapes and caps predictions at five", () => {
    const prediction = { place_id: "ChIJ1", main_text: "Cafe", secondary_text: "Bath" };
    expect(PlacesRes.safeParse({ predictions: [prediction] }).success).toBe(true);
    expect(PlacesRes.safeParse({ predictions: Array.from({ length: 6 }, () => prediction) }).success).toBe(
      false,
    );
    const place = {
      place_id: "ChIJ1",
      name: "Cafe",
      address_line1: "4 Kingsmead Square",
      town: "Bath",
      postcode: "BA1 2AB",
      country_code: "GB",
      lat: 51.38,
      lng: -2.36,
      phone: null,
      website: null,
      opening_hours: { mon: [["09:00", "17:00"]], tue: [] },
      photo_ref: null,
      chain_hint: null,
    };
    expect(PlacesRes.safeParse({ place }).success).toBe(true);
    expect(
      PlacesRes.safeParse({ place: { ...place, opening_hours: { mon: [["9am", "5pm"]] } } }).success,
    ).toBe(false);
    expect(PlacesRes.safeParse({ place: { ...place, country_code: "GBR" } }).success).toBe(false);
  });
});

describe("MediaSignReq / MediaSignRes (Part 2 §9.9, OQ-GAP-98)", () => {
  it("defaults content_type and strips client-chosen upload parameters", () => {
    const parsed = MediaSignReq.parse({
      target: "business_logo",
      entity_id: U1,
      folder: "x",
      public_id: "y",
    });
    expect(parsed).toEqual({ target: "business_logo", entity_id: U1, content_type: "image/jpeg" });
  });

  it("refuses unknown targets and content types", () => {
    expect(MediaSignReq.safeParse({ target: "event_image", entity_id: U1 }).success).toBe(false);
    expect(
      MediaSignReq.safeParse({ target: "case_photo", entity_id: U1, content_type: "image/gif" }).success,
    ).toBe(false);
  });

  it("accepts a Cloudinary or a Supabase ticket", () => {
    expect(
      MediaSignRes.safeParse({
        provider: "cloudinary",
        upload_url: "https://api.cloudinary.com/v1_1/stuco/image/upload",
        api_key: "123456",
        timestamp: 1_765_000_000,
        signature: "a".repeat(40),
        folder: `stuco/production/business/${U1}`,
        upload_preset: "logo_1x1",
        public_id: "abcdefghijklmnopqrst",
      }).success,
    ).toBe(true);
    expect(
      MediaSignRes.safeParse({
        provider: "supabase",
        bucket: "case-attachments",
        path: `${U1}/${U2}.png`,
        token: "t",
        signed_url: "https://project.supabase.co/storage/v1/object/upload/sign/case-attachments/x?token=t",
        expires_at: NOW_Z,
      }).success,
    ).toBe(true);
    expect(
      MediaSignRes.safeParse({
        provider: "cloudinary",
        upload_url: "https://api.cloudinary.com/v1_1/stuco/image/upload",
        api_key: "1",
        timestamp: 1,
        signature: "not-hex",
        folder: "f",
        upload_preset: "unsigned",
        public_id: "p",
      }).success,
    ).toBe(false);
  });
});

describe("AffiliateClickReq / AffiliateClickRes (Part 2 §7.4)", () => {
  it("accepts both sources with a platform", () => {
    expect(AffiliateClickReq.parse({ source: "affiliate", affiliate_offer_id: U1, platform: "ios" })).toEqual(
      {
        source: "affiliate",
        affiliate_offer_id: U1,
        platform: "ios",
      },
    );
    expect(AffiliateClickReq.safeParse({ source: "offer", offer_id: U1, platform: "web" }).success).toBe(
      true,
    );
  });

  it("refuses a missing platform or a mismatched id field", () => {
    expect(AffiliateClickReq.safeParse({ source: "offer", offer_id: U1 }).success).toBe(false);
    expect(
      AffiliateClickReq.safeParse({ source: "offer", affiliate_offer_id: U1, platform: "ios" }).success,
    ).toBe(false);
  });

  it("only http(s) URLs and well-formed click ids", () => {
    const ok = {
      url: "https://shop.example/deal",
      click_id: "stc_abcdefghijklmnopqrst",
      code: null,
      redemption_id: null,
    };
    expect(AffiliateClickRes.safeParse(ok).success).toBe(true);
    expect(AffiliateClickRes.safeParse({ ...ok, url: "javascript:alert(1)" }).success).toBe(false);
    expect(AffiliateClickRes.safeParse({ ...ok, click_id: "stc_ABC" }).success).toBe(false);
    expect(AffiliateClickRes.safeParse({ ...ok, click_id: null, redemption_id: U2 }).success).toBe(true);
  });
});

describe("PartnerPayoutDetailsReq / Res (Part 3 §12.3)", () => {
  const bank = {
    partner_id: U1,
    method: "bank",
    details: { account_name: "Bath Ski Society", sort_code: "12-34-56", account_number: "12345678" },
  };

  it("accepts each method", () => {
    expect(PartnerPayoutDetailsReq.safeParse(bank).success).toBe(true);
    expect(
      PartnerPayoutDetailsReq.safeParse({
        partner_id: U1,
        method: "paypal",
        details: { paypal_email: "a@b.co" },
      }).success,
    ).toBe(true);
    expect(
      PartnerPayoutDetailsReq.safeParse({
        partner_id: U1,
        method: "students_union",
        details: { union_name: "Bath SU", su_reference: "SKI-42" },
      }).success,
    ).toBe(true);
  });

  it("refuses unknown detail keys and details of another method", () => {
    expect(
      PartnerPayoutDetailsReq.safeParse({ ...bank, details: { ...bank.details, iban: "GB00" } }).success,
    ).toBe(false);
    expect(PartnerPayoutDetailsReq.safeParse({ ...bank, method: "paypal" }).success).toBe(false);
    expect(PartnerPayoutDetailsReq.safeParse({ ...bank, method: "cash" }).success).toBe(false);
  });

  it("the response carries last4 only", () => {
    const res = PartnerPayoutDetailsRes.parse({
      partner_id: U1,
      method: "bank",
      last4: "5678",
      updated_at: NOW_PG,
      details: { account_number: "12345678" },
    });
    expect(res).toEqual({ partner_id: U1, method: "bank", last4: "5678", updated_at: NOW_PG });
    expect(PartnerPayoutDetailsRes.safeParse({ ...res, last4: "12345" }).success).toBe(false);
  });
});
