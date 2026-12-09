// `data-export`, admin mode (API Part 1 §4.9, §1.10; Part 3 §11.4 admin variants; D05, D50;
// backend-supabase §6.7 `exports` bucket). PRQ: INF-20 (export half), STU-22.
// Self-service export is P1b (OQ-SCOPE-20) and not built: every non-admin caller, and an admin
// call without `user_id`, is refused with 403 `feature_disabled`.
//
//   POST /functions/v1/data-export   (Idempotency-Key required)
//   DataExportReq { user_id, reason } → 200 DataExportRes { export_id, url, expires_at }
//
// In order:
//   1. requireUser (401). The caller's admin role is read from `admin_users` (table, not
//      claim): no active admin row, or a body without `user_id` → 403 `feature_disabled`
//      (self-service, P1b). Otherwise requireAdmin(ctx, ["super_admin", "support"]): `aal2`
//      (403 `mfa_required`), role (403 `forbidden`), shared admin rate limit 120/min. These
//      refusals happen before the idempotency layer, so none is stored.
//   2. withIdempotency (required).
//   3. Body: DataExportReq (422). `ctx.log.entityId = user_id`.
//   4. `svc_admin_start_data_export(p_actor, p_user, p_reason)` (0022 §H, service client): SQL
//      re-checks the actor (`not_allowed`), the reason (`reason_required`) and the subject
//      (`not_found`), enforces one finished export per person per 24 h (`rate_limited` with
//      `details.retry_after` → 429 with `Retry-After`, never stored), chooses the Storage path
//      `data/<user>/<export>.json` and returns the export JSON (`svc_export_user_data`).
//   5. Storage: upload to the private `exports` bucket (`upsert: false`, application/json),
//      then a 24 h signed download link. Any Storage failure → `svc_finish_data_export(…,
//      false)` (best effort: queues the path for deletion and removes the row, so a retry may
//      start again) and 503 `dependency_unavailable` (not stored; retry with the same key).
//   6. `svc_finish_data_export(p_actor, p_export, true, p_reason)`: ready, expires in 24 h, audit
//      `privacy.data_export`. The file is deleted by `retention_storage` after expiry. If the
//      subject's account deletion was prepared while the file was uploading, SQL cancels the
//      export instead (`cancelled: true`, the path is queued for deletion) → 404 `not_found`,
//      and no link is handed out.
//   7. 200 `{ export_id, url, expires_at }`. No email in admin mode (OQ-GAP-101): the admin hands
//      the link over in the support thread.
//
// The export content, the signed link and the reason are never logged (the log line carries the
// subject user id only). The link is stored in the 48 h idempotency store so a retry returns the
// same link; it is a bearer link, valid for 24 h.

import { z } from "zod";
import { DataExportReq, type DataExportRes } from "@stuco/core/schemas/admin.ts";
import { IsoDateTime, Uuid } from "@stuco/core/schemas/shared.ts";
import { adminRoleOf, requireAdmin } from "../_shared/admin.ts";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, toApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { ok } from "../_shared/result.ts";
import { parseBody, readJson } from "../_shared/validate.ts";

