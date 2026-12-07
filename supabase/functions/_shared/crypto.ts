// Small crypto helpers for the Edge harness. Uses Web Crypto (native in Deno) for hashing and
// @stuco/core's constant-time byte compare, so no comparison logic is duplicated here.

import { constantTimeEqual } from "@stuco/core/qr/index.ts";

const encoder = new TextEncoder();

/** SHA-256 of a UTF-8 string. */
export async function sha256Bytes(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** Lower-case hex SHA-256 of a UTF-8 string (64 characters). */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = await sha256Bytes(text);
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/**
 * Constant-time comparison of two secrets (for example `x-cron-secret` against
 * CRON_SHARED_SECRET, Appendix A1). Both sides are hashed first so the compare always runs
 * over 32 bytes: neither the content nor the length of the expected secret leaks through
 * timing. A missing or empty `provided` value is always false.
 */
export async function secretsEqual(provided: string | null | undefined, expected: string): Promise<boolean> {
  if (provided === null || provided === undefined || provided === "" || expected === "") return false;
  const [a, b] = await Promise.all([sha256Bytes(provided), sha256Bytes(expected)]);
  return constantTimeEqual(a, b);
}
