# Critical flows (sequence diagrams)

> Source: STUCO Technical Architecture Document v1.0 — §7.

## 7. Critical flows (sequence diagrams)

**Shared rules for every flow:** every request that changes state carries an `Idempotency-Key`. The Edge Function stores `(key, user, endpoint) → response` in `private.idempotency_keys`, and if the same key arrives again it returns the stored response.

### 7.1 Sign-up and social login merge

```mermaid
sequenceDiagram
  autonumber
  participant App as Student app
  participant IdP as Apple / Google
  participant Auth as Supabase Auth
  participant EF as profile-bootstrap
  participant DB as Postgres
  App->>IdP: Sign in with Apple or Google
  IdP-->>App: ID token (email may be Apple private relay)
  App->>Auth: signInWithIdToken
  alt Email matches an existing verified identity
    Auth-->>App: Session for EXISTING user (identities linked automatically)
  else New email
    Auth-->>App: Session for NEW auth user
  end
  App->>DB: select profile where id = uid
  alt Profile exists
    App-->>App: Go to Discover
  else No profile
    App-->>App: About you, student intent, location screens
    App->>EF: name, DOB, student_intent, consents (marketing and analytics unticked by default), ref code, Idempotency-Key
    EF->>DB: check age >= 16, partner code valid, no referral recorded yet
    EF->>DB: insert profiles, consent_records, referrals (pending, no earning yet), set referral_recorded_at
    EF-->>App: profile created
    App->>App: device-register (see 8.1)
  end
  Note over App,Auth: Settings > Linked logins uses linkIdentity() to add Apple, Google or email manually
```

**Notes:**

* **Automatic linking:** Supabase links identities that share the same **verified** email (⚠️ verify the current behaviour and that manual linking is enabled in Auth settings).
* **Apple private relay** emails won't match a Google email. The user can link them manually in Settings → Linked logins. Admins can merge two student accounts in P1b (support tool), keeping the older account.
* **Referral code:** arrives from Play Install Referrer, an iOS paste, the manual "Got a code?" field, or (web) `?ref={code}` passed by `stuco.app/r/{code}` through the URL or session. There is no referral cookie (D57). It can be recorded **once only**: `profiles.referral_recorded_at` stops a recorded code ever being changed. An invalid code never blocks sign-up (`partner_applied: false`), and a student with no recorded code may add one **once, within 7 days of sign-up** (`referral-attach`, D38a).
* **Analytics:** PostHog is not initialised until the student ticks the app analytics opt-in or turns it on later in Settings → Privacy (D59, STU-83).
* **Business app sign-in with the same Google account gives the same auth user.** `business-signup` adds a `business_users` row, and `stuco.roles` then contains both roles.

### 7.2 University email verification

```mermaid
sequenceDiagram
  autonumber
  participant App as Student app
  participant EF as verify-uni-start / confirm
  participant DB as Postgres
  participant RS as Resend
  App->>EF: start(uni_email)
  EF->>DB: rate limit check (5/hour/user, 20/hour/IP)
  EF->>DB: match domain or parent domain in university_domains (is_student = true)
  alt Unknown domain
    EF-->>App: unknown_domain
    App->>DB: insert domain_requests (university name)
  else Already verified on another account
    EF-->>App: university_email_in_use (support link)
  else OK
    EF->>DB: insert verifications (pending, code_hash = sha256(code + pepper), expires 10 min)
    EF->>RS: send 6-digit code to uni email
    EF-->>App: code_sent
    App->>EF: confirm(code)
    EF->>DB: lock row, check attempts < 5, constant-time compare, not expired
    alt Correct
      EF->>DB: status verified, verified_at, expires_at = +12 months
      EF->>DB: profiles.tier = verified_student, university_id set
      EF->>DB: partner earning #1 (5p, pending) if referred
      EF->>DB: inbox message "You're verified"
      EF-->>App: verified (Welcome screen, student offers unlocked)
    else Wrong
      EF->>DB: attempts + 1
      EF-->>App: wrong_code (attempts left)
    end
  end
```

**Note:** we send our own code rather than using Supabase Auth OTP, because the university address is a **second email**, not the login identity.

### 7.3 Method A: swipe redemption with geofence and live screen

