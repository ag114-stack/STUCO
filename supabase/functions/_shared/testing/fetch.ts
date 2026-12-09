// A `globalThis.fetch` stub for Edge Function unit tests: no request leaves the process.
//
//   const net = installFetchStub();
//   net.on("POST", TURNSTILE_VERIFY_URL, () => jsonResponse(200, { success: true }));
//   net.on("POST", /^https:\/\/api\.stripe\.com\/v1\/checkout\/sessions$/, (req) => jsonResponse(200, {...}));
//   …
//   net.calls            // every request, in order, with its parsed body
//   net.restore();
//
// Routes are matched in the order they were added (method + exact URL, URL prefix ending in
// "/", or RegExp). A request no route matches fails like a network error and is recorded in
// `net.unmatched`, so a forgotten stub can never fall through to the real network (tests also
// run without `--allow-net`). The Supabase fake (supabase.ts) registers itself as a route.
//
// Stripe (api.stripe.com), PostHog EU and Turnstile helpers live here. Resend and Expo Push
// stubs belong in `notify`'s own tests: their hosts may only appear under supabase/functions/notify.

export type RouteMatch = string | RegExp | ((url: URL, req: Request) => boolean);
export type RouteHandler = (req: Request, url: URL) => Response | Promise<Response>;

export interface RecordedFetch {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  /** Raw body text ("" for none). */
  readonly bodyText: string;
}

interface Route {
  readonly method: string | null;
  readonly match: RouteMatch;
  readonly handler: RouteHandler;
}

/** JSON response helper. */
export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function matches(match: RouteMatch, url: URL, req: Request): boolean {
  if (typeof match === "function") return match(url, req);
  if (match instanceof RegExp) return match.test(url.href);
  return match.endsWith("/") ? url.href.startsWith(match) : url.href.split("?")[0] === match;
}

export class FetchStub {
  readonly calls: RecordedFetch[] = [];
  readonly unmatched: RecordedFetch[] = [];
  private readonly routes: Route[] = [];
  private readonly original: typeof fetch;

  constructor() {
    this.original = globalThis.fetch;
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
      this.handle(new Request(input, init));
  }

  /** Adds a route. `method` null matches any method. Returns `this` for chaining. */
  on(method: string | null, match: RouteMatch, handler: RouteHandler): this {
    this.routes.push({ method: method?.toUpperCase() ?? null, match, handler });
    return this;
  }

  /** Recorded calls whose URL contains `fragment`. */
  callsTo(fragment: string): RecordedFetch[] {
    return this.calls.filter((call) => call.url.includes(fragment));
  }

  /** Restores the real fetch. */
  restore(): void {
    globalThis.fetch = this.original;
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const bodyText = req.body === null ? "" : await req.clone().text();
    const recorded: RecordedFetch = { method: req.method, url: url.href, headers: req.headers, bodyText };
    this.calls.push(recorded);
    for (const route of this.routes) {
      if ((route.method === null || route.method === req.method) && matches(route.match, url, req)) {
        return await route.handler(req, url);
      }
    }
    this.unmatched.push(recorded);
    throw new TypeError(`fetch stub: no route for ${req.method} ${url.origin}${url.pathname}`);
  }
}

/** Installs a fresh fetch stub. Call `.restore()` (or use the harness, which does it for you). */
export function installFetchStub(): FetchStub {
  return new FetchStub();
}

// ---------- Provider helpers ----------

export const STRIPE_API = "https://api.stripe.com/";
export const POSTHOG_EU_API = "https://eu.posthog.com/";

/** Parses a Stripe form-encoded request body (`a[b]=c` keys are kept flat). */
export function stripeForm(call: RecordedFetch): URLSearchParams {
  return new URLSearchParams(call.bodyText);
}

/** A Stripe API error response, as the SDK expects it. */
export function stripeErrorResponse(status: number, type: string, code?: string): Response {
  return jsonResponse(status, { error: { type, ...(code === undefined ? {} : { code }), message: "test" } });
}

/** Turnstile siteverify answer. */
export function turnstileResponse(success: boolean, errorCodes: readonly string[] = []): Response {
  return jsonResponse(200, { success, "error-codes": errorCodes });
}

// ---------- Sentry (sentry.ts) and Realtime (realtime.ts) ----------

/** A well-formed DSN for tests (dummy key, never a real project). Set it with `env: { SENTRY_DSN }`. */
export const TEST_SENTRY_DSN = "https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/1";
/** The envelope endpoint TEST_SENTRY_DSN resolves to (prefix route). */
export const SENTRY_ENVELOPE_URL = "https://o1.ingest.sentry.io/api/1/envelope/";
/** Realtime REST broadcast endpoint of the test project (served by FakeSupabase). */
export const REALTIME_BROADCAST_URL = "http://supabase.test/realtime/v1/api/broadcast";

export interface ParsedSentryEnvelope {
  readonly header: Record<string, unknown>;
  readonly itemHeader: Record<string, unknown>;
  readonly event: Record<string, unknown>;
  /** The raw envelope text, for "contains no PII" assertions. */
  readonly raw: string;
  readonly headers: Headers;
}

/** Answers every Sentry envelope POST with `status` (default 200). */
export function stubSentry(net: FetchStub, status = 200): FetchStub {
  return net.on("POST", SENTRY_ENVELOPE_URL, () => jsonResponse(status, status < 300 ? { id: "test" } : {}));
}

/** The Sentry envelopes POSTed so far, parsed (header, item header, event). */
export function sentryEnvelopes(net: FetchStub): ParsedSentryEnvelope[] {
  return net.calls
    .filter((call) => call.method === "POST" && call.url.startsWith(SENTRY_ENVELOPE_URL))
    .map((call) => {
      const [header = "{}", itemHeader = "{}", event = "{}"] = call.bodyText.split("\n");
      return {
        header: JSON.parse(header) as Record<string, unknown>,
        itemHeader: JSON.parse(itemHeader) as Record<string, unknown>,
        event: JSON.parse(event) as Record<string, unknown>,
        raw: call.bodyText,
        headers: call.headers,
      };
    });
}

/** Requests made to the Realtime broadcast endpoint, with their parsed `messages`. */
export function broadcastCalls(net: FetchStub): { headers: Headers; messages: unknown[] }[] {
  return net.calls
    .filter((call) => call.method === "POST" && call.url === REALTIME_BROADCAST_URL)
    .map((call) => {
      const body = JSON.parse(call.bodyText) as { messages?: unknown[] };
      return { headers: call.headers, messages: body.messages ?? [] };
    });
}
