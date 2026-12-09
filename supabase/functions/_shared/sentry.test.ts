// Deno tests for _shared/sentry.ts (founder decisions §6; INF-28; CLAUDE.md rule 3). Sentry is
// never contacted: the envelope endpoint of TEST_SENTRY_DSN is stubbed on the fetch stub.

import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import type { Handler, ServeOptions } from "./http.ts";
import { ApiError } from "./errors.ts";
import { ok } from "./result.ts";
import {
  captureIssue,
  captureServerError,
  flushSentry,
  isConfiguredState,
  parseDsn,
  scrubEvent,
  SENTRY_OPTIONS,
  type SentryEvent,
} from "./sentry.ts";
import {
  createTestHarness,
  SENTRY_ENVELOPE_URL,
  sentryEnvelopes,
  stubSentry,
  TEST_SENTRY_DSN,
} from "./testing/mod.ts";

const options = { name: "sentry-sample", methods: ["POST"] } as const satisfies ServeOptions;
const REQUEST_ID = "4f8e2a1c-7b3d-4e5f-9a6b-1c2d3e4f5a6b";
const PII_MESSAGE =
  "boom for sam.student@bath.ac.uk with eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXRlc3Q " + // gitleaks:allow (fake JWT the scrubber must remove)
  "at 51.381123, -2.359045 lat=51.3811 phone +44 7700 900123 key sb_secret_abcdefghijklmnop " +
  "qr S1.id.abc.def member_code: 7KX2M backup 7KX2M-4QH Bearer abc.def.ghi";

const throwing: Handler = () => {
  throw new Error(PII_MESSAGE);
};

function withDsn() {
  return createTestHarness({ env: { SENTRY_DSN: TEST_SENTRY_DSN } });
}

Deno.test("sentry: the options are the privacy-safe ones", () => {
  assertEquals(SENTRY_OPTIONS.sendDefaultPii, false);
  assertEquals(SENTRY_OPTIONS.tracesSampleRate, 0);
  assertEquals(SENTRY_OPTIONS.maxBreadcrumbs, 0);
  assertEquals(SENTRY_OPTIONS.defaultIntegrations, false);
  assertEquals(SENTRY_OPTIONS.beforeBreadcrumb(), null);
  assertEquals(SENTRY_OPTIONS.beforeSend, scrubEvent);
});

Deno.test("sentry: DSN parsing", () => {
  assertEquals(parseDsn(TEST_SENTRY_DSN), {
    publicKey: "0123456789abcdef0123456789abcdef",
    envelopeUrl: SENTRY_ENVELOPE_URL,
  });
  assertEquals(parseDsn(null), null);
  assertEquals(parseDsn("http://key@o1.ingest.sentry.io/1"), null);
  assertEquals(parseDsn("https://o1.ingest.sentry.io/1"), null);
});

Deno.test("sentry: with no DSN a 500 sends nothing", async () => {
  using t = createTestHarness();
  stubSentry(t.net);
  const res = await t.invoke(options, throwing, { body: {} });
  assertEquals(res.status, 500);
  assertEquals(t.net.callsTo("sentry.io").length, 0);
});

Deno.test("sentry: a malformed DSN is treated as absent", async () => {
  using t = createTestHarness({ env: { SENTRY_DSN: "not-a-dsn" } });
  stubSentry(t.net);
  const res = await t.invoke(options, throwing, { body: {} });
  assertEquals(res.status, 500);
  assertEquals(t.net.callsTo("sentry.io").length, 0);
});

