// Request validation with zod schemas from @stuco/core/schemas (API Part 1 §1.9).
//
// - Unknown fields are stripped, not rejected (zod 4 objects strip by default), so newer apps
//   keep working against older servers.
// - Failure → 422 `validation_failed` with `details.fields: { path: message }` (§1.9), built
//   with core's toFieldErrors.
// - A body that is not UTF-8 JSON is 422 `validation_failed` (root field ""): §1.5 lists 400
//   for "malformed request", but the §2.1 catalogue gives `validation_failed` HTTP 422.
// - A body over the size limit, by `Content-Length` or while streaming, is 413
//   `payload_too_large` with no details (D74; API Part 1 §1.5, §2.1). It is never stored by
//   withIdempotency, so a smaller retry with the same key runs.
// - A string or object key containing U+0000 is 422 `validation_failed` at its path, in the body
//   and in the query string. Postgres text cannot hold NUL, so PostgREST would otherwise fail
//   with SQLSTATE 22P05 and the request would become a 500 with a Sentry event.
// The request body is never logged or echoed back; issue messages come from the schema.

import type { z } from "zod";
import { toFieldErrors } from "@stuco/core/schemas/common.ts";
import type { RequestContext } from "./context.ts";
import { ApiError } from "./errors.ts";

/** Default maximum JSON body size. Media goes to Cloudinary via signed URLs, never through here. */
export const DEFAULT_MAX_BODY_BYTES = 64 * 1024;

function invalid(fields: Record<string, string>): ApiError {
  return new ApiError("validation_failed", { details: { fields } });
}

/**
 * Reads the body stream with a running byte count and stops as soon as it passes `maxBytes`, so
 * a chunked request (no Content-Length) can never make the worker buffer more than the limit.
 */
async function readCapped(req: Request, maxBytes: number): Promise<Uint8Array> {
  if (req.body === null) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ApiError("payload_too_large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Reads the raw body text once and caches it on the context (idempotency hashes the same text). */
export async function readBodyText(ctx: RequestContext, maxBytes = DEFAULT_MAX_BODY_BYTES): Promise<string> {
  if (ctx.bodyText !== undefined) return ctx.bodyText;
  const declared = Number(ctx.req.headers.get("Content-Length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError("payload_too_large");
  const bytes = await readCapped(ctx.req, maxBytes);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw invalid({ "": "Request body must be UTF-8 JSON." });
  }
  ctx.bodyText = text;
  return text;
}

const NUL_MESSAGE = "Text must not contain control characters.";

/**
 * Finds the first string or object key containing U+0000 and returns its path (dotted, as
 * toFieldErrors builds it; the parent's path for a key), or null. Iterative, so a deeply nested
 * body cannot overflow the stack.
 */
function findNul(root: unknown): string | null {
  const stack: Array<{ value: unknown; path: string[] }> = [{ value: root, path: [] }];
  while (stack.length > 0) {
    const { value, path } = stack.pop()!;
    if (typeof value === "string") {
      if (value.includes("\u0000")) return path.join(".");
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => stack.push({ value: item, path: [...path, String(index)] }));
    } else if (typeof value === "object" && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        // A bad key is reported at its parent: the key itself is client text and is not echoed.
        if (key.includes("\u0000")) return path.join(".");
        stack.push({ value: item, path: [...path, key] });
      }
    }
  }
  return null;
}

/** Parses the body as JSON (`undefined` for an empty body). Rejects any U+0000 in strings or keys. */
export async function readJson(ctx: RequestContext, maxBytes = DEFAULT_MAX_BODY_BYTES): Promise<unknown> {
  const text = await readBodyText(ctx, maxBytes);
  if (text.trim() === "") return undefined;
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    throw invalid({ "": "Request body must be valid JSON." });
  }
  const nulPath = findNul(json);
  if (nulPath !== null) throw invalid({ [nulPath]: NUL_MESSAGE });
  return json;
}

/** Validates a value against a schema; throws 422 `validation_failed` with field errors. */
export function validate<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw invalid(toFieldErrors(result.error));
  return result.data;
}

/** Reads, parses and validates the JSON body. An empty body is validated as `{}`. */
export async function parseBody<S extends z.ZodType>(
  ctx: RequestContext,
  schema: S,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<z.output<S>> {
  const json = await readJson(ctx, maxBytes);
  return validate(schema, json === undefined ? {} : json);
}

/**
 * Validates the query string. Each key maps to its first value; repeated keys are not
 * supported (no endpoint uses them). Use z.coerce or string schemas for numbers and flags.
 */
export function parseQuery<S extends z.ZodType>(ctx: RequestContext, schema: S): z.output<S> {
  // A Map, then fromEntries: a key called "__proto__" can't touch the prototype.
  const query = new Map<string, string>();
  for (const [key, value] of ctx.url.searchParams) {
    if (!query.has(key)) query.set(key, value);
  }
  const nulPath = findNul(Object.fromEntries(query));
  if (nulPath !== null) throw invalid({ [nulPath]: NUL_MESSAGE });
  return validate(schema, Object.fromEntries(query));
}
