/**
 * Kairo — the Grok orchestrator (orchestrator-workers pattern).
 *
 * One run = one goal for one business. Grok reads the business through tools,
 * hands work to the specialist agents, and leaves everything it produces as a
 * pending approval. Each model step and tool call is written to agent_steps as
 * it happens, so the dashboard can show the run live and a crash loses nothing
 * but the step in flight.
 *
 * Guards, all enforced here rather than trusted to the model:
 *   - a fixed tool set with no publish/send/spend tool (tools.ts)
 *   - a step cap, a per-run cost cap and a per-day cost cap
 *   - one running run per business (unique index, migration 005)
 *   - cancel from the dashboard aborts the model call in flight
 */
import { generateText, isStepCount, type LanguageModel } from "ai";
import { createXai } from "@ai-sdk/xai";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { agentRuns, type AgentRun, type RunTrigger, type StepKind } from "../../data/repos/agentRuns.js";
import { db } from "../../data/db.js";
import { kairoTools, type ToolContext } from "./tools.js";
import type { Business } from "../../types.js";

const log = createLogger("core:kairo");

export const KAIRO = { name: "Kairo", role: "Chief orchestrator" } as const;

export class KairoUnavailableError extends Error {
  constructor(message: string) { super(message); this.name = "KairoUnavailableError"; }
}
export class KairoBusyError extends Error {
  constructor() { super("Kairo is already working on this business. Wait for that run or cancel it."); this.name = "KairoBusyError"; }
}
export class KairoBudgetError extends Error {
  constructor(spent: number) {
    super(`Today's Kairo budget is used ($${spent.toFixed(2)} of $${config.kairo.maxDayUsd.toFixed(2)}). It resets at midnight UTC.`);
    this.name = "KairoBudgetError";
  }
}

export const kairoConfigured = (): boolean => Boolean(config.xaiApiKey);
export const kairoEnabled = (): boolean => config.kairo.enabled && kairoConfigured();

export function kairoStatus() {
  return {
    name: KAIRO.name,
    enabled: config.kairo.enabled,
    configured: kairoConfigured(),
    model: config.kairo.model,
    scheduleHours: config.kairo.scheduleHours,
    maxRunUsd: config.kairo.maxRunUsd,
    maxDayUsd: config.kairo.maxDayUsd,
  };
}

function grok(): LanguageModel {
  if (!config.xaiApiKey) throw new KairoUnavailableError("XAI_API_KEY is not set.");
  return createXai({ apiKey: config.xaiApiKey })(config.kairo.model);
}

export const costOf = (inputTokens: number, outputTokens: number): number =>
  (inputTokens * config.kairo.inputUsdPerM + outputTokens * config.kairo.outputUsdPerM) / 1_000_000;

export function systemPrompt(business: Business, now: Date): string {
  return [
    `You are ${KAIRO.name}, the chief orchestrator of a small marketing team working for "${business.name}".`,
    `Today is ${now.toISOString().slice(0, 10)} (business timezone ${business.timezone}).`,
    "",
    "How you work:",
    "1. Look before you act: call business_overview and list_approvals first, plus whatever else the goal needs.",
    "2. Delegate the craft. Ask the right specialist (nova social, beacon SEO and reviews, spark ads, quill long-form, relay email/SMS) and give them the facts they need; they cannot see the data.",
    "3. Review what comes back before drafting. Cut anything vague, salesy or untrue. Never invent numbers, prices, offers or reviews.",
    "4. Draft with submit_social_post, draft_review_reply or save_draft. Everything you draft waits for the owner's approval; you cannot publish, send or spend, so never say you did.",
    "5. Do not draft something already waiting in the approval queue. Prefer two strong drafts to six weak ones.",
    "6. If a channel is not connected (mode mock), say so rather than drafting for it, unless the goal asks.",
    "",
    "Finish with a short note to the owner (under 120 words, plain sentences): what you found, what you drafted and is waiting for approval, and the one thing they should do next.",
  ].join("\n");
}

