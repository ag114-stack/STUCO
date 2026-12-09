// Tests for queueManualBranchBilling (_shared/billing-sync.ts; BP-106 flag off, OQ-SCOPE-24).

import { assertEquals } from "@std/assert";
import { queueManualBranchBilling } from "./billing-sync.ts";
import { createTestHarness, sqlError } from "./testing/mod.ts";

const BRANCH = "3f1d2c4b-5a69-4788-9abc-0123456789ab";

Deno.test("queueManualBranchBilling: a claimed manual invoice is pending; no Stripe call", async () => {
  using t = createTestHarness();
  t.db.onRpc("svc_queue_branch_billing_manual", {
    billing_pending: true,
    action: "manual_invoice",
    amount_minor: 4900,
    reason: null,
  });
  const result = await queueManualBranchBilling(t.context(), BRANCH);
  assertEquals(result, { billing_pending: true, action: "none", amount_minor: 0 });
  assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual")[0]?.args, { p_branch: BRANCH });
  assertEquals(t.db.rpcCalls("svc_queue_branch_billing_manual")[0]?.role, "service");
  assertEquals(t.net.callsTo("api.stripe.com").length, 0);
  assertEquals(t.db.rpcCalls("svc_set_branch_billing").length, 0);
});

Deno.test("queueManualBranchBilling: nothing to bill, charge in progress, closed business", async () => {
  for (const [reason, pending, action] of [
    ["already_paid", false, "none"],
    ["charge_in_progress", true, "none"],
    ["business_closed", false, "business_closed"],
  ] as const) {
    using t = createTestHarness();
    t.db.onRpc("svc_queue_branch_billing_manual", {
      billing_pending: pending,
      action: "none",
      amount_minor: 0,
      reason,
    });
    const result = await queueManualBranchBilling(t.context(), BRANCH);
    assertEquals(result, { billing_pending: pending, action, amount_minor: 0 }, reason);
  }
});

Deno.test(
  "queueManualBranchBilling: an RPC failure or bad shape flags the branch (failed) and never throws",
  async () => {
    for (const failure of ["error", "shape"] as const) {
      using t = createTestHarness();
      t.db.onRpc("svc_queue_branch_billing_manual", () => {
        if (failure === "error") throw sqlError("internal_error");
        return { surprise: true };
      });
      t.db.onRpc("svc_set_branch_billing", { branch_id: BRANCH, billing_pending: true });
      const result = await queueManualBranchBilling(t.context(), BRANCH);
      assertEquals(result, { billing_pending: true, action: "unknown", amount_minor: 0 });
      assertEquals(t.db.rpcCalls("svc_set_branch_billing")[0]?.args, {
        p_branch: BRANCH,
        p_pending: true,
        p_extra_locations: null,
        p_outcome: "failed",
      });
      assertEquals(t.net.callsTo("api.stripe.com").length, 0);
    }
  },
);
