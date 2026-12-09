import {
  API_VERSION,
  IDEMPOTENCY_IN_PROGRESS_RETRY_DELAYS_MS,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  STILL_WORKING_MESSAGE,
} from "@stuco/core/constants";
import { describe, expect, it, vi } from "vitest";
import {
  createEdgeClient,
  createIdempotencyKeyHolder,
  DEFAULT_RETRY_POLICY,
  invokeEdge,
  isStucoApiError,
  parseRetryAfter,
  StucoApiError,
  type EdgeClientConfig,
} from "../edge/invoke.ts";
import { UUID_V4_PATTERN } from "../internal/uuid.ts";
import { counterBytes, failure, fakeFetch, fakeJwt, json, success, type Scripted } from "./helpers.ts";

const URL_BASE = "http://127.0.0.1:54321";
const PUBLISHABLE = "sb_publishable_test_only_not_a_real_key";

function setup(script: Scripted[], overrides: Partial<EdgeClientConfig> = {}) {
  const fetch = fakeFetch(...script);
  const sleep = vi.fn(async (_ms: number) => {});
  const edge = createEdgeClient({
    supabaseUrl: `${URL_BASE}/`,
    publishableKey: PUBLISHABLE,
    client: "student-ios/1.0.3",
    getAccessToken: () => "user-access-token",
    getInstallationId: () => "install-1234",
    fetch,
    sleep,
    random: () => 0.5,
    randomBytes: counterBytes(),
    ...overrides,
  });
  return { edge, fetch, sleep };
}

async function rejection(promise: Promise<unknown>): Promise<StucoApiError> {
  try {
    await promise;
  } catch (error) {
    expect(isStucoApiError(error)).toBe(true);
    return error as StucoApiError;
  }
  throw new Error("expected a rejection");
}

describe("request shape (API Part 1 §1.3)", () => {
  it("sends the standard headers and a JSON body to /functions/v1/{name}", async () => {
    const { edge, fetch } = setup([success({ ok: true })]);
    await edge.invoke("redeem-swipe", { body: { offer_id: "o1" } });
    const [call] = fetch.calls;
    expect(call!.url).toBe(`${URL_BASE}/functions/v1/redeem-swipe`);
    expect(call!.method).toBe("POST");
    expect(call!.body).toBe('{"offer_id":"o1"}');
    const h = call!.headers;
    expect(h.get("Authorization")).toBe("Bearer user-access-token");
    expect(h.get("apikey")).toBe(PUBLISHABLE);
    expect(h.get("X-Stuco-Client")).toBe("student-ios/1.0.3");
    expect(h.get("X-Stuco-Api")).toBe(API_VERSION);
    expect(h.get("Content-Type")).toBe("application/json");
    expect(h.get("X-Request-Id")).toMatch(UUID_V4_PATTERN);
    expect(h.get("X-Stuco-Installation")).toBe("install-1234");
  });

  it("sends X-Stuco-Installation only to the functions that require it", async () => {
    const { edge, fetch } = setup([success({})]);
    await edge.invoke("report-create", { body: {} });
    expect(fetch.calls[0]!.headers.has("X-Stuco-Installation")).toBe(false);
  });

  it("sends X-Stuco-Installation to waitlist-join when available, and omits it otherwise (R26)", async () => {
    const { edge, fetch } = setup([success({}), success({})]);
    await edge.invoke("waitlist-join", { body: {}, accessToken: null });
    expect(fetch.calls[0]!.headers.get("X-Stuco-Installation")).toBe("install-1234");
    await edge.invoke("waitlist-join", { body: {}, accessToken: null, installationId: null });
    expect(fetch.calls[1]!.headers.has("X-Stuco-Installation")).toBe(false);
  });

  it("omits Authorization for anonymous calls and keeps a caller's request ID", async () => {
    const { edge, fetch } = setup([success({ server_time: "x" })]);
    await edge.invoke("health", {
      method: "GET",
      accessToken: null,
      query: { time: 1 },
      requestId: "client-req-42",
    });
    const [call] = fetch.calls;
    expect(call!.url).toBe(`${URL_BASE}/functions/v1/health?time=1`);
    expect(call!.headers.has("Authorization")).toBe(false);
    expect(call!.headers.get("X-Request-Id")).toBe("client-req-42");
  });

  it("rejects invalid names, reserved headers and GET misuse before any request", async () => {
    const { edge, fetch } = setup([]);
    await expect(edge.invoke("../admin")).rejects.toThrow(TypeError);
    await expect(edge.invoke("scan", { headers: { Authorization: "Bearer other" } })).rejects.toThrow(
      TypeError,
    );
    await expect(edge.invoke("health", { method: "GET", body: {} })).rejects.toThrow(TypeError);
    await expect(edge.invoke("health", { method: "GET", mutation: true })).rejects.toThrow(TypeError);
    await expect(edge.invoke("health", { method: "GET", idempotencyKey: "k".repeat(20) })).rejects.toThrow(
      TypeError,
    );
    await expect(edge.invoke("scan", { idempotencyKey: "short" })).rejects.toThrow(TypeError);
    await expect(
      edge.invoke("scan", { idempotencyKey: "k".repeat(IDEMPOTENCY_KEY_MAX_LENGTH + 1) }),
    ).rejects.toThrow(TypeError);
    expect(fetch.calls).toHaveLength(0);
  });

  it("validates the client identity and key at construction", () => {
    expect(() => setup([], { client: "student ios" })).toThrow(TypeError);
    expect(() => setup([], { apiVersion: "2026-5" })).toThrow(TypeError);
    expect(() => setup([], { supabaseUrl: "ftp://example" })).toThrow(TypeError);
    expect(() => setup([], { publishableKey: fakeJwt({ role: ["service", "role"].join("_") }) })).toThrow(
      /publishable keys only/,
    );
  });
});

