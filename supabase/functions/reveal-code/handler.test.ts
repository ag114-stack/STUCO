// Unit tests for `reveal-code` (API Part 2 §7.3). No database or network.

import { assert, assertEquals } from "@std/assert";
import { createTestHarness, sqlError, type TestHarness, type TestUser } from "../_shared/testing/mod.ts";
import { resetSettingCache } from "../_shared/settings.ts";
import { handler, options } from "./handler.ts";
import { formatDays, formatValidTimes } from "./valid-times.ts";

const TILL = "7d1c6a64-3a59-4f0e-9a43-3c1b8a3f2e10";
const ONLINE = "0b8e2d9e-5a51-4e43-9c76-2f6b0e1d3c44";
const BRANCH_ONLY = "5e0c8f4a-1d2b-4c3e-8f9a-0b1c2d3e4f5a";
const MISSING = "9f9f9f9f-0000-4000-8000-000000000000";
const BRANCH = "3f5b2a10-8c4d-4e6f-9a1b-2c3d4e5f6a7b";
const DEVICE = "c0ffee00-1111-4222-8333-444455556666";
const REDEMPTION = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
const EARLIER = "b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e";
const INSTALLATION = "inst-6f1e0c2a-6a8f-4f0f-9a43";
const CODE = "STUCO10";
const LAT = 51.381123;
const LNG = -2.359045;

function harness(): TestHarness {
  resetSettingCache();
  return createTestHarness();
}

function revealed(args: Record<string, unknown>): Record<string, unknown> {
  const till = args["p_offer"] !== ONLINE;
  return {
    redemption_id: REDEMPTION,
    one_time_code: "1234",
    server_time: "2027-09-20T11:02:07.412345+00:00",
    redeemed_at: "2027-09-20T11:02:07.401+00:00",
    method: till ? "till_code_reveal" : "online_code_reveal",
    geo_result: args["p_geo_result"] === "confirmed" ? "confirmed" : "not_applicable",
    offer_id: args["p_offer"],
    offer_title: "Ten per cent off",
    business_name: "Café Test",
    branch_name: till ? "Branch A" : null,
    first_name: "Sam",
    tier: "member",
    left_shared: null,
    left_branch: null,
    replayed: false,
    code: CODE,
    counted: true,
  };
}

/** reveal_code's branch-only geofence (0021, re-show included): a refusal is an SQL error. */
function geofenced(allowUnconfirmed: boolean, reshow = false) {
  return (args: Record<string, unknown>): Record<string, unknown> => {
    const geo = args["p_geo_result"];
    if (geo === "unconfirmed" && !allowUnconfirmed) throw sqlError("location_unconfirmed");
    if (geo !== "confirmed" && geo !== "unconfirmed") throw sqlError("too_far");
    return reshow
      ? { code: CODE, counted: false, redemption_id: EARLIER, branch_name: "Branch A" }
      : revealed(args);
  };
}

function setUp(t: TestHarness): { student: TestUser } {
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.setTable("student_devices", [
    { id: DEVICE, user_id: student.id, installation_id: INSTALLATION, revoked_at: null },
  ]);
  t.db.setTable("settings", [{ key: "redeem.location_max_age_s", value: 60 }]);
  t.db.setTable("offers", [
    {
      id: TILL,
      check_method: "till_code",
      reveal_only_at_branch: false,
      valid_slots: [{ days: ["mon", "tue", "wed", "thu"], from: "14:00", to: "17:00" }],
      deleted_at: null,
    },
    {
      id: ONLINE,
      check_method: "online_code",
      reveal_only_at_branch: false,
      valid_slots: [],
      deleted_at: null,
    },
    {
      id: BRANCH_ONLY,
      check_method: "till_code",
      reveal_only_at_branch: true,
      valid_slots: [],
      deleted_at: null,
    },
  ]);
  t.db.onRpc("reveal_code", revealed);
  t.db.onRpc("svc_geofence_result", [{ result: "confirmed", distance_m: 9.5 }]);
  t.db.onRpc("svc_record_location_sample", 77);
  t.db.onRpc("svc_attach_location_sample", true);
  return { student };
}

function location(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    lat: LAT,
    lng: LNG,
    accuracy_m: 10,
    captured_at: new Date().toISOString(),
    is_mocked: false,
    ...overrides,
  };
}

