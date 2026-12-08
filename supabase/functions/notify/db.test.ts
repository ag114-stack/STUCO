// Optional integration tests for `notify` against the LOCAL Supabase stack (real 0021 RPCs).
// Skipped unless STUCO_DB_TESTS=1 and env/net permissions are granted, so the default
// `pnpm test:functions` (no permissions) never touches a database. Run with:
//
//   STUCO_DB_TESTS=1 SUPABASE_URL=http://127.0.0.1:54321 \
//   SUPABASE_SERVICE_ROLE_KEY=… SUPABASE_ANON_KEY=… \
//   deno test --frozen --config supabase/functions/deno.json --allow-env --allow-net=127.0.0.1:54321 \
//     supabase/functions/notify/db.test.ts
//
// Read-only apart from svc_reclaim_stale_messages (which only touches rows stuck for 15+ minutes)
// and a no-op svc_finish_message on an id that cannot exist. Nothing is claimed or sent.

import { assert, assertEquals } from "@std/assert";
import { z } from "zod";
import { serviceClient } from "../_shared/db.ts";
import { setEnvSourceForTests } from "../_shared/env.ts";
import { rpc } from "../_shared/db.ts";
import { fakeContext } from "../_shared/testing/mod.ts";
import { CheckResult, NotificationType } from "./handler.ts";
import { loadRecipients } from "./recipients.ts";
import { TEMPLATE_TYPES } from "./templates.ts";

const NAMES = ["STUCO_DB_TESTS", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_ANON_KEY"] as const;

function dbEnv(): Record<string, string> | null {
  for (const variable of NAMES) {
    if (Deno.permissions.querySync({ name: "env", variable }).state !== "granted") return null;
  }
  if (Deno.env.get("STUCO_DB_TESTS") !== "1") return null;
  const url = Deno.env.get("SUPABASE_URL");
  if (
    url === undefined ||
    Deno.permissions.querySync({ name: "net", host: new URL(url).host }).state !== "granted"
  ) {
    return null;
  }
  const vars: Record<string, string> = { STUCO_ENV: "local" };
  for (const name of NAMES) vars[name] = Deno.env.get(name) ?? "";
  return vars;
}

const env = dbEnv();

function withEnv<T>(fn: () => Promise<T>): Promise<T> {
  setEnvSourceForTests(env);
  return fn().finally(() => setEnvSourceForTests(null));
}

Deno.test({
  name: "db: notify's RPC contracts match the local database",
  ignore: env === null,
  fn: () =>
    withEnv(async () => {
      const ctx = fakeContext("notify");
      const service = serviceClient(ctx);
      const nobody = crypto.randomUUID();

      const reclaimed = await rpc(service, "svc_reclaim_stale_messages", { p_older_than_minutes: 15 });
      assert(typeof reclaimed === "number" && reclaimed >= 0);

      const allowed = CheckResult.parse(
        await rpc(service, "svc_check_message", {
          p_user: nobody,
          p_type: "verify.result",
          p_business: null,
        }),
      );
      assertEquals(allowed, { allowed: true, channels: ["inbox", "email"] });

      const off = CheckResult.parse(
        await rpc(service, "svc_check_message", {
          p_user: nobody,
          p_type: "marketing.stuco_announcement",
          p_business: null,
        }),
      );
      assertEquals(off, { allowed: false, reason: "type_off" });

      const unknown = CheckResult.parse(
        await rpc(service, "svc_check_message", { p_user: nobody, p_type: "no.such_type", p_business: null }),
      );
      assertEquals(unknown, { allowed: false, reason: "unknown_type" });

      const invite = CheckResult.parse(
        await rpc(service, "svc_check_message", { p_user: null, p_type: "team.invite", p_business: null }),
      );
      assertEquals(invite, { allowed: true, channels: ["email"] });

      assertEquals(await rpc(service, "svc_email_suppressed", { p_email: "nobody@example.invalid" }), false);

      // No such row: a no-op, but proves the 0021 signature (p_blank_payload) is what we send.
      await rpc(service, "svc_finish_message", {
        p_id: -1,
        p_status: "sent",
        p_error: null,
        p_defer_until: null,
        p_blank_payload: true,
      });

      const { data, error } = await service
        .from("notification_types")
        .select("key, category, flag_key, channels_allowed, counts_toward_limits");
      assertEquals(error, null);
      const types = z.array(NotificationType).parse(data);
      // Every enabled type that is not sent by Supabase Auth has a template.
      const { data: enabled } = await service.from("notification_types").select("key").eq("enabled", true);
      const missing = (enabled ?? [])
        .map((r) => (r as { key: string }).key)
        .filter((k) => k !== "auth.code" && !TEMPLATE_TYPES.includes(k));
      assertEquals(missing, []);
      assert(types.length > 20);

      // Recipient look-up: profiles, business_users and the Auth admin 404 path for a deleted user.
      const loaded = await loadRecipients(ctx, [nobody]);
      assertEquals(loaded.recipients.size, 0);
      assertEquals(loaded.lookupFailed.size, 0); // a 404 is "deleted", not a failure
      // The inbox de-duplication and push token reads are valid PostgREST queries.
      const inbox = await service
        .from("notifications")
        .select("id")
        .eq("recipient_id", nobody)
        .contains("data", { queue_id: 1 })
        .limit(1);
      assertEquals(inbox.error, null);
      const tokens = await service.from("push_tokens").select("token, user_id").eq("user_id", nobody);
      assertEquals(tokens.error, null);
    }),
});
