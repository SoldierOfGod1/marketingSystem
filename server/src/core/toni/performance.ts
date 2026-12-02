/**
 * How each Curiosity Chronicles video is doing, read from YouTube once a week
 * before Toni plans, and kept in video/plans/performance/.
 *
 * The measure that matters is how much of a video children watch (average
 * view percentage): it is what YouTube weighs before showing a video to more
 * people. Views alone mostly say how many people YouTube tried it on.
 *
 * A new video's numbers are noise, so only videos at least a few days old
 * with some views count, and Toni hears nothing until there are enough.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { youtubeContextFor } from "../../providers/analytics/connection.js";
import { channelOverview, uploadedVideos, videoAnalytics, type UploadedVideo, type VideoAnalytics } from "../../providers/social/youtubeChannel.js";
import type { ShortScript } from "./lesson.js";
import { VIDEO_DIR } from "./studio.js";

export type VideoKind = "explainer" | "maths" | "phonics" | "long" | "other";

/** What we know about a video we made, from its script. */
export interface MadeVideo { videoId: string; slug: string; kind: VideoKind; language: string }

export interface VideoResult extends MadeVideo {
  title: string;
  publishedAt: string;
  views: number;
  averageViewPercentage: number;
  averageViewSeconds: number;
  minutesWatched: number;
  subscribersGained: number;
}

export interface GroupResult { name: string; videos: number; averageViewPercentage: number; views: number }

export interface PerformanceReport {
  at: string;
  /** Every video we made that YouTube lists, best watched first. */
  videos: VideoResult[];
  /** How many videos were old enough, and watched enough, to judge. */
  judged: number;
  byKind: GroupResult[];
  byLanguage: GroupResult[];
  subscribers: number;
}

const DAY_MS = 86_400_000;
/** YouTube's analytics run a day or two behind, and the first days are a test audience. */
const MIN_AGE_DAYS = 3;
const MIN_VIEWS = 20;
/** Below this, Toni is told nothing: a handful of videos says more about luck than about topics. */
const MIN_JUDGED = 6;
const SHOWN = 3;
const LANGUAGE_NAMES: Record<string, string> = { en: "English", af: "Afrikaans", st: "Sesotho", zu: "isiZulu" };

export const PERFORMANCE_DIR = path.join(VIDEO_DIR, "plans", "performance");
const LATEST = path.join(PERFORMANCE_DIR, "latest.json");

export function kindOf(script: Pick<ShortScript, "subject" | "format">): VideoKind {
  if (script.format === "wide") return "long";
  if (script.subject === "maths") return "maths";
  if (script.subject === "english") return "phonics";
  if (script.subject === "science") return "explainer";
  return "other";
}

const round = (n: number): number => Math.round(n * 10) / 10;
const mean = (ns: number[]): number => (ns.length ? ns.reduce((a, b) => a + b, 0) / ns.length : 0);

function groups(videos: VideoResult[], key: (v: VideoResult) => string): GroupResult[] {
  const names = [...new Set(videos.map(key))];
  return names
    .map((name) => {
      const mine = videos.filter((v) => key(v) === name);
      return {
        name,
        videos: mine.length,
        averageViewPercentage: round(mean(mine.map((v) => v.averageViewPercentage))),
        views: mine.reduce((s, v) => s + v.views, 0),
      };
    })
    .sort((a, b) => b.averageViewPercentage - a.averageViewPercentage);
}

const judgeable = (v: VideoResult, now: Date): boolean =>
  v.views >= MIN_VIEWS && now.getTime() - Date.parse(v.publishedAt) >= MIN_AGE_DAYS * DAY_MS;

