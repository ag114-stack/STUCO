// Tests for `notify` (API Part 3 §13.2–13.3). No network, database or environment: the shared
// harness fakes Supabase, and Resend / Expo Push are stubbed here (their hosts may only appear
// under supabase/functions/notify).

import { assert, assertEquals, assertExists } from "@std/assert";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  type TestHarness,
  TEST_CRON_SECRET,
} from "../_shared/testing/mod.ts";
import { BATCH_LIMIT, handler, LOAD_DEFER_MS, options, STALE_MINUTES } from "./handler.ts";
import { EXPO_PUSH_URL, RESEND_EMAILS_URL } from "./providers.ts";
import { created, failTableRead, interceptSupabase, type Interceptor } from "./test_helpers.ts";

const CRON_HEADERS = { "x-cron-secret": TEST_CRON_SECRET };
const STUDENT = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const OWNER = "7a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c8d";
const ADMIN = "8b3c4d5e-6f7a-4b2c-8d3e-4f5a6b7c8d9e";
const GONE = "9c4d5e6f-7a8b-4c3d-9e4f-5a6b7c8d9e0f";
/** A recipient whose Auth admin look-up fails with a 500. */
const FLAKY = "3f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c";
const BUSINESS = "1d5e6f7a-8b9c-4d4e-8f5a-6b7c8d9e0f1a";
const CASE_ID = "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b";
const STUDENT_EMAIL = "student.login@example.test";
const UNI_EMAIL = "ab123@bath.ac.uk";
const OWNER_EMAIL = "owner@cafe.example.test";
const ADMIN_EMAIL = "admin@stuco.example.test";

const TYPES = [
  ["verify.code", "essential", null, ["email"]],
  ["verify.result", "essential", null, ["inbox", "email"]],
  ["account.deletion", "essential", null, ["email"]],
  ["case.business_new", "transactional", null, ["inbox", "email"]],
  ["appeal.decided", "transactional", null, ["inbox", "email"]],
  ["wallet.reward_ready", "transactional", null, ["inbox"]],
  ["team.invite", "essential", null, ["email"]],
  ["auth.code", "essential", null, ["email"]],
  ["admin.privacy_complaint_ack_due", "essential", null, ["email"]],
  ["admin.case_escalated", "essential", null, ["email"]],
  ["marketing.stuco_announcement", "marketing", "ntf_marketing", ["inbox", "push", "email"]],
  ["followed.new_offer", "marketing", "ntf_followed", ["push", "inbox"]],
  ["waitlist.launch_alert", "transactional", null, ["email"]],
] as const;

interface Row {
  id: number;
  type_key: string;
  recipient_id: string | null;
  business_id?: string | null;
  payload?: Record<string, unknown>;
  audience?: unknown;
}

function queueRow(row: Row): Record<string, unknown> {
  return {
    audience: null,
    business_id: null,
    payload: {},
    dedupe_key: null,
    not_before: new Date().toISOString(),
    status: "processing",
    attempts: 1,
    last_error: null,
    created_at: new Date().toISOString(),
    processed_at: null,
    claimed_at: new Date().toISOString(),
    ...row,
  };
}

interface Setup {
  rows?: Row[];
  /** svc_check_message override; default allows every channel of the type. */
  check?: (args: Record<string, unknown>) => unknown;
  suppressed?: readonly string[];
  resend?: (req: Request) => Response | Promise<Response>;
}

function setup(t: TestHarness, s: Setup = {}): Interceptor {
  t.db.setTable(
    "notification_types",
    TYPES.map(([key, category, flag, channels]) => ({
      key,
      category,
      flag_key: flag,
      channels_allowed: [...channels],
      counts_toward_limits: category === "marketing",
    })),
  );
  t.db.setTable("profiles", [
    { id: STUDENT, login_email: STUDENT_EMAIL, status: "active" },
    { id: OWNER, login_email: "owner.personal@example.test", status: "active" },
  ]);
  t.db.setTable("business_users", [{ user_id: OWNER, email: OWNER_EMAIL }]);
  t.db.setTable("notifications", []);
  t.db.onRpc("svc_reclaim_stale_messages", 0);
  t.db.onRpc("svc_claim_messages", (s.rows ?? []).map(queueRow));
  t.db.onRpc(
    "svc_check_message",
    s.check ??
      ((args) => {
        const type = TYPES.find(([key]) => key === args["p_type"]);
        return { allowed: true, channels: type === undefined ? [] : [...type[3]] };
      }),
  );
  t.db.onRpc("svc_email_suppressed", (args) => (s.suppressed ?? []).includes(String(args["p_email"])));
  t.db.onRpc("svc_finish_message", null);
  t.db.onRpc("svc_log_message", null);
  t.net.on("POST", RESEND_EMAILS_URL, s.resend ?? (() => jsonResponse(200, { id: "re_msg_1" })));
  return interceptSupabase((call) => {
    if (call.method === "POST" && call.path === "/rest/v1/notifications") return created();
    if (call.method === "DELETE" && call.path === "/rest/v1/push_tokens")
      return new Response(null, { status: 204 });
    if (call.method === "GET" && call.path === `/auth/v1/admin/users/${ADMIN}`) {
      return jsonResponse(200, {
        id: ADMIN,
        aud: "authenticated",
        role: "authenticated",
        email: ADMIN_EMAIL,
      });
    }
    if (call.method === "GET" && call.path === `/auth/v1/admin/users/${FLAKY}`) {
      return jsonResponse(500, { code: 500, error_code: "unexpected_failure", msg: "boom" });
    }
    if (call.method === "GET" && call.path.startsWith("/auth/v1/admin/users/")) {
      return jsonResponse(404, { code: 404, error_code: "user_not_found", msg: "User not found" });
    }
    return null;
  });
}

