import { z } from "zod";
import { HttpUrl, IsoDateTime, Uuid } from "./shared.ts";

/**
 * Admin and internal Edge Function contracts built in Stage G (cluster admin-city-ops):
 * `admin-city-launch-date` (ADM-31, D28), `admin-restore` (ADM-07, Appendix A6),
 * `admin-user-signout` (ADM-24, backend sign-off 2026-12-09),
 * `admin-owner-recovery` (ADM-76, D66), `data-export` admin mode (INF-20, Part 1 §4.9,
 * Part 3 §11.4) and `revalidate-web` (Appendix A2).
 *
 * Reasons are free text written by staff: never log them or send them to Sentry or PostHog
 * (CLAUDE.md §3). Every limit, date window and role is re-checked in SQL; these schemas only
 * shape the request.
 */

/** A free-text admin reason (3–300 characters after trimming), as Appendix A6 `reason`. */
const AdminReason = z.string().trim().min(3).max(300);

// ---------- admin-city-launch-date (ADM-31, founder §2.10, Part 3 §10.3 / §11.6) ----------

/** Move a city's launch date. The date must be in the future (SQL re-checks: now < date ≤ now + 3 years). */
export const CityLaunchDateReq = z.object({
  city_id: Uuid,
  launch_at: IsoDateTime,
  reason: AdminReason,
});
export type CityLaunchDateReq = z.infer<typeof CityLaunchDateReq>;

const Count = z.number().int().min(0);

export const CityLaunchDateRes = z.object({
  city_id: Uuid,
  /** False when the date was already the requested one (a safe retry; failed Stripe moves are re-queued). */
  changed: z.boolean(),
  launch_at: IsoDateTime,
  previous_launch_at: IsoDateTime.nullable(),
  guarantee_deadline: IsoDateTime.nullable(),
  /** Founding Partner subscriptions whose Year 1 moved with the launch date. */
  subscriptions_shifted: Count,
  /** Stripe renewal schedules moved in this request; `pending` ones are retried by the hourly job. */
  schedules: z.object({ shifted: Count, failed: Count, skipped: Count, pending: Count }),
  /** D28 delayed-launch refund flags raised or cleared by this move (the refund tool itself is P1b). */
  refund_flags: z.object({ raised: Count, cleared: Count }),
  /** True when the public pages were told to refresh (failure never fails the request). */
  revalidated: z.boolean(),
});
export type CityLaunchDateRes = z.infer<typeof CityLaunchDateRes>;

// ---------- admin-restore (ADM-07, Appendix A6, Part 3 §11.2) ----------

/** Versioned content kinds (`content_versions.entity`). `event` needs the `events_tab` flag (P1b). */
export const ContentEntity = z.enum(["offer", "punch_card_template", "event", "business", "branch"]);
export type ContentEntity = z.infer<typeof ContentEntity>;

export const AdminRestoreReq = z.object({
  entity: ContentEntity,
  id: Uuid,
  version: z.number().int().positive(),
  reason: AdminReason,
});
export type AdminRestoreReq = z.infer<typeof AdminRestoreReq>;

/** A new version is created with the old content; history is never rewritten. */
export const AdminRestoreRes = z.object({ version: z.number().int(), restored_from: z.number().int() });
export type AdminRestoreRes = z.infer<typeof AdminRestoreRes>;

// ---------- admin-user-signout (ADM-24, Appendix A6, Part 3 §11.4) ----------

export const AdminUserSignoutReq = z.object({ user_id: Uuid, reason: AdminReason });
export type AdminUserSignoutReq = z.infer<typeof AdminUserSignoutReq>;

/**
 * `sessions_revoked` is true once no session remains for the person (the SQL step deletes them
 * all and a repeat is a safe no-op). Student devices are revoked and announced on `device:{id}`.
 */
export const AdminUserSignoutRes = z.object({
  devices_revoked: z.number().int().min(0),
  sessions_revoked: z.boolean(),
});
export type AdminUserSignoutRes = z.infer<typeof AdminUserSignoutRes>;

// ---------- admin-owner-recovery (ADM-76, D66, runbook §9.8) ----------

