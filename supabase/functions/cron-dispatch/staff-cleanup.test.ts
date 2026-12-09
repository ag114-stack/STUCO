// Tests for `cron-dispatch` job `staff_user_cleanup` (API Appendix A1; OQ-GAP-11; design
// cron-infra §2.2–2.3). svc_staff_user_cleanup_check is faked; the Auth admin API is routed by
// ./test_helpers.ts. Nothing leaves the process.

import { assert, assertEquals } from "@std/assert";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  type TestHarness,
  TEST_CRON_SECRET,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";
import { interceptSupabase, type Interceptor } from "./test_helpers.ts";

const CRON_HEADERS = { "x-cron-secret": TEST_CRON_SECRET };
const ELIGIBLE = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const REVOKED = "7a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d";
const NOT_DUE = "8b3c4d5e-6f7a-4b2c-8d3e-4f5a6b7c8d9e";
const GONE = "9c4d5e6f-7a8b-4c3d-9e4f-5a6b7c8d9e0f";
const BROKEN = "3f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c";

function run(t: TestHarness, body: unknown, headers: Record<string, string> = CRON_HEADERS) {
  return t.invoke(options, handler, { body, headers, client: null, idempotencyKey: null });
}

interface Setup {
  /** Auth admin DELETE answer per user (default 200). */
  authDelete?: (user: string) => Response;
}

/** Fakes the SQL re-check (by id) and the Auth admin delete; returns the interceptor. */
function setup(t: TestHarness, s: Setup = {}): Interceptor {
  t.db.onRpc("svc_job_heartbeat", null);
  t.db.onRpc("svc_staff_user_cleanup_check", (args) => {
    const user = String(args["p_user"]);
    if (user === NOT_DUE) throw sqlError("deletion_not_due");
    if (user === GONE) throw sqlError("not_found");
    if (user === BROKEN) throw sqlError("internal_error");
    return { user_id: user, linked: user === REVOKED };
  });
  return interceptSupabase((call) => {
    const admin = /^\/auth\/v1\/admin\/users\/([0-9a-f-]+)$/.exec(call.path);
    if (admin === null) return null;
    const user = admin[1] as string;
    // supabase-js reads the user before deleting it.
    if (call.method === "GET")
      return jsonResponse(200, { id: user, aud: "authenticated", role: "authenticated" });
    if (call.method === "DELETE") return s.authDelete?.(user) ?? jsonResponse(200, {});
    return null;
  });
}

const deletes = (i: Interceptor) =>
  i.calls
    .filter((c) => c.method === "DELETE" && c.path.startsWith("/auth/v1/admin/users/"))
    .map((c) => c.path.split("/").pop());

Deno.test("staff_user_cleanup: eligible users deleted, not due and unknown skipped", async () => {
  using t = createTestHarness();
  using i = setup(t);
  const res = await run(t, { job: "staff_user_cleanup", user_ids: [ELIGIBLE, NOT_DUE, GONE, REVOKED] });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "staff_user_cleanup", processed: 2, failed: 0, skipped: 2 });
  assertEquals(deletes(i), [ELIGIBLE, REVOKED]);
  // Every re-check runs with the service role, one per id.
  const checks = t.db.rpcCalls("svc_staff_user_cleanup_check");
  assertEquals(
    checks.map((c) => c.args["p_user"]),
    [ELIGIBLE, NOT_DUE, GONE, REVOKED],
  );
  assert(checks.every((c) => c.role === "service"));
  // Heartbeat: counts only, including the linked-and-revoked count.
  const beat = t.db.rpcCalls("svc_job_heartbeat");
  assertEquals(
    beat.map((c) => [c.role, c.args]),
    [
      [
        "service",
        {
          p_job: "staff_user_cleanup",
          p_status: "ok",
          p_details: { processed: 2, failed: 0, skipped: 2, linked_revoked: 1 },
        },
      ],
    ],
  );
  // Ids are never logged.
  assertEquals(res.logLine?.["entity_id"] ?? null, null);
  t.logs.assertNotContains(ELIGIBLE, REVOKED, NOT_DUE, GONE);
});

Deno.test("staff_user_cleanup: ineligible users are never deleted (the body is not trusted)", async () => {
  using t = createTestHarness();
  using i = setup(t);
  const res = await run(t, { job: "staff_user_cleanup", user_ids: [NOT_DUE, GONE] });
  assertEquals(res.data, { job: "staff_user_cleanup", processed: 0, failed: 0, skipped: 2 });
  assertEquals(deletes(i), []);
});

Deno.test(
  "staff_user_cleanup: an Auth 404 counts as done; an Auth 500 fails (partial heartbeat)",
  async () => {
    using t = createTestHarness();
    using i = setup(t, {
      authDelete: (user) =>
        user === ELIGIBLE
          ? jsonResponse(404, { code: 404, error_code: "user_not_found", msg: "User not found" })
          : jsonResponse(500, { code: 500, msg: "boom" }),
    });
    const res = await run(t, { job: "staff_user_cleanup", user_ids: [ELIGIBLE, REVOKED] });
    assertEquals(res.status, 200);
    assertEquals(res.data, { job: "staff_user_cleanup", processed: 1, failed: 1, skipped: 0 });
    assertEquals(deletes(i).length, 2);
    assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args["p_status"], "partial");
    assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args["p_details"], {
      processed: 1,
      failed: 1,
      skipped: 0,
      linked_revoked: 0,
    });
  },
);