export const options = {
  name: "data-export",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Part 3 §11.4: admin exports by super_admin or support. */
export const DATA_EXPORT_ROLES = ["super_admin", "support"] as const;

/** Private bucket created in 0022 (backend-supabase §6.7). */
export const EXPORTS_BUCKET = "exports";
/** Part 1 §4.9: 24 h signed URL. */
export const EXPORT_LINK_SECONDS = 24 * 60 * 60;
/** Download file name shown to the person (no personal data in it). */
export const EXPORT_DOWNLOAD_NAME = "stuco-data-export.json";

/** The server-chosen Storage path (0022 `private.data_exports.path` CHECK). */
const EXPORT_PATH = /^data\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.json$/;

/** `svc_admin_start_data_export` result (0022 §H). */
export const StartExportResult = z.object({
  export_id: Uuid,
  path: z.string().regex(EXPORT_PATH),
  data: z.unknown(),
});

/** `svc_finish_data_export(…, true)` result (0022 §H): ready, or cancelled (subject deleted). */
export const FinishExportResult = z.union([
  z.object({
    export_id: Uuid,
    expires_at: IsoDateTime,
    replayed: z.boolean(),
  }),
  z.object({ export_id: Uuid, cancelled: z.literal(true) }),
]);

const RetryAfter = z.object({ retry_after: z.number().int().min(0) });

/** True when the raw body names a subject user (admin mode); anything else is self-service. */
function namesSubject(json: unknown): boolean {
  return typeof json === "object" && json !== null && !Array.isArray(json) && "user_id" in json;
}

async function startExport(ctx: RequestContext, actor: string, body: DataExportReq) {
  try {
    const parsed = StartExportResult.safeParse(
      await rpc(serviceClient(ctx), "svc_admin_start_data_export", {
        p_actor: actor,
        p_user: body.user_id,
        p_reason: body.reason,
      }),
    );
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_admin_start_data_export shape" });
    return parsed.data;
  } catch (thrown) {
    const error = toApiError(thrown);
    if (error.code !== "rate_limited") throw error;
    // SQL counts finished exports per person (Part 1 §4.9); pass its wait on as Retry-After.
    const wait = RetryAfter.safeParse(error.options.details ?? {});
    throw new ApiError("rate_limited", wait.success ? { retryAfter: wait.data.retry_after } : {});
  }
}

async function cancelExport(ctx: RequestContext, actor: string, exportId: string): Promise<void> {
  try {
    await rpc(serviceClient(ctx), "svc_finish_data_export", {
      p_actor: actor,
      p_export: exportId,
      p_ok: false,
      p_reason: null,
    });
  } catch {
    // Best effort: an unfinished export is purged by retention_storage after 1 hour.
  }
}

/** Uploads the export and signs a 24 h download link. Throws 503 on any Storage failure. */
async function storeExport(ctx: RequestContext, path: string, data: unknown): Promise<string> {
  const bucket = serviceClient(ctx).storage.from(EXPORTS_BUCKET);
  try {
    const upload = await bucket.upload(path, JSON.stringify(data ?? {}), {
      contentType: "application/json",
      upsert: false,
    });
    if (upload.error) throw upload.error;
    const signed = await bucket.createSignedUrl(path, EXPORT_LINK_SECONDS, {
      download: EXPORT_DOWNLOAD_NAME,
    });
    if (signed.error || !signed.data?.signedUrl) throw signed.error ?? new Error("no signed url");
    return signed.data.signedUrl;
  } catch {
    throw new ApiError("dependency_unavailable", { cause: "storage_export" });
  }
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  const role = await adminRoleOf(ctx, user.id);
  if (role === null || !namesSubject(await readJson(ctx))) throw new ApiError("feature_disabled");
  const admin = await requireAdmin(ctx, DATA_EXPORT_ROLES);

  return withIdempotency(ctx, { userId: admin.id }, async () => {
    const body = await parseBody(ctx, DataExportReq);
    ctx.log.entityId = body.user_id;
    const started = await startExport(ctx, admin.id, body);

    let url: string;
    try {
      url = await storeExport(ctx, started.path, started.data);
    } catch (error) {
      await cancelExport(ctx, admin.id, started.export_id);
      throw error;
    }

    const finished = FinishExportResult.safeParse(
      await rpc(serviceClient(ctx), "svc_finish_data_export", {
        p_actor: admin.id,
        p_export: started.export_id,
        p_ok: true,
        p_reason: body.reason,
      }),
    );
    if (!finished.success) throw new ApiError("internal_error", { cause: "svc_finish_data_export shape" });
    // The subject's deletion was prepared meanwhile: SQL queued the file for deletion (step 6).
    if ("cancelled" in finished.data) throw new ApiError("not_found");

    const result: DataExportRes = {
      export_id: started.export_id,
      url,
      expires_at: finished.data.expires_at,
    };
    return ok(result);
  });
};
