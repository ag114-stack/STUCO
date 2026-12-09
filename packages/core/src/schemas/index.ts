/**
 * Zod request/response schemas shared by the apps and the Edge Functions (API Part 1 §1.9).
 * Objects strip unknown keys (zod 4 default), so newer apps keep working with older servers.
 */
export * from "./common.ts";
export * from "./shared.ts";
export * from "./auth.ts";
export * from "./redemption.ts";
export * from "./business.ts";
export * from "./discovery.ts";
export * from "./partner.ts";
export * from "./privacy.ts";
export * from "./admin.ts";
export * from "./growth.ts";
export * from "./cases.ts";
export * from "./integrations.ts";
