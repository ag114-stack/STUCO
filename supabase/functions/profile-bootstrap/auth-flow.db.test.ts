// Integration test for the auth group against the REAL local Supabase stack (Auth, PostgREST,
// the 0017–0021 RPCs): profile-bootstrap → device-register → verify-uni-start →
// verify-uni-confirm (wrong code) → account-delete (fresh OTP re-authentication, every session
// revoked by svc_sign_out_all; a same-key retry is 401) → signing in again cancels the deletion in the auth hook,
// so account-delete-cancel finds nothing pending. Also: a confirmed email with a
// password-only session is refused by profile-bootstrap (Stage F review auth-security-1).
//
// Skipped unless STUCO_DB_TESTS=1 is set AND the test has env/net permissions, so the default
// `pnpm test:functions` run (no permissions) never touches a database. To run it:
//
//   eval "$(pnpm exec supabase status -o env | sed 's/^/export /')"
//   STUCO_DB_TESTS=1 STUCO_ENV=local SUPABASE_URL="$API_URL" SUPABASE_ANON_KEY="$ANON_KEY" \
//   SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
//   RATE_LIMIT_IP_SALT=local-integration-ip-salt-0123456789abcdef \
//   ~/.local/bin/deno test --frozen --config supabase/functions/deno.json \
//     --allow-env --allow-net=127.0.0.1:54321 supabase/functions/profile-bootstrap/auth-flow.db.test.ts
//
// It creates two throwaway Auth users (example.com addresses) and deletes them at the end.

import { assert, assertEquals, assertMatch } from "@std/assert";
import { createClient } from "@supabase/supabase-js";
import { createHandler, type Handler, type ServeOptions } from "../_shared/http.ts";
import { buildRequest } from "../_shared/testing/request.ts";
import * as accountDelete from "../account-delete/handler.ts";
import * as accountDeleteCancel from "../account-delete-cancel/handler.ts";
import * as deviceRegister from "../device-register/handler.ts";
import * as verifyUniConfirm from "../verify-uni-confirm/handler.ts";
import * as verifyUniStart from "../verify-uni-start/handler.ts";
import * as profileBootstrap from "./handler.ts";

function enabled(): boolean {
  try {
    if (Deno.permissions.querySync({ name: "env", variable: "STUCO_DB_TESTS" }).state !== "granted")
      return false;
    return Deno.env.get("STUCO_DB_TESTS") === "1";
  } catch {
    return false;
  }
}

interface Result {
  status: number;
  data: Record<string, unknown> | null;
  error: { code: string } | null;
  meta: { replayed?: boolean } | null;
}

async function call(
  fn: { options: ServeOptions; handler: Handler },
  init: { jwt: string; body?: unknown; key?: string | null; headers?: Record<string, string>; ip?: string },
): Promise<Result> {
  const req = buildRequest(fn.options.name, {
    method: "POST",
    body: init.body ?? {},
    user: init.jwt,
    idempotencyKey: init.key === undefined ? crypto.randomUUID() : init.key,
    ...(init.headers === undefined ? {} : { headers: init.headers }),
    ...(init.ip === undefined ? {} : { ip: init.ip }),
  });
  const res = await createHandler(fn.options, fn.handler)(req);
  const json = (await res.json()) as Record<string, unknown>;
  return {
    status: res.status,
    data: (json["data"] as Record<string, unknown> | undefined) ?? null,
    error: (json["error"] as { code: string } | undefined) ?? null,
    meta: (json["meta"] as { replayed?: boolean } | undefined) ?? null,
  };
}

