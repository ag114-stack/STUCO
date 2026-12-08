// Small crypto helpers for the Edge harness. Uses Web Crypto (native in Deno) for hashing and
// @stuco/core's constant-time byte compare, so no comparison logic is duplicated here.

import { constantTimeEqual } from "@stuco/core/qr/index.ts";
import type { RequestContext } from "./context.ts";
import { rateLimitIpSalt, trustedProxyHops } from "./env.ts";

const encoder = new TextEncoder();

/** SHA-256 of a UTF-8 string. */
export async function sha256Bytes(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

/** Lower-case hex SHA-256 of a UTF-8 string (64 characters). */
export async function sha256Hex(text: string): Promise<string> {
  return toHex(await sha256Bytes(text));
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

function toHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) hex += byte.toString(16).padStart(2, "0");
  return hex;
}

/** Lower-case hex HMAC-SHA-256 of `message` under `key`. */
export async function hmacSha256Hex(key: string, message: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(message))));
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** Expands an IPv6 address to 8 groups, or null when it is not one. */
function ipv6Groups(address: string): string[] | null {
  if (!/^[0-9a-f:.]+$/.test(address) || address.split("::").length > 2) return null;
  const [head = "", tail] = address.split("::");
  const split = (part: string) => (part === "" ? [] : part.split(":"));
  const left = split(head);
  const right = tail === undefined ? [] : split(tail);
  // An embedded IPv4 tail (::ffff:1.2.3.4) counts as two groups.
  const last = right.length > 0 ? right[right.length - 1] : left[left.length - 1];
  const v4 = last !== undefined ? IPV4.exec(last) : null;
  if (v4 !== null) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return null;
    const groups = [
      ((octets[0]! << 8) | octets[1]!).toString(16),
      ((octets[2]! << 8) | octets[3]!).toString(16),
    ];
    if (right.length > 0) right.splice(right.length - 1, 1, ...groups);
    else left.splice(left.length - 1, 1, ...groups);
  }
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 1) return null;
  const groups = [...left, ...Array<string>(tail === undefined ? 0 : missing).fill("0"), ...right];
  return groups.every((g) => /^[0-9a-f]{1,4}$/.test(g)) ? groups.map((g) => g.padStart(4, "0")) : null;
}

/**
 * The bucket an IP address is rate-limited under: the full address for IPv4 (and IPv4-mapped
 * IPv6), the /64 prefix for IPv6 (one home or phone gets a whole /64), or null when the value
 * is not an IP address.
 */
export function ipBucket(raw: string): string | null {
  const address = raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  const v4 = IPV4.exec(address);
  if (v4 !== null) return v4.slice(1).every((o) => Number(o) <= 255) ? `v4:${address}` : null;
  const groups = ipv6Groups(address);
  if (groups === null) return null;
  if (groups.slice(0, 6).join(":") === "0000:0000:0000:0000:0000:ffff") {
    const n = groups.slice(6).map((g) => parseInt(g, 16));
    return `v4:${n[0]! >> 8}.${n[0]! & 255}.${n[1]! >> 8}.${n[1]! & 255}`;
  }
  return `v6:${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * The caller's IP address as the platform reports it. Each trusted proxy in front of the
 * function appends the address it saw to `X-Forwarded-For`, so the client's address is the
 * entry TRUSTED_PROXY_HOPS places from the right (default 1: the right-most entry, written by
 * the Supabase gateway). Entries further left were sent by the caller and are ignored, so a
 * forged prefix cannot move a caller into a fresh rate-limit bucket. Falls back to `X-Real-IP`.
 * Never log or store the result: hash it with ipHash().
 */
export function clientIp(req: Request): string | null {
  const entries = (req.headers.get("X-Forwarded-For") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  if (entries.length > 0) {
    const index = Math.max(0, entries.length - trustedProxyHops());
    return entries[index]!;
  }
  return req.headers.get("X-Real-IP")?.trim() || null;
}

/**
 * Opaque subject for IP-based rate limits (OQ-GAP-44; API Part 1 §1.10): 64 hex characters,
 * HMAC-SHA-256 of the caller's IP bucket (ipBucket) under RATE_LIMIT_IP_SALT. The raw address
 * never reaches `private.rate_limits`, logs or analytics (CLAUDE.md rule 3). A request with no
 * readable address shares one `unknown` bucket, so it is limited rather than unlimited. A
 * missing salt throws ConfigError (500): it never falls back to an unsalted hash.
 */
export async function ipHash(ctx: RequestContext): Promise<string> {
  const raw = clientIp(ctx.req);
  const bucket = (raw === null ? null : ipBucket(raw)) ?? "unknown";
  return hmacSha256Hex(rateLimitIpSalt(), `stuco-ip-v1:${bucket}`);
}
