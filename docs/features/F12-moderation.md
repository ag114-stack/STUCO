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

**Security:** admins have roles, use two-step login, and every action is logged.
