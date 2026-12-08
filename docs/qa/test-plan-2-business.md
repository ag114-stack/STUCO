# Test plan 2: business portal and business app cases

> Source: STUCO P1 Test Plan and QA Pack v1.0, Part 2 of 4.

**Test cases for the business portal (BP) and the Business app (BA).**

Format, personas, test data and layer codes are the same as Part 1 (§2.1, §3.2, §6). In short: **U** unit, **DB** pgTAP (**DB✓** = already covered by an existing test file), **I** Edge Function integration, **W** Playwright, **M** Maestro, **X** manual. **T0** money and trust, **T1** core journeys, **T2** the rest.

## Gaps found while writing this part

These came up when PRQ rows were mapped to the database design. They need a decision or a small addition **before** the matching tests can pass:

| # | Gap | Affects | Suggested fix |
| ----- | ----- | ----- | ----- |
| G1 | No function for **closing a business account** (BP-23). The 30-day clean-up job exists (`job_business_user_cleanup`), but nothing sets `businesses.deleted_at`, ends live offers or revokes staff devices | TC-BP-23-\* | Add `svc_close_business(p_actor, p_business)`: owner only, ends live offers, revokes devices, cancels the Stripe subscription at period end, sets `deleted_at`, writes to the audit log. **Stage C:** added to 0017 (service role only). It also expires every punch card and unclaimed reward immediately (D31) and sets the subscription discount to 0 (D30). Covered by TC-BP-23-\* |
| G2 | **Ownership-check status** for claimed or acting-owner businesses isn't stored as a field. Some tests need it | TC-BP-96-\* | Use `owner_confirmed` for P1 (already there). Fine as is, just noting it |
| G3 | The **Free plan's 1 upcoming event** limit has no check, because events are P1b | — | Leave until P1b |
| G4 | **Brand profile vs branch profile edit rights** (F35) rely on a trigger in 0011 for name, address and location. Banner and phone use RLS. Check both paths are tested | TC-BP-88-\* | Covered below |

---

## 8. Business portal (BP, P1 Must)

### 8.1 Landing, guidelines and terms (F09, F22, F30)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-01-1 | Open `/for-business` on desktop and on a 360 px phone | Shows how it works, plans (Free and Founding Partner), Student Guarantee, FAQ, and both buttons ("Sign up", "Brand? Talk to us"). No horizontal scrolling on mobile | W + X | T2 |
| TC-BP-01-2 | Open with `?utm_source=flyer` and complete sign-up | UTM stored on the business sign-up event | W | T2 |
| TC-BP-03-1 | Open the guidelines page from the offer form's help link | Guidelines open, including the explanation of methods A, B and C | W | T2 |
| TC-BP-04-1 | Finish sign-up, check the database | `consent_records` has a `business_terms` row with the version | I | T0 |
| TC-BP-04-2 | Publish a new business terms version in admin, then log in as Olive | Asked to accept the new version before continuing | W | T1 |

