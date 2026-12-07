# Technical risks and mitigations

> Source: STUCO Technical Architecture Document v1.0 — §17.1. Open technical questions (§17.2) live in docs/decisions/open-questions.md.

## 17. Risks, mitigations and open questions

### 17.1 Technical risks

| Risk | Likelihood | Impact | Mitigation |
| ----- | ----- | ----- | ----- |
| **Scope vs. the launch build** | High | High | Bath Lite scope agreement (OQ-SCOPE-01). Build the money-and-trust core first: auth, offers, redemption A/B/C, punch cards, moderation, Founding Partner checkout. Everything else behind flags or in P1b |
| GPS inaccuracy indoors (method A) | High | Medium | Per-branch radius (10–50 m), "location not confirmed" label, method B fallback, monitor unconfirmed rate per branch and adjust |
| RLS mistakes expose data | Medium | High | pgTAP tests per role in CI, Supabase security advisor before release, founder review of every migration |
| QR or redemption fraud | Medium | Medium | Signed tokens, single use, device limits, fraud flags, staff see name and tier |
| Supabase feature limits (hooks, branching, Realtime auth) on our plan | Medium | Medium | Verify in week 1 (open question list). Fallbacks documented: claims via RPC, staging project instead of branching, Postgres Changes for low-volume channels |
| Stripe schedule complexity causes wrong renewals | Medium | High | Stripe test clocks to simulate year-1 renewal, reconciliation job comparing Stripe vs `businesses.plan` nightly |
| App Store rejection (location, login, account deletion, demo access) | Medium | Medium | Sign in with Apple included, in-app account deletion, clear permission text, demo branch with large radius for reviewers |
| University emails filtering our codes | Medium | High | Resend with authenticated domain, plain emails, test with Bath and Bath Spa addresses in beta, support fallback |
| Clock skew on student phones breaks QR | Low | Medium | Server time offset stored at sync, ±1 window, warning screen |
| Developer unavailable after launch | Medium | High | Documentation, README, ADRs, IP and account ownership with STUCO, paid support rate agreed in advance |
| Cost spikes (Maps, analytics, compute) | Low | Medium | Usage alerts, field masks, event dictionary, compute sized per stage |
| Data protection gaps (location, verification) | Medium | High | DPIA before launch, location purge after 24 h, legal review of privacy notice |
