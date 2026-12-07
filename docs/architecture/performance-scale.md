# Performance and scalability

> Source: STUCO Technical Architecture Document v1.0 — §13 and §14.

## 13. Performance targets and how they're met

| Target | How |
| ----- | ----- |
| **Feed \< 2 s (4G, first useful content)** | Cached feed from MMKV shown instantly, then refreshed · `compute_feed` returns all rows in **one RPC** · indexes: geography GIST, `offers(status, starts_at)`, `offer_branches(branch_id)` · popularity from a materialised view, not live counts · result capped at about 60 offers, images as 400 px Cloudinary variants with `f_auto` · database in London, same region as users · Supabase client reused, no extra auth calls |
| **Scan → result \< 1 s (p95)** | One Edge Function call (`scan`) doing HMAC verify + scan session in a single DB round trip (a `SECURITY DEFINER` function that does decrypt + verify + replay insert + eligibility query together) · Edge Function kept warm by the health check every minute (⚠️ cold starts are usually small for Deno functions, but measure) · the scan screen shows the camera immediately and decodes on the device (`expo-camera` barcode scanning) |
| **Swipe → confirmation \< 1.5 s** | Location requested when the deal page opens (not on swipe), so the fix is ready · `redeem-swipe` = idempotency check + geofence + `redeem_offer` in one transaction · confirmation animation starts optimistically **only after** the server replies (no fake success) |
| **Map browse** | Viewport query with geometry GIST, client clustering, debounced 300 ms on pan |
| **Search** | Trigram + tsvector GIN indexes, 250 ms debounce, 30-result pages |
| **Live "X left"** | Broadcast messages coalesced to 1 per second per offer |
| **App start** | Hermes engine, splash held only until session and cached feed are loaded, fonts bundled |
| **Web pages** | ISR for public pages, edge caching on Vercel, `next/image` for non-Cloudinary assets |

**Load test before launch:** k6 script (staging) simulating Freshers week: 500 concurrent students browsing, a scheduled offer going live with 300 attempts in 60 s on one offer, and 20 staff devices scanning at 1 scan every 10 s. Pass: no double redemptions, p95 within targets, no deadlocks.

## 14. Scalability path

### 14.1 Stages

| Stage | Users (verified students) | Architecture changes |
| ----- | ----- | ----- |
| **Bath (P1)** | ~3k | As designed. Smallest paid compute is enough |
| **5 cities (Y1)** | ~15k | Same. Watch Realtime connections and the most expensive RPCs |
| **15–30 cities (Y2–Y3)** | 60k–150k | Bigger compute tier · move `compute_feed` candidates into a per-city cache table refreshed every 1–5 min · partition `redemptions` and `stamps` by month · consider Supavisor transaction pooling for Edge Functions |
| **55 cities + India (Y4–Y5)** | 300k–500k | **Read replica** for analytics, admin dashboards and the reporting database (INF-14) · move fraud and analytics jobs off the primary · Redis (e.g. Upstash) for rate limits and feed caches if Postgres counters become hot · consider a separate **India project** if latency or data rules require it |

### 14.2 Known Supabase limits to watch (⚠️ verify current values for your plan and compute size)

| Limit | Why it matters | Mitigation |
| ----- | ----- | ----- |
| Database connections | Edge Functions + PostgREST + Realtime all use connections | Use the pooler for Edge Functions, avoid long transactions |
| Realtime concurrent connections and messages per second | Students on deal pages, wallet channels | Join `stock:*` only while the deal page is open, coalesce messages, unsubscribe when the app is in the background |
| Edge Function execution time and memory | Large imports (affiliate CSV, branch bulk import) | Process in batches through the queue, or run in a GitHub Action with the service key |
| Database size and egress | Images are on Cloudinary, so mostly fine | Partition and archive old redemptions after anonymisation |
| Free plan projects pause when inactive | Would break a beta | **Use Pro for staging during the beta and for production from day one** |
| Custom Access Token Hook + MFA availability | Core of the role model | Confirm on the plan before building |

### 14.3 When to add read replicas or caching

Add a **read replica** when any of these is true for two weeks in a row: database CPU \> 60% at peak with analytics/admin queries in the top 10 of `pg_stat_statements`; dashboard queries slow down redemptions (p95 \> target); or the reporting database (INF-14) is needed for brand reports. Add **caching** for the feed when `compute_feed` is the top query by total time, or when city launches cause CPU spikes over 80%.

### 14.4 India

* Latency from India to London is noticeable (roughly 150–250 ms per round trip; measure it). The design keeps calls to one per action, which limits the impact.
* ⚠️ **Data residency:** check whether the DPDP Act (and its rules, once notified) or contracts with Indian partners require data to stay in India. If so, run a **separate Supabase project in an Asian region** for India, with its own Stripe/Razorpay integration and a shared codebase (market selected at login by city). This is an ADR to write before P3.
