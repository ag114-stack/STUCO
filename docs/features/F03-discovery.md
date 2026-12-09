# F03: Discovery (feed, map, search)

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F03.

**Purpose:** Show what's worth it nearby without the student having to search.
**PRQ:** STU-23–32, 34, 36, 38, 65, 72

**Discover tab rows, in this order:**

1. **You're here** (only shown when the student is at a branch, see F05)
2. **Going fast** (limited-quantity offers, with "X left")
3. **Starting soon** (scheduled offers, with countdowns)
4. **First visits**
5. Top picks near you
6. Open now
7. Ending soon (within 72 h)
8. Brands & Online
9. Your punch cards
10. Your favourites

Empty rows are hidden. New users see "First visits" higher up.

**Ranking:** distance 40% · matches their interests 20% · popularity over the last 7 days 20% · how new the offer is 10% · featured weight 10%. Locked offers are pushed down. Offers outside their valid times show "Available from…".

**Browse tab (map):**

* Pins are branches. Nearby pins group together when zoomed out.
* "Search this area" button.
* A panel can be pulled up from the bottom to show results as a list.
* Filters: category, Open now, Limited, First visit, Students only.

**Search:** looks at business names, offer titles and tags. Tolerates typos. Results update 250 ms after typing stops. Recent searches are shown.

**Rules**

* Radius options: 1, 5, 10 or 25 km (5 km default).
* Results load 30 at a time.
* 18+ offers are hidden from under-18s in the feed and search: they're date-of-birth gated on the server (D60). Guests do not see them either, including in the public catalogue view `v_public_offers`, which lists an 18+ offer only to a signed-in adult (D80 as amended by OQ-GAP-117, CAP Code D60).
* Every card that shows a limited count or countdown ("Going fast", "Starting soon", map list) carries **"Live count — not reserved; first N to redeem in store"** next to it, and the Brands & Online row carries the affiliate disclosure in its header (D61, F04, F06, F16).
* Students-only offers are hidden from people who said "not a student", unless they turn the toggle on.
* Location is only used during the session. It's never saved to the profile.

**Edge cases**

* Fewer than 5 offers nearby (D51) → **Join waitlist** and **Suggest a business**.
* Location refused → the app uses the city they chose.

**Track:** feed_viewed, row_scrolled, pin_tapped, search, filter_applied, no_results
