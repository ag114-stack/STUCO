# Business flows (13–20)

> Source: STUCO User Flows v1.0 — Batch 2.

Each flow references the API spec (Edge Function and RPC names) and is marked against [Bath Lite scope v2](../product/bath-lite-scope.md) (founder decisions 2026-12-08 §1):

* ✅ **IN**: built and tested for the Bath launch
* ⏩ **P1b** (was "LATER"): built after launch; may have schema stubs, its feature flag defaults off and it never appears in production UI. A manual workaround exists at launch

| # | Flow | Bath Lite |
| ----- | ----- | ----- |
| 13 | Business sign-up wizard (owner / acting owner / join brand) | ✅ owner path · ⏩ P1b acting owner and join brand (claim invites at launch, Flow 14) |
| 14 | Claim invite (profile set up by STUCO) | ✅ |
| 15 | Staff device linking | ✅ |
| 16 | Quick Create | ✅ |
| 17 | Full offer form ("More options") | ✅ simplified (per-branch limits IN) |
| 18 | Live edit → changes pending | ✅ |
| 19 | Manager vs owner permissions | ✅ (owner, manager and staff at launch, D63) |
| 20 | Issues inbox reply | ✅ portal and app |

---

## Flow 13: Business sign-up wizard

**Description:** a business finds itself on Google, creates an account and submits for review. It aims to take under 5 minutes. The flow branches on who's signing up: the owner, a manager (acting owner), or a branch of a brand that's already on STUCO.

**Entry points:** `stuco.app/for-business` → "Sign up" · business link in the student app · the city launch page (`/bath`) · a partner referral link (P2)

**Success:** business status is `pending`, it's in the admin review queue, and the go-live checklist is showing.
**Failure paths:** duplicate place → request access · Places API down → manual entry · plan or checkout abandoned → stays on Free.

```mermaid
flowchart TD
  A([Landing: Sign up - 5 min]) --> B[Step 1: Search business name]
  B -->|places-proxy autocomplete| C{Found on Google?}
  C -- No / API down --> C2[Enter details by hand<br/>flagged: address_verified = false]
  C -- Yes --> D[Pick result → details filled in]
  C2 --> E
  D --> E[business-signup mode: check]
  E --> F{Result}
  F -- duplicate_place --> F1[This business is already on STUCO]
  F1 --> F2[Request access → admin checks ownership<br/>ADM-27]
  F2 --> Z1([End: wait for admin])
  F -- brand_match --> G{Is this part of brand X?}
  G -- Yes --> G1[⏩ Send join request<br/>invite-send kind: join_brand]
  G1 --> G2{Owner decides within 7 days?}
  G2 -- Approve --> G3[Branch added, requester = manager]
  G2 -- Decline --> G4[Told no. Can sign up separately or contact support]
  G2 -- No answer --> G5[Admin decides]
  G -- No --> H
  F -- clear --> H{Are you the owner?}
  H -- I own it --> I[role: owner]
  H -- I manage this location --> I2[⏩ role: acting owner<br/>Owner not confirmed]
  I --> J[Step 2: Account<br/>Google / Apple / email + password]
  I2 --> J
  J --> J1{Email confirmed?}
  J1 -- Not yet --> J2[Check your inbox. Resend after 60 s]
  J2 --> J1
  J1 -- Yes --> K[business-signup mode: create<br/>business + first branch + team member]
  K --> L[Step 3: Logo + banner<br/>media-sign → crop → upload]
  L --> M[Step 4: How will staff check offers?<br/>A recommended · B · C + punch card gap]
  M --> M1{Picked C?}
  M1 -- Yes --> M2[Warning: codes can be shared]
  M2 --> N
  M1 -- No --> N[Step 5: First offer via Quick Create<br/>first-visit suggested · save as draft]
  N --> O{Step 6: Plan}
  O -- Free --> P
  O -- Founding Partner --> O1["stripe-checkout → Stripe one-off Year 1 payment (Flow 23)"]
  O1 --> O2{Paid?}
  O2 -- Yes --> O3[Webhook: plan = founding_partner]
  O2 -- Cancelled / places sold out --> O4[Stays on Free. Can retry from Billing]
  O3 --> P
  O4 --> P
  P["Step 7: Accept business terms, confirm licences and insurance are in place (no upload) → business-submit"]
  P --> Q{Checks pass?<br/>email, terms, logo, branch}
  Q -- Missing items --> Q1[Show what's missing] --> P
  Q -- OK --> R([Submitted: under review within 24 h<br/>Go-live checklist shown])
  I2 -. after submit .-> S["⏩ Prompt: invite the owner<br/>reminder at 60 days"]
  S --> S1{"Owner confirmed?"}
  S1 -- Yes --> S2(["Owner takes over the account"])
  S1 -- "No, after admin review" --> S3["Admin may restrict features or suspend the account (D62)"]
```

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| User closes the browser mid-wizard | `get_go_live_checklist` resumes at the first incomplete step |
| Name clash on slug (e.g. two "Costa"s) | Server picks `costa-2` automatically. User never sees an error |
| Places quota or outage | `places_unavailable` → manual entry form, admin checks the address |
| Founding Partner places sell out during checkout | Reservation held for 30 min. After that `fp_sold_out` → offered Free |
| Sign-up from a phone | Wizard is mobile-friendly. Logo crop works with touch |
| ⏩ Acting owner never invites the owner | Account keeps working at first. Owner-invite reminder at 60 days, and the account appears on admin list ADM-72. If ownership is still unconfirmed, an admin may restrict features or suspend the account after review (D62) |
| Licences and insurance | The owner confirms in the business terms that the licences and insurance their offers need are in place. No documents are uploaded |
| Business doesn't want to appear in STUCO promotion | Settings → Marketing opt-out (BP-103). It applies to future campaigns and STUCO promotional kits only; printed materials already out aren't recalled |

