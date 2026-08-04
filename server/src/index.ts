/**
 * Server entry point. Boots the CRM Database, seeds demo data, starts the
 * always-on orchestrator, and serves the REST API for the dashboard.
 */
import { assertSecurityConfig, config } from "./config.js";
import { createLogger } from "./logger.js";
import { createApp } from "./api/server.js";
import { startOrchestrator } from "./core/orchestrator.js";
import { runMigrations } from "./data/migrate.js";
import { seed } from "./data/seed.js";
import { providerStatuses } from "./providers/index.js";

const log = createLogger("boot");

async function main(): Promise<void> {
  // Fail closed before anything binds a port or touches the network.
  assertSecurityConfig();

  // Schema first, then register the businesses in businesses/*/business.json.
  await runMigrations();
  const registered = await seed();
  log.info("businesses registered", { count: registered.length, slugs: registered.map((b) => b.slug) });

  startOrchestrator();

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
