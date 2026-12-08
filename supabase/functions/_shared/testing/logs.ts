// Captures console output during a test, so tests can assert on the structured log line
// (logger.ts) and that no PII reached it, without printing noise.

export interface CapturedLogs {
  /** Raw lines written with console.log / console.error / console.warn / console.info. */
  readonly lines: string[];
  /** Lines that parse as JSON objects (the request log lines). */
  json(): Record<string, unknown>[];
  /** Throws when any captured line contains one of `needles` (emails, codes, coordinates…). */
  assertNotContains(...needles: readonly string[]): void;
  restore(): void;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const UUID_GLOBAL = new RegExp(UUID.source, "gi");

export function captureLogs(): CapturedLogs {
  const lines: string[] = [];
  const original = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  const push = (...args: unknown[]) => {
    lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  console.log = push;
  console.error = push;
  console.warn = push;
  console.info = push;
  return {
    lines,
    json() {
      return lines.flatMap((line) => {
        try {
          const value: unknown = JSON.parse(line);
          return typeof value === "object" && value !== null ? [value as Record<string, unknown>] : [];
        } catch {
          return [];
        }
      });
    },
    assertNotContains(...needles) {
      for (const needle of needles) {
        // A short needle (a four-digit code, a card number fragment) can occur by chance inside
        // a random request id, which would make the test flaky. UUIDs are masked before matching
        // unless the needle is itself a UUID (or contains one), so real leaks are still caught.
        const masked = !UUID.test(needle);
        const hit = lines.find((line) =>
          (masked ? line.replace(UUID_GLOBAL, "<uuid>") : line).includes(needle),
        );
        if (hit !== undefined)
          throw new Error(`log line contains a forbidden value: ${JSON.stringify(needle)}`);
      }
    },
    restore() {
      Object.assign(console, original);
    },
  };
}
