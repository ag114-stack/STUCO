// Maintenance mode and forced upgrade, from `public.app_config` (0002_reference.sql:26-33; one
// row per app: student, business, web).
//
// - Maintenance (API Part 1 §1.12): when the caller's app is in maintenance, every Edge
//   Function returns 503 `maintenance` with the configured message. A caller without a
//   recognised `X-Stuco-Client` (browser without the header, server-to-server) is refused when
//   ANY app is in maintenance — fail closed.
// - Forced upgrade (§1.4): opt-in per function. A client whose version is below its app's
//   `min_supported_version` gets 426 `upgrade_required`. A missing or unparseable client
//   version is not blocked: the check is a UX gate, not a security control (anyone can send a
//   higher version string), and server callers send no client header.
//
// The table is read with the service client and cached in module scope for CACHE_TTL_MS, so
// the check costs one query per warm worker every 15 s rather than one per request.

import { z } from "zod";
import type { ClientApp, ClientInfo, RequestContext } from "./context.ts";
import { serviceClient } from "./db.ts";
import { ApiError, apiErrorFromPostgrest } from "./errors.ts";

export const CACHE_TTL_MS = 15_000;

const AppConfigRow = z.object({
  app: z.enum(["student", "business", "web"]),
  min_supported_version: z.string(),
  maintenance_mode: z.boolean(),
  maintenance_message: z.string().nullable(),
});
export type AppConfigRow = z.output<typeof AppConfigRow>;

let cache: { at: number; rows: readonly AppConfigRow[] } | null = null;
let inflight: Promise<readonly AppConfigRow[]> | null = null;

async function load(ctx: RequestContext): Promise<readonly AppConfigRow[]> {
  const { data, error } = await serviceClient(ctx)
    .from("app_config")
    .select("app, min_supported_version, maintenance_mode, maintenance_message")
    .order("app");
  if (error) throw apiErrorFromPostgrest(error);
  const parsed = z.array(AppConfigRow).safeParse(data);
  if (!parsed.success) throw new ApiError("internal_error", { cause: "app_config shape" });
  return parsed.data;
}

/** All app_config rows, cached for CACHE_TTL_MS. */
export async function appConfig(ctx: RequestContext, now = Date.now()): Promise<readonly AppConfigRow[]> {
  if (cache !== null && now - cache.at < CACHE_TTL_MS) return cache.rows;
  inflight ??= load(ctx).finally(() => {
    inflight = null;
  });
  const rows = await inflight;
  cache = { at: Date.now(), rows };
  return rows;
}

/** Test hook: forget the cached rows. */
export function resetAppConfigCache(): void {
  cache = null;
  inflight = null;
}

/** The maintenance row that applies to this caller, or null when not in maintenance. */
export function maintenanceFor(rows: readonly AppConfigRow[], app: ClientApp | null): AppConfigRow | null {
  const active = rows.filter((row) => row.maintenance_mode);
  if (app !== null) return active.find((row) => row.app === app) ?? null;
  return active.find((row) => row.maintenance_message !== null) ?? active[0] ?? null;
}

/** 503 `maintenance` with the configured message (or the catalogue copy when none is set). */
export function maintenanceError(row: AppConfigRow): ApiError {
  const message = row.maintenance_message?.trim();
  return new ApiError("maintenance", message ? { message } : {});
}

/** Throws 503 `maintenance` when the caller's app (or, for unknown callers, any app) is in maintenance. */
export async function enforceMaintenance(ctx: RequestContext): Promise<void> {
  const row = maintenanceFor(await appConfig(ctx), ctx.client?.app ?? null);
  if (row !== null) throw maintenanceError(row);
}

/**
 * Compares dotted numeric versions (`1.0.3`, `2026.05.1`). Pre-release/build suffixes are
 * ignored. Returns null when either side is not a dotted number.
 */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string): number[] | null => {
    const core = v.split(/[-+]/, 1)[0] ?? "";
    if (!/^\d{1,6}(\.\d{1,6}){0,3}$/.test(core)) return null;
    return core.split(".").map((part) => Number(part));
  };
  const pa = parse(a);
  const pb = parse(b);
  if (pa === null || pb === null) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/** True when the client is known to be below its app's minimum supported version. */
export function isBelowMinimum(rows: readonly AppConfigRow[], client: ClientInfo | null): boolean {
  if (client === null || client.app === null) return false;
  const row = rows.find((r) => r.app === client.app);
  if (row === undefined) return false;
  const cmp = compareVersions(client.version, row.min_supported_version);
  return cmp !== null && cmp < 0;
}

/** Throws 426 `upgrade_required` when the client is below `min_supported_version` (§1.4). */
export async function enforceClientVersion(ctx: RequestContext): Promise<void> {
  if (isBelowMinimum(await appConfig(ctx), ctx.client)) throw new ApiError("upgrade_required");
}
