// Byte helpers shared by the QR and backup-code modules.

/**
 * Compares two byte arrays without an early exit, so the time taken does not reveal how many
 * leading bytes match. Arrays of different lengths are never equal; the length itself is not
 * secret (every MAC we compare has a fixed, public length).
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/**
 * Encodes a string of 7-bit ASCII characters as bytes. Every string we sign ("S1|…", "B1|…")
 * is ASCII by construction, so anything else is a programming error.
 */
export function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 0x7f) throw new TypeError("asciiBytes: input must be 7-bit ASCII");
    out[i] = code;
  }
  return out;
}