Deno.test("sentry: a 500 sends one scrubbed envelope tagged fn/code/request_id/env", async () => {
  using t = withDsn();
  stubSentry(t.net);
  const res = await t.invoke(options, throwing, {
    body: { email: "body@example.com" },
    headers: { "X-Request-Id": REQUEST_ID },
  });
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
  const envelopes = sentryEnvelopes(t.net);
  assertEquals(envelopes.length, 1);
  const [envelope] = envelopes;
  assert(envelope !== undefined);
  assertEquals(envelope.itemHeader["type"], "event");
  assertEquals(envelope.header["event_id"], envelope.event["event_id"]);
  assertEquals(envelope.event["tags"], {
    fn: "sentry-sample",
    code: "internal_error",
    request_id: REQUEST_ID,
    env: "staging",
  });
  assertEquals(envelope.event["level"], "error");
  assertEquals(envelope.event["environment"], "staging");
  for (const key of ["user", "request", "extra", "breadcrumbs", "server_name", "contexts"]) {
    assertFalse(key in envelope.event, `event has ${key}`);
  }
  assertStringIncludes(
    envelope.headers.get("X-Sentry-Auth") ?? "",
    "sentry_key=0123456789abcdef0123456789abcdef", // gitleaks:allow (fake DSN key)
  );
  assertEquals(envelope.headers.get("Content-Type"), "application/x-sentry-envelope");
  // Nothing personal, secret or precise survives the scrubber.
  for (const leaked of [
    "sam.student@bath.ac.uk",
    "body@example.com",
    "eyJhbGciOiJIUzI1NiJ9",
    "51.381123",
    "-2.359045",
    "51.3811",
    "7700 900123",
    "sb_secret_",
    "S1.id",
    "7KX2M",
    "abc.def.ghi",
  ]) {
    assertFalse(envelope.raw.includes(leaked), `envelope leaks ${leaked}`);
  }
  const exception = (envelope.event["exception"] as { values: { type: string; value: string }[] }).values[0];
  assertEquals(exception?.type, "Error");
  assertStringIncludes(exception?.value ?? "", "[email]");
  // The client still got only the request id.
  assertEquals(res.error?.message.includes("boom"), false);
});

Deno.test("sentry: 4xx responses send nothing", async () => {
  using t = withDsn();
  stubSentry(t.net);
  const refused: Handler = () => {
    throw new ApiError("not_found");
  };
  const res = await t.invoke(options, refused, { body: {} });
  assertEquals(res.status, 404);
  assertEquals(sentryEnvelopes(t.net).length, 0);
  const fine: Handler = () => Promise.resolve(ok({ fine: true }));
  assertEquals((await t.invoke(options, fine, { body: {} })).status, 200);
  assertEquals(t.net.callsTo("sentry.io").length, 0);
});

Deno.test("sentry: a 503 maintenance refusal sends no envelope (configured state, not a fault)", async () => {
  using t = withDsn();
  stubSentry(t.net);
  t.db.setMaintenance("all", "Back soon");
  const fine: Handler = () => Promise.resolve(ok({ fine: true }));
  for (let i = 0; i < 5; i++) {
    const res = await t.invoke(options, fine, { body: {} });
    assertEquals(res.status, 503);
    assertEquals(res.error?.code, "maintenance");
  }
  const thrownByHandler: Handler = () => {
    throw new ApiError("maintenance");
  };
  t.db.setMaintenance("all", null);
  await t.invoke({ ...options, maintenance: "skip" }, thrownByHandler, { body: {} });
  await flushSentry();
  assertEquals(t.net.callsTo("sentry.io").length, 0);
});

Deno.test("sentry: places_unavailable is skipped only when the Places key is missing", async () => {
  using t = withDsn();
  stubSentry(t.net);
  const ctx = t.context("places-proxy");
  assert(isConfiguredState(new ApiError("places_unavailable", { cause: "places_key_missing" })));
  assert(isConfiguredState(new ApiError("maintenance")));
  assertFalse(isConfiguredState(new ApiError("places_unavailable", { cause: "google_timeout" })));
  assertFalse(isConfiguredState(new ApiError("internal_error")));
  assertFalse(isConfiguredState(new ApiError("dependency_unavailable")));
  captureServerError(
    ctx,
    new ApiError("places_unavailable", { cause: "places_key_missing" }),
    "places_key_missing",
  );
  await flushSentry();
  assertEquals(t.net.callsTo("sentry.io").length, 0);
  // A Google failure is a real dependency fault and is still reported.
  captureServerError(ctx, new ApiError("places_unavailable", { cause: "google_timeout" }), "google_timeout");
  await flushSentry();
  const envelopes = sentryEnvelopes(t.net);
  assertEquals(envelopes.length, 1);
  assertEquals((envelopes[0]?.event["tags"] as Record<string, string>)["code"], "places_unavailable");
});

