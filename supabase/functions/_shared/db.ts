// Supabase clients and RPC calls for Edge Functions.
//
// Two kinds of client (API Part 1 decision A2):
//   - user-scoped: publishable key + the caller's JWT as Authorization, so `auth.uid()` and RLS
//     apply exactly as for a direct app call. Use for every user-callable RPC.
//   - service-role: only for `svc_*` RPCs and the redemption/stamp RPCs.
// Both forward `X-Request-Id` on every PostgREST call: the audit trigger reads
// `request.headers ->> 'x-request-id'` (0009_messaging_audit.sql:279-280) so audit rows carry the id.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { RequestContext } from "./context.ts";
import { anonKey, serviceRoleKey, supabaseUrl } from "./env.ts";
import { apiErrorFromPostgrest } from "./errors.ts";

const CLIENT_OPTIONS = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
} as const;

const serviceClients = new WeakMap<RequestContext, SupabaseClient>();

/** Service-role client for this request (cached per request). Never hand it to user code paths. */
export function serviceClient(ctx: RequestContext): SupabaseClient {
  let client = serviceClients.get(ctx);
  if (client === undefined) {
    client = createClient(supabaseUrl(), serviceRoleKey(), {
      ...CLIENT_OPTIONS,
      global: { headers: { "X-Request-Id": ctx.requestId } },
    });
    serviceClients.set(ctx, client);
  }
  return client;
}

/**
 * User-scoped client: the caller's verified JWT is passed through, so Postgres sees
 * `role = authenticated` and `auth.uid()` = the caller, and RLS applies (A2).
 * Only call with a JWT that auth.ts has already verified with `auth.getUser`.
 */
export function userClient(ctx: RequestContext, jwt: string): SupabaseClient {
  return createClient(supabaseUrl(), anonKey(), {
    ...CLIENT_OPTIONS,
    global: { headers: { Authorization: `Bearer ${jwt}`, "X-Request-Id": ctx.requestId } },
  });
}

/**
 * Calls an RPC and returns its data, or throws the mapped ApiError (§1.5 SQL → API mapping).
 * The result is `unknown`: callers validate it with a zod schema before trusting its shape.
 */
export async function rpc(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw apiErrorFromPostgrest(error);
  return data as unknown;
}
