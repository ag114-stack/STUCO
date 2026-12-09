// UTC `Z` timestamps (D75; API Part 1 §1.8; OQ-DEC-15).
//
// Postgres serialises `timestamptz` inside JSON as `2027-09-20T11:02:07.412345+00:00`. The Edge
// layer sends every timestamp as UTC `Z` with this one helper (`_shared/http.ts` on success data
// and error details, `_shared/idempotency.ts` before storing), so replays match first answers.
// The fractional digits are kept as sent: Postgres gives microseconds, and `Date` would truncate
// them to milliseconds and break keyset cursors that compare timestamps.
// Pure TypeScript: no Node built-ins, so Deno, React Native and Next.js can all import it.

/**
 * ISO 8601 date-time with an explicit offset and a `T` separator. Free text and
 * `YYYY-MM-DD HH:MM` with a space are never matched.
 */
export const ISO_DATE_TIME_WITH_OFFSET =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(\.\d{1,9})?(Z|z|[+-]\d{2}(?::?\d{2})?)$/;

const UTC_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

/** Objects nested deeper than this are returned as they are (no unbounded recursion). */
export const NORMALISE_MAX_DEPTH = 64;

const pad = (value: number, width = 2): string => String(value).padStart(width, "0");

function offsetMinutes(offset: string): number | null {
  if (offset === "Z" || offset === "z") return 0;
  const sign = offset.startsWith("-") ? -1 : 1;
  const digits = offset.slice(1).replace(":", "");
  const hours = Number(digits.slice(0, 2));
  const minutes = digits.length > 2 ? Number(digits.slice(2, 4)) : 0;
  if (hours > 23 || minutes > 59) return null;
  return sign * (hours * 60 + minutes);
}

/**
 * Converts an ISO 8601 date-time with an offset to UTC `Z`, keeping the fractional digits:
 * `"2027-09-20T12:02:07.412345+01:00"` → `"2027-09-20T11:02:07.412345Z"`. Seconds are added
 * when absent. Anything else (local dates, local times, invalid dates such as 31 February or
 * hour 25, `infinity`, free text) is returned unchanged. Never throws.
 */
export function toUtcZ(value: string): string {
  const match = ISO_DATE_TIME_WITH_OFFSET.exec(value);
  if (match === null) return value;
  const [, y, mo, d, h, mi, s = "00", fraction = "", offset = ""] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  const shift = offsetMinutes(offset);
  if (shift === null || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return value;
  const local = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(local);
  // Date.UTC rolls 31 February over into March: refuse anything that did not round-trip.
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return value;
  }
  const utc = new Date(local - shift * 60_000);
  return (
    `${pad(utc.getUTCFullYear(), 4)}-${pad(utc.getUTCMonth() + 1)}-${pad(utc.getUTCDate())}` +
    `T${pad(utc.getUTCHours())}:${pad(utc.getUTCMinutes())}:${pad(utc.getUTCSeconds())}${fraction}Z`
  );
}

/** True for a string already in UTC `Z` form (`YYYY-MM-DDTHH:MM:SS[.fff…]Z`). */
export function isUtcZ(value: string): boolean {
  return UTC_Z.test(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function normalise(value: unknown, depth: number): unknown {
  if (typeof value === "string") return toUtcZ(value);
  if (depth >= NORMALISE_MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item: unknown) => normalise(item, depth + 1));
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) out[key] = normalise(item, depth + 1);
    return out;
  }
  return value;
}

/**
 * Deep copy of JSON data with every whole-string timestamp normalised by toUtcZ. Keys are never
 * changed; only plain objects and arrays are walked; the input is never mutated. Values nested
 * deeper than NORMALISE_MAX_DEPTH are returned as they are.
 */
export function normaliseTimestamps<T>(value: T): T {
  return normalise(value, 0) as T;
}