### 8.2 Sign-up wizard (F09, F37)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-05-1 | New owner completes all 6 steps with Google search, Quick Create first offer, Free plan | Business created as `pending`, owner team member has `accepted_at` set, first offer in review. Steps take under 5 minutes of active work | W | T1 |
| TC-BP-05-2 | Close the browser at step 3, log back in | Wizard resumes at step 3 | W | T1 |
| TC-BP-06-1 | Search for a real Bath café on Google | Name, address, coordinates, phone, website, opening hours and photo filled in, all editable | W | T1 |
| TC-BP-06-2 | Check the browser's network calls | Google calls go through `places-proxy`. **No server API key in the browser** | X | T0 |
| TC-BP-07-1 | "Can't find your business?" → enter address by hand | Location worked out from the address. Branch saved with `address_verified = false`, so it appears flagged in admin | W + DB | T1 |
| TC-BP-08-1 | Sign up with an email already used by another business user | Refused with a clear message | I | T1 |
| TC-BP-08-2 | Submit without the CAPTCHA (call the function directly) | Refused | I | T0 |
| TC-BP-08-3 | Enter a valid partner code | Saved against the business sign-up (P2 bonus later) | I | T2 |
| TC-BP-09-1 | Sign up with email and password, don't click the link, try to submit an offer | Can't publish until the email is confirmed. Link valid 24 h | W | T1 |
| TC-BP-11-1 | Step 5 → pick "First visit" template → fill 1 field | Title and terms written automatically. A limited-quantity freebie is **suggested, not required** (D16) | W | T1 |
| TC-BP-11-2 | Skip step 5 | Sign-up still completes. Checklist shows "first offer" not done | W | T2 |
| TC-BP-12-1 | Sign up a place whose Google place ID is already on STUCO | "This business is already on STUCO" with "Request access". No duplicate branch created (`duplicate_place`) | I + W | T1 |
| TC-BP-13-1 | Admin creates "Claim Café" and sends a claim invite. Owner opens the link and sets a password | Owner becomes Owner, `owner_confirmed = true`. If the profile was already approved, it goes live straight away | I + W | T1 |
| TC-BP-13-2 | Open the claim link after 15 days | "Invite expired" | I | T1 |
| TC-BP-13-3 | Open the same link a second time with a different account | Refused (`invite_used`) | I | T0 |
| TC-BP-13-4 | Open the link while logged in with a different email than the invite | Refused (`invite_email_mismatch`) | I | T0 |
| TC-BP-14-1 | Complete each checklist item one by one | Percentage goes up each time. Items: logo, first offer, first-visit offer, opening hours, check method, staff set up, sticker | W | T2 |
| TC-BP-96-1 | Max answers "No, I manage this location" | Business created with Max as **acting owner**, `owner_confirmed = false`. Banner prompts "Invite the owner" | I + W | T1 · **Deferred** (P1b, scope v2) |
| TC-BP-97-1 | New user signs up a branch of a brand already on STUCO → "Part of Test Café?" → Yes | Join request sent. Olive gets an inbox message and email | I + W | T1 · **Deferred** (P1b, scope v2) |
| TC-BP-97-2 | Olive approves | Branch added under Test Café. Requester becomes **manager of that branch only** | DB + W | T1 · **Deferred** (P1b, scope v2) |
| TC-BP-97-3 | Olive declines | No branch created. Requester told | I | T1 · **Deferred** (P1b, scope v2) |
| TC-BP-97-4 | Nobody answers for 7 days, admin decides | Admin can approve only after expiry. Owner can approve anytime | I | T2 · **Deferred** (P1b, scope v2) |
| TC-BP-98-1 | Max invites the real owner → owner accepts | Owner becomes Owner. Max becomes **manager of his branches**, no longer acting owner. `owner_confirmed = true` | I + DB | T1 · **Deferred** (P1b, scope v2) |
| TC-BP-102-1 | Owner signs up with Google, logs out, logs in with Apple using the same email | Same business account | X | T1 |
| TC-BP-102-2 | A student (Sam) signs into the business portal with the same Google account and creates a business | Same login works in both apps. Claim contains both roles. Student data and business data stay separate | X | T0 |

### 8.3 Account, profiles and branches (F09, F35)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-15-1 | "Forgot password" → email link → new password | Works. Link valid 1 hour. Old sessions still valid until they expire | W | T1 |
| TC-BP-15-2 | Log out | Session cookie removed. Portal pages redirect to login | W | T1 |
| TC-BP-16-1 | Olive calls the API for Test Barber's offers, branches, redemptions and cases (change IDs in requests) | Empty results or errors. **No data from another business** | DB✓ + I | T0 |
| TC-BP-16-2 | Owner of Test Barber reads `redemptions` with no filter | Only Test Barber rows | DB✓ | T0 |
| TC-BP-17-1 | After a Google sign-up, open the brand profile | Details copied from Google, editable | W | T2 |
| TC-BP-18-1 | Olive uploads a logo: crop to 1:1, save | Upload goes through `media-sign`, then straight to Cloudinary. Shown cropped | W + I | T1 |
| TC-BP-18-2 | Upload a 300×300 logo, then a 12 MB file | Both refused with the minimum size or maximum file size message | W | T1 |
| TC-BP-18-3 | Mo (manager) opens the brand profile | Read only. Edit buttons not shown, and a direct update to the business name is refused | W + DB | T0 |
| TC-BP-18-4 | Olive tries to change `plan` or `quality_standing` through the API | Refused: "Column can only be changed by STUCO" | DB✓ | T0 |
| TC-BP-19-1 | Edit category, description (19 characters, then 20), website and Instagram | 19 characters rejected, 20 accepted. Links format-checked | W | T2 |
| TC-BP-21-1 | Olive adds a third branch to Test Gym (Founding Partner) | Branch created. Message that the extra location is invoiced now, pro rata (D31, see TC-BP-106-\*) | I + W | T1 |
| TC-BP-21-2 | Owner of Test Barber (Free) adds a second branch | Refused: `plan_limit_locations` | I | T0 |
| TC-BP-21-3 | Olive deactivates Branch B | Branch disappears from map and feed. Its offers no longer redeemable there | W + DB | T1 |
| TC-BP-87-1 | Log in as Test Barber's owner (1 branch) and browse every screen | **The word "branch" never appears** and there's no branch picker | X | T1 |
| TC-BP-87-2 | Same check as Olive (2 branches) | Branch picker and branch names shown | X | T2 |
| TC-BP-88-1 | Mo edits Branch A's opening hours, phone and banner | Saved | W + DB | T1 |
| TC-BP-88-2 | Mo tries to edit Branch A's name or address | Refused: "Only the owner can change branch name, address or location" | DB | T0 |
| TC-BP-88-3 | Mo tries to edit Branch B (not his) | Refused | DB✓ | T0 |
| TC-BP-88-4 | Leave Branch A's banner empty | Branch page shows the brand banner instead | W | T2 |
| TC-BP-23-1 | Olive closes Test Gym (`svc_close_business`, G1) | Confirmation step. Live offers end immediately. Staff devices revoked. Stripe subscription set to cancel at period end. Business disappears from public pages | I + W | T0 |
| TC-BP-23-2 | 31 days later, run the business-user clean-up job (Olive has no other business) | Olive's business-user record queued for deletion. Redemption history at the business kept without personal data | DB | T0 |
| TC-BP-23-3 | Sam has an active card (3/5), a frozen card and a "Reward ready" card at Test Gym. Olive closes Test Gym | Every card set to `expired` **immediately**, `reward_grace_until` cleared. Sam's wallet shows them as ended. Staff can't redeem the reward (TC-BA-13-5). Subscription `discount_pct` set to 0. `audit_log` row `business.close` (D31, D30) | DB | T0 |
| TC-BP-23-4 | Mo (manager) or a staff device calls `svc_close_business` for Test Gym, or Olive calls it directly from the client | Refused: only an owner (or admin) via the Edge Function can close the business. Function isn't callable with a client token | DB + I | T0 |
| TC-BP-23-5 | Olive is the only owner of Test Café and tries to delete her **personal** account (not close the business) | Refused with `last_owner`: "Transfer ownership or close the business first". See SC-14-11 to SC-14-15 | DB + W | T0 |

