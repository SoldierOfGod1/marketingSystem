/**
 * Toni's routes — the Curiosity Chronicles chat window.
 *
 *   POST /api/toni/plan          { idea, previous? }  → the plan and the script it makes
 *   POST /api/toni/build         { plan }             → starts the 4K build
 *   GET  /api/toni/build/:slug                        → build progress, video ready, posted
 *   GET  /api/toni/video/:slug                        → the MP4, for the preview player
 *   POST /api/toni/post/:slug    { when? }            → uploads it now, or for the next slot
 *
 * The script is always rebuilt here from the plan, never accepted from the
 * browser, so every number in it is one this server computed.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { createLogger } from "../logger.js";
import { VendorError } from "../providers/base.js";
import { youtubeSnapshot } from "../core/youtubeLive.js";
import { buildShort, LessonPlanSchema, type LessonPlan } from "../core/toni/lesson.js";
import { collectPerformance, latestPerformance } from "../core/toni/performance.js";
import { planLesson, PlanError } from "../core/toni/plan.js";
import { buildStatus, postShort, saveScript, startBuild, StudioError, videoFile, VIDEO_DIR } from "../core/toni/studio.js";
import { readRunStatus } from "../core/toni/runStatus.js";
import { nextSlot } from "../core/toni/slot.js";
import { baseSlug } from "../core/toni/slug.js";
import { getBusinessId } from "./middleware/business.js";

const log = createLogger("api:toni");

const PlanBody = z.object({ idea: z.string().trim().min(2).max(500), previous: LessonPlanSchema.optional() });
const BuildBody = z.object({ plan: LessonPlanSchema });
const PostBody = z.object({
  privacy: z.enum(["public", "unlisted", "private"]).default("public"),
  /** "slot" lets YouTube publish it at the next posting slot (see slot.ts). */
  when: z.enum(["now", "slot"]).default("now"),
});

/** Today's date in Johannesburg, the channel's timezone, for the Short's name. */
const today = (): string => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Johannesburg" });

/** Today's name for the plan, with -2, -3… when that name is already taken. */
function slugFor(plan: LessonPlan): string {
  const base = baseSlug(plan, today());
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!existsSync(`${VIDEO_DIR}/shorts/${slug}.json`)) return slug;
  }
}

/** Expected failures become a 4xx/502 with a message the owner can act on. */
const handle = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch((err: unknown) => {
      if (err instanceof PlanError || err instanceof StudioError) {
        res.status(err instanceof StudioError ? 409 : 422).json({ ok: false, error: err.message });
      } else if (err instanceof VendorError) {
        log.error("vendor refused", { error: err.message, detail: err.detail });
        res.status(502).json({ ok: false, error: err.message });
      } else next(err);
    });
  };

const param = (req: Request, name: string): string => {
  const v = req.params[name];
  return typeof v === "string" ? v : "";
};

export function createToniRouter(): express.Router {
  const router = express.Router();

  router.post("/plan", handle(async (req, res) => {
    const body = PlanBody.safeParse(req.body);
    if (!body.success) { res.status(400).json({ ok: false, error: "say what the Short should be about" }); return; }
    const plan = await planLesson(body.data.idea, body.data.previous);
    // A preview of the script, under a placeholder name; the build names it.
    res.json({ ok: true, plan, script: buildShort(plan, "preview") });
  }));

  router.post("/build", handle(async (req, res) => {
    const body = BuildBody.safeParse(req.body);
    if (!body.success) { res.status(400).json({ ok: false, error: "that plan is not one Toni can build" }); return; }
    const slug = slugFor(body.data.plan);
    saveScript(buildShort(body.data.plan, slug));
    startBuild(slug);
    res.status(202).json({ ok: true, slug });
  }));

  router.get("/build/:slug", handle(async (req, res) => {
    const status = buildStatus(param(req, "slug"));
    if (!status) { res.status(404).json({ ok: false, error: "no such build" }); return; }
    res.json({ ok: true, ...status });
  }));

  /** How the last weekly run went (see runStatus.ts), or null before the first one. */
  router.get("/status", handle(async (_req, res) => {
    res.json({ ok: true, status: readRunStatus(path.join(VIDEO_DIR, "plans")) });
  }));

  /** The last saved report; the weekly run refreshes it before Toni plans. */
  router.get("/performance", handle(async (_req, res) => {
    res.json({ ok: true, report: latestPerformance() });
  }));

  /** Reads YouTube now. Costs a few API units, so the dashboard asks only on a click. */
  router.post("/performance", handle(async (req, res) => {
    const report = await collectPerformance(getBusinessId(req));
    if (!report) { res.status(409).json({ ok: false, error: "YouTube is not connected for Curiosity Chronicles" }); return; }
    res.json({ ok: true, report });
  }));

  router.get("/video/:slug", handle(async (req, res) => {
    const slug = param(req, "slug");
    const status = buildStatus(slug);
    if (!status?.video) { res.status(404).json({ ok: false, error: "no video yet" }); return; }
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Cache-Control", "private, max-age=60");
    res.sendFile(videoFile(slug));
  }));

  router.post("/post/:slug", handle(async (req, res) => {
    const body = PostBody.safeParse(req.body ?? {});
    if (!body.success) { res.status(400).json({ ok: false, error: "privacy must be public, unlisted or private" }); return; }
    const businessId = getBusinessId(req);
    const posted = await postShort(businessId, param(req, "slug"), body.data.privacy, body.data.when === "slot" ? nextSlot() : undefined);
    // Refresh the channel panel's cache so the new Short shows straight away.
    await youtubeSnapshot(businessId, true).catch(() => undefined);
    res.json({ ok: true, ...posted });
  }));

  return router;
}