/** Our videos joined with YouTube's numbers; a video nobody has watched yet scores 0. */
export function buildReport(
  made: MadeVideo[], uploads: UploadedVideo[], analytics: Map<string, VideoAnalytics>, subscribers: number, now: Date,
): PerformanceReport {
  const listed = new Map(uploads.map((u) => [u.id, u]));
  const videos = made.flatMap((m): VideoResult[] => {
    const upload = listed.get(m.videoId);
    if (!upload) return [];
    const a = analytics.get(m.videoId);
    return [{
      ...m,
      title: upload.title,
      publishedAt: upload.publishedAt,
      views: a?.views ?? upload.views,
      averageViewPercentage: round(a?.averageViewPercentage ?? 0),
      averageViewSeconds: round(a?.averageViewSeconds ?? 0),
      minutesWatched: round(a?.minutesWatched ?? 0),
      subscribersGained: a?.subscribersGained ?? 0,
    }];
  }).sort((a, b) => b.averageViewPercentage - a.averageViewPercentage);
  const fair = videos.filter((v) => judgeable(v, now));
  return {
    at: now.toISOString(),
    videos,
    judged: fair.length,
    byKind: groups(fair, (v) => v.kind),
    byLanguage: groups(fair, (v) => LANGUAGE_NAMES[v.language] ?? v.language),
    subscribers,
  };
}

/** A few lines for Toni's brief, or nothing while the numbers are still noise. */
export function lessonsFor(report: PerformanceReport | null, now: Date): string {
  if (!report || report.judged < MIN_JUDGED) return "";
  const fair = report.videos.filter((v) => judgeable(v, now) && v.language === "en");
  if (fair.length < SHOWN * 2) return "";
  const line = (v: VideoResult): string => `"${v.title}" (${v.averageViewPercentage}% watched)`;
  const kinds = report.byKind.map((g) => `${g.name} ${g.averageViewPercentage}%`).join(", ");
  return `What children watched most of so far: ${fair.slice(0, SHOWN).map(line).join("; ")}. `
    + `Least: ${fair.slice(-SHOWN).map(line).join("; ")}. Average watched by kind: ${kinds}. `
    + "Lean towards topics, hooks and questions like the best ones, and away from the weakest, without copying a topic already done.";
}

/** Every video we posted, from the posted.json and script each build leaves. */
export function madeVideos(): MadeVideo[] {
  const out = path.join(VIDEO_DIR, "out");
  if (!existsSync(out)) return [];
  return readdirSync(out).flatMap((slug): MadeVideo[] => {
    const posted = path.join(out, slug, "posted.json");
    const scriptFile = path.join(VIDEO_DIR, "shorts", `${slug}.json`);
    if (!existsSync(posted) || !existsSync(scriptFile)) return [];
    const { videoId } = JSON.parse(readFileSync(posted, "utf8")) as { videoId?: string };
    if (!videoId) return [];
    const script = JSON.parse(readFileSync(scriptFile, "utf8")) as ShortScript;
    return [{ videoId, slug, kind: kindOf(script), language: script.language ?? "en" }];
  });
}

/** Reads YouTube and saves the report; null when YouTube is not connected. */
export async function collectPerformance(businessId: string, now = new Date()): Promise<PerformanceReport | null> {
  const ctx = await youtubeContextFor(businessId);
  if (!ctx) return null;
  const made = madeVideos();
  const channel = await channelOverview(ctx);
  const uploads = channel.uploadsPlaylistId ? await uploadedVideos(ctx, channel.uploadsPlaylistId) : [];
  const ours = uploads.filter((u) => made.some((m) => m.videoId === u.id));
  const first = ours.map((u) => u.publishedAt.slice(0, 10)).sort()[0] ?? now.toISOString().slice(0, 10);
  const analytics = await videoAnalytics(ctx, first, now.toISOString().slice(0, 10));
  const report = buildReport(made, uploads, analytics, channel.subscribers, now);
  mkdirSync(PERFORMANCE_DIR, { recursive: true });
  const body = JSON.stringify(report, null, 1);
  writeFileSync(path.join(PERFORMANCE_DIR, `performance-${report.at.slice(0, 10)}.json`), body);
  writeFileSync(LATEST, body);
  return report;
}

export function latestPerformance(): PerformanceReport | null {
  return existsSync(LATEST) ? (JSON.parse(readFileSync(LATEST, "utf8")) as PerformanceReport) : null;
}
