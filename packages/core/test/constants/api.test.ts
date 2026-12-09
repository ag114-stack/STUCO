import { describe, expect, it } from "vitest";

import {
  API_VERSION,
  API_VERSION_PATTERN,
  HEADERS,
  IDEMPOTENCY_IN_FLIGHT_WAIT_MS,
  IDEMPOTENCY_IN_PROGRESS_RETRY_DELAYS_MS,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  IDEMPOTENCY_KEY_MIN_LENGTH,
  IDEMPOTENCY_REPLAY_WINDOW_MS,
  IDEMPOTENCY_STALE_CLAIM_SECONDS,
  INSTALLATION_HEADER_FUNCTIONS,
  INSTALLATION_HEADER_OPTIONAL_FUNCTIONS,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  STILL_WORKING_MESSAGE,
  type ApiResponse,
  isApiError,
  isInProgressConflict,
  isValidIdempotencyKey,
} from "../../src/constants/index.ts";
import { readMigrations, readRepoFile } from "./sources.ts";

describe("API constants (API Part 1 §1.3–1.7)", () => {
  it("spells the headers as §1.3 does", () => {
    expect(HEADERS).toMatchObject({
      authorization: "Authorization",
      apiKey: "apikey",
      requestId: "X-Request-Id",
      idempotencyKey: "Idempotency-Key",
      client: "X-Stuco-Client",
      apiVersion: "X-Stuco-Api",
      installation: "X-Stuco-Installation",
    });
  });

  it("pins the version and limits", () => {
    expect(API_VERSION).toBe("2026-05");
    expect(API_VERSION_PATTERN.test(API_VERSION)).toBe(true);
    expect(API_VERSION_PATTERN.test("2026-13")).toBe(false);
    expect([IDEMPOTENCY_KEY_MIN_LENGTH, IDEMPOTENCY_KEY_MAX_LENGTH]).toEqual([16, 128]);
    expect(IDEMPOTENCY_REPLAY_WINDOW_MS).toBe(48 * 3600 * 1000);
    expect([PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX]).toEqual([30, 30]);
  });

  it("validates idempotency key length", () => {
    expect(isValidIdempotencyKey("3f2b8c1e-6a4d-4e2f-9b7a-1c2d3e4f5a6b")).toBe(true);
    expect(isValidIdempotencyKey("a".repeat(15))).toBe(false);
    expect(isValidIdempotencyKey("a".repeat(16))).toBe(true);
    expect(isValidIdempotencyKey("a".repeat(128))).toBe(true);
    expect(isValidIdempotencyKey("a".repeat(129))).toBe(false);
    expect(isValidIdempotencyKey(undefined)).toBe(false);
  });

  it("tells the two envelopes apart", () => {
    const ok: ApiResponse<{ id: string }> = {
      data: { id: "x" },
      meta: { request_id: "r", server_time: "2027-09-20T11:02:07.412Z", replayed: true },
    };
    const err: ApiResponse<{ id: string }> = {
      error: { code: "sold_out", message: "All gone", request_id: "r", retry_after: null },
    };
    expect(isApiError(ok)).toBe(false);
    expect(isApiError(err)).toBe(true);
  });

  it("pins the idempotency waits (§1.6, D75)", () => {
    expect(IDEMPOTENCY_IN_FLIGHT_WAIT_MS).toBe(8000);
    expect(IDEMPOTENCY_IN_PROGRESS_RETRY_DELAYS_MS).toEqual([1000, 2000, 4000]);
    expect(STILL_WORKING_MESSAGE).toBe("Still working, check back in a moment.");
    const section = readRepoFile("docs/api/edge-functions-part-1.md");
    const idem = section.slice(section.indexOf("### 1.6 Idempotency"), section.indexOf("### 1.7"));
    expect(idem).toContain("8 s");
    expect(idem).toContain("1 s, 2 s and 4 s");
  });

  it("matches the stale-claim interval in svc_idempotency_claim (0021)", () => {
    const sql = readMigrations()
      .filter((m) => m.sql.includes("function public.svc_idempotency_claim("))
      .at(-1)?.sql;
    expect(sql).toBeDefined();
    const body = (sql ?? "").slice((sql ?? "").indexOf("function public.svc_idempotency_claim("));
    const minutes =
      /status_code is null and ik\.created_at < pg_catalog\.now\(\) - interval '(\d+) minutes'/.exec(
        body,
      )?.[1];
    expect(Number(minutes) * 60).toBe(IDEMPOTENCY_STALE_CLAIM_SECONDS);
  });

  it("recognises the in-progress conflict only", () => {
    expect(isInProgressConflict({ code: "idempotency_conflict", details: { in_progress: true } })).toBe(true);
    expect(isInProgressConflict({ code: "idempotency_conflict", details: { in_progress: "true" } })).toBe(
      false,
    );
    expect(isInProgressConflict({ code: "idempotency_conflict" })).toBe(false);
    expect(isInProgressConflict({ code: "idempotency_conflict", details: null })).toBe(false);
    expect(isInProgressConflict({ code: "conflict", details: { in_progress: true } })).toBe(false);
  });

  it("keeps waitlist-join optional, not required, for X-Stuco-Installation (R26)", () => {
    expect(INSTALLATION_HEADER_OPTIONAL_FUNCTIONS).toEqual(["waitlist-join"]);
    expect((INSTALLATION_HEADER_FUNCTIONS as readonly string[]).includes("waitlist-join")).toBe(false);
    const md = readRepoFile("docs/api/edge-functions-part-1.md");
    expect(md).toMatch(/\| `X-Stuco-Installation` \|[^\n]*guest endpoints \(`waitlist-join`\)/);
  });
});
