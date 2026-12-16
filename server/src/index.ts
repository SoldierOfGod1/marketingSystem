/**
 * Server entry point. Boots the CRM Database, seeds demo data, starts the
 * always-on orchestrator, and serves the REST API for the dashboard.
 */
import net from "node:net";
import { assertSecurityConfig, config } from "./config.js";
import { createLogger } from "./logger.js";
import { createApp } from "./api/server.js";
import { startOrchestrator } from "./core/orchestrator.js";
import { runMigrations } from "./data/migrate.js";
import { seed } from "./data/seed.js";
import { providerStatuses } from "./providers/index.js";
import { agentRuns } from "./data/repos/agentRuns.js";
import { startKairoSchedule } from "./core/kairo/schedule.js";

// Google (and xAI) take over a second to accept a connect from this network,
// and Node gives up on each address after 250 ms, so every call failed with
// "fetch failed". Two seconds per attempt is plenty.
net.setDefaultAutoSelectFamilyAttemptTimeout(2000);

const log = createLogger("boot");

async function main(): Promise<void> {
  // Fail closed before anything binds a port or touches the network.
  assertSecurityConfig();

  // Schema first, then register the businesses in businesses/*/business.json.
  await runMigrations();
  const registered = await seed();
  log.info("businesses registered", { count: registered.length, slugs: registered.map((b) => b.slug) });

  startOrchestrator();

  // A run still marked running was cut off by the last shutdown.
  const orphans = await agentRuns.failOrphans();
  if (orphans) log.warn("kairo runs cut off by a restart", { count: orphans });
  startKairoSchedule();

  const app = createApp();
  app.listen(config.port, () => {
    const statuses = providerStatuses();
    const live = statuses.filter((s) => s.mode === "live").length;
    log.info("Claude AI Marketing System online", {
      port: config.port,
      env: config.env,
      providers: `${live}/${statuses.length} live`,
      dashboard: `http://localhost:3000`,
      api: `http://localhost:${config.port}/api/status`,
    });
  });
}

main().catch((err) => {
  log.fatal("failed to start", { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