**Bath Lite workaround:** acting owner, join brand and owner handover (BP-96, BP-97, BP-98, ADM-72) are **P1b** (scope v2). At launch the founder creates these businesses and sends claim invites (Flow 14). The 60-day owner-invite reminder, the acting-owner restrictions (capability checks on `owner_confirmed`: no publishing, billing or team invites, no new status value; D62) and the restrict-or-suspend review belong to the P1b acting-owner path.

**Track:** `biz_signup_started`, `biz_step_completed {step}`, `biz_duplicate_found`, `biz_brand_match`, `biz_submitted`, `fp_checkout_started`, `fp_checkout_completed`

---

## Flow 14: Claim invite (profile set up by STUCO)

**Description:** the founder or an admin builds a business profile and offers in advance, then sends the owner a link. This is the **main way Bath businesses join at launch**, and the launch workaround for the P1b acting-owner, join-brand and owner-handover paths (Flow 13) and for branch moves (Flow 22).

**Entry points:** email or WhatsApp link `stuco.app/business/claim/{token}` (D64; the web route `/business/claim/[token]`). Short links on `business.stuco.app` redirect to it. The invite records its channel (`email` or `whatsapp_link`).

**Success:** the owner controls the account, `owner_confirmed = true`, and the business is live if the admin had already approved it.

