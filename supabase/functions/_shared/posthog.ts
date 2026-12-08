// PostHog EU person deletion (Stage F decision E; D57/D59; data-retention runbook).
//
// ONLY `cron-dispatch` may import this module (job `account_delete_finalise`, after the 7-day
// grace period, driven by `svc_pending_analytics_deletions` / `svc_confirm_analytics_deletion`).
// ESLint enforces that (packages/config/eslint.config.mjs). Nothing else talks to PostHog from
// the server: analytics capture happens in the apps, after consent, with `analytics_id`.
//
// - People are identified in PostHog by `analytics_id` (never the user id, CLAUDE.md rule 3), so
//   deletion is by distinct id: `POST {EU host}/api/projects/{id}/persons/bulk_delete/` with
//   `distinct_ids`, also deleting the person's events and recordings. Up to 1000 ids per call.
// - Credentials: POSTHOG_PERSONAL_API_KEY (scope `person:write`) and POSTHOG_PROJECT_ID
//   (env.ts, fail closed). Host: POSTHOG_EU_API_HOST, never the US cloud.
// - Result: PostHog answers 202 and queues the deletion. "Not found" (no person with that
//   distinct id, e.g. the user never consented to analytics) counts as done: there is nothing
//   to delete. Failures throw a scrubbed ApiError, so the caller keeps the ledger row and
//   retries next run (the analytics_id stays in `private.analytics_deletions` until confirmed).

import { z } from "zod";
import { POSTHOG_EU_API_HOST, posthogPersonalApiKey, posthogProjectId } from "./env.ts";
import { ApiError } from "./errors.ts";

export const POSTHOG_BULK_DELETE_MAX = 1000;
const TIMEOUT_MS = 15_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BulkDeleteResponse = z.object({
  persons_found: z.number().int().nonnegative().optional(),
  persons_deleted: z.number().int().nonnegative().optional(),
  persons_queued_for_deletion: z.number().int().nonnegative().optional(),
});

export interface PosthogDeletionResult {
  /** Persons PostHog matched (0 = nothing to delete, which is still a success). */
  readonly personsFound: number;
}

/**
 * Deletes the PostHog persons (and their events and recordings) whose distinct id is one of
 * `analyticsIds` (UUIDs from `profiles.analytics_id`). Throws 503 `dependency_unavailable` when
 * PostHog is unreachable, rate limiting or failing, and 500 `internal_error` for a refused
 * request (bad key, wrong project), so a misconfiguration is visible rather than retried quietly.
 */
export async function deletePosthogPersons(analyticsIds: readonly string[]): Promise<PosthogDeletionResult> {
  if (analyticsIds.length === 0) return { personsFound: 0 };
  if (analyticsIds.length > POSTHOG_BULK_DELETE_MAX || !analyticsIds.every((id) => UUID.test(id))) {
    throw new ApiError("internal_error", { cause: "posthog analytics ids" });
  }
  const url = `${POSTHOG_EU_API_HOST}/api/projects/${posthogProjectId()}/persons/bulk_delete/`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${posthogPersonalApiKey()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        distinct_ids: analyticsIds.map((id) => id.toLowerCase()),
        delete_events: true,
        delete_recordings: true,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new ApiError("dependency_unavailable", { cause: error instanceof Error ? error.name : "fetch" });
  }
  if (response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    throw new ApiError("dependency_unavailable", { cause: `posthog http ${response.status}` });
  }
  if (response.status !== 200 && response.status !== 202) {
    await response.body?.cancel();
    throw new ApiError("internal_error", { cause: `posthog http ${response.status}` });
  }
  const parsed = BulkDeleteResponse.safeParse(await response.json().catch(() => ({})));
  return { personsFound: parsed.success ? (parsed.data.persons_found ?? 0) : 0 };
}

/** Single-person convenience wrapper around deletePosthogPersons(). */
export function deletePosthogPerson(analyticsId: string): Promise<PosthogDeletionResult> {
  return deletePosthogPersons([analyticsId]);
}