function run(t: TestHarness, headers: Record<string, string> = CRON_HEADERS) {
  return t.invoke(options, handler, { body: {}, headers, client: null, idempotencyKey: null });
}

function finishes(t: TestHarness) {
  return t.db.rpcCalls("svc_finish_message").map((c) => c.args);
}

function finishOf(t: TestHarness, id: number) {
  const found = finishes(t).filter((a) => a["p_id"] === id);
  assertEquals(found.length, 1, `message ${id} must be finished exactly once`);
  return found[0] as Record<string, unknown>;
}

function resendCalls(t: TestHarness) {
  return t.net.calls.filter((c) => c.url === RESEND_EMAILS_URL);
}

function resendBodies(t: TestHarness) {
  return resendCalls(t).map((c) => JSON.parse(c.bodyText) as { to: string[]; subject: string; text: string });
}

// ---------- Authentication ----------

Deno.test("notify: 401 without x-cron-secret, before any database work", async () => {
  using t = createTestHarness();
  using _i = setup(t, { rows: [{ id: 1, type_key: "verify.result", recipient_id: STUDENT }] });
  const res = await run(t, {});
  assertEquals(res.status, 401);
  assertEquals(res.error?.code, "unauthenticated");
  assertEquals(t.db.rpcCalls("svc_claim_messages").length, 0);
  assertEquals(t.db.rpcCalls("svc_reclaim_stale_messages").length, 0);
  assertEquals(resendCalls(t).length, 0);
});

Deno.test("notify: 401 with a wrong secret and with a user JWT instead of the secret", async () => {
  using t = createTestHarness();
  using _i = setup(t);
  const wrong = await run(t, { "x-cron-secret": `${TEST_CRON_SECRET}x` });
  assertEquals(wrong.status, 401);
  const user = t.db.addUser({ claim: { roles: ["student"] } });
  const jwt = await t.invoke(options, handler, { body: {}, user, client: null, idempotencyKey: null });
  assertEquals(jwt.status, 401);
  assertEquals(t.db.rpcCalls("svc_claim_messages").length, 0);
});

Deno.test("notify: GET is not allowed", async () => {
  using t = createTestHarness();
  const res = await t.invoke(options, handler, { method: "GET", headers: CRON_HEADERS, client: null });
  assertEquals(res.status, 404);
});

Deno.test("notify: 500 when CRON_SHARED_SECRET is missing (fails closed)", async () => {
  using t = createTestHarness({ env: { CRON_SHARED_SECRET: null } });
  using _i = setup(t);
  const res = await run(t);
  assertEquals(res.status, 500);
  assertEquals(t.db.rpcCalls("svc_claim_messages").length, 0);
});

// ---------- Batch mechanics ----------

Deno.test("notify: empty queue reclaims stale rows, claims 200 and needs no Idempotency-Key", async () => {
  using t = createTestHarness();
  using _i = setup(t);
  t.db.onRpc("svc_reclaim_stale_messages", 3);
  const res = await run(t);
  assertEquals(res.status, 200);
  assertEquals(res.data, { reclaimed: 3, claimed: 0, sent: 0, suppressed: 0, deferred: 0, failed: 0 });
  assertEquals(t.db.rpcCalls("svc_reclaim_stale_messages")[0]?.args, { p_older_than_minutes: STALE_MINUTES });
  assertEquals(t.db.rpcCalls("svc_claim_messages")[0]?.args, { p_limit: BATCH_LIMIT });
  // Reclaim runs before the claim (security correction 8.3).
  const names = t.db.rpcNames();
  assert(names.indexOf("svc_reclaim_stale_messages") < names.indexOf("svc_claim_messages"));
  assertEquals(res.logLine?.["user_type"], "service");
});