Deno.test("staff_user_cleanup: every Auth delete failing → error heartbeat", async () => {
  using t = createTestHarness();
  using _i = setup(t, { authDelete: () => jsonResponse(500, { code: 500, msg: "boom" }) });
  const res = await run(t, { job: "staff_user_cleanup", user_ids: [ELIGIBLE] });
  assertEquals(res.data, { job: "staff_user_cleanup", processed: 0, failed: 1, skipped: 0 });
  assertEquals(t.db.rpcCalls("svc_job_heartbeat")[0]?.args["p_status"], "error");
});

Deno.test(
  "staff_user_cleanup: an unexpected re-check error fails that id only; the next still runs",
  async () => {
    using t = createTestHarness();
    using i = setup(t);
    const res = await run(t, { job: "staff_user_cleanup", user_ids: [BROKEN, ELIGIBLE] });
    assertEquals(res.data, { job: "staff_user_cleanup", processed: 1, failed: 1, skipped: 0 });
    assertEquals(deletes(i), [ELIGIBLE]);
  },
);

Deno.test("staff_user_cleanup: a bad or mismatched SQL answer never deletes", async () => {
  using t = createTestHarness();
  using i = setup(t);
  t.db.onRpc("svc_staff_user_cleanup_check", (args) =>
    args["p_user"] === ELIGIBLE ? { user_id: REVOKED, linked: false } : { linked: "yes" },
  );
  const res = await run(t, { job: "staff_user_cleanup", user_ids: [ELIGIBLE, REVOKED] });
  assertEquals(res.data, { job: "staff_user_cleanup", processed: 0, failed: 2, skipped: 0 });
  assertEquals(deletes(i), []);
});

Deno.test(
  "staff_user_cleanup: ids are de-duplicated case-insensitively; empty list does nothing",
  async () => {
    using t = createTestHarness();
    using i = setup(t);
    const res = await run(t, {
      job: "staff_user_cleanup",
      user_ids: [ELIGIBLE, ELIGIBLE.toUpperCase(), ELIGIBLE],
    });
    assertEquals(res.data, { job: "staff_user_cleanup", processed: 1, failed: 0, skipped: 0 });
    assertEquals(t.db.rpcCalls("svc_staff_user_cleanup_check").length, 1);
    assertEquals(deletes(i), [ELIGIBLE]);

    const empty = await run(t, { job: "staff_user_cleanup", user_ids: [] });
    assertEquals(empty.data, { job: "staff_user_cleanup", processed: 0, failed: 0, skipped: 0 });
    assertEquals(t.db.rpcCalls("svc_staff_user_cleanup_check").length, 1);
  },
);

Deno.test("staff_user_cleanup: 422 for more than 200 ids, bad ids or a missing list", async () => {
  using t = createTestHarness();
  using i = setup(t);
  for (const body of [
    { job: "staff_user_cleanup", user_ids: Array.from({ length: 201 }, () => ELIGIBLE) },
    { job: "staff_user_cleanup", user_ids: ["nope"] },
    { job: "staff_user_cleanup" },
    { job: "staff_user_cleanup", user_ids: ELIGIBLE },
  ]) {
    const res = await run(t, body);
    assertEquals(res.status, 422, JSON.stringify(body).slice(0, 80));
    assertEquals(res.error?.code, "validation_failed");
  }
  assertEquals(t.db.rpcCalls("svc_staff_user_cleanup_check").length, 0);
  assertEquals(t.db.rpcCalls("svc_job_heartbeat").length, 0);
  assertEquals(deletes(i), []);
});

Deno.test(
  "staff_user_cleanup: 401 without or with a wrong x-cron-secret, before the body is read",
  async () => {
    using t = createTestHarness();
    using i = setup(t);
    for (const headers of [{}, { "x-cron-secret": "x".repeat(40) }] as Record<string, string>[]) {
      const res = await run(t, { job: "staff_user_cleanup", user_ids: [ELIGIBLE] }, headers);
      assertEquals(res.status, 401);
      assertEquals(res.error?.code, "unauthenticated");
    }
    // A signed-in admin is not the cron caller either.
    const admin = t.db.addUser({ adminRole: "super_admin", aal: "aal2" });
    const res = await t.invoke(options, handler, {
      body: { job: "staff_user_cleanup", user_ids: [ELIGIBLE] },
      user: admin,
      client: null,
      idempotencyKey: null,
    });
    assertEquals(res.status, 401);
    assertEquals(t.db.rpcCalls("svc_staff_user_cleanup_check").length, 0);
    assertEquals(deletes(i), []);
  },
);

Deno.test("staff_user_cleanup: runs during maintenance and needs no Idempotency-Key", async () => {
  using t = createTestHarness();
  using _i = setup(t);
  t.db.setMaintenance("all");
  const res = await run(t, { job: "staff_user_cleanup", user_ids: [ELIGIBLE] });
  assertEquals(res.status, 200);
  assertEquals(res.data, { job: "staff_user_cleanup", processed: 1, failed: 0, skipped: 0 });
});
