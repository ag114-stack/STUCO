// Google Places (API New) client for `places-proxy` only (API Part 2 §9.2; founder decisions
// 2026-12-08 §3.2: "Places only via places-proxy, short in-function cache, no cache table;
// store the place id"; integration design §9.1.1). PRQ: BP-06, BP-07, BP-17.
//
// - The server key (GOOGLE_PLACES_API_KEY) is sent in `X-Goog-Api-Key` and never leaves the
//   function; the apps never see it.
// - Field masks are limited to the fields PlacesRes needs (cost control, §9.2).
// - Place details are cached per isolate in memory (10 minutes, at most 500 places, keyed by
//   place id). Nothing is persisted: there is no cache table. Autocomplete is never cached.
// - Any Google non-2xx, a timeout (3 s), a network failure or an unexpected shape throws
//   503 `places_unavailable`; the app falls back to manual entry. The error cause is a short
//   code (`google_http_<status>`, `google_timeout`, `google_shape`), never Google's text.
// - The search text, the `near` coordinates and the results are never logged.
//
// The mappers are pure and exported for tests.

import { z } from "zod";
import type { OpeningHours } from "@stuco/core/schemas/business.ts";
import type { PlaceDetails, PlacePrediction } from "@stuco/core/schemas/integrations.ts";
import { WEEKDAY_VALUES, type Weekday } from "@stuco/core/domain/checks.ts";
import { ApiError } from "./errors.ts";

export const PLACES_API = "https://places.googleapis.com/v1";
export const PLACES_AUTOCOMPLETE_URL = `${PLACES_API}/places:autocomplete`;
export const PLACES_AUTOCOMPLETE_FIELD_MASK =
  "suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat";
export const PLACES_DETAILS_FIELD_MASK =
  "id,displayName,addressComponents,location,nationalPhoneNumber,websiteUri,regularOpeningHours.periods,photos.name";
/** At most this many predictions are returned. */
export const PLACES_MAX_PREDICTIONS = 5;
/** Location bias radius around `near` (metres). */
export const PLACES_BIAS_RADIUS_M = 30_000;
/** Opening intervals kept per day (branch opening hours allow six). */
export const PLACES_MAX_INTERVALS_PER_DAY = 6;
/** Request timeout and details cache bounds. Mutable for tests only. */
export const PLACES_LIMITS = { timeoutMs: 3000, cacheTtlMs: 10 * 60 * 1000, cacheMax: 500 };

// ---------- Google response shapes (only the fields we ask for) ----------

const LocalizedText = z.object({ text: z.string() });