Deno.test("notify: runs during maintenance (essential email keeps flowing)", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [{ id: 5, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } }],
  });
  t.db.setMaintenance("all", "Down for maintenance");
  const res = await run(t);
  assertEquals(res.status, 200);
  assertEquals(finishOf(t, 5)["p_status"], "sent");
});

Deno.test("notify: every database call uses the service role", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      { id: 1, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } },
      {
        id: 2,
        type_key: "verify.code",
        recipient_id: STUDENT,
        payload: { email: UNI_EMAIL, code: "123456" },
      },
    ],
  });
  await run(t);
  const roles = new Set(t.db.calls.filter((c) => c.kind !== "auth").map((c) => c.role));
  assertEquals([...roles], ["service"]);
});

// ---------- Delivery ----------

Deno.test("notify: verify.code goes to the university address, then the payload is blanked", async () => {
  using t = createTestHarness();
  using i = setup(t, {
    rows: [
      {
        id: 11,
        type_key: "verify.code",
        recipient_id: STUDENT,
        payload: { email: UNI_EMAIL, code: "482913", verification_id: CASE_ID, expires_minutes: 10 },
      },
    ],
  });
  const res = await run(t);
  assertEquals(res.data, { reclaimed: 0, claimed: 1, sent: 1, suppressed: 0, deferred: 0, failed: 0 });
  const [call] = resendCalls(t);
  assertExists(call);
  assertEquals(call.headers.get("Idempotency-Key"), "stuco-msg-11");
  assert(call.headers.get("Authorization")?.startsWith("Bearer re_"));
  const body = JSON.parse(call.bodyText) as Record<string, unknown>;
  assertEquals(body["to"], [UNI_EMAIL]);
  assert(String(body["text"]).includes("482913"));
  assertEquals(finishOf(t, 11), {
    p_id: 11,
    p_status: "sent",
    p_error: null,
    p_defer_until: null,
    p_blank_payload: true,
  });
  // Email only: no inbox row, so the code can never reach the app.
  assertEquals(i.callsTo("POST", "/rest/v1/notifications").length, 0);
  assertEquals(t.db.rpcCalls("svc_email_suppressed")[0]?.args, { p_email: UNI_EMAIL });
  t.logs.assertNotContains("482913", UNI_EMAIL, STUDENT_EMAIL);
});

Deno.test("notify: verify.result sends email to the login address and writes one inbox row", async () => {
  using t = createTestHarness();
  using i = setup(t, {
    rows: [{ id: 12, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } }],
  });
  await run(t);
  assertEquals(resendBodies(t)[0]?.to, [STUDENT_EMAIL]);
  const inbox = i.callsTo("POST", "/rest/v1/notifications");
  assertEquals(inbox.length, 1);
  const row = inbox[0]?.body as Record<string, unknown>;
  assertEquals(row["recipient_id"], STUDENT);
  assertEquals(row["type_key"], "verify.result");
  assertEquals(row["data"], { queue_id: 12 });
  assertEquals(row["title"], "You're verified");
  const f = finishOf(t, 12);
  assertEquals(f["p_status"], "sent");
  assertEquals(f["p_blank_payload"], false);
  const logged = t.db.rpcCalls("svc_log_message").map((c) => [c.args["p_channel"], c.args["p_status"]]);
  assertEquals(logged, [
    ["email", "sent"],
    ["inbox", "sent"],
  ]);
  assertEquals(t.db.rpcCalls("svc_log_message")[0]?.args["p_provider"], "re_msg_1");
  assertEquals(t.db.rpcCalls("svc_check_message")[0]?.args, {
    p_user: STUDENT,
    p_type: "verify.result",
    p_business: null,
    p_waitlist: null,
  });
});

Deno.test("notify: business messages use the business user's address", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      {
        id: 13,
        type_key: "case.business_new",
        recipient_id: OWNER,
        business_id: BUSINESS,
        payload: { case_id: CASE_ID, reason: "store_refused", priority: "high" },
      },
    ],
  });
  await run(t);
  assertEquals(resendBodies(t)[0]?.to, [OWNER_EMAIL]);
  assertEquals(t.db.rpcCalls("svc_check_message")[0]?.args["p_business"], BUSINESS);
  assertEquals(finishOf(t, 13)["p_status"], "sent");
});

