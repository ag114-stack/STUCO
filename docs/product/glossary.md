# Glossary

> Source: STUCO Feature Specification v3.0 / PRQ v10 — §0.2. Amended 2026-12-07 (Stage C) for D28–D31, D36–D39, D47 and D62.

## 0.2 Glossary

| Term | Meaning |
| ----- | ----- |
| Business | The brand. It owns the plan, billing and brand profile |
| Branch | One physical location. A business with one location never sees the word "branch" |
| Brand page / Branch page | The page for a business with several locations / the page for one location |
| Owner / Manager / Staff | Full rights / content, branch profile, issues, stats and staff devices for assigned branches only / scanning only: scan, stamp, today's activity, training mode and help, never pause, edit or billing (D63). Billing, team, the Loyalty switch and closing the account are owner only |
| Acting owner | A manager who signed the business up before the real owner. The account shows "Owner not confirmed". Reminded to invite the owner at 60 days; if ownership stays unconfirmed, an admin may restrict features or suspend the account after review (D62). P1b: at launch the founder uses claim invites instead |
| Member | Account without student verification (including people who said "not a student") |
| Verified Student | Verified by university email (or, from P2, a student ID photo) |
| Alumni | Former Verified Student whose verification has expired |
| Offer | A deal published by a business. There is only **one offer type**, with settings |
| Audience | **Students only** or **Everyone** |
| Limited quantity | Only the **first N people to redeem** in store get the offer. There's no claiming in advance |
| First visit | A setting allowing each person to use the offer once per business |
| Scheduled offer | An offer with a future start time, shown with a countdown |
| Check method | How staff confirm a redemption: **A** swipe and look at the screen · **B** scan with the STUCO Business app · **C** type the business's own till code. The redemption method setting (D11) is `swipe` (A), `staff_scan` (B), `both` (A+B, the default) or `code` (C); how these map to the stored `check_method` values is in ADR-019 |
| Member code | The code staff can type when a QR can't be scanned, `K7P4Q-42X`: 5 Crockford base32 characters plus a 3-character suffix that rotates every 60 s (D10). Called the backup code in ADR-016 and the API |
| ID QR | The student's personal QR code. Changes every 30 s. Used for punch cards, proving student status, and as a backup |
| Offer QR | A personal QR code for one offer. Changes every 30 s. Used with method B |
| Punch card / Stamp | Digital stamp card / one stamp, added by staff only |
| Reward grace | When Loyalty is switched off while the business stays on STUCO, a card that was already "Reward ready" is frozen but staff can still redeem its reward until `reward_grace_until` (30 days). No new stamps are added. Closing the business account ends the grace at once (D31) |
| Founding Partner | Business that pays for Year 1 at the special price (D28) before its city launches. One of 50 places per city |
| Year 1 | A Founding Partner's first paid year: **12 months from the city's published launch date**, not from the payment date. Set-up before launch is free. A launch delay moves Year 1; a delay of more than 60 days past the date published at payment entitles a full pre-launch refund (D28). After Year 1 the business moves to Pro with 30% off for life (D30) |
| Student Guarantee / Guarantee Date | 6 extra months free for Founding Partners if the city misses its verified-student target by the Guarantee Date, 6 months after launch. The target uses the HESA student population locked on the city launch page before sales open. Applies only to Founding Partners that are active, paid-up and in Good Standing on that date; never paid as cash (D29) |
| 30% off for life | A Founding Partner's 30% discount on prevailing UK standard list prices while continuously on a paid plan. Ends permanently on downgrade to Free, account closure, or non-payment after the 14-day retries (D30) |
| Partner | Society, ambassador or individual with a referral code. Must be 18+ (D36) |
| Partner earning | A 5p (or bonus) amount owed to a partner. Statuses: pending, held, available, paid, rejected, and **expired_converted**: cash queued because the partner budget ran out that stayed unpaid 12 months after the hold ended, converted to priority non-cash reward eligibility (D39) |
| Referral decoupling | Clearing the link between a student and their referring partner once both 5p milestones have settled, or 12 months after sign-up. Totals and payout records stay (D38a) |
| Case | A report being handled by STUCO |
| Appeal | A written challenge, within 14 days, by a business (upheld report, strike or automatic pause; D47) or a partner (held or rejected earnings, suspension; D38). Reviewed by a person, with a reasoned written reply within 10 working days |
| Privacy complaint | A data protection complaint made to STUCO under s. 164A DPA 2018, through `/legal/privacy-complaint` or email. Acknowledged within 30 days (D58) |
