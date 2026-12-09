# F04: Deal page

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F04.

**PRQ:** STU-39, 43, 45, 46, 76, 84

**Layout, top to bottom:**

1. Image
2. Logo and business name (plus the branch name)
3. Title and badges: 🎓 Students only · 👥 Everyone · 🆕 First visit · 🔥 X left · 18+ · Online
4. Key facts: valid times · end date · "X left at this branch" · distance · **"Starts in 02:14:05"** (if scheduled). On a limited-quantity offer, **"Live count — not reserved; first N to redeem in store"** sits directly next to the count or countdown (D61)
5. Description
6. Terms (tap to expand)
7. Where it's valid
8. **Main button** (see table). On an online offer, **"Ad · Affiliate link — STUCO may earn a commission at no extra cost to you"** sits directly above **Go to site** / **Get code** (D61)
9. Save · Share · Report a problem

**Main button states:**

| Situation | Button |
| ----- | ----- |
| Can redeem now | **Redeem** (method A or B) / **Show code** (method C) / **Go to site** (online) |
| Scheduled | Greyed out: **"Starts at 12:00"**. Saving the offer does **not** reserve one |
| Locked (wrong tier) | **🔒 Verify to unlock** |
| Outside valid times | "Available Mon–Thu from 14:00" |
| Cooldown running | "Available again in 4 min" |
| Already used (first visit, or once a day/week) | "Used ✓" |
| Sold out or limit reached | "All gone today" or "All gone" (for that branch) |
| Guest (not logged in) | **Sign up to redeem** |

**Rules**

* **Mandatory upfront copy (D61, STU-84):** the limited-count line and the affiliate line are always visible on the page itself, **never hidden behind a tap** or inside Terms. They also appear on every card that shows a count, countdown or online button (F03, F06, F16).
* **Counts are real.** "X left" and "Running low" come from the server's live redemption count for that branch. They are never rounded up, padded or faked, and a scheduled offer's countdown matches its real start time.
* The **"Online"** badge stays on online offers alongside the affiliate line.
* **18+ offers are date-of-birth gated** (D60): they're only shown to signed-in users whose date of birth shows they're 18 or over. The server applies the gate: the deal page answers `not_found` to guests and under-18s, and redemption (swipe or staff scan) refuses an under-18 with `age_restricted`. The public catalogue view `v_public_offers` applies the same gate, so a public web page never lists an 18+ offer to a guest (D80 as amended by OQ-GAP-117).
