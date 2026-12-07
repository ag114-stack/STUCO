// UUID v4 generation for X-Request-Id and Idempotency-Key values (API Part 1 §1.3, §1.6).
//
// Built on the same CSPRNG source as the QR nonces (`@stuco/core/qr`, ADR-016) so that one
// polyfill decision covers both: Node, Deno and browsers provide `crypto.getRandomValues`; in
// Expo (Hermes) the app installs a polyfill or injects a `RandomBytes` built on expo-crypto.
// Never Math.random.

import { defaultRandomBytes, type RandomBytes } from "@stuco/core/qr";

export type { RandomBytes };

const HEX = "0123456789abcdef";

/** Canonical lower-case UUID v4 pattern (RFC 9562 §5.4). */
export const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Returns a random UUID v4 using `randomBytes` (default: `globalThis.crypto.getRandomValues`). */
export function uuidV4(randomBytes: RandomBytes = defaultRandomBytes): string {
  const bytes = randomBytes(16);
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16) {
    throw new TypeError("randomBytes must return a Uint8Array of 16 bytes");
  }
  const b = Uint8Array.from(bytes);
  b[6] = (b[6]! & 0x0f) | 0x40; // version 4
  b[8] = (b[8]! & 0x3f) | 0x80; // RFC 9562 variant
  let out = "";
  for (let i = 0; i < 16; i++) {
    if (i === 4 || i === 6 || i === 8 || i === 10) out += "-";
    out += HEX[b[i]! >>> 4]! + HEX[b[i]! & 0x0f]!;
  }
  return out;
}
