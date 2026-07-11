/**
 * Task Queue — the orchestration layer's work buffer.
 *
 * Default: an in-memory queue with retry + exponential backoff + a dead-letter
 * state (zero setup). When REDIS_URL is set you can swap in a BullMQ-backed
 * implementation behind this same interface without touching callers.
 *
 * Handlers are registered per TaskType. The worker/orchestrator drains due tasks.
 */
import { nanoid } from "nanoid";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import type { Task, TaskStatus, TaskType } from "../../types.js";

const log = createLogger("core:queue");

export type TaskHandler<P = Record<string, unknown>> = (
  task: Task<P>,
) => Promise<unknown>;

export interface EnqueueOptions {
  maxAttempts?: number;
  /** Delay before first run, in ms. */
  delayMs?: number;
}

export class TaskQueue {
  private tasks = new Map<string, Task>();
  private handlers = new Map<TaskType, TaskHandler<any>>();
  private draining = false;

  register<P>(type: TaskType, handler: TaskHandler<P>): void {
    this.handlers.set(type, handler as TaskHandler<any>);
  }

  enqueue<P extends Record<string, unknown>>(
    type: TaskType,
    payload: P,
    opts: EnqueueOptions = {},
  ): Task<P> {
    const now = Date.now();
    const task: Task<P> = {
      id: nanoid(),
      type,
      payload,
      status: "queued",
      attempts: 0,
      maxAttempts: opts.maxAttempts ?? 3,
      lastError: null,
      result: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      runAfter: new Date(now + (opts.delayMs ?? 0)).toISOString(),
    };
    this.tasks.set(task.id, task as Task);
    log.info("task enqueued", { id: task.id, type, runAfter: task.runAfter });
    return task;
  }

  get(id: string): Task | undefined {
    return this.tasks.get(id);
  }

  list(filter?: { status?: TaskStatus; type?: TaskType }): Task[] {
    let all = [...this.tasks.values()];
    if (filter?.status) all = all.filter((t) => t.status === filter.status);
    if (filter?.type) all = all.filter((t) => t.type === filter.type);
    return all.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  stats(): Record<TaskStatus, number> {
    const s: Record<TaskStatus, number> = {
      queued: 0,
      running: 0,
      succeeded: 0,
      failed: 0,
      dead: 0,
    };
    for (const t of this.tasks.values()) s[t.status]++;
    return s;
  }

  /** Process every task whose runAfter is due. Safe to call repeatedly. */
  async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      const now = Date.now();
      const due = [...this.tasks.values()].filter(
        (t) =>
          (t.status === "queued" || t.status === "failed") &&
          Date.parse(t.runAfter) <= now,
      );
      for (const task of due) await this.run(task);
    } finally {
      this.draining = false;
    }
  }

  private async run(task: Task): Promise<void> {
    const handler = this.handlers.get(task.type);
    if (!handler) {
      this.transition(task, "dead", `no handler registered for ${task.type}`);
      return;
    }
    task.attempts += 1;
    this.transition(task, "running");
    try {
      const result = await handler(task);
      task.result = result;
      this.transition(task, "succeeded");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (task.attempts >= task.maxAttempts) {
        this.transition(task, "dead", message);
      } else {
        // exponential backoff: 2^attempts seconds
        const delay = 2 ** task.attempts * 1000;
        task.runAfter = new Date(Date.now() + delay).toISOString();
        this.transition(task, "failed", message);
        log.warn("task will retry", { id: task.id, attempt: task.attempts, delay });
      }
    }
  }

  private transition(task: Task, status: TaskStatus, error?: string): void {
    task.status = status;
    task.updatedAt = new Date().toISOString();
    if (error) task.lastError = error;
    log.debug("task transition", { id: task.id, status, error: error ?? null });
  }
}

export const queue = new TaskQueue();

export function queueBackend(): "in-memory" | "bullmq" {
  return config.redisUrl ? "bullmq" : "in-memory";
}
