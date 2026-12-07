import { describe, expect, it } from "vitest";

import {
  ERROR_CATALOGUE,
  ERROR_CODES,
  HTTP_ERROR_STATUSES,
  NON_ERROR_CATALOGUE_CODES,
  SQL_ERROR_ALIASES,
  type ErrorCode,
  type ErrorDefinition,
  errorDefinition,
  formatMessage,
  fromPostgrestError,
  httpStatusFor,
  isErrorCode,
  normaliseErrorCode,
  toApiCode,
  toErrorEnvelope,
} from "../../src/constants/index.ts";
import { partOneErrorRows, quoted, sqlRaisedCodes } from "./sources.ts";

const def = (code: string): ErrorDefinition => ERROR_CATALOGUE[code as ErrorCode];

describe("error catalogue integrity", () => {
  it("uses snake_case codes, allowed HTTP statuses and cites a source", () => {
    for (const code of ERROR_CODES) {
      const entry = def(code);
      expect(code, code).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
      expect(HTTP_ERROR_STATUSES, code).toContain(entry.http);
      expect(entry.source.length, code).toBeGreaterThan(0);
    }
  });

  it("has no default message for silent, developer and configured codes", () => {
    for (const code of ERROR_CODES) {
      const entry = def(code);
      if (entry.presentation !== undefined && entry.presentation !== "hidden") {
        expect(entry.message, code).toBeNull();
      }
    }
  });

  it("keeps §2 statuses (spot checks)", () => {
    const expected: Record<string, number> = {
      unauthenticated: 401,
      forbidden: 403,
      not_found: 404,
      conflict: 409,
      version_conflict: 409,
      idempotency_key_required: 400,
      rate_limited: 429,
      upgrade_required: 426,
      maintenance: 503,
      internal_error: 500,
      install_signup_limit: 429,
      too_many_attempts: 429,
      email_in_use: 409,
      device_revoked: 403,
      not_allowed: 403,
      sold_out: 422,
      slug_reserved: 409,
      invite_invalid: 404,
      invite_expired: 422,
      business_inactive: 403,
      places_unavailable: 503,
      fp_already: 409,
      stripe_error: 502,
      webhook_signature_invalid: 400,
      move_conflict: 409,
      partner_code_taken: 409,
      location_stale: 422,
    };
    for (const [code, http] of Object.entries(expected)) expect(def(code).http, code).toBe(http);
  });

  it("matches every code and HTTP status in API Part 1 §2", () => {
    const rows = partOneErrorRows();
    expect(rows.length).toBeGreaterThan(80);
    for (const row of rows) {
      const statuses = row.http.split("/").map((s) => s.trim());
      row.codes.forEach((code, i) => {
        if (Object.hasOwn(NON_ERROR_CATALOGUE_CODES, code)) return;
        expect(isErrorCode(code), `§${row.section} ${code}`).toBe(true);
        const status = Number(statuses.length > 1 ? statuses[i] : statuses[0]);
        expect(def(code).http, `§${row.section} ${code}`).toBe(status);
      });
    }
  });

  it("matches the §2 copy verbatim", () => {
    for (const row of partOneErrorRows()) {
      for (const code of row.codes) {
        if (!isErrorCode(code)) continue;
        const entry = def(code);
        const where = `§${row.section} ${code}`;
        const [first = "", second = ""] = row.cells;
        if (row.section === "2.4") {
          expect(entry.staff ?? null, where).toBe(quoted(first)[0] ?? null);
          expect(entry.student ?? null, where).toBe(quoted(second)[0] ?? null);
        } else if (row.section === "2.5") {
          expect(entry.student ?? null, where).toBe(quoted(first)[0] ?? null);
          expect(entry.staff ?? null, where).toBe(quoted(second)[0] ?? null);
        } else if (row.section === "2.6") {
          const student = first.match(/Student: "([^"]+)"/)?.[1];
          const staff = first.match(/Staff: "([^"]+)"/)?.[1];
          if (student !== undefined) expect(entry.student, where).toBe(student);
          if (staff !== undefined) expect(entry.staff, where).toBe(staff);
          if (student === undefined && staff === undefined) {
            expect(entry.message, where).toBe(quoted(first)[0] ?? null);
          }
        } else {
          expect(entry.message, where).toBe(quoted(first)[0] ?? null);
        }
      }
    }
  });
});

