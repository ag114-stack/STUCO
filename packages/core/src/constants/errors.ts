// API error catalogue, SQL → API mapping and message formatting (ADR-017, ADR-019 §5).
//
// Sources, in order of authority for each field:
//   - Code, HTTP status and copy: docs/api/edge-functions-part-1.md §2.1–§2.9. Every entry here
//     has a §2 row and every §2 row has an entry (test/constants/errors.test.ts checks both ways).
//   - Founder decisions 2026-12-08 §3.1 (D74, INF-49): new codes, the 409 statuses, the 413, the
//     `{min_age}` / `{max}` placeholders; ADR-019 §5: `reauth_required` and `owner_unconfirmed`
//     are 403. Copy for every reachable code is a draft the founder reviews before launch.
//   - Every code raised by SQL in supabase/migrations/*.sql (`private.fail('…')` at
//     0013_rpc_core.sql:19-23, the `private.offer_block_reason` results, `population_locked`
//     0002:80, `last_owner` 0016:157, `slug_reserved` 0004:71). These get HTTP 422 by the §1.5
//     rule ("P0001 with message X → code X, HTTP 422 unless §2 says otherwise").
//   - Where the API spec and decisions or migrations disagree, the decisions and migrations win
//     (docs/api/edge-functions-part-1.md header); conflicts are listed in ADR-017.
//
// Retired codes (RETIRED_SQL_ERROR_CODES): migrations are forward-only, so a code a later
// migration renamed is still written in the older files. It is not an alias: the live schema
// never raises it (pgTAP gate), and only files older than `retiredIn` may contain it.
//
// Copy placeholders are `{name}` tokens from ERROR_COPY_PLACEHOLDERS. formatMessage() fills them
// from explicit params; toErrorEnvelope() also fills them from the primitive values in `details`
// (for example `details.min_age`, `details.max`, `details.days`). Copy is British English.

import type { ApiSuccess } from "./api.ts";

/** HTTP statuses an error may carry. Source: API Part 1 §1.5 status table. */
export const HTTP_ERROR_STATUSES = [400, 401, 403, 404, 409, 413, 422, 426, 429, 500, 502, 503] as const;
export type HttpErrorStatus = (typeof HTTP_ERROR_STATUSES)[number];

/**
 * `{name}` tokens allowed in catalogue copy. The server fills them from the error's `details`
 * (or values the Edge Function supplies); see API Part 1 §2 intro.
 */
export const ERROR_COPY_PLACEHOLDERS = [
  "n",
  "time",
  "days",
  "from",
  "to",
  "date",
  "branch",
  "max",
  "city",
  "min_age",
] as const;
export type ErrorCopyPlaceholder = (typeof ERROR_COPY_PLACEHOLDERS)[number];

/** Catalogue groups, following API Part 1 §2.1–2.9. */
export type ErrorGroup =
  | "generic" // §2.1
  | "account" // §2.2
  | "discovery" // §2.3
  | "qr" // §2.4
  | "redemption" // §2.5
  | "punch_card" // §2.6
  | "business" // §2.7
  | "billing" // §2.8
  | "admin_partner"; // §2.9

/**
 * How the documented copy says the code is presented, where it is not a plain message:
 * `silent` (the app handles it without a message), `developer` (developer error, never shown),
 * `hidden` (the student never sees the item), `configured` (message comes from configuration).
 */
export type ErrorPresentation = "silent" | "developer" | "hidden" | "configured";

export interface ErrorDefinition {
  readonly http: HttpErrorStatus;
  /** Default user message, or null when none is documented. */
  readonly message: string | null;
  /** Student app copy (F04), when the source gives one. */
  readonly student?: string | null;
  /** Business app / staff copy (F11), when the source gives one. */
  readonly staff?: string | null;
  readonly presentation?: ErrorPresentation;
  readonly group: ErrorGroup;
  /** Where the entry comes from (doc section and/or migration file:line). */
  readonly source: string;
  readonly note?: string;
}

const P1 = "API Part 1";
const D74 = "founder decisions 2026-12-08 §3.1 (D74)";

