// Platform settings catalogue (ADR-017).
//
// Source: every `insert into public.settings` block in supabase/migrations: 0019_seed_reference.sql
// (126 rows: D01–D62 + D38a and operational keys) plus later additions (0021:
// redeem.location_max_age_s, business.city_match_radius_km; 0022: redeem.default_redemption_mode,
// fp.launch_delay_refund_close_days, referral.attach_window_days,
// staff_devices.cleanup_idle_hours; 0023: retention.waitlist_guest_days_after_launch; 0024:
// retention.waitlist_guest_days_no_launch), 134 in total, 25 client-visible. `seed` is the value the migration inserts, `decision`
// is `decision_ref`, `clientVisible` is `client_visible`. The live values are whatever
// `public.settings` holds today: admins edit them, so `seed` is a reference value, not the truth.
// test/constants/settings.test.ts re-parses every migration and fails on any drift.
//
// Type mapping (from the seeded JSON value): integral number → "integer", other number →
// "number", boolean, string, array of strings → "string[]", anything else (objects, arrays of
// numbers) → "json".
//
// CLAUDE.md rule 1: the client may *display* these values (for example "Available again in
// 5 min" or "2 devices allowed") but must never *apply* a limit with them. Postgres and the Edge
// Functions read `public.settings` themselves; only the `clientVisible` subset ever reaches an
// app, through `get_client_settings()` (0011_helpers.sql:512).

export type SettingType = "number" | "integer" | "boolean" | "string" | "string[]" | "json";

export interface SettingDefinition {
  readonly type: SettingType;
  readonly clientVisible: boolean;
  /** Product decision the key implements (`settings.decision_ref`), or null for operational keys. */
  readonly decision: `D${string}` | null;
  /** Value seeded by 0019. */
  readonly seed: unknown;
  readonly description: string;
  /**
   * Locked by a 0022 CHECK on `public.settings` because it mirrors a token format constant
   * (QR_LOCKED_SETTINGS in @stuco/core/qr; OQ-GAP-23). The admin UI shows it read-only.
   */
  readonly locked?: true;
}

