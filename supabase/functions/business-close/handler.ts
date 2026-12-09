// `business-close` (API Appendix A5; D30, D31; BP-23; Stage F security corrections 3.1, 5.2;
// Stage F review billing-spec-02/03/05/08, billing-security-1).
// POST. Owner with re-authentication, or an admin (super_admin, support) on an aal2 session.
//
//   1. requireUser (401). Body: BusinessCloseReq (422).
//   2. Caller checks, all BEFORE the idempotency layer so a refusal is never stored and the
//      caller can retry the same action (same Idempotency-Key) once it has stepped up:
//      - an active super_admin / support admin goes through requireAdmin (aal2, else 403
//        `mfa_required`; admin rate limit), because svc_close_business accepts those admins
//        and leaves two-step login to the Edge layer (0017:41-46);
//      - everyone else (the owner path) must send `reauth_token`, a fresh sign-in under
//        5 minutes old, checked exactly as account-delete does (_shared/reauth.ts; Appendix A5
//        "Owner only, with re-authentication"). Missing or stale → 403 `reauth_required`
//        (D74, ADR-019 §5). Closing is irreversible (offers end, punch cards expire with no grace,
//        the lifetime discount ends for good, billing is cancelled), so a stolen or long-lived
//        session alone must not be enough. The token is part of the hashed body, so a retry
//        with the same key sends the same token; once it is over 5 minutes old the app signs in
//        again and retries with a NEW key: SQL replays the close and the clean-up finishes.
//   3. withIdempotency (required).
//   4. The business is read with the service client: missing → `not_found`. `confirm_name` must
//      match its display name (trimmed, whitespace collapsed, case-insensitive) →
//      `confirmation_mismatch` (display names are public on brand pages, so nothing leaks).
//   5. `svc_close_business(p_actor, p_business)` (0021 §15) runs the one transaction: ownership
//      (`not_allowed`), offers / events / templates ended, staff devices revoked, punch cards
//      expired (no grace), `deleted_at` set, the 30% discount zeroed for good (D30). Since 0021
//      fn_integ #10 it also queues the essential `business.closed` email to every owner and
//      manager (sent by `notify`) and broadcasts `business_closed` on `biz:{id}`, in the same
//      transaction (Appendix A5 side effects).
//      An already closed business is a replay, not `already_closed` (Stage F synthesis: keep
//      the SQL replay, CLAUDE.md rule 2).
//   6. Clean-up outside the transaction:
//      - every revoked staff device is signed out at once (`cleanUpStaffDeviceUsers`,
//        _shared/staff-devices.ts) with `svc_sign_out_all(auth user)`
//        (0021 §20A, fn_integ #17: every session and refresh token deleted in SQL, so the
//        device is out even while the Auth API is down), then its anonymous auth user is
//        deleted (Auth admin API; a user already gone counts as done; deleting one also
//        removes its staff_devices row);
//      - every live Stripe subscription and FP renewal schedule is cancelled with no refund and
//        no proration, keys `close-sub:{id}` / `close-sched:{id}` (§A5 "Then cancels the Stripe
//        subscription or schedule"). One already ended at Stripe is skipped.
//      On a replay the ids are re-read from the tables (live subscriptions; staff devices whose
//      auth users still exist), so a retry after a failed clean-up finishes it.
//      Any clean-up failure → 503 / 502 (never stored), so the client's retry with the same key
//      replays the SQL step and completes the clean-up.
// Response: `{ closed_at, offers_ended, devices_revoked, cards_expired, billing_cancelled }`;
// the counts are 0 on a replay. `billing_cancelled` is true only when this call actually
// cancelled at least one Stripe subscription or schedule (one Stripe reports as already ended
// does not count).
// Revalidation (Appendix A2, A5; Stage G): straight after the SQL step of a FIRST close (not an
// SQL replay), the tags from `svc_revalidate_tags('business', id)` (brand, every branch, their
// cities) are sent with _shared/revalidate.ts. Best effort: it never fails the close.
// No rate limit is specified (core RATE_LIMITS note).

