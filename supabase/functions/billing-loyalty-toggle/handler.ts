// `billing-loyalty-toggle` (API Part 3 §10.4; Stage F decision B; D31; BP-100, BA-13). POST.
// Owner only.
//
// Decision B: built for Founding Partner Year 1 only. The Pro branch (Loyalty billed pro rata
// with `always_invoice`) is not reachable before September 2028 and answers 403
// `feature_disabled`.
//   1. requireUser (401). Body: LoyaltyToggleReq (422). withIdempotency (required).
//   2. The live subscription is read with the CALLER's client, so RLS `subscriptions_read`
//      (owner or billing admin, 0012) decides what is visible: a stranger sees nothing and
//      falls through to SQL's `not_allowed`. A Pro subscription (a Stripe subscription id, or
//      plan `pro`) → `feature_disabled`.
//   3. `svc_set_loyalty_state(p_business, p_enabled, p_actor, p_request)` (0021 §12) decides the rest:
//      ownership (`not_allowed`), `not_found`, `plan_required` (switching on needs a paid plan;
//      Free → "Punch cards come with Founding Partner or Loyalty"). Off freezes cards (Reward
//      ready cards honoured for 30 days); on restores cards frozen under 12 months ago. Audit
//      `billing.loyalty_toggled` is written in SQL.
//   4. Founding Partner Year 1 with a renewal schedule: the schedule's Loyalty item is added or
//      removed (renewal price changes; nothing is billed now). Rebuilt from state, so a retry
//      after a Stripe failure completes the edit even though SQL already changed; the Stripe
//      key is derived from this request's Idempotency-Key, so a later opposite switch is never
//      swallowed by Stripe's idempotency cache. Stripe down → 503 / 502 (retry with the same
//      key; billing_phase_sync also rebuilds the items 8 days before renewal, §10.3).
//   5. `price_change`: the renewal price before and after (Pro first + extra × n + Loyalty,
//      less the subscription's discount), effective from year1_end_at; null when nothing
//      changed or there is no Founding Partner subscription. "Changed" is judged from what
//      Stripe held before this call as well as from SQL (Stage F review billing-spec-09): on a
//      retry after a Stripe failure SQL answers `changed: false`, but the schedule still had
//      the old Loyalty state, so the stored response still reports this request's price change.
//      `cards_affected` on such a retry is the original toggle's: since 0021 fn_integ #13
//      svc_set_loyalty_state answers a replay with the latest toggle's `cards_affected` and
//      `replayed: true`, never 0. A replay is recognised by `p_request` (a hash of this
//      request's Idempotency-Key, stored on the audit row) and the actor, so a NEW request for
//      the state Loyalty is already in answers `cards_affected: 0` (Stage F review correctness-2).
// No rate limit is specified (core RATE_LIMITS note).

import { z } from "zod";
import { IsoDateTime, Money, Uuid } from "@stuco/core/schemas/shared.ts";
import { requireUser } from "../_shared/auth.ts";
import {
  PLAN_CURRENCY,
  planPrices,
  planSettings,
  renewalAmountMinor,
  type RenewalState,
  updateRenewalSchedule,
} from "../_shared/billing-sync.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "billing-loyalty-toggle",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export const LoyaltyToggleReq = z.object({ business_id: Uuid, enabled: z.boolean() });

export const LoyaltyToggleRes = z.object({
  loyalty_enabled: z.boolean(),
  cards_affected: z.number().int(),
  price_change: z.object({ from: Money, to: Money, effective_from: IsoDateTime }).nullable(),
});
export type LoyaltyToggleRes = z.output<typeof LoyaltyToggleRes>;

/** The caller-visible live subscription (RLS subscriptions_read). */
const SubscriptionRow = z.object({
  plan: z.enum(["free", "founding_partner", "pro"]),
  stripe_subscription_id: z.string().nullable(),
  stripe_schedule_id: z.string().nullable(),
  extra_locations: z.number().int().min(0),
  discount_pct: z.number().int().min(0).max(100),
  year1_end_at: z.string().nullable(),
});
type SubscriptionRow = z.output<typeof SubscriptionRow>;

/** `svc_set_loyalty_state` result (private.set_loyalty_state, 0021; `replayed` since fn_integ #13). */
const LoyaltyState = z.object({
  loyalty_enabled: z.boolean(),
  changed: z.boolean(),
  cards_affected: z.number().int(),
  replayed: z.boolean(),
});

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, LoyaltyToggleReq);
    ctx.log.entityId = body.business_id;

    const { data, error } = await user.client
      .from("subscriptions")
      .select("plan, stripe_subscription_id, stripe_schedule_id, extra_locations, discount_pct, year1_end_at")
      .eq("business_id", body.business_id)
      .in("status", ["active", "past_due"])
      .limit(1);
    if (error) throw apiErrorFromPostgrest(error);
    const rows = z.array(SubscriptionRow).safeParse(data);
    if (!rows.success) throw new ApiError("internal_error", { cause: "subscriptions shape" });
    const sub: SubscriptionRow | null = rows.data[0] ?? null;
    if (sub !== null && (sub.plan === "pro" || sub.stripe_subscription_id !== null)) {
      throw new ApiError("feature_disabled"); // decision B: Pro branch not built
    }

    // Opaque hash of this request's Idempotency-Key: SQL stores it on the audit row, so only a
    // retry of this same request is answered as a replay (Stage F review correctness-2).
    const requestKey = (await sha256Hex(requireIdempotencyKey(ctx))).slice(0, 40);
    const state = LoyaltyState.safeParse(
      await rpc(serviceClient(ctx), "svc_set_loyalty_state", {
        p_business: body.business_id,
        p_enabled: body.enabled,
        p_actor: user.id,
        p_request: requestKey,
      }),
    );
    if (!state.success) throw new ApiError("internal_error", { cause: "svc_set_loyalty_state shape" });

    const fpYear1 = sub !== null && sub.plan === "founding_partner";
    let stripeBefore: RenewalState | null = null;
    if (fpYear1 && sub.stripe_schedule_id !== null) {
      ({ before: stripeBefore } = await updateRenewalSchedule(
        sub.stripe_schedule_id,
        await planPrices(),
        (current) => ({ ...current, loyalty: state.data.loyalty_enabled }),
        "loyalty-schedule",
        requestKey,
      ));
    }
    const target = state.data.loyalty_enabled;
    const switched = state.data.changed || (stripeBefore !== null && stripeBefore.loyalty !== target);

    let priceChange: LoyaltyToggleRes["price_change"] = null;
    if (fpYear1 && switched && sub.year1_end_at !== null) {
      const settings = await planSettings(ctx);
      const extra = stripeBefore?.extraLocations ?? sub.extra_locations;
      const price = (loyalty: boolean) => ({
        amount_minor: renewalAmountMinor(settings, extra, loyalty, sub.discount_pct),
        currency: PLAN_CURRENCY,
      });
      priceChange = {
        from: price(!target),
        to: price(target),
        effective_from: new Date(sub.year1_end_at).toISOString(),
      };
    }

    return ok(
      LoyaltyToggleRes.parse({
        loyalty_enabled: state.data.loyalty_enabled,
        cards_affected: state.data.cards_affected,
        price_change: priceChange,
      }),
    );
  });
};
