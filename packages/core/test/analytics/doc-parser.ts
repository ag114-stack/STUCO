/**
 * Test-only parser for docs/architecture/analytics-events.md §3.
 *
 * It exists so the hand-written catalogue in src/analytics/events.ts cannot drift from the
 * dictionary: the drift test parses the Markdown with the same rules the catalogue header
 * documents and compares the two. It is deliberately small and only understands the table
 * shapes used in §3.1–3.16 and the bullet list in §3.17.
 */

export type DocPropType =
  "string" | "int" | "number" | "boolean" | "uuid" | "enum" | "string[]" | "uuid[]" | "untyped";

export interface DocProp {
  readonly type: DocPropType;
  readonly values?: readonly string[];
  readonly nullable?: boolean;
  /** How the type was resolved: written in the cell, taken from §2, or from the next typed prop. */
  readonly resolvedBy: "explicit" | "global" | "group";
  /** The single `=example` value written after an enum, when it is an example not a list. */
  readonly example?: string;
}

export interface DocEvent {
  readonly name: string;
  readonly section: string;
  readonly src: string;
  readonly props: Readonly<Record<string, DocProp>>;
  readonly isNew: boolean;
}

const TYPE_MAP: Record<string, DocPropType> = {
  str: "string",
  int: "int",
  num: "number",
  bool: "boolean",
  uuid: "uuid",
  enum: "enum",
  "str[]": "string[]",
  "uuid[]": "uuid[]",
};

/** §2 global property types, used for untyped shorthand props such as `city_slug`. */
const GLOBAL_TYPES: Record<string, DocPropType> = {
  city_slug: "string",
  business_id: "uuid",
  branch_id: "uuid",
};

/** Splits a Markdown table row on pipes that are not inside backticks. */
export function splitRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inTicks = false;
  for (const ch of line.trim()) {
    if (ch === "`") inTicks = !inTicks;
    if (ch === "|" && !inTicks) {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  // Leading and trailing pipes produce empty edge cells.
  return cells.slice(1, -1);
}

/** Removes parenthetical notes outside backticks, e.g. "(error codes in DB 4a: `too_far`…)". */
function stripParentheticals(cell: string): string {
  let out = "";
  let depth = 0;
  let inTicks = false;
  for (const ch of cell) {
    if (ch === "`" && depth === 0) inTicks = !inTicks;
    if (!inTicks && ch === "(") {
      depth += 1;
      continue;
    }
    if (!inTicks && ch === ")" && depth > 0) {
      depth -= 1;
      continue;
    }
    if (depth === 0) out += ch;
  }
  return out;
}

/** Backticked tokens, with Markdown-escaped pipes (`\\|`) unescaped. */
function backticked(cell: string): string[] {
  return [...cell.matchAll(/`([^`]+)`/g)].map((m) => (m[1] ?? "").replaceAll("\\|", "|"));
}

interface RawProp {
  name: string;
  rawType?: string;
  nullable: boolean;
  values?: string[];
}

function parseToken(token: string): RawProp {
  const colon = token.indexOf(":");
  if (colon === -1) return { name: token, nullable: false };
  const name = token.slice(0, colon);
  let rest = token.slice(colon + 1);
  let example: string | undefined;
  const eq = rest.indexOf("=");
  if (eq !== -1) {
    example = rest.slice(eq + 1);
    rest = rest.slice(0, eq);
  }
  let nullable = false;
  if (rest.endsWith("|null")) {
    nullable = true;
    rest = rest.slice(0, -"|null".length);
  }
  const raw: RawProp = { name, rawType: rest, nullable };
  if (example !== undefined && rest === "enum") raw.values = example.split("|");
  return raw;
}

export function parseProps(cell: string): Record<string, DocProp> {
  const tokens = backticked(stripParentheticals(cell));
  const raws = tokens.map(parseToken);
  const props: Record<string, DocProp> = {};
  raws.forEach((raw, i) => {
    let type: DocPropType;
    let resolvedBy: DocProp["resolvedBy"] = "explicit";
    let values = raw.values;
    let example: string | undefined;
    if (raw.rawType !== undefined) {
      const mapped = TYPE_MAP[raw.rawType];
      if (mapped === undefined) throw new Error(`Unknown type ${raw.rawType} on ${raw.name}`);
      type = mapped;
    } else if (GLOBAL_TYPES[raw.name] !== undefined) {
      type = GLOBAL_TYPES[raw.name] as DocPropType;
      resolvedBy = "global";
    } else {
      const next = raws.slice(i + 1).find((r) => r.rawType !== undefined);
      type = next?.rawType !== undefined ? (TYPE_MAP[next.rawType] ?? "untyped") : "untyped";
      resolvedBy = next === undefined ? "explicit" : "group";
      // A group inherits the base type only: never the values or nullability.
      values = undefined;
    }
    if (type === "enum" && values !== undefined && values.length === 1) {
      // A single value after `=` is an example (`name:type=example`), not a closed list.
      example = values[0];
      values = undefined;
    }
    props[raw.name] = {
      type,
      resolvedBy,
      ...(values !== undefined ? { values } : {}),
      ...(raw.nullable ? { nullable: true } : {}),
      ...(example !== undefined ? { example } : {}),
    };
  });
  return props;
}

/** Parses every event row in §3.1–3.16. Built-ins (`$…`) are returned too; callers filter. */
export function parseSectionTables(markdown: string): DocEvent[] {
  const events: DocEvent[] = [];
  let section: string | undefined;
  for (const line of markdown.split("\n")) {
    const heading = /^### (3\.\d+) /.exec(line);
    if (heading) {
      section = heading[1];
      continue;
    }
    if (/^#{2,3} /.test(line)) {
      section = undefined;
      continue;
    }
    if (section === undefined || section === "3.17" || !line.startsWith("| `")) continue;
    const cells = splitRow(line);
    const [eventCell = "", , propsCell = "", srcCell = ""] = cells;
    const names = backticked(eventCell);
    const srcs = srcCell.split("/").map((s) => s.trim());
    const props = propsCell.trim() === "—" ? {} : parseProps(propsCell);
    names.forEach((name, i) => {
      const src = srcs.length === names.length ? (srcs[i] ?? "") : srcCell.trim();
      events.push({ name, section: section ?? "", src, props, isNew: eventCell.includes("*new*") });
    });
  }
  return events;
}

/** Parses the §3.17 dormant P2 bullet line: names and the backticked props in brackets. */
export function parseDormant(markdown: string): { name: string; props: string[]; src?: string }[] {
  const start = markdown.indexOf("### 3.17");
  const end = markdown.indexOf("\n---", start);
  const block = markdown.slice(start, end);
  const line = block.split("\n").find((l) => l.startsWith("`push_permission_prompted`"));
  if (line === undefined) throw new Error("§3.17 list not found");
  const listPart = line.split(". **")[0] ?? line;
  return listPart.split(" · ").map((item) => {
    const name = /^`([^`]+)`/.exec(item.trim())?.[1] ?? "";
    const bracket = /\(([^)]*)\)/.exec(item)?.[1] ?? "";
    const props = /^S\b/.test(bracket)
      ? backticked(bracket)
      : bracket.includes("utm_campaign")
        ? []
        : backticked(bracket);
    return { name, props, ...(/^S,/.test(bracket) ? { src: "S" } : {}) };
  });
}
