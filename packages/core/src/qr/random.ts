// Cryptographically secure random bytes for QR nonces. Never Math.random.

/** Returns `length` cryptographically secure random bytes. */
export type RandomBytes = (length: number) => Uint8Array;

/**
 * Minimal ambient shape of the Web Crypto `getRandomValues`, declared here because
 * packages/core compiles without the DOM lib. Node 19+, Deno and browsers provide it; in
 * Expo (Hermes) the app must install a polyfill (for example `react-native-get-random-values`)
 * or inject a `RandomBytes` built on `expo-crypto` (ADR-016).
 */
interface CryptoLike {
  getRandomValues?: (array: Uint8Array) => Uint8Array;
}

/** Default CSPRNG: `globalThis.crypto.getRandomValues`. Throws if the runtime has none. */
export function defaultRandomBytes(length: number): Uint8Array {
  const crypto = (globalThis as { crypto?: CryptoLike }).crypto;
  if (typeof crypto?.getRandomValues !== "function") {
    throw new Error(
      "No CSPRNG available: globalThis.crypto.getRandomValues is missing. " +
        "Install a polyfill or pass a randomBytes function.",
    );
  }
  const out = new Uint8Array(length);
  crypto.getRandomValues(out);
  return out;
}

/** Calls `source` and checks it returned exactly `length` bytes. */
export function takeRandomBytes(source: RandomBytes, length: number): Uint8Array {
  const bytes = source(length);
  if (!(bytes instanceof Uint8Array) || bytes.length !== length) {
    throw new TypeError(`randomBytes must return a Uint8Array of ${length} bytes`);
  }
  return bytes;
}
