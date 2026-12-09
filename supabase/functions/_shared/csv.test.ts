// Tests for the RFC 4180 reader used by admin-business-import (_shared/csv.ts).

import { assert, assertEquals, assertThrows } from "@std/assert";
import { CsvError, csvRecords, parseCsv } from "./csv.ts";

const COLS = ["name", "postcode", "email"] as const;
const LIMITS = { maxRows: 3, maxCellChars: 10 };

Deno.test("csv: quoted commas, escaped quotes and line breaks inside quotes", () => {
  assertEquals(parseCsv('a,"b, c","say ""hi""","two\nlines"\n'), [["a", "b, c", 'say "hi"', "two\nlines"]]);
});

Deno.test("csv: CRLF, LF and lone CR records; BOM dropped; empty lines skipped", () => {
  assertEquals(parseCsv("\uFEFFh1,h2\r\n1,2\n\n3,4\r5,6\r\n"), [
    ["h1", "h2"],
    ["1", "2"],
    ["3", "4"],
    ["5", "6"],
  ]);
  assertEquals(parseCsv(""), []);
  assertEquals(parseCsv("a,"), [["a", ""]]);
  assertEquals(parseCsv('""'), []); // a line holding one empty field is an empty line
});

Deno.test("csv: an unclosed quote or text after a closing quote is a CsvError", () => {
  assertThrows(() => parseCsv('a,"b\n'), CsvError);
  assertThrows(() => parseCsv('"a"b,c'), CsvError);
  assertThrows(() => parseCsv('a"b",c'), CsvError);
});

Deno.test("csvRecords: header in any order, trimmed cells, row objects", () => {
  const r = csvRecords(" Email ,name,POSTCODE\n x@y.uk , Bath Bun ,BA1 1AA\n", COLS, LIMITS);
  assert(r.ok);
  assertEquals(r.rows, [{ email: "x@y.uk", name: "Bath Bun", postcode: "BA1 1AA" }]);
});

Deno.test("csvRecords: missing, extra, unknown or repeated columns → columns", () => {
  for (const header of [
    "name,postcode",
    "name,postcode,email,extra",
    "name,postcode,mail",
    "name,name,email",
  ]) {
    const r = csvRecords(`${header}\na,b,c\n`, COLS, LIMITS);
    assert(!r.ok && r.reason === "columns", header);
  }
});

Deno.test("csvRecords: empty file, no rows, too many rows, row shape, long cells", () => {
  assertEquals(csvRecords("", COLS, LIMITS).ok, false);
  const none = csvRecords("name,postcode,email\n", COLS, LIMITS);
  assert(!none.ok && none.reason === "no_rows");
  const many = csvRecords(`name,postcode,email\n${"a,b,c\n".repeat(4)}`, COLS, LIMITS);
  assert(!many.ok && many.reason === "too_many_rows");
  const shape = csvRecords("name,postcode,email\na,b\n", COLS, LIMITS);
  assert(!shape.ok && shape.reason === "row_shape" && shape.message.includes("Row 2"));
  const long = csvRecords("name,postcode,email\nabcdefghijkl,b,secret@example.test\n", COLS, LIMITS);
  assert(!long.ok && long.reason === "cell_too_long");
  // Error messages never echo a cell value.
  assert(!long.message.includes("abcdefghijkl") && !long.message.includes("secret@example.test"));
  const bad = csvRecords('name,postcode,email\n"a,b,c\n', COLS, LIMITS);
  assert(!bad.ok && bad.reason === "malformed");
});

Deno.test("csvRecords: 500-row limit as admin-business-import uses it", () => {
  const body = "name,postcode,email\n" + "a,b,c\n".repeat(500);
  assert(csvRecords(body, COLS, { maxRows: 500, maxCellChars: 300 }).ok);
  assert(!csvRecords(body + "a,b,c\n", COLS, { maxRows: 500, maxCellChars: 300 }).ok);
});
