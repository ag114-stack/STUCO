# F12: Moderation and admin editing

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F12.

**PRQ:** ADM-01–16, 63, 64

**Review queue:**

* Covers new or changed offers, punch cards, events and profiles. Oldest first, with filters.
* Target review time: 24 h.
* Automatic checks (P1b) flag banned words, missing terms, small images, duplicates and suspicious claims.

**Actions:**

| Action | When |
| ----- | ----- |
| **Approve** | Everything is fine |
| **Approve with edits** | Something is fixable. The admin fixes it and the business is told what changed |
| **Request changes** | Only for information the admin can't provide |
| **Reject** | Policy breaches only. A reason is required |
| **Pause / Archive** | Problems with live content |

**Admins can edit any field at any status.**

* Image tools: crop to 1:1 or 16:9, rotate, compress, replace, or re-crop from the original.
* Every version is saved with before and after, and any version can be restored.

**Alcohol and 18+ offers (D60, CAP Code s. 18):**

* Any offer involving alcohol, or other age-restricted products, must be marked **18+**. Reviewers add the 18+ flag (Approve with edits) if a business has missed it.
* 18+ offers are **date-of-birth gated** in the app; the server hides them from anyone under 18 and from guests.
* They are **never** included in untargeted print posters, campus flyers, partner templates, or organic social posts where **more than 25%** of the audience may be under 18. This applies to STUCO's own promotion and to the kits in F22 and F14.

**Online Safety Act 2023: pre-moderation and safety controls**

Whether the Act applies is still a solicitor check (OQ-LEG-07). Until then, STUCO runs these controls for every place users can publish content:

| Content | Who creates it | Who can see it | Safety controls |
| ----- | ----- | ----- | ----- |
| Offers, punch cards, events, business and branch profiles, images | Business owners and managers | Everyone in the app and on the web | **Pre-moderated**: nothing goes live until an admin approves it (and changes to live content go back through review). Automatic checks (P1b). Admins can edit, pause or archive at any time. Anyone can report it (F08) |
| Report comments and photos | Students | STUCO admins only. The business sees a summary of the case, never the student's contact details | Never published. Reviewed by an admin as part of the case. Harmful content is removed and the account can be suspended or banned |
| Case messages | Students, businesses and admins | Admin↔student and admin↔business threads are kept separate; each side only sees its own thread (or messages an admin shares with both) | No open messaging between users: messages only exist inside a case and admins see all of them. Abuse is handled through the case |
| Student profiles | Students | Not shown to other students. Businesses only see a first name, tier and university at the till | No public profiles, comments or user-to-user messaging |

**Security:** admins have roles, use two-step login, and every action is logged.
