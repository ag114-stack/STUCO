// Session storage adapters for supabase-js auth, with no React Native or Next.js imports.
//
// Callers inject the platform store:
//   - Expo apps: expo-secure-store, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`
//     (docs/architecture/mobile.md §4.3, "Secrets" row: refresh token lives in SecureStore).
//   - Next.js server: the request's cookie jar, through `CookieAdapter`
//     (docs/architecture/web.md §5.3: the session is carried in a cookie).
//
// Both platforms limit value size (iOS Keychain values via SecureStore are best kept under
// 2 KB; browsers cap a cookie at about 4 KB), while a supabase-js session (access token with
// the `stuco` claim, refresh token and user object) is often larger. `chunkedStorage` splits a
// value across `key.0`, `key.1`, … and reassembles it on read.

/**
 * Storage interface supabase-js accepts for `auth.storage` (structurally identical to its
 * `SupportedStorage`). Methods may be sync or async.
 */
export interface AuthStorage {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
  removeItem(key: string): void | Promise<void>;
  /** Tells supabase-js the store lives on a server (suppresses client-only warnings). */
  isServer?: boolean;
}

/** Upper bound on chunks read or cleaned up for one key (guards against a corrupt store). */
export const MAX_CHUNKS = 32;

export interface ChunkedStorageOptions {
  /** Maximum characters per stored value. */
  readonly chunkSize: number;
  readonly isServer?: boolean;
}

const chunkKey = (key: string, index: number): string => `${key}.${index}`;

/**
 * Wraps a size-limited store so that long values are split into chunks. A value that fits is
 * stored under `key` itself; a longer one under `key.0` … `key.{n-1}` (and `key` is removed).
 * Stale chunks from a previous, longer value are always removed.
 */
export function chunkedStorage(store: AuthStorage, options: ChunkedStorageOptions): AuthStorage {
  const { chunkSize } = options;
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new RangeError("chunkSize must be a positive integer");
  }

  async function removeChunksFrom(key: string, start: number): Promise<void> {
    for (let i = start; i < MAX_CHUNKS; i++) {
      const existing = await store.getItem(chunkKey(key, i));
      if (existing === null || existing === undefined) return;
      await store.removeItem(chunkKey(key, i));
    }
  }

  return {
    ...(options.isServer === undefined ? {} : { isServer: options.isServer }),

    async getItem(key) {
      const whole = await store.getItem(key);
      if (whole !== null && whole !== undefined) return whole;
      let out = "";
      let i = 0;
      for (; i < MAX_CHUNKS; i++) {
        const part = await store.getItem(chunkKey(key, i));
        if (part === null || part === undefined) break;
        out += part;
      }
      return i === 0 ? null : out;
    },

    async setItem(key, value) {
      if (value.length <= chunkSize) {
        await store.setItem(key, value);
        await removeChunksFrom(key, 0);
        return;
      }
      const count = Math.ceil(value.length / chunkSize);
      if (count > MAX_CHUNKS) throw new RangeError("Value too large for chunked storage");
      for (let i = 0; i < count; i++) {
        await store.setItem(chunkKey(key, i), value.slice(i * chunkSize, (i + 1) * chunkSize));
      }
      await store.removeItem(key);
      await removeChunksFrom(key, count);
    },

    async removeItem(key) {
      await store.removeItem(key);
      await removeChunksFrom(key, 0);
    },
  };
}

// ---------- Expo SecureStore ----------

/** The subset of `expo-secure-store` the adapter uses; pass the module itself. */
export interface SecureStoreLike {
  getItemAsync(key: string, options?: SecureStoreCallOptions): Promise<string | null>;
  setItemAsync(key: string, value: string, options?: SecureStoreCallOptions): Promise<void>;
  deleteItemAsync(key: string, options?: SecureStoreCallOptions): Promise<void>;
}

export interface SecureStoreCallOptions {
  keychainAccessible?: number;
}

export interface SecureStoreAdapterOptions {
  /**
   * Keychain accessibility constant from expo-secure-store. STUCO uses
   * `SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY` (docs/architecture/mobile.md §4.3). Required so
   * that the choice is always explicit at the call site.
   */
  readonly keychainAccessible: number;
  /** Characters per SecureStore value. Default 1800 (under the 2 KB guidance, leaving headroom). */
  readonly chunkSize?: number;
}

/** SecureStore keys may only contain letters, digits, `.`, `-` and `_`. */
const SECURE_STORE_KEY = /^[A-Za-z0-9._-]+$/;

