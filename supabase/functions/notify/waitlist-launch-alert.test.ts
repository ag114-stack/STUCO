// Tests for the ADM-33 launch alert in `notify` (integration §9.3, G3; Flow 27): template copy
// and the send path for guest (payload address) and signed-in (account address) entries.
// Resend is stubbed here (its host may only appear under supabase/functions/notify).

import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  createTestHarness,
  jsonResponse,
  type TestHarness,
  TEST_CRON_SECRET,
} from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";
import { RESEND_EMAILS_URL } from "./providers.ts";
import { renderMessage } from "./templates.ts";
import { created, interceptSupabase, type Interceptor } from "./test_helpers.ts";

const STUDENT = "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b";
const STUDENT_EMAIL = "student.login@example.test";
const GUEST_EMAIL = "guest.waitlist@example.test";
const OPTS = { webUrl: "https://stuco.app" } as const;

Deno.test("waitlist.launch_alert: one-off copy with the city page link, British English", () => {
  const result = renderMessage("waitlist.launch_alert", { city_name: "Bath", city_slug: "bath" }, OPTS);
  assert(result.ok);
  const c = result.content;
  assertEquals(c.subject, "STUCO is live in Bath");
  assert(c.text.includes("https://stuco.app/bath"));
  assert(c.text.includes("This is a one-off email because you joined the waitlist."));
  assertFalse(/<img|<script/i.test(c.html));
  // No web origin configured: no link, still sendable.
  const noLink = renderMessage(
    "waitlist.launch_alert",
    { city_name: "Bath", city_slug: "bath" },
    { webUrl: null },
  );
  assert(noLink.ok && !noLink.content.text.includes("http"));
});

Deno.test("waitlist.launch_alert: a missing city or a malformed slug is bad_payload", () => {
  assertEquals(renderMessage("waitlist.launch_alert", { city_slug: "bath" }, OPTS), {
    ok: false,
    reason: "bad_payload",
  });
  assertEquals(renderMessage("waitlist.launch_alert", { city_name: "Bath", city_slug: "../x" }, OPTS), {
    ok: false,
    reason: "bad_payload",
  });
});

function setup(t: TestHarness, rows: Record<string, unknown>[]): Interceptor {
  t.db.setTable("notification_types", [
    {
      key: "waitlist.launch_alert",
      category: "transactional",
      flag_key: null,
      channels_allowed: ["email"],
      counts_toward_limits: false,
    },
  ]);
  t.db.setTable("profiles", [{ id: STUDENT, login_email: STUDENT_EMAIL, status: "active" }]);
  t.db.setTable("business_users", []);
  t.db.onRpc("svc_reclaim_stale_messages", 0);
  t.db.onRpc(
    "svc_claim_messages",
    rows.map((row) => ({
      audience: null,
      business_id: null,
      dedupe_key: null,
      not_before: new Date().toISOString(),
      status: "processing",
      attempts: 1,
      last_error: null,
      created_at: new Date().toISOString(),
      processed_at: null,
      claimed_at: new Date().toISOString(),
      ...row,
    })),
  );
  t.db.onRpc("svc_check_message", { allowed: true, channels: ["email"] });
  t.db.onRpc("svc_email_suppressed", false);
  t.db.onRpc("svc_finish_message", null);
  t.db.onRpc("svc_log_message", null);
  t.net.on("POST", RESEND_EMAILS_URL, () => jsonResponse(200, { id: "re_msg_1" }));
  return interceptSupabase((call) => (call.method === "POST" ? created() : null));
}

function run(t: TestHarness) {
  return t.invoke(options, handler, {
    body: {},
    headers: { "x-cron-secret": TEST_CRON_SECRET },
    client: null,
    idempotencyKey: null,
  });
}

function sentTo(t: TestHarness): string[][] {
  return t.net.calls
    .filter((c) => c.url === RESEND_EMAILS_URL)
    .map((c) => (JSON.parse(c.bodyText) as { to: string[] }).to);
}

function finish(t: TestHarness, id: number): Record<string, unknown> | undefined {
  return t.db.rpcCalls("svc_finish_message").find((c) => c.args["p_id"] === id)?.args;
}

Deno.test("notify: a guest launch alert goes to the payload address and the payload is blanked", async () => {
  using t = createTestHarness();
  using _i = setup(t, [
    {
      id: 71,
      type_key: "waitlist.launch_alert",
      recipient_id: null,
      payload: { email: GUEST_EMAIL, city_name: "Bath", city_slug: "bath" },
    },
  ]);
  const res = await run(t);
  assertEquals(res.status, 200);
  assertEquals(sentTo(t), [[GUEST_EMAIL]]);
  assertEquals(finish(t, 71)?.["p_status"], "sent");
  assertEquals(finish(t, 71)?.["p_blank_payload"], true);
  t.logs.assertNotContains(GUEST_EMAIL);
});

Deno.test("notify: a signed-in launch alert goes to the account address", async () => {
  using t = createTestHarness();
  using _i = setup(t, [
    {
      id: 72,
      type_key: "waitlist.launch_alert",
      recipient_id: STUDENT,
      payload: { city_name: "Bath", city_slug: "bath" },
    },
  ]);
  await run(t);
  assertEquals(sentTo(t), [[STUDENT_EMAIL]]);
  assertEquals(finish(t, 72)?.["p_status"], "sent");
  t.logs.assertNotContains(STUDENT_EMAIL);
});
