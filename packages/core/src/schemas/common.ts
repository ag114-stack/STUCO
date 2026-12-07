import { z } from "zod";

/**
 * Pagination and validation helpers (API Part 1 §1.7 and §1.9).
 */

/** Part 1 §1.7: cursor paging. Default and maximum page size 30 (INF-11). */
export const PageRequest = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.number().int().min(1).max(30).default(30),
});
export type PageRequest = z.infer<typeof PageRequest>;

/** Part 1 §1.7: "Admin tables may ask for up to 100". Default stays 30. */
export const AdminPageRequest = PageRequest.extend({
  limit: z.number().int().min(1).max(100).default(30),
});
export type AdminPageRequest = z.infer<typeof AdminPageRequest>;

/**
 * Part 1 §1.7: a page of items. `next_cursor: null` means the last page. The cursor is
 * opaque: clients must not parse it.
 */
export const page = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), next_cursor: z.string().nullable() });

/**
 * Part 1 §1.9: field errors for a 422 `validation_failed` response, as
 * `details.fields: { path: message }`.
 *
 * Paths are dot-joined (`consents.terms_version`, `p_branch_ids.3`). Issues on the root
 * value use the empty string as their path. Only the first message per path is kept, so the
 * form shows one message per field. Messages never include the submitted value (zod's
 * default messages don't), so the result is safe to log (CLAUDE.md §3: no PII).
 */
export function toFieldErrors(error: z.ZodError): Record<string, string> {
  // A Map, then fromEntries: a field called "__proto__" or "constructor" can't touch the prototype.
  const fields = new Map<string, string>();
  for (const issue of error.issues) {
    const path = issue.path.map((segment) => String(segment)).join(".");
    if (!fields.has(path)) fields.set(path, issue.message);
  }
  return Object.fromEntries(fields);
}

/** Part 1 §1.5 / §1.9: the `details` object of a `validation_failed` error. */
export const ValidationFailedDetails = z.object({
  fields: z.record(z.string(), z.string()),
});
export type ValidationFailedDetails = z.infer<typeof ValidationFailedDetails>;