### 8.4 Team and roles (F18)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-24-1 | Run the F18 permissions table as Olive (owner), Mo (manager, Branch A) and a staff device | Each action allowed or refused exactly as the table says | DB✓ + W | T0 |
| TC-BP-24-2 | Remove Mo as manager while he has the portal open | His next action is refused straight away, even with an unexpired token (RLS checks tables, not claims) | DB + X | T0 |
| TC-BP-25-1 | Olive invites a manager for Branch B only → accepted | New manager sees Branch B only. Invite valid 7 days | I + W | T1 |
| TC-BP-25-2 | Mo tries to invite a manager | Option not shown, and the API call is refused | I | T0 |
| TC-BP-78-1 | Mo opens Quick Create | Branch list shows **Branch A only**. Offer created for Branch A | M + W | T1 |
| TC-BP-78-2 | Mo opens an offer that covers Branches A and B | Read only, labelled "Managed by owner" | DB✓ + W | T0 |
| TC-BP-78-3 | Mo edits a draft limited to Branch A | Saved | DB✓ | T1 |
| TC-BP-78-4 | Free business: owner has 1 live offer, a manager submits a second | Refused: plan limit applies to the whole business (D27) | DB✓ | T0 |
| TC-BP-81-1 | Mo creates an offer, Olive edits it | Offer list shows "Created by Mo", "Last edited by Olive". "Created by me" filter works | W | T2 |

