// TanStack Query key factories and cache rules (`@stuco/api/queries`).
//
// Source: docs/architecture/mobile.md §4.3 ("Query keys" and "Cache rules"). Keys are plain
// readonly tuples, so this file has no dependency on @tanstack/*. They are hierarchical: each
// `all` key is a prefix of the narrower keys below it, so
// `queryClient.invalidateQueries({ queryKey: queryKeys.feed.all })` invalidates every feed.
//
// Keys hold IDs and a filters hash only: never coordinates, names or free text, because the
// persisted cache (MMKV) and dev tooling can expose them (CLAUDE.md §3).

import type { ContentStatus } from "@stuco/core/domain";
import { sha256 } from "@stuco/core/qr";

export const queryKeys = {
  /** `['feed', cityId, filtersHash]`: the nearby feed for a city and filter set. */
  feed: {
    all: ["feed"] as const,
    city: (cityId: string) => ["feed", cityId] as const,
    list: (cityId: string, filtersHash: string) => ["feed", cityId, filtersHash] as const,
  },
  /** `['offer', offerId]`: offer detail. */
  offer: {
    all: ["offer"] as const,
    detail: (offerId: string) => ["offer", offerId] as const,
  },
  /** `['branch', branchId]`: branch page. */
  branch: {
    all: ["branch"] as const,
    detail: (branchId: string) => ["branch", branchId] as const,
  },
  /** `['brand', brandId]`: brand page (`get_brand_page`); `brandId` is the business id. */
  brand: {
    all: ["brand"] as const,
    detail: (brandId: string) => ["brand", brandId] as const,
  },
  /** `['wallet', userId]`: the signed-in student's wallet. */
  wallet: {
    all: ["wallet"] as const,
    user: (userId: string) => ["wallet", userId] as const,
  },
  /** `['punch', userId]`: the signed-in student's punch cards. */
  punch: {
    all: ["punch"] as const,
    user: (userId: string) => ["punch", userId] as const,
  },
  /** `['cases', 'mine']`: the signed-in user's reports and cases. */
  cases: {
    all: ["cases"] as const,
    mine: () => ["cases", "mine"] as const,
  },
  /** `['biz', businessId, 'offers', status]`: a business's offers by `content_status`. */
  biz: {
    all: ["biz"] as const,
    business: (businessId: string) => ["biz", businessId] as const,
    offers: (businessId: string) => ["biz", businessId, "offers"] as const,
    offersByStatus: (businessId: string, status: ContentStatus) =>
      ["biz", businessId, "offers", status] as const,
  },
  /** `['settings']`: client-visible settings (`get_client_settings()`). */
  settings: {
    all: ["settings"] as const,
  },
  /** `['flags']`: feature flags for the UI (the server still enforces them, API §1.12). */
  flags: {
    all: ["flags"] as const,
  },
  /** `['app_config']`: minimum/recommended versions and maintenance mode. */
  appConfig: {
    all: ["app_config"] as const,
  },
} as const;

type KeyOf<T> = T extends readonly unknown[] ? T : T extends (...args: never[]) => infer R ? R : never;
type KeysIn<T> = { [K in keyof T]: KeyOf<T[K]> }[keyof T];

/** Union of every key shape the factory can produce. */
export type StucoQueryKey = {
  [K in keyof typeof queryKeys]: KeysIn<(typeof queryKeys)[K]>;
}[keyof typeof queryKeys];

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/**
 * `staleTime` per data kind, in milliseconds. Source: docs/architecture/mobile.md §4.3 cache
 * rules table (one row per key; drift-tested) and founder decisions 2026-12-08 §3.2 (cases 30 s,
 * business offer lists 30 s, brand page 5 min).
 */
export const STALE_TIME_MS = {
  /** Feed / nearby: 60 s. */
  feed: 60 * SECOND,
  /** Offer detail: 30 s (live stock arrives over Realtime `stock:offer:{id}`). */
  offer: 30 * SECOND,
  /** Wallet: 0 s, always revalidate (updated live via `wallet:user:{id}`). */
  wallet: 0,
  /** Punch cards: 0 s, always revalidate. */
  punch: 0,
  /** Branch page: 5 min. */
  branch: 5 * MINUTE,
  /** Brand page: 5 min. */
  brand: 5 * MINUTE,
  /** `['cases', 'mine']`: 30 s. */
  cases: 30 * SECOND,
  /** `['biz', id, 'offers', status]`: 30 s. */
  biz: 30 * SECOND,
  /** Settings: 10 min. */
  settings: 10 * MINUTE,
  /** Flags: 10 min. */
  flags: 10 * MINUTE,
  /** app_config: 1 h. */
  appConfig: 60 * MINUTE,
} as const satisfies Partial<Record<keyof typeof queryKeys, number>>;

/**
 * The feed is refetched when the user moves more than this distance, as well as on return to the
 * foreground. Source: docs/architecture/mobile.md §4.3 cache rules ("more than 300 m"). A UI
 * refresh trigger only; the server decides radius and eligibility (CLAUDE.md rule 1).
 */
export const FEED_REFETCH_DISTANCE_M = 300;

/** Values a feed filter may take. */
export type FilterValue = string | number | boolean | null | readonly (string | number | boolean)[];

/** Canonical JSON with sorted keys; `undefined` entries and empty arrays are dropped. */
function canonical(filters: Readonly<Record<string, FilterValue | undefined>>): string {
  const entries = Object.keys(filters)
    .sort()
    .flatMap((key) => {
      const value = filters[key];
      if (value === undefined) return [];
      if (Array.isArray(value)) {
        if (value.length === 0) return [];
        return [[key, [...value].map(String).sort()] as const];
      }
      return [[key, value] as const];
    });
  return JSON.stringify(entries);
}

function utf8(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
  }
  return Uint8Array.from(out);
}

/**
 * Stable `filtersHash` for `queryKeys.feed.list`: the same filters in any key or array order give
 * the same 16-hex-character hash, and the key never carries the raw filter values.
 */
export function hashFilters(filters: Readonly<Record<string, FilterValue | undefined>>): string {
  const digest = sha256(utf8(canonical(filters)));
  let hex = "";
  for (let i = 0; i < 8; i++) hex += digest[i]!.toString(16).padStart(2, "0");
  return hex;
}
