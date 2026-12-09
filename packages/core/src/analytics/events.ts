// The typed analytics event catalogue: single source of truth for every PostHog event name and
// its properties. Source: docs/architecture/analytics-events.md (the "dictionary") §3.1–3.17,
// with the founder decisions of 2026-12-08 applied (§2.8, D69; dictionary §9a P1–P9). Each
// entry's `section` is the dictionary section it is transcribed from.
//
// New events need a PR that updates the dictionary and this file (dictionary §1). The drift test
// in packages/core/test/analytics/catalogue-drift.test.ts parses the dictionary and fails if the
// two disagree, and checks the generated event count in the dictionary header
// (formatEventCountSentence; `pnpm --filter @stuco/core docs:event-count` rewrites it).
//
// Transcription rules (applied mechanically):
//  1. One row, one event: paired rows were split (D69 P2).
//  2. Properties are required unless the doc types them `|null`; nullable props are optional.
//  3. Types: `str`→string, `int`→int, `num`→number, `bool`→boolean, `uuid`→uuid,
//     `str[]`→string[], `uuid[]`→uuid[], `enum`→enum.
//  4. `enum=a|b|c` is a closed enum. Lists that mirror a DB enum are built from domain/enums.ts
//     (D69 P3), so a DB enum change surfaces in the drift test. A bare `enum`, or `enum=x` with a
//     single value (the doc's `name:type=example` form), is an OPEN enum: any lower snake_case
//     token, typed `string`. The single value is kept as `example`. Exception: `distance_band`
//     uses the §3.3 / §10 distance band list.
//  5. Shorthand cells such as "`offer_id`, `business_id`, `branch_id:uuid`": an untyped prop
//     named in the §2 global table takes the global type (`via: "global"`); any other untyped
//     prop takes the base type of the next typed prop (`via: "group"`), never its values or
//     `|null`.
//  6. Parenthetical notes in a Properties cell are commentary, not properties.
//  7. PostHog built-ins (`$screen`, `$pageview`, §3.16) are not custom events: they are listed in
//     POSTHOG_BUILT_IN_EVENTS instead.
//  8. §3.17 P2 events are `dormant: true`. The doc gives their prop names but no types; types
//     come from the §1 naming rules and the same-named typed prop elsewhere (`via: "naming_rule"`).
//  9. Values that are outcomes of an API call use the API error codes (D69 P1).
//  10. `S∅` system counters carry no identifier (no uuid prop, no `_id` key; A9, D69 P8).

import type { ErrorCode } from "../constants/errors.ts";
import {
  AUDIENCE_VALUES,
  CASE_OUTCOME_VALUES,
  CASE_PRIORITY_VALUES,
  CASE_REASON_VALUES,
  CHECK_METHOD_VALUES,
  PARTNER_TYPE_VALUES,
  PLAN_CODE_VALUES,
  QUANTITY_MODE_VALUES,
  REDEMPTION_METHOD_VALUES,
  REDEMPTION_MODE_VALUES,
  TEAM_ROLE_VALUES,
  USE_FREQUENCY_VALUES,
  USER_TIER_VALUES,
  VERIFICATION_METHOD_VALUES,
} from "../domain/enums.ts";
import { GEO_RESULT_VALUES } from "../domain/checks.ts";
import type { EventSpec, PropsOf } from "./spec.ts";

/**
 * `redemption_failed.reason`: the API error codes `redeem_offer` and the redeem Edge Functions
 * can return (D69 P1; API Part 1 §2.4–§2.5).
 */
export const REDEMPTION_FAILURE_REASONS = [
  "not_found",
  "not_live",
  "not_started",
  "ended",
  "tier_locked",
  "age_restricted",
  "outside_valid_times",
  "already_used",
  "cooldown",
  "sold_out",
  "sold_out_branch",
  "daily_limit",
  "daily_limit_branch",
  "too_far",
  "location_unconfirmed",
  "location_stale",
  "swipe_not_allowed",
  "method_not_allowed",
  "method_not_supported",
  "branch_required",
  "not_at_branch",
  "account_inactive",
  "device_revoked",
  "business_inactive",
] as const satisfies readonly ErrorCode[];

/** Feed rows returned by `compute_feed` (0014_rpc_discovery_workflow.sql:276-330). */
export const FEED_ROWS = [
  "going_fast",
  "starting_soon",
  "first_visits",
  "top_picks",
  "open_now",
  "ending_soon",
  "favourites",
] as const;

/** `affiliate_offers.network` CHECK (0010_growth_events.sql:58). */
export const AFFILIATE_NETWORKS = ["awin", "rakuten", "impact", "cj", "other"] as const;

/** Sign-in methods (Supabase Auth providers used by STUCO). */
const AUTH_METHODS = ["apple", "google", "email"] as const;

/** Distance bands. Source: analytics-events.md §3.3 "Distance bands" note and §10 `DistanceBand`. */
export const DISTANCE_BANDS = ["0_15m", "15_50m", "50_200m", "200m_1km", "1_5km", "5km_plus"] as const;
export type DistanceBand = (typeof DISTANCE_BANDS)[number];

