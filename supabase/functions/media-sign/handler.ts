// `media-sign` (API Part 2 §9.9; integration design §9.1.2; OQ-GAP-98). PRQ: BP-18, INF-24, STU-58.
//
// Signs one image upload: Cloudinary for business logos, banners, branch banners and offer
// images; the private Supabase bucket `case-attachments` for report photos.
//
//   POST /functions/v1/media-sign   (no Idempotency-Key: no server state changes; Part 1 §1.6
//                                    exception list)
//   MediaSignReq → 200 MediaSignRes (provider "cloudinary" | "supabase")
//
// In order:
//   1. requireUser (401). Anonymous sessions → 403 `forbidden`.
//   2. Rate limit `media-sign`: 60/hour per user, before anything is signed (429).
//   3. Validate the body with core's MediaSignReq (422). Unknown keys are stripped: folder,
//      preset and public_id are never taken from the client.
//   4. `svc_media_access(p_actor, p_target, p_entity)` (service role) decides: owner or manager
//      with content rights on the entity → `member`; super_admin / moderator → `admin`; an
//      active student reporting a live business (`case_photo`) → `student`; staff devices,
//      revoked or not, never. `allowed:false` → 403 `forbidden`. The admin path then requires
//      requireAdmin(ctx, ["super_admin", "moderator"]) (aal2 → else 403 `mfa_required`).
//   5a. Cloudinary targets: no Cloudinary config → 503 `dependency_unavailable`. Folder
//       `stuco/{env}/{business|branch|offer}/{entity_id}`, random public_id, preset by target,
//       timestamp now; SHA-1 signature computed here (_shared/cloudinary.ts). The API secret
//       never leaves the function.
//   5b. `case_photo`: path `{user_id}/{uuid}.{jpg|png|webp}` (what report-create accepts as the
//       caller's own photo path), Storage `createSignedUploadUrl` with the service client
//       (valid 2 hours). A Storage failure → 503 `dependency_unavailable`.
//   6. The ticket is validated with MediaSignRes and returned.
// The signature, token and signed URL are never logged; the log line carries the entity id.

import { MediaSignReq, MediaSignRes } from "@stuco/core/schemas/integrations.ts";
import { z } from "zod";
import { requireAdmin } from "../_shared/admin.ts";
import { requireUser } from "../_shared/auth.ts";
import { buildUploadTicket, type CloudinaryTarget } from "../_shared/cloudinary.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { cloudinaryConfig, stucoEnv } from "../_shared/env.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "media-sign",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** The private bucket for report photos (16_integrations.sql). */
export const CASE_BUCKET = "case-attachments";
/** Supabase signed upload URLs are valid for two hours. */
export const SIGNED_UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;

const EXTENSION = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;

/** `svc_media_access` result (36_integrations.sql). */
export const MediaAccess = z.object({
  allowed: z.boolean(),
  via: z.enum(["member", "admin", "student"]).nullable(),
  business_id: z.string().nullable(),
});

async function caseUploadTicket(
  ctx: RequestContext,
  userId: string,
  contentType: keyof typeof EXTENSION,
): Promise<unknown> {
  const path = `${userId.toLowerCase()}/${crypto.randomUUID()}.${EXTENSION[contentType]}`;
  let data: { signedUrl: string; token: string; path: string } | null;
  try {
    const result = await serviceClient(ctx).storage.from(CASE_BUCKET).createSignedUploadUrl(path);
    if (result.error) throw new ApiError("dependency_unavailable", { cause: "storage_sign_failed" });
    data = result.data;
  } catch (thrown) {
    if (thrown instanceof ApiError) throw thrown;
    throw new ApiError("dependency_unavailable", { cause: "storage_unreachable" });
  }
  return {
    provider: "supabase",
    bucket: CASE_BUCKET,
    path,
    token: data.token,
    signed_url: data.signedUrl,
    expires_at: new Date(Date.now() + SIGNED_UPLOAD_TTL_MS).toISOString(),
  };
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  if (user.isAnonymous) throw new ApiError("forbidden");
  await enforceRateLimit(ctx, "media-sign", user.id);
  const body = await parseBody(ctx, MediaSignReq);
  ctx.log.entityId = body.entity_id;

  const access = MediaAccess.safeParse(
    await rpc(serviceClient(ctx), "svc_media_access", {
      p_actor: user.id,
      p_target: body.target,
      p_entity: body.entity_id,
    }),
  );
  if (!access.success) throw new ApiError("internal_error", { cause: "svc_media_access shape" });
  if (!access.data.allowed) throw new ApiError("forbidden");
  if (access.data.via === "admin") await requireAdmin(ctx, ["super_admin", "moderator"]);

  let ticket: unknown;
  if (body.target === "case_photo") {
    ticket = await caseUploadTicket(ctx, user.id, body.content_type);
  } else {
    const config = cloudinaryConfig();
    if (config === null) throw new ApiError("dependency_unavailable", { cause: "cloudinary_config_missing" });
    ticket = await buildUploadTicket({
      config,
      target: body.target satisfies CloudinaryTarget,
      entityId: body.entity_id,
      env: stucoEnv(),
    });
  }

  const parsed = MediaSignRes.safeParse(ticket);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "media-sign ticket shape" });
  return ok(parsed.data);
};
