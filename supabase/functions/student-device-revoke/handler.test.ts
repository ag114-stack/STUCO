// Unit tests for `student-device-revoke` (API Part 1 §4.8; Appendix A4; STU-82). No database
// or network: `svc_revoke_student_device` and Realtime are served by the harness fake.

import { assert, assertEquals } from "@std/assert";
import { rateLimitKey } from "@stuco/core/constants/index.ts";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const DEVICE = "c0ffee00-1111-4222-8333-444455556666";
const OTHER_USER = "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091";
const REVOKED_AT = "2027-09-20T11:02:07.412345+00:00";
const REVOKED_AT_Z = "2027-09-20T11:02:07.412345Z";
const INSTALLATION = "inst-6f1e0c2a-6a8f-4f0f-9a43";

function sqlResult(replayed = false): Record<string, unknown> {
  return {
    device_id: DEVICE,
    revoked_at: REVOKED_AT,
    replayed,
    ...(replayed
      ? {}
      : {
          _broadcasts: [
            { topic: `device:${DEVICE}`, event: "revoked", private: true, payload: { reason: "signed_out" } },
          ],
        }),
  };
}

function setUp(t: TestHarness): TestUser {
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.onRpc("svc_revoke_student_device", () => sqlResult());
  return student;
}

function req(user: TestUser | null, body: unknown = { device_id: DEVICE }, key?: string | null) {
  return {
    body,
    ...(user === null ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    headers: { "X-Stuco-Installation": INSTALLATION },
  };
}

Deno.test("student-device-revoke: revokes the caller's device and broadcasts revoked once", async () => {
  using t = createTestHarness();
  const student = setUp(t);

  const res = await t.invoke(options, handler, req(student, { device_id: DEVICE, user_id: OTHER_USER }));

  assertEquals(res.status, 200);
  assertEquals(res.data, { device_id: DEVICE, revoked_at: REVOKED_AT_Z });
  const call = t.db.rpcCalls("svc_revoke_student_device")[0];
  assertEquals(call?.role, "service");
  // p_user is always the verified caller; a user id in the body is ignored.
  assertEquals(call?.args, { p_user: student.id, p_device: DEVICE });
  assertEquals(t.db.broadcasts, [
    { topic: `device:${DEVICE}`, event: "revoked", private: true, payload: { reason: "signed_out" } },
  ]);
  assertEquals(t.db.broadcastRequests, [{ role: "service", count: 1 }]);
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("student-device-revoke", student.id)), 1);
  assertEquals(res.logLine?.["entity_id"], DEVICE);
  assertEquals(t.db.unhandledRpcs, []);
  const stored = [...t.db.idempotency.values()][0];
  assert(stored !== undefined && !JSON.stringify(stored.response).includes("_broadcasts"));
  t.logs.assertNotContains(INSTALLATION, student.jwt, OTHER_USER);
});

Deno.test(
  "student-device-revoke: an already revoked device succeeds with the original time and no broadcast",
  async () => {
    using t = createTestHarness();
    const student = setUp(t);
    t.db.onRpc("svc_revoke_student_device", () => sqlResult(true));
    const res = await t.invoke(options, handler, req(student));
    assertEquals(res.status, 200);
    assertEquals(res.data, { device_id: DEVICE, revoked_at: REVOKED_AT_Z });
    assertEquals(t.db.broadcastRequests, []);
  },
);

Deno.test(
  "student-device-revoke: same-key replay returns the stored result with no RPC, broadcast or quota",
  async () => {
    using t = createTestHarness();
    const student = setUp(t);
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, req(student, undefined, key));
    const second = await t.invoke(options, handler, req(student, undefined, key));
    assertEquals(second.status, 200);
    assertEquals(second.meta?.replayed, true);
    assertEquals(second.data, first.data);
    assertEquals(t.db.rpcCalls("svc_revoke_student_device").length, 1);
    assertEquals(t.db.broadcastRequests.length, 1);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("student-device-revoke", student.id)), 1);
  },
);

Deno.test("student-device-revoke: auth, key, validation and size are refused before SQL", async () => {
  using t = createTestHarness();
  const student = setUp(t);

  const anon = await t.invoke(options, handler, req(null));
  assertEquals(anon.status, 401);
  assertEquals(anon.error?.code, "unauthenticated");

  const noKey = await t.invoke(options, handler, req(student, undefined, null));
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");

  for (const body of [{}, { device_id: "nope" }, { device_id: null }]) {
    const bad = await t.invoke(options, handler, req(student, body));
    assertEquals(bad.status, 422);
    assertEquals(bad.error?.code, "validation_failed");
  }

  const huge = await t.invoke(options, handler, req(student, { device_id: DEVICE, pad: "x".repeat(70_000) }));
  assertEquals(huge.status, 413);

  assertEquals(t.db.rpcCalls("svc_revoke_student_device").length, 0);
});

Deno.test("student-device-revoke: the 21st call in an hour is 429", async () => {
  using t = createTestHarness();
  const student = setUp(t);
  t.db.rateLimitHits.set(rateLimitKey("student-device-revoke", student.id), 20);
  const res = await t.invoke(options, handler, req(student));
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("svc_revoke_student_device").length, 0);
});

Deno.test(
  "student-device-revoke: another user's or an unknown device is 404 (also for a staff device)",
  async () => {
    using t = createTestHarness();
    setUp(t);
    const staff = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
    t.db.onRpc("svc_revoke_student_device", () => {
      throw sqlError("not_found");
    });
    const res = await t.invoke(options, handler, req(staff));
    assertEquals(res.status, 404);
    assertEquals(res.error?.code, "not_found");
    assertEquals(t.db.broadcasts, []);

    t.db.onRpc("svc_revoke_student_device", () => {
      throw sqlError("validation_failed");
    });
    const invalid = await t.invoke(options, handler, req(staff));
    assertEquals(invalid.status, 422);
  },
);

Deno.test("student-device-revoke: Realtime failing never fails the sign-out", async () => {
  for (const failure of [503, "network"] as const) {
    using t = createTestHarness();
    const student = setUp(t);
    t.db.setBroadcastFailure(failure);
    const res = await t.invoke(options, handler, req(student));
    assertEquals(res.status, 200);
  }
});

Deno.test("student-device-revoke: an unexpected RPC shape is a 500 and is not stored", async () => {
  using t = createTestHarness();
  const student = setUp(t);
  t.db.onRpc("svc_revoke_student_device", () => ({ device_id: DEVICE, revoked: true }));
  const res = await t.invoke(options, handler, req(student));
  assertEquals(res.status, 500);
  assertEquals(t.db.idempotency.size, 0);
  assertEquals(t.db.broadcasts, []);
});
