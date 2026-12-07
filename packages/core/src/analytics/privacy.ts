// Forbidden-property guard for analytics events.
//
// Sources:
// - docs/architecture/analytics-events.md §8 privacy checklist (go-live gate):
//   * "the typed catalogue rejects property names matching /email|name|phone|dob|address|postcode/,
//     except the allow-list (brand_name, step_name, $screen_name, city_name_normalised)";
//   * no precise location: no lat, lng, coordinates or postcode (A5, D50);
//   * no secrets or tokens: QR tokens, backup codes, one-time codes, till codes, affiliate click
//     IDs, invite tokens, Stripe IDs;
//   * no free text: report comments, case messages, search queries, business descriptions,
//     reasons for stamp corrections (A4);
//   * distinct_id = analytics_id, never the Supabase ID (A1).
// - CLAUDE.md rule 3: zero PII in PostHog events.
//
// Key checks run on every key the caller passes (known or not). Value checks run on every string
// value, including array items, because a permitted key can still carry a pasted email.

/** §8 name pattern, verbatim. */
export const PII_KEY_PATTERN = /email|name|phone|dob|address|postcode/i;

/** §8 allow-list for PII_KEY_PATTERN. */
export const PII_KEY_ALLOW_LIST: ReadonlySet<string> = new Set([
  "brand_name",
  "step_name",
  "$screen_name",
  "city_name_normalised",
]);

/**
 * Whole `_`-separated key segments that are never allowed (§8 location, secrets, free text; A1).
 * Matched as segments, not substrings, so `latency_ms` is not mistaken for `lat`.
 */
export const FORBIDDEN_KEY_SEGMENTS: ReadonlySet<string> = new Set([
  // Precise location (§8, A5).
  "lat",
  "lng",
  "lon",
  "latitude",
  "longitude",
  "coordinates",
  "coords",
  "gps",
  // Secrets and tokens (§8).
  "token",
  "qr",
  "otp",
  "password",
  "passcode",
  "secret",
  "stripe",
  // Free text (§8, A4).
  "query",
  "search",
  "comment",
  "message",
  "text",
  "description",
  "body",
  // Network location.
  "ip",
]);

/** Multi-segment phrases that are never allowed (§8 secrets; A1 database IDs). */
export const FORBIDDEN_KEY_PHRASES: readonly (readonly string[])[] = [
  ["backup", "code"],
  ["one", "time", "code"],
  ["till", "code"],
  ["member", "code"],
  ["click", "id"],
  ["user", "id"],
  ["auth", "id"],
  ["date", "of", "birth"],
];

/**
 * Catalogue keys that trip a segment rule but are safe by construction. Each must be justified
 * by the dictionary; the catalogue test fails if a key here is unused.
 */
export const SAFE_KEY_EXCEPTIONS: ReadonlyMap<string, string> = new Map([
  ["token_type", "§3.13 scan_performed: the kind of token (closed enum), never the token"],
  ["query_length", "§3.3 / A4: the length of the query is sent instead of the query"],
  ["has_comment", "§3.7 report_submitted: a boolean, the comment text is never sent"],
]);

/** Split a key into lower-case segments; camelCase is split too, so `userId` is `user` + `id`. */
function segmentsOf(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/^\$/, "")
    .split(/[_\-.\s]+/)
    .filter((s) => s.length > 0);
}

function containsPhrase(segments: readonly string[], phrase: readonly string[]): boolean {
  for (let i = 0; i + phrase.length <= segments.length; i += 1) {
    if (phrase.every((p, j) => segments[i + j] === p)) return true;
  }
  return false;
}

