import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  QR_TOKEN_MAX_LENGTH,
  QR_WINDOW_SECONDS,
  QR_WINDOW_TOLERANCE,
  buildToken,
  parseToken,
  uuidToBase64Url,
  verifyToken,
  type BuildTokenInput,
} from "../../src/qr/index.ts";
import {
  DEVICE_ID,
  OFFER_ID,
  OTHER_DEVICE_ID,
  OTHER_OFFER_ID,
  OTHER_SECRET,
  SECRET,
  W,
  fixedNonce,
  windowStartMs,
} from "./helpers.ts";

const NOW = windowStartMs(W);

function idToken(overrides: Partial<BuildTokenInput> = {}): string {
  return buildToken({
    type: "I",
    deviceId: DEVICE_ID,
    secret: SECRET,
    nowMs: NOW,
    randomBytes: fixedNonce(),
    ...overrides,
  });
}

function offerToken(overrides: Partial<BuildTokenInput> = {}): string {
  return buildToken({
    type: "O",
    deviceId: DEVICE_ID,
    offerId: OFFER_ID,
    secret: SECRET,
    nowMs: NOW,
    randomBytes: fixedNonce(),
    ...overrides,
  });
}

/** Replaces segment `index` of a token (0 = "S1"). */
function withSegment(token: string, index: number, value: string): string {
  const parts = token.split(".");
  parts[index] = value;
  return parts.join(".");
}

