// Proves the architectural guardrails in eslint.config.mjs actually fire. Each case lints a
// snippet as if it lived at a given repo path (the config's globs are root-relative).
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// Assembled at run time so this test file does not trip the rule it is testing.
const PUSH_URL = ["https://exp.host", "--", "api", "v2", "push", "send"].join("/");
const RESEND_URL = `https://${["api", "resend", "com"].join(".")}/emails`;
const SECRET_KEY_NAME = ["SUPABASE", "SECRET", "KEY"].join("_");
const SECRET_KEY_PREFIX = ["sb", "secret", ""].join("_");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const eslint = new ESLint({ cwd: repoRoot, overrideConfigFile: path.join(repoRoot, "eslint.config.mjs") });

async function ruleIds(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, filePath) });
  return (result?.messages ?? []).map((m) => m.ruleId ?? `fatal:${m.message}`);
}

describe("guardrail 1: packages/core stays runtime-agnostic", () => {
  const file = "packages/core/src/example.ts";
  it.each([
    ['import React from "react";', "react"],
    ['import { View } from "react-native";', "react-native"],
    ['import Link from "next/link";', "next"],
    ['import { createClient } from "@supabase/supabase-js";', "supabase"],
    ['import * as SecureStore from "expo-secure-store";', "expo"],
    ['import { createHmac } from "node:crypto";', "node: built-in"],
    ['import { createHmac } from "crypto";', "bare node built-in"],
  ])("rejects %s (%s)", async (code) => {
    expect(await ruleIds(`${code}\nexport {};`, file)).toContain("no-restricted-imports");
  });

  it("rejects Buffer and process globals", async () => {
    const ids = await ruleIds("export const a = Buffer.from('x'); export const b = process.env.X;", file);
    expect(ids.filter((id) => id === "no-restricted-globals")).toHaveLength(2);
  });

  it("allows zod and relative .ts imports", async () => {
    expect(
      await ruleIds(
        'import { z } from "zod";\nimport { a } from "./a.ts";\nexport const s = z.string(); export { a };',
        file,
      ),
    ).toEqual([]);
  });

  it("does not apply to core tests (node:crypto is the reference implementation there)", async () => {
    expect(
      await ruleIds(
        'import { createHmac } from "node:crypto";\nexport { createHmac };',
        "packages/core/test/hmac.test.ts",
      ),
    ).toEqual([]);
  });
});

describe("guardrail 2: Resend and Expo Push only from supabase/functions/notify", () => {
  it.each([
    ["apps/web/app/page.tsx", 'import { Resend } from "resend";'],
    ["packages/api/edge/x.ts", 'import { Expo } from "expo-server-sdk";'],
    ["supabase/functions/redeem-swipe/index.ts", 'import { Resend } from "npm:resend@4";'],
    ["packages/core/src/x.ts", 'import { Resend } from "resend";'],
    ["supabase/functions/redeem/index.ts", 'import { Resend } from "https://esm.sh/resend@4";'],
    ["supabase/functions/redeem/index.ts", 'import { Resend } from "resend/build";'],
    ["supabase/functions/redeem/index.ts", 'import { Expo } from "https://esm.sh/expo-server-sdk@3";'],
    ["supabase/functions/redeem/index.ts", 'import { Expo } from "npm:expo-server-sdk@3";'],
    ["supabase/functions/redeem/index.ts", 'import { render } from "npm:@react-email/render";'],
    ["apps/web/lib/mail.mts", 'import { Resend } from "resend";'],
  ])("rejects messaging SDK import in %s: %s", async (file, code) => {
    expect(await ruleIds(`${code}\nexport {};`, file)).toContain("no-restricted-imports");
  });

  it.each([
    'export const m = await import("npm:resend@4");',
    'export const m = await import("https://esm.sh/resend@4");',
    "export const m = await import(`npm:expo-server-sdk@3`);",
    `export const r = fetch("${RESEND_URL}", { method: "POST" });`,
    `export const r = fetch(\`${RESEND_URL}\`);`,
  ])("rejects %s outside notify", async (code) => {
    expect(await ruleIds(code, "supabase/functions/redeem/index.ts")).toContain("no-restricted-syntax");
  });

  it("does not flag unrelated names that merely contain a messaging package name", async () => {
    const code =
      'import { a } from "./resend-helper.ts";\nimport { b } from "npm:expo-server-sdk-mock@1";\nexport { a, b };';
    expect(await ruleIds(code, "supabase/functions/redeem/index.ts")).toEqual([]);
  });

  it("rejects a direct Expo Push URL outside notify", async () => {
    const code = `export const u = "${PUSH_URL}";`;
    expect(await ruleIds(code, "supabase/functions/scan/index.ts")).toContain("no-restricted-syntax");
  });

  it("allows both inside supabase/functions/notify", async () => {
    const code = `import { Resend } from "npm:resend@4";\nexport const r = Resend;\nexport const u = "${PUSH_URL}";\nexport const e = "${RESEND_URL}";\nexport const m = await import("npm:expo-server-sdk@3");`;
    expect(await ruleIds(code, "supabase/functions/notify/index.ts")).toEqual([]);
  });
});

