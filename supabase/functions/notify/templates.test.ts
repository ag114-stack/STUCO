// Tests for notify's templates (API Part 3 §13.3) and provider classification.

import { assert, assertEquals, assertFalse } from "@std/assert";
import { createTestHarness, jsonResponse } from "../_shared/testing/mod.ts";
import { RESEND_EMAILS_URL, retryAfterSeconds, sendEmail } from "./providers.ts";
import { escapeHtml, formatDate, formatMoney, renderMessage, TEMPLATE_TYPES } from "./templates.ts";

const OPTS = { webUrl: "https://stuco.app" } as const;

/**
 * Every type that SQL enqueues at launch (0013–0021 `private.enqueue` / `enqueue_many`) plus
 * the §13.3 list. `auth.code` is sent by Supabase Auth and deliberately has no template.
 */
const LAUNCH_TYPES = [
  "verify.code",
  "verify.result",
  "verify.reminder",
  "account.device_revoked",
  "account.deletion",
  "account.inactive_warning",
  "case.update",
  "case.business_new",
  "case.business_reminder",
  "wallet.reward_ready",
  "content.status_changed",
  "content.edited_by_stuco",
  "billing.receipt",
  "billing.renewal_reminder",
  "billing.payment_failed",
  "billing.guarantee_extended",
  "business.closed",
  "appeal.received",
  "appeal.decided",
  "privacy_complaint.acknowledged",
  "privacy_complaint.outcome",
  "team.invite",
  "team.join_request",
  "team.join_decided",
  "team.removed",
  "team.member_removed",
  "branch.added_by_stuco",
  "partner.statement",
  "legal.terms_change",
  "admin.privacy_complaint_ack_due",
  "admin.case_escalated",
  "admin.appeal_received",
  "waitlist.launch_alert",
];

/** A representative payload per type, matching what SQL enqueues. */
const PAYLOADS: Record<string, Record<string, unknown>> = {
  "verify.code": { email: "ab1@bath.ac.uk", code: "012345", expires_minutes: 10 },
  "verify.result": { result: "verified", expires_at: "2028-09-30T00:00:00+00:00" },
  "verify.reminder": { days_left: 7 },
  "account.device_revoked": { count: 1 },
  "account.deletion": { stage: "requested", cancel_until: "2027-10-08T10:00:00+00:00" },
  "account.inactive_warning": { delete_after_days: 30 },
  "case.update": { case_id: "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b", resolved: true, outcome: "upheld" },
  "case.business_new": { case_id: "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b", priority: "normal" },
  "case.business_reminder": { hours_left: 24 },
  "content.status_changed": { entity: "offer", status: "approved", title: "2 for 1 coffee" },
  "content.edited_by_stuco": { entity: "offer", reason: "Spelling" },
  "billing.receipt": { welcome: "founding_partner" },
  "billing.renewal_reminder": { renews_at: "2028-09-20T00:00:00+00:00", days: 30 },
  "billing.guarantee_extended": { new_period_end: "2029-03-20T00:00:00+00:00" },
  "appeal.received": { reply_due_at: "2027-10-15T17:00:00+00:00" },
  "appeal.decided": { status: "upheld" },
  "team.invite": { email: "x@example.test", kind: "manager", expires_at: "2027-09-08T10:00:00Z" },
  "team.join_request": { branch_name: "Milsom Street", requester: "Sam Owner" },
  "team.join_decided": { approved: true },
  "team.removed": { business_name: "Sally Lunn's" },
  "team.member_removed": { team_member_id: "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b", role: "manager" },
  "branch.added_by_stuco": {
    branch_id: "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b",
    branch_name: "Milsom Street",
    business_name: "Bath Beans",
  },
  "partner.statement": { amount_minor: 1250 },
  "admin.privacy_complaint_ack_due": { ack_due_at: "2027-10-21T09:00:00+00:00" },
  "admin.case_escalated": { case_id: "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b", priority: "normal" },
  "admin.appeal_received": {
    appeal_id: "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b",
    appellant_type: "business",
    subject_type: "case",
    reply_due_at: "2027-10-15T17:00:00+00:00",
  },
  "waitlist.launch_alert": { email: "guest@example.test", city_name: "Bath", city_slug: "bath" },
};

