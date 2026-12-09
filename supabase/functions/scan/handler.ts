// `scan` (API Part 1 §6.3, rewritten per ADR-016 and the Stage F security corrections 1.1–1.3,
// 2.1–2.5; Part 1 §1.6, §1.10; BA-07, BA-08, BA-09, BA-10, BA-18, INF-02; D04, D10; OQ-GAP-21,
// OQ-GAP-22; Stage G 0022 training mode).
//
// POST, staff device (anonymous session linked by device-link-claim) or owner/manager phone.
// Request `ScanReq` { branch_id, input: { kind: "qr", token } | { kind: "backup", code } };
// response `ScanRes` { session_id, expires_at, token_type, student, options,
// preselected_offer_id, max_stamps_per_scan, training } (StudentBadge: first name, tier,
// university; D04).
//
// Server steps, in order:
//   1. requireUser (401). The `scan` rate limit (60 per minute per scanner, keyed by the
//      scanner's auth user: a staff device's own anonymous user, or the owner/manager) is
//      counted for every attempt that runs (first thing in the action, after a replay miss, so a
//      same-key replay never costs quota; supabase/functions/README.md) and for every refusal
//      at step 3, so callers who are not scanners are limited too.
//   2. Validate the request shape (422). The token itself is not parsed yet.
//   3. `svc_assert_scanner(scanner, null, branch)` FIRST (0021 §5; correction 1.1): a linked
//      staff device on another branch → 403 `device_not_linked`; not an owner/manager of the
//      branch → 403 `not_allowed`; inactive branch → `not_at_branch`. Nothing about the code is
//      looked at, consumed or revealed before this passes.
//   4. Idempotency, OPTIONAL (Stage F decision "scan accepts Idempotency-Key"; Part 1 §6.3 still
//      says "Not needed", so a Business app that sends no key must keep working; review finding
//      redeem-spec-5). With no `Idempotency-Key` header the scan runs once with no stored
//      result (a retry then gets `qr_replayed`, as §6.3 describes). With a key, the usual
//      §1.3/§1.6 rules apply (a malformed key is 400 `idempotency_key_required`, another body
//      409 `idempotency_conflict`), and only `{ session_id, expires_at, token_type,
//      preselected_offer_id }` is stored (no student data; correction 2.5). A replay rebuilds
//      the badge and options with `svc_scan_session_replay` without opening a new session; once
//      the session has expired the replay is 422 `session_expired`.
//   5a. QR token (ADR-016 verification order):
//       - parseToken (@stuco/core/qr) → `qr_invalid` when malformed or not `S1`;
//       - `svc_device_secret_status(device)` (one row: secret, owner, device and profile status);
//         no row or no secret (unknown device; a revoked device's secret is deleted) →
//         `qr_invalid`, never `device_revoked`;
//       - verifyToken: MAC in constant time (`qr_invalid`), then |server_w − w| ≤ 1
//         (`qr_expired`);
//       - only AFTER a valid MAC: revoked device → 403 `device_revoked`, inactive profile →
//         `account_inactive`;
//       - `svc_consume_qr_token(device, w, nonce)` false → `qr_replayed`.
//   5b. Backup code (ADR-016; corrections 2.1–2.3):
//       - the per-scanner `scan.backup` counter (5 per minute, own key prefix) is hit BEFORE
//         anything is looked up, so unknown member codes count too;
//       - parseBackupCode again on the server (`qr_invalid`);
//       - `svc_backup_devices(member_code)`; none → `qr_invalid`;
//       - the per-student `scan.backup.student` counter (10 per minute across all scanners),
//         keyed by the returned user_id, never by the member code, BEFORE any suffix check;
//       - verifyBackupSuffix against every active device's secret (all compared every time);
//         no match → `qr_invalid`; then the post-MAC status checks as for tokens;
//       - single use: `svc_consume_qr_token(device, backupWindow, "B." + suffix)` false →
//         `qr_replayed`.
//   6. `svc_open_scan_session(scanner, branch, student, type, offer)` (2-minute session; SQL
//      re-checks the scanner and `account_inactive`).
// `expires_at` is the session row's own expiry, returned by `svc_open_scan_session` (0021 §5;
// now() + `scan.session_minutes` on the database clock, CLAUDE.md rule 1), never worked out
// from the Edge clock. A replay returns the row's expiry from `svc_scan_session_replay`, which is
// the same value the first response gave, and only SQL decides that a session has expired.
// `max_stamps_per_scan` is the business default (`businesses.stamps_per_scan_max`; templates may
// set a lower one, enforced by add_stamps).
//
//
// Training mode (BA-18; Part 2 §7.2 "Training mode"; F11). The fixed test QR
// (`TRAINING_QR_TOKEN` from @stuco/core/qr, not in the `S1.` format, so it can never parse as a
// real token) is recognised right after validation, before step 3:
//   T1. `svc_assert_scanner` is NOT called (its active-branch rule would refuse the pending
//       branches staff practise on); nothing about any student or device is read or consumed.
//   T2. Inside the same optional idempotency as step 4: the `scan` rate limit (shared counter),
//       then `svc_open_training_session(scanner, branch)`, which applies the scanner rules
//       itself (linked staff device of THIS branch → else 403 `device_not_linked`; owner/manager
//       of the branch → else 403 `not_allowed`; pending or active branch → else
//       `not_at_branch`) and opens a session in `private.training_sessions` with a practice
//       badge ("Sam") and the branch's real staff-scan offers (or one practice offer).
//   T3. `max_stamps_per_scan` from the branch's business (read after the session opened).
//   T4. Response: `training: true`, `token_type: "I"`, `preselected_offer_id: null`. The stored
//       record is the minimal `StoredScan` plus `training: true`; a replay rebuilds it with
//       `svc_training_session_replay` (same checks as `svc_scan_session_replay`).
// Nothing a training session does is ever counted (see scan-action).
//
// Tokens, backup codes and student details are never logged; the log line carries the session
// id (or branch id) only.

