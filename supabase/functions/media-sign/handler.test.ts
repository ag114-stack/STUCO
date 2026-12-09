// Tests for `media-sign` (API Part 2 §9.9; integration design §9.1.2). Cloudinary signing is
// local (no network); Supabase Storage's signed upload endpoint is intercepted below.

import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  createTestHarness,
  jsonResponse,
  sqlError,
  TEST_SUPABASE_URL,
  type TestHarness,
} from "../_shared/testing/mod.ts";
import { buildUploadTicket, signaturePayload, signUpload } from "../_shared/cloudinary.ts";
import { handler, options } from "./handler.ts";

const CLOUD = {
  CLOUDINARY_CLOUD_NAME: "stuco-test",
  CLOUDINARY_API_KEY: "123456789012345",
  CLOUDINARY_API_SECRET: "test-cloudinary-secret-0123",
};
const BIZ = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

interface StorageCall {
  readonly method: string;
  readonly path: string;
}

/**
 * Routes Supabase Storage requests (which the fake does not serve) to `reply`, in front of the
 * harness's fetch stub. Restored by `using`.
 */
function interceptStorage(reply: (path: string) => Response | Promise<Response>) {
  const inner = globalThis.fetch;
  const calls: StorageCall[] = [];
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === new URL(TEST_SUPABASE_URL).origin && url.pathname.startsWith("/storage/v1/")) {
      calls.push({ method: req.method, path: url.pathname });
      return await reply(url.pathname);
    }
    return inner(input, init);
  };
  const restore = () => {
    globalThis.fetch = inner;
  };
  return { calls, restore, [Symbol.dispose]: restore };
}

function access(t: TestHarness, result: unknown) {
  t.db.onRpc("svc_media_access", result);
}

const member = { allowed: true, via: "member", business_id: BIZ };

// ---------- Signing ----------

Deno.test("media-sign: Cloudinary signature known-answer vectors", async () => {
  // Cloudinary's documented example ("Generating authentication signatures").
  assertEquals(
    await signUpload(
      { timestamp: 1315060510, public_id: "sample_image", eager: "w_400,h_300,c_pad|w_260,h_200,c_crop" },
      "abcd",
    ),
    "bfd09f95f331f558cbd1320e67aa8d488770583e",
  );
  // A ticket with a fixed clock and public id.
  const ticket = await buildUploadTicket({
    config: { cloudName: "stuco-test", apiKey: "123456789012345", apiSecret: "test-cloudinary-secret-0123" },
    target: "business_logo",
    entityId: BIZ,
    env: "staging",
    nowMs: 1_765_000_000_500,
    publicId: "abcdefghijklmnopqrst",
  });
  assertEquals(ticket, {
    provider: "cloudinary",
    upload_url: "https://api.cloudinary.com/v1_1/stuco-test/image/upload",
    api_key: "123456789012345",
    timestamp: 1_765_000_000,
    signature: "ae05711b4a0b1f385236889c9deb59404bb796df",
    folder: `stuco/staging/business/${BIZ}`,
    upload_preset: "logo_1x1",
    public_id: "abcdefghijklmnopqrst",
  });
  assertEquals(signaturePayload({ b: 2, a: "x" }), "a=x&b=2");
});

Deno.test(
  "media-sign: owner business logo → server-fixed Cloudinary ticket; extra keys ignored",
  async () => {
    using t = createTestHarness({ env: CLOUD });
    access(t, member);
    const owner = t.db.addUser({ claim: { roles: ["business_user"] } });
    const res = await t.invoke(options, handler, {
      body: {
        target: "business_logo",
        entity_id: BIZ,
        folder: "elsewhere",
        public_id: "mine",
        upload_preset: "unsigned",
      },
      user: owner,
      client: "business-ios/1.0.0",
      idempotencyKey: null,
    });
    assertEquals(res.status, 200);
    const data = res.data as Record<string, unknown>;
    assertEquals(data["provider"], "cloudinary");
    assertEquals(data["folder"], `stuco/staging/business/${BIZ}`);
    assertEquals(data["upload_preset"], "logo_1x1");
    assertMatch(String(data["public_id"]), /^[a-z2-7]{20}$/);
    assertEquals(data["api_key"], CLOUD.CLOUDINARY_API_KEY);
    assertEquals(data["upload_url"], "https://api.cloudinary.com/v1_1/stuco-test/image/upload");
    // The signature verifies over exactly the server's parameters.
    assertEquals(
      data["signature"],
      await signUpload(
        {
          folder: String(data["folder"]),
          public_id: String(data["public_id"]),
          timestamp: Number(data["timestamp"]),
          upload_preset: "logo_1x1",
        },
        CLOUD.CLOUDINARY_API_SECRET,
      ),
    );
    assert(!JSON.stringify(res.body).includes(CLOUD.CLOUDINARY_API_SECRET));
    const call = t.db.rpcCalls("svc_media_access")[0];
    assertEquals(call?.role, "service");
    assertEquals(call?.args, { p_actor: owner.id, p_target: "business_logo", p_entity: BIZ });
    assertEquals(res.logLine?.["entity_id"], BIZ);
    t.logs.assertNotContains(String(data["signature"]), CLOUD.CLOUDINARY_API_SECRET);
    // No Cloudinary network call: signing is local.
    assertEquals(t.net.callsTo("cloudinary.com").length, 0);
  },
);

