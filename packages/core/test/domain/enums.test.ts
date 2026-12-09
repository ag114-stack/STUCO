import { describe, expect, it } from "vitest";
import { PUBLIC_ENUMS, isEnumValue, type PublicEnumName } from "../../src/domain/enums.ts";
import { allMigrations, quotedLiterals, stripLineComments } from "./sql.ts";

/** Parses `create type public.<name> as enum (...)` from SQL, in order. */
function parseEnums(sql: string): Array<[string, string[]]> {
  const clean = stripLineComments(sql);
  return [...clean.matchAll(/create\s+type\s+public\.(\w+)\s+as\s+enum\s*\(([\s\S]*?)\)\s*;/gi)].map((m) => [
    m[1] ?? "",
    quotedLiterals(m[2] ?? ""),
  ]);
}

/** Every public enum created by any migration, in apply order, with the creating file. */
function migrationEnums(): Array<{ file: string; name: string; values: string[] }> {
  return allMigrations().flatMap(([file, sql]) =>
    parseEnums(sql).map(([name, values]) => ({ file, name, values })),
  );
}

describe("domain enums mirror supabase/migrations (0001 plus later create type)", () => {
  const sqlEnums = migrationEnums();

  it("parses every public enum: 33 from 0001 and redemption_mode from 0022 (needs 0022)", () => {
    expect(sqlEnums.filter((e) => e.file.startsWith("0001_"))).toHaveLength(33);
    expect(sqlEnums.length).toBe(34);
  });

  it("lists 34 enums, redemption_mode last", () => {
    expect(Object.keys(PUBLIC_ENUMS)).toHaveLength(34);
    expect(Object.keys(PUBLIC_ENUMS).at(-1)).toBe("redemption_mode");
  });

  it("has exactly the same enum names, in declaration order (needs 0022)", () => {
    expect(Object.keys(PUBLIC_ENUMS)).toEqual(sqlEnums.map((e) => e.name));
  });

  it.each(sqlEnums.map((e): [string, string[]] => [e.name, e.values]))(
    "%s values match exactly",
    (name, values) => {
      expect([...PUBLIC_ENUMS[name as PublicEnumName]]).toEqual(values);
    },
  );

  it("puts enums created after 0001 at the end of PUBLIC_ENUMS, in migration order", () => {
    const later = sqlEnums.filter((e) => !e.file.startsWith("0001_")).map((e) => e.name);
    const keys = Object.keys(PUBLIC_ENUMS);
    expect(keys.slice(keys.length - later.length)).toEqual(later);
  });

  it("never alters a public enum (ALTER TYPE … ADD VALUE: SQLSTATE 55P04 risk and drift)", () => {
    for (const [file, sql] of allMigrations()) {
      const clean = stripLineComments(sql);
      expect(/alter\s+type\s+public\.\w+\s+(add|rename)\s+value/i.test(clean), `${file} alters an enum`).toBe(
        false,
      );
    }
  });
});

describe("isEnumValue", () => {
  it("accepts members and rejects everything else", () => {
    expect(isEnumValue("user_tier", "verified_student")).toBe(true);
    expect(isEnumValue("user_tier", "admin")).toBe(false);
    expect(isEnumValue("check_method", 1)).toBe(false);
    expect(isEnumValue("check_method", null)).toBe(false);
    expect(isEnumValue("redemption_mode", "both")).toBe(true);
    expect(isEnumValue("redemption_mode", "offer_scan")).toBe(false);
  });
});
