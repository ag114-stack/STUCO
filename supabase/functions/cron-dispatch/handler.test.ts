// Tests for `cron-dispatch` (API Appendix A1). No network, database or environment: the shared
// harness fakes Supabase, Stripe and PostHog; Storage, the Auth admin API and table writes are
// routed by ./test_helpers.ts.

import { assert, assertEquals, assertExists } from "@std/assert";
import {
  createTestHarness,
  jsonResponse,
  POSTHOG_EU_API,
  sqlError,
  STRIPE_API,
  stripeErrorResponse,
  type TestHarness,
  TEST_CRON_SECRET,
} from "../_shared/testing/mod.ts";
import { addMonthsUtc } from "./common.ts";
import { handler, heartbeatStatus, options, REFUSED_JOBS } from "./handler.ts";
import { safeStoragePath } from "./storage.ts";
import { AUDIT_ACTION, LOOKUP_KEYS, mapStripeStatus } from "./reconcile.ts";
import { created, interceptSupabase, type InterceptedCall, type Interceptor } from "./test_helpers.ts";

const CRON_HEADERS = { "x-cron-secret": TEST_CRON_SECRET };
const U1 = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const U2 = "7a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d";
const U3 = "8b3c4d5e-6f7a-4b2c-8d3e-4f5a6b7c8d9e";
const A1 = "a1a1a1a1-0000-4000-8000-000000000001";
const A2 = "a2a2a2a2-0000-4000-8000-000000000002";
const CITY = "c1c1c1c1-0000-4000-8000-0000000000c1";
const B1 = "b1b1b1b1-0000-4000-8000-0000000000b1";
const B2 = "b2b2b2b2-0000-4000-8000-0000000000b2";
const B3 = "b3b3b3b3-0000-4000-8000-0000000000b3";

/** Harnesses whose test registers its own svc_job_heartbeat handler. */
const customHeartbeat = new WeakSet<TestHarness>();

function run(t: TestHarness, body: unknown, headers: Record<string, string> = CRON_HEADERS) {
  if (!customHeartbeat.has(t)) t.db.onRpc("svc_job_heartbeat", null);
  return t.invoke(options, handler, { body, headers, client: null, idempotencyKey: null });
}

/** One ledger object as svc_prepare_account_deletion / svc_pending_storage_deletions return it. */
function object(id: number, path: string, bucket = "case-attachments") {
  return { id, bucket, path };
}

/** A sequence of side effects across RPCs, storage, PostHog and Auth, for order assertions. */
function sequence() {
  const steps: string[] = [];
  return { steps, push: (s: string) => steps.push(s) };
}

interface DeletionSetup {
  prepare?: (user: string) => unknown;
  storage?: (call: InterceptedCall) => Response;
  authDelete?: (user: string) => Response;
  pending?: string[];
  posthog?: () => Response;
}

function deletionSetup(t: TestHarness, s: DeletionSetup = {}) {
  const seq = sequence();
  t.db.onRpc("svc_prepare_account_deletion", (args) => {
    const user = String(args["p_user"]);
    seq.push(`prepare:${user}`);
    return (
      s.prepare?.(user) ?? {
        storage_paths: [`reports/${user}/photo.jpg`],
        storage_objects: [object(user === U1 ? 1 : 2, `reports/${user}/photo.jpg`)],
        kind: "student",
        analytics_id: A1,
        analytics_ids: [A1],
      }
    );
  });
  t.db.onRpc("svc_pending_analytics_deletions", () =>
    (s.pending ?? [A1]).map((id) => ({
      analytics_id: id,
      subject_kind: "student",
      requested_at: new Date().toISOString(),
      attempts: 0,
    })),
  );
  t.db.onRpc("svc_confirm_storage_deletion", (args) => {
    seq.push(`storage_confirm:${String(args["p_id"])}:${String(args["p_ok"])}`);
    return true;
  });
  t.db.onRpc("svc_confirm_analytics_deletion", (args) => {
    seq.push(`confirm:${String(args["p_analytics_id"])}:${String(args["p_ok"])}`);
    return true;
  });
  t.net.on("POST", POSTHOG_EU_API, () => {
    seq.push("posthog");
    return s.posthog?.() ?? jsonResponse(202, { persons_found: 1 });
  });
  const intercept = interceptSupabase((call) => {
    if (call.method === "POST" && call.path === "/rest/v1/audit_log") return created();
    const storage = /^\/storage\/v1\/object\/([a-z-]+)$/.exec(call.path);
    if (storage !== null && call.method === "DELETE") {
      seq.push(`storage:${storage[1]}`);
      return s.storage?.(call) ?? jsonResponse(200, []);
    }
    const admin = /^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/.exec(call.path);
    if (admin !== null) {
      const user = admin[1] as string;
      if (call.method === "GET")
        return jsonResponse(200, { id: user, aud: "authenticated", role: "authenticated" });
      if (call.method === "DELETE") {
        seq.push(`auth_delete:${user}`);
        return s.authDelete?.(user) ?? jsonResponse(200, {});
      }
    }
    return null;
  });
  return { seq, intercept };
}

// ---------- Authentication and validation ----------

Deno.test("cron-dispatch: 401 without or with a wrong x-cron-secret, before reading the body", async () => {
  using t = createTestHarness();
  const none = await run(t, { job: "billing_reconcile" }, {});
  assertEquals(none.status, 401);
  assertEquals(none.error?.code, "unauthenticated");
  const wrong = await run(t, { job: "nonsense" }, { "x-cron-secret": "x".repeat(40) });
  assertEquals(wrong.status, 401); // not 422: the body is never read for an unauthenticated caller
  const user = t.db.addUser({ claim: { roles: ["student"] }, adminRole: "super_admin", aal: "aal2" });
  const admin = await t.invoke(options, handler, {
    body: { job: "billing_reconcile" },
    user,
    client: null,
    idempotencyKey: null,
  });
  assertEquals(admin.status, 401);
  assertEquals(t.db.rpcNames(), []);
});