export const SETTINGS = {
  // Students and accounts
  "account.min_age": {
    type: "integer",
    clientVisible: true,
    decision: "D01",
    seed: 16,
    description: "Minimum age to create an account",
  },
  "verify.validity_months": {
    type: "integer",
    clientVisible: true,
    decision: "D02",
    seed: 12,
    description: "Months a student verification lasts",
  },
  "verify.uk_methods": {
    type: "string[]",
    clientVisible: true,
    decision: "D03",
    seed: ["uni_email"],
    description: "Verification methods at UK launch",
  },
  "verify.max_attempts": {
    type: "integer",
    clientVisible: false,
    decision: "D02",
    seed: 5,
    description: "Wrong code attempts per verification",
  },
  "scan.show_photo": {
    type: "boolean",
    clientVisible: false,
    decision: "D04",
    seed: false,
    description: "Staff never see the student photo",
  },
  "account.deletion_grace_days": {
    type: "integer",
    clientVisible: true,
    decision: "D05",
    seed: 7,
    description: "Days to cancel an account deletion",
  },
  "account.deletion_final_days": {
    type: "integer",
    clientVisible: false,
    decision: "D05",
    seed: 30,
    description: "Days by which all data is deleted",
  },
  "devices.new_accounts_per_install": {
    type: "integer",
    clientVisible: false,
    decision: "D06",
    seed: 2,
    description: "New student accounts per phone",
  },
  "devices.new_accounts_window_days": {
    type: "integer",
    clientVisible: false,
    decision: "D06",
    seed: 30,
    description: "Window for the per-phone limit",
  },
  "device.install_hash_retention_days": {
    type: "integer",
    clientVisible: false,
    decision: "D06",
    seed: 31,
    description: "Salted sign-up installation hash purged after",
  },
  "devices.verified_max": {
    type: "integer",
    clientVisible: true,
    decision: "D07",
    seed: 2,
    description: "Active devices for a verified account",
  },
  "devices.member_max": {
    type: "integer",
    clientVisible: false,
    decision: "D07",
    seed: 5,
    description: "Soft device cap for members",
  },
  "auth.student_methods": {
    type: "string[]",
    clientVisible: true,
    decision: "D08",
    seed: ["apple", "google", "email_otp"],
    description: "Student login methods",
  },
  "auth.business_methods": {
    type: "string[]",
    clientVisible: true,
    decision: "D08",
    seed: ["google", "apple", "email_password"],
    description: "Business login methods",
  },
  "account.non_student_hide_student_offers": {
    type: "boolean",
    clientVisible: true,
    decision: "D09",
    seed: true,
    description: "Hide student-only offers for non-students by default",
  },
  // Redemption and stamps
  "qr.window_seconds": {
    type: "integer",
    clientVisible: true,
    decision: "D10",
    seed: 30,
    description: "Personal QR rotation",
    locked: true,
  },
  "qr.window_tolerance": {
    type: "integer",
    clientVisible: false,
    decision: "D10",
    seed: 1,
    description: "Accepted windows either side",
    locked: true,
  },
  "qr.device_link_seconds": {
    type: "integer",
    clientVisible: true,
    decision: "D10",
    seed: 60,
    description: "Staff device link QR lifetime",
  },
  "qr.backup_window_seconds": {
    type: "integer",
    clientVisible: false,
    decision: "D10",
    seed: 60,
    description: "Backup code window",
    locked: true,
  },
  "redeem.default_check_method": {
    type: "string",
    clientVisible: true,
    decision: "D11",
    seed: "swipe",
    description: "Default check method for new businesses",
  },
  // 0022 (D11, ADR-019): the product-level mode; check_method above keeps the detail.
  "redeem.default_redemption_mode": {
    type: "string",
    clientVisible: true,
    decision: "D11",
    seed: "both",
    description: "Default redemption method for new businesses: swipe, staff_scan, both or code",
  },
  "redeem.swipe_radius_default_m": {
    type: "integer",
    clientVisible: true,
    decision: "D12",
    seed: 15,
    description: "Default branch radius",
  },
  "redeem.swipe_radius_min_m": {
    type: "integer",
    clientVisible: false,
    decision: "D12",
    seed: 10,
    description: "Minimum branch radius",
  },
  "redeem.swipe_radius_max_m": {
    type: "integer",
    clientVisible: false,
    decision: "D12",
    seed: 50,
    description: "Maximum branch radius",
  },
  "redeem.accuracy_max_m": {
    type: "integer",
    clientVisible: true,
    decision: "D12",
    seed: 50,
    description: "Max GPS accuracy for a confirmed swipe",
  },
  "redeem.allowance_cap_m": {
    type: "integer",
    clientVisible: false,
    decision: "D12",
    seed: 20,
    description: "Accuracy allowance added to the radius",
  },
  "redeem.unconfirmed_cap_m": {
    type: "integer",
    clientVisible: false,
    decision: "D13",
    seed: 200,
    description: "Max allowance for unconfirmed swipes",
  },
  "redeem.allow_unconfirmed_default": {
    type: "boolean",
    clientVisible: false,
    decision: "D13",
    seed: true,
    description: "Businesses allow unconfirmed location by default",
  },
  "redeem.location_max_age_s": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 60,
    description: "Max age in seconds of the swipe location fix (G8)",
  },
  "business.city_match_radius_km": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 25,
    description: "Max distance from a city centre for a new branch to join that city",
  },
  "stamps.max_per_scan_default": {
    type: "integer",
    clientVisible: false,
    decision: "D14",
    seed: 3,
    description: "Default stamps per scan",
  },
  "stamps.max_per_scan_limit": {
    type: "integer",
    clientVisible: false,
    decision: "D14",
    seed: 10,
    description: "Upper limit owners can set",
  },
  "stamps.gap_minutes_default": {
    type: "integer",
    clientVisible: false,
    decision: "D15",
    seed: 0,
    description: "Default time between stamps",
  },
  "stamps.gap_minutes_limit": {
    type: "integer",
    clientVisible: false,
    decision: "D15",
    seed: 240,
    description: "Upper limit owners can set",
  },
  "stamps.undo_minutes_default": {
    type: "integer",
    clientVisible: false,
    decision: "D16",
    seed: 2,
    description: "Default undo window",
  },
  "stamps.undo_minutes_limit": {
    type: "integer",
    clientVisible: false,
    decision: "D16",
    seed: 30,
    description: "Upper limit owners can set",
  },
  "rewards.staff_scan_only": {
    type: "boolean",
    clientVisible: false,
    decision: "D17",
    seed: true,
    description: "Rewards claimed by staff scan only",
  },
  "offers.min_cooldown_minutes": {
    type: "integer",
    clientVisible: true,
    decision: "D18",
    seed: 5,
    description: "Minimum gap between uses",
  },
  // Offers
  "offers.audiences": {
    type: "string[]",
    clientVisible: true,
    decision: "D19",
    seed: ["students_only", "everyone"],
    description: "Audience options",
  },
  "offers.min_quantity": {
    type: "integer",
    clientVisible: false,
    decision: "D20",
    seed: 1,
    description: "Smallest limited quantity",
  },
  "offers.frequencies": {
    type: "string[]",
    clientVisible: true,
    decision: "D21",
    seed: ["first_visit", "daily", "weekly", "unlimited"],
    description: "Frequency options",
  },
  "offers.branch_limits_enabled": {
    type: "boolean",
    clientVisible: false,
    decision: "D22",
    seed: true,
    description: "Per-branch limits",
  },
  "launch.schedule_enabled": {
    type: "boolean",
    clientVisible: false,
    decision: "D23",
    seed: true,
    description: "Admin launch schedule",
  },
  "offers.running_low_pct": {
    type: "integer",
    clientVisible: true,
    decision: "D24",
    seed: 20,
    description: '"Running low" threshold',
  },
  "city.launch_target": {
    type: "json",
    clientVisible: false,
    decision: "D25",
    seed: { businesses: 30, with_limited: 15, limited_items: 300, first_visit_all: true },
    description: "City launch target",
  },
  // Plans and billing
  "plan.launch_plans": {
    type: "string[]",
    clientVisible: false,
    decision: "D26",
    seed: ["free", "founding_partner"],
    description: "Plans sold at launch",
  },
  "plan.free_live_offers": {
    type: "integer",
    clientVisible: false,
    decision: "D27",
    seed: 1,
    description: "Free plan live offers",
  },
  "plan.free_locations": {
    type: "integer",
    clientVisible: false,
    decision: "D27",
    seed: 1,
    description: "Free plan locations",
  },
  "plan.free_staff_devices": {
    type: "integer",
    clientVisible: false,
    decision: "D27",
    seed: 1,
    description: "Free plan staff devices",
  },
  "plan.free_upcoming_events": {
    type: "integer",
    clientVisible: false,
    decision: "D27",
    seed: 1,
    description: "Free plan upcoming events (P1b)",
  },
  "plan.fp_first_location_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D28",
    seed: 9900,
    description: "Founding Partner first location (pence)",
  },
  "plan.fp_extra_location_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D28",
    seed: 4900,
    description: "Founding Partner extra location (pence)",
  },
  "city.fp_places_default": {
    type: "integer",
    clientVisible: false,
    decision: "D28",
    seed: 50,
    description: "Founding Partner places per city",
  },
  "fp.launch_delay_refund_days": {
    type: "integer",
    clientVisible: false,
    decision: "D28",
    seed: 60,
    description: "Launch delay past the date published at payment that entitles a full pre-launch refund",
  },
  "fp.launch_delay_refund_close_days": {
    type: "integer",
    clientVisible: false,
    decision: "D28",
    seed: 14,
    description: "Days after the actual launch until which a delayed-launch refund can still be claimed",
  },
  "guarantee.students": {
    type: "integer",
    clientVisible: false,
    decision: "D29",
    seed: 2000,
    description: "Student Guarantee target",
  },
  "guarantee.pct": {
    type: "integer",
    clientVisible: false,
    decision: "D29",
    seed: 8,
    description: "Or this % of city students, if lower",
  },
  "guarantee.months": {
    type: "integer",
    clientVisible: false,
    decision: "D29",
    seed: 6,
    description: "Months after launch",
  },
  "guarantee.free_months": {
    type: "integer",
    clientVisible: false,
    decision: "D29",
    seed: 6,
    description: "Free months if missed",
  },
  "plan.pro_first_location_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D30",
    seed: 12900,
    description: "Pro first location (pence/yr)",
  },
  "plan.pro_extra_location_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D30",
    seed: 7900,
    description: "Pro extra location (pence/yr)",
  },
  "plan.loyalty_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D30",
    seed: 7000,
    description: "Loyalty add-on (pence/yr)",
  },
  "plan.fp_lifetime_discount_pct": {
    type: "integer",
    clientVisible: false,
    decision: "D30",
    seed: 30,
    description: "Founding Partner lifetime discount",
  },
  "billing.renewal_reminder_days": {
    type: "json",
    clientVisible: false,
    decision: "D30",
    seed: [30, 7],
    description: "Renewal reminder days",
  },
  "loyalty.freeze_restore_months": {
    type: "integer",
    clientVisible: false,
    decision: "D31",
    seed: 12,
    description: "Frozen stamps restorable for",
  },
  "loyalty.reward_honour_days": {
    type: "integer",
    clientVisible: true,
    decision: "D31",
    seed: 30,
    description: 'Days a "Reward ready" card stays redeemable after Loyalty is switched off',
  },
  "plan.downgrade_pause_not_delete": {
    type: "boolean",
    clientVisible: false,
    decision: "D32",
    seed: true,
    description: "Content over limits is paused",
  },
  "billing.retry_days": {
    type: "integer",
    clientVisible: false,
    decision: "D33",
    seed: 14,
    description: "Failed payment retries",
  },
  "billing.dunning_email_days": {
    type: "json",
    clientVisible: false,
    decision: "D33",
    seed: [0, 3, 7, 14],
    description: "Failed payment emails",
  },
  "billing.trials_enabled": {
    type: "boolean",
    clientVisible: false,
    decision: "D34",
    seed: false,
    description: "Trials (P2)",
  },
  "billing.monthly_enabled": {
    type: "boolean",
    clientVisible: false,
    decision: "D34",
    seed: false,
    description: "Monthly billing (P2)",
  },
  "team.owner_approval_default": {
    type: "boolean",
    clientVisible: false,
    decision: "D35",
    seed: false,
    description: "Owner approval of manager content",
  },
  // Partners
  "partner.rate_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D36",
    seed: 10,
    description: "Per verified student, total (pence)",
  },
  "partner.min_age": {
    type: "integer",
    clientVisible: false,
    decision: "D36",
    seed: 18,
    description: "Minimum age for all Partner accounts (cash and non-cash)",
  },
  "partner.bonus_100_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D37",
    seed: 500,
    description: "Bonus at 100 verified",
  },
  "partner.bonus_500_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D37",
    seed: 2000,
    description: "Bonus at 500 verified",
  },
  "partner.hold_days": {
    type: "integer",
    clientVisible: false,
    decision: "D38",
    seed: 14,
    description: "Hold before release",
  },
  "partner.payout_min_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D38",
    seed: 1000,
    description: "Minimum payout",
  },
  "partner.decouple_max_months": {
    type: "integer",
    clientVisible: false,
    decision: "D38a",
    seed: 12,
    description:
      "Referral user link cleared at the latest this many months after sign-up; no second 5p after it",
  },
  "partner.budget_pct": {
    type: "integer",
    clientVisible: false,
    decision: "D39",
    seed: 30,
    description: "Share of city revenue for partners",
  },
  "partner.founder_topup_minor": {
    type: "integer",
    clientVisible: false,
    decision: "D39",
    seed: 0,
    description: "Founder top-up per city",
  },
  "partner.budget_queue_max_months": {
    type: "integer",
    clientVisible: false,
    decision: "D39",
    seed: 12,
    description:
      "Budget-queued cash earnings expire to non-cash eligibility this many months after hold_until",
  },
  "referral.attach_window_days": {
    type: "integer",
    clientVisible: true,
    decision: "D38a",
    seed: 7,
    description:
      "Days after sign-up during which a student with no recorded referral may add a partner code once",
  },
  // Notifications (built, off)
  "notifications.kill_switch": {
    type: "boolean",
    clientVisible: false,
    decision: "D40",
    seed: false,
    description: "Stops everything except essential",
  },
  "notifications.push_enabled": {
    type: "boolean",
    clientVisible: false,
    decision: "D40",
    seed: false,
    description: "Push (P2)",
  },
  "notifications.marketing_enabled": {
    type: "boolean",
    clientVisible: false,
    decision: "D40",
    seed: false,
    description: "Marketing messages (P2)",
  },
  "notifications.limits": {
    type: "json",
    clientVisible: false,
    decision: "D41",
    seed: {
      per_day: 1,
      per_week: 3,
      min_gap_hours: 4,
      per_business_per_week: 1,
      quiet_from: "22:00",
      quiet_to: "08:00",
    },
    description: "Student limits when switched on",
  },
  "notifications.business_eligibility": {
    type: "json",
    clientVisible: false,
    decision: "D42",
    seed: {
      plans: ["pro", "founding_partner"],
      min_live_days: 30,
      standing: "good",
      no_upheld_days: 30,
      ownership_verified: true,
      monthly: { pro: 2, pro_loyalty: 4 },
      min_audience: 50,
      manual_first: 3,
      send_from: "10:00",
      send_to: "20:00",
    },
    description: "Business messaging rules (P2)",
  },
  "notifications.optout_pause_pct": {
    type: "integer",
    clientVisible: false,
    decision: "D43",
    seed: 1,
    description: "Auto-pause threshold",
  },
  "ads.sponsored": {
    type: "json",
    clientVisible: false,
    decision: "D44",
    seed: { one_in: 6, per_row: 1, never_first: true },
    description: "Sponsored placement limits (P2)",
  },
  "email.weekly": {
    type: "json",
    clientVisible: false,
    decision: "D45",
    seed: { day: "thu", time: "17:00", max_deals: 8, max_sponsored: 2, min_value_score: 60 },
    description: "Weekly email (P2)",
  },
  boost: {
    type: "json",
    clientVisible: false,
    decision: "D46",
    seed: { min_daily_minor: 200, radius_km: [1, 5], days: [3, 14] },
    description: "Boost limits (P2)",
  },
  // Quality, support, data
  "strikes.window_days": {
    type: "integer",
    clientVisible: false,
    decision: "D47",
    seed: 30,
    description: "Strike counting window",
  },
  "strikes.pause_threshold": {
    type: "integer",
    clientVisible: false,
    decision: "D47",
    seed: 3,
    description: "Upheld reports that pause an offer",
  },
  "strikes.review_window_days": {
    type: "integer",
    clientVisible: false,
    decision: "D47",
    seed: 90,
    description: "Auto-pause counting window",
  },
  "strikes.review_threshold": {
    type: "integer",
    clientVisible: false,
    decision: "D47",
    seed: 2,
    description: "Auto-pauses that trigger review",
  },
  "strikes.expiry_days": {
    type: "integer",
    clientVisible: false,
    decision: "D47",
    seed: 90,
    description: "Strike lifetime",
  },
  "appeals.window_days": {
    type: "integer",
    clientVisible: true,
    decision: "D47",
    seed: 14,
    description:
      "Days to appeal an upheld report, strike, auto-pause, held/rejected earning or suspension (D38, D47)",
  },
  "appeals.reply_working_days": {
    type: "integer",
    clientVisible: false,
    decision: "D47",
    seed: 10,
    description: "Working days for a reasoned written reply to an appeal (D38, D47)",
  },
  "moderation.review_hours": {
    type: "integer",
    clientVisible: false,
    decision: "D48",
    seed: 24,
    description: "Content review target",
  },
  "cases.high_priority_hours": {
    type: "integer",
    clientVisible: false,
    decision: "D48",
    seed: 4,
    description: '"Store refused" reply target',
  },
  "cases.normal_reply_hours": {
    type: "integer",
    clientVisible: false,
    decision: "D48",
    seed: 48,
    description: "Other reports reply target",
  },
  "cases.business_reply_hours": {
    type: "integer",
    clientVisible: false,
    decision: "D48",
    seed: 48,
    description: "Business reply deadline",
  },
  "support.reply_hours": {
    type: "json",
    clientVisible: false,
    decision: "D49",
    seed: { business: 24, student: 48 },
    description: "Support reply targets",
  },
  "support.whatsapp_hours": {
    type: "json",
    clientVisible: true,
    decision: "D49",
    seed: { days: "mon-fri", from: "09:00", to: "18:00", tz: "Europe/London" },
    description: "WhatsApp support hours",
  },
  "retention.closed_cases_months": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 24,
    description: "Closed cases kept",
  },
  "retention.redemptions_anonymise_months": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 36,
    description: "Redemptions anonymised after",
  },
  "retention.rejected_id_days": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 30,
    description: "Rejected ID photos deleted after",
  },
  "retention.location_hours": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 24,
    description: "Raw coordinates kept",
  },
  "retention.inactive_months": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 24,
    description: "Inactive account threshold",
  },
  "retention.inactive_grace_days": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 30,
    description: "Warning before deletion",
  },
  "retention.audit_months": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 24,
    description: "Audit and message logs kept (proposed)",
  },
  "retention.inbox_months": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 12,
    description: "In-app inbox kept",
  },
  "retention.privacy_complaints_months": {
    type: "integer",
    clientVisible: false,
    decision: "D50",
    seed: 24,
    description: "Privacy complaints kept after closure",
  },
  "waitlist.min_offers": {
    type: "integer",
    clientVisible: true,
    decision: "D51",
    seed: 5,
    description: "Show waitlist below this many offers",
  },
  "waitlist.radius_km": {
    type: "integer",
    clientVisible: true,
    decision: "D51",
    seed: 10,
    description: "Waitlist check radius",
  },
  "holidays.uk": {
    type: "json",
    clientVisible: false,
    decision: "D52",
    seed: [{ from: "12-15", to: "01-07" }, { easter_days: 10 }, { from: "06-15", to: "09-15" }],
    description: "UK holiday periods (P2 hometown offers)",
  },
  "i18n.languages": {
    type: "json",
    clientVisible: false,
    decision: "D53",
    seed: { GB: ["en"], IN: ["en", "hi"], CH: ["en", "de", "fr"] },
    description: "Languages per market",
  },
  "quality.targets": {
    type: "json",
    clientVisible: false,
    decision: "D54",
    seed: { feed_ms: 2000, scan_ms: 1000, wcag: "2.2 AA" },
    description: "Quality targets",
  },
  "ops.recovery": {
    type: "json",
    clientVisible: false,
    decision: "D55",
    seed: { rpo_hours: 24, rto_hours: 4 },
    description: "Recovery targets",
  },
  "legal.notice_days": {
    type: "integer",
    clientVisible: false,
    decision: "D56",
    seed: 30,
    description: "Advance notice for material or adverse terms changes",
  },
  "cookies.reprompt_months": {
    type: "integer",
    clientVisible: true,
    decision: "D57",
    seed: 12,
    description: "Cookie consent re-prompt interval",
  },
  "privacy_complaints.ack_days": {
    type: "integer",
    clientVisible: false,
    decision: "D58",
    seed: 30,
    description: "Days to acknowledge a privacy complaint",
  },
  "privacy_complaints.alert_day": {
    type: "integer",
    clientVisible: false,
    decision: "D58",
    seed: 21,
    description: "Day on which an unacknowledged complaint alerts admins",
  },
  "acting_owner.reminder_days": {
    type: "integer",
    clientVisible: false,
    decision: "D62",
    seed: 60,
    description: "Owner-invite reminder for acting owners",
  },
  // Operational keys used by RPCs and jobs
  "scan.session_minutes": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 2,
    description: "Scan session lifetime",
  },
  "scan.max_actions": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 10,
    description: "Actions per scan session",
  },
  "feed.here_accuracy_max_m": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 100,
    description: '"You\'re here" accuracy limit',
  },
  "map.cluster_threshold": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 2000,
    description: "Pins before server clustering",
  },
  "fraud.stamps_per_device_hour": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 60,
    description: "Fraud flag: stamps per device per hour",
  },
  "fraud.partner_signups_hour": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 50,
    description: "Fraud flag: referrals per partner per hour",
  },
  "staff_devices.cleanup_idle_hours": {
    type: "integer",
    clientVisible: false,
    decision: null,
    seed: 24,
    description:
      "Hours an anonymous staff-device user must be unused (never linked or revoked, no session refresh) before the weekly clean-up deletes it (OQ-GAP-11)",
  },
  "retention.waitlist_guest_days_after_launch": {
    type: "integer",
    clientVisible: false,
    decision: "D78",
    seed: 90,
    description:
      "Days after the requested city launches before an unconverted guest waitlist entry is deleted (unless opted in to general updates)",
  },
  // 0024 (OQ-LEG-14): a legal ceiling. A CHECK refuses any value above 365 and the job applies
  // least(…, 365), so the setting may only shorten it.
  "retention.waitlist_guest_days_no_launch": {
    type: "integer",
    clientVisible: false,
    decision: "D78",
    seed: 365,
    description:
      "Days after sign-up before an unconverted guest waitlist entry with no known or no scheduled city is deleted (unless opted in to general updates). At most 365 (OQ-LEG-14)",
  },
} as const satisfies Record<string, SettingDefinition>;

