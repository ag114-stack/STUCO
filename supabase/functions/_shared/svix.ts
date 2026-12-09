// Svix webhook signature verification for `resend-webhook` (API Appendix A8; Part 3 §13.5;
// integration design §9.1.4; OQ-VER-17 for the header names). PRQ: INF-17.
//
// Resend signs webhooks with Svix:
//   headers   `svix-id`, `svix-timestamp`, `svix-signature` (the `webhook-*` names of the
//             Standard Webhooks spec are accepted as a fallback);
//   secret    `whsec_` + base64 key bytes (RESEND_WEBHOOK_SECRET);
//   content   `${id}.${timestamp}.${rawBody}`, HMAC-SHA-256, base64;
//   signature a space-separated list of `v1,<base64>` entries (several during key rotation).
// The check runs on the exact raw body text, BEFORE anything parses it. Each `v1` entry is
// compared in constant time. The timestamp must be within ±5 minutes of now, so a captured
// delivery cannot be replayed later. The id must match the ledger's pattern
// (`private.resend_events.id`). Nothing here logs a header, the body or the secret.

import { secretsEqual } from "./crypto.ts";

/** Allowed clock difference between Svix and us, in seconds. */
export const SVIX_TOLERANCE_S = 5 * 60;
/** `private.resend_events.id` CHECK (16_integrations.sql). */
export const SVIX_ID = /^[A-Za-z0-9_-]{1,100}$/;

export interface SvixDelivery {
  readonly id: string;
  readonly timestamp: number;
}

function header(headers: Headers, name: "id" | "timestamp" | "signature"): string | null {
  return headers.get(`svix-${name}`) ?? headers.get(`webhook-${name}`);
}

function secretBytes(secret: string): Uint8Array | null {
  const encoded = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  try {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    return bytes.length === 0 ? null : bytes;
  } catch {
    return null;
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** `v1` base64 signature of one delivery (also used by tests to sign fixtures). */
export async function svixSignature(
  secret: string,
  id: string,
  timestamp: number,
  rawBody: string,
): Promise<string> {
  const key = secretBytes(secret);
  if (key === null) throw new Error("svix: malformed secret");
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key as Uint8Array<ArrayBuffer>,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`),
  );
  return toBase64(new Uint8Array(mac));
}

/**
 * Verifies one delivery. Returns its id and timestamp when the signature and timestamp are
 * valid, otherwise null (missing headers, malformed id or timestamp, outside the tolerance,
 * malformed secret, or no matching `v1` signature).
 */
export async function verifySvix(
  headers: Headers,
  rawBody: string,
  secret: string,
  nowS = Math.floor(Date.now() / 1000),
): Promise<SvixDelivery | null> {
  const id = header(headers, "id")?.trim() ?? "";
  const ts = header(headers, "timestamp")?.trim() ?? "";
  const signatures = header(headers, "signature") ?? "";
  if (!SVIX_ID.test(id) || !/^\d{1,12}$/.test(ts) || signatures.length > 4096) return null;
  const timestamp = Number(ts);
  if (Math.abs(nowS - timestamp) > SVIX_TOLERANCE_S) return null;
  if (secretBytes(secret) === null) return null;
  const expected = await svixSignature(secret, id, timestamp, rawBody);
  let matched = false;
  for (const entry of signatures.split(" ")) {
    const [version, value] = entry.split(",", 2);
    // Every entry is compared (no early exit), so timing does not reveal which one matched.
    if (version === "v1" && value !== undefined && (await secretsEqual(value, expected))) matched = true;
  }
  return matched ? { id, timestamp } : null;
}