describe("remote URL imports are banned (deno.json and deno.lock pin every dependency)", () => {
  it.each([
    "supabase/functions/redeem/index.ts",
    "supabase/functions/notify/index.ts",
    "packages/core/src/x.ts",
  ])("rejects a static URL import in %s", async (file) => {
    const code = 'import { z } from "https://esm.sh/zod@4";\nexport { z };';
    expect(await ruleIds(code, file)).toContain("no-restricted-imports");
  });

  it.each(["supabase/functions/redeem/index.ts", "supabase/functions/notify/index.ts"])(
    "rejects a dynamic URL import in %s",
    async (file) => {
      const code = 'export const z = await import("https://esm.sh/zod@4");';
      expect(await ruleIds(code, file)).toContain("no-restricted-syntax");
    },
  );

  it("allows npm: and import-map specifiers in Edge Functions", async () => {
    const code =
      'import { z } from "zod";\nimport { createClient } from "npm:@supabase/supabase-js@2";\nexport { z, createClient };';
    expect(await ruleIds(code, "supabase/functions/redeem/index.ts")).toEqual([]);
  });
});

describe("guardrail 3: no service-role key under apps/", () => {
  it.each([
    ["apps/web/lib/admin.ts", "export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;"],
    ["apps/student/lib/x.ts", 'export const role = "service_role";'],
    ["apps/business/lib/x.ts", "export const role = `${'x'}service_role`;"],
    ["apps/web/lib/y.ts", "const serviceRoleKey = 'x'; export { serviceRoleKey };"],
    ["apps/web/app/x.tsx", `export const k = process.env.${SECRET_KEY_NAME};`],
    ["apps/student/app/x.tsx", `export const k = "${SECRET_KEY_PREFIX}abc";`],
    ["apps/web/next.config.mts", "export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;"],
    ["apps/web/x.cts", "export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;"],
    ["apps/web/lib/z.ts", 'export const k = process.env["SUPABASE_SERVICE_" + "ROLE_KEY"];'],
  ])("rejects in %s: %s", async (file, code) => {
    expect(await ruleIds(code, file)).toContain("no-restricted-syntax");
  });

  it("allows publishable keys read statically in apps", async () => {
    expect(
      await ruleIds(
        "export const k = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;",
        "apps/student/lib/supabase.ts",
      ),
    ).toEqual([]);
  });

  it("allows the service role inside Edge Functions", async () => {
    expect(
      await ruleIds(
        'export const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");',
        "supabase/functions/_shared/auth.ts",
      ),
    ).toEqual([]);
  });
});

describe("Edge Functions log only through _shared/logger.ts", () => {
  it.each([
    "supabase/functions/redeem-swipe/index.ts",
    "supabase/functions/_shared/auth.ts",
    "supabase/functions/notify/index.ts",
  ])("rejects console in %s", async (file) => {
    const ids = await ruleIds('console.log("x"); console.error("y");\nexport {};', file);
    expect(ids.filter((id) => id === "no-console")).toHaveLength(2);
  });

  it.each(["supabase/functions/_shared/logger.ts", "supabase/functions/_shared/testing/logs.ts"])(
    "allows console in %s",
    async (file) => {
      expect(await ruleIds('console.log("x");\nexport {};', file)).toEqual([]);
    },
  );
});

describe("PostHog person deletion only from cron-dispatch", () => {
  const code =
    'import { deletePosthogPerson } from "../_shared/posthog.ts";\nexport { deletePosthogPerson };';

  it.each(["supabase/functions/account-delete/index.ts", "supabase/functions/notify/index.ts"])(
    "rejects importing _shared/posthog.ts in %s",
    async (file) => {
      expect(await ruleIds(code, file)).toContain("no-restricted-imports");
    },
  );

  it("allows it in cron-dispatch", async () => {
    expect(await ruleIds(code, "supabase/functions/cron-dispatch/jobs.ts")).toEqual([]);
  });

  it("keeps Resend banned in cron-dispatch", async () => {
    expect(
      await ruleIds(
        'import { Resend } from "npm:resend@4";\nexport { Resend };',
        "supabase/functions/cron-dispatch/x.ts",
      ),
    ).toContain("no-restricted-imports");
  });
});
