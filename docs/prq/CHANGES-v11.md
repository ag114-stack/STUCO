# PRQ v11 changes

> Rows updated in place on 2026-12-07 to match decisions D01–D62 + D38a (Stage C). IDs, platform, priority and status are unchanged. New rows appended in v11: STU-83, STU-84, BP-103–106, ADM-73–75, INF-46–48, PTR-14, PTR-15 (see the CSVs).

76 rows updated.


## STU

### STU-05 — Referral code

- **Decisions:** D38a, D57
- **Why:** 'Can't be changed later' tightened to 'recorded once, never a second code'; zero-cookie ?ref= attribution and manual fallback (D57, Part 3); link no longer permanent (D38a).
- **Acceptance (before):** • Filled in from the partner link • Can't be changed later
- **Acceptance (after):** • Filled in from the partner link (?ref= via URL/session, no referral cookie) • Attribution notice shown at sign-up • Manual code entry fallback in the app • Recorded once (referral_recorded_at); a second code can never be added • Partner link later cleared by the decoupling job

### STU-07 — Terms, marketing and analytics opt-in

- **Decisions:** D59
- **Why:** Strict opt-in analytics consent captured at sign-up (D59); consent_records gains 'analytics'. REVIEW: added STU-83 cross-reference so the sign-up box and the new analytics control row are not read as duplicate requirements.
- **Requirement:** ~~Terms and marketing opt-in~~ → Terms, marketing and analytics opt-in
- **Acceptance (before):** • Version accepted is saved • Marketing box unticked by default
- **Acceptance (after):** • Version accepted is saved • Marketing box unticked by default • App analytics box unticked by default; PostHog only starts after opt-in (STU-83) • Consents logged in consent_records

### STU-22 — Delete account

- **Decisions:** D05
- **Why:** Adds the last_owner guard (svc_request_account_deletion / private.assert_not_last_owner, closes OQ-GAP-02).
- **Acceptance (before):** • As in D05
- **Acceptance (after):** • As in D05 • Blocked with last_owner while the user is the only owner of an open business (transfer ownership or close it first)

### STU-36 — Waitlist

- **Decisions:** D51
- **Why:** Part 3: waitlist launch alert requires PECR / Art. 6(1)(a) consent logged as 'waitlist'.
- **Acceptance (before):** • As in D51
- **Acceptance (after):** • As in D51 • Launch-alert email needs an explicit unticked opt-in • Opt-in logged in consent_records (waitlist)

### STU-38 — Brands & Online

- **Decisions:** D61
- **Why:** Mandatory upfront affiliate disclosure (D61).
- **Acceptance (before):** • Tracked links • Not shown on the map
- **Acceptance (after):** • Tracked links • Not shown on the map • Header shows "Ad · Affiliate link — STUCO may earn a commission at no extra cost to you" • Same disclosure above every online offer button

### STU-39 — Deal page

- **Decisions:** D01, D60, D61
- **Why:** Deal page must carry D61 labels and the D60 DOB gate for alcohol/18+ offers.
- **Acceptance (before):** • Layout and button states as in F04
- **Acceptance (after):** • Layout and button states as in F04 • Limited counts and countdowns show "Live count — not reserved; first N to redeem in store" upfront, never behind a tap • Online offers show the affiliate disclosure above the button • 18+ offers DOB-gated

### STU-43 — "Online" badge

- **Decisions:** D61
- **Why:** D61: existing Online badge stays alongside the new disclosure (does not replace it).
- **Acceptance (before):** • Not shown on the map
- **Acceptance (after):** • Not shown on the map • Stays on online offers alongside the affiliate disclosure

### STU-46 — Limited quantity (first N to redeem)

- **Decisions:** D20, D24, D61
- **Why:** Mandatory upfront live-count copy; counts must come from real server data (D61, Part 3).
- **Acceptance (before):** • Live "X left" per branch • "Running low" at ≤20% • No claiming
- **Acceptance (after):** • Live "X left" per branch from real server counts • "Live count — not reserved; first N to redeem in store" next to the count, never behind a tap • "Running low" at ≤20% • No claiming

