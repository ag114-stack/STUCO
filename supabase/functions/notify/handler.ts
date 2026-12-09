// `notify` (API Part 3 §13.2–13.3; NTF-01–04, 06, 07, 11, 12, 19, 27, 39–41; Must P1: NTF-03).
// Internal only: the one sender of email and push (CLAUDE.md rule 3; Stage F decisions, security
// corrections 4.1, 4.3 and 8.1–8.3).
//
// Caller: pg_cron `notify_kick` (every minute while the queue has work) or `pg_net` after a
// commit, via `private.call_edge('notify', '{}')` (0015_cron.sql). Auth: `x-cron-secret`,
// compared in constant time (requireCronSecret) → otherwise 401 `unauthenticated`.
//
// Not wrapped in withIdempotency: pg_net cannot send an `Idempotency-Key` (documented exception,
// Part 1 §1.6). Safety comes from SQL instead: `svc_claim_messages` claims rows with
// `FOR UPDATE SKIP LOCKED`, so parallel runs never get the same row, and each claimed row is
// finished exactly once with `svc_finish_message`. Resend also gets a per-message idempotency key.
// No rate limit (internal; only pg_cron holds the secret). Maintenance is skipped: essential
// email (verification codes, deletion notices) must keep flowing during an app maintenance window.
//
// Request: `{}` (anything else is ignored). Response (200):
//   { reclaimed, claimed, sent, suppressed, deferred, failed }
//
// Per run:
//   1. svc_reclaim_stale_messages(15): rows left `processing` by a crashed run go back to the
//      queue (or fail after 5 attempts) — security correction 8.3.
//   2. svc_claim_messages(200): up to 200 rows (§13.2 "Batch").
//   3. Per message, in the §13.2 order:
//        - unknown type                                         → suppressed `unknown_type`
//        - the type's `flag_key` off in feature_flags (ntf_* are off at launch; essential and
//          transactional types have no flag) — messageFlagAllows  → suppressed `flag_off`
//        - svc_check_message: kill switch, type enabled, flag, preferences and marketing
//          consent, mutes, quiet hours, limits                     → suppressed `<reason>`, or
//          deferred to `defer_until` for `quiet_hours` (never dropped). For
//          `waitlist.launch_alert` the payload's `waitlist_id` goes with it (`p_waitlist`), so
//          SQL re-checks that entry's own launch-alert consent at send time (Stage G review)
//        - recipient deleted or not active (recipients.ts)        → suppressed `recipient_inactive`
//        - email suppressed (svc_email_suppressed)                 → email channel dropped
//        - render (templates.ts)                                   → suppressed `no_template` /
//                                                                    `bad_payload`
//        - send: email (Resend) first, then the inbox row, then push (P2, best effort)
//        - svc_finish_message: `sent` when any channel delivered, `suppressed` when none could,
//          `failed` (SQL retries with backoff, max 5 attempts) on a transient provider or inbox
//          error, `deferred` on a provider 429. `p_error` is always a scrubbed code.
//      Every held-back reason and every delivery is written with svc_log_message (best effort).
//      A recipient whose Auth look-up failed (not a 404) is finished as `failed`
//      (`recipient_lookup_error`, retried by SQL) without blocking the rest of the batch.
//      If a batch-level read fails after the claim (notification_types, profiles,
//      business_users), every claimed row is put back as `deferred` for LOAD_DEFER_MS before
//      the 500 is returned, so nothing waits 15 minutes for the reclaim (verification codes
//      expire after 10).
//   4. Provider back-off: after a Resend 429, 5xx/timeout or auth failure, no further email is
//      attempted in this run; the remaining email messages are deferred (429: `Retry-After`;
//      otherwise 5 minutes). Inbox-only messages carry on.
//
// Payload privacy: `verify.code` carries the code and the university address. Its payload is
// blanked (`p_blank_payload`) as soon as the message is final, and SQL also blanks it on every
// final state. `team.invite` carries the raw invite token (0021 fn_integ #1) and is blanked the
// same way, by this worker and by SQL. `waitlist.launch_alert` (ADM-33) carries a guest's email
// address and is blanked by this worker once final.
// Nothing from a payload or a provider response is ever logged.

import { z } from "zod";
import { requireCronSecret, serviceClient } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc } from "../_shared/db.ts";
import { webUrl } from "../_shared/env.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import { messageFlagAllows } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";
import { sendEmail, sendPush } from "./providers.ts";
import {
  type LoadedRecipients,
  loadRecipients,
  type Recipient,
  recipientAllows,
  recipientEmail,
} from "./recipients.ts";
import { renderMessage, type RenderedMessage } from "./templates.ts";

