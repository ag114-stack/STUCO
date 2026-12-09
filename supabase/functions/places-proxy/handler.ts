// `places-proxy` (API Part 2 §9.2; founder decisions 2026-12-08 §3.2; integration design
// §9.1.1; OQ-GAP-99). PRQ: BP-06, BP-07, BP-17.
//
// Google Places search and details through the server key (never in the apps), for the
// business sign-up wizard and branch creation.
//
//   POST /functions/v1/places-proxy   (no Idempotency-Key: read only, §9.2)
//   PlacesReq → 200 PlacesRes ({ predictions } or { place })
//
// In order:
//   1. requireUser (401 `unauthenticated`). Anonymous sessions are allowed: wizard step 1 runs
//      before an account exists (OQ-GAP-99).
//   2. Staff devices are refused (403 `forbidden`): a service read of `staff_devices` by
//      `auth_user_id`, revoked or not. The `stuco` claim is never used to decide.
//   3. Rate limits: `places-proxy` 60/hour per user; anonymous callers also count
//      `places-proxy.ip` 120/hour per salted IP hash (provisional, OQ-GAP-94) → 429.
//   4. Validate the body with core's PlacesReq (422). `place_id` is pattern-checked, so it
//      cannot inject a path into the Google URL.
//   5. No GOOGLE_PLACES_API_KEY → 503 `places_unavailable` with no call to Google.
//   6. autocomplete → Google `places:autocomplete` (UK only, en-GB, bias around `near`), at most
//      five predictions; details → per-isolate cache (10 min, 500 places, never persisted;
//      no cache table) or Google place details, mapped to PlaceDetails (`chain_hint` null, P1b).
//   7. Any Google failure, 3 s timeout or unexpected shape → 503 `places_unavailable` (the app
//      falls back to manual entry).
//   8. The result is validated with PlacesRes and returned.
// Kill switch: none. The search text, `near` coordinates and results are never logged or
// stored; only the place id the business finally picks is stored (by branch-create).

import { PlacesRes, PlacesReq } from "@stuco/core/schemas/integrations.ts";
import { z } from "zod";
import { requireUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { ipHash } from "../_shared/crypto.ts";
import { serviceClient } from "../_shared/db.ts";
import { googlePlacesKey } from "../_shared/env.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { placeDetails, placesAutocomplete } from "../_shared/places.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "places-proxy",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

const StaffRows = z.array(z.object({ id: z.string() }));

/** 403 `forbidden` when the caller is a staff device (scan only; revoked devices included). */
export async function refuseStaffDevice(ctx: RequestContext, userId: string): Promise<void> {
  const { data, error } = await serviceClient(ctx)
    .from("staff_devices")
    .select("id")
    .eq("auth_user_id", userId)
    .limit(1);
  if (error) throw apiErrorFromPostgrest(error);
  const rows = StaffRows.safeParse(data);
  if (!rows.success) throw new ApiError("internal_error", { cause: "staff_devices shape" });
  if (rows.data.length > 0) throw new ApiError("forbidden");
}

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  await refuseStaffDevice(ctx, user.id);
  await enforceRateLimit(ctx, "places-proxy", user.id);
  if (user.isAnonymous) await enforceRateLimit(ctx, "places-proxy.ip", await ipHash(ctx));

  const body = await parseBody(ctx, PlacesReq);
  const apiKey = googlePlacesKey();
  if (apiKey === null) throw new ApiError("places_unavailable", { cause: "places_key_missing" });

  const result =
    body.op === "autocomplete"
      ? {
          predictions: await placesAutocomplete(apiKey, {
            input: body.input,
            sessionToken: body.session_token,
            near: body.near,
          }),
        }
      : { place: await placeDetails(apiKey, body.place_id, body.session_token) };

  const parsed = PlacesRes.safeParse(result);
  if (!parsed.success) throw new ApiError("places_unavailable", { cause: "google_shape" });
  return ok(parsed.data);
};
