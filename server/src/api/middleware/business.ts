/**
 * Business (tenant) resolution.
 *
 * Every `/api/*` request is answered in the context of exactly one business.
 * The caller names it with `x-business-slug` or `?business=`; when neither is
 * present we fall back to the configured default so single-business callers
 * and the existing dashboard keep working unchanged.
 *
 * An unknown slug is a 404, never a silent fallback to the default — quietly
 * serving someone else's data because a slug was misspelled is exactly the
 * failure this whole tenant model exists to prevent.
 */
import type { NextFunction, Request, Response } from "express";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { db } from "../../data/db.js";
import type { Business } from "../../types.js";

const log = createLogger("api:business");

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      business?: Business;
    }
  }
}

/** Slug the caller asked for, if any. Header wins over query string. */
function requestedSlug(req: Request): string | null {
  const header = req.header("x-business-slug");
  if (header && header.trim()) return header.trim();

  const query = req.query.business;
  if (typeof query === "string" && query.trim()) return query.trim();

  return null;
}

export async function resolveBusiness(req: Request, res: Response, next: NextFunction): Promise<void> {
  const slug = requestedSlug(req) ?? config.defaultBusinessSlug;

  try {
    const business = await db.businesses.getBySlug(slug);

    if (!business) {
      log.warn("unknown business slug", { slug, path: req.path });
      res.status(404).json({ ok: false, error: "unknown business" });
      return;
    }

    req.business = business;
    next();
  } catch (err) {
    next(err);
  }
}

/**
 * The resolved business id.
 *
 * Throws rather than returning a default: reaching a handler without having
 * run `resolveBusiness` is a wiring bug, and the safe failure is a 500, not a
 * query against whichever tenant happens to be first.
 */
export function getBusinessId(req: Request): string {
  const id = req.business?.id;
  if (!id) throw new Error("resolveBusiness middleware did not run for this route");
  return id;
}
