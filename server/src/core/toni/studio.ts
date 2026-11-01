/**
 * Toni's studio: saves a Short's script, builds the 4K video with
 * video/make.mjs, and posts the finished file to the connected channel.
 *
 * One build at a time. Each build makes one Gemini voice request (the free
 * tier allows ten a day), and two at once would also fight over Chrome.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BUSINESSES_ROOT } from "../media.js";
import { createLogger } from "../../logger.js";
import { youtubeContextFor } from "../../providers/analytics/connection.js";
import { setThumbnail, uploadShort, type PostedShort } from "../../providers/social/youtubeChannel.js";
import type { ShortScript } from "./lesson.js";

const log = createLogger("toni:studio");

export const VIDEO_DIR = path.join(BUSINESSES_ROOT, "curiosity-chronicles", "video");
/** Slugs become file names and a child-process argument: nothing else gets through. */
export const SLUG = /^[a-z0-9][a-z0-9-]{2,60}$/;
const LOG_LINES = 40;

export type BuildState = "building" | "done" | "failed";
export interface Build {
  slug: string;
  state: BuildState;
  log: string[];
  startedAt: string;
  error?: string;
}

const builds = new Map<string, Build>();
let running: string | null = null;

export class StudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StudioError";
  }
}

function checkSlug(slug: string): void {
  if (!SLUG.test(slug)) throw new StudioError(`not a valid Short name: ${slug}`);
}

const outDir = (slug: string): string => path.join(VIDEO_DIR, "out", slug);
export const videoFile = (slug: string): string => path.join(outDir(slug), `${slug}.mp4`);
const postedFile = (slug: string): string => path.join(outDir(slug), "posted.json");

/** "0:00 Why is the sky blue?" lines, from the chapters make.mjs wrote for a long video. */
export function chapterLines(chapters: Array<{ at: number; title: string }>): string {
  const stamp = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  // YouTube shows chapters only when there are three or more, the first at
  // 0:00, each at least ten seconds long; a shorter one is folded into the one before.
  const kept = chapters.filter((c, i) => i === chapters.length - 1 || chapters[i + 1]!.at - c.at >= 10);
  return kept.length >= 3 ? kept.map((c, i) => `${stamp(i === 0 ? 0 : c.at)} ${c.title}`).join("\n") : "";
}

export function saveScript(short: ShortScript): void {
  checkSlug(short.slug);
  writeFileSync(path.join(VIDEO_DIR, "shorts", `${short.slug}.json`), JSON.stringify(short, null, 2));
}

export function readScript(slug: string): ShortScript {
  checkSlug(slug);
  const file = path.join(VIDEO_DIR, "shorts", `${slug}.json`);
  if (!existsSync(file)) throw new StudioError(`no script for ${slug}`);
  return JSON.parse(readFileSync(file, "utf8")) as ShortScript;
}

export function buildStatus(slug: string): (Build & { video: boolean; posted: PostedShort | null }) | null {
  checkSlug(slug);
  const build = builds.get(slug);
  const video = existsSync(videoFile(slug));
  if (!build && !video) return null;
  const posted = existsSync(postedFile(slug)) ? JSON.parse(readFileSync(postedFile(slug), "utf8")) as PostedShort : null;
  return { ...(build ?? { slug, state: "done", log: [], startedAt: "" }), video, posted };
}

/** Starts make.mjs in the background; poll buildStatus for the outcome. */
export function startBuild(slug: string): Build {
  checkSlug(slug);
  if (running) throw new StudioError(`already building ${running} — one at a time`);
  if (existsSync(postedFile(slug))) throw new StudioError(`${slug} is already posted`);
  readScript(slug);

  mkdirSync(outDir(slug), { recursive: true });
  const build: Build = { slug, state: "building", log: [], startedAt: new Date().toISOString() };
  builds.set(slug, build);
  running = slug;

  const child = spawn(process.execPath, [path.join(VIDEO_DIR, "make.mjs"), slug], { cwd: VIDEO_DIR, windowsHide: true });
  const take = (chunk: Buffer): void => {
    build.log = [...build.log, ...chunk.toString().split(/\r?\n/).filter(Boolean)].slice(-LOG_LINES);
  };
  child.stdout.on("data", take);
  child.stderr.on("data", take);
  child.on("close", (code) => {
    running = null;
    const ok = code === 0 && existsSync(videoFile(slug));
    build.state = ok ? "done" : "failed";
    if (!ok) build.error = [...build.log].reverse().find((l) => /error|quota|failed/i.test(l)) ?? `the build stopped (exit ${code})`;
    log.info("build finished", { slug, state: build.state });
  });
  child.on("error", (err) => {
    running = null;
    build.state = "failed";
    build.error = err.message;
  });
  return build;
}

/** Uploads a built Short, once. The record beside the MP4 stops a second post. */
export async function postShort(
  businessId: string, slug: string, privacy: "public" | "unlisted" | "private", publishAt?: Date,
): Promise<PostedShort & { publishAt?: string }> {
  checkSlug(slug);
  if (!existsSync(videoFile(slug))) throw new StudioError(`no video for ${slug} yet — build it first`);
  if (existsSync(postedFile(slug))) throw new StudioError(`already posted: ${readFileSync(postedFile(slug), "utf8").trim()}`);
  const ctx = await youtubeContextFor(businessId);
  if (!ctx) throw new StudioError("YouTube is not connected for Curiosity Chronicles");

  const script = readScript(slug);
  if (typeof script.madeForKids !== "boolean") throw new StudioError("the script must say madeForKids: true or false");
  const chaptersFile = path.join(outDir(slug), "chapters.json");
  const chapters = existsSync(chaptersFile) ? chapterLines(JSON.parse(readFileSync(chaptersFile, "utf8"))) : "";
  const uploaded = await uploadShort(ctx, readFileSync(videoFile(slug)), {
    title: script.title, description: chapters ? `${script.description}\n\n${chapters}` : script.description, tags: script.tags, madeForKids: script.madeForKids, privacy,
    ...(publishAt ? { publishAt: publishAt.toISOString() } : {}),
  });
  // A long video plays on the watch page, not in the Shorts feed.
  const posted = script.format === "wide" ? { ...uploaded, url: `https://www.youtube.com/watch?v=${uploaded.videoId}` } : uploaded;
  const thumb = path.join(outDir(slug), "thumbnail.jpg");
  if (script.format === "wide" && existsSync(thumb)) {
    await setThumbnail(ctx, posted.videoId, readFileSync(thumb))
      .catch((err: unknown) => log.warn("thumbnail not set", { slug, error: err instanceof Error ? err.message : String(err) }));
  }
  const when = publishAt ? { publishAt: publishAt.toISOString() } : {};
  writeFileSync(postedFile(slug), JSON.stringify({ ...posted, ...when, privacy, postedAt: new Date().toISOString() }, null, 1));
  log.info("short posted", { slug, videoId: posted.videoId, privacy, ...when });
  return { ...posted, ...when };
}
