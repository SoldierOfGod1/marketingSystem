/**
 * REST API — the surface the Analytics Dashboard (and any external caller) uses.
 * Exposes system status, the provider grid, analytics, reports, and an action
 * endpoint that enqueues orchestrator tasks.
 */
import express, { type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";
import { config } from "../config.js";
import { createLogger } from "../logger.js";
import { queue, queueBackend } from "../core/queue/taskQueue.js";
import { memory } from "../core/memory/vectorStore.js";
import { drainNow } from "../core/orchestrator.js";
import { createWebhookRouter, webhookRoutes } from "../core/webhooks/router.js";
import { providerStatuses } from "../providers/index.js";
import { agents } from "../agents/registry.js";
import { db, dbBackend } from "../data/db.js";
import { snapshot } from "../data/analytics.js";
import { generateOwnerReport } from "../data/reports.js";
import { claudeConfigured } from "../core/claude.js";
import type { TaskType } from "../types.js";

const log = createLogger("api");

const ActionSchema = z.object({
  type: z.enum([
    "publish-social",
    "generate-content",
    "sync-reviews",
    "respond-review",
    "send-sms",
    "send-email",
    "launch-ad",
    "generate-report",
    "webhook",
  ]),
  payload: z.record(z.unknown()).default({}),
  delayMs: z.number().int().min(0).max(86_400_000).optional(),
});

export function createApp() {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));

  // Health — per observability rules
  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "healthy", version: "0.1.0", uptimeSeconds: Math.round(process.uptime()) });
  });

  // System status: the whole stack at a glance
  app.get("/api/status", (_req: Request, res: Response) => {
    const statuses = providerStatuses();
    res.json({
      env: config.env,
      core: {
        claude: { configured: claudeConfigured(), model: config.anthropicModel },
        queue: { backend: queueBackend(), stats: queue.stats() },
        memory: { records: memory.size() },
        database: { backend: dbBackend() },
        webhookRoutes,
      },
      layers: {
        social: statuses.filter((s) => s.layer === "social"),
        seo: statuses.filter((s) => s.layer === "seo"),
        ads: statuses.filter((s) => s.layer === "ads"),
        content: statuses.filter((s) => s.layer === "content"),
        operations: statuses.filter((s) => s.layer === "operations"),
      },
      liveCount: statuses.filter((s) => s.mode === "live").length,
      totalCount: statuses.length,
    });
  });

  app.get("/api/agents", (_req, res) => res.json({ agents }));

  app.get("/api/analytics", async (_req, res) => {
    res.json(await snapshot());
  });

  app.get("/api/report", async (_req, res) => {
    res.json(await generateOwnerReport());
  });

  // CRM reads
  app.get("/api/contacts", async (_req, res) => res.json({ contacts: await db.listContacts() }));
  app.get("/api/reviews", async (_req, res) => res.json({ reviews: await db.listReviews() }));
  app.get("/api/campaigns", async (_req, res) => res.json({ campaigns: await db.listCampaigns() }));
  app.get("/api/drafts", async (_req, res) => res.json({ drafts: await db.listDrafts() }));
  app.get("/api/events", async (_req, res) => res.json({ events: await db.listEvents(50) }));

  // Tasks
  app.get("/api/tasks", (_req, res) => res.json({ tasks: queue.list(), stats: queue.stats() }));

  app.post("/api/actions", (req: Request, res: Response) => {
    const parsed = ActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: parsed.error.flatten() });
    }
    const { type, payload, delayMs } = parsed.data;
    const task = queue.enqueue(type as TaskType, payload, delayMs ? { delayMs } : {});
    log.info("action enqueued via api", { type, taskId: task.id });
    return res.status(202).json({ ok: true, task });
  });

  // Manual drain (the dashboard "Run now" button)
  app.post("/api/run", async (_req, res) => {
    const stats = await drainNow();
    res.json({ ok: true, stats });
  });

  // Inbound webhooks
  app.use("/webhooks", createWebhookRouter());

  // 404
  app.use((_req, res) => res.status(404).json({ ok: false, error: "not found" }));

  return app;
}