function request(
  student: TestUser | null,
  body: unknown,
  overrides: { key?: string | null; installation?: string | null } = {},
) {
  const installation = overrides.installation === undefined ? INSTALLATION : overrides.installation;
  const headers: Record<string, string> = {};
  if (installation !== null) headers["X-Stuco-Installation"] = installation;
  return {
    body,
    ...(student === null ? {} : { user: student }),
    ...(overrides.key === undefined ? {} : { idempotencyKey: overrides.key }),
    headers,
  };
}

const tillBody = { offer_id: TILL, branch_id: BRANCH };

Deno.test("reveal-code: a till code is revealed and counted", async () => {
  using t = harness();
  const { student } = setUp(t);
  const key = crypto.randomUUID();
  // A location sent for an offer that is not branch-only is ignored and never stored.
  const res = await t.invoke(
    options,
    handler,
    request(student, { ...tillBody, location: location() }, { key }),
  );
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    code: CODE,
    counted: true,
    redemption_id: REDEMPTION,
    branch_name: "Branch A",
    valid_times: "Mon–Thu 14:00–17:00",
    copy_hint: "till",
  });
  const call = t.db.rpcCalls("reveal_code")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, {
    p_user: student.id,
    p_offer: TILL,
    p_branch: BRANCH,
    p_idem: key,
    p_geo_result: "not_applicable",
    p_distance_m: null,
    p_accuracy_m: null,
  });
  assertEquals(t.db.rpcCalls("svc_geofence_result").length, 0);
  assertEquals(t.db.rpcCalls("svc_record_location_sample").length, 0);
  assertEquals(res.logLine?.["entity_id"], TILL);
  assertEquals(t.db.unhandledRpcs, []);
  t.logs.assertNotContains(CODE, student.jwt, String(LAT), INSTALLATION);
});

Deno.test("reveal-code: an online code has no branch and the online copy hint", async () => {
  using t = harness();
  const { student } = setUp(t);
  const res = await t.invoke(options, handler, request(student, { offer_id: ONLINE, branch_id: null }));
  assertEquals(res.status, 200);
  assertEquals(res.data, {
    code: CODE,
    counted: true,
    redemption_id: REDEMPTION,
    branch_name: null,
    valid_times: null,
    copy_hint: "online",
  });
});

Deno.test("reveal-code: re-showing an earlier reveal is not counted again", async () => {
  using t = harness();
  const { student } = setUp(t);
  // 0021 fn_integ #3: SQL returns the branch stored on the earlier reveal.
  t.db.onRpc("reveal_code", { code: CODE, counted: false, redemption_id: EARLIER, branch_name: "Branch A" });
  const res = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(res.status, 200);
  const data = res.data as Record<string, unknown>;
  assertEquals(data["counted"], false);
  assertEquals(data["redemption_id"], EARLIER);
  assertEquals(data["branch_name"], "Branch A");
  // Nothing is read at the Edge: the name never comes from the client's branch_id.
  assertEquals(
    t.db.calls.filter((c) => c.kind === "select" && (c.name === "branches" || c.name === "redemptions")),
    [],
  );
});

Deno.test("reveal-code: a re-show without a stored branch has no branch name", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("reveal_code", { code: CODE, counted: false, redemption_id: EARLIER, branch_name: null });
  const res = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(res.status, 200);
  assertEquals((res.data as Record<string, unknown>)["branch_name"], null);
});

Deno.test("reveal-code: auth, kill switch, rate limit, validation and idempotency key", async () => {
  using t = harness();
  const { student } = setUp(t);

  const anon = await t.invoke(options, handler, request(null, tillBody));
  assertEquals(anon.status, 401);

  t.db.setFlag("kill_code_reveal", true);
  const killed = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(killed.status, 403);
  assertEquals(killed.error?.code, "feature_disabled");
  assertEquals(t.db.rpcCalls("reveal_code").length, 0);
  t.db.setFlag("kill_code_reveal", false);

  const invalid = await t.invoke(options, handler, request(student, { offer_id: TILL }));
  assertEquals(invalid.status, 422);
  assertEquals(invalid.error?.code, "validation_failed");

  const noKey = await t.invoke(options, handler, request(student, tillBody, { key: null }));
  assertEquals(noKey.status, 400);
  assertEquals(noKey.error?.code, "idempotency_key_required");

  for (let i = 0; i < 10; i++) await t.invoke(options, handler, request(student, tillBody));
  const limited = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(limited.status, 429);
  // Counted after the idempotency lookup: the request with no key never reached the limit.
  assertEquals(t.db.rateLimitHits.get(`reveal-code:user:${student.id}`), 12);
});

