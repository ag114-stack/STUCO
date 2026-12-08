// Optional integration check of the 0021 RPCs the billing group calls (stripe-checkout,
// stripe-webhook, billing-loyalty-toggle, branch-create / billing-sync, business-close), against
// the REAL local Supabase stack: result shapes and the SQL → API error mapping the handlers rely
// on. Skipped unless explicitly enabled, so the default `pnpm test:functions` (no permissions)
// never touches a database:
//
//   STUCO_DB_TESTS=1 SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=… \
//     deno test --frozen --config supabase/functions/deno.json --allow-env --allow-net \
//     supabase/functions/stripe-webhook/rpc.db.test.ts
//
// Uses only random ids and `evt_dbtest_*` event ids: nothing outside private.stripe_events is
// written, and no real data is read.

import { assert, assertEquals } from "@std/assert";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { BranchBillingQuote } from "../_shared/billing-sync.ts";
import { ApiError } from "../_shared/errors.ts";
import { rpc } from "../_shared/db.ts";

function enabled(): boolean {
  try {
    const perm = Deno.permissions.querySync({ name: "env", variable: "STUCO_DB_TESTS" });
    return perm.state === "granted" && Deno.env.get("STUCO_DB_TESTS") === "1";
  } catch {
    return false;
  }
}

const ignore = !enabled();

function client(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL") ?? "http://127.0.0.1:54321";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for STUCO_DB_TESTS");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) return error.code;
    throw error;
  }
  return "ok";
}

const random = () => crypto.randomUUID();

Deno.test({
  name: "db: svc_claim_stripe_event claimed / busy / done, and retryable after a failure",
  ignore,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const db = client();
    const ok = `evt_dbtest_${Date.now()}_ok`;
    assertEquals(
      await rpc(db, "svc_claim_stripe_event", { p_event_id: ok, p_type: "invoice.paid" }),
      "claimed",
    );
    assertEquals(await rpc(db, "svc_claim_stripe_event", { p_event_id: ok, p_type: "invoice.paid" }), "busy");
    await rpc(db, "svc_finish_stripe_event", { p_id: ok, p_error: null });
    assertEquals(await rpc(db, "svc_claim_stripe_event", { p_event_id: ok, p_type: "invoice.paid" }), "done");

    const failed = `evt_dbtest_${Date.now()}_failed`;
    assertEquals(
      await rpc(db, "svc_claim_stripe_event", { p_event_id: failed, p_type: "charge.refunded" }),
      "claimed",
    );
    await rpc(db, "svc_finish_stripe_event", {
      p_id: failed,
      p_error: "Not A Safe Code: owner@example.test",
    });
    assertEquals(
      await rpc(db, "svc_claim_stripe_event", { p_event_id: failed, p_type: "charge.refunded" }),
      "claimed",
    );
    await rpc(db, "svc_finish_stripe_event", { p_id: failed, p_error: null });

    assertEquals(
      await code(rpc(db, "svc_claim_stripe_event", { p_event_id: "not-an-event", p_type: "x" })),
      "validation_failed",
    );
  },
});

Deno.test({
  name: "db: webhook no-op paths answer without an error",
  ignore,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const db = client();
    assertEquals(
      await rpc(db, "svc_record_refund", {
        p_stripe_invoice: "in_dbtest_missing",
        p_amount_refunded_minor: 100,
      }),
      { recorded: false, reason: "no_invoice", replayed: false },
    );
    const sync = (await rpc(db, "svc_sync_fp_schedule", {
      p_business: random(),
      p_stripe_schedule: "sub_sched_dbtest",
      p_status: "canceled",
    })) as Record<string, unknown>;
    assertEquals(sync["matched"], false);
    assertEquals(
      await code(rpc(db, "svc_set_fp_schedule", { p_business: random(), p_stripe_schedule: "bad" })),
      "validation_failed",
    );
    assertEquals(
      await code(
        rpc(db, "svc_apply_founding_partner", {
          p_reservation: random(),
          p_stripe_session: "cs_dbtest",
          p_amount_subtotal_minor: 9900,
        }),
      ),
      "not_found",
    );
  },
});

Deno.test({
  name: "db: ownership and existence refusals map to catalogue codes",
  ignore,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const db = client();
    const actor = random();
    const business = random();
    assertEquals(
      await code(rpc(db, "svc_reserve_fp_place", { p_actor: actor, p_business: business })),
      "not_found",
    );
    assertEquals(
      await code(rpc(db, "svc_close_business", { p_actor: actor, p_business: business })),
      "not_allowed",
    );
    assertEquals(
      await code(
        rpc(db, "svc_add_branch", { p_actor: actor, p_business: business, p_branch: { name: "x" } }),
      ),
      "not_allowed",
    );
    assertEquals(
      await code(rpc(db, "svc_set_loyalty_state", { p_business: business, p_enabled: true, p_actor: actor })),
      "not_allowed",
    );
    assertEquals(
      await code(rpc(db, "svc_set_loyalty_state", { p_business: business, p_enabled: true })),
      "not_found",
    );
    assertEquals(await code(rpc(db, "svc_branch_billing_quote", { p_branch: random() })), "not_found");
    assertEquals(
      await code(
        rpc(db, "svc_set_branch_billing", { p_branch: random(), p_pending: true, p_extra_locations: null }),
      ),
      "not_found",
    );
  },
});

Deno.test({
  name: "db: svc_branch_billing_quote shape matches BranchBillingQuote for a seeded branch (if any)",
  ignore,
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const db = client();
    const { data, error } = await db.from("branches").select("id").is("deleted_at", null).limit(1);
    assert(error === null);
    const id = (data as { id: string }[] | null)?.[0]?.id;
    if (id === undefined) return; // empty local database: nothing to check
    const parsed = BranchBillingQuote.safeParse(await rpc(db, "svc_branch_billing_quote", { p_branch: id }));
    assert(parsed.success, JSON.stringify(parsed.error?.issues));
  },
});
