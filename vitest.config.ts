import { defineConfig } from "vitest/config";

// One Vitest run across the workspace (`pnpm vitest`), or per package via `pnpm test` (Turbo).
export default defineConfig({
  test: {
    projects: ["packages/*/vitest.config.ts"],
  },
});
