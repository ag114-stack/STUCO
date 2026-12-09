// Unit tests for `admin-city-launch-date` (ADM-31, D28; Part 3 §10.3 / §10.4 / §11.6).
// admin_set_city_launch_date and the schedule-shift RPCs are stubbed; Stripe and the Next.js
// revalidation route are stubbed through the fetch stub. No live keys.

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import {
  broadcastCalls,
  createTestHarness,
  jsonResponse,
  sqlError,
  stripeErrorResponse,
  stripeForm,
  type TestHarness,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const CITY = "2c9b5c1e-3f4a-4b6c-8d7e-9f0a1b2c3d4e";
const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const SUB = "5e4d3c2b-1a09-4877-9665-544332211000";
const REASON = "Council licensing delay at the venue";
const NEXT = "https://staging.stuco.app/api/revalidate";
const API = "https://api.stripe.com/v1";
const ADMIN_CLIENT = "web/2027.09.1";
const OLD_START = Date.UTC(2028, 8, 1) / 1000; // schedule starts 1 Sep 2028 (old Year 1 end)
const NEW_LAUNCH = "2027-11-15T09:00:00Z";
const NEW_END = "2028-11-15T09:00:00+00:00"; // new year1_end_at
const NEW_END_S = Date.UTC(2028, 10, 15, 9) / 1000;
const YEAR = 365 * 86_400;
const body = { city_id: CITY, launch_at: NEW_LAUNCH, reason: REASON };

function harness(): TestHarness {
  return createTestHarness({ env: { REVALIDATE_SECRET: "test-revalidate-secret-0123456789abcdef" } });
}

function launchResult(extra: Record<string, unknown> = {}) {
  return {
    changed: true,
    city_id: CITY,
    launch_at: "2027-11-15T09:00:00+00:00",
    previous_launch_at: "2027-09-01T09:00:00+00:00",
    guarantee_deadline: "2028-05-15T09:00:00.123456+00:00",
    subscriptions_shifted: 3,
    schedule_shifts_queued: 2,
    refund_flags_raised: 0,
    refund_flags_cleared: 0,
    revalidate_tags: ["city:bath"],
    ...extra,
  };
}

function schedule(id: string, status = "not_started", start = OLD_START) {
  return {
    id,
    object: "subscription_schedule",
    status,
    customer: "cus_1",
    metadata: { business_id: BIZ },
    phases: [
      {
        start_date: start,
        end_date: start + YEAR,
        items: [{ price: "price_pro_first", quantity: 1 }],
        discounts: [{ coupon: "fp_lifetime_30", discount: null, promotion_code: null }],
        metadata: {},
        automatic_tax: { enabled: true },
      },
      {
        start_date: start + YEAR,
        end_date: start + 2 * YEAR,
        items: [{ price: "price_pro_first", quantity: 1 }],
        discounts: [{ coupon: "fp_lifetime_30", discount: null, promotion_code: null }],
        metadata: {},
        automatic_tax: { enabled: true },
      },
    ],
  };
}

function pendingRow(id: number, scheduleId: string) {
  return {
    id,
    business_id: BIZ,
    subscription_id: SUB,
    stripe_schedule_id: scheduleId,
    target_start_at: NEW_END,
    attempts: 0,
    generation: 1,
  };
}

interface Setup {
  readonly result?: Record<string, unknown>;
  readonly pending?: unknown[];
  readonly schedules?: Record<string, unknown | Response>;
  readonly next?: number;
}

function setup(t: TestHarness, s: Setup = {}) {
  t.db.onRpc("admin_set_city_launch_date", launchResult(s.result));
  t.db.onRpc(
    "svc_pending_schedule_shifts",
    s.pending ?? [pendingRow(1, "sub_sched_1"), pendingRow(2, "sub_sched_2")],
  );
  t.db.onRpc("svc_finish_schedule_shift", (args) => args["p_outcome"]);
  // The begin step leases the row and re-reads the target (Stage G review 2, finding 3).
  t.db.onRpc("svc_begin_schedule_shift", (args) => ({
    target_start_at: NEW_END,
    generation: args["p_generation"],
    lease_seconds: 300,
  }));
  const schedules = s.schedules ?? {
    sub_sched_1: schedule("sub_sched_1"),
    sub_sched_2: schedule("sub_sched_2"),
  };
  for (const [id, value] of Object.entries(schedules)) {
    // Stateful: an update moves the first phase start, so the verification read sees it.
    let current = value;
    t.net.on("GET", `${API}/subscription_schedules/${id}`, () =>
      current instanceof Response ? current.clone() : jsonResponse(200, current),
    );
    t.net.on("POST", `${API}/subscription_schedules/${id}`, async (req) => {
      if (current instanceof Response) return jsonResponse(200, {});
      const start = new URLSearchParams(await req.text()).get("phases[0][start_date]");
      const body = current as ReturnType<typeof schedule>;
      if (start !== null) {
        current = {
          ...body,
          phases: body.phases.map((p, i) => (i === 0 ? { ...p, start_date: Number(start) } : p)),
        };
      }
      return jsonResponse(200, current);
    });
  }
  t.net.on("POST", NEXT, () => jsonResponse(s.next ?? 200, {}));
}

function invoke(t: TestHarness, user: { jwt: string } | undefined, b: unknown = body, key?: string) {
  return t.invoke(options, handler, {
    body: b,
    ...(user === undefined ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: ADMIN_CLIENT,
  });
}

function stripeWrites(t: TestHarness) {
  return t.net.calls.filter((c) => c.method === "POST" && c.url.includes("api.stripe.com"));
}

Deno.test("admin-city-launch-date: moves the date, shifts both schedules, revalidates the city", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  setup(t);
  const res = await invoke(t, admin, { ...body, reason: `  ${REASON}  ` });
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    city_id: CITY,
    changed: true,
    launch_at: "2027-11-15T09:00:00Z",
    previous_launch_at: "2027-09-01T09:00:00Z",
    guarantee_deadline: "2028-05-15T09:00:00.123456Z",
    subscriptions_shifted: 3,
    schedules: { shifted: 2, failed: 0, skipped: 0, pending: 0 },
    refund_flags: { raised: 0, cleared: 0 },
    revalidated: true,
  });
  // The move runs through the admin's own session (private.is_admin, auth.uid()).
  const call = t.db.rpcCalls("admin_set_city_launch_date")[0];
  assertEquals(call?.role, "user");
  assertEquals(call?.userId, admin.id);
  assertEquals(call?.args, { p_city: CITY, p_launch_at: NEW_LAUNCH, p_reason: REASON });
  // Billing-sync uses the service client, for this city only.
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts")[0]?.role, "service");
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts")[0]?.args, { p_city: CITY, p_limit: 25 });
  const writes = stripeWrites(t);
  assertEquals(writes.length, 2);
  const form = stripeForm(writes[0]!);
  const delta = NEW_END_S - OLD_START;
  assertEquals(form.get("phases[0][start_date]"), String(NEW_END_S));
  assertEquals(form.get("phases[0][end_date]"), String(OLD_START + YEAR + delta));
  assertEquals(form.get("phases[1][end_date]"), String(OLD_START + 2 * YEAR + delta));
  assertEquals(form.get("phases[0][discounts][0][coupon]"), "fp_lifetime_30");
  assertEquals(form.get("proration_behavior"), "none");
  assertEquals(
    writes[0]!.headers.get("Idempotency-Key"),
    `stuco:launch-shift:sub_sched_1:g1:${OLD_START}:${NEW_END_S}`,
  );
  assertEquals(
    t.db.rpcCalls("svc_finish_schedule_shift").map((c) => c.args["p_outcome"]),
    ["done", "done"],
  );
  const reval = t.net.callsTo("/api/revalidate");
  assertEquals(reval.length, 1);
  assertEquals(JSON.parse(reval[0]!.bodyText), { tags: ["city:bath"] });
  assertEquals(broadcastCalls(t.net).length, 0); // no refund flags raised
  assertEquals(res.logLine?.["entity_id"], CITY);
  t.logs.assertNotContains(REASON, "city:bath", admin.jwt);
});

