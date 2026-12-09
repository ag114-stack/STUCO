// Tests for `admin-business-import` (API Appendix A6; inline CSV, OQ-GAP-84). SQL is stubbed.

import { assert, assertEquals } from "@std/assert";
import { rateLimitKey } from "@stuco/core/constants/rate-limits.ts";
import { createTestHarness, sqlError, type TestHarness } from "../_shared/testing/mod.ts";
import { handler, options } from "./handler.ts";

const JOB = "abababab-abab-4bab-8bab-abababababab";
const EMAIL = "hello.private@example.test";
const PHONE = "+44 1225 000000";
const HEADER =
  "display_name,category_slug,type,address_line1,town,postcode,lat,lng,google_place_id,phone,website,contact_email";
const ROW = `Bath Beans,cafe,independent,"12 Milsom St, Upper",Bath,BA1 1DN,51.38,-2.36,,${PHONE},https://bathbeans.example,${EMAIL}`;
const CSV = `${HEADER}\r\n${ROW}\r\n`;

function job(overrides: Record<string, unknown> = {}) {
  return {
    job_id: JOB,
    dry_run: false,
    rows: 1,
    created: 1,
    skipped_duplicates: 0,
    errors: [],
    replayed: false,
    ...overrides,
  };
}

function setup(t: TestHarness, result: unknown = job()) {
  const admin = t.db.addUser({ adminRole: "super_admin", aal: "aal2" });
  t.db.onRpc("svc_admin_import_businesses", (args: Record<string, unknown>) =>
    typeof result === "function" ? result(args) : { ...(result as object), dry_run: args["p_dry_run"] },
  );
  return admin;
}

Deno.test(
  "admin-business-import: real run → rows as objects, hashed file, one admin queue broadcast",
  async () => {
    using t = createTestHarness();
    const admin = setup(t);
    const res = await t.invoke(options, handler, { body: { csv: CSV, dry_run: false }, user: admin });
    assertEquals(res.status, 200);
    assertEquals(res.data, {
      job_id: JOB,
      dry_run: false,
      rows: 1,
      created: 1,
      skipped_duplicates: 0,
      errors: [],
    });
    const call = t.db.rpcCalls("svc_admin_import_businesses")[0]!;
    assertEquals(call.role, "service");
    assertEquals(call.args["p_dry_run"], false);
    assertEquals(call.args["p_send_claims"], false);
    assertEquals((call.args["p_rows"] as Record<string, string>[])[0], {
      display_name: "Bath Beans",
      category_slug: "cafe",
      type: "independent",
      address_line1: "12 Milsom St, Upper",
      town: "Bath",
      postcode: "BA1 1DN",
      lat: "51.38",
      lng: "-2.36",
      google_place_id: "",
      phone: PHONE,
      website: "https://bathbeans.example",
      contact_email: EMAIL,
    });
    assert(/^[0-9a-f]{64}$/.test(String(call.args["p_file_hash"])));
    assertEquals(t.db.broadcasts, [
      { topic: "admin:queue", event: "queue_changed", payload: { entity: "business" }, private: true },
    ]);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("admin-business-import", admin.id)), 1);
    t.logs.assertNotContains(EMAIL, PHONE, "Bath Beans");
  },
);

