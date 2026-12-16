import { config as loadEnv } from "dotenv";
import { defineConfig } from "vitest/config";

// Tests read the same .env as the app, then override DATABASE_URL so a stray
// TRUNCATE can never reach the development database.
loadEnv({ path: "../.env" });
loadEnv({ path: ".env" });

// The real .env holds live Facebook Page tokens. Blank every one so no test can
// post to a real Page. Blank rather than deleted: config.ts re-reads .env, and
// dotenv only skips keys that already exist.
const NO_LIVE_META = Object.fromEntries(
  Object.keys(process.env)
    .filter((k) => /META_(PAGE_ID|ACCESS_TOKEN|IG_BUSINESS_ID)$/.test(k))
    .map((k) => [k, ""]),
);

// The same for the Google OAuth client: with it present, GA4 and Search Console
// report live and a test could exchange tokens with the real Google account.
// Suites that need it (oauthCallback) set their own fake values.
const NO_LIVE_GOOGLE = { GOOGLE_OAUTH_CLIENT_ID: "", GOOGLE_OAUTH_CLIENT_SECRET: "" };

export default defineConfig({
  test: {
    env: {
      ...NO_LIVE_META,
      ...NO_LIVE_GOOGLE,
      // Kairo off and keyless: no test may reach Grok. Suites inject a mock model.
      XAI_API_KEY: "",
      ORCHESTRATOR: "",
      DATABASE_URL: process.env.DATABASE_URL_TEST ?? "",
      // The security suite needs these present; assertSecurityConfig fails closed.
      API_KEY: process.env.API_KEY ?? "test-api-key-at-least-32-characters-long",
      WEBHOOK_SECRET: process.env.WEBHOOK_SECRET ?? "test-webhook-secret-at-least-32-chars-long",
      CORS_ORIGINS: process.env.CORS_ORIGINS ?? "http://localhost:3000",
      // The credential vault is optional in production but must be present for
      // its own suite. A fixed test key keeps the suite deterministic.
      CREDENTIAL_KEY:
        process.env.CREDENTIAL_KEY ?? "5c1f4a2e9d70b83c6a15e0f27d4b98c3e6a70f1d52b8c94e03a6d1f782b5c40e",
    },
    // Every repository test shares one Postgres database. Run files serially or
    // they truncate each other's rows mid-test.
    fileParallelism: false,
    // The security suite's beforeAll cold-imports the whole app graph (express,
    // supertest, orchestrator, 15 providers, pg) through tsx and then runs
    // migrations. That is real work, and it exceeds vitest's 10s default on a
    // cold cache — which presented as 40 silently *skipped* tests rather than a
    // failure, the worst possible way for a security suite to stop running.
    hookTimeout: 30_000,
  },
});
