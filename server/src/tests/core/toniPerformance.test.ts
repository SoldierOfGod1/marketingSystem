import { describe, expect, it } from "vitest";
import { buildReport, kindOf, lessonsFor, type MadeVideo } from "../../core/toni/performance.js";
import type { UploadedVideo, VideoAnalytics } from "../../providers/social/youtubeChannel.js";
import { historyFrom, ideaFor } from "../../core/toni/week.js";

const NOW = new Date("2026-11-30T08:00:00Z");
const upload = (id: string, daysAgo: number, views = 100): UploadedVideo => ({
  id, title: `Video ${id}`, publishedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(),
  seconds: 50, isShort: true, views, likes: 0, comments: 0,
});
const watched = (pct: number, views = 100): VideoAnalytics => ({
  views, averageViewPercentage: pct, averageViewSeconds: pct / 2, minutesWatched: 10, subscribersGained: 1,
});
const made = (id: string, kind: MadeVideo["kind"] = "explainer", language = "en"): MadeVideo => ({ videoId: id, slug: `s-${id}`, kind, language });

describe("the kind of a video", () => {
  it("comes from its script", () => {
    expect(kindOf({ subject: "science", format: "wide" })).toBe("long");
    expect(kindOf({ subject: "maths" })).toBe("maths");
    expect(kindOf({ subject: "english" })).toBe("phonics");
    expect(kindOf({ subject: "science" })).toBe("explainer");
  });
});

describe("the weekly report", () => {
  it("lists only our videos, best watched first, and leaves new or barely seen ones out of the averages", () => {
    const report = buildReport(
      [made("a"), made("b", "maths"), made("c"), made("new"), made("few", "explainer", "zu")],
      [upload("a", 10), upload("b", 10), upload("c", 10), upload("new", 1), upload("few", 10, 5), upload("not-ours", 10)],
      new Map([["a", watched(60)], ["b", watched(80)], ["c", watched(40)], ["new", watched(99)], ["few", watched(90, 5)]]),
      12, NOW,
    );
    expect(report.videos.map((v) => v.videoId)).toEqual(["new", "few", "b", "a", "c"]);
    expect(report.judged).toBe(3);
    expect(report.byKind).toEqual([
      { name: "maths", videos: 1, averageViewPercentage: 80, views: 100 },
      { name: "explainer", videos: 2, averageViewPercentage: 50, views: 200 },
    ]);
    expect(report.byLanguage.map((g) => g.name)).toEqual(["English"]);
  });

  it("scores a video YouTube has no analytics for yet as unwatched, not as missing", () => {
    const report = buildReport([made("a")], [upload("a", 10, 7)], new Map(), 0, NOW);
    expect(report.videos[0]).toMatchObject({ views: 7, averageViewPercentage: 0 });
  });
});

describe("what Toni is told", () => {
  const ids = ["1", "2", "3", "4", "5", "6", "7"];
  const report = buildReport(ids.map((id) => made(id)), ids.map((id) => upload(id, 10)),
    new Map(ids.map((id, i) => [id, watched(90 - i * 10)])), 50, NOW);

  it("is nothing until there are enough videos to judge", () => {
    const thin = buildReport([made("1")], [upload("1", 10)], new Map([["1", watched(90)]]), 1, NOW);
    expect(lessonsFor(thin, NOW)).toBe("");
    expect(lessonsFor(null, NOW)).toBe("");
  });

  it("names the best and weakest videos once there are", () => {
    const note = lessonsFor(report, NOW);
    expect(note).toContain('"Video 1" (90% watched)');
    expect(note).toContain('"Video 7" (30% watched)');
  });

  it("reaches the science and maths briefs, but not phonics", () => {
    const history = { ...historyFrom([]), lessons: lessonsFor(report, NOW) };
    expect(ideaFor("explainer", history, "Space")).toContain("Video 1");
    expect(ideaFor("groups", history, "Space")).toContain("Video 1");
    expect(ideaFor("phonics", history, "Space")).not.toContain("Video 1");
  });
});
