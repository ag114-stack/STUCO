// `business-signup` (API Part 2 §9.3; wizard map §9.1 steps 1 and 3; Part 1 §1.10).
// PRQ: BP-05, BP-06, BP-07, BP-12, BP-87 · F09, F37. Bath Lite Flow 13 (owner path only).
//
// POST, any Supabase session (verify_jwt: true). Two modes:
//
// - `check` (read only, no idempotency) runs at wizard step 1, before the account exists
//   (§9.1), so it also accepts an **anonymous** session. Anonymous callers must send a
//   `captcha_token` (Turnstile, verified server-side); every caller counts against two
//   provisional limits (CHECK_LIMITS below: per salted IP hash and per user), because the
//   §9.3 "5 per hour per IP + CAPTCHA" row is spent by `create` and the wizard checks more
//   than once (core RATE_LIMITS `business-signup.check.ip` / `.user`). Result: duplicate Google place, then brand match
//   among approved businesses, else `clear`. There is no SQL function for this yet, so it
//   reads the tables with the service client and returns only what §9.3 allows. A duplicate
//   names the business only when it is approved and live (public anyway); for a pending,
//   rejected or suspended business `business_name` is "" so the check cannot be used to list
//   unpublished names. Brand match here is "same website host" or "same normalised name
//   (slug)"; the spec's chain hint and trigram ≥ 0.6 need a `svc_business_signup_check` RPC
//   (reported as a database gap).
// - `create` (idempotent, §1.6): one transaction in `public.svc_business_signup`
//   (0017_service_rpcs.sql:348): business_users row, business (pending, free), first branch
//   (pending), owner team member, audit row and admin queue broadcast. Returns 201
//   `{ result: "created", business_id, branch_id, slug, owner_confirmed }`.
//
// Order for `create` (the server decides every limit, CLAUDE.md rule 1):
//   1. requireUser (401); anonymous sessions (staff devices, wizard step 1) → 403 `forbidden`.
//   2. Body validated (422) — the mode decides whether idempotency applies.
//   3. 5 per hour per IP (RATE_LIMITS["business-signup"], subject = salted ipHash, never the IP).
//   4. withIdempotency (Idempotency-Key required), then inside it:
//      a. `i_am: "manager"` (acting owner, F37 B) → 403 `feature_disabled`: the acting-owner path
//         is LATER in Bath Lite (bath-lite-scope.md Flow 13; Stage F decisions "Out of scope"),
//         and 0021 has no D62 support. It is a valid request switched off at launch, so
//         `feature_disabled` (§1.12) rather than `validation_failed`.
//      b. A confirmed login email (Supabase Auth, read from the verified user, never the body)
//         → otherwise 422 `validation_failed` with `details.missing: ["email_confirmed"]`, the
//         same shape `svc_business_submit` uses.
//      c. A client `google_place_id` is used only to **refuse**: when a live branch already has
//         it → 409 `duplicate_place`. It is never sent to SQL, because `private.insert_branch`
//         sets `address_verified = (google_place_id is not null)` and the client must not decide
//         that its own address is verified, nor squat a competitor's place id (Stage F security
//         review). Every self-service branch is therefore flagged for the admin address check
//         (BP-07) until the place id is resolved server-side through Google Places
//         (`places-proxy`, Stage G; recorded as an open question).
//      d. Cloudflare Turnstile (`captcha_token`), always required: the wizard is the web portal
//         (backend-supabase.md §business-signup), and the client header is not proof of a
//         mobile app. Checked after the cheap refusals so a single-use token is not spent on them.
//      e. City: the city whose name matches the branch town (server-side; null when none, so an
//         admin sets it on review). The client never sends a city id.
//      f. Slug: from the display name, made unique (`costa-2`) against existing business slugs,
//         `reserved_slugs` and city slugs, then retried on a `slug_taken` / `slug_reserved`
//         race (OQ-GAP-34: "the server picks another automatically").
//      g. `business.website` and `business.phone` are written to the new business with the
//         service client straight after the RPC (`svc_business_signup` has no parameters for
//         them; reported). Best effort: a failure here must not fail the request, because the
//         business already exists and a retry would create a second one; both stay editable.
// Errors: `duplicate_place` (409), `slug_reserved` / `slug_taken` (only after the retries),
// `validation_failed`, `feature_disabled`, `rate_limited`, `forbidden`.
// Not stored anywhere: `contact.role_title` (no column exists) and `partner_code` (P2, PTR-10)
// — both reported as database gaps.

