/**
 * WordPress / CMS — Content layer.
 * Real: WP REST API v2 (/wp-json/wp/v2/posts) with application-password basic auth.
 * Mock: deterministic post id + url.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface WpPublishInput {
  title: string;
  content: string;
  status?: "publish" | "draft";
  tags?: string[];
}

export class WordPressProvider extends BaseProvider {
  constructor() {
    super({ key: "wordpress", name: "WordPress / CMS", layer: "content" });
  }

  get configured(): boolean {
    return Boolean(
      config.wordpressBaseUrl &&
        config.wordpressUsername &&
        config.wordpressAppPassword,
    );
  }
  protected get missingDetail(): string {
    return "Set WORDPRESS_BASE_URL, WORDPRESS_USERNAME and WORDPRESS_APP_PASSWORD to publish live.";
  }

  private authHeader(): string {
    const raw = `${config.wordpressUsername}:${config.wordpressAppPassword}`;
    return "Basic " + Buffer.from(raw).toString("base64");
  }

  async publishPost(input: WpPublishInput) {
    return this.call<{ postId: number | string; url: string; status: string }>(
      "publishPost",
      async () => {
        const url = `${config.wordpressBaseUrl!.replace(/\/$/, "")}/wp-json/wp/v2/posts`;
        const res = await this.http<{ id: number; link: string; status: string }>(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: this.authHeader(),
          },
          body: JSON.stringify({
            title: input.title,
            content: input.content,
            status: input.status ?? "publish",
          }),
        });
        return { data: { postId: res.id, url: res.link, status: res.status }, externalId: String(res.id) };
      },
      () => {
        const id = mockId("wp");
        const slug = input.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40);
        return {
          data: {
            postId: id,
            url: `https://example.com/${slug}`,
            status: input.status ?? "publish",
          },
          externalId: id,
        };
      },
    );
  }

  async listPosts() {
    return this.call<Array<{ id: number | string; title: string }>>(
      "listPosts",
      async () => {
        const url = `${config.wordpressBaseUrl!.replace(/\/$/, "")}/wp-json/wp/v2/posts?per_page=5`;
        const res = await this.http<Array<{ id: number; title: { rendered: string } }>>(url, {
          headers: { Authorization: this.authHeader() },
        });
        return { data: res.map((p) => ({ id: p.id, title: p.title.rendered })) };
      },
      () => ({
        data: [
          { id: mockId("wp"), title: "5 Signs Your Storefront Needs a Refresh" },
          { id: mockId("wp"), title: "How Local SEO Wins Toronto Customers" },
        ],
      }),
    );
  }
}