export const ERROR_CATALOGUE = {
  // ---------- §2.1 Generic ----------
  unauthenticated: {
    http: 401,
    message: "Please log in again.",
    group: "generic",
    source: `${P1} §2.1`,
    note: "Session expired",
  },
  forbidden: {
    http: 403,
    message: "You don't have access to this.",
    group: "generic",
    source: `${P1} §2.1; §1.5 (42501 RLS denial)`,
  },
  mfa_required: {
    http: 403,
    message: "Finish two-step login to continue.",
    group: "generic",
    source: `${P1} §2.1`,
    note: "Admins with aal1",
  },
  not_found: {
    http: 404,
    message: "We couldn't find that.",
    group: "generic",
    source: `${P1} §2.1; raised widely in SQL`,
    note: "Also 'exists but not visible'. README §7: offers show 'Offer unavailable' / staff 'Offer not available'",
  },
  validation_failed: {
    http: 422,
    message: "Please check the highlighted fields.",
    group: "generic",
    source: `${P1} §2.1, §1.9`,
    note: "details.fields: { path: message }",
  },
  conflict: {
    http: 409,
    message: "That already exists.",
    group: "generic",
    source: `${P1} §2.1; §1.5 (23505 unique violation)`,
  },
  version_conflict: {
    http: 409,
    message: "Someone else edited this a moment ago. Reload to see the latest version.",
    group: "generic",
    source: `${P1} §2.1; 0014 private.fail`,
    note: "details.current_version",
  },
  idempotency_key_required: {
    http: 400,
    message: null,
    presentation: "developer",
    group: "generic",
    source: `${P1} §2.1; 0013 redeem_offer, 0020`,
  },
  idempotency_conflict: {
    http: 409,
    message: null,
    presentation: "developer",
    group: "generic",
    source: `${P1} §2.1, §1.6; 0020, 0021 §20B`,
    note: "Same key, different body; or details.in_progress: the first request with this key is still running. invokeEdge retries 3 times (1 s, 2 s, 4 s) with the same key, then shows STILL_WORKING_MESSAGE (D75)",
  },
  rate_limited: {
    http: 429,
    message: "Too many attempts. Try again in a minute.",
    group: "generic",
    source: `${P1} §2.1, §1.10`,
    note: "retry_after in seconds plus Retry-After header. A rule with overLimitMessage (privacy-complaint-submit) sends that copy instead (D76)",
  },
  feature_disabled: {
    http: 403,
    message: "This isn't available yet.",
    group: "generic",
    source: `${P1} §2.1, §1.12`,
  },
  reauth_required: {
    http: 403,
    message: "For your security, please sign in again to continue.",
    group: "generic",
    source: `${P1} §2.1; ${D74}; ADR-019 §5 (403); OQ-GAP-63`,
    note: "account-delete and business-close without a fresh re-authentication (_shared/reauth.ts)",
  },
  upgrade_required: {
    http: 426,
    message: "Please update STUCO to continue.",
    group: "generic",
    source: `${P1} §2.1, §1.4`,
  },
  payload_too_large: {
    http: 413,
    message: "That's too much to send in one go. Try a smaller file or shorter text.",
    group: "generic",
    source: `${P1} §2.1, §1.5; ${D74}; OQ-GAP-43`,
    note: "Body over the size limit, by Content-Length or while streaming (_shared/validate.ts)",
  },
  maintenance: {
    http: 503,
    message: null,
    presentation: "configured",
    group: "generic",
    source: `${P1} §2.1, §1.12`,
    note: "Message comes from app_config (maintenance_mode)",
  },
  dependency_unavailable: {
    http: 503,
    message: "Something on our side is busy. Please try again shortly.",
    group: "generic",
    source: `${P1} §2.1`,
    note: "Stripe/Places/Resend down",
  },
  internal_error: {
    http: 500,
    message: "Something went wrong. Please try again.",
    group: "generic",
    source: `${P1} §2.1, §1.4`,
    note: "Always has request_id. Unknown codes are treated as internal_error (§1.4)",
  },

  // ---------- §2.2 Accounts and verification ----------
  account_inactive: {
    http: 403,
    message: "Your account isn't active. Contact support.",
    staff: "Account not active",
    group: "account",
    source: `${P1} §2.2; staff copy: supabase/migrations/README.md §7; 0013, 0017`,
  },
  account_pending_deletion: {
    http: 403,
    message: "Your account is scheduled for deletion. Log in to cancel it.",
    group: "account",
    source: `${P1} §2.2`,
  },
  under_minimum_age: {
    http: 422,
    message: "You need to be {min_age} or over to use STUCO.",
    group: "account",
    source: `${P1} §2.2; SQL raises under_age (svc_profile_bootstrap) with details.min_age; D01; OQ-GAP-42`,
    note: "{min_age} comes from details.min_age (setting account.min_age)",
  },
  profile_exists: {
    http: 409,
    message: null,
    presentation: "silent",
    group: "account",
    source: `${P1} §2.2`,
    note: "App continues",
  },
  partner_code_invalid: {
    http: 422,
    message: "We don't recognise that code. You can carry on without it.",
    group: "account",
    source: `${P1} §2.2; SQL raises invalid_partner_code (0017 svc_profile_bootstrap)`,
  },
  install_signup_limit: {
    http: 429,
    message: "Too many new accounts on this phone recently. Contact support if this is a mistake.",
    group: "account",
    source: `${P1} §2.2; D06; SQL raises device_signup_limit (0017 svc_profile_bootstrap)`,
  },
  identity_already_linked: {
    http: 409,
    message: "That login is already linked to another STUCO account.",
    group: "account",
    source: `${P1} §2.2, §4.4`,
  },
  cannot_unlink_last_identity: {
    http: 422,
    message: "You need at least one way to log in.",
    group: "account",
    source: `${P1} §2.2, §4.4`,
  },
  unknown_domain: {
    http: 422,
    message: "We don't recognise that university email yet. Tell us your university and we'll check it.",
    group: "account",
    source: `${P1} §2.2`,
  },
  staff_domain: {
    http: 422,
    message: "That looks like a staff email. Please use your student email.",
    group: "account",
    source: `${P1} §2.2, §4.5; 0021 svc_start_uni_verification (OQ-GAP-31)`,
  },
  university_email_in_use: {
    http: 409,
    message:
      "This university email is already verified on another account. Contact support if that's not you.",
    group: "account",
    source: `${P1} §2.2; ${D74}; OQ-GAP-28; 0022 svc_confirm_uni_code, svc_start_uni_verification`,
    note: "Split from the retired email_in_use",
  },
  login_email_in_use: {
    http: 409,
    message: "This email is already used to sign in to another STUCO account. Sign in with it instead.",
    group: "account",
    source: `${P1} §2.2; ${D74}; OQ-GAP-28; 0022 svc_profile_bootstrap, svc_recover_owner`,
    note: "Split from the retired email_in_use: a login email already on another profile",
  },
  code_expired: {
    http: 422,
    message: "That code has expired. We'll send a new one.",
    group: "account",
    source: `${P1} §2.2; 0013 svc_confirm_uni_code`,
  },
  too_many_attempts: {
    http: 429,
    message: "Too many wrong codes. Request a new one.",
    group: "account",
    source: `${P1} §2.2; 0013 svc_confirm_uni_code`,
  },
  verification_pending: {
    http: 409,
    message: "We've already sent you a code. Check your inbox.",
    group: "account",
    source: `${P1} §2.2, §4.5; 0021 svc_start_uni_verification (pending code under 60 s old, OQ-GAP-31)`,
  },
  deletion_window_passed: {
    http: 422,
    message: "Your account has been deleted. You can sign up again.",
    group: "account",
    source: "Appendix A §A4 account-delete-cancel; 0017 svc_cancel_account_deletion",
    note: "HTTP not documented: 422 by the §1.5 rule",
  },
  deletion_not_due: {
    http: 409,
    message: null,
    presentation: "developer",
    group: "account",
    source:
      "0021_api_support.sql svc_prepare_account_deletion (re-reads state, Appendix A §A1 / AA:29); D05, C20b",
    note: "Internal: cron-dispatch skips the user. Raised when the account is not pending deletion past the grace period (students) or not yet eligible under C20b (business users)",
  },
  invalid_email: {
    http: 422,
    message: "That doesn't look like an email address.",
    group: "account",
    source: "0017_service_rpcs.sql:273 svc_start_uni_verification; OQ-GAP-39",
  },
  referral_already_recorded: {
    http: 409,
    message: "You've already added a code to your account, and it can't be changed.",
    group: "account",
    source: `${P1} §2.2; founder decisions 2026-12-08 §2.4 (D38a); 0022 svc_attach_referral`,
    note: "referral-attach when referral_recorded_at is already set",
  },
  referral_window_closed: {
    http: 422,
    message: "Codes can only be added within {days} days of signing up.",
    group: "account",
    source: `${P1} §2.2; founder decisions 2026-12-08 §2.4 (D38a); 0022 svc_attach_referral`,
    note: "{days} comes from details.days (setting referral.attach_window_days)",
  },

  // ---------- §2.3 Discovery ----------
  location_required: {
    http: 422,
    message: null,
    presentation: "silent",
    group: "discovery",
    source: `${P1} §2.3`,
    note: "Discovery only: the app shows the city picker. Branches without coordinates raise branch_location_required (OQ-GAP-33)",
  },
  invalid_bounds: {
    http: 422,
    message: null,
    presentation: "silent",
    group: "discovery",
    source: `${P1} §2.3; 0014 map_branches`,
    note: "App re-requests",
  },
  query_too_short: {
    http: 422,
    message: null,
    presentation: "silent",
    group: "discovery",
    source: `${P1} §2.3`,
    note: "No search under 2 characters",
  },

  // ---------- §2.4 QR and scanning (message = staff copy) ----------
  qr_invalid: {
    http: 422,
    message: "That's not a STUCO code.",
    staff: "That's not a STUCO code.",
    student: null,
    group: "qr",
    source: `${P1} §2.4, §6.3`,
  },
  qr_expired: {
    http: 422,
    message: "Code expired. Ask the customer to reopen it.",
    staff: "Code expired. Ask the customer to reopen it.",
    student: "Code refreshed, show the new one.",
    group: "qr",
    source: `${P1} §2.4, §6.3`,
  },
  qr_replayed: {
    http: 422,
    message: "This code has already been used. Ask for a fresh one.",
    staff: "This code has already been used. Ask for a fresh one.",
    student: null,
    group: "qr",
    source: `${P1} §2.4, §6.3`,
  },
  device_revoked: {
    http: 403,
    message: "This customer's phone was signed out. Ask them to log in again.",
    staff: "This customer's phone was signed out. Ask them to log in again.",
    student: "You've been signed out on this phone.",
    group: "qr",
    source: `${P1} §2.4; API Part 2 §7.1`,
  },
  session_expired: {
    http: 422,
    message: "Scan again.",
    staff: "Scan again.",
    student: null,
    group: "qr",
    source: `${P1} §2.4; 0013`,
  },
  session_exhausted: {
    http: 422,
    message: "Scan again.",
    staff: "Scan again.",
    student: null,
    group: "qr",
    source: `${P1} §2.4; 0013`,
    note: "Max 10 actions per scan session (scan.max_actions)",
  },
  offer_mismatch: {
    http: 422,
    message: "This code is for a different offer.",
    staff: "This code is for a different offer.",
    student: null,
    group: "qr",
    source: `${P1} §2.4; 0013`,
  },
  use_id_qr: {
    http: 422,
    message: "Stamps need the customer's ID QR, not an offer code.",
    staff: "Stamps need the customer's ID QR, not an offer code.",
    student: null,
    group: "qr",
    source: `${P1} §2.4; 0013`,
  },
  device_not_linked: {
    http: 403,
    message: "This device has been removed. Ask your manager.",
    staff: "This device has been removed. Ask your manager.",
    student: null,
    group: "qr",
    source: `${P1} §2.4; 0013, 0020`,
  },
  not_allowed: {
    http: 403,
    message: "You can't do that at this branch.",
    staff: "You can't do that at this branch.",
    student: null,
    group: "qr",
    source: `${P1} §2.4; raised widely in SQL`,
    note: "README §7 pairs it with device_not_linked copy; §2.4 wins (ADR-017). SQL raises it for any permission refusal, not only at a branch",
  },

  // ---------- §2.5 Redemption and offers (message = student copy, or staff when student has none) ----------
  not_live: {
    http: 422,
    message: "This offer isn't available.",
    student: "This offer isn't available.",
    staff: "Offer not available.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason`,
  },
  not_started: {
    http: 422,
    message: "Starts at {time}",
    student: "Starts at {time}",
    staff: "Not started yet.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason`,
  },
  ended: {
    http: 422,
    message: "This offer has ended.",
    student: "This offer has ended.",
    staff: "This offer has ended.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason`,
  },
  tier_locked: {
    http: 422,
    message: "🔒 Verify to unlock",
    student: "🔒 Verify to unlock",
    staff: "This offer is for verified students only.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason`,
  },
  age_restricted: {
    http: 422,
    message: "18+ only.",
    student: null,
    staff: "18+ only.",
    presentation: "hidden",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason; D01`,
    note: "Student: hidden (the offer is not shown to under-18s)",
  },
  outside_valid_times: {
    http: 422,
    message: "Available {days} from {time}",
    student: "Available {days} from {time}",
    staff: "Valid {days} {from}–{to}.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason`,
  },
  already_used: {
    http: 422,
    message: "Used ✓",
    student: "Used ✓",
    staff: "Already used on {date}",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason`,
    note: "Staff first-visit variant: 'Already used their first-visit offer.'",
  },
  cooldown: {
    http: 422,
    message: "Available again in {n} min",
    student: "Available again in {n} min",
    staff: "Available again in {n} min.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason; D18`,
    note: "details.available_again_at (§1.5 example)",
  },
  sold_out: {
    http: 422,
    message: "All gone",
    student: "All gone",
    staff: "All gone.",
    group: "redemption",
    source: `${P1} §2.5; 0013`,
  },
  sold_out_branch: {
    http: 422,
    message: "All gone at this branch",
    student: "All gone at this branch",
    staff: "All gone at this branch.",
    group: "redemption",
    source: `${P1} §2.5; 0013`,
  },
  daily_limit: {
    http: 422,
    message: "All gone today",
    student: "All gone today",
    staff: "Today's limit has been reached.",
    group: "redemption",
    source: `${P1} §2.5; 0013`,
  },
  daily_limit_branch: {
    http: 422,
    message: "All gone today",
    student: "All gone today",
    staff: "Today's limit has been reached.",
    group: "redemption",
    source: `${P1} §2.5; 0013`,
  },
  too_far: {
    http: 422,
    message: "You need to be at {branch} to redeem.",
    student: "You need to be at {branch} to redeem.",
    staff: null,
    group: "redemption",
    source: `${P1} §2.5; API Part 2 §7.1; 0013`,
    note: "details.fallback = 'offer_qr' (API Part 2 §7.1)",
  },
  location_unconfirmed: {
    http: 422,
    message: "We can't confirm your location. Ask staff to scan your offer QR.",
    student: "We can't confirm your location. Ask staff to scan your offer QR.",
    staff: null,
    group: "redemption",
    source: `${P1} §2.5; API Part 2 §7.1; 0013; D13`,
    note: "README §7 and QA plans say 'Ask staff to scan your ID'; §2.5 kept (ADR-017)",
  },
  location_stale: {
    http: 422,
    message: "Your location is out of date. Try again.",
    student: "Your location is out of date. Try again.",
    staff: null,
    group: "redemption",
    source: "API Part 2 G8, §7.1 step 4; API Part 3 §14",
    note: "Raised by the Edge Function when location.captured_at is older than 60 s",
  },
  swipe_not_allowed: {
    http: 422,
    message: "This offer needs staff to scan your code. Show your ID QR at the till.",
    student: "This offer needs staff to scan your code. Show your ID QR at the till.",
    staff: null,
    group: "redemption",
    source: `${P1} §2.5; ${D74}, D11; ADR-019; 0022 redeem_offer`,
    note: "A swipe on a staff_scan offer. Staff never receive it: staff scans are accepted on staff_scan (replaces the retired swipe_disabled)",
  },
  method_not_allowed: {
    http: 422,
    message: null,
    presentation: "silent",
    group: "redemption",
    source: `${P1} §2.5; 0013, 0020`,
    note: "App shows the correct method",
  },
  method_not_supported: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "redemption",
    source: `${P1} §2.5; 0013, 0020`,
  },
  branch_required: {
    http: 422,
    message: "Choose the branch you're at.",
    student: "Choose the branch you're at.",
    staff: "Not valid at this branch.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason, 0014`,
  },
  not_at_branch: {
    http: 422,
    message: "Choose the branch you're at.",
    student: "Choose the branch you're at.",
    staff: "Not valid at this branch.",
    group: "redemption",
    source: `${P1} §2.5; 0013 offer_block_reason`,
  },
  scanner_required: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "redemption",
    source: `${P1} §2.5; 0013, 0020`,
  },
  undo_window_passed: {
    http: 422,
    message: "Too late to undo. Ask your manager to correct it.",
    student: null,
    staff: "Too late to undo. Ask your manager to correct it.",
    group: "redemption",
    source: `${P1} §2.5; 0013`,
  },
  cannot_undo_reveal: {
    http: 422,
    message: "Code reveals can't be undone.",
    student: null,
    staff: "Code reveals can't be undone.",
    group: "redemption",
    source: `${P1} §2.5; 0013`,
  },
  undo_after_newer_stamps: {
    http: 422,
    message: "Undo the newer stamps first.",
    student: null,
    staff: "Undo the newer stamps first.",
    group: "redemption",
    source: `${P1} §2.5; 0016 (C18)`,
  },

  // ---------- §2.6 Punch cards ----------
  loyalty_off: {
    http: 422,
    message: "This card is paused by the business.",
    student: "This card is paused by the business.",
    staff: "Punch cards are switched off.",
    group: "punch_card",
    source: `${P1} §2.6; 0013`,
  },
  stamp_cooldown: {
    http: 422,
    message: "Next stamp available in {n} min.",
    staff: "Next stamp available in {n} min.",
    group: "punch_card",
    source: `${P1} §2.6; 0013 add_stamps; D15`,
  },
  too_many_stamps: {
    http: 422,
    message: "Max {max} stamps per scan.",
    staff: "Max {max} stamps per scan.",
    group: "punch_card",
    source: `${P1} §2.6; 0013 add_stamps (details.max); D14`,
    note: "README §7 hard-codes 'Max 3 per scan'; owners can set 1–10 (D14), so §2.6's {max} is kept",
  },
  no_reward: {
    http: 422,
    message: "This card isn't full yet.",
    staff: "This card isn't full yet.",
    group: "punch_card",
    source: `${P1} §2.6; 0013`,
  },
  reward_already_redeemed: {
    http: 422,
    message: "Reward already given.",
    staff: "Reward already given.",
    group: "punch_card",
    source: `${P1} §2.6; 0013`,
  },
  reason_required: {
    http: 422,
    message: "Please add a reason.",
    group: "punch_card",
    source: `${P1} §2.6; 0013, 0014`,
  },
  invalid_delta: {
    http: 422,
    message: "Choose between 1 and 20 stamps.",
    group: "punch_card",
    source: `${P1} §2.6; 0013 correct_stamps (abs(delta) ≤ 20)`,
  },
  cannot_remove: {
    http: 422,
    message: "This card doesn't have that many stamps.",
    group: "punch_card",
    source: `${P1} §2.6; 0013 correct_stamps`,
  },

  // ---------- §2.7 Business, content and team ----------
  slug_reserved: {
    http: 409,
    message: "That web address isn't available. Try another.",
    group: "business",
    source: `${P1} §2.7; 0004_businesses.sql:71 (SQLSTATE 23514)`,
  },
  duplicate_place: {
    http: 409,
    message: "This business is already on STUCO. Request access instead.",
    group: "business",
    source: `${P1} §2.7; 0017`,
  },
  invite_invalid: {
    http: 404,
    message: "This invite link isn't valid any more. Ask for a new one.",
    group: "business",
    source: `${P1} §2.7 (404); 0017 svc_accept_invite`,
  },
  invite_expired: {
    http: 422,
    message: "This invite link isn't valid any more. Ask for a new one.",
    group: "business",
    source: `${P1} §2.7 (422); 0017 svc_accept_invite`,
  },
  last_owner: {
    http: 422,
    message: "A business needs at least one owner.",
    group: "business",
    source: `${P1} §2.7; Appendix A checklist; 0016_fixes_privacy.sql:157`,
    note: "Account deletion screen (README §7): transfer ownership or close the business first",
  },
  owner_not_confirmed: {
    http: 403,
    message: "Only a confirmed owner can do this.",
    group: "business",
    source: `${P1} §2.7`,
  },
  owner_unconfirmed: {
    http: 403,
    message: "The owner needs to confirm this account first. Invite them from Team.",
    group: "business",
    source: `${P1} §2.7; ${D74}; ADR-019 §5 (403); D62`,
    note: "P1b acting-owner path (capability checks on owner_confirmed); not raised at launch. Overlaps owner_not_confirmed (OQ-GAP-96)",
  },
  branch_address_locked: {
    http: 403,
    message: "This address has been verified by STUCO. Contact support to change it.",
    group: "business",
    source: `${P1} §2.7; ${D74}; 0023 (tg_branch_address_lock); D77, OQ-GAP-112`,
    note: "Raised by the trigger on public.branches when an owner or manager changes address_line1, postcode or location of a verified address (the business is owner-confirmed or the address was checked by an admin)",
  },
  plan_limit: {
    http: 422,
    message: "The Free plan allows 1 live offer. Pause another one or become a Founding Partner.",
    group: "business",
    source: `${P1} §2.7; 0014 submit_offer, 0017; D27`,
    note: "README §7 wording differs slightly ('Pause or end another offer'); §2.7 kept",
  },
  image_required: {
    http: 422,
    message: "Add a photo before submitting.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  branch_quantity_required: {
    http: 422,
    message: "Set a quantity for each branch.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  not_editable: {
    http: 422,
    message: "This can't be edited in its current status.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  not_paused: {
    http: 422,
    message: "This offer isn't paused.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  paused_by_stuco: {
    http: 422,
    message: "STUCO paused this offer. Check your Issues inbox.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  field_not_editable: {
    http: 422,
    message: "That field can't be changed here.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  ends_in_past: {
    http: 422,
    message: "The end date must be in the future.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  ends_before_start: {
    http: 422,
    message: "The end date must be after the start date.",
    group: "business",
    source: "0021_api_support.sql quick_create_offer; OQ-GAP-38 (CHECK offers.ends_after_start, 0005)",
    note: "HTTP not documented: 422 by the §1.5 rule",
  },
  below_redeemed: {
    http: 422,
    message: "You can't set the quantity below what's already been redeemed.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  business_inactive: {
    http: 403,
    message: "Your business account isn't active.",
    staff: "This business is no longer active",
    group: "business",
    source: `${P1} §2.7; staff copy: supabase/migrations/README.md §7 (Stage C); 0013 redeem_reward, 0014`,
  },
  places_unavailable: {
    http: 503,
    message: "Business search is busy. Enter your details by hand.",
    group: "business",
    source: `${P1} §2.7; API Part 2 §9.2`,
  },
  case_closed: {
    http: 422,
    message: "This case is closed.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  body_required: {
    http: 422,
    message: "Write a message first.",
    group: "business",
    source: `${P1} §2.7; 0014`,
  },
  invalid_range: {
    http: 422,
    message: null,
    presentation: "silent",
    group: "business",
    source: "API Part 2 §9.15 (max 400 days); 0014 business_stats; README §7 (silent fallback)",
  },
  last_branch: {
    http: 422,
    message: "Deactivate the business instead, or change your plan first.",
    group: "business",
    source: "Appendix A §A3 branch-set-status",
    note: "HTTP not documented: 422 by the §1.5 rule",
  },
  confirmation_mismatch: {
    http: 422,
    message: "The name you typed doesn't match your business name.",
    group: "business",
    source: "Appendix A §A5 business-close (confirm_name)",
    note: "HTTP not documented: 422 by the §1.5 rule",
  },
  already_closed: {
    http: 409,
    message: "This account is already closed.",
    group: "business",
    source: "Appendix A §A5 business-close; Founder decisions 2026-12-08 §3.1 (D74) (409)",
    note: "business-close on a closed business replays 200 instead of raising it (OQ-GAP-80)",
  },
  already_claimed: {
    http: 409,
    message: "This business has already been claimed.",
    group: "business",
    source:
      "0017_service_rpcs.sql:483 svc_accept_invite (claim_business); Founder decisions 2026-12-08 §3.1 (D74) (409)",
  },
  already_linked: {
    http: 409,
    message: "This device is already linked.",
    group: "business",
    source: "0017_service_rpcs.sql:617 svc_claim_device_link; Founder decisions 2026-12-08 §3.1 (D74) (409)",
  },
  already_member: {
    http: 409,
    message: "You're already a member of this business.",
    group: "business",
    source:
      "0017_service_rpcs.sql:491 svc_accept_invite (manager); Founder decisions 2026-12-08 §3.1 (D74) (409)",
  },
  business_required: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "business",
    source: "0014_rpc_discovery_workflow.sql:1212 create_report",
  },
  invalid_kind: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "business",
    source: "0017_service_rpcs.sql:436 svc_create_invite, :476 svc_accept_invite",
  },
  invite_email_mismatch: {
    http: 422,
    message: "This invite was sent to a different email. Sign in with that email, or ask for a new invite.",
    group: "business",
    source: "0017_service_rpcs.sql:475 svc_accept_invite; D64",
    note: "Allowed only for whatsapp_link invites from 0022 (Part 2 §9.5)",
  },
  invite_used: {
    http: 422,
    message: "This invite has already been used. Ask for a new one.",
    group: "business",
    source: "0017_service_rpcs.sql:472 svc_accept_invite",
  },
  link_expired: {
    http: 422,
    message: "This link has expired. Ask your manager to show a new code.",
    group: "business",
    source: "0017_service_rpcs.sql:615 svc_claim_device_link",
    note: "Covers unknown, used and expired link tokens (Part 2 §9.8)",
  },
  mismatched_business: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "business",
    source: "0014_rpc_discovery_workflow.sql:1215 create_report; 0017_service_rpcs.sql:441 svc_create_invite",
  },
  not_awaiting_owner: {
    http: 422,
    message: "This doesn't need your approval any more.",
    group: "business",
    source: "0014_rpc_discovery_workflow.sql:788 owner_review_offer",
    note: "P1b (D35)",
  },
  plan_limit_devices: {
    http: 422,
    message: "The Free plan includes 1 staff device. Remove one or become a Founding Partner.",
    group: "business",
    source: "0017_service_rpcs.sql:622 svc_claim_device_link; D27 (plan.free_staff_devices)",
  },
  plan_limit_locations: {
    http: 422,
    message: "The Free plan includes 1 location. Become a Founding Partner to add more.",
    group: "business",
    source: "0017_service_rpcs.sql:399 svc_add_branch; D27 (plan.free_locations)",
  },
  plan_required: {
    http: 422,
    message: "Punch cards are part of the Founding Partner plan.",
    group: "business",
    source: "0017_service_rpcs.sql:965 set_loyalty",
  },
  request_pending: {
    http: 409,
    message: "You've already asked to join. We'll tell you when the owner replies.",
    group: "business",
    source: "0017_service_rpcs.sql:540 svc_request_join_brand; Founder decisions 2026-12-08 §3.1 (D74) (409)",
    note: "P1b (join brand)",
  },
  slug_taken: {
    http: 409,
    message: "That web address is taken. Try another.",
    group: "business",
    source:
      "0017_service_rpcs.sql:81 private.insert_branch, :373 svc_business_signup (unique_violation); Founder decisions 2026-12-08 §3.1 (D74) (409); OQ-GAP-40",
    note: "A slug race after the server's retries, not a reserved slug; not aliased to slug_reserved (ADR-017)",
  },
  branch_location_required: {
    http: 422,
    message: "Add the branch's location on the map before you continue.",
    group: "business",
    source: `${P1} §2.7; ${D74}; OQ-GAP-33; 0022 private.insert_branch`,
    note: "Replaces location_required for a branch without coordinates",
  },

  // ---------- §2.8 Billing ----------
  fp_sold_out: {
    http: 422,
    message: "All Founding Partner places in {city} are taken. You can start on Free.",
    group: "billing",
    source: `${P1} §2.8; 0017 svc_reserve_fp_place`,
    note: "0021 svc_apply_founding_partner also returns reason 'fp_sold_out' with refund_required (expired reservation paid after the places ran out); stripe-webhook refunds, it is not raised",
  },
  fp_already: {
    http: 409,
    message: "You're already a Founding Partner.",
    group: "billing",
    source: `${P1} §2.8; SQL raises already_founding_partner (0017 svc_reserve_fp_place)`,
    note: "0021 svc_apply_founding_partner returns reason 'already_founding_partner' with refund_required (second paid session); stripe-webhook refunds, it is not raised",
  },
  city_not_open: {
    http: 422,
    message: "Founding Partner places for {city} aren't on sale yet.",
    group: "billing",
    source: `${P1} §2.8; 0017 svc_reserve_fp_place, re-created in 0021`,
    note: "0021: also raised without a published launch_at or a locked HESA population (P3 §10.1 step 3, D29); svc_apply_founding_partner returns it as a refund_required reason instead of raising",
  },
  stripe_error: {
    http: 502,
    message: "Payment provider error. Please try again.",
    group: "billing",
    source: `${P1} §2.8`,
  },
  checkout_session_mismatch: {
    http: 409,
    message: null,
    presentation: "developer",
    group: "billing",
    source:
      "0021_api_support.sql svc_apply_founding_partner; Stage F security correction 6.3 (session id must match fp_reservations)",
    note: "stripe-webhook only; stored as a scrubbed event error and retried by Stripe",
  },
  checkout_amount_mismatch: {
    http: 409,
    message: null,
    presentation: "developer",
    group: "billing",
    source:
      "0021_api_support.sql svc_apply_founding_partner; Stage F security correction 6.3 (pre-tax amount must equal the server price, D28)",
    note: "stripe-webhook only; Founding Partner is not applied and finance is alerted",
  },
  webhook_signature_invalid: {
    http: 400,
    message: null,
    presentation: "developer",
    group: "billing",
    source: `${P1} §2.8`,
    note: "Stripe and Resend webhooks only",
  },
  subscription_not_found: {
    http: 404,
    message: "No subscription found.",
    group: "billing",
    source: `${P1} §2.8`,
  },
  city_required: {
    http: 422,
    message: "Choose your city first.",
    group: "billing",
    source: "0017_service_rpcs.sql:759 svc_reserve_fp_place; OQ-GAP-39",
  },
  refund_not_eligible: {
    http: 422,
    message: "This payment isn't eligible for a delayed-launch refund.",
    group: "billing",
    source: "Appendix A §A5 admin-refund-delayed-launch; D28",
    note: "P1b tool; HTTP not documented: 422 by the §1.5 rule",
  },
  already_refunded: {
    http: 409,
    message: "This payment has already been refunded.",
    group: "billing",
    source: "Appendix A §A5 admin-refund-delayed-launch; Founder decisions 2026-12-08 §3.1 (D74) (409)",
    note: "P1b tool",
  },
  refund_window_closed: {
    http: 422,
    message: "The delayed-launch refund window has closed.",
    group: "billing",
    source: `${P1} §2.8; ${D74}; founder decisions 2026-12-08 §2.5 (D28)`,
    note: "P1b tool (catalogued, not raised at launch). Window: published_launch_at_purchase + 60 days to cities.launch_at + 14 days",
  },

  // ---------- §2.9 Admin, partner, notifications ----------
  invalid_action: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  invalid_entity: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  nothing_to_approve: {
    http: 422,
    message: "Nothing waiting for approval.",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  note_required: {
    http: 422,
    message: "Add a note for the business.",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  version_not_found: {
    http: 404,
    message: "That version doesn't exist.",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  already_resolved: {
    http: 422,
    message: "Use Resolve to close this case.",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  use_resolve: {
    http: 422,
    message: "Use Resolve to close this case.",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  give_back_not_allowed: {
    http: 422,
    message: "That redemption isn't part of this case.",
    group: "admin_partner",
    source: `${P1} §2.9; 0014`,
  },
  move_conflict: {
    http: 409,
    message: "That branch slug already exists in the target business.",
    group: "admin_partner",
    source: `${P1} §2.9; Appendix A §A6`,
  },
  partner_code_taken: {
    http: 409,
    message: "That code is taken. Try another.",
    group: "admin_partner",
    source: `${P1} §2.9; API Part 3 §12.1; SQL raises code_taken (0017 svc_partner_apply)`,
  },
  partner_not_active: {
    http: 403,
    message: "Your partner account isn't active yet.",
    group: "admin_partner",
    source: `${P1} §2.9`,
  },
  age_confirmation_required: {
    http: 422,
    message: "You must be {min_age} or over to become a STUCO partner.",
    group: "admin_partner",
    source: "API Part 3 §12.1; 0017 svc_partner_apply (details.min_age); D36, PTR-01",
    note: "{min_age} comes from details.min_age (setting partner.min_age); HTTP not documented: 422 by the §1.5 rule",
  },
  population_locked: {
    http: 422,
    message: "Locked for Founding Partner sales",
    group: "admin_partner",
    source: "0002_reference.sql:80 tg_lock_student_population; copy: README §7 (admin city settings); D29",
  },
  undo_expired: {
    http: 422,
    message: "The time to undo this has passed.",
    group: "admin_partner",
    source: "Appendix A §A6 admin-branch-move",
    note: "P1b; HTTP not documented: 422 by the §1.5 rule",
  },
  undo_conflict: {
    http: 422,
    message: "This can't be undone because something has changed since.",
    group: "admin_partner",
    source: "Appendix A §A6 admin-branch-move",
    note: "P1b; HTTP not documented: 422 by the §1.5 rule",
  },
  no_changes: {
    http: 422,
    message: "Nothing has changed.",
    group: "admin_partner",
    source: "Appendix A §A6 admin-edit; 0014 private.apply_admin_edit",
  },
  appeal_window_closed: {
    http: 422,
    message: "The time to appeal this decision has passed.",
    group: "admin_partner",
    source:
      "Appendix A §A9 appeal-submit (new); D47 (appeals.window_days); raised by 0021 svc_submit_appeal; copy: Stage F",
    note: "HTTP not documented: 422 by the §1.5 rule",
  },
  appeal_exists: {
    http: 409,
    message: "This decision has already been appealed.",
    group: "admin_partner",
    source:
      "0021_api_support.sql svc_submit_appeal (one appeal per subject, partial unique index); Appendix A §A9; D47",
  },
  cannot_deactivate_self: {
    http: 422,
    message: "You can't remove your own admin access.",
    group: "admin_partner",
    source: "0017_service_rpcs.sql:1319 admin_set_admin",
  },
  invalid_change_size: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "admin_partner",
    source: "0014_rpc_discovery_workflow.sql:961 private.apply_admin_edit",
  },
  invalid_method: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "admin_partner",
    source: "0017_service_rpcs.sql:1092 svc_set_partner_payout_details",
  },
  invalid_visibility: {
    http: 422,
    message: null,
    presentation: "developer",
    group: "admin_partner",
    source: "0014_rpc_discovery_workflow.sql:1316 admin_case_message",
  },
} as const satisfies Record<string, ErrorDefinition>;

export type ErrorCode = keyof typeof ERROR_CATALOGUE;

export const ERROR_CODES = Object.keys(ERROR_CATALOGUE) as ErrorCode[];

/**
 * §2 entries that are deliberately not API errors:
 * - `brand_match` is returned with HTTP 200 inside `data` (API Part 1 §2.7).
 * - `type_disabled`, `flag_off`, `kill_switch` are notification `held_back_reason` values,
 *   logged and never shown (API Part 1 §2.9).
 */
export const NON_ERROR_CATALOGUE_CODES = {
  brand_match: "API Part 1 §2.7 (200, in data)",
  type_disabled: "API Part 1 §2.9 (held_back_reason)",
  flag_off: "API Part 1 §2.9 (held_back_reason)",
  kill_switch: "API Part 1 §2.9 (held_back_reason)",
} as const;

/**
 * SQL raises a different name for the same documented condition. Each pair was checked against
 * the SQL context (ADR-017):
 * - under_age: svc_profile_bootstrap, DOB below `account.min_age` (0017:193-194) = §2.2.
 * - invalid_partner_code: no active partner with that code (0017:207-210) = §2.2.
 * - device_signup_limit: per-installation sign-up cap, D06 (0017:199-203) = §2.2.
 * - already_founding_partner: business already FP at checkout (0017:758) = §2.8.
 * - code_taken: unique violation on `partners.code`, the only unique column (0017:1070-1071,
 *   0008 `code citext not null unique`) = §2.9 / API Part 3 §12.1.
 */
export const SQL_ERROR_ALIASES = {
  under_age: "under_minimum_age",
  invalid_partner_code: "partner_code_invalid",
  device_signup_limit: "install_signup_limit",
  already_founding_partner: "fp_already",
  code_taken: "partner_code_taken",
} as const satisfies Record<string, ErrorCode>;

export type SqlErrorAlias = keyof typeof SQL_ERROR_ALIASES;

/** A code that earlier migrations raise and a later migration renamed. */
export interface RetiredSqlErrorCode {
  /** Migration prefix that stopped raising it, e.g. "0022". Only older files may contain it. */
  readonly retiredIn: string;
  readonly replacedBy: readonly ErrorCode[];
  readonly source: string;
}

/**
 * Codes the live schema never raises any more (founder: no aliases). They are still written in
 * the superseded function bodies of older, forward-only migrations; the SQL drift test accepts
 * them only from files whose prefix is lower than `retiredIn`, and a pgTAP gate proves no live
 * function contains them. `normaliseErrorCode` treats them as unknown (`internal_error`).
 */
export const RETIRED_SQL_ERROR_CODES = {
  email_in_use: {
    retiredIn: "0022",
    replacedBy: ["university_email_in_use", "login_email_in_use"],
    source: "D74; OQ-GAP-28",
  },
  swipe_disabled: {
    retiredIn: "0022",
    replacedBy: ["swipe_not_allowed"],
    source: "D74, D11; ADR-019; OQ-GAP-82",
  },
} as const satisfies Record<string, RetiredSqlErrorCode>;

export type RetiredSqlErrorCodeName = keyof typeof RETIRED_SQL_ERROR_CODES;

export function isErrorCode(code: string): code is ErrorCode {
  return Object.hasOwn(ERROR_CATALOGUE, code);
}

/** Maps a SQL error name to its API code; codes without an alias are returned unchanged. */
export function toApiCode(sqlCode: string): string {
  return Object.hasOwn(SQL_ERROR_ALIASES, sqlCode) ? SQL_ERROR_ALIASES[sqlCode as SqlErrorAlias] : sqlCode;
}

/**
 * Resolves any code (API or SQL name) to a catalogue code. Unknown codes become
 * `internal_error` (API Part 1 §1.4).
 */
export function normaliseErrorCode(code: string): ErrorCode {
  const apiCode = toApiCode(code);
  return isErrorCode(apiCode) ? apiCode : "internal_error";
}

export function errorDefinition(code: string): ErrorDefinition {
  return ERROR_CATALOGUE[normaliseErrorCode(code)];
}

export function httpStatusFor(code: string): HttpErrorStatus {
  return errorDefinition(code).http;
}

export type MessageAudience = "student" | "staff" | "default";
export type MessageParams = Readonly<Record<string, string | number>>;

const PLACEHOLDER = /\{([a-z_]+)\}/g;

/**
 * The `string | number` values of an error's `details`, used to fill copy placeholders (for
 * example `details.min_age` → `{min_age}`). Other values (objects, booleans, null) are ignored.
 */
export function primitiveDetails(
  details?: Readonly<Record<string, unknown>> | null,
): Record<string, string | number> {
  const params: Record<string, string | number> = {};
  if (details === undefined || details === null) return params;
  for (const [key, value] of Object.entries(details)) {
    if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value)))
      params[key] = value;
  }
  return params;
}

