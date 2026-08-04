/**
 * Webhook Router — the orchestration layer's inbound edge.
 *
 * External events (new lead from a form, inbound SMS, review posted, ad status
 * change) arrive here, get verified, normalised, and turned into queued tasks.
 *
 * Two hardening rules apply:
 *  1. Every request must carry a valid HMAC signature (see ./signature.ts).
 *  2. A routed payload is validated against the target handler's schema. If the
 *     inbound shape does not fit, it is parked as a generic `webhook` task for
 *     inspection rather than dispatched malformed — an inbound SMS body must
 *     never become a half-formed outbound send.
 */
import express, { type Request, type Response, type Router } from "express";
import { config } from "../../config.js";
import { db } from "../../data/db.js";
import { createLogger } from "../../logger.js";
import { queue } from "../queue/taskQueue.js";
import { PayloadSchemas } from "../../api/schemas.js";
import { ReplayGuard, verifySignature, type RawBodyRequest } from "./signature.js";
import type { TaskType } from "../../types.js";

const log = createLogger("core:webhooks");

/** Map an inbound source to the task it should trigger. */
const ROUTES: Record<string, TaskType> = {
  "inbound-sms": "send-sms",
  "review-posted": "sync-reviews",
  "lead-created": "generate-content",
  "ad-status": "generate-report",
};

/**
 * Translate a vendor's inbound shape into the payload its handler expects.
 * Returns `null` when the source carries no meaningful payload mapping.
 */
function normalisePayload(source: string, body: Record<string, unknown>): Record<string, unknown> | null {
  switch (source) {
    case "inbound-sms":
      // Twilio posts From/Body; the handler sends a reply back to the sender.
      return { to: body.From ?? body.from, body: body.Body ?? body.body };
    case "lead-created":
      return { topic: body.topic ?? body.name ?? "new lead follow-up", channel: "email" };
    case "review-posted":
    case "ad-status":
      return {};
    default:
      return null;
  }
}

export function createWebhookRouter(): Router {
  const router = express.Router();
  const replays = new ReplayGuard();

  // Capture the raw bytes: the HMAC must be computed over exactly what was
  // sent, not over a re-serialised copy of the parsed object.
  router.use(
    express.json({
      limit: "1mb",
      verify: (req, _res, buf) => {
        (req as RawBodyRequest).rawBody = Buffer.from(buf);
      },
    }),
  );

  router.post("/:source", async (req: Request, res: Response) => {
    const source: string = String(req.params.source ?? "unknown");

    const verdict = verifySignature(req as RawBodyRequest, config.webhookSecret);
    if (!verdict.valid) {
      log.warn("rejected webhook", { source, reason: verdict.reason, ip: req.ip });
      return res.status(401).json({ ok: false, error: "invalid signature" });
    }

    // A signature is valid forever; suppress repeats so a captured request
    // cannot be replayed to fire the same side effect again.
    if (verdict.signature && !replays.accept(verdict.signature)) {
      log.warn("suppressed replayed webhook", { source, ip: req.ip });
      return res.status(202).json({ ok: true, duplicate: true });
    }

    const taskType = ROUTES[source];
    if (!taskType) {
      log.warn("no route for webhook source", { source });
      return res.status(404).json({ ok: false, error: `no route for ${source}` });
    }

    // Which business this webhook belongs to. Each business registers its own
    // callback URL with the vendor, so the slug rides on the query string:
    //   /webhooks/inbound-sms?business=dripfontein
    // An unknown slug is a 404 rather than a fallback — routing a real customer
    // reply into the wrong business's CRM is worse than dropping it.
    const requested = typeof req.query.business === "string" && req.query.business.trim()
      ? req.query.business.trim()
      : config.defaultBusinessSlug;

    const business = await db.businesses.getBySlug(requested);
    if (!business) {
      log.warn("webhook names an unknown business", { source, slug: requested });
      return res.status(404).json({ ok: false, error: "unknown business" });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const normalised = normalisePayload(source, body);
    const parsed = normalised === null ? null : PayloadSchemas[taskType].safeParse(normalised);

    if (!parsed?.success) {
      // Park it rather than dispatch a malformed action.
      const task = queue.enqueue("webhook", {
        businessId: business.id,
        source,
        body,
        receivedAt: new Date().toISOString(),
      });
      log.warn("webhook payload did not match handler schema; parked for inspection", {
        source,
        intendedType: taskType,
        businessId: business.id,
        taskId: task.id,
      });
      return res.status(202).json({ ok: true, taskId: task.id, routedTo: "webhook", parked: true });
    }

    const task = queue.enqueue(taskType, {
      ...(parsed.data as Record<string, unknown>),
      businessId: business.id,
    });
    log.info("webhook routed to task", { source, taskType, businessId: business.id, taskId: task.id });
    return res.status(202).json({ ok: true, taskId: task.id, routedTo: taskType });
  });

  return router;
}

export const webhookRoutes = Object.keys(ROUTES);
