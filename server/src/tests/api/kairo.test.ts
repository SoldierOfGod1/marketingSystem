/**
 * Kairo's API edge: keyed, tenant-scoped, and closed while Kairo is off.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import request from "supertest";
import { MockLanguageModelV4 } from "ai/test";

const API_KEY = "3f9c1d7a48e25b60c9af13de8072b4e5a6d0f82c7b91e34a5d6c8f0b2e714a9d";
process.env.API_KEY = API_KEY;
process.env.WEBHOOK_SECRET = "8b2e4f091a7c63d5e08f2b6a4d19c73e5f0a8c261b9d47e3a0c5f8b16d29e740";
process.env.CORS_ORIGINS = "http://localhost:3000";

let app: import("express").Express;
let resetTestDb: typeof import("../helpers/testDb.js").resetTestDb;
let businesses: typeof import("../../data/repos/businesses.js").businesses;
let startRun: typeof import("../../core/kairo/kairo.js").startRun;
let alphaSlug: string;

const done = () => new MockLanguageModelV4({
  modelId: "grok-mock",
  doGenerate: {
    content: [{ type: "text", text: "All quiet." }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
    warnings: [],
  } as never,
});

beforeAll(async () => {
  const { createApp } = await import("../../api/server.js");
  ({ resetTestDb } = await import("../helpers/testDb.js"));
  ({ businesses } = await import("../../data/repos/businesses.js"));
  ({ startRun } = await import("../../core/kairo/kairo.js"));
  app = createApp();
});

beforeEach(async () => {
  const { config } = await import("../../config.js");
  await resetTestDb();
  alphaSlug = config.defaultBusinessSlug;
  await businesses.create({ name: "Alpha", slug: alphaSlug });
  await businesses.create({ name: "Beta", slug: "beta" });
});

afterAll(async () => {
  const { closePool } = await import("../../data/pg.js");
  await closePool();
});

describe("/api/kairo", () => {
  it("requires the API key", async () => {
    await request(app).get("/api/kairo/runs").expect(401);
  });

  it("reports Kairo off when no key or flag is set", async () => {
    const res = await request(app).get("/api/kairo/status").set("x-api-key", API_KEY).expect(200);
    expect(res.body.kairo).toMatchObject({ name: "Kairo", enabled: false, configured: false });
  });

  it("refuses a goal while Kairo is off", async () => {
    const res = await request(app).post("/api/kairo/runs").set("x-api-key", API_KEY).send({ goal: "Plan the week" }).expect(503);
    expect(res.body.error).toContain("ORCHESTRATOR=grok");
  });

  it("lists runs for the named business only, and the portfolio sees all", async () => {
    const alpha = await businesses.getBySlug(alphaSlug);
    await startRun(alpha!, "Brief", "owner", { model: done() }, true);

    const mine = await request(app).get("/api/kairo/runs").set("x-api-key", API_KEY).expect(200);
    expect(mine.body.runs).toHaveLength(1);
    const runId = mine.body.runs[0].id;

    const theirs = await request(app).get("/api/kairo/runs").set("x-api-key", API_KEY).set("x-business-slug", "beta").expect(200);
    expect(theirs.body.runs).toHaveLength(0);
    await request(app).get(`/api/kairo/runs/${runId}`).set("x-api-key", API_KEY).set("x-business-slug", "beta").expect(404);

    const detail = await request(app).get(`/api/kairo/runs/${runId}`).set("x-api-key", API_KEY).expect(200);
    expect(detail.body.run.summary).toBe("All quiet.");
    expect(detail.body.steps).toHaveLength(1);

    const all = await request(app).get("/api/kairo/runs/all").set("x-api-key", API_KEY).expect(200);
    expect(all.body.runs[0].businessSlug).toBe(alphaSlug);
  });
});
