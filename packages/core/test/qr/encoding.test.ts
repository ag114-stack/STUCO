import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { asciiBytes } from "../../src/qr/bytes.ts";
import {
  base64Decode,
  base64Encode,
  base64UrlDecode,
  base64UrlEncode,
  base64UrlToUuid,
  constantTimeEqual,
  decodeDeviceSecret,
  decodeSecretBase64,
  decodeSecretByteaHex,
  uuidToBase64Url,
} from "../../src/qr/index.ts";
import { DEVICE_ID, hex } from "./helpers.ts";

describe("base64url", () => {
  it("round-trips every remainder length and matches Buffer", () => {
    for (let length = 0; length <= 40; length++) {
      const bytes = new Uint8Array(randomBytes(length));
      const text = base64UrlEncode(bytes);
      expect(text).toBe(Buffer.from(bytes).toString("base64url"));
      expect(hex(base64UrlDecode(text)!)).toBe(hex(bytes));
    }
  });

  it("decodes the empty string to no bytes", () => {
    expect(base64UrlDecode("")).toEqual(new Uint8Array(0));
  });

  it("rejects impossible lengths, foreign characters and padding", () => {
    expect(base64UrlDecode("A")).toBeNull();
    expect(base64UrlDecode("AAAAA")).toBeNull();
    expect(base64UrlDecode("AA+A")).toBeNull();
    expect(base64UrlDecode("AA/A")).toBeNull();
    expect(base64UrlDecode("AA==")).toBeNull();
    expect(base64UrlDecode("AAé")).toBeNull();
  });

  it("rejects non-canonical trailing bits", () => {
    expect(base64UrlDecode("AQ")).toEqual(new Uint8Array([1]));
    expect(base64UrlDecode("AR")).toBeNull(); // 2 chars: low 4 bits must be zero
    expect(base64UrlDecode("AQE")).toEqual(new Uint8Array([1, 1]));
    expect(base64UrlDecode("AQF")).toBeNull(); // 3 chars: low 2 bits must be zero
  });
});

describe("standard base64", () => {
  it("round-trips and matches Buffer (padded)", () => {
    for (let length = 0; length <= 40; length++) {
      const bytes = new Uint8Array(randomBytes(length));
      const text = base64Encode(bytes);
      expect(text).toBe(Buffer.from(bytes).toString("base64"));
      expect(hex(base64Decode(text)!)).toBe(hex(bytes));
    }
  });

  it("ignores Postgres line breaks", () => {
    const bytes = new Uint8Array(randomBytes(60));
    const b64 = Buffer.from(bytes).toString("base64");
    const wrapped = `${b64.slice(0, 76)}\n${b64.slice(76)}`;
    expect(hex(base64Decode(wrapped)!)).toBe(hex(bytes));
  });

  it("rejects missing padding, bad characters and non-canonical text", () => {
    expect(base64Decode("AQ")).toBeNull();
    expect(base64Decode("AR==")).toBeNull();
    expect(base64Decode("A===")).toBeNull();
    expect(base64Decode("AA-_")).toBeNull();
  });
});

