# F18: Team, roles and branch permissions

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F18.

**PRQ:** BP-24, 25, 78–83 · BA-01–06, 28 · ADM-68

**Which tool each role uses:**

| Role | Business app | Web portal |
| ----- | ----- | ----- |
| Owner | Everything they need day to day, across all branches | Full setup, brand profile, team, billing, analytics |
| Manager | Scanning, Quick Create, branch profile, reports, stats and staff devices, for **their branches only** | The same, limited to their branches |
| Staff | Scanning only | No access |

**What each role can do:**

| Action | Owner | Manager | Staff |
| ----- | ----- | ----- | ----- |
| Edit the brand profile | ✅ | ❌ | ❌ |
| Edit a branch profile | ✅ all | ✅ own\* | ❌ |
| Create or edit offers and punch cards | ✅ all | ✅ own\* | ❌ |
| Create content for every branch | ✅ | Only if they manage all branches | ❌ |
| Events, Issues inbox, analytics | ✅ | ✅ own\* | Today only |
| Staff devices | ✅ | ✅ own\* | ❌ |
| Invite managers, billing, Loyalty switch, transfer or close the account | ✅ | ❌ | ❌ |
| Notifications and Boost (P2) | ✅ | If the owner allows | ❌ |

\* The owner can switch each of these off for a specific manager (P1b).

**Rules**

* Offers that cover branches outside a manager's set are read-only for that manager ("Managed by owner").
* Content shows who created it and who last edited it.
* Owner approval of managers' content is off by default (D35).
* Removing a manager ends their access immediately. Their content stays.
* Transferring ownership: both people confirm by email, and an admin checks it.
* There must always be at least one owner. The **last confirmed owner can't delete their personal account** until they transfer ownership or close the business; the server refuses with `last_owner`.
* **Closing the business** (an owner, or an admin): live and scheduled offers end, staff devices are removed, the 30% lifetime discount ends permanently (D30), and **all punch card stamps and unclaimed rewards expire immediately** (D31).
* If two people edit the same offer at once, the second person sees a warning and reloads.
