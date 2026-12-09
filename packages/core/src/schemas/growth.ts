import { z } from "zod";
import { Uuid } from "./shared.ts";

/**
 * Student growth schemas: `waitlist-join` (API Appendix A §A11; Flow 27; F29 · STU-36, STU-37,
 * ADM-29, ADM-33). One endpoint, three actions chosen by `action`:
 *   - `join`: join a city's waitlist, optionally ticking the launch alert (PECR: unticked by
 *     default; the ticked box records a `waitlist` consent row with `consent_version`) and,
 *     separately, general STUCO updates (`general_updates_opt_in`, unticked by default);
 *   - `alert_off`: a signed-in student withdraws the launch alert for one of their entries;
 *   - `suggest`: suggest a business (merged server-side into one lead per place).
 *
 * Rules the server applies on top of this shape (supabase/functions/waitlist-join), so they
 * come back as 422 `validation_failed` with field paths, never as a client-side rule:
 *   - `join` needs `city_id` or `city_name`; `launch_alert_opt_in: true` needs `consent_version`;
 *   - a guest (no student session) needs `email` and `captcha_token`; a signed-in student's
 *     `email` is ignored (the account is the contact);
 *   - `alert_off` needs a signed-in student (401 `unauthenticated` otherwise).
 * The free-text fields (`city_name`, `business_name`, `reason`) are never logged.
 */

/** Where the entry came from: derived server-side from `X-Stuco-Client`, never sent. */
export const WaitlistSource = z.enum(["student_app", "web"]);
export type WaitlistSource = z.infer<typeof WaitlistSource>;

/** Google Place id as svc_suggest_business accepts it (10–300 URL-safe characters). */
export const GooglePlaceId = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]+$/)
  .min(10)
  .max(300);

/** Cloudflare Turnstile widget token (2048 characters at most). Guests only. */
const CaptchaToken = z.string().min(1).max(2048);

export const WaitlistJoinAction = z.object({
  action: z.literal("join"),
  city_id: Uuid.optional(),
  city_name: z.string().trim().min(1).max(80).optional(),
  /** Unticked by default (PECR). */
  launch_alert_opt_in: z.boolean().default(false),
  /** Wording version of the launch-alert box; required when the box is ticked. */
  consent_version: z.string().trim().min(1).max(40).optional(),
  /**
   * Optional second box: general STUCO updates (OQ-GAP-115, D78). Unticked by default; a
   * ticked box keeps a guest entry past the waitlist purge until the guest withdraws.
   */
  general_updates_opt_in: z.boolean().default(false),
  /** Guests only; lower-cased before it reaches SQL. */
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()).optional(),
  captcha_token: CaptchaToken.optional(),
});

export const WaitlistAlertOffAction = z.object({
  action: z.literal("alert_off"),
  waitlist_id: Uuid,
});

export const WaitlistSuggestAction = z.object({
  action: z.literal("suggest"),
  business_name: z.string().trim().min(1).max(120),
  google_place_id: GooglePlaceId.optional(),
  city_id: Uuid.optional(),
  /** "Why you love it" (free text: never logged, never sent to analytics). */
  reason: z.string().trim().min(1).max(500).optional(),
  captcha_token: CaptchaToken.optional(),
});

export const WaitlistJoinReq = z.discriminatedUnion("action", [
  WaitlistJoinAction,
  WaitlistAlertOffAction,
  WaitlistSuggestAction,
]);
export type WaitlistJoinReq = z.infer<typeof WaitlistJoinReq>;

/**
 * Guests never learn whether their email was already on the list (no enumeration oracle):
 * for them `already_joined` is always false and `launch_alert` echoes this request's box.
 */
export const WaitlistJoinRes = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("join"),
    already_joined: z.boolean(),
    city_name: z.string(),
    city_slug: z.string().nullable(),
    launch_alert: z.boolean(),
  }),
  z.object({ action: z.literal("alert_off"), launch_alert: z.literal(false) }),
  z.object({ action: z.literal("suggest"), status: z.literal("received"), merged: z.boolean() }),
]);
export type WaitlistJoinRes = z.infer<typeof WaitlistJoinRes>;
