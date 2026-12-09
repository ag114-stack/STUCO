// Unit tests for `redeem-swipe` (API Part 2 §7.1). No database or network: RPCs and tables are
// served by the harness fake (supabase/functions/README.md "Testing").

import { assert, assertEquals, assertExists } from "@std/assert";
import { normaliseTimestamps } from "@stuco/core/time/index.ts";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";
import { isStale } from "../_shared/location.ts";
import { resetSettingCache } from "../_shared/settings.ts";

const OFFER = "7d1c6a64-3a59-4f0e-9a43-3c1b8a3f2e10";
const OTHER_OFFER = "0b8e2d9e-5a51-4e43-9c76-2f6b0e1d3c44";
const BRANCH = "3f5b2a10-8c4d-4e6f-9a1b-2c3d4e5f6a7b";
const DEVICE = "c0ffee00-1111-4222-8333-444455556666";
const REDEMPTION = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const INSTALLATION = "inst-6f1e0c2a-6a8f-4f0f-9a43";
const LAT = 51.381123;
const LNG = -2.359045;

function harness(): TestHarness {
  resetSettingCache();
  return createTestHarness();
}

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    redemption_id: REDEMPTION,
    one_time_code: "0427",
    server_time: "2027-09-20T11:02:07.412345+00:00",
    redeemed_at: "2027-09-20T11:02:07.401+00:00",
    method: "swipe",
    geo_result: "confirmed",
    offer_id: OFFER,
    offer_title: "Two for one coffee",
    business_name: "Café Test",
    branch_name: "Branch A",
    first_name: "Sam",
    tier: "verified_student",
    left_shared: 9,
    left_branch: null,
    replayed: false,
    ...overrides,
  };
}

interface Setup {
  readonly student: TestUser;
}

function setUp(t: TestHarness): Setup {
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.setTable("student_devices", [
    { id: DEVICE, user_id: student.id, installation_id: INSTALLATION, revoked_at: null },
  ]);
  t.db.setTable("settings", [{ key: "redeem.location_max_age_s", value: 60 }]);
  t.db.onRpc("svc_geofence_result", [{ result: "confirmed", distance_m: 12.3 }]);
  t.db.onRpc("svc_record_location_sample", 101);
  t.db.onRpc("svc_attach_location_sample", true);
  t.db.onRpc("redeem_offer", (args) => payload({ geo_result: args["p_geo_result"] }));
  return { student };
}

function location(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    lat: LAT,
    lng: LNG,
    accuracy_m: 8,
    captured_at: new Date().toISOString(),
    is_mocked: false,
    ...overrides,
  };
}

function request(
  student: TestUser | null,
  overrides: { body?: unknown; key?: string | null; installation?: string | null } = {},
) {
  const headers: Record<string, string> = {};
  const installation = overrides.installation === undefined ? INSTALLATION : overrides.installation;
  if (installation !== null) headers["X-Stuco-Installation"] = installation;
  return {
    body: overrides.body ?? { offer_id: OFFER, branch_id: BRANCH, location: location() },
    ...(student === null ? {} : { user: student }),
    ...(overrides.key === undefined ? {} : { idempotencyKey: overrides.key }),
    headers,
  };
}