export const options = {
  name: "notify",
  methods: ["POST"],
  maintenance: "skip",
} as const satisfies ServeOptions;

/** Messages claimed per run (§13.2 "Up to 200 queued rows"). */
export const BATCH_LIMIT = 200;
/** Rows stuck in `processing` longer than this are reclaimed (0021 §18 minimum is 5). */
export const STALE_MINUTES = 15;
/** Retry delay for every claimed row when a batch-level read fails after the claim. */
export const LOAD_DEFER_MS = 60_000;
/** Back-off after a provider 5xx, timeout or configuration failure. */
export const EMAIL_BACKOFF_MS = 5 * 60_000;

/** Types whose payload is blanked once final (security correction 4.1). */
const BLANK_PAYLOAD_TYPES = new Set(["verify.code", "team.invite", "waitlist.launch_alert"]);
/** Types sent to an address in the payload rather than the recipient's account address. */
const PAYLOAD_EMAIL_TYPES = new Set(["verify.code"]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UuidLike = z.string().regex(UUID_RE);
const EMAIL_RE = /^[^@\s]{1,64}@[^@\s]{1,255}\.[^@\s]{1,63}$/;

/**
 * The waitlist entry a launch alert rests on (payload `waitlist_id`, 0022 review fix): consent is
 * per entry, so SQL checks that entry only. Null for every other type or a malformed id (SQL then
 * refuses a guest alert and falls back to any entry for an account holder).
 */
export function waitlistIdOf(typeKey: string, payload: Record<string, unknown>): string | null {
  if (typeKey !== "waitlist.launch_alert") return null;
  const id = payload["waitlist_id"];
  return typeof id === "string" && UUID_RE.test(id) ? id : null;
}

export const NotifyReq = z.object({});

export const NotifyRes = z.object({
  reclaimed: z.number().int().nonnegative(),
  claimed: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
  suppressed: z.number().int().nonnegative(),
  deferred: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});
export type NotifyRes = z.output<typeof NotifyRes>;

/** A claimed `private.message_queue` row (0009, 0021 §18). */
export const QueueRow = z.object({
  id: z.number().int().positive(),
  type_key: z.string().min(1).max(100),
  recipient_id: UuidLike.nullable(),
  audience: z.unknown().optional(),
  business_id: UuidLike.nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  attempts: z.number().int(),
});
export type QueueRow = z.output<typeof QueueRow>;

const Channel = z.enum(["inbox", "push", "email"]);
type Channel = z.output<typeof Channel>;

/** `public.notification_types` (0009 §1). */
export const NotificationType = z.object({
  key: z.string(),
  category: z.string(),
  flag_key: z.string().nullable(),
  channels_allowed: z.array(z.string()),
  counts_toward_limits: z.boolean(),
});
type NotificationType = z.output<typeof NotificationType>;

/** `svc_check_message` result (0017 §8). */
export const CheckResult = z.union([
  z.object({ allowed: z.literal(true), channels: z.array(z.string()) }),
  z.object({
    allowed: z.literal(false),
    reason: z.string().regex(/^[a-z0-9_]{1,64}$/),
    defer_until: z.string().optional(),
  }),
]);

type Outcome = "sent" | "suppressed" | "deferred" | "failed";

interface BatchState {
  emailBlockedUntil: number | null;
  readonly webUrl: string | null;
}

interface FinishArgs {
  readonly status: "sent" | "suppressed" | "failed" | "deferred";
  readonly error?: string | null;
  readonly deferUntil?: Date | null;
  readonly blankPayload?: boolean;
}

function channelsOf(values: readonly string[]): Channel[] {
  return values.flatMap((v) => {
    const parsed = Channel.safeParse(v);
    return parsed.success ? [parsed.data] : [];
  });
}

async function finish(ctx: RequestContext, row: { id: number; type_key?: string }, args: FinishArgs) {
  const final = args.status === "sent" || args.status === "suppressed";
  const blank =
    args.blankPayload ?? (final && row.type_key !== undefined && BLANK_PAYLOAD_TYPES.has(row.type_key));
  await rpc(serviceClient(ctx), "svc_finish_message", {
    p_id: row.id,
    p_status: args.status,
    p_error: args.error ?? null,
    p_defer_until: args.deferUntil?.toISOString() ?? null,
    p_blank_payload: blank,
  });
}

/** svc_log_message, best effort: a logging failure never changes a delivery outcome. */
async function logMessage(
  ctx: RequestContext,
  row: QueueRow,
  channel: Channel,
  status: "sent" | "suppressed" | "held_back" | "failed",
  options: { reason?: string | null; counts?: boolean; provider?: string | null } = {},
): Promise<void> {
  try {
    await rpc(serviceClient(ctx), "svc_log_message", {
      p_queue: row.id,
      p_type: row.type_key,
      p_user: row.recipient_id,
      p_channel: channel,
      p_business: row.business_id,
      p_status: status,
      p_reason: options.reason ?? null,
      p_counts: options.counts ?? false,
      p_provider: options.provider ?? null,
    });
  } catch {
    // Ignored on purpose (see above).
  }
}

async function loadTypes(ctx: RequestContext): Promise<ReadonlyMap<string, NotificationType>> {
  const { data, error } = await serviceClient(ctx)
    .from("notification_types")
    .select("key, category, flag_key, channels_allowed, counts_toward_limits");
  if (error) throw apiErrorFromPostgrest(error);
  const parsed = z.array(NotificationType).safeParse(data);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "notification_types shape" });
  return new Map(parsed.data.map((t) => [t.key, t]));
}

