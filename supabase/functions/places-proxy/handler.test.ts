// Tests for `places-proxy` (API Part 2 §9.2; integration design §9.1.1). Google is stubbed in
// `t.net`; no request leaves the process.

import { assert, assertEquals } from "@std/assert";
import { createTestHarness, jsonResponse, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import {
  mapOpeningHours,
  mapPlace,
  mapPredictions,
  PLACES_AUTOCOMPLETE_FIELD_MASK,
  PLACES_AUTOCOMPLETE_URL,
  PLACES_DETAILS_FIELD_MASK,
  PLACES_LIMITS,
  placesCacheSize,
  resetPlacesCache,
} from "../_shared/places.ts";
import { handler, options } from "./handler.ts";

const KEY = `AIza${"0".repeat(35)}`;
const ENV = { GOOGLE_PLACES_API_KEY: KEY };
const SESSION = "6a4d2b9e-3c1f-4e8a-9b7d-0f1e2d3c4b5a";
const PLACE_ID = "ChIJdd4hrwug2EcRmSrV3Vo6llI";
const SEARCH = "Society Cafe Kingsmead";
const PLACES_HOST = "https://places.googleapis.com/";

const GOOGLE_AUTOCOMPLETE = {
  suggestions: [
    {
      placePrediction: {
        placeId: PLACE_ID,
        structuredFormat: {
          mainText: { text: "Society Cafe" },
          secondaryText: { text: "Kingsmead Square, Bath" },
        },
      },
    },
    {
      placePrediction: {
        placeId: "ChIJ0000000000000002",
        structuredFormat: { mainText: { text: "Only main" } },
      },
    },
    { queryPrediction: { text: { text: "ignored" } } },
    ...Array.from({ length: 6 }, (_, i) => ({
      placePrediction: {
        placeId: `ChIJextra00000000${i}`,
        structuredFormat: { mainText: { text: `Extra ${i}` }, secondaryText: { text: "Bath" } },
      },
    })),
  ],
};

const GOOGLE_DETAILS = {
  id: PLACE_ID,
  displayName: { text: "Society Cafe", languageCode: "en" },
  addressComponents: [
    { longText: "4", shortText: "4", types: ["street_number"] },
    { longText: "Kingsmead Square", shortText: "Kingsmead Sq", types: ["route"] },
    { longText: "Bath", shortText: "Bath", types: ["postal_town"] },
    { longText: "Bath and North East Somerset", shortText: "BANES", types: ["administrative_area_level_2"] },
    { longText: "United Kingdom", shortText: "GB", types: ["country", "political"] },
    { longText: "BA1 2AB", shortText: "BA1 2AB", types: ["postal_code"] },
  ],
  location: { latitude: 51.3816, longitude: -2.3622 },
  nationalPhoneNumber: "01225 000000",
  websiteUri: "https://example.test/cafe",
  regularOpeningHours: {
    periods: [
      { open: { day: 1, hour: 9, minute: 0 }, close: { day: 1, hour: 17, minute: 30 } },
      { open: { day: 1, hour: 7, minute: 0 }, close: { day: 1, hour: 8, minute: 0 } },
      { open: { day: 5, hour: 18, minute: 0 }, close: { day: 6, hour: 2, minute: 0 } },
      { open: { day: 0, hour: 10, minute: 0 }, close: { day: 0, hour: 16, minute: 0 } },
    ],
  },
  photos: [{ name: "places/ChIJ/photos/AbC123" }, { name: "places/ChIJ/photos/Second" }],
};

function student(t: TestHarness, options: { isAnonymous?: boolean } = {}): TestUser {
  return t.db.addUser({ isAnonymous: options.isAnonymous ?? false, claim: { roles: ["business_user"] } });
}

function stubGoogle(
  t: TestHarness,
  autocomplete: () => Response,
  details: () => Response = () => jsonResponse(200, GOOGLE_DETAILS),
) {
  t.net.on("POST", PLACES_AUTOCOMPLETE_URL, autocomplete);
  t.net.on("GET", /^https:\/\/places\.googleapis\.com\/v1\/places\/[^:]+$/, details);
}

function harness(env: Record<string, string | null> = ENV): TestHarness {
  resetPlacesCache();
  return createTestHarness({ env });
}

const autocompleteBody = (extra: Record<string, unknown> = {}) => ({
  op: "autocomplete",
  input: SEARCH,
  session_token: SESSION,
  ...extra,
});
const detailsBody = { op: "details", place_id: PLACE_ID, session_token: SESSION };

// ---------- Autocomplete ----------

Deno.test(
  "places-proxy: autocomplete maps predictions and sends the key, session, mask and UK limit",
  async () => {
    using t = harness();
    stubGoogle(t, () => jsonResponse(200, GOOGLE_AUTOCOMPLETE));
    const user = student(t);
    const res = await t.invoke(options, handler, { body: autocompleteBody(), user, idempotencyKey: null });
    assertEquals(res.status, 200);
    const data = res.data as {
      predictions: { place_id: string; main_text: string; secondary_text: string }[];
    };
    assertEquals(data.predictions.length, 5);
    assertEquals(data.predictions[0], {
      place_id: PLACE_ID,
      main_text: "Society Cafe",
      secondary_text: "Kingsmead Square, Bath",
    });
    assertEquals(data.predictions[1]?.secondary_text, "");
    const call = t.net.callsTo(PLACES_AUTOCOMPLETE_URL)[0];
    assert(call !== undefined);
    assertEquals(call.headers.get("X-Goog-Api-Key"), KEY);
    assertEquals(call.headers.get("X-Goog-FieldMask"), PLACES_AUTOCOMPLETE_FIELD_MASK);
    const sent = JSON.parse(call.bodyText) as Record<string, unknown>;
    assertEquals(sent["input"], SEARCH);
    assertEquals(sent["sessionToken"], SESSION);
    assertEquals(sent["includedRegionCodes"], ["gb"]);
    assertEquals(sent["languageCode"], "en-GB");
    assertEquals("locationBias" in sent, false);
    // The key and the search never reach a log line.
    t.logs.assertNotContains(KEY, SEARCH);
  },
);

Deno.test(
  "places-proxy: autocomplete biases around `near` only when given; coordinates never logged",
  async () => {
    using t = harness();
    stubGoogle(t, () => jsonResponse(200, { suggestions: [] }));
    const user = student(t);
    const res = await t.invoke(options, handler, {
      body: autocompleteBody({ near: { lat: 51.381234, lng: -2.359876 } }),
      user,
      idempotencyKey: null,
    });
    assertEquals(res.status, 200);
    assertEquals(res.data, { predictions: [] });
    const sent = JSON.parse(t.net.callsTo(PLACES_AUTOCOMPLETE_URL)[0]?.bodyText ?? "{}") as Record<
      string,
      unknown
    >;
    assertEquals(sent["locationBias"], {
      circle: { center: { latitude: 51.381234, longitude: -2.359876 }, radius: 30000 },
    });
    t.logs.assertNotContains("51.381234", "-2.359876", SEARCH);
  },
);

// ---------- Details ----------

Deno.test("places-proxy: details maps every field and caches the place for the next call", async () => {
  using t = harness();
  stubGoogle(t, () => jsonResponse(500, {}));
  const user = student(t);
  const res = await t.invoke(options, handler, { body: detailsBody, user, idempotencyKey: null });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    place: {
      place_id: PLACE_ID,
      name: "Society Cafe",
      address_line1: "4 Kingsmead Square",
      town: "Bath",
      postcode: "BA1 2AB",
      country_code: "GB",
      lat: 51.3816,
      lng: -2.3622,
      phone: "01225 000000",
      website: "https://example.test/cafe",
      opening_hours: {
        mon: [
          ["07:00", "08:00"],
          ["09:00", "17:30"],
        ],
        tue: [],
        wed: [],
        thu: [],
        fri: [["18:00", "23:59"]],
        sat: [],
        sun: [["10:00", "16:00"]],
      },
      photo_ref: "places/ChIJ/photos/AbC123",
      chain_hint: null,
    },
  });
  const detailsCalls = t.net.callsTo(`${PLACES_HOST}v1/places/${PLACE_ID}`);
  assertEquals(detailsCalls.length, 1);
  const url = new URL(detailsCalls[0]?.url ?? "");
  assertEquals(url.searchParams.get("sessionToken"), SESSION);
  assertEquals(url.searchParams.get("languageCode"), "en-GB");
  assertEquals(url.searchParams.get("regionCode"), "gb");
  assertEquals(detailsCalls[0]?.headers.get("X-Goog-FieldMask"), PLACES_DETAILS_FIELD_MASK);
  assertEquals(detailsCalls[0]?.headers.get("X-Goog-Api-Key"), KEY);

  // Second call within the TTL: served from the in-function cache, no fetch.
  const again = await t.invoke(options, handler, { body: detailsBody, user, idempotencyKey: null });
  assertEquals(again.status, 200);
  assertEquals(again.data, res.data);
  assertEquals(t.net.callsTo(`${PLACES_HOST}v1/places/${PLACE_ID}`).length, 1);
  t.logs.assertNotContains("01225 000000", "Kingsmead");
});

