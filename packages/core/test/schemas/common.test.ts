import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AdminPageRequest,
  PageRequest,
  ValidationFailedDetails,
  page,
  toFieldErrors,
} from "../../src/schemas/common.ts";
import { ProfileBootstrapReq } from "../../src/schemas/auth.ts";

describe("PageRequest (Part 1 §1.7)", () => {
  it("defaults limit to 30 and allows 1–30", () => {
    expect(PageRequest.parse({})).toEqual({ limit: 30 });
    expect(PageRequest.parse({ limit: 1, cursor: "abc" })).toEqual({ limit: 1, cursor: "abc" });
    expect(PageRequest.safeParse({ limit: 30 }).success).toBe(true);
  });

  it("rejects out-of-range limits and long cursors", () => {
    expect(PageRequest.safeParse({ limit: 0 }).success).toBe(false);
    expect(PageRequest.safeParse({ limit: 31 }).success).toBe(false);
    expect(PageRequest.safeParse({ limit: 2.5 }).success).toBe(false);
    expect(PageRequest.safeParse({ cursor: "x".repeat(512) }).success).toBe(true);
    expect(PageRequest.safeParse({ cursor: "x".repeat(513) }).success).toBe(false);
  });

  it("admin tables may ask for up to 100", () => {
    expect(AdminPageRequest.parse({})).toEqual({ limit: 30 });
    expect(AdminPageRequest.safeParse({ limit: 100 }).success).toBe(true);
    expect(AdminPageRequest.safeParse({ limit: 101 }).success).toBe(false);
  });
});

describe("page()", () => {
  const Page = page(z.object({ id: z.string() }));
  it("wraps items with a nullable next_cursor", () => {
    expect(Page.parse({ items: [{ id: "a" }], next_cursor: null })).toEqual({
      items: [{ id: "a" }],
      next_cursor: null,
    });
    expect(Page.safeParse({ items: [{ id: 1 }], next_cursor: null }).success).toBe(false);
    expect(Page.safeParse({ items: [] }).success).toBe(false);
  });
});

describe("toFieldErrors (Part 1 §1.9)", () => {
  it("maps dot-joined paths to the first message", () => {
    const result = ProfileBootstrapReq.safeParse({ first_name: "", consents: { terms_version: 1 } });
    expect(result.success).toBe(false);
    if (result.success) return;
    const fields = toFieldErrors(result.error);
    expect(Object.keys(fields)).toEqual(
      expect.arrayContaining([
        "first_name",
        "last_name",
        "date_of_birth",
        "consents.terms_version",
        "installation_hash",
      ]),
    );
    expect(typeof fields["first_name"]).toBe("string");
    expect(ValidationFailedDetails.safeParse({ fields }).success).toBe(true);
  });

  it("uses array indices and the empty string for root issues", () => {
    const arr = z.array(z.uuid()).safeParse(["x"]);
    expect(arr.success).toBe(false);
    if (!arr.success) expect(Object.keys(toFieldErrors(arr.error))).toEqual(["0"]);
    const root = z.object({}).safeParse("nope");
    expect(root.success).toBe(false);
    if (!root.success) expect(Object.keys(toFieldErrors(root.error))).toEqual([""]);
  });

  it("keeps only the first message per path", () => {
    const schema = z.string().min(5).regex(/^\d+$/);
    const result = schema.safeParse("ab");
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.issues.length).toBe(2);
    expect(toFieldErrors(result.error)).toEqual({ "": result.error.issues[0]?.message });
  });

  it("cannot be tricked by a __proto__ field", () => {
    const error = new z.ZodError([
      { code: "custom", path: ["__proto__"], message: "Bad", input: 1 },
      { code: "custom", path: ["constructor"], message: "Also bad", input: 1 },
    ]);
    const fields = toFieldErrors(error);
    expect(Object.getPrototypeOf(fields)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(fields, "__proto__")?.value).toBe("Bad");
    expect(Object.hasOwn(fields, "constructor")).toBe(true);
  });
});
