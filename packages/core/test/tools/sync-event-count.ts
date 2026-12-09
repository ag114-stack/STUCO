// Rewrites the generated event count in docs/architecture/analytics-events.md from the
// @stuco/core dictionary (D69; founder decisions 2026-12-08 §2.8). Only the text between
// `<!-- generated:event-count -->` and `<!-- /generated:event-count -->` changes.
// Run: pnpm --filter @stuco/core docs:event-count (Node 22 strips the types).
// The drift test (test/analytics/catalogue-drift.test.ts) fails when the header is stale.

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ANALYTICS_EVENT_COUNTS, formatEventCountSentence } from "../../src/analytics/events.ts";
import { replaceGeneratedEventCount } from "./event-count.ts";

const doc = fileURLToPath(new URL("../../../../docs/architecture/analytics-events.md", import.meta.url));
const before = readFileSync(doc, "utf8");
const after = replaceGeneratedEventCount(before, formatEventCountSentence(ANALYTICS_EVENT_COUNTS));
if (after === before) {
  process.stdout.write("analytics-events.md event count is up to date\n");
} else {
  writeFileSync(doc, after);
  process.stdout.write("analytics-events.md event count updated\n");
}