Deno.test("places-proxy: opening-hours edge cases (always open, after midnight, none)", () => {
  assertEquals(mapOpeningHours(undefined), null);
  assertEquals(mapOpeningHours([]), null);
  const always = mapOpeningHours([{ open: { day: 0, hour: 0, minute: 0 } }]);
  assertEquals(always?.mon, [["00:00", "23:59"]]);
  assertEquals(always?.sun, [["00:00", "23:59"]]);
  // Closes at 24:00 / midnight the next day → "23:59" on the opening day.
  const late = mapOpeningHours([
    { open: { day: 3, hour: 20, minute: 0 }, close: { day: 4, hour: 0, minute: 0 } },
    { open: { day: 2, hour: 9, minute: 5 }, close: { day: 2, hour: 24, minute: 0 } },
  ]);
  assertEquals(late?.wed, [["20:00", "23:59"]]);
  assertEquals(late?.tue, [["09:05", "23:59"]]);
});

Deno.test("places-proxy: mappers tolerate gaps and refuse bad shapes", () => {
  const minimal = mapPlace({
    id: PLACE_ID,
    displayName: { text: "Corner Shop" },
    addressComponents: [
      { longText: "Unit 3 Old Mill", types: ["premise"] },
      { longText: "Bath", types: ["locality"] },
      { shortText: "gb", types: ["country"] },
    ],
    location: { latitude: 51.38, longitude: -2.36 },
    websiteUri: "javascript:alert(1)",
  });
  assertEquals(minimal.address_line1, "Unit 3 Old Mill");
  assertEquals(minimal.town, "Bath");
  assertEquals(minimal.postcode, "");
  assertEquals(minimal.country_code, "GB");
  assertEquals(minimal.website, null);
  assertEquals(minimal.phone, null);
  assertEquals(minimal.opening_hours, null);
  assertEquals(minimal.photo_ref, null);
  for (const bad of [
    {},
    { ...GOOGLE_DETAILS, location: undefined },
    { ...GOOGLE_DETAILS, addressComponents: [] },
  ]) {
    let code = "";
    try {
      mapPlace(bad);
    } catch (e) {
      code = (e as { code: string }).code;
    }
    assertEquals(code, "places_unavailable");
  }
  let code = "";
  try {
    mapPredictions({ suggestions: "nope" });
  } catch (e) {
    code = (e as { code: string }).code;
  }
  assertEquals(code, "places_unavailable");
  assertEquals(mapPredictions({}), []);
});

