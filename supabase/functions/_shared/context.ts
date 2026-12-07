// Per-request context shared by every harness module. Created by http.ts (`serve`), passed to
// the function handler, and read by the logger at the end of the request.

import type { MessageAudience } from "@stuco/core/constants/index.ts";

/** Who made the request, for logs and routing only (never for authorisation, supabase/CLAUDE.md §2). */
export type UserType =
  "admin" | "business_user" | "staff_device" | "student" | "partner" | "anon" | "service";

/** The app a client belongs to, matching `public.app_config.app` (0002_reference.sql:27). */
export type ClientApp = "student" | "business" | "web";

/** Parsed `X-Stuco-Client` header, e.g. `student-ios/1.0.3` (API Part 1 §1.3). */
export interface ClientInfo {
  /** The header value, already validated against CLIENT_PATTERN in http.ts. */
  readonly raw: string;
  readonly app: ClientApp | null;
  readonly platform: string | null;
  readonly version: string;
}

/** Mutable per-request log fields (API Part 1 §1.11). Set by handlers via ctx.log. */
export interface LogState {
  userType: UserType;
  /** Main entity the request acted on (a UUID); anything else is dropped by the logger. */
  entityId: string | null;
  replayed: boolean;
}

export interface RequestContext {
  readonly req: Request;
  readonly url: URL;
  /** Function name, e.g. `health`; also the idempotency `endpoint` (0006 private.idempotency_keys). */
  readonly functionName: string;
  /** Incoming valid UUID `X-Request-Id`, or a fresh one. Echoed in every response and log line. */
  readonly requestId: string;
  /** `X-Stuco-Api` when it matches `YYYY-MM`, otherwise null (API Part 1 §1.4). */
  readonly apiVersion: string | null;
  readonly client: ClientInfo | null;
  /** Message audience for error copy: staff for the Business app, student for the Student app. */
  readonly audience: MessageAudience;
  readonly startedAt: number;
  readonly log: LogState;
  /** Raw body text, read at most once (validate.ts). */
  bodyText?: string;
}
