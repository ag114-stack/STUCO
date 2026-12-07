# F07: Punch cards

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F07.

**Purpose:** Bring students back to the same places, without allowing cheating.
**PRQ:** STU-52, 53 · BP-34, 50, 94, 95, 100 · BA-12–14, 29, 31 · INF-44

| Setting | Default | Who changes it |
| ----- | ----- | ----- |
| Time between stamps | 0 min (set at business sign-up), range 0–240 | Owner. Each card can override |
| Stamps per scan | 3 (range 1–10) | Owner |
| Daily limit per student | None | Owner |
| Undo window | 2 min (range 0–30) | Owner |
| Manual correction | Any time, reason required, logged | Owner or manager |

**Flow:**

1. Staff scan the student's **ID QR**.
2. They tap **+1, +2 or +3**.
3. The student's phone updates straight away ("☕ 5/10").
4. When the card is full, it shows **"Reward ready"**.
5. On the next visit, staff scan and tap **Redeem reward**.
6. A new card starts automatically.

**Rules**

* **Only staff can add stamps**, using a device linked to that branch (D14).
* Rewards can only be claimed through a staff scan (D17).
* Punch cards are only available with **Founding Partner or Loyalty** (D31).
* **Loyalty switched off, business stays on STUCO (D31):**
  * Incomplete cards are **frozen for 12 months**: stamps are kept and restored if Loyalty is switched back on within that time. No new stamps can be added.
  * Cards already showing **"Reward ready"** must be **honoured for 30 days**: the server sets a grace deadline (`reward_grace_until`), and staff can still scan and tap **Redeem reward** until then (BA-13). After that the reward can no longer be claimed.
* **Business account closed:** all stamps and unclaimed rewards **expire immediately**, including any reward in its 30-day grace period. The server blocks reward redemption at a closed business.
* Every one of these limits is decided on the server; the apps only show the result.

**Edge cases**

* A student with a "Reward ready" card visits after Loyalty was switched off → staff see the reward with "Honour by [date]" and can redeem it; the card then completes and no new card starts.
* The 30-day grace period has passed → staff see "Reward expired" and the redemption is refused.

**Fraud flags:** lots of stamps from one device · very fast stamping · stamps outside opening hours · the same student stamped at several branches in a short time.

**Track:** stamp_added (count), stamp_undone, stamp_corrected, card_completed, reward_redeemed (in_grace), loyalty_toggled