### 8.5 Creating and editing offers (F10, F36)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-89-1 | Quick Create in the portal: "% off" → "20" and "hot drinks" → Students only → preview → submit, timed | "20% off hot drinks" and terms written automatically. Done in under 60 s | W | T1 |
| TC-BP-89-2 | Same flow in the Business app | Same result (see TC-BA-27-1) | M | T1 |
| TC-BP-90-1 | Check defaults after Quick Create without opening "More options" | Branches: all (owner) or own branch (manager) or the only location · method: business default · starts now, no end date · once a day for discounts, first visit for free items · unlimited | W + DB | T1 |
| TC-BP-90-2 | Open "More options" | Every advanced setting visible and editable | W | T2 |
| TC-BP-26-1 | "＋ Create" | Offer and punch card available. Event hidden (P1b, flag off) | W | T2 |
| TC-BP-27-1 | Create one offer per method: swipe, offer scan, till code, online link | Saved with the right method. Till code requires the code. Online link requires the URL | W + DB | T0 |
| TC-BP-27-2 | Test Café sets offer to method B while the business default is A | Offer uses B (per-offer override) | DB | T1 |
| TC-BP-28-1 | Create an offer for "Everyone" and one for "Students only", then view as Mia | Mia sees only the "Everyone" offer | DB✓ + M | T0 |
| TC-BP-28-2 | Tick 18+ | Hidden from Teen (17) | DB | T0 |
| TC-BP-29-1 | Set an end date before the start date | Refused | DB | T1 |
| TC-BP-29-2 | No end date | Saved. Offer runs until ended | DB | T2 |
| TC-BP-30-1 | Valid times Mon–Thu 14:00–17:00, plus a second slot Fri 18:00–22:00 | Both slots enforced at redemption, in the branch's time zone | DB + M | T1 |
| TC-BP-30-2 | Slot crossing midnight (22:00–02:00) | Valid at 23:00. Known limit: after midnight it checks the previous day's key. Record the result | DB | T2 |
| TC-BP-31-1 | Each frequency: first visit, once a day, once a week, unlimited | Behaves as D21. Unlimited still enforces at least 5 minutes between uses | DB✓ | T0 |
| TC-BP-31-2 | Try cooldown of 3 minutes | Refused (minimum 5, D18) | DB | T0 |
| TC-BP-32-1 | Overall daily limit 1 → two students | Second gets "All gone today" | DB✓ | T0 |
| TC-BP-32-2 | Branch daily limit 1 at Branch A only | Second student refused at A, still fine at B | DB | T0 |
| TC-BP-32-3 | Branch total limit 2 at Branch A | Third student at A refused. "All gone" shown **only at Branch A** | DB | T0 |
| TC-BP-92-1 | Limited, first 5, shared across branches | Total of 5 across both branches, then "All gone" everywhere | DB✓ | T0 |
| TC-BP-92-2 | Limited per branch: A = 2, B = 1 | A sells out after 2, B after 1, independently | DB✓ | T0 |
| TC-BP-92-3 | Per-branch mode with one branch missing a quantity, then submit | Refused: `branch_quantity_required` | DB | T1 |
| TC-BP-35-1 | "First visit only" | Once per person per business, across all branches | DB✓ | T0 |
| TC-BP-36-1 | Scheduled start tomorrow 12:00 → admin approves | Status `scheduled`, countdown shown, goes live automatically at 12:00 (go-live job) | DB✓ | T1 |
| TC-BP-38-1 | Walk one offer through draft → pending review → live → paused → live → ended | Each status shown correctly in the list, including "Scheduled", "Sold out" and "Awaiting owner" | W + DB | T1 |
| TC-BP-39-1 | Edit a live offer's end date and daily limit | Applied immediately, offer stays live | DB | T1 |
| TC-BP-39-2 | Edit a live offer's title and image | Saved as "changes pending". **Students still see the old title** until approved | DB✓ + M | T1 |
| TC-BP-39-3 | Two people edit the same live offer, second saves with an old version number | Second gets "Edited by someone else a moment ago. Reload." | DB | T1 |
| TC-BP-39-4 | Lower the total quantity below the number already redeemed | Refused: `below_redeemed` | DB | T0 |
| TC-BP-39-5 | Add more quantity to a sold-out offer | Offer goes back to live | DB | T1 |
| TC-BP-40-1 | Admin makes a **major** edit to Test Café's offer | Olive gets an inbox message and email straight away, showing before and after, and the reason | DB + W | T1 |
| TC-BP-40-2 | Admin makes 3 **minor** edits the same day | One daily summary only | DB | T2 |
| TC-BP-40-3 | Olive opens the offer's version history | Every version listed with who changed it | W | T2 |
| TC-BP-41-1 | Till code offer: enter code "STUCO10", tick "Reveal only at branch" | Saved. Code never appears in any public API response or web page source | DB✓ + I | T0 |
| TC-BP-41-2 | Till code offer set to "Students only" | Warning: "Codes can be shared. We recommend swipe." Can continue | W | T1 |
| TC-BP-43-1 | Admin requests changes ("Which branches?") → Olive fixes and resubmits | Feedback shown next to the field. Resubmitted offer goes back to review with its history kept | W + DB | T1 |
| TC-BP-91-1 | Mo copies an offer to "other branches" | Only branches in his scope offered | DB + W | T1 |

### 8.6 Pausing (F10, correction C21)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-PAUSE-1 | Olive pauses a live offer, then resumes it | Works both ways | DB | T1 |
| TC-BP-PAUSE-2 | Admin pauses the offer. Olive tries to resume | Refused: "STUCO paused this offer. Check your Issues inbox." | DB✓ | T0 |
| TC-BP-PAUSE-3 | Free business with 2 paused offers after a downgrade: resume one, then the other | First resumes. Second refused with `plan_limit` (C21) | DB | T0 |

