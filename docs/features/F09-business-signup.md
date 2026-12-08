# F09: Business sign-up and profile

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F09.

**Purpose:** Get a business live in under 5 minutes, or let it claim a profile that STUCO has already set up.
**PRQ:** BP-01–19, 21, 23, 102, 103 · ADM-26, 27

**Sign-up steps:**

1. **Find your business:** search Google Maps, and the details fill in automatically. If it's not there, enter the details by hand. The app asks "Are you the owner?" (see F37) and checks whether the brand is already on STUCO (see F37).
2. **Account:** sign in with Google, Apple, or email and password. Add name, role, phone and a referral code if they have one. Confirm the email address.
3. **Branding:** logo and banner, with a cropping tool, or use the photo from Google.
4. **How will your staff check STUCO offers?** **Both (A+B, recommended and pre-selected)**, Swipe (A), Staff scan (B) or Code (C), with a short explanation of each (D11, BP-99). They also set the default time between punch card stamps.
5. **First offer with Quick Create (F36):** the app suggests a first-visit offer and an optional limited-quantity freebie.
6. **Choose a plan:** **Free** or **Founding Partner**. If they choose Founding Partner, Stripe Checkout opens for a **one-off Year 1 payment** that also saves the card for renewal (F13, F24). Then they accept the terms, including the **licences and insurance warranty** → install the Business app if staff will scan (B or A+B), or add staff → submit for review.

**Go-live checklist:** logo · first offer · first-visit offer · opening hours · check method · staff set up · window sticker. Shown as a % complete.

**Claiming a profile STUCO created:** the owner gets an invite that lasts 14 days, by email or as a WhatsApp link. The link is `stuco.app/business/claim/{token}`; `business.stuco.app` short links redirect to it (D64). The invite records its channel (`email` or `whatsapp_link`); only a `whatsapp_link` invite may be accepted with a different email, and that claim is flagged for the admin ownership check (ADM-27). They set a password (or use Google or Apple), review the profile and offers, and accept the terms. If it was already approved, it goes live straight away.

**Rules:**

* If the Google place is already on STUCO, the business is offered **"Request access"** instead of creating a duplicate.
* Nothing is published until the email address is confirmed.
* **Locked-out owners (D66, ADM-76):** recovered by an admin after two checks (see F18), logged in `audit_log`.
* **Admins can add branches** to any business with `branch-create` (D65, ADM-69).
* **Licences and insurance:** when accepting the Business Terms, the business confirms it holds every licence (for example a premises licence for alcohol) and the insurance its offers need. This is a warranty in the terms; **no documents are uploaded**.
* **Marketing opt-out (BP-103):** in portal Settings, the owner can opt out of STUCO featuring the business in its own promotional campaigns and kits. It applies to **future campaigns only**; materials already printed are not recalled. The server records when it was set (`marketing_opt_out_at`). It doesn't affect the business's own marketing kit (F22).

**Track:** marketing_opt_out_changed (on/off)

## Build status (Stage F, 2026-12-08)

The backend is built; the portal wizard is not.

* **`business-signup`** (API Part 2 §9.3), owner path only (`i_am: owner`):
  * Cloudflare Turnstile and IP limits;
  * `mode: "check"` for duplicate places;
  * the city is picked on the server from the branch location;
  * website, phone and role title are validated in SQL;
  * slugs are retried on the server.
* **`business-submit`** submits the business for review. A failing draft offer is skipped, not blocking.
* **Claim invites:** `invite-send` (`claim_business` kind, admin only) and `invite-accept`. The email links to `/business/claim/{token}`, and the invite token is blanked from the queue once sent.
* **Branches:** `branch-create` (owner).
* **Quick Create:** the RPC `quick_create_offer`. Submitting an offer is the RPC `submit_offer`.
* **Marketing opt-out (BP-103):** the RPC `set_business_marketing_opt_out`.
* **Not built:**
  * acting owner and join brand (P1b, founder decisions 2026-12-08; OQ-SCOPE-16 closed);
  * the chain hint (P1b, OQ-GAP-57);
  * the WhatsApp claim channel (D64, Stage G);
  * admin branch-create (D65, Stage G);
  * `places-proxy` and `media-sign` (Stage G). Until `places-proxy` exists, every self-service branch is flagged for the admin address check.
