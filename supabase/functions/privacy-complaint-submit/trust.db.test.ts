// Optional integration tests for the trust group (privacy-complaint-submit, partner-apply,
// report-create, appeal-submit, appeal-decide) against the LOCAL Supabase stack: real Auth,
// real PostgREST, the real 0021 RPCs and the real idempotency and rate-limit tables.
//
// Skipped unless STUCO_DB_TESTS=1, so the default `pnpm test:functions` run (no permissions)
// never touches a database. To run:
//
//   set -a; eval "$(pnpm exec supabase status -o env)"; set +a
//   STUCO_DB_TESTS=1 ~/.local/bin/deno test --frozen --allow-env --allow-net \
//     --config supabase/functions/deno.json supabase/functions/privacy-complaint-submit
//
// Uses API_URL, ANON_KEY and SERVICE_ROLE_KEY from `supabase status -o env`. Only Cloudflare
// Turnstile is intercepted (no request leaves the machine); every other call is real. Refuses to
// run against anything but a loopback URL. Test users and rows are removed afterwards.

import { assert, assertEquals } from "@std/assert";
import { resetAppConfigCache } from "../_shared/app-config.ts";
import { setEnvSourceForTests } from "../_shared/env.ts";
import { resetFlagCache } from "../_shared/flags.ts";
import { createHandler, type Handler, type ServeOptions } from "../_shared/http.ts";
import { TURNSTILE_VERIFY_URL } from "../_shared/turnstile.ts";
import { handler as decideHandler, options as decideOptions } from "../appeal-decide/handler.ts";
import { handler as appealHandler, options as appealOptions } from "../appeal-submit/handler.ts";
import { handler as partnerHandler, options as partnerOptions } from "../partner-apply/handler.ts";
import { handler as reportHandler, options as reportOptions } from "../report-create/handler.ts";
import { handler, options } from "./handler.ts";

function envGranted(name: string): string | undefined {
  return Deno.permissions.querySync({ name: "env", variable: name }).state === "granted"
    ? Deno.env.get(name)
    : undefined;
}

const ENABLED = envGranted("STUCO_DB_TESTS") === "1";

interface Stack {
  readonly url: string;
  readonly anon: string;
  readonly service: string;
}

function stack(): Stack {
  const url = envGranted("API_URL") ?? "";
  const anon = envGranted("ANON_KEY") ?? "";
  const service = envGranted("SERVICE_ROLE_KEY") ?? "";
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url) || anon === "" || service === "") {
    throw new Error("STUCO_DB_TESTS needs API_URL (loopback), ANON_KEY and SERVICE_ROLE_KEY");
  }
  return { url, anon, service };
}

/** Installs the real local environment and a fetch wrapper that only answers Turnstile. */
function install(s: Stack): () => void {
  setEnvSourceForTests({
    SUPABASE_URL: s.url,
    SUPABASE_ANON_KEY: s.anon,
    SUPABASE_SERVICE_ROLE_KEY: s.service,
    STUCO_ENV: "local",
    TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
    RATE_LIMIT_IP_SALT: "local-db-test-salt-0123456789abcdef0123",
  });
  resetFlagCache();
  resetAppConfigCache();
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (req.url === TURNSTILE_VERIFY_URL) {
      return Promise.resolve(Response.json({ success: true, "error-codes": [] }));
    }
    return realFetch(req);
  };
  return () => {
    globalThis.fetch = realFetch;
    setEnvSourceForTests(null);
    resetFlagCache();
    resetAppConfigCache();
  };
}

