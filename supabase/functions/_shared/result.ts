// Success results returned by handlers. http.ts wraps them in the §1.5 envelope:
// `{ data, meta: { request_id, server_time, replayed? } }`.

export type SuccessStatus = 200 | 201 | 202;

export interface Ok<T = unknown> {
  readonly kind: "ok";
  readonly status: SuccessStatus;
  readonly data: T;
  /** True when an idempotent replay returned the stored response (§1.6). */
  readonly replayed: boolean;
  readonly headers: Readonly<Record<string, string>>;
}

export interface OkOptions {
  /** 200 by default; 201 for created resources (§1.5). */
  readonly status?: SuccessStatus;
  readonly headers?: Readonly<Record<string, string>>;
}

/** A successful handler result. */
export function ok<T>(data: T, options: OkOptions = {}): Ok<T> {
  return { kind: "ok", status: options.status ?? 200, data, replayed: false, headers: options.headers ?? {} };
}

export function isOk(value: unknown): value is Ok {
  return typeof value === "object" && value !== null && (value as { kind?: unknown }).kind === "ok";
}