import { z } from "zod";
import { RATE_LIMITS } from "@stuco/core/constants/index.ts";
import { BUSINESS_TYPE_VALUES } from "@stuco/core/domain/enums.ts";
import { requireUser, type AuthedUser } from "../_shared/auth.ts";
import type { RequestContext } from "../_shared/context.ts";
import { ipHash } from "../_shared/crypto.ts";
import { rpc, serviceClient } from "../_shared/db.ts";
import { ApiError, apiErrorFromPostgrest } from "../_shared/errors.ts";
import type { Handler, ServeOptions } from "../_shared/http.ts";
import { requireIdempotencyKey, withIdempotency } from "../_shared/idempotency.ts";
import { enforceRateLimit } from "../_shared/rate-limit.ts";
import { ok } from "../_shared/result.ts";
import { verifyTurnstile } from "../_shared/turnstile.ts";
import { parseBody } from "../_shared/validate.ts";

export const options = {
  name: "business-signup",
  methods: ["POST"],
  clientVersion: true,
} as const satisfies ServeOptions;

// ---------- Request (Part 2 §9.3) ----------

const Uuid = z.uuid();
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const HhMm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, "Use HH:MM.");

/** Opening hours `{"mon":[["08:00","14:00"]], …}` in local time, 24 h (0004 branches.opening_hours). */
export const OpeningHours = z.partialRecord(z.enum(DAYS), z.array(z.tuple([HhMm, HhMm])).max(4)).default({});

/** Part 2 §9.3 BranchInput. Coordinates are range-checked so PostGIS never sees nonsense. */
export const BranchInput = z.object({
  name: z.string().trim().min(2).max(60),
  address_line1: z.string().trim().min(1).max(120),
  address_line2: z.string().trim().max(120).optional(),
  town: z.string().trim().min(1).max(60),
  postcode: z.string().trim().min(1).max(12),
  country_code: z
    .string()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .transform((c) => c.toUpperCase()),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  google_place_id: z.string().trim().min(1).max(300).optional(), // absent = manual entry
  opening_hours: OpeningHours,
  phone: z.string().trim().max(20).optional(),
});
export type BranchInput = z.output<typeof BranchInput>;

export const CheckReq = z.object({
  mode: z.literal("check"),
  google_place_id: z.string().trim().min(1).max(300).optional(),
  name: z.string().trim().min(1).max(100),
  website: z.string().trim().max(300).optional(),
  captcha_token: z.string().max(2048).optional(), // required for anonymous sessions
});

export const CreateReq = z.object({
  mode: z.literal("create"),
  business: z.object({
    display_name: z.string().trim().min(2).max(60),
    type: z.enum(BUSINESS_TYPE_VALUES),
    category_id: Uuid,
    website: z.url().max(300).optional(),
    phone: z.string().trim().max(20).optional(),
  }),
  branch: BranchInput,
  contact: z.object({
    full_name: z.string().trim().min(1).max(80),
    role_title: z.string().trim().max(60),
    phone: z.string().trim().min(1).max(20),
  }),
  i_am: z.enum(["owner", "manager"]),
  partner_code: z.string().max(40).optional(), // P2 (PTR-10): accepted, not used
  captcha_token: z.string().max(2048).optional(),
});

export const BusinessSignupReq = z.discriminatedUnion("mode", [CheckReq, CreateReq]);

// ---------- Response (Part 2 §9.3) ----------