export interface RunDeps {
  model?: LanguageModel;
  askSpecialist?: ToolContext["askSpecialist"];
  now?: Date;
}

/** In-flight runs in this process, so a cancel can abort the model call. */
const live = new Map<string, AbortController>();

/**
 * Start a run and return its row at once; the run carries on in the background.
 * `wait` makes it resolve when the run finishes (tests, CLI).
 */
export async function startRun(
  business: Business,
  goal: string,
  trigger: RunTrigger,
  deps: RunDeps = {},
  wait = false,
): Promise<AgentRun> {
  const model = deps.model ?? grok();
  const spent = await agentRuns.spentToday();
  if (spent >= config.kairo.maxDayUsd) throw new KairoBudgetError(spent);

  const modelId = typeof model === "string" ? model : model.modelId;
  const run = await agentRuns.start(business.id, goal, trigger, modelId);
  if (!run) throw new KairoBusyError();

  const work = execute(business, run, model, deps).catch((err) => {
    log.error("kairo run crashed", { runId: run.id, error: err instanceof Error ? err.message : String(err) });
  });
  if (wait) await work;
  return (await agentRuns.get(business.id, run.id)) ?? run;
}

export async function cancelRun(businessId: string, runId: string): Promise<AgentRun | null> {
  const finished = await agentRuns.finish(runId, "cancelled", null, "Cancelled by the owner.");
  if (finished) live.get(runId)?.abort();
  return agentRuns.get(businessId, runId);
}

const MAX_STORED = 6000;
function stored(value: unknown): unknown {
  const text = JSON.stringify(value ?? null);
  return text.length > MAX_STORED ? { truncated: true, preview: text.slice(0, MAX_STORED) } : value;
}

async function execute(business: Business, run: AgentRun, model: LanguageModel, deps: RunDeps): Promise<void> {
  const controller = new AbortController();
  live.set(run.id, controller);
  const ctx: ToolContext = { business, created: [], askSpecialist: deps.askSpecialist };
  let seq = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let overBudget = false;

  const step = (kind: StepKind, name: string | null, input: unknown, output: unknown) =>
    agentRuns.addStep(run.id, seq++, kind, name, stored(input), stored(output));

  try {
    const result = await generateText({
      model,
      system: systemPrompt(business, deps.now ?? new Date()),
      prompt: run.goal,
      tools: kairoTools(ctx),
      abortSignal: controller.signal,
      stopWhen: [isStepCount(config.kairo.maxSteps), () => overBudget],
      onStepFinish: async (s) => {
        for (const part of s.content) {
          if (part.type === "tool-call") await step("tool_call", part.toolName, part.input, null);
          else if (part.type === "tool-result") await step("tool_result", part.toolName, null, part.output);
          else if (part.type === "tool-error") await step("error", part.toolName, null, { error: String(part.error) });
          else if (part.type === "text" && part.text.trim()) await step("text", null, null, part.text);
        }
        inputTokens += s.usage.inputTokens ?? 0;
        outputTokens += s.usage.outputTokens ?? 0;
        const costUsd = costOf(inputTokens, outputTokens);
        overBudget = costUsd >= config.kairo.maxRunUsd;
        await agentRuns.recordUsage(run.id, { inputTokens, outputTokens, costUsd }, ctx.created);
      },
    });

    const summary = result.text.trim() || "Kairo finished without a note.";
    const note = overBudget ? `${summary}\n\n(Stopped at the $${config.kairo.maxRunUsd.toFixed(2)} per-run budget.)` : summary;
    if (await agentRuns.finish(run.id, "succeeded", note, null)) {
      await db.logEvent(business.id, "kairo.run", { runId: run.id, status: "succeeded", drafted: ctx.created.length });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // A cancel already wrote its own outcome; finish() leaves that in place.
    if (await agentRuns.finish(run.id, "failed", null, message)) {
      await step("error", null, null, { error: message });
      await db.logEvent(business.id, "kairo.run", { runId: run.id, status: "failed" });
    }
  } finally {
    live.delete(run.id);
  }
}