async function insertInbox(ctx: RequestContext, row: QueueRow, content: RenderedMessage): Promise<boolean> {
  const client = serviceClient(ctx);
  // A retried message (e.g. after an email failure) must not add a second inbox row.
  const existing = await client
    .from("notifications")
    .select("id")
    .eq("recipient_id", row.recipient_id)
    .contains("data", { queue_id: row.id })
    .limit(1);
  if (existing.error) return false;
  const found = (existing.data ?? []).some(
    (r) => (r as { data?: { queue_id?: unknown } }).data?.queue_id === row.id,
  );
  if (found) return true;
  const { error } = await client.from("notifications").insert({
    recipient_id: row.recipient_id,
    type_key: row.type_key,
    business_id: row.business_id,
    title: content.title,
    body: content.body,
    deep_link: content.deepLink,
    data: { queue_id: row.id },
  });
  return !error;
}

async function deliverPush(ctx: RequestContext, row: QueueRow, content: RenderedMessage): Promise<boolean> {
  const client = serviceClient(ctx);
  const { data, error } = await client
    .from("push_tokens")
    .select("token, user_id")
    .eq("user_id", row.recipient_id);
  if (error) {
    await logMessage(ctx, row, "push", "failed", { reason: "push_tokens_error" });
    return false;
  }
  const tokens = (data ?? [])
    .filter((r) => (r as { user_id?: unknown }).user_id === row.recipient_id)
    .map((r) => (r as { token?: unknown }).token)
    .filter((t): t is string => typeof t === "string" && t.length > 0 && t.length <= 200);
  if (tokens.length === 0) {
    await logMessage(ctx, row, "push", "held_back", { reason: "no_push_token" });
    return false;
  }
  const result = await sendPush({ tokens, title: content.title, body: content.body, typeKey: row.type_key });
  if (result.invalidTokens.length > 0) {
    await client
      .from("push_tokens")
      .delete()
      .in("token", [...result.invalidTokens]);
  }
  if (result.delivered > 0) {
    await logMessage(ctx, row, "push", "sent");
    return true;
  }
  await logMessage(ctx, row, "push", "failed", { reason: result.errorCode ?? "push_not_delivered" });
  return false;
}