Deno.test("reveal-code: same key replays, different body conflicts", async () => {
  using t = harness();
  const { student } = setUp(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, request(student, tillBody, { key }));
  const second = await t.invoke(options, handler, request(student, tillBody, { key }));
  assertEquals(second.meta?.replayed, true);
  assertEquals(second.data, first.data);
  assertEquals(t.db.rpcCalls("reveal_code").length, 1);
  const conflict = await t.invoke(
    options,
    handler,
    request(student, { offer_id: ONLINE, branch_id: null }, { key }),
  );
  assertEquals(conflict.status, 409);
  assertEquals(conflict.error?.code, "idempotency_conflict");
});

Deno.test("reveal-code: needs an active device of this user", async () => {
  using t = harness();
  const { student } = setUp(t);
  assertEquals(
    (await t.invoke(options, handler, request(student, tillBody, { installation: null }))).error?.code,
    "validation_failed",
  );
  const revoked = await t.invoke(
    options,
    handler,
    request(student, tillBody, { installation: "inst-revoked-0000" }),
  );
  assertEquals(revoked.status, 403);
  assertEquals(revoked.error?.code, "device_revoked");
  assertEquals(t.db.rpcCalls("reveal_code").length, 0);
});

Deno.test("reveal-code: branch-only till code needs a branch and a location", async () => {
  using t = harness();
  const { student } = setUp(t);
  const noBranch = await t.invoke(
    options,
    handler,
    request(student, { offer_id: BRANCH_ONLY, branch_id: null, location: location() }),
  );
  assertEquals(noBranch.status, 422);
  assertEquals(noBranch.error?.code, "branch_required");

  const noLocation = await t.invoke(
    options,
    handler,
    request(student, { offer_id: BRANCH_ONLY, branch_id: BRANCH }),
  );
  assertEquals(noLocation.status, 422);
  assertEquals(noLocation.error?.code, "validation_failed");
  assert("location" in (noLocation.error?.details?.["fields"] as Record<string, string>));
  assertEquals(t.db.rpcCalls("reveal_code").length, 0);
});

Deno.test("reveal-code: branch-only till code applies the method A location rules", async () => {
  using t = harness();
  const { student } = setUp(t);
  const res = await t.invoke(
    options,
    handler,
    request(student, { offer_id: BRANCH_ONLY, branch_id: BRANCH, location: location() }),
  );
  assertEquals(res.status, 200);
  const names = t.db.rpcNames().filter((n) => !n.startsWith("svc_idempotency") && n !== "svc_hit_rate_limit");
  assertEquals(names, [
    "svc_geofence_result",
    "svc_record_location_sample",
    "reveal_code",
    "svc_attach_location_sample",
  ]);
  const call = t.db.rpcCalls("reveal_code")[0];
  assertEquals(call?.args["p_geo_result"], "confirmed");
  assertEquals(call?.args["p_distance_m"], 9.5);
  assertEquals(call?.args["p_accuracy_m"], 10);
  assertEquals(t.db.rpcCalls("svc_attach_location_sample")[0]?.args["p_redemption"], REDEMPTION);
  t.logs.assertNotContains(String(LAT), String(LNG));
});

Deno.test("reveal-code: branch-only stale fix is location_stale and recorded", async () => {
  using t = harness();
  const { student } = setUp(t);
  const old = new Date(Date.now() - 65_000).toISOString();
  const res = await t.invoke(
    options,
    handler,
    request(student, { offer_id: BRANCH_ONLY, branch_id: BRANCH, location: location({ captured_at: old }) }),
  );
  assertEquals(res.error?.code, "location_stale");
  assertEquals(t.db.rpcCalls("svc_record_location_sample")[0]?.args["p_outcome"], "location_stale");
  assertEquals(t.db.rpcCalls("reveal_code").length, 0);
});

