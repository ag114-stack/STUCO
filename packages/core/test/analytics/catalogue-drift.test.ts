// Drift guard: the catalogue must match docs/architecture/analytics-events.md §3.
// If this fails after a dictionary edit, update src/analytics/events.ts in the same PR (§1:
// "New events need a PR that updates this document and the typed catalogue").

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ANALYTICS_EVENTS, DISTANCE_BANDS, POSTHOG_BUILT_IN_EVENTS } from "../../src/analytics/index.ts";
import type { EventSpec } from "../../src/analytics/spec.ts";
import { parseDormant, parseSectionTables, splitRow } from "./doc-parser.ts";

const DOC = fileURLToPath(new URL("../../../../docs/architecture/analytics-events.md", import.meta.url));
const markdown = readFileSync(DOC, "utf8");
const parsed = parseSectionTables(markdown);
const custom = parsed.filter((e) => !e.name.startsWith("$"));
const catalogue = ANALYTICS_EVENTS as Record<string, EventSpec>;

describe("doc parser", () => {
  it("splits on pipes outside backticks only", () => {
    expect(splitRow("| `a` | `x:enum=b\\|c` | S |")).toEqual(["`a`", "`x:enum=b\\|c`", "S"]);
    expect(splitRow("| `a` | `x:enum=b|c` | S |")).toEqual(["`a`", "`x:enum=b|c`", "S"]);
  });

  it("finds 182 table names: 180 custom and 2 built-ins", () => {
    expect(parsed).toHaveLength(182);
    expect(parsed.filter((e) => e.name.startsWith("$")).map((e) => e.name)).toEqual(["$screen", "$pageview"]);
    expect(new Set(parsed.map((e) => e.name)).size).toBe(182);
  });
});

describe("catalogue matches the dictionary", () => {
  it("has exactly the §3.1–3.16 custom names plus the §3.17 dormant names", () => {
    const docNames = [...custom.map((e) => e.name), ...parseDormant(markdown).map((d) => d.name)].sort();
    expect(Object.keys(catalogue).sort()).toEqual(docNames);
  });

  it("matches section, source and *new* marker for every table event", () => {
    for (const e of custom) {
      const spec = catalogue[e.name];
      expect(spec, e.name).toBeDefined();
      expect({ section: spec?.section, src: spec?.src, isNew: spec?.isNew === true }, e.name).toEqual({
        section: e.section,
        src: e.src,
        isNew: e.isNew,
      });
    }
  });

  it("matches every property: name, type, values, nullability, example and resolution", () => {
    for (const e of custom) {
      const spec = catalogue[e.name];
      const expected = Object.fromEntries(
        Object.entries(e.props).map(([key, p]) => {
          const doc = {
            type: p.type,
            ...(p.values !== undefined ? { values: p.values } : {}),
            ...(p.nullable === true ? { nullable: true } : {}),
            ...(p.example !== undefined ? { example: p.example } : {}),
            ...(p.resolvedBy !== "explicit" ? { via: p.resolvedBy } : {}),
          };
          // Rule 4 exception: distance_band takes the §3.3 / §10 band list.
          return [
            key,
            key === "distance_band" ? { ...doc, values: DISTANCE_BANDS, via: "distance_bands" } : doc,
          ];
        }),
      );
      expect(JSON.parse(JSON.stringify(spec?.props)), e.name).toEqual(JSON.parse(JSON.stringify(expected)));
    }
  });

  it("matches the §3.17 dormant prop names and the one stated source", () => {
    for (const d of parseDormant(markdown)) {
      const spec = catalogue[d.name];
      expect(spec?.dormant, d.name).toBe(true);
      expect(Object.keys(spec?.props ?? {}).sort(), d.name).toEqual([...d.props].sort());
      expect(spec?.src, d.name).toBe(d.src ?? null);
      for (const prop of Object.values(spec?.props ?? {})) expect(prop.via).toBe("naming_rule");
    }
  });

  it("matches the built-ins", () => {
    for (const e of parsed.filter((p) => p.name.startsWith("$"))) {
      const builtIn = POSTHOG_BUILT_IN_EVENTS[e.name as keyof typeof POSTHOG_BUILT_IN_EVENTS];
      expect(Object.keys(builtIn.props)).toEqual(Object.keys(e.props));
    }
  });
});