/** Default SecureStore chunk size, in characters. */
export const SECURE_STORE_CHUNK_SIZE = 1800;

/**
 * Builds an `AuthStorage` on an injected expo-secure-store module. Use with `authPresets.native`.
 *
 * ```ts
 * import * as SecureStore from "expo-secure-store";
 * const storage = secureStoreAdapter(SecureStore, {
 *   keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
 * });
 * ```
 */
export function secureStoreAdapter(
  secureStore: SecureStoreLike,
  options: SecureStoreAdapterOptions,
): AuthStorage {
  const callOptions: SecureStoreCallOptions = { keychainAccessible: options.keychainAccessible };
  const checkKey = (key: string): string => {
    if (!SECURE_STORE_KEY.test(key)) throw new TypeError("Invalid SecureStore key");
    return key;
  };
  const base: AuthStorage = {
    getItem: (key) => secureStore.getItemAsync(checkKey(key), callOptions),
    setItem: (key, value) => secureStore.setItemAsync(checkKey(key), value, callOptions),
    removeItem: (key) => secureStore.deleteItemAsync(checkKey(key), callOptions),
  };
  return chunkedStorage(base, { chunkSize: options.chunkSize ?? SECURE_STORE_CHUNK_SIZE });
}

// ---------- Cookies (Next.js server) ----------

/** Cookie attributes passed to `CookieAdapter.set` / `remove`. */
export interface CookieOptions {
  readonly path: string;
  readonly sameSite: "lax" | "strict" | "none";
  readonly secure: boolean;
  readonly httpOnly: boolean;
  /** Seconds; 0 on removal. */
  readonly maxAge: number;
  readonly domain?: string;
}

/**
 * The request's cookie jar, injected by the caller (e.g. a thin wrapper over Next.js
 * `cookies()` in a route handler or server action). Server components cannot set cookies, so
 * their wrapper may make `set`/`remove` no-ops and leave refreshing to middleware.
 */
export interface CookieAdapter {
  get(name: string): string | null | undefined | Promise<string | null | undefined>;
  set(name: string, value: string, options: CookieOptions): void | Promise<void>;
  remove(name: string, options: CookieOptions): void | Promise<void>;
}

/**
 * Default session cookie attributes. Strictly necessary cookie (docs/architecture/web.md §5.6),
 * so no consent gate. `httpOnly` keeps the session away from page scripts; set it to false only
 * if a browser client must read the same cookie.
 */
export const DEFAULT_COOKIE_OPTIONS: CookieOptions = {
  path: "/",
  sameSite: "lax",
  secure: true,
  httpOnly: true,
  maxAge: 400 * 24 * 60 * 60, // the RFC 6265bis upper limit browsers enforce
};

/** Characters per cookie after URI-encoding, leaving room for the name and attributes. */
export const COOKIE_CHUNK_SIZE = 3000;

export interface CookieStorageOptions {
  readonly cookieOptions?: Partial<CookieOptions>;
  readonly chunkSize?: number;
}

/**
 * Builds a server-side `AuthStorage` on an injected cookie jar. Values are URI-encoded (session
 * JSON contains characters cookies cannot carry) and chunked under the 4 KB cookie limit.
 */
export function cookieStorage(cookies: CookieAdapter, options: CookieStorageOptions = {}): AuthStorage {
  const attrs: CookieOptions = { ...DEFAULT_COOKIE_OPTIONS, ...options.cookieOptions };
  const removal: CookieOptions = { ...attrs, maxAge: 0 };
  const raw: AuthStorage = {
    async getItem(name) {
      const value = await cookies.get(name);
      return value === undefined || value === null || value === "" ? null : value;
    },
    setItem: (name, value) => cookies.set(name, value, attrs),
    removeItem: (name) => cookies.remove(name, removal),
  };
  const chunked = chunkedStorage(raw, { chunkSize: options.chunkSize ?? COOKIE_CHUNK_SIZE, isServer: true });
  return {
    isServer: true,
    async getItem(key) {
      const encoded = await chunked.getItem(key);
      if (encoded === null) return null;
      try {
        return decodeURIComponent(encoded);
      } catch {
        return null; // corrupt or foreign cookie: behave as signed out
      }
    },
    setItem: (key, value) => chunked.setItem(key, encodeURIComponent(value)),
    removeItem: (key) => chunked.removeItem(key),
  };
}