/**
 * PostHog built-in events (§3.16). Captured by the SDK's screen/pageview calls, not by
 * buildEvent. `$screen_name` must have route parameters removed (A7, §8).
 */
export const POSTHOG_BUILT_IN_EVENTS = {
  $screen: { src: "C", section: "3.16", props: { $screen_name: { type: "string" } } },
  $pageview: { src: "C", section: "3.16", props: { $screen_name: { type: "string" } } },
} as const satisfies Record<string, EventSpec>;
export type PostHogBuiltInEvent = keyof typeof POSTHOG_BUILT_IN_EVENTS;

const STR = { type: "string" } as const;
const INT = { type: "int" } as const;
const NUM = { type: "number" } as const;
const BOOL = { type: "boolean" } as const;
const UUID = { type: "uuid" } as const;
const STR_LIST = { type: "string[]" } as const;
const UUID_LIST = { type: "uuid[]" } as const;
const OPEN_ENUM = { type: "enum" } as const;

function enumOf<const V extends readonly string[]>(
  ...values: V
): { readonly type: "enum"; readonly values: V } {
  return { type: "enum", values };
}

function nullable<const P extends object>(prop: P): P & { readonly nullable: true } {
  return { ...prop, nullable: true };
}

const AUDIENCE = enumOf(...AUDIENCE_VALUES);
const CHECK_METHOD = enumOf(...CHECK_METHOD_VALUES);
const REDEMPTION_MODE = enumOf(...REDEMPTION_MODE_VALUES);
const FREQUENCY = enumOf(...USE_FREQUENCY_VALUES);
const REDEMPTION_METHOD = enumOf(...REDEMPTION_METHOD_VALUES);
const GEO_RESULT = enumOf(...GEO_RESULT_VALUES);
const PLAN = enumOf(...PLAN_CODE_VALUES);
const PARTNER_TYPE = enumOf(...PARTNER_TYPE_VALUES);
const TIER = enumOf(...USER_TIER_VALUES);
const TEAM_ROLE = enumOf(...TEAM_ROLE_VALUES);
const AUTH_METHOD = enumOf(...AUTH_METHODS);
const FEED_ROW = enumOf(...FEED_ROWS);
const NETWORK = enumOf(...AFFILIATE_NETWORKS);
const ACTOR = enumOf("business", "stuco", "system");
const CODE_SOURCE = enumOf("link", "typed", "pasted", "install_referrer");
const PAGE_ENTRY = enumOf("map", "deal", "link", "search", "qr_sticker");
const SAVE_SURFACE = enumOf("feed", "map", "search", "branch_page", "deal");