/**
 * User-facing message for a code.
 *
 * Picks the audience copy (student F04 / staff F11) when the catalogue has one, otherwise the
 * default message; when no copy is documented (developer, silent and SQL-only codes) it falls
 * back to the `internal_error` message. Unknown codes resolve to `internal_error` (§1.4) —
 * a client that has the server's `error.message` should show that instead.
 * `{name}` tokens are replaced from `params`; tokens without a value are left as they are (so a
 * missing value stays visible in tests). toErrorEnvelope() adds the primitive `details` values.
 */
export function formatMessage(
  code: string,
  audience: MessageAudience = "default",
  params: MessageParams = {},
): string {
  const def = errorDefinition(code);
  const audienceCopy = audience === "student" ? def.student : audience === "staff" ? def.staff : undefined;
  const template = audienceCopy ?? def.message ?? ERROR_CATALOGUE.internal_error.message;
  return template.replace(PLACEHOLDER, (token, name: string) => {
    const value = params[name];
    return value === undefined ? token : String(value);
  });
}

/** Error body inside `{ error: … }`. Source: API Part 1 §1.5, §3 (`ApiError`). */
export interface ApiErrorBody {
  readonly code: ErrorCode;
  readonly message: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly request_id: string;
  /** Seconds; set with 429 `rate_limited`, otherwise null (§1.10). */
  readonly retry_after: number | null;
}

