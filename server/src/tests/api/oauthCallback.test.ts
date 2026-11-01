/**
 * The Google OAuth callback.
 *
 * This is the only route in the system that writes a credential while being
 * unauthenticated — it has to be, because Google redirects the owner's browser
 * to it and a browser carries no API key. The signed `state` is the entire
 * trust boundary, so these tests exercise it from the outside: what an attacker
 * who can reach the URL is able to make it store.
 *
 * The exchange with Google is stubbed. What is under test is the route's
 * decision-making, not Google's.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import request from "supertest";

const API_KEY = "3f9c1d7a48e25b60c9af13de8072b4e5a6d0f82c7b91e34a5d6c8f0b2e714a9d";
const WEBHOOK_SECRET = "8b2e4f091a7c63d5e08f2b6a4d19c73e5f0a8c261b9d47e3a0c5f8b16d29e740";

process.env.API_KEY = API_KEY;
process.env.WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.CORS_ORIGINS = "http://localhost:3000";
process.env.GOOGLE_OAUTH_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "test-client-secret";

let app: import("express").Express;
let signState: typeof import("../../api/oauth/state.js").signState;
let credentials: typeof import("../../data/repos/credentials.js").credentials;
let businesses: typeof import("../../data/repos/businesses.js").businesses;
let resetTestDb: typeof import("../helpers/testDb.js").resetTestDb;
let closePool: typeof import("../../data/pg.js").closePool;
let alphaId: string;
let betaId: string;

const REFRESH = "1//0g-refresh-token-from-google";

/** Stub Google's token endpoint. */
function googleReturns(body: unknown, ok = true): void {
  vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok,
    status: ok ? 200 : 400,
    text: async () => JSON.stringify(body),
  } as Response);
}