### STU-52 — Punch card wallet

- **Decisions:** D31
- **Why:** D31 freeze / 30-day reward honour / closure expiry (punch_cards.reward_grace_until).
- **Acceptance (before):** • Stamps added by staff only • Updates straight away
- **Acceptance (after):** • Stamps added by staff only • Updates straight away • Loyalty off: incomplete cards frozen for 12 months; "Reward ready" cards stay visible and redeemable for 30 days • Business closes its account: stamps and unclaimed rewards expire immediately

### STU-53 — Claim a punch card reward

- **Decisions:** D17, D31
- **Why:** Reward honour window and closure expiry (D31); mirrors BA-13.
- **Acceptance (before):** • Staff scan only • A new card starts
- **Acceptance (after):** • Staff scan only • A new card starts (not while Loyalty is off) • Still claimable until reward_grace_until (30 days after Loyalty off) • Not claimable once the business closes

### STU-56 — Quick feedback

- **Decisions:** n/a (Part 3 F21/F26)
- **Why:** Part 3: P1b/P2 feedback server-gated to verified, non-reversed redeemers, one rating per redemption. Phase unchanged (P1b).
- **Acceptance (before):** • 👍/👎
- **Acceptance (after):** • 👍/👎 • Only verified students on non-reversed redemptions • One rating per redemption • Enforced on the server

### STU-62 — Contact support

- **Decisions:** D58
- **Why:** Support entry point must signpost the s. 164A complaint route (D58, INF-46).
- **Acceptance (before):** • Goes to the shared inbox
- **Acceptance (after):** • Goes to the shared inbox • Privacy complaints signposted to the /legal/privacy-complaint form or email

### STU-66 — Settings

- **Decisions:** D57, D58, D59
- **Why:** New settings/privacy.tsx analytics toggle (D59, STU-83); cookie withdrawal and complaint links (D57, D58).
- **Acceptance (before):** • Sections as in F21
- **Acceptance (after):** • Sections as in F21 • Privacy section with App analytics toggle, default Off; turning it off stops capture immediately • Legal links include the privacy complaint form (and Cookie settings on web)

### STU-76 — Scheduled offer countdown

- **Decisions:** D23, D61
- **Why:** D61 label required next to every limited count/countdown.
- **Acceptance (before):** • "Starts at 12:00" • Saving doesn't reserve • Goes live automatically
- **Acceptance (after):** • "Starts at 12:00" • Saving doesn't reserve • Goes live automatically • Limited offers show "Live count — not reserved; first N to redeem in store" next to the countdown


## BP

### BP-01 — Business landing page

- **Decisions:** D28, D29, D30
- **Why:** Public explanation of the revised D28 Year 1 anchoring/refund and D30 discount rules. REVIEW: refund bullet now states the D28 trigger exactly (>60 days past the date published at payment, full refund) instead of a bare '>60 days'.
- **Acceptance (before):** • Plans, Founding Partner, Student Guarantee, FAQ
- **Acceptance (after):** • Plans, Founding Partner, Student Guarantee, FAQ • Founding Partner Year 1 runs 12 months from the city's published launch date (setup before launch free) • Full refund if launch slips more than 60 days past the date published at payment • 30%-off-for-life rules explained

### BP-03 — Guidelines

- **Decisions:** D60, D61
- **Why:** CAP s. 18 alcohol guardrail (D60) and live-count honesty (D61) added to business content rules. REVIEW: D60 exclusion list restored in full (the proposal collapsed it to 'untargeted print or where >25%…', which wrongly applied the 25% test to everything).
- **Acceptance (before):** • Content rules • Check methods explained
- **Acceptance (after):** • Content rules • Check methods explained • Alcohol/18+ offers: DOB-gated in-app; never in untargeted print posters, campus flyers, partner templates or organic social posts where >25% of the audience may be under 18 • Limited counts are real and never reserved

