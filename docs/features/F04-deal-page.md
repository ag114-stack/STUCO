# F04: Deal page

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F04.

**PRQ:** STU-39, 43, 45, 46, 76

**Layout, top to bottom:**

1. Image
2. Logo and business name (plus the branch name)
3. Title and badges: 🎓 Students only · 👥 Everyone · 🆕 First visit · 🔥 X left · 18+ · Online
4. Key facts: valid times · end date · "X left at this branch" · distance · **"Starts in 02:14:05"** (if scheduled)
5. Description
6. Terms (tap to expand)
7. Where it's valid
8. **Main button** (see table)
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
