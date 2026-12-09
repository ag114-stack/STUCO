// Tests for _shared/revalidate.ts (Appendix A2 `revalidate-web`; ACO-C6). The Next.js route and
// Sentry are stubbed through the fetch stub; the 30 s retry runs through the test hooks.

import { assert, assertEquals } from "@std/assert";
import {
  cleanTags,
  REVALIDATE_RETRY_DELAY_MS,
  revalidateTags,
  setRevalidateHooksForTests,
} from "./revalidate.ts";
import {
  createTestHarness,
  jsonResponse,
  sentryEnvelopes,
  stubSentry,
  TEST_SENTRY_DSN,
  type TestHarness,
} from "./testing/mod.ts";
import { flushSentry } from "./sentry.ts";

const SECRET = "test-revalidate-secret-0123456789abcdef";
const NEXT = "https://staging.stuco.app/api/revalidate";
const OFFER = "6f1c2c3e-8a4b-4c2d-9e1f-0a1b2c3d4e5f";

function harness(env: Record<string, string | null> = {}): TestHarness {
  return createTestHarness({ env: { REVALIDATE_SECRET: SECRET, SENTRY_DSN: TEST_SENTRY_DSN, ...env } });
}

function useHooks(): { scheduled: Promise<unknown>[]; delays: number[]; [Symbol.dispose](): void } {
  const scheduled: Promise<unknown>[] = [];
  const delays: number[] = [];
  setRevalidateHooksForTests({
    schedule: (p) => scheduled.push(p),
    sleep: (ms) => {
      delays.push(ms);
      return Promise.resolve();
    },
  });
  return { scheduled, delays, [Symbol.dispose]: () => setRevalidateHooksForTests(null) };
}

Deno.test("cleanTags keeps only Appendix A2 tags, de-duplicated, at most 50", () => {
  assertEquals(cleanTags([`offer:${OFFER}`, "brand:x", "city:bath", "city:bath", 7, "business:bath-beans"]), [
    `offer:${OFFER}`,
    "city:bath",
    "business:bath-beans",
  ]);
  const many = Array.from({ length: 60 }, (_, i) => `city:c${i}`);
  assertEquals(cleanTags(many).length, 50);
});

Deno.test("revalidateTags POSTs the cleaned tags with the secret header", async () => {
  using t = harness();
  using _h = useHooks();
  t.net.on("POST", NEXT, () => jsonResponse(200, { revalidated: true }));
  assertEquals(await revalidateTags(t.context(), ["city:bath", "city:bath", "nope"]), true);
  const [call] = t.net.callsTo("/api/revalidate");
  assert(call !== undefined);
  assertEquals(call.headers.get("x-revalidate-secret"), SECRET);
  assertEquals(JSON.parse(call.bodyText), { tags: ["city:bath"] });
});

Deno.test("revalidateTags: no valid tags → false, no call", async () => {
  using t = harness();
  assertEquals(await revalidateTags(t.context(), ["brand:x"]), false);
  assertEquals(t.net.callsTo("/api/revalidate").length, 0);
});

Deno.test("revalidateTags: Next.js 500 → false, one retry after 30 s, never a second", async () => {
  using t = harness();
  using h = useHooks();
  stubSentry(t.net);
  t.net.on("POST", NEXT, () => jsonResponse(500, {}));
  assertEquals(await revalidateTags(t.context(), ["city:bath"]), false);
  assertEquals(h.scheduled.length, 1);
  await Promise.all(h.scheduled);
  await flushSentry();
  assertEquals(h.delays, [REVALIDATE_RETRY_DELAY_MS]);
  assertEquals(t.net.callsTo("/api/revalidate").length, 2);
  assertEquals(h.scheduled.length, 1);
  const events = sentryEnvelopes(t.net);
  assertEquals(events.length, 2);
  assert(events.every((e) => (e.event["tags"] as Record<string, string>)["code"] === "revalidate_failed"));
  assert(events.every((e) => !e.raw.includes("city:bath") && !e.raw.includes(SECRET)));
});

Deno.test("revalidateTags: a network failure then a successful retry", async () => {
  using t = harness({ SENTRY_DSN: null });
  using h = useHooks();
  let calls = 0;
  t.net.on("POST", NEXT, () => {
    calls += 1;
    if (calls === 1) throw new TypeError("down");
    return jsonResponse(200, { revalidated: true });
  });
  assertEquals(await revalidateTags(t.context(), [`offer:${OFFER}`]), false);
  await Promise.all(h.scheduled);
  assertEquals(calls, 2);
});

Deno.test("revalidateTags: missing REVALIDATE_SECRET or WEB_URL → false, no call, no throw", async () => {
  const envs: Record<string, string | null>[] = [
    { REVALIDATE_SECRET: null },
    { REVALIDATE_SECRET: "short" },
    { WEB_URL: null },
  ];
  for (const env of envs) {
    using t = harness(env);
    using h = useHooks();
    assertEquals(await revalidateTags(t.context(), ["city:bath"]), false);
    assertEquals(t.net.callsTo("/api/revalidate").length, 0);
    assertEquals(h.scheduled.length, 0);
  }
});

Deno.test("revalidateTags: without a scheduler (no EdgeRuntime) the retry is not attempted", async () => {
  using t = harness({ SENTRY_DSN: null });
  t.net.on("POST", NEXT, () => jsonResponse(503, {}));
  assertEquals(await revalidateTags(t.context(), ["city:bath"]), false);
  assertEquals(t.net.callsTo("/api/revalidate").length, 1);
});