Deno.test("notify: a recipient with no profile or business row is looked up in Auth", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      {
        id: 14,
        type_key: "admin.privacy_complaint_ack_due",
        recipient_id: ADMIN,
        payload: { complaint_id: CASE_ID, ack_due_at: "2027-10-21T09:00:00+00:00" },
      },
    ],
  });
  await run(t);
  assertEquals(resendBodies(t)[0]?.to, [ADMIN_EMAIL]);
  assertEquals(finishOf(t, 14)["p_status"], "sent");
});

Deno.test("notify: team.invite with no recipient goes to the payload address and is blanked", async () => {
  // 0021 fn_integ #1: the payload carries the raw token, so the email links to the claim page.
  const token = "0123456789abcdef".repeat(3);
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      {
        id: 15,
        type_key: "team.invite",
        recipient_id: null,
        business_id: BUSINESS,
        payload: {
          email: OWNER_EMAIL,
          kind: "claim_business",
          invite_id: CASE_ID,
          expires_at: "2027-09-01T10:00:00Z",
          token,
        },
      },
    ],
  });
  await run(t);
  assertEquals(resendBodies(t)[0]?.to, [OWNER_EMAIL]);
  assertEquals(resendBodies(t)[0]?.subject, "Claim your business on STUCO");
  assert(JSON.stringify(resendBodies(t)[0]).includes(`/business/claim/${token}`));
  assertEquals(t.db.rpcCalls("svc_check_message")[0]?.args["p_user"], null);
  const f = finishOf(t, 15);
  assertEquals(f["p_status"], "sent");
  assertEquals(f["p_blank_payload"], true);
  t.logs.assertNotContains(OWNER_EMAIL);
  t.logs.assertNotContains(token);
});

Deno.test(
  "notify: a launch alert passes its waitlist entry to svc_check_message (per-entry consent)",
  async () => {
    // 0022 review fix: consent is per waitlist entry, so SQL re-checks THAT entry at send time.
    const entry = "4a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d";
    using t = createTestHarness();
    using _i = setup(t, {
      rows: [
        {
          id: 18,
          type_key: "waitlist.launch_alert",
          recipient_id: STUDENT,
          payload: { city_name: "Bath", city_slug: "bath", waitlist_id: entry },
        },
        {
          id: 19,
          type_key: "waitlist.launch_alert",
          recipient_id: null,
          payload: { email: OWNER_EMAIL, city_name: "Bath", city_slug: "bath", waitlist_id: "not-a-uuid" },
        },
      ],
      // The entry's consent was withdrawn after queueing: SQL answers pref_off.
      check: () => ({ allowed: false, reason: "pref_off" }),
    });
    await run(t);
    const calls = t.db.rpcCalls("svc_check_message").map((c) => c.args["p_waitlist"]);
    assertEquals(calls, [entry, null]);
    assertEquals(resendCalls(t).length, 0);
    assertEquals(finishOf(t, 18)["p_status"], "suppressed");
    assertEquals(finishOf(t, 18)["p_error"], "pref_off");
    assertEquals(finishOf(t, 19)["p_status"], "suppressed");
    t.logs.assertNotContains(OWNER_EMAIL);
  },
);

Deno.test("notify: inbox-only types need no email address and call no provider", async () => {
  using t = createTestHarness();
  using i = setup(t, { rows: [{ id: 16, type_key: "wallet.reward_ready", recipient_id: STUDENT }] });
  await run(t);
  assertEquals(resendCalls(t).length, 0);
  assertEquals(t.db.rpcCalls("svc_email_suppressed").length, 0);
  assertEquals(i.callsTo("POST", "/rest/v1/notifications").length, 1);
  assertEquals(finishOf(t, 16)["p_status"], "sent");
});

Deno.test("notify: a retried message does not add a second inbox row", async () => {
  using t = createTestHarness();
  using i = setup(t, { rows: [{ id: 17, type_key: "wallet.reward_ready", recipient_id: STUDENT }] });
  t.db.setTable("notifications", [{ id: CASE_ID, recipient_id: STUDENT, data: { queue_id: 17 } }]);
  await run(t);
  assertEquals(i.callsTo("POST", "/rest/v1/notifications").length, 0);
  assertEquals(finishOf(t, 17)["p_status"], "sent");
});

// ---------- Held back (§13.2 steps 1–5) ----------

Deno.test("notify: an unknown type is suppressed without a check or a send", async () => {
  using t = createTestHarness();
  using _i = setup(t, { rows: [{ id: 21, type_key: "nope.unknown", recipient_id: STUDENT }] });
  const res = await run(t);
  assertEquals(res.data, { reclaimed: 0, claimed: 1, sent: 0, suppressed: 1, deferred: 0, failed: 0 });
  assertEquals(finishOf(t, 21)["p_status"], "suppressed");
  assertEquals(finishOf(t, 21)["p_error"], "unknown_type");
  assertEquals(t.db.rpcCalls("svc_check_message").length, 0);
});