Deno.test("media-sign: presets and folders by target", async () => {
  for (const [target, preset, kind] of [
    ["business_banner", "banner_16x9", "business"],
    ["branch_banner", "banner_16x9", "branch"],
    ["offer_image", "offer_16x9", "offer"],
  ] as const) {
    using t = createTestHarness({ env: CLOUD });
    access(t, member);
    const user = t.db.addUser();
    const res = await t.invoke(options, handler, {
      body: { target, entity_id: OTHER },
      user,
      idempotencyKey: null,
    });
    assertEquals(res.status, 200, target);
    const data = res.data as Record<string, unknown>;
    assertEquals(data["upload_preset"], preset);
    assertEquals(data["folder"], `stuco/staging/${kind}/${OTHER}`);
  }
});

// ---------- Authorisation ----------

Deno.test("media-sign: 401 without a session; 403 for anonymous sessions, before any RPC", async () => {
  using t = createTestHarness({ env: CLOUD });
  access(t, member);
  const none = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ },
    idempotencyKey: null,
  });
  assertEquals(none.status, 401);
  const anon = t.db.addUser({ isAnonymous: true });
  const res = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ },
    user: anon,
    idempotencyKey: null,
  });
  assertEquals(res.status, 403);
  assertEquals(res.error?.code, "forbidden");
  assertEquals(t.db.rpcCalls("svc_media_access").length, 0);
});

Deno.test(
  "media-sign: svc_media_access refusal (manager on a logo, staff device) → 403 forbidden",
  async () => {
    using t = createTestHarness({ env: CLOUD });
    access(t, { allowed: false, via: null, business_id: null });
    const device = t.db.addUser({ claim: { roles: ["staff_device"] } });
    const res = await t.invoke(options, handler, {
      body: { target: "branch_banner", entity_id: BIZ },
      user: device,
      client: "business-ios/1.0.0",
      idempotencyKey: null,
    });
    assertEquals(res.status, 403);
    assertEquals(res.error?.code, "forbidden");
  },
);

Deno.test("media-sign: admin path needs aal2 super_admin/moderator", async () => {
  using t = createTestHarness({ env: CLOUD });
  access(t, { allowed: true, via: "admin", business_id: BIZ });
  const aal1 = t.db.addUser({ adminRole: "moderator", aal: "aal1" });
  const refused = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ },
    user: aal1,
    client: "web/2026.12.1",
    idempotencyKey: null,
  });
  assertEquals(refused.status, 403);
  assertEquals(refused.error?.code, "mfa_required");

  const aal2 = t.db.addUser({ adminRole: "moderator", aal: "aal2" });
  const res = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ },
    user: aal2,
    client: "web/2026.12.1",
    idempotencyKey: null,
  });
  assertEquals(res.status, 200);
  assertEquals((res.data as Record<string, unknown>)["provider"], "cloudinary");

  // A support admin is not in the role list (svc_media_access would not say "admin" for one,
  // but the Edge check stands on its own).
  const support = t.db.addUser({ adminRole: "support", aal: "aal2" });
  const wrongRole = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ },
    user: support,
    client: "web/2026.12.1",
    idempotencyKey: null,
  });
  assertEquals(wrongRole.status, 403);
  assertEquals(wrongRole.error?.code, "forbidden");
});

Deno.test("media-sign: SQL validation_failed is passed on", async () => {
  using t = createTestHarness({ env: CLOUD });
  t.db.onRpc("svc_media_access", () => {
    throw sqlError("validation_failed");
  });
  const user = t.db.addUser();
  const res = await t.invoke(options, handler, {
    body: { target: "offer_image", entity_id: BIZ },
    user,
    idempotencyKey: null,
  });
  assertEquals(res.status, 422);
  assertEquals(res.error?.code, "validation_failed");
});

// ---------- Case photos (Supabase Storage) ----------

