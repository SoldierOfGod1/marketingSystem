/**
 * Always-On Orchestration — the top box of the diagram.
 *
 * Responsibilities:
 *  1. Register a handler for every TaskType (wires the queue to the providers).
 *  2. Persist outcomes to the CRM Database + Context Memory.
 *  3. Run the drain loop on an interval so queued/scheduled work executes.
 *
 * Task handler flow (example — publish-social):
 *   queue → handler → providers.<channel>.publish() → db.logEvent() → memory.add()
 */
import { config } from "../config.js";
import { createLogger } from "../logger.js";
import { queue } from "./queue/taskQueue.js";
import { memory } from "./memory/vectorStore.js";
import { providers } from "../providers/index.js";
import { db } from "../data/db.js";
import { generateOwnerReport } from "../data/reports.js";
import type { Channel, Task } from "../types.js";

const log = createLogger("core:orchestrator");

let timer: NodeJS.Timeout | null = null;

/** Pick the social provider for a channel; defaults to Meta. */
function socialFor(channel: Channel) {
  switch (channel) {
    case "instagram":
      return providers.instagram;
    case "tiktok":
      return providers.tiktok;
    case "youtube":
      return providers.youtube;
    case "buffer":
      return providers.buffer;
    default:
      return providers.meta;
  }
}

export function registerHandlers(): void {
  // ── Social ──────────────────────────────────────────────────
  queue.register<{ channel: Channel; message: string; link?: string }>(
    "publish-social",
    async (task) => {
      const { channel, message, link } = task.payload;
      const provider = socialFor(channel ?? "meta");
      const r =
        "publish" in provider
          ? await (provider as { publish: Function }).publish({ message, caption: message, text: message, link })
          : { ok: false, error: "provider has no publish()", data: null };
      await db.logEvent("social.publish", { channel, ok: r.ok, externalId: r.externalId });
      await memory.add("action", `Published to ${channel}: ${message.slice(0, 80)}`, { channel });
      if (!r.ok) throw new Error(r.error ?? "publish failed");
      return r.data;
    },
  );

  // ── Content generation ──────────────────────────────────────
  queue.register<{ topic: string; channel: Channel; audience?: string; tone?: string }>(
    "generate-content",
    async (task) => {
      const { topic, channel, audience, tone } = task.payload;
      const r = await providers.aiWriter.write({ topic, channel: channel ?? "wordpress", audience, tone });
      if (r.ok && r.data) {
        await db.addDraft({
          title: r.data.title,
          body: r.data.body,
          channel: r.data.channel,
          tags: [],
          source: "ai-writer",
        });
      }
      await memory.add("action", `Generated content: ${topic}`, { channel });
      if (!r.ok) throw new Error(r.error ?? "generation failed");
      return r.data;
    },
  );

  // ── Reviews ─────────────────────────────────────────────────
  queue.register<Record<string, never>>("sync-reviews", async () => {
    const r = await providers.reviews.fetchReviews();
    const list = Array.isArray(r.data) ? (r.data as Array<{ author: string; rating: number; text: string }>) : [];
    for (const rev of list) {
      await db.addReview({
        author: rev.author,
        rating: rev.rating,
        text: rev.text,
        platform: "google",
        respondedAt: null,
      });
    }
    await db.logEvent("reviews.synced", { count: list.length, mode: r.mode });
    return { synced: list.length };
  });

  queue.register<{ reviewId: string; text: string }>("respond-review", async (task) => {
    const r = await providers.reviews.reply({ reviewId: task.payload.reviewId, text: task.payload.text });
    if (r.ok) await db.markReviewResponded(task.payload.reviewId);
    if (!r.ok) throw new Error(r.error ?? "reply failed");
    return r.data;
  });

  // ── Operations ──────────────────────────────────────────────
  queue.register<{ to: string; body: string }>("send-sms", async (task) => {
    const r = await providers.twilio.sendSms({ to: task.payload.to, body: task.payload.body });
    await db.logEvent("sms.sent", { to: task.payload.to, ok: r.ok });
    if (!r.ok) throw new Error(r.error ?? "sms failed");
    return r.data;
  });

  queue.register<{ to: string; subject: string; html: string }>("send-email", async (task) => {
    const r = await providers.sendgrid.sendEmail(task.payload);
    await db.logEvent("email.sent", { to: task.payload.to, ok: r.ok });
    if (!r.ok) throw new Error(r.error ?? "email failed");
    return r.data;
  });

  // ── Ads ─────────────────────────────────────────────────────
  queue.register<{ name: string; objective: string; dailyBudget: number; platform: "meta-ads" | "google-ads" }>(
    "launch-ad",
    async (task) => {
      const p = task.payload;
      const provider = p.platform === "google-ads" ? providers.googleAds : providers.metaAds;
      const r = await provider.createCampaign({ name: p.name, objective: p.objective, dailyBudget: p.dailyBudget });
      if (r.ok) {
        await db.addCampaign({
          name: p.name,
          platform: p.platform,
          objective: p.objective,
          dailyBudget: p.dailyBudget,
          status: "paused",
        });
      }
      if (!r.ok) throw new Error(r.error ?? "campaign launch failed");
      return r.data;
    },
  );

  // ── Reporting ───────────────────────────────────────────────
  queue.register<Record<string, never>>("generate-report", async () => {
    return generateOwnerReport();
  });

  // ── Webhook passthrough (routed by the webhook router) ──────
  queue.register<{ source: string; body: Record<string, unknown> }>("webhook", async (task) => {
    await memory.add("context", `Webhook from ${task.payload.source}`, task.payload.body);
    return { handled: true };
  });

  log.info("task handlers registered", { types: 9 });
}

export function startOrchestrator(): void {
  registerHandlers();
  const tick = async () => {
    try {
      await queue.drain();
    } catch (err) {
      log.error("orchestrator tick failed", { error: err instanceof Error ? err.message : String(err) });
    }
  };
  timer = setInterval(tick, config.orchestratorIntervalMs);
  log.info("orchestrator started (always-on)", { intervalMs: config.orchestratorIntervalMs });
  void tick(); // run once immediately
}

export function stopOrchestrator(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Expose a manual drain for tests + the API "run now" button. */
export async function drainNow(): Promise<Record<string, number>> {
  await queue.drain();
  return queue.stats();
}