Deno.test("admin-city-launch-date: caller checks run before the body is read or SQL is called", async () => {
  const cases: [string, (t: TestHarness) => { jwt: string } | undefined, number, string][] = [
    ["no session", () => undefined, 401, "unauthenticated"],
    ["student", (t) => t.db.addUser({ aal: "aal2", claim: { roles: ["student"] } }), 403, "forbidden"],
    ["no MFA", (t) => t.db.addUser({ aal: "aal1", adminRole: "super_admin" }), 403, "mfa_required"],
    ["moderator", (t) => t.db.addUser({ aal: "aal2", adminRole: "moderator" }), 403, "forbidden"],
    ["finance", (t) => t.db.addUser({ aal: "aal2", adminRole: "finance" }), 403, "forbidden"],
  ];
  for (const [label, make, status, code] of cases) {
    using t = harness();
    setup(t);
    const res = await invoke(t, make(t), { city_id: "x" });
    assertEquals(res.status, status, label);
    assertEquals(res.error?.code, code, label);
    assertEquals(t.db.rpcCalls("admin_set_city_launch_date").length, 0, label);
    assertEquals(t.db.idempotency.size, 0, label);
  }
});

Deno.test("admin-city-launch-date: missing key → 400; bad body → 422; oversized → 413", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  setup(t);
  const missing = await t.invoke(options, handler, {
    body,
    user: admin,
    idempotencyKey: null,
    client: ADMIN_CLIENT,
  });
  assertEquals(missing.status, 400);
  assertEquals(missing.error?.code, "idempotency_key_required");
  const bad = await invoke(t, admin, { city_id: CITY, launch_at: "next autumn", reason: "x" });
  assertEquals(bad.status, 422);
  assertEquals(Object.keys(bad.error?.details?.["fields"] as object).sort(), ["launch_at", "reason"]);
  const big = await invoke(t, admin, { ...body, pad: "x".repeat(70 * 1024) });
  assertEquals(big.status, 413);
  assertEquals(t.db.rpcCalls("admin_set_city_launch_date").length, 0);
});

