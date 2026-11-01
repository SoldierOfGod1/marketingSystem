/**
 * A connected YouTube channel, read through the owner's own Google grant.
 *
 * The older YouTubeProvider asks with an API key and `mine=true`, which Google
 * only answers for OAuth — so it could never return a real number. This reads
 * with the per-business grant stored by the Connect YouTube flow instead.
 *
 * Every call first confirms the grant's Google account owns the channel the
 * business named. A grant for one account must never quietly read, or later
 * post as, a channel it does not own.
 */
import { VendorError } from "../base.js";
import { accessTokenFor } from "../analytics/googleAuth.js";
import type { YoutubeContext } from "../analytics/connection.js";

const DATA_API = "https://www.googleapis.com/youtube/v3";
const ANALYTICS_API = "https://youtubeanalytics.googleapis.com/v2/reports";

/** YouTube counts anything up to three minutes, vertical, as a Short. */
const SHORT_MAX_SECONDS = 180;

export interface ChannelOverview {
  channelId: string;
  title: string;
  subscribers: number;
  views: number;
  videos: number;
  uploadsPlaylistId: string;
}

export interface UploadedVideo {
  id: string;
  title: string;
  publishedAt: string;
  seconds: number;
  isShort: boolean;
  views: number;
  likes: number;
  comments: number;
}

export interface VideoAnalytics {
  views: number;
  /** How much of the video the average viewer watched, 0–100+ (Shorts loop past 100). */
  averageViewPercentage: number;
  averageViewSeconds: number;
  minutesWatched: number;
  subscribersGained: number;
}

async function get<T>(ctx: YoutubeContext, url: string): Promise<T> {
  const token = await accessTokenFor(ctx.refreshToken);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const text = await res.text();
  if (!res.ok) {
    throw new VendorError(
      res.status === 403 ? "YouTube refused — reconnect YouTube and approve every permission" : "YouTube did not answer",
      `HTTP ${res.status}: ${text.slice(0, 300)}`,
    );
  }
  return JSON.parse(text) as T;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** "PT1M5S" → 65. Days and hours included; anything unparseable is 0. */
export function parseIsoDuration(iso: string): number {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? "");
  if (!m) return 0;
  const [, d, h, min, s] = m.map((x) => Number(x ?? 0));
  return (d ?? 0) * 86400 + (h ?? 0) * 3600 + (min ?? 0) * 60 + (s ?? 0);
}

interface ChannelsResponse {
  items?: Array<{
    id: string;
    snippet?: { title?: string };
    statistics?: { subscriberCount?: string; viewCount?: string; videoCount?: string };
    contentDetails?: { relatedPlaylists?: { uploads?: string } };
  }>;
}

/** The channel, after confirming the signed-in account owns it. */
export async function channelOverview(ctx: YoutubeContext): Promise<ChannelOverview> {
  const res = await get<ChannelsResponse>(
    ctx, `${DATA_API}/channels?part=snippet,statistics,contentDetails&mine=true&maxResults=50`);
  const ch = (res.items ?? []).find((c) => c.id === ctx.channelId);
  if (!ch) {
    throw new VendorError(
      "The Google account that connected does not own this channel — reconnect with the channel owner's account",
      `channel ${ctx.channelId} not among ${(res.items ?? []).map((c) => c.id).join(", ") || "no channels"}`,
    );
  }
  return {
    channelId: ch.id,
    title: ch.snippet?.title ?? "",
    subscribers: num(ch.statistics?.subscriberCount),
    views: num(ch.statistics?.viewCount),
    videos: num(ch.statistics?.videoCount),
    uploadsPlaylistId: ch.contentDetails?.relatedPlaylists?.uploads ?? "",
  };
}

interface PlaylistItemsResponse {
  items?: Array<{ contentDetails?: { videoId?: string } }>;
  nextPageToken?: string;
}

interface VideosResponse {
  items?: Array<{
    id: string;
    snippet?: { title?: string; publishedAt?: string };
    statistics?: { viewCount?: string; likeCount?: string; commentCount?: string };
    contentDetails?: { duration?: string };
  }>;
}

/** Every upload, newest first, with its public numbers. `limit` caps the walk. */
export async function uploadedVideos(ctx: YoutubeContext, uploadsPlaylistId: string, limit = 500): Promise<UploadedVideo[]> {
  const ids: string[] = [];
  let page: string | undefined;
  do {
    const res = await get<PlaylistItemsResponse>(ctx,
      `${DATA_API}/playlistItems?part=contentDetails&maxResults=50&playlistId=${encodeURIComponent(uploadsPlaylistId)}` +
      (page ? `&pageToken=${encodeURIComponent(page)}` : ""));
    for (const item of res.items ?? []) if (item.contentDetails?.videoId) ids.push(item.contentDetails.videoId);
    page = res.nextPageToken;
  } while (page && ids.length < limit);

  const wanted = ids.slice(0, limit);
  const out: UploadedVideo[] = [];
  for (let i = 0; i < wanted.length; i += 50) {
    const batch = wanted.slice(i, i + 50).join(",");
    const res = await get<VideosResponse>(ctx, `${DATA_API}/videos?part=snippet,statistics,contentDetails&id=${batch}`);
    for (const v of res.items ?? []) {
      const seconds = parseIsoDuration(v.contentDetails?.duration ?? "");
      out.push({
        id: v.id,
        title: v.snippet?.title ?? "",
        publishedAt: v.snippet?.publishedAt ?? "",
        seconds,
        isShort: seconds > 0 && seconds <= SHORT_MAX_SECONDS,
        views: num(v.statistics?.viewCount),
        likes: num(v.statistics?.likeCount),
        comments: num(v.statistics?.commentCount),
      });
    }
  }
  return out;
}

