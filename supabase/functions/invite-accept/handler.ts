// `invite-accept` (API Part 2 §9.5; Bath Lite Flow 14 "Claim invite"; Stage F decision naming).
// PRQ: BP-13, BP-25, BP-98, ADM-27. Second-AI-review item (invites, team membership).
//
// POST `{ token, full_name? }`, signed-in user (verify_jwt: true). Single use; audit logged in SQL.
//
// Order:
//   1. requireUser (401). Anonymous sessions (staff devices) → 403 `forbidden`: they have no
//      email to match.
//   2. Validation (422). The token is what `private.random_token(24)` makes: 48 lowercase hex
//      characters (0017_service_rpcs.sql:31). Part 2 says `string(43)`; SQL wins (reported).
//   3. withIdempotency (§1.6), then:
//      a. The login email and its confirmation come from the verified Supabase Auth user, never
//         the body (0017:460 "p_email must come from the verified login token"). No email, or
//         an unconfirmed one → 403 `forbidden`: matching an unconfirmed email would let anyone
//         who signs up with the owner's address claim the business.
//      b. `public.svc_accept_invite(p_user, p_token, p_full_name, p_email)` (0022, re-created from 0021 §20A) decides:
//         404 `invite_invalid` (unknown or revoked), 422 `invite_used` (accepted by someone
//         else), 422 `invite_expired`, 422 `invite_email_mismatch` (§9.5 calls this `forbidden`;
//         not aliased, ADR-017), 409 `already_claimed`, 409 `already_member`, 422 `invalid_kind`
//         (join_brand). Accepting the same invite again as the same user is a SQL replay.
//      c. The caller's resulting membership is read back from `team_members` (service client)
//         to answer `{ kind, business_id, role, branch_ids }`; `branch_ids` lists every live
//         branch when the membership covers all branches.
//      d. SQL replay (the same user accepted this invite before, with a new Idempotency-Key):
//         `svc_accept_invite` returns `{ replayed: true, business_id, kind, channel, ownership_check }` (0022,
//         fn_integ #4), the same shape as the first accept, so `kind` always comes from SQL.
//         No active membership any more (removed since) → 422 `invite_used`: the link was spent
//         and gives no access now. Not a 500, which would be retried for ever.
//      e. WhatsApp claims (D64, ADM-27; Stage G 0022): an invite sent as a WhatsApp link may be
//         accepted with a different login email, or had none stored. SQL then flags the business
//         (`ownership_check_required`) and answers `ownership_check: true`; every other kind or
//         channel still refuses a mismatch (`invite_email_mismatch`). A closed business answers
//         `invite_invalid`; a manager gets only the invited branches that are still live.
//   4. Only when SQL accepted the invite now and flagged it: `admin:queue` `queue_changed`
//      `{ entity: "business", id, reason: "ownership_check" }`, sent after the RPC has committed
//      (D75), so an admin calls the owner to confirm (ADM-27). Best effort.
// Response: `{ kind, business_id, role, branch_ids, ownership_check }`.
// No rate limit is specified (rate-limits.ts header); tokens carry 192 bits.

