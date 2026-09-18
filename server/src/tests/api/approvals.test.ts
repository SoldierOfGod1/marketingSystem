/**
 * The approval API — the surface the owner's tap actually travels through.
 *
 * The repo suite proves the state machine is correct. This one proves the edge
 * in front of it does not undo that: that a decision cannot be aimed at another
 * tenant's row, that the tenant is taken from the resolved business rather than
 * from anything the caller can set, and that a second tap is answered honestly
 * rather than reported as a fresh decision.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from "vitest";
import { envPrefixFor } from "../../providers/social/metaPages.js";
import request from "supertest";

const API_KEY = "3f9c1d7a48e25b60c9af13de8072b4e5a6d0f82c7b91e34a5d6c8f0b2e714a9d";
const WEBHOOK_SECRET = "8b2e4f091a7c63d5e08f2b6a4d19c73e5f0a8c261b9d47e3a0c5f8b16d29e740";

process.env.API_KEY = API_KEY;
process.env.WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.CORS_ORIGINS = "http://localhost:3000";

// `config` freezes at import time, so the app must be imported after the env
// above is set — hence the dynamic imports in beforeAll.
let app: import("express").Express;
let approvals: typeof import("../../data/repos/approvals.js").approvals;
let businesses: typeof import("../../data/repos/businesses.js").businesses;
let resetTestDb: typeof import("../helpers/testDb.js").resetTestDb;
let alphaId: string;
let betaId: string;
let alphaSlug: string;

// A blog post: approving one records the decision without publishing, which is
// what the decision tests below are about. Publishing has its own suite.
const post = (title: string, over: Record<string, unknown> = {}) => ({
  kind: "blog_post" as const,
  channel: "wordpress",
  payload: { title, excerpt: "…" },
  urgent: false,
  ...over,
});

/** Alpha is the default business, so unnamed requests resolve to it. */
const asAlpha = (path: string) => request(app).get(path).set("x-api-key", API_KEY);
const asBeta = (path: string) =>
  request(app).get(path).set("x-api-key", API_KEY).set("x-business-slug", "beta");

beforeAll(async () => {
  const { createApp } = await import("../../api/server.js");
  const { registerHandlers } = await import("../../core/orchestrator.js");
  ({ approvals } = await import("../../data/repos/approvals.js"));
  ({ businesses } = await import("../../data/repos/businesses.js"));
  ({ resetTestDb } = await import("../helpers/testDb.js"));

  registerHandlers();
  app = createApp();
});

beforeEach(async () => {
  const { config } = await import("../../config.js");
  await resetTestDb();
  // The default slug must exist or every /api request 404s before reaching the
  // code under test.
  alphaSlug = config.defaultBusinessSlug;
  alphaId = (await businesses.create({ name: "Alpha", slug: alphaSlug })).id;
  betaId = (await businesses.create({ name: "Beta", slug: "beta" })).id;
});

afterAll(async () => {
  const { closePool } = await import("../../data/pg.js");
  await closePool();
});

describe("GET /api/approvals", () => {
  it("requires the API key", async () => {
    await request(app).get("/api/approvals").expect(401);
  });

  it("returns only the resolved business's queue", async () => {
    await approvals.add(alphaId, post("Alpha post"));
    await approvals.add(betaId, post("Beta post"));

    const mine = await asAlpha("/api/approvals").expect(200);
    expect(mine.body.approvals).toHaveLength(1);
    expect(mine.body.approvals[0].payload.title).toBe("Alpha post");

    const theirs = await asBeta("/api/approvals").expect(200);
    expect(theirs.body.approvals).toHaveLength(1);
    expect(theirs.body.approvals[0].payload.title).toBe("Beta post");
  });

  it("filters by status", async () => {
    const a = await approvals.add(alphaId, post("Decided"));
    await approvals.add(alphaId, post("Waiting"));
    await approvals.decide(alphaId, a.id, "approved", "owner");

    const pending = await asAlpha("/api/approvals?status=pending").expect(200);
    expect(pending.body.approvals).toHaveLength(1);
    expect(pending.body.approvals[0].payload.title).toBe("Waiting");
  });

  it("rejects an unknown status rather than ignoring it", async () => {
    // Silently returning the unfiltered queue would read as "nothing matches
    // that status" — the opposite of the truth.
    await asAlpha("/api/approvals?status=banana").expect(400);
  });

  it("rejects a nonsensical limit", async () => {
    await asAlpha("/api/approvals?limit=-1").expect(400);
    await asAlpha("/api/approvals?limit=99999").expect(400);
  });

  it("404s for an unknown business slug instead of falling back", async () => {
    await request(app).get("/api/approvals").set("x-api-key", API_KEY)
      .set("x-business-slug", "does-not-exist").expect(404);
  });
});