Deno.test("redeem-swipe: happy path records the sample first, redeems, then links the sample", async () => {
  using t = harness();
  const { student } = setUp(t);
  const key = crypto.randomUUID();

  const res = await t.invoke(options, handler, request(student, { key }));

  assertEquals(res.status, 200);
  assertEquals(res.data, normaliseTimestamps(payload()));
  assertEquals(res.meta?.replayed, undefined);

  const order = t.db.rpcNames().filter((n) => !n.startsWith("svc_idempotency") && n !== "svc_hit_rate_limit");
  assertEquals(order, [
    "svc_geofence_result",
    "svc_record_location_sample",
    "redeem_offer",
    "svc_attach_location_sample",
  ]);
  const redeem = t.db.rpcCalls("redeem_offer")[0];
  assertEquals(redeem?.role, "service");
  assertEquals(redeem?.args, {
    p_user: student.id,
    p_offer: OFFER,
    p_branch: BRANCH,
    p_method: "swipe",
    p_idem: key,
    p_geo_result: "confirmed",
    p_distance_m: 12.3,
    p_accuracy_m: 8,
  });
  const sample = t.db.rpcCalls("svc_record_location_sample")[0];
  assertEquals(sample?.role, "service");
  assertEquals(sample?.args["p_outcome"], "confirmed");
  assertEquals(sample?.args["p_lat"], LAT);
  assertEquals(t.db.rpcCalls("svc_attach_location_sample")[0]?.args, {
    p_sample: 101,
    p_user: student.id,
    p_redemption: REDEMPTION,
  });
  assertEquals(t.db.rateLimitHits.get(`redeem:user:${student.id}`), 1);
  assertEquals(res.logLine?.["entity_id"], OFFER);
  assertEquals(res.logLine?.["outcome"], "ok");
  assertEquals(t.db.unhandledRpcs, []);
  // No coordinates, token, installation id or one-time code in any log line.
  t.logs.assertNotContains(String(LAT), String(LNG), student.jwt, INSTALLATION, "0427");
});

Deno.test("redeem-swipe: no session is 401 and touches nothing", async () => {
  using t = harness();
  setUp(t);
  const res = await t.invoke(options, handler, request(null));
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.db.rpcNames(), []);
});

Deno.test("redeem-swipe: kill switch on is 403 feature_disabled before any counting", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.setFlag("kill_swipe_redemption", true);
  const res = await t.invoke(options, handler, request(student));
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "feature_disabled");
  assertEquals(t.db.rpcNames(), []);

  t.db.setFlag("kill_swipe_redemption", false);
  assertEquals((await t.invoke(options, handler, request(student))).status, 200);
});

Deno.test("redeem-swipe: 10 per minute per user, then 429 with Retry-After", async () => {
  using t = harness();
  const { student } = setUp(t);
  for (let i = 0; i < 10; i++) assertEquals((await t.invoke(options, handler, request(student))).status, 200);
  const res = await t.invoke(options, handler, request(student));
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assert(Number(res.headers.get("Retry-After")) >= 1);
  assertEquals(t.db.rpcCalls("redeem_offer").length, 10);
});

Deno.test("redeem-swipe: validation errors are 422 with field paths", async () => {
  using t = harness();
  const { student } = setUp(t);
  const missing = await t.invoke(
    options,
    handler,
    request(student, { body: { offer_id: OFFER, branch_id: BRANCH } }),
  );
  assertEquals(missing.status, 422);
  assertEquals(missing.error?.code, "validation_failed");
  assertExists(missing.error?.details?.["fields"]);
  assert("location" in (missing.error?.details?.["fields"] as Record<string, string>));

  const badLat = await t.invoke(
    options,
    handler,
    request(student, { body: { offer_id: OFFER, branch_id: BRANCH, location: location({ lat: 91 }) } }),
  );
  assertEquals(badLat.error?.code, "validation_failed");
  const notUuid = await t.invoke(
    options,
    handler,
    request(student, { body: { offer_id: "x", branch_id: BRANCH, location: location() } }),
  );
  assertEquals(notUuid.error?.code, "validation_failed");
  assertEquals(t.db.rpcCalls("redeem_offer").length, 0);
});

Deno.test("redeem-swipe: Idempotency-Key is required", async () => {
  using t = harness();
  const { student } = setUp(t);
  const res = await t.invoke(options, handler, request(student, { key: null }));
  assertEquals(res.status, 400);
  assertEquals(res.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("redeem_offer").length, 0);
});

