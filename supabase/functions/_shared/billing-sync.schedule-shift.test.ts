// Tests for the launch-date schedule shift in _shared/billing-sync.ts (ADM-31, D28; Part 3
// §10.4 "Launch date moved"): rebuildPhases, shiftRenewalScheduleStart, processScheduleShifts.
// Stripe is stubbed through the fetch stub; RPCs through the Supabase fake. No live keys.

import { assert, assertEquals, assertRejects } from "@std/assert";
import { processScheduleShifts, rebuildPhases, shiftRenewalScheduleStart } from "./billing-sync.ts";
import { ApiError } from "./errors.ts";
import type { Stripe } from "./stripe.ts";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  stripeErrorResponse,
  stripeForm,
  type TestHarness,
} from "./testing/mod.ts";

const API = "https://api.stripe.com/v1";
const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const SUB = "5e4d3c2b-1a09-4877-9665-544332211000";
const START = Date.UTC(2028, 8, 1) / 1000; // 1 September 2028
const YEAR = 365 * 86_400;
const TARGET_S = START + 75 * 86_400;
const TARGET = new Date(TARGET_S * 1000).toISOString();

function schedule(id: string, status = "not_started", start = START) {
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
        items: [
          { price: "price_pro_first", quantity: 1 },
          { price: { id: "price_pro_extra" }, quantity: 2 },
        ],
        discounts: [{ coupon: "fp_lifetime_30", discount: null, promotion_code: null }],
        metadata: { stuco_plan: "pro" },
        automatic_tax: { enabled: true },
      },
      {
        start_date: start + YEAR,
        end_date: start + 2 * YEAR,
        items: [{ price: "price_pro_first", quantity: 1 }],
        discounts: [],
        metadata: {},
        automatic_tax: null,
      },
    ],
  };
}

type ScheduleBody = ReturnType<typeof schedule>;

/** Applies an update form's first-phase start to a schedule body (what Stripe would store). */
function applyUpdate(body: ScheduleBody, form: URLSearchParams): ScheduleBody {
  const start = form.get("phases[0][start_date]");
  if (start === null) return body;
  return { ...body, phases: body.phases.map((p, i) => (i === 0 ? { ...p, start_date: Number(start) } : p)) };
}

/**
 * Stateful schedule stub: an update moves the first phase start, and a later GET sees it. A
 * repeated Idempotency-Key replays the first cached response without applying the body, as
 * Stripe does within 24 h.
 */
function stubSchedule(t: TestHarness, id: string, initial: ScheduleBody | Record<string, unknown>): void {
  let current = initial as ScheduleBody;
  const replays = new Map<string, ScheduleBody>();
  t.net.on("GET", `${API}/subscription_schedules/${id}`, () => jsonResponse(200, current));
  t.net.on("POST", `${API}/subscription_schedules/${id}`, async (req) => {
    const key = req.headers.get("Idempotency-Key") ?? "";
    const cached = replays.get(key);
    if (cached !== undefined) return jsonResponse(200, cached);
    current = applyUpdate(current, new URLSearchParams(await req.text()));
    replays.set(key, current);
    return jsonResponse(200, current);
  });
}

function writes(t: TestHarness) {
  return t.net.calls.filter((c) => c.method === "POST" && c.url.includes("api.stripe.com"));
}

Deno.test("rebuildPhases maps every boundary and carries items, coupon, metadata and tax", () => {
  const body = schedule("sub_sched_1") as unknown as Stripe.SubscriptionSchedule;
  const phases = rebuildPhases(body, (s) => s + 10);
  assertEquals(phases[0]?.start_date, START + 10);
  assertEquals(phases[0]?.end_date, START + YEAR + 10);
  assertEquals(phases[1]?.start_date, undefined); // follows the previous end
  assertEquals(phases[1]?.end_date, START + 2 * YEAR + 10);
  assertEquals(phases[0]?.items, [
    { price: "price_pro_first", quantity: 1 },
    { price: "price_pro_extra", quantity: 2 },
  ]);
  assertEquals(phases[0]?.discounts, [{ coupon: "fp_lifetime_30" }]);
  assertEquals(phases[0]?.metadata, { stuco_plan: "pro" });
  assertEquals(phases[0]?.automatic_tax, { enabled: true });
  assertEquals(phases[1]?.discounts, undefined);
  assertEquals(phases[1]?.metadata, undefined);
  assertEquals(phases[1]?.automatic_tax, undefined);
  assert(phases.every((p) => p.proration_behavior === "none"));
});