### 8.7 Punch card set-up (F07)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-34-1 | Create a card: 10 stamps, reward "Free coffee", Branch A only | Saved as draft, submitted for review | W + DB | T1 |
| TC-BP-34-2 | Try 4 stamps and 21 stamps | Both refused (5–20) | DB | T1 |
| TC-BP-34-3 | Card overrides the gap to 30 minutes, business default is 0 | Card uses 30 minutes | DB | T0 |
| TC-BP-34-4 | Free business submits a punch card | Refused: `loyalty_off` | DB | T0 |
| TC-BP-94-1 | Owner sets business defaults: gap 0, max 3 per scan, undo 2 minutes | Used by new cards. Values outside the ranges refused (gap 0–240, scan 1–10, undo 0–30) | DB | T0 |
| TC-BP-95-1 | Olive adds 1 stamp manually with reason "Missed at till" | Added. Logged with reason | DB | T0 |
| TC-BP-95-2 | Same without a reason | Refused | DB | T0 |
| TC-BP-95-3 | Mo corrects a stamp for Branch B (not his) | Refused | DB | T0 |
| TC-BP-100-1 | Olive switches Loyalty off | Students' cards become "frozen" and hidden. Stamps not added. Message that the price changes at renewal | DB + M | T0 |
| TC-BP-100-2 | Switch Loyalty back on within 12 months | Cards and stamps restored exactly | DB | T0 |
| TC-BP-100-3 | Founding Partner with Loyalty off tries to stamp | Refused (C22: Loyalty switch applies to Founding Partners too) | DB | T0 |
| TC-BP-100-4 | Sam has a "Reward ready" card when Olive switches Loyalty off (business stays on STUCO) | Card frozen with `reward_grace_until` = now + 30 days (`loyalty.reward_honour_days`). Sam still sees "Reward ready — redeem by {date}". Incomplete cards frozen for 12 months with no grace date (D31, see TC-BA-13-3) | DB + M | T0 |
| TC-BP-100-5 | Olive switches Loyalty back on during the grace period | Cards restored to their earlier status. `reward_grace_until` cleared | DB | T1 |
| TC-BP-100-6 | Test Café on Pro switches Loyalty **on** mid-term | Stripe invoices the pro-rata Loyalty amount **immediately** (`proration_behavior: 'always_invoice'`). Price worked out by the server, not taken from the request (D31) | I | T0 · **Deferred** (P1b Pro billing, scope v2) |
| TC-BP-100-7 | Test Café on Pro switches Loyalty **off** mid-term | No refund or credit note (`proration_behavior: 'none'`). Next renewal invoice excludes Loyalty | I | T0 · **Deferred** (P1b Pro billing, scope v2) |

### 8.8 Issues inbox (F08, business side)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-44-1 | Sam reports Branch A. Olive and Mo open the inbox | Both see it. Shows reason, offer, branch, time, **first name only** | W + DB✓ | T0 |
| TC-BP-44-2 | A report about Branch B | Mo doesn't see it | DB✓ | T0 |
| TC-BP-44-3 | Mo replies "Staff retrained" and marks fixed | Saved. Admin sees it. **Student doesn't see the business thread** | DB✓ | T0 |
| TC-BP-44-4 | Check the report data the business can see | No email, phone, photo or student ID | DB | T0 |
| TC-BP-45-1 | Leave a report unanswered and move time on 24 h, 44 h, 48 h | Reminders at 24 h and 44 h. Escalated to admin at 48 h (D48) | DB | T1 |
| TC-BP-104-1 | Admin upholds a case against Test Café with a strike. On day 3, Olive opens the decision in the Issues inbox → "Appeal" → writes her reasons → submit | `appeals` row: `appellant_type = business`, `subject_type = strike`, status `submitted`, `reply_due_at` 10 working days later. Olive gets an inbox confirmation with the reply date. Admin appeals queue shows it (D47) | I + W + DB | T0 |
| TC-BP-104-2 | Appeal an auto-paused offer, and separately an upheld report with no strike | Both accepted with `subject_type` `auto_pause` and `case` | I + DB | T0 |
| TC-BP-104-3 | Try to appeal on day 15 after the decision (move time, or call the function directly) | Refused: appeal window closed. The database also rejects any row submitted more than 14 days after `decision_at` (`within_window`) | DB + I | T0 |
| TC-BP-104-4 | Insert into `appeals` directly with an owner's token through the REST API | Refused (no client insert policy; appeals only via the Edge Function) | DB | T0 |
| TC-BP-104-5 | Olive and Mo read appeals; owner of Test Barber reads appeals | Olive and Mo see Test Café's appeals and their outcome. Test Barber sees none of them | DB | T0 |
| TC-BP-104-6 | Admin decides the appeal (TC-ADM-74-\*) | Olive receives the reasoned written reply in the inbox and by email. Appeal status shown in the portal and the Business app | W + M | T1 |
| TC-BP-104-7 | Appeal a decision that STUCO hasn't upheld (open case) | Not offered. Direct call refused | I | T1 |