### BP-04 — Business terms

- **Decisions:** D56, n/a (Part 3 billing)
- **Why:** D56 notice period; Part 3 licences/insurance warranty and move/merge right. business-terms.md itself awaits solicitor review. REVIEW: D56 carve-out wording aligned ('minor clarifications and urgent legal/security updates'); Part 3 source added to decisions for the warranty and §2.3A bullets.
- **Acceptance (before):** • Version saved • STUCO may edit content
- **Acceptance (after):** • Version saved • STUCO may edit content • Material or adverse changes notified 30 days ahead (email + portal inbox); minor clarifications and urgent legal/security updates may apply immediately • Business warrants required licences and insurance (no document upload) • Branch move/merge right (§2.3A)

### BP-21 — Manage branches

- **Decisions:** D31
- **Why:** D31 mid-term location billing applies when branches are added/removed; detail lives in BP-106.
- **Acceptance (before):** • Owner adds, edits, deactivates
- **Acceptance (after):** • Owner adds, edits, deactivates • Billing for added or removed locations as in BP-106

### BP-23 — Close the account

- **Decisions:** D30, D31, D50
- **Why:** svc_close_business behaviour: closure expires stamps/rewards (D31), ends discount (D30); 6-year financial retention (D50).
- **Acceptance (before):** • Data deleted within 30 days
- **Acceptance (after):** • Data deleted within 30 days • Live and scheduled offers end and staff devices are revoked • All stamps and unclaimed rewards expire immediately • 30% lifetime discount ends permanently • Billing records kept 6 years

### BP-44 — Issues inbox

- **Decisions:** D47
- **Why:** D47 14-day appeal entry point.
- **Acceptance (before):** • Managers see their own branches only
- **Acceptance (after):** • Managers see their own branches only • Upheld cases can be appealed within 14 days (BP-104)

### BP-46 — Quality standing

- **Decisions:** D47
- **Why:** D47 adds the 14-day appeal right. REVIEW: added BP-104 cross-reference for the appeal link.
- **Acceptance (before):** • Reasons shown
- **Acceptance (after):** • Reasons shown • Strikes as in D47, expiring after 90 days • Appeal link for upheld reports, strikes and auto-pauses within 14 days (BP-104)

### BP-52 — Feedback

- **Decisions:** n/a (Part 3 F21/F26)
- **Why:** Part 3 server-gated feedback rule.
- **Acceptance (before):** • % thumbs up
- **Acceptance (after):** • % thumbs up • Only counts ratings from verified students on non-reversed redemptions, one per redemption

### BP-55 — Free and Founding Partner plans

- **Decisions:** D27, D28
- **Why:** Revised D28 Year 1 anchoring to cities.launch_at.
- **Acceptance (before):** • Limits as in D27–28
- **Acceptance (after):** • Limits as in D27–28 • Founding Partner Year 1 runs 12 months from the city's published launch date; setup before launch free • Launch delays shift Year 1 and the Guarantee Date

### BP-56 — City launch page

- **Decisions:** D28, D29
- **Why:** D29 HESA figure locked on launch page; D28 published launch date drives Year 1 and refunds (cities.published_launch_history).
- **Acceptance (before):** • Places left • Student Guarantee
- **Acceptance (after):** • Places left • Student Guarantee • HESA student population and source shown, locked before Founding Partner sales open • Published launch date shown; changes recorded

### BP-57 — Founding Partner checkout

- **Decisions:** D28, D30
- **Why:** Part 3 billing: FP Year 1 is a one-off payment anchored to launch, with a Subscription Schedule for renewal.
- **Acceptance (before):** • £99 + £49 per extra location • Card saved
- **Acceptance (after):** • £99 + £49 per extra location • Card saved • One-off Stripe payment (mode payment, setup_future_usage off_session) • Records the launch date published at payment • Renewal schedule created to start 12 months after launch

