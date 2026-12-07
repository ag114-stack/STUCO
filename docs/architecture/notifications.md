# Notification-ready design (built, switched off)

> Source: STUCO Technical Architecture Document v1.0 — §9.

## 9. Notification-ready design (built, switched off)

**Goal:** at launch we send only essential emails and in-app inbox messages. Push, marketing, business messaging and the weekly email (P2) can then be switched on **by changing settings and flags, not by rewriting code**.

### 9.1 Pipeline

Every message, including essential ones, goes through one Edge Function: `notify`. Nothing else sends email or push directly. This is enforced by code review and a lint rule that blocks importing the Resend or Expo Push SDK outside `functions/notify`.

```mermaid
flowchart LR
  SRC[Caller<br/>RPC, Edge Function, cron, admin] -->|enqueue type, recipients, payload| Q[(private.message_queue)]
  Q --> N[notify Edge Function]
  N --> T{Type registry<br/>enabled? flag on?}
  T -- off --> DROP[log: suppressed_type_off]
  T -- on --> A{Audience resolve<br/>+ eligibility}
  A --> P{Preferences<br/>opt-in, mutes, quiet hours}
  P --> L{Limits engine<br/>daily, weekly, gap,<br/>per business}
  L -- over limit --> HOLD[downgrade to inbox only<br/>or drop, log reason]
  L -- ok --> PR[Priority + dedupe<br/>bundle similar]
  PR --> CH{Channels}
  CH --> INBOX[(notifications<br/>in-app inbox)]
  CH --> EMAIL[Resend]
  CH -.P2.-> PUSH[Expo Push → APNs/FCM]
  INBOX & EMAIL & PUSH --> LOG[(private.message_log)]
```

**Queue:** `private.message_queue` gets a row from callers inside their transaction. A cron job (every minute) or an immediate `pg_net` call triggers `notify`, which processes up to 200 messages per run using `FOR UPDATE SKIP LOCKED`. If the transaction rolls back, no message is sent. A redemption that fails never produces a "confirmed" message.

### 9.2 Type registry (`public.notification_types`)

| Column | Purpose |
| ----- | ----- |
| `key` | e.g. `auth.code`, `verify.result`, `case.update`, `wallet.reward_ready`, `billing.renewal_reminder`, `marketing.stuco_announcement`, `business.offer_message`, `sponsored.push`, `digest.weekly` |
| `category` | `essential` / `transactional` / `marketing` / `business` / `sponsored` |
| `enabled` | Global switch (admin) |
| `flag_key` | PostHog flag that must also be on, e.g. `ntf_marketing_push` |
| `channels_allowed` | e.g. `{inbox,email}` |
| `default_on` | Default for new users' preferences |
| `counts_toward_limits` | Essential types: false |
| `priority` | 1 (account) to 6 (sponsored), the order from F25 |
| `legal_basis` | `contract` / `consent` / `legitimate_interest`, used in the privacy notice and consent checks |
| `user_controllable` | Whether it appears in Settings |
| `template_key` | Resend template or inbox template |

**Seeded at launch:**

| Key | Category | Enabled | Channels |
| ----- | ----- | ----- | ----- |
| `auth.code` | essential | ✅ | email (sent by Supabase Auth, recorded only) |
| `verify.code`, `verify.result` | essential | ✅ | email, inbox |
| `case.update`, `case.business_new`, `case.business_reminder` | transactional | ✅ | inbox, email |
| `wallet.reward_ready` | transactional | ✅ | inbox |
| `content.status_changed`, `content.edited_by_stuco` (+ digest) | transactional | ✅ | inbox, email |
| `billing.receipt`, `billing.renewal_reminder`, `billing.payment_failed` | transactional | ✅ | email, inbox |
| `partner.statement` | transactional | ✅ | email |
| `account.device_revoked`, `account.deletion` | essential | ✅ | email, inbox |
| `marketing.*`, `business.*`, `sponsored.*`, `digest.weekly`, `event.today` | various | ❌ | — |

### 9.3 Preference model (`public.notification_preferences`)

* Row per `(user_id, type_key, channel)` with `enabled bool`. Missing rows fall back to `default_on`.
* Business mutes: `(user_id, muted_business_id)` table.
* Quiet hours: `profiles.quiet_from`, `quiet_to` (default 22:00–08:00 from settings), in the user's time zone (from their chosen city).
* Marketing email also needs a **current consent record** (`consent_records.document = 'marketing'`, `granted = true`). That's checked in `notify`, not just the toggle.
* **At launch, the Settings screen only shows** account emails and the marketing opt-in. The UI reads the registry and shows other types once they're `user_controllable` and enabled, so no app release is needed.

### 9.4 Limits engine

`private.check_limits(user_id, type_key, business_id)` is evaluated only for types where `counts_toward_limits = true`:

| Check | Setting (D41) |
| ----- | ----- |
| Max per day | 1 |
| Max per week | 3 |
| Minimum gap | 4 h |
| Max per business per student per week | 1 |
| Quiet hours | Defer to the end of quiet hours (not dropped) |

Counters come from `private.message_log` (indexed on `user_id, sent_at`). When a message is over the limit, it's **sent to the inbox only**, or dropped if the type is inbox-less, and the reason is logged (`held_back_reason`). The automatic slow-down (D43) is a cron job that compares opt-outs and mutes in the 24 h after each business send and switches off that business's eligibility.

### 9.5 Push (P2), ready but dormant

* `public.push_tokens` (device, Expo push token, platform, last_seen) exists but stays empty, because **no permission prompt is shown at launch**.
* `expo-notifications` is installed but the permission request is behind flag `ntf_push_prompt`.
* Switching on in P2 means: enable the flag → prompt after a meaningful moment → tokens are registered → push becomes allowed in `channels_allowed` for selected types.

### 9.6 What has to be tested at launch, even while switched off

Unit tests for the limits engine, quiet hours and the preference fallback. Integration test confirming that a disabled type is suppressed and logged. The emergency off switch (`settings.notifications.kill_switch = true`) stops everything except `essential`.