Deno.test("notify: ntf_* types stay off at launch (flag_off before svc_check_message)", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [{ id: 22, type_key: "marketing.stuco_announcement", recipient_id: STUDENT }],
  });
  await run(t);
  assertEquals(finishOf(t, 22)["p_error"], "flag_off");
  assertEquals(t.db.rpcCalls("svc_check_message").length, 0);
  assertEquals(resendCalls(t).length, 0);
  const log = t.db.rpcCalls("svc_log_message")[0]?.args;
  assertEquals(log?.["p_status"], "held_back");
  assertEquals(log?.["p_reason"], "flag_off");
});

Deno.test("notify: a flagged type is checked by SQL once its flag is on", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [{ id: 23, type_key: "marketing.stuco_announcement", recipient_id: STUDENT }],
    check: () => ({ allowed: false, reason: "pref_off" }),
  });
  t.db.setFlag("ntf_marketing", true);
  await run(t);
  assertEquals(t.db.rpcCalls("svc_check_message").length, 1);
  assertEquals(finishOf(t, 23)["p_error"], "pref_off");
});

for (const reason of ["kill_switch", "type_off", "flag_off", "pref_off", "muted", "daily_limit", "gap"]) {
  Deno.test(`notify: svc_check_message reason ${reason} suppresses the message`, async () => {
    using t = createTestHarness();
    using i = setup(t, {
      rows: [{ id: 24, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } }],
      check: () => ({ allowed: false, reason }),
    });
    const res = await run(t);
    assertEquals((res.data as Record<string, number>)["suppressed"], 1);
    assertEquals(finishOf(t, 24)["p_status"], "suppressed");
    assertEquals(finishOf(t, 24)["p_error"], reason);
    assertEquals(resendCalls(t).length, 0);
    assertEquals(i.callsTo("POST", "/rest/v1/notifications").length, 0);
  });
}

Deno.test("notify: quiet hours defer the message to defer_until (never dropped)", async () => {
  using t = createTestHarness();
  const until = "2027-10-02T07:00:00.000Z";
  using _i = setup(t, {
    rows: [{ id: 25, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } }],
    check: () => ({ allowed: false, reason: "quiet_hours", defer_until: until }),
  });
  const res = await run(t);
  assertEquals((res.data as Record<string, number>)["deferred"], 1);
  const f = finishOf(t, 25);
  assertEquals(f["p_status"], "deferred");
  assertEquals(f["p_defer_until"], until);
  assertEquals(f["p_blank_payload"], false);
});

Deno.test("notify: a deleted recipient is held back as recipient_inactive", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [{ id: 26, type_key: "verify.result", recipient_id: GONE, payload: { result: "verified" } }],
  });
  await run(t);
  assertEquals(finishOf(t, 26)["p_error"], "recipient_inactive");
  assertEquals(resendCalls(t).length, 0);
});

Deno.test("notify: a suspended account gets appeal outcomes but not other messages", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      { id: 27, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } },
      { id: 28, type_key: "appeal.decided", recipient_id: STUDENT, payload: { status: "upheld" } },
    ],
  });
  t.db.setTable("profiles", [{ id: STUDENT, login_email: STUDENT_EMAIL, status: "suspended" }]);
  await run(t);
  assertEquals(finishOf(t, 27)["p_error"], "recipient_inactive");
  assertEquals(finishOf(t, 28)["p_status"], "sent");
});

Deno.test("notify: the deletion notice still reaches a pending_deletion account", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      {
        id: 29,
        type_key: "account.deletion",
        recipient_id: STUDENT,
        payload: { stage: "requested", cancel_until: "2027-10-08T10:00:00Z" },
      },
    ],
  });
  t.db.setTable("profiles", [{ id: STUDENT, login_email: STUDENT_EMAIL, status: "pending_deletion" }]);
  await run(t);
  assertEquals(finishOf(t, 29)["p_status"], "sent");
  assert(resendBodies(t)[0]?.text.includes("8 October 2027"));
});

Deno.test("notify: a suppressed address drops email but keeps the inbox row", async () => {
  using t = createTestHarness();
  using i = setup(t, {
    rows: [
      { id: 31, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } },
      {
        id: 32,
        type_key: "verify.code",
        recipient_id: STUDENT,
        payload: { email: UNI_EMAIL, code: "111222" },
      },
    ],
    suppressed: [STUDENT_EMAIL, UNI_EMAIL],
  });
  await run(t);
  assertEquals(resendCalls(t).length, 0);
  assertEquals(i.callsTo("POST", "/rest/v1/notifications").length, 1);
  assertEquals(finishOf(t, 31)["p_status"], "sent");
  const f = finishOf(t, 32);
  assertEquals(f["p_status"], "suppressed");
  assertEquals(f["p_error"], "suppressed");
  assertEquals(f["p_blank_payload"], true);
});

