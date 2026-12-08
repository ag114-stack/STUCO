// `device-link-create` (API Part 2 §9.8; D10; ADR-007). PRQ: BA-02 · F11.
// Bath Lite Flow 15: staff device linking is IN, **owner only at launch** (linking by a manager
// is LATER).
//
// POST `{ branch_id, device_name, refresh_of? }` → 201 `{ nonce, expires_at, qr_payload,
// branch_id, refresh_until }`, where `qr_payload = "stuco-link:1:{nonce}"`. The nonce is made by
// `public.svc_create_device_link` (0017_service_rpcs.sql:593): 32 random bytes as hex, single
// use, expiring after `qr.device_link_seconds` (60 s). The phone shows it as a QR and asks for a
// new one every 55 s while the screen is open.
//
// Order:
//   1. requireUser (401); anonymous sessions (staff devices) → 403 `not_allowed`.
//   2. Validation (422).
//   3. Owner check from the tables (service client): the branch must exist and not be deleted,
//      and the caller must be an accepted, not removed `owner` team member of its business →
//      otherwise 403 `not_allowed` (no hint whether the branch exists). SQL re-checks with
//      `private.actor_can_manage_branch(…, 'devices')`, which would also let a manager in; the
//      Edge check narrows that to owners for Bath Lite. It runs before the rate limit so a
//      stranger cannot use up a business's quota.
//   4. Free plan device limit (§9.8 `plan_limit`; D27 `plan.free_staff_devices`, seed 1): a
//      `free` business without `plan_exception` whose live (not revoked) staff devices already
//      reach the setting → 422 `plan_limit_devices` (the catalogue code `svc_claim_device_link`
//      raises; not aliased, ADR-017). Same rule as SQL (0017:620-623), read with the service
//      client, so the owner hears it before a second phone scans. `svc_claim_device_link`
//      still re-checks at claim, which stays the binding check (a race between two links).
//      Better: `svc_create_device_link` raising it itself (reported as a database change).
//   5. Rate limit: 10 per hour per business (RATE_LIMITS["device-link-create"]), counted once
//      per screen opening, not per 55 s refresh (§9.8). §9.8 has the refresh reuse the same
//      Idempotency-Key with `refresh: true`, which the harness would answer with a replay or
//      `idempotency_conflict`, and a client-set `refresh: true` would let the client skip the
//      limit. Instead each request has its own Idempotency-Key and a refresh sends `refresh_of`
//      = the Idempotency-Key of the request that opened the screen. The server looks that
//      request up (`svc_idempotency_get`, same function and caller) and treats it as a refresh
//      only when it succeeded, was for the same branch, and its `refresh_until` has not passed
//      (DEVICE_LINK_SESSION_S after the opening; refreshes inherit it). Anything else counts as
//      a new opening. (Spec change recorded as an open question.)
//      Refreshes are bounded too (CLAUDE.md rule 1): each opening may be refreshed at most
//      REFRESH_LIMIT.max times per REFRESH_LIMIT.windowS, counted under its own key
//      (`device-link-create-refresh:opening:{sha256(user_id:refresh_of)}`; core RATE_LIMITS
//      `device-link-create.refresh`), then 429 `rate_limited`.
//      ceil(600 / 55) + 2 = 13 covers the 55 s cadence with room for a retry; a fixed window
//      can straddle a boundary, so the worst case is 26 nonces per opening. The number is
//      provisional, recorded with the DEVICE_LINK_SESSION_S open question.
//   6. withIdempotency → `svc_create_device_link`.
// No kill switch applies.

import { z } from "zod";
import { RATE_LIMITS, SETTINGS } from "@stuco/core/constants/index.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "device-link-create",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** How long one screen opening may keep refreshing without counting again (10 minutes). */
export const DEVICE_LINK_SESSION_S = 600;

export const QR_PREFIX = "stuco-link:1:";

/** Cap on refreshes of one screen opening (header step 5; core RATE_LIMITS). Provisional. */
export const REFRESH_LIMIT = RATE_LIMITS["device-link-create.refresh"];

export const DeviceLinkCreateReq = z.object({
  branch_id: z.uuid(),
  device_name: z.string().trim().min(1).max(40),
  refresh_of: z
    .string()
    .min(16)
    .max(128)
    .regex(/^[\x21-\x7e]+$/)
    .optional(),
});

export const DeviceLinkCreateRes = z.object({
  nonce: z.string(),
  expires_at: z.string(),
  qr_payload: z.string(),
  branch_id: z.uuid(),
  refresh_until: z.string(),
});
export type DeviceLinkCreateRes = z.output<typeof DeviceLinkCreateRes>;

/** `svc_create_device_link` result (0017:603). */
const SvcLinkResult = z.object({ nonce: z.string().regex(/^[0-9a-f]{32,128}$/), expires_at: z.string() });

const BranchRows = z.array(z.object({ business_id: z.uuid(), deleted_at: z.string().nullable().optional() }));
const OwnerRows = z.array(
  z.object({
    role: z.string(),
    removed_at: z.string().nullable().optional(),
    accepted_at: z.string().nullable().optional(),
  }),
);

async function selectRows<S extends z.ZodType>(
  promise: PromiseLike<{ data: unknown; error: { code: string | null; message: string } | null }>,
  schema: S,
  what: string,
): Promise<z.output<S>> {
  const { data, error } = await promise;
  if (error) throw apiErrorFromPostgrest(error);
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ApiError("internal_error", { cause: `${what} shape` });
  return parsed.data;
}