export type SettingKey = keyof typeof SETTINGS;

/** Decision references used by at least one setting. */
export type SettingDecision = NonNullable<(typeof SETTINGS)[SettingKey]["decision"]>;

/** Keys returned to the apps by `get_client_settings()` (`client_visible = true`). */
export type ClientSettingKey = {
  [K in SettingKey]: (typeof SETTINGS)[K]["clientVisible"] extends true ? K : never;
}[SettingKey];

interface SettingTypeMap {
  number: number;
  integer: number;
  boolean: boolean;
  string: string;
  "string[]": readonly string[];
  json: unknown;
}

/** TypeScript type of a setting's value. */
export type SettingValue<K extends SettingKey> = SettingTypeMap[(typeof SETTINGS)[K]["type"]];

/**
 * Parsed client settings. Every key is optional: a key the server did not send, or sent with a
 * value of the wrong type, is absent.
 */
export type ClientSettings = { readonly [K in ClientSettingKey]?: SettingValue<K> };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];

export const CLIENT_SETTING_KEYS = SETTING_KEYS.filter(
  (key) => SETTINGS[key].clientVisible,
) as ClientSettingKey[];

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

export function isClientSettingKey(key: string): key is ClientSettingKey {
  return isSettingKey(key) && SETTINGS[key].clientVisible;
}

