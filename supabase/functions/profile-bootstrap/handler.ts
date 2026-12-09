// `profile-bootstrap` (API Part 1 §4.2; F01 · STU-01, 04, 05, 07, 77, 78 · INF-34 · D01, D06,
// D09, D38a). POST, student app or web, signed in with no profile yet.
//
// Order:
//   1. requireUser (401). Anonymous sessions (staff devices, ADR-007) are refused with 403
//      `forbidden`: a student profile needs a login email.
//   2. Proven login email (Stage F review auth-security-1). The email comes from Supabase Auth
//      (`auth.getUser`, the verified user), never from the request, and is used only when
//      BOTH hold, otherwise 403 `forbidden`:
//        - Auth has `email_confirmed_at` set for the user; and
//        - the verified token's `amr` (how THIS session signed in, kept unchanged by token
//          refreshes) has a method that proves control of the mailbox or a provider login:
//          `otp`, `magiclink`, `oauth`, or `email/signup` (a confirmation link really clicked).
//      `email_confirmed_at` alone is not enough: with Auth's autoconfirm on, a password sign-up
//      with someone else's address is "confirmed" at once (amr `password`), and would let the
//      caller claim that address as a student login email before its owner ever signs in.
//      Like auth.ts reading `aal`, the claim is read only from a token Auth has just verified
//      and only to refuse, never to grant. This runs BEFORE the idempotency layer, like the
//      other caller checks, so a refusal is not stored and the same key works once the student
//      has signed in by email code or provider.
//   3. withIdempotency (§1.6, "Required. Replays return the existing profile").
//   4. Body: ProfileBootstrapReq from @stuco/core. `installation_hash` is additionally held to
//      64 hex characters and lower-cased, so the D06 count in SQL cannot be dodged by changing
//      the letter case of the same hash. `home_city_id`, when sent, must name an existing
//      `public.cities` row (service client read): otherwise 422 `validation_failed` on
//      `home_city_id`, rather than a foreign-key violation surfacing as 500 (auth-spec-04).
//   5. `svc_profile_bootstrap` (0022, replacing 0017_service_rpcs.sql:170; service role)
//      decides everything: the minimum age (`account.min_age`, D01 → `under_minimum_age` with
//      `details.min_age`, which fills the "{min_age}" copy), the sign-up limit per
//      installation hash (`devices.new_accounts_per_install` / `_window_days`, D06 →
//      `install_signup_limit`; this is the §1.10 "2 per 30 days" rule, counted in SQL), the
//      partner code, a login email already used by another profile (`login_email_in_use`,
//      D74), the consent rows (the `privacy` row records `consents.privacy_version`,
//      OQ-GAP-30), the single-use referral (D38a) and linking guest waitlist entries for the
//      proven login email (Flow 27).
//   6. `partner_code_invalid`: §4.2 says the profile is still created with
//      `partner_applied: false`, but the RPC raises before inserting (OQ-GAP-27). This function
//      follows the spec: it calls the RPC once more without the code, inside the same request.
//      A code that is badly formatted even after trimming and upper-casing (a hyphen, too short
//      or too long) never blocks sign-up either (founder decisions 2026-12-08 §2.4, STU-05): it
//      is dropped before the RPC and the result is the same `partner_applied: false`.
//   7. An existing profile (`created: false`) is 409 `profile_exists` (§4.2 Errors, "app just
//      continues"; OQ-GAP-29). A retry with the same Idempotency-Key replays the original 201.
//   8. The profile is read back through the caller's own client (RLS `profiles_own_read`) so
//      `tier` and `show_student_offers` are what the database stored, not echoes of the request.
//
// Nothing from the body (names, date of birth, partner code) is logged; the log line carries
// the new profile id only.

import { z } from "zod";
import { ProfileBootstrapReq, ProfileBootstrapRes } from "@stuco/core/schemas/auth.ts";
import { type AuthedUser, requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { decodeVerifiedJwtPayload } from "../_shared/reauth.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "profile-bootstrap",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** `partners.code` format (0008_partners_billing.sql:13), after trimming and upper-casing. */
const PARTNER_CODE_SHAPE = /^[A-Z0-9]{4,12}$/;

/**
 * Lenient partner code (founder decisions 2026-12-08 §2.4, STU-05: "Invalid code never blocks
 * sign-up"). Never fails for a string: it is trimmed and upper-cased (as SQL does), and a code
 * that still does not fit the `partners.code` format becomes `null`, "sent but not usable",
 * which the handler treats like an unknown code (`partner_applied: false`, the RPC is called
 * without it). `undefined` means no code was sent. The strict `PartnerCode` in @stuco/core is
 * unchanged, so `referral-attach` still refuses a malformed code.
 */
export const LenientPartnerCode = z
  .string()
  .optional()
  .transform((value): string | null | undefined => {
    if (value === undefined) return undefined;
    const code = value.trim().toUpperCase();
    return PARTNER_CODE_SHAPE.test(code) ? code : null;
  });

/**
 * §4.2 request, with the installation hash normalised (see the module comment, step 4) and the
 * partner code made lenient (step 6).
 */
export const BootstrapRequest = ProfileBootstrapReq.extend({
  installation_hash: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "Must be a 64-character hex SHA-256.")
    .transform((s) => s.toLowerCase()),
  partner_code: LenientPartnerCode,
});

