// Tests for `resend-webhook` (API Appendix A8; integration design §9.1.4). Every delivery is
// signed here with a dummy Svix secret; Resend itself is never contacted.

import { assert, assertEquals } from "@std/assert";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { SVIX_TOLERANCE_S, svixSignature, verifySvix } from "../_shared/svix.ts";
import { handler, options, RESEND_WEBHOOK_MAX_BYTES } from "./handler.ts";

// Assembled at run time so secret scanners never see a key-like literal; a dummy, not a real key.
const SECRET = ["whsec", btoa("test-resend-webhook-secret-bytes")].join("_");
const OTHER_SECRET = ["whsec", btoa("another-resend-webhook-secret!!!")].join("_");
const EMAIL = "bounced.student@example.ac.uk";
const MSG_ID = "msg_2LqBcDeFgHiJkLmNoPqRsTuV";

function event(type: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({
    type,
    created_at: "2026-12-08T10:00:00.000Z",
    data: { email_id: "4ef9a417-02e9-4d39-ad75-9611e0fcc33c", to: [EMAIL], subject: "Your code", ...extra },
  });
}

interface SignOptions {
  readonly id?: string;
  readonly secret?: string;
  readonly timestamp?: number;
  readonly prefix?: "svix" | "webhook";
  readonly signedBody?: string;
}

async function deliver(t: TestHarness, body: string, sign: SignOptions = {}) {
  const id = sign.id ?? MSG_ID;
  const ts = sign.timestamp ?? Math.floor(Date.now() / 1000);
  const sig = await svixSignature(sign.secret ?? SECRET, id, ts, sign.signedBody ?? body);
  const prefix = sign.prefix ?? "svix";
  return t.invoke(options, handler, {
    method: "POST",
    body,
    client: null,
    idempotencyKey: null,
    headers: {
      [`${prefix}-id`]: id,
      [`${prefix}-timestamp`]: String(ts),
      [`${prefix}-signature`]: `v1,${btoa("rotated-old-signature-not-valid!")} v1,${sig}`,
    },
  });
}

function ledger(t: TestHarness, claim: "claimed" | "done" | "busy" = "claimed") {
  t.db.onRpc("svc_claim_resend_event", claim);
  t.db.onRpc("svc_apply_resend_event", { suppressed: 1, marketing_withdrawn: 0, business_opt_outs: 0 });
  t.db.onRpc("svc_finish_resend_event", null);
}

const harness = () => createTestHarness({ env: { RESEND_WEBHOOK_SECRET: SECRET } });

// ---------- Signature ----------

Deno.test("resend-webhook: valid permanent bounce → claim, apply, finish, 200", async () => {
  using t = harness();
  ledger(t);
  const res = await deliver(
    t,
    event("email.bounced", {
      bounce: { type: "Permanent", subType: "General", message: `550 ${EMAIL} unknown` },
    }),
  );
  assertEquals(res.status, 200);
  assertEquals(res.body, { received: true });
  assertEquals(t.db.rpcNames(), [
    "svc_claim_resend_event",
    "svc_apply_resend_event",
    "svc_finish_resend_event",
  ]);
  assertEquals(t.db.rpcCalls("svc_claim_resend_event")[0]?.args, {
    p_event_id: MSG_ID,
    p_type: "email.bounced",
  });
  assertEquals(t.db.rpcCalls("svc_apply_resend_event")[0]?.args, {
    p_type: "email.bounced",
    p_emails: [EMAIL],
    p_permanent: true,
  });
  assertEquals(t.db.rpcCalls("svc_finish_resend_event")[0]?.args, { p_id: MSG_ID, p_error: null });
  assert(t.db.rpcCalls("svc_apply_resend_event").every((c) => c.role === "service"));
  t.logs.assertNotContains(EMAIL, MSG_ID, SECRET);
});

Deno.test(
  "resend-webhook: tampered body, wrong secret, missing headers, old or future timestamp → 400, nothing written",
  async () => {
    const body = event("email.complained");
    const now = Math.floor(Date.now() / 1000);
    for (const sign of [
      { signedBody: body.replace(EMAIL, "someone.else@example.com") },
      { secret: OTHER_SECRET },
      { timestamp: now - SVIX_TOLERANCE_S - 60 },
      { timestamp: now + SVIX_TOLERANCE_S + 60 },
      { id: "msg with spaces" },
    ] satisfies SignOptions[]) {
      using t = harness();
      ledger(t);
      const res = await deliver(t, body, sign);
      assertEquals(res.status, 400, JSON.stringify(sign));
      assertEquals(res.error?.code, "webhook_signature_invalid");
      assertEquals(t.db.rpcNames(), []);
    }
    using t = harness();
    ledger(t);
    const bare = await t.invoke(options, handler, {
      method: "POST",
      body,
      client: null,
      idempotencyKey: null,
    });
    assertEquals(bare.status, 400);
    assertEquals(bare.error?.code, "webhook_signature_invalid");
    assertEquals(t.db.rpcNames(), []);
  },
);

