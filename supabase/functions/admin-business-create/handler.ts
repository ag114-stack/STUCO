// `admin-business-create` (API Appendix A6 `admin-business-create`; Part 3 §11.5; Bath Lite
// Flow 14 "Claim invite"; D64; ADM-26, ADM-27). Stage G (0022). Second-AI-review item (admin
// caller, claim invites).
//
// POST, aal2 admin (`super_admin`, `sales`). Creates a business profile for its owner to claim:
// business (`owner_confirmed = false`, `pending`, or `approved` with `pre_approve`), 1–50
// branches, up to 5 offers, and optionally a 14-day claim invite by email or as a WhatsApp link.
// No owner is attached until the claim is accepted.
//
// Server steps, in order:
//   1. requireAdmin(ctx, ["super_admin", "sales"]): session (401), active admin row (403
//      `forbidden`), aal2 (403 `mfa_required`), role, shared admin limit (120 per minute). These
//      refusals happen before the idempotency layer and are never stored.
//   2. Validate the body (core AdminBusinessCreateReq; 422). `claim.email` is required when an
//      email claim is sent; a WhatsApp link may go without one (D64).
//   3. For a WhatsApp claim the web origin (`WEB_URL`) is resolved now, before anything is
//      written: a missing or malformed value fails closed (500) instead of creating an invite
//      whose link could never be shown.
//   4. withIdempotency (key required): a same-key retry returns the stored result with
//      meta.replayed (and `claim_link: null`).
//   5. `svc_admin_create_business(…, p_client_ref)` (0022) re-checks the admin
//      (`private.actor_is_admin`), validates every field at once (one `validation_failed` with
//      `details.fields`, e.g. `business.display_name`, `offers.0.title`), picks the slug itself
//      (so `slug_reserved` never reaches the admin), takes each branch's city from its location,
//      re-raises a branch error with `details.branch_index` (e.g. 409 `duplicate_place`), sets
//      each offer to `pending_review` (complete, with an image, within the Free plan's one-live
//      limit) or `draft`, and creates the claim invite through `svc_create_invite`.
//      `p_client_ref` = SHA-256 of `{admin id}:{Idempotency-Key}` (never the raw key): a retry
//      after a lost store returns the same business (`replayed: true`, no token).
//   6. The raw claim token never enters the 48 h store: the stored response has
//      `claim_link: null`; only the first response gets `{WEB_URL}/business/claim/{token}`, and
//      only for `whatsapp_link` (an email claim is sent by `notify`). Tokens are never logged.
//   7. Only for a business created now: `admin:queue` `queue_changed` when offers went to
//      review, and, with `pre_approve`, the public pages are revalidated
//      (`svc_revalidate_tags('business', id)` → revalidate-web; best effort).
// Logging: the entity id is the new business id; emails, names and the token are never logged.

import { z } from "zod";
import { CONTENT_STATUS_VALUES } from "@stuco/core/domain/enums.ts";
import { AdminBusinessCreateReq, AdminBusinessCreateRes } from "@stuco/core/schemas/business.ts";
import { requireAdmin } from "../_shared/admin.ts";
import type { RequestContext } from "../_shared/context.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { webUrl } from "../_shared/env.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { sendBroadcasts, takeBroadcasts, type BroadcastMessage } from "../_shared/realtime.ts";
import { ok, type Ok } from "../_shared/result.ts";
import { revalidateTags } from "../_shared/revalidate.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "admin-business-create",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Roles row of Appendix A6. */
export const CREATE_ADMIN_ROLES = ["super_admin", "sales"] as const;

/** `svc_admin_create_business` result (0022 business-team BT7). */
const SqlCreate = z.object({
  business_id: z.uuid(),
  slug: z.string(),
  branch_ids: z.array(z.uuid()),
  offers: z.array(z.object({ offer_id: z.uuid(), status: z.enum(CONTENT_STATUS_VALUES) })),
  claim: z
    .object({
      invite_id: z.uuid(),
      token: z.string().regex(/^[0-9a-f]{32,128}$/),
      expires_at: z.string(),
      channel: z.enum(["email", "whatsapp_link"]),
    })
    .nullable(),
  replayed: z.boolean(),
});

type CreateRes = z.output<typeof AdminBusinessCreateRes>;

/** Best effort: the business's public pages (Appendix A2 tags from `svc_revalidate_tags`). */
async function revalidateBusiness(ctx: RequestContext, businessId: string): Promise<void> {
  try {
    const tags = await rpc(serviceClient(ctx), "svc_revalidate_tags", {
      p_entity: "business",
      p_id: businessId,
    });
    if (Array.isArray(tags)) await revalidateTags(ctx, tags);
  } catch {
    // Never fails the caller (Appendix A2); pages refresh through ISR within 5 minutes.
  }
}

export const handler: Handler = async (ctx) => {
  const admin = await requireAdmin(ctx, CREATE_ADMIN_ROLES);
  const body = await parseBody(ctx, AdminBusinessCreateReq);
  const whatsapp = body.claim.send && body.claim.channel === "whatsapp_link";
  const linkBase = whatsapp ? webUrl() : null; // fail closed before writing (step 3)

  const captured: { token?: string } = {};
  const result = await withIdempotency(ctx, { userId: admin.id }, async () => {
    const clientRef = await sha256Hex(`${admin.id}:${requireIdempotencyKey(ctx)}`);
    const raw = await rpc(serviceClient(ctx), "svc_admin_create_business", {
      p_actor: admin.id,
      p_business: body.business,
      p_branches: body.branches,
      p_offers: body.offers,
      p_claim: body.claim.send
        ? {
            send: true,
            channel: body.claim.channel,
            ...(body.claim.email === undefined ? {} : { email: body.claim.email }),
          }
        : { send: false },
      p_pre_approve: body.pre_approve,
      p_reason: body.reason ?? null,
      p_client_ref: clientRef,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = SqlCreate.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_admin_create_business shape" });
    const created = parsed.data;
    ctx.log.entityId = created.business_id;
    if (created.claim !== null && created.claim.channel === "whatsapp_link")
      captured.token = created.claim.token;

    if (!created.replayed) {
      const own: BroadcastMessage[] = created.offers.some((o) => o.status === "pending_review")
        ? [
            {
              topic: "admin:queue",
              event: "queue_changed",
              payload: { entity: "business", id: created.business_id },
              private: true,
            },
          ]
        : [];
      await sendBroadcasts(ctx, [...messages, ...own]);
      if (body.pre_approve) await revalidateBusiness(ctx, created.business_id);
    }

    const stored: CreateRes = AdminBusinessCreateRes.parse({
      business_id: created.business_id,
      slug: created.slug,
      branch_ids: created.branch_ids,
      offer_ids: created.offers.map((o) => o.offer_id),
      offers: created.offers,
      claim_link: null,
    });
    return ok(stored, { status: 201 });
  });

  const token = captured.token;
  if (result.replayed || token === undefined || linkBase === null) return result;
  const data = AdminBusinessCreateRes.parse(result.data);
  const withLink: Ok<CreateRes> = {
    ...result,
    data: { ...data, claim_link: `${linkBase}/business/claim/${token}` },
  };
  return withLink;
};
