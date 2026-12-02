import { describe, expect, it } from "vitest";
import type { ExplainerPlan } from "../../core/toni/explainer.js";
import {
  approvedStories, freshCandidates, parseFeed, targetSunday, type NewsCandidate, type NewsProposal, type NewsStoryPick,
} from "../../core/toni/news.js";
import { buildNews, checkedStory, composeNews, selectStories, type NewsDeps } from "../../core/toni/newsPlan.js";

const step = (n: number) => ({ say: `Fact number ${n} from the article.`, emoji: "🔵", caption: `Fact ${n}` });
const story = (question: string): ExplainerPlan => ({
  kind: "explainer", question, emoji: "🦏", hook: `Guess what! ${question}`,
  steps: [step(1), step(2), step(3)], wow: step(4), recap: "A wonderful thing happened this week.",
  title: `${question} | News for Kids`, description: "A true story for parents and teachers.",
  tags: ["kids news", "animals"],
});
const pick = (headline: string): NewsStoryPick => ({
  headline, why: "A baby rhino was born in Kruger.", source: "SABC News",
  url: "https://example.com/rhino", summary: "A rhino calf was born this week in the Kruger National Park.",
});

const FEED = `<?xml version="1.0"?><rss><channel>
<item><title><![CDATA[A baby rhino &amp; her mom]]></title><link>https://example.com/rhino</link>
<description><![CDATA[<p>A rhino calf was born this week.</p>]]></description>
<pubDate>Wed, 04 Nov 2026 10:00:00 GMT</pubDate></item>
<item><title>No link so skipped</title><pubDate>Wed, 04 Nov 2026 10:00:00 GMT</pubDate></item>
<item><title>Bad date so skipped</title><link>https://example.com/x</link><pubDate>soon</pubDate></item>
</channel></rss>`;

describe("reading a feed", () => {
  it("keeps titled, linked, dated items and strips markup and entities", () => {
    const got = parseFeed(FEED, "SABC News");
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({
      source: "SABC News",
      title: "A baby rhino & her mom",
      summary: "A rhino calf was born this week.",
      url: "https://example.com/rhino",
      publishedAt: "2026-11-04T10:00:00.000Z",
    });
  });

  it("keeps only this week's stories, newest first, one per headline", () => {
    const now = new Date("2026-11-06T09:00:00Z");
    const at = (iso: string, title: string): NewsCandidate =>
      ({ source: "s", title, summary: "", url: "https://e.com", publishedAt: iso });
    const got = freshCandidates([
      at("2026-10-20T00:00:00.000Z", "too old"),
      at("2026-11-05T00:00:00.000Z", "Baby Rhino!"),
      at("2026-11-04T00:00:00.000Z", "baby rhino"),
      at("2026-11-08T00:00:00.000Z", "from the future"),
      at("2026-11-03T00:00:00.000Z", "a comet"),
    ], now);
    expect(got.map((c) => c.title)).toEqual(["Baby Rhino!", "a comet"]);
  });
});

describe("which Sunday", () => {
  it("targets tomorrow from a Saturday morning", () => {
    expect(targetSunday(new Date("2026-11-07T08:00:00Z"))).toBe("2026-11-08");
  });
  it("targets today from a Sunday morning", () => {
    expect(targetSunday(new Date("2026-11-08T08:00:00Z"))).toBe("2026-11-08");
  });
  it("moves to next week once Sunday's publish time is too close", () => {
    expect(targetSunday(new Date("2026-11-08T13:20:00Z"))).toBe("2026-11-15");
  });
  it("counts a Sunday night in Johannesburg as Monday's week", () => {
    expect(targetSunday(new Date("2026-11-08T22:30:00Z"))).toBe("2026-11-15");
  });
});

