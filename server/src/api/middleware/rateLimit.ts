/**
 * Fixed-window rate limiter, in-process.
 *
 * Deliberately dependency-free and per-instance. If the system is ever scaled
 * horizontally this must move to Redis, or each replica will allow the full
 * quota independently.
 */
import type { NextFunction, Request, Response } from "express";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";

const log = createLogger("api:ratelimit");

interface Window {
  count: number;
  resetAt: number;
}

export interface RateLimitOptions {
  windowMs?: number;
  max?: number;
}

export function createRateLimit(options: RateLimitOptions = {}) {
  const windowMs = options.windowMs ?? config.rateLimitWindowMs;
  const max = options.max ?? config.rateLimitMax;
  const windows = new Map<string, Window>();

  /** Drop expired entries so the map cannot grow without bound. */
  const sweep = (now: number): void => {
    for (const [key, window] of windows) {
      if (window.resetAt <= now) windows.delete(key);
    }
  };

  return function rateLimit(req: Request, res: Response, next: NextFunction): void {
    const now = Date.now();
    if (windows.size > 10_000) sweep(now);

    const key = req.ip ?? "unknown";
    const existing = windows.get(key);
    const window: Window =
      !existing || existing.resetAt <= now ? { count: 0, resetAt: now + windowMs } : existing;

    const next_ = { ...window, count: window.count + 1 };
    windows.set(key, next_);

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, max - next_.count)));
    res.setHeader("RateLimit-Reset", String(Math.ceil((next_.resetAt - now) / 1000)));

    if (next_.count > max) {
      log.warn("rate limit exceeded", { ip: key, path: req.path, count: next_.count });
      res.setHeader("Retry-After", String(Math.ceil((next_.resetAt - now) / 1000)));
      res.status(429).json({ ok: false, error: "too many requests" });
      return;
    }

    next();
  };
}