export const BusinessSignupRes = z.union([
  z.object({ result: z.literal("clear") }),
  z.object({ result: z.literal("duplicate_place"), business_name: z.string() }),
  z.object({
    result: z.literal("brand_match"),
    business_id: Uuid,
    brand_name: z.string(),
    logo_url: z.string().nullable(),
  }),
  z.object({
    result: z.literal("created"),
    business_id: Uuid,
    branch_id: Uuid,
    slug: z.string(),
    owner_confirmed: z.boolean(),
  }),
]);
export type BusinessSignupRes = z.output<typeof BusinessSignupRes>;

/** `svc_business_signup` result (0017_service_rpcs.sql:386). */
const SvcSignupResult = z.object({ business_id: Uuid, branch_id: Uuid, owner_confirmed: z.boolean() });

// ---------- Helpers ----------

/** Slug shape enforced by `businesses.slug` / `branches.slug` (0004_businesses.sql). */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SLUG_BASE_MAX = 50; // leaves room for a `-NNN` suffix
const SLUG_ATTEMPTS = 4;

/** URL-safe slug from a name: accents dropped, `&` → `and`, runs of other characters → `-`. */
export function slugify(name: string, fallback = "business"): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_BASE_MAX)
    .replace(/-+$/g, "");
  return SLUG.test(slug) ? slug : fallback;
}

/** First of `base`, `base-2`, `base-3`, … that is not in `taken`. */
export function firstFreeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Website host for brand matching (`www.` dropped), or null when it is not a URL. */
export function websiteHost(website: string | null | undefined): string | null {
  if (website === null || website === undefined || website.trim() === "") return null;
  const raw = website.trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
  } catch {
    return null;
  }
}