Deno.test("places-proxy: the details cache is bounded", async () => {
  using t = harness();
  const saved = { ...PLACES_LIMITS };
  PLACES_LIMITS.cacheMax = 2;
  try {
    stubGoogle(t, () => jsonResponse(500, {}));
    const user = student(t);
    for (const id of ["ChIJplace000001", "ChIJplace000002", "ChIJplace000003"]) {
      const res = await t.invoke(options, handler, {
        body: { ...detailsBody, place_id: id },
        user,
        idempotencyKey: null,
      });
      assertEquals(res.status, 200);
    }
    assertEquals(placesCacheSize(), 2);
  } finally {
    Object.assign(PLACES_LIMITS, saved);
  }
});

// ---------- Callers ----------

Deno.test("places-proxy: 401 without a session, no Google call", async () => {
  using t = harness();
  const res = await t.invoke(options, handler, { body: autocompleteBody(), idempotencyKey: null });
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.net.callsTo(PLACES_HOST).length, 0);
});

Deno.test(
  "places-proxy: staff devices are refused (revoked or not) before any limit or Google call",
  async () => {
    using t = harness();
    stubGoogle(t, () => jsonResponse(200, GOOGLE_AUTOCOMPLETE));
    const device = t.db.addUser({ claim: { roles: ["staff_device"] } });
    t.db.setTable("staff_devices", [
      { id: crypto.randomUUID(), auth_user_id: device.id, revoked_at: new Date().toISOString() },
    ]);
    const res = await t.invoke(options, handler, {
      body: autocompleteBody(),
      user: device,
      client: "business-ios/1.0.0",
      idempotencyKey: null,
    });
    assertEquals(res.status, 403);
    assertEquals(res.error?.code, "forbidden");
    assertEquals(t.net.callsTo(PLACES_HOST).length, 0);
    assertEquals(t.db.rpcCalls("svc_hit_rate_limit").length, 0);
  },
);

Deno.test(
  "places-proxy: anonymous wizard sessions count the user and IP limits; signed-in users only the user limit",
  async () => {
    using t = harness();
    stubGoogle(t, () => jsonResponse(200, { suggestions: [] }));
    const anon = student(t, { isAnonymous: true });
    const ok1 = await t.invoke(options, handler, {
      body: autocompleteBody(),
      user: anon,
      ip: "203.0.113.7",
      idempotencyKey: null,
    });
    assertEquals(ok1.status, 200);
    const keys = t.db.rpcCalls("svc_hit_rate_limit").map((c) => String(c.args["p_key"]));
    assertEquals(keys.length, 2);
    assert(keys[0]?.startsWith("places-proxy:user:"));
    assert(keys[1]?.startsWith("places-proxy:ip:"));
    assert(!keys.some((k) => k.includes("203.0.113.7")));

    const signedIn = student(t);
    await t.invoke(options, handler, { body: autocompleteBody(), user: signedIn, idempotencyKey: null });
    assertEquals(t.db.rpcCalls("svc_hit_rate_limit").length, 3);
    t.logs.assertNotContains("203.0.113.7");
  },
);