Deno.test(
  "shiftRenewalScheduleStart moves every boundary by the same delta with a deterministic key",
  async () => {
    using t = createTestHarness();
    stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
    assertEquals(await shiftRenewalScheduleStart("sub_sched_1", TARGET, 3), "shifted");
    const [update] = writes(t);
    assert(update !== undefined);
    const form = stripeForm(update);
    const delta = TARGET_S - START;
    assertEquals(form.get("phases[0][start_date]"), String(TARGET_S));
    assertEquals(form.get("phases[0][end_date]"), String(START + YEAR + delta));
    assertEquals(form.get("phases[1][end_date]"), String(START + 2 * YEAR + delta));
    assertEquals(form.get("phases[0][discounts][0][coupon]"), "fp_lifetime_30");
    assertEquals(form.get("proration_behavior"), "none");
    assertEquals(
      update.headers.get("Idempotency-Key"),
      `stuco:launch-shift:sub_sched_1:g3:${START}:${TARGET_S}`,
    );
  },
);

// Review finding webhooks-billing #1: the key used to depend on the target alone, and the body
// (absolute boundaries) does too, so A→B, B→A, A→B within 24 h replayed the first response and
// the schedule stayed at A while the row was recorded done.
Deno.test("shiftRenewalScheduleStart: A→B→A→B with a new generation per move lands on B", async () => {
  using t = createTestHarness();
  stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
  const back = new Date(START * 1000).toISOString();
  assertEquals(await shiftRenewalScheduleStart("sub_sched_1", TARGET, 1), "shifted");
  assertEquals(await shiftRenewalScheduleStart("sub_sched_1", back, 2), "shifted");
  assertEquals(await shiftRenewalScheduleStart("sub_sched_1", TARGET, 3), "shifted");
  const keys = writes(t).map((c) => c.headers.get("Idempotency-Key"));
  assertEquals(new Set(keys).size, 3);
  const reads = t.net.calls.filter((c) => c.method === "GET").length;
  assertEquals(reads, 6); // one read before and one verification read after each write
});

Deno.test(
  "shiftRenewalScheduleStart: an update Stripe did not apply (replay) throws, never 'shifted'",
  async () => {
    using t = createTestHarness();
    stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
    const back = new Date(START * 1000).toISOString();
    // Same generation for every move: the third write reuses the first key and is replayed.
    assertEquals(await shiftRenewalScheduleStart("sub_sched_1", TARGET, 1), "shifted");
    assertEquals(await shiftRenewalScheduleStart("sub_sched_1", back, 1), "shifted");
    const error = await assertRejects(() => shiftRenewalScheduleStart("sub_sched_1", TARGET, 1), ApiError);
    assertEquals(error.code, "stripe_error");
  },
);

Deno.test("shiftRenewalScheduleStart: a retry of the same move reuses the key", async () => {
  using t = createTestHarness();
  t.net.on("GET", `${API}/subscription_schedules/sub_sched_1`, () =>
    jsonResponse(200, schedule("sub_sched_1")),
  );
  t.net.on("POST", `${API}/subscription_schedules/sub_sched_1`, () =>
    stripeErrorResponse(400, "invalid_request_error", "parameter_invalid"),
  );
  await assertRejects(() => shiftRenewalScheduleStart("sub_sched_1", TARGET, 4), ApiError);
  await assertRejects(() => shiftRenewalScheduleStart("sub_sched_1", TARGET, 4), ApiError);
  const keys = writes(t).map((c) => c.headers.get("Idempotency-Key"));
  assertEquals(keys.length, 2);
  assertEquals(new Set(keys).size, 1);
});

Deno.test("shiftRenewalScheduleStart: already at the target (within 60 s) → no write", async () => {
  using t = createTestHarness();
  stubSchedule(t, "sub_sched_1", schedule("sub_sched_1", "not_started", TARGET_S + 30));
  assertEquals(await shiftRenewalScheduleStart("sub_sched_1", TARGET, 1), "already");
  assertEquals(writes(t).length, 0);
});