### BP-58 — Student Guarantee tracker

- **Decisions:** D28, D29
- **Why:** Revised D29 eligibility and HESA basis; D28 delay shifts Guarantee Date. REVIEW: added 'on the Guarantee Date' so eligibility timing matches D29 (and ADM-47).
- **Acceptance (before):** • Progress shown
- **Acceptance (after):** • Progress shown against the locked HESA figure • Shows the Guarantee Date (moves if launch is delayed) • Applies only to active, paid-up Founding Partners in Good Standing on the Guarantee Date; never a cash refund

### BP-63 — Subscription status

- **Decisions:** D30, D31
- **Why:** D30 discount conditions and D31 reduced-at-renewal billing must be visible.
- **Acceptance (before):** • Renewal date and price
- **Acceptance (after):** • Renewal date and price • Shows the 30% lifetime discount and what ends it • Shows lower price due at next renewal after a removal or Loyalty off

### BP-64 — Manage and cancel

- **Decisions:** D30
- **Why:** D30: discount ends permanently on downgrade or closure.
- **Acceptance (before):** • Stripe customer portal
- **Acceptance (after):** • Stripe customer portal • Warns that moving to Free or closing ends the 30% discount permanently

### BP-69 — Founding Partner badge and lifetime discount

- **Decisions:** D30
- **Why:** Revised D30 definition of 'for life'.
- **Acceptance (before):** • 30% off at renewal
- **Acceptance (after):** • 30% off prevailing UK list prices (Pro, extra locations, Loyalty) at renewal • Kept while continuously on a paid plan, including the 14-day retry window • Ends permanently on downgrade to Free, account closure or non-payment after retries

### BP-75 — Support form

- **Decisions:** D58
- **Why:** D58 complaint route signposted from business support.
- **Acceptance (before):** • Context attached automatically
- **Acceptance (after):** • Context attached automatically • Data protection complaints signposted to /legal/privacy-complaint

### BP-77 — Marketing kit

- **Decisions:** D60
- **Why:** CAP s. 18 guardrail (D60) applies to print/template materials.
- **Acceptance (before):** • QR code for each branch
- **Acceptance (after):** • QR code for each branch • Alcohol/18+ offers never in untargeted posters, flyers or templates

### BP-92 — Limited quantity (first N to redeem)

- **Decisions:** D20, D61
- **Why:** D61 label is always shown to students; business informed at creation.
- **Acceptance (before):** • Any number from 1 • Shared or per branch • Sold out automatically • No claiming
- **Acceptance (after):** • Any number from 1 • Shared or per branch • Sold out automatically • No claiming • Students see "Live count — not reserved; first N to redeem in store"

### BP-96 — Acting-owner sign-up

- **Decisions:** D62
- **Why:** New D62 acting-owner rule.
- **Acceptance (before):** • Marked "Owner not confirmed"
- **Acceptance (after):** • Marked "Owner not confirmed" • Owner-invite reminder at 60 days • If still unconfirmed, admin may restrict features or suspend after review

### BP-100 — Loyalty switch

- **Decisions:** D31
- **Why:** Revised D31 replaces 'pro rata at renewal' and adds the 30-day reward honour. REVIEW: reworded 'On mid-term… / Off:' bullets for clarity; meaning unchanged.
- **Acceptance (before):** • Off freezes stamps for 12 months • Price change applied pro rata at renewal
- **Acceptance (after):** • Switched on mid-term (on Pro): invoiced immediately pro rata • Switched off: no cash refund, lower price from next renewal • Off while staying: incomplete stamps frozen for 12 months; "Reward ready" cards honoured for 30 days

### BP-101 — Founding Partner renewal and conversion

