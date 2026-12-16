/**
 * Kairo's own clock: a brief for each active business every
 * KAIRO_SCHEDULE_HOURS (24 by default; 0 turns it off).
 *
 * Checked every 15 minutes and run one business at a time, so four businesses
 * never hit Grok at once and a slow run delays the next brief rather than
 * stacking. A business that already has a run going is skipped this round.
 */
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { agentRuns } from "../../data/repos/agentRuns.js";
import { db } from "../../data/db.js";
import { KairoBudgetError, KairoBusyError, kairoEnabled, startRun, type RunDeps } from "./kairo.js";

const log = createLogger("core:kairo:schedule");
const CHECK_MS = 15 * 60_000;

export const BRIEF_GOAL =
  "Daily brief. Check the numbers, the approval queue, unanswered reviews and recent activity. " +
  "Draft at most two things that would help most this week (a post, a review reply or an email), " +
  "and tell the owner the single most important thing to do today.";

let timer: NodeJS.Timeout | null = null;
let busy = false;

export function due(last: Date | null, now: Date, everyHours: number): boolean {
  if (everyHours <= 0) return false;
  return !last || now.getTime() - last.getTime() >= everyHours * 3_600_000;
}

/** One pass over the businesses; returns how many briefs it started. */
export async function briefDueBusinesses(now = new Date(), deps: RunDeps = {}): Promise<number> {
  if (busy) return 0;
  busy = true;
  let started = 0;
  try {
    for (const business of await db.businesses.list()) {
      if (business.status !== "active") continue;
      if (!due(await agentRuns.lastScheduled(business.id), now, config.kairo.scheduleHours)) continue;
      try {
        await startRun(business, BRIEF_GOAL, "schedule", deps, true);
        started++;
      } catch (err) {
        if (err instanceof KairoBudgetError) { log.warn("daily budget reached; briefs paused", { error: err.message }); break; }
        if (!(err instanceof KairoBusyError)) log.error("brief failed to start", { slug: business.slug, error: String(err) });
      }
    }
  } finally {
    busy = false;
  }
  return started;
}

export function startKairoSchedule(): void {
  if (timer || !kairoEnabled() || config.kairo.scheduleHours <= 0) return;
  log.info("kairo briefs on", { everyHours: config.kairo.scheduleHours, model: config.kairo.model });
  const tick = () => { briefDueBusinesses().catch((err) => log.error("brief pass failed", { error: String(err) })); };
  timer = setInterval(tick, CHECK_MS);
  timer.unref();
  setTimeout(tick, 60_000).unref(); // give the server a minute to settle after boot
}

export function stopKairoSchedule(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