Deno.test("shiftRenewalScheduleStart: a started schedule or one without phases is not editable", async () => {
  using t = createTestHarness();
  stubSchedule(t, "sub_sched_1", schedule("sub_sched_1", "active"));
  stubSchedule(t, "sub_sched_2", { ...schedule("sub_sched_2"), phases: [] });
  assertEquals(await shiftRenewalScheduleStart("sub_sched_1", TARGET, 1), "not_editable");
  assertEquals(await shiftRenewalScheduleStart("sub_sched_2", TARGET, 1), "not_editable");
  assertEquals(writes(t).length, 0);
});

Deno.test("shiftRenewalScheduleStart: a Stripe error is thrown as a scrubbed ApiError", async () => {
  using t = createTestHarness();
  t.net.on("GET", `${API}/subscription_schedules/sub_sched_1`, () =>
    jsonResponse(200, schedule("sub_sched_1")),
  );
  t.net.on("POST", `${API}/subscription_schedules/sub_sched_1`, () =>
    stripeErrorResponse(400, "invalid_request_error", "parameter_invalid"),
  );
  const error = await assertRejects(() => shiftRenewalScheduleStart("sub_sched_1", TARGET, 1), ApiError);
  assertEquals(error.code, "stripe_error");
});

/**
 * Answers svc_begin_schedule_shift as SQL would for rows that are still pending at the listed
 * generation and not leased: the lease, and the target re-read from the subscription.
 */
function stubBegin(t: TestHarness, rows: ReturnType<typeof pendingRow>[]): void {
  t.db.onRpc("svc_begin_schedule_shift", (args) => {
    const row = rows.find((r) => r.id === args["p_id"]);
    if (row === undefined || row.generation !== args["p_generation"]) return null;
    return { target_start_at: row.target_start_at, generation: row.generation, lease_seconds: 300 };
  });
}

function pendingRow(id: number, scheduleId: string, target: string | null = TARGET) {
  return {
    id,
    business_id: BIZ,
    subscription_id: SUB,
    stripe_schedule_id: scheduleId,
    target_start_at: target,
    attempts: 0,
    generation: id,
  };
}

Deno.test("processScheduleShifts records done / skipped / failed and passes the city and limit", async () => {
  using t = createTestHarness();
  const rows = [
    pendingRow(1, "sub_sched_1"),
    pendingRow(2, "sub_sched_2"),
    pendingRow(3, "sub_sched_3"),
    pendingRow(4, "sub_sched_4"),
    pendingRow(5, "sub_sched_5", null),
  ];
  t.db.onRpc("svc_pending_schedule_shifts", rows);
  stubBegin(t, rows);
  t.db.onRpc("svc_finish_schedule_shift", (args) => args["p_outcome"]);
  stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
  stubSchedule(t, "sub_sched_2", schedule("sub_sched_2", "not_started", TARGET_S));
  stubSchedule(t, "sub_sched_3", schedule("sub_sched_3", "active"));
  t.net.on("GET", `${API}/subscription_schedules/sub_sched_4`, () =>
    stripeErrorResponse(404, "invalid_request_error", "resource_missing"),
  );
  const counts = await processScheduleShifts(t.context(), { cityId: BIZ, limit: 25 });
  assertEquals(counts, { shifted: 2, failed: 1, skipped: 2, pending: 0, listed: true });
  // The row's generation goes into the Stripe key (review finding webhooks-billing #1).
  assertEquals(
    writes(t)[0]?.headers.get("Idempotency-Key"),
    `stuco:launch-shift:sub_sched_1:g1:${START}:${TARGET_S}`,
  );
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts")[0]?.args, { p_city: BIZ, p_limit: 25 });
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts")[0]?.role, "service");
  const finishes = t.db.rpcCalls("svc_finish_schedule_shift").map((c) => c.args);
  // p_generation lets SQL ignore an outcome for an older move (review finding webhooks-billing #8).
  assertEquals(finishes, [
    { p_id: 1, p_outcome: "done", p_error_code: null, p_generation: 1 },
    { p_id: 2, p_outcome: "done", p_error_code: null, p_generation: 2 },
    { p_id: 3, p_outcome: "skipped", p_error_code: null, p_generation: 3 },
    { p_id: 4, p_outcome: "failed", p_error_code: "stripe_error", p_generation: 4 },
    { p_id: 5, p_outcome: "skipped", p_error_code: null, p_generation: 5 },
  ]);
});

