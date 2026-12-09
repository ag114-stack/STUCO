// @stuco/core root entry. Modules are exposed as namespaces because domain types and zod
// schemas deliberately share names (e.g. `Audience`). Prefer the subpath exports
// (`@stuco/core/qr`, `@stuco/core/schemas`, ...) in application code.
export * as analytics from "./analytics/index.ts";
export * as constants from "./constants/index.ts";
export * as domain from "./domain/index.ts";
export * as flags from "./flags/index.ts";
export * as qr from "./qr/index.ts";
export * as schemas from "./schemas/index.ts";
export * as time from "./time/index.ts";