describe("SQL drift", () => {
  const raised = sqlRaisedCodes();

  it("finds the SQL error codes, including dynamic and raw raises", () => {
    for (const code of [
      "sold_out",
      "not_started",
      "age_restricted",
      "outside_valid_times",
      "already_used",
      "cooldown",
      "population_locked",
      "last_owner",
      "slug_reserved",
    ]) {
      expect(raised.has(code), code).toBe(true);
    }
    expect(raised.size).toBeGreaterThan(90);
  });

  it("catalogues every code raised in supabase/migrations (directly or via an alias)", () => {
    const missing = [...raised.keys()].filter(
      (code) => !isErrorCode(code) && !Object.hasOwn(SQL_ERROR_ALIASES, code),
    );
    expect(missing, `uncatalogued SQL codes: ${missing.join(", ")}`).toEqual([]);
  });

  it("only aliases codes that SQL actually raises, to codes that exist", () => {
    for (const [sqlCode, apiCode] of Object.entries(SQL_ERROR_ALIASES)) {
      expect(raised.has(sqlCode), sqlCode).toBe(true);
      expect(isErrorCode(apiCode), apiCode).toBe(true);
      expect(isErrorCode(sqlCode), `${sqlCode} must not also be a catalogue code`).toBe(false);
    }
  });
});

describe("toApiCode / normaliseErrorCode", () => {
  it("applies aliases and leaves other codes alone", () => {
    expect(toApiCode("under_age")).toBe("under_minimum_age");
    expect(toApiCode("code_taken")).toBe("partner_code_taken");
    expect(toApiCode("already_founding_partner")).toBe("fp_already");
    expect(toApiCode("invalid_partner_code")).toBe("partner_code_invalid");
    expect(toApiCode("device_signup_limit")).toBe("install_signup_limit");
    expect(toApiCode("sold_out")).toBe("sold_out");
    expect(toApiCode("whatever")).toBe("whatever");
  });

  it("treats unknown codes as internal_error (§1.4)", () => {
    expect(normaliseErrorCode("brand_new_code")).toBe("internal_error");
    expect(normaliseErrorCode("toString")).toBe("internal_error");
    expect(normaliseErrorCode("under_age")).toBe("under_minimum_age");
    expect(httpStatusFor("nope")).toBe(500);
    expect(httpStatusFor("device_signup_limit")).toBe(429);
    expect(errorDefinition("cooldown").group).toBe("redemption");
  });
});

describe("fromPostgrestError (§1.5)", () => {
  it("maps P0001 to the code with parsed details", () => {
    expect(
      fromPostgrestError({
        code: "P0001",
        message: "too_many_stamps",
        details: '{"max": 3}',
        hint: null,
      }),
    ).toEqual({ code: "too_many_stamps", http: 422, details: { max: 3 } });
  });

  it("omits details when private.fail sent '' or the raise had none", () => {
    expect(fromPostgrestError({ code: "P0001", message: "sold_out", details: "" })).toEqual({
      code: "sold_out",
      http: 422,
    });
    expect(fromPostgrestError({ code: "P0001", message: "last_owner", details: null, hint: "x" })).toEqual({
      code: "last_owner",
      http: 422,
    });
  });

  it("drops details that are not a JSON object", () => {
    expect(fromPostgrestError({ code: "P0001", message: "sold_out", details: "[1]" })).toEqual({
      code: "sold_out",
      http: 422,
    });
    expect(fromPostgrestError({ code: "P0001", message: "sold_out", details: "{oops" })).toEqual({
      code: "sold_out",
      http: 422,
    });
  });

  it("uses the §2 status, not 422, for catalogued codes", () => {
    expect(fromPostgrestError({ code: "P0001", message: "not_found" }).http).toBe(404);
    expect(fromPostgrestError({ code: "P0001", message: "too_many_attempts" }).http).toBe(429);
    expect(fromPostgrestError({ code: "P0001", message: "not_allowed" }).http).toBe(403);
  });

  it("applies SQL aliases", () => {
    expect(fromPostgrestError({ code: "P0001", message: "device_signup_limit" })).toEqual({
      code: "install_signup_limit",
      http: 429,
    });
    expect(
      fromPostgrestError({
        code: "P0001",
        message: "age_confirmation_required",
        details: '{"min_age": 18}',
      }),
    ).toEqual({ code: "age_confirmation_required", http: 422, details: { min_age: 18 } });
  });

  it("hides raw P0001 messages that are not codes", () => {
    expect(
      fromPostgrestError({
        code: "P0001",
        message: "Vault secrets edge_base_url / cron_shared_secret are missing",
        details: '{"secret": "x"}',
      }),
    ).toEqual({ code: "internal_error", http: 500 });
  });

  it("maps 42501, 23505 and 23514", () => {
    expect(
      fromPostgrestError({ code: "42501", message: 'Column "tier" can only be changed by STUCO' }),
    ).toEqual({
      code: "forbidden",
      http: 403,
    });
    expect(
      fromPostgrestError({
        code: "23505",
        message: "duplicate key value violates unique constraint",
        details: "Key (email)=(someone@example.com) already exists.",
      }),
    ).toEqual({ code: "conflict", http: 409 });
    expect(fromPostgrestError({ code: "23514", message: "slug_reserved" })).toEqual({
      code: "slug_reserved",
      http: 409,
    });
    expect(fromPostgrestError({ code: "23514", message: 'new row violates check constraint "x"' })).toEqual({
      code: "validation_failed",
      http: 422,
    });
  });

  it("maps everything else to internal_error", () => {
    expect(fromPostgrestError({ code: "PGRST116", message: "JSON object requested" })).toEqual({
      code: "internal_error",
      http: 500,
    });
    expect(fromPostgrestError({})).toEqual({ code: "internal_error", http: 500 });
  });
});

