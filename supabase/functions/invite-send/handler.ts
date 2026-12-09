// `invite-send` (API Part 2 §9.5 "Invites"; Bath Lite Flow 14 "Claim invite" and Flow 19
// "Managers"; D63, D64; founder decisions 2026-12-08 §1). PRQ: BP-13, BP-25, ADM-26, ADM-27.
// Second-AI-review item (invites, team membership).
//
// POST. Two kinds are built (Stage G, 0022):
//   - `manager` (IN, D63): an owner invites a manager for all branches or for chosen branches.
//     No admin check. The caller must be an active owner, checked from `team_members` before the
//     idempotency layer and the rate limit (and again by `svc_create_invite`).
//   - `claim_business` (ADM-26): an aal2 `super_admin` / `sales` admin hands a prepared profile
//     to its real owner, by email or as a link the admin sends by WhatsApp (D64). Re-sending
//     revokes every open claim invite of the business (one claimable link at a time).
// `owner_handover` and `join_brand` stay P1b: 403 `feature_disabled` (§1.12), before anything else.
//
// Server steps, in order:
//   1. requireUser (401). An anonymous session (a staff device) → 403 `forbidden`.
//   2. `kind` read first: an unknown kind → 422; a P1b kind → 403 `feature_disabled`.
//   3. `claim_business` → requireAdmin(ctx, ["super_admin", "sales"]) (§9.5 Permission row):
//      active admin row (403 `forbidden`), aal2 (403 `mfa_required`; `svc_create_invite` trusts
//      `private.actor_is_admin`, which leaves MFA to us), role, shared admin limit. `manager` → no
//      admin check; after validation (step 4) the caller must be an active owner of the business
//      (service read of `team_members`, _shared/business-caller.ts) → otherwise 403
//      `not_allowed`, so a stranger (business ids are public) or a manager cannot use up the
//      shared 20/h quota at step 6 and block the owners' and sales' invites (Stage G review,
//      auth #1). SQL re-checks ownership. These refusals are never stored.
//   4. Full validation (core ManagerInviteReq / ClaimInviteReq; 422): a manager needs
//      `all_branches` or at least one branch; an email claim needs an email; a WhatsApp claim
//      may go without one.
//   5. For a WhatsApp claim the web origin (`WEB_URL`) is resolved now, before any side effect:
//      a missing or malformed value fails closed with a 500 instead of creating an invite whose
//      raw token could then never be returned.
//   6. withIdempotency → 20 per hour per business (RATE_LIMITS["invite-send"], subject =
//      business_id), counted after a replay miss so a retry never costs quota
//      → `svc_create_invite(p_actor, p_kind, p_business, p_email, p_branch_ids, p_days, p_channel)`
//      (0022) decides under a business lock: missing or closed business → `not_found`;
//      `not_allowed` (manager: not an owner; claim: not an admin); `already_claimed` (409, the
//      business has an accepted owner); `already_member` (409, the invitee is already on the
//      team); `mismatched_business` (a branch that is not a live branch of the business);
//      `invalid_kind`; `validation_failed` (channel / email / days). It stores only the token's
//      SHA-256, audits `invite.create` without the email, and queues the essential `team.invite`
//      email through `private.enqueue` for the email channel only — never Resend from here.
//      `p_branch_ids` is `[]` for all branches. The 14-day (claim) / 7-day (manager) expiry is
//      SQL's (`p_days` null).
// Response 201 `{ invite_id, expires_at, link }`. `link` is set only for `channel:
// "whatsapp_link"`: `{WEB_URL}/business/claim/{token}` (web.md route `/business/claim/[token]`).
// The raw token is never stored by the idempotency layer (the stored response has `link: null`),
// so a replay returns `link: null` with `meta.replayed = true`: send a new invite to get a new
// link (it revokes the old one). Tokens and emails are never logged.
// BP-79 permission switches stay P1b: any `permissions` object is stripped by the schema.

