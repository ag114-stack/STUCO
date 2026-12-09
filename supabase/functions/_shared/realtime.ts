// Realtime Broadcast from the Edge layer (D75; ADR-019; integration design ruling R4).
//
// A broadcast must never precede the commit it announces, so Stage G code never broadcasts from
// SQL. An RPC that needs to announce something returns a top-level `_broadcasts` array
// (`[{ topic, event, payload, private }]`); the Edge Function:
//   1. strips it with takeBroadcasts(raw) BEFORE any zod parse, response or idempotency store
//      (clients and the 48 h store never see it);
//   2. after the RPC has returned (the transaction has committed), inside the idempotent action
//      and before `return ok(...)`, calls sendBroadcasts(ctx, messages);
//   3. never sends on a replay (a replayed result never re-enters the action).
// pg_cron jobs have no Edge Function in front of them and use the `broadcast_relay` job of
// cron-dispatch, which ends up here too.
//
// sendBroadcasts POSTs to `{SUPABASE_URL}/realtime/v1/api/broadcast` with the service key
// (`apikey` + `Authorization: Bearer`), at most 100 messages per request, 2 s timeout per
// request. It is best effort: it never throws, returns how many messages were accepted, and a
// failure is reported to Sentry as the bare issue code `broadcast_failed`. Topics, events and
// payloads are never logged.
//
// Topics (Part 1 §5.7; Realtime Authorization policies in 0022): `admin:queue`, `biz:<uuid>`,
// `stock:offer:<uuid>`, `wallet:user:<uuid>`, `device:<uuid>`. Every topic is private (receive-only:
// clients have SELECT policies and no INSERT policy); `stock:offer` became private in the Stage G
// review fix, because on a public channel any holder of the publishable key could broadcast.

import { z } from "zod";
import type { RequestContext } from "./context.ts";
import { serviceRoleKey, supabaseUrl } from "./env.ts";
import { captureIssue } from "./sentry.ts";

export interface BroadcastMessage {
  readonly topic: string;
  readonly event: string;
  readonly payload: Record<string, unknown>;
  /** true = only clients allowed by the Realtime Authorization policies receive it. */
  readonly private: boolean;
}

/** Every topic the platform broadcasts on. Anything else is dropped before sending. */
export const BROADCAST_TOPIC =
  /^(admin:queue|biz:[0-9a-f-]{36}|stock:offer:[0-9a-f-]{36}|wallet:user:[0-9a-f-]{36}|device:[0-9a-f-]{36})$/;
/** Event names: lower snake case, at most 40 characters. */
export const BROADCAST_EVENT = /^[a-z][a-z0-9_]{0,39}$/;
/** Messages per Realtime REST request. */
export const BROADCAST_CHUNK_SIZE = 100;
/** Per-request timeout. */
export const BROADCAST_TIMEOUT_MS = 2000;

const Message = z.object({
  topic: z.string().regex(BROADCAST_TOPIC),
  event: z.string().regex(BROADCAST_EVENT),
  payload: z.record(z.string(), z.unknown()),
  private: z.boolean(),
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Keeps the messages that are valid; anything malformed is dropped. */
function validMessages(entries: readonly unknown[]): BroadcastMessage[] {
  return entries.flatMap((entry) => {
    const parsed = Message.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Removes the top-level `_broadcasts` key from an RPC result (shallow copy; the input is not
 * mutated) and returns the valid messages. Never throws: a malformed entry is dropped, and a
 * result that is not a plain object is returned as it is with no messages.
 */
export function takeBroadcasts(raw: unknown): { data: unknown; messages: BroadcastMessage[] } {
  if (!isPlainObject(raw) || !Object.hasOwn(raw, "_broadcasts")) return { data: raw, messages: [] };
  const { _broadcasts: list, ...data } = raw;
  return { data, messages: Array.isArray(list) ? validMessages(list) : [] };
}

async function postChunk(url: string, key: string, chunk: readonly BroadcastMessage[]): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messages: chunk }),
      signal: AbortSignal.timeout(BROADCAST_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Sends the messages (invalid ones are dropped) in chunks of 100. Returns how many were
 * accepted by Realtime. Never throws; never logs a topic, event or payload.
 */
export async function sendBroadcasts(
  ctx: RequestContext,
  messages: readonly BroadcastMessage[],
): Promise<number> {
  const valid = validMessages(messages);
  if (valid.length === 0) return 0;
  let url: string;
  let key: string;
  try {
    url = `${supabaseUrl()}/realtime/v1/api/broadcast`;
    key = serviceRoleKey();
  } catch {
    captureIssue(ctx, "broadcast_failed");
    return 0;
  }
  let sent = 0;
  let failed = false;
  for (let i = 0; i < valid.length; i += BROADCAST_CHUNK_SIZE) {
    const chunk = valid.slice(i, i + BROADCAST_CHUNK_SIZE);
    if (await postChunk(url, key, chunk)) sent += chunk.length;
    else failed = true;
  }
  if (failed) captureIssue(ctx, "broadcast_failed");
  return sent;
}

/** One message: `broadcast(ctx, "biz:<id>", "team_changed", {...})`. True when accepted. */
export async function broadcast(
  ctx: RequestContext,
  topic: string,
  event: string,
  payload: Record<string, unknown>,
  options: { readonly private?: boolean } = {},
): Promise<boolean> {
  return (await sendBroadcasts(ctx, [{ topic, event, payload, private: options.private ?? true }])) === 1;
}