Deno.test("notify: missing template or bad payload is suppressed (final, not retried)", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      { id: 33, type_key: "auth.code", recipient_id: STUDENT },
      { id: 34, type_key: "verify.code", recipient_id: STUDENT, payload: { email: UNI_EMAIL } },
      { id: 35, type_key: "verify.code", recipient_id: STUDENT, payload: { code: "123456" } },
    ],
  });
  await run(t);
  assertEquals(finishOf(t, 33)["p_error"], "no_template");
  assertEquals(finishOf(t, 34)["p_error"], "bad_payload");
  assertEquals(finishOf(t, 35)["p_error"], "no_address");
  assertEquals(resendCalls(t).length, 0);
});

Deno.test("notify: an unreadable row and a bulk-audience row are suppressed", async () => {
  using t = createTestHarness();
  using _i = setup(t);
  t.db.onRpc("svc_claim_messages", [
    { id: 41, type_key: null },
    queueRow({ id: 42, type_key: "verify.result", recipient_id: null, audience: { all: true } }),
  ]);
  const res = await run(t);
  assertEquals(res.data, { reclaimed: 0, claimed: 2, sent: 0, suppressed: 2, deferred: 0, failed: 0 });
  assertEquals(finishOf(t, 41)["p_error"], "invalid_row");
  assertEquals(finishOf(t, 42)["p_error"], "unsupported_audience");
});

// ---------- Provider failures and back-off ----------

Deno.test(
  "notify: Resend 429 defers by Retry-After and holds back later emails, not inbox-only ones",
  async () => {
    using t = createTestHarness();
    using i = setup(t, {
      rows: [
        { id: 51, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } },
        {
          id: 52,
          type_key: "verify.code",
          recipient_id: STUDENT,
          payload: { email: UNI_EMAIL, code: "123456" },
        },
        { id: 53, type_key: "wallet.reward_ready", recipient_id: STUDENT },
      ],
      resend: () => jsonResponse(429, { name: "rate_limit_exceeded" }, { "Retry-After": "30" }),
    });
    const before = Date.now();
    const res = await run(t);
    assertEquals(res.data, { reclaimed: 0, claimed: 3, sent: 1, suppressed: 0, deferred: 2, failed: 0 });
    assertEquals(resendCalls(t).length, 1);
    const first = finishOf(t, 51);
    assertEquals(first["p_status"], "deferred");
    assertEquals(first["p_error"], "resend_429");
    const until = Date.parse(String(first["p_defer_until"]));
    assert(until >= before + 29_000 && until <= Date.now() + 31_000);
    assertEquals(finishOf(t, 52)["p_error"], "provider_backoff");
    assertEquals(finishOf(t, 52)["p_blank_payload"], false);
    // The deferred message wrote no inbox row yet; the inbox-only one did.
    assertEquals(i.callsTo("POST", "/rest/v1/notifications").length, 1);
    assertEquals(finishOf(t, 53)["p_status"], "sent");
  },
);

Deno.test("notify: Resend 5xx fails the message for an SQL retry and backs off", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      { id: 54, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } },
      { id: 55, type_key: "verify.result", recipient_id: OWNER, payload: { result: "verified" } },
    ],
    resend: () => jsonResponse(503, { message: `could not send to ${STUDENT_EMAIL}` }),
  });
  await run(t);
  assertEquals(resendCalls(t).length, 1);
  assertEquals(finishOf(t, 54)["p_status"], "failed");
  assertEquals(finishOf(t, 54)["p_error"], "resend_5xx");
  assertEquals(finishOf(t, 55)["p_status"], "deferred");
  t.logs.assertNotContains(STUDENT_EMAIL);
});

Deno.test("notify: Resend network failure is transient", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      {
        id: 56,
        type_key: "verify.code",
        recipient_id: STUDENT,
        payload: { email: UNI_EMAIL, code: "123456" },
      },
    ],
    resend: () => {
      throw new TypeError("connection reset");
    },
  });
  await run(t);
  assertEquals(finishOf(t, 56)["p_error"], "resend_network");
  assertEquals(finishOf(t, 56)["p_blank_payload"], false);
});

