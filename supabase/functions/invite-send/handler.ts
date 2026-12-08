// `invite-send` (API Part 2 §9.5; Bath Lite Flow 14 "Claim invite"; Stage F decision A:
// "invite-send (claim_business kind only, admin)"). PRQ: BP-13, ADM-26, ADM-27.
//
// POST, signed-in admin. Only `kind: "claim_business"` is built: it is how the founder hands a
// prepared profile to its real owner, and how an expired 14-day claim is re-sent. The other
// kinds are valid in the spec but LATER in Bath Lite, so they answer 403 `feature_disabled`
// (§1.12) before any admin check: `manager` (managers arrive after launch, Flow 19),
// `owner_handover` (acting owners are LATER, Flow 13) and `join_brand` (Flow 13 C; SQL models it
// as a separate request, OQ-GAP-35).
//
// Order:
//   1. requireUser (401).
//   2. `kind` read first; anything but `claim_business` → 403 `feature_disabled`.
//   3. requireAdmin(ctx, ["super_admin", "sales"]) (§9.5 Permission row): active
//      `admin_users` row (403 `forbidden`), `aal2` (403 `mfa_required`, Stage F security
//      correction 3.1 — `svc_create_invite` trusts `private.actor_is_admin`, which leaves MFA to
//      us), role, and the shared admin limit (120 per minute).
//   4. Full validation (422).
//   5. 20 per hour per business (RATE_LIMITS["invite-send"], subject = business_id), counted
//      inside withIdempotency (step 7) after a replay miss, so a retry never costs quota.
//   6. For `channel: "whatsapp_link"` the base URL (`WEB_URL`) is resolved now, before any side
//      effect: a missing or malformed value fails closed with a 500 instead of creating an
//      invite whose raw token could then never be returned.
//   7. withIdempotency → business must exist and not be deleted (404 `not_found`; otherwise the
//      foreign key would surface as a 500), and must not already have an accepted, not removed
//      owner (422 `already_claimed`, the code `svc_accept_invite` would raise only when the
//      owner clicked the link; a claim invite is for a profile STUCO prepared, Flow 14)
//      → `public.svc_create_invite` (0021 §20A, re-created from 0017),
//      which re-checks the admin role, revokes any open claim invite for the same email (a
//      re-send, not a 409 `conflict`), stores only the token's SHA-256 and enqueues the
//      essential `team.invite` email through `private.enqueue` — never Resend from here. Since
//      0021 (fn_integ #1) that payload carries the raw token, so `notify` renders the claim link
//      `{WEB_URL}/business/claim/{token}` in the email; the payload is blanked once the message is
//      final (notify and `svc_finish_message`), so only the hash stays in the database.
// Response 201 `{ invite_id, expires_at, link }`. `link` is set only for `channel:
// "whatsapp_link"`: `{WEB_URL}/business/claim/{token}` (web.md route `/business/claim/[token]`).
// The raw token is never stored by the idempotency layer (the stored response has `link: null`),
// so a replay returns `link: null` with `meta.replayed = true`: send a new invite to get a new
// link (it revokes the old one). Tokens are never logged.

import { z } from "zod";
import { requireAdmin } from "../_shared/admin.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { webUrl } from "../_shared/env.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok, type Ok } from "../_shared/result.ts";
import { parseBody, validate } from "../_shared/validate.ts";

export const options = {
  name: "invite-send",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** The four kinds of Part 2 §9.5; only `claim_business` is enabled in Bath Lite. */
export const INVITE_KINDS = ["manager", "owner_handover", "join_brand", "claim_business"] as const;
const InviteKind = z.object({ kind: z.enum(INVITE_KINDS) });

export const ClaimInviteReq = z.object({
  kind: z.literal("claim_business"),
  business_id: z.uuid(),
  email: z
    .email()
    .max(254)
    .transform((e) => e.trim().toLowerCase()),
  channel: z.enum(["email", "whatsapp_link"]),
});

export const InviteSendRes = z.object({
  invite_id: z.uuid(),
  expires_at: z.string(),
  link: z.url().nullable(),
});
export type InviteSendRes = z.output<typeof InviteSendRes>;

/** `svc_create_invite` result (0021 §20A). */
const SvcInviteResult = z.object({
  invite_id: z.uuid(),
  token: z.string().regex(/^[0-9a-f]{32,128}$/),
  expires_at: z.string(),
});

const BusinessRows = z.array(z.object({ id: z.uuid(), deleted_at: z.string().nullable().optional() }));
const OwnerRows = z.array(
  z.object({
    role: z.string(),
    removed_at: z.string().nullable().optional(),
    accepted_at: z.string().nullable().optional(),
  }),
);

/** 404 unless the business exists and is live; 422 `already_claimed` when it has an owner. */
async function requireUnclaimedBusiness(ctx: RequestContext, businessId: string): Promise<void> {
  const svc = serviceClient(ctx);
  const { data, error } = await svc.from("businesses").select("id, deleted_at").eq("id", businessId).limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = BusinessRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "businesses shape" });
  const row = rows.data[0];
  if (row === undefined || (row.deleted_at ?? null) !== null) throw new ApiError("not_found");

  const owners = await svc
    .from("team_members")
    .select("role, removed_at, accepted_at")
    .eq("business_id", businessId)
    .eq("role", "owner")
    .is("removed_at", null)
    .not("accepted_at", "is", null)
    .limit(1);
  if (owners.error) throw apiErrorFromPostgrest(owners.error);
  const parsed = OwnerRows.safeParse(owners.data);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "team_members shape" });
  const claimed = parsed.data.some(
    (r) => r.role === "owner" && (r.removed_at ?? null) === null && (r.accepted_at ?? null) !== null,
  );
  if (claimed) throw new ApiError("already_claimed");
}

/** The claim link for a raw token (web.md `/business/claim/[token]`); `base` is `webUrl()`. */
export function claimLink(token: string, base: string = webUrl()): string {
  return `${base}/business/claim/${token}`;
}

export const handler: Handler = async (ctx) => {
  await requireUser(ctx);
  const raw = await parseBody(ctx, z.unknown());
  const { kind } = validate(InviteKind, raw);
  if (kind !== "claim_business") throw new ApiError("feature_disabled");

  const admin = await requireAdmin(ctx, ["super_admin", "sales"]);
  const body = validate(ClaimInviteReq, raw);
  ctx.log.entityId = body.business_id;
  const linkBase = body.channel === "whatsapp_link" ? webUrl() : null; // fail closed before writing

  const captured: { token?: string } = {};
  const result = await withIdempotency(ctx, { userId: admin.id }, async () => {
    await enforceRateLimit(ctx, "invite-send", body.business_id);
    await requireUnclaimedBusiness(ctx, body.business_id);
    const created = SvcInviteResult.safeParse(
      await rpc(serviceClient(ctx), "svc_create_invite", {
        p_actor: admin.id,
        p_kind: "claim_business",
        p_business: body.business_id,
        p_email: body.email,
        p_branch_ids: [],
        p_days: null,
      }),
    );
    if (!created.success) throw new ApiError("internal_error", { cause: "svc_create_invite shape" });
    captured.token = created.data.token;
    const stored: InviteSendRes = {
      invite_id: created.data.invite_id,
      expires_at: created.data.expires_at,
      link: null,
    };
    return ok(stored, { status: 201 });
  });

  const token = captured.token;
  if (result.replayed || token === undefined || linkBase === null) return result;
  const data = InviteSendRes.parse(result.data);
  const withLink: Ok<InviteSendRes> = { ...result, data: { ...data, link: claimLink(token, linkBase) } };
  return withLink;
};
