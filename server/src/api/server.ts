/**
 * REST API — the surface the Analytics Dashboard (and any external caller) uses.
 * Exposes system status, the provider grid, analytics, reports, and an action
 * endpoint that enqueues orchestrator tasks.
 */
import express, { type Request, type Response } from "express";
import cors from "cors";
import { config } from "../config.js";
import { createLogger } from "../logger.js";
import { queue, queueBackend } from "../core/queue/taskQueue.js";
import { memory } from "../core/memory/vectorStore.js";
import { drainNow } from "../core/orchestrator.js";
import { createWebhookRouter, webhookRoutes } from "../core/webhooks/router.js";
import { providerStatuses } from "../providers/index.js";
import { agents } from "../agents/registry.js";
import { db, dbBackend } from "../data/db.js";
import { credentials, vaultAvailable } from "../data/repos/credentials.js";
import { snapshot } from "../data/analytics.js";
import { generateOwnerReport } from "../data/reports.js";
import { claudeConfigured, claudeStatus } from "../core/claude.js";
import { ActionSchema, ApprovalQuerySchema, CredentialSchema, DecisionSchema } from "./schemas.js";
import { requireApiKey } from "./middleware/auth.js";
import { createRateLimit } from "./middleware/rateLimit.js";
import { resolveBusiness, getBusinessId } from "./middleware/business.js";
import type { TaskType } from "../types.js";

const log = createLogger("api");

/**
 * There is exactly one owner (multi-user logins are explicitly out of scope),
 * so every decision is attributed to them. The column exists so that when a
 * second person appears, the audit trail already has a place to say who.
 */
const DECIDED_BY = "owner";

/** Shown verbatim in the dashboard when no master key is configured. */
const VAULT_SETUP_HINT =
  "Credential storage is off. Add CREDENTIAL_KEY to .env (openssl rand -hex 32) and restart the server.";

/**
 * Wraps an async handler so a rejected promise reaches the error handler.
 *
 * Express 4 does not await route handlers: an async handler that throws
 * produces an unhandled rejection and a request that hangs until the client
 * gives up. A database blip therefore presents as a dashboard that spins
 * forever rather than one that says something went wrong.
 */
function route(
  handler: (req: Request, res: Response) => Promise<unknown>,
): (req: Request, res: Response, next: express.NextFunction) => void {
  return (req, res, next) => {
    handler(req, res).catch(next);
  };
}

/**
 * A path parameter as a single string.
 *
 * Express types `req.params` loosely enough to admit an array (repeated
 * captures). An array here can only be a malformed path, so it collapses to
 * "" and the route answers 404 — rather than being coerced to "a,b" and
 * queried for, which would be a lookup nobody meant to make.
 */
function pathParam(req: Request, name: string): string {
  const value = req.params[name];
  return typeof value === "string" ? value : "";
}