Deno.test("notify: Resend 422 rejects email only; the inbox row still counts as delivered", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      { id: 57, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } },
      {
        id: 58,
        type_key: "verify.code",
        recipient_id: STUDENT,
        payload: { email: UNI_EMAIL, code: "123456" },
      },
    ],
    resend: () => jsonResponse(422, { message: "invalid to" }),
  });
  await run(t);
  assertEquals(resendCalls(t).length, 2);
  assertEquals(finishOf(t, 57)["p_status"], "sent");
  assertEquals(finishOf(t, 58)["p_status"], "suppressed");
  assertEquals(finishOf(t, 58)["p_error"], "resend_rejected");
});

Deno.test("notify: a missing RESEND_API_KEY fails email messages with config_error", async () => {
  using t = createTestHarness({ env: { RESEND_API_KEY: null } });
  using _i = setup(t, {
    rows: [
      {
        id: 59,
        type_key: "verify.code",
        recipient_id: STUDENT,
        payload: { email: UNI_EMAIL, code: "123456" },
      },
    ],
  });
  const res = await run(t);
  assertEquals(res.status, 200);
  assertEquals(resendCalls(t).length, 0);
  assertEquals(finishOf(t, 59)["p_error"], "config_error");
});

Deno.test("notify: an inbox insert failure fails the message after the email was sent", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [{ id: 61, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } }],
  });
  using _j = interceptSupabase((call) =>
    call.method === "POST" && call.path === "/rest/v1/notifications"
      ? jsonResponse(500, { code: "XX000", message: "boom" })
      : null,
  );
  await run(t);
  assertEquals(resendCalls(t).length, 1);
  assertEquals(finishOf(t, 61)["p_status"], "failed");
  assertEquals(finishOf(t, 61)["p_error"], "inbox_error");
});

Deno.test("notify: one failing message never stops the batch", async () => {
  using t = createTestHarness();
  using _i = setup(t, {
    rows: [
      { id: 62, type_key: "verify.result", recipient_id: STUDENT, payload: { result: "verified" } },
      { id: 63, type_key: "wallet.reward_ready", recipient_id: STUDENT },
    ],
    check: (args) => {
      if (args["p_type"] === "verify.result") throw sqlError("internal_error");
      return { allowed: true, channels: ["inbox"] };
    },
  });
  const res = await run(t);
  assertEquals(res.data, { reclaimed: 0, claimed: 2, sent: 1, suppressed: 0, deferred: 0, failed: 1 });
  assertEquals(finishOf(t, 62)["p_error"], "notify_error");
  assertEquals(finishOf(t, 63)["p_status"], "sent");
});

Deno.test(
  "notify: a failed Auth look-up fails only that recipient's message; the rest are sent",
  async () => {
    using t = createTestHarness();
    using _i = setup(t, {
      rows: [
        {
          id: 80,
          type_key: "admin.privacy_complaint_ack_due",
          recipient_id: FLAKY,
          payload: { complaint_id: CASE_ID, ack_due_at: "2027-10-21T09:00:00+00:00" },
        },
        {
          id: 81,
          type_key: "verify.code",
          recipient_id: STUDENT,
          payload: { email: UNI_EMAIL, code: "123456", verification_id: CASE_ID, expires_minutes: 10 },
        },
        {
          id: 82,
          type_key: "admin.privacy_complaint_ack_due",
          recipient_id: ADMIN,
          payload: { complaint_id: CASE_ID, ack_due_at: "2027-10-21T09:00:00+00:00" },
        },
      ],
    });
    const res = await run(t);
    assertEquals(res.status, 200);
    assertEquals(res.data, { reclaimed: 0, claimed: 3, sent: 2, suppressed: 0, deferred: 0, failed: 1 });
    const flaky = finishOf(t, 80);
    assertEquals(flaky["p_status"], "failed"); // SQL retries with back-off
    assertEquals(flaky["p_error"], "recipient_lookup_error");
    assertEquals(flaky["p_blank_payload"], false);
    assertEquals(finishOf(t, 81)["p_status"], "sent");
    assertEquals(finishOf(t, 82)["p_status"], "sent");
    // Never treated as deleted, and never checked or sent.
    assertEquals(t.db.rpcCalls("svc_check_message").filter((c) => c.args["p_user"] === FLAKY).length, 0);
    assertEquals(
      resendBodies(t).map((b) => b.to[0]),
      [UNI_EMAIL, ADMIN_EMAIL],
    );
    t.logs.assertNotContains("123456");
  },
);

