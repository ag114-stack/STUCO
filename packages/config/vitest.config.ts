import { defineProject } from "vitest/config";

export default defineProject({
  test: { name: "@stuco/config", include: ["test/**/*.test.ts"] },
});
