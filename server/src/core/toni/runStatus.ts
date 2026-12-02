/**
 * How Toni's last weekly run went, kept in video/plans/status.json.
 *
 * Two weeks went by in November 2026 with nothing posted and nobody told:
 * the run wrote its failures to a log no one opens. Now the run leaves this
 * file, the dashboard shows it (GET /api/toni/status), and the Windows task
 * pops a notification when it is not ok. A run that dies before writing it
 * still leaves the previous file, whose date then gives it away.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export const RunStatusSchema = z.object({
  at: z.string().datetime(),
  ok: z.boolean(),
  /** The Monday of the week the run filled. */
  week: z.string().optional(),
  planned: z.number().int().min(0),
  of: z.number().int().min(0),
  /** True when Google refused the saved sign-in: nothing uploads until the owner reconnects YouTube. */
  reconnect: z.boolean(),
  problems: z.array(z.string()),
});
export type RunStatus = z.infer<typeof RunStatusSchema>;

const MAX_PROBLEMS = 20;
const MAX_LENGTH = 300;

/** Google's refusal, in any of the words this system uses for it. */
export const needsReconnect = (messages: string[]): boolean =>
  messages.some((m) => /reconnect|rejected the stored authori[sz]ation|invalid_grant/i.test(m));

export function runStatus(input: Omit<RunStatus, "ok" | "reconnect" | "at">, now: Date = new Date()): RunStatus {
  const problems = input.problems.slice(0, MAX_PROBLEMS).map((p) => p.slice(0, MAX_LENGTH));
  return {
    ...input,
    problems,
    at: now.toISOString(),
    reconnect: needsReconnect(input.problems),
    ok: input.problems.length === 0 && input.planned >= input.of,
  };
}

export const statusPath = (plansDir: string): string => path.join(plansDir, "status.json");

export function writeRunStatus(plansDir: string, status: RunStatus): void {
  writeFileSync(statusPath(plansDir), JSON.stringify(status, null, 1));
}

/** The last run's status, or null before the first one (or if the file is damaged). */
export function readRunStatus(plansDir: string): RunStatus | null {
  const file = statusPath(plansDir);
  if (!existsSync(file)) return null;
  try {
    const parsed = RunStatusSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
