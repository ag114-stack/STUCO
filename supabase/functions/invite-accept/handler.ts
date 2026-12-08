// `invite-accept` (API Part 2 §9.5; Bath Lite Flow 14 "Claim invite"; Stage F decision naming).
// PRQ: BP-13, BP-25, BP-98.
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
//      b. `public.svc_accept_invite(p_user, p_token, p_full_name, p_email)` (0017:461) decides:
//         404 `invite_invalid` (unknown or revoked), 422 `invite_used` (accepted by someone
//         else), 422 `invite_expired`, 422 `invite_email_mismatch` (§9.5 calls this `forbidden`;
//         not aliased, ADR-017), 422 `already_claimed`, 422 `already_member`, 422 `invalid_kind`
//         (join_brand). Accepting the same invite again as the same user is a SQL replay.
//      c. The caller's resulting membership is read back from `team_members` (service client)
//         to answer `{ kind, business_id, role, branch_ids }`; `branch_ids` lists every live
//         branch when the membership covers all branches.
//      d. SQL replay (the same user accepted this invite before, with a new Idempotency-Key):
//         `svc_accept_invite` returns `{ replayed: true, business_id }` without `kind` and
//         without re-checking membership (reported: the replay branch should return `kind`).
//         - `kind` is read from the RPC's own `invite.accept` audit row for this user and
//           business, so the §9.5 contract (non-null `kind`) holds. With no audit row it falls
//           back to the role: `manager` → `manager`, otherwise `claim_business` (the only owner
//           kind Bath Lite issues; `owner_handover` is LATER).
//         - No active membership any more (removed since) → 422 `invite_used`: the link was
//           spent and gives no access now. Not a 500, which would be retried for ever.
// The WhatsApp exception in §9.5 (accept with a different email, then an admin phone check,
// ADM-27) is not possible yet: `svc_create_invite` always stores the email and invites do not
// record the channel, so SQL refuses the mismatch (reported as a database gap).
// No rate limit is specified (rate-limits.ts header); tokens carry 192 bits.

import { z } from "zod";
import { TEAM_ROLE_VALUES } from "@stuco/core/domain/enums.ts";
import { requireUser, type AuthedUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "invite-accept",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

const INVITE_KIND_VALUES = ["claim_business", "manager", "owner_handover", "join_brand"] as const;
type InviteKind = (typeof INVITE_KIND_VALUES)[number];

export const InviteAcceptReq = z.object({
  token: z.string().regex(/^[0-9a-f]{48}$/, "This invite link isn't valid."),
  full_name: z.string().trim().min(1).max(80).optional(),
});

export const InviteAcceptRes = z.object({
  kind: z.enum(INVITE_KIND_VALUES),
  business_id: z.uuid(),
  role: z.enum(TEAM_ROLE_VALUES),
  branch_ids: z.array(z.uuid()),
});
export type InviteAcceptRes = z.output<typeof InviteAcceptRes>;

/** `svc_accept_invite` result (0017:470, :525). */
const SvcAcceptResult = z.object({
  replayed: z.boolean(),
  business_id: z.uuid(),
  kind: z.enum(INVITE_KIND_VALUES).optional(),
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

type Membership = { role: InviteAcceptRes["role"]; branch_ids: string[] };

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

const AuditRows = z.array(z.object({ after: z.object({ kind: z.enum(INVITE_KIND_VALUES) }).nullable() }));

/** The kind of the invite this user accepted for this business, for a SQL replay (header 3d). */
async function replayedKind(
  ctx: RequestContext,
  businessId: string,
  userId: string,
  role: InviteAcceptRes["role"],
): Promise<InviteKind> {
  const { data, error } = await serviceClient(ctx)
    .from("audit_log")
    .select("after")
    .eq("action", "invite.accept")
    .eq("entity", "public.businesses")
    .eq("entity_id", businessId)
    .eq("actor_id", userId)
    .order("at", { ascending: false })
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = AuditRows.safeParse(data);
  const kind = rows.success ? rows.data[0]?.after?.kind : undefined;
  return kind ?? (role === "manager" ? "manager" : "claim_business");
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
    const kind = accepted.data.kind ?? (await replayedKind(ctx, businessId, user.id, member.role));
    const result: InviteAcceptRes = { kind, business_id: businessId, ...member };
    return ok(result);
  });
};
