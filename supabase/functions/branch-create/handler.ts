// `branch-create` (API Part 2 §9.6; Part 3 §10.4 billing-sync; Appendix A3 billing context;
// Stage F decision C; D27, D31; BP-21, BP-87, BP-88, BP-106, BA-30, F35). POST. Owner.
//
//   1. requireUser (401). Body: BranchCreateReq (422). withIdempotency (required, §9.6).
//   2. The business is read with the service client: missing or closed → `not_found` (so a
//      closed business can never gain a branch), and its `home_city_id` becomes the branch's
//      city (the server decides; the client never sends a city).
//   3. `svc_add_branch(p_actor, p_business, p_branch)` (0017 §3) decides: ownership
//      (`not_allowed`), the Free plan limit of 1 location (`plan_limit_locations`, D27), Google
//      place dedupe (`duplicate_place`), map location (`location_required`), slug unique per
//      business (`slug_taken`). The branch starts `pending`.
//      Slug: the client's, or one made from the branch name; an automatic slug that is taken
//      is retried with `-2` … `-5` (OQ-GAP-33 server-side retry); a client slug is not.
//   4. The business is read again: closed in the meantime → `not_found`, and nothing is billed.
//      svc_add_branch (0017:390-406) does not refuse a closed business under its own lock, so
//      the step-2 read is only a fast path and a close racing this request could still add a
//      branch; this second read keeps that branch from ever being charged or reported as
//      created (Stage F review billing-spec-12). The SQL fix (svc_add_branch failing
//      `not_found` for a missing or closed business under FOR UPDATE) has been reported.
//   5. Founding Partner or Pro (`billing_update_required`): `syncBranchBilling` (internal
//      billing-sync, _shared/billing-sync.ts) charges the extra location pro rata (FP Year 1)
//      or raises the subscription quantity (Pro). It never throws: if Stripe fails the branch
//      still exists and is flagged `billing_pending` for the admin queue (§10.4).
// Response: `{ branch_id, slug, status: "pending", billing_pending }` (billing_pending from
// Appendix A3's billing rules).
// Admin rights (ADM-69, Must P1; Part 3 §11.5 "branch-create with admin rights") are not
// supported: svc_add_branch accepts owners only (reported as a DB change).
// No rate limit is specified (core RATE_LIMITS note).

import { z } from "zod";
import { LocalTime } from "@stuco/core/schemas/business.ts";
import { Uuid } from "@stuco/core/schemas/shared.ts";
import { requireUser } from "../_shared/auth.ts";
import { syncBranchBilling } from "../_shared/billing-sync.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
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

const AddBranchResult = z.object({ branch_id: Uuid, billing_update_required: z.boolean() });
const BusinessRow = z.object({ id: Uuid, home_city_id: Uuid.nullable(), deleted_at: z.string().nullable() });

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

async function readBusiness(
  ctx: RequestContext,
  businessId: string,
): Promise<z.output<typeof BusinessRow> | null> {
  const { data, error } = await serviceClient(ctx)
    .from("businesses")
    .select("id, home_city_id, deleted_at")
    .eq("id", businessId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = z.array(BusinessRow).safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "businesses shape" });
  return rows.data[0] ?? null;
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  return withIdempotency(ctx, { userId: user.id }, async () => {
    const body = await parseBody(ctx, BranchCreateReq);
    ctx.log.entityId = body.business_id;

    const business = await readBusiness(ctx, body.business_id);
    if (business === null || business.deleted_at !== null) throw new ApiError("not_found");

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
          p_branch: { ...body.branch, slug: candidate, city_id: business.home_city_id },
        });
        const parsed = AddBranchResult.safeParse(raw);
        if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_add_branch shape" });
        added = parsed.data;
        slug = candidate;
        break;
      } catch (thrown) {
        if (isSlugTaken(thrown) && candidate !== candidates[candidates.length - 1]) continue;
        throw thrown;
      }
    }
    if (added === null) throw new ApiError("slug_taken");

    const after = await readBusiness(ctx, body.business_id);
    if (after === null || after.deleted_at !== null) throw new ApiError("not_found");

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