/** Processes one claimed row and finishes it. Returns the outcome for the counters. */
async function processMessage(
  ctx: RequestContext,
  row: QueueRow,
  type: NotificationType | undefined,
  recipient: Recipient | undefined,
  state: BatchState,
): Promise<Outcome> {
  const payload = row.payload ?? {};
  const typeChannels = channelsOf(type?.channels_allowed ?? []);
  const logChannel: Channel = typeChannels[0] ?? "inbox";
  const holdBack = async (reason: string, status: "held_back" | "suppressed" = "held_back") => {
    await logMessage(ctx, row, logChannel, status, { reason });
    await finish(ctx, row, { status: "suppressed", error: reason });
    return "suppressed" as const;
  };

  if (type === undefined) return holdBack("unknown_type");
  if (row.recipient_id === null && typeof payload["email"] !== "string") {
    // Audience (bulk) sends are P2 (§13.6); a single recipient or an address is required.
    return holdBack(
      row.audience === null || row.audience === undefined ? "no_recipient" : "unsupported_audience",
    );
  }
  if (!(await messageFlagAllows(ctx, type.flag_key))) return holdBack("flag_off");

  const check = CheckResult.safeParse(
    await rpc(serviceClient(ctx), "svc_check_message", {
      p_user: row.recipient_id,
      p_type: row.type_key,
      p_business: row.business_id,
      p_waitlist: waitlistIdOf(row.type_key, payload),
    }),
  );
  if (!check.success) throw new ApiError("internal_error", { cause: "svc_check_message shape" });
  if (!check.data.allowed) {
    if (check.data.reason === "quiet_hours") {
      const at = Date.parse(check.data.defer_until ?? "");
      const deferUntil = new Date(Number.isNaN(at) ? Date.now() + 60 * 60_000 : at);
      await logMessage(ctx, row, logChannel, "held_back", { reason: "quiet_hours" });
      await finish(ctx, row, { status: "deferred", error: "quiet_hours", deferUntil });
      return "deferred";
    }
    return holdBack(check.data.reason);
  }

  let channels = channelsOf(check.data.channels).filter((c) => typeChannels.includes(c));
  if (row.recipient_id === null) channels = channels.filter((c) => c === "email");
  else if (recipient === undefined || !recipientAllows(recipient, row.type_key)) {
    return holdBack("recipient_inactive");
  }

  const rendered = renderMessage(row.type_key, payload, { webUrl: state.webUrl });
  if (!rendered.ok) return holdBack(rendered.reason);
  const content = rendered.content;

  let heldReason = "no_channel";
  let emailTo: string | null = null;
  if (channels.includes("email")) {
    const candidate =
      row.recipient_id === null || PAYLOAD_EMAIL_TYPES.has(row.type_key)
        ? payload["email"]
        : recipient === undefined
          ? null
          : recipientEmail(recipient, row.business_id);
    emailTo = typeof candidate === "string" && EMAIL_RE.test(candidate.trim()) ? candidate.trim() : null;
    if (emailTo === null) {
      heldReason = "no_address";
      await logMessage(ctx, row, "email", "held_back", { reason: "no_address" });
    } else if ((await rpc(serviceClient(ctx), "svc_email_suppressed", { p_email: emailTo })) === true) {
      heldReason = "suppressed";
      emailTo = null;
      await logMessage(ctx, row, "email", "suppressed", { reason: "suppressed" });
    }
    if (emailTo === null) channels = channels.filter((c) => c !== "email");
  }
  if (channels.length === 0) {
    await finish(ctx, row, { status: "suppressed", error: heldReason });
    return "suppressed";
  }

  let delivered = false;
  const counts = type.counts_toward_limits;

  // 1. Email first: a retryable email failure finishes the message before the inbox row exists,
  //    so the retry delivers both exactly once.
  if (emailTo !== null) {
    if (state.emailBlockedUntil !== null && Date.now() < state.emailBlockedUntil) {
      await finish(ctx, row, {
        status: "deferred",
        error: "provider_backoff",
        deferUntil: new Date(state.emailBlockedUntil),
      });
      return "deferred";
    }
    const outcome = await sendEmail({
      queueId: row.id,
      to: emailTo,
      subject: content.subject,
      text: content.text,
      html: content.html,
      typeKey: row.type_key,
    });
    switch (outcome.kind) {
      case "sent":
        delivered = true;
        await logMessage(ctx, row, "email", "sent", { counts, provider: outcome.providerId });
        break;
      case "rate_limited": {
        const until = Date.now() + outcome.retryAfterS * 1000;
        state.emailBlockedUntil = until;
        await logMessage(ctx, row, "email", "held_back", { reason: outcome.code });
        await finish(ctx, row, { status: "deferred", error: outcome.code, deferUntil: new Date(until) });
        return "deferred";
      }
      case "transient":
      case "config":
        state.emailBlockedUntil = Date.now() + EMAIL_BACKOFF_MS;
        await logMessage(ctx, row, "email", "failed", { reason: outcome.code });
        await finish(ctx, row, { status: "failed", error: outcome.code });
        return "failed";
      case "rejected":
        heldReason = outcome.code;
        await logMessage(ctx, row, "email", "failed", { reason: outcome.code });
        break;
    }
  }

  // 2. Inbox row (service client; RLS lets the recipient read it).
  if (channels.includes("inbox") && row.recipient_id !== null) {
    if (!(await insertInbox(ctx, row, content))) {
      await logMessage(ctx, row, "inbox", "failed", { reason: "inbox_error" });
      await finish(ctx, row, { status: "failed", error: "inbox_error" });
      return "failed";
    }
    delivered = true;
    await logMessage(ctx, row, "inbox", "sent", { counts });
  }

  // 3. Push (P2; best effort).
  if (channels.includes("push") && row.recipient_id !== null) {
    if (await deliverPush(ctx, row, content)) delivered = true;
  }

  if (delivered) {
    await finish(ctx, row, { status: "sent" });
    return "sent";
  }
  await finish(ctx, row, { status: "suppressed", error: heldReason });
  return "suppressed";
}

