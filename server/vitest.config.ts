import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    fileParallelism: false,
    hookTimeout: 60000,
    testTimeout: 20000,
  },
});