async function service(s: Stack, path: string, init: RequestInit = {}): Promise<Response> {
  return await fetch(`${s.url}${path}`, {
    ...init,
    headers: {
      apikey: s.service,
      Authorization: `Bearer ${s.service}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.headers ?? {}),
    },
  });
}

async function json<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (text === "" ? null : JSON.parse(text)) as T;
}

interface RealUser {
  readonly id: string;
  readonly email: string;
  readonly jwt: string;
}

async function createUser(s: Stack): Promise<RealUser> {
  const email = `trust-${crypto.randomUUID()}@example.test`;
  const password = `pw-${crypto.randomUUID()}`;
  const created = await json<{ id: string }>(
    await service(s, "/auth/v1/admin/users", {
      method: "POST",
      body: JSON.stringify({ email, password, email_confirm: true }),
    }),
  );
  const session = await json<{ access_token: string }>(
    await fetch(`${s.url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: s.anon, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),
  );
  return { id: created.id, email, jwt: session.access_token };
}

async function deleteUser(s: Stack, user: RealUser): Promise<void> {
  await (await service(s, `/auth/v1/admin/users/${user.id}`, { method: "DELETE" })).body?.cancel();
}

interface Call {
  readonly body: unknown;
  readonly user?: RealUser;
  readonly key?: string;
  readonly ip?: string;
  readonly client?: string;
}

async function call(o: ServeOptions, h: Handler, c: Call) {
  const headers = new Headers({
    "Content-Type": "application/json",
    "X-Stuco-Api": "2026-05",
    "X-Stuco-Client": c.client ?? "web/2027.09.1",
    "Idempotency-Key": c.key ?? crypto.randomUUID(),
    "X-Forwarded-For": c.ip ?? `198.18.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
  });
  if (c.user !== undefined) headers.set("Authorization", `Bearer ${c.user.jwt}`);
  const res = await createHandler(
    o,
    h,
  )(
    new Request(`http://127.0.0.1/functions/v1/${o.name}`, {
      method: "POST",
      headers,
      body: JSON.stringify(c.body),
    }),
  );
  const env = (await res.json()) as {
    data?: Record<string, unknown>;
    error?: { code: string; details?: Record<string, unknown> };
    meta?: { replayed?: boolean };
  };
  return { status: res.status, ...env };
}

const dbTest = (name: string, fn: (s: Stack) => Promise<void>) =>
  Deno.test({
    name: `[db] ${name}`,
    ignore: !ENABLED,
    sanitizeOps: false,
    sanitizeResources: false,
    async fn() {
      const s = stack();
      const uninstall = install(s);
      try {
        await fn(s);
      } finally {
        uninstall();
      }
    },
  });

dbTest("privacy-complaint-submit: signed in, replay, then signed out with CAPTCHA", async (s) => {
  const me = await createUser(s);
  const ids: string[] = [];
  try {
    const key = crypto.randomUUID();
    const body = { subject: "Integration test complaint", body: "Free text that must never be logged." };
    const first = await call(options, handler, { body, user: me, key });
    assertEquals(first.status, 201, first.error?.code);
    const id = String(first.data?.["complaint_id"]);
    ids.push(id);
    assertEquals(first.data?.["status"], "received");
    const due = Date.parse(String(first.data?.["ack_due_at"]));
    const days = (due - Date.now()) / 86_400_000;
    assert(days > 29 && days < 31.1, `ack_due_at ${days} days away`);

    const again = await call(options, handler, { body, user: me, key });
    assertEquals(again.status, 201);
    assertEquals(again.meta?.replayed, true);
    assertEquals(again.data?.["complaint_id"], id);

    const rows = await json<{ user_id: string; email: string }[]>(
      await service(s, `/rest/v1/privacy_complaints?id=eq.${id}&select=user_id,email`),
    );
    assertEquals(rows.length, 1);
    assertEquals(rows[0]?.user_id, me.id);
    assertEquals(rows[0]?.email, me.email); // defaulted to the account email in SQL

    const out = await call(options, handler, {
      body: { ...body, email: "Someone@Example.Test", captcha_token: "XXXX.DUMMY.TOKEN.XXXX" },
    });
    assertEquals(out.status, 201, out.error?.code);
    ids.push(String(out.data?.["complaint_id"]));
    const outRows = await json<{ user_id: string | null; email: string }[]>(
      await service(s, `/rest/v1/privacy_complaints?id=eq.${ids[1]}&select=user_id,email`),
    );
    assertEquals(outRows[0]?.user_id, null);
    assertEquals(outRows[0]?.email, "someone@example.test");

    const noEmail = await call(options, handler, { body: { ...body, captcha_token: "x" } });
    assertEquals(noEmail.status, 422);
  } finally {
    for (const id of ids) {
      await (
        await service(s, `/rest/v1/privacy_complaints?id=eq.${id}`, { method: "DELETE" })
      ).body?.cancel();
    }
    await deleteUser(s, me);
  }
});

dbTest("partner-apply: applies, 18+ gate, taken code", async (s) => {
  const me = await createUser(s);
  const other = await createUser(s);
  const partnerIds: string[] = [];
  try {
    const cities = await json<{ id: string }[]>(await service(s, "/rest/v1/cities?select=id&limit=1"));
    const city = cities[0]?.id;
    assert(city !== undefined, "no city seeded");
    const code = `T${crypto.randomUUID().replace(/-/g, "").slice(0, 9)}`.toUpperCase();
    const application = {
      name: "Integration Test Society",
      type: "society",
      city_id: city,
      requested_code: code,
      contact_email: me.email,
      expected_reach: "About 50 members",
      terms_version: "partner-terms-1.0",
      age_18_confirmed: true,
      captcha_token: "XXXX.DUMMY.TOKEN.XXXX",
    };

    const under = await call(partnerOptions, partnerHandler, {
      body: { ...application, age_18_confirmed: false },
      user: me,
    });
    assertEquals(under.status, 422);
    assertEquals(under.error?.code, "age_confirmation_required");
    assertEquals(under.error?.details?.["min_age"], 18);

    // An unknown city is svc_partner_apply's 422 on the field (0021 fn_integ #19), never a
    // foreign-key 500.
    const unknownCity = await call(partnerOptions, partnerHandler, {
      body: { ...application, city_id: crypto.randomUUID() },
      user: me,
    });
    assertEquals(unknownCity.status, 422);
    assertEquals(Object.keys(unknownCity.error?.details?.["fields"] as object), ["city_id"]);

    const ok = await call(partnerOptions, partnerHandler, { body: application, user: me });
    assertEquals(ok.status, 201, ok.error?.code);
    assertEquals(ok.data?.["status"], "applied");
    partnerIds.push(String(ok.data?.["partner_id"]));
    const links = await json<{ role: string }[]>(
      await service(
        s,
        `/rest/v1/partner_users?partner_id=eq.${partnerIds[0]}&user_id=eq.${me.id}&select=role`,
      ),
    );
    assertEquals(links[0]?.role, "lead");

    const taken = await call(partnerOptions, partnerHandler, {
      body: { ...application, contact_email: other.email },
      user: other,
    });
    assertEquals(taken.error?.code, "partner_code_taken");
  } finally {
    for (const id of partnerIds) {
      await (await service(s, `/rest/v1/partners?id=eq.${id}`, { method: "DELETE" })).body?.cancel();
    }
    await deleteUser(s, me);
    await deleteUser(s, other);
  }
});

dbTest("report-create and appeal-submit: real SQL refusals for a user with no rights", async (s) => {
  const me = await createUser(s);
  try {
    // No student profile → create_report refuses before touching any case.
    const report = await call(reportOptions, reportHandler, {
      body: { reason: "wrong_info", offer_id: crypto.randomUUID() },
      user: me,
      client: "student-ios/1.0.0",
    });
    assertEquals(report.status, 403);
    assertEquals(report.error?.code, "account_inactive");

    // With an active student profile, an unknown business is create_report's 404 (0021 fn_integ
    // #19), never a foreign-key 500.
    const cities = await json<{ id: string }[]>(await service(s, "/rest/v1/cities?select=id&limit=1"));
    await json(
      await service(s, "/rest/v1/profiles", {
        method: "POST",
        body: JSON.stringify({
          id: me.id,
          first_name: "Trust",
          last_name: "Test",
          date_of_birth: "2004-01-01",
          login_email: me.email,
          student_intent: false,
          show_student_offers: false,
          tier: "member",
          home_city_id: cities[0]?.id,
          terms_version: "test-v1",
        }),
      }),
    );
    const unknownBusiness = await call(reportOptions, reportHandler, {
      body: { reason: "wrong_info", business_id: crypto.randomUUID() },
      user: me,
      client: "student-ios/1.0.0",
    });
    assertEquals(unknownBusiness.status, 404);
    assertEquals(unknownBusiness.error?.code, "not_found");

    // Not a member of the business → not_allowed (the spec's `forbidden`).
    const appeal = await call(appealOptions, appealHandler, {
      body: {
        appellant_type: "business",
        appellant_id: crypto.randomUUID(),
        subject_type: "strike",
        subject_id: crypto.randomUUID(),
        body: "Integration test appeal.",
      },
      user: me,
      client: "business-ios/1.0.0",
    });
    assertEquals(appeal.status, 403);
    assertEquals(appeal.error?.code, "not_allowed");

    // A partner subject for a business appellant is refused by the SQL CHECK logic.
    const mixed = await call(appealOptions, appealHandler, {
      body: {
        appellant_type: "business",
        appellant_id: crypto.randomUUID(),
        subject_type: "earning",
        subject_id: crypto.randomUUID(),
        body: "Integration test appeal.",
      },
      user: me,
    });
    assertEquals(mixed.error?.code, "validation_failed");
  } finally {
    await deleteUser(s, me);
  }
});

dbTest(
  "appeal-decide: a real aal1 admin gets mfa_required; svc_decide_appeal re-checks the role",
  async (s) => {
    const admin = await createUser(s);
    const nobody = await createUser(s);
    try {
      await json(
        await service(s, "/rest/v1/admin_users", {
          method: "POST",
          body: JSON.stringify({ user_id: admin.id, role: "moderator" }),
        }),
      );
      const body = {
        appeal_id: crypto.randomUUID(),
        outcome: "upheld",
        written_reply: "Integration test reply that is long enough.",
      };
      const res = await call(decideOptions, decideHandler, { body, user: admin });
      assertEquals(res.status, 403);
      assertEquals(res.error?.code, "mfa_required");
      const notAdmin = await call(decideOptions, decideHandler, { body, user: nobody });
      assertEquals(notAdmin.error?.code, "forbidden");

      // aal2 needs a TOTP factor, so the RPC itself is exercised directly with the service key.
      const rpc = async (actor: string) =>
        await service(s, "/rest/v1/rpc/svc_decide_appeal", {
          method: "POST",
          body: JSON.stringify({
            p_actor: actor,
            p_appeal: body.appeal_id,
            p_outcome: "upheld",
            p_written_reply: body.written_reply,
          }),
        });
      const refused = (await (await rpc(nobody.id)).json()) as { message: string };
      assertEquals(refused.message, "not_allowed");
      const missing = (await (await rpc(admin.id)).json()) as { message: string };
      assertEquals(missing.message, "not_found");
    } finally {
      await deleteUser(s, admin);
      await deleteUser(s, nobody);
    }
  },
);