Deno.test(
  "admin-business-import: the same rows with LF, no BOM and reordered columns hash the same",
  async () => {
    using t = createTestHarness();
    const admin = setup(t);
    await t.invoke(options, handler, { body: { csv: CSV, dry_run: true }, user: admin });
    const cols = HEADER.split(",");
    const cells = [
      "Bath Beans",
      "cafe",
      "independent",
      "12 Milsom St, Upper",
      "Bath",
      "BA1 1DN",
      "51.38",
      "-2.36",
      "",
      PHONE,
      "https://bathbeans.example",
      EMAIL,
    ];
    const order = [11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const quote = (v: string) => (v.includes(",") ? `"${v}"` : v);
    const reordered = `\uFEFF${order.map((i) => cols[i]).join(",")}\n${order.map((i) => quote(cells[i]!)).join(",")}\n`;
    await t.invoke(options, handler, { body: { csv: reordered, dry_run: true }, user: admin });
    const [a, b] = t.db.rpcCalls("svc_admin_import_businesses");
    assertEquals(a?.args["p_file_hash"], b?.args["p_file_hash"]);
  },
);

Deno.test(
  "admin-business-import: dry run passes p_dry_run and does not count the daily limit or broadcast",
  async () => {
    using t = createTestHarness();
    const admin = setup(t);
    t.db.rateLimitHits.set(rateLimitKey("admin-business-import", admin.id), 5);
    const res = await t.invoke(options, handler, {
      body: { csv: CSV, dry_run: true, send_claims: true },
      user: admin,
    });
    assertEquals(res.status, 200);
    assertEquals((res.data as { dry_run: boolean }).dry_run, true);
    assertEquals(t.db.rpcCalls("svc_admin_import_businesses")[0]?.args["p_dry_run"], true);
    assertEquals(t.db.rateLimitHits.get(rateLimitKey("admin-business-import", admin.id)), 5);
    assertEquals(t.db.broadcastRequests, []);
  },
);

Deno.test("admin-business-import: the 6th real run in a day → 429, nothing imported", async () => {
  using t = createTestHarness();
  const admin = setup(t);
  t.db.rateLimitHits.set(rateLimitKey("admin-business-import", admin.id), 5);
  const res = await t.invoke(options, handler, { body: { csv: CSV, dry_run: false }, user: admin });
  assertEquals([res.status, res.error?.code], [429, "rate_limited"]);
  assertEquals(t.db.rpcCalls("svc_admin_import_businesses").length, 0);
});

Deno.test(
  "admin-business-import: same file with a new key → SQL file-hash replay, no broadcast",
  async () => {
    using t = createTestHarness();
    const admin = setup(t, job({ replayed: true }));
    const res = await t.invoke(options, handler, { body: { csv: CSV, dry_run: false }, user: admin });
    assertEquals(res.status, 200);
    assertEquals((res.data as { job_id: string }).job_id, JOB);
    assertEquals(t.db.broadcastRequests, []);
  },
);

Deno.test("admin-business-import: same-key replay → stored result, one RPC, one quota hit", async () => {
  using t = createTestHarness();
  const admin = setup(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, {
    body: { csv: CSV, dry_run: false },
    user: admin,
    idempotencyKey: key,
  });
  const second = await t.invoke(options, handler, {
    body: { csv: CSV, dry_run: false },
    user: admin,
    idempotencyKey: key,
  });
  assertEquals(second.data, first.data);
  assertEquals(second.meta?.replayed, true);
  assertEquals(t.db.rpcCalls("svc_admin_import_businesses").length, 1);
  assertEquals(t.db.rateLimitHits.get(rateLimitKey("admin-business-import", admin.id)), 1);
});

Deno.test("admin-business-import: row errors from SQL are returned as they are (no values)", async () => {
  using t = createTestHarness();
  const errors = [{ row: 2, field: "postcode", message: "Enter a UK postcode." }];
  const admin = setup(t, job({ created: 0, errors }));
  const res = await t.invoke(options, handler, { body: { csv: CSV, dry_run: false }, user: admin });
  assertEquals((res.data as { errors: unknown }).errors, errors);
  assertEquals(t.db.broadcastRequests, []);
});

Deno.test(
  "admin-business-import: file-level problems → 422 with details.fields.csv, never a cell value",
  async () => {
    using t = createTestHarness();
    const admin = setup(t);
    const cases = [
      "display_name,town\nBath Beans,Bath\n", // missing columns
      `${HEADER},extra\n${ROW},x\n`, // extra column
      `${HEADER}\n`, // no rows
      `${HEADER}\n${`${ROW}\n`.repeat(501)}`, // 501 rows
      `${HEADER}\n${ROW},surplus\n`, // row shape
      `${HEADER}\n"${ROW}\n`, // unclosed quote
      `${HEADER}\n${ROW.replace("Bath Beans", "x".repeat(301))}\n`, // long cell
    ];
    for (const csv of cases) {
      const res = await t.invoke(options, handler, { body: { csv, dry_run: true }, user: admin });
      assertEquals([res.status, res.error?.code], [422, "validation_failed"], csv.slice(0, 40));
      const message = String((res.error?.details?.["fields"] as Record<string, string>)["csv"]);
      assert(message.length > 0 && !message.includes(EMAIL) && !message.includes(PHONE));
    }
    assertEquals(t.db.rpcCalls("svc_admin_import_businesses").length, 0);
  },
);

Deno.test("admin-business-import: body over 512 KiB → 413; csv over 400 000 characters → 422", async () => {
  using t = createTestHarness();
  const admin = setup(t);
  const big = await t.invoke(options, handler, {
    body: { csv: "x".repeat(530 * 1024), dry_run: true },
    user: admin,
  });
  assertEquals([big.status, big.error?.code], [413, "payload_too_large"]);
  const long = await t.invoke(options, handler, {
    body: { csv: "x".repeat(400_001), dry_run: true },
    user: admin,
  });
  assertEquals([long.status, long.error?.code], [422, "validation_failed"]);
  assertEquals(t.db.rpcCalls("svc_admin_import_businesses").length, 0);
});

Deno.test("admin-business-import: moderator 403, aal1 403 mfa_required, SQL not_allowed 403", async () => {
  using t = createTestHarness();
  setup(t);
  const moderator = t.db.addUser({ adminRole: "moderator", aal: "aal2" });
  assertEquals(
    (await t.invoke(options, handler, { body: { csv: CSV, dry_run: true }, user: moderator })).error?.code,
    "forbidden",
  );
  const aal1 = t.db.addUser({ adminRole: "sales", aal: "aal1" });
  assertEquals(
    (await t.invoke(options, handler, { body: { csv: CSV, dry_run: true }, user: aal1 })).error?.code,
    "mfa_required",
  );
  assertEquals(t.db.rpcCalls("svc_admin_import_businesses").length, 0);
  const sales = t.db.addUser({ adminRole: "sales", aal: "aal2" });
  t.db.onRpc("svc_admin_import_businesses", () => {
    throw sqlError("not_allowed");
  });
  const refused = await t.invoke(options, handler, { body: { csv: CSV, dry_run: true }, user: sales });
  assertEquals([refused.status, refused.error?.code], [403, "not_allowed"]);
});