describe("google oauth callback", () => {
  beforeAll(async () => {
    ({ signState } = await import("../../api/oauth/state.js"));
    ({ credentials } = await import("../../data/repos/credentials.js"));
    ({ businesses } = await import("../../data/repos/businesses.js"));
    ({ resetTestDb } = await import("../helpers/testDb.js"));
    ({ closePool } = await import("../../data/pg.js"));
    app = (await import("../../api/server.js")).createApp();
  });

  beforeEach(async () => {
    await resetTestDb();
    vi.restoreAllMocks();
    alphaId = (await businesses.create({ name: "Alpha", slug: "alpha" })).id;
    betaId = (await businesses.create({ name: "Beta", slug: "beta" })).id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await closePool();
  });

  const callback = (query: Record<string, string>) =>
    request(app).get("/oauth/google/callback").query(query);

  it("stores both sources from one consent", async () => {
    googleReturns({ refresh_token: REFRESH });
    const state = signState(
      { businessId: alphaId, ga4PropertyId: "480123456", gscSiteUrl: "sc-domain:alpha.co.za" },
      WEBHOOK_SECRET,
    );

    const res = await callback({ code: "auth-code", state });

    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("connected=ga4%2CsearchConsole");
    expect(await credentials.reveal(alphaId, "ga4")).toContain("480123456");
    expect(await credentials.reveal(alphaId, "searchConsole")).toContain("alpha.co.za");
  });

  it("stores only the source the flow was started for", async () => {
    googleReturns({ refresh_token: REFRESH });
    const state = signState({ businessId: alphaId, ga4PropertyId: "480123456" }, WEBHOOK_SECRET);

    await callback({ code: "auth-code", state });

    expect(await credentials.reveal(alphaId, "ga4")).not.toBeNull();
    expect(await credentials.reveal(alphaId, "searchConsole")).toBeNull();
  });

  /**
   * The attack this route exists to survive. Anyone can reach this URL and
   * supply their own authorisation code; without valid state, none of it may
   * become a stored credential.
   */
  it("stores nothing when state is forged", async () => {
    googleReturns({ refresh_token: REFRESH });

    const res = await callback({ code: "attacker-code", state: "forged.signature" });

    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("connected=error");
    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
    expect(await credentials.reveal(betaId, "ga4")).toBeNull();
  });

  it("stores nothing when state was signed with the wrong secret", async () => {
    googleReturns({ refresh_token: REFRESH });
    const state = signState({ businessId: alphaId, ga4PropertyId: "480123456" }, "a-different-secret-entirely");

    await callback({ code: "auth-code", state });

    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
  });

  /** The token must never be exchanged, let alone stored, without valid state. */
  it("does not even call Google when state is invalid", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await callback({ code: "attacker-code", state: "forged.signature" });

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("writes the credential to the business named in state, not a default", async () => {
    googleReturns({ refresh_token: REFRESH });
    const state = signState({ businessId: betaId, ga4PropertyId: "999888777" }, WEBHOOK_SECRET);

    await callback({ code: "auth-code", state });

    expect(await credentials.reveal(betaId, "ga4")).toContain("999888777");
    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
  });

  /**
   * Google omits the refresh token when the account already granted these
   * scopes. Storing the response anyway would produce a credential that
   * decrypts fine and can never fetch anything.
   */
  it("stores nothing when Google returns no refresh token", async () => {
    googleReturns({ access_token: "only-an-access-token" });
    const state = signState({ businessId: alphaId, ga4PropertyId: "480123456" }, WEBHOOK_SECRET);

    const res = await callback({ code: "auth-code", state });

    expect(res.headers.location).toContain("connected=error");
    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
  });

  it("stores nothing when Google rejects the code", async () => {
    googleReturns({ error: "invalid_grant" }, false);
    const state = signState({ businessId: alphaId, ga4PropertyId: "480123456" }, WEBHOOK_SECRET);

    const res = await callback({ code: "stale-code", state });

    expect(res.headers.location).toContain("connected=error");
    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
  });

  /** Declining consent is a choice, not a failure — it must not read as one. */
  it("treats a declined consent as a cancellation", async () => {
    const state = signState({ businessId: alphaId, ga4PropertyId: "480123456" }, WEBHOOK_SECRET);

    const res = await callback({ error: "access_denied", state });

    expect(res.headers.location).toContain("Connection+cancelled");
    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
  });

  /**
   * The redirect target is built from configured origins, never from the
   * request — otherwise this unauthenticated route is an open redirect.
   */
  it("always returns to the configured dashboard origin", async () => {
    googleReturns({ refresh_token: REFRESH });
    const state = signState({ businessId: alphaId, ga4PropertyId: "480123456" }, WEBHOOK_SECRET);

    const res = await callback({ code: "auth-code", state, redirect_uri: "https://evil.example" });

    expect(res.headers.location).toMatch(/^http:\/\/localhost:3000\/portfolio/);
  });

  it("rejects a callback carrying no code at all", async () => {
    const state = signState({ businessId: alphaId, ga4PropertyId: "480123456" }, WEBHOOK_SECRET);

    const res = await callback({ state });

    expect(res.headers.location).toContain("connected=error");
    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
  });

  /** The start endpoint is the authenticated half and must stay that way. */
  it("refuses to start a flow without an api key", async () => {
    const res = await request(app)
      .post("/api/oauth/google/start")
      .send({ ga4PropertyId: "480123456" });

    expect(res.status).toBe(401);
  });

  it("refuses to start a flow that would connect nothing", async () => {
    const res = await request(app)
      .post("/api/oauth/google/start")
      .set("x-api-key", API_KEY)
      .set("x-business-slug", "alpha")
      .send({});

    expect(res.status).toBe(400);
  });

  it("stores a YouTube connection with the channel it was started for", async () => {
    googleReturns({ refresh_token: REFRESH });
    const state = signState({ businessId: alphaId, youtubeChannelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ" }, WEBHOOK_SECRET);

    const res = await callback({ code: "auth-code", state });

    expect(res.headers.location).toContain("connected=youtube");
    expect(await credentials.reveal(alphaId, "youtube")).toContain("UCmVuy4vbQ8cVGUsWaPe3KFQ");
    expect(await credentials.reveal(alphaId, "ga4")).toBeNull();
  });

  /** Upload is a write scope. It is asked for only when YouTube is being
   *  connected, never tacked onto a website's read-only analytics consent. */
  it("asks for the YouTube scopes only when connecting YouTube", async () => {
    const yt = await request(app)
      .post("/api/oauth/google/start")
      .set("x-api-key", API_KEY)
      .set("x-business-slug", "alpha")
      .send({ youtubeChannelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ" });

    expect(yt.status).toBe(200);
    expect(new URL(yt.body.url as string).searchParams.get("scope")!.split(" ").sort()).toEqual([
      "https://www.googleapis.com/auth/youtube.readonly",
      "https://www.googleapis.com/auth/youtube.upload",
      "https://www.googleapis.com/auth/yt-analytics.readonly",
    ]);
  });

  it("refuses a channel id that is not one", async () => {
    const res = await request(app)
      .post("/api/oauth/google/start")
      .set("x-api-key", API_KEY)
      .set("x-business-slug", "alpha")
      .send({ youtubeChannelId: "@CuriosityChronicles_1" });

    expect(res.status).toBe(400);
  });

  it("returns a consent url naming only the scopes it needs", async () => {
    const res = await request(app)
      .post("/api/oauth/google/start")
      .set("x-api-key", API_KEY)
      .set("x-business-slug", "alpha")
      .send({ ga4PropertyId: "480123456" });

    expect(res.status).toBe(200);
    const url = new URL(res.body.url as string);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/analytics.readonly");
    // Without these two Google reissues without a refresh token, and the flow
    // silently produces a connection that can never fetch anything.
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("state")).toBeTruthy();
  });
});
