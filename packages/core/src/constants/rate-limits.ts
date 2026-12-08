// Edge Function rate limits (fixed window), for the harness call
// `svc_hit_rate_limit(key, max, window_s)` (0013_rpc_core.sql, `public.svc_hit_rate_limit`).
//
// Sources: docs/api/edge-functions-part-1.md §1.10, plus the per-endpoint "Rate limit" rows of
// API Parts 2–3 and Appendix A for Stage F endpoints not in the §1.10 table, and Stage F's
// security corrections (decisions.md, 2026-12-08: backup codes per scanner and per student;
// scan-action/undo per scanner). Only rows with a numeric limit *and* a window are included;
// `provisional: true` marks a number the spec leaves "⚠️ To set", chosen here so the endpoint is
// not unlimited until a decision replaces it (docs/decisions/open-questions.md).
// Rows left out on purpose:
//   - Email OTP send: a Supabase Auth dashboard setting (~5 per hour), not an Edge limit.
//   - `verify-uni-confirm` (5 attempts per code): enforced per verification in SQL by
//     `svc_confirm_uni_code` with the `verify.max_attempts` setting, not a time window.
//   - Public RPCs (feed, search, map): no number given; platform limits in P1.
//   - Stage F endpoints whose spec gives no limit: account-delete (re-authentication gated),
//     invite-accept, device-link-claim (anonymous session created with CAPTCHA), device-revoke,
//     business-submit, branch-create, business-close, billing-loyalty-toggle, appeal-decide
//     (covered by `admin`), stripe-webhook, notify, cron-dispatch (internal).
//   - `quick_create_offer` (30 per hour per user): counted inside the RPC, not by the Edge layer.
// Over the limit → 429 `rate_limited` with `Retry-After` (§1.10, §2.1).
//
// These numbers live on the server only: the apps must never apply them (CLAUDE.md rule 1).

/** What the limiter key is built from. Source: §1.10 "Key" column. */
export type RateLimitBasis =
  | "user"
  | "ip"
  | "installation_hash"
  | "staff_device"
  | "scanner"
  | "business"
  | "admin_user"
  /** One device-link screen opening: a hash of the user id and the opening's Idempotency-Key. */
  | "opening";

export interface RateLimitRule {
  /** Edge Function (or step inside one) the rule applies to. */
  readonly fn: string;
  readonly basis: RateLimitBasis;
  readonly max: number;
  readonly windowS: number;
  /**
   * Key prefix passed to `svc_hit_rate_limit`; defaults to `fn`. redeem-swipe documents one
   * (`redeem:user:{uid}`, API Part 2 §7.1 step 1). Two rules on the same function and basis
   * MUST have different prefixes, or they share one counter (the backup-code rules inside
   * `scan`, Stage F security correction 2.2).
   */
  readonly keyPrefix?: string;
  /** `sql` = enforced inside a SQL function from settings; the Edge harness must not double-count. */
  readonly enforcedIn: "edge" | "sql";
  readonly source: string;
  readonly note?: string;
  /** The spec says "⚠️ To set": this number is a placeholder until a decision is recorded. */
  readonly provisional?: true;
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
    basis: "scanner",
    max: 5,
    windowS: MINUTE,
    keyPrefix: "scan-backup",
    enforcedIn: "edge",
    source: "API Part 1 §1.10, §6.3 step 6; OQ-GAP-21; Stage F security corrections 2.2–2.3",
    note: "Every backup-code attempt, counted per scanner (staff device, or business user for owner/manager phones) BEFORE svc_backup_devices, so unknown member codes count too",
  },
  "scan.backup.student": {
    fn: "scan",
    basis: "user",
    max: 10,
    windowS: MINUTE,
    keyPrefix: "scan-backup-student",
    enforcedIn: "edge",
    source: "API Part 1 §1.10, §6.3 step 6; OQ-GAP-21 (10 per minute); Stage F security correction 2.1",
    note: "Per student across all scanners, keyed by the user_id svc_backup_devices returns, counted before verifyBackupSuffix. Never keyed by the 5-character member code",
  },
  "scan-action": {
    fn: "scan-action",
    basis: "scanner",
    max: 60,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §7.2; Stage F security correction 2.4",
    note: "Per scanner: staff device, or business user for owner/manager phones",
  },
  undo: {
    fn: "undo",
    basis: "scanner",
    max: 60,
    windowS: MINUTE,
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §7.5; Stage F security correction 2.4",
    note: "Per scanner: staff device, or business user for owner/manager phones",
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
  "business-signup.check.ip": {
    fn: "business-signup",
    basis: "ip",
    max: 30,
    windowS: HOUR,
    keyPrefix: "business-signup-check",
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §9.3 (mode check)",
    provisional: true,
    note: "Spec gives no limit for check. Own prefix, so check never spends create's allowance. Anonymous callers also need CAPTCHA",
  },
  "business-signup.check.user": {
    fn: "business-signup",
    basis: "user",
    max: 30,
    windowS: HOUR,
    keyPrefix: "business-signup-check",
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §9.3 (mode check)",
    provisional: true,
    note: "Spec gives no limit for check",
  },
  "device-link-create.refresh": {
    fn: "device-link-create",
    basis: "opening",
    max: 13,
    windowS: 10 * MINUTE,
    keyPrefix: "device-link-create-refresh",
    enforcedIn: "edge",
    source: "API Part 1 §1.10; API Part 2 §9.8 (QR refresh every ~55 s for one 10-minute screen opening)",
    provisional: true,
    note: "ceil(600 / 55) + 2 refreshes per opening; refreshes skip the per-business count only within this cap",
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
  "account-delete-cancel": {
    fn: "account-delete-cancel",
    basis: "user",
    max: 5,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Appendix A4 (account-delete-cancel)",
  },
  "invite-send": {
    fn: "invite-send",
    basis: "business",
    max: 20,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Part 2 §9.5 (invite-send)",
  },
  "appeal-submit": {
    fn: "appeal-submit",
    basis: "user",
    max: 10,
    windowS: DAY,
    enforcedIn: "edge",
    source: "API Appendix A9 (appeal-submit)",
    provisional: true,
    note: "Spec: ⚠️ To set",
  },
  "privacy-complaint-submit.user": {
    fn: "privacy-complaint-submit",
    basis: "user",
    max: 10,
    windowS: DAY,
    enforcedIn: "edge",
    source: "API Appendix A10 (privacy-complaint-submit)",
    provisional: true,
    note: "Signed-in callers. Spec: ⚠️ To set, generous enough never to block a genuine complaint",
  },
  "privacy-complaint-submit.ip": {
    fn: "privacy-complaint-submit",
    basis: "ip",
    max: 20,
    windowS: HOUR,
    enforcedIn: "edge",
    source: "API Appendix A10 (privacy-complaint-submit)",
    provisional: true,
    note: "Signed-out callers, plus CAPTCHA. Per hour, not per day, so a shared university network is not blocked for a whole day",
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
 * or a salted hash for IP-based rules (`ipHash(ctx)` in supabase/functions/_shared/crypto.ts,
 * keyed with RATE_LIMIT_IP_SALT, OQ-GAP-44), so that no email, member code or raw IP address
 * ends up in `private.rate_limits` or in logs (CLAUDE.md rule 3).
 */
export function rateLimitKey(id: RateLimitId, subject: string): string {
  const rule: RateLimitRule = RATE_LIMITS[id];
  return `${rule.keyPrefix ?? rule.fn}:${rule.basis}:${subject}`;
}
