/**
 * Security tests for the API edge: authentication, CORS, rate limiting,
 * payload validation, and webhook signature verification.
 *
 * These run with real secrets injected into the environment before the modules
 * under test are imported, since `config` is frozen at import time.
 */
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import request from "supertest";

// Fixed, non-repeating values — `assertSecurityConfig` rejects low-entropy
// secrets, so "a".repeat(64) would (correctly) fail its own validation.
const API_KEY = "3f9c1d7a48e25b60c9af13de8072b4e5a6d0f82c7b91e34a5d6c8f0b2e714a9d";
const WEBHOOK_SECRET = "8b2e4f091a7c63d5e08f2b6a4d19c73e5f0a8c261b9d47e3a0c5f8b16d29e740";

process.env.API_KEY = API_KEY;
process.env.WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.CORS_ORIGINS = "http://localhost:3000";

// `config` freezes at import time, so anything reading it must be imported
// after the env above is set — hence the dynamic imports in beforeAll.
let createApp: typeof import("../api/server.js").createApp;
let signPayload: typeof import("../core/webhooks/signature.js").signPayload;
let assertSecurityConfig: typeof import("../config.js").assertSecurityConfig;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  ({ createApp } = await import("../api/server.js"));
  ({ signPayload } = await import("../core/webhooks/signature.js"));
  ({ assertSecurityConfig } = await import("../config.js"));
  const { registerHandlers } = await import("../core/orchestrator.js");

  // Every /api route resolves a business now, so the default slug must exist
  // or each request correctly 404s before reaching the code under test.
  const { resetTestDb } = await import("./helpers/testDb.js");
  const { db } = await import("../data/db.js");
  const { config } = await import("../config.js");
  await resetTestDb();
  await db.businesses.create({ name: "Test Business", slug: config.defaultBusinessSlug });

  registerHandlers();
  app = createApp();
});

afterAll(async () => {
  const { closePool } = await import("../data/pg.js");
  await closePool();
});

describe("startup configuration", () => {
  const base = {
    apiKey: API_KEY,
    webhookSecret: WEBHOOK_SECRET,
    corsOrigins: ["http://localhost:3000"] as readonly string[],
    trustProxyHops: 0,
  };
  const cfg = (over: Record<string, unknown>) =>
    ({ ...base, ...over }) as Parameters<typeof assertSecurityConfig>[0];

  it("accepts a fully configured environment", () => {
    expect(() => assertSecurityConfig(cfg({}))).not.toThrow();
  });

  it("refuses to start without an API key", () => {
    expect(() => assertSecurityConfig(cfg({ apiKey: undefined }))).toThrow(/API_KEY is required/);
  });

  it("refuses to start without a webhook secret", () => {
    expect(() => assertSecurityConfig(cfg({ webhookSecret: undefined }))).toThrow(/WEBHOOK_SECRET is required/);
  });

  it("rejects a short API key", () => {
    expect(() => assertSecurityConfig(cfg({ apiKey: "short" }))).toThrow(/at least 32/);
  });

  it("rejects reusing one secret for both roles", () => {
    expect(() => assertSecurityConfig(cfg({ webhookSecret: API_KEY }))).toThrow(/must be different/);
  });

  it("requires an explicit CORS allowlist", () => {
    expect(() => assertSecurityConfig(cfg({ corsOrigins: [] }))).toThrow(/CORS_ORIGINS is required/);
  });

  it("rejects a long-but-trivial secret", () => {
    expect(() => assertSecurityConfig(cfg({ apiKey: "a".repeat(64) }))).toThrow(/placeholder/);
  });

  it("rejects a placeholder secret", () => {
    expect(() => assertSecurityConfig(cfg({ apiKey: `changeme-${"x1".repeat(20)}` }))).toThrow(/placeholder/);
  });

  it("rejects a negative proxy hop count", () => {
    expect(() => assertSecurityConfig(cfg({ trustProxyHops: -1 }))).toThrow(/TRUST_PROXY_HOPS/);
  });
});

