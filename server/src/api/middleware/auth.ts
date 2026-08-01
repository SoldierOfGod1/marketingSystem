/**
 * API key authentication.
 *
 * Every `/api/*` route requires `x-api-key` (or `Authorization: Bearer <key>`).
 * The dashboard never holds this key in the browser — its Next.js route handler
 * proxies requests server-side and injects the header there.
 */
import type { NextFunction, Request, Response } from "express";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { safeEqual } from "../../core/security/secrets.js";

const log = createLogger("api:auth");

/** Pull the presented key from either supported header. */
function presentedKey(req: Request): string | undefined {
  const header = req.header("x-api-key");
  if (header) return header;

  const auth = req.header("authorization");
  if (auth?.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();

  return undefined;
}

export function requireApiKey(req: Request, res: Response, next: NextFunction): void {
  const presented = presentedKey(req);

  if (!safeEqual(presented, config.apiKey)) {
    // Log the attempt but never the presented value.
    log.warn("rejected unauthenticated request", {
      path: req.path,
      method: req.method,
      hasCredential: Boolean(presented),
      ip: req.ip,
    });
    res.status(401).json({ ok: false, error: "unauthorized" });
    return;
  }

  next();
}
