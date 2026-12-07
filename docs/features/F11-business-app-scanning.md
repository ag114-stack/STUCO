# F11: Business app and scanning

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F11.

**PRQ:** BA-01–31

**Tabs:**

* **Owners and managers:** Scan · Offers (with ＋ Create) · Issues · Stats · More. The branch switcher only appears for people with access to more than one branch.
* **Staff:** the scan screen only.

**Linking a staff device:**

1. Team → Add staff device → choose the branch → name the device.
2. A QR code appears. It changes every 60 s and can only be used once.
3. The staff member taps **"Join as staff"** on their device and scans it.
4. Devices can be removed instantly.

**Scanning:**

* **Offer QR (method B):** the screen shows the offer and the student's first name, tier and university. Staff tap **Confirm**, then see ✅.
* **ID QR:** shows the student's first name, tier and university (no photo, D04). It lists everything that student can use at this branch right now: offers and punch cards. Anything they can't use is greyed out with the reason. Staff tap **Redeem**, **+1/+2/+3 stamps** or **Redeem reward**, then see ✅.
* **Rewards after Loyalty is switched off:** a card that was already "Reward ready" can still be redeemed until its 30-day honour date (BA-13, D31). No stamps can be added. Rewards can't be redeemed at a closed business (F07).
* If the camera fails, a box for the backup code appears after 4 s.
* Undo is available within the owner's undo window.

**Error messages staff see:**

| Problem | Message |
| ----- | ----- |
| Code expired | "Code expired. Ask the customer to reopen it." |
| Already used | "Already used on [date] at [time]." |
| Cooldown | "Available again in 3 min." |
| Wrong tier | "This offer is for verified students only." |
| Outside valid times | "Valid Mon–Thu 14:00–17:00." |
| Sold out or limit reached | "All gone at this branch." |
| Not the first visit | "This customer has already used their first-visit offer." |
| Device removed | "This device has been removed. Ask your manager." |

**Training mode:** a test QR code staff can practise on. Test scans are never counted.
