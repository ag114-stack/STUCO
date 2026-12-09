// Unit tests for `appeal-submit` (API Appendix A §A9). svc_submit_appeal is stubbed.

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { broadcastCalls, createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BUSINESS = "5f4e0c4c-9b99-4a7d-8e96-5d5d6f2c4e05";
const PARTNER = "6a5f1d5d-0caa-4b8e-9fa7-6e6e7a3d5f06";
const STRIKE = "7b6a2e6e-1dbb-4c9f-8ab8-7f7f8b4e6a07";
const EARNING = "8c7b3f7f-2ecc-4d0a-9bc9-8a8a9c5f7b08";
const APPEAL = "9d8c4a8a-3fdd-4e1b-8cda-9b9b0d6a8c09";
const BODY = "The strike was issued for a case we had already fixed on the day.";

const businessAppeal = {
  appellant_type: "business",
  appellant_id: BUSINESS,
  subject_type: "strike",
  subject_id: STRIKE,
  body: BODY,
};

function stubSubmit(t: TestHarness) {
  t.db.onRpc("svc_submit_appeal", () => ({
    appeal_id: APPEAL,
    status: "submitted",
    reply_due_at: "2027-10-15T09:30:00.123456+00:00",
    decision_at: "2027-09-30T12:00:00+00:00",
  }));
}

Deno.test("appeal-submit: business owner appeal goes to SQL with the verified actor", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
  stubSubmit(t);
  const res = await t.invoke(options, handler, {
    body: { ...businessAppeal, body: `  ${BODY}  `, decision_at: "2027-12-31T00:00:00Z" },
    user: owner,
    client: "business-ios/1.0.0",
  });
  assertEquals(res.status, 201);
  // Trimmed to the A9 contract (no decision_at), UTC `Z`.
  assertEquals(res.data, {
    appeal_id: APPEAL,
    status: "submitted",
    reply_due_at: "2027-10-15T09:30:00.123Z",
  });
  assertEquals(res.logLine?.["entity_id"], APPEAL);
  const call = t.db.rpcCalls("svc_submit_appeal")[0];
  assertEquals(call?.role, "service");
  // decision_at from the body never reaches SQL; it is read from the subject row there.
  assertEquals(call?.args, {
    p_actor: owner.id,
    p_appellant_type: "business",
    p_appellant_id: BUSINESS,
    p_subject_type: "strike",
    p_subject_id: STRIKE,
    p_body: BODY,
  });
  t.logs.assertNotContains(BODY.slice(0, 20), owner.jwt);
});

Deno.test("appeal-submit: partner lead appeals a held earning", async () => {
  using t = createTestHarness();
  const lead = t.db.addUser({ claim: { partner_ids: [PARTNER] } });
  stubSubmit(t);
  const res = await t.invoke(options, handler, {
    body: {
      appellant_type: "partner",
      appellant_id: PARTNER,
      subject_type: "earning",
      subject_id: EARNING,
      body: BODY,
    },
    user: lead,
    client: "web/2027.09.1",
  });
  assertEquals(res.status, 201);
  assertEquals(t.db.rpcCalls("svc_submit_appeal")[0]?.args["p_appellant_type"], "partner");
});

Deno.test("appeal-submit: no session → 401", async () => {
  using t = createTestHarness();
  stubSubmit(t);
  const res = await t.invoke(options, handler, { body: businessAppeal });
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.db.rpcNames(), []);
});

Deno.test("appeal-submit: invalid body → 422 with field errors, SQL not called", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  stubSubmit(t);
  const res = await t.invoke(options, handler, {
    body: {
      appellant_type: "student",
      appellant_id: "x",
      subject_type: "offer",
      subject_id: STRIKE,
      body: "   ",
    },
    user: owner,
  });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
  const fields = Object.keys(res.error?.details?.["fields"] as object).sort();
  assertEquals(fields, ["appellant_id", "appellant_type", "body", "subject_type"]);
  const tooLong = await t.invoke(options, handler, {
    body: { ...businessAppeal, body: "x".repeat(10001) },
    user: owner,
  });
  assertEquals(tooLong.error?.code, "validation_failed");
  assertEquals(t.db.rpcCalls("svc_submit_appeal").length, 0);
});

Deno.test("appeal-submit: every documented SQL refusal is passed through", async () => {
  for (const [code, status] of [
    ["appeal_window_closed", 422],
    ["appeal_exists", 409],
    ["not_allowed", 403],
    ["not_found", 404],
    ["validation_failed", 422],
  ] as const) {
    using t = createTestHarness();
    const owner = t.db.addUser();
    t.db.onRpc("svc_submit_appeal", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, { body: businessAppeal, user: owner });
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
  }
});

Deno.test("appeal-submit: replay returns the stored appeal; a stored refusal replays too", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  stubSubmit(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, { body: businessAppeal, user: owner, idempotencyKey: key });
  const again = await t.invoke(options, handler, { body: businessAppeal, user: owner, idempotencyKey: key });
  assertEquals(again.status, 201);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_submit_appeal").length, 1);
  const conflict = await t.invoke(options, handler, {
    body: { ...businessAppeal, body: `${BODY} More.` },
    user: owner,
    idempotencyKey: key,
  });
  assertEquals(conflict.error?.code, "idempotency_conflict");

  t.db.onRpc("svc_submit_appeal", () => {
    throw sqlError("appeal_window_closed");
  });
  const key2 = crypto.randomUUID();
  await t.invoke(options, handler, { body: businessAppeal, user: owner, idempotencyKey: key2 });
  const replayedRefusal = await t.invoke(options, handler, {
    body: businessAppeal,
    user: owner,
    idempotencyKey: key2,
  });
  assertEquals(replayedRefusal.error?.code, "appeal_window_closed");
  assertEquals(t.db.rpcCalls("svc_submit_appeal").length, 2);
});

