// Tests for the consent-gated server capture (_shared/analytics.ts). PostHog is stubbed; nothing
// leaves the process.

import { assert, assertEquals, assertFalse } from "@std/assert";
import { analyticsSubject, captureServerEvent, POSTHOG_CAPTURE_URL } from "./analytics.ts";
import { createTestHarness, jsonResponse, sqlError, type TestHarness } from "./testing/mod.ts";

const KEY = `phc_${"0".repeat(24)}`;
const USER = "4b1d2c3e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
const ANALYTICS_ID = "9e8d7c6b-5a49-4382-9176-0a1b2c3d4e5f";

function harness(env: Record<string, string | null> = { POSTHOG_PROJECT_API_KEY: KEY }): TestHarness {
  return createTestHarness({ env });
}

function stubPosthog(t: TestHarness, status = 200) {
  t.net.on("POST", POSTHOG_CAPTURE_URL, () => jsonResponse(status, { status: 1 }));
}

function stubIdentity(t: TestHarness, optIn: boolean, distinctId: string | null = ANALYTICS_ID) {
  t.db.onRpc("svc_analytics_identity", () => ({
    distinct_id: optIn ? distinctId : null,
    opt_in: optIn,
    reason: optIn ? null : "not_opted_in",
  }));
}

function captured(t: TestHarness): Record<string, unknown>[] {
  return t.net.callsTo(POSTHOG_CAPTURE_URL).map((c) => JSON.parse(c.bodyText) as Record<string, unknown>);
}

Deno.test(
  "analytics: an opted-in student is sent by analytics_id to the EU host, never the user id",
  async () => {
    using t = harness();
    stubIdentity(t, true);
    stubPosthog(t);
    const ctx = t.context("waitlist-join");
    const person = await analyticsSubject(ctx, USER, "student");
    assertEquals(person, { distinctId: ANALYTICS_ID, subject: "student" });
    const call = t.db.rpcCalls("svc_analytics_identity")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, { p_user: USER, p_surface: "student", p_partner: null });

    const sent = await captureServerEvent(ctx, "business_suggested", { has_place_id: true }, person, {
      insertId: "abc",
    });
    assert(sent);
    const [body] = captured(t);
    assertEquals(body?.["api_key"], KEY);
    assertEquals(body?.["event"], "business_suggested");
    assertEquals(body?.["distinct_id"], ANALYTICS_ID);
    const props = body?.["properties"] as Record<string, unknown>;
    assertEquals(props["has_place_id"], true);
    assertEquals(props["$ip"], null);
    assertEquals(props["$geoip_disable"], true);
    assertEquals(props["$insert_id"], "abc");
    const raw = t.net.callsTo(POSTHOG_CAPTURE_URL)[0]?.bodyText ?? "";
    assertFalse(raw.includes(USER));
    assertFalse(/user_id|email/.test(raw));
    assert(POSTHOG_CAPTURE_URL.startsWith("https://eu.i.posthog.com/"));
  },
);

Deno.test(
  "analytics: not opted in, unknown person or a failed look-up → no person, nothing sent",
  async () => {
    using t = harness();
    stubPosthog(t);
    const ctx = t.context("waitlist-join");
    stubIdentity(t, false);
    assertEquals(await analyticsSubject(ctx, USER, "business"), null);
    t.db.onRpc("svc_analytics_identity", { distinct_id: null, opt_in: true, reason: null });
    assertEquals(await analyticsSubject(ctx, USER, "partner"), null);
    t.db.onRpc("svc_analytics_identity", () => {
      throw sqlError("validation_failed");
    });
    assertEquals(await analyticsSubject(ctx, USER, "student"), null);
    t.db.onRpc("svc_analytics_identity", { unexpected: true });
    assertEquals(await analyticsSubject(ctx, USER, "student"), null);
    assertFalse(await captureServerEvent(ctx, "business_suggested", { has_place_id: false }, null));
    assertEquals(captured(t).length, 0);
  },
);

Deno.test("analytics: business and partner surfaces map to their catalogue subjects", async () => {
  using t = harness();
  stubIdentity(t, true);
  const ctx = t.context("referral-attach");
  assertEquals((await analyticsSubject(ctx, USER, "business"))?.subject, "business_user");
  const partner = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  assertEquals((await analyticsSubject(ctx, USER, "partner", partner))?.subject, "partner_user");
  assertEquals(t.db.rpcCalls("svc_analytics_identity")[1]?.args["p_partner"], partner);
});

Deno.test("analytics: staff devices never send and are never looked up", async () => {
  using t = harness();
  stubIdentity(t, true);
  stubPosthog(t);
  const ctx = t.context("scan");
  ctx.log.userType = "staff_device";
  assertEquals(await analyticsSubject(ctx, USER, "business"), null);
  assertEquals(t.db.rpcCalls("svc_analytics_identity").length, 0);
  const person = { distinctId: ANALYTICS_ID, subject: "business_user" } as const;
  // Even with a person in hand (defence in depth), nothing is sent from a staff device.
  assertFalse(
    await captureServerEvent(
      ctx,
      "business_suggested",
      { has_place_id: true },
      person as unknown as Parameters<typeof captureServerEvent>[3],
    ),
  );
  assertEquals(captured(t).length, 0);
});

Deno.test("analytics: without POSTHOG_PROJECT_API_KEY nothing is read or sent", async () => {
  using t = harness({});
  stubIdentity(t, true);
  stubPosthog(t);
  const ctx = t.context("waitlist-join");
  assertEquals(await analyticsSubject(ctx, USER, "student"), null);
  assertEquals(t.db.rpcCalls("svc_analytics_identity").length, 0);
  const person = { distinctId: ANALYTICS_ID, subject: "student" } as unknown as Parameters<
    typeof captureServerEvent
  >[3];
  assertFalse(await captureServerEvent(ctx, "business_suggested", { has_place_id: true }, person));
  assertEquals(t.net.calls.filter((c) => c.url.includes("posthog")).length, 0);
});

Deno.test("analytics: a PostHog failure or network error resolves false and never throws", async () => {
  using t = harness();
  stubIdentity(t, true);
  const ctx = t.context("waitlist-join");
  const person = await analyticsSubject(ctx, USER, "student");
  stubPosthog(t, 500);
  assertFalse(await captureServerEvent(ctx, "business_suggested", { has_place_id: true }, person));
  using t2 = harness();
  stubIdentity(t2, true);
  const ctx2 = t2.context("waitlist-join");
  const person2 = await analyticsSubject(ctx2, USER, "student");
  // No route for PostHog: the stub fails like a network error.
  assertFalse(await captureServerEvent(ctx2, "business_suggested", { has_place_id: true }, person2));
});

Deno.test(
  "analytics: an S∅ system counter is sent as distinct_id system without a person profile",
  async () => {
    using t = harness();
    stubPosthog(t);
    const ctx = t.context("cron-dispatch");
    assert(await captureServerEvent(ctx, "case_escalated", { case_priority: "high" }, null));
    const [body] = captured(t);
    assertEquals(body?.["distinct_id"], "system");
    assertEquals((body?.["properties"] as Record<string, unknown>)["$process_person_profile"], false);
  },
);

Deno.test("analytics: a person event without a person is dropped (consent gate)", async () => {
  using t = harness();
  stubPosthog(t);
  const ctx = t.context("waitlist-join");
  assertFalse(
    await captureServerEvent(
      ctx,
      "waitlist_joined",
      { city_slug: "bath", city_name_normalised: "bath" },
      null,
    ),
  );
  assertEquals(captured(t).length, 0);
});