### 8.9 Analytics (F23)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-49-1 | Olive opens analytics for the last 7 days after the seed redemptions | Views, saves, follows, redemptions (confirmed vs code reveals vs online clicks, separately), location-unconfirmed count | W + DB | T1 |
| TC-BP-49-2 | Business with 3 unique students | "Unique students" shows as hidden, not "3" (under-10 rule, F23) | DB | T0 |
| TC-BP-49-3 | Mo opens analytics | Branch A figures only | DB | T0 |
| TC-BP-49-4 | Compare totals with a manual SQL count | Match exactly | X | T1 |
| TC-BP-50-1 | After stamps and one reward | Stamps given, rewards redeemed, active cards (owner only) correct | DB | T1 |

### 8.10 Plans and billing (F13, F24)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-55-1 | Free business: try a 2nd live offer, 2nd location, 2nd staff device, a punch card | All refused with plan-limit messages and an upgrade link | DB + I | T0 |
| TC-BP-56-1 | Open `/bath` | Countdown, "Founding Partner places: X of 50 left", Student Guarantee | W | T1 |
| TC-BP-56-2 | A reservation is in progress | "Places left" counts it | DB | T0 |
| TC-BP-57-1 | Olive buys Founding Partner for 2 locations with Stripe test card 4242 | Checkout shows £99 + £49 + VAT if applicable. After payment: plan Founding Partner, badge, Loyalty on, 30% recorded (GP-9) | W + I | T0 |
| TC-BP-57-2 | Last place in the city, two owners start checkout at the same time | First gets a 30-minute reservation. Second gets "sold out" | I + L | T0 |
| TC-BP-57-3 | Start checkout, abandon it, wait 30 minutes | Place released | DB | T0 |
| TC-BP-57-4 | Webhook arrives after the reservation expired but payment succeeded | Payment honoured, plan applied | I | T0 |
| TC-BP-57-5 | Business that's already a Founding Partner starts checkout | Refused: already a Founding Partner | I | T0 |
| TC-BP-57-6 | After TC-BP-57-1, inspect Stripe and the database | Year 1 is a **one-off payment** (Checkout `mode: 'payment'`, card saved with `setup_future_usage: 'off_session'`), not a subscription. `subscriptions.year1_start_at` = the city's `launch_at`, `year1_end_at` 12 months later, `published_launch_at_purchase` recorded. A Subscription Schedule starts at `launch_at + 12 months` (Pro + extra locations + Loyalty, 30% coupon) (D28) | I | T0 |
| TC-BP-57-7 | Admin moves Test City's launch date 30 days later | Year 1, the Guarantee Date and the Subscription Schedule start all move by 30 days. `published_launch_history` keeps the earlier date. No refund offered (delay ≤ 60 days) | DB + I | T0 |
| TC-BP-60-1 | Pay with Apple Pay (Safari) and Google Pay (Chrome) in test mode | Both work | X | T1 |
| TC-BP-60-2 | Pay with a declining test card | Clear error. No plan change | W | T0 |
| TC-BP-65-1 | Downgrade a business with 3 live offers to Free | Newest live offer kept, other 2 **paused, not deleted**. Cards frozen | DB✓ | T0 |
| TC-BP-65-2 | Owner swaps which offer is live | Pause one, resume another, works within the limit | DB | T1 |
| TC-BP-66-1 | After payment, open Billing | Invoice listed with PDF, VAT number shown if entered, VAT calculated by Stripe Tax | W | T0 |
| TC-BP-69-1 | Founding Partner badge | Shown on the business page and portal | W + M | T2 |
| TC-BP-105-1 | Founding Partner paid when the published launch date was 1 Sep. Admin moves the launch to 1 Nov (61 days later) | Billing shows "Request a refund" with the reason. Request creates a refund case for admin (ADM-75). Owner told the reply time | W + I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-105-2 | Launch moved exactly 60 days later | No refund option. Request through the API refused (eligibility is more than 60 days, `fp.launch_delay_refund_days`) | DB + I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-105-3 | Two delays: +40 days, then a further +25 days | Eligible: compared with the date published **at payment** (`published_launch_at_purchase`), not the previous delay | DB | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-105-4 | Manager (Mo) or a business that isn't a Founding Partner tries to request | Option not shown. API refused | I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-105-5 | Submit the request twice (same or new idempotency key) | One request only | I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-106-1 | Test Café on Pro adds a third location mid-term | Pro-rata invoice raised and charged **immediately** (`proration_behavior: 'always_invoice'`). Amount from the server's prices, not the client (D31) | I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-106-2 | Test Gym (Founding Partner, Year 1) adds a location | £49 charged pro rata for the rest of Year 1, immediately | I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-106-3 | Test Café removes a location mid-term | No refund or credit note (`proration_behavior: 'none'`). Billing shows the lower price from the next renewal | I + W | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-106-4 | After TC-BP-106-3, add a different location before the renewal date | Uses the freed slot: **no new charge** until renewal | I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-106-5 | After the renewal, add a location | Charged pro rata again (slot no longer reserved) | I | T1 · **Deferred** (P1b, scope v2) |
| TC-BP-106-6 | Send a tampered location count or price in the request | Ignored. Server counts active branches and reads prices itself | I | T0 · **Deferred** (P1b, scope v2) |
| TC-BP-99-1 | Change the default check method in Settings | New offers use it. Existing offers unchanged | DB | T1 |
| TC-BP-99-2 | Untick "Allow unconfirmed location" | Poor-accuracy swipes now refused (links to TC-STU-49-4) | DB✓ | T0 |

