# F18: Team, roles and branch permissions

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F18.

**PRQ:** BP-24, 25, 78–83 · BA-01–06, 18, 20, 28 · ADM-68
**Decision:** D63 (roles and staff mode). At launch all three roles exist: **owner, manager and staff** (BP-24, 25, 78, 81 are IN; Flow 19). Acting owner, join brand and owner handover are P1b (F37, D62).

**Which tool each role uses:**

| Role | Business app | Web portal |
| ----- | ----- | ----- |
| Owner | Everything they need day to day, across all branches | Full setup, brand profile, team, billing, analytics |
| Manager | Scanning, Quick Create and offers, branch profile, issues, stats and staff devices, for **their branches only** | The same, limited to their branches |
| Staff | **Scan only:** scan, stamp, today's activity, training mode and help | No access |

**What each role can do:**

| Action | Owner | Manager | Staff |
| ----- | ----- | ----- | ----- |
| Edit the brand profile | ✅ | ❌ | ❌ |
| Edit a branch profile | ✅ all | ✅ own\* | ❌ |
| Create or edit offers and punch cards | ✅ all | ✅ own\* | ❌ |
| Create content for every branch | ✅ | Only if they manage all branches | ❌ |
| Pause, resume or end offers (Business app, BA-20) | ✅ all | ✅ own | ❌ never |
| Events, Issues inbox, analytics | ✅ | ✅ own\* | Today's activity only |
| Staff devices | ✅ | ✅ own\* | ❌ |
| Invite or remove managers (team management), billing, Loyalty switch, transfer or close the account | ✅ | ❌ | ❌ |
| Notifications and Boost (P2) | ✅ | If the owner allows | ❌ |

\* The owner can switch each of these off for a specific manager (BP-79, P1b). Owner approval of manager content (BP-80) is also P1b.

**Rules**

* **Staff mode is scan only (D63):** scan, stamp, today's activity, training mode (BA-18) and help. Staff never pause, edit or end offers and never see billing.
* **Owner only:** billing, team management (inviting and removing managers), the Loyalty switch and closing the account.
* **Inviting a manager (BP-25):** the owner sends a `manager` invite and assigns branches; the invite lasts 7 days. **Removing** a manager uses `team-remove` (Appendix A3).

* Offers that cover branches outside a manager's set are read-only for that manager ("Managed by owner").
* Content shows who created it and who last edited it.
* Owner approval of managers' content is off by default (D35).
* Removing a manager ends their access immediately. Their content stays.
* Transferring ownership: both people confirm by email, and an admin checks it (BP-83, ADM-68, P1b; `ownership-transfer` is P1b).
* **Acting owners (P1b, D62):** an account whose owner isn't confirmed has no new status; capability checks on `owner_confirmed` stop it publishing, using billing or sending team invites.
* **Locked-out owners (D66, ADM-76):** an owner who has lost access to their login is recovered by an admin after checking any two of: photo ID; a callback to the phone number on the Google listing or STUCO profile; the Companies House record or proof of trading (bank statement or utility bill). The admin resets the login methods, revokes sessions and logs it in `audit_log`.
* There must always be at least one owner. The **last confirmed owner can't delete their personal account** until they transfer ownership or close the business; the server refuses with `last_owner`.
* **Closing the business** (an owner, or an admin): live and scheduled offers end, staff devices are removed, the 30% lifetime discount ends permanently (D30), and **all punch card stamps and unclaimed rewards expire immediately** (D31).
* If two people edit the same offer at once, the second person sees a warning and reloads.
