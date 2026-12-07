// Edge Function rate limits (fixed window), for the harness call
// `svc_hit_rate_limit(key, max, window_s)` (0013_rpc_core.sql, `public.svc_hit_rate_limit`).
//
// Source: docs/api/edge-functions-part-1.md §1.10. Only rows with a numeric limit *and* a
// window are included. Rows left out on purpose:
//   - Email OTP send: a Supabase Auth dashboard setting (~5 per hour), not an Edge limit.
//   - `verify-uni-confirm` (5 attempts per code): enforced per verification in SQL by
//     `svc_confirm_uni_code` with the `verify.max_attempts` setting, not a time window.
//   - Public RPCs (feed, search, map): no number given; platform limits in P1.
// Over the limit → 429 `rate_limited` with `Retry-After` (§1.10, §2.1).
//
// These numbers live on the server only: the apps must never apply them (CLAUDE.md rule 1).

/** What the limiter key is built from. Source: §1.10 "Key" column. */
export type RateLimitBasis =
  "user" | "ip" | "installation_hash" | "staff_device" | "scanner" | "business" | "admin_user";

export interface RateLimitRule {
  /** Edge Function (or step inside one) the rule applies to. */
  readonly fn: string;
  readonly basis: RateLimitBasis;
  readonly max: number;
  readonly windowS: number;
  /**
   * Key prefix passed to `svc_hit_rate_limit`. Only redeem-swipe documents one
   * (`redeem:user:{uid}`, API Part 2 §7.1 step 1); the others default to `fn`.
   */
  readonly keyPrefix?: string;
  /** `sql` = enforced inside a SQL function from settings; the Edge harness must not double-count. */
  readonly enforcedIn: "edge" | "sql";
  readonly source: string;
  readonly note?: string;
}

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const RATE_LIMITS = {
  "verify-uni-start.user": {
    fn: "verify-uni-start",
    basis: "user",
    max: 5,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10, §4.5",
  },
  "verify-uni-start.ip": {
    fn: "verify-uni-start",
    basis: "ip",
    max: 20,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10, §4.5",
  },
  "profile-bootstrap": {
    fn: "profile-bootstrap",
    basis: "installation_hash",
    max: 2,
    windowS: 30 * DAY,
    enforcedIn: "sql",
    source: "API Part 1 §1.10, §4.2; D06",
    note: "svc_profile_bootstrap (0017) reads devices.new_accounts_per_install / devices.new_accounts_window_days and raises device_signup_limit (→ install_signup_limit)",
  },
  "device-register": {
    fn: "device-register",
    basis: "user",
    max: 10,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10, §4.7",
  },
  "redeem-swipe": {
    fn: "redeem-swipe",
    basis: "user",
    max: 10,
    windowS: MINUTE,
    keyPrefix: "redeem",
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §7.1 step 1",
  },
  "reveal-code": {
    fn: "reveal-code",
    basis: "user",
    max: 10,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
  },
  "affiliate-click": {
    fn: "affiliate-click",
    basis: "user",
    max: 30,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
  },
  scan: {
    fn: "scan",
    basis: "scanner",
    max: 60,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10, §6.3",
    note: "Keyed by staff device, or by scanner user for owner/manager phones",
  },
  "scan.backup": {
    fn: "scan",
    basis: "staff_device",
    max: 5,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10, §6.3 step 6",
    note: "Backup code lookup inside scan",
  },
  "scan-action": {
    fn: "scan-action",
    basis: "staff_device",
    max: 60,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
  },
  undo: {
    fn: "undo",
    basis: "staff_device",
    max: 60,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
  },
  "report-create": {
    fn: "report-create",
    basis: "user",
    max: 10,
    windowS: DAY,
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §9.14",
  },
  "device-link-create": {
    fn: "device-link-create",
    basis: "business",
    max: 10,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
  },
  "business-signup": {
    fn: "business-signup",
    basis: "ip",
    max: 5,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
    note: "Plus CAPTCHA",
  },
  "places-proxy": {
    fn: "places-proxy",
    basis: "user",
    max: 60,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
  },
  "media-sign": {
    fn: "media-sign",
    basis: "user",
    max: 60,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §9.9",
  },
  "stripe-checkout": {
    fn: "stripe-checkout",
    basis: "business",
    max: 10,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 1 §1.10",
  },
  "partner-apply": {
    fn: "partner-apply",
    basis: "ip",
    max: 3,
    windowS: DAY,
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 3 §12",
    note: "Plus CAPTCHA",
  },
  admin: {
    fn: "admin-*",
    basis: "admin_user",
    max: 120,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: 'API Part 1 §1.10 ("Admin functions")',
  },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitId = keyof typeof RATE_LIMITS;

/**
 * Builds the `svc_hit_rate_limit` key as `{prefix}:{basis}:{subject}`, generalising the one
 * documented example (`redeem:user:{uid}`, API Part 2 §7.1). `subject` must be an opaque ID,
 * or a salted hash for IP-based rules, so that no email or raw IP address ends up in
 * `private.rate_limits` or in logs (CLAUDE.md rule 3).
 */
export function rateLimitKey(id: RateLimitId, subject: string): string {
  const rule: RateLimitRule = RATE_LIMITS[id];
  return `${rule.keyPrefix ?? rule.fn}:${rule.basis}:${subject}`;
}