Deno.test(
  "places-proxy: the 61st call in an hour is 429 with Retry-After, without calling Google",
  async () => {
    using t = harness();
    stubGoogle(t, () => jsonResponse(200, { suggestions: [] }));
    const user = student(t);
    for (let i = 0; i < 60; i++) {
      const res = await t.invoke(options, handler, { body: autocompleteBody(), user, idempotencyKey: null });
      assertEquals(res.status, 200);
    }
    const before = t.net.callsTo(PLACES_HOST).length;
    const res = await t.invoke(options, handler, { body: autocompleteBody(), user, idempotencyKey: null });
    assertEquals(res.status, 429);
    assertEquals(res.error?.code, "rate_limited");
    assert(Number(res.headers.get("Retry-After")) >= 1);
    assertEquals(t.net.callsTo(PLACES_HOST).length, before);
  },
);

// ---------- Validation ----------

Deno.test(
  "places-proxy: 422 for bad bodies, a path-like place id included, without calling Google",
  async () => {
    using t = harness();
    stubGoogle(t, () => jsonResponse(200, GOOGLE_AUTOCOMPLETE));
    const user = student(t);
    for (const body of [
      {},
      { op: "nearby" },
      autocompleteBody({ input: "a" }),
      autocompleteBody({ session_token: "nope" }),
      autocompleteBody({ near: { lat: 91, lng: 0 } }),
      { ...detailsBody, place_id: "../../places:autocomplete" },
      { ...detailsBody, place_id: "ChIJ?key=x" },
      { ...detailsBody, place_id: "short" },
    ]) {
      const res = await t.invoke(options, handler, { body, user, idempotencyKey: null });
      assertEquals(res.status, 422, JSON.stringify(body));
      assertEquals(res.error?.code, "validation_failed");
    }
    const big = await t.invoke(options, handler, {
      body: { ...autocompleteBody(), pad: "x".repeat(70 * 1024) },
      user,
      idempotencyKey: null,
    });
    assertEquals(big.status, 413);
    assertEquals(big.error?.code, "payload_too_large");
    assertEquals(t.net.callsTo(PLACES_HOST).length, 0);
  },
);

// ---------- Google failures ----------

Deno.test("places-proxy: missing key → 503 places_unavailable and no Google call", async () => {
  using t = harness({});
  stubGoogle(t, () => jsonResponse(200, GOOGLE_AUTOCOMPLETE));
  const user = student(t);
  const res = await t.invoke(options, handler, { body: autocompleteBody(), user, idempotencyKey: null });
  assertEquals(res.status, 503);
  assertEquals(res.error?.code, "places_unavailable");
  assertEquals(t.net.callsTo(PLACES_HOST).length, 0);
});

Deno.test("places-proxy: Google 500, bad JSON, network failure and bad shape → 503", async () => {
  for (const reply of [
    () => jsonResponse(500, { error: { message: "boom" } }),
    () => new Response("not json", { status: 200 }),
    () => jsonResponse(200, { suggestions: [{ placePrediction: { placeId: 42 } }] }),
    (): Response => {
      throw new TypeError("network down");
    },
  ]) {
    using t = harness();
    stubGoogle(t, reply, reply);
    const user = student(t);
    const auto = await t.invoke(options, handler, { body: autocompleteBody(), user, idempotencyKey: null });
    assertEquals(auto.status, 503);
    assertEquals(auto.error?.code, "places_unavailable");
    const details = await t.invoke(options, handler, { body: detailsBody, user, idempotencyKey: null });
    assertEquals(details.status, 503);
    assertEquals(details.error?.code, "places_unavailable");
    t.logs.assertNotContains("boom", SEARCH);
  }
});

Deno.test("places-proxy: a Google timeout → 503 places_unavailable", async () => {
  using t = harness();
  const saved = { ...PLACES_LIMITS };
  PLACES_LIMITS.timeoutMs = 20;
  try {
    t.net.on(
      "POST",
      PLACES_AUTOCOMPLETE_URL,
      (req) =>
        new Promise<Response>((_, reject) => {
          req.signal.addEventListener("abort", () => reject(req.signal.reason));
        }),
    );
    const user = student(t);
    const res = await t.invoke(options, handler, { body: autocompleteBody(), user, idempotencyKey: null });
    assertEquals(res.status, 503);
    assertEquals(res.error?.code, "places_unavailable");
  } finally {
    Object.assign(PLACES_LIMITS, saved);
  }
});
