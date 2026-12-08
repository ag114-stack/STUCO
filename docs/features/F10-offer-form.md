# F10: Creating and editing offers (full form)

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F10.

**PRQ:** BP-26–32, 37–43, 99 · BA-20

**Steps:**

1. **Basics:** title, description, image, category
2. **Who:** **Students only / Everyone** · 18+ · branches (only those the person manages)
3. **How staff check it (D11):** **Both** (A+B, default and recommended) / **Swipe** (A) / **Staff scan** (B) / **Code** (C, till or online). The business default is pre-selected and can be overridden for this offer (BP-27). Staff scan only refuses swipes (`swipe_not_allowed`), and the form suggests it for high-value offers (BP-99). Method C shows the sharing warning, plus a "show code only at the branch" switch.
4. **When:** start now or schedule a time · end date (or none) · valid days and times
5. **Quantity and limits:** unlimited or first N · shared or per branch · how often per person · cooldown · overall total and daily limits · per-branch total and daily limits (BP-32, IN at launch; enforced by the server in the redemption)
6. **Preview** → **Submit** or **Save as draft**

**Rules**

* When a limit is reached, the offer shows "All gone" **only at that branch**.
* Offers involving alcohol or other age-restricted products must be marked **18+** (D60). Review adds it if it's missing (F12).
* The preview shows the mandatory copy students will see: **"Live count — not reserved; first N to redeem in store"** for first-N offers (D61). Businesses can't remove or reword it.
* **Pause, resume or end in the Business app (BA-20, IN at launch):** owners for any branch, managers for offers on their own branches only (D63). **Staff never** pause, edit or end offers.
* **Changes to a live offer:** pausing, dates and limits apply straight away. Changes to text, image, terms, audience or check method go to review, and **the current version stays live** until approved.
* When STUCO edits an offer, the business sees before and after, with the reason. Small edits are grouped into a daily summary.
* If STUCO requests changes, the feedback appears next to the relevant field. The business fixes it and resubmits.
* Drafts, copying and scheduling come in P1b (BP-37).
