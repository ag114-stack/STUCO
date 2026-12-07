import { describe, expect, it } from "vitest";

import {
  API_VERSION,
  API_VERSION_PATTERN,
  HEADERS,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  IDEMPOTENCY_KEY_MIN_LENGTH,
  IDEMPOTENCY_REPLAY_WINDOW_MS,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  type ApiResponse,
  isApiError,
  isValidIdempotencyKey,
} from "../../src/constants/index.ts";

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
});
