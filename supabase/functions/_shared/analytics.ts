// Consent-gated server-side PostHog capture (analytics-events.md §1 "Sources" and "Consent
// gate", §8 "Server events" and "Staff devices never send analytics"; A1, A2, A8; D57, D59;
// founder decisions 2026-12-08 §2.8; BA-32, STU-83).
//
//   const subject = await analyticsSubject(ctx, user.id, "student");   // null = do not send
//   await captureServerEvent(ctx, "waitlist_joined", { city_slug, city_name_normalised }, subject);
//   await captureServerEvent(ctx, "some_counter", { … }, null);         // S∅ system counter
//
// - Who: `public.svc_analytics_identity(p_user, p_surface, p_partner)` (0022) answers with the
//   person's `analytics_id` and stored opt-in (`profiles` / `business_users` / `partner_users`
//   `.analytics_opt_in`, default false). Not opted in, a staff device, an unknown person or any
//   error → null, and the event is not sent. The user id is never sent to PostHog (A1); the
//   distinct id is always the `analytics_id` column value.
// - What: the payload is built by `@stuco/core` `buildEvent` (catalogue names and properties
//   only, privacy guard, runtime check). `S∅` system counters carry no person: they are sent as
//   `distinct_id: "system"` with `$process_person_profile: false` and skip the consent gate.
// - Staff devices never send (D59): `analyticsSubject` returns null without asking SQL, and
//   `captureServerEvent` sends nothing at all while the caller is a staff device (defence in
//   depth; R28 keeps staff-triggered counters unsent in Stage G).
// - Where: `POST {POSTHOG_EU_INGEST_HOST}/i/v0/e/` with the project key POSTHOG_PROJECT_API_KEY
//   (env.ts; unset → capture is off and nothing is read or sent), `$ip: null` and
//   `$geoip_disable: true`, so PostHog stores no address or location.
// - Best effort: never throws, never fails the request; each step has a 3 s timeout. Call it
//   after the RPC has succeeded and only on the path that performed the action (a replay never
//   re-enters the action, so it never captures twice). Nothing about the event is logged.

import {
  analyticsIdFromColumn,
  buildEvent,
  type AnalyticsId,
  type CaptureSubject,
  type EventName,
  type EventProps,
} from "@stuco/core/analytics/index.ts";
import { z } from "zod";
import type { RequestContext } from "./context.ts";
import { rpc, serviceClient } from "./db.ts";
import { isLocal, POSTHOG_EU_INGEST_HOST, posthogProjectApiKey } from "./env.ts";
import { logLocalDebug } from "./logger.ts";

/** Which stored opt-in applies (svc_analytics_identity `p_surface`). */
export type AnalyticsSurface = "student" | "business" | "partner";

/** A person the event may be sent for: their analytics id and the catalogue subject. */
export interface AnalyticsPerson {
  readonly distinctId: AnalyticsId;
  readonly subject: Extract<CaptureSubject, "student" | "business_user" | "partner_user">;
}

/** PostHog capture endpoint (EU cloud only). */
export const POSTHOG_CAPTURE_URL = `${POSTHOG_EU_INGEST_HOST}/i/v0/e/`;
/** Per-step timeout (identity read, capture POST). */
export const ANALYTICS_TIMEOUT_MS = 3000;

const SUBJECT_OF: Readonly<Record<AnalyticsSurface, AnalyticsPerson["subject"]>> = {
  student: "student",
  business: "business_user",
  partner: "partner_user",
};

const IdentityResult = z.object({
  distinct_id: z.string().nullable(),
  opt_in: z.boolean(),
});

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("analytics timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** True when server capture is configured and the caller is not a staff device. */
function captureAllowed(ctx: RequestContext): boolean {
  return ctx.log.userType !== "staff_device" && posthogProjectApiKey() !== null;
}

/**
 * The person to send `S` events for, or null when nothing may be sent: capture is off, the
 * caller is a staff device, the person has not opted in, or the look-up failed. `userId` is the
 * verified caller (`auth.users.id`); it goes to SQL only, never to PostHog.
 */
export async function analyticsSubject(
  ctx: RequestContext,
  userId: string,
  surface: AnalyticsSurface,
  partnerId?: string,
): Promise<AnalyticsPerson | null> {
  if (!captureAllowed(ctx)) return null;
  try {
    const raw = await withTimeout(
      rpc(serviceClient(ctx), "svc_analytics_identity", {
        p_user: userId,
        p_surface: surface,
        p_partner: partnerId ?? null,
      }),
      ANALYTICS_TIMEOUT_MS,
    );
    const parsed = IdentityResult.safeParse(raw);
    if (!parsed.success || !parsed.data.opt_in || parsed.data.distinct_id === null) return null;
    return { distinctId: analyticsIdFromColumn(parsed.data.distinct_id), subject: SUBJECT_OF[surface] };
  } catch {
    return null;
  }
}

export interface CaptureOptions {
  /** `$insert_id` for de-duplication in PostHog (e.g. the entity id). */
  readonly insertId?: string;
}

/**
 * Sends one catalogue event. `person` from analyticsSubject() for `S` events (null drops them);
 * null for `S∅` system counters. Resolves true when PostHog accepted it. Never throws.
 */
export async function captureServerEvent<N extends EventName>(
  ctx: RequestContext,
  name: N,
  props: EventProps<N>,
  person: AnalyticsPerson | null,
  options: CaptureOptions = {},
): Promise<boolean> {
  try {
    if (!captureAllowed(ctx)) return false;
    const apiKey = posthogProjectApiKey();
    if (apiKey === null) return false;
    const payload = buildEvent(name, props, {
      runtime: "server",
      subject: person?.subject ?? "system",
      analyticsOptIn: person !== null,
      ...(person === null ? {} : { distinctId: person.distinctId }),
      ...(options.insertId === undefined ? {} : { insertId: options.insertId }),
      dev: isLocal(),
    });
    if (payload === null || payload.distinctId === undefined) return false;
    const response = await fetch(POSTHOG_CAPTURE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        event: payload.event,
        distinct_id: payload.distinctId,
        properties: { ...payload.properties, $ip: null, $geoip_disable: true },
        timestamp: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(ANALYTICS_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch (error) {
    // A catalogue mistake throws only in local builds (buildEvent `dev`); show it there.
    logLocalDebug(ctx, error, isLocal());
    return false;
  }
}