```mermaid
sequenceDiagram
  autonumber
  participant App as Student app
  participant EF as redeem-swipe
  participant DB as Postgres
  participant RT as Realtime
  participant Staff as Staff (looks at screen)
  App->>App: get foreground location (lat, lng, accuracy, mocked)
  App->>EF: offer_id, branch_id, location, installation_id, Idempotency-Key
  EF->>DB: idempotency lookup
  EF->>DB: device active and not revoked, rate limit 10/min
  EF->>DB: svc_geofence_result(branch, location, accuracy, mocked)
  Note over EF,DB: confirmed if accuracy <= 50 m and distance <= radius + min(accuracy, 20 m). Else unconfirmed if distance <= radius + min(accuracy, 200 m), null accuracy = 200 m. Else too_far. A mocked fix is a fraud signal only (stored with the sample), never a block (0022)
  alt too_far, or unconfirmed and business disallows
    EF-->>App: refused (too_far or location_unconfirmed) with fallback hint "ask staff to scan"
  else confirmed or allowed unconfirmed
    EF->>DB: redeem_offer(method swipe, geo flag) in one transaction
    DB-->>EF: ok, redemption_id, one_time_code, server_time, left
    EF->>DB: insert location_samples (purged every 5 min once older than 24 h at most)
    EF->>DB: if first redemption by referred student within 12 months of sign-up then partner earning #2
    EF->>RT: stock:offer:{id} left
    EF-->>App: confirmation payload
    App-->>Staff: full-screen live confirmation (animation, ticking clock, first name, tier, 4-digit code, amber label if unconfirmed)
  end
```

**Geofence example (OQ-IMP-05):** radius 15 m, 36 m away at 25 m accuracy → not confirmed (36 > 15 + 20 = 35) but within 15 + 25 = 40, so `unconfirmed`.

**Errors returned by `redeem_offer`** (they map onto the button states in F04): `not_live`, `not_started`, `ended`, `tier_locked`, `age_restricted`, `outside_valid_times`, `already_used`, `cooldown`, `sold_out_branch`, `sold_out`, `daily_limit_branch`, `daily_limit`, `swipe_not_allowed` (a `staff_scan`-only offer; `swipe_disabled` was retired in `0022`). `daily_limit` and `daily_limit_branch` are also returned by `private.offer_block_reason` from `0022`, so the feed and deal page show the button state before the swipe (BP-32).

### 7.4 Method B: Offer QR scan

```mermaid
sequenceDiagram
  autonumber
  participant SApp as Student app (offline OK)
  participant BApp as Business app (staff device)
  participant EF as scan / scan-action
  participant DB as Postgres
  participant RT as Realtime
  SApp->>SApp: build Offer QR token from device secret + time window + offer_id + nonce
  BApp->>EF: scan(token), Idempotency-Key
  EF->>DB: load caller device (staff_device or owner/manager with branch)
  EF->>DB: decrypt device secret (service role only)
  EF->>EF: verify HMAC, window within +/- 1, version
  EF->>DB: insert used_qr_tokens (device, window, nonce) unique
  alt Duplicate or bad signature or expired
    EF-->>BApp: qr_invalid / qr_expired / qr_replayed
  else Valid
    EF->>DB: offer valid at this branch, student device active
    EF->>DB: create scan_session (2 min)
    EF-->>BApp: first name, tier, university, offer pre-selected
    BApp->>EF: scan-action(session, confirm)
    EF->>DB: redeem_offer(method offer_scan, geo confirmed by staff presence)
    EF->>RT: wallet:user:{id} redemption_confirmed
    EF->>RT: stock:offer:{id}
    EF-->>BApp: green tick
    RT-->>SApp: show confirmation screen
  end
```

### 7.5 Method C: till code reveal

```mermaid
sequenceDiagram
  autonumber
  participant App as Student app
  participant EF as reveal-code
  participant DB as Postgres
  App->>EF: offer_id, branch_id, location (if reveal_only_at_branch), Idempotency-Key
  EF->>DB: has this user an active reveal for this offer within the current frequency window?
  alt Yes (re-showing)
    EF-->>App: same code, not counted again
  else No
    opt reveal_only_at_branch
      EF->>DB: geofence_result must be confirmed or allowed unconfirmed
    end
    EF->>DB: redeem_offer(method till_code_reveal) counts quantity and frequency
    DB-->>EF: ok
    EF-->>App: code (copy button), branch, valid times
  end
  Note over App: Students-only offers only reveal to verified students. Every reveal is logged.
```

### 7.6 Punch card stamp (several stamps, undo, reward)

