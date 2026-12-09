// Tests for the Stage G admin-city-ops additions to `cron-dispatch` (Appendix A1): the
// `billing_schedule_shift` job (ADM-31), the `guarantee_automation` gate on `guarantee_extend`
// (ADM-47, OQ-SCOPE-23) and `exports` in the Storage ledger sweep (INF-20). Stripe and Storage
// are stubbed; no live keys.

import { assertEquals } from "@std/assert";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  type TestHarness,
  TEST_CRON_SECRET,
} from "../_shared/testing/mod.ts";
import { FLAG_GATED_JOBS, handler, options } from "./handler.ts";
import { PERSONAL_BUCKETS } from "./storage.ts";
import { interceptSupabase } from "./test_helpers.ts";

const CRON_HEADERS = { "x-cron-secret": TEST_CRON_SECRET };
const API = "https://api.stripe.com/v1";
const BIZ = "b1b1b1b1-0000-4000-8000-0000000000b1";
const SUB = "5e4d3c2b-1a09-4877-9665-544332211000";
const CITY = "c1c1c1c1-0000-4000-8000-0000000000c1";
const START = Date.UTC(2028, 8, 1) / 1000;
const TARGET_S = START + 30 * 86_400;
const TARGET = new Date(TARGET_S * 1000).toISOString();

function run(t: TestHarness, body: unknown, headers: Record<string, string> = CRON_HEADERS) {
  return t.invoke(options, handler, { body, headers, client: null, idempotencyKey: null });
}

function schedule(id: string, status = "not_started") {
  return {
    id,
    object: "subscription_schedule",
    status,
    phases: [
      {
        start_date: START,
        end_date: START + 365 * 86_400,
        items: [{ price: "price_pro_first", quantity: 1 }],
        discounts: [],
        metadata: {},
        automatic_tax: null,
      },
    ],
  };
}

function row(id: number, scheduleId: string) {
  return {
    id,
    business_id: BIZ,
    subscription_id: SUB,
    stripe_schedule_id: scheduleId,
    target_start_at: TARGET,
    attempts: 1,
    generation: 2,
  };
}

Deno.test("billing_schedule_shift: moves pending schedules, counts and heartbeat", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_job_heartbeat", null);
  t.db.onRpc("svc_pending_schedule_shifts", [
    row(1, "sub_sched_1"),
    row(2, "sub_sched_2"),
    row(3, "sub_sched_3"),
  ]);
  t.db.onRpc("svc_finish_schedule_shift", (args) => args["p_outcome"]);
  t.db.onRpc("svc_begin_schedule_shift", (args) => ({
    target_start_at: TARGET,
    generation: args["p_generation"],
    lease_seconds: 300,
  }));
  for (const [id, status] of [
    ["sub_sched_1", "not_started"],
    ["sub_sched_2", "active"],
  ] as const) {
    // Stateful: the verification read after the update sees the new start.
    let start = START;
    const body = () => {
      const b = schedule(id, status);
      return { ...b, phases: b.phases.map((p) => ({ ...p, start_date: start })) };
    };
    t.net.on("GET", `${API}/subscription_schedules/${id}`, () => jsonResponse(200, body()));
    t.net.on("POST", `${API}/subscription_schedules/${id}`, async (req) => {
      start = Number(new URLSearchParams(await req.text()).get("phases[0][start_date]") ?? start);
      return jsonResponse(200, body());
    });
  }
  t.net.on("GET", `${API}/subscription_schedules/sub_sched_3`, () =>
    jsonResponse(404, { error: { type: "invalid_request_error", code: "resource_missing", message: "x" } }),
  );
  const res = await run(t, { job: "billing_schedule_shift" });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "billing_schedule_shift", processed: 1, failed: 1, skipped: 1 });
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts")[0]?.args, { p_city: null, p_limit: 100 });
  assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args, {
    p_job: "billing_schedule_shift",
    p_status: "partial",
    p_details: { processed: 1, failed: 1, skipped: 1, pending: 0 },
  });
  const update = t.net.calls.find(
    (c) => c.method === "POST" && c.url.endsWith("/subscription_schedules/sub_sched_1"),
  );
  assertEquals(
    update?.headers.get("Idempotency-Key"),
    `stuco:launch-shift:sub_sched_1:g2:${START}:${TARGET_S}`,
  );
});

