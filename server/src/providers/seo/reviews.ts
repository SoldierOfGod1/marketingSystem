/**
 * Reviews — Local SEO layer.
 * Real: Business Profile API v4 reviews. Mock: deterministic sample reviews.
 */
import { BaseProvider } from "../base.js";
import { config } from "../../config.js";

export interface ReviewItem {
  author: string;
  rating: number; // 1..5
  text: string;
  platform: "google";
}

export interface ReplyInput {
  reviewId: string;
  text: string;
}

export class ReviewsProvider extends BaseProvider {
  constructor() {
    super({ key: "reviews", name: "Reviews", layer: "seo" });
  }

  get configured(): boolean {
    return Boolean(config.googleAccessToken);
  }
  protected get missingDetail(): string {
    return "Set GOOGLE_ACCESS_TOKEN to sync live reviews.";
  }

  async fetchReviews() {
    return this.call<ReviewItem[]>(
      "fetchReviews",
      async () => {
        // GET /v4/{accountId}/locations/{locationId}/reviews
        const url = `https://mybusiness.googleapis.com/v4/${config.googleBusinessAccountId}/locations/${config.googleBusinessLocationId}/reviews`;
        const res = await this.http<{
          reviews?: Array<{ reviewer?: { displayName?: string }; starRating?: number; comment?: string }>;
        }>(url, { headers: { Authorization: `Bearer ${config.googleAccessToken}` } });
        const data: ReviewItem[] = (res.reviews ?? []).map((r) => ({
          author: r.reviewer?.displayName ?? "Anonymous",
          rating: r.starRating ?? 5,
          text: r.comment ?? "",
          platform: "google",
        }));
        return { data };
      },
      () => ({
        data: [
          { author: "Jordan P.", rating: 5, text: "Fantastic build, fast turnaround.", platform: "google" },
          { author: "Amara N.", rating: 4, text: "Great team, minor delays but solid result.", platform: "google" },
          { author: "Leo M.", rating: 5, text: "Highly recommend for local SEO work.", platform: "google" },
        ],
      }),
    );
  }

  async reply(input: ReplyInput) {
    return this.call<{ reviewId: string; replied: boolean }>(
      "reply",
      async () => {
        // PUT /v4/{accountId}/locations/{locationId}/reviews/{reviewId}/reply
        const url = `https://mybusiness.googleapis.com/v4/${config.googleBusinessAccountId}/locations/${config.googleBusinessLocationId}/reviews/${input.reviewId}/reply`;
        await this.http<unknown>(url, {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${config.googleAccessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ comment: input.text }),
        });
        return { data: { reviewId: input.reviewId, replied: true }, externalId: input.reviewId };
      },
      () => ({ data: { reviewId: input.reviewId, replied: true }, externalId: input.reviewId }),
    );
  }
}