import { z } from "zod";
import { IsoDateTime, Uuid } from "@stuco/core/schemas/shared.ts";
import { adminRoleOf, requireAdmin } from "../_shared/admin.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest, isServerError, toApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ReauthToken, requireFreshReauth } from "../_shared/reauth.ts";
import { ok } from "../_shared/result.ts";
import { revalidateTags } from "../_shared/revalidate.ts";
import { cleanUpStaffDeviceUsers } from "../_shared/staff-devices.ts";
import { stripeCall, stripeRequestOptions } from "../_shared/stripe.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "business-close",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const BusinessCloseReq = z.object({
  business_id: Uuid,
  confirm_name: z.string().max(200),
  /** Owner path: the access token of a sign-in under 5 minutes old (_shared/reauth.ts). Admins omit it. */
  reauth_token: ReauthToken.optional(),
});

export const BusinessCloseRes = z.object({
  closed_at: IsoDateTime,
  offers_ended: z.number().int(),
  devices_revoked: z.number().int(),
  cards_expired: z.number().int(),
  billing_cancelled: z.boolean(),
});
export type BusinessCloseRes = z.output<typeof BusinessCloseRes>;

/** `svc_close_business` result (0021 §15). */
export const CloseResult = z.object({
  replayed: z.boolean(),
  business_id: Uuid,
  offers_ended: z.number().int().optional(),
  cards_expired: z.number().int().optional(),
  device_auth_user_ids: z.array(Uuid.nullable()),
  stripe_subscription_ids: z.array(z.string()),
  stripe_schedule_ids: z.array(z.string()),
});

const BusinessRow = z.object({ display_name: z.string(), deleted_at: z.string().nullable() });
const SubscriptionIds = z.object({
  stripe_subscription_id: z.string().nullable(),
  stripe_schedule_id: z.string().nullable(),
});
/** auth_user_id is null once the device's auth user was deleted (0022 RF-S7 keeps the row). */
const DeviceRow = z.object({ auth_user_id: Uuid.nullable() });

const CLOSING_ADMIN_ROLES = ["super_admin", "support"] as const;
const STRIPE_ID = /^[A-Za-z0-9_]{1,100}$/;

/** Name comparison for `confirm_name`: NFKC, trimmed, whitespace collapsed, case-insensitive. */
export function sameName(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-GB");
  return norm(a) !== "" && norm(a) === norm(b);
}

async function readBusiness(ctx: RequestContext, id: string): Promise<z.output<typeof BusinessRow> | null> {
  const { data, error } = await serviceClient(ctx)
    .from("businesses")
    .select("display_name, deleted_at")
    .eq("id", id)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = z.array(BusinessRow).safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "businesses shape" });
  return rows.data[0] ?? null;
}

/** Replay: what is still left to clean up, from the tables. */
async function leftovers(
  ctx: RequestContext,
  businessId: string,
): Promise<{ devices: string[]; subscriptions: string[]; schedules: string[] }> {
  const client = serviceClient(ctx);
  const [subs, devices] = await Promise.all([
    client
      .from("subscriptions")
      .select("stripe_subscription_id, stripe_schedule_id")
      .eq("business_id", businessId)
      .in("status", ["active", "past_due"]),
    client.from("staff_devices").select("auth_user_id").eq("business_id", businessId),
  ]);
  if (subs.error) throw apiErrorFromPostgrest(subs.error);
  if (devices.error) throw apiErrorFromPostgrest(devices.error);
  const subRows = z.array(SubscriptionIds).safeParse(subs.data);
  const deviceRows = z.array(DeviceRow).safeParse(devices.data);
  if (!subRows.success || !deviceRows.success)
    throw new ApiError("internal_error", { cause: "leftovers shape" });
  return {
    devices: deviceRows.data.flatMap((d) => (d.auth_user_id === null ? [] : [d.auth_user_id])),
    subscriptions: subRows.data.flatMap((s) => (s.stripe_subscription_id ? [s.stripe_subscription_id] : [])),
    schedules: subRows.data.flatMap((s) => (s.stripe_schedule_id ? [s.stripe_schedule_id] : [])),
  };
}

const ENDED_SUBSCRIPTION = new Set(["canceled", "incomplete_expired"]);
const ENDED_SCHEDULE = new Set(["canceled", "completed", "released"]);

/**
 * Revalidates the closed business's public pages: tags from `svc_revalidate_tags('business', id)`
 * (0022 §D: `business:{slug}`, every branch, their cities), sent by revalidateTags. Never fails
 * the close (Appendix A2 "Never fails the caller"; ISR refreshes within 5 minutes anyway).
 */
