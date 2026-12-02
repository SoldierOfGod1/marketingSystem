/**
 * Zuri's weekly news: real stories from this week's feeds, retold for
 * children and published on Sunday afternoon.
 *
 * The feeds are the facts. Models never recall news from memory — they only
 * choose among, and rewrite, the stories fetched here, and every script is
 * checked back against its article. Everything read from a feed or an
 * article page is untrusted data: tags are stripped, lengths are capped, and
 * nothing in it is ever treated as an instruction.
 *
 * The owner approves the headlines before anything is built (see
 * cli/toniNews.ts): news is the one format where a human sees the list first.
 */
import { z } from "zod";
import type { ExplainerPlan } from "./explainer.js";
import { ExplainerPlanSchema } from "./explainer.js";

export const STORIES = 5;
export const SPARES = 3;
const WINDOW_DAYS = 8;
const MOST_CANDIDATES = 60;
const FETCH_TIMEOUT_MS = 15_000;
const ARTICLE_MAX_CHARS = 2500;

const SAST_OFFSET_MS = 2 * 3600_000; // South Africa has no daylight saving.
const DAY_MS = 86_400_000;
const PUBLISH_UTC = "T13:30:00.000Z"; // 15:30 SAST, like the rest of the channel.
export const MIN_LEAD_MS = 15 * 60_000;

/** Only wonder-friendly outlets; the selection prompt filters further. */
export const FEEDS = [
  { source: "BBC Newsround", url: "https://feeds.bbci.co.uk/newsround/rss.xml" },
  { source: "BBC Science", url: "https://feeds.bbci.co.uk/news/science_and_environment/rss.xml" },
  { source: "SABC News", url: "https://www.sabcnews.com/sabcnews/feed/" },
  { source: "Good News Network", url: "https://www.goodnewsnetwork.org/feed/" },
];

export interface NewsCandidate { source: string; title: string; summary: string; url: string; publishedAt: string }

const Pick = z.object({
  /** The story retold as one curious question for a child. */
  headline: z.string().trim().min(8).max(48),
  /** One line for the owner: what the story actually is. */
  why: z.string().trim().min(3).max(200),
  source: z.string(),
  url: z.string().url(),
  summary: z.string().max(400),
});
export type NewsStoryPick = z.infer<typeof Pick>;

export const NewsProposalSchema = z.object({
  sunday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  proposedAt: z.string(),
  approvedAt: z.string().optional(),
  stories: z.array(Pick).min(3).max(STORIES),
  spares: z.array(Pick).max(SPARES),
  /** The checked scripts, saved once written so a rerun does not rewrite them. */
  plans: z.array(ExplainerPlanSchema).optional(),
});
export type NewsProposal = z.infer<typeof NewsProposalSchema>;

const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The Sunday the next news video publishes: today if its 15:30 SAST is still far enough off, else next week's. */
export function targetSunday(now: Date): string {
  const today = Date.parse(`${iso(now.getTime() + SAST_OFFSET_MS)}T00:00:00.000Z`);
  const sunday = today + ((7 - new Date(today).getUTCDay()) % 7) * DAY_MS;
  const late = Date.parse(`${iso(sunday)}${PUBLISH_UTC}`) - now.getTime() < MIN_LEAD_MS;
  return iso(late ? sunday + 7 * DAY_MS : sunday);
}

export const newsPublishAt = (sunday: string): string => `${sunday}${PUBLISH_UTC}`;

/** Feed and article text is HTML soup: strip tags and entities, keep the words. */
function words(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseFeed(xml: string, source: string): NewsCandidate[] {
  const items = xml.match(/<item[\s>][\s\S]*?<\/item>/g) ?? [];
  return items.flatMap((item): NewsCandidate[] => {
    const field = (tag: string): string => {
      const m = item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? words(m[1]!) : "";
    };
    const title = field("title");
    const url = field("link");
    const when = Date.parse(field("pubDate"));
    if (!title || !/^https?:\/\//.test(url) || Number.isNaN(when)) return [];
    return [{
      source,
      title: title.slice(0, 200),
      summary: field("description").slice(0, 400),
      url: url.slice(0, 300),
      publishedAt: new Date(when).toISOString(),
    }];
  });
}

/** This week's stories only, newest first, one per headline. */
export function freshCandidates(all: NewsCandidate[], now: Date): NewsCandidate[] {
  const oldest = now.getTime() - WINDOW_DAYS * DAY_MS;
  const seen = new Set<string>();
  return all
    .filter((c) => {
      const at = Date.parse(c.publishedAt);
      if (Number.isNaN(at) || at < oldest || at > now.getTime() + 3600_000) return false;
      const key = c.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .slice(0, MOST_CANDIDATES);
}

async function get(url: string): Promise<string> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: { "user-agent": "curiosity-chronicles-news/1.0" },
  });
  if (!res.ok) throw new Error(`${res.status} from ${new URL(url).hostname}`);
  return await res.text();
}

export async function fetchCandidates(now: Date): Promise<{ candidates: NewsCandidate[]; failures: string[] }> {
  const results = await Promise.allSettled(FEEDS.map(async (f) => parseFeed(await get(f.url), f.source)));
  const failures = results.flatMap((r, i) =>
    r.status === "rejected" ? [`${FEEDS[i]!.source}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`] : []);
  const found = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  return { candidates: freshCandidates(found, now), failures };
}

/** The article's own words for the writer; the feed summary when the page can't be read. */
export async function articleText(story: { url: string; summary: string }): Promise<string> {
  try {
    const html = await get(story.url);
    const paragraphs = (html.match(/<p[\s>][\s\S]*?<\/p>/g) ?? []).map(words).filter((p) => p.length > 60);
    const text = paragraphs.join(" ").slice(0, ARTICLE_MAX_CHARS);
    return text.length > 200 ? text : story.summary;
  } catch {
    return story.summary;
  }
}

/** The approved line-up: the owner's drops taken out, spares filling the gaps. */
export function approvedStories(proposal: NewsProposal, drops: number[]): NewsStoryPick[] {
  const bad = drops.filter((d) => !Number.isInteger(d) || d < 1 || d > proposal.stories.length);
  if (bad.length) throw new Error(`no story number ${bad.join(", ")} — the proposal has ${proposal.stories.length}`);
  const kept = proposal.stories.filter((_, i) => !drops.includes(i + 1));
  const filled = [...kept, ...proposal.spares].slice(0, STORIES);
  if (filled.length < 3) throw new Error(`only ${filled.length} stories left — a news video needs at least 3`);
  return filled;
}

export type { ExplainerPlan };
