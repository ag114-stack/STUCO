// Fresh re-authentication for destructive actions (API Part 1 §4.9 `account-delete`, "fresh OTP
// or provider login less than 5 min old"; Appendix A5 `business-close`, "Owner only, with
// re-authentication"; Stage F reviews billing-spec-02, billing-security-1).
//
// The app signs in again (email OTP, or Apple / Google) and sends the access token of that fresh
// session as `reauth_token`. It is accepted only when ALL of these hold:
//   - Supabase Auth verifies it (`auth.getUser`: signature, expiry, live session);
//   - it belongs to the caller (`sub` = the verified user, and Auth's user id agrees);
//   - its `amr` (recorded by Auth when the session signed in, unchanged by token refreshes) has
//     a primary sign-in (`otp`, `magiclink`, `oauth`) at most REAUTH_MAX_AGE_S old (and not in
//     the future beyond CLOCK_SKEW_S).
// `iat` alone is NOT used: a refresh issues a new `iat` without anyone signing in. The claims are
// read only from a token Auth has just verified, and only to refuse, never to grant.
// Refusal: 403 `reauth_required` with the catalogue copy (D74; ADR-019 §5: a refusal of an
// authenticated caller, so 403 rather than 422). Callers run this BEFORE withIdempotency, and
// withIdempotency never stores `reauth_required` either, so the same key works once the user
// has signed in again. A malformed `reauth_token` (not JWT-shaped) is still 422
// `validation_failed` from the request schema.

import { z } from "zod";
import type { RequestContext } from "./context.ts";
import { serviceClient } from "./db.ts";
import { ApiError } from "./errors.ts";

/** §4.9: "fresh OTP or provider login less than 5 min old". */
export const REAUTH_MAX_AGE_S = 300;
/** Tolerated difference between Auth's clock and ours. */
export const CLOCK_SKEW_S = 60;
/** Supabase Auth `amr` methods that count as a fresh primary sign-in (email OTP or provider). */
export const REAUTH_METHODS: ReadonlySet<string> = new Set(["otp", "magiclink", "oauth"]);

/** A compact JWT (three base64url parts). */
export const ReauthToken = z
  .string()
  .max(8192)
  .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/, "Log in again to confirm.");

const AmrEntry = z.object({ method: z.string(), timestamp: z.number() });
const ReauthPayload = z.object({ sub: z.string(), amr: z.array(z.unknown()).optional() });

/** 403 `reauth_required` (catalogue copy: "For your security, please sign in again to continue."). */
export function reauthRefused(): ApiError {
  return new ApiError("reauth_required");
}

/**
 * Decodes a JWT payload without verifying it. Only call it on a token Supabase Auth has just
 * verified, and only use the claims to refuse, never to grant.
 */
export function decodeVerifiedJwtPayload(jwt: string): unknown {
  const part = jwt.split(".")[1] ?? "";
  try {
    const base64 = part
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(part.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

/** Newest fresh-sign-in timestamp (seconds) in a verified payload's `amr`, or null. */
export function latestSignInAt(payload: unknown): number | null {
  const parsed = ReauthPayload.safeParse(payload);
  if (!parsed.success) return null;
  let latest: number | null = null;
  for (const item of parsed.data.amr ?? []) {
    const entry = AmrEntry.safeParse(item);
    if (!entry.success || !REAUTH_METHODS.has(entry.data.method)) continue;
    if (latest === null || entry.data.timestamp > latest) latest = entry.data.timestamp;
  }
  return latest;
}

/**
 * Throws 403 `reauth_required` unless `token` is the caller's own fresh sign-in. Auth being
 * unreachable is 500, never a pass.
 */
export async function requireFreshReauth(
  ctx: RequestContext,
  userId: string,
  token: string | undefined,
  nowMs = Date.now(),
): Promise<void> {
  if (token === undefined) throw reauthRefused();
  const { data, error } = await serviceClient(ctx).auth.getUser(token);
  if (error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number" && status >= 400 && status < 500) throw reauthRefused();
    throw new ApiError("internal_error", { cause: "auth getUser (reauth)" });
  }
  const payload = decodeVerifiedJwtPayload(token);
  const sub = ReauthPayload.safeParse(payload);
  if (data.user?.id !== userId || !sub.success || sub.data.sub !== userId) throw reauthRefused();
  const signedInAt = latestSignInAt(payload);
  const nowS = nowMs / 1000;
  if (signedInAt === null || nowS - signedInAt > REAUTH_MAX_AGE_S || signedInAt - nowS > CLOCK_SKEW_S) {
    throw reauthRefused();
  }
}