- **Decisions:** D28, D30
- **Why:** Part 3 Subscription Schedule anchored to cities.launch_at; D30 discount basis and end.
- **Acceptance (before):** • Reminders 30 and 7 days before • Moves to Pro (+ Loyalty) at 30% off • Can choose Free
- **Acceptance (after):** • Reminders 30 and 7 days before • Moves to Pro (+ Loyalty) at 30% off prevailing list prices, via a Stripe Subscription Schedule starting 12 months after the city's launch • Schedule updated if the launch date moves • Can choose Free (ends the discount permanently)


## BA

### BA-13 — Redeem a reward

- **Decisions:** D17, D31
- **Why:** As instructed; merged with still-valid 'Staff scan only' (D17). Matches redeem_reward grace logic.
- **Acceptance (before):** • Staff scan only
- **Acceptance (after):** • Staff scan only • Allowed on frozen reward_ready cards until reward_grace_until (30 days after Loyalty off) • Blocked on business closure


## ADM

### ADM-02 — Review queue

- **Decisions:** D48, D60
- **Why:** Part 3 F12: Online Safety Act pre-moderation and CAP s. 18 guardrail.
- **Acceptance (before):** • 24 h target
- **Acceptance (after):** • 24 h target • Content pre-moderated before going live (Online Safety Act 2023) • Alcohol/18+ offers flagged for the 18+ gate

### ADM-03 — Approve, edit or reject

- **Decisions:** D01, D60
- **Why:** D60 alcohol/18+ offers must be DOB-gated. REVIEW: added D01 to decisions, since the '18+ marking' that drives the DOB gate is defined there.
- **Acceptance (before):** • The 6 actions in F12
- **Acceptance (after):** • The 6 actions in F12 • Alcohol offers can't be approved unless marked 18+

### ADM-14 — Value score

- **Decisions:** n/a (Part 3 F21/F26)
- **Why:** Part 3 server-gated feedback rule feeds the value score.
- **Acceptance (before):** • Admin can override
- **Acceptance (after):** • Admin can override • Feedback input only counts verified students on non-reversed redemptions, one rating per redemption

### ADM-22 — Strikes

- **Decisions:** D47
- **Why:** D47 14-day appeal right.
- **Acceptance (before):** • As in D47
- **Acceptance (after):** • As in D47 • Upheld reports, strikes and auto-pauses can be appealed within 14 days (ADM-74) • An overturned appeal removes the strike or pause

### ADM-24 — Student accounts

- **Decisions:** D05
- **Why:** last_owner guard applies to admin-initiated deletion too (OQ-GAP-02).
- **Acceptance (before):** • Search, suspend, export, delete • Manage linked logins and devices
- **Acceptance (after):** • Search, suspend, export, delete • Manage linked logins and devices • Delete blocked with last_owner if the user is the last owner of an open business

### ADM-25 — Business accounts

- **Decisions:** D31, D62
- **Why:** D62 owner status, BP-103 opt-out visibility, D31 closure effect.
- **Acceptance (before):** • Team, branches, plan
- **Acceptance (after):** • Team, branches, plan • Shows owner-confirmed status and marketing opt-out • Closing expires stamps and unclaimed rewards immediately

### ADM-31 — City status and Student Guarantee

- **Decisions:** D25, D28, D29
- **Why:** cities.student_population_locked_at / published_launch_history per D28–D29.
- **Acceptance (before):** • Launch target as in D25
- **Acceptance (after):** • Launch target as in D25 • HESA student population and source locked before Founding Partner sales open • Launch date changes recorded (shift Year 1 and the Guarantee Date)

### ADM-33 — Waitlists

- **Decisions:** D51
- **Why:** Part 3 PECR waitlist consent.
- **Acceptance (before):** • Notify on launch
- **Acceptance (after):** • Notify on launch • Only those who explicitly opted in (consent_records waitlist)

### ADM-45 — Founding Partner settings

- **Decisions:** D28
- **Why:** New setting fp.launch_delay_refund_days (D28).
- **Acceptance (before):** • Prices, places, discount
- **Acceptance (after):** • Prices, places, discount • Launch-delay refund threshold (60 days)

### ADM-47 — Apply the Student Guarantee

