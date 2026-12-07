import { describe, expect, it } from "vitest";
import { PUBLIC_ENUMS, isEnumValue, type PublicEnumName } from "../../src/domain/enums.ts";
import { allMigrations, quotedLiterals, readMigration, stripLineComments } from "./sql.ts";

/** Parses `create type public.<name> as enum (...)` from SQL, in order. */
function parseEnums(sql: string): Array<[string, string[]]> {
  const clean = stripLineComments(sql);
  return [...clean.matchAll(/create\s+type\s+public\.(\w+)\s+as\s+enum\s*\(([\s\S]*?)\)\s*;/gi)].map((m) => [
    m[1] ?? "",
    quotedLiterals(m[2] ?? ""),
  ]);
}

describe("domain enums mirror supabase/migrations/0001_extensions_enums.sql", () => {
  const sqlEnums = parseEnums(readMigration("0001_extensions_enums.sql"));

  it("parses every enum from 0001", () => {
    // Guards the parser: 0001 declares 33 public enums today. Update with PUBLIC_ENUMS.
    expect(sqlEnums.length).toBe(33);
  });

  it("has exactly the same enum names, in declaration order", () => {
    expect(Object.keys(PUBLIC_ENUMS)).toEqual(sqlEnums.map(([name]) => name));
  });

  it.each(sqlEnums)("%s values match exactly", (name, values) => {
    expect([...PUBLIC_ENUMS[name as PublicEnumName]]).toEqual(values);
  });

  it("no later migration creates or alters a public enum without updating domain/enums.ts", () => {
    for (const [file, sql] of allMigrations()) {
      if (file.startsWith("0001_")) continue;
      const clean = stripLineComments(sql);
      expect(parseEnums(clean), `${file} creates a public enum`).toEqual([]);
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
  });
});
