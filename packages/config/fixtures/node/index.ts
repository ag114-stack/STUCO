import { createHash } from "node:crypto";
export const digest = createHash("sha256").update("stuco").digest("hex");
