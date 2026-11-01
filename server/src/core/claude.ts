/**
 * Claude client — the brain of the "team of Claude AI".
 *
 * Generation runs through the Claude Agent SDK, which drives the locally
 * installed and authenticated Claude Code CLI. Work is therefore billed against
 * the operator's Claude subscription, not an Anthropic API key: this path never
 * reads ANTHROPIC_API_KEY. The trade-off is that it only works where Claude Code
 * is installed and signed in — on a deployed server it will not be, and every
 * call falls back to the deterministic mock so the rest of the system still runs.
 *
 * The agent is started with `tools: []`. This is a server process: a drafting
 * prompt must never be able to run Bash or reach the filesystem.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import { config } from "../config.js";
import { createLogger } from "../logger.js";

const log = createLogger("core:claude");

export interface CompletionRequest {
  system: string;
  prompt: string;
  /**
   * Advisory length ceiling, expressed to the model as a word budget.
   *
   * Unlike the API's `max_tokens`, this is not an enforced cap — the Agent SDK
   * does not expose one. Treat it as a hint, not a guarantee.
   */
  maxTokens?: number;
  /** Overrides ANTHROPIC_MODEL for this call — Toni plans on Haiku. */
  model?: string;
}

export interface CompletionResult {
  text: string;
  mode: "live" | "mock";
  model: string;
  usage?: { inputTokens: number; outputTokens: number };
  /**
   * The SDK's own estimate of what this call would have cost at API list rates.
   *
   * On a subscription there is no such charge — this is a relative measure of
   * how much work a draft took, never a real amount of money spent. Do not
   * surface it to an owner as spend.
   */
  estimatedCostUsd?: number;
}

/** Backend reachability, learned from real calls rather than assumed at boot. */
type Availability = "disabled" | "unknown" | "live" | "unavailable";

let availability: Availability = "unknown";
let unavailableReason: string | null = null;

/**
 * Whether generation may still reach a live model.
 *
 * True until a call proves the backend is missing — this is not an assertion
 * that Claude Code is definitely signed in, only that nothing has failed yet.
 * Read `claudeStatus()` when the distinction matters.
 */
export const claudeConfigured = (): boolean =>
  config.claudeBackend === "agent" && availability !== "unavailable";

export function claudeStatus(): {
  backend: "claude-code-agent";
  state: Availability;
  model: string;
  detail?: string;
} {
  return {
    backend: "claude-code-agent",
    state: config.claudeBackend === "off" ? "disabled" : availability,
    model: config.anthropicModel,
    ...(unavailableReason ? { detail: unavailableReason } : {}),
  };
}

export async function complete(req: CompletionRequest): Promise<CompletionResult> {
  if (config.claudeBackend === "off" || availability === "unavailable") return mockComplete(req);

  try {
    const result = await runAgent(req);
    availability = "live";
    unavailableReason = null;
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isBackendUnavailable(message)) {
      // Latch off. Re-spawning the CLI for every draft when it is absent or
      // signed out costs seconds per call and produces the same failure.
      availability = "unavailable";
      unavailableReason = message;
      log.error("Claude Code backend unavailable — all completions will use the mock until restart", {
        error: message,
      });
    } else {
      log.error("claude completion failed, falling back to mock", { error: message });
    }
    return mockComplete(req);
  }
}

/**
 * Environment handed to the spawned Claude Code process.
 *
 * `.env` may carry an ANTHROPIC_API_KEY for other tooling, and config.ts loads
 * it into this process. If it reached the subprocess, Claude Code would
 * authenticate with that key and bill the API — defeating the entire point of
 * this backend. Strip it, along with the auth-token variant.
 */
function childEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (key === "ANTHROPIC_API_KEY" || key === "ANTHROPIC_AUTH_TOKEN") continue;
    if (value !== undefined) out[key] = value;
  }
  out.CLAUDE_AGENT_SDK_CLIENT_APP = "marketing-system/0.1.0";
  return out;
}

async function runAgent(req: CompletionRequest): Promise<CompletionResult> {
  /** Surfaced by the SDK on assistant turns; more specific than the result subtype. */
  let assistantError: string | null = null;

  const stream = query({
    prompt: req.prompt,
    options: {
      systemPrompt: buildSystemPrompt(req),
      model: req.model ?? config.anthropicModel,
      // Pure text generation: one turn, no tools, no agentic loop.
      maxTurns: 1,
      tools: [],
      // Ignore ~/.claude and any repo CLAUDE.md — the marketing system's output
      // must not shift because of a developer's local Claude Code settings.
      settingSources: [],
      env: childEnv(),
    },
  });

  for await (const message of stream) {
    if (message.type === "assistant" && message.error) {
      assistantError = message.error;
      continue;
    }
    if (message.type !== "result") continue;

    if (message.subtype !== "success") {
      throw new Error(assistantError ?? `agent run ended: ${message.subtype}`);
    }

    return {
      text: message.result.trim(),
      mode: "live",
      model: req.model ?? config.anthropicModel,
      usage: {
        inputTokens: message.usage.input_tokens,
        outputTokens: message.usage.output_tokens,
      },
      estimatedCostUsd: message.total_cost_usd,
    };
  }

  throw new Error(assistantError ?? "agent stream ended without a result message");
}

/**
 * Fold the advisory length hint into the system prompt.
 *
 * ~0.7 words per token is a rough conversion, deliberately loose — the point is
 * to keep a 500-token brief from returning three pages, not to hit a number.
 */
function buildSystemPrompt(req: CompletionRequest): string {
  if (!req.maxTokens) return req.system;
  const words = Math.max(40, Math.round(req.maxTokens * 0.7));
  return `${req.system}\n\nKeep the response under roughly ${words} words.`;
}

/** Failures that mean the backend is absent or signed out, not that one call failed. */
function isBackendUnavailable(message: string): boolean {
  return /ENOENT|spawn|command not found|not logged in|unauthori[sz]ed|authentication_failed|oauth_org_not_allowed|billing_error|model_not_found/i.test(
    message,
  );
}

/** Deterministic, structured mock so downstream layers get usable text offline. */
function mockComplete(req: CompletionRequest): CompletionResult {
  const topic = req.prompt.slice(0, 120).replace(/\s+/g, " ").trim();
  const text = [
    `[mock:${config.anthropicModel}] Draft based on your brief.`,
    "",
    `Focused on: ${topic}`,
    "",
    "Key points:",
    "• Lead with the customer outcome, not the feature.",
    "• One clear call to action.",
    "• Local, specific, and human in tone.",
  ].join("\n");
  return { text, mode: "mock", model: `${config.anthropicModel}-mock` };
}