Deno.test("cron-dispatch: 422 validation_failed for unknown jobs and bad fields", async () => {
  using t = createTestHarness();
  const bodies: unknown[] = [
    {},
    { job: "drop_tables" },
    { job: "guarantee_extend" },
    { job: "guarantee_extend", city_id: "not-a-uuid" },
    { job: "account_delete_finalise" },
    { job: "account_delete_finalise", user_ids: ["nope"] },
    { job: "account_delete_finalise", user_ids: Array.from({ length: 201 }, () => U1) },
    { job: "business_user_delete", user_ids: "x" },
    { job: "partner_statements", period: "2027-9" },
    "not json {",
  ];
  for (const body of bodies) {
    const res = await run(t, body);
    assertEquals(res.status, 422, JSON.stringify(body));
    assertEquals(res.error?.code, "validation_failed");
  }
  assertEquals(t.db.rpcNames(), []);
});

Deno.test("cron-dispatch: P1b and LATER jobs are refused with 403 feature_disabled", async () => {
  using t = createTestHarness();
  const bodies = [
    { job: "billing_phase_sync" },
    { job: "partner_statements", period: "2027-09" },
    { job: "acting_owner_reminders" },
  ];
  assertEquals(REFUSED_JOBS.size, bodies.length);
  for (const body of bodies) {
    const res = await run(t, body);
    assertEquals(res.status, 403, body.job);
    assertEquals(res.error?.code, "feature_disabled");
  }
  assertEquals(t.db.rpcNames(), []);
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
});

Deno.test("cron-dispatch: runs during maintenance and needs no Idempotency-Key", async () => {
  using t = createTestHarness();
  using _d = deletionSetup(t, { pending: [] }).intercept;
  t.db.setMaintenance("all");
  const res = await run(t, { job: "account_delete_finalise", user_ids: [] });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "account_delete_finalise", processed: 0, failed: 0, skipped: 0 });
  assertEquals(res.logLine?.["user_type"], "service");
});

// ---------- Heartbeats ----------

Deno.test("cron-dispatch: every job that ran writes its dispatch heartbeat with counts only", async () => {
  using t = createTestHarness();
  customHeartbeat.add(t);
  t.db.onRpc("svc_job_heartbeat", null);
  using _d = deletionSetup(t, { pending: [] }).intercept;
  const res = await run(t, { job: "account_delete_finalise", user_ids: [U1] });
  assertEquals(res.status, 200);
  const beat = t.db.rpcCalls("svc_job_heartbeat");
  assertEquals(
    beat.map((c) => [c.role, c.args]),
    [
      [
        "service",
        {
          p_job: "account_delete_finalise",
          p_status: "ok",
          p_details: { processed: 1, failed: 0, skipped: 0 },
        },
      ],
    ],
  );
  // Refused and invalid jobs did not run: no heartbeat.
  await run(t, { job: "acting_owner_reminders" });
  await run(t, { job: "nope" });
  assertEquals(t.db.rpcCalls("svc_job_heartbeat").length, 1);
});

Deno.test(
  "cron-dispatch: heartbeat status, a thrown job, and a heartbeat that cannot be written",
  async () => {
    assertEquals(heartbeatStatus({ processed: 3, failed: 0, skipped: 1 }), "ok");
    assertEquals(heartbeatStatus({ processed: 3, failed: 1, skipped: 0 }), "partial");
    assertEquals(heartbeatStatus({ processed: 0, failed: 2, skipped: 5 }), "error");
    {
      // The job throws (the analytics ledger read is fine, the guarantee RPC is not): `error`.
      using t = createTestHarness();
      customHeartbeat.add(t);
      t.db.onRpc("svc_job_heartbeat", null);
      t.db.setFlag("guarantee_automation", true);
      t.db.onRpc("svc_guarantee_targets", () => {
        throw sqlError("internal_error");
      });
      const res = await run(t, { job: "guarantee_extend", city_id: CITY });
      assertEquals(res.status, 500);
      assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args, {
        p_job: "guarantee_extend",
        p_status: "error",
        p_details: {},
      });
    }
    {
      // A heartbeat failure never changes the job's answer.
      using t = createTestHarness();
      customHeartbeat.add(t);
      t.db.onRpc("svc_job_heartbeat", () => {
        throw sqlError("internal_error");
      });
      t.db.setFlag("guarantee_automation", true);
      t.db.onRpc("svc_guarantee_targets", []);
      const res = await run(t, { job: "guarantee_extend", city_id: CITY });
      assertEquals(res.data, { job: "guarantee_extend", processed: 0, failed: 0, skipped: 0 });
    }
  },
);

// ---------- retention_storage ----------

function retentionSetup(
  t: TestHarness,
  pending: Record<string, unknown>[],
  storage?: (c: InterceptedCall) => Response,
) {
  t.db.onRpc("svc_queue_retention_storage", 2);
  t.db.onRpc("svc_pending_storage_deletions", pending);
  t.db.onRpc("svc_confirm_storage_deletion", true);
  return interceptSupabase((call) => {
    if (call.method === "DELETE" && call.path.startsWith("/storage/v1/object/")) {
      return storage?.(call) ?? jsonResponse(200, []);
    }
    return null;
  });
}

