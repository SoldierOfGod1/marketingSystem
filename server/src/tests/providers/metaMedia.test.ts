/**
 * Posts with pictures and video.
 *
 * Facebook uses a different endpoint per shape — a photo, several photos, or a
 * video — and uploads the file itself rather than a URL, since the media lives
 * on this machine. These pin each shape to the right call.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from "vitest";
import { MetaProvider } from "../../providers/social/meta.js";
import { resolveMediaFile, mediaContentType } from "../../core/media.js";

const PAGE = { pageId: "111", accessToken: "tok" };
let dir: string;
let jpg: string;
let jpg2: string;
let mp4: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "meta-media-"));
  jpg = path.join(dir, "a.jpg");
  jpg2 = path.join(dir, "b.jpg");
  mp4 = path.join(dir, "c.mp4");
  fs.writeFileSync(jpg, "jpeg-bytes");
  fs.writeFileSync(jpg2, "jpeg-bytes-2");
  fs.writeFileSync(mp4, "mp4-bytes");
});

afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

afterEach(() => vi.unstubAllGlobals());

type Call = [string, RequestInit];

function stubFetch(responses: object[]) {
  const queue = [...responses];
  const fetchMock = vi.fn(async () => new Response(JSON.stringify(queue.shift() ?? {}), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("MetaProvider.publish with media", () => {
  it("uploads a single image as a photo post with the text as its caption", async () => {
    const fetchMock = stubFetch([{ id: "photo1", post_id: "111_555" }]);

    const r = await new MetaProvider().publish(
      { message: "caption", media: [{ type: "image", path: jpg }] },
      PAGE,
    );

    expect(r.ok).toBe(true);
    expect(r.externalId).toBe("111_555");
    const [url, init] = fetchMock.mock.calls[0] as unknown as Call;
    expect(url).toBe("https://graph.facebook.com/v21.0/111/photos");
    const form = init.body as FormData;
    expect(form.get("message")).toBe("caption");
    expect(form.get("access_token")).toBe("tok");
    expect(form.get("source")).toBeInstanceOf(Blob);
  });

  it("uploads several images unpublished, then posts them together", async () => {
    const fetchMock = stubFetch([{ id: "p1" }, { id: "p2" }, { id: "111_777" }]);

    const r = await new MetaProvider().publish(
      { message: "two pics", media: [{ type: "image", path: jpg }, { type: "image", path: jpg2 }] },
      PAGE,
    );

    expect(r.externalId).toBe("111_777");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const uploads = fetchMock.mock.calls.slice(0, 2) as unknown as Call[];
    for (const [url, init] of uploads) {
      expect(url).toBe("https://graph.facebook.com/v21.0/111/photos");
      expect((init.body as FormData).get("published")).toBe("false");
    }
    const [feedUrl, feedInit] = fetchMock.mock.calls[2] as unknown as Call;
    expect(feedUrl).toBe("https://graph.facebook.com/v21.0/111/feed");
    const body = feedInit.body as URLSearchParams;
    expect(body.get("message")).toBe("two pics");
    expect(body.get("attached_media[0]")).toBe(JSON.stringify({ media_fbid: "p1" }));
    expect(body.get("attached_media[1]")).toBe(JSON.stringify({ media_fbid: "p2" }));
  });

  it("uploads a video to the video host with the text as its description", async () => {
    const fetchMock = stubFetch([{ id: "vid9" }]);

    const r = await new MetaProvider().publish(
      { message: "watch", media: [{ type: "video", path: mp4 }] },
      PAGE,
    );

    expect(r.externalId).toBe("vid9");
    const [url, init] = fetchMock.mock.calls[0] as unknown as Call;
    expect(url).toBe("https://graph-video.facebook.com/v21.0/111/videos");
    const form = init.body as FormData;
    expect(form.get("description")).toBe("watch");
    expect(form.get("source")).toBeInstanceOf(Blob);
  });
});

describe("resolveMediaFile", () => {
  it("resolves a plain file name inside the business's media folder", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "media-root-"));
    fs.mkdirSync(path.join(root, "expressbnb", "media"), { recursive: true });
    fs.writeFileSync(path.join(root, "expressbnb", "media", "pic.jpg"), "x");

    expect(resolveMediaFile("expressbnb", "pic.jpg", root)).toBe(path.join(root, "expressbnb", "media", "pic.jpg"));
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("refuses anything that could escape the folder, and missing files", () => {
    const root = os.tmpdir();
    for (const bad of ["../.env", "..\\x.jpg", "a/b.jpg", ".hidden", "", "missing.jpg"]) {
      expect(resolveMediaFile("expressbnb", bad, root)).toBeNull();
    }
    expect(resolveMediaFile("../x", "pic.jpg", root)).toBeNull();
  });

  it("names a content type only for media it serves", () => {
    expect(mediaContentType("a.JPG")).toBe("image/jpeg");
    expect(mediaContentType("a.png")).toBe("image/png");
    expect(mediaContentType("a.mp4")).toBe("video/mp4");
    expect(mediaContentType("a.html")).toBeNull();
  });
});
