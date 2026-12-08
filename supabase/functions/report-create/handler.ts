// `report-create` (API Part 2 §9.14; F08 · STU-58–60; Bath Lite flow 12).
//
// Student side of the Issues inbox: "Store wouldn't accept this" and the other report reasons.
//
//   POST /functions/v1/report-create   (Idempotency-Key required)
//   ReportCreateReq → 201 ReportCreateRes { case_id, attached, priority }
//
// In order:
//   1. requireUser (401 `unauthenticated`).
//   2. withIdempotency (§1.6): a retried report never files a second report. A replay of a
//      request that already ran returns the stored result here, before the rate limit, so a
//      retry after a dropped connection is never refused with 429 and never spends quota
//      (CLAUDE.md rule 2).
//   3. Rate limit `report-create`: 10 per day per user (§1.10, §9.14) → 429 `rate_limited`
//      (never stored as the idempotent result, so the same key can be retried later).
//   4. Validate the body with core's ReportCreateReq, with `context` narrowed here (422
//      `validation_failed`). Unknown `context` keys (coordinates included) are stripped; SQL
//      strips coordinates again (0014_rpc_discovery_workflow.sql:1219). The diagnostic fields
//      are bounded tokens, not free text, so they cannot carry personal data past the
//      500-character `comment` limit: `app_version` is a version string, `screen` a route
//      token, and `last_error_code` a catalogue code (an unknown code is dropped rather than
//      refusing the report, since the reporter cannot fix it). Core's schema leaves these
//      unbounded; reported.
//   5. `photo_path` must sit in the caller's own folder (`{user_id}/{uuid}.{jpg|jpeg|png|webp}`):
//      the path is stored on the report and later read by admins and by the account-deletion
//      purge, so a reporter must never be able to point it at someone else's object.
//      (backend-supabase.md documents `{case_id}/…`, which cannot exist before the case does;
//      reported as an open question. The signed upload itself is media-sign, Stage G.)
//   6. When `business_id` is sent, it must name an existing business → 404 `not_found`.
//      create_report does not check it, and with no offer or branch to compare against the
//      unknown id would reach the `cases` insert and fail as a foreign-key violation (500).
//      Interim guard until create_report checks it itself (reported as a DB change).
//   7. `public.create_report(p_reporter, …)` through the SERVICE client: it is granted to
//      service_role only (0014:1514), and the reporter is the verified user id, never a value
//      from the body. SQL decides everything else: active profile (`account_inactive`), own
//      redemption (`not_found`), the business (`business_required`, `mismatched_business`),
//      priority (`store_refused` → high) and attaching to an open case for the same offer and
//      branch within 24 h. It queues `case.business_new` and broadcasts to the admin queue.
//   8. The RPC result is validated with ReportCreateRes before it is returned.
//
// The comment, photo path and context are user content: they are never logged (the log line
// carries the case id only).

import { isErrorCode } from "@stuco/core/constants/index.ts";
import { ReportCreateReq, ReportCreateRes } from "@stuco/core/schemas/business.ts";
import { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { RequestContext } from "../_shared/context.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "report-create",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PHOTO_PATH = new RegExp(`^(${UUID})/${UUID}\\.(jpg|jpeg|png|webp)$`);

/**
 * `context` with bounded diagnostic tokens (core's ReportCreateReq leaves `app_version` and
 * `last_error_code` as unbounded strings). Unknown keys are still stripped.
 */
export const ReportContext = z
  .object({
    app_version: z.string().regex(/^[0-9A-Za-z.+-]{1,32}$/),
    last_error_code: z
      .string()
      .regex(/^[a-z0-9_]{1,64}$/)
      .transform((code) => (isErrorCode(code) ? code : undefined)),
    screen: z.string().regex(/^[A-Za-z0-9_./()[\]-]{1,40}$/),
  })
  .partial()
  .default({});

/** ReportCreateReq with the narrowed `context`. */
export const ReportCreateBody = ReportCreateReq.extend({ context: ReportContext });

/** True when `path` is an object in the caller's own `case-attachments` folder. */
export function isOwnPhotoPath(path: string, userId: string): boolean {
  const match = PHOTO_PATH.exec(path);
  return match !== null && match[1] === userId.toLowerCase();
}

/** True when `public.businesses` has a row with this id (read with the service client). */
async function businessExists(ctx: RequestContext, businessId: string): Promise<boolean> {
  const { data, error } = await serviceClient(ctx)
    .from("businesses")
    .select("id")
    .eq("id", businessId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  if (!Array.isArray(data)) throw new ApiError("internal_error", { cause: "businesses shape" });
  return data.length === 1;
}

/** Drops keys whose value is undefined (an unknown `last_error_code`), so SQL never sees them. */
function compact(context: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(context).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);

  return withIdempotency(ctx, { userId: user.id }, async () => {
    await enforceRateLimit(ctx, "report-create", user.id);
    const body = await parseBody(ctx, ReportCreateBody);
    if (body.photo_path !== undefined && !isOwnPhotoPath(body.photo_path, user.id)) {
      throw new ApiError("validation_failed", {
        details: { fields: { photo_path: "Upload the photo again." } },
      });
    }
    if (body.business_id !== undefined && !(await businessExists(ctx, body.business_id))) {
      throw new ApiError("not_found");
    }
    const comment = body.comment === undefined || body.comment === "" ? null : body.comment;

    const raw = await rpc(serviceClient(ctx), "create_report", {
      p_reporter: user.id,
      p_reason: body.reason,
      p_offer: body.offer_id ?? null,
      p_branch: body.branch_id ?? null,
      p_redemption: body.redemption_id ?? null,
      p_business: body.business_id ?? null,
      p_comment: comment,
      p_photo_path: body.photo_path ?? null,
      p_context: compact(body.context),
    });
    const parsed = ReportCreateRes.safeParse(raw); // create_report result (0014:1256)
    if (!parsed.success) throw new ApiError("internal_error", { cause: "create_report shape" });
    ctx.log.entityId = parsed.data.case_id;
    return ok(parsed.data, { status: 201 });
  });
};