Deno.test(
  "retention_storage: queues expired report photos, then removes and confirms every pending object",
  async () => {
    using t = createTestHarness();
    customHeartbeat.add(t);
    t.db.onRpc("svc_job_heartbeat", null);
    using intercept = retentionSetup(t, [
      { ...object(7, "cases/c1/p.jpg"), reason: "retention", attempts: 0 },
      { ...object(8, "cases/c2/p.jpg"), reason: "retention", attempts: 0 },
      { ...object(9, `ids/${U1}/x.jpg`, "id-photos"), reason: "account_deletion", attempts: 2 },
    ]);
    const res = await run(t, { job: "retention_storage" });
    assertEquals(res.status, 200);
    assertEquals(res.data, { job: "retention_storage", processed: 3, failed: 0, skipped: 0 });
    assertEquals(t.db.rpcCalls("svc_queue_retention_storage")[0]?.args, { p_limit: 500 });
    assertEquals(t.db.rpcCalls("svc_pending_storage_deletions")[0]?.args, { p_limit: 200 });
    assertEquals(
      intercept.calls.map((c) => [c.path, (c.body as { prefixes: string[] }).prefixes]),
      [
        ["/storage/v1/object/case-attachments", ["cases/c1/p.jpg", "cases/c2/p.jpg"]],
        ["/storage/v1/object/id-photos", [`ids/${U1}/x.jpg`]],
      ],
    );
    assertEquals(
      t.db.rpcCalls("svc_confirm_storage_deletion").map((c) => c.args["p_id"]),
      [7, 8, 9],
    );
    // The heartbeat carries the queued count too; the response does not.
    assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args["p_details"], {
      processed: 3,
      failed: 0,
      skipped: 0,
      queued: 2,
    });
    for (const c of t.db.calls.filter((c) => c.kind === "rpc")) assertEquals(c.role, "service");
    t.logs.assertNotContains("cases/", "ids/");
  },
);

Deno.test("retention_storage: a Storage failure is recorded and left pending (partial)", async () => {
  using t = createTestHarness();
  customHeartbeat.add(t);
  t.db.onRpc("svc_job_heartbeat", null);
  using _i = retentionSetup(
    t,
    [
      { ...object(7, "cases/c1/p.jpg"), reason: "retention", attempts: 0 },
      { ...object(9, "ids/u/x.jpg", "id-photos"), reason: "account_deletion", attempts: 0 },
    ],
    (call) =>
      call.path.endsWith("/id-photos") ? jsonResponse(500, { message: "boom" }) : jsonResponse(200, []),
  );
  const res = await run(t, { job: "retention_storage" });
  assertEquals(res.data, { job: "retention_storage", processed: 1, failed: 1, skipped: 0 });
  assertEquals(
    t.db.rpcCalls("svc_confirm_storage_deletion").map((c) => c.args),
    [
      { p_id: 7, p_ok: true, p_error_code: null },
      { p_id: 9, p_ok: false, p_error_code: "provider_error" },
    ],
  );
  assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args["p_status"], "partial");
});

// ---------- account_delete_finalise / business_user_delete ----------

Deno.test("deletion: prepare → storage → PostHog → confirm → auth delete, in that order", async () => {
  using t = createTestHarness();
  const { seq, intercept } = deletionSetup(t, { pending: [A1, A2] });
  using _i = intercept;
  const res = await run(t, { job: "account_delete_finalise", user_ids: [U1, U2] });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "account_delete_finalise", processed: 2, failed: 0, skipped: 0 });
  assertEquals(seq.steps, [
    `prepare:${U1}`,
    "storage:case-attachments",
    "storage_confirm:1:true",
    `prepare:${U2}`,
    "storage:case-attachments",
    "storage_confirm:2:true",
    "posthog",
    `confirm:${A1}:true`,
    `confirm:${A2}:true`,
    `auth_delete:${U1}`,
    `auth_delete:${U2}`,
  ]);
  const storage = intercept.calls.find((c) => c.path === "/storage/v1/object/case-attachments");
  assertEquals(storage?.body, { prefixes: [`reports/${U1}/photo.jpg`] });
  const posthog = t.net.callsTo("eu.posthog.com")[0];
  assertExists(posthog);
  assertEquals((JSON.parse(posthog.bodyText) as { distinct_ids: string[] }).distinct_ids, [A1, A2]);
  assertEquals(t.db.rpcCalls("svc_pending_analytics_deletions")[0]?.args, { p_limit: 200 });
  for (const c of t.db.calls.filter((c) => c.kind === "rpc")) assertEquals(c.role, "service");
  t.logs.assertNotContains(`reports/${U1}`);
});

Deno.test(
  "deletion: users not due (deletion_not_due, last_owner, not_found) are skipped, never deleted",
  async () => {
    using t = createTestHarness();
    const { seq, intercept } = deletionSetup(t, {
      prepare: (user) => {
        if (user === U1) throw sqlError("deletion_not_due");
        if (user === U2) throw sqlError("last_owner");
        throw sqlError("not_found");
      },
      pending: [],
    });
    using _i = intercept;
    const res = await run(t, { job: "account_delete_finalise", user_ids: [U1, U2, U3] });
    assertEquals(res.data, { job: "account_delete_finalise", processed: 0, failed: 0, skipped: 3 });
    assertEquals(
      seq.steps.filter((s) => s.startsWith("auth_delete") || s.startsWith("storage")),
      [],
    );
  },
);

Deno.test("deletion: an unexpected prepare error fails that user only", async () => {
  using t = createTestHarness();
  const { intercept } = deletionSetup(t, {
    prepare: (user) => {
      if (user === U1) throw sqlError("internal_error");
      return {
        storage_paths: [],
        storage_objects: [],
        kind: "student",
        analytics_id: null,
        analytics_ids: [],
      };
    },
    pending: [],
  });
  using _i = intercept;
  const res = await run(t, { job: "account_delete_finalise", user_ids: [U1, U2] });
  assertEquals(res.data, { job: "account_delete_finalise", processed: 1, failed: 1, skipped: 0 });
  assertEquals(intercept.callsTo("DELETE", `/auth/v1/admin/users/${U1}`).length, 0);
  assertEquals(intercept.callsTo("DELETE", `/auth/v1/admin/users/${U2}`).length, 1);
  // No storage paths → no storage call.
  assertEquals(intercept.calls.filter((c) => c.path.startsWith("/storage/")).length, 0);
});

