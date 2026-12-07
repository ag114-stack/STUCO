// Base64 / base64url codecs, UUID packing and device-secret decoding.
//
// Decoders are strict and canonical: every encoded string maps to exactly one byte array and
// back, so two different token strings can never carry the same signed fields (which would
// otherwise defeat the `(device, window, nonce)` replay key in private.used_qr_tokens).

import { DEVICE_SECRET_BYTES } from "./constants.ts";

const STANDARD = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const URL_SAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

function lookup(alphabet: string): Int16Array {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i++) table[alphabet.charCodeAt(i)] = i;
  return table;
}

const STANDARD_LOOKUP = lookup(STANDARD);
const URL_SAFE_LOOKUP = lookup(URL_SAFE);

function encode(bytes: Uint8Array, alphabet: string): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const remaining = bytes.length - i;
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += alphabet[(n >>> 18) & 63]! + alphabet[(n >>> 12) & 63]!;
    if (remaining > 1) out += alphabet[(n >>> 6) & 63]!;
    if (remaining > 2) out += alphabet[n & 63]!;
  }
  return out;
}

/** Decodes unpadded base64 text; null unless the text is the canonical encoding of its bytes. */
function decode(text: string, table: Int16Array): Uint8Array | null {
  const rem = text.length % 4;
  if (rem === 1) return null;
  const values = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const v = table[text.charCodeAt(i)] ?? -1;
    if (v < 0) return null;
    values[i] = v;
  }
  // Canonical check: the unused low bits of the final character must be zero.
  const last = values[text.length - 1] ?? 0;
  if ((rem === 2 && (last & 0x0f) !== 0) || (rem === 3 && (last & 0x03) !== 0)) return null;

  const out = new Uint8Array(Math.floor((text.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const n =
      (values[i]! << 18) | (values[i + 1]! << 12) | ((values[i + 2] ?? 0) << 6) | (values[i + 3] ?? 0);
    out[o++] = (n >>> 16) & 0xff;
    if (o < out.length) out[o++] = (n >>> 8) & 0xff;
    if (o < out.length) out[o++] = n & 0xff;
  }
  return out;
}

/** Unpadded base64url (RFC 4648 §5). */
export function base64UrlEncode(bytes: Uint8Array): string {
  return encode(bytes, URL_SAFE);
}

/** Strict unpadded base64url decoder. Returns null for padding, foreign characters or non-canonical text. */
export function base64UrlDecode(text: string): Uint8Array | null {
  return decode(text, URL_SAFE_LOOKUP);
}

/** Padded standard base64 (RFC 4648 §4), as produced by Postgres `encode(bytes, 'base64')`. */
export function base64Encode(bytes: Uint8Array): string {
  const body = encode(bytes, STANDARD);
  return body + "=".repeat((4 - (body.length % 4)) % 4);
}

/**
 * Strict standard base64 decoder. Accepts the padded form (Postgres `encode(…, 'base64')`)
 * and ignores line breaks, which Postgres inserts every 76 characters. Returns null for
 * anything else, including non-canonical trailing bits.
 */
export function base64Decode(text: string): Uint8Array | null {
  const compact = text.replace(/[\r\n]/g, "");
  if (compact.length % 4 !== 0) return null;
  const body = compact.replace(/={1,2}$/, "");
  return decode(body, STANDARD_LOOKUP);
}

// ---------- UUIDs ----------

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Length of a 16-byte value in unpadded base64url. */
export const UUID_BASE64URL_LENGTH = 22;

/** Packs a UUID ("8-4-4-4-12" hex, any case) into 22 base64url characters. Throws on anything else. */
export function uuidToBase64Url(uuid: string): string {
  if (!UUID_PATTERN.test(uuid)) throw new TypeError("uuidToBase64Url: not a UUID");
  const hex = uuid.replace(/-/g, "");
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return base64UrlEncode(bytes);
}

/** Unpacks 22 canonical base64url characters into a lower-case UUID. Null if not exactly that. */
export function base64UrlToUuid(text: string): string | null {
  if (text.length !== UUID_BASE64URL_LENGTH) return null;
  const bytes = base64UrlDecode(text);
  if (bytes === null) return null;
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---------- Device secrets ----------

function requireSecretLength(bytes: Uint8Array | null, source: string): Uint8Array {
  if (bytes === null || bytes.length !== DEVICE_SECRET_BYTES) {
    // Never include the input in the message: it is a secret.
    throw new TypeError(`${source}: expected ${DEVICE_SECRET_BYTES} bytes of secret`);
  }
  return bytes;
}

/**
 * Decodes the secret returned once by `device-register` (0013 `svc_register_device`:
 * `encode(v_secret, 'base64')`). Throws unless it is exactly 32 bytes.
 */
export function decodeSecretBase64(text: string): Uint8Array {
  return requireSecretLength(base64Decode(text.trim()), "decodeSecretBase64");
}

/**
 * Decodes a PostgREST `bytea` value in hex output format ("\x…"), as returned by 0013
 * `svc_device_secret`. Throws unless it is exactly 32 bytes.
 */
export function decodeSecretByteaHex(text: string): Uint8Array {
  const match = /^\\x((?:[0-9a-f]{2})*)$/i.exec(text.trim());
  let bytes: Uint8Array | null = null;
  if (match !== null) {
    const hex = match[1]!;
    bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return requireSecretLength(bytes, "decodeSecretByteaHex");
}

/** Decodes a device secret in either supported form: bytea hex ("\x…") or standard base64. */
export function decodeDeviceSecret(text: string): Uint8Array {
  return text.trim().startsWith("\\x") ? decodeSecretByteaHex(text) : decodeSecretBase64(text);
}

/** Throws unless `secret` is a 32-byte Uint8Array. Used by every build and verify function. */
export function assertDeviceSecret(secret: Uint8Array, caller: string): void {
  if (!(secret instanceof Uint8Array) || secret.length !== DEVICE_SECRET_BYTES) {
    throw new TypeError(`${caller}: secret must be ${DEVICE_SECRET_BYTES} bytes`);
  }
}
