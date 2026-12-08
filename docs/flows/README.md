# User flows: conventions

> Source: STUCO User Flows v1.0 — Part 1, §0 (how to read the diagrams, flow index).

## 0. How to read these diagrams

### 0.1 Shapes and colours

| Shape | Meaning |
| ----- | ----- |
| `([ ... ])` rounded | Start or end point |
| `[ ... ]` rectangle | Screen or step |
| `{ ... }` diamond | Decision, made by the user or the server |
| `[[ ... ]]` double box | Jumps to another flow in this document |
| 🟢 green | Success end state |
| 🔴 red | Failure or blocked state, with the message the user sees |
| 🟠 amber | Allowed with a warning (e.g. "Location not confirmed") |

Every diagram starts with these style lines. Copy them if you paste a diagram into Mermaid Live or FigJam:

```
classDef ok fill:#d9f7e3,stroke:#1f9d55,color:#0b3d22;
classDef fail fill:#fde2e2,stroke:#d64545,color:#5c1111;
classDef warn fill:#fff1d6,stroke:#d9900f,color:#5c3a00;
classDef jump fill:#e8eefc,stroke:#4a6cd4,color:#13265c;
```

### 0.2 Rules that apply to every flow

* **The server decides.** Every "allowed?" diamond is checked on the server. The app only shows the result.
* **Error messages** in red boxes are the user-facing wording from the API spec's error catalogue. Please use that exact copy so both documents stay in step.
* **Retries never double-count.** Any step that changes something (redeem, stamp, report, pay) can be retried safely, so the design doesn't need "Are you sure?" screens to protect against double taps.
* **Bath Lite status** in each header shows whether the flow is in the launch build (✅ IN), is built after launch (⏩ P1b, previously "LATER": flag off, never in production UI, with a manual workaround) or is out of P1 (⛔ OUT). It follows [Bath Lite scope v2](../product/bath-lite-scope.md) (founder decisions 2026-12-08), the only scope authority for P1. Design the P1b flows too, but at lower priority.

### 0.3 Flow index

| # | Flow | Users | Spec | Bath Lite |
| ----- | ----- | ----- | ----- | ----- |
| 1 | Student sign-up | Student | F01 | ✅ |
| 2 | "I've started studying" | Member | F02 | ✅ |
| 3 | University email verification (incl. unknown domain) | Student | F02 | ✅ |
| 4 | Yearly re-check and Alumni | Verified Student | F02 | ⛔ P1b |
| 5 | Discovery: feed → deal → redeem | Student, guest | F03, F04 | ✅ |
| 6 | Method A: swipe | Student, staff | F05 | ✅ |
| 7 | Method B: offer QR scan | Student, staff | F05, F11 | ✅ |
| 8 | Method C: till code reveal | Student | F05 | ✅ |
| 9 | First-visit and limited offer sold-out paths | Student, staff | F06 | ✅ |
| 10 | Scheduled offer countdown | Student, admin | F06 | ✅ |
| 11 | Punch card stamp and reward | Staff, student | F07 | ✅ |
| 12 | Report: "Store wouldn't accept this" | Student, business, admin | F08 | ✅ (incl. My reports list) |
| 13 | Business sign-up wizard (owner / acting owner / join brand) | Business | F09, F37 | ✅ owner path · ⏩ P1b acting owner, join brand |
| 14 | Claim invite | Business owner | F09 | ✅ |
| 15 | Staff device linking | Owner/manager, staff | F11 | ✅ |
| 16 | Quick Create | Owner/manager | F36 | ✅ |
| 17 | Full offer form | Owner/manager | F10 | ✅ (simplified; per-branch limits IN) |
| 18 | Live edit → changes pending | Owner/manager, admin | F10 | ✅ |
| 19 | Manager vs owner permissions | Owner, manager, staff | F18 | ✅ (owner, manager, staff; D63) |
| 20 | Issues inbox reply | Owner/manager | F08 | ✅ portal and app |
| 21 | Admin moderation | Admin | F12 | ✅ |
| 22 | Admin move/merge branch | Admin | F37 | ⏩ P1b (deactivate and recreate at launch) |
| 23 | Founding Partner checkout | Owner | F13 | ✅ (Checkout Session + `fp_reservations`, ADR-018) |
| 24 | Renewal and Loyalty switch | Owner | F24 | ⏩ P1b (needed before Sept 2028; Loyalty switch freezes cards at launch) |
| 25 | Partner apply → earnings → payout | Partner, admin | F14 | ✅ (manual statements) |
| 26 | Account deletion | Student | F21, F30 | ✅ |
| 27 | Waitlist and suggest a business | Student, guest | F29 | ✅ (in app, explicit opt-in) |