/** The branch's business when the caller is an active owner of it; otherwise 403 `not_allowed`. */
async function ownedBranchBusiness(ctx: RequestContext, userId: string, branchId: string): Promise<string> {
  const svc = serviceClient(ctx);
  const branches = await selectRows(
    svc.from("branches").select("business_id, deleted_at").eq("id", branchId).is("deleted_at", null).limit(1),
    BranchRows,
    "branches",
  );
  const branch = branches.find((b) => (b.deleted_at ?? null) === null);
  if (branch === undefined) throw new ApiError("not_allowed");
  const owners = await selectRows(
    svc
      .from("team_members")
      .select("role, removed_at, accepted_at")
      .eq("business_id", branch.business_id)
      .eq("user_id", userId)
      .eq("role", "owner")
      .is("removed_at", null)
      .limit(1),
    OwnerRows,
    "team_members",
  );
  const owner = owners.some(
    (r) => r.role === "owner" && (r.removed_at ?? null) === null && (r.accepted_at ?? null) !== null,
  );
  if (!owner) throw new ApiError("not_allowed");
  return branch.business_id;
}

const PlanRows = z.array(z.object({ plan: z.string(), plan_exception: z.boolean().nullable().optional() }));
const DeviceRows = z.array(z.object({ id: z.uuid(), revoked_at: z.string().nullable().optional() }));
const SettingRows = z.array(z.object({ value: z.unknown() }));

function asInteger(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN;
  return Number.isInteger(n) ? n : null;
}

/** 422 `plan_limit_devices` when a Free business already has its allowance of devices (step 4). */
async function assertDeviceAllowance(ctx: RequestContext, businessId: string): Promise<void> {
  const svc = serviceClient(ctx);
  const plans = await selectRows(
    svc.from("businesses").select("plan, plan_exception").eq("id", businessId).limit(1),
    PlanRows,
    "businesses",
  );
  const business = plans[0];
  if (business === undefined) throw new ApiError("not_allowed");
  if (business.plan !== "free" || business.plan_exception === true) return;

  const key = "plan.free_staff_devices";
  const [settings, devices] = await Promise.all([
    selectRows(svc.from("settings").select("value").eq("key", key).limit(1), SettingRows, "settings"),
    selectRows(
      svc.from("staff_devices").select("id, revoked_at").eq("business_id", businessId).is("revoked_at", null),
      DeviceRows,
      "staff_devices",
    ),
  ]);
  // Like `private.setting_num(key, default)`: a missing or malformed row uses the seed value.
  const allowance = asInteger(settings[0]?.value) ?? SETTINGS[key].seed;
  const live = devices.filter((d) => (d.revoked_at ?? null) === null).length;
  if (live >= allowance) throw new ApiError("plan_limit_devices");
}

/** Counts one refresh of the opening `refreshOf`; 429 past REFRESH_LIMIT. */
async function hitRefreshLimit(ctx: RequestContext, userId: string, refreshOf: string): Promise<void> {
  // Hashed, so the raw Idempotency-Key never reaches `private.rate_limits`.
  await enforceRateLimit(ctx, "device-link-create.refresh", await sha256Hex(`${userId}:${refreshOf}`));
}

const StoredOpening = z.object({
  user_matches: z.literal(true),
  status_code: z.union([z.literal(200), z.literal(201)]),
  response: z.object({ data: DeviceLinkCreateRes }),
});

/**
 * The `refresh_until` of the screen opening `refreshOf` names, when this request may count as
 * its refresh (same caller and branch, opening succeeded, window still open); otherwise null.
 */
async function refreshWindow(
  ctx: RequestContext,
  userId: string,
  branchId: string,
  refreshOf: string | undefined,
  nowMs: number,
): Promise<string | null> {
  if (refreshOf === undefined) return null;
  const found = StoredOpening.safeParse(
    await rpc(serviceClient(ctx), "svc_idempotency_get", {
      p_key: refreshOf,
      p_endpoint: options.name,
      p_user: userId,
    }),
  );
  if (!found.success) return null;
  const opening = found.data.response.data;
  const until = Date.parse(opening.refresh_until);
  if (opening.branch_id !== branchId || !Number.isFinite(until) || until <= nowMs) return null;
  return new Date(until).toISOString();
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("not_allowed");
  const body = await parseBody(ctx, DeviceLinkCreateReq);
  ctx.log.entityId = body.branch_id;

  const businessId = await ownedBranchBusiness(ctx, user.id, body.branch_id);
  await assertDeviceAllowance(ctx, businessId);
  const nowMs = Date.now();
  const inherited = await refreshWindow(ctx, user.id, body.branch_id, body.refresh_of, nowMs);
  if (inherited === null) await enforceRateLimit(ctx, "device-link-create", businessId);
  else if (body.refresh_of !== undefined) await hitRefreshLimit(ctx, user.id, body.refresh_of);
  const refreshUntil = inherited ?? new Date(nowMs + DEVICE_LINK_SESSION_S * 1000).toISOString();

  return withIdempotency(ctx, { userId: user.id }, async () => {
    const created = SvcLinkResult.safeParse(
      await rpc(serviceClient(ctx), "svc_create_device_link", {
        p_actor: user.id,
        p_branch: body.branch_id,
        p_name: body.device_name,
      }),
    );
    if (!created.success) throw new ApiError("internal_error", { cause: "svc_create_device_link shape" });
    const result: DeviceLinkCreateRes = {
      nonce: created.data.nonce,
      expires_at: created.data.expires_at,
      qr_payload: `${QR_PREFIX}${created.data.nonce}`,
      branch_id: body.branch_id,
      refresh_until: refreshUntil,
    };
    return ok(result, { status: 201 });
  });
};