export function createApp() {
  const app = express();

  // Trust exactly as many proxy hops as the deployment actually has (0 by
  // default). Trusting a hop that isn't there lets any direct caller forge
  // `X-Forwarded-For`, which would both reset its rate-limit bucket and write
  // attacker-chosen IPs into the audit log.
  app.set("trust proxy", config.trustProxyHops > 0 ? config.trustProxyHops : false);
  app.disable("x-powered-by");

  // Minimal security headers — this API serves JSON only, never markup.
  app.use((_req: Request, res: Response, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  // Explicit origin allowlist — the old `cors()` with no options emitted
  // `Access-Control-Allow-Origin: *`, letting any site drive this API.
  app.use(
    cors({
      origin: config.corsOrigins as string[],
      methods: ["GET", "POST"],
      allowedHeaders: ["Content-Type", "x-api-key", "Authorization"],
      credentials: false,
      maxAge: 600,
    }),
  );

  app.use(createRateLimit());

  // Health — per observability rules. Unauthenticated on purpose so load
  // balancers can probe it; deliberately reveals nothing about configuration.
  app.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "healthy", version: "0.1.0", uptimeSeconds: Math.round(process.uptime()) });
  });

  // Everything under /api requires the key. Registered before the routes below
  // so a new route cannot accidentally be added unprotected.
  app.use("/api", requireApiKey, express.json({ limit: "1mb" }));

  // System status: the whole stack at a glance
  app.get("/api/status", (_req: Request, res: Response) => {
    const statuses = providerStatuses();
    res.json({
      env: config.env,
      core: {
        claude: { configured: claudeConfigured(), ...claudeStatus() },
        queue: { backend: queueBackend(), stats: queue.stats() },
        memory: { records: memory.size() },
        database: { backend: dbBackend() },
        webhookRoutes,
      },
      layers: {
        social: statuses.filter((s) => s.layer === "social"),
        seo: statuses.filter((s) => s.layer === "seo"),
        ads: statuses.filter((s) => s.layer === "ads"),
        content: statuses.filter((s) => s.layer === "content"),
        operations: statuses.filter((s) => s.layer === "operations"),
        // Measurement sources. `mode` here reports whether the OAuth client is
        // configured, not whether any given business has connected — that is
        // per business, and answered by the ingest summary rather than a
        // singleton provider that would have to claim one answer for all three.
        analytics: statuses.filter((s) => s.layer === "analytics"),
      },
      liveCount: statuses.filter((s) => s.mode === "live").length,
      totalCount: statuses.length,
    });
  });

  app.get("/api/agents", (_req, res) => res.json({ agents }));

  // The tenant list itself is not business-scoped — it is what the dashboard
  // reads to populate its business switcher.
  app.get("/api/businesses", route(async (_req, res) => {
    res.json({ businesses: await db.businesses.list(), default: config.defaultBusinessSlug });
  }));

  /**
   * The portfolio header: every business plus how many items each has waiting.
   *
   * Deliberately not business-scoped, and deliberately counts only — no row
   * content crosses a tenant boundary here, so the cross-business read is safe
   * on narrow terms. Anything returning actual approvals stays scoped below.
   *
   * Businesses with an empty queue are reported as 0 rather than omitted: a
   * missing key renders as a blank badge, which reads as "unknown" when the
   * truth is "clear".
   */
  app.get("/api/portfolio", route(async (_req, res) => {
    const [list, counts] = await Promise.all([
      db.businesses.list(),
      db.pendingApprovalCounts(),
    ]);
    const pendingCounts = Object.fromEntries(list.map((b) => [b.id, counts[b.id] ?? 0]));
    res.json({ businesses: list, pendingCounts, default: config.defaultBusinessSlug });
  }));

  // Everything below is answered in the context of exactly one business.
  app.use("/api", resolveBusiness);

  app.get("/api/analytics", route(async (req, res) => {
    res.json(await snapshot(getBusinessId(req)));
  }));

  app.get("/api/report", route(async (req, res) => {
    res.json(await generateOwnerReport(getBusinessId(req)));
  }));

  // CRM reads — every one scoped to the resolved business.
  app.get("/api/contacts", route(async (req, res) =>
    res.json({ contacts: await db.listContacts(getBusinessId(req)) })));
  app.get("/api/reviews", route(async (req, res) =>
    res.json({ reviews: await db.listReviews(getBusinessId(req)) })));
  app.get("/api/campaigns", route(async (req, res) =>
    res.json({ campaigns: await db.listCampaigns(getBusinessId(req)) })));
  app.get("/api/drafts", route(async (req, res) =>
    res.json({ drafts: await db.listDrafts(getBusinessId(req)) })));
  app.get("/api/events", route(async (req, res) =>
    res.json({ events: await db.listEvents(getBusinessId(req), 50) })));

  // ── Approvals — the autonomy gate ──────────────────────────────────────────

  app.get("/api/approvals", route(async (req, res) => {
    const parsed = ApprovalQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.flatten() });
      return;
    }
    const { status, limit, offset } = parsed.data;
    res.json({ approvals: await db.listApprovals(getBusinessId(req), { status, limit, offset }) });
  }));

  app.get("/api/approvals/:id", route(async (req, res) => {
    const approval = await db.getApproval(getBusinessId(req), pathParam(req, "id"));
    // Another tenant's id and a nonexistent id are the same 404 by design —
    // distinguishing them would turn this route into a probe for whether a
    // given id exists somewhere else in the system.
    if (!approval) {
      res.status(404).json({ ok: false, error: "not found" });
      return;
    }
    res.json({ approval });
  }));

  /**
   * The tap. `changed: false` means the row was already decided — a second tap
   * or a duplicate submit — and is answered 200, because neither of those is a
   * fault. The caller reconciles against the returned row.
   */
  app.post("/api/approvals/:id/decide", route(async (req, res) => {
    const parsed = DecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.flatten() });
      return;
    }

    const businessId = getBusinessId(req);
    const result = await db.decideApproval(businessId, pathParam(req, "id"), parsed.data.decision, DECIDED_BY);
    if (!result) {
      res.status(404).json({ ok: false, error: "not found" });
      return;
    }

    // Logged with business_id per the observability rule, and without payload:
    // an approval body can carry a customer's review text.
    log.info("approval decided", {
      businessId,
      approvalId: result.approval.id,
      decision: parsed.data.decision,
      changed: result.changed,
    });
    res.json({ ok: true, changed: result.changed, approval: result.approval });
  }));

  // Tasks
  app.get("/api/tasks", (_req, res) => res.json({ tasks: queue.list(), stats: queue.stats() }));

  app.post("/api/actions", (req: Request, res: Response) => {
    const parsed = ActionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: parsed.error.flatten() });
    }
    const { type, payload, delayMs } = parsed.data;
    // businessId is stamped from the resolved business, never taken from the
    // request body — otherwise any caller could enqueue work against another
    // tenant just by naming its id.
    const task = queue.enqueue(
      type as TaskType,
      { ...(payload as Record<string, unknown>), businessId: getBusinessId(req) },
      delayMs ? { delayMs } : {},
    );
    // Payload is intentionally not logged — it can carry recipient phone
    // numbers and email addresses.
    log.info("action enqueued via api", { type, taskId: task.id });
    return res.status(202).json({ ok: true, task });
  });

  // Manual drain (the dashboard "Run now" button)
  app.post("/api/run", async (_req, res) => {
    const stats = await drainNow();
    res.json({ ok: true, stats });
  });

  // ── Credentials — connect a vendor account to a business ───────────────────
  //
  // Write-only by design. There is no route that returns a stored secret: the
  // dashboard is told which providers are connected and when, and nothing more.
  // A "reveal" endpoint would turn one leaked API key into every vendor token
  // for all three businesses.

  app.get("/api/credentials", route(async (req, res) => {
    if (!vaultAvailable()) {
      // 200 with an explicit flag, not an error — "no vault configured" is a
      // setup state the dashboard should render, not a failure it should retry.
      res.json({ available: false, credentials: [], reason: VAULT_SETUP_HINT });
      return;
    }
    res.json({ available: true, credentials: await credentials.list(getBusinessId(req)) });
  }));

  app.post("/api/credentials", route(async (req, res) => {
    const parsed = CredentialSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: parsed.error.flatten() });
      return;
    }
    if (!vaultAvailable()) {
      res.status(503).json({ ok: false, error: VAULT_SETUP_HINT });
      return;
    }

    const businessId = getBusinessId(req);
    const summary = await credentials.put(businessId, parsed.data.provider, parsed.data.secret);
    // Provider and business only. The secret is never logged, and the response
    // echoes metadata rather than what was sent.
    log.info("credential connected", { businessId, provider: parsed.data.provider });
    res.status(201).json({ ok: true, credential: summary });
  }));

  app.post("/api/credentials/:provider/disconnect", route(async (req, res) => {
    if (!vaultAvailable()) {
      res.status(503).json({ ok: false, error: VAULT_SETUP_HINT });
      return;
    }
    const businessId = getBusinessId(req);
    const removed = await credentials.remove(businessId, pathParam(req, "provider"));
    if (!removed) {
      res.status(404).json({ ok: false, error: "not connected" });
      return;
    }
    log.info("credential disconnected", { businessId, provider: pathParam(req, "provider") });
    res.json({ ok: true });
  }));

  // Inbound webhooks
  app.use("/webhooks", createWebhookRouter());

  // 404
  app.use((_req, res) => res.status(404).json({ ok: false, error: "not found" }));

  // Central error handler. Express's default leaks stack traces whenever
  // NODE_ENV isn't exactly "production"; this never does, regardless of env.
  // Malformed JSON reaches here from express.json() before any route runs.
  app.use((err: unknown, req: Request, res: Response, _next: express.NextFunction) => {
    const isBadJson = err instanceof SyntaxError && "body" in err;
    const status = isBadJson ? 400 : 500;
    log.error("unhandled request error", {
      path: req.path,
      method: req.method,
      status,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(status).json({ ok: false, error: isBadJson ? "malformed JSON body" : "internal error" });
  });

  return app;
}