/** `svc_profile_bootstrap` result (0017_service_rpcs.sql:190, 248). */
const BootstrapResult = z.object({ created: z.boolean(), member_code: z.string() });

/** The stored profile, read back with RLS. */
const ProfileRow = ProfileBootstrapRes.shape.profile;

/**
 * Supabase Auth `amr` methods that prove the session holder controls the login email (email
 * code, magic link, confirmation link) or signed in with a provider (Apple / Google).
 * `password`, `anonymous`, `token_refresh`, `recovery` and second factors do not count.
 */
export const EMAIL_PROOF_METHODS: ReadonlySet<string> = new Set([
  "otp",
  "magiclink",
  "oauth",
  "email/signup",
]);

const AmrEntry = z.object({ method: z.string() });
const AmrPayload = z.object({ amr: z.array(z.unknown()) });

/** True when a verified token's `amr` shows a sign-in that proves control of the email. */
export function sessionProvesEmail(payload: unknown): boolean {
  const parsed = AmrPayload.safeParse(payload);
  if (!parsed.success) return false;
  return parsed.data.amr.some((item) => {
    const entry = AmrEntry.safeParse(item);
    return entry.success && EMAIL_PROOF_METHODS.has(entry.data.method);
  });
}

/**
 * Step 2: the caller's proven login email, from Supabase Auth (requireUser verified the token
 * and read the user), never from the request.
 */
function loginEmail(user: AuthedUser): string {
  if (user.email === null) throw new ApiError("forbidden", { cause: "no login email" });
  if (!user.emailConfirmed) throw new ApiError("forbidden", { cause: "login email not confirmed" });
  if (!sessionProvesEmail(decodeVerifiedJwtPayload(user.jwt))) {
    throw new ApiError("forbidden", { cause: "session does not prove the login email" });
  }
  return user.email;
}

/** Step 4: an unknown `home_city_id` is the client's mistake (422), not a server error. */
async function requireKnownCity(ctx: RequestContext, cityId: string | undefined): Promise<void> {
  if (cityId === undefined) return;
  const { data, error } = await serviceClient(ctx)
    .from("cities")
    .select("id")
    .eq("id", cityId)
    .limit(1)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  if (data === null) {
    throw new ApiError("validation_failed", { details: { fields: { home_city_id: "Unknown city." } } });
  }
}

function clientSource(ctx: RequestContext): "web" | "student_app" {
  return ctx.client?.app === "web" ? "web" : "student_app";
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden", { cause: "anonymous session" });
  ctx.log.entityId = user.id; // the profile id is the auth user id
  const email = loginEmail(user);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, BootstrapRequest);
    await requireKnownCity(ctx, body.home_city_id);
    const service = serviceClient(ctx);

    const call = (partnerCode: string | null) =>
      rpc(service, "svc_profile_bootstrap", {
        p_user: user.id,
        p_first_name: body.first_name,
        p_last_name: body.last_name,
        p_dob: body.date_of_birth,
        p_email: email,
        p_student_intent: body.student_intent,
        p_terms_version: body.consents.terms_version,
        p_marketing: body.consents.marketing_opt_in,
        p_partner_code: partnerCode,
        p_installation_hash: body.installation_hash,
        p_home_city: body.home_city_id ?? null,
        p_source: clientSource(ctx),
        p_privacy_version: body.consents.privacy_version,
      });

    let raw: unknown;
    // A malformed code (null) is never sent to SQL: like an unknown code, partner_applied false.
    const usableCode = body.partner_code ?? null;
    let partnerApplied = usableCode !== null;
    try {
      raw = await call(usableCode);
    } catch (thrown) {
      if (!(thrown instanceof ApiError) || thrown.code !== "partner_code_invalid" || !partnerApplied) {
        throw thrown;
      }
      partnerApplied = false;
      raw = await call(null);
    }

    const result = BootstrapResult.safeParse(raw);
    if (!result.success) throw new ApiError("internal_error", { cause: "svc_profile_bootstrap shape" });
    if (!result.data.created) throw new ApiError("profile_exists");

    const { data: row, error } = await user.client
      .from("profiles")
      .select("id, tier, member_code, show_student_offers")
      .eq("id", user.id)
      .limit(1)
      .maybeSingle();
    if (error) throw apiErrorFromPostgrest(error);
    const profile = ProfileRow.safeParse(row);
    if (!profile.success) throw new ApiError("internal_error", { cause: "profile read-back" });

    const response = ProfileBootstrapRes.parse({ profile: profile.data, partner_applied: partnerApplied });
    return ok(response, { status: 201 });
  });
};