Deno.test("templates: every launch type renders in British English with text, HTML and inbox copy", () => {
  for (const type of LAUNCH_TYPES) {
    const result = renderMessage(type, PAYLOADS[type] ?? {}, OPTS);
    assert(result.ok, `${type} must render`);
    const c = result.content;
    assert(c.subject.length > 0 && c.subject.length <= 120, type);
    assert(c.title.length > 0 && c.title.length <= 120, type);
    assert(c.body.length > 0 && c.body.length <= 1000, type);
    assert(c.text.endsWith("STUCO"), type);
    assert(c.html.startsWith("<!doctype html>"), type);
    // No tracking pixels or images (integrations.md §10.2).
    assertFalse(/<img|<script/i.test(c.html), type);
    // British spellings only.
    assertFalse(/\b(color|organization|authorize|canceled|center)\b/i.test(c.text), type);
  }
  assertEquals([...TEMPLATE_TYPES].sort(), [...LAUNCH_TYPES].sort());
});

Deno.test("templates: the verification code is only in the email, never the inbox or push copy", () => {
  const result = renderMessage("verify.code", PAYLOADS["verify.code"] ?? {}, OPTS);
  assert(result.ok);
  assert(result.content.text.includes("012345"));
  assert(result.content.html.includes("012345"));
  assertFalse(result.content.title.includes("012345"));
  assertFalse(result.content.body.includes("012345"));
  // The university address is never echoed into the message.
  assertFalse(result.content.text.includes("ab1@bath.ac.uk"));
});

Deno.test("templates: required fields are enforced (bad_payload) and unknown types have none", () => {
  assertEquals(renderMessage("verify.code", { code: "12345" }, OPTS), { ok: false, reason: "bad_payload" });
  assertEquals(renderMessage("verify.code", { code: "abcdef" }, OPTS), { ok: false, reason: "bad_payload" });
  assertEquals(renderMessage("verify.result", { result: "maybe" }, OPTS), {
    ok: false,
    reason: "bad_payload",
  });
  assertEquals(renderMessage("account.deletion", {}, OPTS), { ok: false, reason: "bad_payload" });
  assertEquals(renderMessage("billing.guarantee_extended", { new_period_end: "x" }, OPTS), {
    ok: false,
    reason: "bad_payload",
  });
  assertEquals(renderMessage("team.invite", { kind: "join_brand" }, OPTS), {
    ok: false,
    reason: "bad_payload",
  });
  assertEquals(renderMessage("team.join_decided", {}, OPTS), { ok: false, reason: "bad_payload" });
  assertEquals(renderMessage("auth.code", {}, OPTS), { ok: false, reason: "no_template" });
  assertEquals(renderMessage("__proto__", {}, OPTS), { ok: false, reason: "no_template" });
  assertEquals(renderMessage("toString", {}, OPTS), { ok: false, reason: "no_template" });
});

Deno.test("templates: payload text is escaped in HTML", () => {
  const result = renderMessage(
    "content.status_changed",
    { entity: "offer", status: "changes_requested", title: "<b>Free</b> & co", note: `"quote" <script>` },
    OPTS,
  );
  assert(result.ok);
  assertFalse(result.content.html.includes("<b>Free</b>"));
  assertFalse(result.content.html.includes("<script>"));
  assert(result.content.html.includes("&lt;b&gt;Free&lt;/b&gt; &amp; co"));
  assert(result.content.text.includes("Note from STUCO:"));
  assertEquals(escapeHtml(`<a href="x">'`), "&lt;a href=&quot;x&quot;&gt;&#39;");
});

