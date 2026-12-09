// `revalidate-web` (API Appendix A2, internal; Part 3 §11.0 "Revalidation"; ruling R16).
//
// Tells the Next.js site to refresh public pages after a change, so students never see stale
// offers. Edge Functions in this repo call `_shared/revalidate.ts` directly (no
// function-to-function hop); this endpoint is the same call behind the shared secret for any
// other internal caller.
//
//   POST /functions/v1/revalidate-web   header x-revalidate-secret
//   RevalidateReq { tags } → 200 RevalidateRes { revalidated, tags }
//
// In order:
//   1. Auth: `x-revalidate-secret` compared in constant time with REVALIDATE_SECRET (≥ 32
//      characters, env.ts) → otherwise 401 `unauthenticated`, before the body is read. A
//      missing secret on the server is a ConfigError (500): it never authenticates.
//   2. Body: RevalidateReq (1–50 Appendix A2 tags: `offer:{uuid}`, `branch:{uuid}`,
//      `business:{slug}`, `city:{slug}`) → 422 `validation_failed`; > 64 KiB → 413.
//   3. revalidateTags (POST `${WEB_URL}/api/revalidate`, one background retry after 30 s on
//      failure, Sentry issue `revalidate_failed`).
//   4. Always 200 once authenticated and valid ("never fails the caller"): `revalidated` says
//      whether the first attempt was accepted; `tags` is how many distinct tags were sent.
//
// Idempotency: none (documented exception next to cron-dispatch, Part 1 §1.6): the caller is
// internal, and revalidation changes no STUCO state and is naturally repeatable.
// Rate limit: none (secret-gated). Maintenance: skipped (not an app caller; public pages must
// still refresh during an app maintenance window).
// Tag values are never logged.

import { RevalidateReq, type RevalidateRes } from "@stuco/core/schemas/admin.ts";
import { secretsEqual } from "../_shared/crypto.ts";
import { revalidateSecret } from "../_shared/env.ts";
import { ApiError } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { cleanTags, REVALIDATE_SECRET_HEADER, revalidateTags } from "../_shared/revalidate.ts";
import { ok } from "../_shared/result.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "revalidate-web",
  methods: ["POST"],
  maintenance: "skip",
} as const satisfies ServeOptions;

export const handler: Handler = async (ctx) => {
  const expected = revalidateSecret();
  if (!(await secretsEqual(ctx.req.headers.get(REVALIDATE_SECRET_HEADER), expected))) {
    throw new ApiError("unauthenticated");
  }
  ctx.log.userType = "service";
  const body = await parseBody(ctx, RevalidateReq);
  const tags = cleanTags(body.tags);
  const revalidated = await revalidateTags(ctx, tags);
  const data: RevalidateRes = { revalidated, tags: tags.length };
  return ok(data);
};
