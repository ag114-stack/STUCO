// `cron-dispatch` job `broadcast_relay { messages }` (API Appendix A1; D75; founder decisions
// 2026-12-08 §3.2 "broadcasts from the Edge Function after the RPC returns, never from SQL";
// integration design rulings R4/R5). PRQ: BP-45 (escalation badge), ADM-73 (privacy complaint
// alert); also carries the Stage C live fraud badge counts (`job_fraud_flags`).
//
// pg_cron jobs have no Edge Function in front of them. Instead of `realtime.send` from SQL they
// collect their messages and call `private.relay_broadcasts(messages)` (0022 §CRON), which queues
// `private.call_edge('cron-dispatch', { job: 'broadcast_relay', messages })` through pg_net in
// batches of 200. pg_net sends the request only after the job's transaction commits, so a rolled
// back job never announces anything. This job sends the batch through `_shared/realtime.ts`
// (Realtime REST API, service key, chunks of 100, 2 s timeout, never throws).
//
// Senders in 0022: `job_case_deadlines` (`admin:queue case_escalated`, `case_sla_breach`),
// `job_offers_go_live` (`stock:offer:<id> status`, private; `biz:<id> offer_status_changed`),
// `job_privacy_complaint_alerts` (`admin:queue privacy_complaint_ack_due`), `job_fraud_flags`
// (`admin:queue fraud_flags`, counts).
//
// The body comes from our own SQL behind the cron secret, but it is still validated strictly so
// the relay can never become a way to push arbitrary content to clients: only the three topic
// families pg_cron uses (no wallet or device topics), only the six known events, at most ten
// flat payload fields whose string values are ids, statuses or timestamps (no spaces, no `@`,
// at most 64 characters: free text and email addresses cannot pass). Anything else → 422
// `validation_failed` and nothing is sent.
//
// Counters: `processed` = messages Realtime accepted, `failed` = messages not sent (Realtime
// down or refused; the heartbeat then reads `error`, and `_shared/realtime.ts` reports the bare
// issue code `broadcast_failed` to Sentry). Topics, events and payloads are never logged.

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { sendBroadcasts } from "../_shared/realtime.ts";
import type { JobCounts } from "./common.ts";

/** Messages per relay request (`private.relay_broadcasts` batch size). */
export const RELAY_MAX_MESSAGES = 200;

/** Topics pg_cron jobs may relay to (a subset of BROADCAST_TOPIC). */
export const RELAY_TOPIC =
  /^(admin:queue|biz:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|stock:offer:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

/** Events the 0022 pg_cron jobs send. */
export const RELAY_EVENTS = [
  "case_escalated",
  "case_sla_breach",
  "fraud_flags",
  "privacy_complaint_ack_due",
  "status",
  "offer_status_changed",
] as const;

/** Payload field values: ids, statuses, ISO timestamps, numbers, booleans, null. */
const RelayValue = z.union([
  z.string().regex(/^[A-Za-z0-9:._+-]{0,64}$/),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

export const RelayMessage = z.object({
  topic: z.string().regex(RELAY_TOPIC),
  event: z.enum(RELAY_EVENTS),
  payload: z
    .record(z.string().regex(/^[a-z_]{1,40}$/), RelayValue)
    .refine((o) => Object.keys(o).length <= 10, { message: "too many fields" }),
  private: z.boolean(),
});
export type RelayMessage = z.output<typeof RelayMessage>;

/** The `broadcast_relay` member of `CronDispatchReq`. */
export const BroadcastRelayJob = z.object({
  job: z.literal("broadcast_relay"),
  messages: z.array(RelayMessage).min(1).max(RELAY_MAX_MESSAGES),
});

/** Runs `broadcast_relay`: sends every message, counts what Realtime accepted. */
export async function runBroadcastRelay(
  ctx: RequestContext,
  messages: readonly RelayMessage[],
): Promise<JobCounts> {
  const sent = await sendBroadcasts(ctx, messages);
  return { processed: sent, failed: messages.length - sent, skipped: 0 };
}
