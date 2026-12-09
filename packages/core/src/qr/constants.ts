// QR and backup-code constants (ADR-016).
//
// The server decides (CLAUDE.md rule 1): the scan Edge Function verifies every token with
// these same values. The matching settings rows are seeded in
// supabase/migrations/0019_seed_reference.sql:133-136 (`qr.window_seconds`,
// `qr.window_tolerance`, `qr.backup_window_seconds`). The token format bakes the window
// length into `w`, so these are format constants, not tunables: changing one needs a new
// token version, not a settings edit. 0022 locks the three settings rows with CHECKs
// (`settings_qr_*_locked`, OQ-GAP-23); this file is the source of truth (QR_LOCKED_SETTINGS).

/** Token format version prefix. Source: docs/architecture/security.md §8.1, API Part 1 §6.2. */
export const QR_TOKEN_VERSION = "S1";

/** ID QR and Offer QR window length. Source: D10; 0019 `qr.window_seconds` = 30. */
export const QR_WINDOW_SECONDS = 30;

/** Windows accepted either side of the server window. Source: 0019 `qr.window_tolerance` = 1. */
export const QR_WINDOW_TOLERANCE = 1;

/** Backup-code window length. Source: 0019 `qr.backup_window_seconds` = 60; security.md §8.1. */
export const BACKUP_WINDOW_SECONDS = 60;

/**
 * Backup-code suffix windows accepted either side of the server window.
 * Source: API Part 1 §6.2 ("current window ±1"); founder decisions 2026-12-08 §2.2.
 */
export const BACKUP_WINDOW_TOLERANCE = 1;

/**
 * Settings rows that mirror the format constants above and are locked by 0022 CHECKs
 * (`settings_qr_window_seconds_locked`, `settings_qr_window_tolerance_locked`,
 * `settings_qr_backup_window_seconds_locked`; OQ-GAP-23). An admin edit to another value fails
 * with 23514 (→ 422 `validation_failed`). Source of truth: this file.
 */
export const QR_LOCKED_SETTINGS = {
  "qr.window_seconds": QR_WINDOW_SECONDS,
  "qr.window_tolerance": QR_WINDOW_TOLERANCE,
  "qr.backup_window_seconds": BACKUP_WINDOW_SECONDS,
} as const;

/**
 * Fixed token the training-mode practice card encodes (BA-18). The scanner recognises it before
 * any QR parsing and runs the training flow; it never redeems or stamps anything, and it is not
 * a valid `S1` token.
 */
export const TRAINING_QR_TOKEN = "STUCO-TRAINING-1";

/** Maximum token length accepted. Source: API Part 1 §6.3 `ScanReq` (`token: z.string().max(200)`). */
export const QR_TOKEN_MAX_LENGTH = 200;

/** Per-device secret length in bytes. Source: 0013 `svc_register_device` (`gen_random_bytes(32)`). */
export const DEVICE_SECRET_BYTES = 32;

/** Random nonce length in bytes (`n`). Source: security.md §8.1 ("4 random bytes"). */
export const QR_NONCE_BYTES = 4;

/** Truncated MAC length in bytes. Source: API Part 1 §6.2 (`HMAC-SHA256(...)[0..16]`). */
export const QR_MAC_BYTES = 16;

/**
 * Crockford base32 alphabet (no I, L, O, U). Source: 0001 `private.gen_member_code` and the
 * `profiles.member_code` check in 0003_people.sql:25-26.
 */
export const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Length of the stable member code. Source: 0003_people.sql:25 (`char(5)`). */
export const MEMBER_CODE_LENGTH = 5;

/** Length of the time-based backup suffix. Source: API Part 1 §6.2 ("3 Crockford base32 chars"). */
export const BACKUP_SUFFIX_LENGTH = 3;

/**
 * Error codes this module can return. Source: API Part 1 §2.4 (QR and scanning).
 * `qr_replayed`, `device_revoked` and the rest are decided by the database, not here.
 */
export type QrErrorCode = "qr_invalid" | "qr_expired";