- **Decisions:** D29
- **Why:** Revised D29 eligibility.
- **Acceptance (before):** • Adds 6 months automatically
- **Acceptance (after):** • Adds 6 months automatically • Only to active, paid-up Founding Partners in Good Standing on the Guarantee Date • Sole remedy; never a cash refund

### ADM-48 — Partner management

- **Decisions:** D36, D38
- **Why:** D36 18+ minimum age; D38 appeal right.
- **Acceptance (before):** • Approve or suspend
- **Acceptance (after):** • Approve or suspend • Only applicants who confirmed they are 18+ • Suspensions can be appealed within 14 days (PTR-15)

### ADM-50 — Payouts

- **Decisions:** D38
- **Why:** Revised D38 appeal right.
- **Acceptance (before):** • As in D38
- **Acceptance (after):** • As in D38 • Held or rejected earnings can be appealed within 14 days; reasoned written reply within 10 working days

### ADM-52 — City partner budget

- **Decisions:** D39
- **Why:** Revised D39 queue expiry (INF-48).
- **Acceptance (before):** • As in D39
- **Acceptance (after):** • As in D39 • Budget-queued earnings unpaid 12 months after hold_until become expired_converted with priority non-cash reward eligibility • Statements show whether the budget is funded

### ADM-62 — Legal documents

- **Decisions:** D56
- **Why:** New D56 terms-change notice.
- **Acceptance (before):** • Users re-accept when changed
- **Acceptance (after):** • Users re-accept when changed • Material or adverse changes notified 30 days ahead by email and in-app/portal inbox • Minor clarifications and urgent legal/security updates may apply immediately

### ADM-66 — Online offer manager

- **Decisions:** D50, D61
- **Why:** D61 disclosure; D50 now includes affiliate clicks in 36-month anonymisation.
- **Acceptance (before):** • Matches affiliate commission to clicks
- **Acceptance (after):** • Matches affiliate commission to clicks • Affiliate disclosure shown on every online offer • Clicks anonymised after 36 months

### ADM-67 — Settings page

- **Decisions:** D38a, D56–D62
- **Why:** Decision register extended to D62 + D38a. REVIEW: removed the note that product-decisions.md still needs its title updating; the working-tree file is already headed 'D01–D62 + D38a'.
- **Acceptance (before):** • All of D01–D55 • Change history
- **Acceptance (after):** • All of D01–D62 + D38a • Change history

### ADM-70 — Move or merge branches

- **Decisions:** n/a (Part 3 billing)
- **Why:** Part 3: move/merge right added to Business Terms (F37 situation D). business-terms.md is pending solicitor review.
- **Acceptance (before):** • Everything moves • Can be undone within 30 days
- **Acceptance (after):** • Everything moves • Can be undone within 30 days • Right set out in Business Terms §2.3A

### ADM-72 — Accounts with unconfirmed owners

- **Decisions:** D62
- **Why:** New D62.
- **Acceptance (before):** • Reminder after 60 days
- **Acceptance (after):** • Reminder after 60 days • If ownership stays unconfirmed, admin may restrict features or suspend after review


## INF

### INF-06 — Device checks

- **Decisions:** D06, D07, D50
- **Why:** Revised D06 hash retention (device.install_hash_retention_days).
- **Acceptance (before):** • As in D06–07
- **Acceptance (after):** • As in D06–07 • Salted installation hash purged after 31 days

### INF-12 — Product analytics

- **Decisions:** D59
- **Why:** New D59; closes OQ-ARCH-12 and OQ-IMP-06.
- **Acceptance (before):** • No personal data
- **Acceptance (after):** • No personal data • PostHog EU strict opt-in, default Off on web and mobile; only initialises after consent • Turning it off stops capture immediately • Identified only by analytics_id, never the Supabase user ID

### INF-15 — Scheduled jobs

