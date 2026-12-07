// Client side of the idempotency contract. Source: API Part 1 §1.6 ("Client rule: generate the
// key when the user acts (tap/swipe), keep it across retries of that action, discard it after a
// final success or a final business error") and §1.3 (UUID v4, 16–128 characters).

import { isValidIdempotencyKey } from "@stuco/core/constants";
import { uuidV4, type RandomBytes } from "../internal/uuid.ts";

/** A new Idempotency-Key (UUID v4). */
export function newIdempotencyKey(randomBytes?: RandomBytes): string {
  return uuidV4(randomBytes);
}

/**
 * Holds one logical action's Idempotency-Key across retries. Create it when the user acts and
 * pass it as `idempotencyKey` on every attempt (including TanStack Query mutation retries and a
 * "Try again" button). `invokeEdge` calls `reset()` after a success or a final business error,
 * so the next action gets a fresh key; transient failures keep the key.
 */
export interface IdempotencyKeyHolder {
  /** The current key; generated on first read. */
  readonly key: string;
  /** The current key without generating one. */
  peek(): string | null;
  /** Discards the key; the next read of `key` generates a new one. */
  reset(): void;
}

export function createIdempotencyKeyHolder(
  options: { readonly initialKey?: string; readonly randomBytes?: RandomBytes } = {},
): IdempotencyKeyHolder {
  if (options.initialKey !== undefined) assertIdempotencyKey(options.initialKey);
  let current: string | null = options.initialKey ?? null;
  return {
    get key() {
      current ??= newIdempotencyKey(options.randomBytes);
      return current;
    },
    peek: () => current,
    reset() {
      current = null;
    },
  };
}

export function isIdempotencyKeyHolder(value: unknown): value is IdempotencyKeyHolder {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as IdempotencyKeyHolder).reset === "function" &&
    typeof (value as IdempotencyKeyHolder).peek === "function"
  );
}

export function assertIdempotencyKey(key: unknown): asserts key is string {
  if (!isValidIdempotencyKey(key)) {
    throw new TypeError("Idempotency-Key must be 16–128 characters (API Part 1 §1.3).");
  }
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new TypeError("Idempotency-Key must be printable ASCII without spaces.");
  }
}