/** Checks a raw JSON value against a setting type. */
export function matchesSettingType(type: SettingType, value: unknown): boolean {
  switch (type) {
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "string[]":
      return Array.isArray(value) && value.every((item) => typeof item === "string");
    case "json":
      return value !== undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses the JSON object returned by `get_client_settings()` (0011_helpers.sql:512).
 *
 * - Unknown keys (including server-only keys, should one ever leak) are ignored.
 * - A value of the wrong type is dropped on its own; the rest still parse.
 * - Never throws: anything that is not a plain object yields `{}`.
 *
 * Display only (CLAUDE.md rule 1): the server enforces every limit itself.
 */
export function parseClientSettings(raw: unknown): ClientSettings {
  const out: Record<string, unknown> = {};
  if (!isPlainObject(raw)) return out;
  for (const key of CLIENT_SETTING_KEYS) {
    if (!Object.hasOwn(raw, key)) continue;
    const value = raw[key];
    if (matchesSettingType(SETTINGS[key].type, value)) {
      out[key] = Array.isArray(value) ? Object.freeze([...value]) : value;
    }
  }
  return out as ClientSettings;
}

/**
 * Client setting for display, falling back to the 0019 seed when the server did not send a
 * usable value (for example offline before the first sync). Never use the result to allow or
 * refuse an action (CLAUDE.md rule 1).
 */
export function clientSettingOrSeed<K extends ClientSettingKey>(
  settings: ClientSettings,
  key: K,
): SettingValue<K> {
  const value = settings[key];
  return (value === undefined ? SETTINGS[key].seed : value) as SettingValue<K>;
}