- **Decisions:** D38a, D39, D50, D58
- **Why:** OQ-IMP-04 (5-minute purge) and new jobs (INF-47, INF-48, complaint alert).
- **Acceptance (before):** • Scheduled offers go live • Expiries • Renewals • Alerts on failure
- **Acceptance (after):** • Scheduled offers go live • Expiries • Renewals • Alerts on failure • Location purge every 5 minutes • Nightly referral decoupling and budget-queue expiry • Day-21 privacy complaint alert

### INF-16 — Deep links

- **Decisions:** D57
- **Why:** Zero referral cookie (D57, Part 3).
- **Acceptance (before):** • Work even if the app is installed after tapping the link
- **Acceptance (after):** • Work even if the app is installed after tapping the link • stuco.app/r/{code} passes ?ref= into web sign-up via URL/session, no persistent cookie • App paths: Play Install Referrer / iOS paste, with manual code fallback

### INF-17 — Cookie banner

- **Decisions:** D57
- **Why:** New D57 strict opt-in (Option B).
- **Acceptance (before):** • Accept, reject, customise
- **Acceptance (after):** • Equal-weight Accept all / Reject all / Customise • Only Strictly Necessary cookies before consent; Preferences and Analytics Off by default • No referral or marketing cookies • Re-prompt every 12 months • Footer "Cookie settings" to withdraw

### INF-18 — Consent

- **Decisions:** D57, D59
- **Why:** consent_records gains 'analytics' and 'waitlist'; strict opt-in.
- **Acceptance (before):** • Policies always reachable
- **Acceptance (after):** • Policies always reachable • Marketing, analytics and waitlist consents unticked by default and logged in consent_records • Withdrawal takes effect immediately

### INF-20 — Deletion and export

- **Decisions:** D05
- **Why:** OQ-GAP-02 last_owner guard (private.is_last_owner).
- **Acceptance (before):** • As in D05
- **Acceptance (after):** • As in D05 • Deletion blocked with last_owner while the user is a business's only owner; the finalise job skips such users

### INF-21 — Data protection laws

- **Decisions:** D57, D58
- **Why:** New s. 164A and PECR obligations.
- **Acceptance (before):** • UK GDPR, India DPDP, Swiss nFADP
- **Acceptance (after):** • UK GDPR, India DPDP, Swiss nFADP • DPA 2018 s. 164A complaints handled (INF-46) • PECR consent for cookies and marketing

### INF-23 — Retention rules

- **Decisions:** D50
- **Why:** Revised D50; OQ-IMP-03 hard cap.
- **Acceptance (before):** • As in D50
- **Acceptance (after):** • As in D50 • Raw swipe GPS hard-capped at ≤24 h in SQL • Privacy complaints deleted 24 months after closure • Financial records kept 6 years (no automatic deletion)

### INF-27 — Keep in sync with Stripe

- **Decisions:** D28, D30, D31
- **Why:** Part 3 Stripe changes (always_invoice / none, schedule, discount end).
- **Acceptance (before):** • Each Stripe event processed once • Renewals
- **Acceptance (after):** • Each Stripe event processed once • Renewals via Subscription Schedule from launch + 12 months • Additions and Loyalty on invoiced immediately; removals and Loyalty off take effect at renewal • Discount set to 0 permanently on Free, closure or unpaid after retries

### INF-34 — Linking sign-ups to partners

- **Decisions:** D36, D38a
- **Why:** D38a replaces 'Permanent'. REVIEW: 'cleared on settlement' expanded to the exact D38a trigger (both 5p milestones past the 14-day hold, no fraud flag, or 12 months, whichever first).
- **Acceptance (before):** • Permanent • Paid in two halves
- **Acceptance (after):** • Recorded once per student; a second code can never be added • Paid in two halves • Link cleared once both halves settle past the 14-day hold (no fraud flag) or after 12 months, whichever comes first (INF-47) • Second 5p only for first redemptions within 12 months of sign-up

### INF-35 — Partner fraud checks