```mermaid
flowchart TD
  A[Admin: admin-business-create<br/>profile + branch + offers] --> B[invite-send kind: claim_business<br/>channel recorded: email or whatsapp_link]
  B --> C([Owner opens link])
  C --> D{Token valid?}
  D -- Expired after 14 days --> D1[This link has expired. Ask STUCO for a new one]
  D -- Already used --> D2[Already claimed. Log in instead]
  D -- Valid --> E[Welcome: STUCO set up your profile]
  E --> F{Signed in?}
  F -- No --> F1[Sign in / create account<br/>Google · Apple · email + password]
  F1 --> G
  F -- Yes --> G{Email matches invite?}
  G -- No, sent by email --> G1[Wrong account. Switch login or contact us]
  G -- No, whatsapp_link --> G2[Accepted, flagged for the ADM-27<br/>ownership check]
  G -- Yes --> H[invite-accept → becomes owner]
  G2 --> H
  H --> I[Review profile, branch, offers<br/>edit anything]
  I --> J["Choose check method: Both A+B (default) · A · B · C"]
  J --> K["Accept business terms, confirm licences and insurance (no upload)"]
  K --> L{Plan}
  L -- Free --> M
  L -- Founding Partner --> L1["stripe-checkout: one-off Year 1 payment (Flow 23)"] --> M
  M{Was business pre-approved?}
  M -- Yes --> N([Live now. Next: link staff devices])
  M -- No --> O([Submitted for review])
```

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| Owner edits an offer STUCO wrote, before approval | Normal draft editing. No review loop until submit |
| Owner edits text on an offer that's already live | Goes to "Changes pending" (Flow 18) |
| Owner forwards the link to a colleague | Email-sent invites require a matching email (`invite_email_mismatch`). Only a `whatsapp_link` invite may be accepted with a different email, and the claim is flagged for the ADM-27 ownership check (D64; OQ-GAP-58 closed) |
| Owner never claims | Admin sees "unclaimed" in the business list and can resend. The profile can stay hidden until claimed (admin's choice) |

**Track:** `claim_invite_sent {channel}`, `claim_opened`, `claim_completed`, `claim_expired`

---

## Flow 15: Staff device linking

**Description:** an owner (or a manager, for their own branches; D63) links a shop phone or tablet as a scan-only staff device using a QR code that changes every 60 s and works once.

**Entry points:** Business app → More → Team → Add staff device · portal → Team

**Success:** the new device opens straight into staff mode, locked to one branch.

```mermaid
flowchart TD
  subgraph Owner phone
    A([Add staff device]) --> B{Plan allows another device?}
    B -- Free plan, already 1 --> B1[plan_limit: Free includes 1 staff device<br/>→ Founding Partner]
    B -- Yes --> C[Pick branch* + name device<br/>*hidden for single location]
    C --> D[device-link-create → QR shown<br/>countdown 60 s]
    D --> E{Scanned in time?}
    E -- No --> F[Auto-refresh: new code every 55 s]
    F --> E
  end
  subgraph New staff phone
    G([Install STUCO Business]) --> H[Join as staff]
    H --> I[Anonymous sign-in + CAPTCHA]
    I --> J[Camera opens → scan QR]
  end
  E -- Yes --> J
  J --> K[device-link-claim nonce]
  K --> L{Valid?}
  L -- Expired --> L1[Code expired. Ask for a new one]
  L -- Already used --> L2[Code already used]
  L -- Creator lost permission --> L3[Not allowed. Ask the owner]
  L -- OK --> M[staff_devices row created<br/>session refreshed with staff claim]
  M --> N([Staff mode: scan screen<br/>Linked to Milsom St])
  N -. later .-> O[Owner revokes device]
  O --> P[device-revoke → device signed out instantly<br/>This device has been removed]
```

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| Staff phone has no camera permission | Explain screen → settings link. No manual-code fallback for linking (security) |
| Same phone linked twice | Second claim replaces the first link. Old row revoked |
| Staff member leaves | Owner revokes. The anonymous auth user is deleted so the refresh token dies |
| Device needs moving to another branch | Revoke and re-link. There's no "move device" in P1 |
| Owner wants to scan on their own phone | No linking needed. Owners scan from the Scan tab |

**Track:** `device_link_created`, `device_link_claimed`, `device_link_expired`, `device_revoked`

---

## Flow 16: Quick Create

**Description:** an owner (or a manager within their own branches; D63) publishes an offer in under 60 seconds in three steps.

**Entry points:** Business app → Offers → ＋ Create · portal → Offers → New · sign-up wizard step 5 · "Run this again" on a past offer

**Success:** offer status is `pending_review` (or `awaiting_owner` when owner approval is on, P1b).

```mermaid
flowchart TD
  A([＋ Create]) --> B[Step 1: Pick template<br/>% off · £ off · Free item · Buy X get Y<br/>First visit · Limited · Punch card · Other]
  B --> B1{Punch card?}
  B1 -- Yes, no Loyalty --> B2[Punch cards come with Founding Partner<br/>→ upgrade]
  B1 -- Yes, has Loyalty --> PC[Punch card builder - separate short form]
  B1 -- No --> C[Step 2: 1–2 fields e.g. How much? On what?]
  C --> D[Who's it for? Students only / Everyone]
  D --> E{Limited template?}
  E -- Yes --> E1[How many?]
  E1 --> F
  E -- No --> F[Photo: camera · profile · stock]
  F --> G{Open More options?}
  G -- Yes --> G1[Full form sections - Flow 17]
  G1 --> H
  G -- No --> H[Step 3: Preview<br/>title + terms written for you]
  H --> I{Submit or save draft}
  I -- Save draft --> I1([Draft saved])
  I -- Submit --> J[quick_create_offer submit: true]
  J --> K{Server checks}
  K -- plan_limit --> K1[Free plan: 1 live offer.<br/>Pause one or become Founding Partner]
  K -- image_required --> K2[Add a photo first] --> F
  K -- validation_failed --> K3[Highlight field] --> C
  K -- not_allowed branch --> K4[You can only create offers<br/>for your branches]
  K -- OK --> L([Sent for review<br/>We'll check it within 24 h])
```

**Defaults applied when "More options" isn't opened:** branches = owner's all / manager's own / the only location · check method = business default · starts now, no end date, opening hours · discounts once a day, free items first visit only · unlimited quantity (unless Limited template).

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| Bad signal on submit | `client_ref` idempotency: retry returns the same offer, no duplicate |
| Till code chosen for a Students-only offer | Sharing warning shown before submit |
| Template field out of range (e.g. 150% off) | Inline error, server enforces too |
| Business not yet approved | Offer held as draft and submitted with the business (Flow 13, step 7) |

**Track:** `quick_create_started {template}`, `quick_create_more_options_opened`, `quick_create_submitted {seconds}`, `quick_create_blocked {reason}`

---

## Flow 17: Full offer form ("More options")

**Description:** the same component as Quick Create with every section open. Used in the portal for full control. Per-branch limits (total and daily, BP-32) are **IN** at launch (scope v2; supersedes the earlier "per-branch limits LATER") and are enforced in the redeem RPC.

**Entry points:** portal → Offers → New (full mode) · "More options" in Quick Create · editing a draft

```mermaid
flowchart TD
  A([Full form]) --> S1[1 Basics: title, description, image, category]
  S1 --> S2[2 Who: audience, 18+, branches in your scope]
  S2 --> S3["3 How staff check it (D11): Both A+B (default) · A swipe · B staff scan · C code / online<br/>business default pre-selected"]
  S3 --> S3a{Method}
  S3a -- "Both A+B or A swipe" --> S4
  S3a -- C till code --> S3c[Enter code + reveal only at branch toggle<br/>sharing warning if Students only]
  S3a -- Online --> S3d[Link or online code]
  S3a -- B staff scan --> S3b["Suggested for high-value offers<br/>a swipe is refused: swipe_not_allowed"]
  S3b --> S4
  S3c --> S4
  S3d --> S4
  S4[4 When: start now / schedule · end date · valid days and times]
  S4 --> S5[5 Quantity and limits:<br/>unlimited or first N · shared / per branch<br/>frequency · cooldown ≥ 5 min ·<br/>total and daily limits, overall and per branch]
  S5 --> S6[6 Preview as students see it]
  S6 --> T{Save draft or submit}
  T -- Draft --> T1([Draft])
  T -- Submit --> U[submit_offer]
  U --> V{Checks}
  V -- branch_quantity_required --> S5
  V -- ends_in_past --> S4
  V -- plan_limit --> V1[Upgrade prompt]
  V -- version_conflict --> V2[Edited by someone else. Reload]
  V -- OK, start in future --> W1([Pending review → Scheduled after approval])
  V -- OK --> W2([Pending review → Live after approval])
```

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| Valid times outside opening hours | Allowed, but preview warns "Your shop is closed at this time" |
| Scheduled start before approval happens | Approved after the start time → goes live immediately |
| Manager edits an offer covering other branches | Read-only, labelled "Managed by owner" (managers are IN at launch, D63) |
| Per-branch limit reached | "All gone" only at that branch; other branches keep redeeming (BP-32) |
| Two people edit the same draft | Version check on save → `version_conflict` |

**Track:** `offer_form_section_completed {section}`, `offer_submitted {mode: full}`

---

## Flow 18: Live edit → changes pending

**Description:** a business changes an offer that's already live. Timing and limits apply instantly. Content changes go to review while the current version stays live.

**Entry points:** portal → offer detail → Edit · Business app → offer → Edit (simple fields) or Pause

```mermaid
flowchart TD
  A([Edit live offer]) --> B[offer-live-edit with expected_version]
  B --> C{Version still current?}
  C -- No --> C1[Edited a moment ago. Reload]
  C -- Yes --> D{Which fields changed?}
  D -- End now --> E1([Offer ended])
  D -- Dates, limits, quantity,<br/>valid times, frequency --> E[Applied instantly<br/>public pages refreshed]
  E --> E2{Quantity below already redeemed?}
  E2 -- Yes --> E3[below_redeemed error]
  E2 -- No, raised --> E4[Sold-out offer or branch re-opens]
  D -- Text, image, terms, audience,<br/>check method, code, URL --> F[Stored as Changes pending<br/>current version stays live]
  F --> G[Admin queue: live edit waiting]
  G --> H{Admin decision}
  H -- Approve / approve with edits --> I([Changes go live<br/>business notified])
  H -- Request changes / reject --> J([Only the edit is declined<br/>live version keeps running])
  D -- Both kinds --> K[Instant part applied +<br/>content part pending]
  K --> G
  A -. Pause .-> P{Who paused it before?}
  P -- Business or never --> P1[set_offer_paused → paused / resumed]
  P -- STUCO or system --> P2[paused_by_stuco: Check your Issues inbox]
```

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| Second content edit while one is pending | Merged into the same pending changes. Admin sees the combined diff |
| Admin edits a field the business also has pending | Admin value wins. That field is removed from pending |
| Audience changed to Students only on method C | Sharing warning before sending |
| Offer sells out during an edit | Edit still applies. Raising the quantity re-opens it |

**Track:** `live_edit_instant {fields}`, `live_edit_pending {fields}`, `live_edit_approved`, `live_edit_declined`

---

## Flow 19: Manager vs owner permissions ✅

**Description:** shows what each role sees and can do. **Owner, Manager and Staff all exist at launch** (scope v2, D63; BP-24, BP-25, BP-78, BP-81), with the `manager` invite kind and `team-remove`. Managers have a fixed set of rights at launch; per-manager permission switches (BP-79) and owner approval of manager content (BP-80) are P1b. Staff mode is **scan only**. The diagram drives screen visibility: buttons a role can't use are hidden, and the server checks everything again. (This settles the old "owner only" / "owner + staff only" conflict, OQ-SCOPE-03.)

**Entry points:** owner invites a manager (portal → Team) · any screen after login, resolved by `get_my_business_context`

```mermaid
flowchart TD
  A([Login to Business app / portal]) --> B[get_my_business_context]
  B --> C{Role}
  C -- Staff device --> S["Scan only (D63)<br/>scan · stamp · today's activity · training mode · help<br/>never pause, edit or billing"]
  C -- Owner --> O[All tabs, all branches]
  C -- Manager --> M[Fixed manager rights, own branches only<br/>permission switches P1b]
  O --> O1[Brand profile · branches · team ·<br/>billing · Loyalty · close account]
  O --> O2[Offers, Issues, Stats, devices<br/>for every branch]
  M --> M2[Create/edit/pause offers and branch profile<br/>own branches only]
  M --> M3[Issues inbox: own branches]
  M --> M4[Stats: own branches, no online redemptions]
  M --> M5[Link/revoke staff devices: own branches]
  M2 --> M6{Offer covers other branches?}
  M6 -- Yes --> M7[Read-only: Managed by owner]
  M6 -- No --> M8[Editable]
  M --> MX[Never: billing, team management, Loyalty switch,<br/>brand profile, transfer, close account]

  subgraph Invite manager
    I1([Owner: Team → Invite]) --> I2[Email + branches]
    I2 --> I3[invite-send kind: manager, 7 days]
    I3 --> I4{Invitee accepts?}
    I4 -- Yes --> I5[invite-accept → manager]
    I4 -- Expired --> I6[Owner resends]
  end
  subgraph Remove
    R1([Owner removes manager]) --> R2[team-remove → access ends at once<br/>their content stays]
  end
```

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| Manager's token still says "business_user" after removal | RLS reads tables, so every call fails straight away. App shows "You no longer have access" |
| Owner tries to remove themselves as last owner | `last_owner` error |
| Owner closes the business account | Live and scheduled offers end, staff devices are revoked, all stamps and unclaimed rewards expire immediately (D31) and the 30% lifetime discount ends permanently (D30). Only an owner (or an admin) can do this |
| Manager has one branch | No branch switcher shown |
| Staff device tries to pause or edit an offer | Not offered in staff mode; the server refuses it anyway (D63) |
| Single-location business | The word "branch" never appears. Managers are possible but rarely needed |

**Track:** `manager_invited`, `manager_accepted`, `permission_changed {switch}` (P1b, with BP-79), `manager_removed`

---

## Flow 20: Issues inbox reply

**Description:** a student report becomes a case. The business replies within 48 h and can mark it fixed. STUCO decides the outcome, and the business can appeal an upheld outcome, strike or automatic pause within 14 days (D47, BP-104).

**Entry points:** inbox message or email "New report about your offer" · portal → Issues · Business app → Issues (BA-22, IN at launch)

```mermaid
flowchart TD
  A[Student report → create_report] --> B{Open case for same offer + branch<br/>in last 24 h?}
  B -- Yes --> B1[Added to existing case<br/>report_count + 1]
  B -- No --> C[New case · deadline +48 h<br/>high priority if Store refused]
  C --> D[Business notified: inbox + email<br/>owners + managers of that branch]
  B1 --> E
  D --> E([Business opens Issues])
  E --> F[get_business_cases<br/>reason, offer, branch, first names, comments<br/>no contact details, no photos]
  F --> G{Business action}
  G -- Reply --> H[case_business_reply]
  G -- Reply + Mark fixed --> H
  G -- Ignore --> R1[Reminder at 24 h]
  R1 --> R2[Reminder at 44 h]
  R2 --> R3[48 h: escalated to admin<br/>admin may pause the offer]
  H --> I[Status → investigating<br/>admin queue updated]
  R3 --> I
  I --> J{Admin}
  J -- Needs more info --> J1[admin_case_message to student/business]
  J1 --> I
  J -- Resolve --> K{Upheld?}
  K -- Yes --> K1[Optional: strike · pause offer ·<br/>give the student the offer back]
  K -- No --> K2[Not upheld]
  K1 --> L([Outcome sent to student and business])
  K2 --> L
  K1 --> AP{"Business taps 'Appeal this decision' within 14 days?<br/>upheld case, strike or auto-pause (BP-104)"}
  AP -- "No, or window passed" --> AP0(["Decision stands. Strike expires after 90 days"])
  AP -- Yes --> AP1["appeal-submit, or pre-filled support form (category Appeal)<br/>window shown; checked on the server"]
  AP1 --> AP1a["Founder notified by email<br/>(ADM-74 admin screen is P1b)"]
  AP1a --> AP2["Fresh review against the written checklist,<br/>recorded in audit_log (D47)"]
  AP2 --> AP3{"Appeal outcome"}
  AP3 -- Overturned --> AP4["Strike or pause reversed, standing recalculated"]
  AP3 -- "Not overturned" --> AP5["Decision stands"]
  AP4 --> AP6(["Reasoned written reply within 10 working days"])
  AP5 --> AP6
```

**Edge cases**

| Situation | Behaviour |
| ----- | ----- |
| Business replies after the case is closed | `case_closed` |
| Empty reply | `body_required` |
| Three upheld reports in 30 days on one offer | Offer auto-paused (`paused_by = system`), standing "At risk" (strikes automation, ADM-22, is P1b; the founder applies it manually at launch) |
| Two automatic pauses in 90 days | Account review by STUCO (D47). Strikes expire after 90 days |
| Appeal sent after 14 days | Refused by the server. The 14-day window runs from the decision date and is enforced in the database, not the app |
| Report includes a photo | Visible to admins only unless shared in a message |
| Manager of another branch | Doesn't see the case or get the notification (managers see their own branches only, D63) |
| Appeal against a permanent ban | Needs a second reviewer (the deputy) before the reply goes out (D47) |

**Bath Lite status:** deadline reminders (BP-45) **run at launch**: `private.job_case_deadlines` queues reminders at 24 h and 44 h and escalates at 48 h, and `notify` delivers them. The Issues inbox is IN in both the portal and the Business app (BA-22). Appeals (BP-104) are IN: the "Appeal this decision" link opens `appeal-submit` or a pre-filled support form and shows the 14-day window. With a single admin at launch (D47), the founder is notified by email and reviews every appeal fresh against a written checklist: the original evidence, any new evidence, the rule applied, and whether the outcome would be the same without the original decision. The review is recorded in `audit_log` and a written reply goes out within 10 working days. Permanent bans need a second reviewer (the deputy). The ADM-74 admin screen is P1b; until then this is an email workflow.

**Track:** `case_viewed_by_business`, `case_business_replied {hours_to_reply}`, `case_marked_fixed`, `case_escalated`
