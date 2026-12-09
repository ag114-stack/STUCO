// Unit tests for `scan` (API Part 1 §6.3 as rewritten by ADR-016 and the Stage F security
// corrections). Real S1 tokens and backup codes are built with @stuco/core/qr; the database is
// the harness fake.

import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { toUtcZ } from "@stuco/core/time/index.ts";
import { buildBackupCode, buildToken, timeWindow } from "@stuco/core/qr/index.ts";
import {
  createTestHarness,
  deferred,
  sqlError,
  until,
  type TestHarness,
  type TestUser,
} from "../_shared/testing/mod.ts";
import { resetSettingCache } from "../_shared/settings.ts";
import { handler, options } from "./handler.ts";

const BRANCH = "3f5b2a10-8c4d-4e6f-9a1b-2c3d4e5f6a7b";
const BUSINESS = "2e4d6c8b-0a1f-4e3d-9c5b-7a9f1e3d5c7b";
const STAFF_DEVICE = "d0d0d0d0-1111-4222-8333-444455556666";
const STUDENT = "5a5a5a5a-6b6b-4c7c-8d8d-9e9e9e9e9e9e";
const DEVICE = "c0ffee00-1111-4222-8333-444455556666";
const DEVICE_2 = "c0ffee00-2222-4222-8333-444455556666";
const UNKNOWN_DEVICE = "deadbeef-0000-4000-8000-000000000000";
const OFFER = "7d1c6a64-3a59-4f0e-9a43-3c1b8a3f2e10";
const SESSION = "e1e1e1e1-2f2f-4a3a-8b4b-5c5c5c5c5c5c";
const MEMBER = "K7P4Q";
const FIRST_NAME = "Samira";
// The session row's own expiry, as Postgres serialises a timestamptz in jsonb. Deliberately not
// now + 2 minutes, so a test fails if the handler works the expiry out from the Edge clock.
const SQL_EXPIRES = "2031-01-01T09:02:00.123456+00:00";

function secretOf(seed: number): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + seed) & 255);
}
const SECRET = secretOf(1);
const SECRET_2 = secretOf(2);
const OTHER_SECRET = secretOf(99);

