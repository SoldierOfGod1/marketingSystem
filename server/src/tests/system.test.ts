/**
 * Smoke tests: providers mock-fallback, queue retry, orchestrator wiring.
 * These run with zero credentials (everything in mock mode).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { providers, allProviders, providerStatuses } from "../providers/index.js";
import { TaskQueue } from "../core/queue/taskQueue.js";
import { VectorStore } from "../core/memory/vectorStore.js";
import { registerHandlers, drainNow } from "../core/orchestrator.js";
import { queue } from "../core/queue/taskQueue.js";

describe("providers", () => {
  it("registers all 15 boxes from the diagram, plus the two measurement sources", () => {
    // 15 marketing boxes act; GA4 and Search Console only measure. Counting
    // them together would let one silently replace the other.
    const byLayer = allProviders().filter((p) => p.layer !== "analytics");
    const analytics = allProviders().filter((p) => p.layer === "analytics");
    expect(byLayer.length).toBe(15);
    expect(analytics.map((p) => p.key).sort()).toEqual(["ga4", "searchConsole"]);
  });

  it("every external provider falls back to mock without keys", () => {
    const statuses = providerStatuses();
    // CRM is internal (always live); the rest should be mock in a clean env.
    const external = statuses.filter((s) => s.key !== "crm");
    expect(external.every((s) => s.mode === "mock")).toBe(true);
  });

  it("meta.publish returns ok in mock mode with an externalId", async () => {
    const r = await providers.meta.publish({ message: "hello" });
    expect(r.ok).toBe(true);
    expect(r.mode).toBe("mock");
    expect(r.externalId).toMatch(/^fb_mock_/);
  });

  it("ai writer produces a draft body", async () => {
    const r = await providers.aiWriter.write({ topic: "Grand opening", channel: "wordpress" });
    expect(r.ok).toBe(true);
    expect(r.data?.body.length).toBeGreaterThan(10);
  });
});

describe("task queue", () => {
  it("retries then dead-letters a failing task", async () => {
    const q = new TaskQueue();
    let calls = 0;
    q.register("send-sms", async () => {
      calls++;
      throw new Error("boom");
    });
    const t = q.enqueue("send-sms", { to: "x", body: "y" }, { maxAttempts: 2 });
    await q.drain(); // attempt 1 → failed (backoff in future)
    // force runAfter into the past and drain again for attempt 2
    const task = q.get(t.id)!;
    task.runAfter = new Date(0).toISOString();
    await q.drain();
    expect(q.get(t.id)!.status).toBe("dead");
    expect(calls).toBe(2);
  });
});

describe("vector memory", () => {
  it("ranks a relevant record above an irrelevant one", async () => {
    const m = new VectorStore();
    await m.add("insight", "instagram reels drove the most engagement this week");
    await m.add("insight", "quarterly tax filing deadline reminder");
    const hits = await m.search("which social channel performed best", 2);
    expect(hits[0]?.text).toContain("instagram");
  });
});

describe("orchestrator", () => {
  let businessId: string;

  beforeAll(async () => {
    const { resetTestDb } = await import("../tests/helpers/testDb.js");
    const { db } = await import("../data/db.js");
    await resetTestDb();
    businessId = (await db.businesses.create({ name: "Orch Co", slug: "orch-co" })).id;
    registerHandlers();
  });

  afterAll(async () => {
    const { closePool } = await import("../data/pg.js");
    await closePool();
  });

  it("publishes an approved post, and records why when the business has no Page", async () => {
    const { db } = await import("../data/db.js");
    const item = await db.addApproval(businessId, {
      kind: "social_post",
      channel: "meta",
      payload: { title: "Launch", message: "launch day" },
    });
    await db.decideApproval(businessId, item.id, "approved", "owner");

    queue.enqueue("publish-social", { businessId, approvalId: item.id });
    await drainNow();

    // orch-co has no Page in the scrubbed test env: a mock "success" would be
    // a lie, so the approval fails visibly instead.
    const after = await db.getApproval(businessId, item.id);
    expect(after?.status).toBe("failed");
    expect(after?.failureReason).toMatch(/not connected/i);
  });

  it("dead-letters a task that lost its businessId rather than guessing a tenant", async () => {
    queue.enqueue("publish-social", { channel: "meta", message: "orphan" });
    await drainNow();
    await drainNow();
    await drainNow();
    await drainNow();

    const broken = queue.list().filter((t) => t.lastError?.includes("no businessId"));
    expect(broken.length).toBeGreaterThan(0);
  });
});