async function revalidateClosedBusiness(ctx: RequestContext, businessId: string): Promise<void> {
  try {
    const tags = z
      .array(z.string())
      .parse(
        await rpc(serviceClient(ctx), "svc_revalidate_tags", { p_entity: "business", p_id: businessId }),
      );
    await revalidateTags(ctx, tags);
  } catch {
    // Best effort, see above.
  }
}

/** Cancels a live subscription; false when Stripe says it had already ended. */
async function cancelSubscription(id: string): Promise<boolean> {
  if (!STRIPE_ID.test(id)) throw new ApiError("internal_error", { cause: "stripe subscription id" });
  const subscription = await stripeCall((stripe) => stripe.subscriptions.retrieve(id));
  if (ENDED_SUBSCRIPTION.has(subscription.status)) return false;
  await stripeCall((stripe) =>
    stripe.subscriptions.cancel(
      id,
      { invoice_now: false, prorate: false },
      stripeRequestOptions("close-sub", id),
    ),
  );
  return true;
}

/** Cancels a live schedule; false when Stripe says it had already ended. */
async function cancelSchedule(id: string): Promise<boolean> {
  if (!STRIPE_ID.test(id)) throw new ApiError("internal_error", { cause: "stripe schedule id" });
  const schedule = await stripeCall((stripe) => stripe.subscriptionSchedules.retrieve(id));
  if (ENDED_SCHEDULE.has(schedule.status)) return false;
  await stripeCall((stripe) =>
    stripe.subscriptionSchedules.cancel(
      id,
      { invoice_now: false, prorate: false },
      stripeRequestOptions("close-sched", id),
    ),
  );
  return true;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  const body = await parseBody(ctx, BusinessCloseReq);
  ctx.log.entityId = body.business_id;

  // Caller checks before the idempotency layer: refusals are not stored (module comment, step 2).
  const role = await adminRoleOf(ctx, user.id);
  if (role !== null && (CLOSING_ADMIN_ROLES as readonly string[]).includes(role)) {
    await requireAdmin(ctx, CLOSING_ADMIN_ROLES);
  } else {
    await requireFreshReauth(ctx, user.id, body.reauth_token);
  }

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const business = await readBusiness(ctx, body.business_id);
    if (business === null) throw new ApiError("not_found");
    if (!sameName(body.confirm_name, business.display_name)) throw new ApiError("confirmation_mismatch");

    const parsed = CloseResult.safeParse(
      await rpc(serviceClient(ctx), "svc_close_business", { p_actor: user.id, p_business: body.business_id }),
    );
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_close_business shape" });
    const closed = parsed.data;

    // Public pages (brand, branches, cities) refresh at once on the first close only (Appendix A2).
    if (!closed.replayed) await revalidateClosedBusiness(ctx, body.business_id);

    const firstRunDevices = closed.device_auth_user_ids.filter((id): id is string => id !== null);
    const work = closed.replayed
      ? await leftovers(ctx, body.business_id)
      : {
          devices: firstRunDevices,
          subscriptions: closed.stripe_subscription_ids,
          schedules: closed.stripe_schedule_ids,
        };

    // Attempt everything, then report the first failure, so one outage does not leave the
    // other clean-ups undone.
    const failures: unknown[] = [];
    let cancelled = 0;
    const count = (done: boolean) => {
      if (done) cancelled += 1;
    };
    // Staff devices: SQL sign-out, then the auth user deleted (_shared/staff-devices.ts, R21).
    failures.push(...(await cleanUpStaffDeviceUsers(ctx, work.devices)));
    for (const id of work.subscriptions) {
      await cancelSubscription(id).then(count, (e: unknown) => failures.push(e));
    }
    for (const id of work.schedules) {
      await cancelSchedule(id).then(count, (e: unknown) => failures.push(e));
    }
    if (failures.length > 0) {
      const error = toApiError(failures[0]);
      throw isServerError(error) ? error : new ApiError("internal_error", { cause: error.code });
    }

    const after = await readBusiness(ctx, body.business_id);
    const closedAt = after?.deleted_at ?? business.deleted_at ?? new Date().toISOString();
    return ok(
      BusinessCloseRes.parse({
        closed_at: new Date(closedAt).toISOString(),
        offers_ended: closed.offers_ended ?? 0,
        devices_revoked: closed.replayed ? 0 : firstRunDevices.length,
        cards_expired: closed.cards_expired ?? 0,
        billing_cancelled: cancelled > 0,
      }),
    );
  });
};