describe("UUID packing", () => {
  it("packs a UUID into 22 characters and back", () => {
    const packed = uuidToBase64Url(DEVICE_ID);
    expect(packed).toHaveLength(22);
    expect(packed).toBe(Buffer.from(DEVICE_ID.replace(/-/g, ""), "hex").toString("base64url"));
    expect(base64UrlToUuid(packed)).toBe(DEVICE_ID);
  });

  it("round-trips random UUIDs and lower-cases upper-case input", () => {
    for (let i = 0; i < 50; i++) {
      const uuid = randomUUID();
      expect(base64UrlToUuid(uuidToBase64Url(uuid.toUpperCase()))).toBe(uuid);
    }
  });

  it("throws on anything that is not a UUID", () => {
    expect(() => uuidToBase64Url("not-a-uuid")).toThrow(TypeError);
    expect(() => uuidToBase64Url(DEVICE_ID.replace(/-/g, ""))).toThrow(TypeError);
    expect(() => uuidToBase64Url(`{${DEVICE_ID}}`)).toThrow(TypeError);
  });

  it("rejects wrong lengths, foreign characters and non-canonical encodings", () => {
    const packed = uuidToBase64Url(DEVICE_ID);
    expect(base64UrlToUuid(packed.slice(0, 21))).toBeNull();
    expect(base64UrlToUuid(`${packed}A`)).toBeNull();
    expect(base64UrlToUuid(`${packed.slice(0, 21)}=`)).toBeNull();
    // The last character carries 2 data bits and 4 zero bits; "A" + 1 sets a padding bit.
    const last = packed.at(-1)!;
    const tweaked = String.fromCharCode(last.charCodeAt(0) + 1);
    expect(base64UrlToUuid(packed.slice(0, 21) + tweaked)).toBeNull();
  });
});

describe("device secret decoding", () => {
  const secret = new Uint8Array(randomBytes(32));
  const asBase64 = Buffer.from(secret).toString("base64");
  const asHex = `\\x${Buffer.from(secret).toString("hex")}`;

  it("decodes device-register base64 (svc_register_device)", () => {
    expect(hex(decodeSecretBase64(asBase64))).toBe(hex(secret));
    expect(hex(decodeSecretBase64(` ${asBase64}\n`))).toBe(hex(secret));
  });

  it("decodes PostgREST bytea hex (svc_device_secret), either case", () => {
    expect(hex(decodeSecretByteaHex(asHex))).toBe(hex(secret));
    expect(hex(decodeSecretByteaHex(asHex.toUpperCase().replace("\\X", "\\x")))).toBe(hex(secret));
  });

  it("dispatches on the \\x prefix", () => {
    expect(hex(decodeDeviceSecret(asHex))).toBe(hex(secret));
    expect(hex(decodeDeviceSecret(asBase64))).toBe(hex(secret));
  });

  it("requires exactly 32 bytes and never echoes the input", () => {
    const short = Buffer.from(secret.subarray(0, 31));
    expect(() => decodeSecretBase64(short.toString("base64"))).toThrow(/32 bytes/);
    expect(() => decodeSecretBase64("not base64!")).toThrow(/32 bytes/);
    expect(() => decodeSecretByteaHex(`\\x${short.toString("hex")}`)).toThrow(/32 bytes/);
    expect(() => decodeSecretByteaHex(`${asHex}0`)).toThrow(/32 bytes/);
    expect(() => decodeSecretByteaHex(asHex.slice(2))).toThrow(/32 bytes/);
    try {
      decodeSecretBase64(asBase64.slice(4));
    } catch (error) {
      expect(String(error)).not.toContain(asBase64.slice(4, 20));
    }
  });
});

describe("constantTimeEqual", () => {
  it("compares bytes correctly", () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    expect(constantTimeEqual(a, new Uint8Array([1, 2, 3, 4]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array(0), new Uint8Array(0))).toBe(true);
    expect(constantTimeEqual(a, new Uint8Array([0, 2, 3, 4]))).toBe(false);
    expect(constantTimeEqual(a, new Uint8Array([1, 2, 3, 5]))).toBe(false);
  });

  it("is false for different lengths, whichever side is shorter", () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    expect(constantTimeEqual(a, new Uint8Array([1, 2, 3]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1, 2, 3]), a)).toBe(false);
    expect(constantTimeEqual(a, new Uint8Array(0))).toBe(false);
    // A zero-padded prefix must not compare equal.
    expect(constantTimeEqual(new Uint8Array([1, 0]), new Uint8Array([1]))).toBe(false);
  });
});

describe("asciiBytes", () => {
  it("encodes ASCII and rejects anything wider", () => {
    expect(asciiBytes("S1|I")).toEqual(new Uint8Array([0x53, 0x31, 0x7c, 0x49]));
    expect(() => asciiBytes("é")).toThrow(TypeError);
  });
});
