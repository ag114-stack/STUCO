// Test doubles: a scripted fake fetch and a deterministic byte source.

export interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: string | undefined;
}

export type Scripted = Response | Error | ((call: RecordedCall) => Response | Promise<Response>);

/** A fetch that returns the scripted responses in order and records every call. */
export function fakeFetch(...script: Scripted[]): typeof fetch & { calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const call: RecordedCall = {
      url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: typeof init?.body === "string" ? init.body : undefined,
    };
    calls.push(call);
    const next = script.shift();
    if (next === undefined) throw new Error("fakeFetch: no scripted response left");
    if (next instanceof Error) throw next;
    if (typeof next === "function") return next(call);
    return next;
  };
  return Object.assign(impl as typeof fetch, { calls });
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export function success(data: unknown, meta: Record<string, unknown> = {}, status = 200): Response {
  return json(status, {
    data,
    meta: { request_id: "srv-req-0001", server_time: "2027-09-20T11:02:07.412Z", ...meta },
  });
}

export function failure(
  status: number,
  error: Record<string, unknown>,
  headers: Record<string, string> = {},
): Response {
  return json(status, { error: { request_id: "srv-req-0002", retry_after: null, ...error } }, headers);
}

/** Deterministic, non-repeating "random" bytes for reproducible UUIDs. */
export function counterBytes(): (length: number) => Uint8Array {
  let n = 0;
  return (length) => {
    n++;
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = (n * 31 + i * 7) & 0xff;
    return out;
  };
}

/** Builds an unsigned JWT-shaped string at runtime (no literal tokens in the repo). */
export function fakeJwt(payload: Record<string, unknown>): string {
  const enc = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${enc({ alg: "HS256", typ: "JWT" })}.${enc(payload)}.${"s".repeat(43)}`;
}
