/**
 * Posting a Short to a connected YouTube channel.
 *
 * Google is stubbed. What is under test: the ownership check runs before a
 * single byte is sent, the kids'-channel declaration always goes with the
 * video, and Google's resumable two-step upload is followed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";

const { uploadShort } = await import("../../providers/social/youtubeChannel.js");

const CTX = { channelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ", refreshToken: "1//refresh" };
const SESSION = "https://www.googleapis.com/upload/youtube/v3/videos?upload_id=abc";
const VIDEO = Buffer.from("fake-mp4-bytes");
const SHORT = {
  title: "How many legs do 3 chickens have? 🐔 | Maths for Kids",
  description: "Count in twos with Zuri.",
  tags: ["maths for kids"],
  madeForKids: true,
  privacy: "public" as const,
};

type Call = { url: string; init?: RequestInit };

function google(ownerId = CTX.channelId): Call[] {
  const calls: Call[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    calls.push({ url, init });
    const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
      ({ ok: status < 300, status, headers: new Headers(headers), text: async () => JSON.stringify(body) }) as Response;
    if (url.includes("oauth2.googleapis.com/token")) return json({ access_token: "at", expires_in: 3600 });
    if (url.includes("/channels?")) return json({ items: [{ id: ownerId, snippet: { title: "x" } }] });
    if (url.includes("uploadType=resumable")) return json({}, 200, { location: SESSION });
    if (url === SESSION) return json({ id: "vid123", status: { uploadStatus: "uploaded" } });
    return json({}, 404);
  });
  return calls;
}

describe("youtube upload", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("opens a resumable session with the metadata, then sends the bytes", async () => {
    const calls = google();
    const r = await uploadShort(CTX, VIDEO, SHORT);
    expect(r).toEqual({ videoId: "vid123", url: "https://www.youtube.com/shorts/vid123" });

    const open = calls.find((c) => c.url.includes("uploadType=resumable"))!;
    const meta = JSON.parse(String(open.init?.body));
    expect(meta.snippet).toMatchObject({ title: SHORT.title, categoryId: "27", tags: SHORT.tags });
    expect(meta.status).toMatchObject({ privacyStatus: "public", selfDeclaredMadeForKids: true });
    expect((open.init?.headers as Record<string, string>)["X-Upload-Content-Length"]).toBe(String(VIDEO.length));

    const put = calls.find((c) => c.url === SESSION)!;
    expect(put.init?.method).toBe("PUT");
  });

  it("schedules: uploads private with a publish time YouTube acts on", async () => {
    const calls = google();
    await uploadShort(CTX, VIDEO, { ...SHORT, publishAt: "2026-10-29T13:30:00.000Z" });
    const meta = JSON.parse(String(calls.find((c) => c.url.includes("uploadType=resumable"))!.init?.body));
    expect(meta.status).toMatchObject({ privacyStatus: "private", publishAt: "2026-10-29T13:30:00.000Z" });
  });

  it("refuses before uploading when the grant does not own the channel", async () => {
    const calls = google("UCsomeoneElsesChannel0000");
    await expect(uploadShort(CTX, VIDEO, SHORT)).rejects.toThrow(/does not own/);
    expect(calls.some((c) => c.url.includes("/upload/"))).toBe(false);
  });

  it("refuses a title YouTube would reject", async () => {
    google();
    await expect(uploadShort(CTX, VIDEO, { ...SHORT, title: "x".repeat(101) })).rejects.toThrow(/100/);
    await expect(uploadShort(CTX, VIDEO, { ...SHORT, title: "a <b> c" })).rejects.toThrow(/< or >/);
  });
});