interface ReportResponse {
  columnHeaders?: Array<{ name: string }>;
  rows?: unknown[][];
}

/**
 * Retention and watch time per video between two dates (YYYY-MM-DD).
 * Columns are read by name: the API's column order is not a contract.
 */
export async function videoAnalytics(ctx: YoutubeContext, startDate: string, endDate: string): Promise<Map<string, VideoAnalytics>> {
  const metrics = "views,averageViewPercentage,averageViewDuration,estimatedMinutesWatched,subscribersGained";
  const res = await get<ReportResponse>(ctx,
    `${ANALYTICS_API}?ids=channel==MINE&startDate=${startDate}&endDate=${endDate}` +
    `&metrics=${metrics}&dimensions=video&sort=-views&maxResults=200`);
  const col = new Map((res.columnHeaders ?? []).map((h, i) => [h.name, i]));
  const at = (row: unknown[], name: string): number => num(row[col.get(name) ?? -1]);
  const out = new Map<string, VideoAnalytics>();
  for (const row of res.rows ?? []) {
    out.set(String(row[col.get("video") ?? 0]), {
      views: at(row, "views"),
      averageViewPercentage: at(row, "averageViewPercentage"),
      averageViewSeconds: at(row, "averageViewDuration"),
      minutesWatched: at(row, "estimatedMinutesWatched"),
      subscribersGained: at(row, "subscribersGained"),
    });
  }
  return out;
}

const UPLOAD_API = "https://www.googleapis.com/upload/youtube/v3/videos";
const THUMBNAIL_API = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set";
/** YouTube's "Education" category. */
const CATEGORY_EDUCATION = "27";

export interface ShortToPost {
  title: string;
  description: string;
  tags: string[];
  /** The kids'-content declaration YouTube requires; never left to a default. */
  madeForKids: boolean;
  privacy: "private" | "unlisted" | "public";
  /** ISO time YouTube makes it public by itself. The upload then goes up private until that moment. */
  publishAt?: string;
}

export interface PostedShort {
  videoId: string;
  url: string;
}

/** YouTube's own limits, checked here so a bad title fails before an upload. */
function checkShort(s: ShortToPost): void {
  if (!s.title.trim()) throw new VendorError("A video needs a title", "empty title");
  if ([...s.title].length > 100) throw new VendorError("YouTube titles are limited to 100 characters", s.title);
  if (/[<>]/.test(s.title + s.description)) throw new VendorError("YouTube rejects < or > in a title or description", s.title);
  if (new TextEncoder().encode(s.description).length > 5000) throw new VendorError("YouTube descriptions are limited to 5000 bytes", "description too long");
}

/**
 * Uploads one Short to the connected channel — after confirming the grant
 * owns it, so a video can never land on someone else's channel.
 *
 * Google's resumable upload: one call opens a session with the metadata, a
 * second sends the bytes to the session URL it hands back.
 */
export async function uploadShort(ctx: YoutubeContext, video: Buffer, short: ShortToPost): Promise<PostedShort> {
  checkShort(short);
  await channelOverview(ctx);
  const token = await accessTokenFor(ctx.refreshToken);

  const open = await fetch(`${UPLOAD_API}?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": "video/mp4",
      "X-Upload-Content-Length": String(video.length),
    },
    body: JSON.stringify({
      snippet: { title: short.title, description: short.description, tags: short.tags, categoryId: CATEGORY_EDUCATION },
      status: { privacyStatus: short.publishAt ? "private" : short.privacy, ...(short.publishAt ? { publishAt: short.publishAt } : {}), selfDeclaredMadeForKids: short.madeForKids, embeddable: true },
    }),
  });
  const session = open.headers.get("location");
  if (!open.ok || !session) {
    throw new VendorError("YouTube would not start the upload", `HTTP ${open.status}: ${(await open.text()).slice(0, 300)}`);
  }

  const sent = await fetch(session, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "video/mp4", "Content-Length": String(video.length) },
    body: video,
  });
  const text = await sent.text();
  if (!sent.ok) throw new VendorError("YouTube did not accept the video", `HTTP ${sent.status}: ${text.slice(0, 300)}`);
  const id = (JSON.parse(text) as { id?: string }).id;
  if (!id) throw new VendorError("YouTube accepted the video but returned no id", text.slice(0, 300));
  return { videoId: id, url: `https://www.youtube.com/shorts/${id}` };
}

/**
 * Sets a video's thumbnail (a JPEG up to 2 MB). YouTube allows custom
 * thumbnails only on phone-verified channels; it answers 403 otherwise.
 */
export async function setThumbnail(ctx: YoutubeContext, videoId: string, jpeg: Buffer): Promise<void> {
  const token = await accessTokenFor(ctx.refreshToken);
  const res = await fetch(`${THUMBNAIL_API}?videoId=${encodeURIComponent(videoId)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "image/jpeg", "Content-Length": String(jpeg.length) },
    body: jpeg,
  });
  if (!res.ok) throw new VendorError("YouTube did not take the thumbnail", `HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
}
