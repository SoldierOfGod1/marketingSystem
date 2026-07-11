/**
 * Structured JSON logger (per observability rules).
 * Every line carries: service, level, timestamp, trace_id, message, context.
 */
import { config } from "./config.js";

type Level = "debug" | "info" | "warn" | "error" | "fatal";

const LEVELS: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  fatal: 50,
};

const threshold = LEVELS[(config.logLevel as Level) ?? "info"] ?? 20;

export interface LogContext {
  [key: string]: unknown;
}

function emit(
  level: Level,
  service: string,
  message: string,
  context?: LogContext,
  traceId?: string,
): void {
  if (LEVELS[level] < threshold) return;
  const line = {
    service,
    level,
    timestamp: new Date().toISOString(),
    trace_id: traceId ?? "-",
    message,
    ...(context ? { context } : {}),
  };
  const out = level === "error" || level === "fatal" ? process.stderr : process.stdout;
  out.write(JSON.stringify(line) + "\n");
}

export function createLogger(service: string, traceId?: string) {
  return {
    debug: (msg: string, ctx?: LogContext) => emit("debug", service, msg, ctx, traceId),
    info: (msg: string, ctx?: LogContext) => emit("info", service, msg, ctx, traceId),
    warn: (msg: string, ctx?: LogContext) => emit("warn", service, msg, ctx, traceId),
    error: (msg: string, ctx?: LogContext) => emit("error", service, msg, ctx, traceId),
    fatal: (msg: string, ctx?: LogContext) => emit("fatal", service, msg, ctx, traceId),
    child: (childService: string, childTrace?: string) =>
      createLogger(`${service}:${childService}`, childTrace ?? traceId),
  };
}

export type Logger = ReturnType<typeof createLogger>;
