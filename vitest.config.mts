import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? "";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./tests/support/empty.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    pool: "forks",
    // A shared PostgreSQL database cannot be reset by several files at once.
    fileParallelism: testDatabaseUrl === "",
    testTimeout: 30000,
    hookTimeout: 60000,
    env: {
      PGLITE_DATA_DIR: "memory",
      DATABASE_URL: testDatabaseUrl,
      DEMO_MODE: "true",
      DELIVERY_WORKER_INLINE: "false",
      WEBHOOK_TIMEOUT_MS: "2000",
      WEBHOOK_RETRY_BASE_MS: "1000",
      WEBHOOK_MAX_ATTEMPTS: "3",
      AGENT_API_KEYS: "",
      AGENT_API_KEY: "",
      WEBHOOK_URL: "",
      WEBHOOK_SIGNING_SECRET: "",
      INTAKE_AGENT_URL: "",
      INTAKE_AGENT_TOKEN: "",
      BUILD_AGENT_URL: "",
      BUILD_AGENT_TOKEN: "",
    },
  },
});
