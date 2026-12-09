// Tests for _shared/staff-devices.ts (staff device clean-up shared by business-close and
// branch-set-status; ADR-007, ruling R21). The Auth admin API is served by a fetch wrapper.

import { assert, assertEquals } from "@std/assert";
import { cleanUpStaffDeviceUsers, deleteStaffAuthUser } from "./staff-devices.ts";
import { ApiError } from "./errors.ts";
import { createTestHarness, jsonResponse, TEST_SUPABASE_URL } from "./testing/mod.ts";

const ANON = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const HUMAN = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GONE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function installAuthAdmin(): { requests: string[]; failWith: number | null } {
  const state = { requests: [] as string[], failWith: null as number | null };
  const users = new Map([
    [ANON, true],
    [HUMAN, false],
  ]);
  const inner = globalThis.fetch;
  const prefix = `${TEST_SUPABASE_URL}/auth/v1/admin/users/`;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (!req.url.startsWith(prefix)) return inner(input, init);
    const id = req.url.slice(prefix.length).split("?")[0] ?? "";
    state.requests.push(`${req.method} ${id}`);
    if (state.failWith !== null) return Promise.resolve(jsonResponse(state.failWith, { msg: "test" }));
    const anonymous = users.get(id);
    if (anonymous === undefined)
      return Promise.resolve(jsonResponse(404, { code: 404, msg: "User not found" }));
    if (req.method === "DELETE") return Promise.resolve(jsonResponse(200, {}));
    return Promise.resolve(
      jsonResponse(200, {
        id,
        aud: "authenticated",
        role: "authenticated",
        is_anonymous: anonymous,
        app_metadata: {},
        user_metadata: {},
        created_at: new Date(0).toISOString(),
      }),
    );
  };
  return state;
}

Deno.test("staff-devices: sign out in SQL, then delete the auth user", async () => {
  using t = createTestHarness();
  const auth = installAuthAdmin();
  t.db.onRpc("svc_sign_out_all", { sessions_revoked: 1, refresh_tokens_revoked: 2 });
  const failures = await cleanUpStaffDeviceUsers(t.context(), [ANON]);
  assertEquals(failures, []);
  assertEquals(t.db.rpcCalls("svc_sign_out_all")[0]?.args, { p_user: ANON });
  assertEquals(t.db.rpcCalls("svc_sign_out_all")[0]?.role, "service");
  assertEquals(
    auth.requests.filter((r) => r.startsWith("DELETE")),
    [`DELETE ${ANON}`],
  );
});

Deno.test(
  "staff-devices: anonymousOnly leaves a non-anonymous user alone; a gone user counts as done",
  async () => {
    using t = createTestHarness();
    const auth = installAuthAdmin();
    assertEquals(await deleteStaffAuthUser(t.context(), HUMAN, { anonymousOnly: true }), false);
    assertEquals(await deleteStaffAuthUser(t.context(), GONE, { anonymousOnly: true }), true);
    assertEquals(await deleteStaffAuthUser(t.context(), GONE), true);
    assertEquals(await deleteStaffAuthUser(t.context(), ANON, { anonymousOnly: true }), true);
    // The non-anonymous user is never deleted.
    assertEquals(auth.requests.includes(`DELETE ${HUMAN}`), false);
    assert(auth.requests.includes(`DELETE ${ANON}`));
  },
);

Deno.test(
  "staff-devices: failures are collected (503 dependency_unavailable), every user is attempted",
  async () => {
    using t = createTestHarness();
    const auth = installAuthAdmin();
    auth.failWith = 500;
    let signOuts = 0;
    t.db.onRpc("svc_sign_out_all", () => {
      signOuts += 1;
      return { sessions_revoked: 0, refresh_tokens_revoked: 0 };
    });
    const failures = await cleanUpStaffDeviceUsers(t.context(), [ANON, HUMAN], { anonymousOnly: true });
    assertEquals(signOuts, 2);
    assertEquals(failures.length, 2);
    assert(failures.every((f) => f instanceof ApiError && f.code === "dependency_unavailable"));
  },
);

Deno.test("staff-devices: a bad svc_sign_out_all shape is an internal_error failure", async () => {
  using t = createTestHarness();
  installAuthAdmin();
  t.db.onRpc("svc_sign_out_all", { nope: true });
  const failures = await cleanUpStaffDeviceUsers(t.context(), [ANON]);
  assertEquals(failures.length, 1);
  assert(failures[0] instanceof ApiError && failures[0].code === "internal_error");
});
