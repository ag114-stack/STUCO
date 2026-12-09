import { API_VERSION } from "@stuco/core/constants";
import { describe, expect, it } from "vitest";
import { assertPublishableKey, authPresets, createStucoClient, withRequestId } from "../supabase/client.ts";
import { UUID_V4_PATTERN } from "../internal/uuid.ts";
import { counterBytes, fakeFetch, fakeJwt, json } from "./helpers.ts";

const URL_BASE = "http://127.0.0.1:54321";
const PUBLISHABLE = "sb_publishable_test_only_not_a_real_key";
const PRIVILEGED_ROLE = ["service", "role"].join("_");

describe("publishable-key guard (CLAUDE.md §3)", () => {
  it("accepts publishable keys and legacy anon JWTs", () => {
    expect(() => assertPublishableKey(PUBLISHABLE)).not.toThrow();
    expect(() => assertPublishableKey(fakeJwt({ role: "anon", iss: "supabase" }))).not.toThrow();
  });

  it("refuses secret keys and privileged JWTs without echoing the key", () => {
    const secret = "sb_" + "secret_" + "x".repeat(32);
    const privileged = fakeJwt({ role: PRIVILEGED_ROLE, iss: "supabase" });
    for (const key of [secret, privileged, fakeJwt({ role: "authenticated" })]) {
      let message = "";
      try {
        assertPublishableKey(key);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/publishable keys only/);
      expect(message).not.toContain(key);
    }
  });

  it("refuses padded or standard-alphabet privileged JWTs too", () => {
    const payload = btoa(JSON.stringify({ role: PRIVILEGED_ROLE, x: "??>>" }));
    expect(() => assertPublishableKey(`aGVhZGVy.${payload}.sig`)).toThrow(/publishable keys only/);
  });

  it("refuses keys with surrounding whitespace or an embedded secret prefix", () => {
    const secret = "sb_" + "secret_" + "x".repeat(32);
    for (const key of [` ${secret}`, `\n${secret}`, `${secret}\t`, ` ${PUBLISHABLE}`, `x${secret}`]) {
      let message = "";
      try {
        assertPublishableKey(key);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(secret);
    }
  });

  it("refuses anything that is not sb_publishable_… or a legacy anon JWT, without echoing it", () => {
    const keys = [
      "random-key",
      "sb_publishable_",
      "sb_publishable_short",
      "sb_publishable_abc def ghi",
      fakeJwt({ iss: "supabase" }),
      fakeJwt({ role: "authenticated" }),
      fakeJwt({ role: PRIVILEGED_ROLE }),
      "a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0",
      "header.payload.signature",
    ];
    for (const key of keys) {
      let message = "";
      try {
        assertPublishableKey(key);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, key).toMatch(/publishable keys only/);
      expect(message).not.toContain(key);
    }
  });

  it("refuses empty keys", () => {
    expect(() => assertPublishableKey("")).toThrow(TypeError);
    expect(() => assertPublishableKey(undefined)).toThrow(TypeError);
  });

  it("createStucoClient refuses a privileged key", () => {
    expect(() =>
      createStucoClient(URL_BASE, fakeJwt({ role: PRIVILEGED_ROLE }), {
        client: "web/2026.05.1",
        auth: authPresets.server(),
      }),
    ).toThrow(/publishable keys only/);
  });
});

describe("createStucoClient", () => {
  it("sends X-Stuco-Client, X-Stuco-Api, apikey and a per-request X-Request-Id", async () => {
    const fetch = fakeFetch(json(200, []), json(200, []));
    const supabase = createStucoClient(`${URL_BASE}/`, PUBLISHABLE, {
      client: "student-android/1.0.0",
      auth: authPresets.server(),
      fetch,
      randomBytes: counterBytes(),
      headers: { "X-Stuco-Installation": "install-1" },
    });
    await supabase.from("cities").select("id, slug");
    await supabase.rpc("get_client_settings");
    expect(fetch.calls).toHaveLength(2);
    const [a, b] = fetch.calls;
    expect(a!.url.startsWith(`${URL_BASE}/rest/v1/cities?`)).toBe(true);
    expect(b!.url).toBe(`${URL_BASE}/rest/v1/rpc/get_client_settings`);
    for (const call of fetch.calls) {
      expect(call.headers.get("X-Stuco-Client")).toBe("student-android/1.0.0");
      expect(call.headers.get("X-Stuco-Api")).toBe(API_VERSION);
      expect(call.headers.get("apikey")).toBe(PUBLISHABLE);
      expect(call.headers.get("X-Stuco-Installation")).toBe("install-1");
      expect(call.headers.get("X-Request-Id")).toMatch(UUID_V4_PATTERN);
    }
    expect(a!.headers.get("X-Request-Id")).not.toBe(b!.headers.get("X-Request-Id"));
  });

  it("refuses headers that would override STUCO-owned ones", () => {
    for (const name of ["authorization", "APIKEY", "X-Stuco-Api", "x-stuco-client", "Idempotency-Key"]) {
      expect(() =>
        createStucoClient(URL_BASE, PUBLISHABLE, {
          client: "web/2026.05.1",
          auth: authPresets.server(),
          headers: { [name]: "x" },
        }),
      ).toThrow(TypeError);
    }
  });

  it("validates the URL and client identity", () => {
    const auth = authPresets.server();
    expect(() => createStucoClient("not a url", PUBLISHABLE, { client: "web/1", auth })).toThrow(TypeError);
    expect(() => createStucoClient(URL_BASE, PUBLISHABLE, { client: "web/1\r\nX: y", auth })).toThrow(
      TypeError,
    );
  });

  it("withRequestId keeps an existing request ID", async () => {
    const fetch = fakeFetch(json(200, {}));
    await withRequestId(fetch)(`${URL_BASE}/x`, { headers: { "X-Request-Id": "keep-me-1234" } });
    expect(fetch.calls[0]!.headers.get("X-Request-Id")).toBe("keep-me-1234");
  });
});

describe("auth presets", () => {
  const storage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

  it("native: persisted, auto-refreshing, never reads the URL", () => {
    expect(authPresets.native({ storage })).toEqual({
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      flowType: "pkce",
      storage,
    });
  });

  it("browser: persisted, auto-refreshing, reads OAuth callbacks from the URL", () => {
    expect(authPresets.browser()).toEqual({
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
    });
  });

  it("server: no timers; persisted only with a cookie jar", () => {
    expect(authPresets.server()).toEqual({
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: "pkce",
    });
    const cookies = { get: () => undefined, set: () => {}, remove: () => {} };
    const preset = authPresets.server({ cookies, storageKey: "sb-stuco-auth" });
    expect(preset.persistSession).toBe(true);
    expect(preset.autoRefreshToken).toBe(false);
    expect(preset.storage?.isServer).toBe(true);
    expect(preset.storageKey).toBe("sb-stuco-auth");
  });
});