Deno.test("billing_schedule_shift: the pending list failing is an error heartbeat and a 500", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_job_heartbeat", null);
  t.db.onRpc("svc_pending_schedule_shifts", () => {
    throw sqlError("internal_error");
  });
  const res = await run(t, { job: "billing_schedule_shift" });
  assertEquals(res.status, 500);
  assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args, {
    p_job: "billing_schedule_shift",
    p_status: "error",
    p_details: {},
  });
});

Deno.test("billing_schedule_shift: the cron secret is required; extra fields are stripped", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_job_heartbeat", null);
  t.db.onRpc("svc_pending_schedule_shifts", []);
  const res = await run(t, { job: "billing_schedule_shift" }, {});
  assertEquals(res.status, 401);
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts").length, 0);
  const ok = await run(t, { job: "billing_schedule_shift", city_id: CITY });
  assertEquals(ok.data, { job: "billing_schedule_shift", processed: 0, failed: 0, skipped: 0 });
  // The body never chooses the city: every pending row is read from SQL.
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts")[0]?.args, { p_city: null, p_limit: 100 });
});

Deno.test(
  "guarantee_extend: refused while guarantee_automation is off (P1b), nothing read, no heartbeat",
  async () => {
    assertEquals(FLAG_GATED_JOBS.guarantee_extend, "guarantee_automation");
    using t = createTestHarness();
    t.db.onRpc("svc_job_heartbeat", null);
    t.db.onRpc("svc_guarantee_targets", []);
    const res = await run(t, { job: "guarantee_extend", city_id: CITY });
    assertEquals(res.status, 403);
    assertEquals(res.error?.code, "feature_disabled");
    assertEquals(t.db.rpcCalls("svc_guarantee_targets").length, 0);
    assertEquals(t.db.rpcCalls("svc_job_heartbeat").length, 0);
    assertEquals(t.net.callsTo("api.stripe.com").length, 0);
    t.db.setFlag("guarantee_automation", true);
    const on = await run(t, { job: "guarantee_extend", city_id: CITY });
    assertEquals(on.status, 200);
    assertEquals(t.db.rpcCalls("svc_guarantee_targets").length, 1);
  },
);

Deno.test("retention_storage: an expired data export in the ledger is deleted from `exports`", async () => {
  assertEquals(PERSONAL_BUCKETS.includes("exports"), true);
  using t = createTestHarness();
  t.db.onRpc("svc_job_heartbeat", null);
  t.db.onRpc("svc_queue_retention_storage", 1);
  t.db.onRpc("svc_pending_storage_deletions", [
    { id: 4, bucket: "exports", path: `data/${SUB}/${BIZ}.json`, reason: "export_expiry", attempts: 0 },
  ]);
  t.db.onRpc("svc_confirm_storage_deletion", true);
  using intercept = interceptSupabase((call) =>
    call.method === "DELETE" && call.path.startsWith("/storage/v1/object/") ? jsonResponse(200, []) : null,
  );
  const res = await run(t, { job: "retention_storage" });
  assertEquals(res.data, { job: "retention_storage", processed: 1, failed: 0, skipped: 0 });
  assertEquals(
    intercept.calls.map((c) => [c.path, (c.body as { prefixes: string[] }).prefixes]),
    [["/storage/v1/object/exports", [`data/${SUB}/${BIZ}.json`]]],
  );
  assertEquals(t.db.rpcCalls("svc_confirm_storage_deletion")[0]?.args, {
    p_id: 4,
    p_ok: true,
    p_error_code: null,
  });
});
