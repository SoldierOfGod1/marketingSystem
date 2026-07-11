/**
 * Google Business Profile — Local SEO layer.
 * Real: Business Profile API v4 localPosts. Mock: deterministic post id.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface CreatePostInput {
  summary: string;
  callToAction?: string;
}

export class GoogleBusinessProfileProvider extends BaseProvider {
  constructor() {
    super({ key: "googleBusinessProfile", name: "Google Business Profile", layer: "seo" });
  }

  get configured(): boolean {
    return Boolean(config.googleAccessToken && config.googleBusinessLocationId);
  }
  protected get missingDetail(): string {
    return "Set GOOGLE_ACCESS_TOKEN and GOOGLE_BUSINESS_LOCATION_ID to manage the profile live.";
  }

  async createPost(input: CreatePostInput) {
    return this.call<{ localPostId: string; summary: string }>(
      "createPost",
      async () => {
        // POST /v4/{accountId}/locations/{locationId}/localPosts
        const url = `https://mybusiness.googleapis.com/v4/${config.googleBusinessAccountId}/locations/${config.googleBusinessLocationId}/localPosts`;
        const body: Record<string, unknown> = { summary: input.summary };
        if (input.callToAction) body.callToAction = { actionType: input.callToAction };
        const res = await this.http<{ name: string }>(url, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.googleAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
        });
        return { data: { localPostId: res.name, summary: input.summary }, externalId: res.name };
      },
      () => {
        const id = mockId("gbp");
        return { data: { localPostId: id, summary: input.summary }, externalId: id };
      },
    );
  }

  async getProfile() {
    return this.call<{ name: string; rating: number; reviewCount: number; verified: boolean }>(
      "getProfile",
      async () => ({
        data: { name: "Structure Webworks", rating: 4.8, reviewCount: 214, verified: true },
      }),
      () => ({ data: { name: "Structure Webworks", rating: 4.8, reviewCount: 214, verified: true } }),
    );
  }
}