/** Re-signs a token's segments with `secret`, so only the field change is under test. */
function resign(token: string, secret: Uint8Array): string {
  const [v, t, d, w, o, n] = token.split(".");
  const mac = createHmac("sha256", secret)
    .update(`${v}|${t}|${d}|${w}|${o}|${n}`)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
  return `${v}.${t}.${d}.${w}.${o}.${n}.${mac}`;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("constants", () => {
  it("match the seeded settings (0019) and the API spec", () => {
    expect(QR_WINDOW_SECONDS).toBe(30);
    expect(QR_WINDOW_TOLERANCE).toBe(1);
    expect(QR_TOKEN_MAX_LENGTH).toBe(200);
  });
});

describe("buildToken", () => {
  it("produces the known-answer vector (identical in Node, Deno and Hermes)", () => {
    // Fixed inputs: SECRET = 0x00..0x1f, nonce 01 02 03 04, nowMs = 1 770 000 000 000 (w = 59 000 000).
    expect(offerToken()).toBe(
      "S1.O.PyUE4E-JQdOaDAMF6CwzAQ.59000000.DW-aVCt8ThqcPY4vGmt8XQ.AQIDBA.F6IzZ1HJl1fT-Tn4NNSMDw",
    );
  });

  it("builds an ID QR token in the S1 format", () => {
    const token = idToken();
    const d = uuidToBase64Url(DEVICE_ID);
    expect(token).toMatch(/^S1\.I\.[A-Za-z0-9_-]{22}\.\d+\.-\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{22}$/);
    expect(token.startsWith(`S1.I.${d}.${W}.-.AQIDBA.`)).toBe(true);
  });

  it("builds an Offer QR token carrying the offer id", () => {
    const token = offerToken();
    expect(token.split(".")[4]).toBe(uuidToBase64Url(OFFER_ID));
    expect(token.length).toBeLessThanOrEqual(QR_TOKEN_MAX_LENGTH);
  });

  it("computes the MAC exactly as specified (cross-checked with node:crypto)", () => {
    for (const token of [idToken(), offerToken()]) {
      expect(resign(token, SECRET)).toBe(token);
    }
  });

  it("uses the injected randomBytes for the nonce", () => {
    const source = vi.fn(fixedNonce([0xff, 0xee, 0xdd, 0xcc]));
    const token = idToken({ randomBytes: source });
    expect(source).toHaveBeenCalledWith(4);
    expect(token.split(".")[5]).toBe(Buffer.from([0xff, 0xee, 0xdd, 0xcc]).toString("base64url"));
  });

  it("draws a fresh nonce from crypto.getRandomValues by default", () => {
    const a = buildToken({ type: "I", deviceId: DEVICE_ID, secret: SECRET, nowMs: NOW });
    const b = buildToken({ type: "I", deviceId: DEVICE_ID, secret: SECRET, nowMs: NOW });
    expect(a.split(".")[3]).toBe(b.split(".")[3]);
    expect(a.split(".")[5]).not.toBe(b.split(".")[5]);
    expect(verifyToken({ token: a, secret: SECRET, nowMs: NOW }).ok).toBe(true);
  });

  it("throws a clear error when no CSPRNG is available", () => {
    vi.stubGlobal("crypto", undefined);
    expect(() => buildToken({ type: "I", deviceId: DEVICE_ID, secret: SECRET, nowMs: NOW })).toThrow(
      /No CSPRNG available/,
    );
    vi.stubGlobal("crypto", {});
    expect(() => buildToken({ type: "I", deviceId: DEVICE_ID, secret: SECRET, nowMs: NOW })).toThrow(
      /No CSPRNG available/,
    );
  });

  it("rejects a randomBytes source that returns the wrong thing", () => {
    expect(() => idToken({ randomBytes: () => new Uint8Array(3) })).toThrow(/4 bytes/);
    expect(() => idToken({ randomBytes: () => [1, 2, 3, 4] as unknown as Uint8Array })).toThrow(/4 bytes/);
  });

  it('throws for "O" without offerId', () => {
    expect(() => offerToken({ offerId: undefined })).toThrow(/needs offerId/);
    expect(() => offerToken({ offerId: null })).toThrow(/needs offerId/);
  });

  it('rejects "I" with an offerId', () => {
    expect(() => idToken({ offerId: OFFER_ID })).toThrow(/must not carry offerId/);
    expect(idToken({ offerId: null })).toBe(idToken());
  });

  it("rejects an unknown type, bad UUIDs, bad secrets and bad clocks", () => {
    expect(() => idToken({ type: "X" as "I" })).toThrow(/type must be/);
    expect(() => idToken({ deviceId: "nope" })).toThrow(/not a UUID/);
    expect(() => offerToken({ offerId: "nope" })).toThrow(/not a UUID/);
    expect(() => idToken({ secret: SECRET.subarray(0, 31) })).toThrow(/32 bytes/);
    expect(() => idToken({ secret: Array.from(SECRET) as unknown as Uint8Array })).toThrow(/32 bytes/);
    expect(() => idToken({ nowMs: Number.NaN })).toThrow(RangeError);
    expect(() => idToken({ nowMs: -1 })).toThrow(RangeError);
  });

  it('writes window 0 as "0"', () => {
    const token = idToken({ nowMs: 0 });
    expect(token.split(".")[3]).toBe("0");
    expect(verifyToken({ token, secret: SECRET, nowMs: 29_999 }).ok).toBe(true);
  });
});

describe("parseToken", () => {
  it("parses an ID QR token", () => {
    const result = parseToken(idToken());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.token).toMatchObject({
      version: "S1",
      type: "I",
      deviceId: DEVICE_ID,
      offerId: null,
      window: W,
      nonce: "AQIDBA",
    });
    expect(result.token.mac).toHaveLength(16);
    expect(result.token.signedPayload).toBe(`S1|I|${uuidToBase64Url(DEVICE_ID)}|${W}|-|AQIDBA`);
  });

  it("parses an Offer QR token", () => {
    const result = parseToken(offerToken());
    expect(result.ok && result.token.offerId).toBe(OFFER_ID);
    expect(result.ok && result.token.type).toBe("O");
  });

  it.each<[string, unknown]>([
    ["not a string", 42],
    ["empty", ""],
    ["over 200 characters", `S1.I.${"A".repeat(QR_TOKEN_MAX_LENGTH)}`],
  ])("rejects %s", (_name, input) => {
    expect(parseToken(input)).toEqual({ ok: false, code: "qr_invalid" });
  });

  it("rejects truncated and extra segments", () => {
    const token = idToken();
    expect(parseToken(token.split(".").slice(0, 6).join("."))).toEqual({ ok: false, code: "qr_invalid" });
    expect(parseToken(`${token}.x`)).toEqual({ ok: false, code: "qr_invalid" });
    expect(parseToken(`${token}.`)).toEqual({ ok: false, code: "qr_invalid" });
  });

  it("rejects a wrong version", () => {
    for (const v of ["S2", "s1", "S0", ""]) {
      expect(parseToken(withSegment(idToken(), 0, v)).ok).toBe(false);
    }
  });

  it("rejects malformed fields", () => {
    const id = idToken();
    const offer = offerToken();
    const bad: string[] = [
      withSegment(id, 1, "B"),
      withSegment(id, 1, "i"),
      withSegment(id, 2, uuidToBase64Url(DEVICE_ID).slice(0, 21)),
      withSegment(id, 2, `${uuidToBase64Url(DEVICE_ID).slice(0, 21)}B`), // non-canonical
      withSegment(id, 3, "0123"), // leading zero
      withSegment(id, 3, "-1"),
      withSegment(id, 3, "1.5"),
      withSegment(id, 3, ""),
      withSegment(id, 3, "1".repeat(16)), // beyond a safe integer
      withSegment(id, 4, uuidToBase64Url(OFFER_ID)), // "I" must carry "-"
      withSegment(offer, 4, "-"), // "O" must carry an offer
      withSegment(offer, 4, `${uuidToBase64Url(OFFER_ID).slice(0, 21)}B`), // non-canonical
      withSegment(id, 5, "AQID"),
      withSegment(id, 5, "AQIDBB"), // non-canonical
      withSegment(id, 5, "AQID+A"),
      withSegment(id, 6, id.split(".")[6]!.slice(0, 21)),
      withSegment(id, 6, `${id.split(".")[6]!.slice(0, 21)}=`),
    ];
    for (const token of bad) {
      expect(parseToken(token), token).toEqual({ ok: false, code: "qr_invalid" });
    }
  });
});

