import { describe, expect, it } from "vitest";

import {
  ISO_DATE_TIME_WITH_OFFSET,
  NORMALISE_MAX_DEPTH,
  isUtcZ,
  normaliseTimestamps,
  toUtcZ,
} from "../../src/time/index.ts";
import { time } from "../../src/index.ts";

describe("toUtcZ", () => {
  it("turns UTC offsets into Z", () => {
    for (const offset of ["+00:00", "+0000", "+00", "-00:00", "Z", "z"]) {
      expect(toUtcZ(`2027-09-20T11:02:07${offset}`), offset).toBe("2027-09-20T11:02:07Z");
    }
  });

  it("shifts other offsets, including day, month and year rollover", () => {
    expect(toUtcZ("2027-09-20T12:02:07+01:00")).toBe("2027-09-20T11:02:07Z");
    expect(toUtcZ("2027-09-20T06:00:00-05:30")).toBe("2027-09-20T11:30:00Z");
    expect(toUtcZ("2027-01-01T00:30:00+01:00")).toBe("2026-12-31T23:30:00Z");
    expect(toUtcZ("2027-02-28T23:00:00-02:00")).toBe("2027-03-01T01:00:00Z");
    expect(toUtcZ("2027-09-20T12:02:07+0100")).toBe("2027-09-20T11:02:07Z");
    expect(toUtcZ("2027-09-20T12:02:07+01")).toBe("2027-09-20T11:02:07Z");
  });

  it("keeps the fractional digits exactly (microseconds from Postgres)", () => {
    expect(toUtcZ("2027-09-20T12:02:07.412345+01:00")).toBe("2027-09-20T11:02:07.412345Z");
    expect(toUtcZ("2027-09-20T11:02:07.4+00:00")).toBe("2027-09-20T11:02:07.4Z");
    expect(toUtcZ("2027-09-20T11:02:07.123456789+00:00")).toBe("2027-09-20T11:02:07.123456789Z");
  });

  it("adds seconds when absent", () => {
    expect(toUtcZ("2027-09-20T11:02+00:00")).toBe("2027-09-20T11:02:00Z");
    expect(toUtcZ("2027-09-20T11:02Z")).toBe("2027-09-20T11:02:00Z");
  });

  it("handles leap days", () => {
    expect(toUtcZ("2028-02-29T10:00:00+00:00")).toBe("2028-02-29T10:00:00Z");
    expect(toUtcZ("2027-02-29T10:00:00+00:00")).toBe("2027-02-29T10:00:00+00:00");
  });

  it("returns anything else unchanged", () => {
    for (const value of [
      "2027-09-20",
      "14:00",
      "hello 2027-09-20T11:00:00Z",
      "2027-09-20 11:00:00+00",
      "2027-13-01T00:00:00Z",
      "2027-02-31T00:00:00Z",
      "2027-09-20T25:00:00Z",
      "2027-09-20T11:60:00Z",
      "2027-09-20T11:00:61Z",
      "2027-09-20T11:00:00+24:00",
      "2027-09-20T11:00:00+01:60",
      "infinity",
      "",
    ]) {
      expect(toUtcZ(value), value).toBe(value);
    }
  });

  it("is idempotent", () => {
    for (const value of ["2027-09-20T12:02:07.412345+01:00", "2027-01-01T00:30:00+01:00", "x"]) {
      expect(toUtcZ(toUtcZ(value))).toBe(toUtcZ(value));
    }
  });

  it("exposes the matcher", () => {
    expect(ISO_DATE_TIME_WITH_OFFSET.test("2027-09-20T11:02:07Z")).toBe(true);
    expect(ISO_DATE_TIME_WITH_OFFSET.test("2027-09-20T11:02:07")).toBe(false);
  });
});

describe("isUtcZ", () => {
  it("recognises the Z form only", () => {
    expect(isUtcZ("2027-09-20T11:02:07Z")).toBe(true);
    expect(isUtcZ("2027-09-20T11:02:07.412345Z")).toBe(true);
    expect(isUtcZ("2027-09-20T11:02:07+00:00")).toBe(false);
    expect(isUtcZ("2027-09-20T11:02Z")).toBe(false);
  });
});

describe("normaliseTimestamps", () => {
  it("normalises nested objects and arrays without touching keys or other values", () => {
    const input = {
      at: "2027-09-20T11:02:07.412345+00:00",
      "2027-09-20T11:02:07+00:00": "key unchanged",
      nested: { list: ["2027-01-01T00:30:00+01:00", 3, null, true], date: "2027-09-20" },
      count: 2,
    };
    expect(normaliseTimestamps(input)).toEqual({
      at: "2027-09-20T11:02:07.412345Z",
      "2027-09-20T11:02:07+00:00": "key unchanged",
      nested: { list: ["2026-12-31T23:30:00Z", 3, null, true], date: "2027-09-20" },
      count: 2,
    });
  });

  it("never mutates the input", () => {
    const input = { at: "2027-09-20T12:00:00+01:00", list: ["2027-09-20T12:00:00+01:00"] };
    const copy = structuredClone(input);
    normaliseTimestamps(input);
    expect(input).toEqual(copy);
  });

  it("normalises a top-level string and leaves non-plain objects alone", () => {
    expect(normaliseTimestamps("2027-09-20T12:00:00+01:00")).toBe("2027-09-20T11:00:00Z");
    const date = new Date(0);
    expect(normaliseTimestamps({ date }).date).toBe(date);
    expect(
      normaliseTimestamps(Object.assign(Object.create(null) as object, { a: "2027-09-20T11:00Z" })),
    ).toEqual({
      a: "2027-09-20T11:00:00Z",
    });
    expect(normaliseTimestamps(undefined)).toBeUndefined();
  });

  it("stops at the depth guard", () => {
    let deep: unknown = "2027-09-20T12:00:00+01:00";
    for (let i = 0; i < NORMALISE_MAX_DEPTH + 1; i += 1) deep = [deep];
    let out: unknown = normaliseTimestamps(deep);
    for (let i = 0; i < NORMALISE_MAX_DEPTH; i += 1) out = (out as unknown[])[0];
    expect(out).toEqual(["2027-09-20T12:00:00+01:00"]);
  });

  it("is exported from the root as time", () => {
    expect(time.toUtcZ("2027-09-20T12:00:00+01:00")).toBe("2027-09-20T11:00:00Z");
  });
});
