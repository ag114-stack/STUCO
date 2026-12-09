// Optional integration tests for `cron-dispatch` against the LOCAL Supabase stack (real 0021
// RPCs and table queries). Skipped unless STUCO_DB_TESTS=1 and env/net permissions are granted,
// so the default `pnpm test:functions` (no permissions) never touches a database. Run with:
//
//   STUCO_DB_TESTS=1 SUPABASE_URL=http://127.0.0.1:54321 \
//   SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ANON_KEY=… \
//   deno test --frozen --config supabase/functions/deno.json --allow-env --allow-net=127.0.0.1:54321 \
//     supabase/functions/cron-dispatch/db.test.ts
//
// Uses random ids only, so no account or subscription is touched. Every request to a host other
// than the local stack (Stripe, PostHog) is refused, so those steps count as `failed`.

import { assert, assertEquals } from "@std/assert";
import { rpc, serviceClient } from "../_shared/db.ts";
import { setEnvSourceForTests } from "../_shared/env.ts";
import { ApiError } from "../_shared/errors.ts";
import { createHandler } from "../_shared/http.ts";
import { buildRequest, captureLogs, fakeContext, TEST_CRON_SECRET } from "../_shared/testing/mod.ts";
import { GuaranteeTargets } from "./guarantee.ts";
import { PendingAnalytics } from "./deletion.ts";
import { PendingStorage } from "./storage.ts";
import { handler, options } from "./handler.ts";

const NAMES = ["STUCO_DB_TESTS", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY"] as const;

function dbEnv(): Record<string, string> | null {
  for (const variable of NAMES) {
    if (Deno.permissions.querySync({ name: "env", variable }).state !== "granted") return null;
  }
  if (Deno.env.get("STUCO_DB_TESTS") !== "1") return null;
  const url = Deno.env.get("SUPABASE_URL");
  if (
    url === undefined ||
    Deno.permissions.querySync({ name: "net", host: new URL(url).host }).state !== "granted"
  ) {
    return null;
  }
  const vars: Record<string, string> = {
    STUCO_ENV: "local",
    CRON_SHARED_SECRET: TEST_CRON_SECRET,
    STRIPE_SECRET_KEY: `${["sk", "test", ""].join("_")}${"0".repeat(28)}`,
    POSTHOG_PERSONAL_API_KEY: `phx_${"0".repeat(28)}`,
    POSTHOG_PROJECT_ID: "12345",
  };
  for (const name of NAMES) vars[name] = Deno.env.get(name) ?? "";
  return vars;
}

const env = dbEnv();

async function withLocalStack<T>(fn: () => Promise<T>): Promise<T> {
  setEnvSourceForTests(env);
  const original = globalThis.fetch;
  const local = new URL(env?.["SUPABASE_URL"] ?? "http://127.0.0.1:54321").origin;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== local) return Promise.reject(new TypeError("db test: external host refused"));
    return original(input, init);
  };
  const logs = captureLogs();
  try {
    return await fn();
  } finally {
    logs.restore();
    globalThis.fetch = original;
    setEnvSourceForTests(null);
  }
}

async function dispatch(body: unknown): Promise<{ status: number; data: unknown }> {
  const res = await createHandler(
    options,
    handler,
  )(
    buildRequest("cron-dispatch", {
      body,
      headers: { "x-cron-secret": TEST_CRON_SECRET },
      client: null,
      idempotencyKey: null,
    }),
  );
  const json = (await res.json()) as { data?: unknown };
  return { status: res.status, data: json.data ?? null };
}

Deno.test({
  name: "db: cron-dispatch's RPC contracts match the local database",
  ignore: env === null,
  fn: () =>
    withLocalStack(async () => {
      const service = serviceClient(fakeContext("cron-dispatch"));
      PendingAnalytics.parse(await rpc(service, "svc_pending_analytics_deletions", { p_limit: 1 }));
      assertEquals(
        GuaranteeTargets.parse(await rpc(service, "svc_guarantee_targets", { p_city: crypto.randomUUID() })),
        [],
      );
      const error = await rpc(service, "svc_prepare_account_deletion", { p_user: crypto.randomUUID() }).then(
        () => null,
        (e: unknown) => e,
      );
      assert(error instanceof ApiError);
      assertEquals(error.code, "not_found");

      // fn_integ #20/#21: the Storage ledger, retention queue and heartbeat writer.
      PendingStorage.parse(await rpc(service, "svc_pending_storage_deletions", { p_limit: 1 }));
      assertEquals(
        await rpc(service, "svc_confirm_storage_deletion", {
          p_id: 9_000_000_000,
          p_ok: true,
          p_error_code: null,
        }),
        false,
      );
      assertEquals(
        await rpc(service, "svc_job_heartbeat", {
          p_job: "db_test",
          p_status: "ok",
          p_details: { processed: 1, user_id: "never-stored" },
        }),
        null,
      );
      const badJob = await rpc(service, "svc_job_heartbeat", { p_job: "Bad Job", p_status: "ok" }).then(
        () => null,
        (e: unknown) => e,
      );
      assert(badJob instanceof ApiError);
      assertEquals(badJob.code, "validation_failed");
    }),
});

Deno.test({
  name: "db: cron-dispatch jobs run end to end on random ids without touching real data",
  ignore: env === null,
  sanitizeOps: false,
  sanitizeResources: false,
  fn: () =>
    withLocalStack(async () => {
      const ids = [crypto.randomUUID(), crypto.randomUUID()];
      const deletion = await dispatch({ job: "account_delete_finalise", user_ids: ids });
      assertEquals(deletion.status, 200);
      const counts = deletion.data as { processed: number; skipped: number };
      assertEquals(counts.processed, 0);
      assertEquals(counts.skipped, 2);

      const business = await dispatch({ job: "business_user_delete", user_ids: [ids[0]] });
      assertEquals((business.data as { skipped: number }).skipped, 1);

      // guarantee_extend is gated by the P1b flag `guarantee_automation`, seeded off (Stage G,
      // FLAG_GATED_JOBS): 403 `feature_disabled` and no heartbeat. The RPC contract is still
      // checked above (svc_guarantee_targets); the flag is not switched on here because this
      // test must not change real data.
      const guarantee = await dispatch({ job: "guarantee_extend", city_id: crypto.randomUUID() });
      assertEquals(guarantee.status, 403);
      assertEquals(guarantee.data, null);

      // retention_storage runs end to end (queue, sweep); a fresh local database has nothing due.
      const retention = await dispatch({ job: "retention_storage" });
      assertEquals(retention.status, 200);

      // Validates the PostgREST selects (embedded businesses, branch filters) against the real
      // schema. Stripe is unreachable here, so only the database side is asserted.
      const reconcile = await dispatch({ job: "billing_reconcile" });
      assertEquals(reconcile.status, 200);

      const refused = await dispatch({ job: "acting_owner_reminders" });
      assertEquals(refused.status, 403);
    }),
});
