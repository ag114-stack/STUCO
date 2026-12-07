import { defineProject } from "vitest/config";

export default defineProject({
  test: { name: "@stuco/api", include: ["test/**/*.test.ts"] },
});
