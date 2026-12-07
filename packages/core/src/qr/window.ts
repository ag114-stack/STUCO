// Time-window arithmetic shared by QR tokens (30 s) and backup codes (60 s).

/**
 * Returns `floor(unix_seconds / windowSeconds)` for a millisecond timestamp. Clients pass
 * `Date.now() + serverOffsetMs` (API Part 1 §6.4); the server passes its own clock.
 */
export function timeWindow(nowMs: number, windowSeconds: number): number {
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new RangeError("nowMs must be a finite, non-negative millisecond timestamp");
  }
  return Math.floor(nowMs / (windowSeconds * 1000));
}
