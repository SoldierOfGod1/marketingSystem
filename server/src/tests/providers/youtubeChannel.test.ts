/**
 * Reading a connected YouTube channel.
 *
 * Google is stubbed: what is under test is how the answers are shaped and,
 * above all, the ownership check — a grant for one Google account must never
 * be used to read or post as a channel that account does not own.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";

const { channelOverview, uploadedVideos, videoAnalytics, parseIsoDuration } = await import(
  "../../providers/social/youtubeChannel.js"
);

const CTX = { channelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ", refreshToken: "1//refresh" };

/** Answers each Google URL by a substring of it; the token endpoint always succeeds. */
function google(routes: Record<string, unknown>): void {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: "at", expires_in: 3600 }) } as Response;
    }
    const hit = Object.entries(routes).find(([k]) => url.includes(k));
    if (!hit) return { ok: false, status: 404, text: async () => "{}" } as Response;
    return { ok: true, status: 200, text: async () => JSON.stringify(hit[1]) } as Response;
  });
}

const MINE = {
  items: [{
    id: "UCmVuy4vbQ8cVGUsWaPe3KFQ",
    snippet: { title: "Curiosity Chronicles" },
    statistics: { subscriberCount: "120", viewCount: "9876", videoCount: "48" },
    contentDetails: { relatedPlaylists: { uploads: "UUmVuy4vbQ8cVGUsWaPe3KFQ" } },
  }],
};

describe("youtube channel reader", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("reads the channel the grant owns", async () => {
    google({ "/channels?": MINE });
    const o = await channelOverview(CTX);
    expect(o).toEqual({
      channelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ", title: "Curiosity Chronicles",
      subscribers: 120, views: 9876, videos: 48, uploadsPlaylistId: "UUmVuy4vbQ8cVGUsWaPe3KFQ",
    });
  });

  it("refuses when the signed-in account does not own the channel", async () => {
    google({ "/channels?": { items: [{ ...MINE.items[0], id: "UCsomeoneElsesChannel0000" }] } });
    await expect(channelOverview(CTX)).rejects.toThrow(/does not own/);
  });

  it("lists uploads with their numbers, Shorts marked", async () => {
    google({
      "/playlistItems?": { items: [{ contentDetails: { videoId: "a1" } }, { contentDetails: { videoId: "b2" } }] },
      "/videos?": {
        items: [
          { id: "a1", snippet: { title: "Angola quiz", publishedAt: "2024-08-13T11:38:56Z" },
            statistics: { viewCount: "508", likeCount: "12", commentCount: "3" }, contentDetails: { duration: "PT45S" } },
          { id: "b2", snippet: { title: "Long one", publishedAt: "2024-07-01T10:00:00Z" },
            statistics: { viewCount: "40" }, contentDetails: { duration: "PT4M10S" } },
        ],
      },
    });
    const v = await uploadedVideos(CTX, "UUmVuy4vbQ8cVGUsWaPe3KFQ");
    expect(v[0]).toEqual({ id: "a1", title: "Angola quiz", publishedAt: "2024-08-13T11:38:56Z",
      seconds: 45, isShort: true, views: 508, likes: 12, comments: 3 });
    expect(v[1]).toMatchObject({ id: "b2", seconds: 250, isShort: false, likes: 0, comments: 0 });
  });

  it("reads per-video analytics by column name, not position", async () => {
    google({
      "youtubeanalytics.googleapis.com": {
        columnHeaders: [{ name: "video" }, { name: "views" }, { name: "averageViewPercentage" },
          { name: "averageViewDuration" }, { name: "estimatedMinutesWatched" }, { name: "subscribersGained" }],
        rows: [["a1", 508, 71.5, 32, 270, 4]],
      },
    });
    const a = await videoAnalytics(CTX, "2023-01-01", "2026-10-27");
    expect(a.get("a1")).toEqual({ views: 508, averageViewPercentage: 71.5, averageViewSeconds: 32,
      minutesWatched: 270, subscribersGained: 4 });
  });

  it("parses ISO 8601 durations", () => {
    expect(parseIsoDuration("PT59S")).toBe(59);
    expect(parseIsoDuration("PT1M5S")).toBe(65);
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("P0D")).toBe(0);
  });
});