function optionalWebUrl(): string | null {
  try {
    return webUrl();
  } catch {
    return null;
  }
}

export const handler: Handler = async (ctx) => {
  await requireCronSecret(ctx);
  await parseBody(ctx, NotifyReq);

  const service = serviceClient(ctx);
  const reclaimed = z
    .number()
    .int()
    .nonnegative()
    .catch(0)
    .parse(await rpc(service, "svc_reclaim_stale_messages", { p_older_than_minutes: STALE_MINUTES }));
  const claimedRaw = await rpc(service, "svc_claim_messages", { p_limit: BATCH_LIMIT });
  const rawRows = Array.isArray(claimedRaw) ? (claimedRaw as unknown[]) : [];

  const counts = { sent: 0, suppressed: 0, deferred: 0, failed: 0 };
  const result = (): NotifyRes => NotifyRes.parse({ reclaimed, claimed: rawRows.length, ...counts });
  if (rawRows.length === 0) return ok(result());

  const rows: QueueRow[] = [];
  for (const raw of rawRows) {
    const parsed = QueueRow.safeParse(raw);
    if (parsed.success) {
      rows.push(parsed.data);
      continue;
    }
    // A row we cannot read is finished as suppressed so it is never claimed again.
    const id = (raw as { id?: unknown } | null)?.id;
    if (typeof id === "number" && Number.isInteger(id) && id > 0) {
      try {
        await finish(ctx, { id }, { status: "suppressed", error: "invalid_row", blankPayload: false });
        counts.suppressed += 1;
      } catch {
        counts.failed += 1;
      }
    } else {
      counts.failed += 1;
    }
  }

  let types: ReadonlyMap<string, NotificationType>;
  let loaded: LoadedRecipients;
  try {
    types = await loadTypes(ctx);
    loaded = await loadRecipients(
      ctx,
      rows.flatMap((r) => (r.recipient_id === null ? [] : [r.recipient_id])),
    );
  } catch (error) {
    // Batch-level read failed after the claim: put every claimed row straight back (not left
    // `processing` for the 15-minute reclaim), then fail the run.
    const deferUntil = new Date(Date.now() + LOAD_DEFER_MS);
    for (const row of rows) {
      try {
        await finish(ctx, row, { status: "deferred", error: "load_error", deferUntil, blankPayload: false });
      } catch {
        // Reclaimed later.
      }
    }
    throw error;
  }
  const { recipients, lookupFailed } = loaded;
  const state: BatchState = { emailBlockedUntil: null, webUrl: optionalWebUrl() };

  for (const row of rows) {
    if (row.recipient_id !== null && lookupFailed.has(row.recipient_id.toLowerCase())) {
      // Recipient unknown for now (Auth look-up failed): retry later, never treat as deleted.
      try {
        await finish(ctx, row, { status: "failed", error: "recipient_lookup_error", blankPayload: false });
      } catch {
        // Reclaimed later.
      }
      counts.failed += 1;
      continue;
    }
    try {
      const outcome = await processMessage(
        ctx,
        row,
        types.get(row.type_key),
        row.recipient_id === null ? undefined : recipients.get(row.recipient_id.toLowerCase()),
        state,
      );
      counts[outcome] += 1;
    } catch {
      // One bad message never stops the batch. Try to put it back for a retry; if even that
      // fails, the row stays `processing` and svc_reclaim_stale_messages picks it up.
      try {
        await finish(ctx, row, { status: "failed", error: "notify_error", blankPayload: false });
      } catch {
        // Reclaimed later.
      }
      counts.failed += 1;
    }
  }
  return ok(result());
};
