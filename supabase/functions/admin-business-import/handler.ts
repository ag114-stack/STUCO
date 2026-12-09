// `admin-business-import` (API Appendix A6 `admin-business-import`; Part 3 §11.5; ADM-26;
// Bath launch list). Stage G (0022). Second-AI-review item (admin caller, bulk claim invites).
//
// POST, aal2 admin (`super_admin`, `sales`). `{ csv, dry_run, send_claims? }` → 200 `{ job_id,
// dry_run, rows, created, skipped_duplicates, errors: [{ row, field, message }] }`.
// Deviation from Appendix A6 (OQ-GAP-84): the CSV is sent inline instead of `{ file_path }` in a
// Storage `imports/` bucket (no bucket, policies or retention exist, and the file holds contact
// emails). It is processed in memory and never stored; only counts and `{ row, field,
// message }` are kept (no cell values).
//
// Server steps, in order:
//   1. requireAdmin(ctx, ["super_admin", "sales"]) (401 / 403 `forbidden` / 403
//      `mfa_required`; shared admin limit, which also covers dry runs). Never stored.
//   2. Body read with a 512 KiB cap (413 `payload_too_large`, never stored), then validated
//      (core AdminBusinessImportReq: `csv` at most 400 000 characters; 422).
//   3. withIdempotency (key required): a same-key retry returns the stored result.
//   4. The CSV is read (_shared/csv.ts, RFC 4180): the header must hold exactly the 12 Appendix A6
//      columns in any order; at most 500 data rows; cells trimmed, at most 300 characters. Any
//      file-level problem → 422 `validation_failed` with `details.fields.csv` (no cell values).
//   5. File hash = SHA-256 of the parsed rows as canonical JSON (line endings, BOM and column
//      order do not change it).
//   6. Real runs only: 5 per day per admin (RATE_LIMITS["admin-business-import"], Appendix A6),
//      counted after a replay miss. Dry runs are not counted here.
//   7. `svc_admin_import_businesses(p_actor, p_rows, p_dry_run, p_file_hash, p_send_claims)`
//      (0022) re-checks the admin, validates each row (row 1 is the header), skips duplicates
//      (Google place id, or name + postcode, in the database or earlier in the file), and
//      creates each business + branch (`pending`, `owner_confirmed = false`, server slug and
//      city) in its own subtransaction, with an optional email claim invite from
//      `contact_email` (`send_claims`, real runs only). A dry run runs the same code and rolls
//      every row back. A real run of a file already imported returns the original job
//      (`replayed: true`), whoever sends it.
//   8. Only for a real run that created businesses now: `admin:queue` `queue_changed`
//      `{ entity: "business" }`, after the RPC has committed (D75).
// Logging: no entity id (many businesses); cells, emails and phone numbers are never logged.
// No external calls.

import { z } from "zod";
import {
  AdminBusinessImportReq,
  AdminBusinessImportRes,
  BUSINESS_IMPORT_COLUMNS,
  BUSINESS_IMPORT_MAX_ROWS,
  BusinessImportError,
} from "@stuco/core/schemas/business.ts";
import { requireAdmin } from "../_shared/admin.ts";
import { sha256Hex } from "../_shared/crypto.ts";
import { csvRecords } from "../_shared/csv.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { canonicalJson, withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { sendBroadcasts, takeBroadcasts, type BroadcastMessage } from "../_shared/realtime.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "admin-business-import",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

/** Roles row of Appendix A6. */
export const IMPORT_ADMIN_ROLES = ["super_admin", "sales"] as const;
/** Request body cap (the CSV is inline, OQ-GAP-84). */
export const IMPORT_MAX_BODY_BYTES = 512 * 1024;
/** Characters per CSV cell after trimming. */
export const IMPORT_MAX_CELL_CHARS = 300;

/** `svc_admin_import_businesses` result (0022 business-team BT7). */
const SqlImport = z.object({
  job_id: z.uuid(),
  dry_run: z.boolean(),
  rows: z.number().int().min(0),
  created: z.number().int().min(0),
  skipped_duplicates: z.number().int().min(0),
  errors: z.array(BusinessImportError),
  replayed: z.boolean(),
});

export const handler: Handler = async (ctx) => {
  const admin = await requireAdmin(ctx, IMPORT_ADMIN_ROLES);
  const body = await parseBody(ctx, AdminBusinessImportReq, IMPORT_MAX_BODY_BYTES);

  return withIdempotency(ctx, { userId: admin.id }, async () => {
    const read = csvRecords(body.csv, BUSINESS_IMPORT_COLUMNS, {
      maxRows: BUSINESS_IMPORT_MAX_ROWS,
      maxCellChars: IMPORT_MAX_CELL_CHARS,
    });
    if (!read.ok) throw new ApiError("validation_failed", { details: { fields: { csv: read.message } } });
    const fileHash = await sha256Hex(canonicalJson(read.rows));

    if (!body.dry_run) await enforceRateLimit(ctx, "admin-business-import", admin.id);

    const raw = await rpc(serviceClient(ctx), "svc_admin_import_businesses", {
      p_actor: admin.id,
      p_rows: read.rows,
      p_dry_run: body.dry_run,
      p_file_hash: fileHash,
      p_send_claims: body.send_claims,
    });
    const { data, messages } = takeBroadcasts(raw);
    const parsed = SqlImport.safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_admin_import_businesses shape" });
    const job = parsed.data;

    if (!job.replayed) {
      const own: BroadcastMessage[] =
        !job.dry_run && job.created > 0
          ? [{ topic: "admin:queue", event: "queue_changed", payload: { entity: "business" }, private: true }]
          : [];
      await sendBroadcasts(ctx, [...messages, ...own]);
    }

    return ok(
      AdminBusinessImportRes.parse({
        job_id: job.job_id,
        dry_run: job.dry_run,
        rows: job.rows,
        created: job.created,
        skipped_duplicates: job.skipped_duplicates,
        errors: job.errors,
      }),
    );
  });
};