- **Decisions:** D38, D38a
- **Why:** D38a fraud-flag exception; D38 appeal right.
- **Acceptance (before):** • Earnings held when flagged
- **Acceptance (after):** • Earnings held when flagged • Flagged referrals only decoupled at the 12-month limit • Partners can appeal within 14 days

### INF-39 — Shared support inbox

- **Decisions:** D58
- **Why:** D58 internal log separate from general support.
- **Acceptance (before):** • All channels in one place
- **Acceptance (after):** • All channels in one place • Privacy complaints logged in the complaints register (ADM-73)

### INF-42 — List of analytics events

- **Decisions:** D59
- **Why:** D59 strict opt-in and analytics_id.
- **Acceptance (before):** • Every "Track" event
- **Acceptance (after):** • Every "Track" event • Sent only after opt-in • No PII; keyed by analytics_id


## PTR

### PTR-01 — Application

- **Decisions:** D36
- **Why:** D36 minimum age (partners.age_18_confirmed, PTR-14).
- **Acceptance (before):** • Approved by an admin
- **Acceptance (after):** • Approved by an admin • Applicant confirms they are 18+; under-18s blocked

### PTR-02 — Terms and payout details

- **Decisions:** D56
- **Why:** D56 notice applies to Partner terms. REVIEW: aligned with D56 wording ('material or adverse', email + inbox, immediate-effect carve-out), matching BP-04 and ADM-62.
- **Acceptance (before):** • Bank, PayPal or Students' Union account
- **Acceptance (after):** • Bank, PayPal or Students' Union account • Terms version saved • Material or adverse changes notified 30 days ahead (email + inbox); minor clarifications and urgent legal/security updates may apply immediately

### PTR-03 — Code, link and QR

- **Decisions:** D57
- **Why:** Zero referral cookie.
- **Acceptance (before):** • Can be paused
- **Acceptance (after):** • Can be paused • Link passes ?ref= into sign-up with no referral cookie

### PTR-04 — Earning rules

- **Decisions:** D36, D38a, D39
- **Why:** Revised D36/D39 and D38a. REVIEW: budget-expiry bullet now anchors the 12 months to hold_until (not just 'after 12 months') and states cash eligibility expires, per D39 and INF-48.
- **Acceptance (before):** • 5p + 5p • Paid from city revenue
- **Acceptance (after):** • 5p + 5p • Paid from city revenue • Second 5p only if the first redemption is within 12 months of sign-up • Budget-queued earnings still unpaid 12 months after hold_until lose cash eligibility (expired_converted) and convert to priority non-cash reward eligibility

### PTR-05 — Partner dashboard

- **Decisions:** D38, D38a, D39
- **Why:** D38a keeps aggregates; D38 appeals; D39 expiry status.
- **Acceptance (before):** • Sign-ups and earnings
- **Acceptance (after):** • Sign-ups and earnings (aggregate counts kept after decoupling) • Held, rejected and expired_converted earnings shown with appeal option

### PTR-08 — Promotion kit

- **Decisions:** D60
- **Why:** ASA ad disclosure (PTR-14) and D60 alcohol guardrail.
- **Acceptance (before):** • Templates with the partner's code
- **Acceptance (after):** • Templates with the partner's code • Prominent "Ad"/"#ad" upfront ("Partner of STUCO" alone is not enough) • No alcohol/18+ offers in templates

### PTR-12 — Non-cash rewards

- **Decisions:** D39
- **Why:** D39 priority non-cash eligibility (partners.priority_noncash_reward).
- **Acceptance (before):** • Event promotion, member offers, badge
- **Acceptance (after):** • Event promotion, member offers, badge • Priority for partners whose budget-queued earnings expired

### PTR-13 — Monthly statement

- **Decisions:** D39
- **Why:** D39 statement transparency.
- **Acceptance (before):** • Spreadsheet or email
- **Acceptance (after):** • Spreadsheet or email • Shows whether the city budget is funded • Shows held, queued and expired_converted earnings
