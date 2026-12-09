# Runbook: delete a partner-only account (P1, manual)

> Decision: [D79](../decisions/product-decisions.md) (OQ-GAP-111). Requirement: PTR-16. Retention rule: D50.

A **partner-only account** is a partner-portal user who has no student profile and no business
membership. `account-delete` cannot handle it, so in P1 the founder deletes it by hand from an email
request. Self-service partner deletion is **P1b**. A person who is also a student or a business user
deletes their account through the normal flow ([Flow 26](../flows/admin-billing-partner.md)); that
flow already removes a personal partner's bank details and contact data.

**Who:** a `super_admin` or `support` admin. **When:** within 30 days of the request (D05).

| Step | Action |
| ----- | ----- |
| 1 | Open the request in the shared inbox. Confirm identity: the request must come from the partner's contact email on record, or the admin calls back on a number the partner gave when applying. Write the check in the support thread |
| 2 | Find the partner (Admin → Partners) and note its id and the person's Auth user id from `partner_users` |
| 3 | Check for a payout in progress: any payout with status **due** must be paid (`admin_mark_payout_paid`) before erasure, because the bank details are needed to pay it. The function refuses with `conflict` while one is due. Tell the partner the date it will be paid and finish after that |
| 4 | Run the service function `svc_erase_partner_account(admin id, partner id, reason)` from the Supabase SQL editor as the project owner (no other route is built). It removes the partner's name, contact email, social links, expected reach, payout method and encrypted bank details, pauses the partner so no new earnings accrue, and writes `partner.erase` to the audit log with the reason. It returns `next_step: delete_auth_user` |
| 5 | Delete the Auth user in the Supabase dashboard (Authentication → Users). `partner_users` rows go with it. If the person is on several partners, repeat step 4 for each partner they are the only member of |
| 6 | Check PostHog: if the person had opted in to analytics, delete their person record by `analytics_id` (read it from `partner_users` before step 5) and note it in the thread |
| 7 | Reply in writing that the account is deleted and which records stay |

## What is deleted and what stays

| Deleted | Kept |
| ----- | ----- |
| Partner name, contact email, social links, expected reach, payout method, bank or PayPal details, the Auth user and the partner-portal link | **Payout and earnings records** for 6 years (D50) and the partner's referral code and aggregate counts, with no personal data. The audit row records the admin, the reason and the partner id only |

The 6-year records are purged by the annual manual runbook after the accountant signs off (D50; the
first purge is not before 2033).

## Rules

- Never delete the partner row itself: its payouts and earnings reference it.
- Never paste the contact email, bank details or the reason's personal content into a ticket title, a
  log or an analytics event (CLAUDE.md rule 3).
- Do not run this for a partner that other people still manage (a society with several committee
  members): remove the person's `partner_users` row instead and leave the partner as it is.
