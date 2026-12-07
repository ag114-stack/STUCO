// Test helper: reads the SQL migrations so the TypeScript mirrors are checked against them.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const MIGRATIONS_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../supabase/migrations",
);

/** Contents of one migration, e.g. `readMigration("0001_extensions_enums.sql")`. */
export function readMigration(file: string): string {
  return readFileSync(join(MIGRATIONS_DIR, file), "utf8");
}

/** Every migration in apply order, as `[file, sql]` pairs. */
export function allMigrations(): Array<[string, string]> {
  return readdirSync(MIGRATIONS_DIR)
    .filter((file) => /^\d{4}_.*\.sql$/.test(file))
    .sort()
    .map((file) => [file, readMigration(file)]);
}

/** Removes `-- …` line comments (enough for our migrations: no `--` inside string literals we parse). */
export function stripLineComments(sql: string): string {
  return sql.replace(/--.*$/gm, "");
}

/** Single-quoted literals in order (handles '' escapes). */
export function quotedLiterals(sql: string): string[] {
  return [...sql.matchAll(/'((?:[^']|'')*)'/g)].map((m) => (m[1] ?? "").replace(/''/g, "'"));
}
