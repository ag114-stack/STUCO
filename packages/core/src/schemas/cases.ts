import { z } from "zod";
import {
  CASE_OUTCOME_VALUES,
  CASE_PRIORITY_VALUES,
  CASE_REASON_VALUES,
  CASE_STATUS_VALUES,
} from "../domain/enums.ts";
import { page } from "./common.ts";
import { IsoDateTime, Uuid } from "./shared.ts";

/**
 * Reports, cases and appeals read and written by the apps (Stage G, migration 0022):
 *   - `get_my_reports` (STU-60, F08; API Part 2 §9.14): the student's own reports with a
 *     student-facing status. PostgREST RPC, user client.
 *   - `get_business_cases` (BA-22, BP-44; G1; Part 2 §9.14, Part 3 §14.1): the Business app
 *     Issues inbox. Owner: every case; manager: cases on their own Issues branches; staff
 *     devices: never (`not_allowed`). PostgREST RPC, user client.
 *   - `get_business_decisions` (BP-104; D47; Appendix A §A9): upheld cases, strikes and automatic
 *     pauses from the last 90 days, each with its appeal block. PostgREST RPC, user client.
 *   - `appeal-submit` (Appendix A §A9): the Edge Function that files an appeal.
 * Timestamps from direct PostgREST reads keep their `+00:00` offset (`IsoDateTime`); Edge
 * responses are UTC `Z`.
 */

/** public.case_reason */
export const CaseReason = z.enum(CASE_REASON_VALUES);
/** public.case_priority */
export const CasePriority = z.enum(CASE_PRIORITY_VALUES);
/** public.case_status (business and admin view). */
export const CaseStatus = z.enum(CASE_STATUS_VALUES);
/** public.case_outcome */
export const CaseOutcome = z.enum(CASE_OUTCOME_VALUES);

// ---------- get_my_reports (STU-60) ----------

/**
 * Student-facing case status: `waiting_student` reads as `needs_info` and `waiting_business` as
 * `investigating` (the student never sees business deadlines).
 */
export const StudentReportStatus = z.enum(["received", "investigating", "needs_info", "resolved", "closed"]);
export type StudentReportStatus = z.infer<typeof StudentReportStatus>;

/** RPC arguments (Part 1 §1.7 cursor paging; page size 1–30, default 30). */
export const MyReportsArgs = z.object({
  p_cursor: z.string().max(512).nullable().optional(),
  p_limit: z.number().int().min(1).max(30).optional(),
});
export type MyReportsArgs = z.infer<typeof MyReportsArgs>;

/** One of the student's own reports. Never carries other reporters, admin ids or upheld. */
export const MyReport = z.object({
  report_id: Uuid,
  case_id: Uuid,
  reported_at: IsoDateTime,
  reason: CaseReason,
  comment: z.string().nullable(),
  has_photo: z.boolean(),
  offer_id: Uuid.nullable(),
  offer_title: z.string().nullable(),
  business_id: Uuid,
  business_name: z.string().nullable(),
  branch_id: Uuid.nullable(),
  branch_name: z.string().nullable(),
  status: StudentReportStatus,
  outcome: CaseOutcome.nullable(),
  resolved_at: IsoDateTime.nullable(),
  /** Latest reply from STUCO the student can see. */
  last_reply_at: IsoDateTime.nullable(),
  /** False once the case is closed (case_student_reply refuses only `closed`). */
  can_reply: z.boolean(),
});
export type MyReport = z.infer<typeof MyReport>;

export const MyReportsRes = page(MyReport);
export type MyReportsRes = z.infer<typeof MyReportsRes>;

// ---------- Appeals (BP-104, D47, Appendix A §A9) ----------

/** `appeals.subject_type` (0009). Business: case, strike, auto_pause. Partner: earning, partner_suspension. */
export const AppealSubjectType = z.enum(["case", "strike", "auto_pause", "earning", "partner_suspension"]);
export type AppealSubjectType = z.infer<typeof AppealSubjectType>;

/** `appeals.status` (0009). */
export const AppealStatus = z.enum(["submitted", "in_review", "upheld", "overturned", "withdrawn"]);
export type AppealStatus = z.infer<typeof AppealStatus>;

/**
 * The appeal block shown next to a decision (`private.appeal_info`). The 14-day window and the
 * caller's permission are decided in SQL; the app only shows them.
 */
