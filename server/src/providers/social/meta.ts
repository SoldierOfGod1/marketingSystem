/**
 * Meta (Facebook Pages) — Social Media layer.
 * Real: Graph API v21 page publish. Mock: deterministic post id.
 * Reference implementation for all providers in this repo.
 *
 * Live per business, not globally: each call is given the Page of the business
 * it acts for (see metaPages.ts). No Page means mock, never a shared Page.
 *
 * Post shapes, each on its own endpoint:
 *   text only      → POST /{page}/feed
 *   one image      → POST /{page}/photos            (text becomes the caption)
 *   2+ images      → POST /{page}/photos unpublished, then /{page}/feed with attached_media
 *   one video      → POST graph-video /{page}/videos (text becomes the description)
 * Files are uploaded from disk, since the media lives on this machine.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { BaseProvider, mockId } from "../base.js";
import { anyMetaPageConfigured, type MetaPage } from "./metaPages.js";
import { mediaContentType } from "../../core/media.js";

export interface PostMediaFile {
  type: "image" | "video";
  /** Absolute path, already validated by core/media.ts. */
  path: string;
}

export interface PublishInput {
  message: string;
  link?: string;
  media?: readonly PostMediaFile[];
}

const GRAPH = "https://graph.facebook.com/v21.0";
const GRAPH_VIDEO = "https://graph-video.facebook.com/v21.0";

/** Compare on visible text only; Facebook trims and re-wraps whitespace. */
const normalise = (text: string): string => text.replace(/\s+/g, " ").trim();

async function fileBlob(file: string): Promise<Blob> {
  const bytes = await readFile(file);
  return new Blob([bytes], { type: mediaContentType(file) ?? "application/octet-stream" });
}

export class MetaProvider extends BaseProvider {
  constructor() {
    super({ key: "meta", name: "Meta Business (Pages)", layer: "social" });
  }

  /** Whether any business can post live. Each call still decides for its own business. */
  get configured(): boolean {
    return anyMetaPageConfigured();
  }
  protected get missingDetail(): string {
    return "Set <BUSINESS>_META_PAGE_ID and <BUSINESS>_META_ACCESS_TOKEN to publish live.";
  }

  async publish(input: PublishInput, page?: MetaPage | null) {
    return this.call<{ postId: string; message: string }>(
      "publish",
      async () => {
        const postId = await this.publishLive(input, page!);
        return { data: { postId, message: input.message }, externalId: postId };
      },
      () => {
        const id = mockId("fb");
        return { data: { postId: id, message: input.message }, externalId: id };
      },
      Boolean(page),
    );
  }

  private async publishLive(input: PublishInput, page: MetaPage): Promise<string> {
    const media = input.media ?? [];
    const video = media.find((m) => m.type === "video");
    if (video) return this.postVideo(page, video.path, input.message);

    const images = media.filter((m) => m.type === "image");
    if (images.length === 1) {
      const res = await this.uploadPhoto(page, images[0]!.path, { message: input.message });
      return res.post_id ?? res.id;
    }
    if (images.length > 1) {
      // Sequential: parallel uploads to one Page trip rate limits and make a
      // partial failure impossible to attribute.
      const ids: string[] = [];
      for (const image of images) {
        ids.push((await this.uploadPhoto(page, image.path, { published: "false" })).id);
      }
      return this.postFeed(page, input, ids);
    }
    return this.postFeed(page, input, []);
  }

  private async postFeed(page: MetaPage, input: PublishInput, mediaIds: readonly string[]): Promise<string> {
    const body = new URLSearchParams({ message: input.message, access_token: page.accessToken });
    if (input.link && mediaIds.length === 0) body.set("link", input.link);
    mediaIds.forEach((id, i) => body.set(`attached_media[${i}]`, JSON.stringify({ media_fbid: id })));
    const res = await this.http<{ id: string }>(`${GRAPH}/${page.pageId}/feed`, { method: "POST", body });
    return res.id;
  }

  private async uploadPhoto(
    page: MetaPage,
    file: string,
    fields: Record<string, string>,
  ): Promise<{ id: string; post_id?: string }> {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.set(k, v);
    form.set("access_token", page.accessToken);
    form.set("source", await fileBlob(file), path.basename(file));
    return this.http(`${GRAPH}/${page.pageId}/photos`, { method: "POST", body: form });
  }

  private async postVideo(page: MetaPage, file: string, description: string): Promise<string> {
    const form = new FormData();
    form.set("description", description);
    form.set("access_token", page.accessToken);
    form.set("source", await fileBlob(file), path.basename(file));
    const res = await this.http<{ id: string }>(`${GRAPH_VIDEO}/${page.pageId}/videos`, { method: "POST", body: form });
    return res.id;
  }

  /**
   * The id of a recent Page post carrying this exact text, if there is one.
   *
   * Used before retrying a failed publish: Facebook's HTTP 500 does not say
   * whether the post was created, and posting twice to a live Page is worse
   * than not retrying at all. Null when nothing matches or the Page cannot be
   * read — the caller treats "cannot tell" as "do not retry".
   */
  async findPostByMessage(page: MetaPage, message: string): Promise<string | null> {
    const url = `${GRAPH}/${page.pageId}/feed?fields=id,message&limit=25&access_token=${page.accessToken}`;
    const res = await this.http<{ data?: Array<{ id: string; message?: string }> }>(url);
    const target = normalise(message);
    return res.data?.find((p) => p.message && normalise(p.message) === target)?.id ?? null;
  }

  async insights(page?: MetaPage | null) {
    return this.call<{ followers: number; reach: number; engagementRate: number }>(
      "insights",
      async () => {
        const url = `${GRAPH}/${page!.pageId}?fields=followers_count&access_token=${page!.accessToken}`;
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
      Boolean(page),
    );
  }
}
