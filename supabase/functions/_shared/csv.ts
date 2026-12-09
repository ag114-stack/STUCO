// CSV reading for `admin-business-import` (API Appendix A6; integration design §5.1, business-team
// §5.3). Pure: no I/O, no logging, nothing thrown but CsvError, so it is unit-tested directly.
//
// parseCsv(text) follows RFC 4180:
//   - fields separated by commas, records by CRLF or LF (a lone CR inside quotes is kept);
//   - a field may be wrapped in double quotes, inside which commas, line breaks and doubled
//     quotes ("") are literal;
//   - a UTF-8 byte order mark at the start is dropped;
//   - empty lines (including the usual trailing newline) are skipped.
// A quote that is never closed, or text straight after a closing quote, is a CsvError.
//
// csvRecords(text, columns, limits) turns a parsed file into one object per data row, keyed by
// the header. The header must hold exactly `columns`, in any order, once each (case and
// surrounding spaces ignored). Cells are trimmed and capped in length. Row numbers in errors
// count the header as row 1, as a spreadsheet shows them. Error messages never contain a cell
// value (the file holds contact emails and phone numbers, CLAUDE.md rule 3).

export class CsvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CsvError";
  }
}

/** Parses CSV text into records of raw (untrimmed) fields. */
export function parseCsv(text: string): string[][] {
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false; // inside a quoted field
  let afterQuote = false; // a quoted field has just closed
  let line = 1;

  const endField = () => {
    record.push(field);
    field = "";
    afterQuote = false;
  };
  const endRecord = () => {
    endField();
    // Skip empty lines: one empty field and nothing else.
    if (!(record.length === 1 && record[0] === "")) records.push(record);
    record = [];
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i] as string;
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else {
        if (ch === "\n") line++;
        field += ch;
      }
      continue;
    }
    if (ch === ",") {
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i++;
      endRecord();
      line++;
    } else if (afterQuote) {
      throw new CsvError(`Unexpected text after a closing quote on line ${line}.`);
    } else if (ch === '"') {
      if (field !== "") throw new CsvError(`A quote must start the field on line ${line}.`);
      quoted = true;
    } else {
      field += ch;
    }
  }
  if (quoted) throw new CsvError(`A quoted field is not closed (from line ${line}).`);
  if (field !== "" || afterQuote || record.length > 0) endRecord();
  return records;
}

export interface CsvLimits {
  /** Maximum number of data rows (header excluded). */
  readonly maxRows: number;
  /** Maximum characters per cell after trimming. */
  readonly maxCellChars: number;
}

export type CsvRecordsResult<C extends string> =
  | { readonly ok: true; readonly rows: Record<C, string>[] }
  | {
      readonly ok: false;
      readonly reason: "malformed" | "columns" | "no_rows" | "too_many_rows" | "row_shape" | "cell_too_long";
      readonly message: string;
    };

/** One object per data row, keyed by `columns` (see the module comment). Never throws. */
export function csvRecords<C extends string>(
  text: string,
  columns: readonly C[],
  limits: CsvLimits,
): CsvRecordsResult<C> {
  let records: string[][];
  try {
    records = parseCsv(text);
  } catch (error) {
    return {
      ok: false,
      reason: "malformed",
      message: error instanceof CsvError ? error.message : "The file could not be read.",
    };
  }
  const [header, ...data] = records;
  if (header === undefined) return { ok: false, reason: "no_rows", message: "The file is empty." };

  const names = header.map((h) => h.trim().toLowerCase());
  const wanted = new Set<string>(columns);
  const seen = new Set<string>();
  for (const name of names) {
    if (!wanted.has(name) || seen.has(name)) {
      return {
        ok: false,
        reason: "columns",
        message: `The header must have exactly these columns: ${columns.join(", ")}.`,
      };
    }
    seen.add(name);
  }
  if (seen.size !== wanted.size) {
    return {
      ok: false,
      reason: "columns",
      message: `The header must have exactly these columns: ${columns.join(", ")}.`,
    };
  }
  if (data.length === 0)
    return { ok: false, reason: "no_rows", message: "The file has no rows after the header." };
  if (data.length > limits.maxRows) {
    return { ok: false, reason: "too_many_rows", message: `A file may have at most ${limits.maxRows} rows.` };
  }

  const rows: Record<C, string>[] = [];
  for (let r = 0; r < data.length; r++) {
    const cells = data[r] as string[];
    const rowNumber = r + 2;
    if (cells.length !== names.length) {
      return {
        ok: false,
        reason: "row_shape",
        message: `Row ${rowNumber} has ${cells.length} cells; the header has ${names.length}.`,
      };
    }
    const row = {} as Record<C, string>;
    for (let c = 0; c < names.length; c++) {
      const value = (cells[c] as string).trim();
      if (value.length > limits.maxCellChars) {
        return {
          ok: false,
          reason: "cell_too_long",
          message: `A cell on row ${rowNumber} is longer than ${limits.maxCellChars} characters.`,
        };
      }
      row[names[c] as C] = value;
    }
    rows.push(row);
  }
  return { ok: true, rows };
}
