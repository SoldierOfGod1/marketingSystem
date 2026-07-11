/**
 * Webhook Router — the orchestration layer's inbound edge.
 *
 * External events (new lead from a form, inbound SMS, review posted, ad status
 * change) arrive here, get verified, normalised, and turned into queued tasks.
 */
import express, { type Request, type Response, type Router } from "express";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { queue } from "../queue/taskQueue.js";
import type { TaskType } from "../../types.js";

const log = createLogger("core:webhooks");

/** Map an inbound source to the task it should trigger. */
const ROUTES: Record<string, TaskType> = {
  "inbound-sms": "send-sms",
  "review-posted": "sync-reviews",
  "lead-created": "generate-content",
  "ad-status": "generate-report",
};

function verifySignature(req: Request): boolean {
  if (!config.webhookSecret) return true; // no secret configured → accept (dev)
  const provided = req.header("x-webhook-secret");
  return provided === config.webhookSecret;
}

export function createWebhookRouter(): Router {
  const router = express.Router();
  router.use(express.json({ limit: "1mb" }));

  router.post("/:source", (req: Request, res: Response) => {
    const source: string = String(req.params.source ?? "unknown");
    if (!verifySignature(req)) {
      log.warn("rejected webhook: bad signature", { source });
      return res.status(401).json({ ok: false, error: "invalid signature" });
    }
    const taskType = ROUTES[source];
    if (!taskType) {
      log.warn("no route for webhook source", { source });
      return res.status(404).json({ ok: false, error: `no route for ${source}` });
    }
    const task = queue.enqueue(taskType, {
      source,
      body: req.body ?? {},
      receivedAt: new Date().toISOString(),
    });
    log.info("webhook routed to task", { source, taskType, taskId: task.id });
    return res.status(202).json({ ok: true, taskId: task.id, routedTo: taskType });
  });

  return router;
}

export const webhookRoutes = Object.keys(ROUTES);