export const ANALYTICS_EVENTS = {
  // §3.1
  signup_started: {
    src: "C",
    section: "3.1",
    props: { method: AUTH_METHOD, has_ref_link: BOOL },
  },
  signup_code_requested: { src: "C", section: "3.1", props: { is_resend: BOOL } },
  signup_code_verified: { src: "C", section: "3.1", props: { attempts: INT } },
  signup_code_failed: { src: "C", section: "3.1", props: { reason: enumOf("wrong", "expired", "locked") } },
  profile_completed: { src: "C", section: "3.1", props: { is_18_plus: BOOL, marketing_opt_in: BOOL } },
  student_intent_set: { src: "C", section: "3.1", props: { intent: BOOL } },
  location_permission_responded: {
    src: "C",
    section: "3.1",
    props: { result: enumOf("granted", "denied", "city_chosen") },
  },
  signup_completed: {
    src: "S",
    section: "3.1",
    props: { method: AUTH_METHOD, student_intent: BOOL, has_partner_code: BOOL, duration_s: INT },
  },
  signup_blocked: {
    src: "S",
    section: "3.1",
    props: { reason: enumOf("under_minimum_age", "install_signup_limit", "login_email_in_use") },
  },
  partner_code_applied: {
    src: "S",
    section: "3.1",
    props: {
      code_source: CODE_SOURCE,
      partner_id: UUID,
      partner_type: PARTNER_TYPE,
    },
  },
  partner_code_rejected: {
    src: "C",
    section: "3.1",
    props: {
      code_source: CODE_SOURCE,
      reason: enumOf("partner_code_invalid", "referral_already_recorded", "referral_window_closed"),
    },
  },
  login_completed: { src: "C", section: "3.1", props: { method: AUTH_METHOD } },
  identity_linked: { src: "S", section: "3.1", props: { provider: AUTH_METHOD } },
  identity_unlinked: { src: "S", section: "3.1", props: { provider: AUTH_METHOD } },
  onboarding_tip_viewed: { src: "C", section: "3.1", props: { tip_index: INT, skipped: BOOL } },
  device_registered: { src: "S", section: "3.1", props: { is_new_device: BOOL, revoked_count: INT } },
  device_signed_out: { src: "S", section: "3.1", props: { reason: enumOf("user", "device_limit") } },
  account_deletion_requested: { src: "S", section: "3.1", props: { days_since_signup: INT } },
  account_deletion_cancelled: { src: "S", section: "3.1", props: { days_since_signup: INT } },
  data_export_requested: { src: "S", section: "3.1", props: {} },
  settings_changed: {
    src: "C",
    section: "3.1",
    props: { setting: enumOf("show_student_offers", "marketing_opt_in", "interests"), value: BOOL },
  },
  interests_set: { src: "C", section: "3.1", props: { count: INT, category_ids: UUID_LIST } },

  // §3.2
  verification_started: {
    src: "C",
    section: "3.2",
    props: { entry: enumOf("signup", "settings", "locked_offer", "started_studying") },
  },
  verification_code_sent: { src: "S", section: "3.2", props: { university_id: UUID } },
  verification_completed: {
    src: "S",
    section: "3.2",
    props: {
      university_id: UUID,
      method: enumOf(...VERIFICATION_METHOD_VALUES),
      days_since_signup: INT,
      is_renewal: BOOL,
    },
  },
  verification_failed: {
    src: "S",
    section: "3.2",
    props: {
      reason: enumOf(
        "wrong_code",
        "code_expired",
        "too_many_attempts",
        "university_email_in_use",
        "unknown_domain",
        "staff_domain",
      ),
    },
  },
  domain_requested: { src: "S", section: "3.2", props: { domain: STR } },
  started_studying_tapped: { src: "C", section: "3.2", props: {} },
  tier_changed: {
    src: "S",
    section: "3.2",
    props: { from: TIER, to: TIER, reason: enumOf("verified", "expired", "reverified", "admin") },
  },
  verification_reminder_sent: { src: "S", section: "3.2", props: { days_left: INT } },
  alumni_chosen: { src: "C", section: "3.2", props: {} },
  hometown_set: {
    src: "C",
    section: "3.2",
    props: { country: STR, prompt: enumOf("after_redemption", "holiday", "other_city", "settings") },
  },

  // §3.3
  feed_viewed: {
    src: "C",
    section: "3.3",
    props: {
      rows_shown: STR_LIST,
      offer_count: INT,
      location_source: enumOf("gps", "city", "ip"),
      radius_m: INT,
      load_ms: INT,
      from_cache: BOOL,
    },
  },
  feed_row_scrolled: { src: "C", section: "3.3", props: { row: FEED_ROW, max_index: INT } },
  offer_card_tapped: {
    src: "C",
    section: "3.3",
    props: {
      offer_id: UUID,
      row: nullable(FEED_ROW),
      position: INT,
      surface: enumOf("feed", "map", "search", "branch_page"),
    },
  },
  youre_here_shown: { src: "C", section: "3.3", props: { branch_id: UUID, offers_count: INT } },
  youre_here_tapped: { src: "C", section: "3.3", props: { branch_id: UUID, offer_id: UUID } },
  map_viewed: {
    src: "C",
    section: "3.3",
    props: { zoom: INT, pins_count: INT, mode: enumOf("points", "clusters") },
  },
  map_pin_tapped: { src: "C", section: "3.3", props: { branch_id: UUID } },
  map_area_searched: { src: "C", section: "3.3", props: { pins_count: INT } },
  filter_applied: { src: "C", section: "3.3", props: { filters: STR_LIST, category_count: INT } },
  search_performed: {
    src: "C",
    section: "3.3",
    props: { query_length: INT, results_count: INT, has_location: BOOL, matched_category_id: nullable(UUID) },
  },
  search_result_tapped: { src: "C", section: "3.3", props: { offer_id: UUID, position: INT } },
  search_returned_empty: { src: "C", section: "3.3", props: { query_length: INT } },
  offer_viewed: {
    src: "C",
    section: "3.3",
    props: {
      offer_id: { ...UUID, via: "group" },
      business_id: { ...UUID, via: "global" },
      branch_id: nullable(UUID),
      audience: AUDIENCE,
      check_method: CHECK_METHOD,
      redemption_mode: REDEMPTION_MODE,
      frequency: FREQUENCY,
      is_limited: BOOL,
      state: enumOf("redeemable", "locked", "scheduled", "cooldown", "used", "sold_out", "outside_times"),
      distance_band: { type: "enum", values: DISTANCE_BANDS, via: "distance_bands", example: "15_50m" },
    },
  },
  offer_locked_tapped: { src: "C", section: "3.3", props: { offer_id: UUID } },
  brand_page_viewed: {
    src: "C",
    section: "3.3",
    props: { business_id: UUID, entry: PAGE_ENTRY },
  },
  branch_page_viewed: {
    src: "C",
    section: "3.3",
    props: {
      business_id: { ...UUID, via: "global" },
      branch_id: UUID,
      entry: PAGE_ENTRY,
    },
  },
  waitlist_shown: { src: "C", section: "3.3", props: { city_slug: STR } },
  waitlist_joined: {
    src: "S",
    section: "3.3",
    props: { city_slug: nullable(STR), city_name_normalised: STR },
  },
  business_suggested: { src: "S", section: "3.3", props: { has_place_id: BOOL } },

  // §3.4
  digital_id_opened: {
    src: "C",
    section: "3.4",
    props: { is_offline: BOOL, clock_offset_band: enumOf("lt_30s", "30_90s", "gt_90s") },
  },
  redeem_tapped: {
    src: "C",
    section: "3.4",
    props: { offer_id: UUID, check_method: CHECK_METHOD, redemption_mode: REDEMPTION_MODE },
  },
  offer_qr_shown: { src: "C", section: "3.4", props: { offer_id: UUID } },
  redemption_confirmed: {
    src: "S",
    section: "3.4",
    props: {
      offer_id: { ...UUID, via: "group" },
      business_id: { ...UUID, via: "global" },
      branch_id: nullable(UUID),
      method: REDEMPTION_METHOD,
      geo_result: GEO_RESULT,
      distance_band: { type: "enum", values: DISTANCE_BANDS, via: "distance_bands" },
      audience: AUDIENCE,
      frequency: FREQUENCY,
      is_first_visit: BOOL,
      is_first_ever: BOOL,
      is_limited: BOOL,
      latency_ms: INT,
    },
  },
  redemption_failed: {
    src: "S",
    section: "3.4",
    props: {
      offer_id: UUID,
      method: REDEMPTION_METHOD,
      reason: enumOf(...REDEMPTION_FAILURE_REASONS),
      geo_result: GEO_RESULT,
    },
  },
  code_revealed: {
    src: "S",
    section: "3.4",
    props: { offer_id: UUID, kind: enumOf("till", "online"), counted: BOOL },
  },
  confirmation_screen_closed: {
    src: "C",
    section: "3.4",
    props: { method: REDEMPTION_METHOD, geo_result: GEO_RESULT, seconds_on_screen: INT },
  },
  redemption_undone: {
    src: "S",
    section: "3.4",
    props: {
      method: REDEMPTION_METHOD,
      seconds_since: INT,
      actor_role: enumOf("staff_device", ...TEAM_ROLE_VALUES),
    },
  },
  store_refused_explainer_shown: { src: "C", section: "3.4", props: { offer_id: UUID } },
  clock_skew_warning_shown: {
    src: "C",
    section: "3.4",
    props: { clock_offset_band: enumOf("lt_30s", "30_90s", "gt_90s") },
  },

  // §3.5
  scheduled_offer_viewed: {
    src: "C",
    section: "3.5",
    props: {
      offer_id: UUID,
      seconds_to_start_band: enumOf("lt_1h", "1_24h", "gt_24h"),
      is_launch_schedule: BOOL,
    },
  },
  offer_sold_out: {
    src: "S∅",
    section: "3.5",
    props: { scope: enumOf(...QUANTITY_MODE_VALUES), quantity: INT, minutes_to_sell_out: INT },
  },
  sold_out_alternative_tapped: {
    src: "C",
    section: "3.5",
    props: { offer_id: { ...UUID, via: "group" }, branch_id: UUID },
  },

  // §3.6
  stamp_added: {
    src: "S",
    section: "3.6",
    props: {
      template_id: { ...UUID, via: "group" },
      business_id: { ...UUID, via: "global" },
      branch_id: UUID,
      count: INT,
      card_progress: INT,
      stamps_required: INT,
      actor_role: enumOf("staff_device", ...TEAM_ROLE_VALUES),
      is_card_filled: BOOL,
    },
  },
  stamp_undone: { src: "S", section: "3.6", props: { count: INT, seconds_since: INT } },
  stamp_corrected: {
    src: "S",
    section: "3.6",
    props: { delta: INT, actor_role: TEAM_ROLE, has_reason: BOOL },
  },
  punch_card_completed: {
    src: "S",
    section: "3.6",
    props: { template_id: UUID, stamps_required: INT, days_to_complete: INT },
  },
  reward_redeemed: {
    src: "S",
    section: "3.6",
    props: { template_id: UUID, days_since_ready: INT, in_grace: BOOL },
  },
  punch_cards_viewed: { src: "C", section: "3.6", props: { cards_count: INT, is_offline: BOOL } },
  loyalty_toggled: { src: "S", section: "3.6", props: { enabled: BOOL, cards_affected: INT } },

  // §3.7
  report_started: {
    src: "C",
    section: "3.7",
    props: { entry: enumOf("deal", "branch", "history", "error", "store_refused") },
  },
  report_submitted: {
    src: "S",
    section: "3.7",
    props: {
      reason: enumOf(...CASE_REASON_VALUES),
      priority: enumOf(...CASE_PRIORITY_VALUES),
      attached_to_existing: BOOL,
      has_photo: BOOL,
      has_comment: BOOL,
    },
  },
  case_business_replied: {
    src: "S",
    section: "3.7",
    props: { hours_to_reply: NUM, marked_fixed: BOOL, actor_role: TEAM_ROLE },
  },
  case_student_replied: { src: "S", section: "3.7", props: {} },
  case_escalated: { src: "S∅", section: "3.7", props: { case_priority: enumOf(...CASE_PRIORITY_VALUES) } },
  case_resolved: {
    src: "S",
    section: "3.7",
    props: {
      outcome: enumOf(...CASE_OUTCOME_VALUES),
      upheld: BOOL,
      hours_to_resolve: NUM,
      given_back_count: INT,
    },
  },
  strike_issued: {
    src: "S",
    section: "3.7",
    props: { business_id: { ...UUID, via: "global" }, offer_id: UUID, caused_pause: BOOL },
  },
  appeal_submitted: {
    src: "S",
    section: "3.7",
    isNew: true,
    props: {
      appellant_type: enumOf("business", "partner"),
      subject_type: enumOf("case", "strike", "auto_pause", "earning", "partner_suspension"),
      days_since_decision: INT,
    },
  },
  appeal_decided: {
    src: "S∅",
    section: "3.7",
    isNew: true,
    props: {
      appellant_type: enumOf("business", "partner"),
      outcome: enumOf("upheld", "overturned"),
      working_days_to_reply: INT,
      within_sla: BOOL,
    },
  },

  // §3.8
  offer_saved: { src: "C", section: "3.8", props: { offer_id: UUID, surface: SAVE_SURFACE } },
  offer_unsaved: { src: "C", section: "3.8", props: { offer_id: UUID, surface: SAVE_SURFACE } },
  business_followed: {
    src: "C",
    section: "3.8",
    props: { business_id: UUID, scope: enumOf("branch", "all") },
  },
  business_unfollowed: {
    src: "C",
    section: "3.8",
    props: { business_id: UUID, scope: enumOf("branch", "all") },
  },
  content_shared: {
    src: "C",
    section: "3.8",
    props: { object: enumOf("offer", "branch", "event"), object_id: UUID },
  },
  share_link_opened: {
    src: "C",
    section: "3.8",
    props: { object: enumOf("offer", "branch", "event"), is_app_installed: BOOL },
  },
  history_viewed: { src: "C", section: "3.8", props: { items_count: INT } },
  redemption_feedback_given: {
    src: "C",
    section: "3.8",
    props: { offer_id: UUID, rating: enumOf("up", "down") },
  },
  app_rating_prompt_shown: { src: "C", section: "3.8", props: {} },
  app_rating_prompt_responded: {
    src: "C",
    section: "3.8",
    props: { response: enumOf("rated", "dismissed") },
  },
  inbox_opened: { src: "C", section: "3.8", props: { unread_count: INT } },
  inbox_message_opened: { src: "C", section: "3.8", props: { type_key: STR } },
  help_article_viewed: {
    src: "C",
    section: "3.8",
    props: {
      article_slug: STR,
      audience: enumOf("student", "business"),
      entry: enumOf("menu", "in_context", "error"),
    },
  },
  support_contact_submitted: {
    src: "C",
    section: "3.8",
    // `topic` stays open until the founder lists support topics (OQ-GAP-97).
    props: {
      channel: enumOf("form", "whatsapp"),
      topic: OPEN_ENUM,
      audience: enumOf("student", "business", "partner"),
    },
  },

  // §3.9
  events_tab_viewed: { src: "C", section: "3.9", props: { is_coming_soon: BOOL } },
  event_viewed: {
    src: "C",
    section: "3.9",
    props: { event_id: UUID, badge: enumOf("popup", "meetup", "social") },
  },
  event_interest_marked: { src: "C", section: "3.9", props: { event_id: UUID, value: BOOL } },
  event_calendar_added: { src: "C", section: "3.9", props: { event_id: UUID } },

  // §3.10
  online_offer_viewed: {
    src: "C",
    section: "3.10",
    props: { affiliate_offer_id: UUID, brand_name: STR, network: NETWORK },
  },
  affiliate_link_clicked: {
    src: "S",
    section: "3.10",
    props: { affiliate_offer_id: UUID, network: NETWORK, audience: AUDIENCE },
  },
  online_code_revealed: { src: "S", section: "3.10", props: { affiliate_offer_id: UUID } },

  // §3.11
  business_signup_started: {
    src: "C",
    section: "3.11",
    props: { entry: enumOf("landing", "claim", "join", "student_app_link"), utm_source: nullable(STR) },
  },
  business_place_selected: { src: "C", section: "3.11", props: { from_google: BOOL } },
  business_duplicate_detected: {
    src: "C",
    section: "3.11",
    props: { action: enumOf("request_access", "cancelled") },
  },
  business_owner_question_answered: { src: "C", section: "3.11", props: { is_owner: BOOL } },
  business_signup_step_completed: {
    src: "C",
    section: "3.11",
    props: {
      step: INT,
      step_name: enumOf("find", "account", "branding", "check_method", "first_offer", "plan"),
      duration_s: INT,
    },
  },
  business_check_method_chosen: {
    src: "C",
    section: "3.11",
    props: { redemption_mode: REDEMPTION_MODE },
  },
  business_signup_submitted: {
    src: "S",
    section: "3.11",
    props: {
      is_acting_owner: BOOL,
      plan_chosen: PLAN,
      has_first_offer: BOOL,
      branch_count: INT,
      duration_s: INT,
    },
  },
  business_approved: { src: "S", section: "3.11", props: { actor: ACTOR, hours_in_queue: NUM } },
  business_went_live: {
    src: "S",
    section: "3.11",
    props: { hours_signup_to_live: NUM, path: enumOf("self_serve", "claimed", "admin_created") },
  },
  business_first_redemption_recorded: { src: "S", section: "3.11", props: { days_live_to_first: INT } },
  go_live_checklist_item_completed: {
    src: "C",
    section: "3.11",
    props: {
      item: enumOf("logo", "first_offer", "first_visit_offer", "hours", "check_method", "staff", "sticker"),
      percent: INT,
    },
  },
  claim_invite_opened: { src: "C", section: "3.11", props: { days_since_invite: INT } },
  claim_completed: { src: "S", section: "3.11", props: { days_since_invite: INT } },
  join_brand_requested: { src: "S", section: "3.11", props: {} },
  join_brand_decided: { src: "S", section: "3.11", props: { approved: BOOL, hours_to_decide: NUM } },
  owner_invite_sent: { src: "S", section: "3.11", props: {} },
  owner_handover_completed: { src: "S", section: "3.11", props: { days_acting: INT } },
  branch_added: { src: "S", section: "3.11", props: { branch_count: INT, plan: PLAN } },
  manager_invited: {
    src: "S",
    section: "3.11",
    props: { branch_scope: enumOf("all", "selected"), branch_count: INT },
  },
  manager_invite_accepted: {
    src: "S",
    section: "3.11",
    props: { branch_scope: enumOf("all", "selected"), branch_count: INT },
  },
  manager_permissions_changed: { src: "S", section: "3.11", props: { changed: STR_LIST } },
  ownership_transferred: { src: "S", section: "3.11", props: {} },
  marketing_kit_downloaded: {
    src: "C",
    section: "3.11",
    props: { asset: enumOf("sticker", "poster", "social"), branch_id: UUID },
  },
  business_stats_viewed: {
    src: "C",
    section: "3.11",
    props: { range: enumOf("today", "week", "month", "custom"), surface: enumOf("business_app", "portal") },
  },
  issues_inbox_viewed: { src: "C", section: "3.11", props: { open_count: INT } },
  business_marketing_opt_out_set: { src: "S", section: "3.11", isNew: true, props: { value: BOOL } },
  business_closed: {
    src: "S",
    section: "3.11",
    isNew: true,
    props: { cards_expired: INT, offers_ended: INT, plan: PLAN },
  },

  // §3.12
  offer_create_started: {
    src: "C",
    section: "3.12",
    props: {
      entry: enumOf("quick_create", "full", "run_again", "copy"),
      surface: enumOf("business_app", "portal"),
    },
  },
  quick_create_template_selected: { src: "C", section: "3.12", props: { template_key: STR } },
  quick_create_step_completed: { src: "C", section: "3.12", props: { step: INT, duration_s: INT } },
  offer_more_options_opened: { src: "C", section: "3.12", props: {} },
  till_code_warning_shown: { src: "C", section: "3.12", props: { proceeded: BOOL } },
  offer_draft_saved: { src: "C", section: "3.12", props: { is_quick_create: BOOL } },
  offer_submitted: {
    src: "S",
    section: "3.12",
    props: {
      template_key: nullable(STR),
      audience: AUDIENCE,
      check_method: CHECK_METHOD,
      redemption_mode: REDEMPTION_MODE,
      frequency: FREQUENCY,
      is_limited: BOOL,
      quantity_mode: enumOf(...QUANTITY_MODE_VALUES),
      has_schedule: BOOL,
      actor_role: TEAM_ROLE,
      seconds_to_create: INT,
      next_status: enumOf("pending_review", "awaiting_owner"),
    },
  },
  offer_owner_reviewed: { src: "S", section: "3.12", props: { approved: BOOL } },
  offer_moderated: {
    src: "S",
    section: "3.12",
    props: {
      entity: enumOf("offer", "punch_card_template", "business", "branch"),
      action: enumOf("approve", "approve_with_edits", "request_changes", "reject", "pause", "archive"),
      hours_in_queue: NUM,
      is_live_edit: BOOL,
    },
  },
  offer_edited_by_stuco: {
    src: "S",
    section: "3.12",
    props: { change_size: enumOf("minor", "major"), fields_count: INT },
  },
  offer_live_edit_submitted: {
    src: "S",
    section: "3.12",
    props: { fields_applied: STR_LIST, fields_pending: STR_LIST },
  },
  offer_paused: { src: "S", section: "3.12", props: { actor: ACTOR } },
  offer_resumed: { src: "S", section: "3.12", props: { actor: ACTOR } },
  offer_copied_to_branches: { src: "C", section: "3.12", props: { branch_count: INT } },
  plan_limit_hit: {
    src: "S",
    section: "3.12",
    props: { limit: enumOf("offers", "locations", "devices"), plan: PLAN },
  },
  punch_card_template_submitted: {
    src: "S",
    section: "3.12",
    props: { stamps_required: INT, audience: AUDIENCE },
  },

  // §3.13
  staff_device_link_created: { src: "S", section: "3.13", props: { branch_id: UUID } },
  staff_device_linked: { src: "S", section: "3.13", props: { seconds_to_claim: INT } },
  staff_device_revoked: {
    src: "S",
    section: "3.13",
    props: { actor: ACTOR, actor_role: nullable(TEAM_ROLE) },
  },
  scan_performed: {
    src: "S",
    section: "3.13",
    props: {
      token_type: enumOf("offer_qr", "id_qr", "backup_code"),
      result: enumOf(
        "ok",
        "qr_expired",
        "qr_invalid",
        "qr_replayed",
        "device_revoked",
        "device_not_linked",
        "account_inactive",
      ),
      latency_ms: INT,
    },
  },
  scan_action_taken: {
    src: "S",
    section: "3.13",
    props: { action: enumOf("redeem", "stamp", "reward"), actions_in_session: INT },
  },
  backup_code_entry_opened: { src: "C", section: "3.13", props: { after_seconds: INT } },
  scan_error_shown: { src: "C", section: "3.13", props: { error_code: STR } },
  training_scan_performed: { src: "C", section: "3.13", props: {} },
  branch_switched: { src: "C", section: "3.13", props: {} },
  today_activity_viewed: { src: "C", section: "3.13", props: { scans_today: INT } },

  // §3.14
  city_launch_page_viewed: {
    src: "C",
    section: "3.14",
    props: { city_slug: STR, places_left: INT, days_to_launch: INT },
  },
  fp_checkout_started: {
    src: "S",
    section: "3.14",
    props: { city_slug: { ...STR, via: "global" }, locations: INT, places_left: INT },
  },
  fp_checkout_blocked: {
    src: "S",
    section: "3.14",
    props: { reason: enumOf("fp_sold_out", "city_required", "city_not_open", "fp_already") },
  },
  founding_partner_activated: {
    src: "S",
    section: "3.14",
    props: { locations: INT, amount_minor: INT, currency: STR, days_signup_to_fp: INT },
  },
  fp_reservation_expired: { src: "S∅", section: "3.14", props: { city_slug: { ...STR, via: "global" } } },
  guarantee_progress_viewed: { src: "C", section: "3.14", props: { percent: INT } },
  renewal_reminder_sent: { src: "S", section: "3.14", props: { days: INT } },
  renewal_choice_made: {
    src: "S",
    section: "3.14",
    props: { choice: enumOf("keep", "free", "loyalty_on", "loyalty_off") },
  },
  subscription_renewed: {
    src: "S",
    section: "3.14",
    props: {
      plan: PLAN,
      has_loyalty: BOOL,
      discount_pct: INT,
      amount_minor: INT,
    },
  },
  subscription_payment_failed: { src: "S", section: "3.14", props: { attempt: INT } },
  subscription_downgraded_to_free: {
    src: "S",
    section: "3.14",
    props: { offers_paused: INT, cards_frozen: INT },
  },
  guarantee_checked: {
    src: "S∅",
    section: "3.14",
    props: { city_slug: { ...STR, via: "global" }, met: BOOL, verified: INT, target: INT },
  },
  billing_mid_term_changed: {
    src: "S",
    section: "3.14",
    isNew: true,
    props: {
      change: enumOf("location_added", "location_removed", "loyalty_on", "loyalty_off"),
      invoiced_now: BOOL,
    },
  },
  fp_launch_date_moved: {
    src: "S∅",
    section: "3.14",
    isNew: true,
    props: { city_slug: { ...STR, via: "global" }, days_moved: INT },
  },
  delayed_launch_refund_requested: { src: "S", section: "3.14", isNew: true, props: { days_delayed: INT } },
  delayed_launch_refund_issued: {
    src: "S∅",
    section: "3.14",
    isNew: true,
    props: { amount_minor: INT, currency: STR },
  },
  stripe_portal_opened: { src: "C", section: "3.14", props: {} },
  invoice_downloaded: { src: "C", section: "3.14", props: {} },

  // §3.15
  partner_application_submitted: {
    src: "S",
    section: "3.15",
    props: { partner_type: PARTNER_TYPE, has_university: BOOL },
  },
  partner_application_blocked: {
    src: "S∅",
    section: "3.15",
    isNew: true,
    props: { reason: enumOf("age_confirmation_required", "partner_code_taken") },
  },
  partner_approved: {
    src: "S",
    section: "3.15",
    props: { partner_type: PARTNER_TYPE, days_to_approve: INT },
  },
  partner_dashboard_viewed: { src: "C", section: "3.15", props: {} },
  partner_kit_downloaded: { src: "C", section: "3.15", props: { asset: enumOf("poster", "story", "post") } },

  // §3.16
  force_update_shown: { src: "C", section: "3.16", props: { blocking: BOOL, min_version: STR } },
  maintenance_screen_shown: { src: "C", section: "3.16", props: {} },
  admin_queue_viewed: { src: "C", section: "3.16", props: { items: INT, oldest_hours: NUM } },

  // §3.17 P2 events: defined now, dormant behind flags. Props are named in the doc but untyped.
  push_permission_prompted: { src: null, section: "3.17", dormant: true, props: {} },
  // `result`: enum, as `location_permission_responded.result` (§3.1).
  push_permission_responded: {
    src: null,
    section: "3.17",
    dormant: true,
    props: { result: { ...OPEN_ENUM, via: "naming_rule" } },
  },
  // `type_key`: string, as `inbox_message_opened.type_key:str=case.update` (§3.8).
  push_opened: {
    src: null,
    section: "3.17",
    dormant: true,
    props: { type_key: { ...STR, via: "naming_rule" } },
  },
  // "(S, `reason`, aggregated daily)". `reason`: enum, as every other `reason` prop in §3.
  notification_held_back: {
    src: "S",
    section: "3.17",
    dormant: true,
    props: { reason: { ...OPEN_ENUM, via: "naming_rule" } },
  },
  // "(from UTM `utm_campaign=weekly_digest`)": a source note, not a property.
  weekly_email_clicked: { src: null, section: "3.17", dormant: true, props: {} },
  // `budget_minor`: int (§1 money in `_minor`; `amount_minor:int`). `radius_km`: number (§1 unit
  // suffix; `radius_m:int` in §3.3 is metres). `days`: int, as `renewal_reminder_sent.days:int`.
  boost_created: {
    src: null,
    section: "3.17",
    dormant: true,
    props: {
      budget_minor: { ...INT, via: "naming_rule" },
      radius_km: { ...NUM, via: "naming_rule" },
      days: { ...INT, via: "naming_rule" },
    },
  },
  boost_results_viewed: { src: null, section: "3.17", dormant: true, props: {} },
  // `placement`: enum (§1 "Enums are lower snake_case strings").
  sponsored_card_tapped: {
    src: null,
    section: "3.17",
    dormant: true,
    props: { placement: { ...OPEN_ENUM, via: "naming_rule" } },
  },
  business_message_requested: { src: null, section: "3.17", dormant: true, props: {} },
  unique_code_revealed: { src: null, section: "3.17", dormant: true, props: {} },
} as const satisfies Record<string, EventSpec>;