Deno.test(
  "redeem-swipe: a retry with the same key replays the confirmation without redeeming again",
  async () => {
    using t = harness();
    const { student } = setUp(t);
    const key = crypto.randomUUID();
    const body = { offer_id: OFFER, branch_id: BRANCH, location: location() };
    const first = await t.invoke(options, handler, request(student, { key, body }));
    const second = await t.invoke(options, handler, request(student, { key, body }));
    assertEquals(second.status, 200);
    assertEquals(second.meta?.replayed, true);
    assertEquals(second.data, first.data);
    assertEquals(t.db.rpcCalls("redeem_offer").length, 1);
    assertEquals(t.db.rpcCalls("svc_record_location_sample").length, 1);

    // Same key, different body → 409, nothing redeemed.
    const conflict = await t.invoke(
      options,
      handler,
      request(student, { key, body: { ...body, offer_id: OTHER_OFFER } }),
    );
    assertEquals(conflict.status, 409);
    assertEquals(conflict.error?.code, "idempotency_conflict");
    assertEquals(t.db.rpcCalls("redeem_offer").length, 1);

    // Another student's key is never replayed to this student.
    const other = t.db.addUser();
    const stolen = await t.invoke(options, handler, request(other, { key, body }));
    assertEquals(stolen.error?.code, "idempotency_conflict");
  },
);

Deno.test("redeem-swipe: a business refusal is stored and replayed for the same key", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("sold_out");
  });
  const key = crypto.randomUUID();
  const body = { offer_id: OFFER, branch_id: BRANCH, location: location() };
  const first = await t.invoke(options, handler, request(student, { key, body }));
  const second = await t.invoke(options, handler, request(student, { key, body }));
  assertEquals(first.error?.code, "sold_out");
  assertEquals(second.error?.code, "sold_out");
  assertEquals(second.status, 422);
  assertEquals(t.db.rpcCalls("redeem_offer").length, 1);
});

Deno.test("redeem-swipe: SQL idempotency_conflict (key reused for another offer) is 409", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("idempotency_conflict");
  });
  const res = await t.invoke(options, handler, request(student));
  assertEquals(res.status, 409);
  assertEquals(res.error?.code, "idempotency_conflict");
});

Deno.test("redeem-swipe: installation header must match an active device of this user", async () => {
  using t = harness();
  const { student } = setUp(t);

  const missing = await t.invoke(options, handler, request(student, { installation: null }));
  assertEquals(missing.status, 422);
  assertEquals(missing.error?.code, "validation_failed");

  const unknown = await t.invoke(options, handler, request(student, { installation: "inst-unknown-000000" }));
  assertEquals(unknown.status, 403);
  assertEquals(unknown.error?.code, "device_revoked");

  t.db.setTable("student_devices", [
    { id: DEVICE, user_id: student.id, installation_id: INSTALLATION, revoked_at: "2027-09-01T00:00:00Z" },
  ]);
  assertEquals((await t.invoke(options, handler, request(student))).error?.code, "device_revoked");

  const other = t.db.addUser();
  t.db.setTable("student_devices", [
    { id: DEVICE, user_id: other.id, installation_id: INSTALLATION, revoked_at: null },
  ]);
  assertEquals((await t.invoke(options, handler, request(student))).error?.code, "device_revoked");

  // The device lookup is server-side; no location is touched for a refused device.
  assertEquals(t.db.rpcCalls("svc_record_location_sample").length, 0);
  assertEquals(t.db.rpcCalls("redeem_offer").length, 0);
  const lookups = t.db.calls.filter((c) => c.kind === "select" && c.name === "student_devices");
  assert(lookups.length > 0 && lookups.every((c) => c.role === "service"));
});

Deno.test("redeem-swipe: a stale fix is location_stale, recorded as a sample, never redeemed", async () => {
  using t = harness();
  const { student } = setUp(t);
  const old = new Date(Date.now() - 61_000).toISOString();
  const res = await t.invoke(
    options,
    handler,
    request(student, {
      body: { offer_id: OFFER, branch_id: BRANCH, location: location({ captured_at: old }) },
    }),
  );
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "location_stale");
  assertEquals(t.db.rpcCalls("svc_record_location_sample")[0]?.args["p_outcome"], "location_stale");
  assertEquals(t.db.rpcCalls("svc_geofence_result").length, 0);
  assertEquals(t.db.rpcCalls("redeem_offer").length, 0);

  // A fix from the future (wrong phone clock) is stale too.
  const future = new Date(Date.now() + 120_000).toISOString();
  const ahead = await t.invoke(
    options,
    handler,
    request(student, {
      body: { offer_id: OFFER, branch_id: BRANCH, location: location({ captured_at: future }) },
    }),
  );
  assertEquals(ahead.error?.code, "location_stale");
});

