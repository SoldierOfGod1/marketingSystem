import { config as loadEnv } from "dotenv";
import { defineConfig } from "vitest/config";

// Tests read the same .env as the app, then override DATABASE_URL so a stray
// TRUNCATE can never reach the development database.
loadEnv({ path: "../.env" });
loadEnv({ path: ".env" });

export default defineConfig({
  test: {
    env: {
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? "",
      // The security suite needs these present; assertSecurityConfig fails closed.
      API_KEY: process.env.API_KEY ?? "test-api-key-at-least-32-characters-long",
      WEBHOOK_SECRET: process.env.WEBHOOK_SECRET ?? "test-webhook-secret-at-least-32-chars-long",
      CORS_ORIGINS: process.env.CORS_ORIGINS ?? "http://localhost:3000",
    },
    // Every repository test shares one Postgres database. Run files serially or
    // they truncate each other's rows mid-test.
    fileParallelism: false,
  },
});