import { z } from "zod";
import { TEAM_ROLE_VALUES } from "@stuco/core/domain/enums.ts";
import { INVITE_KIND_VALUES, InviteAcceptReq, InviteAcceptRes } from "@stuco/core/schemas/business.ts";
import { requireUser, type AuthedUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { broadcast } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "invite-accept",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

export { InviteAcceptReq, InviteAcceptRes } from "@stuco/core/schemas/business.ts";
type InviteAcceptData = z.output<typeof InviteAcceptRes>;

/** `svc_accept_invite` result (0022 business-team BT4): the replay carries the same fields. */
const SvcAcceptResult = z.object({
  replayed: z.boolean(),
  business_id: z.uuid(),
  kind: z.enum(INVITE_KIND_VALUES),
  channel: z.enum(["email", "whatsapp_link"]),
  ownership_check: z.boolean(),
});

const AuthUserShape = z.object({
  id: z.string(),
  email: z.string().nullable().optional(),
  email_confirmed_at: z.string().nullable().optional(),
  user_metadata: z.record(z.string(), z.unknown()).nullable().optional(),
});

interface Identity {
  readonly email: string | null;
  readonly confirmed: boolean;
  readonly fullName: string | null;
}

/** Email, confirmation and display name from the verified Auth user (`AuthedUser` lacks them). */
async function verifiedIdentity(ctx: RequestContext, user: AuthedUser): Promise<Identity> {
  const { data, error } = await serviceClient(ctx).auth.getUser(user.jwt);
  if (error || !data.user) throw new ApiError("unauthenticated");
  const parsed = AuthUserShape.safeParse(data.user);
  if (!parsed.success || parsed.data.id !== user.id) throw new ApiError("unauthenticated");
  const email = parsed.data.email?.trim() || null;
  const meta = parsed.data.user_metadata ?? {};
  const name = [meta["full_name"], meta["name"]].find(
    (v): v is string => typeof v === "string" && v.trim() !== "",
  );
  return {
    email,
    confirmed: email !== null && Boolean(parsed.data.email_confirmed_at),
    fullName: name?.trim().slice(0, 80) ?? null,
  };
}

const MemberRows = z.array(
  z.object({
    role: z.enum(TEAM_ROLE_VALUES),
    all_branches: z.boolean(),
    removed_at: z.string().nullable().optional(),
    team_member_branches: z
      .array(z.object({ branch_id: z.uuid() }))
      .nullable()
      .optional(),
  }),
);
const BranchRows = z.array(z.object({ id: z.uuid(), deleted_at: z.string().nullable().optional() }));

type Membership = { role: InviteAcceptData["role"]; branch_ids: string[] };

/** The caller's active membership of the business, or null when there is none. */
async function membership(
  ctx: RequestContext,
  businessId: string,
  userId: string,
): Promise<Membership | null> {
  const svc = serviceClient(ctx);
  const { data, error } = await svc
    .from("team_members")
    .select("role, all_branches, removed_at, team_member_branches(branch_id)")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .is("removed_at", null)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = MemberRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "team_members shape" });
  const member = rows.data.find((r) => (r.removed_at ?? null) === null);
  if (member === undefined) return null;
  if (!member.all_branches) {
    return { role: member.role, branch_ids: (member.team_member_branches ?? []).map((b) => b.branch_id) };
  }
  const branches = await svc
    .from("branches")
    .select("id, deleted_at")
    .eq("business_id", businessId)
    .is("deleted_at", null);
  if (branches.error) throw apiErrorFromPostgrest(branches.error);
  const parsed = BranchRows.safeParse(branches.data);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "branches shape" });
  return {
    role: member.role,
    branch_ids: parsed.data.filter((b) => (b.deleted_at ?? null) === null).map((b) => b.id),
  };
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");
  const body = await parseBody(ctx, InviteAcceptReq);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const identity = await verifiedIdentity(ctx, user);
    if (identity.email === null || !identity.confirmed) throw new ApiError("forbidden");

    const accepted = SvcAcceptResult.safeParse(
      await rpc(serviceClient(ctx), "svc_accept_invite", {
        p_user: user.id,
        p_token: body.token,
        p_full_name: body.full_name ?? identity.fullName,
        p_email: identity.email,
      }),
    );
    if (!accepted.success) throw new ApiError("internal_error", { cause: "svc_accept_invite shape" });
    ctx.log.entityId = accepted.data.business_id;

    const { replayed, business_id: businessId } = accepted.data;
    const member = await membership(ctx, businessId, user.id);
    if (member === null) {
      if (replayed) throw new ApiError("invite_used");
      throw new ApiError("internal_error", { cause: "membership missing after accept" });
    }
    const { ownership_check: ownershipCheck } = accepted.data;
    if (ownershipCheck && !replayed) {
      await broadcast(ctx, "admin:queue", "queue_changed", {
        entity: "business",
        id: businessId,
        reason: "ownership_check",
      });
    }
    const result: InviteAcceptData = InviteAcceptRes.parse({
      kind: accepted.data.kind,
      business_id: businessId,
      ...member,
      ownership_check: ownershipCheck,
    });
    return ok(result);
  });
};