export interface ApiErrorEnvelope {
  readonly error: ApiErrorBody;
  /** Set on an idempotent replay of a stored error (`meta.replayed = true`, D75, API Part 1 §1.5). */
  readonly meta?: { readonly request_id?: string; readonly replayed?: boolean };
}

export type { ApiSuccess };

export interface ErrorBodyOptions {
  readonly requestId: string;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly retryAfter?: number | null;
  readonly audience?: MessageAudience;
  /** Placeholder values; they win over the primitive values of `details`. */
  readonly params?: MessageParams;
  /** Overrides the catalogue copy, e.g. the configured `maintenance` message (§1.12). */
  readonly message?: string;
}

/** Builds the §1.5 error envelope and its HTTP status for the Edge harness. */
export function toErrorEnvelope(
  code: string,
  options: ErrorBodyOptions,
): { readonly status: HttpErrorStatus; readonly body: ApiErrorEnvelope } {
  const apiCode = normaliseErrorCode(code);
  const error: ApiErrorBody = {
    code: apiCode,
    message:
      options.message ??
      formatMessage(apiCode, options.audience, { ...primitiveDetails(options.details), ...options.params }),
    ...(options.details === undefined ? {} : { details: options.details }),
    request_id: options.requestId,
    retry_after: options.retryAfter ?? null,
  };
  return { status: ERROR_CATALOGUE[apiCode].http, body: { error } };
}

