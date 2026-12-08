# F06: Limited-quantity, first-visit and scheduled offers

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F06.

**Purpose:** Create real urgency to go into the shop, at no cost to STUCO, using one simple offer type.
**PRQ:** STU-45, 46, 76, 84 · BP-32, 35, 36, 92 · ADM-65

## How it works

| Setting | Behaviour |
| ----- | ----- |
| **First N to redeem** | Only the first N **confirmed redemptions in the shop** get the offer. **No claiming or reserving in advance.** When the count reaches 0, the offer shows "All gone" |
| **Shared or per branch** | Either one total across all branches, or a separate number for each branch |
| **Per-branch limits** (BP-32, IN at launch) | On top of the offer's overall limits, each branch can have its own **total** and **daily** limit (D22). When a branch reaches its limit, the offer shows "All gone" **only at that branch**. The server enforces every limit in the redemption |
| **First visit only** | Each person can use it **once per business** (across all its branches). It's for anyone who hasn't redeemed at that business on STUCO before, so not only people new to STUCO |
| **Scheduled start** | Shows a **"Starts at 12:00" countdown**. Admins stagger these across launch week (ADM-65) |
| **Audience** | Works with either Students only or Everyone |

## What counts as one redemption

A completed swipe (A), a confirmed staff scan (B, including ID QR and member code scans), or a code being shown (C). An offer set to A+B counts whichever happens (D11).

## Rules

* The live count shows what's left **at the branch the student is looking at**. "Running low" appears at 20% or less (D24).
* **Mandatory upfront copy (D61, STU-84):** every limited count and every countdown on a limited offer shows **"Live count — not reserved; first N to redeem in store"** right next to it, on cards, rows and the deal page. It is **never hidden behind a tap**.
* **Counts come from real server data:** the number shown is the server's live count of confirmed redemptions against the real quantity. It is never padded, rounded up or faked to create urgency, and the "Starts at" countdown is the offer's real start time.
* **Nothing is ever reserved.** If an offer ends before its quantity runs out, it simply ends. There are no unused claims.
* If the last unit is redeemed by two people at exactly the same moment, only one redemption succeeds.
* Limited-quantity and first-visit offers are **optional** for businesses. The sign-up wizard suggests them.
* City launch target: see D25.

## Edge cases

* The offer sells out while the student is travelling to the shop → "All gone at this branch". The app shows other branches that still have some, if the business has any.
* Someone who isn't verified taps a Students-only offer → they're taken through verification and then brought back to the offer.

**Track:** limited_viewed, limited_redeemed, sold_out (branch), first_visit_redeemed, scheduled_viewed