describe("proxy trust", () => {
  it("ignores X-Forwarded-For when no proxy hop is configured", async () => {
    // Otherwise a direct caller could rotate this header to reset its
    // rate-limit bucket and write fake IPs into the audit log.
    const res = await request(app)
      .get("/api/status")
      .set("x-api-key", API_KEY)
      .set("X-Forwarded-For", "1.2.3.4")
      .expect(200);
    expect(res.status).toBe(200);

    const { config } = await import("../config.js");
    expect(config.trustProxyHops).toBe(0);
    expect(app.get("trust proxy")).toBe(false);
  });
});

describe("API authentication", () => {
  it("rejects a read without a key", async () => {
    await request(app).get("/api/status").expect(401);
  });

  it("rejects a wrong key", async () => {
    await request(app).get("/api/status").set("x-api-key", "c".repeat(64)).expect(401);
  });

  it("accepts the correct key via x-api-key", async () => {
    await request(app).get("/api/status").set("x-api-key", API_KEY).expect(200);
  });

  it("accepts the correct key via Authorization: Bearer", async () => {
    await request(app).get("/api/status").set("Authorization", `Bearer ${API_KEY}`).expect(200);
  });

  it("protects every CRM read", async () => {
    for (const path of ["/api/contacts", "/api/reviews", "/api/campaigns", "/api/drafts", "/api/events", "/api/tasks"]) {
      await request(app).get(path).expect(401);
    }
  });

  it("protects the money-spending endpoints", async () => {
    await request(app).post("/api/actions").send({ type: "sync-reviews" }).expect(401);
    await request(app).post("/api/run").expect(401);
  });

  it("leaves /health open for probes", async () => {
    const res = await request(app).get("/health").expect(200);
    expect(res.body.status).toBe("healthy");
  });
});

describe("CORS", () => {
  it("does not emit a wildcard origin", async () => {
    const res = await request(app).get("/health").set("Origin", "https://evil.example");
    expect(res.headers["access-control-allow-origin"]).not.toBe("*");
  });

  it("allows the configured origin", async () => {
    const res = await request(app).get("/health").set("Origin", "http://localhost:3000");
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
  });
});

describe("action payload validation", () => {
  const post = (body: object) => request(app).post("/api/actions").set("x-api-key", API_KEY).send(body);

  it("rejects an unknown task type", async () => {
    await post({ type: "drop-tables", payload: {} }).expect(400);
  });

  it("rejects send-sms with a non-E.164 number", async () => {
    await post({ type: "send-sms", payload: { to: "not-a-number", body: "hi" } }).expect(400);
  });

  it("rejects send-sms missing a body", async () => {
    await post({ type: "send-sms", payload: { to: "+27821234567" } }).expect(400);
  });

  it("accepts a well-formed send-sms", async () => {
    await post({ type: "send-sms", payload: { to: "+27821234567", body: "hello" } }).expect(202);
  });

  it("strips unknown payload keys by rejecting them", async () => {
    await post({ type: "send-sms", payload: { to: "+27821234567", body: "hi", admin: true } }).expect(400);
  });

  it("rejects send-email with an invalid address", async () => {
    await post({ type: "send-email", payload: { to: "nope", subject: "s", html: "<p>x</p>" } }).expect(400);
  });

  it("rejects a negative ad budget", async () => {
    await post({
      type: "launch-ad",
      payload: { name: "n", objective: "o", dailyBudget: -5, platform: "meta-ads" },
    }).expect(400);
  });

  it("rejects a non-http URL scheme", async () => {
    await post({
      type: "publish-social",
      payload: { channel: "meta", message: "hi", link: "javascript:alert(1)" },
    }).expect(400);
  });

  it("returns a generic 400 for malformed JSON, with no stack trace", async () => {
    const res = await request(app)
      .post("/api/actions")
      .set("x-api-key", API_KEY)
      .set("Content-Type", "application/json")
      .send('{"type":');
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("malformed JSON body");
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\(|node_modules/);
  });

  it("rejects instagram publish without an image", async () => {
    await post({ type: "publish-social", payload: { channel: "instagram", message: "hi" } }).expect(400);
  });

  it("accepts instagram publish with an image", async () => {
    await post({
      type: "publish-social",
      payload: { channel: "instagram", message: "hi", imageUrl: "https://example.com/a.jpg" },
    }).expect(202);
  });
});

