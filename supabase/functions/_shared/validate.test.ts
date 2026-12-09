// Deno tests for the body-size guard in validate.ts (run: deno test --config supabase/functions/deno.json).

import type { RequestContext } from "./context.ts";
import { ApiError } from "./errors.ts";
import { z } from "zod";
import { parseBody, parseQuery, readBodyText, readJson } from "./validate.ts";

function fakeCtx(req: Request): RequestContext {
  return { req, url: new URL(req.url) } as unknown as RequestContext;
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("readBodyText stops reading a chunked body once it passes the limit", async () => {
  const chunk = new Uint8Array(1024).fill(0x20);
  let pulled = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      if (pulled > 10_000) throw new Error("guard kept reading past the limit");
      controller.enqueue(chunk);
    },
    cancel() {
      cancelled = true;
    },
  });
  // No Content-Length: a streamed body is sent chunked.
  const req = new Request("http://localhost/x", { method: "POST", body });
  assert(req.headers.get("Content-Length") === null, "expected no Content-Length");
  let error: unknown;
  try {
    await readBodyText(fakeCtx(req), 4 * 1024);
  } catch (e) {
    error = e;
  }
  assert(error instanceof ApiError, "expected an ApiError");
  assert(error.code === "payload_too_large", `unexpected code ${error.code}`);
  assert(error.options.details === undefined, "413 carries no details");
  assert(pulled <= 8, `read ${pulled} chunks for a 4 KiB limit`);
  assert(cancelled, "expected the stream to be cancelled");
});

Deno.test("readBodyText reads a body within the limit, and an empty body", async () => {
  const text = JSON.stringify({ hello: "wörld" });
  const ok = new Request("http://localhost/x", { method: "POST", body: text });
  assert((await readBodyText(fakeCtx(ok), 1024)) === text, "body text mismatch");
  const empty = new Request("http://localhost/x", { method: "POST" });
  assert((await readBodyText(fakeCtx(empty), 1024)) === "", "expected empty text");
});

Deno.test("readBodyText rejects an oversized Content-Length without reading", async () => {
  const req = new Request("http://localhost/x", {
    method: "POST",
    body: "{}",
    headers: { "Content-Length": "999999" },
  });
  let error: unknown;
  try {
    await readBodyText(fakeCtx(req), 1024);
  } catch (e) {
    error = e;
  }
  assert(error instanceof ApiError && error.code === "payload_too_large", "expected payload_too_large");
});

Deno.test("readBodyText: a body that is not UTF-8 is still 422 validation_failed", async () => {
  const req = new Request("http://localhost/x", { method: "POST", body: new Uint8Array([0xff, 0xfe, 0xfd]) });
  let error: unknown;
  try {
    await readBodyText(fakeCtx(req), 1024);
  } catch (e) {
    error = e;
  }
  assert(error instanceof ApiError && error.code === "validation_failed", "expected validation_failed");
});

async function rejection(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error("expected a rejection");
}

const NUL_MESSAGE = "Text must not contain control characters.";

function jsonCtx(text: string): RequestContext {
  return fakeCtx(new Request("http://localhost/x", { method: "POST", body: text }));
}

Deno.test("readJson: a U+0000 in any string or key is 422 validation_failed at its path", async () => {
  const cases: Array<[string, string]> = [
    [JSON.stringify({ reason: "ab\u0000c" }), "reason"],
    [JSON.stringify({ outer: { list: ["ok", "x\u0000"] } }), "outer.list.1"],
    [JSON.stringify({ outer: { ["k\u0000"]: "v" } }), "outer"],
    [JSON.stringify("\u0000"), ""],
  ];
  for (const [text, path] of cases) {
    // The raw text holds the JSON escape \\u0000, as supabase-js and fetch clients send it.
    assert(text.includes("\\u0000"), "expected an escaped NUL in the raw text");
    const error = await rejection(readJson(jsonCtx(text)));
    assert(error.code === "validation_failed", `unexpected code ${error.code}`);
    assert(
      JSON.stringify(error.options.details) === JSON.stringify({ fields: { [path]: NUL_MESSAGE } }),
      `unexpected details ${JSON.stringify(error.options.details)}`,
    );
  }
});

Deno.test("readJson: other control-free text, including other escapes, still parses", async () => {
  const value = { reason: "tab\there, line\nbreak, \u00e9", n: 1, nested: [{ ok: true }] };
  const parsed = await readJson(jsonCtx(JSON.stringify(value)));
  assert(JSON.stringify(parsed) === JSON.stringify(value), "parsed value mismatch");
});

Deno.test(
  "parseBody: the NUL check runs before the schema (a schema-valid NUL string is rejected)",
  async () => {
    const schema = z.object({ reason: z.string().trim().min(3).max(300) });
    const error = await rejection(parseBody(jsonCtx(JSON.stringify({ reason: "ab\u0000c" })), schema));
    assert(error.code === "validation_failed", `unexpected code ${error.code}`);
  },
);

Deno.test("parseQuery: a U+0000 in a query value or key is 422 validation_failed", async () => {
  const schema = z.object({ q: z.string().optional() });
  for (const [url, path] of [
    ["http://localhost/x?q=a%00b", "q"],
    ["http://localhost/x?k%00=v", ""],
  ] as const) {
    const error = await rejection(
      Promise.resolve().then(() => parseQuery(fakeCtx(new Request(url)), schema)),
    );
    assert(error.code === "validation_failed", `unexpected code ${error.code}`);
    assert(
      JSON.stringify(error.options.details) === JSON.stringify({ fields: { [path]: NUL_MESSAGE } }),
      `unexpected details ${JSON.stringify(error.options.details)}`,
    );
  }
  const ok = parseQuery(fakeCtx(new Request("http://localhost/x?q=fine")), schema);
  assert(ok.q === "fine", "expected q to parse");
});
