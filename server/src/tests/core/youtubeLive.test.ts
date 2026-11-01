/**
 * The dashboard's live channel view: not connected, connected, and cached.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const contextFor = vi.fn();
const overview = vi.fn();
const uploads = vi.fn();
vi.mock("../../providers/analytics/connection.js", () => ({ youtubeContextFor: contextFor }));
vi.mock("../../providers/social/youtubeChannel.js", () => ({ channelOverview: overview, uploadedVideos: uploads }));

const { youtubeSnapshot, clearYoutubeCache } = await import("../../core/youtubeLive.js");

const CHANNEL = { channelId: "UC1", title: "Curiosity Chronicles", subscribers: 3, views: 40, videos: 1, uploadsPlaylistId: "UU1" };
const VIDEO = { id: "YM2", title: "3 chickens", publishedAt: "2026-10-28T19:40:00Z", seconds: 33, isShort: true, views: 5, likes: 1, comments: 0 };

describe("youtube snapshot", () => {
  beforeEach(() => {
    clearYoutubeCache();
    vi.clearAllMocks();
    contextFor.mockResolvedValue({ channelId: "UC1", refreshToken: "r" });
    overview.mockResolvedValue(CHANNEL);
    uploads.mockResolvedValue([VIDEO]);
  });

  it("says so when the channel is not connected", async () => {
    contextFor.mockResolvedValue(null);
    expect(await youtubeSnapshot("biz")).toEqual({ connected: false });
    expect(overview).not.toHaveBeenCalled();
  });

  it("returns the channel and its latest uploads", async () => {
    const s = await youtubeSnapshot("biz");
    expect(s).toMatchObject({ connected: true, channel: CHANNEL, videos: [VIDEO] });
    expect(uploads).toHaveBeenCalledWith(expect.anything(), "UU1", 12);
  });

  it("serves repeat reads from the cache, unless asked for fresh", async () => {
    await youtubeSnapshot("biz");
    await youtubeSnapshot("biz");
    expect(overview).toHaveBeenCalledTimes(1);
    await youtubeSnapshot("biz", true);
    expect(overview).toHaveBeenCalledTimes(2);
  });
});
