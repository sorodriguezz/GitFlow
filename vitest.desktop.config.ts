import { defineConfig } from "vitest/config";

/** The suites that need the real application: `pnpm test:desktop`. */
export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Each file opens an app of its own; two at a time is what a laptop takes without skewing timings.
    maxWorkers: 2,
  },
});
