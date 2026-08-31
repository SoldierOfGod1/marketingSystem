/**
 * Provider Registry — instantiates every integration box from the tech-stack
 * diagram and exposes them by key and by layer.
 *
 *   Social:     meta, instagram, tiktok, youtube, buffer
 *   Local SEO:  googleBusinessProfile, googleMaps, reviews
 *   Ads:        metaAds, googleAds
 *   Content:    aiWriter, wordpress
 *   Operations: twilio, sendgrid, crm
 *   Analytics:  ga4, searchConsole
 *
 * The analytics pair differ from the rest in one way worth knowing before you
 * read their status: they are configured globally (one OAuth client) but live
 * *per business*, because liveness depends on which business has connected its
 * Google account. `providerStatuses()` therefore reports whether the
 * application can talk to Google at all, not whether any given business is
 * connected — that question is answered per business by the ingest summary.
 */
import type { BaseProvider } from "./base.js";
import type { ProviderLayer, ProviderStatus } from "../types.js";

// Social
import { MetaProvider } from "./social/meta.js";
import { InstagramProvider } from "./social/instagram.js";
import { TikTokProvider } from "./social/tiktok.js";
import { YouTubeProvider } from "./social/youtube.js";
import { BufferProvider } from "./social/buffer.js";
// Local SEO
import { GoogleBusinessProfileProvider } from "./seo/googleBusinessProfile.js";
import { GoogleMapsProvider } from "./seo/googleMaps.js";
import { ReviewsProvider } from "./seo/reviews.js";
// Ads
import { MetaAdsProvider } from "./ads/metaAds.js";
import { GoogleAdsProvider } from "./ads/googleAds.js";
// Content
import { AiWriterProvider } from "./content/aiWriter.js";
import { WordPressProvider } from "./content/wordpress.js";
// Operations
import { TwilioProvider } from "./operations/twilio.js";
import { SendGridProvider } from "./operations/sendgrid.js";
import { CrmProvider } from "./operations/crm.js";
// Analytics (measurement, not marketing — read-only sources)
import { Ga4Provider } from "./analytics/ga4.js";
import { SearchConsoleProvider } from "./analytics/searchConsole.js";

export const providers = {
  // Social Media
  meta: new MetaProvider(),
  instagram: new InstagramProvider(),
  tiktok: new TikTokProvider(),
  youtube: new YouTubeProvider(),
  buffer: new BufferProvider(),
  // Local SEO
  googleBusinessProfile: new GoogleBusinessProfileProvider(),
  googleMaps: new GoogleMapsProvider(),
  reviews: new ReviewsProvider(),
  // Ads
  metaAds: new MetaAdsProvider(),
  googleAds: new GoogleAdsProvider(),
  // Content
  aiWriter: new AiWriterProvider(),
  wordpress: new WordPressProvider(),
  // Operations
  twilio: new TwilioProvider(),
  sendgrid: new SendGridProvider(),
  crm: new CrmProvider(),
  // Analytics
  ga4: new Ga4Provider(),
  searchConsole: new SearchConsoleProvider(),
} as const;

export type ProviderKey = keyof typeof providers;

export function allProviders(): BaseProvider[] {
  return Object.values(providers);
}

export function providersByLayer(layer: ProviderLayer): BaseProvider[] {
  return allProviders().filter((p) => p.layer === layer);
}

export function providerStatuses(): ProviderStatus[] {
  return allProviders().map((p) => p.status());
}
