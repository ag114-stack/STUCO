// Tests for `revalidate-web` (Appendix A2). The Next.js route is stubbed; no live web app.

import { assert, assertEquals } from "@std/assert";
import { setRevalidateHooksForTests } from "../_shared/revalidate.ts";
import { createTestHarness, jsonResponse, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const SECRET = "test-revalidate-secret-0123456789abcdef";
const NEXT = "https://staging.stuco.app/api/revalidate";
const OFFER = "6f1c2c3e-8a4b-4c2d-9e1f-0a1b2c3d4e5f";

function harness(env: Record<string, string | null> = {}): TestHarness {
  return createTestHarness({ env: { REVALIDATE_SECRET: SECRET, ...env } });
}

function call(t: TestHarness, body: unknown, secret: string | null = SECRET) {
  return t.invoke(options, handler, {
    body,
    client: null,
    idempotencyKey: null,
    headers: secret === null ? {} : { "x-revalidate-secret": secret },
  });
}

Deno.test("revalidate-web: missing or wrong secret → 401 before the body is read", async () => {
  using t = harness();
  for (const secret of [null, "wrong-secret-0123456789abcdef0123456789"]) {
    const res = await call(t, { tags: ["city:bath"] }, secret);
    assertEquals(res.status, 401);
    assertEquals(res.error?.code, "unauthenticated");
  }
  const bad = await call(t, "not json", "wrong");
  assertEquals(bad.status, 401);
  assertEquals(t.net.callsTo("/api/revalidate").length, 0);
});

Deno.test("revalidate-web: REVALIDATE_SECRET unset on the server → 500, never authenticates", async () => {
  using t = harness({ REVALIDATE_SECRET: null });
  const res = await call(t, { tags: ["city:bath"] }, "");
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

Deno.test("revalidate-web: bad tags, too many tags, empty list → 422; oversized body → 413", async () => {
  using t = harness();
  for (const tags of [["brand:bath-beans"], [], Array.from({ length: 51 }, (_, i) => `city:c${i}`)]) {
    const res = await call(t, { tags });
    assertEquals(res.status, 422);
    assertEquals(res.error?.code, "validation_failed");
  }
  const big = await call(t, { tags: ["city:bath"], pad: "x".repeat(70 * 1024) });
  assertEquals(big.status, 413);
  assertEquals(big.error?.code, "payload_too_large");
  assertEquals(t.net.callsTo("/api/revalidate").length, 0);
});

Deno.test(
  "revalidate-web: happy path forwards de-duplicated tags with the secret, no idempotency key needed",
  async () => {
    using t = harness();
    t.net.on("POST", NEXT, () => jsonResponse(200, { revalidated: true }));
    const res = await call(t, { tags: [`offer:${OFFER}`, "city:bath", "city:bath"] });
    assertEquals(res.status, 200);
    assertEquals(res.data, { revalidated: true, tags: 2 });
    const [forwarded] = t.net.callsTo("/api/revalidate");
    assert(forwarded !== undefined);
    assertEquals(forwarded.headers.get("x-revalidate-secret"), SECRET);
    assertEquals(JSON.parse(forwarded.bodyText), { tags: [`offer:${OFFER}`, "city:bath"] });
    assertEquals(res.logLine?.["user_type"], "service");
    t.logs.assertNotContains("city:bath", OFFER, SECRET);
  },
);

Deno.test(
  "revalidate-web: Next.js failure still answers 200 with revalidated false and schedules one retry",
  async () => {
    using t = harness();
    const scheduled: Promise<unknown>[] = [];
    setRevalidateHooksForTests({ schedule: (p) => scheduled.push(p), sleep: () => Promise.resolve() });
    try {
      t.net.on("POST", NEXT, () => jsonResponse(500, {}));
      const res = await call(t, { tags: ["city:bath"] });
      assertEquals(res.status, 200);
      assertEquals(res.data, { revalidated: false, tags: 1 });
      assertEquals(scheduled.length, 1);
      await Promise.all(scheduled);
      assertEquals(t.net.callsTo("/api/revalidate").length, 2);
    } finally {
      setRevalidateHooksForTests(null);
    }
  },
);

Deno.test("revalidate-web: runs during maintenance and answers GET with 404", async () => {
  using t = harness();
  t.db.setMaintenance("all");
  t.net.on("POST", NEXT, () => jsonResponse(200, {}));
  assertEquals((await call(t, { tags: ["city:bath"] })).status, 200);
  const get = await t.invoke(options, handler, { method: "GET" });
  assertEquals(get.status, 404);
});