Deno.test("redeem-swipe: the freshness limit comes from public.settings, not the client", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.setTable("settings", [{ key: "redeem.location_max_age_s", value: "120" }]);
  resetSettingCache();
  const ninety = new Date(Date.now() - 90_000).toISOString();
  const res = await t.invoke(
    options,
    handler,
    request(student, {
      body: { offer_id: OFFER, branch_id: BRANCH, location: location({ captured_at: ninety }) },
    }),
  );
  assertEquals(res.status, 200);

  // A missing row falls back to the seeded 60 s.
  t.db.setTable("settings", []);
  resetSettingCache();
  const again = await t.invoke(
    options,
    handler,
    request(student, {
      body: { offer_id: OFFER, branch_id: BRANCH, location: location({ captured_at: ninety }) },
    }),
  );
  assertEquals(again.error?.code, "location_stale");
});

Deno.test("redeem-swipe: isStale is two-sided against the server clock", () => {
  const now = Date.parse("2027-09-20T11:00:00Z");
  assertEquals(isStale("2027-09-20T10:59:00Z", 60, now), false);
  assertEquals(isStale("2027-09-20T10:58:59Z", 60, now), true);
  assertEquals(isStale("2027-09-20T11:01:01Z", 60, now), true);
  assertEquals(isStale("not a date", 60, now), true);
});

for (const code of ["too_far", "location_unconfirmed"] as const) {
  Deno.test(`redeem-swipe: ${code} is decided by redeem_offer and offers the offer QR fallback`, async () => {
    using t = harness();
    const { student } = setUp(t);
    const geo = code === "too_far" ? "too_far" : "unconfirmed";
    t.db.onRpc("svc_geofence_result", [{ result: geo, distance_m: 420 }]);
    t.db.onRpc("redeem_offer", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, request(student));
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, code);
    assertEquals(res.error?.details?.["fallback"], "offer_qr");
    assertEquals(t.db.rpcCalls("redeem_offer")[0]?.args["p_geo_result"], geo);
    assertEquals(t.db.rpcCalls("svc_record_location_sample")[0]?.args["p_outcome"], geo);
    assertEquals(t.db.rpcCalls("svc_attach_location_sample")[0]?.args, {
      p_sample: 101,
      p_user: student.id,
      p_outcome: code,
    });
  });
}

Deno.test(
  "redeem-swipe: unconfirmed location allowed by the business succeeds with the amber result",
  async () => {
    using t = harness();
    const { student } = setUp(t);
    t.db.onRpc("svc_geofence_result", [{ result: "unconfirmed", distance_m: "61.5" }]);
    const res = await t.invoke(options, handler, request(student));
    assertEquals(res.status, 200);
    assertEquals((res.data as Record<string, unknown>)["geo_result"], "unconfirmed");
    assertEquals(t.db.rpcCalls("redeem_offer")[0]?.args["p_distance_m"], 61.5);
  },
);

Deno.test("redeem-swipe: first-N sold out is atomic in SQL and returned as sold_out", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("sold_out");
  });
  const res = await t.invoke(options, handler, request(student));
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "sold_out");
  assertEquals(res.error?.details?.["fallback"], undefined);
  assertEquals(t.db.rpcCalls("svc_attach_location_sample")[0]?.args["p_outcome"], "sold_out");
});

Deno.test("redeem-swipe: every other redeem_offer refusal passes through unchanged", async () => {
  using t = harness();
  const { student } = setUp(t);
  const codes = [
    "not_live",
    "not_started",
    "ended",
    "tier_locked",
    "outside_valid_times",
    "already_used",
    "cooldown",
    "sold_out_branch",
    "daily_limit",
    "daily_limit_branch",
    "swipe_not_allowed",
    "not_at_branch",
    "account_inactive",
    "not_found",
  ];
  for (const code of codes) {
    t.db.rateLimitHits.clear();
    t.db.onRpc("redeem_offer", () => {
      throw sqlError(code, code === "cooldown" ? { available_again_at: "2027-09-20T11:06:00Z" } : undefined);
    });
    const res = await t.invoke(options, handler, request(student));
    assertEquals(res.error?.code, code);
    assert(res.status >= 400 && res.status < 500, `${code} → ${res.status}`);
  }
  // DETAIL from our own SQL is passed on.
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("cooldown", { available_again_at: "2027-09-20T11:06:00Z" });
  });
  const cooldown = await t.invoke(options, handler, request(student));
  assertEquals(cooldown.error?.details?.["available_again_at"], "2027-09-20T11:06:00Z");
});

