// Test harness for Edge Function unit tests: no database, no network, no `--allow-*` flags.
//
//   import { assertEquals } from "@std/assert";
//   import { createTestHarness } from "../_shared/testing/mod.ts";
//   import { handler, options } from "./handler.ts";
//
//   Deno.test("redeem-swipe refuses while the kill switch is on", async () => {
//     using t = createTestHarness();
//     const student = t.db.addUser();
//     t.db.setFlag("kill_swipe_redemption", true);
//     const res = await t.invoke(options, handler, { body: { offer_id: "…" }, user: student });
//     assertEquals(res.status, 403);
//     assertEquals(res.error?.code, "feature_disabled");
//     assertEquals(t.db.rpcCalls("redeem_offer").length, 0);
//   });
//
// createTestHarness() installs, and `using`/restore() removes:
//   - the test environment (testing/env.ts; override with `{ env: { NAME: "value" | null } }`),
//   - the fetch stub (`t.net`) with the Supabase fake (`t.db`) registered on it,
//   - console capture (`t.logs`; set `{ printLogs: true }` while debugging),
//   - nothing for Sentry: SENTRY_DSN is unset by default, so captures are no-ops. To test a
//     capture, pass `{ env: { SENTRY_DSN: TEST_SENTRY_DSN } }`, call stubSentry(t.net) and read
//     sentryEnvelopes(t.net); t.invoke waits for background Sentry sends before returning.
//   - Realtime broadcasts are accepted by the fake (`t.db.broadcasts`; broadcastCalls(t.net)).
// and clears the module caches (app_config, feature flags, settings, Stripe prices and client).

import type { RequestContext } from "../context.ts";
import { resetAppConfigCache } from "../app-config.ts";
import { resetBillingPriceCache } from "../billing-sync.ts";
import { resetFlagCache } from "../flags.ts";
import { createHandler, type Handler, type ServeOptions } from "../http.ts";
import { IDEMPOTENCY_WAIT } from "../idempotency.ts";
import { flushSentry } from "../sentry.ts";
import { resetSettingCache } from "../settings.ts";
import { resetStripeClient } from "../stripe.ts";
import { useTestEnv } from "./env.ts";
import { FetchStub } from "./fetch.ts";
import { captureLogs, type CapturedLogs } from "./logs.ts";
import { buildRequest, fakeContext, type TestRequestOptions } from "./request.ts";
import { FakeSupabase } from "./supabase.ts";

export * from "./env.ts";
export * from "./fetch.ts";
export * from "./logs.ts";
export * from "./request.ts";
export * from "./supabase.ts";

export interface TestResponse {
  readonly status: number;
  readonly headers: Headers;
  /** Parsed JSON body (null for an empty body). */
  readonly body: unknown;
  /** `body.data` for a success envelope. */
  readonly data: unknown;
  /** `body.error` for an error envelope. */
  readonly error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    retry_after?: number | null;
  } | null;
  readonly meta: { request_id: string; server_time: string; replayed?: boolean } | null;
  /** The function's single structured log line for this request. */
  readonly logLine: Record<string, unknown> | null;
}

export interface TestHarnessOptions {
  readonly env?: Readonly<Record<string, string | null>>;
  /** Do not swallow console output (debugging). */
  readonly printLogs?: boolean;
  /** How long an in-flight same-key duplicate waits (withIdempotency); short in tests. */
  readonly idempotencyWait?: { readonly totalMs: number; readonly stepMs: number };
}

/** A promise with its resolver, for holding an RPC open while a second request arrives. */
export function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** Waits (in 1 ms steps, at most `timeoutMs`) until `condition` holds. */
export async function until(condition: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("until: condition not met in time");
    await new Promise((r) => setTimeout(r, 1));
  }
}

export interface TestHarness extends Disposable {
  readonly db: FakeSupabase;
  readonly net: FetchStub;
  readonly logs: CapturedLogs;
  /** Runs `handler` through the full serve() pipeline (createHandler) with a built request. */
  invoke(
    options: ServeOptions,
    handler: Handler,
    request?: TestRequestOptions | Request,
  ): Promise<TestResponse>;
  /** A RequestContext for testing a helper directly. */
  context(name?: string, request?: TestRequestOptions): RequestContext;
  restore(): void;
}

function resetCaches(): void {
  resetAppConfigCache();
  resetFlagCache();
  resetSettingCache();
  resetBillingPriceCache();
  resetStripeClient();
}

/** Installs the harness. Use with `using t = createTestHarness()` or call `t.restore()`. */
export function createTestHarness(options: TestHarnessOptions = {}): TestHarness {
  resetCaches();
  const savedWait = { ...IDEMPOTENCY_WAIT };
  Object.assign(IDEMPOTENCY_WAIT, options.idempotencyWait ?? { totalMs: 1000, stepMs: 2 });
  const restoreEnv = useTestEnv(options.env ?? {});
  const net = new FetchStub();
  const db = new FakeSupabase(net);
  const logs = options.printLogs === true ? null : captureLogs();
  const noLogs: CapturedLogs = {
    lines: [],
    json: () => [],
    assertNotContains: () => {},
    restore: () => {},
  };
  let restored = false;

  const restore = () => {
    if (restored) return;
    restored = true;
    Object.assign(IDEMPOTENCY_WAIT, savedWait);
    logs?.restore();
    net.restore();
    restoreEnv();
    resetCaches();
  };

  return {
    db,
    net,
    logs: logs ?? noLogs,
    async invoke(serveOptions, handler, request = {}) {
      const req = request instanceof Request ? request : buildRequest(serveOptions.name, request);
      const before = (logs ?? noLogs).lines.length;
      const response = await createHandler(serveOptions, handler)(req);
      const text = await response.text();
      await flushSentry();
      const body: unknown = text === "" ? null : JSON.parse(text);
      const envelope = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
      const lines = (logs ?? noLogs).lines.slice(before).flatMap((line) => {
        try {
          const value: unknown = JSON.parse(line);
          return typeof value === "object" && value !== null && "outcome" in value
            ? [value as Record<string, unknown>]
            : [];
        } catch {
          return [];
        }
      });
      return {
        status: response.status,
        headers: response.headers,
        body,
        data: envelope["data"] ?? null,
        error: (envelope["error"] as TestResponse["error"]) ?? null,
        meta: (envelope["meta"] as TestResponse["meta"]) ?? null,
        logLine: lines[lines.length - 1] ?? null,
      };
    },
    context: (name, request) => fakeContext(name, request),
    restore,
    [Symbol.dispose]: restore,
  };
}
