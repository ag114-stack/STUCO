// The @stuco/core drift tests read migrations and spec docs from outside the package. Turbo
// hashes only a package's own files by default, so each of those paths must be listed in the
// task's `inputs` in turbo.json, or `pnpm test` replays a cached pass after the SQL or the
// spec changes.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

interface TurboTask {
  inputs?: string[];
  outputs?: string[];
}
const turbo = JSON.parse(readFileSync(path.join(repoRoot, "turbo.json"), "utf8")) as {
  tasks: Record<string, TurboTask>;
};

function testSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return testSources(full);
    return /\.ts$/.test(entry.name) ? [full] : [];
  });
}

/** Repo-relative `docs/…` and `supabase/…` paths named in a package's test sources. */
function externalPathsReadBy(pkg: string): string[] {
  const found = new Set<string>();
  for (const file of testSources(path.join(repoRoot, pkg, "test"))) {
    for (const match of readFileSync(file, "utf8").matchAll(/["'`/]((?:docs|supabase)\/[\w./-]+)/g)) {
      found.add(match[1]!.replace(/\/$/, ""));
    }
  }
  return [...found].sort();
}

/** Minimal glob matcher for turbo `$TURBO_ROOT$/…` inputs (`**` and `*` only). */
function covered(repoPath: string, inputs: readonly string[]): boolean {
  return inputs
    .filter((input) => input.startsWith("$TURBO_ROOT$/"))
    .map((input) => input.slice("$TURBO_ROOT$/".length))
    .some((glob) => {
      const source = glob
        .split("**")
        .map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
        .join(".*");
      const re = new RegExp(`^${source}$`);
      // A directory counts as covered when files inside it are.
      return re.test(repoPath) || re.test(`${repoPath}/x`);
    });
}

describe("turbo test inputs cover files read from outside the package", () => {
  const task = turbo.tasks["@stuco/core#test"];

  it("@stuco/core#test keeps the package defaults and the shared outputs", () => {
    expect(task?.inputs).toContain("$TURBO_DEFAULT$");
    expect(task?.outputs).toEqual(turbo.tasks.test?.outputs);
  });

  it("finds the drift-test sources it is meant to check", () => {
    const paths = externalPathsReadBy("packages/core");
    expect(paths).toContain("supabase/migrations");
    expect(paths).toContain("docs/api/edge-functions-part-1.md");
  });

  it.each(externalPathsReadBy("packages/core"))("%s is a @stuco/core#test input", (repoPath) => {
    expect(covered(repoPath, task?.inputs ?? [])).toBe(true);
  });

  it("@stuco/config#test is re-run when the core tests it scans change", () => {
    const inputs = turbo.tasks["@stuco/config#test"]?.inputs ?? [];
    expect(inputs).toContain("$TURBO_DEFAULT$");
    expect(covered("packages/core/test/domain/sql.ts", inputs)).toBe(true);
  });
});
