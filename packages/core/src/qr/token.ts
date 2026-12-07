// ID QR and Offer QR tokens (ADR-016; API Part 1 §6.2–6.3; security.md §8.1).
//
//   S1.{t}.{d}.{w}.{o}.{n}.{mac}
//
//   t   "I" (ID QR) or "O" (Offer QR)
//   d   device UUID, 16 bytes as 22-char unpadded base64url
//   w   floor(unix_seconds / 30), decimal, no leading zeros
//   o   offer UUID as 22-char base64url for "O"; "-" for "I"
//   n   4 random bytes as 6-char base64url (fresh on every render)
//   mac first 16 bytes of HMAC-SHA256(secret, "S1|t|d|w|o|n"), 22-char base64url
//
// The same functions run on the phone (build, offline) and in the `scan` Edge Function
// (parse + verify). Replay protection (`qr_replayed`) and device status (`device_revoked`)
// are decided by the database, not here.

import {
  assertDeviceSecret,
  base64UrlDecode,
  base64UrlEncode,
  base64UrlToUuid,
  uuidToBase64Url,
} from "./base64.ts";
import { asciiBytes, constantTimeEqual } from "./bytes.ts";
import {
  QR_MAC_BYTES,
  QR_NONCE_BYTES,
  QR_TOKEN_MAX_LENGTH,
  QR_TOKEN_VERSION,
  QR_WINDOW_SECONDS,
  QR_WINDOW_TOLERANCE,
} from "./constants.ts";
import { defaultRandomBytes, takeRandomBytes, type RandomBytes } from "./random.ts";
import { hmacSha256 } from "./sha256.ts";
import { timeWindow } from "./window.ts";

/** "I" = ID QR, "O" = Offer QR. ("B" for backup codes exists only on scan sessions.) */
export type TokenType = "I" | "O";

export interface BuildTokenInput {
  type: TokenType;
  /** Student device UUID (`device_id` from `device-register`). */
  deviceId: string;
  /** 32-byte per-device secret from secure storage. */
  secret: Uint8Array;
  /** Required for "O"; must be absent (or null) for "I". */
  offerId?: string | null;
  /** `Date.now() + serverOffsetMs` (API Part 1 §6.4). */
  nowMs: number;
  /** Override the CSPRNG (tests, or an `expo-crypto` adapter). Defaults to `crypto.getRandomValues`. */
  randomBytes?: RandomBytes;
}

/** A syntactically valid token whose MAC has not been checked yet. */
export interface ParsedToken {
  version: typeof QR_TOKEN_VERSION;
  type: TokenType;
  /** Lower-case device UUID. Use it to fetch the secret (0013 `svc_device_secret`). */
  deviceId: string;
  /** Lower-case offer UUID for "O"; null for "I". */
  offerId: string | null;
  window: number;
  /** 6-char base64url nonce, stored as text in private.used_qr_tokens. */
  nonce: string;
  /** Truncated MAC (16 bytes). */
  mac: Uint8Array;
  /** The exact ASCII string that was signed: "S1|t|d|w|o|n". */
  signedPayload: string;
}

export type ParseTokenResult = { ok: true; token: ParsedToken } | { ok: false; code: "qr_invalid" };

export interface VerifyTokenInput {
  token: string;
  secret: Uint8Array;
  /** Server clock in milliseconds. */
  nowMs: number;
}

export type VerifyTokenResult =
  | { ok: true; type: TokenType; deviceId: string; offerId: string | null; window: number; nonce: string }
  | { ok: false; code: "qr_invalid" | "qr_expired" };

const WINDOW_PATTERN = /^(?:0|[1-9][0-9]{0,14})$/;
const NONCE_LENGTH = 6; // 4 bytes in unpadded base64url
const MAC_LENGTH = 22; // 16 bytes in unpadded base64url
const NO_OFFER = "-";

function signedPayload(t: TokenType, d: string, w: number, o: string, n: string): string {
  return `${QR_TOKEN_VERSION}|${t}|${d}|${w}|${o}|${n}`;
}