Deno.test("processScheduleShifts stops at the deadline and reports the rest as pending", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_pending_schedule_shifts", [pendingRow(1, "sub_sched_1"), pendingRow(2, "sub_sched_2")]);
  t.db.onRpc("svc_finish_schedule_shift", "done");
  const counts = await processScheduleShifts(t.context(), { limit: 100, deadlineMs: Date.now() - 1 });
  assertEquals(counts, { shifted: 0, failed: 0, skipped: 0, pending: 2, listed: true });
  assertEquals(t.db.rpcCalls("svc_pending_schedule_shifts")[0]?.args, { p_city: null, p_limit: 100 });
  assertEquals(writes(t).length, 0);
});

Deno.test("processScheduleShifts never throws: list failure, bad shape and record failure", async () => {
  {
    using t = createTestHarness();
    t.db.onRpc("svc_pending_schedule_shifts", () => {
      throw sqlError("internal_error");
    });
    assertEquals(await processScheduleShifts(t.context(), { limit: 10 }), {
      shifted: 0,
      failed: 0,
      skipped: 0,
      pending: 0,
      listed: false,
    });
  }
  {
    using t = createTestHarness();
    t.db.onRpc("svc_pending_schedule_shifts", [{ id: "x" }]);
    assertEquals((await processScheduleShifts(t.context(), { limit: 10 })).listed, false);
  }
  {
    using t = createTestHarness();
    const rows = [pendingRow(1, "sub_sched_1"), pendingRow(2, "sub_sched_2", null)];
    t.db.onRpc("svc_pending_schedule_shifts", rows);
    stubBegin(t, rows);
    t.db.onRpc("svc_finish_schedule_shift", () => {
      throw sqlError("not_found");
    });
    stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
    assertEquals(await processScheduleShifts(t.context(), { limit: 10 }), {
      shifted: 0,
      failed: 2,
      skipped: 0,
      pending: 0,
      listed: true,
    });
  }
});

// ---------- Stage G review 2, finding 3: a stale pass never overwrites a newer move ----------

/**
 * A one-row model of private.billing_schedule_shifts as the SQL functions treat it: the listing
 * skips leased rows; begin leases a pending row at the caller's generation and re-reads the
 * target; finish clears the lease and ignores an outcome for an older generation (the row stays
 * pending for the newer move); a launch-date move bumps the generation and the target.
 */
class ShiftQueue {
  generation = 1;
  target = TARGET;
  status: "pending" | "done" | "failed" | "skipped" = "pending";
  leased = false;
  /** When set, the next listing returns this snapshot instead (a processor that listed earlier). */
  staleListing: ReturnType<typeof pendingRow>[] | null = null;

  constructor(t: TestHarness) {
    t.db.onRpc("svc_pending_schedule_shifts", () => {
      if (this.staleListing !== null) {
        const stale = this.staleListing;
        this.staleListing = null;
        return stale;
      }
      return this.status === "pending" && !this.leased ? [this.row()] : [];
    });
    t.db.onRpc("svc_begin_schedule_shift", (args) => {
      if (this.status !== "pending" || this.leased || args["p_generation"] !== this.generation) return null;
      this.leased = true;
      return { target_start_at: this.target, generation: this.generation, lease_seconds: 300 };
    });
    t.db.onRpc("svc_finish_schedule_shift", (args) => {
      if (this.status !== "pending") return this.status;
      this.leased = false;
      if (args["p_generation"] !== this.generation) return "pending";
      if (args["p_outcome"] !== "failed") this.status = args["p_outcome"] as "done" | "skipped";
      return this.status;
    });
  }

  row(): ReturnType<typeof pendingRow> {
    return { ...pendingRow(1, "sub_sched_1", this.target), generation: this.generation };
  }

  /** admin_set_city_launch_date: re-queue at a new generation (an existing lease is kept). */
  move(target: string): void {
    this.generation += 1;
    this.target = target;
    this.status = "pending";
  }
}

function scheduleStart(): Promise<number> {
  return fetch(`${API}/subscription_schedules/sub_sched_1`)
    .then((r) => r.json())
    .then((b: ScheduleBody) => b.phases[0]!.start_date);
}

const TARGET_B_S = TARGET_S + 30 * 86_400;
const TARGET_B = new Date(TARGET_B_S * 1000).toISOString();