/** Shape of a PostgREST / supabase-js error. */
export interface PostgrestErrorLike {
  readonly code?: string | null;
  readonly message?: string | null;
  readonly details?: string | null;
  readonly hint?: string | null;
}

export interface MappedPostgrestError {
  readonly code: ErrorCode;
  readonly http: HttpErrorStatus;
  readonly details?: Readonly<Record<string, unknown>>;
}

function parseDetails(details: string | null | undefined): Record<string, unknown> | undefined {
  // private.fail sets DETAIL to '' when there is no detail (0013_rpc_core.sql:22); raw raises
  // without DETAIL (last_owner, population_locked) arrive as null.
  if (details === null || details === undefined || details === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(details);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function mapped(code: ErrorCode, details?: Record<string, unknown>): MappedPostgrestError {
  return details === undefined
    ? { code, http: ERROR_CATALOGUE[code].http }
    : { code, http: ERROR_CATALOGUE[code].http, details };
}

/**
 * SQL → API mapping, API Part 1 §1.5:
 * - `P0001` with message X → X after SQL_ERROR_ALIASES, with its catalogue HTTP status; the
 *   DETAIL (a JSON object from private.fail, or '') becomes `details`. A P0001 whose message is
 *   not a catalogue code (for example a plain `raise exception 'text'`) → `internal_error`.
 * - `42501` (RLS denial, protected-column triggers) → 403 `forbidden`.
 * - `23505` (unique violation) → 409 `conflict`.
 * - `23514` with message `slug_reserved` (0004_businesses.sql:71) → 409 `slug_reserved`; any
 *   other check violation → 422 `validation_failed` (API Part 2 §8.6: "out-of-range values
 *   return validation_failed").
 * - `22P05` (untranslatable character, e.g. U+0000 in text) and `22021` (invalid byte sequence)
 *   → 422 `validation_failed`: client text Postgres cannot store. The Edge harness rejects NUL
 *   first (validate.ts); this is defence in depth so such input is never a 500.
 * - Anything else → 500 `internal_error`.
 *
 * Only P0001 details are passed on: they are built by our own SQL. Postgres DETAIL text for
 * other errors can echo row values (e.g. "Key (email)=(…) already exists"), so it is dropped
 * (CLAUDE.md rule 3, zero PII).
 */
export function fromPostgrestError(error: PostgrestErrorLike): MappedPostgrestError {
  const message = error.message ?? "";
  switch (error.code) {
    case "P0001": {
      const apiCode = toApiCode(message);
      return isErrorCode(apiCode) ? mapped(apiCode, parseDetails(error.details)) : mapped("internal_error");
    }
    case "42501":
      return mapped("forbidden");
    case "23505":
      return mapped("conflict");
    case "23514":
      return mapped(message === "slug_reserved" ? "slug_reserved" : "validation_failed");
    case "22P05":
    case "22021":
      return mapped("validation_failed");
    default:
      return mapped("internal_error");
  }
}
