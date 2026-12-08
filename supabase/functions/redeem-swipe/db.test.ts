// Integration test for the redeem group (redeem-swipe, reveal-code, scan, scan-action) against
// the REAL local Supabase stack: real Auth, PostgREST, 0021 RPCs, rate limits and idempotency.
//
// Skipped by default: `pnpm test:functions` runs with no permissions and never reaches it. Run:
//
//   eval "$(pnpm exec supabase status -o env | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
//   STUCO_DB_TESTS=1 SUPABASE_URL="$API_URL" SUPABASE_ANON_KEY="$ANON_KEY" \
//     SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" \
//     deno test --frozen --config supabase/functions/deno.json --allow-env --allow-net=127.0.0.1 \
//     supabase/functions/redeem-swipe/db.test.ts
//
// Local stack only (refuses any non-loopback URL). It creates its own users, business, branch,
// offers and punch card with random slugs and deletes them afterwards (best effort; a
// `supabase db reset` clears anything left behind). All data is synthetic.

import { assert, assertEquals } from "@std/assert";
import { buildBackupCode, buildToken, decodeSecretBase64 } from "@stuco/core/qr/index.ts";
import { RedemptionResult } from "@stuco/core/schemas/shared.ts";
import { RevealCodeRes, ScanActionRes, ScanRes } from "@stuco/core/schemas/redemption.ts";
import { resetAppConfigCache } from "../_shared/app-config.ts";
import { setEnvSourceForTests } from "../_shared/env.ts";
import { resetFlagCache } from "../_shared/flags.ts";
import { createHandler, type Handler, type ServeOptions } from "../_shared/http.ts";
import { captureLogs } from "../_shared/testing/logs.ts";
import { buildRequest, type TestRequestOptions } from "../_shared/testing/request.ts";
import * as revealCode from "../reveal-code/handler.ts";
import * as scanAction from "../scan-action/handler.ts";
import * as scan from "../scan/handler.ts";
import * as redeemSwipe from "./handler.ts";
import { resetSettingCache } from "../_shared/settings.ts";

function readEnv(name: string): string | undefined {
  return Deno.permissions.querySync({ name: "env", variable: name }).state === "granted"
    ? Deno.env.get(name)
    : undefined;
}