function normaliseName(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

const SlugRows = z.array(z.object({ slug: z.string() }));

async function selectRows<S extends z.ZodType>(
  promise: PromiseLike<{ data: unknown; error: { code: string | null; message: string } | null }>,
  schema: S,
  what: string,
): Promise<z.output<S>> {
  const { data, error } = await promise;
  if (error) throw apiErrorFromPostgrest(error);
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new ApiError("internal_error", { cause: `${what} shape` });
  return parsed.data;
}

/** Slugs already used by businesses, reserved, or used by a city, that start with `base`. */
async function takenSlugs(ctx: RequestContext, base: string): Promise<Set<string>> {
  const svc = serviceClient(ctx);
  const pattern = `${base}%`; // `base` matches SLUG, so it holds no LIKE wildcards
  const [businesses, reserved, cities] = await Promise.all([
    selectRows(svc.from("businesses").select("slug").like("slug", pattern), SlugRows, "businesses"),
    selectRows(svc.from("reserved_slugs").select("slug").like("slug", pattern), SlugRows, "reserved_slugs"),
    selectRows(svc.from("cities").select("slug").like("slug", pattern), SlugRows, "cities"),
  ]);
  const own = new RegExp(`^${base}(-\\d+)?$`);
  return new Set(
    [...businesses, ...reserved, ...cities].map((r) => r.slug.toLowerCase()).filter((s) => own.test(s)),
  );
}

const CityRows = z.array(
  z.object({ id: Uuid, name: z.string(), timezone: z.string().nullable().optional() }),
);

/** The city whose name equals the branch town (case- and accent-insensitive), or null. */
async function cityForTown(
  ctx: RequestContext,
  town: string,
): Promise<z.output<typeof CityRows>[number] | null> {
  const rows = await selectRows(
    serviceClient(ctx).from("cities").select("id, name, timezone"),
    CityRows,
    "cities",
  );
  const wanted = normaliseName(town);
  return rows.find((c) => normaliseName(c.name) === wanted) ?? null;
}

// ---------- check ----------

const DuplicateRows = z.array(z.object({ business_id: Uuid, deleted_at: z.string().nullable().optional() }));

/**
 * Provisional limits for `check` (no number in §9.3; core RATE_LIMITS, recorded as an open
 * question). Their own key prefix, so `check` never spends `create`'s 5-per-hour IP allowance.
 */
export const CHECK_LIMITS = {
  ip: RATE_LIMITS["business-signup.check.ip"],
  user: RATE_LIMITS["business-signup.check.user"],
} as const;

/** The business id of a live branch at `placeId`, or null. */
async function branchAtPlace(ctx: RequestContext, placeId: string): Promise<string | null> {
  const rows = await selectRows(
    serviceClient(ctx)
      .from("branches")
      .select("business_id, deleted_at")
      .eq("google_place_id", placeId)
      .is("deleted_at", null)
      .limit(1),
    DuplicateRows,
    "branches",
  );
  return rows.find((r) => (r.deleted_at ?? null) === null)?.business_id ?? null;
}

const BusinessNameRows = z.array(
  z.object({
    display_name: z.string(),
    status: z.string(),
    deleted_at: z.string().nullable().optional(),
  }),
);
const BrandRows = z.array(
  z.object({
    id: Uuid,
    display_name: z.string(),
    slug: z.string(),
    logo_url: z.string().nullable(),
    website: z.string().nullable(),
    status: z.string(),
    deleted_at: z.string().nullable().optional(),
  }),
);

async function check(ctx: RequestContext, body: z.output<typeof CheckReq>): Promise<BusinessSignupRes> {
  const svc = serviceClient(ctx);

  if (body.google_place_id !== undefined) {
    const businessId = await branchAtPlace(ctx, body.google_place_id);
    if (businessId !== null) {
      ctx.log.entityId = businessId;
      const names = await selectRows(
        svc.from("businesses").select("display_name, status, deleted_at").eq("id", businessId).limit(1),
        BusinessNameRows,
        "businesses",
      );
      const owner = names[0];
      const visible =
        owner !== undefined && owner.status === "approved" && (owner.deleted_at ?? null) === null;
      return { result: "duplicate_place", business_name: visible ? owner.display_name : "" };
    }
  }

  const columns = "id, display_name, slug, logo_url, website, status, deleted_at";
  const approved = (rows: z.output<typeof BrandRows>) =>
    rows.filter((r) => r.status === "approved" && (r.deleted_at ?? null) === null);

  const host = websiteHost(body.website);
  if (host !== null) {
    const rows = await selectRows(
      svc
        .from("businesses")
        .select(columns)
        .eq("status", "approved")
        .is("deleted_at", null)
        .ilike("website", `%${host.replace(/[%_\\]/g, "")}%`)
        .limit(20),
      BrandRows,
      "businesses",
    );
    const match = approved(rows).find((r) => websiteHost(r.website) === host);
    if (match !== undefined) return brandMatch(ctx, match);
  }

  const base = slugify(body.name, "");
  if (base !== "") {
    const rows = await selectRows(
      svc
        .from("businesses")
        .select(columns)
        .eq("status", "approved")
        .is("deleted_at", null)
        .like("slug", `${base}%`)
        .limit(20),
      BrandRows,
      "businesses",
    );
    const match = approved(rows).find((r) => slugify(r.display_name, "") === base);
    if (match !== undefined) return brandMatch(ctx, match);
  }

  return { result: "clear" };
}

function brandMatch(ctx: RequestContext, row: z.output<typeof BrandRows>[number]): BusinessSignupRes {
  ctx.log.entityId = row.id;
  return { result: "brand_match", business_id: row.id, brand_name: row.display_name, logo_url: row.logo_url };
}

// ---------- create ----------

function branchJson(branch: BranchInput, cityId: string | null, timezone: string | null) {
  return {
    name: branch.name,
    slug: slugify(branch.name, "main"),
    address_line1: branch.address_line1,
    address_line2: branch.address_line2 ?? null,
    town: branch.town,
    postcode: branch.postcode,
    country_code: branch.country_code,
    lat: branch.lat,
    lng: branch.lng,
    opening_hours: branch.opening_hours,
    phone: branch.phone ?? null,
    google_place_id: null, // never trusted from the client (header step 4c)
    city_id: cityId,
    ...(timezone === null ? {} : { timezone }),
  };
}

/**
 * Writes `website` and `phone` to the new business (header step 4g). Best effort: the business
 * exists already, so a failure is swallowed rather than turned into a retry that would create a
 * second business. Neither value is logged.
 */
async function saveContactDetails(
  ctx: RequestContext,
  businessId: string,
  business: z.output<typeof CreateReq>["business"],
): Promise<void> {
  const patch: Record<string, string> = {};
  if (business.website !== undefined) patch["website"] = business.website;
  if (business.phone !== undefined && business.phone !== "") patch["phone"] = business.phone;
  if (Object.keys(patch).length === 0) return;
  try {
    await serviceClient(ctx).from("businesses").update(patch).eq("id", businessId);
  } catch {
    // Network failure after the commit: same reasoning as an error result (see above).
  }
}

async function create(
  ctx: RequestContext,
  user: AuthedUser,
  body: z.output<typeof CreateReq>,
): Promise<BusinessSignupRes> {
  if (body.i_am !== "owner") throw new ApiError("feature_disabled");

  // The login email comes from Supabase Auth (requireUser), never from the request body.
  if (!user.emailConfirmed || user.email === null) {
    throw new ApiError("validation_failed", { details: { missing: ["email_confirmed"] } });
  }

  if (body.branch.google_place_id !== undefined) {
    const existing = await branchAtPlace(ctx, body.branch.google_place_id);
    if (existing !== null) throw new ApiError("duplicate_place");
  }

  await verifyTurnstile(ctx, body.captcha_token, { idempotencyKey: requireIdempotencyKey(ctx) });

  const city = await cityForTown(ctx, body.branch.town);
  const base = slugify(body.business.display_name);
  const taken = await takenSlugs(ctx, base);
  const branch = branchJson(body.branch, city?.id ?? null, city?.timezone ?? null);

  for (let attempt = 1; ; attempt++) {
    const slug = firstFreeSlug(base, taken);
    try {
      const raw = await rpc(serviceClient(ctx), "svc_business_signup", {
        p_user: user.id,
        p_full_name: body.contact.full_name,
        p_email: user.email,
        p_phone: body.contact.phone,
        p_display_name: body.business.display_name,
        p_slug: slug,
        p_type: body.business.type,
        p_category: body.business.category_id,
        p_is_owner: true,
        p_branch: branch,
      });
      const parsed = SvcSignupResult.safeParse(raw);
      if (!parsed.success) throw new ApiError("internal_error", { cause: "svc_business_signup shape" });
      ctx.log.entityId = parsed.data.business_id;
      await saveContactDetails(ctx, parsed.data.business_id, body.business);
      return {
        result: "created",
        business_id: parsed.data.business_id,
        branch_id: parsed.data.branch_id,
        slug,
        owner_confirmed: parsed.data.owner_confirmed,
      };
    } catch (thrown) {
      const race =
        thrown instanceof ApiError && (thrown.code === "slug_taken" || thrown.code === "slug_reserved");
      if (!race || attempt >= SLUG_ATTEMPTS) throw thrown;
      taken.add(slug);
    }
  }
}

// ---------- Handler ----------

export const handler: Handler = async (ctx) => {
  const user = await requireUser(ctx);
  const body = await parseBody(ctx, BusinessSignupReq);

  if (body.mode === "check") {
    await enforceRateLimit(ctx, "business-signup.check.ip", await ipHash(ctx));
    await enforceRateLimit(ctx, "business-signup.check.user", user.id);
    if (user.isAnonymous) await verifyTurnstile(ctx, body.captcha_token);
    return ok(await check(ctx, body));
  }

  if (user.isAnonymous) throw new ApiError("forbidden");
  await enforceRateLimit(ctx, "business-signup", await ipHash(ctx));
  return withIdempotency(ctx, { userId: user.id }, async () =>
    ok(await create(ctx, user, body), { status: 201 }),
  );
};
