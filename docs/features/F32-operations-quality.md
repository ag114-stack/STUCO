# F32: Operations and quality

> Source: STUCO Feature Specification v3.0 / PRQ v10 — F32.

**PRQ:** INF-05, 11–13, 15, 24, 28, 30–33, 36–38, 42, 48

* **Environments:** separate development, testing and live versions.
* **Releases:** automatic builds and beta testing.
* **Feature switches** per city and per notification type.
* **App updates:** older versions can be forced to update, and there's a maintenance mode.
* **Monitoring:** crashes, errors and uptime, plus daily backups. Failure targets in D55.
* **Speed:** search tolerates typos, images are served from a fast content network (CDN), results load in pages, and map data is cached.
* **Analytics events:** every "Track" event in this document, with no personal data. Quality targets in D54. PostHog is **strict opt-in (Off by default)** on web and mobile, only starts after consent, stops immediately when consent is withdrawn, and identifies people only by the random `analytics_id` (D59).
* **Scheduled jobs (pg_cron, UTC):** raw swipe location purged **every 5 minutes**, never kept longer than 24 h whatever the setting says · referral link decoupling nightly at 04:15 (D38a, INF-47) · partner budget queue expiry nightly at 04:30 (D39, INF-48) · privacy complaint day-21 alert daily (D58). Every job is safe to run twice.
