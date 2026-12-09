/**
 * Every public Postgres enum, mirrored as `as const` arrays plus union types.
 *
 * Source of truth: supabase/migrations/0001_extensions_enums.sql (the "Enums" block), plus enums
 * created by later migrations, appended in migration order (0022: `redemption_mode`). Values are
 * copied exactly, in declaration order. test/domain/enums.test.ts parses every migration and
 * fails if anything here drifts, so never edit a value without a migration. Public enums are
 * created, never altered (`ALTER TYPE … ADD VALUE` cannot be used in the migration that then uses
 * the value: SQLSTATE 55P04).
 *
 * Naming: `<SQL_NAME>_VALUES` for the array, PascalCase of the SQL name for the type.
 */

/** public.user_tier */
export const USER_TIER_VALUES = ["member", "verified_student", "alumni"] as const;
export type UserTier = (typeof USER_TIER_VALUES)[number];

/** public.account_status */
export const ACCOUNT_STATUS_VALUES = ["active", "suspended", "banned", "pending_deletion"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUS_VALUES)[number];

/** public.verification_method */
export const VERIFICATION_METHOD_VALUES = ["uni_email", "student_id"] as const;
export type VerificationMethod = (typeof VERIFICATION_METHOD_VALUES)[number];

/** public.verification_status */
export const VERIFICATION_STATUS_VALUES = ["pending", "verified", "rejected", "expired"] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUS_VALUES)[number];

/** public.city_status */
export const CITY_STATUS_VALUES = ["pre_launch", "live", "paused"] as const;
export type CityStatus = (typeof CITY_STATUS_VALUES)[number];

/** public.campus_status */
export const CAMPUS_STATUS_VALUES = ["active", "onboarding", "inactive"] as const;
export type CampusStatus = (typeof CAMPUS_STATUS_VALUES)[number];

/** public.business_type */
export const BUSINESS_TYPE_VALUES = ["independent", "chain"] as const;
export type BusinessType = (typeof BUSINESS_TYPE_VALUES)[number];

/** public.business_status */
export const BUSINESS_STATUS_VALUES = ["pending", "approved", "rejected", "suspended"] as const;
export type BusinessStatus = (typeof BUSINESS_STATUS_VALUES)[number];

/** public.quality_standing */
export const QUALITY_STANDING_VALUES = ["good", "at_risk", "restricted"] as const;
export type QualityStanding = (typeof QUALITY_STANDING_VALUES)[number];

/** public.plan_code */
export const PLAN_CODE_VALUES = ["free", "founding_partner", "pro"] as const;
export type PlanCode = (typeof PLAN_CODE_VALUES)[number];

/** public.branch_status */
export const BRANCH_STATUS_VALUES = ["pending", "active", "deactivated", "moved"] as const;
export type BranchStatus = (typeof BRANCH_STATUS_VALUES)[number];

/** public.team_role */
export const TEAM_ROLE_VALUES = ["owner", "manager"] as const;
export type TeamRole = (typeof TEAM_ROLE_VALUES)[number];

/** public.audience */
export const AUDIENCE_VALUES = ["students_only", "everyone"] as const;
export type Audience = (typeof AUDIENCE_VALUES)[number];

/** public.check_method (letters A/B/C: see check-method.ts) */
export const CHECK_METHOD_VALUES = [
  "swipe",
  "offer_scan",
  "till_code",
  "online_link",
  "online_code",
  "unique_code",
] as const;
export type CheckMethod = (typeof CHECK_METHOD_VALUES)[number];

/** public.quantity_mode */
export const QUANTITY_MODE_VALUES = ["shared", "per_branch"] as const;
export type QuantityMode = (typeof QUANTITY_MODE_VALUES)[number];

/** public.use_frequency (D21) */
export const USE_FREQUENCY_VALUES = ["first_visit", "daily", "weekly", "unlimited"] as const;
export type UseFrequency = (typeof USE_FREQUENCY_VALUES)[number];

/** public.content_status */
export const CONTENT_STATUS_VALUES = [
  "draft",
  "awaiting_owner",
  "pending_review",
  "changes_requested",
  "rejected",
  "scheduled",
  "live",
  "sold_out",
  "paused",
  "ended",
  "archived",
] as const;
export type ContentStatus = (typeof CONTENT_STATUS_VALUES)[number];

/** public.redemption_method */
export const REDEMPTION_METHOD_VALUES = [
  "swipe",
  "offer_scan",
  "id_scan",
  "till_code_reveal",
  "online_click",
  "online_code_reveal",
  "unique_code_reveal",
] as const;
export type RedemptionMethod = (typeof REDEMPTION_METHOD_VALUES)[number];

/** public.punch_card_status */
export const PUNCH_CARD_STATUS_VALUES = ["active", "reward_ready", "completed", "expired", "frozen"] as const;
export type PunchCardStatus = (typeof PUNCH_CARD_STATUS_VALUES)[number];

/** public.case_reason */
export const CASE_REASON_VALUES = [
  "store_refused",
  "not_as_described",
  "closed_or_moved",
  "wrong_info",
  "inappropriate",
  "staff_behaviour",
  "other",
] as const;
export type CaseReason = (typeof CASE_REASON_VALUES)[number];

/** public.case_priority */
export const CASE_PRIORITY_VALUES = ["high", "normal"] as const;
export type CasePriority = (typeof CASE_PRIORITY_VALUES)[number];