Deno.test("templates: invite links only for a well-formed token, and dates in UK time", () => {
  // Real format: private.random_token(24) → 48 lower-case hex characters (0017).
  const token = "0123456789abcdef".repeat(3);
  assertEquals(token.length, 48);
  const claim = renderMessage("team.invite", { kind: "claim_business", token }, OPTS);
  assert(claim.ok);
  assert(claim.content.text.includes(`https://stuco.app/business/claim/${token}`));
  const join = renderMessage("team.invite", { kind: "owner_handover", token }, OPTS);
  assert(join.ok && join.content.text.includes("/business/join/"));
  const noWeb = renderMessage("team.invite", { kind: "manager", token }, { webUrl: null });
  assert(noWeb.ok && noWeb.content.text.includes("sign in with this email address"));
  const bad = renderMessage("team.invite", { kind: "manager", token: "../../x" }, OPTS);
  assert(bad.ok && !bad.content.text.includes("../../x"));
  // The old invented base64url shape and upper-case hex are not real tokens: no link.
  for (const wrong of ["A".repeat(43), token.toUpperCase(), "0".repeat(31)]) {
    const r = renderMessage("team.invite", { kind: "manager", token: wrong }, OPTS);
    assert(
      r.ok && !r.content.text.includes(wrong) && r.content.text.includes("sign in with this email"),
      wrong,
    );
  }
  // A payload without a token (or blanked) falls back to the app.
  const noToken = renderMessage("team.invite", { kind: "manager" }, OPTS);
  assert(noToken.ok && noToken.content.text.includes("sign in with this email address"));
  // 23:30 UTC on 31 March 2028 is 1 April in London (BST).
  assertEquals(formatDate("2028-03-31T23:30:00Z"), "1 April 2028");
  assertEquals(formatDate("nonsense"), null);
  assertEquals(formatMoney(4900), "£49.00");
  assertEquals(formatMoney(null), null);
});

Deno.test("templates: case links and the content variants", () => {
  const update = renderMessage("case.update", { case_id: "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b" }, OPTS);
  assert(update.ok);
  assertEquals(update.content.deepLink, "stuco://report/2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b");
  const noLink = renderMessage("case.update", { case_id: "not-a-uuid" }, OPTS);
  assert(noLink.ok && noLink.content.deepLink === null);
  for (const status of ["rejected", "awaiting_owner", "paused", "something_else"]) {
    const r = renderMessage("content.status_changed", { entity: "punch_card_template", status }, OPTS);
    assert(r.ok && r.content.subject.includes("punch card"), status);
  }
  const digest = renderMessage("content.edited_by_stuco", { digest: true }, OPTS);
  assert(digest.ok && digest.content.subject.includes("small edits"));
  const cancelled = renderMessage("account.deletion", { stage: "cancelled" }, OPTS);
  assert(cancelled.ok && cancelled.content.subject.includes("cancelled"));
  const expired = renderMessage("verify.result", { result: "expired" }, OPTS);
  assert(expired.ok && expired.content.subject.includes("expired"));
  const declined = renderMessage("team.join_decided", { approved: false }, OPTS);
  assert(declined.ok && declined.content.subject.includes("declined"));
  const receipt = renderMessage("billing.receipt", {}, OPTS);
  assert(receipt.ok && receipt.content.subject === "Payment received");
});

// ---------- providers.ts ----------

Deno.test("providers: Retry-After parsing is clamped", () => {
  assertEquals(retryAfterSeconds(null), 60);
  assertEquals(retryAfterSeconds("5"), 5);
  assertEquals(retryAfterSeconds("0"), 1);
  assertEquals(retryAfterSeconds("999999"), 3600);
  assertEquals(retryAfterSeconds("Wed, 21 Oct 2015 07:28:00 GMT"), 60);
});

Deno.test("providers: Resend responses map to scrubbed outcomes", async () => {
  const input = {
    queueId: 9,
    to: "a@example.test",
    subject: "s",
    text: "t",
    html: "<p>t</p>",
    typeKey: "verify.code",
  };
  const cases: Array<[number, string]> = [
    [200, "sent"],
    [429, "rate_limited"],
    [500, "transient"],
    [409, "transient"],
    [401, "config"],
    [403, "config"],
    [422, "rejected"],
    [400, "rejected"],
  ];
  for (const [status, kind] of cases) {
    using t = createTestHarness();
    t.net.on("POST", RESEND_EMAILS_URL, () => jsonResponse(status, { id: "abc", message: "a@example.test" }));
    const outcome = await sendEmail(input);
    assertEquals(outcome.kind, kind, `HTTP ${status}`);
    assertFalse(JSON.stringify(outcome).includes("a@example.test"));
    const body = JSON.parse(t.net.calls[0]?.bodyText ?? "{}") as Record<string, unknown>;
    assertEquals(body["tags"], [{ name: "type", value: "verify_code" }]);
  }
});