Deno.test(
  "deletion: a storage failure stays pending in the ledger and no longer holds back the auth user",
  async () => {
    using t = createTestHarness();
    const { intercept } = deletionSetup(t, {
      pending: [],
      prepare: (user) => ({
        storage_paths: [],
        storage_objects: [
          object(user === U1 ? 11 : 21, `reports/${user}/a.jpg`),
          object(user === U1 ? 12 : 22, `ids/${user}/b.jpg`, "id-photos"),
        ],
        kind: "student",
        analytics_ids: [],
      }),
      storage: (call) => {
        const prefixes = (call.body as { prefixes: string[] }).prefixes;
        if (call.path.endsWith("/id-photos")) {
          // A missing bucket means nothing to delete: confirmed.
          return jsonResponse(400, {
            statusCode: "404",
            error: "Bucket not found",
            message: "Bucket not found",
          });
        }
        return prefixes.some((p) => p.includes(U1))
          ? jsonResponse(500, { message: "boom" })
          : jsonResponse(200, []);
      },
    });
    using _i = intercept;
    const res = await run(t, { job: "account_delete_finalise", user_ids: [U1, U2] });
    // Both users are deleted (fn_integ #20: the ledger keeps the retry); U1's photo failed.
    assertEquals(res.data, { job: "account_delete_finalise", processed: 2, failed: 1, skipped: 0 });
    assertEquals(intercept.callsTo("DELETE", `/auth/v1/admin/users/${U1}`).length, 1);
    assertEquals(intercept.callsTo("DELETE", `/auth/v1/admin/users/${U2}`).length, 1);
    const confirms = t.db.rpcCalls("svc_confirm_storage_deletion").map((c) => c.args);
    assertEquals(
      confirms.sort((x, y) => Number(x["p_id"]) - Number(y["p_id"])),
      [
        { p_id: 11, p_ok: false, p_error_code: "provider_error" },
        { p_id: 12, p_ok: true, p_error_code: null },
        { p_id: 21, p_ok: true, p_error_code: null },
        { p_id: 22, p_ok: true, p_error_code: null },
      ],
    );
    // No audit row any more: the ledger is the record (no path, bucket or user id written).
    assertEquals(intercept.callsTo("POST", "/rest/v1/audit_log").length, 0);
    t.logs.assertNotContains("reports/", "ids/");
  },
);

Deno.test("deletion: unsafe storage paths are never sent and are recorded as unsafe_path", async () => {
  using t = createTestHarness();
  const { intercept } = deletionSetup(t, {
    pending: [],
    prepare: (user) => ({
      storage_paths: [],
      storage_objects: [
        object(1, `reports/${user}/a.jpg`),
        object(2, "../other-user/secret.jpg"),
        object(3, `reports/${user}/b.jpg`),
      ],
      kind: "student",
      analytics_ids: [],
    }),
  });
  using _i = intercept;
  const res = await run(t, { job: "account_delete_finalise", user_ids: [U1] });
  assertEquals(res.data, { job: "account_delete_finalise", processed: 1, failed: 1, skipped: 0 });
  const sent = intercept.calls
    .filter((c) => c.path.startsWith("/storage/"))
    .map((c) => (c.body as { prefixes: string[] }).prefixes);
  assertEquals(sent, [[`reports/${U1}/a.jpg`, `reports/${U1}/b.jpg`]]);
  assertEquals(t.db.rpcCalls("svc_confirm_storage_deletion").find((c) => c.args["p_id"] === 2)?.args, {
    p_id: 2,
    p_ok: false,
    p_error_code: "unsafe_path",
  });
  assert(safeStoragePath("reports/u/1.jpg"));
  for (const bad of ["", "/abs", "a//b", "a/./b", "a/../b", "a\\b", "a\u0000b", "x".repeat(1025)]) {
    assert(!safeStoragePath(bad), bad);
  }
});

Deno.test("deletion: an object whose confirmation fails is counted as failed", async () => {
  using t = createTestHarness();
  const { intercept } = deletionSetup(t, { pending: [] });
  using _i = intercept;
  t.db.onRpc("svc_confirm_storage_deletion", () => {
    throw sqlError("internal_error");
  });
  const res = await run(t, { job: "account_delete_finalise", user_ids: [U1] });
  assertEquals(res.data, { job: "account_delete_finalise", processed: 1, failed: 1, skipped: 0 });
});

Deno.test(
  "deletion: a PostHog failure is recorded in the ledger and never blocks the auth deletion",
  async () => {
    using t = createTestHarness();
    const { seq, intercept } = deletionSetup(t, {
      pending: [A1],
      posthog: () => jsonResponse(503, {}),
    });
    using _i = intercept;
    const res = await run(t, { job: "account_delete_finalise", user_ids: [U1] });
    assertEquals(res.data, { job: "account_delete_finalise", processed: 1, failed: 1, skipped: 0 });
    assertEquals(t.db.rpcCalls("svc_confirm_analytics_deletion")[0]?.args, {
      p_analytics_id: A1,
      p_ok: false,
      p_error_code: "dependency_unavailable",
    });
    assert(seq.steps.includes(`auth_delete:${U1}`));
  },
);

Deno.test("deletion: missing PostHog credentials are recorded as a ledger failure, not a crash", async () => {
  using t = createTestHarness({ env: { POSTHOG_PERSONAL_API_KEY: null } });
  using _i = deletionSetup(t, { pending: [A1] }).intercept;
  const res = await run(t, { job: "account_delete_finalise", user_ids: [] });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "account_delete_finalise", processed: 0, failed: 1, skipped: 0 });
  assertEquals(t.db.rpcCalls("svc_confirm_analytics_deletion")[0]?.args["p_ok"], false);
  assertEquals(t.net.callsTo("eu.posthog.com").length, 0);
});

