// `admin-city-launch-date` (API Part 3 §10.3 "Launch date moves", §10.4 billing-sync "Launch
// date moved", §10.7, §11.6; founder decisions 2026-12-08 §2.5, §2.10; ADR-019 decision 2).
// PRQ: ADM-31 (launch date changes shift Year 1 and the Guarantee Date), D28 (delayed-launch
// refund flags only; the refund tool BP-105 / ADM-75 is P1b and not built).
//
//   POST /functions/v1/admin-city-launch-date   (Idempotency-Key required)
//   CityLaunchDateReq { city_id, launch_at, reason } → 200 CityLaunchDateRes
//
// In order:
//   1. requireAdmin(ctx, ["super_admin", "sales"]): verified session (401), active
//      `admin_users` row (403 `forbidden`), `aal2` (403 `mfa_required`), role (403
//      `forbidden`), shared admin rate limit 120/min (429).
//   2. withIdempotency (required): a retry never moves anything twice.
//   3. Body: CityLaunchDateReq (422); `ctx.log.entityId = city_id`.
//   4. `admin_set_city_launch_date(p_city, p_launch_at, p_reason)` (0022 §C) through the
//      admin's USER-scoped client, so `private.is_admin` (aal2, table) and `auth.uid()` apply.
//      SQL decides everything (CLAUDE.md rule 1): role (`not_allowed`), reason
//      (`reason_required`), date window now < date ≤ now + 3 years (`validation_failed`),
//      unknown city (`not_found`), city already live or Guarantee checked (`not_allowed`,
//      reason `city_launched`); then, under the city row lock, the Guarantee Date, the
//      dates-only `published_launch_history` entry, every Founding Partner's Year 1, a queued
//      `private.billing_schedule_shifts` row per renewal schedule, the D28 refund flags and the
//      `city.launch_date_set` audit row. The same date again is a safe no-op that re-queues
//      failed schedule moves (`changed: false`).
//   5. The RPC result is validated (zod); any `_broadcasts` it returns are stripped.
//   6. processScheduleShifts(ctx, { cityId, limit: 25, deadline: +20 s }) (_shared/billing-sync.ts,
//      service client): each queued Stripe renewal schedule is moved to start at the new
//      `year1_end_at`. Stripe failures never fail the request: they are counted in
//      `schedules.failed` and retried by the hourly cron-dispatch job `billing_schedule_shift`
//      (5 attempts, then the admin queue). Rows not reached are `schedules.pending`.
//   7. revalidateTags(ctx, ["city:<slug>"]) (Appendix A2; never fails the request).
//   8. Broadcasts after the commit (never on a replay): the RPC's `_broadcasts`, plus
//      `admin:queue` / `fp_refund_flags` `{ city_id, raised }` when refund flags were raised, so
//      the finance queue refreshes. No notification to Founding Partners (OQ-GAP-89: by hand).
//   9. 200 with timestamps as UTC `Z` (the harness normalises them).
//
// The reason is free text: never logged (the log line carries the city id only).

import { z } from "zod";
import { CityLaunchDateReq, type CityLaunchDateRes } from "@stuco/core/schemas/admin.ts";
import { IsoDateTime, Uuid } from "@stuco/core/schemas/shared.ts";
import { requireAdmin } from "../_shared/admin.ts";
import { processScheduleShifts } from "../_shared/billing-sync.ts";
import { rpc } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { type BroadcastMessage, sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { revalidateTags } from "../_shared/revalidate.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "admin-city-launch-date",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Founder §2.10 / Part 3 §11.6: city launch dates are moved by super_admin or sales. */
export const CITY_LAUNCH_DATE_ROLES = ["super_admin", "sales"] as const;

/** Schedules moved straight away; the rest wait for the hourly job. */
export const IMMEDIATE_SHIFT_LIMIT = 25;
/** Time box for the immediate Stripe moves. */
export const IMMEDIATE_SHIFT_BUDGET_MS = 20_000;

const Count = z.number().int().min(0);

/** `admin_set_city_launch_date` result (0022 §C). */
export const LaunchDateResult = z.object({
  changed: z.boolean(),
  city_id: Uuid,
  launch_at: IsoDateTime,
  previous_launch_at: IsoDateTime.nullable(),
  guarantee_deadline: IsoDateTime.nullable(),
  subscriptions_shifted: Count,
  schedule_shifts_queued: Count,
  refund_flags_raised: Count,
  refund_flags_cleared: Count,
  revalidate_tags: z.array(z.string()),
});

export const handler: Handler = async (ctx) => {
  const admin = await requireAdmin(ctx, CITY_LAUNCH_DATE_ROLES);

  return withIdempotency(ctx, { userId: admin.id }, async () => {
    const body = await parseBody(ctx, CityLaunchDateReq);
    ctx.log.entityId = body.city_id;
    const raw = await rpc(admin.client, "admin_set_city_launch_date", {
      p_city: body.city_id,
      p_launch_at: body.launch_at,
      p_reason: body.reason,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = LaunchDateResult.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "admin_set_city_launch_date shape" });
    const moved = parsed.data;

    const shifts = await processScheduleShifts(ctx, {
      cityId: moved.city_id,
      limit: IMMEDIATE_SHIFT_LIMIT,
      deadlineMs: Date.now() + IMMEDIATE_SHIFT_BUDGET_MS,
    });
    const revalidated = await revalidateTags(ctx, moved.revalidate_tags);

    const outgoing: BroadcastMessage[] = [...messages];
    if (moved.refund_flags_raised > 0) {
      outgoing.push({
        topic: "admin:queue",
        event: "fp_refund_flags",
        payload: { city_id: moved.city_id, raised: moved.refund_flags_raised },
        private: true,
      });
    }
    await sendBroadcasts(ctx, outgoing);

    const result: CityLaunchDateRes = {
      city_id: moved.city_id,
      changed: moved.changed,
      launch_at: moved.launch_at,
      previous_launch_at: moved.previous_launch_at,
      guarantee_deadline: moved.guarantee_deadline,
      subscriptions_shifted: moved.subscriptions_shifted,
      schedules: {
        shifted: shifts.shifted,
        failed: shifts.failed,
        skipped: shifts.skipped,
        pending: shifts.listed ? shifts.pending : moved.schedule_shifts_queued,
      },
      refund_flags: { raised: moved.refund_flags_raised, cleared: moved.refund_flags_cleared },
      revalidated,
    };
    return ok(result);
  });
};