Deno.test("media-sign: case_photo → signed upload URL in the caller's own folder", async () => {
  using t = createTestHarness({ env: CLOUD });
  access(t, { allowed: true, via: "student", business_id: BIZ });
  using storage = interceptStorage((path) =>
    jsonResponse(200, {
      url: `/object/upload/sign${path.replace("/storage/v1/object/upload/sign", "")}?token=tok-123`,
    }),
  );
  const user = t.db.addUser({ claim: { roles: ["student"] } });
  const res = await t.invoke(options, handler, {
    body: { target: "case_photo", entity_id: BIZ, content_type: "image/png" },
    user,
    idempotencyKey: null,
  });
  assertEquals(res.status, 200);
  const data = res.data as Record<string, string>;
  assertEquals(data["provider"], "supabase");
  assertEquals(data["bucket"], "case-attachments");
  assertMatch(data["path"] ?? "", new RegExp(`^${user.id}/[0-9a-f-]{36}\\.png$`));
  assertEquals(data["token"], "tok-123");
  assert(
    data["signed_url"]?.startsWith(
      `${TEST_SUPABASE_URL}/storage/v1/object/upload/sign/case-attachments/${user.id}/`,
    ),
  );
  const expires = Date.parse(data["expires_at"] ?? "");
  assert(expires > Date.now() + 119 * 60 * 1000 && expires <= Date.now() + 120 * 60 * 1000);
  assertEquals(storage.calls.length, 1);
  assertEquals(storage.calls[0]?.method, "POST");
  assertEquals(storage.calls[0]?.path, `/storage/v1/object/upload/sign/case-attachments/${data["path"]}`);
  t.logs.assertNotContains("tok-123", data["path"] ?? "");
});

Deno.test("media-sign: case_photo defaults to jpg; works without Cloudinary config", async () => {
  using t = createTestHarness();
  access(t, { allowed: true, via: "student", business_id: BIZ });
  using _storage = interceptStorage(() =>
    jsonResponse(200, { url: "/object/upload/sign/case-attachments/x.jpg?token=t" }),
  );
  const user = t.db.addUser();
  const res = await t.invoke(options, handler, {
    body: { target: "case_photo", entity_id: BIZ },
    user,
    idempotencyKey: null,
  });
  assertEquals(res.status, 200);
  assertMatch((res.data as Record<string, string>)["path"] ?? "", /\.jpg$/);
});

Deno.test("media-sign: Storage failure (500 or unreachable) → 503 dependency_unavailable", async () => {
  for (const reply of [
    () => jsonResponse(500, { statusCode: "500", error: "boom", message: "boom" }),
    (): Response => {
      throw new TypeError("storage down");
    },
  ]) {
    using t = createTestHarness();
    access(t, { allowed: true, via: "student", business_id: BIZ });
    using _storage = interceptStorage(reply);
    const user = t.db.addUser();
    const res = await t.invoke(options, handler, {
      body: { target: "case_photo", entity_id: BIZ },
      user,
      idempotencyKey: null,
    });
    assertEquals(res.status, 503);
    assertEquals(res.error?.code, "dependency_unavailable");
  }
});

// ---------- Configuration, limits, validation ----------

Deno.test("media-sign: missing Cloudinary config → 503 dependency_unavailable", async () => {
  using t = createTestHarness({ env: { ...CLOUD, CLOUDINARY_API_SECRET: null } });
  access(t, member);
  const user = t.db.addUser();
  const res = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ },
    user,
    idempotencyKey: null,
  });
  assertEquals(res.status, 503);
  assertEquals(res.error?.code, "dependency_unavailable");
});

Deno.test("media-sign: the 61st call in an hour is 429, before any access check", async () => {
  using t = createTestHarness({ env: CLOUD });
  access(t, member);
  const user = t.db.addUser();
  for (let i = 0; i < 60; i++) {
    const res = await t.invoke(options, handler, {
      body: { target: "business_logo", entity_id: BIZ },
      user,
      idempotencyKey: null,
    });
    assertEquals(res.status, 200);
  }
  const res = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ },
    user,
    idempotencyKey: null,
  });
  assertEquals(res.status, 429);
  assertEquals(res.error?.code, "rate_limited");
  assertEquals(t.db.rpcCalls("svc_media_access").length, 60);
});

Deno.test("media-sign: 422 for bad target, entity or content type; 413 for a huge body", async () => {
  using t = createTestHarness({ env: CLOUD });
  access(t, member);
  const user = t.db.addUser();
  for (const body of [
    {},
    { target: "event_image", entity_id: BIZ },
    { target: "business_logo", entity_id: "nope" },
    { target: "case_photo", entity_id: BIZ, content_type: "image/gif" },
  ]) {
    const res = await t.invoke(options, handler, { body, user, idempotencyKey: null });
    assertEquals(res.status, 422, JSON.stringify(body));
    assertEquals(res.error?.code, "validation_failed");
  }
  const big = await t.invoke(options, handler, {
    body: { target: "business_logo", entity_id: BIZ, pad: "x".repeat(70 * 1024) },
    user,
    idempotencyKey: null,
  });
  assertEquals(big.status, 413);
  assertEquals(t.db.rpcCalls("svc_media_access").length, 0);
});