Deno.test("deletion: an empty list only retries unconfirmed PostHog deletions (decision E)", async () => {
  using t = createTestHarness();
  using _i = deletionSetup(t, { pending: [A2] }).intercept;
  const res = await run(t, { job: "account_delete_finalise", user_ids: [] });
  assertEquals(res.data, { job: "account_delete_finalise", processed: 0, failed: 0, skipped: 0 });
  assertEquals(t.db.rpcCalls("svc_prepare_account_deletion").length, 0);
  assertEquals(t.db.rpcCalls("svc_confirm_analytics_deletion")[0]?.args, {
    p_analytics_id: A2,
    p_ok: true,
    p_error_code: null,
  });
});

Deno.test("deletion: nothing pending means no PostHog call", async () => {
  using t = createTestHarness();
  using _i = deletionSetup(t, { pending: [] }).intercept;
  await run(t, { job: "account_delete_finalise", user_ids: [] });
  assertEquals(t.net.callsTo("eu.posthog.com").length, 0);
});

Deno.test("deletion: a user Auth no longer has counts as deleted; other Auth errors fail", async () => {
  using t = createTestHarness();
  using _i = deletionSetup(t, {
    pending: [],
    authDelete: (user) =>
      user === U1
        ? jsonResponse(404, { code: 404, error_code: "user_not_found", msg: "User not found" })
        : jsonResponse(500, { code: 500, msg: "boom" }),
  }).intercept;
  const res = await run(t, { job: "account_delete_finalise", user_ids: [U1, U2] });
  assertEquals(res.data, { job: "account_delete_finalise", processed: 1, failed: 1, skipped: 0 });
});

Deno.test("deletion: business_user_delete runs the same re-checked pipeline, ids de-duplicated", async () => {
  using t = createTestHarness();
  const { intercept } = deletionSetup(t, {
    pending: [],
    prepare: () => ({ storage_paths: [], storage_objects: [], kind: "business_user", analytics_ids: [A1] }),
  });
  using _i = intercept;
  const res = await run(t, { job: "business_user_delete", user_ids: [U1, U1.toUpperCase()] });
  assertEquals(res.data, { job: "business_user_delete", processed: 1, failed: 0, skipped: 0 });
  assertEquals(t.db.rpcCalls("svc_prepare_account_deletion").length, 1);
  assertEquals(intercept.callsTo("DELETE", `/auth/v1/admin/users/${U1}`).length, 1);
});

// ---------- guarantee_extend ----------

const YEAR1_END = "2028-09-20T00:00:00.000Z";
const SHIFTED = "2029-03-20T00:00:00.000Z";
const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);

function schedule(id: string, startIso: string, status = "not_started") {
  return {
    id,
    object: "subscription_schedule",
    status,
    phases: [
      {
        start_date: unix(startIso),
        end_date: unix(addMonthsUtc(new Date(startIso), 12).toISOString()),
        items: [
          { price: "price_pro_first", quantity: 1 },
          { price: { id: "price_pro_extra" }, quantity: 2 },
          { price: "price_loyalty", quantity: 1 },
        ],
        discounts: [{ coupon: "fp_lifetime_30", discount: null, promotion_code: null }],
        metadata: { business_id: B1 },
        automatic_tax: { enabled: true },
      },
    ],
  };
}

function guaranteeSetup(t: TestHarness, targets: Record<string, unknown>[]) {
  t.db.setFlag("guarantee_automation", true); // ADM-47 is P1b: FLAG_GATED_JOBS
  t.db.onRpc("svc_guarantee_targets", targets);
  t.db.onRpc("svc_mark_guarantee_extended", null);
}

function target(business: string, extra: Record<string, unknown> = {}) {
  return {
    business_id: business,
    stripe_subscription_id: null,
    stripe_schedule_id: null,
    current_period_end: YEAR1_END,
    year1_end_at: YEAR1_END,
    ...extra,
  };
}

Deno.test(
  "guarantee: an FP Year 1 schedule moves 6 months, with the coupon and an idempotency key",
  async () => {
    using t = createTestHarness();
    guaranteeSetup(t, [target(B1, { stripe_schedule_id: "sub_sched_1" })]);
    t.net.on("GET", `${STRIPE_API}v1/subscription_schedules/sub_sched_1`, () =>
      jsonResponse(200, schedule("sub_sched_1", YEAR1_END)),
    );
    t.net.on("POST", `${STRIPE_API}v1/subscription_schedules/sub_sched_1`, () =>
      jsonResponse(200, schedule("sub_sched_1", SHIFTED)),
    );
    const res = await run(t, { job: "guarantee_extend", city_id: CITY });
    assertEquals(res.data, { job: "guarantee_extend", processed: 1, failed: 0, skipped: 0 });
    assertEquals(t.db.rpcCalls("svc_guarantee_targets")[0]?.args, { p_city: CITY });
    const update = t.net.calls.find((c) => c.method === "POST" && c.url.includes("subscription_schedules"));
    assertExists(update);
    assertEquals(update.headers.get("Idempotency-Key"), `stuco:guarantee-extend:${B1}`);
    const form = new URLSearchParams(update.bodyText);
    assertEquals(form.get("phases[0][start_date]"), String(unix(SHIFTED)));
    assertEquals(form.get("phases[0][end_date]"), String(unix("2030-03-20T00:00:00.000Z")));
    assertEquals(form.get("phases[0][discounts][0][coupon]"), "fp_lifetime_30");
    assertEquals(form.get("phases[0][items][1][price]"), "price_pro_extra");
    assertEquals(form.get("phases[0][items][1][quantity]"), "2");
    assertEquals(form.get("phases[0][proration_behavior]"), "none");
    assertEquals(form.get("phases[0][automatic_tax][enabled]"), "true");
    assertEquals(t.db.rpcCalls("svc_mark_guarantee_extended")[0]?.args, {
      p_business: B1,
      p_new_period_end: SHIFTED,
    });
    assertEquals(res.logLine?.["entity_id"], CITY);
  },
);