/** Every custom event name in the catalogue (including dormant P2 events). */
export type EventName = keyof typeof ANALYTICS_EVENTS;

/** The property object for one event, derived from the runtime catalogue so the two cannot drift. */
export type EventProps<N extends EventName> = PropsOf<(typeof ANALYTICS_EVENTS)[N]["props"]>;

/** Full name → props map, handy for wrappers: `track<E extends EventName>(e: E, p: AnalyticsEvents[E])`. */
export type AnalyticsEvents = { [N in EventName]: EventProps<N> };

export const EVENT_NAMES = Object.keys(ANALYTICS_EVENTS) as EventName[];

export function isEventName(name: string): name is EventName {
  return Object.prototype.hasOwnProperty.call(ANALYTICS_EVENTS, name);
}

/** Look up an event's spec without narrowing the catalogue type. */
export function getEventSpec(name: string): EventSpec | undefined {
  return isEventName(name) ? (ANALYTICS_EVENTS[name] as EventSpec) : undefined;
}

export interface AnalyticsEventCounts {
  /** Live custom events in §3.1–3.16. */
  readonly custom: number;
  /** PostHog built-ins (§3.16). */
  readonly builtIn: number;
  /** Dormant P2 events (§3.17). */
  readonly dormant: number;
}

/** Event counts computed from the catalogue; the dictionary header is generated from them (D69). */
export const ANALYTICS_EVENT_COUNTS: AnalyticsEventCounts = Object.freeze({
  custom: Object.values(ANALYTICS_EVENTS as Record<string, EventSpec>).filter((spec) => spec.dormant !== true)
    .length,
  builtIn: Object.keys(POSTHOG_BUILT_IN_EVENTS).length,
  dormant: Object.values(ANALYTICS_EVENTS as Record<string, EventSpec>).filter(
    (spec) => spec.dormant === true,
  ).length,
});

/** The sentence written between the `generated:event-count` markers of analytics-events.md. */
export function formatEventCountSentence(counts: AnalyticsEventCounts): string {
  return `**${counts.custom} custom events in §3.1–3.16 plus ${counts.builtIn} PostHog built-ins, and ${counts.dormant} dormant P2 events in §3.17**`;
}
