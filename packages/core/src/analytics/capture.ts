// Build a PostHog capture payload from the catalogue, behind the consent gate and privacy guard.
//
// Sources: docs/architecture/analytics-events.md §0 A1/A2/A4/A5/A8, §1 "Sources" and
// "Consent gate", §8 privacy checklist, §10 implementation notes; product-decisions D57, D59.
//
// This module only builds the payload. The client wrapper (`track()`) and the server helper
// (`supabase/functions/_shared/analytics.ts`) send it. It never reads the environment: callers
// pass `dev: true` in development builds and tests so mistakes throw instead of being dropped.

import { z } from "zod";

import { type EventName, type EventProps, getEventSpec } from "./events.ts";
import { type AnalyticsId, type ConsentState, SYSTEM_DISTINCT_ID, shouldCapture } from "./identity.ts";
import { type PrivacyIssue, scanProperties } from "./privacy.ts";
import type { EventSpec, PropSpec } from "./spec.ts";

/** Longest string property value accepted (§10 `scrub()` "drops … long strings"). */
export const MAX_STRING_PROP_LENGTH = 200;
/** Longest array property accepted. */
export const MAX_ARRAY_PROP_ITEMS = 50;

/** Open enums are lower snake_case tokens (§1 "Enums are lower snake_case strings"). */
const ENUM_TOKEN = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

/**
 * Who the event is about. `staff_device`: staff mode never sends analytics (D59), so only `S∅`
 * system counters (which carry no identity) are built for it. `system`: no person; only `S∅`.
 */
export const CAPTURE_SUBJECTS = [
  "student",
  "business_user",
  "partner_user",
  "admin",
  "staff_device",
  "system",
] as const;
export type CaptureSubject = (typeof CAPTURE_SUBJECTS)[number];

export interface CaptureContext extends ConsentState {
  /** Where the caller runs. `C` events are client-only; `S` and `S∅` are server-only (A2). */
  readonly runtime: "client" | "server";
  /** Who the event is about (required, D59: staff devices never send). */
  readonly subject: CaptureSubject;
  /**
   * The person's `analytics_id` (0018). NEVER a user ID (A1, D59).
   * Required for server `S` events. On the client it is optional: the PostHog SDK supplies the
   * identified or anonymous ID itself.
   */
  readonly distinctId?: AnalyticsId;
  /** `$insert_id` for de-duplication, e.g. the redemption ID (A2, §10). */
  readonly insertId?: string;
  /** Set only after the controlling P2 flag has been checked (§3.17, §7). */
  readonly allowDormant?: boolean;
  /** Throw on programming errors instead of dropping the event. */
  readonly dev?: boolean;
}

export interface CapturePayload<N extends EventName = EventName> {
  readonly event: N;
  /** Absent for client events where the SDK supplies the identity. */
  readonly distinctId?: string;
  readonly properties: EventProps<N> & {
    readonly $insert_id?: string;
    readonly $process_person_profile?: false;
  };
}

export type AnalyticsIssue =
  | PrivacyIssue
  | {
      readonly key: string;
      readonly kind: "unknown_event" | "invalid_prop" | "unknown_prop";
      readonly reason: string;
    }
  | {
      readonly key: string;
      readonly kind: "wrong_runtime" | "missing_distinct_id" | "wrong_subject";
      readonly reason: string;
    };

export class AnalyticsEventError extends Error {
  readonly event: string;
  readonly issues: readonly AnalyticsIssue[];

  constructor(event: string, issues: readonly AnalyticsIssue[]) {
    super(`Analytics event "${event}" rejected: ${issues.map((i) => `${i.key}: ${i.reason}`).join("; ")}`);
    this.name = "AnalyticsEventError";
    this.event = event;
    this.issues = issues;
  }
}

function schemaForProp(prop: PropSpec): z.ZodType {
  let schema: z.ZodType;
  switch (prop.type) {
    case "string":
      schema = z.string().max(MAX_STRING_PROP_LENGTH);
      break;
    case "int":
      schema = z.int();
      break;
    case "number":
      schema = z.number();
      break;
    case "boolean":
      schema = z.boolean();
      break;
    case "uuid":
      schema = z.uuid();
      break;
    case "enum":
      schema =
        prop.values !== undefined && prop.values.length > 0
          ? z.enum(prop.values as [string, ...string[]])
          : z.string().max(64).regex(ENUM_TOKEN);
      break;
    case "string[]":
      // Free-form lists stay string[] (A11) but every item is a lower snake_case token (D69 P3).
      schema = z.array(z.string().max(64).regex(ENUM_TOKEN)).max(MAX_ARRAY_PROP_ITEMS);
      break;
    case "uuid[]":
      schema = z.array(z.uuid()).max(MAX_ARRAY_PROP_ITEMS);
      break;
  }
  return prop.nullable === true ? schema.nullable().optional() : schema;
}

const schemaCache = new Map<string, z.ZodObject>();

