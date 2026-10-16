/**
 * LOCAL and DRESS-REHEARSAL runner only. This is not a production process
 * manager: it has no supervision, no restart policy, no leader election (two
 * copies would both run every job), and it dies with the terminal.
 *
 * It exists so the engine can be exercised end to end on a laptop: it calls
 * expireStaleHolds every minute and reconcileStaleHolds every ten, logs each
 * run's result as one JSON line, and keeps going when a run throws. The
 * production scheduler belongs to whichever subsystem hosts this package.
 */
import "dotenv/config"; // must come first: the db client reads DATABASE_URL at import
import { randomUUID } from "node:crypto";
import { expireStaleHolds } from "./expire-holds";
import { reconcileStaleHolds } from "./reconcile";

const MINUTE_MS = 60_000;
const SERVICE = "booking-jobs";

function log(level: "info" | "error", message: string, context: Record<string, unknown>): void {
  const line = JSON.stringify({
    service: SERVICE,
    level,
    timestamp: new Date().toISOString(),
    trace_id: randomUUID(),
    message,
    context,
  });
  (level === "error" ? console.error : console.log)(line);
}

/** Runs `job` now and then every `everyMs`, never overlapping itself and never throwing. */
function schedule(name: string, everyMs: number, job: () => Promise<number>): NodeJS.Timeout {
  let running = false;
  const tick = async (): Promise<void> => {
    if (running) {
      log("info", `${name} skipped: previous run still going`, { job: name });
      return;
    }
    running = true;
    const started = Date.now();
    try {
      const count = await job();
      log("info", `${name} finished`, { job: name, count, duration_ms: Date.now() - started });
    } catch (err) {
      log("error", `${name} failed`, {
        job: name,
        error: err instanceof Error ? err.message : String(err),
        duration_ms: Date.now() - started,
      });
    } finally {
      running = false;
    }
  };
  void tick();
  return setInterval(() => void tick(), everyMs);
}

const timers = [
  schedule("expireStaleHolds", MINUTE_MS, () => expireStaleHolds()),
  schedule("reconcileStaleHolds", 10 * MINUTE_MS, () => reconcileStaleHolds()),
];

log("info", "local job runner started (not for production)", { jobs: ["expireStaleHolds", "reconcileStaleHolds"] });

function stop(): void {
  timers.forEach(clearInterval);
  log("info", "local job runner stopping", {});
  process.exit(0);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