import { z } from "zod";
import {
  ClaimInviteReq,
  INVITE_KIND_VALUES,
  InviteSendRes,
  ManagerInviteReq,
} from "@stuco/core/schemas/business.ts";
import { requireAdmin } from "../_shared/admin.ts";
import { requireUser } from "../_shared/auth.ts";
import { isActiveOwner } from "../_shared/business-caller.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { webUrl } from "../_shared/env.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok, type Ok } from "../_shared/result.ts";
import { parseBody, validate } from "../_shared/validate.ts";

export { ClaimInviteReq, InviteSendRes, ManagerInviteReq } from "@stuco/core/schemas/business.ts";

export const options = {
  name: "invite-send",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** The four kinds of Part 2 §9.5. */
export const INVITE_KINDS = INVITE_KIND_VALUES;
/** Kinds that are P1b in Bath Lite (403 `feature_disabled`). */
export const P1B_INVITE_KINDS: readonly string[] = ["owner_handover", "join_brand"];
const InviteKind = z.object({ kind: z.enum(INVITE_KINDS) });

type InviteSendData = z.output<typeof InviteSendRes>;

/** `svc_create_invite` result (0022 business-team BT4). */
const SvcInviteResult = z.object({
  invite_id: z.uuid(),
  token: z.string().regex(/^[0-9a-f]{32,128}$/),
  expires_at: z.string(),
  channel: z.enum(["email", "whatsapp_link"]).optional(),
});

/** The claim link for a raw token (web.md `/business/claim/[token]`); `base` is `webUrl()`. */
export function claimLink(token: string, base: string = webUrl()): string {
  return `${base}/business/claim/${token}`;
}

interface InviteCall {
  readonly kind: "manager" | "claim_business";
  readonly businessId: string;
  readonly email: string | null;
  readonly branchIds: readonly string[];
  readonly channel: "email" | "whatsapp_link";
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");
  const raw = await parseBody(ctx, z.unknown());
  const { kind } = validate(InviteKind, raw);
  if (P1B_INVITE_KINDS.includes(kind)) throw new ApiError("feature_disabled");

  let invite: InviteCall;
  if (kind === "claim_business") {
    await requireAdmin(ctx, ["super_admin", "sales"]);
    const body = validate(ClaimInviteReq, raw);
    invite = {
      kind,
      businessId: body.business_id,
      email: body.email ?? null,
      branchIds: [],
      channel: body.channel,
    };
  } else {
    const body = validate(ManagerInviteReq, raw);
    if (!(await isActiveOwner(ctx, user.id, body.business_id))) throw new ApiError("not_allowed");
    invite = {
      kind: "manager",
      businessId: body.business_id,
      email: body.email,
      branchIds: body.all_branches ? [] : body.branch_ids,
      channel: "email",
    };
  }
  ctx.log.entityId = invite.businessId;
  const linkBase = invite.channel === "whatsapp_link" ? webUrl() : null; // fail closed before writing

  const captured: { token?: string } = {};
  const result = await withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "invite-send", invite.businessId);
    const created = SvcInviteResult.safeParse(
      await rpc(serviceClient(ctx), "svc_create_invite", {
        p_actor: user.id,
        p_kind: invite.kind,
        p_business: invite.businessId,
        p_email: invite.email,
        p_branch_ids: invite.branchIds,
        p_days: null,
        p_channel: invite.channel,
      }),
    );
    if (!created.success) throw new ApiError("internal_error", { cause: "svc_create_invite shape" });
    captured.token = created.data.token;
    const stored: InviteSendData = InviteSendRes.parse({
      invite_id: created.data.invite_id,
      expires_at: created.data.expires_at,
      link: null,
    });
    return ok(stored, { status: 201 });
  });

  const token = captured.token;
  if (result.replayed || token === undefined || linkBase === null) return result;
  const data = InviteSendRes.parse(result.data);
  const withLink: Ok<InviteSendData> = { ...result, data: { ...data, link: claimLink(token, linkBase) } };
  return withLink;
};
