// Recipient look-up for `notify` (API Part 3 §13.2 step 4: "Recipient active, not deleted").
//
// A queue row names its recipient by `auth.users.id` (`private.message_queue.recipient_id`).
// The address and account status are read fresh from the tables with the service client for
// each batch (never from the payload, except where noted in handler.ts):
//   - students:        `public.profiles` (login_email, status);
//   - owners/managers: `public.business_users` (email); preferred for a message that carries a
//                      business_id (a person can be both a student and a business user);
//   - anyone else (admins, partner users without a profile): the Auth admin API, read only.
// A recipient found nowhere has been deleted, so the message is held back.
//
// Failures: a profiles or business_users read error is batch-level and throws (handler.ts then
// puts every claimed row back). A failed Auth admin look-up for ONE recipient (anything but a
// 404) is per recipient: that id is listed in `lookupFailed` and only its messages are finished
// as `failed` (retried by SQL); the rest of the batch is still sent.
//
// Account status (0001 `account_status`): only `active` accounts receive everything. A few
// essential or legally required types still reach accounts that are not active, because they
// concern that very state (D05 deletion notices while `pending_deletion`, D38/D47 appeals and
// D58 privacy complaints for suspended or banned accounts). Everything else is held back as
// `recipient_inactive`. Recorded as an open question for the product owner.

import { z } from "zod";
import type { RequestContext } from "../_shared/context.ts";
import { serviceClient } from "../_shared/db.ts";
import { apiErrorFromPostgrest, ApiError } from "../_shared/errors.ts";

export interface Recipient {
  readonly id: string;
  /** Student login email, when the person has a profile. */
  readonly profileEmail: string | null;
  /** Business user email, when the person is an owner or manager. */
  readonly businessEmail: string | null;
  /** Email from Auth, only for people with neither of the above. */
  readonly authEmail: string | null;
  /** `profiles.status`, or null when the person has no profile. */
  readonly status: string | null;
}

/** Types that may still be sent to an account that is not `active`. */
const ALLOWED_WHEN_INACTIVE: Readonly<Record<string, ReadonlySet<string>>> = {
  pending_deletion: new Set([
    "account.deletion",
    "privacy_complaint.acknowledged",
    "privacy_complaint.outcome",
  ]),
  suspended: new Set([
    "account.deletion",
    "appeal.received",
    "appeal.decided",
    "privacy_complaint.acknowledged",
    "privacy_complaint.outcome",
  ]),
  banned: new Set([
    "appeal.received",
    "appeal.decided",
    "privacy_complaint.acknowledged",
    "privacy_complaint.outcome",
  ]),
};

/** True when a message of `typeKey` may be delivered to this recipient. */
export function recipientAllows(recipient: Recipient, typeKey: string): boolean {
  if (recipient.status === null || recipient.status === "active") return true;
  return ALLOWED_WHEN_INACTIVE[recipient.status]?.has(typeKey) === true;
}

/** The address for a recipient: the business address for business messages, else the profile's. */
export function recipientEmail(recipient: Recipient, businessId: string | null): string | null {
  if (businessId !== null) return recipient.businessEmail ?? recipient.profileEmail ?? recipient.authEmail;
  return recipient.profileEmail ?? recipient.businessEmail ?? recipient.authEmail;
}

const ProfileRow = z.object({ id: z.string(), login_email: z.string().nullable(), status: z.string() });
const BusinessUserRow = z.object({ user_id: z.string(), email: z.string().nullable() });

/** PostgREST `in` lists go in the URL, so ids are looked up in chunks. */
const CHUNK = 100;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

async function selectIn<S extends z.ZodType>(
  ctx: RequestContext,
  table: string,
  columns: string,
  idColumn: string,
  ids: readonly string[],
  row: S,
): Promise<z.output<S>[]> {
  const out: z.output<S>[] = [];
  for (const part of chunks(ids, CHUNK)) {
    const { data, error } = await serviceClient(ctx).from(table).select(columns).in(idColumn, part);
    if (error) throw apiErrorFromPostgrest(error);
    const parsed = z.array(row).safeParse(data);
    if (!parsed.success) throw new ApiError("internal_error", { cause: `${table} shape` });
    out.push(...parsed.data);
  }
  return out;
}

export interface LoadedRecipients {
  /** Recipients by lower-case id. Deleted users are absent. */
  readonly recipients: ReadonlyMap<string, Recipient>;
  /** Lower-case ids whose Auth look-up failed (not a 404): retry, never treat as deleted. */
  readonly lookupFailed: ReadonlySet<string>;
}

type AuthLookup =
  | { readonly kind: "found"; readonly user: { email?: string; banned_until?: string } }
  | { readonly kind: "deleted" }
  | { readonly kind: "error" };

/** Reads one user from the Auth admin API (read only). A 404 or no user means deleted. */
async function authLookup(ctx: RequestContext, id: string): Promise<AuthLookup> {
  try {
    const { data, error } = await serviceClient(ctx).auth.admin.getUserById(id);
    if (error)
      return (error as { status?: unknown }).status === 404 ? { kind: "deleted" } : { kind: "error" };
    return data.user === null ? { kind: "deleted" } : { kind: "found", user: data.user };
  } catch {
    return { kind: "error" };
  }
}

/** Loads every recipient of a batch. Missing ids are absent from the map (deleted users). */
export async function loadRecipients(ctx: RequestContext, ids: readonly string[]): Promise<LoadedRecipients> {
  const unique = [...new Set(ids.map((id) => id.toLowerCase()))];
  const lookupFailed = new Set<string>();
  if (unique.length === 0) return { recipients: new Map(), lookupFailed };
  const wanted = new Set(unique);
  // Rows are filtered again here, so a filter the client did not apply can never leak a row.
  const profiles = (
    await selectIn(ctx, "profiles", "id, login_email, status", "id", unique, ProfileRow)
  ).filter((r) => wanted.has(r.id.toLowerCase()));
  const businessUsers = (
    await selectIn(ctx, "business_users", "user_id, email", "user_id", unique, BusinessUserRow)
  ).filter((r) => wanted.has(r.user_id.toLowerCase()));

  const byProfile = new Map(profiles.map((r) => [r.id.toLowerCase(), r]));
  const byBusiness = new Map(businessUsers.map((r) => [r.user_id.toLowerCase(), r]));
  const result = new Map<string, Recipient>();
  for (const id of unique) {
    const profile = byProfile.get(id);
    const business = byBusiness.get(id);
    if (profile !== undefined || business !== undefined) {
      result.set(id, {
        id,
        profileEmail: profile?.login_email ?? null,
        businessEmail: business?.email ?? null,
        authEmail: null,
        status: profile?.status ?? null,
      });
      continue;
    }
    const auth = await authLookup(ctx, id);
    if (auth.kind === "error") {
      lookupFailed.add(id); // retried; never treated as deleted
      continue;
    }
    if (auth.kind === "deleted") continue;
    const user = auth.user;
    const banned = typeof user.banned_until === "string" && Date.parse(user.banned_until) > Date.now();
    result.set(id, {
      id,
      profileEmail: null,
      businessEmail: null,
      authEmail: user.email ?? null,
      status: banned ? "banned" : null,
    });
  }
  return { recipients: result, lookupFailed };
}
