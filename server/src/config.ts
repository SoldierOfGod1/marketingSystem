/**
 * Central configuration + credential registry.
 *
 * Every integration reads its keys from here. When a key is absent the
 * corresponding provider automatically runs in `mock` mode so the whole
 * system boots with zero setup. Drop the key in `.env` to go live.
 */
import "dotenv/config";

const env = (k: string): string | undefined => {
  const v = process.env[k];
  return v && v.trim().length > 0 ? v.trim() : undefined;
};

export const config = {
  env: env("NODE_ENV") ?? "development",
  port: Number(env("PORT") ?? 4000),
  logLevel: env("LOG_LEVEL") ?? "info",

  // Core / Orchestration layer
  anthropicApiKey: env("ANTHROPIC_API_KEY"),
  anthropicModel: env("ANTHROPIC_MODEL") ?? "claude-opus-4-8",
  redisUrl: env("REDIS_URL"), // when set, BullMQ is used instead of the in-memory queue
  databaseUrl: env("DATABASE_URL"), // when set, Postgres is used instead of the lowdb file
  orchestratorIntervalMs: Number(env("ORCHESTRATOR_INTERVAL_MS") ?? 15000),
  webhookSecret: env("WEBHOOK_SECRET"),

  // Social Media layer
  metaAccessToken: env("META_ACCESS_TOKEN"),
  metaPageId: env("META_PAGE_ID"),
  instagramBusinessId: env("INSTAGRAM_BUSINESS_ID"),
  tiktokAccessToken: env("TIKTOK_ACCESS_TOKEN"),
  youtubeApiKey: env("YOUTUBE_API_KEY"),
  bufferAccessToken: env("BUFFER_ACCESS_TOKEN"),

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