Deno.test(
  "reveal-code: branch-only too_far and location_unconfirmed offer the offer QR fallback",
  async () => {
    using t = harness();
    const { student } = setUp(t);
    t.db.onRpc("reveal_code", geofenced(false));
    for (const [geo, code] of [
      ["too_far", "too_far"],
      ["unconfirmed", "location_unconfirmed"],
    ] as const) {
      t.db.onRpc("svc_geofence_result", [{ result: geo, distance_m: 800 }]);
      const res = await t.invoke(
        options,
        handler,
        request(student, { offer_id: BRANCH_ONLY, branch_id: BRANCH, location: location() }),
      );
      assertEquals(res.error?.code, code);
      assertEquals(res.error?.details?.["fallback"], "offer_qr");
      const attach = t.db.rpcCalls("svc_attach_location_sample");
      assertEquals(attach[attach.length - 1]?.args["p_outcome"], code);
    }
    // SQL decides (0021): the verdict is passed to reveal_code, which refuses.
    assertEquals(
      t.db.rpcCalls("reveal_code").map((c) => c.args["p_geo_result"]),
      ["too_far", "unconfirmed"],
    );
  },
);

Deno.test("reveal-code: a branch-only re-show from too far away is refused", async () => {
  using t = harness();
  const { student } = setUp(t);
  // 0021 fn_integ #3: reveal_code's re-show path applies the geofence too.
  t.db.onRpc("reveal_code", geofenced(false, true));
  t.db.onRpc("svc_geofence_result", [{ result: "too_far", distance_m: 2000 }]);
  const res = await t.invoke(
    options,
    handler,
    request(student, { offer_id: BRANCH_ONLY, branch_id: BRANCH, location: location() }),
  );
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "too_far");
  assertEquals(res.error?.details?.["fallback"], "offer_qr");
  assertEquals(t.db.rpcCalls("reveal_code")[0]?.args["p_geo_result"], "too_far");
  assertEquals(t.db.rpcCalls("svc_attach_location_sample")[0]?.args["p_outcome"], "too_far");
  t.logs.assertNotContains(CODE);
});

Deno.test("reveal-code: an unconfirmed fix passes when the business allows it", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("reveal_code", geofenced(true));
  t.db.onRpc("svc_geofence_result", [{ result: "unconfirmed", distance_m: 120 }]);
  const res = await t.invoke(
    options,
    handler,
    request(student, { offer_id: BRANCH_ONLY, branch_id: BRANCH, location: location() }),
  );
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcCalls("reveal_code")[0]?.args["p_geo_result"], "unconfirmed");
});

Deno.test("reveal-code: branch-only re-show does not link the new sample to the old redemption", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("reveal_code", { code: CODE, counted: false, redemption_id: EARLIER, branch_name: "Branch A" });
  const res = await t.invoke(
    options,
    handler,
    request(student, { offer_id: BRANCH_ONLY, branch_id: BRANCH, location: location() }),
  );
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcCalls("svc_attach_location_sample").length, 0);
});

Deno.test("reveal-code: SQL refusals pass through", async () => {
  using t = harness();
  const { student } = setUp(t);
  for (const code of [
    "method_not_supported",
    "tier_locked",
    "not_live",
    "not_at_branch",
    "branch_required",
    "sold_out",
    "ended",
    "cooldown",
  ]) {
    t.db.rateLimitHits.clear();
    t.db.onRpc("reveal_code", () => {
      throw sqlError(code);
    });
    const res = await t.invoke(options, handler, request(student, tillBody));
    assertEquals(res.error?.code, code);
    assertEquals(res.status, 422);
    assertEquals(res.error?.details?.["fallback"], undefined);
  }
  // A suspended student is refused on a re-show too (0021 fn_integ #3).
  t.db.rateLimitHits.clear();
  t.db.onRpc("reveal_code", () => {
    throw sqlError("account_inactive");
  });
  const inactive = await t.invoke(options, handler, request(student, tillBody));
  assertEquals([inactive.status, inactive.error?.code], [403, "account_inactive"]);
});

