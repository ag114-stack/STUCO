// Request validation with zod schemas from @stuco/core/schemas (API Part 1 §1.9).
//
// - Unknown fields are stripped, not rejected (zod 4 objects strip by default), so newer apps
//   keep working against older servers.
// - Failure → 422 `validation_failed` with `details.fields: { path: message }` (§1.9), built
//   with core's toFieldErrors.
// - A body that is not JSON, or is too large, is also 422 `validation_failed` (root field "").
//   §1.5 lists 400 for "malformed request", but the §2.1 catalogue has no 400 code for it and
//   gives `validation_failed` HTTP 422; the catalogue wins here (open question recorded).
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
      throw invalid({ "": "Request body is too large." });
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
  if (Number.isFinite(declared) && declared > maxBytes) throw invalid({ "": "Request body is too large." });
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

/** Parses the body as JSON (`undefined` for an empty body). */
export async function readJson(ctx: RequestContext, maxBytes = DEFAULT_MAX_BODY_BYTES): Promise<unknown> {
  const text = await readBodyText(ctx, maxBytes);
  if (text.trim() === "") return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw invalid({ "": "Request body must be valid JSON." });
  }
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
  return validate(schema, Object.fromEntries(query));
}
