import { defineProject } from "vitest/config";

export default defineProject({
  test: {
    name: "@stuco/core",
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text-summary", "text"],
      // The QR module is security-critical: every line and branch must be exercised.
      thresholds: {
        "src/qr/**/*.ts": { lines: 100, branches: 100, functions: 100, statements: 100 },
      },
    },
  },
});