Deno.test("guarantee: a schedule already moved in Stripe only updates the database", async () => {
  using t = createTestHarness();
  guaranteeSetup(t, [target(B1, { stripe_schedule_id: "sub_sched_1" })]);
  t.net.on("GET", `${STRIPE_API}v1/subscription_schedules/sub_sched_1`, () =>
    jsonResponse(200, schedule("sub_sched_1", SHIFTED)),
  );
  const res = await run(t, { job: "guarantee_extend", city_id: CITY });
  assertEquals(res.data, { job: "guarantee_extend", processed: 1, failed: 0, skipped: 0 });
  assertEquals(t.net.calls.filter((c) => c.method === "POST" && c.url.startsWith(STRIPE_API)).length, 0);
  assertEquals(t.db.rpcCalls("svc_mark_guarantee_extended").length, 1);
});

Deno.test("guarantee: an out-of-step or started schedule is left for admin review", async () => {
  using t = createTestHarness();
  guaranteeSetup(t, [
    target(B1, { stripe_schedule_id: "sub_sched_1" }),
    target(B2, { stripe_schedule_id: "sub_sched_2" }),
  ]);
  t.net.on("GET", `${STRIPE_API}v1/subscription_schedules/sub_sched_1`, () =>
    jsonResponse(200, schedule("sub_sched_1", "2028-12-01T00:00:00.000Z")),
  );
  t.net.on("GET", `${STRIPE_API}v1/subscription_schedules/sub_sched_2`, () =>
    jsonResponse(200, schedule("sub_sched_2", YEAR1_END, "released")),
  );
  const res = await run(t, { job: "guarantee_extend", city_id: CITY });
  assertEquals(res.data, { job: "guarantee_extend", processed: 0, failed: 2, skipped: 0 });
  assertEquals(t.db.rpcCalls("svc_mark_guarantee_extended").length, 0);
  assertEquals(t.net.calls.filter((c) => c.method === "POST" && c.url.startsWith(STRIPE_API)).length, 0);
});

Deno.test("guarantee: FP Year 1 with no schedule is recorded in the database only", async () => {
  using t = createTestHarness();
  guaranteeSetup(t, [target(B1)]);
  const res = await run(t, { job: "guarantee_extend", city_id: CITY });
  assertEquals(res.data, { job: "guarantee_extend", processed: 1, failed: 0, skipped: 0 });
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_mark_guarantee_extended")[0]?.args["p_new_period_end"], SHIFTED);
});

Deno.test("guarantee: a running Pro subscription gets trial_end = period end + 6 months", async () => {
  using t = createTestHarness();
  const periodEnd = "2029-08-31T12:00:00.000Z";
  guaranteeSetup(t, [target(B1, { stripe_subscription_id: "sub_1", current_period_end: periodEnd })]);
  t.net.on("GET", `${STRIPE_API}v1/subscriptions/sub_1`, () =>
    jsonResponse(200, { id: "sub_1", object: "subscription", status: "active", trial_end: null }),
  );
  t.net.on("POST", `${STRIPE_API}v1/subscriptions/sub_1`, () =>
    jsonResponse(200, { id: "sub_1", object: "subscription", status: "trialing" }),
  );
  const res = await run(t, { job: "guarantee_extend", city_id: CITY });
  assertEquals(res.data, { job: "guarantee_extend", processed: 1, failed: 0, skipped: 0 });
  const update = t.net.calls.find((c) => c.method === "POST" && c.url.startsWith(STRIPE_API));
  assertExists(update);
  const form = new URLSearchParams(update.bodyText);
  // 31 August + 6 months is clamped to 28 February (2030 is not a leap year).
  assertEquals(form.get("trial_end"), String(unix("2030-02-28T12:00:00.000Z")));
  assertEquals(form.get("proration_behavior"), "none");
  assertEquals(update.headers.get("Idempotency-Key"), `stuco:guarantee-extend:${B1}`);
});

Deno.test("guarantee: a Stripe error fails that business only; no date means skipped", async () => {
  using t = createTestHarness();
  guaranteeSetup(t, [
    target(B1, { stripe_schedule_id: "sub_sched_missing" }),
    target(B2),
    target(B3, { year1_end_at: null }),
  ]);
  t.net.on("GET", `${STRIPE_API}v1/subscription_schedules/sub_sched_missing`, () =>
    stripeErrorResponse(404, "invalid_request_error", "resource_missing"),
  );
  const res = await run(t, { job: "guarantee_extend", city_id: CITY });
  assertEquals(res.data, { job: "guarantee_extend", processed: 1, failed: 1, skipped: 1 });
  assertEquals(
    t.db.rpcCalls("svc_mark_guarantee_extended").map((c) => c.args["p_business"]),
    [B2],
  );
});

Deno.test("guarantee: a failed database mark is counted as failed", async () => {
  using t = createTestHarness();
  guaranteeSetup(t, [target(B1)]);
  t.db.onRpc("svc_mark_guarantee_extended", () => {
    throw sqlError("internal_error");
  });
  const res = await run(t, { job: "guarantee_extend", city_id: CITY });
  assertEquals(res.data, { job: "guarantee_extend", processed: 0, failed: 1, skipped: 0 });
});

Deno.test("guarantee: SQL decides whether the city is due; an empty target list does nothing", async () => {
  // fn_integ #21: svc_guarantee_targets returns no rows before the Guarantee Date, or when the
  // city met its target; the Edge no longer reads cities or audit_log itself.
  using t = createTestHarness();
  guaranteeSetup(t, []);
  const res = await run(t, { job: "guarantee_extend", city_id: CITY });
  assertEquals(res.data, { job: "guarantee_extend", processed: 0, failed: 0, skipped: 0 });
  assertEquals(t.db.rpcCalls("svc_guarantee_targets")[0]?.args, { p_city: CITY });
  assertEquals(t.db.rpcCalls("svc_mark_guarantee_extended").length, 0);
  assertEquals(t.net.callsTo("stripe").length, 0);
  assertEquals(
    t.db.calls.filter((c) => c.kind === "select" && c.name !== "feature_flags"),
    [],
  );
});