Deno.test("admin-city-launch-date: SQL refusals pass through and nothing else runs", async () => {
  for (const [code, status, details] of [
    ["not_allowed", 403, { reason: "city_launched" }],
    ["not_found", 404, undefined],
    ["reason_required", 422, undefined],
    ["validation_failed", 422, { field: "launch_at" }],
  ] as const) {
    using t = harness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    setup(t);
    t.db.onRpc("admin_set_city_launch_date", () => {
      throw sqlError(code, details);
    });
    const res = await invoke(t, admin);
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
    assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts").length, 0, code);
    assertEquals(stripeWrites(t).length, 0, code);
    assertEquals(t.net.callsTo("/api/revalidate").length, 0, code);
  }
});

Deno.test("admin-city-launch-date: schedule already at the target → no write, done", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  setup(t, {
    pending: [pendingRow(1, "sub_sched_1")],
    schedules: { sub_sched_1: schedule("sub_sched_1", "not_started", NEW_END_S) },
  });
  const res = await invoke(t, admin);
  assertEquals((res.data as { schedules: unknown }).schedules, {
    shifted: 1,
    failed: 0,
    skipped: 0,
    pending: 0,
  });
  assertEquals(stripeWrites(t).length, 0);
  assertEquals(t.db.rpcCalls("svc_finish_schedule_shift")[0]?.args["p_outcome"], "done");
});

