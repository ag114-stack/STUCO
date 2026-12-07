// Deno tests for the body-size guard in validate.ts (run: deno test --config supabase/functions/deno.json).

import type { RequestContext } from "./context.ts";
import { ApiError } from "./errors.ts";
import { readBodyText } from "./validate.ts";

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
  assert(error.code === "validation_failed", `unexpected code ${error.code}`);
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
  assert(error instanceof ApiError && error.code === "validation_failed", "expected validation_failed");
});