Deno.test({
  name: "auth group against the local stack (STUCO_DB_TESTS=1)",
  ignore: !enabled(),
  sanitizeOps: false,
  sanitizeResources: false,
  fn: async () => {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const opts = { auth: { persistSession: false, autoRefreshToken: false } };
    const admin = createClient(url, service, opts);
    const email = `stuco-dbtest-${crypto.randomUUID()}@example.com`;

    /** A fresh email-OTP session (amr: otp), as the app gets after re-entering a code. */
    const otpSession = async (): Promise<string> => {
      const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
      if (link.error) throw link.error;
      const client = createClient(url, anon, opts);
      const verified = await client.auth.verifyOtp({
        email,
        token: link.data.properties.email_otp,
        type: "email",
      });
      if (verified.error || !verified.data.session) throw verified.error ?? new Error("no session");
      return verified.data.session.access_token;
    };

    const created = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (created.error) throw created.error;
    const userId = created.data.user.id;
    const pwEmail = `stuco-dbtest-${crypto.randomUUID()}@example.com`;
    const password = `pw-${crypto.randomUUID()}`;
    const pwCreated = await admin.auth.admin.createUser({ email: pwEmail, password, email_confirm: true });
    if (pwCreated.error) throw pwCreated.error;
    try {
      const jwt = await otpSession();
      const hash = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
        b.toString(16).padStart(2, "0"),
      ).join("");
      const profileBody = {
        first_name: "Integration",
        last_name: "Test",
        date_of_birth: "2005-01-01",
        student_intent: true,
        consents: {
          terms_version: "student-terms-1.0",
          privacy_version: "privacy-1.0",
          marketing_opt_in: false,
        },
        installation_hash: hash,
        partner_code: "NOSUCH99",
      };

      // profile-bootstrap: an unknown partner code still creates the profile.
      const key = crypto.randomUUID();
      const boot = await call(profileBootstrap, { jwt, body: profileBody, key });
      assertEquals(boot.status, 201, JSON.stringify(boot.error));
      const profile = boot.data?.["profile"] as Record<string, unknown>;
      assertEquals(profile["id"], userId);
      assertEquals(profile["tier"], "member");
      assertEquals(boot.data?.["partner_applied"], false);
      const replay = await call(profileBootstrap, { jwt, body: profileBody, key });
      assertEquals(replay.meta?.replayed, true);
      const again = await call(profileBootstrap, { jwt, body: profileBody });
      assertEquals(again.error?.code, "profile_exists");

      // profile-bootstrap: an email Auth calls confirmed, but a password-only session (amr
      // `password`, as an autoconfirmed sign-up gets), does not prove the mailbox: 403.
      const pwClient = createClient(url, anon, opts);
      const pwSession = await pwClient.auth.signInWithPassword({ email: pwEmail, password });
      if (pwSession.error || !pwSession.data.session) throw pwSession.error ?? new Error("no session");
      const pwBoot = await call(profileBootstrap, {
        jwt: pwSession.data.session.access_token,
        body: { ...profileBody, partner_code: undefined },
      });
      assertEquals(pwBoot.status, 403);
      assertEquals(pwBoot.error?.code, "forbidden");

      // device-register: a 32-byte secret, the profile's member code, the D10 constants.
      const device = await call(deviceRegister, {
        jwt,
        key: null,
        body: { platform: "ios", app_version: "1.0.0" },
        headers: { "X-Stuco-Installation": `dbtest-${crypto.randomUUID()}` },
      });
      assertEquals(device.status, 200, JSON.stringify(device.error));
      assertEquals(atob(String(device.data?.["secret"])).length, 32);
      assertEquals(device.data?.["member_code"], profile["member_code"]);
      assertEquals(device.data?.["qr"], { window_s: 30, tolerance: 1 });

      // verify-uni-start: code sent, never returned; a second start within 60 s is pending.
      const ip = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
      const uniEmail = `dbtest-${crypto.randomUUID().slice(0, 8)}@bath.ac.uk`;
      const start = await call(verifyUniStart, { jwt, body: { uni_email: uniEmail }, ip });
      assertEquals(start.status, 200, JSON.stringify(start.error));
      assertEquals(start.data?.["result"], "code_sent");
      assert(!("code" in (start.data ?? {})));
      const pending = await call(verifyUniStart, { jwt, body: { uni_email: uniEmail }, ip });
      assertEquals(pending.error?.code, "verification_pending");
      const unknown = await call(verifyUniStart, { jwt, body: { uni_email: "x@unknown-uni.example" }, ip });
      assertEquals(unknown.data, { result: "unknown_domain", domain: "unknown-uni.example" });

      // verify-uni-confirm: a wrong code is returned with attempts left (the counter commits).
      const wrong = await call(verifyUniConfirm, {
        jwt,
        body: { verification_id: start.data?.["verification_id"], code: "000000" },
      });
      assertEquals(wrong.status, 200);
      assertEquals(wrong.data?.["ok"], false);
      assertMatch(String(wrong.data?.["attempts_left"]), /^[0-4]$/);

      // account-delete: a stale-looking token is refused (403 `reauth_required`, Stage G
      // _shared/reauth.ts); a fresh OTP schedules and signs out.
      const refused = await call(accountDelete, { jwt, body: { reauth_token: "a.b.c" } });
      assertEquals(refused.status, 403);
      assertEquals(refused.error?.code, "reauth_required");
      const reauth = await otpSession();
      const delKey = crypto.randomUUID();
      const delBody = { reauth_token: reauth, reason: "integration" };
      const del = await call(accountDelete, { jwt, body: delBody, key: delKey });
      assertEquals(del.status, 200, JSON.stringify(del.error));
      assertEquals(del.data, { status: "pending_deletion" });
      const after = await admin.auth.getUser(jwt);
      assert(after.error !== null, "the old session must be signed out");
      const afterReauth = await admin.auth.getUser(reauth);
      assert(afterReauth.error !== null, "the re-authentication session must be signed out too");
      // auth-spec-01: a retry after a dropped 200 cannot reach the stored response; it is 401.
      const delRetry = await call(accountDelete, { jwt, body: delBody, key: delKey });
      assertEquals(delRetry.status, 401);
      assertEquals(delRetry.error?.code, "unauthenticated");

      // Signing in again is itself the cancellation (Appendix A §A4: "handled inside the auth
      // hook", 0021 fn_integ #16): the profile is active again, so account-delete-cancel finds
      // nothing pending.
      const back = await otpSession();
      const { data: restored, error: restoredError } = await admin
        .from("profiles")
        .select("status, deletion_requested_at")
        .eq("id", userId)
        .single();
      assertEquals(restoredError, null);
      assertEquals(restored, { status: "active", deletion_requested_at: null });
      const none = await call(accountDeleteCancel, { jwt: back });
      assertEquals(none.error?.code, "not_found");
    } finally {
      await admin.auth.admin.deleteUser(userId);
      await admin.auth.admin.deleteUser(pwCreated.data.user.id);
    }
  },
});