*Renewal, failed payments and the Student Guarantee are in the special cases in Part 3.*

### 8.11 Help and marketing (F22)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BP-72-1 | Search the help centre for "scanner" | Finds the troubleshooting article | W | T2 |
| TC-BP-75-1 | Submit the support form from the offer page | Ticket includes business, branch, browser and page automatically. Confirmation email received | W + X | T2 |
| TC-BP-77-1 | Download the sticker for Branch A, scan the QR with a phone | Opens Branch A's page (or the app) | X | T1 |
| TC-BP-77-2 | Download for Branch B | Different QR, opens Branch B | X | T1 |

---

## 9. Business app (BA, P1 Must, plus redemption-path Shoulds)

### 9.1 Access and staff devices (F11, F18)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BA-01-1 | Olive logs in with Google | Owner mode, tabs Scan, Offers, Issues, Stats, More. Branch switcher shown (2 branches) | M | T1 |
| TC-BA-01-2 | Owner of Test Barber logs in | No branch switcher | M | T2 |
| TC-BA-01-3 | Sam (student only) logs in | "No business on this account" screen with sign-up and join links | M | T1 |
| TC-BA-28-1 | Mo logs in | Same tabs, but only Branch A data. No billing link. Owner-only settings hidden | M | T0 |
| TC-BA-02-1 | Olive → Team → Add staff device → Branch A → shows QR. Second phone: "Join as staff" → scan | Second phone linked within 60 s, opens scan-only mode (GP-8) | M + X | T0 |
| TC-BA-02-2 | Wait 61 s, then scan the same QR | Refused: link expired | I | T0 |
| TC-BA-02-3 | Two phones scan the same QR within 60 s | Only the first is linked | I | T0 |
| TC-BA-02-4 | Mo creates a link for Branch B | Refused | I | T0 |
| TC-BA-02-5 | Link a staff phone, then remove Mo's device permission before the staff phone claims | Claim refused (creator must still have permission) | I | T0 |
| TC-BA-03-1 | Olive removes staff device 1 while it's open | Device signed out at once (Realtime message). Next scan fails with "This device has been removed" | I + X | T0 |
| TC-BA-03-2 | Removed device tries to refresh its session | Fails (anonymous user deleted) | I | T0 |
| TC-BA-05-1 | On a staff device, look for offers, stats, settings, billing | Not available. Only scan, today, training, help | M | T0 |
| TC-BA-05-2 | Staff device calls the API to read offers, team or other branches | Refused or empty | DB✓ | T0 |
| TC-BA-30-1 | Mo edits Branch A's hours in the app | Saved | M | T1 |

### 9.2 Scanning and redemption (F11)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BA-07-1 | Staff device scans Sam's **Offer QR** for a method B offer at Test Barber | Offer pre-selected. One tap to confirm. Green tick. Sam's phone shows the confirmation (GP-4) | M + X | T0 |
| TC-BA-07-2 | Staff device scans Sam's **ID QR** at Test Café | Lists Sam's offers and punch cards usable at this branch now. Unavailable ones greyed out with the reason | M | T0 |
| TC-BA-07-3 | Camera can't read the code for 4 s | Backup code box appears. Typing `K7P4Q-42X`-style code works | M + X | T1 |
| TC-BA-07-4 | Scan on a dim, cracked student screen in a real shop | Read within about 1 s. Record failures per phone | X | T1 |
| TC-BA-08-1 | Scan an Offer QR older than 90 s (screenshot) | "Code expired. Ask the customer to reopen it." | I | T0 |
| TC-BA-08-2 | Scan the same fresh QR twice | Second scan refused (replay) | I + DB | T0 |
| TC-BA-08-3 | Edit one character of a token and scan | Refused (invalid signature) | U + I | T0 |
| TC-BA-09-1 | Look at the scan result | First name, tier badge and university only. **No photo, surname or email** (D04) | M + I | T0 |
| TC-BA-10-1 | Scan Mia's ID QR at Test Café | Students-only offer greyed out: "This offer is for verified students only" | M | T0 |
| TC-BA-10-2 | Scan Sam just after he redeemed | Offer greyed out: "Available again in 3 min" | M | T0 |
| TC-BA-11-1 | Tap "Redeem" twice quickly on a slow network | One redemption recorded (idempotency) | I | T0 |
| TC-BA-11-2 | Scan a student at Branch B using staff device 1 (linked to A) | Refused: device not linked to this branch | I | T0 |
| TC-BA-17-1 | Trigger each error in the F11 table (expired, used, cooldown, wrong tier, outside times, sold out, not first visit, device removed) | Each shows the exact plain-language message from the spec | M | T1 |
| TC-BA-18-1 | Training mode → scan the test QR | Shows a result. **Nothing recorded** in redemptions, stamps or analytics | M + DB | T1 |
| TC-BA-06-1 | Olive switches from Branch A to B and scans | Redemption recorded at Branch B | M | T1 |
| TC-BA-16-1 | Open "Today" on staff device 1 | Only that device's scans today | M | T2 |

