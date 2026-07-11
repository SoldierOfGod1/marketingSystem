/**
 * Claude API client — the brain of the "team of Claude AI".
 *
 * Runs live against the Anthropic API when ANTHROPIC_API_KEY is set, otherwise
 * returns a deterministic mock completion so content generation, review replies,
 * and report summaries all work with zero setup.
 */
import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { createLogger } from "../logger.js";

const log = createLogger("core:claude");

export interface CompletionRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface CompletionResult {
  text: string;
  mode: "live" | "mock";
  model: string;
  usage?: { inputTokens: number; outputTokens: number };
}

let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) client = new Anthropic({ apiKey: config.anthropicApiKey });
  return client;
}

export const claudeConfigured = (): boolean => Boolean(config.anthropicApiKey);

export async function complete(req: CompletionRequest): Promise<CompletionResult> {
  if (!claudeConfigured()) {
    return mockComplete(req);
  }
  try {
    const res = await getClient().messages.create({
      model: config.anthropicModel,
      max_tokens: req.maxTokens ?? 1024,
      temperature: req.temperature ?? 0.7,
      system: req.system,
      messages: [{ role: "user", content: req.prompt }],
    });
    const text = res.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    return {
      text,
      mode: "live",
      model: config.anthropicModel,
      usage: {
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("claude completion failed, falling back to mock", { error: message });
    return mockComplete(req);
  }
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
