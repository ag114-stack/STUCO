// `branch-create` (API Part 2 §9.6; Part 3 §10.4 billing-sync; Appendix A3 billing context;
// Stage F decision C; D27, D31; BP-21, BP-87, BP-88, BP-106, BA-30, F35). POST. Owner.
//
//   1. requireUser (401). Body: BranchCreateReq (422). withIdempotency (required, §9.6): the key
//      is claimed before the action, so an overlapping same-key retry (the app timing out while
//      billing-sync talks to Stripe) waits for this request and never creates a second branch.
//   1a. A client `google_place_id` is used only to REFUSE (as business-signup, OQ-GAP-72 "client
//      place ids are never trusted"): when a live branch already has it → 409 `duplicate_place`
//      with no business id. It is never sent to SQL (svc_add_branch also drops it), so it
//      cannot make the branch `address_verified`, squat another business's place, or reveal
//      which business holds a place. Every owner-added branch gets the BP-07 admin address check
//      until places-proxy resolves place ids on the server (Stage G).
//   2. `svc_add_branch(p_actor, p_business, p_branch, p_client_ref)` (0021 §20A, fn_integ #14;
//      Stage F review money-01) decides, under
//      a `FOR UPDATE` lock on the business row (so a racing `business-close` is serialised):
//      missing or closed business → `not_found` (checked first, so a closed business's former
//      owner learns nothing more), then ownership (`not_allowed`), the Free plan limit of 1
//      location (`plan_limit_locations`, D27), map location (`location_required`), slug unique
//      per business (`slug_taken`). `p_client_ref` = SHA-256 of `{user id}:{Idempotency-Key}`
//      (never the raw key): a branch already created with it is returned (`replayed: true`,
//      its own slug) instead of inserting another, so a retry that runs the action again (lost
//      store, stale claim after a crash) cannot create or bill a second branch; billing-sync
//      then finds the branch's claim (`already_paid` / `charge_in_progress`) and charges nothing. The branch's
//      city and time zone come from its location on the server (`private.city_for_point`);
//      the client never sends a city and the Edge no longer reads the business first. The
//      branch starts `pending`.
//      Slug: the client's, or one made from the branch name; an automatic slug that is taken
//      is retried with `-2` … `-5` (OQ-GAP-33 server-side retry); a client slug is not.
//   3. Founding Partner or Pro (`billing_update_required`): `syncBranchBilling` (internal
//      billing-sync, _shared/billing-sync.ts) charges the extra location pro rata (FP Year 1)
//      or raises the subscription quantity (Pro). `svc_branch_billing_quote` claims the charge
//      for this one branch under its own locks (fn_integ #9) and answers `none` with `reason:
//      business_closed` if the business closed after step 2, so nothing is billed then. It
//      never throws: if Stripe fails the branch still exists and is flagged `billing_pending`
//      for the admin queue (§10.4). Invoices for the charge carry `stuco_kind = location_change`
//      and are stored with `invoices.kind = 'location_change'`.
// Response: `{ branch_id, slug, status: "pending", billing_pending }` (billing_pending from
// Appendix A3's billing rules).
// Admin rights (ADM-69, Must P1; Part 3 §11.5 "branch-create with admin rights") are not
// supported: svc_add_branch accepts owners only (deferred to Stage G, open-questions §6).
// No rate limit is specified (core RATE_LIMITS note).

import { z } from "zod";
import { LocalTime } from "@stuco/core/schemas/business.ts";
import { Uuid } from "@stuco/core/schemas/shared.ts";
import { requireUser } from "../_shared/auth.ts";
import { syncBranchBilling } from "../_shared/billing-sync.ts";
import type { RequestContext } from "../_shared/context.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "branch-create",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** Part 2 §9.3 BranchInput (hardened: coordinate ranges, day keys, HH:MM times). */
export const BranchInput = z.object({
  name: z.string().trim().min(2).max(60),
  address_line1: z.string().trim().min(1).max(120),
  address_line2: z.string().trim().max(120).optional(),
  town: z.string().trim().min(1).max(60),
  postcode: z.string().trim().min(2).max(12),
  country_code: z
    .string()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .transform((c) => c.toUpperCase()),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  google_place_id: z.string().trim().min(1).max(300).optional(),
  opening_hours: z.partialRecord(z.enum(DAYS), z.array(z.tuple([LocalTime, LocalTime])).max(6)).default({}),
  phone: z.string().trim().max(20).optional(),
});

export const BranchCreateReq = z.object({
  business_id: Uuid,
  branch: BranchInput,
  slug: z.string().regex(SLUG).max(60).optional(),
});

export const BranchCreateRes = z.object({
  branch_id: Uuid,
  slug: z.string(),
  status: z.literal("pending"),
  billing_pending: z.boolean(),
});
export type BranchCreateRes = z.output<typeof BranchCreateRes>;

const AddBranchResult = z.object({
  branch_id: Uuid,
  slug: z.string(),
  billing_update_required: z.boolean(),
  replayed: z.boolean(),
});

const PlaceRows = z.array(z.object({ id: Uuid }));

/** True when a live branch already has this Google place id (service client; header step 1a). */
async function placeTaken(ctx: RequestContext, placeId: string): Promise<boolean> {
  const { data, error } = await serviceClient(ctx)
    .from("branches")
    .select("id")
    .eq("google_place_id", placeId)
    .is("deleted_at", null)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = PlaceRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "branches shape" });
  return rows.data.length > 0;
}

const AUTO_SLUG_ATTEMPTS = 5;

/** A slug from a branch name: ASCII, lower case, hyphenated, at most 60 characters. */
export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/-+$/, "");
  return slug === "" ? "branch" : slug;
}

function isSlugTaken(error: unknown): boolean {
  return error instanceof ApiError && error.code === "slug_taken";
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, BranchCreateReq);
    ctx.log.entityId = body.business_id;
    const clientRef = await sha256Hex(`${user.id}:${requireIdempotencyKey(ctx)}`);

    const { google_place_id: placeId, ...branch } = body.branch;
    if (placeId !== undefined && (await placeTaken(ctx, placeId))) throw new ApiError("duplicate_place");

    const base = body.slug ?? slugify(body.branch.name);
    const candidates =
      body.slug !== undefined
        ? [base]
        : Array.from({ length: AUTO_SLUG_ATTEMPTS }, (_, i) => (i === 0 ? base : `${base}-${i + 1}`));

    let added: z.output<typeof AddBranchResult> | null = null;
    let slug = base;
    for (const candidate of candidates) {
      try {
        const raw = await rpc(serviceClient(ctx), "svc_add_branch", {
          p_actor: user.id,
          p_business: body.business_id,
          p_branch: { ...branch, slug: candidate },
          p_client_ref: clientRef,
        });
        const parsed = AddBranchResult.safeParse(raw);
        if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_add_branch shape" });
        added = parsed.data;
        slug = parsed.data.slug;
        break;
      } catch (thrown) {
        if (isSlugTaken(thrown) && candidate !== candidates[candidates.length - 1]) continue;
        throw thrown;
      }
    }
    if (added === null) throw new ApiError("slug_taken");

    const billing = added.billing_update_required
      ? await syncBranchBilling(ctx, added.branch_id)
      : { billing_pending: false };

    return ok(
      BranchCreateRes.parse({
        branch_id: added.branch_id,
        slug,
        status: "pending",
        billing_pending: billing.billing_pending,
      }),
      { status: 201 },
    );
  });
};
