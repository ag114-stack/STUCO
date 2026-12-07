// Shared fixtures for the QR tests. node:crypto is allowed here (tests only) as a reference.

export function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

export function fromHex(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "hex"));
}

export function ascii(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text, "latin1"));
}

export function filled(length: number, value: number): Uint8Array {
  return new Uint8Array(length).fill(value);
}

/** A fixed 32-byte secret: 0x00, 0x01, …, 0x1f. */
export const SECRET = Uint8Array.from({ length: 32 }, (_, i) => i);

/** A different 32-byte secret. */
export const OTHER_SECRET = Uint8Array.from({ length: 32 }, (_, i) => 255 - i);

export const DEVICE_ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
export const OTHER_DEVICE_ID = "9b2d6c1e-7a44-4f0e-8d3b-5c6a7e8f9012";
export const OFFER_ID = "0d6f9a54-2b7c-4e1a-9c3d-8e2f1a6b7c5d";
export const OTHER_OFFER_ID = "6e1c2d3b-4a5f-4b6c-8d7e-9f0a1b2c3d4e";

/** Start of QR window W (30 s windows). */
export const W = 59_000_000;
export const windowStartMs = (w: number): number => w * 30_000;

/** Deterministic nonce source. */
export const fixedNonce =
  (bytes: number[] = [1, 2, 3, 4]) =>
  (length: number): Uint8Array =>
    Uint8Array.from({ length }, (_, i) => bytes[i] ?? 0);