function hex(bytes: Uint8Array): string {
  return `\\x${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

interface DeviceState {
  secret: Uint8Array | null;
  user_id: string;
  device_status: "active" | "revoked";
  profile_status: string;
}

function harness(): TestHarness {
  resetSettingCache();
  return createTestHarness();
}

const OPTIONS = {
  offers: [{ offer_id: OFFER, title: "Two for one coffee", blocked_reason: null }],
  cards: [],
  grace_rewards: [],
};
const BADGE = { first_name: FIRST_NAME, tier: "verified_student", university: "TU" };

interface World {
  scanner: TestUser;
  devices: Map<string, DeviceState>;
  consumed: Set<string>;
}

function setUp(t: TestHarness): World {
  const scanner = t.db.addUser({ isAnonymous: true, claim: { roles: ["staff_device"] } });
  const devices = new Map<string, DeviceState>([
    [DEVICE, { secret: SECRET, user_id: STUDENT, device_status: "active", profile_status: "active" }],
  ]);
  const consumed = new Set<string>();
  t.db.setTable("businesses", [{ id: BUSINESS, stamps_per_scan_max: 3 }]);
  t.db.onRpc("svc_assert_scanner", (args) => ({
    scanner_type: "staff_device",
    staff_device_id: STAFF_DEVICE,
    business_id: BUSINESS,
    branch_id: args["p_branch"],
  }));
  t.db.onRpc("svc_device_secret_status", (args) => {
    const d = devices.get(String(args["p_device"]));
    return d === undefined ? [] : [{ ...d, secret: d.secret === null ? null : hex(d.secret) }];
  });
  t.db.onRpc("svc_consume_qr_token", (args) => {
    const k = `${String(args["p_device"])}|${String(args["p_win"])}|${String(args["p_nonce"])}`;
    if (consumed.has(k)) return false;
    consumed.add(k);
    return true;
  });
  t.db.onRpc("svc_backup_devices", (args) =>
    args["p_member_code"] === MEMBER
      ? [...devices.entries()]
          .filter(([, d]) => d.device_status === "active" && d.profile_status === "active")
          .map(([id, d]) => ({ device_id: id, user_id: d.user_id }))
      : [],
  );
  t.db.onRpc("svc_open_scan_session", () => ({
    session_id: SESSION,
    student: BADGE,
    options: OPTIONS,
    expires_at: SQL_EXPIRES,
  }));
  t.db.onRpc("svc_scan_session_replay", () => ({
    session_id: SESSION,
    student: BADGE,
    options: OPTIONS,
    expires_at: SQL_EXPIRES,
    replayed: true,
  }));
  return { scanner, devices, consumed };
}

function idToken(options: { secret?: Uint8Array; nowMs?: number; device?: string } = {}): string {
  return buildToken({
    type: "I",
    deviceId: options.device ?? DEVICE,
    secret: options.secret ?? SECRET,
    nowMs: options.nowMs ?? Date.now(),
  });
}

function scanReq(user: TestUser | null, input: Record<string, unknown>, key?: string | null) {
  return {
    body: { branch_id: BRANCH, input },
    ...(user === null ? {} : { user }),
    ...(key === undefined ? {} : { idempotencyKey: key }),
    client: "business-ios/1.0.0",
  };
}

const qr = (token: string) => ({ kind: "qr", token });
const backup = (code: string) => ({ kind: "backup", code });

function codeRpcs(t: TestHarness): string[] {
  return t.db.rpcNames().filter((n) => !n.startsWith("svc_idempotency") && n !== "svc_hit_rate_limit");
}

Deno.test("scan: an ID QR opens a session; the scanner is checked before the token is touched", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const token = idToken();
  const res = await t.invoke(options, handler, scanReq(scanner, qr(token)));
  assertEquals(res.status, 200);
  const data = res.data as Record<string, unknown>;
  assertEquals(data["session_id"], SESSION);
  assertEquals(data["token_type"], "I");
  assertEquals(data["preselected_offer_id"], null);
  assertEquals(data["max_stamps_per_scan"], 3);
  assertEquals(data["student"], BADGE);
  assertEquals(data["options"], OPTIONS);
  // The expiry is SQL's, passed through unchanged; no setting is read to work one out.
  assertEquals(data["expires_at"], toUtcZ(SQL_EXPIRES));
  assertEquals(t.db.calls.filter((c) => c.kind === "select" && c.name === "settings").length, 0);

  assertEquals(codeRpcs(t), [
    "svc_assert_scanner",
    "svc_device_secret_status",
    "svc_consume_qr_token",
    "svc_open_scan_session",
  ]);
  for (const call of t.db.calls.filter((c) => c.kind === "rpc")) assertEquals(call.role, "service");
  assertEquals(t.db.rpcCalls("svc_assert_scanner")[0]?.args, {
    p_scanner: scanner.id,
    p_staff_device: null,
    p_branch: BRANCH,
  });
  assertEquals(t.db.rpcCalls("svc_open_scan_session")[0]?.args, {
    p_scanner: scanner.id,
    p_branch: BRANCH,
    p_student: STUDENT,
    p_token_type: "I",
    p_offer: null,
  });
  const consume = t.db.rpcCalls("svc_consume_qr_token")[0]?.args;
  assertEquals(consume?.["p_device"], DEVICE);
  assertEquals(consume?.["p_win"], Number(token.split(".")[3]));
  assertEquals(consume?.["p_nonce"], token.split(".")[5]);
  assertEquals(res.logLine?.["entity_id"], SESSION);
  assertEquals(res.logLine?.["user_type"], "staff_device");
  assertEquals(t.db.rateLimitHits.get(`scan:scanner:${scanner.id}`), 1);
  assertEquals(t.db.unhandledRpcs, []);
  t.logs.assertNotContains(token, FIRST_NAME, scanner.jwt);
});

Deno.test("scan: an Offer QR preselects its offer", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const token = buildToken({
    type: "O",
    deviceId: DEVICE,
    secret: SECRET,
    offerId: OFFER,
    nowMs: Date.now(),
  });
  const res = await t.invoke(options, handler, scanReq(scanner, qr(token)));
  assertEquals(res.status, 200);
  const data = res.data as Record<string, unknown>;
  assertEquals(data["token_type"], "O");
  assertEquals(data["preselected_offer_id"], OFFER);
  assertEquals(t.db.rpcCalls("svc_open_scan_session")[0]?.args["p_offer"], OFFER);
});

for (const code of ["not_allowed", "device_not_linked", "not_at_branch"]) {
  Deno.test(`scan: a refused scanner (${code}) can neither burn nor probe a code`, async () => {
    using t = harness();
    const { scanner } = setUp(t);
    t.db.onRpc("svc_assert_scanner", () => {
      throw sqlError(code);
    });
    const viaQr = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
    const viaBackup = await t.invoke(
      options,
      handler,
      scanReq(scanner, backup(buildBackupCode(MEMBER, SECRET, Date.now()))),
    );
    for (const res of [viaQr, viaBackup]) {
      assertEquals(res.error?.code, code);
      if (code !== "not_at_branch") assertEquals(res.status, 403);
    }
    assertEquals(codeRpcs(t), ["svc_assert_scanner", "svc_assert_scanner"]);
    assertEquals(t.db.rateLimitHits.get(`scan-backup:scanner:${scanner.id}`), undefined);
  });
}

Deno.test("scan: a student session is refused by svc_assert_scanner before any lookup", async () => {
  using t = harness();
  setUp(t);
  const student = t.db.addUser({ claim: { roles: ["student"] } });
  t.db.onRpc("svc_assert_scanner", (args) => {
    if (args["p_scanner"] === student.id) throw sqlError("not_allowed");
    return null;
  });
  const res = await t.invoke(options, handler, scanReq(student, qr(idToken())));
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "not_allowed");
  assertEquals(t.db.rpcCalls("svc_device_secret_status").length, 0);
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
});

Deno.test("scan: malformed and wrong-version tokens are qr_invalid without a secret lookup", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const good = idToken();
  for (const token of ["hello", good.replace(/^S1/, "S2"), `${good}x`, good.slice(0, -1)]) {
    const res = await t.invoke(options, handler, scanReq(scanner, qr(token)));
    assertEquals(res.error?.code, "qr_invalid");
    assertEquals(res.status, 422);
  }
  assertEquals(t.db.rpcCalls("svc_device_secret_status").length, 0);
});

Deno.test("scan: unknown and revoked devices are qr_invalid, never device_revoked", async () => {
  using t = harness();
  const { scanner, devices } = setUp(t);
  const unknown = await t.invoke(options, handler, scanReq(scanner, qr(idToken({ device: UNKNOWN_DEVICE }))));
  assertEquals(unknown.error?.code, "qr_invalid");

  // Revocation deletes the secret (0021 §5): no MAC can be checked.
  devices.set(DEVICE, { secret: null, user_id: STUDENT, device_status: "revoked", profile_status: "active" });
  const revoked = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
  assertEquals(revoked.error?.code, "qr_invalid");
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
});

Deno.test("scan: a forged MAC is qr_invalid and reveals nothing about the device", async () => {
  using t = harness();
  const { scanner, devices } = setUp(t);
  const forged = idToken({ secret: OTHER_SECRET });
  assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(forged)))).error?.code, "qr_invalid");

  // Even for a revoked device or inactive profile, a forgery is qr_invalid.
  devices.set(DEVICE, {
    secret: SECRET,
    user_id: STUDENT,
    device_status: "revoked",
    profile_status: "suspended",
  });
  assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(forged)))).error?.code, "qr_invalid");
  // An expired forgery is qr_invalid, not qr_expired.
  const oldForged = idToken({ secret: OTHER_SECRET, nowMs: Date.now() - 300_000 });
  assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(oldForged)))).error?.code, "qr_invalid");
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
});

Deno.test("scan: a genuine token outside ±1 window is qr_expired", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const old = idToken({ nowMs: Date.now() - 95_000 });
  const res = await t.invoke(options, handler, scanReq(scanner, qr(old)));
  assertEquals(res.error?.code, "qr_expired");
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
});

Deno.test("scan: device_revoked and account_inactive only after a valid MAC", async () => {
  using t = harness();
  const { scanner, devices } = setUp(t);
  devices.set(DEVICE, {
    secret: SECRET,
    user_id: STUDENT,
    device_status: "revoked",
    profile_status: "active",
  });
  const revoked = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
  assertEquals(revoked.status, 403);
  assertEquals(revoked.error?.code, "device_revoked");

  devices.set(DEVICE, {
    secret: SECRET,
    user_id: STUDENT,
    device_status: "active",
    profile_status: "suspended",
  });
  const inactive = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
  assertEquals(inactive.error?.code, "account_inactive");
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 0);
});

Deno.test("scan: a token is single use (qr_replayed)", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const token = idToken();
  assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(token)))).status, 200);
  const again = await t.invoke(options, handler, scanReq(scanner, qr(token)));
  assertEquals(again.status, 422);
  assertEquals(again.error?.code, "qr_replayed");
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 1);
});

Deno.test("scan: a backup code opens a B session and is consumed with B.{suffix} at its window", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const now = Date.now();
  const code = buildBackupCode(MEMBER, SECRET, now);
  const res = await t.invoke(options, handler, scanReq(scanner, backup(code)));
  assertEquals(res.status, 200);
  assertEquals((res.data as Record<string, unknown>)["token_type"], "B");
  assertEquals(codeRpcs(t), [
    "svc_assert_scanner",
    "svc_backup_devices",
    "svc_device_secret_status",
    "svc_consume_qr_token",
    "svc_open_scan_session",
  ]);
  assertEquals(t.db.rpcCalls("svc_backup_devices")[0]?.args, { p_member_code: MEMBER });
  const consume = t.db.rpcCalls("svc_consume_qr_token")[0]?.args;
  assertEquals(consume?.["p_device"], DEVICE);
  assertEquals(consume?.["p_nonce"], `B.${code.slice(6)}`);
  const w = Number(consume?.["p_win"]);
  assert(Math.abs(w - timeWindow(now, 60)) <= 1);
  assertEquals(t.db.rpcCalls("svc_open_scan_session")[0]?.args["p_token_type"], "B");
  assertEquals(t.db.rateLimitHits.get(`scan-backup:scanner:${scanner.id}`), 1);
  assertEquals(t.db.rateLimitHits.get(`scan-backup-student:user:${STUDENT}`), 1);
  // The member code never becomes a rate-limit key.
  assert([...t.db.rateLimitHits.keys()].every((k) => !k.includes(MEMBER)));
  t.logs.assertNotContains(code, MEMBER);
});

Deno.test("scan: backup code input is normalised on the server (lower case, no hyphen)", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const code = buildBackupCode(MEMBER, SECRET, Date.now()).replace("-", "").toLowerCase();
  assertEquals((await t.invoke(options, handler, scanReq(scanner, backup(code)))).status, 200);
  // Aliases (I, L, O) and U fail the strict request regex.
  const bad = await t.invoke(options, handler, scanReq(scanner, backup("K7P4Q-I2X")));
  assertEquals(bad.error?.code, "validation_failed");
});

Deno.test("scan: an unknown member code is qr_invalid and still counts against the scanner", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const res = await t.invoke(options, handler, scanReq(scanner, backup("ZZZZZ-123")));
  assertEquals(res.error?.code, "qr_invalid");
  assertEquals(t.db.rateLimitHits.get(`scan-backup:scanner:${scanner.id}`), 1);
});

Deno.test("scan: a wrong suffix is qr_invalid after the per-student counter, nothing consumed", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const right = buildBackupCode(MEMBER, SECRET, Date.now());
  const wrong = buildBackupCode(MEMBER, OTHER_SECRET, Date.now());
  assertNotEquals(right, wrong);
  const res = await t.invoke(options, handler, scanReq(scanner, backup(wrong)));
  assertEquals(res.error?.code, "qr_invalid");
  assertEquals(t.db.rateLimitHits.get(`scan-backup-student:user:${STUDENT}`), 1);
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
});

Deno.test("scan: backup codes are capped at 5 per minute per scanner, before any lookup", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  for (let i = 0; i < 5; i++) {
    assertEquals(
      (await t.invoke(options, handler, scanReq(scanner, backup("ZZZZZ-123")))).error?.code,
      "qr_invalid",
    );
  }
  const sixth = await t.invoke(options, handler, scanReq(scanner, backup("ZZZZZ-123")));
  assertEquals(sixth.status, 429);
  assertEquals(sixth.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("svc_backup_devices").length, 5);
  // QR scans have their own counter and still work.
  assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(idToken())))).status, 200);
});

Deno.test("scan: backup codes are capped at 10 per minute per student across scanners", async () => {
  using t = harness();
  setUp(t);
  const wrong = buildBackupCode(MEMBER, OTHER_SECRET, Date.now());
  for (let i = 0; i < 10; i++) {
    const scanner = t.db.addUser({ isAnonymous: true });
    assertEquals(
      (await t.invoke(options, handler, scanReq(scanner, backup(wrong)))).error?.code,
      "qr_invalid",
    );
  }
  const fresh = t.db.addUser({ isAnonymous: true });
  const right = buildBackupCode(MEMBER, SECRET, Date.now());
  const res = await t.invoke(options, handler, scanReq(fresh, backup(right)));
  assertEquals(res.status, 429);
  assertEquals(t.db.rpcCalls("svc_device_secret_status").length, 10);
});

Deno.test("scan: a backup code is single use", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const code = buildBackupCode(MEMBER, SECRET, Date.now());
  assertEquals((await t.invoke(options, handler, scanReq(scanner, backup(code)))).status, 200);
  const again = await t.invoke(options, handler, scanReq(scanner, backup(code)));
  assertEquals(again.error?.code, "qr_replayed");
});

Deno.test("scan: a backup code matches whichever of the student's devices made it", async () => {
  using t = harness();
  const { scanner, devices } = setUp(t);
  devices.set(DEVICE_2, {
    secret: SECRET_2,
    user_id: STUDENT,
    device_status: "active",
    profile_status: "active",
  });
  const code = buildBackupCode(MEMBER, SECRET_2, Date.now());
  const res = await t.invoke(options, handler, scanReq(scanner, backup(code)));
  assertEquals(res.status, 200);
  assertEquals(t.db.rpcCalls("svc_device_secret_status").length, 2);
  assertEquals(t.db.rpcCalls("svc_consume_qr_token")[0]?.args["p_device"], DEVICE_2);
});

Deno.test(
  "scan: a backup code for a revoked device (secret kept) is device_revoked after the match",
  async () => {
    using t = harness();
    const { scanner, devices } = setUp(t);
    t.db.onRpc("svc_backup_devices", [{ device_id: DEVICE, user_id: STUDENT }]);
    devices.set(DEVICE, {
      secret: SECRET,
      user_id: STUDENT,
      device_status: "revoked",
      profile_status: "active",
    });
    const res = await t.invoke(
      options,
      handler,
      scanReq(scanner, backup(buildBackupCode(MEMBER, SECRET, Date.now()))),
    );
    assertEquals(res.error?.code, "device_revoked");
    assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
  },
);

Deno.test("scan: same Idempotency-Key replays from the session without storing student data", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const token = idToken();
  const first = await t.invoke(options, handler, scanReq(scanner, qr(token), key));
  assertEquals(first.status, 200);

  const stored = JSON.stringify([...t.db.idempotency.values()]);
  assert(!stored.includes(FIRST_NAME), "the idempotency store must not hold the student badge");
  assert(stored.includes(SESSION));

  const second = await t.invoke(options, handler, scanReq(scanner, qr(token), key));
  assertEquals(second.status, 200);
  assertEquals(second.meta?.replayed, true);
  const data = second.data as Record<string, unknown>;
  assertEquals(data["session_id"], SESSION);
  assertEquals(data["student"], BADGE);
  assertEquals(data["token_type"], "I");
  assertEquals(data["max_stamps_per_scan"], 3);
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 1);
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 1);
  assertEquals(t.db.rpcCalls("svc_scan_session_replay")[0]?.args, {
    p_session: SESSION,
    p_scanner: scanner.id,
  });
  // The scanner is re-checked on every replay.
  assertEquals(t.db.rpcCalls("svc_assert_scanner").length, 2);
});

Deno.test("scan: a replay after the session has expired is session_expired (SQL decides)", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const token = idToken();
  // An expiry already past on the Edge clock: the Edge does not refuse on its own clock.
  const past = new Date(Date.now() - 1000).toISOString();
  t.db.onRpc("svc_open_scan_session", () => ({
    session_id: SESSION,
    student: BADGE,
    options: OPTIONS,
    expires_at: past,
  }));
  assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(token), key))).status, 200);
  t.db.onRpc("svc_scan_session_replay", () => {
    throw sqlError("session_expired");
  });
  const res = await t.invoke(options, handler, scanReq(scanner, qr(token), key));
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "session_expired");
  assertEquals(t.db.rpcCalls("svc_scan_session_replay").length, 1);
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 1);
});

Deno.test(
  "scan: an overlapping same-key duplicate never runs (no qr_replayed shadowing the session)",
  async () => {
    using t = harness();
    const { scanner } = setUp(t);
    const key = crypto.randomUUID();
    const token = idToken();
    const gate = deferred();
    t.db.onRpc("svc_open_scan_session", async () => {
      await gate.promise;
      return { session_id: SESSION, student: BADGE, options: OPTIONS, expires_at: SQL_EXPIRES };
    });
    const first = t.invoke(options, handler, scanReq(scanner, qr(token), key));
    await until(() => t.db.rpcCalls("svc_open_scan_session").length === 1);
    const second = t.invoke(options, handler, scanReq(scanner, qr(token), key));
    await until(() => t.db.rpcCalls("svc_idempotency_claim").length >= 3);
    gate.resolve();
    const [a, b] = await Promise.all([first, second]);
    // Before claims, the duplicate's svc_consume_qr_token returned false and its stored
    // qr_replayed could shadow the session for 48 h.
    assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 1);
    assertEquals(a.status, 200);
    assertEquals(b.status, 200);
    assertEquals(b.meta?.replayed, true);
    assertEquals((b.data as Record<string, unknown>)["session_id"], SESSION);
    const later = await t.invoke(options, handler, scanReq(scanner, qr(token), key));
    assertEquals(later.status, 200);
    assertEquals((later.data as Record<string, unknown>)["session_id"], SESSION);
  },
);

Deno.test("scan: a same-key replay is not counted against the scanner's rate limit", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const token = idToken();
  assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(token), key))).status, 200);
  for (let i = 0; i < 3; i++) {
    assertEquals((await t.invoke(options, handler, scanReq(scanner, qr(token), key))).meta?.replayed, true);
  }
  assertEquals([...t.db.rateLimitHits.values()], [1]);
});

Deno.test("scan: a stored refusal is replayed for the same key", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const forged = idToken({ secret: OTHER_SECRET });
  assertEquals(
    (await t.invoke(options, handler, scanReq(scanner, qr(forged), key))).error?.code,
    "qr_invalid",
  );
  const again = await t.invoke(options, handler, scanReq(scanner, qr(forged), key));
  assertEquals(again.error?.code, "qr_invalid");
  assertEquals(t.db.rpcCalls("svc_device_secret_status").length, 1);
});

Deno.test("scan: auth, key, validation and the per-scanner rate limit", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  assertEquals((await t.invoke(options, handler, scanReq(null, qr(idToken())))).status, 401);
  const badKey = await t.invoke(options, handler, scanReq(scanner, qr(idToken()), "short"));
  assertEquals(badKey.status, 400);
  assertEquals(badKey.error?.code, "idempotency_key_required");
  assertEquals(t.db.rpcCalls("svc_consume_qr_token").length, 0);
  const tooLong = await t.invoke(options, handler, scanReq(scanner, qr("S".repeat(201))));
  assertEquals(tooLong.error?.code, "validation_failed");
  const badKind = await t.invoke(options, handler, scanReq(scanner, { kind: "nfc" }));
  assertEquals(badKind.error?.code, "validation_failed");

  t.db.rateLimitHits.clear();
  for (let i = 0; i < 60; i++) await t.invoke(options, handler, scanReq(scanner, qr("bad")));
  const limited = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
  assertEquals(limited.status, 429);
  assertEquals(limited.error?.code, "rate_limited");
});

Deno.test("scan: svc_open_scan_session refusals pass through", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  t.db.onRpc("svc_open_scan_session", () => {
    throw sqlError("account_inactive");
  });
  const res = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
  assertEquals(res.error?.code, "account_inactive");
});

Deno.test("scan: Idempotency-Key is optional (Part 1 §6.3); with none, nothing is stored", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const token = idToken();
  const res = await t.invoke(options, handler, scanReq(scanner, qr(token), null));
  assertEquals(res.status, 200);
  assertEquals((res.data as Record<string, unknown>)["student"] !== undefined, true);
  assertEquals(res.meta?.replayed ?? false, false);
  assertEquals(t.db.idempotency.size, 0);
  assertEquals(t.db.rpcCalls("svc_idempotency_get").length, 0);
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 1);
  // A retry without a key is a new scan of a used code.
  t.db.onRpc("svc_consume_qr_token", false);
  const retry = await t.invoke(options, handler, scanReq(scanner, qr(token), null));
  assertEquals(retry.error?.code, "qr_replayed");
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 1);
});

Deno.test("scan: a first scan and its replay both return the session row's expires_at", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  const key = crypto.randomUUID();
  const token = idToken();
  const first = await t.invoke(options, handler, scanReq(scanner, qr(token), key));
  assertEquals(first.status, 200);
  assertEquals((first.data as Record<string, unknown>)["expires_at"], toUtcZ(SQL_EXPIRES));
  const stored = JSON.stringify([...t.db.idempotency.values()]);
  assert(stored.includes(toUtcZ(SQL_EXPIRES)), "the stored record keeps SQL's expiry, normalised to Z");
  const second = await t.invoke(options, handler, scanReq(scanner, qr(token), key));
  assertEquals(second.meta?.replayed, true);
  assertEquals((second.data as Record<string, unknown>)["expires_at"], toUtcZ(SQL_EXPIRES));
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 1);
});

Deno.test("scan: an svc_open_scan_session result without expires_at is a 500", async () => {
  using t = harness();
  const { scanner } = setUp(t);
  t.db.onRpc("svc_open_scan_session", () => ({ session_id: SESSION, student: BADGE, options: OPTIONS }));
  const res = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
  assertEquals(res.status, 500);
  assertEquals(res.error?.code, "internal_error");
});

// ---------- BA-18 training mode (0022) ----------

const TRAINING_TOKEN = "STUCO-TRAINING-1"; // TRAINING_QR_TOKEN in @stuco/core/qr
const TRAINING_SESSION = "f2f2f2f2-3a3a-4b4b-8c5c-6d6d6d6d6d6d";
const PRACTICE_BADGE = { first_name: "Sam", tier: "verified_student", university: "STUCO training" };

function setUpTraining(t: TestHarness): World {
  const world = setUp(t);
  t.db.setTable("branches", [{ id: BRANCH, business: { stamps_per_scan_max: 4 } }]);
  const session = {
    session_id: TRAINING_SESSION,
    expires_at: SQL_EXPIRES,
    training: true,
    student: PRACTICE_BADGE,
    options: OPTIONS,
  };
  t.db.onRpc("svc_open_training_session", () => session);
  t.db.onRpc("svc_training_session_replay", () => ({ ...session, replayed: true }));
  return world;
}

Deno.test("scan: the test QR opens a training session without touching any student or device", async () => {
  using t = harness();
  const { scanner } = setUpTraining(t);

  const res = await t.invoke(options, handler, scanReq(scanner, qr(TRAINING_TOKEN), null));

  assertEquals(res.status, 200);
  assertEquals(res.data, {
    session_id: TRAINING_SESSION,
    expires_at: toUtcZ(SQL_EXPIRES),
    token_type: "I",
    student: PRACTICE_BADGE,
    options: OPTIONS,
    preselected_offer_id: null,
    max_stamps_per_scan: 4,
    training: true,
  });
  assertEquals(codeRpcs(t), ["svc_open_training_session"]);
  const call = t.db.rpcCalls("svc_open_training_session")[0];
  assertEquals(call?.role, "service");
  assertEquals(call?.args, { p_scanner: scanner.id, p_branch: BRANCH });
  assertEquals(t.db.rateLimitHits.get(`scan:scanner:${scanner.id}`), 1);
  assertEquals(res.logLine?.["entity_id"], TRAINING_SESSION);
  assertEquals(t.db.broadcastRequests, []);
  assertEquals(t.db.unhandledRpcs, []);
});

Deno.test("scan: a real QR still takes the normal path and says training: false", async () => {
  using t = harness();
  const { scanner } = setUpTraining(t);
  const res = await t.invoke(options, handler, scanReq(scanner, qr(idToken())));
  assertEquals(res.status, 200);
  assertEquals((res.data as Record<string, unknown>)["training"], false);
  assertEquals(t.db.rpcCalls("svc_open_training_session"), []);
  assertEquals(t.db.rpcCalls("svc_open_scan_session").length, 1);
});

Deno.test("scan: a training scan with a key replays through svc_training_session_replay", async () => {
  using t = harness();
  const { scanner } = setUpTraining(t);
  const key = crypto.randomUUID();
  const first = await t.invoke(options, handler, scanReq(scanner, qr(TRAINING_TOKEN), key));
  const second = await t.invoke(options, handler, scanReq(scanner, qr(TRAINING_TOKEN), key));
  assertEquals(first.status, 200);
  assertEquals(second.status, 200);
  assertEquals(second.meta?.replayed, true);
  assertEquals(second.data, first.data);
  assertEquals(t.db.rpcCalls("svc_open_training_session").length, 1);
  assertEquals(t.db.rpcCalls("svc_training_session_replay")[0]?.args, {
    p_session: TRAINING_SESSION,
    p_scanner: scanner.id,
  });
  const stored = [...t.db.idempotency.values()][0];
  assertEquals(stored?.response, {
    data: {
      session_id: TRAINING_SESSION,
      expires_at: toUtcZ(SQL_EXPIRES),
      token_type: "I",
      preselected_offer_id: null,
      training: true,
    },
  });
  assertEquals(t.db.rateLimitHits.get(`scan:scanner:${scanner.id}`), 1);
});

Deno.test(
  "scan: training scanner refusals from SQL pass through (counted against the scan limit)",
  async () => {
    using t = harness();
    const { scanner } = setUpTraining(t);
    for (const [code, status] of [
      ["device_not_linked", 403],
      ["not_allowed", 403],
      ["not_at_branch", 422],
    ] as const) {
      t.db.onRpc("svc_open_training_session", () => {
        throw sqlError(code);
      });
      const res = await t.invoke(options, handler, scanReq(scanner, qr(TRAINING_TOKEN), null));
      assertEquals(res.status, status, code);
      assertEquals(res.error?.code, code);
    }
    assertEquals(t.db.rateLimitHits.get(`scan:scanner:${scanner.id}`), 3);
    assertEquals(t.db.rpcCalls("svc_assert_scanner"), []);
  },
);

Deno.test("scan: training is rate limited with the shared scan counter", async () => {
  using t = harness();
  const { scanner } = setUpTraining(t);
  t.db.rateLimitHits.set(`scan:scanner:${scanner.id}`, 60);
  const res = await t.invoke(options, handler, scanReq(scanner, qr(TRAINING_TOKEN), null));
  assertEquals(res.status, 429);
  assertEquals(t.db.rpcCalls("svc_open_training_session"), []);
});

Deno.test("scan: a training result without training: true is a 500", async () => {
  using t = harness();
  const { scanner } = setUpTraining(t);
  t.db.onRpc("svc_open_training_session", () => ({
    session_id: TRAINING_SESSION,
    expires_at: SQL_EXPIRES,
    student: PRACTICE_BADGE,
    options: OPTIONS,
  }));
  const res = await t.invoke(options, handler, scanReq(scanner, qr(TRAINING_TOKEN), null));
  assertEquals(res.status, 500);
});
