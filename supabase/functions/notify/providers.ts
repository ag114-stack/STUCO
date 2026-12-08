// Email (Resend) and push (Expo Push) delivery for `notify` (API Part 3 §13.2 step 9).
//
// This folder is the ONLY place allowed to call Resend or Expo Push (CLAUDE.md rule 3;
// packages/config/eslint.config.mjs guardrail 2). Both are called over plain REST with
// `fetch`, so no SDK is added to deno.json.
//
// Every outcome is reduced to a short, scrubbed code (`resend_429`, `resend_rejected`, …). A
// provider's response body (which can contain the recipient address) is never read into an
// error, a log or a table (Stage F security correction 4.3).
//
// Resend (https://resend.com/docs/api-reference/emails/send-email):
//   - `Idempotency-Key: stuco-msg-{queue id}` so a message retried after a crash (between the
//     send and svc_finish_message) is not delivered twice within Resend's 24-hour window.
//   - 2xx → sent. 429 → rate limited (defer, honouring `Retry-After`). 5xx, timeouts, network
//     errors and 409 (concurrent idempotent request) → transient (retry with backoff). 401/403
//     or a missing/invalid RESEND_API_KEY → configuration failure. Any other 4xx (e.g. 422 for
//     an undeliverable address) → rejected: final, never retried.
// Expo Push (https://docs.expo.dev/push-notifications/sending-notifications/): P2 (push_tokens
//   stays empty at launch). Best effort: a failure never fails the message. Tokens Expo reports
//   as `DeviceNotRegistered` are returned so the caller can delete them.

import { ConfigError, expoAccessToken, resendApiKey } from "../_shared/env.ts";

export const RESEND_EMAILS_URL = "https://api.resend.com/emails";
export const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

/** Sender on the verified sending domain (integrations.md §10.2: `mail.stuco.app`). */
export const EMAIL_FROM = "STUCO <noreply@mail.stuco.app>";

const RESEND_TIMEOUT_MS = 10_000;
const EXPO_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_AFTER_S = 60;
const MAX_RETRY_AFTER_S = 3600;
/** Expo accepts up to 100 messages per request. */
const EXPO_MAX_PER_REQUEST = 100;

export type SendOutcome =
  | { readonly kind: "sent"; readonly providerId: string | null }
  | { readonly kind: "rate_limited"; readonly code: string; readonly retryAfterS: number }
  | { readonly kind: "transient"; readonly code: string }
  | { readonly kind: "rejected"; readonly code: string }
  | { readonly kind: "config"; readonly code: string };

export interface EmailInput {
  readonly queueId: number;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly typeKey: string;
}

/** `Retry-After` in seconds (integer form only), clamped to 1 s – 1 h; default 60 s. */
export function retryAfterSeconds(header: string | null): number {
  if (header === null || !/^\d{1,6}$/.test(header.trim())) return DEFAULT_RETRY_AFTER_S;
  return Math.min(Math.max(Number(header.trim()), 1), MAX_RETRY_AFTER_S);
}

/** Opaque provider message id, kept only when it looks like an id (stored in message_log). */
function safeProviderId(value: unknown): string | null {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(value) ? value : null;
}

/** Sends one email through Resend. Never throws. */
export async function sendEmail(input: EmailInput): Promise<SendOutcome> {
  let apiKey: string;
  try {
    apiKey = resendApiKey();
  } catch (error) {
    if (error instanceof ConfigError) return { kind: "config", code: "config_error" };
    throw error;
  }
  let response: Response;
  try {
    response = await fetch(RESEND_EMAILS_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `stuco-msg-${input.queueId}`,
      },
      body: JSON.stringify({
        from: EMAIL_FROM,
        to: [input.to],
        subject: input.subject,
        text: input.text,
        html: input.html,
        // Resend tag values allow letters, digits, `_` and `-` only.
        tags: [{ name: "type", value: input.typeKey.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 256) }],
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === "TimeoutError";
    return { kind: "transient", code: timedOut ? "resend_timeout" : "resend_network" };
  }
  const status = response.status;
  if (status >= 200 && status < 300) {
    const body: unknown = await response.json().catch(() => null);
    const id = typeof body === "object" && body !== null ? (body as { id?: unknown }).id : undefined;
    return { kind: "sent", providerId: safeProviderId(id) };
  }
  await response.body?.cancel();
  if (status === 429) {
    return {
      kind: "rate_limited",
      code: "resend_429",
      retryAfterS: retryAfterSeconds(response.headers.get("Retry-After")),
    };
  }
  if (status >= 500) return { kind: "transient", code: "resend_5xx" };
  if (status === 409) return { kind: "transient", code: "resend_409" };
  if (status === 401 || status === 403) return { kind: "config", code: "resend_auth" };
  return { kind: "rejected", code: "resend_rejected" };
}

export interface PushInput {
  readonly tokens: readonly string[];
  readonly title: string;
  readonly body: string;
  readonly typeKey: string;
}

export interface PushResult {
  /** Tickets Expo accepted. */
  readonly delivered: number;
  /** Tokens Expo says are no longer registered (to delete from push_tokens). */
  readonly invalidTokens: readonly string[];
  /** Scrubbed failure code when nothing could be sent, otherwise null. */
  readonly errorCode: string | null;
}

const ExpoTicketError = "DeviceNotRegistered";

/** Sends one push message to each token through Expo Push. Never throws. */
export async function sendPush(input: PushInput): Promise<PushResult> {
  let delivered = 0;
  const invalidTokens: string[] = [];
  let errorCode: string | null = null;
  let token: string | null;
  try {
    token = expoAccessToken();
  } catch (error) {
    if (error instanceof ConfigError) return { delivered: 0, invalidTokens: [], errorCode: "config_error" };
    throw error;
  }
  for (let i = 0; i < input.tokens.length; i += EXPO_MAX_PER_REQUEST) {
    const chunk = input.tokens.slice(i, i + EXPO_MAX_PER_REQUEST);
    let response: Response;
    try {
      response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify(
          chunk.map((to) => ({ to, title: input.title, body: input.body, data: { type: input.typeKey } })),
        ),
        signal: AbortSignal.timeout(EXPO_TIMEOUT_MS),
      });
    } catch {
      errorCode = "expo_network";
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      errorCode =
        response.status === 429 ? "expo_429" : response.status >= 500 ? "expo_5xx" : "expo_rejected";
      continue;
    }
    const parsed: unknown = await response.json().catch(() => null);
    const tickets =
      typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { data?: unknown }).data)
        ? ((parsed as { data: unknown[] }).data as unknown[])
        : [];
    tickets.forEach((ticket, index) => {
      const t = (typeof ticket === "object" && ticket !== null ? ticket : {}) as {
        status?: unknown;
        details?: { error?: unknown };
      };
      if (t.status === "ok") delivered += 1;
      else if (t.details?.error === ExpoTicketError) {
        const bad = chunk[index];
        if (bad !== undefined) invalidTokens.push(bad);
      }
    });
  }
  return { delivered, invalidTokens, errorCode: delivered > 0 ? null : errorCode };
}