for (const table of ["notification_types", "profiles", "business_users"]) {
  Deno.test(
    `notify: a ${table} read failure after the claim defers every claimed row, then 500`,
    async () => {
      using t = createTestHarness();
      using _i = setup(t, {
        rows: [
          {
            id: 90,
            type_key: "verify.code",
            recipient_id: STUDENT,
            payload: { email: UNI_EMAIL, code: "654321", verification_id: CASE_ID, expires_minutes: 10 },
          },
          { id: 91, type_key: "wallet.reward_ready", recipient_id: STUDENT },
        ],
      });
      using _f = failTableRead(table);
      const before = Date.now();
      const res = await run(t);
      assertEquals(res.status, 500);
      for (const id of [90, 91]) {
        const f = finishOf(t, id);
        assertEquals(f["p_status"], "deferred");
        assertEquals(f["p_error"], "load_error");
        // Not blanked: the verification code must survive for the retry within its 10 minutes.
        assertEquals(f["p_blank_payload"], false);
        const at = Date.parse(String(f["p_defer_until"]));
        assert(at >= before + LOAD_DEFER_MS - 1000 && at <= Date.now() + LOAD_DEFER_MS + 1000);
      }
      assertEquals(resendCalls(t).length, 0);
      assertEquals(t.db.rpcCalls("svc_check_message").length, 0);
      t.logs.assertNotContains("654321");
    },
  );
}

Deno.test("notify: svc_claim_messages failing is a 500", async () => {
  using t = createTestHarness();
  using _i = setup(t);
  t.db.onRpc("svc_claim_messages", () => {
    throw sqlError("internal_error");
  });
  const res = await run(t);
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

Deno.test("notify: a svc_log_message failure does not change the outcome", async () => {
  using t = createTestHarness();
  using _i = setup(t, { rows: [{ id: 64, type_key: "wallet.reward_ready", recipient_id: STUDENT }] });
  t.db.onRpc("svc_log_message", () => {
    throw sqlError("internal_error");
  });
  await run(t);
  assertEquals(finishOf(t, 64)["p_status"], "sent");
});

// ---------- Push (P2, best effort) ----------

Deno.test("notify: push goes through Expo and unregistered tokens are removed", async () => {
  using t = createTestHarness({ env: { EXPO_ACCESS_TOKEN: "expo-test-access-token-0001" } });
  using i = setup(t, { check: () => ({ allowed: true, channels: ["push", "inbox"] }) });
  // No P1 type has a push channel, so give an inbox type one for this test.
  t.db.onRpc("svc_claim_messages", [
    queueRow({ id: 71, type_key: "wallet.reward_ready", recipient_id: STUDENT }),
  ]);
  t.db.setTable("notification_types", [
    {
      key: "wallet.reward_ready",
      category: "transactional",
      flag_key: null,
      channels_allowed: ["inbox", "push"],
      counts_toward_limits: false,
    },
  ]);
  t.db.setTable("push_tokens", [
    { user_id: STUDENT, token: "ExponentPushToken[good]" },
    { user_id: STUDENT, token: "ExponentPushToken[gone]" },
  ]);
  t.net.on("POST", EXPO_PUSH_URL, () =>
    jsonResponse(200, {
      data: [
        { status: "ok", id: "t1" },
        { status: "error", details: { error: "DeviceNotRegistered" } },
      ],
    }),
  );
  await run(t);
  const push = t.net.calls.find((c) => c.url === EXPO_PUSH_URL);
  assertExists(push);
  assertEquals(push.headers.get("Authorization"), "Bearer expo-test-access-token-0001");
  assertEquals((JSON.parse(push.bodyText) as unknown[]).length, 2);
  const deleted = i.callsTo("DELETE", "/rest/v1/push_tokens");
  assertEquals(deleted.length, 1);
  assert(decodeURIComponent(deleted[0]?.search ?? "").includes("ExponentPushToken[gone]"));
  assertEquals(finishOf(t, 71)["p_status"], "sent");
});

Deno.test("notify: an Expo failure never fails the message", async () => {
  using t = createTestHarness();
  using _i = setup(t, { check: () => ({ allowed: true, channels: ["push"] }) });
  t.db.onRpc("svc_claim_messages", [
    queueRow({ id: 72, type_key: "wallet.reward_ready", recipient_id: STUDENT }),
  ]);
  t.db.setTable("notification_types", [
    {
      key: "wallet.reward_ready",
      category: "transactional",
      flag_key: null,
      channels_allowed: ["push"],
      counts_toward_limits: false,
    },
  ]);
  t.db.setTable("push_tokens", [{ user_id: STUDENT, token: "ExponentPushToken[x]" }]);
  t.net.on("POST", EXPO_PUSH_URL, () => jsonResponse(500, {}));
  const res = await run(t);
  assertEquals(res.status, 200);
  assertEquals(finishOf(t, 72)["p_status"], "suppressed");
});