describe("webhook signature verification", () => {
  const body = { From: "+27821234567", Body: "inbound text" };
  const raw = JSON.stringify(body);

  it("rejects an unsigned webhook", async () => {
    await request(app).post("/webhooks/inbound-sms").send(body).expect(401);
  });

  it("rejects a wrong signature", async () => {
    await request(app)
      .post("/webhooks/inbound-sms")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", `sha256=${"0".repeat(64)}`)
      .send(raw)
      .expect(401);
  });

  it("rejects a signature computed with the wrong secret", async () => {
    await request(app)
      .post("/webhooks/inbound-sms")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", signPayload(raw, "wrong-secret"))
      .send(raw)
      .expect(401);
  });

  it("rejects a valid signature over a tampered body", async () => {
    await request(app)
      .post("/webhooks/inbound-sms")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", signPayload(raw, WEBHOOK_SECRET))
      .send(JSON.stringify({ ...body, Body: "tampered" }))
      .expect(401);
  });

  it("accepts a correctly signed webhook and routes it", async () => {
    const res = await request(app)
      .post("/webhooks/inbound-sms")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", signPayload(raw, WEBHOOK_SECRET))
      .send(raw)
      .expect(202);
    expect(res.body.routedTo).toBe("send-sms");
  });

  it("parks a signed webhook whose payload does not fit the handler", async () => {
    const malformed = JSON.stringify({ unexpected: "shape" });
    const res = await request(app)
      .post("/webhooks/inbound-sms")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", signPayload(malformed, WEBHOOK_SECRET))
      .send(malformed)
      .expect(202);
    expect(res.body.routedTo).toBe("webhook");
    expect(res.body.parked).toBe(true);
  });

  it("suppresses a replayed signature", async () => {
    const once = JSON.stringify({ From: "+27821234999", Body: "replay me" });
    const sig = signPayload(once, WEBHOOK_SECRET);
    const first = await request(app)
      .post("/webhooks/inbound-sms")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", sig)
      .send(once)
      .expect(202);
    expect(first.body.duplicate).toBeUndefined();

    const replayed = await request(app)
      .post("/webhooks/inbound-sms")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", sig)
      .send(once)
      .expect(202);
    expect(replayed.body.duplicate).toBe(true);
  });

  it("404s an unknown source even when correctly signed", async () => {
    const payload = JSON.stringify({ a: 1 });
    await request(app)
      .post("/webhooks/unknown-source")
      .set("Content-Type", "application/json")
      .set("x-hub-signature-256", signPayload(payload, WEBHOOK_SECRET))
      .send(payload)
      .expect(404);
  });
});

describe("rate limiting", () => {
  it("returns 429 once the window quota is exhausted", async () => {
    const { createRateLimit } = await import("../api/middleware/rateLimit.js");
    const express = (await import("express")).default;
    const limited = express();
    limited.set("trust proxy", 1);
    limited.use(createRateLimit({ windowMs: 60_000, max: 3 }));
    limited.get("/ping", (_req, res) => res.json({ ok: true }));

    for (let i = 0; i < 3; i++) await request(limited).get("/ping").expect(200);
    const res = await request(limited).get("/ping").expect(429);
    expect(res.body.error).toBe("too many requests");
    expect(res.headers["retry-after"]).toBeDefined();
  });
});

describe("error redaction", () => {
  it("keeps vendor response bodies out of client-facing errors", async () => {
    const { VendorError } = await import("../providers/base.js");
    const err = new VendorError("Meta request failed (HTTP 401)", "Meta HTTP 401: {\"access_token\":\"secret\"}");
    expect(err.message).not.toContain("secret");
    expect(err.detail).toContain("secret");
  });
});
