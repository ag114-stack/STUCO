// `branch-create` (API Part 2 §9.6; Part 3 §10.4 billing-sync; Appendix A3 billing context;
// Stage F decision C; D27, D31, D65; BP-21, BP-87, BP-88, BP-106, BA-30, ADM-69, F35). POST.
// Owner, or an aal2 `super_admin` / `sales` admin (Stage G, step 4). Second-AI-review item
// (admin callers, billing claims).
//
//   1. requireUser (401). Body: BranchCreateReq (core, 422), parsed before the idempotency layer
//      to pick the caller path (step 4). withIdempotency (required, §9.6): the key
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
//   4. Admin path only (ADM-69, D65, OQ-GAP-60; Part 3 §11.5 "branch-create with admin rights";
//      Stage G): an active `super_admin` / `sales` admin who is not an owner of the business
//      (_shared/business-caller.ts, chosen BEFORE withIdempotency so `mfa_required` / `forbidden`
//      are never stored) calls `svc_add_branch(…, p_as_admin = true)`: the branch starts `active`
//      and `address_verified` (the admin is the BP-07 check), the admin-supplied `google_place_id`
//      is kept (SQL still refuses a place a live branch has: `duplicate_place`; the Edge pre-check
//      of step 1a is skipped), the audit row is the admin's and the owners get
//      `branch.added_by_stuco`. An owner who is also an admin takes the owner path. A caller who
//      is neither an active owner nor an active admin → 403 `not_allowed` there, never stored. After the
//      branch is added, the public pages are revalidated (best effort, `svc_revalidate_tags`).
//   5. BP-106 (P1b flag `location_billing_auto`, default OFF; OQ-SCOPE-24): with the flag on,
//      step 3 runs as above. With it off, `queueManualBranchBilling` (_shared/billing-sync.ts)
//      claims the location for a manual invoice instead: no Stripe call, the branch stays
//      `billing_pending` for the admin queue (ADM-41). Either way, a branch left
//      `billing_pending` is announced on `admin:queue` `billing_pending` after the work is done
//      (D75), unless SQL replayed an earlier branch.
// Response: `{ branch_id, slug, status, billing_pending }` (`status`: `pending` for owners,
// `active` for admins; billing_pending from Appendix A3's billing rules).
// No rate limit is specified (core RATE_LIMITS note); admins count against the admin limit.

import { z } from "zod";
import { BranchCreateReq, BranchCreateRes } from "@stuco/core/schemas/business.ts";
import { Uuid } from "@stuco/core/schemas/shared.ts";
import { requireUser } from "../_shared/auth.ts";
import { queueManualBranchBilling, syncBranchBilling } from "../_shared/billing-sync.ts";
import { businessCallerPath } from "../_shared/business-caller.ts";
import type { RequestContext } from "../_shared/context.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import { isFlagOn } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { broadcast } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { revalidateTags } from "../_shared/revalidate.ts";
import { parseBody } from "../_shared/validate.ts";

export { BranchCreateReq, BranchCreateRes, BranchInput } from "@stuco/core/schemas/business.ts";

export const options = {
  name: "branch-create",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Admin roles that may add a branch for a business (Part 3 §11.5). */
export const BRANCH_ADMIN_ROLES = ["super_admin", "sales"] as const;

const AddBranchResult = z.object({
  branch_id: Uuid,
  slug: z.string(),
  // A client_ref replay returns the branch's current status, which may have moved on since.
  status: z.string(),
  billing_update_required: z.boolean(),
  replayed: z.boolean(),
});

/** Best effort: the branch's public pages (Appendix A2 tags from `svc_revalidate_tags`). */
async function revalidateBranch(ctx: RequestContext, branchId: string): Promise<void> {
  try {
    const tags = await rpc(serviceClient(ctx), "svc_revalidate_tags", { p_entity: "branch", p_id: branchId });
    if (Array.isArray(tags)) await revalidateTags(ctx, tags);
  } catch {
    // Never fails the caller (Appendix A2); pages refresh through ISR within 5 minutes.
  }
}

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
  // Parsed before the idempotency layer to pick the caller path; the body text is cached on the
  // context, so the request hash is the same.
  const body = await parseBody(ctx, BranchCreateReq);
  ctx.log.entityId = body.business_id;
  const { asAdmin } = await businessCallerPath(ctx, user, body.business_id, BRANCH_ADMIN_ROLES);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const clientRef = await sha256Hex(`${user.id}:${requireIdempotencyKey(ctx)}`);

    const { google_place_id: placeId, ...rest } = body.branch;
    // Owner path: a client place id only refuses (step 1a) and is never sent. Admin path: kept.
    if (!asAdmin && placeId !== undefined && (await placeTaken(ctx, placeId))) {
      throw new ApiError("duplicate_place");
    }
    const branch = asAdmin && placeId !== undefined ? { ...rest, google_place_id: placeId } : rest;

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
          p_as_admin: asAdmin,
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

    // BP-106: automatic billing only while the P1b flag is on (header step 5).
    const billing = added.billing_update_required
      ? (await isFlagOn(ctx, "location_billing_auto"))
        ? await syncBranchBilling(ctx, added.branch_id)
        : await queueManualBranchBilling(ctx, added.branch_id)
      : { billing_pending: false };

    if (!added.replayed) {
      if (billing.billing_pending) {
        await broadcast(ctx, "admin:queue", "billing_pending", { branch_id: added.branch_id });
      }
      if (asAdmin) await revalidateBranch(ctx, added.branch_id);
    }

    return ok(
      BranchCreateRes.parse({
        branch_id: added.branch_id,
        slug,
        status: added.status === "active" ? "active" : "pending",
        billing_pending: billing.billing_pending,
      }),
      { status: 201 },
    );
  });
};
