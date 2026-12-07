// `health` (API Appendix A2; Part 1 §6.4). GET only.
//
// - `GET /functions/v1/health?time=1`: no auth. `{ server_time, version, commit }` in the
//   success envelope, for the app's clock-offset fallback (§6.4) and the 1-minute warm-up ping
//   (performance-scale.md). It answers even in maintenance mode: the QR screens depend on a
//   correct clock offset, the apps learn about maintenance from `app_config` directly
//   (mobile.md §4.10, INF-32), and it touches no data. (Appendix A2's "503 maintenance" is
//   applied to the full check below; recorded as an open question.)
// - `GET /functions/v1/health`: the full check, for uptime monitoring. Requires `x-cron-secret`
//   equal to CRON_SHARED_SECRET (constant time), otherwise 401 `unauthenticated`. Returns
//   `{ server_time, version, commit, checks: { db, vault, stripe, resend, places } }` from
//   `public.svc_health()` (0020_edge_harness.sql) via the service client.
//     - `vault` maps each required Vault secret name to whether it exists; values are never read.
//     - stripe / resend / places are "unchecked" until those integrations exist.
//     - Dependency checks are cached for 60 s in module scope (Appendix A2 "Caching").
//     - 503 `maintenance` (configured message) when any app is in maintenance (Appendix A2).
//     - 503 `dependency_unavailable` with `details.checks` when the database is unreachable or a
//       Vault secret is missing, so uptime monitors alert (devops-observability.md §12.3).

import { z } from "zod";
import { requireCronSecret, serviceClient } from "../_shared/auth.ts";
import { rpc } from "../_shared/db.ts";
import { appCommit, appVersion } from "../_shared/env.ts";
import { ApiError } from "../_shared/errors.ts";
import { serve } from "../_shared/http.ts";
import { ok } from "../_shared/result.ts";
import { parseQuery } from "../_shared/validate.ts";
import type { RequestContext } from "../_shared/context.ts";

const CHECK_CACHE_TTL_MS = 60_000;

const HealthQuery = z.object({ time: z.literal("1").optional() });

/** `public.svc_health()` result (0020_edge_harness.sql §2). */
const SvcHealth = z.object({
  db: z.literal(true),
  server_time: z.string(),
  vault: z.record(z.string(), z.boolean()),
  maintenance: z.object({
    active: z.boolean(),
    apps: z.array(z.string()),
    message: z.string().nullable(),
  }),
});
type SvcHealth = z.output<typeof SvcHealth>;

let cached: { at: number; value: SvcHealth } | null = null;
let inflight: Promise<SvcHealth> | null = null;

async function loadHealth(ctx: RequestContext): Promise<SvcHealth> {
  const parsed = SvcHealth.safeParse(await rpc(serviceClient(ctx), "svc_health"));
  if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_health shape" });
  return parsed.data;
}

/** svc_health(), cached for 60 s. Failures are not cached. */
async function dependencyChecks(ctx: RequestContext): Promise<SvcHealth | null> {
  if (cached !== null && Date.now() - cached.at < CHECK_CACHE_TTL_MS) return cached.value;
  inflight ??= loadHealth(ctx).finally(() => {
    inflight = null;
  });
  try {
    const value = await inflight;
    cached = { at: Date.now(), value };
    return value;
  } catch {
    return null;
  }
}

function versionInfo() {
  return { server_time: new Date().toISOString(), version: appVersion(), commit: appCommit() };
}

serve({ name: "health", methods: ["GET"], maintenance: "skip" }, async (ctx) => {
  const query = parseQuery(ctx, HealthQuery);
  if (query.time === "1") return ok(versionInfo());

  await requireCronSecret(ctx);

  const health = await dependencyChecks(ctx);
  const checks = {
    db: health !== null,
    vault: health?.vault ?? null,
    stripe: "unchecked",
    resend: "unchecked",
    places: "unchecked",
  } as const;

  if (health?.maintenance.active) {
    const message = health.maintenance.message?.trim();
    throw new ApiError("maintenance", message ? { message } : {});
  }
  const vaultOk = health !== null && Object.values(health.vault).every((present) => present);
  if (!checks.db || !vaultOk) throw new ApiError("dependency_unavailable", { details: { checks } });

  return ok({ ...versionInfo(), checks });
});