describe("verifyToken", () => {
  it("accepts ID and Offer QR tokens and returns the replay key", () => {
    expect(verifyToken({ token: idToken(), secret: SECRET, nowMs: NOW })).toEqual({
      ok: true,
      type: "I",
      deviceId: DEVICE_ID,
      offerId: null,
      window: W,
      nonce: "AQIDBA",
    });
    expect(verifyToken({ token: offerToken(), secret: SECRET, nowMs: NOW })).toMatchObject({
      ok: true,
      type: "O",
      offerId: OFFER_ID,
    });
  });

  describe("window tolerance (±1 accepted, ±2 rejected)", () => {
    const token = idToken(); // built at the very start of window W
    const at = (nowMs: number) => verifyToken({ token, secret: SECRET, nowMs });

    it("accepts the whole of windows W−1, W and W+1", () => {
      expect(at(windowStartMs(W - 1)).ok).toBe(true); // first ms of W−1
      expect(at(windowStartMs(W) - 1).ok).toBe(true); // last ms of W−1
      expect(at(windowStartMs(W)).ok).toBe(true);
      expect(at(windowStartMs(W + 1) - 1).ok).toBe(true); // last ms of W
      expect(at(windowStartMs(W + 1)).ok).toBe(true); // first ms of W+1
      expect(at(windowStartMs(W + 2) - 1).ok).toBe(true); // last ms of W+1
    });

    it("rejects W−2 and W+2 at their nearest edges as qr_expired", () => {
      expect(at(windowStartMs(W - 1) - 1)).toEqual({ ok: false, code: "qr_expired" }); // last ms of W−2
      expect(at(windowStartMs(W + 2))).toEqual({ ok: false, code: "qr_expired" }); // first ms of W+2
      expect(at(windowStartMs(W + 100))).toEqual({ ok: false, code: "qr_expired" });
    });

    it("treats a token built at the last ms of a window the same way", () => {
      const late = idToken({ nowMs: windowStartMs(W + 1) - 1 });
      expect(late.split(".")[3]).toBe(String(W));
      expect(verifyToken({ token: late, secret: SECRET, nowMs: windowStartMs(W + 2) - 1 }).ok).toBe(true);
      expect(verifyToken({ token: late, secret: SECRET, nowMs: windowStartMs(W + 2) }).ok).toBe(false);
    });
  });

  it("rejects a tampered field as qr_invalid (MAC no longer matches)", () => {
    const id = idToken();
    const offer = offerToken();
    const tampered = [
      withSegment(id, 1, "O"), // also leaves o = "-", so parse fails
      withSegment(withSegment(id, 1, "O"), 4, uuidToBase64Url(OFFER_ID)), // I → O with an offer
      withSegment(withSegment(offer, 1, "I"), 4, "-"), // O → I
      withSegment(id, 2, uuidToBase64Url(OTHER_DEVICE_ID)),
      withSegment(id, 3, String(W + 1)), // still inside the window: must be the MAC that fails
      withSegment(offer, 4, uuidToBase64Url(OTHER_OFFER_ID)),
      withSegment(id, 5, "AQIDBQ"),
    ];
    for (const token of tampered) {
      expect(verifyToken({ token, secret: SECRET, nowMs: NOW }), token).toEqual({
        ok: false,
        code: "qr_invalid",
      });
    }
  });

  it("rejects a tampered MAC as qr_invalid", () => {
    const token = idToken();
    const mac = token.split(".")[6]!;
    const flipped = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
    expect(verifyToken({ token: withSegment(token, 6, flipped), secret: SECRET, nowMs: NOW })).toEqual({
      ok: false,
      code: "qr_invalid",
    });
  });

  it("rejects a token signed with another device's secret as qr_invalid", () => {
    expect(verifyToken({ token: idToken({ secret: OTHER_SECRET }), secret: SECRET, nowMs: NOW })).toEqual({
      ok: false,
      code: "qr_invalid",
    });
  });

  it("checks the MAC before the window: an expired forgery is qr_invalid", () => {
    const forged = withSegment(idToken(), 3, String(W - 10));
    expect(verifyToken({ token: forged, secret: SECRET, nowMs: NOW })).toEqual({
      ok: false,
      code: "qr_invalid",
    });
    // The same expired fields, correctly signed, are qr_expired.
    expect(verifyToken({ token: resign(forged, SECRET), secret: SECRET, nowMs: NOW })).toEqual({
      ok: false,
      code: "qr_expired",
    });
  });

  it("passes malformed input through as qr_invalid", () => {
    expect(verifyToken({ token: "S2.nope", secret: SECRET, nowMs: NOW })).toEqual({
      ok: false,
      code: "qr_invalid",
    });
  });

  it("throws on a bad secret or clock (configuration errors, not client errors)", () => {
    expect(() => verifyToken({ token: idToken(), secret: new Uint8Array(16), nowMs: NOW })).toThrow(
      /32 bytes/,
    );
    expect(() => verifyToken({ token: idToken(), secret: SECRET, nowMs: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    );
  });
});
