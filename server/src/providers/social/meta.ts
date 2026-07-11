/**
 * Meta (Facebook Pages) — Social Media layer.
 * Real: Graph API v21 page feed publish. Mock: deterministic post id.
 * Reference implementation for all providers in this repo.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface PublishInput {
  message: string;
  link?: string;
}

export class MetaProvider extends BaseProvider {
  constructor() {
    super({ key: "meta", name: "Meta Business (Pages)", layer: "social" });
  }

  get configured(): boolean {
    return Boolean(config.metaAccessToken && config.metaPageId);
  }
  protected get missingDetail(): string {
    return "Set META_ACCESS_TOKEN and META_PAGE_ID to publish live.";
  }

  async publish(input: PublishInput) {
    return this.call<{ postId: string; message: string }>(
      "publish",
      async () => {
        const url = `https://graph.facebook.com/v21.0/${config.metaPageId}/feed`;
        const body = new URLSearchParams({
          message: input.message,
          access_token: config.metaAccessToken!,
        });
        if (input.link) body.set("link", input.link);
        const res = await this.http<{ id: string }>(url, { method: "POST", body });
        return { data: { postId: res.id, message: input.message }, externalId: res.id };
      },
      () => {
        const id = mockId("fb");
        return { data: { postId: id, message: input.message }, externalId: id };
      },
    );
  }

  async insights() {
    return this.call<{ followers: number; reach: number; engagementRate: number }>(
      "insights",
      async () => {
        const url = `https://graph.facebook.com/v21.0/${config.metaPageId}?fields=followers_count&access_token=${config.metaAccessToken}`;
        const res = await this.http<{ followers_count?: number }>(url);
        return {
          data: {
            followers: res.followers_count ?? 0,
            reach: 0,
            engagementRate: 0,
          },
        };
      },
      () => ({ data: { followers: 8420, reach: 31200, engagementRate: 0.047 } }),
    );
  }
}
