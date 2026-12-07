# F28: Brand console, codes and till integrations

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F28.

**PRQ:** STU-50, 57 · BP-02, 41, 42, 71, 84, 85 · BA-19 · ADM-46, 55, 56 · INT-01–20

**Code types:**

* Till code (P1)
* **Unique single-use codes (P2):** the brand uploads a list, each student gets their own code, STUCO warns when stock is low, and the offer pauses when codes run out. This stops sharing without connecting to the brand's tills.
* Barcodes: QR, Code 128, EAN-13, UPC-A (P2)
* Codes created live by the brand's system (P3)
* Apple and Google Wallet passes (P3)

**Brand console (P2):** publish offers to many branches at once, run national campaigns, manage code lists, see combined reports, lock head-office content, and link franchise branches.

**Brand API (P2):**

* API keys and a test environment
* Manage offers, branches and code lists through the API
* STUCO sends automatic updates to brands when a code is revealed, redeemed or expires

**Checking a student at the till:** the brand's till sends the STUCO ID code and gets back only valid or invalid, the tier, and the expiry date.

**Matching records:** brands can upload the codes they redeemed at their tills (spreadsheet, secure file transfer or API) to match against STUCO's records.

**Till system connectors (P3):** built only when a brand asks for one.