describe("formatMessage", () => {
  it("picks audience copy and fills placeholders", () => {
    expect(formatMessage("cooldown", "student", { n: 4 })).toBe("Available again in 4 min");
    expect(formatMessage("cooldown", "staff", { n: 3 })).toBe("Available again in 3 min.");
    expect(formatMessage("too_many_stamps", "staff", { max: 3 })).toBe("Max 3 stamps per scan.");
    expect(formatMessage("fp_sold_out", "default", { city: "Bath" })).toBe(
      "All Founding Partner places in Bath are taken. You can start on Free.",
    );
    expect(
      formatMessage("outside_valid_times", "staff", { days: "Mon–Thu", from: "14:00", to: "17:00" }),
    ).toBe("Valid Mon–Thu 14:00–17:00.");
  });

  it("leaves unfilled placeholders visible", () => {
    expect(formatMessage("too_far", "student")).toBe("You need to be at {branch} to redeem.");
  });

  it("falls back to the default message, then to internal_error", () => {
    expect(formatMessage("qr_invalid", "student")).toBe("That's not a STUCO code.");
    expect(formatMessage("rate_limited", "staff")).toBe("Too many attempts. Try again in a minute.");
    expect(formatMessage("invite_used")).toBe("Something went wrong. Please try again.");
    expect(formatMessage("unknown_thing", "student")).toBe("Something went wrong. Please try again.");
    expect(formatMessage("under_age")).toBe("You need to be 16 or over to use STUCO.");
    expect(formatMessage("qr_expired", "student")).toBe("Code refreshed, show the new one.");
  });
});

describe("toErrorEnvelope", () => {
  it("builds the §1.5 error body", () => {
    expect(
      toErrorEnvelope("cooldown", {
        requestId: "req-1",
        audience: "student",
        params: { n: 4 },
        details: { available_again_at: "2027-09-20T11:06:00Z" },
      }),
    ).toEqual({
      status: 422,
      body: {
        error: {
          code: "cooldown",
          message: "Available again in 4 min",
          details: { available_again_at: "2027-09-20T11:06:00Z" },
          request_id: "req-1",
          retry_after: null,
        },
      },
    });
  });

  it("supports retry_after, message overrides and unknown codes", () => {
    const limited = toErrorEnvelope("rate_limited", { requestId: "r", retryAfter: 60 });
    expect(limited.status).toBe(429);
    expect(limited.body.error.retry_after).toBe(60);
    expect(limited.body.error).not.toHaveProperty("details");
    const maintenance = toErrorEnvelope("maintenance", { requestId: "r", message: "Back soon" });
    expect(maintenance).toMatchObject({ status: 503, body: { error: { message: "Back soon" } } });
    expect(toErrorEnvelope("mystery", { requestId: "r" }).body.error.code).toBe("internal_error");
  });
});