describe("POST /api/approvals/:id/decide", () => {
  const decide = (id: string, body: object, slug?: string) => {
    const req = request(app).post(`/api/approvals/${id}/decide`).set("x-api-key", API_KEY);
    if (slug) req.set("x-business-slug", slug);
    return req.send(body);
  };

  it("approves a pending item", async () => {
    const created = await approvals.add(alphaId, post("Spring launch"));

    const res = await decide(created.id, { decision: "approved" }).expect(200);
    expect(res.body.changed).toBe(true);
    expect(res.body.approval.status).toBe("approved");
    expect(res.body.approval.decidedBy).toBe("owner");
  });

  it("reports a second tap as unchanged rather than as a fresh decision", async () => {
    const created = await approvals.add(alphaId, post("Spring launch"));

    await decide(created.id, { decision: "approved" }).expect(200);
    const second = await decide(created.id, { decision: "approved" }).expect(200);

    expect(second.body.changed).toBe(false);
    expect(second.body.approval.status).toBe("approved");
  });

  it("cannot decide another business's approval", async () => {
    const alphaItem = await approvals.add(alphaId, post("Alpha post"));

    // Beta names Alpha's id. The tenant comes from the resolved business, so
    // there is no id to guess your way into.
    await decide(alphaItem.id, { decision: "approved" }, "beta").expect(404);

    const untouched = await approvals.get(alphaId, alphaItem.id);
    expect(untouched?.status).toBe("pending");
  });

  it("ignores a businessId supplied in the body", async () => {
    const alphaItem = await approvals.add(alphaId, post("Alpha post"));

    // Strict schema: naming a tenant in the body is rejected outright rather
    // than silently ignored, so a caller cannot believe it worked.
    await decide(alphaItem.id, { decision: "approved", businessId: betaId }).expect(400);
  });

  it("rejects a decision that is not approve or reject", async () => {
    const created = await approvals.add(alphaId, post("Spring launch"));

    // "published" is a real status but not a decision the owner can make —
    // reaching it requires an actual publish.
    await decide(created.id, { decision: "published" }).expect(400);
    await decide(created.id, {}).expect(400);
  });

  it("404s for an unknown id", async () => {
    await decide("no-such-id", { decision: "approved" }).expect(404);
  });
});

describe("GET /api/portfolio", () => {
  it("returns every business with its pending count", async () => {
    await approvals.add(alphaId, post("A1"));
    await approvals.add(alphaId, post("A2"));
    await approvals.add(betaId, post("B1"));

    const res = await request(app).get("/api/portfolio").set("x-api-key", API_KEY).expect(200);

    expect(res.body.businesses).toHaveLength(2);
    expect(res.body.pendingCounts[alphaId]).toBe(2);
    expect(res.body.pendingCounts[betaId]).toBe(1);
  });

  it("reports zero rather than omitting a business with an empty queue", async () => {
    // A missing key would render as a blank badge instead of a confident "0".
    const res = await request(app).get("/api/portfolio").set("x-api-key", API_KEY).expect(200);
    expect(res.body.pendingCounts[alphaId]).toBe(0);
    expect(res.body.pendingCounts[betaId]).toBe(0);
  });

  it("requires the API key", async () => {
    await request(app).get("/api/portfolio").expect(401);
  });
});

/**
 * The owner's tap is the only thing that publishes. These pin both halves:
 * approving sends exactly the text that was reviewed, and nothing else — a
 * pending, rejected or directly-submitted post — ever reaches a Page.
 */