Deno.test(
  "admin-city-launch-date: a started schedule is skipped; a Stripe failure is failed but still 200",
  async () => {
    using t = harness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    setup(t, {
      schedules: {
        sub_sched_1: schedule("sub_sched_1", "active"),
        sub_sched_2: stripeErrorResponse(404, "invalid_request_error", "resource_missing"),
      },
    });
    const res = await invoke(t, admin);
    assertEquals(res.status, 200);
    assertEquals((res.data as { schedules: unknown }).schedules, {
      shifted: 0,
      failed: 1,
      skipped: 1,
      pending: 0,
    });
    assertEquals(
      t.db.rpcCalls("svc_finish_schedule_shift").map((c) => [c.args["p_outcome"], c.args["p_error_code"]]),
      [
        ["skipped", null],
        ["failed", "stripe_error"],
      ],
    );
    assertEquals(stripeWrites(t).length, 0);
  },
);

Deno.test("admin-city-launch-date: the pending list failing leaves the queued count as pending", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  setup(t);
  t.db.onRpc("svc_pending_schedule_shifts", () => {
    throw sqlError("internal_error");
  });
  const res = await invoke(t, admin);
  assertEquals(res.status, 200);
  assertEquals((res.data as { schedules: unknown }).schedules, {
    shifted: 0,
    failed: 0,
    skipped: 0,
    pending: 2,
  });
});

Deno.test("admin-city-launch-date: changed false still processes the re-queued rows", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  setup(t, {
    result: {
      changed: false,
      previous_launch_at: "2027-11-15T09:00:00+00:00",
      subscriptions_shifted: 0,
      schedule_shifts_queued: 1,
    },
    pending: [pendingRow(9, "sub_sched_1")],
  });
  const res = await invoke(t, admin);
  const data = res.data as { changed: boolean; schedules: unknown };
  assertEquals(data.changed, false);
  assertEquals(data.schedules, { shifted: 1, failed: 0, skipped: 0, pending: 0 });
  assertEquals(stripeWrites(t).length, 1);
});

Deno.test("admin-city-launch-date: a revalidation failure does not change the 200", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  setup(t, { next: 500 });
  const res = await invoke(t, admin);
  assertEquals(res.status, 200);
  assertEquals((res.data as { revalidated: boolean }).revalidated, false);
});

Deno.test(
  "admin-city-launch-date: refund flags raised → one admin:queue broadcast; replay sends nothing again",
  async () => {
    using t = harness();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    setup(t, { result: { refund_flags_raised: 2, refund_flags_cleared: 1 } });
    const key = crypto.randomUUID();
    const first = await invoke(t, admin, body, key);
    assertEquals((first.data as { refund_flags: unknown }).refund_flags, { raised: 2, cleared: 1 });
    assertEquals(t.db.broadcasts, [
      {
        topic: "admin:queue",
        event: "fp_refund_flags",
        payload: { city_id: CITY, raised: 2 },
        private: true,
      },
    ]);
    const again = await invoke(t, admin, body, key);
    assertEquals(again.status, 200);
    assertEquals(again.meta?.replayed, true);
    assertEquals(again.data, first.data);
    assertEquals(t.db.rpcCalls("admin_set_city_launch_date").length, 1);
    assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts").length, 1);
    assertEquals(stripeWrites(t).length, 2);
    assertEquals(t.net.callsTo("/api/revalidate").length, 1);
    assertEquals(broadcastCalls(t.net).length, 1);
  },
);

Deno.test("admin-city-launch-date: the shared admin rate limit applies", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  setup(t);
  t.db.rateLimitHits.set(rateLimitKey("admin", admin.id), RATE_LIMITS.admin.max);
  const res = await invoke(t, admin);
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("admin_set_city_launch_date").length, 0);
});

Deno.test("admin-city-launch-date: an unexpected RPC shape is a 500 with no Stripe call", async () => {
  using t = harness();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "sales" });
  setup(t);
  t.db.onRpc("admin_set_city_launch_date", { changed: true });
  const res = await invoke(t, admin);
  assertEquals(res.status, 500);
  assert(stripeWrites(t).length === 0);
});
