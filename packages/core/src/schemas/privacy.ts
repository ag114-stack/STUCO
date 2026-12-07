import { z } from "zod";
import { IsoDateTime, Uuid } from "./shared.ts";

/**
 * Privacy complaint (s. 164A DPA 2018, D58, INF-46): API Appendix A §A10
 * `privacy-complaint-submit` (planned) → `public.privacy_complaints`
 * (0009_messaging_audit.sql:152-169).
 *
 * The body is free text: never log it, never send it to Sentry or PostHog (CLAUDE.md §3).
 */

/**
 * Signed-in submission. `body` 1–10000 matches the CHECK (0009_messaging_audit.sql:157).
 * `subject` 3–200 is from §A10 (the column has no CHECK).
 */
export const PrivacyComplaintSubmitReq = z.object({
  subject: z.string().trim().min(3).max(200),
  body: z.string().trim().min(1).max(10000),
  email: z.email().optional(), // required when signed out
  captcha_token: z.string().optional(), // required when signed out on web
});
export type PrivacyComplaintSubmitReq = z.infer<typeof PrivacyComplaintSubmitReq>;

/**
 * Signed-out submission: §A10 requires a reply email. Whether the caller is signed in is
 * known only on the server, which picks the schema; the CAPTCHA is verified there too.
 */
export const PrivacyComplaintSubmitSignedOutReq = PrivacyComplaintSubmitReq.extend({
  email: z.email(),
});
export type PrivacyComplaintSubmitSignedOutReq = z.infer<typeof PrivacyComplaintSubmitSignedOutReq>;

export const PrivacyComplaintSubmitRes = z.object({
  complaint_id: Uuid,
  status: z.literal("received"),
  ack_due_at: IsoDateTime, // now + privacy_complaints.ack_days (30, D58), computed on the server
});
export type PrivacyComplaintSubmitRes = z.infer<typeof PrivacyComplaintSubmitRes>;
