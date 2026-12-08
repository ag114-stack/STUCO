// Optional integration check of the Edge idempotency claims (0021 §20B) against the REAL local
// Supabase stack: the result shapes withIdempotency parses, and that two parallel claims of one
// key are never both granted. Skipped unless STUCO_DB_TESTS=1 (see stripe-webhook/rpc.db.test.ts
// for how to run it). Uses a random key under the endpoint `dbtest-idempotency` and removes it.

import { assertEquals } from "@std/assert";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { rpc } from "./db.ts";
import { requestHash } from "./idempotency.ts";

function enabled(): boolean {
  try {
    const perm = Deno.permissions.querySync({ name: "env", variable: "STUCO_DB_TESTS" });
    return perm.state === "granted" && Deno.env.get("STUCO_DB_TESTS") === "1";
  } catch {
    return false;
  }
}

function client(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL") ?? "http://127.0.0.1:54321";
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is required for STUCO_DB_TESTS");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

Deno.test({
  name: "db: parallel claims of one key grant exactly one; put completes it; release frees it",
  ignore: !enabled(),
  sanitizeResources: false,
  sanitizeOps: false,
  async fn() {
    const db = client();
    const args = {
      p_key: `dbtest-${crypto.randomUUID()}`,
      p_endpoint: "dbtest-idempotency",
      p_user: null,
      p_request_hash: await requestHash({ n: 1 }),
    };
    const claims = await Promise.all(Array.from({ length: 5 }, () => rpc(db, "svc_idempotency_claim", args)));
    const granted = claims.filter((c) => (c as { claimed: boolean }).claimed);
    assertEquals(granted, [{ claimed: true }]);
    assertEquals(claims.filter((c) => !(c as { claimed: boolean }).claimed)[0], {
      claimed: false,
      user_matches: true,
      pending: true,
      status_code: null,
      response: null,
      request_hash: args.p_request_hash,
    });

    assertEquals(
      await rpc(db, "svc_idempotency_put", {
        ...args,
        p_status_code: 201,
        p_response: { data: { ok: true } },
      }),
      true,
    );
    assertEquals(await rpc(db, "svc_idempotency_claim", args), {
      claimed: false,
      user_matches: true,
      pending: false,
      status_code: 201,
      response: { data: { ok: true } },
      request_hash: args.p_request_hash,
    });
    // A final row is never released; a fresh key released after a claim can be claimed again.
    assertEquals(await rpc(db, "svc_idempotency_release", args), false);
    const other = { ...args, p_key: `dbtest-${crypto.randomUUID()}` };
    assertEquals(await rpc(db, "svc_idempotency_claim", other), { claimed: true });
    assertEquals(await rpc(db, "svc_idempotency_release", other), true);
    assertEquals(await rpc(db, "svc_idempotency_claim", other), { claimed: true });
    assertEquals(await rpc(db, "svc_idempotency_release", other), true);
  },
});
