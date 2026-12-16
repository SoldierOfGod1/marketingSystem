/**
 * Kairo's runs and their steps (migration 005).
 *
 * A run is created `running` and finishes exactly once: every finishing UPDATE
 * names `status = 'running'` in its WHERE clause, so a cancel racing a normal
 * finish leaves one outcome, not two. The partial unique index in 005 makes a
 * second concurrent run for the same business an insert error, which `start`
 * turns into `null`.
 */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { iso, isoRequired } from "../rows.js";

export type RunTrigger = "owner" | "schedule";
export type RunStatus = "running" | "succeeded" | "failed" | "cancelled";
export type StepKind = "tool_call" | "tool_result" | "text" | "error";

export interface AgentRun {
  id: string;
  businessId: string;
  businessSlug: string;
  agent: string;
  goal: string;
  trigger: RunTrigger;
  status: RunStatus;
  model: string;
  summary: string | null;
  error: string | null;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  approvalIds: string[];
  createdAt: string;
  finishedAt: string | null;
}

export interface AgentStep {
  seq: number;
  kind: StepKind;
  name: string | null;
  input: unknown;
  output: unknown;
  at: string;
}

interface RunRow {
  id: string;
  business_id: string;
  business_slug: string;
  agent: string;
  goal: string;
  trigger: RunTrigger;
  status: RunStatus;
  model: string;
  summary: string | null;
  error: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_usd: string;
  approval_ids: string[];
  created_at: Date;
  finished_at: Date | null;
}

interface StepRow {
  seq: number;
  kind: StepKind;
  name: string | null;
  input: unknown;
  output: unknown;
  at: Date;
}

const toRun = (r: RunRow): AgentRun => ({
  id: r.id,
  businessId: r.business_id,
  businessSlug: r.business_slug,
  agent: r.agent,
  goal: r.goal,
  trigger: r.trigger,
  status: r.status,
  model: r.model,
  summary: r.summary,
  error: r.error,
  inputTokens: r.input_tokens,
  outputTokens: r.output_tokens,
  costUsd: Number(r.cost_usd),
  approvalIds: r.approval_ids ?? [],
  createdAt: isoRequired(r.created_at),
  finishedAt: iso(r.finished_at),
});

const SELECT_RUN = `
  SELECT r.id, r.business_id, b.slug AS business_slug, r.agent, r.goal, r.trigger, r.status,
         r.model, r.summary, r.error, r.input_tokens, r.output_tokens, r.cost_usd,
         r.approval_ids, r.created_at, r.finished_at
    FROM agent_runs r JOIN businesses b ON b.id = r.business_id`;

/** Postgres unique_violation: here, a run is already going for this business. */
const UNIQUE_VIOLATION = "23505";

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export const agentRuns = {
  /** Null when this business already has a run going. */
  async start(businessId: string, goal: string, trigger: RunTrigger, model: string): Promise<AgentRun | null> {
    const id = nanoid();
    try {
      await query(
        `INSERT INTO agent_runs (id, business_id, goal, trigger, model) VALUES ($1, $2, $3, $4, $5)`,
        [id, businessId, goal, trigger, model],
      );
    } catch (err) {
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) return null;
      throw err;
    }
    const run = await this.get(businessId, id);
    if (!run) throw new Error("agent run insert returned no row");
    return run;
  },

  async get(businessId: string, id: string): Promise<AgentRun | null> {
    const row = await queryOne<RunRow>(`${SELECT_RUN} WHERE r.business_id = $1 AND r.id = $2`, [businessId, id]);
    return row ? toRun(row) : null;
  },

  async list(businessId: string, limit = 20): Promise<AgentRun[]> {
    const rows = await query<RunRow>(
      `${SELECT_RUN} WHERE r.business_id = $1 ORDER BY r.created_at DESC, r.id DESC LIMIT $2`,
      [businessId, limit],
    );
    return rows.map(toRun);
  },

  /** Every business's runs, newest first: the portfolio view. */
  async listAll(limit = 30): Promise<AgentRun[]> {
    const rows = await query<RunRow>(`${SELECT_RUN} ORDER BY r.created_at DESC, r.id DESC LIMIT $1`, [limit]);
    return rows.map(toRun);
  },

  async steps(runId: string): Promise<AgentStep[]> {
    const rows = await query<StepRow>(
      `SELECT seq, kind, name, input, output, at FROM agent_steps WHERE run_id = $1 ORDER BY seq`,
      [runId],
    );
    return rows.map((s) => ({ ...s, at: isoRequired(s.at) }));
  },

  async addStep(runId: string, seq: number, kind: StepKind, name: string | null, input: unknown, output: unknown): Promise<void> {
    await query(
      `INSERT INTO agent_steps (run_id, seq, kind, name, input, output)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [runId, seq, kind, name, JSON.stringify(input ?? null), JSON.stringify(output ?? null)],
    );
  },

  /** Running totals, written after every model step so a crash loses little. */
  async recordUsage(runId: string, usage: RunUsage, approvalIds: string[]): Promise<void> {
    await query(
      `UPDATE agent_runs SET input_tokens = $2, output_tokens = $3, cost_usd = $4, approval_ids = $5::jsonb
        WHERE id = $1`,
      [runId, usage.inputTokens, usage.outputTokens, usage.costUsd, JSON.stringify(approvalIds)],
    );
  },

  /** False when the run had already finished (a cancel got there first). */
  async finish(runId: string, status: Exclude<RunStatus, "running">, summary: string | null, error: string | null): Promise<boolean> {
    const rows = await query<{ id: string }>(
      `UPDATE agent_runs SET status = $2, summary = $3, error = $4, finished_at = now()
        WHERE id = $1 AND status = 'running' RETURNING id`,
      [runId, status, summary, error],
    );
    return rows.length > 0;
  },

  async isRunning(runId: string): Promise<boolean> {
    const row = await queryOne<{ status: RunStatus }>(`SELECT status FROM agent_runs WHERE id = $1`, [runId]);
    return row?.status === "running";
  },

  /**
   * Runs live in this process. One still `running` at boot was cut off by a
   * restart; say so rather than leave it spinning on the dashboard forever.
   */
  async failOrphans(): Promise<number> {
    const rows = await query<{ id: string }>(
      `UPDATE agent_runs SET status = 'failed', error = 'The server restarted while this run was working. Start it again.',
              finished_at = now()
        WHERE status = 'running' RETURNING id`,
    );
    return rows.length;
  },

  /** When this business's last scheduled run started, or null if it never had one. */
  async lastScheduled(businessId: string): Promise<Date | null> {
    const row = await queryOne<{ at: Date | null }>(
      `SELECT MAX(created_at) AS at FROM agent_runs WHERE business_id = $1 AND trigger = 'schedule'`,
      [businessId],
    );
    return row?.at ?? null;
  },

  /** Spend since midnight UTC, across every business: the daily budget check. */
  async spentToday(): Promise<number> {
    const row = await queryOne<{ total: string | null }>(
      `SELECT COALESCE(SUM(cost_usd), 0) AS total FROM agent_runs WHERE created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
    );
    return Number(row?.total ?? 0);
  },
};