import { z } from "zod";
import {
  decodeDeviceSecret,
  parseBackupCode,
  parseToken,
  TRAINING_QR_TOKEN,
  verifyBackupSuffix,
  verifyToken,
} from "@stuco/core/qr/index.ts";
import { HEADERS } from "@stuco/core/constants/index.ts";
import { ScanReq, ScanRes } from "@stuco/core/schemas/redemption.ts";
import { StudentBadge } from "@stuco/core/schemas/shared.ts";
import { type AuthedUser, requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok, type Ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "scan",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

type ScanResult = z.output<typeof ScanRes>;
type TokenType = ScanResult["token_type"];

/** `svc_assert_scanner` (0021 §5). */
const ScannerInfo = z.object({
  scanner_type: z.enum(["staff_device", "business_user"]),
  staff_device_id: z.uuid().nullable(),
  business_id: z.uuid(),
  branch_id: z.uuid(),
});
type ScannerInfo = z.output<typeof ScannerInfo>;

/** `svc_device_secret_status` (0021 §5): zero or one row; bytea arrives as `\x…` hex. */
const SecretStatusRows = z
  .array(
    z.object({
      secret: z.string().nullable(),
      user_id: z.uuid(),
      device_status: z.enum(["active", "revoked"]),
      profile_status: z.string(),
    }),
  )
  .max(1);
type SecretStatus = z.output<typeof SecretStatusRows>[number];

/** `svc_backup_devices` (0013:1030-1036). */
const BackupDevices = z.array(z.object({ device_id: z.uuid(), user_id: z.uuid() }));

const Options = ScanRes.shape.options;

/** `svc_open_scan_session` (0013, re-created in 0021 §5 to return the row's `expires_at`). */
const OpenedSession = z.object({
  session_id: z.uuid(),
  student: StudentBadge,
  options: Options,
  expires_at: ScanRes.shape.expires_at,
});

/** `svc_scan_session_replay` (0021 §5). */
const ReplayedSession = z.object({
  session_id: z.uuid(),
  student: StudentBadge,
  options: Options,
  expires_at: ScanRes.shape.expires_at,
});

/** What the idempotency store keeps: no student data (correction 2.5). */
const StoredScan = z.object({
  session_id: z.uuid(),
  expires_at: ScanRes.shape.expires_at,
  token_type: ScanRes.shape.token_type,
  preselected_offer_id: z.uuid().nullable(),
  training: z.boolean().default(false),
});
type StoredScan = z.output<typeof StoredScan>;
/** What a run returns for storing (`training` defaults to false). */
type StoredScanIn = z.input<typeof StoredScan>;

/** `svc_open_training_session` / `svc_training_session_replay` (0022, BA-18). */
const TrainingSession = z.object({
  session_id: z.uuid(),
  expires_at: ScanRes.shape.expires_at,
  training: z.literal(true),
  student: StudentBadge,
  options: Options,
});

/** A verified, consumed code: whose it is and how it was shown. */
interface VerifiedCode {
  readonly studentId: string;
  readonly tokenType: TokenType;
  readonly offerId: string | null;
}

async function assertScanner(ctx: RequestContext, user: AuthedUser, branchId: string): Promise<ScannerInfo> {
  const raw = await rpc(serviceClient(ctx), "svc_assert_scanner", {
    p_scanner: user.id,
    p_staff_device: null,
    p_branch: branchId,
  });
  const info = ScannerInfo.safeParse(raw);
  if (!info.success) throw new ApiError("internal_error", { cause: "svc_assert_scanner shape" });
  return info.data;
}

async function secretStatus(ctx: RequestContext, deviceId: string): Promise<SecretStatus | null> {
  const raw = await rpc(serviceClient(ctx), "svc_device_secret_status", { p_device: deviceId });
  const rows = SecretStatusRows.safeParse(raw);
  if (!rows.success) throw new ApiError("internal_error", { cause: "svc_device_secret_status shape" });
  return rows.data[0] ?? null;
}

function secretBytes(status: SecretStatus): Uint8Array {
  try {
    return decodeDeviceSecret(status.secret ?? "");
  } catch {
    throw new ApiError("internal_error", { cause: "device secret length" });
  }
}

/** Post-MAC status checks (ADR-016; OQ-GAP-22). Never call before the MAC has matched. */
function assertActive(status: SecretStatus): void {
  if (status.device_status !== "active") throw new ApiError("device_revoked");
  if (status.profile_status !== "active") throw new ApiError("account_inactive");
}

async function consume(ctx: RequestContext, deviceId: string, window: number, nonce: string): Promise<void> {
  const fresh = await rpc(serviceClient(ctx), "svc_consume_qr_token", {
    p_device: deviceId,
    p_win: window,
    p_nonce: nonce,
  });
  if (fresh === false) throw new ApiError("qr_replayed");
  if (fresh !== true) throw new ApiError("internal_error", { cause: "svc_consume_qr_token shape" });
}

/** Step 5a: an ID QR or Offer QR token. */
async function verifyQr(ctx: RequestContext, token: string, nowMs: number): Promise<VerifiedCode> {
  const parsed = parseToken(token);
  if (!parsed.ok) throw new ApiError("qr_invalid");
  const status = await secretStatus(ctx, parsed.token.deviceId);
  if (status === null || status.secret === null) throw new ApiError("qr_invalid");
  const verified = verifyToken({ token, secret: secretBytes(status), nowMs });
  if (!verified.ok) throw new ApiError(verified.code);
  assertActive(status);
  await consume(ctx, verified.deviceId, verified.window, verified.nonce);
  return { studentId: status.user_id, tokenType: verified.type, offerId: verified.offerId };
}

/** Step 5b: a typed backup code. */
async function verifyBackup(
  ctx: RequestContext,
  scannerId: string,
  code: string,
  nowMs: number,
): Promise<VerifiedCode> {
  await enforceRateLimit(ctx, "scan.backup", scannerId);
  const parsed = parseBackupCode(code);
  if (parsed === null) throw new ApiError("qr_invalid");

  const raw = await rpc(serviceClient(ctx), "svc_backup_devices", { p_member_code: parsed.memberCode });
  const devices = BackupDevices.safeParse(raw);
  if (!devices.success) throw new ApiError("internal_error", { cause: "svc_backup_devices shape" });
  if (devices.data.length === 0) throw new ApiError("qr_invalid");

  // One member code belongs to one profile; count every owner returned, before any suffix check.
  for (const userId of new Set(devices.data.map((d) => d.user_id))) {
    await enforceRateLimit(ctx, "scan.backup.student", userId);
  }

  const candidates = await Promise.all(
    devices.data.map(async (d) => ({ device: d, status: await secretStatus(ctx, d.device_id) })),
  );
  // Every candidate is checked, so timing does not depend on which device matched.
  let match: { deviceId: string; status: SecretStatus; window: number } | null = null;
  for (const { device, status } of candidates) {
    if (status === null || status.secret === null || status.user_id !== device.user_id) continue;
    const result = verifyBackupSuffix({ suffix: parsed.suffix, secret: secretBytes(status), nowMs });
    if (result.ok && match === null)
      match = { deviceId: device.device_id, status, window: result.backupWindow };
  }
  if (match === null) throw new ApiError("qr_invalid");
  assertActive(match.status);
  await consume(ctx, match.deviceId, match.window, `B.${parsed.suffix}`);
  return { studentId: match.status.user_id, tokenType: "B", offerId: null };
}

async function maxStampsPerScan(ctx: RequestContext, businessId: string): Promise<number> {
  const { data, error } = await serviceClient(ctx)
    .from("businesses")
    .select("stamps_per_scan_max")
    .eq("id", businessId)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = z.object({ stamps_per_scan_max: z.number().int() }).nullable().safeParse(data);
  if (!row.success || row.data === null) throw new ApiError("internal_error", { cause: "businesses shape" });
  return row.data.stamps_per_scan_max;
}

/** `businesses.stamps_per_scan_max` of a branch's business (training sessions have no scanner row). */
async function branchMaxStamps(ctx: RequestContext, branchId: string): Promise<number> {
  const { data, error } = await serviceClient(ctx)
    .from("branches")
    .select("business:businesses(stamps_per_scan_max)")
    .eq("id", branchId)
    .maybeSingle();
  if (error) throw apiErrorFromPostgrest(error);
  const row = z
    .object({ business: z.object({ stamps_per_scan_max: z.number().int() }) })
    .nullable()
    .safeParse(data);
  if (!row.success || row.data === null) throw new ApiError("internal_error", { cause: "branches shape" });
  return row.data.business.stamps_per_scan_max;
}

function response(value: z.input<typeof ScanRes>): ScanResult {
  const parsed = ScanRes.safeParse(value);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "scan response shape" });
  return parsed.data;
}