/** public.case_status */
export const CASE_STATUS_VALUES = [
  "received",
  "investigating",
  "waiting_business",
  "waiting_student",
  "resolved",
  "closed",
] as const;
export type CaseStatus = (typeof CASE_STATUS_VALUES)[number];

/** public.case_outcome */
export const CASE_OUTCOME_VALUES = ["business_fixed", "info_corrected", "not_upheld", "duplicate"] as const;
export type CaseOutcome = (typeof CASE_OUTCOME_VALUES)[number];

/** public.partner_type */
export const PARTNER_TYPE_VALUES = ["society", "ambassador", "individual", "brand"] as const;
export type PartnerType = (typeof PARTNER_TYPE_VALUES)[number];

/** public.partner_status */
export const PARTNER_STATUS_VALUES = ["applied", "active", "paused", "suspended", "rejected"] as const;
export type PartnerStatus = (typeof PARTNER_STATUS_VALUES)[number];

/** public.earning_status (`expired_converted`: D39) */
export const EARNING_STATUS_VALUES = [
  "pending",
  "held",
  "available",
  "paid",
  "rejected",
  "expired_converted",
] as const;
export type EarningStatus = (typeof EARNING_STATUS_VALUES)[number];

/** public.payout_status */
export const PAYOUT_STATUS_VALUES = ["due", "paid", "failed"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUS_VALUES)[number];

/** public.subscription_status */
export const SUBSCRIPTION_STATUS_VALUES = ["active", "past_due", "cancelled", "free"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUS_VALUES)[number];

/** public.admin_role */
export const ADMIN_ROLE_VALUES = ["super_admin", "moderator", "support", "sales", "finance"] as const;
export type AdminRole = (typeof ADMIN_ROLE_VALUES)[number];

/** public.notification_channel */
export const NOTIFICATION_CHANNEL_VALUES = ["push", "inbox", "email"] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNEL_VALUES)[number];

/** public.event_badge */
export const EVENT_BADGE_VALUES = ["popup", "meetup", "social"] as const;
export type EventBadge = (typeof EVENT_BADGE_VALUES)[number];

/** public.lead_stage */
export const LEAD_STAGE_VALUES = ["new", "contacted", "interested", "signed", "live", "lost"] as const;
export type LeadStage = (typeof LEAD_STAGE_VALUES)[number];

/** public.change_source */
export const CHANGE_SOURCE_VALUES = ["business", "admin", "system"] as const;
export type ChangeSource = (typeof CHANGE_SOURCE_VALUES)[number];

/**
 * public.redemption_mode (0022; D11, ADR-019). The product-level redemption method of an offer
 * (and of a business as its default); `check_method` keeps the detail (which code, which scan).
 */
export const REDEMPTION_MODE_VALUES = ["swipe", "staff_scan", "both", "code"] as const;
export type RedemptionMode = (typeof REDEMPTION_MODE_VALUES)[number];

/**
 * Every public enum keyed by its Postgres type name (without the `public.` prefix), in the
 * order the migrations declare them. Used by the drift test and handy for generic tooling.
 */
export const PUBLIC_ENUMS = {
  user_tier: USER_TIER_VALUES,
  account_status: ACCOUNT_STATUS_VALUES,
  verification_method: VERIFICATION_METHOD_VALUES,
  verification_status: VERIFICATION_STATUS_VALUES,
  city_status: CITY_STATUS_VALUES,
  campus_status: CAMPUS_STATUS_VALUES,
  business_type: BUSINESS_TYPE_VALUES,
  business_status: BUSINESS_STATUS_VALUES,
  quality_standing: QUALITY_STANDING_VALUES,
  plan_code: PLAN_CODE_VALUES,
  branch_status: BRANCH_STATUS_VALUES,
  team_role: TEAM_ROLE_VALUES,
  audience: AUDIENCE_VALUES,
  check_method: CHECK_METHOD_VALUES,
  quantity_mode: QUANTITY_MODE_VALUES,
  use_frequency: USE_FREQUENCY_VALUES,
  content_status: CONTENT_STATUS_VALUES,
  redemption_method: REDEMPTION_METHOD_VALUES,
  punch_card_status: PUNCH_CARD_STATUS_VALUES,
  case_reason: CASE_REASON_VALUES,
  case_priority: CASE_PRIORITY_VALUES,
  case_status: CASE_STATUS_VALUES,
  case_outcome: CASE_OUTCOME_VALUES,
  partner_type: PARTNER_TYPE_VALUES,
  partner_status: PARTNER_STATUS_VALUES,
  earning_status: EARNING_STATUS_VALUES,
  payout_status: PAYOUT_STATUS_VALUES,
  subscription_status: SUBSCRIPTION_STATUS_VALUES,
  admin_role: ADMIN_ROLE_VALUES,
  notification_channel: NOTIFICATION_CHANNEL_VALUES,
  event_badge: EVENT_BADGE_VALUES,
  lead_stage: LEAD_STAGE_VALUES,
  change_source: CHANGE_SOURCE_VALUES,
  redemption_mode: REDEMPTION_MODE_VALUES,
} as const;

export type PublicEnumName = keyof typeof PUBLIC_ENUMS;

/** Type guard: is `value` one of the values of the given enum? */
export function isEnumValue<N extends PublicEnumName>(
  name: N,
  value: unknown,
): value is (typeof PUBLIC_ENUMS)[N][number] {
  return typeof value === "string" && (PUBLIC_ENUMS[name] as readonly string[]).includes(value);
}