describe("choosing stories", () => {
  const candidates: NewsCandidate[] = Array.from({ length: 10 }, (_, i) => ({
    source: "BBC Newsround", title: `Story ${i + 1}`, summary: `Summary ${i + 1}`,
    url: `https://example.com/${i + 1}`, publishedAt: "2026-11-04T10:00:00.000Z",
  }));
  const reply = (picks: Array<{ n: number; headline?: string }>): NewsDeps => ({
    complete: async () => ({
      mode: "live",
      text: JSON.stringify({ picks: picks.map((p) => ({ n: p.n, headline: p.headline ?? `What happened in story ${p.n}?`, why: "a story" })) }),
    }),
  });

  it("ties each pick back to a real candidate and splits stories from spares", async () => {
    const got = await selectStories(candidates, reply([1, 3, 5, 7, 9, 2, 4].map((n) => ({ n }))));
    expect(got.stories.map((s) => s.url)).toEqual([1, 3, 5, 7, 9].map((n) => `https://example.com/${n}`));
    expect(got.spares.map((s) => s.url)).toEqual(["https://example.com/2", "https://example.com/4"]);
  });

  it("drops picks that point nowhere or repeat, and refuses a line-up under three", async () => {
    const got = await selectStories(candidates, reply([{ n: 2 }, { n: 2 }, { n: 99 }, { n: 5 }, { n: 8 }]));
    expect(got.stories).toHaveLength(3);
    await expect(selectStories(candidates, reply([{ n: 1 }, { n: 1 }, { n: 50 }]))).rejects.toThrow(/only 1 suitable/);
  });

  it("refuses to run on the mock model", async () => {
    const mock: NewsDeps = { complete: async () => ({ mode: "mock", text: "" }) };
    await expect(selectStories(candidates, mock)).rejects.toThrow(/not reachable/);
  });
});

describe("the owner's approval", () => {
  const proposal: NewsProposal = {
    sunday: "2026-11-08", proposedAt: "2026-11-07T08:00:00.000Z",
    stories: [1, 2, 3, 4, 5].map((n) => pick(`What happened in story ${n}?`)),
    spares: [6, 7].map((n) => pick(`What happened in story ${n}?`)),
  };

  it("keeps all five when nothing is dropped", () => {
    expect(approvedStories(proposal, []).map((s) => s.headline)).toEqual(proposal.stories.map((s) => s.headline));
  });

  it("fills a dropped story from the spares", () => {
    const got = approvedStories(proposal, [2, 4]);
    expect(got.map((s) => s.headline)).toEqual([1, 3, 5, 6, 7].map((n) => `What happened in story ${n}?`));
  });

  it("refuses a drop that is not on the list, and a line-up under three", () => {
    expect(() => approvedStories(proposal, [9])).toThrow(/no story number 9/);
    expect(() => approvedStories({ ...proposal, spares: [] }, [1, 2, 3])).toThrow(/at least 3/);
  });
});

describe("writing one story", () => {
  const plan = story("Was a baby rhino born this week?");
  const deps = (checks: string[][], drafts: ExplainerPlan[] = [plan]): NewsDeps => {
    let draft = 0, check = 0;
    return {
      complete: async ({ system }) => ({
        mode: "live",
        text: system.includes("editor")
          ? JSON.stringify({ problems: checks[check++] ?? [] })
          : JSON.stringify(drafts[Math.min(draft++, drafts.length - 1)]),
      }),
    };
  };

  it("passes a clean script through", async () => {
    await expect(checkedStory(pick("Was a baby rhino born this week?"), "The article.", deps([[]]))).resolves.toMatchObject({ kind: "explainer" });
  });

  it("gives a flagged script one correction, then fails closed", async () => {
    await expect(checkedStory(pick("Was a baby rhino born this week?"), "The article.", deps([["wrong place"], []]))).resolves.toBeTruthy();
    await expect(checkedStory(pick("Was a baby rhino born this week?"), "The article.", deps([["wrong place"], ["still wrong"]]))).rejects.toThrow(/twice/);
  });
});

describe("the Sunday video", () => {
  const stories = ["Was a baby rhino born?", "Did a comet fly past?", "Who won the big race?"].map(story);

  it("writes a title that fits and a description that invites comments", () => {
    const plan = composeNews(stories);
    expect(plan.title.length).toBeLessThanOrEqual(100);
    expect(plan.title).toContain("Was a baby rhino born?");
    expect(plan.description).toContain("favourite");
    expect(plan.tags[0]).toBe("news for kids");
  });

  it("builds a wide script using only scenes the renderer has", () => {
    const script = buildNews(composeNews(stories), "d2026-11-08-kids-news");
    const known = new Set(["title", "ask", "explain", "wow", "recap", "share", "end"]);
    const used = new Set(script.segments.flatMap((s) => s.frames.map((f) => f.scene)));
    expect([...used].filter((s) => !known.has(s))).toEqual([]);
    expect(script.format).toBe("wide");
    expect(script.madeForKids).toBe(true);
    expect(script.segments.filter((s) => s.chapter).length).toBe(stories.length + 1);
    expect(script.segments[0]!.say).toContain("three wonderful things");
  });
});
