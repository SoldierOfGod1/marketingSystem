/**
 * Central configuration + credential registry.
 *
 * Every integration reads its keys from here. When a key is absent the
 * corresponding provider automatically runs in `mock` mode so the whole
 * system boots with zero setup. Drop the key in `.env` to go live.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { deriveKey } from "./core/security/credentialCrypto.js";

// `import "dotenv/config"` resolves .env from process.cwd(), which is server/
// when you run `npm run dev` — but the .env lives at the repo root so the
// dashboard can share it. Resolve both explicitly, relative to this file, so
// the working directory stops mattering. Neither call overwrites a variable
// already set in the real environment.
const HERE = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.join(HERE, "..", "..", ".env") }); // repo root
loadEnv({ path: path.join(HERE, "..", ".env") }); // server/.env, if one exists

const env = (k: string): string | undefined => {
  const v = process.env[k];
  return v && v.trim().length > 0 ? v.trim() : undefined;
};

/** Parse a comma-separated env var into a trimmed, non-empty list. */
const envList = (k: string): readonly string[] =>
  (env(k) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

export const config = {
  env: env("NODE_ENV") ?? "development",
  port: Number(env("PORT") ?? 4000),
  logLevel: env("LOG_LEVEL") ?? "info",

  // Tenancy — businesses are registered from businesses/{slug}/business.json.
  /** Slug used when a request does not name a business. */
  defaultBusinessSlug: env("DEFAULT_BUSINESS_SLUG") ?? "expressbnb",
  /**
   * Insert demo CRM rows on boot so a fresh dashboard is not blank.
   * Off in production — nobody wants a fake contact in a real pipeline.
   */
  seedDemoData: (env("SEED_DEMO_DATA") ?? (env("NODE_ENV") === "production" ? "false" : "true")) === "true",

  // Security — see assertSecurityConfig(); the server refuses to boot without these.
  apiKey: env("API_KEY"),
  corsOrigins: envList("CORS_ORIGINS"),
  rateLimitWindowMs: Number(env("RATE_LIMIT_WINDOW_MS") ?? 60_000),
  rateLimitMax: Number(env("RATE_LIMIT_MAX") ?? 120),
  /**
   * Number of trusted reverse-proxy hops in front of this server.
   *
   * Defaults to 0 — meaning `X-Forwarded-For` is IGNORED and `req.ip` is the
   * real socket address. Only raise this when the server is genuinely
   * unreachable except through that many proxies; otherwise any direct client
   * can forge `X-Forwarded-For` to reset its rate-limit bucket and poison the
   * audit log.
   */
  trustProxyHops: Number(env("TRUST_PROXY_HOPS") ?? 0),

  // Core / Orchestration layer
  anthropicApiKey: env("ANTHROPIC_API_KEY"),
  anthropicModel: env("ANTHROPIC_MODEL") ?? "claude-opus-4-8",
  /**
   * Which backend generates copy.
   *
   * `agent` drives the local Claude Code CLI through the Agent SDK, so drafting
   * is billed against the operator's Claude subscription. `off` forces the
   * deterministic mock.
   *
   * Off by default under test. Subscription auth is *ambient* — a developer's
   * Claude Code login is always present — so unlike an API key, its absence
   * cannot be what keeps the suite offline. Without this the tests would spawn a
   * CLI and bill a real model on every run.
   */
  claudeBackend: ((env("CLAUDE_BACKEND") ?? (env("NODE_ENV") === "test" ? "off" : "agent")) === "agent"
    ? "agent"
    : "off") as "agent" | "off",
  /**
   * Kairo, the Grok orchestrator. Off unless ORCHESTRATOR=grok and an xAI key
   * are both set, so removing either line restores the system exactly as it
   * was. Kairo can only read and draft: everything it produces is a pending
   * approval, and the budgets stop a runaway loop from running up a bill.
   */
  xaiApiKey: env("XAI_API_KEY"),
  kairo: {
    enabled: env("ORCHESTRATOR") === "grok",
    model: env("KAIRO_MODEL") ?? "grok-4.7",
    /** Model calls per run; each may make several tool calls. */
    maxSteps: Number(env("KAIRO_MAX_STEPS") ?? 12),
    maxRunUsd: Number(env("KAIRO_MAX_RUN_USD") ?? 0.5),
    maxDayUsd: Number(env("KAIRO_MAX_DAY_USD") ?? 3),
    /** Hours between scheduled briefs for each business; 0 turns them off. */
    scheduleHours: Number(env("KAIRO_SCHEDULE_HOURS") ?? 24),
    /** List prices for grok-4.7 (USD per million tokens); override for another model. */
    inputUsdPerM: Number(env("KAIRO_INPUT_USD_PER_M") ?? 2),
    outputUsdPerM: Number(env("KAIRO_OUTPUT_USD_PER_M") ?? 6),
  },
  redisUrl: env("REDIS_URL"), // when set, BullMQ is used instead of the in-memory queue
  databaseUrl: env("DATABASE_URL"), // required — Postgres is the only backend
  orchestratorIntervalMs: Number(env("ORCHESTRATOR_INTERVAL_MS") ?? 15000),
  /**
   * How often to pull measurements from GA4 and Search Console.
   *
   * Hourly by default, which is far more often than either source updates —
   * Search Console lags days, GA4 restates for up to 48 hours. The frequency is
   * not about freshness but about recovery: a cycle missed to an expired token
   * costs an hour rather than a day, and re-ingest is idempotent so the extra
   * cycles cost nothing but a few API calls well inside quota.
   */
  metricsIngestIntervalMs: Number(env("METRICS_INGEST_INTERVAL_MS") ?? 3_600_000),
  webhookSecret: env("WEBHOOK_SECRET"),
  /**
   * Master key for the credential vault (32 bytes hex).
   *
   * Optional, unlike API_KEY and WEBHOOK_SECRET: without it the system runs
   * exactly as before, with providers configured from .env. It is only needed
   * to connect accounts from the dashboard. When it *is* set it must be a real
   * key — a malformed one throws at boot rather than at the moment someone
   * tries to read a token.
   */
  credentialKey: env("CREDENTIAL_KEY"),

  // Social Media layer
  metaAccessToken: env("META_ACCESS_TOKEN"),
  metaPageId: env("META_PAGE_ID"),
  instagramBusinessId: env("INSTAGRAM_BUSINESS_ID"),
  tiktokAccessToken: env("TIKTOK_ACCESS_TOKEN"),
  youtubeApiKey: env("YOUTUBE_API_KEY"),
  bufferAccessToken: env("BUFFER_ACCESS_TOKEN"),

  /**
   * Google OAuth application credentials, shared by GA4 and Search Console.
   *
   * Per application, not per business: one Google Cloud project authorises all
   * three, and each business then grants it access to its own property. The
   * per-business refresh tokens live in the credential vault.
   */
  googleOAuthClientId: env("GOOGLE_OAUTH_CLIENT_ID"),
  googleOAuthClientSecret: env("GOOGLE_OAUTH_CLIENT_SECRET"),
  /**
   * Where Google returns the browser after consent.
   *
   * Must match a redirect URI registered on the OAuth client byte for byte.
   * Defaults to this server's own callback, which is right for local use; a
   * deployment behind a domain has to set it, because Google compares the
   * string rather than resolving it.
   */
  googleOAuthRedirectUri: env("GOOGLE_OAUTH_REDIRECT_URI"),

  // Local SEO layer
  googleAccessToken: env("GOOGLE_ACCESS_TOKEN"),
  googleBusinessAccountId: env("GOOGLE_BUSINESS_ACCOUNT_ID"),
  googleBusinessLocationId: env("GOOGLE_BUSINESS_LOCATION_ID"),
  googleMapsApiKey: env("GOOGLE_MAPS_API_KEY"),

  // Ads layer
  metaAdAccountId: env("META_AD_ACCOUNT_ID"),
  googleAdsDeveloperToken: env("GOOGLE_ADS_DEVELOPER_TOKEN"),
  googleAdsCustomerId: env("GOOGLE_ADS_CUSTOMER_ID"),

  // Content layer
  wordpressBaseUrl: env("WORDPRESS_BASE_URL"),
  wordpressUsername: env("WORDPRESS_USERNAME"),
  wordpressAppPassword: env("WORDPRESS_APP_PASSWORD"),

  // Operations layer
  twilioAccountSid: env("TWILIO_ACCOUNT_SID"),
  twilioAuthToken: env("TWILIO_AUTH_TOKEN"),
  twilioFromNumber: env("TWILIO_FROM_NUMBER"),
  sendgridApiKey: env("SENDGRID_API_KEY"),
  sendgridFromEmail: env("SENDGRID_FROM_EMAIL"),
} as const;

export type Config = typeof config;

/** Minimum length we accept for a shared secret. */
const MIN_SECRET_LENGTH = 32;

/** Obvious placeholders that are long enough to pass a length check. */
const WEAK_SECRETS = ["changeme", "secret", "password", "your-api-key", "replace-me"];

/**
 * Reject secrets that are long but trivially guessable — a single repeated
 * character, or a known placeholder. Length alone is not entropy.
 */
function isWeakSecret(secret: string): boolean {
  if (/^(.)\1+$/.test(secret)) return true;
  const lower = secret.toLowerCase();
  return WEAK_SECRETS.some((weak) => lower.includes(weak));
}

/**
 * Fail-closed startup validation.
 *
 * There is deliberately no "open in development" mode: a silently-permissive
 * default is exactly how the old webhook verifier ended up accepting every
 * request. Missing or weak secrets stop the process instead.
 */
export function assertSecurityConfig(cfg: Config = config): void {
  const problems: string[] = [];

  if (!cfg.apiKey) {
    problems.push("API_KEY is required (generate one: openssl rand -hex 32)");
  } else if (cfg.apiKey.length < MIN_SECRET_LENGTH) {
    problems.push(`API_KEY must be at least ${MIN_SECRET_LENGTH} characters`);
  } else if (isWeakSecret(cfg.apiKey)) {
    problems.push("API_KEY looks like a placeholder — use: openssl rand -hex 32");
  }

  if (!cfg.webhookSecret) {
    problems.push("WEBHOOK_SECRET is required (generate one: openssl rand -hex 32)");
  } else if (cfg.webhookSecret.length < MIN_SECRET_LENGTH) {
    problems.push(`WEBHOOK_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  } else if (isWeakSecret(cfg.webhookSecret)) {
    problems.push("WEBHOOK_SECRET looks like a placeholder — use: openssl rand -hex 32");
  }

  if (!Number.isInteger(cfg.trustProxyHops) || cfg.trustProxyHops < 0) {
    problems.push("TRUST_PROXY_HOPS must be a non-negative integer");
  }

  if (cfg.apiKey && cfg.webhookSecret && cfg.apiKey === cfg.webhookSecret) {
    problems.push("API_KEY and WEBHOOK_SECRET must be different values");
  }

  if (cfg.corsOrigins.length === 0) {
    problems.push("CORS_ORIGINS is required (e.g. http://localhost:3000)");
  }

  // Absent is fine — the credential vault is simply unavailable. Present but
  // malformed is not: it would boot cleanly and then fail on the first attempt
  // to read a token, long after whoever set it has moved on.
  if (cfg.credentialKey) {
    try {
      deriveKey(cfg.credentialKey);
    } catch (err) {
      problems.push(err instanceof Error ? err.message : "CREDENTIAL_KEY is invalid");
    }
    if (cfg.credentialKey === cfg.apiKey || cfg.credentialKey === cfg.webhookSecret) {
      problems.push("CREDENTIAL_KEY must differ from API_KEY and WEBHOOK_SECRET");
    }
  }

  if (problems.length > 0) {
    throw new Error(
      `Refusing to start — insecure configuration:\n  - ${problems.join("\n  - ")}\n` +
        `See .env.example. Copy it to .env and fill these in.`,
    );
  }
}
