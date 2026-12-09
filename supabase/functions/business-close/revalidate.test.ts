// Tests for the Stage G revalidation step of `business-close` (Appendix A2, A5): tags requested
// after a successful first close, never on an SQL replay or an idempotent replay, and a failure
// never changes the close. The Next.js route is stubbed.

import { assertEquals } from "@std/assert";
import { createTestHarness, jsonResponse, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const BIZ = "7b0c8c52-3a43-4b8e-9a51-1a2b3c4d5e6f";
const BRANCH = "3f1d2c4b-5a69-4788-9abc-0123456789ab";
const NEXT = "https://staging.stuco.app/api/revalidate";
const TAGS = [`branch:${BRANCH}`, "business:bath-beans", "city:bath"];

function setup(replayed = false, next = 200): { t: TestHarness; admin: { jwt: string } } {
  const t = createTestHarness({ env: { REVALIDATE_SECRET: "test-revalidate-secret-0123456789abcdef" } });
  const admin = t.db.addUser({ aal: "aal2", adminRole: "super_admin" });
  t.db.setTable("businesses", [
    { id: BIZ, display_name: "Bath Beans", deleted_at: "2027-10-01T09:30:00+00:00" },
  ]);
  t.db.setTable("subscriptions", []);
  t.db.setTable("staff_devices", []);
  t.db.onRpc("svc_close_business", {
    replayed,
    business_id: BIZ,
    offers_ended: 2,
    cards_expired: 1,
    device_auth_user_ids: [],
    stripe_subscription_ids: [],
    stripe_schedule_ids: [],
  });
  t.db.onRpc("svc_revalidate_tags", TAGS);
  t.net.on("POST", NEXT, () => jsonResponse(next, {}));
  return { t, admin };
}

function close(t: TestHarness, admin: { jwt: string }, key?: string) {
  return t.invoke(options, handler, {
    body: { business_id: BIZ, confirm_name: "bath beans" },
    user: admin,
    client: "web/2027.09.1",
    ...(key === undefined ? {} : { idempotencyKey: key }),
  });
}

Deno.test("business-close: a first close revalidates the brand, branches and cities once", async () => {
  const { t, admin } = setup();
  using _t = t;
  const key = crypto.randomUUID();
  const res = await close(t, admin, key);
  assertEquals(res.status, 200);
  const call = t.db.rpcCalls("svc_revalidate_tags")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_entity: "business", p_id: BIZ });
  const sent = t.net.callsTo("/api/revalidate");
  assertEquals(sent.length, 1);
  assertEquals(JSON.parse(sent[0]!.bodyText), { tags: TAGS });
  // An idempotent replay never revalidates again.
  const again = await close(t, admin, key);
  assertEquals(again.meta?.replayed, true);
  assertEquals(t.net.callsTo("/api/revalidate").length, 1);
  t.logs.assertNotContains("bath-beans");
});

Deno.test("business-close: an SQL replay (already closed) does not revalidate", async () => {
  const { t, admin } = setup(true);
  using _t = t;
  const res = await close(t, admin);
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcCalls("svc_revalidate_tags").length, 0);
  assertEquals(t.net.callsTo("/api/revalidate").length, 0);
});

Deno.test("business-close: revalidation failures never change the close", async () => {
  {
    const { t, admin } = setup(false, 500);
    using _t = t;
    const res = await close(t, admin);
    assertEquals(res.status, 200);
  }
  {
    const { t, admin } = setup();
    using _t = t;
    t.db.onRpc("svc_revalidate_tags", () => {
      throw sqlError("internal_error");
    });
    const res = await close(t, admin);
    assertEquals(res.status, 200);
    assertEquals(t.net.callsTo("/api/revalidate").length, 0);
  }
});