/** Returns why a property key is forbidden, or null when it is allowed. */
export function forbiddenKeyReason(key: string): string | null {
  if (SAFE_KEY_EXCEPTIONS.has(key)) return null;
  if (PII_KEY_PATTERN.test(key) && !PII_KEY_ALLOW_LIST.has(key)) {
    return "matches the §8 personal-data name pattern";
  }
  const segments = segmentsOf(key);
  const segment = segments.find((s) => FORBIDDEN_KEY_SEGMENTS.has(s));
  if (segment !== undefined) return `contains the forbidden segment "${segment}"`;
  const phrase = FORBIDDEN_KEY_PHRASES.find((p) => containsPhrase(segments, p));
  if (phrase !== undefined) return `contains the forbidden phrase "${phrase.join("_")}"`;
  return null;
}

export function isForbiddenPropertyKey(key: string): boolean {
  return forbiddenKeyReason(key) !== null;
}

interface ValueRule {
  readonly reason: string;
  readonly test: (value: string) => boolean;
}

const MIXED_SECRET_RUN = /[A-Za-z0-9_\-+/=]{24,}/g;

/** Value patterns that look like personal data or secrets (§8). */
const VALUE_RULES: readonly ValueRule[] = [
  { reason: "looks like an email address", test: (v) => /[^\s@]+@[^\s@]+\.[^\s@]+/.test(v) },
  { reason: "looks like a phone number", test: (v) => /\+?\d(?:[\s().-]?\d){8,}/.test(v) },
  {
    reason: "looks like a coordinate pair",
    test: (v) => /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/.test(v),
  },
  // QR token format `S1.{t}.{d}.{w}.{o}.{n}.{mac}`: docs/architecture/security.md §8.1.
  { reason: "looks like a QR token", test: (v) => /\bS1\.[A-Za-z0-9_-]+\./.test(v) },
  // Backup code `K7P4Q-42X` (Crockford base32): API Part 1 §6.2.
  {
    reason: "looks like a backup code",
    test: (v) => /\b[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{3}\b/.test(v),
  },
  { reason: "looks like a JWT", test: (v) => /\beyJ[\w-]+\.[\w-]+\.[\w-]+/.test(v) },
  { reason: "looks like a one-time code", test: (v) => /^\s*\d{6}\s*$/.test(v) },
  {
    reason: "looks like a secret or token",
    test: (v) =>
      (v.match(MIXED_SECRET_RUN) ?? []).some(
        (run) => /[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run),
      ),
  },
];

/**
 * UUID-shaped runs (8-4-4-4-12 hex). Catalogue `uuid` props (`offer_id`, `business_id`, …) carry
 * these, and a UUID cannot hold an email address or phone number, but its decimal digits can run
 * across a hyphen (`82128538-26b0-…`) and trip the phone rule. They are masked before the value
 * rules run, so about one random UUID in seven is no longer dropped as "a phone number".
 */
const UUID_RUN = /[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}/g;

/** Returns why a string value is forbidden, or null when it looks safe. */
export function forbiddenValueReason(value: string): string | null {
  const masked = value.replace(UUID_RUN, " ");
  return VALUE_RULES.find((rule) => rule.test(masked))?.reason ?? null;
}

export interface PrivacyIssue {
  readonly key: string;
  readonly kind: "forbidden_key" | "forbidden_value";
  readonly reason: string;
}

/**
 * Scan a property object. Reports forbidden keys and string values that look like personal data
 * or secrets. Values are never echoed back in the issue, so the result is safe to log.
 */
export function scanProperties(props: Readonly<Record<string, unknown>>): PrivacyIssue[] {
  const issues: PrivacyIssue[] = [];
  for (const [key, value] of Object.entries(props)) {
    const keyReason = forbiddenKeyReason(key);
    if (keyReason !== null) issues.push({ key, kind: "forbidden_key", reason: keyReason });
    const strings = typeof value === "string" ? [value] : Array.isArray(value) ? value : [];
    for (const item of strings) {
      if (typeof item !== "string") continue;
      const valueReason = forbiddenValueReason(item);
      if (valueReason !== null) {
        issues.push({ key, kind: "forbidden_value", reason: valueReason });
        break;
      }
    }
  }
  return issues;
}