Deno.test("addMonthsUtc: calendar months with day clamping", () => {
  assertEquals(addMonthsUtc(new Date("2028-09-20T00:00:00Z"), 6).toISOString(), "2029-03-20T00:00:00.000Z");
  assertEquals(addMonthsUtc(new Date("2027-08-31T10:00:00Z"), 6).toISOString(), "2028-02-29T10:00:00.000Z");
  assertEquals(addMonthsUtc(new Date("2028-12-15T00:00:00Z"), 1).toISOString(), "2029-01-15T00:00:00.000Z");
});

// ---------- billing_reconcile ----------

const price = (key: string) => ({ id: `price_${key}`, object: "price", lookup_key: key });

function sub(row: Record<string, unknown>, business: Record<string, unknown> = {}) {
  const businessId = (row["business_id"] as string | undefined) ?? B1;
  return {
    id: crypto.randomUUID(),
    business_id: businessId,
    stripe_subscription_id: null,
    stripe_schedule_id: null,
    plan: "founding_partner",
    loyalty: true,
    extra_locations: 0,
    status: "active",
    year1_end_at: YEAR1_END,
    businesses: {
      id: businessId,
      plan: "founding_partner",
      loyalty_enabled: true,
      plan_exception: false,
      deleted_at: null,
      ...business,
    },
    ...row,
  };
}

interface ReconcileSetup {
  subscriptions: Record<string, unknown>[];
  branches?: Record<string, unknown>[];
  businesses?: Record<string, unknown>[];
  stripeList?: Record<string, unknown[]>;
}

function reconcileSetup(t: TestHarness, s: ReconcileSetup): Interceptor {
  t.db.setTable("subscriptions", s.subscriptions);
  t.db.setTable(
    "branches",
    s.branches ?? [{ id: crypto.randomUUID(), business_id: B1, status: "active", deleted_at: null }],
  );
  t.db.setTable("businesses", s.businesses ?? []);
  t.net.on("GET", `${STRIPE_API}v1/subscriptions`, (_req, url) =>
    jsonResponse(200, {
      object: "list",
      data: s.stripeList?.[url.searchParams.get("status") ?? ""] ?? [],
      has_more: false,
      url: "/v1/subscriptions",
    }),
  );
  return interceptSupabase((call) =>
    call.method === "POST" && call.path === "/rest/v1/audit_log" ? new Response(null, { status: 201 }) : null,
  );
}

function auditRows(i: Interceptor): Array<Record<string, unknown>> {
  return i.callsTo("POST", "/rest/v1/audit_log").flatMap((c) => c.body as Array<Record<string, unknown>>);
}

function fpSchedule(startIso: string, items: unknown[], status = "not_started") {
  return {
    id: "sub_sched_1",
    object: "subscription_schedule",
    status,
    phases: [{ start_date: unix(startIso), end_date: unix(startIso) + 31_536_000, items }],
  };
}

Deno.test("reconcile: a consistent Founding Partner writes nothing and never writes to Stripe", async () => {
  using t = createTestHarness();
  using i = reconcileSetup(t, { subscriptions: [sub({ stripe_schedule_id: "sub_sched_1" })] });
  t.net.on("GET", `${STRIPE_API}v1/subscription_schedules/sub_sched_1`, () =>
    jsonResponse(
      200,
      fpSchedule(YEAR1_END, [
        { price: price(LOOKUP_KEYS.proFirst), quantity: 1 },
        { price: price(LOOKUP_KEYS.loyalty), quantity: 1 },
      ]),
    ),
  );
  const res = await run(t, { job: "billing_reconcile" });
  assertEquals(res.data, { job: "billing_reconcile", processed: 1, failed: 0, skipped: 0 });
  assertEquals(auditRows(i), []);
  assertEquals(t.net.calls.filter((c) => c.url.includes("stripe") && c.method !== "GET").length, 0);
  const schedGet = t.net.calls.find((c) => c.url.includes("subscription_schedules"));
  assert(decodeURIComponent(schedGet?.url ?? "").includes("expand[0]=phases.items.price"));
});

Deno.test("reconcile: schedule differences and a missing schedule go to audit_log, never fixed", async () => {
  using t = createTestHarness();
  using i = reconcileSetup(t, {
    subscriptions: [sub({ stripe_schedule_id: "sub_sched_1", extra_locations: 1 }), sub({ business_id: B2 })],
    branches: [
      { business_id: B1, status: "active", deleted_at: null },
      { business_id: B1, status: "pending", deleted_at: null },
      { business_id: B1, status: "deactivated", deleted_at: null },
      { business_id: B2, status: "active", deleted_at: null },
    ],
  });
  t.net.on("GET", `${STRIPE_API}v1/subscription_schedules/sub_sched_1`, () =>
    jsonResponse(
      200,
      fpSchedule("2028-06-01T00:00:00Z", [{ price: price(LOOKUP_KEYS.proFirst), quantity: 1 }], "canceled"),
    ),
  );
  const res = await run(t, { job: "billing_reconcile" });
  assertEquals(res.data, { job: "billing_reconcile", processed: 2, failed: 0, skipped: 0 });
  const rows = auditRows(i);
  assertEquals(rows.length, 2);
  const b1 = rows.find((r) => r["entity_id"] === B1);
  assertExists(b1);
  assertEquals(b1["action"], AUDIT_ACTION);
  assertEquals(b1["actor_type"], "system");
  assertEquals(b1["entity"], "public.businesses");
  assertEquals((b1["after"] as { issues: string[] }).issues, [
    "schedule_status",
    "loyalty_mismatch_schedule",
    "locations_mismatch_schedule",
    "schedule_start_mismatch",
  ]);
  assertEquals((b1["after"] as Record<string, unknown>)["locations"], 2);
  const b2 = rows.find((r) => r["entity_id"] === B2);
  assertEquals((b2?.["after"] as { issues: string[] }).issues, ["fp_schedule_missing"]);
});

