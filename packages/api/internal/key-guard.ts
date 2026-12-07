// Publishable-key guard (CLAUDE.md §3: "No secrets in apps. Mobile and web bundles ship
// publishable keys only"; supabase/CLAUDE.md; API Part 1 §1.2: the privileged key is "never
// shipped in any app").
//
// Every factory in packages/api runs the key it is given through `assertPublishableKey` before
// using it. Accepted: a new-style `sb_publishable_…` key, or a legacy JWT whose `role` claim is
// `anon`. Refused: `sb_secret_…` keys and any JWT carrying another role (the privileged role in
// particular). Error messages never include the key itself.

/** Prefix of Supabase secret API keys, which must never reach an app or packages/api. */
const SECRET_KEY_PREFIX = "sb_secret_";
/** The only JWT role a legacy client key may carry. */
const PUBLIC_JWT_ROLE = "anon";

const B64_VALUES: Readonly<Record<string, number>> = (() => {
  const table: Record<string, number> = {};
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < alphabet.length; i++) table[alphabet[i]!] = i;
  table["-"] = table["+"] = 62;
  table["_"] = table["/"] = 63;
  return table;
})();

/**
 * Lenient base64/base64url → latin-1 string decoder (ignores padding and trailing bits). Only
 * used to read the role claim, so it errs on the side of decoding rather than rejecting.
 */
function decodeSegment(segment: string): string | null {
  const text = segment.replace(/=+$/, "");
  let bits = 0;
  let acc = 0;
  let out = "";
  for (const ch of text) {
    const v = B64_VALUES[ch];
    if (v === undefined) return null;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode((acc >>> bits) & 0xff);
    }
  }
  return out;
}

/** Returns the `role` claim of a JWT-shaped string, `null` if it has none, `undefined` if not a JWT. */
function jwtRole(key: string): string | null | undefined {
  const parts = key.split(".");
  if (parts.length !== 3) return undefined;
  const json = decodeSegment(parts[1]!);
  if (json === null) return undefined;
  try {
    const payload: unknown = JSON.parse(json);
    if (typeof payload !== "object" || payload === null) return undefined;
    const role = (payload as { role?: unknown }).role;
    return typeof role === "string" ? role : null;
  } catch {
    return undefined;
  }
}

/**
 * Throws unless `key` looks like a publishable (client) key. This is a tripwire for
 * misconfiguration, not an authorisation check: the server enforces permissions regardless.
 */
export function assertPublishableKey(key: unknown): asserts key is string {
  if (typeof key !== "string" || key.trim() === "") {
    throw new TypeError("A Supabase publishable key is required.");
  }
  // Fetch Headers strip surrounding whitespace, so " sb_secret_…" would still reach the gateway
  // as a working secret key: refuse any surrounding whitespace, and a secret prefix anywhere.
  if (key.trim() !== key) {
    throw new TypeError("A Supabase publishable key must not have surrounding whitespace.");
  }
  if (key.includes(SECRET_KEY_PREFIX)) {
    throw new Error(
      "Refusing a Supabase secret key: apps and packages/api accept publishable keys only (CLAUDE.md §3).",
    );
  }
  const role = jwtRole(key);
  if (role !== undefined && role !== PUBLIC_JWT_ROLE) {
    throw new Error(
      "Refusing a privileged Supabase JWT key: apps and packages/api accept publishable keys only (CLAUDE.md §3).",
    );
  }
}
