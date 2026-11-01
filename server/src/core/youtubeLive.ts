/**
 * The connected YouTube channel as the dashboard shows it: the channel's
 * numbers and its latest uploads, read live through the owner's grant.
 *
 * Cached for a few minutes per business. The dashboard polls, and every
 * read costs YouTube Data API quota (10,000 units a day across all reads).
 */
import { youtubeContextFor } from "../providers/analytics/connection.js";
import { channelOverview, uploadedVideos, type ChannelOverview, type UploadedVideo } from "../providers/social/youtubeChannel.js";

const TTL_MS = 5 * 60_000;
const LATEST = 12;

export type YoutubeSnapshot =
  | { connected: false }
  | { connected: true; channel: ChannelOverview; videos: UploadedVideo[]; fetchedAt: string };

const cache = new Map<string, { at: number; snap: YoutubeSnapshot }>();

/** `fresh` skips the cache — used right after a post, so the new Short shows. */
export async function youtubeSnapshot(businessId: string, fresh = false): Promise<YoutubeSnapshot> {
  const hit = cache.get(businessId);
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return hit.snap;

  const ctx = await youtubeContextFor(businessId);
  if (!ctx) return { connected: false };

  const channel = await channelOverview(ctx);
  // The uploads playlist lists private and processing videos too, which the
  // public video count leaves out — so a Short posted a minute ago appears here.
  const videos = channel.uploadsPlaylistId ? await uploadedVideos(ctx, channel.uploadsPlaylistId, LATEST) : [];
  const snap: YoutubeSnapshot = { connected: true, channel, videos, fetchedAt: new Date().toISOString() };
  cache.set(businessId, { at: Date.now(), snap });
  return snap;
}

/** Test seam. */
export const clearYoutubeCache = (): void => cache.clear();