```mermaid
sequenceDiagram
  autonumber
  participant SApp as Student app
  participant BApp as Business app
  participant EF as scan / scan-action / undo
  participant DB as Postgres
  participant RT as Realtime
  BApp->>EF: scan(ID QR token or backup code)
  EF->>EF: verify token (see 8.1)
  EF->>DB: business has Loyalty (Founding Partner or Loyalty add-on)
  EF->>DB: active templates valid at this branch for this student tier
  EF-->>BApp: scan_session, cards with progress, eligible offers
  BApp->>EF: scan-action(session, stamp, template, count = 2)
  EF->>DB: add_stamps(card, count, device, branch)
  Note over DB: lock card row, count <= max per scan, gap since last stamp >= setting, daily limit, device linked to branch
  alt Card fills up
    DB-->>EF: reward_ready, overflow stamps carried to a new card
  else Normal
    DB-->>EF: new stamp count
  end
  EF->>RT: wallet:user:{id} stamp_added
  RT-->>SApp: 5 of 10 shown instantly
  opt Mistake within undo window
    BApp->>EF: undo(action_id)
    EF->>DB: undo_action marks stamps reversed, recalculates card
  end
  Note over BApp,DB: Reward: scan again then scan-action(redeem_reward) on a reward_ready card. Staff scan only.
```

### 7.7 Staff device linking

```mermaid
sequenceDiagram
  autonumber
  participant Owner as Owner or manager app
  participant EF as device-link-create / claim
  participant DB as Postgres
  participant Dev as New staff phone
  participant Auth as Supabase Auth
  Owner->>EF: create(branch_id, device_name)
  EF->>DB: can_manage_branch(branch, devices), rate limit
  EF->>DB: insert device_link_tokens (random nonce, expires 60 s)
  EF-->>Owner: nonce, expires_at
  Owner->>Owner: show QR, request a new nonce every 60 s
  Dev->>Auth: signInAnonymously (CAPTCHA)
  Dev->>Dev: Join as staff, scan QR
  Dev->>EF: claim(nonce)
  EF->>DB: lock token, unused, not expired, creator still has permission
  EF->>DB: insert staff_devices, mark token used
  EF-->>Dev: linked to branch
  Dev->>Auth: refreshSession (hook adds stuco.staff claim)
  Dev-->>Dev: staff mode (scan only)
  Note over Owner,Dev: Revoke sets revoked_at, broadcasts device:{id} revoked, and deletes the anonymous auth user so its refresh token stops working
```

⚠️ **Verify:** that anonymous sign-ins are enabled, and the CAPTCHA recommendation for anonymous auth in the Supabase docs.

### 7.8 Founding Partner checkout → plan activation

```mermaid
sequenceDiagram
  autonumber
  participant Portal as Business portal (owner)
  participant EF as stripe-checkout
  participant DB as Postgres
  participant ST as Stripe
  participant WH as stripe-webhook
  Portal->>EF: start Founding Partner (business_id)
  EF->>DB: owner check, city places left = places - paid - active reservations
  alt No places left
    EF-->>Portal: sold_out (offer Free plan)
  else Places left
    EF->>DB: insert fp_reservations (expires 30 min)
    EF->>ST: create/reuse Customer, Checkout Session mode payment, setup_future_usage off_session
    Note over EF,ST: one-off Year 1 - FP first location 99 GBP + extra locations x 49, automatic tax, metadata business_id and reservation_id
    EF-->>Portal: checkout URL
    Portal->>ST: customer pays (card saved off-session for renewal)
    ST->>WH: checkout.session.completed
    WH->>WH: verify signature, store event id once
    WH->>DB: Year 1 = cities.launch_at to launch_at + 12 months, record published_launch_at_purchase
    WH->>ST: create Subscription Schedule starting launch_at + 12 months
    Note over WH,ST: Pro + extra locations + Loyalty item if enabled, with 30 percent forever coupon
    WH->>DB: plan founding_partner, loyalty on, FP discount 30, subscription row, reservation consumed
    WH->>DB: audit_log, inbox "Welcome, Founding Partner"
    WH->>DB: insert invoices for the Year 1 payment (Stripe refs, PDF URL)
  end
  opt City launch date moves
    DB->>DB: append to cities.published_launch_history, Year 1 and Guarantee Date shift
    Note over DB,ST: billing-sync moves each FP schedule start to the new launch_at + 12 months
  end
  opt Launch more than 60 days past published_launch_at_purchase
    Portal->>DB: delayed-launch refund request queued for admin (BP-105)
    Note over DB,ST: admin-refund-delayed-launch (ADM-75) checks eligibility on the server, refunds Year 1 in full and cancels the schedule
    ST->>WH: charge.refunded
    WH->>DB: confirm plan free and discount 0, audit_log
  end
```

### 7.9 Renewal → Pro / Loyalty conversion