Deno.test(
  "resend-webhook: verifySvix accepts the webhook-* header names and refuses a malformed secret",
  async () => {
    const body = event("email.delivery_delayed");
    const ts = 1_765_000_000;
    const sig = await svixSignature(SECRET, MSG_ID, ts, body);
    const headers = new Headers({
      "webhook-id": MSG_ID,
      "webhook-timestamp": String(ts),
      "webhook-signature": `v1,${sig}`,
    });
    assertEquals(await verifySvix(headers, body, SECRET, ts + 10), { id: MSG_ID, timestamp: ts });
    assertEquals(await verifySvix(headers, body, "whsec_!!!", ts), null);
    assertEquals(await verifySvix(headers, `${body} `, SECRET, ts), null);
    const v2 = new Headers({
      "svix-id": MSG_ID,
      "svix-timestamp": String(ts),
      "svix-signature": `v2,${sig}`,
    });
    assertEquals(await verifySvix(v2, body, SECRET, ts), null);
  },
);

Deno.test("resend-webhook: webhook-* header names work end to end", async () => {
  using t = harness();
  ledger(t);
  const res = await deliver(t, event("email.complained"), { prefix: "webhook" });
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcCalls("svc_apply_resend_event")[0]?.args["p_type"], "email.complained");
});

Deno.test("resend-webhook: missing secret → 500 (Resend retries), nothing written", async () => {
  using t = createTestHarness();
  ledger(t);
  const res = await deliver(t, event("email.bounced"));
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
  assertEquals(t.db.rpcNames(), []);
});

Deno.test("resend-webhook: body over 256 KiB → 413 before any check", async () => {
  using t = harness();
  ledger(t);
  const body = JSON.stringify({ type: "email.bounced", pad: "x".repeat(RESEND_WEBHOOK_MAX_BYTES) });
  const res = await deliver(t, body);
  assertEquals(res.status, 413);
  assertEquals(res.error?.code, "payload_too_large");
  assertEquals(t.db.rpcNames(), []);
});

// ---------- Ledger ----------

Deno.test("resend-webhook: done → 200 without apply; busy → 409 conflict", async () => {
  {
    using t = harness();
    ledger(t, "done");
    const res = await deliver(t, event("email.complained"));
    assertEquals(res.status, 200);
    assertEquals(res.logLine?.["replayed"], true);
    assertEquals(t.db.rpcNames(), ["svc_claim_resend_event"]);
  }
  {
    using t = harness();
    ledger(t, "busy");
    const res = await deliver(t, event("email.complained"));
    assertEquals(res.status, 409);
    assertEquals(res.error?.code, "conflict");
    assertEquals(t.db.rpcNames(), ["svc_claim_resend_event"]);
  }
});

Deno.test("resend-webhook: transient bounce → apply with p_permanent false; complaint → apply", async () => {
  using t = harness();
  ledger(t);
  await deliver(t, event("email.bounced", { bounce: { type: "Transient" } }), { id: "msg_transient_1" });
  await deliver(t, event("email.complained", { to: EMAIL }), { id: "msg_complaint_1" });
  const calls = t.db.rpcCalls("svc_apply_resend_event");
  assertEquals(calls[0]?.args, { p_type: "email.bounced", p_emails: [EMAIL], p_permanent: false });
  assertEquals(calls[1]?.args, { p_type: "email.complained", p_emails: [EMAIL], p_permanent: false });
});

Deno.test("resend-webhook: delivery delayed and other types → claim and finish, no apply", async () => {
  using t = harness();
  ledger(t);
  const res = await deliver(t, event("email.delivery_delayed"));
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcNames(), ["svc_claim_resend_event", "svc_finish_resend_event"]);
});

Deno.test("resend-webhook: unknown shapes are acknowledged and ignored without a write", async () => {
  for (const body of ["not json", JSON.stringify({ hello: "world" }), JSON.stringify([1, 2])]) {
    using t = harness();
    ledger(t);
    const res = await deliver(t, body);
    assertEquals(res.status, 200, body);
    assertEquals(t.db.rpcNames(), []);
  }
});

Deno.test("resend-webhook: recipients are capped at 50", async () => {
  using t = harness();
  ledger(t);
  const to = Array.from({ length: 60 }, (_, i) => `r${i}@example.com`);
  await deliver(t, event("email.complained", { to }));
  assertEquals((t.db.rpcCalls("svc_apply_resend_event")[0]?.args["p_emails"] as string[]).length, 50);
});

Deno.test("resend-webhook: apply failure → finish with the code, then 500", async () => {
  for (const thrown of [sqlError("validation_failed"), new Error("boom")]) {
    using t = harness();
    ledger(t);
    t.db.onRpc("svc_apply_resend_event", () => {
      throw thrown;
    });
    const res = await deliver(t, event("email.complained"));
    assertEquals(res.status, 500);
    assertEquals(res.error?.code, "internal_error");
    const finish = t.db.rpcCalls("svc_finish_resend_event")[0];
    assertEquals(finish?.args["p_id"], MSG_ID);
    assert(/^[a-z_]+$/.test(String(finish?.args["p_error"])));
    t.logs.assertNotContains(EMAIL);
  }
});

Deno.test("resend-webhook: maintenance mode does not block deliveries", async () => {
  using t = harness();
  ledger(t);
  t.db.setMaintenance("all", "Down for maintenance");
  const res = await deliver(t, event("email.bounced", { bounce: { type: "Permanent" } }));
  assertEquals(res.status, 200);
});
