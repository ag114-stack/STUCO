# F37: Branch-first sign-up and merging businesses

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F37.

**PRQ:** BP-83, 96–98 · ADM-68–70, 72

> **Scope (bath-lite-scope.md v2, 2026-12-08):** only situations **A** and **E** are in the launch build. **B** (acting owner), **C** (join brand), owner handover (BP-96, 97, 98, ADM-72) and **D** (move or merge, ADM-70, Flow 22) are **P1b**. At launch the founder creates businesses and sends claim invites (Flow 14); a branch that signed up on its own under the wrong business is deactivated by an admin and recreated under the right business, accepting the loss of its history. No manual SQL merges in production.

| Situation | What happens |
| ----- | ----- |
| **A.** The owner signs up | Normal sign-up |
| **B.** A manager signs up, and the owner isn't on STUCO | They choose "I manage this location". The business is created with them as **acting owner** (full rights, marked "Owner not confirmed"). The app prompts them to **invite the owner**. When the owner accepts, ownership transfers and the acting owner becomes the branch manager. If ownership still isn't confirmed, there's an owner-invite reminder at 60 days. After that, an admin may restrict features or suspend the account after review (D62). Restriction uses capability checks on `owner_confirmed` (no publishing, billing or team invites), not a new status |
| **C.** The brand is already on STUCO | Detected from Google's chain information, the website domain or the name: "Is this part of Costa?" They send a **request to join** to the owners. Once approved, the branch is added and the requester becomes its manager. If no one answers within 7 days, an admin decides |
| **D.** A branch signed up on its own | An admin uses **Move or merge branch**. Offers, punch cards (with stamps kept), history, devices and managers all move. Billing is credited. Everyone is notified. It can be undone within 30 days. STUCO's right to do this is set out in the Business Terms (§2.3A). Founding Partner places follow D67 |
| **E.** Admins set everything up | Admins create the business and its branches for the owner to claim, or add branches to an existing account (`branch-create`, D65) |

**Rules:** there must always be one confirmed owner. Billing is at the business level (D32). **Owners can edit every branch.** The last confirmed owner can't delete their account until they transfer ownership or close the business (F18); the server enforces this.
