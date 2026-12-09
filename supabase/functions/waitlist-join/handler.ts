// `waitlist-join` (API Appendix A §A11; Flow 27 "Waitlist and suggest a business"; F29 ·
// STU-36, STU-37, ADM-29, ADM-33 · D51, D75, D76 · OQ-GAP-18, OQ-SCOPE-19, OQ-DEC-17).
//
//   POST /functions/v1/waitlist-join   (Idempotency-Key required; X-Stuco-Installation optional)
//   WaitlistJoinReq → WaitlistJoinRes, by `action`:
//     join       201 new entry (guests: always 201) / 200 already on the list (students only)
//     alert_off  200 (signed-in students only)
//     suggest    201 { status: "received", merged }
//
// Public, with an optional session. A verified, non-anonymous session whose user has a
// `profiles` row is a signed-in student; anything else (no token, an anonymous staff-device
// session, a business user without a profile, an invalid token) is a guest, who needs an email
// (join) and a CAPTCHA token (join, suggest). verify_jwt is off for this function: guests call
// it with the publishable key only, and optionalUser verifies a Bearer token when one is sent.
//
// In order:
//   1. optionalUser; for a non-anonymous session, a service read of `profiles.id` decides
//      student or guest.
//   2. withIdempotency: students `{ userId }`; guests `{ guest: true }` (D75, ruling R9: the
//      key is scoped to a hash of X-Stuco-Installation when valid, else of the salted IP hash,
//      so two guests never share or replay each other's result). A replay returns here.
//   3. Rate limits, after the replay miss (CLAUDE.md rule 2): students `waitlist-join.user`;
//      guests `waitlist-join.ip` (salted IP hash) and, with a valid installation header,
//      `waitlist-join.installation` (HMAC of the header under RATE_LIMIT_IP_SALT, never the raw
//      value). Confirmed (D82, OQ-GAP-94).
//   4. parseBody(WaitlistJoinReq) + the rules zod cannot see (422 `validation_failed` with field
//      paths): join needs a city; a ticked box needs `consent_version`; guests need `email`
//      (join) and `captcha_token`. A student's `email` is ignored. `alert_off` from a guest is
//      401 `unauthenticated`.
//   5. Guests: verifyTurnstile (single use; the Idempotency-Key is not forwarded).
//   6. Source from X-Stuco-Client: `web` or `student_app`.
//   7. Service RPC, which decides everything else (city canonicalisation, dedupe, consent row
//      only on a ticked box, merge of suggestions, account status):
//        svc_waitlist_join (0024: + the optional general-updates opt-in, OQ-GAP-115, D78;
//        an unticked box never withdraws) / svc_waitlist_alert_withdraw / svc_suggest_business (0022).
//   8. Guests never learn whether the email was already on the list (no enumeration oracle,
//      OQ-GAP-91): `already_joined` is false and `launch_alert` echoes this request's box.
//   9. Log line: the waitlist id for students only. Email, city name, business name and reason
//      are never logged.
//  10. Analytics (S events, consent-gated, students only, best effort): `waitlist_joined` for a
//      new entry, `business_suggested`. Guests: nothing (no person, no consent).
//      `city_name_normalised` is the canonical `public.cities` name, or `other` when the typed
//      name matched no city (free text never reaches PostHog, CLAUDE.md rule 3).
// No broadcasts. External service: Cloudflare Turnstile (guests).

import { z } from "zod";
import { HEADERS } from "@stuco/core/constants/index.ts";
import { WaitlistJoinReq, type WaitlistJoinRes } from "@stuco/core/schemas/growth.ts";
import { analyticsSubject, captureServerEvent } from "../_shared/analytics.ts";
import { optionalUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { hmacSha256Hex, ipHash } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { rateLimitIpSalt } from "../_shared/env.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok, type Ok } from "../_shared/result.ts";
import { verifyTurnstile } from "../_shared/turnstile.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "waitlist-join",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Installation ids as the apps send them (same pattern as the guest idempotency scope). */
const INSTALLATION_ID = /^[A-Za-z0-9._:-]{8,128}$/;

const Uuid = z.uuid();

/** svc_waitlist_join result (0022 [SCC-1b]). */
const JoinResult = z.object({
  waitlist_id: Uuid,
  created: z.boolean(),
  city_name: z.string(),
  city_slug: z.string().nullable(),
  launch_alert: z.boolean(),
});

/** svc_waitlist_alert_withdraw result (0022 [SCC-1c]). */
const WithdrawResult = z.object({ waitlist_id: Uuid, launch_alert: z.literal(false), changed: z.boolean() });

/** svc_suggest_business result (0022 [SCC-1d]). */
const SuggestResult = z.object({
  status: z.literal("received"),
  merged: z.boolean(),
  has_place_id: z.boolean(),
});

type Body = z.output<typeof WaitlistJoinReq>;

/** Step 1: the verified student's id, or null for a guest. */
async function studentId(ctx: RequestContext): Promise<string | null> {
  const session = await optionalUser(ctx);
  if (session === null || session.isAnonymous) return null;
  const { data, error } = await serviceClient(ctx)
    .from("profiles")
    .select("id")
    .eq("id", session.id)
    .limit(1)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  return data === null ? null : session.id;
}

/** Step 3. */
async function enforceLimits(ctx: RequestContext, student: string | null): Promise<void> {
  if (student !== null) {
    await enforceRateLimit(ctx, "waitlist-join.user", student);
    return;
  }
  await enforceRateLimit(ctx, "waitlist-join.ip", await ipHash(ctx));
  const installation = ctx.req.headers.get(HEADERS.installation)?.trim() ?? "";
  if (INSTALLATION_ID.test(installation)) {
    const subject = await hmacSha256Hex(rateLimitIpSalt(), `rl-installation:v1:${installation}`);
    await enforceRateLimit(ctx, "waitlist-join.installation", subject);
  }
}

/** Step 4: the rules that depend on the caller or on two fields together. */
function checkRules(body: Body, guest: boolean): void {
  if (body.action === "alert_off") {
    if (guest) throw new ApiError("unauthenticated");
    return;
  }
  const fields: Record<string, string> = {};
  if (body.action === "join") {
    if (body.city_id === undefined && body.city_name === undefined) fields["city_name"] = "Choose a city.";
    if (body.launch_alert_opt_in && body.consent_version === undefined) {
      fields["consent_version"] = "Required when the launch alert is ticked.";
    }
    if (guest && body.email === undefined) fields["email"] = "Enter your email address.";
  }
  if (guest && body.captcha_token === undefined) {
    fields["captcha_token"] = "Please complete the security check.";
  }
  if (Object.keys(fields).length > 0) throw new ApiError("validation_failed", { details: { fields } });
}

function source(ctx: RequestContext): "web" | "student_app" {
  return ctx.client?.app === "web" ? "web" : "student_app";
}

function shape<S extends z.ZodType>(schema: S, raw: unknown, fn: string): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ApiError("internal_error", { cause: `${fn} shape` });
  return parsed.data;
}

