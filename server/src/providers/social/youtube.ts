/**
 * YouTube — Social Media layer.
 * Real: Data API v3 channel statistics. Mock: deterministic channel stats.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export class YouTubeProvider extends BaseProvider {
  constructor() {
    super({ key: "youtube", name: "YouTube", layer: "social" });
  }

  get configured(): boolean {
    return Boolean(config.youtubeApiKey);
  }
  protected get missingDetail(): string {
    return "Set YOUTUBE_API_KEY for live stats.";
  }

  async channelStats() {
    return this.call<{ subscribers: number; views: number; videos: number }>(
      "channelStats",
      async () => {
        const url = `https://www.googleapis.com/youtube/v3/channels?part=statistics&mine=true&key=${config.youtubeApiKey}`;
        const res = await this.http<{
          items?: { statistics: { subscriberCount?: string; viewCount?: string; videoCount?: string } }[];
        }>(url);
        const s = res.items?.[0]?.statistics ?? {};
        return {
          data: {
            subscribers: Number(s.subscriberCount ?? 0),
            views: Number(s.viewCount ?? 0),
            videos: Number(s.videoCount ?? 0),
          },
        };
      },
      () => ({ data: { subscribers: 4820, views: 512000, videos: 87 } }),
    );
  }

  async listRecent() {
    return this.call<{ videoId: string; title: string; views: number }[]>(
      "listRecent",
      async () => {
        const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&forMine=true&order=date&maxResults=3&type=video&key=${config.youtubeApiKey}`;
        const res = await this.http<{
          items?: { id: { videoId: string }; snippet: { title: string } }[];
        }>(url);
        const data = (res.items ?? []).map((i) => ({
          videoId: i.id.videoId,
          title: i.snippet.title,
          views: 0,
        }));
        return { data };
      },
      () => ({
        data: [
          { videoId: mockId("yt"), title: "How our team ships weekly", views: 12400 },
          { videoId: mockId("yt"), title: "Behind the scenes: launch day", views: 8900 },
          { videoId: mockId("yt"), title: "Customer story — 3x growth", views: 6100 },
        ],
      }),
    );
  }
}