function computeMac(secret: Uint8Array, payload: string): Uint8Array {
  return hmacSha256(secret, asciiBytes(payload)).subarray(0, QR_MAC_BYTES);
}

/** Builds a fresh token. Runs offline on the phone; a new nonce is drawn on every call. */
export function buildToken(input: BuildTokenInput): string {
  const { type, deviceId, secret, offerId, nowMs, randomBytes = defaultRandomBytes } = input;
  assertDeviceSecret(secret, "buildToken");

  let o: string;
  if (type === "O") {
    if (typeof offerId !== "string") throw new TypeError("buildToken: an Offer QR needs offerId");
    o = uuidToBase64Url(offerId);
  } else if (type === "I") {
    if (offerId !== undefined && offerId !== null) {
      throw new TypeError("buildToken: an ID QR must not carry offerId");
    }
    o = NO_OFFER;
  } else {
    throw new TypeError('buildToken: type must be "I" or "O"');
  }

  const d = uuidToBase64Url(deviceId);
  const w = timeWindow(nowMs, QR_WINDOW_SECONDS);
  const n = base64UrlEncode(takeRandomBytes(randomBytes, QR_NONCE_BYTES));
  const payload = signedPayload(type, d, w, o, n);
  const mac = base64UrlEncode(computeMac(secret, payload));
  return `${QR_TOKEN_VERSION}.${type}.${d}.${w}.${o}.${n}.${mac}`;
}

/** Parses a token string without checking its MAC or window. Anything malformed is `qr_invalid`. */
export function parseToken(input: unknown): ParseTokenResult {
  const invalid = { ok: false, code: "qr_invalid" } as const;
  if (typeof input !== "string" || input.length > QR_TOKEN_MAX_LENGTH) return invalid;

  const parts = input.split(".");
  if (parts.length !== 7) return invalid;
  const [version, t, d, w, o, n, mac] = parts as [string, string, string, string, string, string, string];

  if (version !== QR_TOKEN_VERSION) return invalid;
  if (t !== "I" && t !== "O") return invalid;

  const deviceId = base64UrlToUuid(d);
  if (deviceId === null) return invalid;

  if (!WINDOW_PATTERN.test(w)) return invalid;
  const window = Number(w);

  let offerId: string | null = null;
  if (t === "O") {
    offerId = base64UrlToUuid(o);
    if (offerId === null) return invalid;
  } else if (o !== NO_OFFER) {
    return invalid;
  }

  if (n.length !== NONCE_LENGTH || base64UrlDecode(n) === null) return invalid;

  const macBytes = mac.length === MAC_LENGTH ? base64UrlDecode(mac) : null;
  if (macBytes === null) return invalid;

  return {
    ok: true,
    token: {
      version: QR_TOKEN_VERSION,
      type: t,
      deviceId,
      offerId,
      window,
      nonce: n,
      mac: macBytes,
      signedPayload: signedPayload(t, d, window, o, n),
    },
  };
}

/**
 * Verifies a token for the `scan` Edge Function: parse, then the MAC in constant time, then
 * the window (`|server_w − w| ≤ 1`). The MAC is checked before the window so an expired
 * forgery is reported as `qr_invalid`, never as `qr_expired`. On success the caller still
 * has to consume `(deviceId, window, nonce)` with `svc_consume_qr_token` (`qr_replayed`).
 */
export function verifyToken(input: VerifyTokenInput): VerifyTokenResult {
  const { token, secret, nowMs } = input;
  assertDeviceSecret(secret, "verifyToken");
  const serverWindow = timeWindow(nowMs, QR_WINDOW_SECONDS);

  const parsed = parseToken(token);
  if (!parsed.ok) return parsed;
  const p = parsed.token;

  if (!constantTimeEqual(computeMac(secret, p.signedPayload), p.mac)) {
    return { ok: false, code: "qr_invalid" };
  }
  if (Math.abs(serverWindow - p.window) > QR_WINDOW_TOLERANCE) {
    return { ok: false, code: "qr_expired" };
  }
  return {
    ok: true,
    type: p.type,
    deviceId: p.deviceId,
    offerId: p.offerId,
    window: p.window,
    nonce: p.nonce,
  };
}
