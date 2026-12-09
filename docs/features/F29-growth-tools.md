# F29: Growth tools

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F29.

**PRQ:** STU-20, 35–37 · ADM-29, 33, 34

* **Waitlist** (rule in D51; STU-36, ADM-33). At launch it is built **in the app and on the web** (Flow 27, `waitlist-join`), not a web form with a spreadsheet. Joining the waitlist and getting a launch-alert email are separate: the launch alert needs an **explicit, unticked opt-in box**. Leaving it unticked still saves the waitlist entry, but that person is never emailed. Each opt-in is logged as consent under PECR and UK GDPR Art. 6(1)(a): every opt-in or withdrawal, for email-only guests and signed-in users alike, is a `consent_records` row with document `waitlist` and the `waitlist_id` of the entry, written after the entry is saved. Only people who ticked it are emailed when the city launches, and they can withdraw at any time. **Retention (D78):** an unconverted guest entry is deleted 90 days after the city it asked for launches, or 365 days after sign-up when no launch reaches it (no known city, or a city with no launch date; OQ-LEG-14), unless the guest explicitly opted in to general STUCO updates; the launch-alert tick does not keep it. The form may carry a second, unticked-by-default box for general STUCO updates (`general_updates_opt_in`, OQ-GAP-115); ticking it is recorded on the entry, and the first general-updates email must carry the withdrawal link.
* **Suggest a business** (STU-37, ADM-29, IN at launch, in the app and on the web): goes into the admin leads list. Suggestions for the same Google place are merged into one lead with a count. Leads move through New → Contacted → Interested → Signed → Live, each with an owner and notes.
* **Hometown offers (P2):** a "Deals back home" row during holiday periods (D52).

**Track:** waitlist_joined (launch_alert_opt_in), business_suggested
