/**
 * Kairo's API: give it a goal, watch its runs, stop one.
 *
 * Mounted after resolveBusiness, so every route except /runs/all acts for the
 * business named by x-business-slug. A run is started and answered at once
 * (202); the dashboard polls GET /runs/:id for steps while it works.
 */
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { agentRuns } from "../data/repos/agentRuns.js";
import {
  cancelRun, KairoBudgetError, KairoBusyError, kairoEnabled, kairoStatus, KairoUnavailableError, startRun,
} from "../core/kairo/kairo.js";
import { getBusinessId } from "./middleware/business.js";

const GoalBody = z.object({ goal: z.string().trim().min(3).max(1000) });
const Limit = z.coerce.number().int().min(1).max(50).default(20);

const handle = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction): void => {
    fn(req, res).catch((err: unknown) => {
      if (err instanceof KairoBusyError) res.status(409).json({ ok: false, error: err.message });
      else if (err instanceof KairoBudgetError) res.status(429).json({ ok: false, error: err.message });
      else if (err instanceof KairoUnavailableError) res.status(503).json({ ok: false, error: err.message });
      else next(err);
    });
  };

const param = (req: Request, name: string): string => {
  const v = req.params[name];
  return typeof v === "string" ? v : "";
};

export function createKairoRouter(): express.Router {
  const router = express.Router();

  router.get("/status", (_req, res) => res.json({ ok: true, kairo: kairoStatus() }));

  /** Every business's runs: the portfolio view. */
  router.get("/runs/all", handle(async (req, res) => {
    res.json({ ok: true, runs: await agentRuns.listAll(Limit.parse(req.query.limit)) });
  }));

  router.get("/runs", handle(async (req, res) => {
    res.json({ ok: true, runs: await agentRuns.list(getBusinessId(req), Limit.parse(req.query.limit)) });
  }));

  router.get("/runs/:id", handle(async (req, res) => {
    const run = await agentRuns.get(getBusinessId(req), param(req, "id"));
    if (!run) { res.status(404).json({ ok: false, error: "run not found" }); return; }
    res.json({ ok: true, run, steps: await agentRuns.steps(run.id) });
  }));

  router.post("/runs", handle(async (req, res) => {
    if (!kairoEnabled()) {
      res.status(503).json({ ok: false, error: "Kairo is off. Set ORCHESTRATOR=grok and XAI_API_KEY in .env, then restart the server." });
      return;
    }
    const parsed = GoalBody.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ ok: false, error: "Give Kairo a goal of 3 to 1000 characters." }); return; }
    const business = req.business;
    if (!business) { res.status(400).json({ ok: false, error: "no business" }); return; }
    const run = await startRun(business, parsed.data.goal, "owner");
    res.status(202).json({ ok: true, run });
  }));

  router.post("/runs/:id/cancel", handle(async (req, res) => {
    const run = await cancelRun(getBusinessId(req), param(req, "id"));
    if (!run) { res.status(404).json({ ok: false, error: "run not found" }); return; }
    res.json({ ok: true, run });
  }));

  return router;
}