Deno.test("processScheduleShifts: a row moved again after listing is skipped by the older pass", async () => {
  using t = createTestHarness();
  stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
  const queue = new ShiftQueue(t);
  const p1Listing = [queue.row()]; // P1 lists (g1, A) and is slow to reach the row
  queue.move(TARGET_B); // the admin corrects the date to B (g2)
  // P2 (the second admin call) moves the schedule to B and records done.
  assertEquals((await processScheduleShifts(t.context(), { limit: 25 })).shifted, 1);
  assertEquals(await scheduleStart(), TARGET_B_S);
  // P1 finally reaches the row with its stale listing: begin refuses g1, nothing is written.
  const writesBefore = writes(t).length;
  queue.staleListing = p1Listing;
  const counts = await processScheduleShifts(t.context(), { limit: 25 });
  assertEquals(counts, { shifted: 0, failed: 0, skipped: 0, pending: 1, listed: true });
  assertEquals(writes(t).length, writesBefore);
  assertEquals(await scheduleStart(), TARGET_B_S);
  assertEquals(queue.status, "done");
});

Deno.test(
  "processScheduleShifts: a move during an in-flight write is not processed concurrently and is re-applied",
  async () => {
    using t = createTestHarness();
    let current = schedule("sub_sched_1");
    const queue = new ShiftQueue(t);
    let p2: Promise<unknown> | null = null;
    t.net.on("GET", `${API}/subscription_schedules/sub_sched_1`, async () => {
      if (p2 === null && queue.leased) {
        // While P1 holds the lease, the admin moves the date to B and P2 runs at once.
        queue.move(TARGET_B);
        p2 = processScheduleShifts(t.context(), { limit: 25 });
        assertEquals(await p2, { shifted: 0, failed: 0, skipped: 0, pending: 0, listed: true });
      }
      return jsonResponse(200, current);
    });
    t.net.on("POST", `${API}/subscription_schedules/sub_sched_1`, async (req) => {
      current = applyUpdate(current, new URLSearchParams(await req.text()));
      return jsonResponse(200, current);
    });

    // P1 writes its (now stale) target A; SQL ignores its outcome and the row stays pending.
    await processScheduleShifts(t.context(), { limit: 25 });
    assert(p2 !== null, "P2 should have run during P1's write");
    assertEquals(queue.status, "pending");
    assertEquals(queue.leased, false);
    // The next pass (the hourly job) applies the newer move.
    assertEquals((await processScheduleShifts(t.context(), { limit: 100 })).shifted, 1);
    assertEquals(current.phases[0]!.start_date, TARGET_B_S);
    assertEquals(queue.status, "done");
  },
);

Deno.test("processScheduleShifts: the target re-read by the begin step wins over the listing", async () => {
  using t = createTestHarness();
  stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
  t.db.onRpc("svc_pending_schedule_shifts", [pendingRow(1, "sub_sched_1", TARGET)]);
  t.db.onRpc("svc_begin_schedule_shift", (args) => ({
    target_start_at: TARGET_B,
    generation: args["p_generation"],
    lease_seconds: 300,
  }));
  t.db.onRpc("svc_finish_schedule_shift", (args) => args["p_outcome"]);
  assertEquals((await processScheduleShifts(t.context(), { limit: 25 })).shifted, 1);
  assertEquals(stripeForm(writes(t)[0]!).get("phases[0][start_date]"), String(TARGET_B_S));
});

Deno.test("processScheduleShifts: begin failing or answering another generation writes nothing", async () => {
  for (const begin of [
    () => {
      throw sqlError("internal_error");
    },
    () => ({ target_start_at: TARGET, generation: 99, lease_seconds: 300 }),
    () => ({ unexpected: true }),
  ]) {
    using t = createTestHarness();
    stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
    t.db.onRpc("svc_pending_schedule_shifts", [pendingRow(1, "sub_sched_1")]);
    t.db.onRpc("svc_begin_schedule_shift", begin);
    t.db.onRpc("svc_finish_schedule_shift", (args) => args["p_outcome"]);
    const counts = await processScheduleShifts(t.context(), { limit: 25 });
    assertEquals(counts.shifted, 0);
    assertEquals(writes(t).length, 0);
    assertEquals(t.db.rpcCalls("svc_finish_schedule_shift").length, 0);
  }
});

Deno.test("shiftRenewalScheduleStart: past the lease write deadline nothing is written", async () => {
  using t = createTestHarness();
  stubSchedule(t, "sub_sched_1", schedule("sub_sched_1"));
  const error = await assertRejects(
    () => shiftRenewalScheduleStart("sub_sched_1", TARGET, 1, Date.now() - 1),
    ApiError,
  );
  assertEquals(error.code, "dependency_unavailable");
  assertEquals(writes(t).length, 0);
});
