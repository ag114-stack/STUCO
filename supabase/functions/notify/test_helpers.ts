// Test-only helpers for `notify` (not imported by the function).
//
// The shared Supabase fake (_shared/testing/supabase.ts) serves auth, RPCs and table reads, but
// not table writes or the Auth admin API. `interceptSupabase` puts a small router in front of
// the fetch stub for exactly those requests; everything else falls through to `t.net`. Restored
// automatically with `using`. (Reported as a possible addition to the shared fake.)

import { jsonResponse, TEST_SUPABASE_URL } from "../_shared/testing/mod.ts";

export interface InterceptedCall {
  readonly method: string;
  readonly path: string;
  readonly search: string;
  readonly body: unknown;
}

export type InterceptRoute = (call: InterceptedCall) => Response | null | Promise<Response | null>;

export interface Interceptor extends Disposable {
  readonly calls: InterceptedCall[];
  callsTo(method: string, path: string): InterceptedCall[];
  restore(): void;
}

/** Routes Supabase requests matched by `route` (return null to fall through to the stub). */
export function interceptSupabase(route: InterceptRoute): Interceptor {
  const inner = globalThis.fetch;
  const calls: InterceptedCall[] = [];
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === new URL(TEST_SUPABASE_URL).origin) {
      const isRpc = url.pathname.startsWith("/rest/v1/rpc/");
      const isTableWrite = url.pathname.startsWith("/rest/v1/") && !isRpc && req.method !== "GET";
      const isAdmin = url.pathname.startsWith("/auth/v1/admin/") || url.pathname.startsWith("/storage/v1/");
      if (isTableWrite || isAdmin) {
        const text = req.body === null ? "" : await req.clone().text();
        let body: unknown = text;
        try {
          body = text === "" ? null : JSON.parse(text);
        } catch {
          // keep raw text
        }
        const call: InterceptedCall = { method: req.method, path: url.pathname, search: url.search, body };
        calls.push(call);
        const response = await route(call);
        if (response !== null) return response;
        return jsonResponse(404, { code: "PGRST000", message: "intercept: no route" });
      }
    }
    return inner(input, init);
  };
  const restore = () => {
    globalThis.fetch = inner;
  };
  return {
    calls,
    callsTo: (method, path) => calls.filter((c) => c.method === method && c.path === path),
    restore,
    [Symbol.dispose]: restore,
  };
}

/** PostgREST answer for an insert/delete with `Prefer: return=minimal`. */
export function created(): Response {
  return new Response(null, { status: 201 });
}

/** Makes every GET of one Supabase table answer 500 (a batch-level read failure). */
export function failTableRead(table: string): Disposable {
  const inner = globalThis.fetch;
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (
      url.origin === new URL(TEST_SUPABASE_URL).origin &&
      req.method === "GET" &&
      url.pathname === `/rest/v1/${table}`
    ) {
      return Promise.resolve(jsonResponse(500, { code: "XX000", message: "fake read failure" }));
    }
    return inner(input, init);
  };
  return {
    [Symbol.dispose]: () => {
      globalThis.fetch = inner;
    },
  };
}