Deno.test("providers: an odd provider id is not stored", async () => {
  using t = createTestHarness();
  t.net.on("POST", RESEND_EMAILS_URL, () => jsonResponse(200, { id: "has spaces and @ signs" }));
  const outcome = await sendEmail({
    queueId: 1,
    to: "a@example.test",
    subject: "s",
    text: "t",
    html: "h",
    typeKey: "x",
  });
  assertEquals(outcome, { kind: "sent", providerId: null });
});

Deno.test(
  "templates: admin.case_escalated (BP-45) — ids-only payload, priority line, no case id in copy",
  () => {
    const caseId = "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b";
    const normal = renderMessage("admin.case_escalated", { case_id: caseId, priority: "normal" }, OPTS);
    assert(normal.ok);
    assertEquals(normal.content.subject, "Customer report: business has not replied");
    assert(
      normal.content.text.startsWith("A business has not replied to a customer report within 48 hours."),
    );
    assertFalse(normal.content.text.includes("high priority"));
    assertFalse(normal.content.text.includes(caseId));
    const high = renderMessage("admin.case_escalated", { case_id: caseId, priority: "high" }, OPTS);
    assert(high.ok);
    assert(high.content.text.includes("It is marked high priority."));
    assert(high.content.text.includes("pausing the offer"));
    assertEquals(renderMessage("admin.case_escalated", {}, OPTS), { ok: false, reason: "bad_payload" });
    assertEquals(renderMessage("admin.case_escalated", { case_id: "x", priority: "high" }, OPTS), {
      ok: false,
      reason: "bad_payload",
    });
  },
);

Deno.test("templates: team removal and admin-added branch copy (0022 business-team)", () => {
  const removed = renderMessage("team.removed", { business_name: "Bath Beans" }, OPTS);
  assert(removed.ok);
  assertEquals(removed.content.subject, "You've been removed from Bath Beans on STUCO");
  const noName = renderMessage("team.removed", {}, OPTS);
  assert(noName.ok && noName.content.subject.includes("a business"));
  const member = renderMessage("team.member_removed", { role: "owner" }, OPTS);
  assert(member.ok && member.content.body.startsWith("An owner was removed"));
  const added = renderMessage(
    "branch.added_by_stuco",
    { branch_name: "Milsom Street", business_name: "Bath Beans" },
    OPTS,
  );
  assert(added.ok);
  assertEquals(added.content.subject, "STUCO added Milsom Street to Bath Beans");
  const bare = renderMessage("branch.added_by_stuco", {}, OPTS);
  assert(bare.ok && bare.content.subject === "STUCO added a location to your business");
});

Deno.test(
  "templates: admin.appeal_received (D47, BP-104) — ids-only payload, due date, no appeal id in copy",
  () => {
    const appealId = "2e6f7a8b-9c0d-4e5f-9a6b-7c8d9e0f1a2b";
    const result = renderMessage("admin.appeal_received", PAYLOADS["admin.appeal_received"] ?? {}, OPTS);
    assert(result.ok);
    assert(result.content.text.includes("A business has appealed a decision."));
    assertFalse(result.content.text.includes(appealId));
    const partner = renderMessage(
      "admin.appeal_received",
      { appeal_id: appealId, appellant_type: "partner" },
      OPTS,
    );
    assert(partner.ok);
    assert(partner.content.text.includes("A partner has appealed a decision."));
    assert(partner.content.text.includes("within 10 working days"));
    assertEquals(renderMessage("admin.appeal_received", {}, OPTS), { ok: false, reason: "bad_payload" });
    assertEquals(renderMessage("admin.appeal_received", { appeal_id: "x" }, OPTS), {
      ok: false,
      reason: "bad_payload",
    });
  },
);
