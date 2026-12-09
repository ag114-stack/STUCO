# F35: Business structure and branch pages

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F35.

**PRQ:** STU-40, 71, 73 · BP-21, 87, 88 · BA-30

**What students see:**

* **One location:** a single combined page.
* **Several locations:** a **brand page** (logo, description, a map and list of locations, and offers valid everywhere), plus a **branch page for each location**.

**A branch page shows:** "Costa · Milsom Street", the banner (the branch's own or the brand's), address and directions, opening hours with an "Open now" label, phone and social links, offers valid here, punch cards, events, and Follow, Share and Report buttons.

**Map and web addresses:** map pins open branch pages. Web addresses look like stuco.app/costa and stuco.app/costa/bath-milsom-st. Each branch has its own QR code.

| Branch field | Who can edit it |
| ----- | ----- |
| Name, address, map location | Owner (address changes are checked by STUCO). Once the address is verified, or the business is owner-confirmed, owners and managers cannot change the address or map pin themselves: the database refuses with `branch_address_locked` and the change goes through STUCO support (D77) |
| Opening hours, closures, phone, Instagram, banner, short description (up to 200 characters) | Owner or branch manager |
| Brand name, logo, main description | Owner only |