/** D66: any two of these checks. Only the kind of evidence is recorded, never the document. */
export const OwnerRecoveryCheck = z.enum(["photo_id", "phone_callback", "business_record"]);
export type OwnerRecoveryCheck = z.infer<typeof OwnerRecoveryCheck>;

export const OwnerRecoveryCallbackSource = z.enum(["google_listing", "stuco_profile"]);
export const OwnerRecoveryRecordKind = z.enum(["companies_house", "bank_statement", "utility_bill"]);

export const OwnerRecoveryReq = z
  .object({
    business_id: Uuid,
    user_id: Uuid,
    checks: z
      .array(OwnerRecoveryCheck)
      .min(2)
      .max(3)
      .refine((checks) => new Set(checks).size === checks.length, "Each check may be listed once."),
    /** Required with `phone_callback`: where the number called back came from. */
    callback_source: OwnerRecoveryCallbackSource.optional(),
    /** Required with `business_record`: the kind of proof of trading seen. */
    business_record_kind: OwnerRecoveryRecordKind.optional(),
    /** The owner's new login email (PII: never logged, never in the audit row). */
    new_login_email: z.email().max(254),
    /** Why the recovery was approved. The admin UI asks for no personal data here. */
    reason: z.string().trim().min(10).max(300),
  })
  .superRefine((value, issue) => {
    if (value.checks.includes("phone_callback") && value.callback_source === undefined) {
      issue.addIssue({
        code: "custom",
        path: ["callback_source"],
        message: "Say where the callback number came from.",
      });
    }
    if (value.checks.includes("business_record") && value.business_record_kind === undefined) {
      issue.addIssue({
        code: "custom",
        path: ["business_record_kind"],
        message: "Say which business record was checked.",
      });
    }
  });
export type OwnerRecoveryReq = z.infer<typeof OwnerRecoveryReq>;

export const OwnerRecoveryRes = z.object({
  business_id: Uuid,
  user_id: Uuid,
  checks: z.array(OwnerRecoveryCheck),
  sessions_revoked: Count,
  identities_removed: Count,
  mfa_factors_removed: Count,
  email_links_revoked: Count,
  email_updated: z.literal(true),
});
export type OwnerRecoveryRes = z.infer<typeof OwnerRecoveryRes>;

// ---------- data-export, admin mode (INF-20, Part 1 §4.9, Part 3 §11.4) ----------

/** Admin mode only at launch; self-service is P1b (403 `feature_disabled`). */
export const DataExportReq = z.object({ user_id: Uuid, reason: AdminReason });
export type DataExportReq = z.infer<typeof DataExportReq>;

/** A 24-hour signed link to the JSON export. A bearer link: never log it or email it from here. */
export const DataExportRes = z.object({ export_id: Uuid, url: HttpUrl, expires_at: IsoDateTime });
export type DataExportRes = z.infer<typeof DataExportRes>;

// ---------- revalidate-web (Appendix A2) ----------

/** Appendix A2: at most 50 tags per call. */
export const REVALIDATE_MAX_TAGS = 50;

/**
 * Appendix A2 tags only (ruling R16): `offer:{uuid}`, `branch:{uuid}`, `business:{slug}`,
 * `city:{slug}`. Slugs follow the `businesses.slug` CHECK (`^[a-z0-9]+(-[a-z0-9]+)*$`).
 */
export const REVALIDATE_TAG_PATTERN =
  /^(?:(?:offer|branch):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:business|city):[a-z0-9]+(?:-[a-z0-9]+)*)$/;

export const RevalidateTag = z.string().max(120).regex(REVALIDATE_TAG_PATTERN);
export type RevalidateTag = z.infer<typeof RevalidateTag>;

export const RevalidateReq = z.object({ tags: z.array(RevalidateTag).min(1).max(REVALIDATE_MAX_TAGS) });
export type RevalidateReq = z.infer<typeof RevalidateReq>;

/** Always 200 once authenticated and valid: revalidation never fails the caller. */
export const RevalidateRes = z.object({ revalidated: z.boolean(), tags: Count });
export type RevalidateRes = z.infer<typeof RevalidateRes>;