```mermaid
sequenceDiagram
  autonumber
  participant Cron as pg_cron
  participant CD as cron-dispatch / billing-sync
  participant DB as Postgres
  participant ST as Stripe
  participant WH as stripe-webhook
  participant Owner as Owner
  Cron->>CD: renewal_reminders (30 and 7 days)
  CD->>DB: notify(type renewal_reminder) email + inbox with new price
  Owner->>DB: optional - toggle Loyalty, change locations or choose Free
  alt Choose Free
    CD->>ST: cancel the renewal schedule (or cancel_at_period_end on Pro)
    CD->>DB: discount_pct 0 permanently from the end of the paid period
  else Addition - location added, or Loyalty ON on Pro
    CD->>ST: always_invoice - pro-rata invoice now, renewal items raised
  else Removal - location removed, or Loyalty OFF
    CD->>ST: proration none - no refund, renewal items reduced
    CD->>DB: Loyalty OFF - freeze cards 12 months, reward_ready honoured 30 days (reward_grace_until)
  end
  Cron->>CD: billing_phase_sync (renewals within 8 days, safety net)
  ST->>ST: schedule starts at launch_at + 12 months (FP) or period renews (Pro), invoice created
  alt Payment succeeds
    ST->>WH: invoice.paid
    WH->>DB: plan pro, loyalty from items, invoice row
  else Payment fails
    ST->>WH: invoice.payment_failed
    WH->>DB: subscription past_due, notify owner (days 0, 3, 7, 14)
    ST->>WH: customer.subscription.deleted after retries
    WH->>DB: plan free, discount 0 permanently, pause content over Free limit, freeze punch cards (12-month restore window)
  end
```

**30% for life (D30):** the coupon applies to prevailing UK list prices for Pro, extra locations and Loyalty for as long as the business stays continuously on a paid plan, including the 14-day retry window. Downgrade to Free, account closure, or non-payment after retries sets the discount to 0 permanently; it never comes back.

⚠️ **Verify:** Stripe Subscription Schedules created ahead of time (start date in the future) for a customer with no subscription, coupon `duration = forever`, `proration_behavior` on schedule updates, and how Smart Retries can be configured to roughly match D33 (14 days).

### 7.10 Partner earnings (verification + first redemption)

```mermaid
sequenceDiagram
  autonumber
  participant V as verify-uni-confirm
  participant R as redeem_offer
  participant DB as Postgres
  participant Cron as pg_cron
  participant Admin as Admin (finance)
  V->>DB: referral exists - add earning 5p (pending, hold until +14 days)
  R->>DB: first ever redemption by referred student within 12 months of sign-up - add earning 5p (pending)
  Note over R,DB: later first redemptions, or a decoupled referral, earn nothing
  DB->>DB: milestone check (100 or 500 verified) - add bonus earning
  Cron->>DB: partner_hold_release daily 04:00
  alt Fraud flag
    DB->>DB: status held (fraud review)
  else City budget remaining >= amount
    DB->>DB: status available, budget committed
  else Budget exhausted
    DB->>DB: status held (budget), non-cash rewards continue
  end
  Cron->>DB: partner_referral_decouple daily 04:15
  DB->>DB: both milestones settled, no fraud flag, or 12 months since sign-up - clear referrals.user_id and profiles.partner_id
  Cron->>DB: partner_budget_expiry daily 04:30
  DB->>DB: budget-held 12 months after hold_until - expired_converted, partner priority_noncash_reward
  Cron->>DB: partner_payout_prepare monthly
  DB->>DB: available total >= 10 GBP per partner - partner_payouts due
  Admin->>DB: export CSV, pay manually, mark paid
  opt Partner appeals a held or rejected earning within 14 days (PTR-15)
    Admin->>DB: appeal-decide - human review, written reply within 10 working days (ADM-74)
  end
```

**City budget** = 30% × (paid invoices from businesses in the city + brand deals in the city) − earnings already committed or paid in the city. The founder adds nothing to it (D39). Statements show whether the budget is funded.

**Decoupling (D38a):** once `referrals.user_id` and `profiles.partner_id` are cleared (`decoupled_at` set), aggregate counts, bonuses and the 6-year payout records stay intact, but the partner can no longer be linked to the student. A student can never add a second referral code.

### 7.11 Report → case → business reply

