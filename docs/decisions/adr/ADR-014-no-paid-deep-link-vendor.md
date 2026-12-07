# ADR-014: No paid deep-link vendor for referrals

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table). Amended 2026-12-07 (Stage C) for D57.

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16). Amended 2026-12-07: no web cookie fallback (D57)

## Date

Not recorded (Technical Architecture Document v1.0). Amended 2026-12-07

## Context

Saves cost (§16). Cookies are strict opt-in with no persistent referral cookie (D57), so web attribution cannot rely on a cookie.

## Decision

**No paid deep-link vendor.** Referrals use universal links + Play Install Referrer + a manual or pasted referral code (§16). On iOS the landing page offers "Copy code & get the app" and first launch offers "Paste referral code"; everywhere there is a manual "Got a code?" field (§4.8; see `docs/architecture/mobile.md`).

**No web cookie fallback.** `stuco.app/r/{code}` passes the code as `?ref={code}` in the URL (and the browser session) directly into web sign-up; nothing is stored in a persistent cookie (D57). Web sign-up shows an attribution notice saying which partner code will be recorded. In the app, Play Install Referrer (Android) and the iOS paste prompt remain the automatic paths, with the manual code field as the fallback. The server records a referral only once per student (`profiles.referral_recorded_at`); a second code can never be added (D38a).

## Consequences

Some iOS referral attribution lost; review after the beta (§16). Expect some iOS referrals to need the code typed in (§4.8). Web visitors who leave and return later without the `?ref=` link lose attribution unless they type the code. The Expo-compatible Play Install Referrer module must be verified (OQ-ARCH-04).

## Alternatives Rejected

### Persistent referral cookie on web sign-up

Dropped on 2026-12-07: it is not strictly necessary, so under strict opt-in (D57) it could not load before consent, and STUCO keeps no referral or marketing cookies at all.

### Branch.io

Not adopted for launch; recorded as the fallback (§16). Revisit if more than about 20% of attributions are lost in the beta: consider Branch.io in P1b (verify pricing) (§4.8).