describe("approve → publish", () => {
  const fbPost = (message: string) =>
    post("FB post", { kind: "social_post", channel: "meta", payload: { title: "FB post", message } });
  const decideAs = (id: string, decision: string) =>
    request(app)
      .post(`/api/approvals/${id}/decide`)
      .set("x-api-key", API_KEY)
      .send({ decision });

  function connectAlphaPage() {
    vi.stubEnv(`${envPrefixFor(alphaSlug)}_META_PAGE_ID`, "999");
    vi.stubEnv(`${envPrefixFor(alphaSlug)}_META_ACCESS_TOKEN`, "tok-alpha");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "999_123" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("approving a Facebook post publishes the reviewed text and records the post id", async () => {
    const fetchMock = connectAlphaPage();
    const item = await approvals.add(alphaId, fbPost("Heritage Day is on a Thursday."));

    const res = await decideAs(item.id, "approved").expect(200);

    expect(res.body.approval.status).toBe("published");
    expect(res.body.approval.externalRef).toBe("999_123");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/999/feed");
    expect((init.body as URLSearchParams).get("message")).toBe("Heritage Day is on a Thursday.");
  });

  it("rejecting a post never publishes it", async () => {
    const fetchMock = connectAlphaPage();
    const item = await approvals.add(alphaId, fbPost("nope"));

    const res = await decideAs(item.id, "rejected").expect(200);

    expect(res.body.approval.status).toBe("rejected");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("marks the post failed, with a reason, when the business has no Page connected", async () => {
    const item = await approvals.add(alphaId, fbPost("hello"));

    const res = await decideAs(item.id, "approved").expect(200);

    expect(res.body.approval.status).toBe("failed");
    expect(res.body.approval.failureReason).toMatch(/not connected/i);
  });

  it("a publish task for a post that is still pending does nothing", async () => {
    const fetchMock = connectAlphaPage();
    const { queue } = await import("../../core/queue/taskQueue.js");
    const { drainNow } = await import("../../core/orchestrator.js");
    const item = await approvals.add(alphaId, fbPost("not yet"));

    queue.enqueue("publish-social", { businessId: alphaId, approvalId: item.id });
    await drainNow();

    expect(fetchMock).not.toHaveBeenCalled();
    expect((await approvals.get(alphaId, item.id))?.status).toBe("pending");
  });

  it("submitting a post through /api/actions queues it for approval instead of publishing", async () => {
    const fetchMock = connectAlphaPage();

    const res = await request(app)
      .post("/api/actions")
      .set("x-api-key", API_KEY)
      .send({ type: "publish-social", payload: { channel: "meta", title: "Draft", message: "Hi there" } })
      .expect(202);

    expect(res.body.approval.status).toBe("pending");
    expect(res.body.approval.payload.message).toBe("Hi there");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});


describe("post media", () => {
  const submit = (payload: Record<string, unknown>) =>
    request(app)
      .post("/api/actions")
      .set("x-api-key", API_KEY)
      .send({ type: "publish-social", payload: { channel: "meta", message: "hi", ...payload } });

  it("requires the API key to read media", async () => {
    await request(app).get(`/api/media/${alphaSlug}/pic.jpg`).expect(401);
  });

  it("404s for unknown businesses, missing files and escape attempts", async () => {
    for (const path of [
      "/api/media/nobody/pic.jpg",
      `/api/media/${alphaSlug}/definitely-missing.jpg`,
      `/api/media/${alphaSlug}/..%2F..%2F.env`,
      `/api/media/${alphaSlug}/business.json`,
    ]) {
      const res = await request(app).get(path).set("x-api-key", API_KEY);
      expect([400, 404]).toContain(res.status);
    }
  });

  it("rejects a post that names a file that does not exist", async () => {
    const res = await submit({ media: [{ type: "image", file: "not-there-at-all.jpg" }] }).expect(400);
    expect(res.body.error).toMatch(/not found/);
  });

  it("rejects a path instead of a bare file name", async () => {
    await submit({ media: [{ type: "image", file: "../secret.jpg" }] }).expect(400);
  });

  it("rejects mixing a video with images, and a type that does not match the file", async () => {
    await submit({ media: [{ type: "video", file: "a.mp4" }, { type: "image", file: "b.jpg" }] }).expect(400);
    await submit({ media: [{ type: "image", file: "a.mp4" }] }).expect(400);
  });
});