const AutocompleteResponse = z.object({
  suggestions: z
    .array(
      z.object({
        placePrediction: z
          .object({
            placeId: z.string().min(1),
            structuredFormat: z
              .object({ mainText: LocalizedText, secondaryText: LocalizedText.optional() })
              .optional(),
            text: LocalizedText.optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});

const Point = z.object({
  day: z.number().int().min(0).max(6),
  hour: z.number().int().min(0).max(24),
  minute: z.number().int().min(0).max(59),
});

const DetailsResponse = z.object({
  id: z.string().min(1),
  displayName: LocalizedText,
  addressComponents: z
    .array(
      z.object({
        longText: z.string().optional(),
        shortText: z.string().optional(),
        types: z.array(z.string()),
      }),
    )
    .optional(),
  location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }),
  nationalPhoneNumber: z.string().optional(),
  websiteUri: z.string().optional(),
  regularOpeningHours: z
    .object({ periods: z.array(z.object({ open: Point, close: Point.optional() })).optional() })
    .optional(),
  photos: z.array(z.object({ name: z.string() })).optional(),
});
type GooglePeriod = { open: z.infer<typeof Point>; close?: z.infer<typeof Point> | undefined };

// ---------- Pure mappers ----------

/** Google predictions → PlacePrediction (at most five). Throws on an unexpected shape. */
export function mapPredictions(json: unknown): PlacePrediction[] {
  const parsed = AutocompleteResponse.safeParse(json);
  if (!parsed.success) throw new ApiError("places_unavailable", { cause: "google_shape" });
  const out: PlacePrediction[] = [];
  for (const suggestion of parsed.data.suggestions ?? []) {
    const p = suggestion.placePrediction;
    if (p === undefined) continue; // query predictions are not asked for
    const main = p.structuredFormat?.mainText.text ?? p.text?.text;
    if (main === undefined) continue;
    out.push({
      place_id: p.placeId,
      main_text: main,
      secondary_text: p.structuredFormat?.secondaryText?.text ?? "",
    });
    if (out.length === PLACES_MAX_PREDICTIONS) break;
  }
  return out;
}

/** Google day numbers start on Sunday (0). */
const GOOGLE_DAYS: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function hhmm(hour: number, minute: number): string {
  if (hour >= 24) return "23:59";
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/**
 * Google `regularOpeningHours.periods` → `{ mon: [["09:00","17:00"]], … }` (every day present;
 * a closed day is `[]`). A period that closes on a later day (after midnight) closes at
 * "23:59" on its opening day. A period with no `close` means open around the clock (Google's
 * always-open form): every day becomes `[["00:00","23:59"]]`. Null when Google has no hours.
 */
export function mapOpeningHours(periods: readonly GooglePeriod[] | undefined): OpeningHours | null {
  if (periods === undefined || periods.length === 0) return null;
  const days = Object.fromEntries(WEEKDAY_VALUES.map((d) => [d, [] as [string, string][]])) as Record<
    Weekday,
    [string, string][]
  >;
  if (periods.some((p) => p.close === undefined)) {
    for (const d of WEEKDAY_VALUES) days[d] = [["00:00", "23:59"]];
    return days;
  }
  for (const period of periods) {
    const day = GOOGLE_DAYS[period.open.day] as Weekday;
    const open = hhmm(period.open.hour, period.open.minute);
    const close = period.close as z.infer<typeof Point>;
    const closesSameDay = close.day === period.open.day && hhmm(close.hour, close.minute) > open;
    days[day].push([open, closesSameDay ? hhmm(close.hour, close.minute) : "23:59"]);
  }
  for (const d of WEEKDAY_VALUES) {
    days[d] = days[d].sort((a, b) => a[0].localeCompare(b[0])).slice(0, PLACES_MAX_INTERVALS_PER_DAY);
  }
  return days;
}

type Component = { longText?: string | undefined; shortText?: string | undefined; types: string[] };

function component(
  components: readonly Component[],
  type: string,
  form: "long" | "short" = "long",
): string | null {
  const found = components.find((c) => c.types.includes(type));
  const value =
    form === "long" ? (found?.longText ?? found?.shortText) : (found?.shortText ?? found?.longText);
  return value === undefined || value.trim() === "" ? null : value.trim();
}

function httpUrlOrNull(value: string | undefined): string | null {
  if (value === undefined) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Google place details → PlaceDetails. Throws `places_unavailable` on an unexpected shape. */
export function mapPlace(json: unknown): PlaceDetails {
  const parsed = DetailsResponse.safeParse(json);
  if (!parsed.success) throw new ApiError("places_unavailable", { cause: "google_shape" });
  const g = parsed.data;
  const components = g.addressComponents ?? [];
  const street = [component(components, "street_number"), component(components, "route")]
    .filter((part): part is string => part !== null)
    .join(" ");
  const country = component(components, "country", "short")?.toUpperCase() ?? null;
  if (country === null || !/^[A-Z]{2}$/.test(country)) {
    throw new ApiError("places_unavailable", { cause: "google_shape" });
  }
  return {
    place_id: g.id,
    name: g.displayName.text,
    address_line1: street !== "" ? street : (component(components, "premise") ?? ""),
    town: component(components, "postal_town") ?? component(components, "locality") ?? "",
    postcode: component(components, "postal_code") ?? "",
    country_code: country,
    lat: g.location.latitude,
    lng: g.location.longitude,
    phone: g.nationalPhoneNumber?.trim() || null,
    website: httpUrlOrNull(g.websiteUri),
    opening_hours: mapOpeningHours(g.regularOpeningHours?.periods),
    photo_ref: g.photos?.[0]?.name ?? null,
    chain_hint: null, // chain detection is P1b
  };
}

// ---------- Client ----------

async function googleFetch(url: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(PLACES_LIMITS.timeoutMs) });
  } catch (thrown) {
    const timeout = thrown instanceof DOMException && thrown.name === "TimeoutError";
    throw new ApiError("places_unavailable", { cause: timeout ? "google_timeout" : "google_network" });
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new ApiError("places_unavailable", { cause: `google_http_${response.status}` });
  }
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new ApiError("places_unavailable", { cause: "google_shape" });
  }
}

export interface AutocompleteInput {
  readonly input: string;
  readonly sessionToken: string;
  readonly near?: { readonly lat: number; readonly lng: number } | undefined;
}

/** Autocomplete restricted to the UK, English (GB), biased to `near` when given. */
export async function placesAutocomplete(
  apiKey: string,
  query: AutocompleteInput,
): Promise<PlacePrediction[]> {
  const body: Record<string, unknown> = {
    input: query.input,
    sessionToken: query.sessionToken,
    includedRegionCodes: ["gb"],
    languageCode: "en-GB",
  };
  if (query.near !== undefined) {
    body["locationBias"] = {
      circle: {
        center: { latitude: query.near.lat, longitude: query.near.lng },
        radius: PLACES_BIAS_RADIUS_M,
      },
    };
  }
  const json = await googleFetch(PLACES_AUTOCOMPLETE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": apiKey,
      "X-Goog-FieldMask": PLACES_AUTOCOMPLETE_FIELD_MASK,
    },
    body: JSON.stringify(body),
  });
  return mapPredictions(json);
}

const detailsCache = new Map<string, { readonly place: PlaceDetails; readonly expiresAt: number }>();

/** Clears the per-isolate details cache (tests). */
export function resetPlacesCache(): void {
  detailsCache.clear();
}

/** Number of cached places (tests). */
export function placesCacheSize(): number {
  return detailsCache.size;
}

/**
 * Place details, served from the per-isolate cache when fresh. `placeId` must already have
 * passed core's PlaceId pattern (no path characters); it is URL-encoded anyway.
 */
export async function placeDetails(
  apiKey: string,
  placeId: string,
  sessionToken: string,
  nowMs = Date.now(),
): Promise<PlaceDetails> {
  const cached = detailsCache.get(placeId);
  if (cached !== undefined && cached.expiresAt > nowMs) return cached.place;
  if (cached !== undefined) detailsCache.delete(placeId);

  const url = new URL(`${PLACES_API}/places/${encodeURIComponent(placeId)}`);
  url.searchParams.set("sessionToken", sessionToken);
  url.searchParams.set("languageCode", "en-GB");
  url.searchParams.set("regionCode", "gb");
  const json = await googleFetch(url.href, {
    method: "GET",
    headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": PLACES_DETAILS_FIELD_MASK },
  });
  const place = mapPlace(json);

  while (detailsCache.size >= PLACES_LIMITS.cacheMax) {
    const oldest = detailsCache.keys().next();
    if (oldest.done === true) break;
    detailsCache.delete(oldest.value);
  }
  detailsCache.set(placeId, { place, expiresAt: nowMs + PLACES_LIMITS.cacheTtlMs });
  return place;
}
