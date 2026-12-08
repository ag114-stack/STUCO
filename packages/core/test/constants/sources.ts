/**
 * Test-only readers for the source files the constants catalogues are built from, so the
 * drift tests compare the TypeScript against the SQL and the API spec rather than against
 * a second hand-written list.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));
export const migrationsDir = `${repoRoot}supabase/migrations/`;

export function readRepoFile(path: string): string {
  return readFileSync(`${repoRoot}${path}`, "utf8");
}

export interface Migration {
  readonly file: string;
  readonly sql: string;
}

export function readMigrations(): Migration[] {
  return readdirSync(migrationsDir)
    .filter((file) => /^\d{4}_.+\.sql$/.test(file))
    .sort()
    .map((file) => ({ file, sql: readFileSync(`${migrationsDir}${file}`, "utf8") }));
}

/** Strips `-- …` line comments so commented-out SQL is not counted. */
function stripLineComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "");
}

/**
 * Every error code raised by SQL, with where it was found:
 * - `private.fail('code' …)` literals;
 * - `raise exception using message = 'code'` (population_locked, last_owner);
 * - `raise exception 'code' using errcode = …` (slug_reserved);
 * - string results of `private.offer_block_reason`, passed on via `private.fail(v_reason)`.
 */
export function sqlRaisedCodes(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (code: string, where: string): void => {
    found.set(code, [...(found.get(code) ?? []), where]);
  };
  const patterns = [
    /private\.fail\(\s*'([a-z0-9_]+)'/g,
    /raise\s+exception\s+using\s+message\s*=\s*'([a-z0-9_]+)'/g,
    /raise\s+exception\s+'([a-z0-9_]+)'\s+using\s+errcode/g,
  ];
  for (const { file, sql } of readMigrations()) {
    const body = stripLineComments(sql);
    for (const pattern of patterns) {
      for (const match of body.matchAll(pattern)) add(match[1] ?? "", file);
    }
    const blockStart = body.indexOf("function private.offer_block_reason(");
    if (blockStart !== -1) {
      const blockEnd = body.indexOf("end $$", blockStart);
      const block = body.slice(blockStart, blockEnd);
      for (const match of block.matchAll(/return\s+'([a-z0-9_]+)'/g)) {
        add(match[1] ?? "", `${file} offer_block_reason`);
      }
    }
  }
  return found;
}

export interface SeedSetting {
  readonly key: string;
  readonly value: unknown;
  readonly decision: string | null;
  readonly clientVisible: boolean;
  readonly description: string;
}

/**
 * Parses every `insert into public.settings` block in supabase/migrations (0019 seeds the
 * catalogue; later migrations such as 0021 add keys with the same row form).
 */
export function seededSettings(): SeedSetting[] {
  const row =
    /^\s*\('([^']+)',\s*'((?:[^']|'')*)',\s*(?:'([^']+)'|null),\s*(true|false),\s*'((?:[^']|'')*)'\)/gm;
  const blocks: string[] = [];
  for (const { sql } of readMigrations()) {
    let start = sql.indexOf("insert into public.settings");
    while (start !== -1) {
      const end = sql.indexOf("on conflict", start);
      blocks.push(sql.slice(start, end));
      start = sql.indexOf("insert into public.settings", end);
    }
  }
  return blocks
    .flatMap((block) => [...block.matchAll(row)])
    .map((m) => ({
      key: m[1] ?? "",
      value: JSON.parse((m[2] ?? "").replace(/''/g, "'")) as unknown,
      decision: m[3] ?? null,
      clientVisible: m[4] === "true",
      description: (m[5] ?? "").replace(/''/g, "'"),
    }));
}

export interface DocErrorRow {
  readonly section: string;
  readonly codes: readonly string[];
  /** HTTP cell as written, e.g. "422", "404 / 422", "(internal)". */
  readonly http: string;
  /** Remaining cells after code and HTTP. */
  readonly cells: readonly string[];
}

/** Rows of the API Part 1 §2 error tables (§2.1–2.9). */
export function partOneErrorRows(): DocErrorRow[] {
  const md = readRepoFile("docs/api/edge-functions-part-1.md");
  const section2 = md.slice(md.indexOf("## 2. Error code catalogue"), md.indexOf("## 3. Shared"));
  const rows: DocErrorRow[] = [];
  let section = "";
  for (const line of section2.split("\n")) {
    const heading = line.match(/^### (2\.\d)/);
    if (heading) section = heading[1] ?? "";
    if (!line.startsWith("| `")) continue;
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    const codes = [...(cells[0] ?? "").matchAll(/`([a-z0-9_]+)`/g)].map((m) => m[1] ?? "");
    rows.push({ section, codes, http: cells[1] ?? "", cells: cells.slice(2) });
  }
  return rows;
}

/** The quoted strings in a Markdown cell, e.g. `"All gone"` → ["All gone"]. */
export function quoted(cell: string): string[] {
  return [...cell.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
}