Deno.test("reveal-code: an unknown offer is left to reveal_code (not_found)", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("reveal_code", () => {
    throw sqlError("not_found");
  });
  const res = await t.invoke(options, handler, request(student, { offer_id: MISSING, branch_id: BRANCH }));
  assertEquals(res.status, 404);
  assertEquals(res.error?.code, "not_found");
});

Deno.test("reveal-code: an unexpected RPC shape is 500", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("reveal_code", { code: CODE });
  const res = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

Deno.test("valid-times: formatting", () => {
  assertEquals(formatDays(["mon", "tue", "wed", "thu"]), "Mon–Thu");
  assertEquals(formatDays(["mon", "wed"]), "Mon, Wed");
  assertEquals(formatDays(["fri", "sat"]), "Fri, Sat");
  assertEquals(formatDays(["sun", "mon", "tue", "wed", "thu", "fri", "sat"]), "Every day");
  assertEquals(formatDays(["mon", "tue", "wed", "sat"]), "Mon–Wed, Sat");
  assertEquals(
    formatValidTimes([
      { days: ["sat", "sun"], from: "10:00:00", to: "12:00" },
      { days: ["mon", "tue", "wed"], from: "22:00", to: "02:00" },
    ]),
    "Sat, Sun 10:00–12:00; Mon–Wed 22:00–02:00",
  );
  assertEquals(formatValidTimes([]), null);
  assertEquals(formatValidTimes([{ days: ["xyz"], from: "1", to: "2" }]), null);
  assertEquals(formatValidTimes(null), null);
});

// ---------- 0022: broadcasts from the Edge layer (D75; ruling R4) ----------

const STOCK = {
  topic: `stock:offer:${TILL}`,
  event: "stock",
  private: true,
  payload: { branch_id: BRANCH, left_shared: 4, left_branch: null },
};

Deno.test(
  "reveal-code: a counted reveal sends its stock broadcast once, never returned or stored",
  async () => {
    using t = harness();
    const { student } = setUp(t);
    t.db.onRpc("reveal_code", (args: Record<string, unknown>) => ({
      ...revealed(args),
      _broadcasts: [STOCK],
    }));
    const key = crypto.randomUUID();

    const res = await t.invoke(options, handler, request(student, tillBody, { key }));

    assertEquals(res.status, 200);
    assertEquals(res.data, {
      code: CODE,
      counted: true,
      redemption_id: REDEMPTION,
      branch_name: "Branch A",
      valid_times: "Mon–Thu 14:00–17:00",
      copy_hint: "till",
    });
    assertEquals(t.db.broadcasts, [STOCK]);
    assertEquals(t.db.broadcastRequests, [{ role: "service", count: 1 }]);
    const stored = [...t.db.idempotency.values()][0];
    assert(stored !== undefined && !JSON.stringify(stored.response).includes("_broadcasts"));

    const replay = await t.invoke(options, handler, request(student, tillBody, { key }));
    assertEquals(replay.meta?.replayed, true);
    assertEquals(replay.data, res.data);
    assertEquals(t.db.rpcCalls("reveal_code").length, 1);
    assertEquals(t.db.broadcastRequests.length, 1);
  },
);

Deno.test("reveal-code: a re-show (counted: false) or an SQL replay broadcasts nothing", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("reveal_code", {
    code: CODE,
    counted: false,
    redemption_id: EARLIER,
    branch_name: "Branch A",
    _broadcasts: [STOCK],
  });
  const reshow = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(reshow.status, 200);
  assertEquals(t.db.broadcastRequests, []);

  t.db.onRpc("reveal_code", (args: Record<string, unknown>) => ({
    ...revealed(args),
    replayed: true,
    _broadcasts: [STOCK],
  }));
  const sqlReplay = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(sqlReplay.status, 200);
  assertEquals(t.db.broadcastRequests, []);
});

Deno.test("reveal-code: a Realtime outage never fails the reveal", async () => {
  using t = harness();
  const { student } = setUp(t);
  t.db.onRpc("reveal_code", (args: Record<string, unknown>) => ({ ...revealed(args), _broadcasts: [STOCK] }));
  t.db.setBroadcastFailure("network");
  const res = await t.invoke(options, handler, request(student, tillBody));
  assertEquals(res.status, 200);
  assertEquals((res.data as Record<string, unknown>)["code"], CODE);
});