describe("idempotency (API Part 1 §1.6)", () => {
  it("attaches a UUID v4 Idempotency-Key to mutations and reuses it across retries", async () => {
    const { edge, fetch, sleep } = setup([
      new TypeError("Network request failed"),
      failure(503, { code: "dependency_unavailable", message: "busy" }),
      success({ redemption_id: "r1" }),
    ]);
    const result = await edge.invoke<{ redemption_id: string }>("redeem-swipe", { body: { offer_id: "o1" } });
    expect(fetch.calls).toHaveLength(3);
    const keys = fetch.calls.map((c) => c.headers.get("Idempotency-Key"));
    expect(keys[0]).toMatch(UUID_V4_PATTERN);
    expect(new Set(keys).size).toBe(1);
    // the request ID is also stable across automatic retries
    expect(new Set(fetch.calls.map((c) => c.headers.get("X-Request-Id"))).size).toBe(1);
    expect(result.idempotencyKey).toBe(keys[0]);
    expect(result.data.redemption_id).toBe("r1");
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("does not attach a key on GET or on an explicit read-only POST", async () => {
    const { edge, fetch } = setup([success({}), success({})]);
    await edge.invoke("health", { method: "GET" });
    await edge.invoke("places-proxy", { body: { q: "x" }, mutation: false });
    expect(fetch.calls.every((c) => !c.headers.has("Idempotency-Key"))).toBe(true);
  });

  it("keeps a holder's key across separate attempts after a transient failure", async () => {
    const { edge, fetch } = setup([
      new TypeError("offline"),
      new TypeError("offline"),
      new TypeError("offline"),
      success({ ok: true }),
    ]);
    const holder = edge.idempotencyKeyHolder();
    const first = await rejection(edge.invoke("reveal-code", { body: {}, idempotencyKey: holder }));
    expect(first.kind).toBe("network");
    expect(first.transient).toBe(true);
    expect(first.idempotencyKey).toBe(holder.peek());
    const held = holder.peek();
    await edge.invoke("reveal-code", { body: {}, idempotencyKey: holder });
    const keys = fetch.calls.map((c) => c.headers.get("Idempotency-Key"));
    expect(new Set(keys)).toEqual(new Set([held]));
    // final success discards the key so the next action gets a new one
    expect(holder.peek()).toBeNull();
    expect(holder.key).not.toBe(held);
  });

  it("discards a holder's key after a final business error, not after 429 or 401", async () => {
    const { edge } = setup([
      failure(429, { code: "rate_limited", message: "slow down" }),
      failure(401, { code: "unauthenticated", message: "sign in" }),
      failure(422, { code: "sold_out", message: "gone" }),
    ]);
    const holder = createIdempotencyKeyHolder({ initialKey: "action-key-0000000001" });
    await rejection(edge.invoke("redeem-swipe", { body: {}, idempotencyKey: holder }));
    expect(holder.peek()).toBe("action-key-0000000001");
    await rejection(edge.invoke("redeem-swipe", { body: {}, idempotencyKey: holder }));
    expect(holder.peek()).toBe("action-key-0000000001");
    const err = await rejection(edge.invoke("redeem-swipe", { body: {}, idempotencyKey: holder }));
    expect(err.final).toBe(true);
    expect(holder.peek()).toBeNull();
  });

  it("accepts a caller-held string key and reports replays", async () => {
    const { edge, fetch } = setup([success({ redemption_id: "r1" }, { replayed: true })]);
    const result = await edge.invoke("redeem-swipe", { body: {}, idempotencyKey: "client-held-key-123456" });
    expect(fetch.calls[0]!.headers.get("Idempotency-Key")).toBe("client-held-key-123456");
    expect(result.replayed).toBe(true);
    expect(result.meta.replayed).toBe(true);
  });
});

describe("retry policy", () => {
  it("never retries 4xx", async () => {
    const { edge, fetch } = setup([failure(422, { code: "cooldown", message: "wait" })]);
    await rejection(edge.invoke("redeem-swipe", { body: {} }));
    expect(fetch.calls).toHaveLength(1);
  });

  it("does not retry a non-idempotent call (read-only POST) on 503", async () => {
    const { edge, fetch } = setup([failure(503, { code: "dependency_unavailable", message: "busy" })]);
    await rejection(edge.invoke("places-proxy", { body: {}, mutation: false }));
    expect(fetch.calls).toHaveLength(1);
  });

  it("retries GET on 502 and stops after maxRetries with backoff", async () => {
    const { edge, fetch, sleep } = setup([
      json(502, { message: "bad gateway" }),
      json(502, { message: "bad gateway" }),
      json(502, { message: "bad gateway" }),
    ]);
    const err = await rejection(edge.invoke("health", { method: "GET" }));
    expect(fetch.calls).toHaveLength(DEFAULT_RETRY_POLICY.maxRetries + 1);
    expect(err.status).toBe(502);
    expect(err.code).toBe("internal_error");
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([225, 450]); // equal jitter at random()=0.5
  });

  it("does not retry 503 maintenance and maps it distinctly", async () => {
    const { edge, fetch } = setup([failure(503, { code: "maintenance", message: "Back at 6am" })]);
    const err = await rejection(edge.invoke("redeem-swipe", { body: {} }));
    expect(fetch.calls).toHaveLength(1);
    expect(err.kind).toBe("maintenance");
    expect(err.message).toBe("Back at 6am");
    expect(err.transient).toBe(false);
  });

  it("maps 426 upgrade_required distinctly, even without an envelope", async () => {
    const { edge } = setup([failure(426, { code: "upgrade_required", message: "Update" }), json(426, {})]);
    const a = await rejection(edge.invoke("scan", { body: {} }));
    expect([a.kind, a.code, a.status]).toEqual(["upgrade_required", "upgrade_required", 426]);
    const b = await rejection(edge.invoke("scan", { body: {} }));
    expect([b.kind, b.code]).toEqual(["upgrade_required", "upgrade_required"]);
    expect(b.message).toBe("Please update STUCO to continue.");
  });

  it("honours Retry-After on 429 only when the caller opts in", async () => {
    const limited = () =>
      failure(429, { code: "rate_limited", message: "Too many", retry_after: 2 }, { "Retry-After": "3" });
    const off = setup([limited()]);
    await rejection(off.edge.invoke("redeem-swipe", { body: {} }));
    expect(off.fetch.calls).toHaveLength(1);

    const on = setup([limited(), success({ ok: true })]);
    await on.edge.invoke("redeem-swipe", { body: {}, retry: { retryOnRateLimit: true } });
    expect(on.fetch.calls).toHaveLength(2);
    expect(on.sleep).toHaveBeenCalledWith(3000, undefined);

    const tooLong = setup([
      failure(429, { code: "rate_limited", message: "Too many" }, { "Retry-After": "120" }),
    ]);
    await rejection(tooLong.edge.invoke("redeem-swipe", { body: {}, retry: { retryOnRateLimit: true } }));
    expect(tooLong.fetch.calls).toHaveLength(1);
  });

  it("can disable retries per call", async () => {
    const { edge, fetch } = setup([new TypeError("offline")]);
    await rejection(edge.invoke("redeem-swipe", { body: {}, retry: false }));
    expect(fetch.calls).toHaveLength(1);
  });

  it("rethrows the caller's abort without retrying", async () => {
    const controller = new AbortController();
    const reason = new Error("cancelled");
    const { edge, fetch } = setup([
      () => {
        controller.abort(reason);
        throw new TypeError("aborted");
      },
    ]);
    await expect(edge.invoke("redeem-swipe", { body: {}, signal: controller.signal })).rejects.toBe(reason);
    expect(fetch.calls).toHaveLength(1);
  });

  it("reports a timeout as a transient error", async () => {
    const hang = (call: { url: string }) =>
      new Promise<Response>((_resolve, reject) => {
        void call;
        setTimeout(() => reject(new TypeError("aborted")), 50);
      });
    const { edge } = setup([hang], { timeoutMs: 1 });
    const err = await rejection(edge.invoke("scan", { body: {}, retry: false }));
    expect(err.kind).toBe("timeout");
    expect(err.transient).toBe(true);
  });
});

describe("envelope parsing (API Part 1 §1.5)", () => {
  it("returns data, meta and the server's request ID", async () => {
    const { edge } = setup([success({ items: [1, 2] }, {}, 201)]);
    const result = await edge.invoke<{ items: number[] }>("report-create", { body: {} });
    expect(result.status).toBe(201);
    expect(result.data.items).toEqual([1, 2]);
    expect(result.meta).toEqual({ request_id: "srv-req-0001", server_time: "2027-09-20T11:02:07.412Z" });
    expect(result.replayed).toBe(false);
    expect(result.requestId).toBe("srv-req-0001");
  });

  it("runs an optional validator over data", async () => {
    const { edge } = setup([success({ n: "1" }), success({ n: 1 })]);
    const parse = (data: unknown) => {
      const n = (data as { n: unknown }).n;
      if (typeof n !== "number") throw new Error("bad");
      return { n };
    };
    const err = await rejection(edge.invoke("scan", { body: {}, parse }));
    expect(err.kind).toBe("invalid_response");
    expect((await edge.invoke("scan", { body: {}, parse })).data).toEqual({ n: 1 });
  });

  it("treats a 2xx without a valid envelope as invalid_response", async () => {
    const { edge } = setup([json(200, { ok: true }), new Response("not json", { status: 200 })]);
    expect((await rejection(edge.invoke("scan", { body: {} }))).kind).toBe("invalid_response");
    expect((await rejection(edge.invoke("scan", { body: {} }))).kind).toBe("invalid_response");
  });
});

describe("error mapping (API Part 1 §1.4, §1.5, §2)", () => {
  it("422 cooldown keeps code, copy, details and request ID", async () => {
    const { edge } = setup([
      failure(422, {
        code: "cooldown",
        message: "Available again in 4 min",
        details: { available_again_at: "2027-09-20T11:06:00Z" },
        request_id: "8b1f-req",
      }),
    ]);
    const err = await rejection(edge.invoke("redeem-swipe", { body: {} }));
    expect(err).toBeInstanceOf(StucoApiError);
    expect(err.kind).toBe("api");
    expect(err.code).toBe("cooldown");
    expect(err.rawCode).toBe("cooldown");
    expect(err.status).toBe(422);
    expect(err.message).toBe("Available again in 4 min");
    expect(err.details).toEqual({ available_again_at: "2027-09-20T11:06:00Z" });
    expect(err.requestId).toBe("8b1f-req");
    expect(err.retryAfter).toBeNull();
    expect(err.transient).toBe(false);
    expect(err.final).toBe(true);
  });

  it("429 takes retryAfter from the Retry-After header, else from error.retry_after", async () => {
    const { edge } = setup([
      failure(429, { code: "rate_limited", message: "Too many", retry_after: 30 }, { "Retry-After": "45" }),
      failure(429, { code: "rate_limited", message: "Too many", retry_after: 30 }),
    ]);
    const a = await rejection(edge.invoke("redeem-swipe", { body: {} }));
    expect([a.code, a.status, a.retryAfter, a.transient]).toEqual(["rate_limited", 429, 45, true]);
    const b = await rejection(edge.invoke("redeem-swipe", { body: {} }));
    expect(b.retryAfter).toBe(30);
  });

  it("401 maps to unauthenticated with or without an envelope", async () => {
    const { edge } = setup([
      failure(401, { code: "unauthenticated", message: "Please sign in." }),
      json(401, { code: 401, message: "Invalid JWT" }),
    ]);
    const a = await rejection(edge.invoke("scan", { body: {} }));
    expect([a.code, a.status, a.final]).toEqual(["unauthenticated", 401, false]);
    const b = await rejection(edge.invoke("scan", { body: {} }));
    expect([b.code, b.rawCode, b.status]).toEqual(["unauthenticated", null, 401]);
  });

  it("unknown codes become internal_error with the server's message", async () => {
    const { edge } = setup([failure(422, { code: "brand_new_rule", message: "A new rule blocked this." })]);
    const err = await rejection(edge.invoke("redeem-swipe", { body: {} }));
    expect(err.code).toBe("internal_error");
    expect(err.rawCode).toBe("brand_new_rule");
    expect(err.message).toBe("A new rule blocked this.");
    expect(err.status).toBe(422);
  });

  it("SQL spellings are resolved through the alias table", async () => {
    const { edge } = setup([failure(422, { code: "under_age", message: "Too young" })]);
    const err = await rejection(edge.invoke("profile-bootstrap", { body: {} }));
    expect(err.code).toBe("under_minimum_age");
  });

  it("toJSON is log-safe (no details or copy)", async () => {
    const { edge } = setup([
      failure(422, { code: "cooldown", message: "Available again in 4 min", details: { x: 1 } }),
    ]);
    const err = await rejection(edge.invoke("redeem-swipe", { body: {} }));
    const logged = JSON.stringify(err);
    expect(logged).not.toContain("Available again");
    expect(logged).not.toContain('"x"');
    expect(JSON.parse(logged)).toMatchObject({ code: "cooldown", status: 422, kind: "api" });
  });
});

describe("helpers", () => {
  it("parseRetryAfter handles seconds, HTTP dates and junk", () => {
    const now = Date.parse("2027-09-20T11:00:00Z");
    expect(parseRetryAfter("7", now)).toBe(7);
    expect(parseRetryAfter("Mon, 20 Sep 2027 11:00:30 GMT", now)).toBe(30);
    expect(parseRetryAfter("Mon, 20 Sep 2027 10:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });

  it("invokeEdge works without keeping a client", async () => {
    const fetch = fakeFetch(success({ ok: 1 }));
    const result = await invokeEdge(
      { supabaseUrl: URL_BASE, publishableKey: PUBLISHABLE, client: "web/2026.05.1", fetch },
      "health",
      { method: "GET" },
    );
    expect(result.data).toEqual({ ok: 1 });
    expect(fetch.calls[0]!.headers.has("Authorization")).toBe(false);
  });

  it("holder keys are UUID v4 and validated", () => {
    const holder = createIdempotencyKeyHolder();
    expect(holder.peek()).toBeNull();
    expect(holder.key).toMatch(UUID_V4_PATTERN);
    expect(holder.key).toBe(holder.peek());
    expect(() => createIdempotencyKeyHolder({ initialKey: "too-short" })).toThrow(TypeError);
    expect(() => createIdempotencyKeyHolder({ initialKey: "has spaces in the key!" })).toThrow(TypeError);
  });
});

describe("default backoff sleep", () => {
  const base = {
    supabaseUrl: URL_BASE,
    publishableKey: PUBLISHABLE,
    client: "student-ios/1.0.3",
    retry: { baseDelayMs: 1, maxDelayMs: 2 },
  };

  it("waits with real timers between retries", async () => {
    const fetch = fakeFetch(new TypeError("offline"), success({ ok: true }));
    const edge = createEdgeClient({ ...base, fetch });
    await edge.invoke("redeem-swipe", { body: {} });
    expect(fetch.calls).toHaveLength(2);
  });

  it("stops waiting when the caller aborts during backoff", async () => {
    const controller = new AbortController();
    const fetch = fakeFetch(() => {
      setTimeout(() => controller.abort(new Error("left the screen")), 0);
      throw new TypeError("offline");
    });
    const edge = createEdgeClient({ ...base, retry: { baseDelayMs: 10_000, maxDelayMs: 10_000 }, fetch });
    await expect(edge.invoke("redeem-swipe", { body: {}, signal: controller.signal })).rejects.toThrow(
      "left the screen",
    );
    expect(fetch.calls).toHaveLength(1);
  });

  it("rejects an already-aborted signal before any request", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = fakeFetch();
    const edge = createEdgeClient({ ...base, fetch });
    await expect(edge.invoke("redeem-swipe", { body: {}, signal: controller.signal })).rejects.toBeDefined();
    expect(fetch.calls).toHaveLength(0);
  });

  it("rejects malformed caller request IDs and builds holders from the client", async () => {
    const edge = createEdgeClient({ ...base, fetch: fakeFetch() });
    await expect(edge.invoke("scan", { body: {}, requestId: "bad id" })).rejects.toThrow(TypeError);
    expect(edge.idempotencyKeyHolder("caller-chosen-key-0001").key).toBe("caller-chosen-key-0001");
    expect(edge.newIdempotencyKey()).toMatch(UUID_V4_PATTERN);
  });
});

describe("in-progress retry (API Part 1 §1.6, D75)", () => {
  const inProgress = () =>
    failure(
      409,
      { code: "idempotency_conflict", message: "Still running", details: { in_progress: true } },
      { "Retry-After": "2" },
    );

  it("retries an in-progress 409 after 1 s with the same key and request ID", async () => {
    const { edge, fetch, sleep } = setup([inProgress(), success({ redemption_id: "r1" })]);
    const result = await edge.invoke<{ redemption_id: string }>("redeem-swipe", { body: { offer_id: "o1" } });
    expect(result.data.redemption_id).toBe("r1");
    expect(fetch.calls).toHaveLength(2);
    expect(new Set(fetch.calls.map((c) => c.headers.get("Idempotency-Key"))).size).toBe(1);
    expect(new Set(fetch.calls.map((c) => c.headers.get("X-Request-Id"))).size).toBe(1);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000]);
  });

  it("waits 1 s, 2 s and 4 s (ignoring Retry-After) before giving up", async () => {
    const { edge, sleep } = setup([inProgress(), inProgress(), inProgress(), success({ ok: true })]);
    await edge.invoke("redeem-swipe", { body: {} });
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual(IDEMPOTENCY_IN_PROGRESS_RETRY_DELAYS_MS);
  });

  it("returns the in_progress outcome after three retries and keeps the holder's key", async () => {
    const { edge, fetch } = setup([inProgress(), inProgress(), inProgress(), inProgress()]);
    const holder = edge.idempotencyKeyHolder();
    const err = await rejection(edge.invoke("reveal-code", { body: {}, idempotencyKey: holder }));
    expect(fetch.calls).toHaveLength(4);
    expect(err.kind).toBe("in_progress");
    expect(err.code).toBe("idempotency_conflict");
    expect(err.message).toBe(STILL_WORKING_MESSAGE);
    expect(err.status).toBe(409);
    expect(err.inProgress).toBe(true);
    expect(err.final).toBe(false);
    expect(err.transient).toBe(true);
    expect(err.details).toEqual({ in_progress: true });
    expect(holder.peek()).toBe(err.idempotencyKey);
    expect(holder.peek()).not.toBeNull();
  });

  it("treats an idempotency_conflict without in_progress as final (no retry)", async () => {
    const { edge, fetch, sleep } = setup([
      failure(409, { code: "idempotency_conflict", message: "Different body" }),
    ]);
    const holder = edge.idempotencyKeyHolder();
    const err = await rejection(edge.invoke("redeem-swipe", { body: {}, idempotencyKey: holder }));
    expect(fetch.calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    expect([err.kind, err.inProgress, err.final]).toEqual(["api", false, true]);
    expect(holder.peek()).toBeNull();
  });

  it("retry: false skips the waits but still maps the outcome", async () => {
    const { edge, fetch, sleep } = setup([inProgress()]);
    const err = await rejection(edge.invoke("redeem-swipe", { body: {}, retry: false }));
    expect(fetch.calls).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
    expect([err.kind, err.message]).toEqual(["in_progress", STILL_WORKING_MESSAGE]);
  });

  it("does not use up maxRetries (503, in progress, 503, then success with maxRetries 2)", async () => {
    const { edge, fetch, sleep } = setup([
      failure(503, { code: "dependency_unavailable", message: "busy" }),
      inProgress(),
      failure(503, { code: "dependency_unavailable", message: "busy" }),
      success({ ok: true }),
    ]);
    await edge.invoke("redeem-swipe", { body: {}, retry: { maxRetries: 2 } });
    expect(fetch.calls).toHaveLength(4);
    expect(sleep.mock.calls.map(([ms]) => ms)[1]).toBe(1000);
  });

  it("rethrows the caller's reason when aborted during a wait", async () => {
    const controller = new AbortController();
    const fetch = fakeFetch(() => {
      setTimeout(() => controller.abort(new Error("left the screen")), 0);
      return inProgress();
    });
    const edge = createEdgeClient({
      supabaseUrl: URL_BASE,
      publishableKey: PUBLISHABLE,
      client: "student-ios/1.0.3",
      fetch,
    });
    await expect(edge.invoke("redeem-swipe", { body: {}, signal: controller.signal })).rejects.toThrow(
      "left the screen",
    );
    expect(fetch.calls).toHaveLength(1);
  });

  it("waits on real (fake) timers for 1 s, 2 s and 4 s with the default sleep", async () => {
    vi.useFakeTimers();
    try {
      const fetch = fakeFetch(inProgress(), inProgress(), inProgress(), success({ ok: true }));
      const edge = createEdgeClient({
        supabaseUrl: URL_BASE,
        publishableKey: PUBLISHABLE,
        client: "student-ios/1.0.3",
        fetch,
      });
      const pending = edge.invoke("redeem-swipe", { body: {} });
      await vi.advanceTimersByTimeAsync(999);
      expect(fetch.calls).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetch.calls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1999);
      expect(fetch.calls).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(fetch.calls).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(3999);
      expect(fetch.calls).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ data: { ok: true } });
      expect(fetch.calls).toHaveLength(4);
      expect(new Set(fetch.calls.map((c) => c.headers.get("Idempotency-Key"))).size).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("2026-12-08 error mapping", () => {
  it("maps a bare 413 to payload_too_large with catalogue copy", async () => {
    const { edge } = setup([new Response("Payload Too Large", { status: 413 })]);
    const err = await rejection(edge.invoke("media-sign", { body: {} }));
    expect([err.code, err.status, err.final]).toEqual(["payload_too_large", 413, true]);
    expect(err.message).toBe("That's too much to send in one go. Try a smaller file or shorter text.");
  });

  it("fills placeholders from details when the server sends no message", async () => {
    const { edge } = setup([failure(422, { code: "under_minimum_age", details: { min_age: 16 } })]);
    const err = await rejection(edge.invoke("profile-bootstrap", { body: {} }));
    expect(err.message).toBe("You need to be 16 or over to use STUCO.");
  });

  it("maps reauth_required to 403 copy", async () => {
    const { edge } = setup([failure(403, { code: "reauth_required" })]);
    const err = await rejection(edge.invoke("account-delete", { body: {} }));
    expect([err.code, err.final, err.message]).toEqual([
      "reauth_required",
      true,
      "For your security, please sign in again to continue.",
    ]);
  });
});