Deno.test("redeem-swipe: an unknown branch keeps no sample and lets redeem_offer refuse", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("svc_geofence_result", [{ result: "too_far", distance_m: null }]);
  t.db.onRpc("svc_record_location_sample", () => {
    throw sqlError("validation_failed");
  });
  t.db.onRpc("redeem_offer", () => {
    throw sqlError("not_at_branch");
  });
  const res = await t.invoke(options, handler, request(student));
  assertEquals(res.error?.code, "not_at_branch");
  assertEquals(t.db.rpcCalls("svc_attach_location_sample").length, 0);
});

Deno.test("redeem-swipe: a failed sample link never changes a successful redemption", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("svc_attach_location_sample", () => {
    throw sqlError("not_found");
  });
  const res = await t.invoke(options, handler, request(student));
  assertEquals(res.status, 200);
});

Deno.test("redeem-swipe: an unexpected RPC shape is 500 with no detail", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("redeem_offer", { surprise: true });
  const res = await t.invoke(options, handler, request(student));
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
  assertEquals(res.error?.details, undefined);
});

// ---------- 0022: broadcasts from the Edge layer (D75; ruling R4) ----------

const STOCK_BROADCAST = {
  topic: `stock:offer:${OFFER}`,
  event: "stock",
  private: true,
  payload: { branch_id: BRANCH, left_shared: 9, left_branch: null },
};

Deno.test(
  "redeem-swipe: _broadcasts is sent once after the commit and never returned or stored",
  async () => {
    using t = harness();
    const { student } = setUp(t);
    t.db.onRpc("redeem_offer", () => ({ ...payload(), _broadcasts: [STOCK_BROADCAST] }));
    const key = crypto.randomUUID();
    const body = { offer_id: OFFER, branch_id: BRANCH, location: location() }; // same body hash twice

    const res = await t.invoke(options, handler, request(student, { key, body }));

    assertEquals(res.status, 200);
    assertEquals(res.data, normaliseTimestamps(payload()));
    assertEquals(t.db.broadcasts, [STOCK_BROADCAST]);
    assertEquals(t.db.broadcastRequests, [{ role: "service", count: 1 }]);
    const call = t.net.calls.find((c) => c.url.endsWith("/realtime/v1/api/broadcast"));
    assertExists(call?.headers.get("apikey"));
    const stored = [...t.db.idempotency.values()][0];
    assert(stored !== undefined && !JSON.stringify(stored.response).includes("_broadcasts"));

    const replay = await t.invoke(options, handler, request(student, { key, body }));
    assertEquals(replay.meta?.replayed, true);
    assertEquals(replay.data, res.data);
    assertEquals(t.db.broadcastRequests.length, 1);
    assertEquals(t.db.rpcCalls("redeem_offer").length, 1);
  },
);

Deno.test("redeem-swipe: a Realtime outage never fails the redemption", async () => {
  for (const failure of [500, "network"] as const) {
    using t = harness();
    const { student } = setUp(t);
    t.db.onRpc("redeem_offer", () => ({ ...payload(), _broadcasts: [STOCK_BROADCAST] }));
    t.db.setBroadcastFailure(failure);
    const res = await t.invoke(options, handler, request(student));
    assertEquals(res.status, 200);
    assertEquals(res.data, normaliseTimestamps(payload()));
  }
});

Deno.test(
  "redeem-swipe: swipe_not_allowed (staff_scan offer, 0022) passes through with no fallback",
  async () => {
    using t = harness();
    const { student } = setUp(t);
    t.db.onRpc("redeem_offer", () => {
      throw sqlError("swipe_not_allowed");
    });
    const res = await t.invoke(options, handler, request(student));
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "swipe_not_allowed");
    assertEquals(res.error?.details?.["fallback"], undefined);
    assertEquals(t.db.broadcasts, []);
  },
);