Deno.test("reconcile: Pro subscription differences (status, Loyalty, extra locations, plan)", async () => {
  using t = createTestHarness();
  using i = reconcileSetup(t, {
    subscriptions: [
      sub(
        { stripe_subscription_id: "sub_1", plan: "pro", loyalty: false, extra_locations: 0 },
        { plan: "pro", loyalty_enabled: false },
      ),
    ],
    stripeList: { active: [{ id: "sub_1", status: "active", metadata: {} }] },
  });
  t.net.on("GET", `${STRIPE_API}v1/subscriptions/sub_1`, () =>
    jsonResponse(200, {
      id: "sub_1",
      object: "subscription",
      status: "past_due",
      metadata: { business_id: B1 },
      items: {
        object: "list",
        data: [
          { price: price(LOOKUP_KEYS.proFirst), quantity: 1 },
          { price: price(LOOKUP_KEYS.proExtra), quantity: 2 },
          { price: price(LOOKUP_KEYS.loyalty), quantity: 1 },
        ],
      },
    }),
  );
  await run(t, { job: "billing_reconcile" });
  const [row] = auditRows(i);
  assertEquals((row?.["after"] as { issues: string[] }).issues, [
    "status_mismatch_stripe",
    "loyalty_mismatch_stripe",
    "locations_mismatch_stripe",
  ]);
  assertEquals((row?.["after"] as Record<string, unknown>)["stripe_status"], "past_due");
});

Deno.test("reconcile: Stripe statuses map exactly as stripe-webhook stores them", () => {
  assertEquals(mapStripeStatus("active"), "active");
  assertEquals(mapStripeStatus("trialing"), "active");
  assertEquals(mapStripeStatus("canceled"), "cancelled");
  assertEquals(mapStripeStatus("incomplete_expired"), "cancelled");
  for (const status of ["past_due", "unpaid", "incomplete", "paused", "some_future_status"]) {
    assertEquals(mapStripeStatus(status), "past_due", status);
  }
});

for (const stripeStatus of ["paused", "incomplete"]) {
  Deno.test(
    `reconcile: a past_due row whose Stripe status is ${stripeStatus} is not a mismatch`,
    async () => {
      using t = createTestHarness();
      using i = reconcileSetup(t, {
        subscriptions: [
          sub(
            {
              stripe_subscription_id: "sub_1",
              plan: "pro",
              loyalty: false,
              extra_locations: 0,
              status: "past_due",
            },
            { plan: "pro", loyalty_enabled: false },
          ),
        ],
      });
      t.net.on("GET", `${STRIPE_API}v1/subscriptions/sub_1`, () =>
        jsonResponse(200, {
          id: "sub_1",
          object: "subscription",
          status: stripeStatus,
          metadata: { business_id: B1 },
          items: { object: "list", data: [{ price: price(LOOKUP_KEYS.proFirst), quantity: 1 }] },
        }),
      );
      const res = await run(t, { job: "billing_reconcile" });
      assertEquals(res.data, { job: "billing_reconcile", processed: 1, failed: 0, skipped: 0 });
      assertEquals(auditRows(i), []);
    },
  );
}

Deno.test(
  "reconcile: unknown Stripe subscriptions and paid plans without a subscription are reported",
  async () => {
    using t = createTestHarness();
    using i = reconcileSetup(t, {
      subscriptions: [],
      businesses: [
        { id: B2, plan: "pro", plan_exception: false, deleted_at: null },
        { id: B3, plan: "founding_partner", plan_exception: true, deleted_at: null },
      ],
      stripeList: { past_due: [{ id: "sub_ghost", status: "past_due", metadata: { business_id: B1 } }] },
    });
    const res = await run(t, { job: "billing_reconcile" });
    assertEquals(res.data, { job: "billing_reconcile", processed: 0, failed: 0, skipped: 0 });
    const rows = auditRows(i);
    assertEquals(
      rows.map((r) => [r["entity_id"], (r["after"] as { issues: string[] }).issues[0]]),
      [
        [B1, "unknown_stripe_subscription"],
        [B2, "paid_plan_without_subscription"],
      ],
    );
  },
);

Deno.test("reconcile: plan exceptions are skipped; Stripe errors count as failed", async () => {
  using t = createTestHarness();
  using i = reconcileSetup(t, {
    subscriptions: [
      sub({ business_id: B1 }, { plan_exception: true }),
      sub({ business_id: B2, stripe_subscription_id: "sub_err", plan: "pro" }, { plan: "pro" }),
    ],
    branches: [{ business_id: B2, status: "active", deleted_at: null }],
  });
  t.net.on("GET", `${STRIPE_API}v1/subscriptions/sub_err`, () =>
    stripeErrorResponse(404, "invalid_request_error", "resource_missing"),
  );
  const res = await run(t, { job: "billing_reconcile" });
  assertEquals(res.data, { job: "billing_reconcile", processed: 0, failed: 1, skipped: 1 });
  assertEquals(auditRows(i), []);
});

Deno.test("reconcile: database-only differences are found without Stripe", async () => {
  using t = createTestHarness();
  using i = reconcileSetup(t, {
    subscriptions: [
      sub(
        { plan: "pro", stripe_subscription_id: null },
        { plan: "free", loyalty_enabled: false, deleted_at: "2027-10-01T00:00:00Z" },
      ),
    ],
  });
  await run(t, { job: "billing_reconcile" });
  assertEquals((auditRows(i)[0]?.["after"] as { issues: string[] }).issues, [
    "business_deleted",
    "plan_mismatch_db",
    "loyalty_mismatch_db",
    "stripe_subscription_missing",
  ]);
});

Deno.test("reconcile: a failed audit write is a 500 (differences are never silently lost)", async () => {
  using t = createTestHarness();
  using _i = reconcileSetup(t, { subscriptions: [sub({})] });
  using _j = interceptSupabase((call) =>
    call.path === "/rest/v1/audit_log" ? jsonResponse(500, { code: "XX000", message: "boom" }) : null,
  );
  const res = await run(t, { job: "billing_reconcile" });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});
