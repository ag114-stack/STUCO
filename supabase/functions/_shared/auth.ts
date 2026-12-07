// Caller authentication for Edge Functions (API Part 1 §1.2).
//
// - Users: the Bearer JWT is verified by Supabase Auth with `auth.getUser(jwt)`; unsigned or
//   locally decoded claims are never trusted for identity. The verified token is then passed
//   through to a user-scoped client so `auth.uid()` and RLS apply (decision A2).
// - Cron: `x-cron-secret` compared in constant time with CRON_SHARED_SECRET (Appendix A1–A2).
//
// The decoded `stuco` claim (0011_helpers.sql:274-303) is exposed ONLY for logging and routing
// (`user_type` in the log line). Authorisation stays in SQL, which reads the tables
// (supabase/CLAUDE.md §2; ADR-006). Never branch on a claim to allow or deny anything.

import type { SupabaseClient } from "@supabase/supabase-js";
import { HEADERS } from "@stuco/core/constants/index.ts";
import { stucoClaimFromJwtPayload, type StucoClaim } from "@stuco/core/domain/claims.ts";
import type { RequestContext, UserType } from "./context.ts";
import { secretsEqual } from "./crypto.ts";
import { serviceClient, userClient } from "./db.ts";
import { cronSharedSecret } from "./env.ts";
import { ApiError } from "./errors.ts";

export { serviceClient, userClient } from "./db.ts";

export interface AuthedUser {
  /** `auth.users.id`, as confirmed by Supabase Auth. */
  readonly id: string;
  /** The verified access token. Never log it. */
  readonly jwt: string;
  readonly isAnonymous: boolean;
  /** Authenticator assurance level from the verified token (`aal1` / `aal2`). Logging/UX only. */
  readonly aal: string | null;
  /** The `stuco` claim, for logging and routing only — never authorisation. */
  readonly claim: StucoClaim | null;
  readonly userType: UserType;
  /** User-scoped client (RLS applies). */
  readonly client: SupabaseClient;
}

const BEARER = /^Bearer\s+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i;

/** Extracts the Bearer JWT from `Authorization`, or null. */
export function bearerToken(req: Request): string | null {
  const header = req.headers.get(HEADERS.authorization);
  if (header === null || header.length > 8192) return null;
  return BEARER.exec(header.trim())?.[1] ?? null;
}

/**
 * Decodes a JWT payload WITHOUT verifying it. Only call after `auth.getUser` has accepted the
 * same token, and only to read logging/routing metadata (`stuco`, `aal`).
 */
function decodePayloadUnverified(jwt: string): Record<string, unknown> | null {
  const part = jwt.split(".")[1];
  if (part === undefined) return null;
  try {
    const base64 = part
      .replace(/-/g, "+")
      .replace(/_/g, "/")
      .padEnd(Math.ceil(part.length / 4) * 4, "=");
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * `user_type` for the log line, from the claim (routing/UX only). Precedence: admin, staff
 * device, business user, partner, student. A session without any STUCO role (an anonymous
 * session not yet linked, or a new sign-in before profile-bootstrap) is logged as `anon`.
 */
export function userTypeFromClaim(claim: StucoClaim | null): UserType {
  if (claim === null) return "anon";
  if (claim.admin_role !== null) return "admin";
  if (claim.roles.includes("staff_device")) return "staff_device";
  if (claim.roles.includes("business_user")) return "business_user";
  if (claim.partner_ids.length > 0) return "partner";
  if (claim.roles.includes("student")) return "student";
  return "anon";
}

/** Verifies the caller's JWT with Supabase Auth. Returns null when there is no valid session. */
export async function optionalUser(ctx: RequestContext): Promise<AuthedUser | null> {
  const jwt = bearerToken(ctx.req);
  if (jwt === null) return null;
  const { data, error } = await serviceClient(ctx).auth.getUser(jwt);
  if (error) {
    // 4xx from Auth = the token is invalid, expired or its user is gone: no session. Anything
    // else (Auth unreachable, 5xx) is our failure and must not look like a logout.
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number" && status >= 400 && status < 500) return null;
    throw new ApiError("internal_error", { cause: error });
  }
  if (!data.user) return null;
  const payload = decodePayloadUnverified(jwt);
  // Defence in depth: the verified user must be the token's subject.
  if (payload === null || payload["sub"] !== data.user.id) return null;
  const claim = stucoClaimFromJwtPayload(payload);
  const userType = userTypeFromClaim(claim);
  ctx.log.userType = userType;
  return {
    id: data.user.id,
    jwt,
    isAnonymous: data.user.is_anonymous === true,
    aal: typeof payload["aal"] === "string" ? payload["aal"] : null,
    claim,
    userType,
    client: userClient(ctx, jwt),
  };
}

/** As optionalUser, but throws 401 `unauthenticated` when there is no valid session. */
export async function requireUser(ctx: RequestContext): Promise<AuthedUser> {
  const user = await optionalUser(ctx);
  if (user === null) throw new ApiError("unauthenticated");
  return user;
}

/**
 * Cron → function authentication (`x-cron-secret`, Appendix A1: "compared in constant time …
 * anything else returns 401"). Throws 401 `unauthenticated` on a missing or wrong secret. A
 * missing CRON_SHARED_SECRET on the server throws ConfigError (500): it never authenticates.
 */
export async function requireCronSecret(ctx: RequestContext): Promise<void> {
  const expected = cronSharedSecret();
  const provided = ctx.req.headers.get(HEADERS.cronSecret);
  if (!(await secretsEqual(provided, expected))) throw new ApiError("unauthenticated");
  ctx.log.userType = "service";
}
