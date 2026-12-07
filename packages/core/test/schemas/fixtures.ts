// Shared test values for schema tests. All UUIDs are valid RFC 9562 v4 values.
export const U1 = "6f1c2c3e-8a4b-4c2d-9e1f-0a1b2c3d4e5f";
export const U2 = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";
export const U3 = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

export const NOW_Z = "2027-09-20T11:02:07.412Z";
/** How Postgres jsonb serialises timestamptz. */
export const NOW_PG = "2027-09-20T11:02:07.412345+00:00";

export const LOCATION = { lat: 51.3811, lng: -2.359, accuracy_m: 12, captured_at: NOW_Z, is_mocked: false };

export const REDEMPTION_RESULT = {
  redemption_id: U1,
  one_time_code: "4821",
  server_time: NOW_PG,
  redeemed_at: NOW_PG,
  method: "swipe",
  geo_result: "confirmed",
  offer_id: U2,
  offer_title: "20% off hot drinks",
  business_name: "Bath Beans",
  branch_name: "Milsom Street",
  first_name: "Sam",
  tier: "verified_student",
  left_shared: 12,
  left_branch: null,
  replayed: false,
};

export const OFFER_CARD = {
  id: U1,
  business_id: U2,
  business_name: "Bath Beans",
  business_slug: "bath-beans",
  logo_url: "https://res.cloudinary.com/stuco/logo.png",
  branch_id: U3,
  title: "20% off hot drinks",
  image_url: null,
  audience: "students_only",
  check_method: "swipe",
  frequency: "daily",
  starts_at: NOW_Z,
  ends_at: null,
  left: null,
  sold_out: false,
  locked: false,
  distance_m: 120,
};
