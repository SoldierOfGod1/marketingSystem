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
import { ingestBusiness } from "./ingest.js";
import type { Channel, Task } from "../types.js";

const log = createLogger("core:orchestrator");

let timer: NodeJS.Timeout | null = null;
let ingestTimer: NodeJS.Timeout | null = null;

/**
 * The business a task acts for.
 *
 * Stamped onto the payload by the API (from the resolved business) or by the
 * webhook router. Throwing when it is absent is deliberate: a task that has
 * lost its tenant must fail and land in the dead-letter queue, not silently
 * write into whichever business happens to be first.
 */
function businessIdOf(task: Task<{ businessId?: string }>): string {
  const id = task.payload.businessId;
  if (!id) {
    throw new Error(`task ${task.id} (${task.type}) has no businessId — refusing to guess a tenant`);
  }
  return id;
}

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
  queue.register<{ businessId: string; channel: Channel; message: string; link?: string }>(
    "publish-social",
    async (task) => {
      const businessId = businessIdOf(task);
      const { channel, message, link } = task.payload;
      const provider = socialFor(channel ?? "meta");
      const r =
        "publish" in provider
          ? await (provider as { publish: Function }).publish({ message, caption: message, text: message, link })
          : { ok: false, error: "provider has no publish()", data: null };
      await db.logEvent(businessId, "social.publish", { channel, ok: r.ok, externalId: r.externalId });
      await memory.add("action", `Published to ${channel}: ${message.slice(0, 80)}`, { channel });
      if (!r.ok) throw new Error(r.error ?? "publish failed");
      return r.data;
    },
  );

  // ── Content generation ──────────────────────────────────────
  queue.register<{ businessId: string; topic: string; channel: Channel; audience?: string; tone?: string }>(
    "generate-content",
    async (task) => {
      const businessId = businessIdOf(task);
      const { topic, channel, audience, tone } = task.payload;
      const r = await providers.aiWriter.write({ topic, channel: channel ?? "wordpress", audience, tone });
      if (r.ok && r.data) {
        await db.addDraft(businessId, {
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
  queue.register<{ businessId: string }>("sync-reviews", async (task) => {
    const businessId = businessIdOf(task);
    const r = await providers.reviews.fetchReviews();
    const list = Array.isArray(r.data) ? (r.data as Array<{ author: string; rating: number; text: string }>) : [];
    for (const rev of list) {
      await db.addReview(businessId, {
        author: rev.author,
        rating: rev.rating,
        text: rev.text,
        platform: "google",
        respondedAt: null,
      });
    }
    await db.logEvent(businessId, "reviews.synced", { count: list.length, mode: r.mode });
    return { synced: list.length };
  });

  queue.register<{ businessId: string; reviewId: string; text: string }>("respond-review", async (task) => {
    const businessId = businessIdOf(task);
    const r = await providers.reviews.reply({ reviewId: task.payload.reviewId, text: task.payload.text });
    if (r.ok) await db.markReviewResponded(businessId, task.payload.reviewId);
    if (!r.ok) throw new Error(r.error ?? "reply failed");
    return r.data;
  });

  // ── Operations ──────────────────────────────────────────────
  queue.register<{ businessId: string; to: string; body: string }>("send-sms", async (task) => {
    const businessId = businessIdOf(task);
    const r = await providers.twilio.sendSms({ to: task.payload.to, body: task.payload.body });
    await db.logEvent(businessId, "sms.sent", { to: task.payload.to, ok: r.ok });
    if (!r.ok) throw new Error(r.error ?? "sms failed");
    return r.data;
  });

  queue.register<{ businessId: string; to: string; subject: string; html: string }>("send-email", async (task) => {
    const businessId = businessIdOf(task);
    const { to, subject, html } = task.payload;
    const r = await providers.sendgrid.sendEmail({ to, subject, html });
    await db.logEvent(businessId, "email.sent", { to, ok: r.ok });
    if (!r.ok) throw new Error(r.error ?? "email failed");
    return r.data;
  });

  // ── Ads ─────────────────────────────────────────────────────
  queue.register<{ businessId: string; name: string; objective: string; dailyBudget: number; platform: "meta-ads" | "google-ads" }>(
    "launch-ad",
    async (task) => {
      const businessId = businessIdOf(task);
      const p = task.payload;
      const provider = p.platform === "google-ads" ? providers.googleAds : providers.metaAds;
      const r = await provider.createCampaign({ name: p.name, objective: p.objective, dailyBudget: p.dailyBudget });
      if (r.ok) {
        await db.addCampaign(businessId, {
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
  queue.register<{ businessId: string }>("generate-report", async (task) => {
    return generateOwnerReport(businessIdOf(task));
  });

  // ── Measurement ─────────────────────────────────────────────
  /**
   * Pull this business's numbers from GA4 and Search Console.
   *
   * Returns the summary rather than throwing on a failed source. A business
   * with no Google connection is the normal day-one state, and a single source
   * being down is not a task failure — retrying it on the queue's backoff would
   * not fix an expired token, and dead-lettering it would hide the one thing
   * the owner needs to see: which connection to repair.
   */
  queue.register<{ businessId: string; days?: number }>("ingest-metrics", async (task) => {
    const businessId = businessIdOf(task);
    return ingestBusiness(businessId, task.payload.days ?? 28);
  });

  // ── Webhook passthrough (routed by the webhook router) ──────
  queue.register<{ source: string; body: Record<string, unknown> }>("webhook", async (task) => {
    await memory.add("context", `Webhook from ${task.payload.source}`, task.payload.body);
    return { handled: true };
  });

  log.info("task handlers registered", { types: 10 });
}

/**
 * Enqueue one ingest task per active business.
 *
 * One task each rather than one for all three, so a business whose Google
 * connection is broken shows up as its own failed task instead of being
 * averaged into a cycle that "mostly worked".
 */
async function scheduleIngest(): Promise<void> {
  try {
    const all = await db.businesses.list();
    for (const business of all) {
      if (business.status !== "active") continue;
      queue.enqueue("ingest-metrics", { businessId: business.id, days: 28 });
    }
  } catch (err) {
    log.error("could not schedule metric ingest", {
      error: err instanceof Error ? err.message : String(err),
    });
  }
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

  // Measurement runs on its own, much slower clock — see the note on
  // metricsIngestIntervalMs. Kicked off immediately so a restart refreshes the
  // dashboard rather than leaving it an hour stale.
  ingestTimer = setInterval(() => void scheduleIngest(), config.metricsIngestIntervalMs);
  log.info("metric ingest scheduled", { intervalMs: config.metricsIngestIntervalMs });
  void scheduleIngest();

  void tick(); // run once immediately
}

export function stopOrchestrator(): void {
  if (timer) clearInterval(timer);
  timer = null;
  if (ingestTimer) clearInterval(ingestTimer);
  ingestTimer = null;
}

/** Expose a manual drain for tests + the API "run now" button. */
export async function drainNow(): Promise<Record<string, number>> {
  await queue.drain();
  return queue.stats();
}