Deno.test("appeal-submit: missing Idempotency-Key → 400", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  stubSubmit(t);
  const res = await t.invoke(options, handler, { body: businessAppeal, user: owner, idempotencyKey: null });
  assertEquals(res.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_submit_appeal").length, 0);
});

Deno.test("appeal-submit: rate limited per user", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  stubSubmit(t);
  t.db.rateLimitHits.set(rateLimitKey("appeal-submit", owner.id), RATE_LIMITS["appeal-submit"].max);
  const res = await t.invoke(options, handler, { body: businessAppeal, user: owner });
  assertEquals(res.status, 429);
  assert(res.headers.get("Retry-After") !== null);
  assertEquals(t.db.rpcCalls("svc_submit_appeal").length, 0);
});

Deno.test(
  "appeal-submit: a replay still succeeds after the limit is used up; replays spend no quota",
  async () => {
    using t = createTestHarness();
    const owner = t.db.addUser();
    stubSubmit(t);
    const key = crypto.randomUUID();
    const first = await t.invoke(options, handler, {
      body: businessAppeal,
      user: owner,
      idempotencyKey: key,
    });
    assertEquals(first.status, 201);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("appeal-submit", owner.id)), 1);
    const replay = await t.invoke(options, handler, {
      body: businessAppeal,
      user: owner,
      idempotencyKey: key,
    });
    assertEquals(replay.meta?.replayed, true);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("appeal-submit", owner.id)), 1);

    t.db.rateLimitHits.set(rateLimitKey("appeal-submit", owner.id), RATE_LIMITS["appeal-submit"].max);
    const again = await t.invoke(options, handler, {
      body: businessAppeal,
      user: owner,
      idempotencyKey: key,
    });
    assertEquals(again.status, 201);
    assertEquals(again.meta?.replayed, true);
    assertEquals(again.data, first.data);
    const fresh = await t.invoke(options, handler, { body: businessAppeal, user: owner });
    assertEquals(fresh.status, 429);
    assertEquals(t.db.rpcCalls("svc_submit_appeal").length, 1);
    // The 429 is not stored: only the first request's result is in the idempotency store.
    assertEquals(t.db.idempotency.size, 1);
  },
);

Deno.test("appeal-submit: an unexpected RPC shape is a 500", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  t.db.onRpc("svc_submit_appeal", { appeal_id: APPEAL, status: "decided" });
  const res = await t.invoke(options, handler, { body: businessAppeal, user: owner });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

// ---------- Admin queue broadcast from the Edge layer (D75; rulings R4/R5, SCC-C2) ----------

function stubSubmitWithBroadcast(t: TestHarness) {
  t.db.onRpc("svc_submit_appeal", () => ({
    appeal_id: APPEAL,
    status: "submitted",
    reply_due_at: "2027-10-15T09:30:00.123456+00:00",
    decision_at: "2027-09-30T12:00:00+00:00",
    _broadcasts: [
      {
        topic: "admin:queue",
        event: "queue_changed",
        payload: { entity: "appeal", id: APPEAL },
        private: true,
      },
    ],
  }));
}

Deno.test("appeal-submit: _broadcasts is sent once after the RPC, never stored or returned", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  stubSubmitWithBroadcast(t);
  const key = crypto.randomUUID();
  const res = await t.invoke(options, handler, { body: businessAppeal, user: owner, idempotencyKey: key });
  assertEquals(res.status, 201);
  assertEquals(res.data, {
    appeal_id: APPEAL,
    status: "submitted",
    reply_due_at: "2027-10-15T09:30:00.123Z",
  });
  assertEquals(t.db.broadcasts, [
    {
      topic: "admin:queue",
      event: "queue_changed",
      payload: { entity: "appeal", id: APPEAL },
      private: true,
    },
  ]);
  assertEquals(broadcastCalls(t.net).length, 1);
  assertEquals(t.db.broadcastRequests[0]?.role, "service");
  const stored = JSON.stringify([...t.db.idempotency.values()]);
  assert(!stored.includes("_broadcasts") && !stored.includes("queue_changed"));

  const replay = await t.invoke(options, handler, { body: businessAppeal, user: owner, idempotencyKey: key });
  assertEquals(replay.meta?.replayed, true);
  assertEquals(broadcastCalls(t.net).length, 1); // no second broadcast on a replay
  assertEquals(t.db.rpcCalls("svc_submit_appeal").length, 1);
});

Deno.test("appeal-submit: a Realtime outage never fails the appeal", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  stubSubmitWithBroadcast(t);
  t.db.setBroadcastFailure(503);
  const res = await t.invoke(options, handler, { body: businessAppeal, user: owner });
  assertEquals(res.status, 201);
  assertEquals(t.db.broadcasts.length, 0);
});

Deno.test("appeal-submit: no broadcast when SQL refuses", async () => {
  using t = createTestHarness();
  const owner = t.db.addUser();
  t.db.onRpc("svc_submit_appeal", () => {
    throw sqlError("not_allowed");
  });
  const res = await t.invoke(options, handler, { body: businessAppeal, user: owner });
  assertEquals(res.status, 403);
  assertEquals(broadcastCalls(t.net).length, 0);
});
