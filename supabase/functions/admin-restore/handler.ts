// `admin-restore` (API Part 3 §11.2; Appendix A6 "admin-edit and admin-restore"; Part 3 §11.0).
// PRQ: ADM-07 (restore any version; scope v2 IN).
//
// An admin puts an earlier version of an offer, punch card template, event, business or branch
// back live. A NEW version is created with the old content: history is never rewritten.
//
//   POST /functions/v1/admin-restore   (Idempotency-Key required)
//   AdminRestoreReq { entity, id, version, reason } → 200 AdminRestoreRes { version, restored_from }
//
// In order:
//   1. requireAdmin(ctx, ["super_admin", "moderator", "sales"]): verified session (401), active
//      `admin_users` row (403 `forbidden`), `aal2` (403 `mfa_required`), role (403 `forbidden`),
//      shared admin rate limit 120/min. SQL narrows `sales` to `business` and `branch`
//      (role matrix "Moderation, content edits"), answering `not_allowed` otherwise.
//   2. Body: AdminRestoreReq (422), read before the idempotency layer so that
//   3. `entity: "event"` can be refused with 403 `feature_disabled` while `events_tab` is off
//      (Events are P1b). Neither refusal is stored, so a retry with the same key works later.
//   4. withIdempotency (required): a retry never creates a second version.
//   5. `admin_restore_version(p_entity, p_id, p_version, p_reason)` (0022 §E) through the
//      admin's USER-scoped client, so `private.is_admin` (aal2, table) and `auth.uid()` apply
//      and `last_edited_by` / `content_versions.changed_by` are the admin. SQL: `invalid_entity`,
//      `not_allowed`, `reason_required`, `version_not_found`, `not_found` (missing or
//      soft-deleted), `no_changes` (the version equals the live row), `version_conflict`,
//      `field_not_editable`; writes the version (major change: the business is told at once),
//      the `content.restore` audit row, and returns `{ version, restored_from, changed_fields,
//      revalidate_tags }`.
//   6. Any `_broadcasts` the RPC returns are stripped and sent after it has committed (none
//      today: the business is told by the queued `content.edited_by_stuco` message).
//   7. revalidateTags(ctx, revalidate_tags) (Appendix A2; never fails the request).
//   8. 200 `{ version, restored_from }` (Appendix A6; `changed_fields` and tags stay internal).
//
// The reason is free text: never logged (the log line carries the content id only).

import { z } from "zod";
import { AdminRestoreReq, type AdminRestoreRes } from "@stuco/core/schemas/admin.ts";
import { requireAdmin } from "../_shared/admin.ts";
import { rpc } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import { requireFlag } from "../_shared/flags.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { sendBroadcasts, takeBroadcasts } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { revalidateTags } from "../_shared/revalidate.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "admin-restore",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Part 3 §11.0 role matrix "Moderation, content edits" (SQL narrows sales). */
export const ADMIN_RESTORE_ROLES = ["super_admin", "moderator", "sales"] as const;

/** `admin_restore_version` result (0022 §E). */
export const RestoreResult = z.object({
  version: z.number().int(),
  restored_from: z.number().int(),
  changed_fields: z.array(z.string()),
  revalidate_tags: z.array(z.string()),
});

export const handler: Handler = async (ctx) => {
  const admin = await requireAdmin(ctx, ADMIN_RESTORE_ROLES);
  const body = await parseBody(ctx, AdminRestoreReq);
  ctx.log.entityId = body.id;
  if (body.entity === "event") await requireFlag(ctx, "events_tab");

  return withIdempotency(ctx, { userId: admin.id }, async () => {
    const raw = await rpc(admin.client, "admin_restore_version", {
      p_entity: body.entity,
      p_id: body.id,
      p_version: body.version,
      p_reason: body.reason,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = RestoreResult.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "admin_restore_version shape" });
    await sendBroadcasts(ctx, messages);
    await revalidateTags(ctx, parsed.data.revalidate_tags);
    const result: AdminRestoreRes = {
      version: parsed.data.version,
      restored_from: parsed.data.restored_from,
    };
    return ok(result);
  });
};