/** Zod schema for an event's properties. Unknown keys are stripped (zod 4 default). */
export function eventPropsSchema(name: string, spec: EventSpec): z.ZodObject {
  const cached = schemaCache.get(name);
  if (cached !== undefined) return cached;
  const shape: Record<string, z.ZodType> = {};
  for (const [key, prop] of Object.entries(spec.props)) shape[key] = schemaForProp(prop);
  const schema = z.object(shape);
  schemaCache.set(name, schema);
  return schema;
}

export type ValidationResult =
  | { readonly ok: true; readonly props: Record<string, unknown>; readonly dropped: readonly string[] }
  | { readonly ok: false; readonly issues: readonly AnalyticsIssue[] };

/**
 * Validate properties against the catalogue and the privacy guard, without the consent gate.
 * Unknown properties are dropped (and listed in `dropped`); forbidden keys are reported even
 * when unknown, because they signal a leak at the call site.
 */
export function validateEventProps(name: string, props: Readonly<Record<string, unknown>>): ValidationResult {
  const spec = getEventSpec(name);
  if (spec === undefined) {
    return {
      ok: false,
      issues: [{ key: name, kind: "unknown_event", reason: "not in the analytics catalogue" }],
    };
  }
  const privacy = scanProperties(props);
  const parsed = eventPropsSchema(name, spec).safeParse(props);
  const issues: AnalyticsIssue[] = [...privacy];
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      // The zod message describes the expected shape; the received value is never included.
      issues.push({ key: String(issue.path[0] ?? ""), kind: "invalid_prop", reason: issue.message });
    }
  }
  if (issues.length > 0) return { ok: false, issues };
  const dropped = Object.keys(props).filter((k) => !Object.prototype.hasOwnProperty.call(spec.props, k));
  return { ok: true, props: parsed.success ? (parsed.data as Record<string, unknown>) : {}, dropped };
}

function reject(name: string, ctx: CaptureContext, issues: readonly AnalyticsIssue[]): null {
  if (ctx.dev === true) throw new AnalyticsEventError(name, issues);
  return null;
}

/**
 * Build a capture payload, or return null when the event must not be sent.
 *
 * Order of checks:
 * 1. Unknown event name → throws in dev, dropped otherwise (§1: names must be in the catalogue).
 * 2. Dormant P2 event without `allowDormant` → dropped (§3.17).
 * 2a. Staff-device subject with any event other than an `S∅` counter → dropped, never thrown:
 *     staff mode simply never sends (D59).
 * 2b. System subject with an event other than an `S∅` counter → throws in dev, dropped otherwise.
 * 3. Wrong runtime (a `C` event on the server, or an `S`/`S∅` event on the client) → throws in
 *    dev, dropped otherwise (A2: outcome events come from the server only).
 * 4. Consent gate → dropped unless `analyticsOptIn === true` (A8, D57, D59). Personless `S∅`
 *    events carry no person and skip this gate (§1 "Consent gate").
 * 5. Server `S` event without a `distinctId` → throws in dev, dropped otherwise.
 * 6. Privacy guard and property validation → throws in dev, dropped otherwise. Unknown but
 *    harmless properties are silently stripped.
 */
export function buildEvent<N extends EventName>(
  name: N,
  props: EventProps<N>,
  ctx: CaptureContext,
): CapturePayload<N> | null {
  const spec = getEventSpec(name);
  if (spec === undefined) {
    return reject(name, ctx, [
      { key: name, kind: "unknown_event", reason: "not in the analytics catalogue" },
    ]);
  }
  if (spec.dormant === true && ctx.allowDormant !== true) return null;

  const personless = spec.src === "S∅";
  if (!personless && ctx.subject === "staff_device") return null;
  if (!personless && ctx.subject === "system") {
    return reject(name, ctx, [
      { key: name, kind: "wrong_subject", reason: "only S∅ system counters may be sent without a person" },
    ]);
  }

  const expected = spec.src === null ? null : spec.src === "C" ? "client" : "server";
  if (expected !== null && expected !== ctx.runtime) {
    return reject(name, ctx, [
      { key: name, kind: "wrong_runtime", reason: `source ${spec.src} events are sent from the ${expected}` },
    ]);
  }

  if (!personless && !shouldCapture(ctx)) return null;

  if (!personless && ctx.runtime === "server" && ctx.distinctId === undefined) {
    return reject(name, ctx, [
      { key: "distinct_id", kind: "missing_distinct_id", reason: "server events need the analytics_id (A1)" },
    ]);
  }

  const result = validateEventProps(name, props as Readonly<Record<string, unknown>>);
  if (!result.ok) return reject(name, ctx, result.issues);

  const properties: Record<string, unknown> = { ...result.props };
  if (ctx.insertId !== undefined) properties["$insert_id"] = ctx.insertId;
  if (personless) properties["$process_person_profile"] = false;

  const distinctId = personless ? SYSTEM_DISTINCT_ID : ctx.distinctId;
  return {
    event: name,
    ...(distinctId !== undefined ? { distinctId } : {}),
    properties: properties as CapturePayload<N>["properties"],
  };
}
