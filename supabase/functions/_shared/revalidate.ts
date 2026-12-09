// Public web page revalidation (API Appendix A2 `revalidate-web`; Part 3 §11.0 "Revalidation";
// integration ruling R16, correction ACO-C6).
//
//   const tags = await rpc(serviceClient(ctx), "svc_revalidate_tags", { p_entity: "business", p_id });
//   await revalidateTags(ctx, tags);   // never throws; true when Next.js accepted the tags
//
// Edge Functions call this module directly after a public change (no function-to-function
// hop); the `revalidate-web` function is the same call behind the shared secret for any other
// internal caller.
//
// - POSTs `{ tags }` to `${WEB_URL}/api/revalidate` with the `x-revalidate-secret` header
//   (REVALIDATE_SECRET, at least 32 characters), 5 s timeout. The Next.js route runs
//   `revalidateTag` for each tag and answers 200.
// - Only Appendix A2 tags are sent (`offer:{uuid}`, `branch:{uuid}`, `business:{slug}`,
//   `city:{slug}`); anything else is dropped, duplicates are removed, at most 50 are sent.
// - Never fails the caller (Appendix A2 "Failure"): a failed call is reported to Sentry as the
//   bare issue code `revalidate_failed` (no tags, no URL) and retried ONCE after 30 s in the
//   background (EdgeRuntime.waitUntil when the runtime has it). Public pages still refresh
//   within 5 minutes through ISR. A missing secret or web URL returns false at once (also
//   reported), with no retry.
// - Tags, the URL and the secret are never logged.

import { REVALIDATE_MAX_TAGS, REVALIDATE_TAG_PATTERN } from "@stuco/core/schemas/admin.ts";
import type { RequestContext } from "./context.ts";
import { revalidateSecret, webUrl } from "./env.ts";
import { captureIssue } from "./sentry.ts";

export { REVALIDATE_MAX_TAGS };

/** Delay before the single retry (Appendix A2 "retried once after 30 s"). */
export const REVALIDATE_RETRY_DELAY_MS = 30_000;
/** Per-call timeout. */
export const REVALIDATE_TIMEOUT_MS = 5_000;
/** The Next.js route handler path (web stage contract). */
export const REVALIDATE_PATH = "/api/revalidate";
/** Header carrying REVALIDATE_SECRET, both into `revalidate-web` and out to Next.js. */
export const REVALIDATE_SECRET_HEADER = "x-revalidate-secret";

interface RevalidateHooks {
  /** Receives the background retry promise (default: EdgeRuntime.waitUntil when present). */
  readonly schedule?: (promise: Promise<unknown>) => void;
  /** Waits before the retry (default: setTimeout). */
  readonly sleep?: (ms: number) => Promise<void>;
}

let hooks: RevalidateHooks | null = null;

/** Test hook: replace the background scheduler and the retry delay (null restores both). */
export function setRevalidateHooksForTests(value: RevalidateHooks | null): void {
  hooks = value;
}

type WaitUntil = (promise: Promise<unknown>) => void;

function scheduler(): WaitUntil | null {
  if (hooks?.schedule !== undefined) return hooks.schedule;
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: unknown } }).EdgeRuntime;
  return typeof runtime?.waitUntil === "function" ? (runtime.waitUntil.bind(runtime) as WaitUntil) : null;
}

function sleep(ms: number): Promise<void> {
  if (hooks?.sleep !== undefined) return hooks.sleep(ms);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Valid Appendix A2 tags only, de-duplicated, in order, at most 50. */
export function cleanTags(tags: readonly unknown[]): string[] {
  const out = new Set<string>();
  for (const tag of tags) {
    if (out.size >= REVALIDATE_MAX_TAGS) break;
    if (typeof tag === "string" && tag.length <= 120 && REVALIDATE_TAG_PATTERN.test(tag)) out.add(tag);
  }
  return [...out];
}

async function post(url: string, secret: string, tags: readonly string[]): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", [REVALIDATE_SECRET_HEADER]: secret },
      body: JSON.stringify({ tags }),
      signal: AbortSignal.timeout(REVALIDATE_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Asks the web app to revalidate `tags`. Returns true when Next.js accepted them, false
 * otherwise (nothing valid to send, configuration missing, or the call failed; a failed call
 * gets one background retry after 30 s). Never throws.
 */
export async function revalidateTags(ctx: RequestContext, tags: readonly unknown[]): Promise<boolean> {
  try {
    const clean = cleanTags(tags);
    if (clean.length === 0) return false;
    let url: string;
    let secret: string;
    try {
      url = `${webUrl()}${REVALIDATE_PATH}`;
      secret = revalidateSecret();
    } catch {
      captureIssue(ctx, "revalidate_failed");
      return false;
    }
    if (await post(url, secret, clean)) return true;
    captureIssue(ctx, "revalidate_failed");
    const schedule = scheduler();
    if (schedule !== null) {
      const retry = (async () => {
        await sleep(REVALIDATE_RETRY_DELAY_MS);
        if (!(await post(url, secret, clean))) captureIssue(ctx, "revalidate_failed");
      })().catch(() => {});
      schedule(retry);
    }
    return false;
  } catch {
    return false;
  }
}