### 9.3 Stamps, rewards and undo (F07)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BA-12-1 | Scan Sam's ID QR → +1 | Sam's card shows the new count within seconds | M + X | T0 |
| TC-BA-12-2 | Scan an Offer QR and try to stamp | Refused: use the ID QR for stamps | I | T0 |
| TC-BA-12-3 | Business gap 0: stamp, rescan, stamp again straight away | Both stamps added (back-to-back coffees) | DB | T0 |
| TC-BA-12-4 | Card gap 30 minutes: stamp, rescan after 5 minutes | Refused with the time remaining | DB | T0 |
| TC-BA-31-1 | Card needs 5, Sam has 4, staff tap +3 | First card full (reward ready), new card starts with 2 | DB✓ | T0 |
| TC-BA-31-2 | Max per scan set to 2, tap +3 | Not offered, and the API refuses `too_many_stamps` | DB✓ | T0 |
| TC-BA-31-3 | One scan session, do 10 actions, try an 11th | 11th refused: "Scan again". Session also expires after 2 minutes | I | T1 |
| TC-BA-13-1 | Card full → "Redeem reward" | Reward redeemed, new card starts | DB✓ | T0 |
| TC-BA-13-2 | Tap "Redeem reward" twice | Second is a no-op, not a second reward | DB | T0 |
| TC-BA-13-3 | Loyalty switched off at Test Café while Sam's card is "Reward ready" (TC-BP-100-4). On day 29 staff scan Sam's ID QR → "Redeem reward" | Reward still offered and redeemed. Card becomes `completed`, grace date cleared. No new card starts and no stamps can be added (D31) | DB + M | T0 |
| TC-BA-13-4 | Same, but on day 31 (after `reward_grace_until`) | Refused: reward no longer available | DB | T0 |
| TC-BA-13-5 | Test Café closes its account during the grace period, then staff try to redeem | Refused: card expired on closure (D31, TC-BP-23-3) | DB | T0 |
| TC-BA-13-6 | Frozen card that was **not** reward ready when Loyalty went off | No reward offered. Stamping refused (`loyalty_off`) | DB | T0 |
| TC-BA-14-1 | Add 2 stamps, undo within 2 minutes | Stamps removed. Card back to previous count | DB✓ + M | T0 |
| TC-BA-14-2 | Undo after 3 minutes | Refused: undo window passed | DB✓ | T0 |
| TC-BA-14-3 | Owner sets undo window to 0, staff try to undo | Refused for staff. Owner or manager can still correct manually | DB | T0 |
| TC-BA-14-4 | Add stamps (action 1), add more (action 2), undo action 1 | Refused: undo the newer action first (`undo_after_newer_stamps`, C18) | DB | T0 |
| TC-BA-14-5 | Undo a method B redemption on a limited offer that had sold out | Offer back on sale with one unit | DB✓ | T0 |
| TC-BA-14-6 | Undo a till code reveal | Refused: `cannot_undo_reveal` | DB | T0 |
| TC-BA-14-7 | Staff device 2 tries to undo staff device 1's action | Refused | DB | T0 |
| TC-BA-29-1 | Olive corrects −1 stamp in the app with a reason | Applied and logged | M + DB | T0 |

### 9.4 Managing on the go (F10, F15, F08, F36)

| TC | Steps | Expected | Layer | Tier |
| ----- | ----- | ----- | ----- | ----- |
| TC-BA-27-1 | Mo: Offers → ＋ → "First visit" → 1 field → preview → submit | Offer for Branch A in review, under 60 s | M | T1 |
| TC-BA-21-1 | Admin approves an offer, edits one, a limited offer sells out | Olive gets each inbox message in the app | M + DB | T1 |
| TC-BA-22-1 | Mo replies to a Branch A report in the app | Same rules as TC-BP-44-\* | M | T0 |
| TC-BA-20-1 | Pause and resume an offer from the app | Same rules as TC-BP-PAUSE-\* | M | T1 |
