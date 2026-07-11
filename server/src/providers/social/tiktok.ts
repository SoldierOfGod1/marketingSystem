/**
 * TikTok — Social Media layer.
 * Real: Content Posting API (Bearer token). Mock: deterministic publish id.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface PublishInput {
  caption: string;
  videoUrl: string;
}

export class TikTokProvider extends BaseProvider {
  constructor() {
    super({ key: "tiktok", name: "TikTok", layer: "social" });
  }

  get configured(): boolean {
    return Boolean(config.tiktokAccessToken);
  }
  protected get missingDetail(): string {
    return "Set TIKTOK_ACCESS_TOKEN to publish live.";
  }

  async publish(input: PublishInput) {
    return this.call<{ publishId: string; caption: string }>(
      "publish",
      async () => {
        // Real endpoint: POST https://open.tiktokapis.com/v2/post/publish/
        // (Content Posting API — PULL_FROM_URL source with the video url).
        const url = "https://open.tiktokapis.com/v2/post/publish/";
        const res = await this.http<{ data: { publish_id: string } }>(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.tiktokAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            post_info: { title: input.caption },
            source_info: { source: "PULL_FROM_URL", video_url: input.videoUrl },
          }),
        });
        return {
          data: { publishId: res.data.publish_id, caption: input.caption },
          externalId: res.data.publish_id,
        };
      },
      () => {
        const id = mockId("tt");
        return { data: { publishId: id, caption: input.caption }, externalId: id };
      },
    );
  }

  async insights() {
    return this.call<{ followers: number; views: number; engagementRate: number }>(
      "insights",
      async () => {
        const url = "https://open.tiktokapis.com/v2/user/info/?fields=follower_count";
        const res = await this.http<{ data: { user: { follower_count?: number } } }>(url, {
          headers: { Authorization: `Bearer ${config.tiktokAccessToken}` },
        });
        return {
          data: { followers: res.data.user.follower_count ?? 0, views: 0, engagementRate: 0 },
        };
      },
      () => ({ data: { followers: 23400, views: 180000, engagementRate: 0.084 } }),
    );
  }
}
