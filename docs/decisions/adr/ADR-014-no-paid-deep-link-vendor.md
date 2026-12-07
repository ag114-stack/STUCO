# ADR-014: No paid deep-link vendor for referrals

> Source: `_import/STUCO Documentation.md`, Technical Architecture Document v1.0 §16 (ADR table).

## Status

Accepted (listed as a decision in Technical Architecture Document v1.0 §16)

## Date

Not recorded (Technical Architecture Document v1.0)

## Context

Saves cost (§16).

## Decision

**No paid deep-link vendor.** Referrals use universal links + Play Install Referrer + a manual or pasted referral code (§16). On iOS the landing page offers "Copy code & get the app" and first launch offers "Paste referral code"; everywhere there is a manual "Got a code?" field and a cookie fallback on web sign-up (§4.8; see `docs/architecture/mobile.md`).

## Consequences

Some iOS referral attribution lost; review after the beta (§16). Expect some iOS referrals to need the code typed in (§4.8). The Expo-compatible Play Install Referrer module must be verified (OQ-ARCH-04).

## Alternatives Rejected

### Branch.io

Not adopted for launch; recorded as the fallback (§16). Revisit if more than about 20% of attributions are lost in the beta: consider Branch.io in P1b (verify pricing) (§4.8).
