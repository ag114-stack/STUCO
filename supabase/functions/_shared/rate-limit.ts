// Fixed-window rate limits (API Part 1 §1.10), enforced with
// `public.svc_hit_rate_limit(p_key, p_max, p_window_s)` (0013_rpc_core.sql:203-213). The table
// of limits lives in @stuco/core/constants (RATE_LIMITS); this module only applies it.
//
// Over the limit → 429 `rate_limited` with a `Retry-After` header and `error.retry_after`, both
// in seconds until the current window ends (§1.10). A rule with `overLimitMessage` sends that
// copy as `error.message` instead of the catalogue copy, so the limit never blocks silently
// (D76; e.g. privacy complaints point to the privacy email address).

import {
  RATE_LIMITS,
  rateLimitKey,
  type RateLimitId,
  type RateLimitRule,
} from "@stuco/core/constants/index.ts";
import type { RequestContext } from "./context.ts";
import { rpc, serviceClient } from "./db.ts";
import { ApiError } from "./errors.ts";

/** Rules the Edge layer applies. Rules marked `enforcedIn: "sql"` are counted in SQL instead. */
export type EdgeRateLimitId = {
  [K in RateLimitId]: (typeof RATE_LIMITS)[K]["enforcedIn"] extends "edge" ? K : never;
}[RateLimitId];

const OPAQUE_SUBJECT = /^[0-9A-Za-z_-]{8,128}$/;

/**
 * Seconds until the fixed window containing `nowMs` ends. The SQL window starts at
 * `floor(epoch / window_s) * window_s` (0013:206), so the end is the next multiple. At least 1.
 */
export function secondsUntilWindowEnd(windowS: number, nowMs = Date.now()): number {
  const nowS = nowMs / 1000;
  const end = (Math.floor(nowS / windowS) + 1) * windowS;
  return Math.max(1, Math.ceil(end - nowS));
}

/**
 * Counts one hit against a rule and throws 429 `rate_limited` when it is over the limit.
 *
 * `subject` must be an opaque identifier (a UUID, or a salted hash for IP-based rules), never an
 * email, phone number or raw IP address: it is stored in `private.rate_limits.key`
 * (CLAUDE.md rule 3; core rateLimitKey()).
 */
export async function enforceRateLimit(
  ctx: RequestContext,
  id: EdgeRateLimitId,
  subject: string,
): Promise<void> {
  if (!OPAQUE_SUBJECT.test(subject)) throw new ApiError("internal_error", { cause: "rate limit subject" });
  const rule: RateLimitRule = RATE_LIMITS[id];
  const allowed = await rpc(serviceClient(ctx), "svc_hit_rate_limit", {
    p_key: rateLimitKey(id, subject),
    p_max: rule.max,
    p_window_s: rule.windowS,
  });
  if (allowed === true) return;
  if (allowed !== false) throw new ApiError("internal_error", { cause: "svc_hit_rate_limit shape" });
  throw new ApiError("rate_limited", {
    retryAfter: secondsUntilWindowEnd(rule.windowS),
    ...(rule.overLimitMessage === undefined ? {} : { message: rule.overLimitMessage }),
  });
}