Deno.test("sentry: a failing or unreachable Sentry leaves the response unchanged", async () => {
  {
    using t = withDsn();
    stubSentry(t.net, 503);
    const res = await t.invoke(options, throwing, { body: {} });
    assertEquals(res.status, 500);
    assertEquals(res.error?.code, "internal_error");
    assertEquals(sentryEnvelopes(t.net).length, 1);
  }
  {
    using t = withDsn();
    // No route: the stub fails like a network error.
    const res = await t.invoke(options, throwing, { body: {} });
    assertEquals(res.status, 500);
    assertEquals(t.net.unmatched.length, 1);
    // Only the request's own log line: the failed send is not logged.
    assertEquals(t.logs.lines.filter((l) => l.includes("ingest.sentry.io")).length, 0);
    assertEquals(t.logs.json().length, 1);
  }
});

Deno.test("sentry: a PostgREST error keeps only its SQLSTATE and scrubbed message", async () => {
  using t = withDsn();
  stubSentry(t.net);
  const ctx = t.context("sentry-sample");
  captureServerError(ctx, new ApiError("internal_error"), {
    code: "23505",
    message: "duplicate key for someone@example.com",
    details: "Key (email)=(someone@example.com) already exists.",
    hint: null,
  });
  await flushSentry();
  const [envelope] = sentryEnvelopes(t.net);
  assert(envelope !== undefined);
  assertFalse(envelope.raw.includes("someone@example.com"));
  assertFalse(envelope.raw.includes("Key (email)"));
  const exception = (envelope.event["exception"] as { values: { type: string; value: string }[] }).values[0];
  assertEquals(exception?.type, "PostgrestError[23505]");
  assertEquals(exception?.value, "duplicate key for [email]");
});

Deno.test("sentry: captureIssue sends a message event with the code only", async () => {
  using t = withDsn();
  stubSentry(t.net);
  const ctx = t.context("sentry-sample");
  captureIssue(ctx, "broadcast_failed");
  captureIssue(ctx, "Not A Code <x@y.z>");
  await flushSentry();
  const envelopes = sentryEnvelopes(t.net);
  assertEquals(envelopes.length, 2);
  assertEquals(envelopes[0]?.event["message"], { formatted: "broadcast_failed" });
  assertEquals(envelopes[0]?.event["level"], "warning");
  assertEquals((envelopes[0]?.event["tags"] as Record<string, string>)["code"], "broadcast_failed");
  assertFalse("exception" in (envelopes[0]?.event ?? {}));
  assertEquals(envelopes[1]?.event["message"], { formatted: "invalid_issue_code" });
  assertFalse(envelopes[1]?.raw.includes("x@y.z") ?? true);
});

Deno.test("sentry: captureIssue with no DSN does nothing and never throws", async () => {
  using t = createTestHarness();
  captureIssue(t.context(), "broadcast_failed");
  await flushSentry();
  assertEquals(t.net.callsTo("sentry.io").length, 0);
});

Deno.test("sentry: scrubEvent drops unknown tags, frame vars and personal keys", () => {
  const event: SentryEvent = {
    event_id: "0".repeat(32),
    timestamp: 0,
    platform: "javascript",
    level: "error",
    logger: "x",
    release: "dev",
    environment: "staging",
    tags: {
      fn: "scan",
      code: "internal_error",
      request_id: REQUEST_ID,
      env: "staging",
      email: "a@b.co",
      user_id: "u",
    },
    user: { id: "u", email: "a@b.co", ip_address: "203.0.113.9" },
    request: { headers: { authorization: "Bearer x" }, data: "{}" },
    extra: { body: "x" },
    breadcrumbs: [{ message: "x" }],
    server_name: "host",
    exception: {
      values: [
        {
          type: "TypeError",
          value: "bad 07700 900123",
          stacktrace: {
            frames: [{ function: "f", filename: "scan/handler.ts", lineno: 1, vars: { secret: "s" } }],
          },
        },
      ],
    },
  };
  const out = scrubEvent(event);
  assert(out !== null);
  assertEquals(out.tags, { fn: "scan", code: "internal_error", request_id: REQUEST_ID, env: "staging" });
  for (const key of ["user", "request", "extra", "breadcrumbs", "server_name"]) assertFalse(key in out);
  const frame = out.exception?.values[0]?.stacktrace?.frames[0];
  assertEquals(frame, { function: "f", filename: "scan/handler.ts", lineno: 1 });
  assertEquals(out.exception?.values[0]?.value.includes("900123"), false);
  // The input is not mutated.
  assert("user" in event);
  // Nothing left to report → dropped.
  const { exception: _e, ...bare } = event;
  assertEquals(scrubEvent(bare as SentryEvent), null);
});
