import { describe, expect, it } from "vitest";
import {
  chunkedStorage,
  cookieStorage,
  DEFAULT_COOKIE_OPTIONS,
  secureStoreAdapter,
  type AuthStorage,
  type CookieOptions,
  type SecureStoreCallOptions,
} from "../supabase/storage.ts";

function memory(): AuthStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("chunkedStorage", () => {
  it("stores short values whole and long values in chunks, then reassembles them", async () => {
    const raw = memory();
    const store = chunkedStorage(raw, { chunkSize: 4 });
    await store.setItem("s", "abc");
    expect([...raw.map.keys()]).toEqual(["s"]);
    expect(await store.getItem("s")).toBe("abc");

    await store.setItem("s", "abcdefghij");
    expect([...raw.map.keys()].sort()).toEqual(["s.0", "s.1", "s.2"]);
    expect(await store.getItem("s")).toBe("abcdefghij");

    await store.setItem("s", "abcde"); // shorter: stale s.2 removed
    expect([...raw.map.keys()].sort()).toEqual(["s.0", "s.1"]);
    expect(await store.getItem("s")).toBe("abcde");

    await store.setItem("s", "ab"); // fits again: chunks removed
    expect([...raw.map.keys()]).toEqual(["s"]);

    await store.removeItem("s");
    expect(raw.map.size).toBe(0);
    expect(await store.getItem("s")).toBeNull();
  });

  it("rejects bad chunk sizes and oversized values", async () => {
    expect(() => chunkedStorage(memory(), { chunkSize: 0 })).toThrow(RangeError);
    const store = chunkedStorage(memory(), { chunkSize: 1 });
    await expect(store.setItem("k", "x".repeat(100))).rejects.toThrow(RangeError);
  });
});

describe("secureStoreAdapter", () => {
  it("passes the keychain accessibility option on every call and chunks large sessions", async () => {
    const map = new Map<string, string>();
    const seen: (SecureStoreCallOptions | undefined)[] = [];
    const secureStore = {
      getItemAsync: async (k: string, o?: SecureStoreCallOptions) => (seen.push(o), map.get(k) ?? null),
      setItemAsync: async (k: string, v: string, o?: SecureStoreCallOptions) =>
        void (seen.push(o), map.set(k, v)),
      deleteItemAsync: async (k: string, o?: SecureStoreCallOptions) => void (seen.push(o), map.delete(k)),
    };
    const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 6; // stand-in for the expo-secure-store constant
    const store = secureStoreAdapter(secureStore, { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    const session = JSON.stringify({ access_token: "a".repeat(2500), refresh_token: "r".repeat(40) });
    await store.setItem("sb-127-auth-token", session);
    expect([...map.keys()].every((k) => k.startsWith("sb-127-auth-token."))).toBe(true);
    expect([...map.values()].every((v) => v.length <= 1800)).toBe(true);
    expect(await store.getItem("sb-127-auth-token")).toBe(session);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((o) => o?.keychainAccessible === WHEN_UNLOCKED_THIS_DEVICE_ONLY)).toBe(true);
    await expect(store.getItem("bad key!")).rejects.toThrow(TypeError);
  });
});

describe("cookieStorage", () => {
  it("URI-encodes, chunks under the cookie limit and removes with maxAge 0", async () => {
    const jar = new Map<string, string>();
    const sets: CookieOptions[] = [];
    const removes: CookieOptions[] = [];
    const store = cookieStorage(
      {
        get: (n) => jar.get(n),
        set: (n, v, o) => void (sets.push(o), jar.set(n, v)),
        remove: (n, o) => void (removes.push(o), jar.delete(n)),
      },
      { chunkSize: 100 },
    );
    expect(store.isServer).toBe(true);
    const session = JSON.stringify({ token: "é; x".repeat(40) });
    await store.setItem("sb-auth", session);
    expect([...jar.values()].every((v) => v.length <= 100 && !/[;\s"]/.test(v))).toBe(true);
    expect(await store.getItem("sb-auth")).toBe(session);
    expect(sets.every((o) => o.httpOnly && o.secure && o.path === "/" && o.sameSite === "lax")).toBe(true);
    expect(sets[0]!.maxAge).toBe(DEFAULT_COOKIE_OPTIONS.maxAge);

    await store.removeItem("sb-auth");
    expect(jar.size).toBe(0);
    expect(removes.every((o) => o.maxAge === 0)).toBe(true);
    expect(await store.getItem("sb-auth")).toBeNull();
  });

  it("treats empty or corrupt cookies as signed out", async () => {
    const store = cookieStorage({
      get: (n) => (n === "a" ? "" : n === "b" ? "%E0%A4%A" : undefined),
      set() {},
      remove() {},
    });
    expect(await store.getItem("a")).toBeNull();
    expect(await store.getItem("b")).toBeNull();
  });
});