/** Rebuilds the full response for a replay from the stored minimal record. */
async function replayScan(
  ctx: RequestContext,
  user: AuthedUser,
  scanner: ScannerInfo,
  stored: StoredScan,
): Promise<Ok<ScanResult>> {
  // No Edge-clock check: svc_scan_session_replay refuses an expired or purged session itself.
  const raw = await rpc(serviceClient(ctx), "svc_scan_session_replay", {
    p_session: stored.session_id,
    p_scanner: user.id,
  });
  const session = ReplayedSession.safeParse(raw);
  if (!session.success) throw new ApiError("internal_error", { cause: "svc_scan_session_replay shape" });
  const data = response({
    session_id: session.data.session_id,
    // The row's own expiry: the value the first response gave (both come from SQL).
    expires_at: session.data.expires_at,
    token_type: stored.token_type,
    student: session.data.student,
    options: session.data.options,
    preselected_offer_id: stored.preselected_offer_id,
    max_stamps_per_scan: await maxStampsPerScan(ctx, scanner.business_id),
  });
  ctx.log.entityId = data.session_id;
  return { ...ok(data), replayed: true };
}

/** Steps T1–T4: the test QR opens a training session (BA-18). */
async function trainingScan(
  ctx: RequestContext,
  user: AuthedUser,
  branchId: string,
): Promise<Ok<ScanResult>> {
  let full: ScanResult | null = null;
  const build = async (raw: unknown, cause: string): Promise<ScanResult> => {
    const session = TrainingSession.safeParse(raw);
    if (!session.success) throw new ApiError("internal_error", { cause });
    const data = response({
      session_id: session.data.session_id,
      expires_at: session.data.expires_at,
      token_type: "I",
      student: session.data.student,
      options: session.data.options,
      preselected_offer_id: null,
      max_stamps_per_scan: await branchMaxStamps(ctx, branchId),
      training: true,
    });
    ctx.log.entityId = data.session_id;
    return data;
  };
  const run = async (): Promise<Ok<StoredScanIn>> => {
    await enforceRateLimit(ctx, "scan", user.id);
    const raw = await rpc(serviceClient(ctx), "svc_open_training_session", {
      p_scanner: user.id,
      p_branch: branchId,
    });
    full = await build(raw, "svc_open_training_session shape");
    return ok({
      session_id: full.session_id,
      expires_at: full.expires_at,
      token_type: full.token_type,
      preselected_offer_id: null,
      training: true,
    });
  };

  const result =
    ctx.req.headers.get(HEADERS.idempotencyKey) === null
      ? await run()
      : await withIdempotency(ctx, { userId: user.id }, run);
  if (!result.replayed) {
    if (full === null) throw new ApiError("internal_error", { cause: "training scan result missing" });
    return ok(full);
  }
  const stored = StoredScan.safeParse(result.data);
  if (!stored.success || !stored.data.training)
    throw new ApiError("internal_error", { cause: "stored scan shape" });
  const raw = await rpc(serviceClient(ctx), "svc_training_session_replay", {
    p_session: stored.data.session_id,
    p_scanner: user.id,
  });
  return { ...ok(await build(raw, "svc_training_session_replay shape")), replayed: true };
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  const body = await parseBody(ctx, ScanReq);
  ctx.log.entityId = body.branch_id;

  if (body.input.kind === "qr" && body.input.token === TRAINING_QR_TOKEN) {
    return trainingScan(ctx, user, body.branch_id);
  }

  let scanner: ScannerInfo;
  try {
    scanner = await assertScanner(ctx, user, body.branch_id);
  } catch (refused) {
    // A caller who is not a scanner here is counted too (a limited one gets 429).
    await enforceRateLimit(ctx, "scan", user.id);
    throw refused;
  }

  let full: ScanResult | null = null;
  const run = async (): Promise<Ok<StoredScanIn>> => {
    // Counted after a replay miss, so a same-key retry of a stored scan never costs quota.
    await enforceRateLimit(ctx, "scan", user.id);
    // Read everything the response needs BEFORE the code is consumed, so a failed read can
    // never burn the student's code (a retry would otherwise get qr_replayed).
    const maxStamps = await maxStampsPerScan(ctx, scanner.business_id);
    const nowMs = Date.now();
    const code =
      body.input.kind === "qr"
        ? await verifyQr(ctx, body.input.token, nowMs)
        : await verifyBackup(ctx, user.id, body.input.code, nowMs);

    const raw = await rpc(serviceClient(ctx), "svc_open_scan_session", {
      p_scanner: user.id,
      p_branch: body.branch_id,
      p_student: code.studentId,
      p_token_type: code.tokenType,
      p_offer: code.offerId,
    });
    const session = OpenedSession.safeParse(raw);
    if (!session.success) throw new ApiError("internal_error", { cause: "svc_open_scan_session shape" });

    full = response({
      session_id: session.data.session_id,
      expires_at: session.data.expires_at,
      token_type: code.tokenType,
      student: session.data.student,
      options: session.data.options,
      preselected_offer_id: code.offerId,
      max_stamps_per_scan: maxStamps,
    });
    ctx.log.entityId = full.session_id;
    return ok({
      session_id: full.session_id,
      expires_at: full.expires_at,
      token_type: full.token_type,
      preselected_offer_id: full.preselected_offer_id,
    });
  };

  // Step 4: the key is optional; when one is sent it is enforced in full.
  const result =
    ctx.req.headers.get(HEADERS.idempotencyKey) === null
      ? await run()
      : await withIdempotency(ctx, { userId: user.id }, run);

  if (!result.replayed) {
    if (full === null) throw new ApiError("internal_error", { cause: "scan result missing" });
    return ok(full);
  }
  const stored = StoredScan.safeParse(result.data);
  if (!stored.success) throw new ApiError("internal_error", { cause: "stored scan shape" });
  return replayScan(ctx, user, scanner, stored.data);
};
