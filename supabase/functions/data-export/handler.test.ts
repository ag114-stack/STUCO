// Unit tests for `data-export` admin mode (INF-20; Part 1 §4.9; Part 3 §11.4). The svc_* RPCs
// are stubbed; Supabase Storage is intercepted (the shared fake does not serve it).

import { assert, assertEquals } from "@std/assert";
import { RATE_LIMITS, rateLimitKey } from "@stuco/core/constants/index.ts";
import { interceptSupabase, type InterceptedCall } from "../cron-dispatch/test_helpers.ts";
import { createTestHarness, jsonResponse, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const SUBJECT = "5e4d3c2b-1a09-4877-9665-544332211000";
const EXPORT = "0e9d5b9b-4aee-4f2c-9deb-0c0c1e7b9d10";
const PATH = `data/${SUBJECT}/${EXPORT}.json`;
const REASON = "SAR via support ticket";
const SECRET_CONTENT = "favourite-cafe-history-marker";
const TOKEN = "signed-token-abc123";
const ADMIN_CLIENT = "web/2027.09.1";
const body = { user_id: SUBJECT, reason: REASON };

type StorageAnswer = (call: InterceptedCall) => Response;

function storage(
  upload: StorageAnswer = () => jsonResponse(200, { Key: `exports/${PATH}` }),
  sign?: StorageAnswer,
) {
  return interceptSupabase((call) => {
    if (call.method === "POST" && call.path === `/storage/v1/object/exports/${PATH}`) return upload(call);
    if (call.method === "POST" && call.path === `/storage/v1/object/sign/exports/${PATH}`) {
      return (
        sign ?? (() => jsonResponse(200, { signedURL: `/object/sign/exports/${PATH}?token=${TOKEN}` }))
      )(call);
    }
    return null;
  });
}

function stubRpcs(t: TestHarness) {
  t.db.onRpc("svc_admin_start_data_export", () => ({
    export_id: EXPORT,
    path: PATH,
    data: { profile: { first_name: "Sam" }, history: [SECRET_CONTENT] },
  }));
  t.db.onRpc("svc_finish_data_export", (args) =>
    args["p_ok"] === true
      ? { export_id: EXPORT, expires_at: "2027-10-02T10:00:00.123456+00:00", replayed: false }
      : { export_id: EXPORT, cancelled: true },
  );
}

function invoke(t: TestHarness, user: { jwt: string } | undefined, b: unknown = body, key?: string) {
  return t.invoke(options, handler, {
    body: b,
    ...(user === undefined ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: ADMIN_CLIENT,
  });
}

Deno.test("data-export: an aal2 support admin gets a 24 h signed link; content never logged", async () => {
  using t = createTestHarness();
  using s = storage();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
  stubRpcs(t);
  const res = await invoke(t, admin);
  assertEquals(res.status, 200);
  const data = res.data as { export_id: string; url: string; expires_at: string };
  assertEquals(data.export_id, EXPORT);
  assertEquals(data.expires_at, "2027-10-02T10:00:00.123456Z");
  assert(data.url.startsWith(`http://supabase.test/storage/v1/object/sign/exports/${PATH}?token=${TOKEN}`));
  assert(data.url.includes("download=stuco-data-export.json"));
  const start = t.db.rpcCalls("svc_admin_start_data_export")[0];
  assertEquals(start?.role, "service");
  assertEquals(start?.args, { p_actor: admin.id, p_user: SUBJECT, p_reason: REASON });
  const [upload] = s.callsTo("POST", `/storage/v1/object/exports/${PATH}`);
  assert(JSON.stringify(upload?.body).includes(SECRET_CONTENT));
  const [sign] = s.callsTo("POST", `/storage/v1/object/sign/exports/${PATH}`);
  assertEquals((sign?.body as { expiresIn?: number }).expiresIn, 86_400);
  const finish = t.db.rpcCalls("svc_finish_data_export")[0];
  assertEquals(finish?.args, { p_actor: admin.id, p_export: EXPORT, p_ok: true, p_reason: REASON });
  assertEquals(res.logLine?.["entity_id"], SUBJECT);
  t.logs.assertNotContains(SECRET_CONTENT, TOKEN, REASON, "Sam");
});

Deno.test(
  "data-export: self-service (non-admin) and admin without user_id → 403 feature_disabled",
  async () => {
    using t = createTestHarness();
    using s = storage();
    stubRpcs(t);
    const student = t.db.addUser({ claim: { roles: ["student"] } });
    for (const b of [{}, body]) {
      const res = await invoke(t, student, b);
      assertEquals(res.status, 403);
      assertEquals(res.error?.code, "feature_disabled");
    }
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    const noSubject = await invoke(t, admin, { reason: REASON });
    assertEquals(noSubject.error?.code, "feature_disabled");
    assertEquals(t.db.rpcCalls("svc_admin_start_data_export").length, 0);
    assertEquals(s.calls.length, 0);
    assertEquals(t.db.idempotency.size, 0);
  },
);

Deno.test("data-export: auth refusals (401, mfa_required, wrong admin role)", async () => {
  const cases: [string, (t: TestHarness) => { jwt: string } | undefined, number, string][] = [
    ["no session", () => undefined, 401, "unauthenticated"],
    ["no MFA", (t) => t.db.addUser({ aal: "aal1", adminRole: "support" }), 403, "mfa_required"],
    ["moderator", (t) => t.db.addUser({ aal: "aal2", adminRole: "moderator" }), 403, "forbidden"],
    ["sales", (t) => t.db.addUser({ aal: "aal2", adminRole: "sales" }), 403, "forbidden"],
  ];
  for (const [label, make, status, code] of cases) {
    using t = createTestHarness();
    using _s = storage();
    stubRpcs(t);
    const res = await invoke(t, make(t));
    assertEquals(res.status, status, label);
    assertEquals(res.error?.code, code, label);
    assertEquals(t.db.rpcCalls("svc_admin_start_data_export").length, 0, label);
  }
});

Deno.test("data-export: invalid body → 422; oversized → 413; missing key → 400", async () => {
  using t = createTestHarness();
  using _s = storage();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRpcs(t);
  const bad = await invoke(t, admin, { user_id: "x", reason: "" });
  assertEquals(bad.status, 422);
  assertEquals(Object.keys(bad.error?.details?.["fields"] as object).sort(), ["reason", "user_id"]);
  const big = await invoke(t, admin, { ...body, pad: "x".repeat(70 * 1024) });
  assertEquals(big.status, 413);
  const missing = await t.invoke(options, handler, {
    body,
    user: admin,
    idempotencyKey: null,
    client: ADMIN_CLIENT,
  });
  assertEquals(missing.status, 400);
  assertEquals(missing.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_admin_start_data_export").length, 0);
});

Deno.test("data-export: SQL rate_limited → 429 with Retry-After, not stored", async () => {
  using t = createTestHarness();
  using s = storage();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRpcs(t);
  t.db.onRpc("svc_admin_start_data_export", () => {
    throw sqlError("rate_limited", { retry_after: 3600 });
  });
  const key = crypto.randomUUID();
  const res = await invoke(t, admin, body, key);
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assertEquals(res.headers.get("Retry-After"), "3600");
  assertEquals(s.calls.length, 0);
  stubRpcs(t);
  const later = await invoke(t, admin, body, key);
  assertEquals(later.status, 200);
});

Deno.test("data-export: other SQL refusals pass through", async () => {
  for (const [code, status] of [
    ["not_allowed", 403],
    ["reason_required", 422],
    ["not_found", 404],
  ] as const) {
    using t = createTestHarness();
    using s = storage();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    t.db.onRpc("svc_admin_start_data_export", () => {
      throw sqlError(code);
    });
    const res = await invoke(t, admin);
    assertEquals(res.error?.code, code);
    assertEquals(res.status, status, code);
    assertEquals(s.calls.length, 0, code);
  }
});

Deno.test("data-export: upload failure → 503, export cancelled; same-key retry runs again", async () => {
  using t = createTestHarness();
  let failing = true;
  using s = storage((call) =>
    failing
      ? jsonResponse(500, { statusCode: "500", error: "boom", message: "boom" })
      : jsonResponse(200, { Key: call.path }),
  );
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRpcs(t);
  const key = crypto.randomUUID();
  const first = await invoke(t, admin, body, key);
  assertEquals(first.status, 503);
  assertEquals(first.error?.code, "dependency_unavailable");
  assertEquals(
    t.db.rpcCalls("svc_finish_data_export").map((c) => c.args["p_ok"]),
    [false],
  );
  failing = false;
  const retry = await invoke(t, admin, body, key);
  assertEquals(retry.status, 200);
  assertEquals(t.db.rpcCalls("svc_admin_start_data_export").length, 2);
  assertEquals(s.callsTo("POST", `/storage/v1/object/exports/${PATH}`).length, 2);
  t.logs.assertNotContains(SECRET_CONTENT, TOKEN);
});

Deno.test(
  "data-export: signing failure → 503 and the export is cancelled (even if cancel fails)",
  async () => {
    using t = createTestHarness();
    using _s = storage(undefined, () =>
      jsonResponse(400, { statusCode: "400", error: "bad", message: "bad" }),
    );
    const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
    stubRpcs(t);
    t.db.onRpc("svc_finish_data_export", () => {
      throw sqlError("not_found");
    });
    const res = await invoke(t, admin);
    assertEquals(res.status, 503);
    assertEquals(t.db.rpcCalls("svc_finish_data_export")[0]?.args["p_ok"], false);
  },
);

Deno.test(
  "data-export: subject's deletion prepared during the upload → SQL cancels it, 404 and no link",
  async () => {
    using t = createTestHarness();
    using _s = storage();
    const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
    stubRpcs(t);
    t.db.onRpc("svc_finish_data_export", { export_id: EXPORT, cancelled: true });
    const res = await invoke(t, admin);
    assertEquals(res.status, 404);
    assertEquals(res.error?.code, "not_found");
    assertEquals(res.data, null);
    assertEquals(t.db.rpcCalls("svc_finish_data_export")[0]?.args["p_ok"], true);
    t.logs.assertNotContains(SECRET_CONTENT, TOKEN);
  },
);

Deno.test("data-export: replay returns the same link with no second export or upload", async () => {
  using t = createTestHarness();
  using s = storage();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  stubRpcs(t);
  const key = crypto.randomUUID();
  const first = await invoke(t, admin, body, key);
  const again = await invoke(t, admin, body, key);
  assertEquals(again.status, 200);
  assertEquals(again.meta?.replayed, true);
  assertEquals(again.data, first.data);
  assertEquals(t.db.rpcCalls("svc_admin_start_data_export").length, 1);
  assertEquals(t.db.rpcCalls("svc_finish_data_export").length, 1);
  assertEquals(s.callsTo("POST", `/storage/v1/object/exports/${PATH}`).length, 1);
});

Deno.test("data-export: the shared admin rate limit applies", async () => {
  using t = createTestHarness();
  using _s = storage();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
  stubRpcs(t);
  t.db.rateLimitHits.set(rateLimitKey("admin", admin.id), RATE_LIMITS.admin.max);
  const res = await invoke(t, admin);
  assertEquals(res.status, 429);
  assertEquals(t.db.rpcCalls("svc_admin_start_data_export").length, 0);
});

Deno.test("data-export: a server path outside data/<user>/ is refused (500), nothing uploaded", async () => {
  using t = createTestHarness();
  using s = storage();
  const admin = t.db.addUser({ aal: "aal2", adminRole: "support" });
  stubRpcs(t);
  t.db.onRpc("svc_admin_start_data_export", { export_id: EXPORT, path: "../id-photos/x.jpg", data: {} });
  const res = await invoke(t, admin);
  assertEquals(res.status, 500);
  assertEquals(s.calls.length, 0);
});