const ENABLED = readEnv("STUCO_DB_TESTS") === "1";
const URL_ = readEnv("SUPABASE_URL") ?? "http://127.0.0.1:54321";
const ANON = readEnv("SUPABASE_ANON_KEY") ?? "";
const SERVICE = readEnv("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// Bath city centre and a point about 2 km away.
const AT = { lat: 51.3811, lng: -2.359 };
const FAR = { lat: 51.3991, lng: -2.359 };

async function call(
  method: string,
  path: string,
  key: string,
  body?: unknown,
  bearer = key,
): Promise<unknown> {
  const res = await fetch(`${URL_}${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${bearer}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
  return text === "" ? null : (JSON.parse(text) as unknown);
}

const rest = (method: string, path: string, body?: unknown) =>
  call(method, `/rest/v1/${path}`, SERVICE, body);
async function insert(table: string, row: Record<string, unknown>): Promise<Record<string, unknown>> {
  const rows = (await rest("POST", table, row)) as Record<string, unknown>[];
  return rows[0]!;
}

interface User {
  id: string;
  jwt: string;
}

async function newUser(tag: string): Promise<User & { email: string }> {
  const email = `it-${tag}-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${crypto.randomUUID()}`;
  const created = (await call("POST", "/auth/v1/admin/users", SERVICE, {
    email,
    password,
    email_confirm: true,
  })) as { id: string };
  return { id: created.id, jwt: "", email, ...{ password } } as User & { email: string; password: string };
}

async function signIn(user: { email: string; password?: string }): Promise<string> {
  const res = (await call("POST", "/auth/v1/token?grant_type=password", ANON, {
    email: user.email,
    password: (user as { password: string }).password,
  })) as { access_token: string };
  return res.access_token;
}

interface Invoked {
  status: number;
  data: Record<string, unknown> | null;
  error: { code: string; details?: Record<string, unknown> } | null;
  replayed: boolean;
}

async function invoke(
  mod: { options: ServeOptions; handler: Handler },
  request: TestRequestOptions,
): Promise<Invoked> {
  const res = await createHandler(mod.options, mod.handler)(buildRequest(mod.options.name, request));
  const body = (await res.json()) as {
    data?: Record<string, unknown>;
    error?: Invoked["error"];
    meta?: { replayed?: boolean };
  };
  return {
    status: res.status,
    data: body.data ?? null,
    error: body.error ?? null,
    replayed: body.meta?.replayed === true,
  };
}

const fix = (where: { lat: number; lng: number }, agoMs = 0) => ({
  ...where,
  accuracy_m: 5,
  captured_at: new Date(Date.now() - agoMs).toISOString(),
  is_mocked: false,
});

Deno.test({
  name: "redeem group against the local database (STUCO_DB_TESTS=1)",
  ignore: !ENABLED,
  sanitizeOps: false,
  sanitizeResources: false,
  async fn(t) {
    const host = new URL(URL_).hostname;
    assert(host === "127.0.0.1" || host === "localhost", "STUCO_DB_TESTS runs against the local stack only");
    assert(ANON !== "" && SERVICE !== "", "set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY");

    setEnvSourceForTests({
      SUPABASE_URL: URL_,
      SUPABASE_ANON_KEY: ANON,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      STUCO_ENV: "local",
    });
    resetFlagCache();
    resetAppConfigCache();
    resetSettingCache();
    const logs = captureLogs();

    const users: string[] = [];
    let businessId: string | null = null;
    try {
      const suffix = crypto.randomUUID().slice(0, 8);
      const city = ((await rest("GET", "cities?select=id&limit=1")) as { id: string }[])[0]!.id;

      // ---- Student with a registered device ----
      const studentAuth = await newUser("student");
      users.push(studentAuth.id);
      await insert("profiles", {
        id: studentAuth.id,
        first_name: "Integra",
        last_name: "Test",
        date_of_birth: "2004-01-01",
        login_email: studentAuth.email,
        student_intent: false,
        show_student_offers: false,
        tier: "member",
        home_city_id: city,
        terms_version: "test-v1",
      });
      const installation = `it-inst-${crypto.randomUUID()}`;
      const device = (await rest("POST", "rpc/svc_register_device", {
        p_user: studentAuth.id,
        p_installation_id: installation,
        p_platform: "ios",
      })) as { device_id: string; secret: string; member_code: string };
      const secret = decodeSecretBase64(device.secret);
      const student: User = { id: studentAuth.id, jwt: await signIn(studentAuth) };

      // ---- Business, branch, owner and staff device ----
      const business = await insert("businesses", {
        display_name: "Integration Café",
        slug: `it-cafe-${suffix}`,
        status: "approved",
        plan: "founding_partner",
        founding_partner: true,
        loyalty_enabled: true,
        home_city_id: city,
      });
      businessId = String(business["id"]);
      const branch = await insert("branches", {
        business_id: businessId,
        name: "Integration Branch",
        slug: `it-branch-${suffix}`,
        address_line1: "1 Test St",
        town: "Bath",
        postcode: "BA1 1AA",
        city_id: city,
        location: `SRID=4326;POINT(${AT.lng} ${AT.lat})`,
        status: "active",
      });
      const branchId = String(branch["id"]);
      const staffAuth = await newUser("staff");
      users.push(staffAuth.id);
      await insert("staff_devices", {
        auth_user_id: staffAuth.id,
        business_id: businessId,
        branch_id: branchId,
        name: "Till",
      });
      const staff: User = { id: staffAuth.id, jwt: await signIn(staffAuth) };

      const offer = async (title: string, extra: Record<string, unknown>) => {
        const row = await insert("offers", {
          business_id: businessId,
          title,
          description: "A test offer description long enough.",
          image_url: "https://img.test/o.jpg",
          terms: "Test terms.",
          audience: "everyone",
          quantity_mode: "shared",
          frequency: "unlimited",
          starts_at: new Date(Date.now() - 3_600_000).toISOString(),
          status: "live",
          ...extra,
        });
        await insert("offer_branches", { offer_id: row["id"], branch_id: branchId });
        return String(row["id"]);
      };
      const swipeOffer = await offer("Integration swipe offer", { check_method: "swipe", total_quantity: 5 });
      const tillOffer = await offer("Integration till offer", {
        check_method: "till_code",
        till_code: "ITCODE10",
        frequency: "daily",
        valid_slots: [
          { days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], from: "00:00", to: "23:59" },
        ],
      });
      const branchOnlyOffer = await offer("Integration branch-only till offer", {
        check_method: "till_code",
        till_code: "ITHERE20",
        reveal_only_at_branch: true,
        frequency: "daily",
        valid_slots: [
          { days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], from: "00:00", to: "23:59" },
        ],
      });
      const scanOffer = await offer("Integration scan offer", { check_method: "offer_scan" });
      const template = await insert("punch_card_templates", {
        business_id: businessId,
        title: "Integration card",
        stamps_required: 5,
        reward_text: "Free coffee",
        status: "live",
        all_branches: true,
      });

      const studentReq = (body: unknown, key = crypto.randomUUID()): TestRequestOptions => ({
        body,
        user: student.jwt,
        idempotencyKey: key,
        headers: { "X-Stuco-Installation": installation },
      });
      const staffReq = (body: unknown, key = crypto.randomUUID()): TestRequestOptions => ({
        body,
        user: staff.jwt,
        idempotencyKey: key,
        client: "business-ios/1.0.0",
      });

      await t.step("redeem-swipe: stale fix → location_stale", async () => {
        const res = await invoke(
          redeemSwipe,
          studentReq({ offer_id: swipeOffer, branch_id: branchId, location: fix(AT, 120_000) }),
        );
        assertEquals(res.error?.code, "location_stale");
      });

      await t.step("redeem-swipe: 2 km away → too_far with the offer QR fallback", async () => {
        const res = await invoke(
          redeemSwipe,
          studentReq({ offer_id: swipeOffer, branch_id: branchId, location: fix(FAR) }),
        );
        assertEquals(res.error?.code, "too_far");
        assertEquals(res.error?.details?.["fallback"], "offer_qr");
      });

      await t.step("redeem-swipe: at the branch → confirmed redemption, replayed on retry", async () => {
        const key = crypto.randomUUID();
        const body = { offer_id: swipeOffer, branch_id: branchId, location: fix(AT) };
        const res = await invoke(redeemSwipe, studentReq(body, key));
        assertEquals(res.status, 200, JSON.stringify(res.error));
        const parsed = RedemptionResult.parse(res.data);
        assertEquals(parsed.geo_result, "confirmed");
        assertEquals(parsed.method, "swipe");
        assertEquals(parsed.left_shared, 4);
        const again = await invoke(redeemSwipe, studentReq(body, key));
        assertEquals(again.replayed, true);
        assertEquals(again.data?.["redemption_id"], parsed.redemption_id);
      });

      await t.step("redeem-swipe: unknown installation → device_revoked", async () => {
        const res = await invoke(redeemSwipe, {
          ...studentReq({ offer_id: swipeOffer, branch_id: branchId, location: fix(AT) }),
          headers: { "X-Stuco-Installation": "it-inst-unknown-0000" },
        });
        assertEquals(res.error?.code, "device_revoked");
      });

      await t.step("reveal-code: till code counted, then re-shown without counting", async () => {
        const first = await invoke(revealCode, studentReq({ offer_id: tillOffer, branch_id: branchId }));
        assertEquals(first.status, 200, JSON.stringify(first.error));
        const parsed = RevealCodeRes.parse(first.data);
        assertEquals(parsed.code, "ITCODE10");
        assertEquals(parsed.counted, true);
        assertEquals(parsed.copy_hint, "till");
        assertEquals(parsed.branch_name, "Integration Branch");
        assertEquals(parsed.valid_times, "Every day 00:00–23:59");
        const second = await invoke(revealCode, studentReq({ offer_id: tillOffer, branch_id: branchId }));
        assertEquals(second.data?.["counted"], false);
        assertEquals(second.data?.["redemption_id"], parsed.redemption_id);
        // 0021 fn_integ #3: the re-show's branch name comes from SQL (the earlier reveal).
        assertEquals(second.data?.["branch_name"], "Integration Branch");
      });

      await t.step("reveal-code: a branch-only re-show from 2 km away is refused by SQL", async () => {
        const here = { offer_id: branchOnlyOffer, branch_id: branchId, location: fix(AT) };
        const first = await invoke(revealCode, studentReq(here));
        assertEquals(first.status, 200, JSON.stringify(first.error));
        assertEquals(first.data?.["counted"], true);
        const far = await invoke(revealCode, studentReq({ ...here, location: fix(FAR) }));
        assertEquals(far.error?.code, "too_far");
        assertEquals(far.error?.details?.["fallback"], "offer_qr");
        const again = await invoke(revealCode, studentReq(here));
        assertEquals(again.status, 200, JSON.stringify(again.error));
        assertEquals([again.data?.["counted"], again.data?.["branch_name"]], [false, "Integration Branch"]);
      });

      await t.step("scan: a student session is not a scanner", async () => {
        const token = buildToken({ type: "I", deviceId: device.device_id, secret, nowMs: Date.now() });
        const res = await invoke(scan, {
          body: { branch_id: branchId, input: { kind: "qr", token } },
          user: student.jwt,
          idempotencyKey: crypto.randomUUID(),
        });
        assertEquals(res.error?.code, "not_allowed");
      });

      let sessionId = "";
      await t.step("scan: ID QR opens a session; same key replays; token is single use", async () => {
        const token = buildToken({ type: "I", deviceId: device.device_id, secret, nowMs: Date.now() });
        const key = crypto.randomUUID();
        const body = { branch_id: branchId, input: { kind: "qr", token } };
        const res = await invoke(scan, staffReq(body, key));
        assertEquals(res.status, 200, JSON.stringify(res.error));
        const parsed = ScanRes.parse(res.data);
        assertEquals(parsed.token_type, "I");
        assertEquals(parsed.student.first_name, "Integra");
        assert(parsed.options.cards.length === 1);
        sessionId = parsed.session_id;

        const replay = await invoke(scan, staffReq(body, key));
        assertEquals(replay.replayed, true);
        assertEquals(ScanRes.parse(replay.data).session_id, sessionId);

        const reused = await invoke(scan, staffReq(body));
        assertEquals(reused.error?.code, "qr_replayed");

        const forged = buildToken({
          type: "I",
          deviceId: device.device_id,
          secret: new Uint8Array(32),
          nowMs: Date.now(),
        });
        const bad = await invoke(
          scan,
          staffReq({ branch_id: branchId, input: { kind: "qr", token: forged } }),
        );
        assertEquals(bad.error?.code, "qr_invalid");
      });

      await t.step("scan-action: stamp with a UUID key, then redeem an offer", async () => {
        const key = crypto.randomUUID();
        const stamped = await invoke(
          scanAction,
          staffReq(
            { session_id: sessionId, action: { type: "stamp", template_id: template["id"], count: 1 } },
            key,
          ),
        );
        assertEquals(stamped.status, 200, JSON.stringify(stamped.error));
        const s = ScanActionRes.parse(stamped.data);
        assert(s.type === "stamp");
        assertEquals(s.action_id, key);
        assertEquals(s.cards[0]?.stamps, 1);

        const redeemed = await invoke(
          scanAction,
          staffReq({ session_id: sessionId, action: { type: "redeem", offer_id: scanOffer } }),
        );
        assertEquals(redeemed.status, 200, JSON.stringify(redeemed.error));
        const r = ScanActionRes.parse(redeemed.data);
        assert(r.type === "redeem");
        assertEquals(r.redemption.method, "id_scan");
        assert(r.undo_until !== null);
      });

      await t.step("scan: backup code opens a B session once", async () => {
        const code = buildBackupCode(device.member_code, secret, Date.now());
        const first = await invoke(scan, staffReq({ branch_id: branchId, input: { kind: "backup", code } }));
        assertEquals(first.status, 200, JSON.stringify(first.error));
        assertEquals(ScanRes.parse(first.data).token_type, "B");
        const again = await invoke(scan, staffReq({ branch_id: branchId, input: { kind: "backup", code } }));
        assertEquals(again.error?.code, "qr_replayed");
      });

      logs.assertNotContains(student.jwt, staff.jwt, installation, "ITCODE10", String(AT.lat), "Integra");
    } finally {
      logs.restore();
      // Best-effort clean-up, children first.
      const tryRest = (method: string, path: string) => rest(method, path).catch(() => null);
      if (businessId !== null) {
        await tryRest("DELETE", `redemptions?business_id=eq.${businessId}`);
        await tryRest("DELETE", `offers?business_id=eq.${businessId}`);
        await tryRest("DELETE", `staff_devices?business_id=eq.${businessId}`);
        await tryRest("DELETE", `branches?business_id=eq.${businessId}`);
        await tryRest("DELETE", `businesses?id=eq.${businessId}`);
      }
      for (const id of users) await call("DELETE", `/auth/v1/admin/users/${id}`, SERVICE).catch(() => null);
      setEnvSourceForTests(null);
      resetFlagCache();
      resetAppConfigCache();
      resetSettingCache();
    }
  },
});