export const AppealInfo = z.object({
  /** The caller may appeal now: permitted, inside the window, no open appeal. */
  appealable: z.boolean(),
  /** The caller is the owner, or an Issues manager for a subject on their branches. */
  can_appeal: z.boolean(),
  decision_at: IsoDateTime,
  window_ends_at: IsoDateTime,
  /** The latest appeal that has not been withdrawn, or null. */
  appeal: z.object({ appeal_id: Uuid, status: AppealStatus, reply_due_at: IsoDateTime }).nullable(),
});
export type AppealInfo = z.infer<typeof AppealInfo>;

/** Appendix A §A9 request. `decision_at` is read from the subject row in SQL, never sent. */
export const AppealSubmitReq = z.object({
  appellant_type: z.enum(["business", "partner"]),
  appellant_id: Uuid, // businesses.id or partners.id
  subject_type: AppealSubjectType,
  subject_id: Uuid,
  body: z.string().trim().min(1).max(10000),
});
export type AppealSubmitReq = z.infer<typeof AppealSubmitReq>;

/** Appendix A §A9 response. `reply_due_at` is UTC `Z` (Part 1 §1.8). */
export const AppealSubmitRes = z.object({
  appeal_id: Uuid,
  status: z.literal("submitted"),
  reply_due_at: IsoDateTime,
});
export type AppealSubmitRes = z.infer<typeof AppealSubmitRes>;

// ---------- get_business_cases (G1, BA-22, BP-44) ----------

/** RPC arguments. `p_status`: null = all, `open`, or `closed` (resolved or closed). */
export const BusinessCasesArgs = z.object({
  p_business_id: Uuid,
  p_status: z.enum(["open", "closed"]).nullable().optional(),
  p_case_id: Uuid.nullable().optional(),
  p_cursor: z.string().max(512).nullable().optional(),
  p_limit: z.number().int().min(1).max(30).optional(),
});
export type BusinessCasesArgs = z.infer<typeof BusinessCasesArgs>;

/** A reporter as the business sees them: first name only (null once the account is gone). */
export const BusinessCaseReporter = z.object({
  first_name: z.string().nullable(),
  reported_at: IsoDateTime,
  reason: CaseReason,
  comment: z.string().nullable(),
});
export type BusinessCaseReporter = z.infer<typeof BusinessCaseReporter>;

export const BusinessCase = z.object({
  case_id: Uuid,
  branch_id: Uuid.nullable(),
  branch_name: z.string().nullable(),
  offer_id: Uuid.nullable(),
  offer_title: z.string().nullable(),
  reason: CaseReason,
  priority: CasePriority,
  status: CaseStatus,
  report_count: z.number().int().min(1),
  reporters: z.array(BusinessCaseReporter),
  business_deadline_at: IsoDateTime.nullable(),
  business_replied_at: IsoDateTime.nullable(),
  business_marked_fixed_at: IsoDateTime.nullable(),
  outcome: CaseOutcome.nullable(),
  upheld: z.boolean().nullable(),
  resolved_at: IsoDateTime.nullable(),
  created_at: IsoDateTime,
  /** False once the case is resolved or closed. */
  can_reply: z.boolean(),
  /** Only for upheld, resolved cases (BP-104). */
  appeal: AppealInfo.nullable(),
});
export type BusinessCase = z.infer<typeof BusinessCase>;

export const BusinessCasesRes = page(BusinessCase);
export type BusinessCasesRes = z.infer<typeof BusinessCasesRes>;

// ---------- get_business_decisions (BP-104) ----------

/**
 * One appealable decision. `reason` is the case reason for a case, the strike's reason text for
 * a strike, and `auto_paused` for an automatic pause. `expires_at` is set for strikes only.
 */
export const BusinessDecision = z.object({
  subject_type: z.enum(["case", "strike", "auto_pause"]),
  subject_id: Uuid,
  case_id: Uuid.nullable(),
  offer_id: Uuid.nullable(),
  offer_title: z.string().nullable(),
  branch_id: Uuid.nullable(),
  reason: z.string(),
  outcome: CaseOutcome.nullable(),
  expires_at: IsoDateTime.optional(),
  appeal: AppealInfo.nullable(),
});
export type BusinessDecision = z.infer<typeof BusinessDecision>;

export const BusinessDecisionsRes = z.object({ items: z.array(BusinessDecision) });
export type BusinessDecisionsRes = z.infer<typeof BusinessDecisionsRes>;