/** Closed `city_name_normalised` value for a typed city that matched no `public.cities` row. */
export const UNMATCHED_CITY = "other";

/**
 * Analytics `city_name_normalised`: `exeter`, `bath` (lower case, single spaces). Only a name the
 * RPC matched to `public.cities` (`city_slug` set, so `city_name` is the canonical row name) is
 * sent. An unmatched name is whatever the student typed, which is free-text user content
 * (CLAUDE.md rule 3: it could be a name, a street or a postcode), so it becomes the closed value
 * `other`. Demand for unlisted cities is read from `public.waitlist`, never from PostHog.
 */
function analyticsCityName(name: string, slug: string | null): string {
  if (slug === null) return UNMATCHED_CITY;
  return name.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 80);
}

export const handler: Handler = async (ctx) => {
  const student = await studentId(ctx);
  const guest = student === null;

  return withIdempotency(
    ctx,
    guest ? { guest: true } : { userId: student },
    async (): Promise<Ok<WaitlistJoinRes>> => {
      await enforceLimits(ctx, student);
      const body = await parseBody(ctx, WaitlistJoinReq);
      checkRules(body, guest);
      if (guest) await verifyTurnstile(ctx, body.action === "alert_off" ? null : body.captcha_token);
      const service = serviceClient(ctx);
      const p_source = source(ctx);

      if (body.action === "join") {
        const result = shape(
          JoinResult,
          await rpc(service, "svc_waitlist_join", {
            p_user: student,
            p_email: guest ? (body.email ?? null) : null,
            p_city_id: body.city_id ?? null,
            p_city_name: body.city_id === undefined ? (body.city_name ?? null) : null,
            p_alert_opt_in: body.launch_alert_opt_in,
            p_consent_version: body.launch_alert_opt_in ? (body.consent_version ?? null) : null,
            p_source,
            p_general_updates_opt_in: body.general_updates_opt_in,
          }),
          "svc_waitlist_join",
        );
        const data: WaitlistJoinRes = {
          action: "join",
          already_joined: guest ? false : !result.created,
          city_name: result.city_name,
          city_slug: result.city_slug,
          launch_alert: guest ? body.launch_alert_opt_in : result.launch_alert,
        };
        if (!guest) {
          ctx.log.entityId = result.waitlist_id;
          if (result.created) {
            await captureServerEvent(
              ctx,
              "waitlist_joined",
              {
                city_slug: result.city_slug,
                city_name_normalised: analyticsCityName(result.city_name, result.city_slug),
              },
              await analyticsSubject(ctx, student, "student"),
              { insertId: result.waitlist_id },
            );
          }
        }
        return ok(data, { status: guest || result.created ? 201 : 200 });
      }

      if (body.action === "alert_off") {
        const result = shape(
          WithdrawResult,
          await rpc(service, "svc_waitlist_alert_withdraw", {
            p_user: student,
            p_waitlist: body.waitlist_id,
            p_source,
          }),
          "svc_waitlist_alert_withdraw",
        );
        ctx.log.entityId = result.waitlist_id;
        const data: WaitlistJoinRes = { action: "alert_off", launch_alert: false };
        return ok(data);
      }

      const result = shape(
        SuggestResult,
        await rpc(service, "svc_suggest_business", {
          p_user: student,
          p_business_name: body.business_name,
          p_google_place_id: body.google_place_id ?? null,
          p_city_id: body.city_id ?? null,
          p_reason: body.reason ?? null,
          p_source,
        }),
        "svc_suggest_business",
      );
      if (!guest) {
        await captureServerEvent(
          ctx,
          "business_suggested",
          { has_place_id: result.has_place_id },
          await analyticsSubject(ctx, student, "student"),
        );
      }
      const data: WaitlistJoinRes = { action: "suggest", status: "received", merged: result.merged };
      return ok(data, { status: 201 });
    },
  );
};