```mermaid
sequenceDiagram
  autonumber
  participant S as Student app
  participant EF as report-create / case-message
  participant DB as Postgres
  participant N as notify
  participant B as Business (owner/manager)
  participant A as Admin
  S->>EF: reason, offer, branch, comment, photo (Store wouldn't accept this = 2 taps)
  EF->>DB: rate limit 10/day, attach context (last redemption attempt, app version)
  EF->>DB: open case for same offer and branch in last 24 h?
  alt Yes
    EF->>DB: link report to existing case
  else No
    EF->>DB: insert case (priority high if store_refused), business deadline +48 h
  end
  EF->>N: inbox + essential email to business (managers of that branch)
  EF-->>S: case visible in My reports
  B->>EF: case-message reply, mark fixed
  A->>DB: review, message both sides, resolve with outcome
  alt Upheld
    DB->>DB: strike recorded, 3 in 30 days pauses offer, standing at_risk
  end
  A->>N: outcome to student (inbox)
  Note over DB: Cron reminds business at 24 h and 44 h, escalates at 48 h
```

### 7.12 Admin edit with version history

```mermaid
sequenceDiagram
  autonumber
  participant Admin as Admin (aal2)
  participant EF as admin-edit
  participant DB as Postgres
  participant N as notify
  participant W as revalidate-web
  Admin->>EF: entity, id, expected_version, changes, reason, change_size
  EF->>DB: begin, select row for update
  alt version != expected_version
    EF-->>Admin: conflict (reload, show who edited)
  else Match
    EF->>DB: insert content_versions (before snapshot, changes, admin, reason)
    EF->>DB: apply changes, edited_by_stuco = true, trigger bumps version
    EF->>DB: audit_log
    EF->>DB: commit
    alt Major change
      EF->>N: immediate inbox + email to business with before and after
    else Minor change
      EF->>N: add to daily digest
    end
    EF->>W: revalidateTag offer/branch
    EF-->>Admin: saved (new version)
  end
  Note over Admin,DB: Restore = new version whose content is the chosen snapshot, never rewriting history
```

### 7.13 Limited quantity ("first N") under concurrency

```mermaid
sequenceDiagram
  autonumber
  participant A as Student A
  participant B as Student B
  participant DB as Postgres (redeem_offer)
  Note over DB: offer total_quantity 50, redeemed 49
  par Both press at the same moment
    A->>DB: redeem_offer
  and
    B->>DB: redeem_offer
  end
  DB->>DB: A - UPDATE offers SET redeemed_count = +1 WHERE redeemed_count < 50 (row lock)
  DB->>DB: B waits for A's lock
  DB-->>A: 1 row updated - insert redemption, commit
  DB->>DB: B re-evaluates WHERE redeemed_count < 50 - now false
  DB-->>B: 0 rows updated - sold_out, rollback
```

**The core of `redeem_offer`.** Locks are always taken in the same order (offers → offer_branches → daily counters) so two transactions can't deadlock:

```sql
-- 1. Overall quantity / total limit (atomic conditional increment holds a row lock only for this statement's transaction)
update public.offers
   set redeemed_count = redeemed_count + 1
 where id = p_offer_id
   and status = 'live'
   and (total_quantity is null or quantity_mode = 'per_branch' or redeemed_count < total_quantity)
   and (total_limit is null or redeemed_count < total_limit)
returning redeemed_count, total_quantity into v_count, v_qty;
if not found then raise exception using message = 'sold_out', errcode = 'P0001'; end if;

-- 2. Per-branch quantity / branch total limit
update public.offer_branches
   set redeemed_count = redeemed_count + 1
 where offer_id = p_offer_id and branch_id = p_branch_id
   and (quantity is null or redeemed_count < quantity)
   and (total_limit is null or redeemed_count < total_limit)
returning redeemed_count into v_branch_count;
if not found then raise exception using message = 'sold_out_branch', errcode = 'P0001'; end if;

-- 3. Daily counters (whole offer row uses the all-zero UUID; branch row uses branch_id)
insert into public.offer_daily_counters (offer_id, branch_id, local_date, count)
values (p_offer_id, p_branch_id, v_local_date, 1)
on conflict (offer_id, branch_id, local_date)
do update set count = offer_daily_counters.count + 1
where v_branch_daily_limit is null or offer_daily_counters.count < v_branch_daily_limit;
-- (no row returned → raise 'daily_limit_branch'; same pattern for the whole-offer counter)

-- 4. Insert redemption (unique idempotency key), set sold_out flags when counts hit their caps, then commit.
-- Any exception above rolls back every increment in this transaction.
```

**Load:** a popular Freshers offer might see a few hundred attempts in a minute. Each one holds the row lock for a few milliseconds, which is well within Postgres limits. A queue would only be worth adding if a national brand runs a single offer with thousands of attempts per second (P2+).
