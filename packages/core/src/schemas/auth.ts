import { z } from "zod";
import { DEVICE_PLATFORM_VALUES } from "../domain/checks.ts";
import { IsoDate, IsoDateTime, Tier, Uuid } from "./shared.ts";

/**
 * Student account schemas: API Part 1 §4.2 (profile-bootstrap), §4.5 (verify-uni-start),
 * §4.6 (verify-uni-confirm), §4.7 (device-register) and §4.8 (student-device-revoke).
 */

/** Stable part of the backup code (`profiles.member_code`, 0003_people.sql:25-26; C8). */
export const MemberCode = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{5}$/);

/**
 * Partner referral code. Matches `partners.code` CHECK `~* '^[A-Z0-9]{4,12}$'`
 * (0008_partners_billing.sql:13); the server upper-cases it.
 */
export const PartnerCode = z.string().regex(/^[A-Za-z0-9]{4,12}$/);

// ---------- §4.2 profile-bootstrap → svc_profile_bootstrap (0017_service_rpcs.sql:170) ----------

/**
 * Names: `profiles.first_name` / `last_name` CHECK 1–50 chars (0003_people.sql:10-11).
 *
 * Minimum age is NOT checked here. The server applies setting `account.min_age`
 * (default 16, D01; 0019_seed_reference.sql:117) in `svc_profile_bootstrap`
 * (0017_service_rpcs.sql:193) and `profiles_min_age` is the hard floor
 * (0003_people.sql:45). The app may show the age rule, never apply it (CLAUDE.md rule 1).
 */
export const ProfileBootstrapReq = z.object({
  first_name: z.string().trim().min(1).max(50),
  last_name: z.string().trim().min(1).max(50),
  date_of_birth: IsoDate, // YYYY-MM-DD
  student_intent: z.boolean(), // "Are you a student?" (D09)
  home_city_id: Uuid.optional(), // when location was refused
  partner_code: PartnerCode.optional(),
  consents: z.object({
    terms_version: z.string().min(1), // e.g. "student-terms-1.0"
    // §4.2: recorded as the `privacy` consent row's version (svc_profile_bootstrap
    // p_privacy_version, 0022; OQ-GAP-30).
    privacy_version: z.string().min(1),
    marketing_opt_in: z.boolean(), // unticked by default
  }),
  installation_hash: z.string().length(64), // salted SHA-256 of the installation id (D06)
});
export type ProfileBootstrapReq = z.infer<typeof ProfileBootstrapReq>;

export const ProfileBootstrapRes = z.object({
  profile: z.object({
    id: Uuid,
    tier: Tier,
    member_code: MemberCode,
    show_student_offers: z.boolean(),
  }),
  partner_applied: z.boolean(),
});
export type ProfileBootstrapRes = z.infer<typeof ProfileBootstrapRes>;

// ---------- referral-attach → svc_attach_referral (0022; Appendix A §A11; D38a) ----------

/**
 * Founder decisions 2026-12-08 §2.4 (D38a; STU-05): a student with no recorded referral may add
 * a partner code once, within `referral.attach_window_days` (7) of signing up; a recorded code
 * is never changed. The window, the once-only rule and the code itself are decided in SQL.
 * `code_source` is used for analytics only (`partner_code_applied`).
 */
export const ReferralAttachReq = z.object({
  partner_code: PartnerCode, // 4–12 letters or digits; the server upper-cases it
  code_source: z.enum(["link", "typed", "pasted"]).default("typed"),
});
export type ReferralAttachReq = z.infer<typeof ReferralAttachReq>;

/** `already_attached`: the same code was already recorded (a safe retry). */
export const ReferralAttachRes = z.object({
  partner_applied: z.literal(true),
  already_attached: z.boolean(),
  recorded_at: IsoDateTime,
});
export type ReferralAttachRes = z.infer<typeof ReferralAttachRes>;

// ---------- §4.5 verify-uni-start → svc_start_uni_verification (0017_service_rpcs.sql:263) ----------

/** Trimmed and lower-cased before the email check, as the RPC does (`lower(trim(p_email))`, 0017:266). */
export const VerifyUniStartReq = z.object({
  uni_email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
export type VerifyUniStartReq = z.infer<typeof VerifyUniStartReq>;

export const VerifyUniStartRes = z.discriminatedUnion("result", [
  z.object({
    result: z.literal("code_sent"),
    verification_id: Uuid,
    university: z.object({ id: Uuid, name: z.string() }),
    expires_at: IsoDateTime,
    needs_personal_email: z.boolean(), // true when the login email is the uni email (STU-19)
  }),
  z.object({ result: z.literal("unknown_domain"), domain: z.string() }),
]);
export type VerifyUniStartRes = z.infer<typeof VerifyUniStartRes>;

// ---------- §4.6 verify-uni-confirm → svc_confirm_uni_code (0013_rpc_core.sql:904) ----------

export const VerifyUniConfirmReq = z.object({
  verification_id: Uuid,
  code: z.string().regex(/^\d{6}$/), // 6-digit code (0017_service_rpcs.sql:299-300)
});
export type VerifyUniConfirmReq = z.infer<typeof VerifyUniConfirmReq>;

/** A wrong code is returned (`ok: false`), not raised, so the attempt counter commits (0013_rpc_core.sql:902, 923). */
export const VerifyUniConfirmRes = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    tier: z.literal("verified_student"),
    expires_at: IsoDateTime,
    first_visit_offers_nearby: z.number().int(), // for the welcome screen
  }),
  z.object({ ok: z.literal(false), attempts_left: z.number().int() }),
]);
export type VerifyUniConfirmRes = z.infer<typeof VerifyUniConfirmRes>;

// ---------- §4.7 device-register → svc_register_device (0013_rpc_core.sql:957) ----------

/**
 * `platform` matches the `student_devices.platform` CHECK (0003_people.sql:77).
 * The installation id comes from the `X-Stuco-Installation` header, not the body.
 */
export const DeviceRegisterReq = z.object({
  platform: z.enum(DEVICE_PLATFORM_VALUES),
  label: z.string().max(60).optional(), // "Sam's iPhone"
  app_version: z.string().max(20),
});
export type DeviceRegisterReq = z.infer<typeof DeviceRegisterReq>;

export const DeviceRegisterRes = z.object({
  device_id: Uuid,
  secret: z.string(), // base64, 32 bytes. Store in SecureStore immediately. Never log
  key_version: z.number().int(),
  member_code: MemberCode, // for the backup code
  server_time: IsoDateTime, // clock offset (§6.4)
  revoked_device_ids: z.array(Uuid), // other devices signed out by the D07 limit
  qr: z.object({ window_s: z.literal(30), tolerance: z.literal(1) }), // D10
});
export type DeviceRegisterRes = z.infer<typeof DeviceRegisterRes>;

// ---------- §4.8 student-device-revoke → svc_revoke_student_device (0022; Appendix A4) ----------

/** One of the caller's own devices; anything else is `not_found` (SQL decides). */
export const StudentDeviceRevokeReq = z.object({ device_id: Uuid });
export type StudentDeviceRevokeReq = z.infer<typeof StudentDeviceRevokeReq>;

/** A repeat (already revoked) succeeds with the original `revoked_at` (Appendix A4). */
export const StudentDeviceRevokeRes = z.object({ device_id: Uuid, revoked_at: IsoDateTime });
export type StudentDeviceRevokeRes = z.infer<typeof StudentDeviceRevokeRes>;
